import { deflateSync, inflateSync } from 'node:zlib';

const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const formats = new Map([
  [0, { channels: 1, depths: [1, 2, 4, 8, 16] }],
  [2, { channels: 3, depths: [8, 16] }],
  [3, { channels: 1, depths: [1, 2, 4, 8] }],
  [4, { channels: 2, depths: [8, 16] }],
  [6, { channels: 4, depths: [8, 16] }],
]);
const adam7 = [
  [0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4],
  [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2],
];

export function checkDimensions(width, height) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) ||
      width < 1 || height < 1 || width * height > 25_000_000) {
    throw new Error('PNG dimensions must be positive and contain at most 25 million pixels.');
  }
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
  return (crc ^ 0xffffffff) >>> 0;
}

const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let remainder = index;
  for (let bit = 0; bit < 8; bit++) {
    remainder = (remainder >>> 1) ^ (remainder & 1 ? 0xedb88320 : 0);
  }
  return remainder >>> 0;
});

function chunk(type, bytes) {
  const out = Buffer.alloc(12 + bytes.length);
  out.writeUInt32BE(bytes.length);
  out.write(type, 4, 4, 'ascii');
  bytes.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, -4)), out.length - 4);
  return out;
}

export function encodePng({ width, height, data }) {
  checkDimensions(width, height);
  if (data.length !== width * height * 4) throw new Error('Expected four bytes per pixel.');
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const stride = width * 4;
  const rows = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    rows.set(data.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  return Buffer.concat([signature, chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

function readChunks(bytes) {
  if (!bytes.subarray(0, 8).equals(signature)) throw new Error('Expected a valid PNG signature.');
  let header, palette, transparency;
  const compressed = [];
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(offset);
    const end = offset + 8 + length;
    if (end + 4 > bytes.length) throw new Error('Truncated PNG chunk.');
    const type = bytes.toString('ascii', offset + 4, offset + 8);
    const body = bytes.subarray(offset + 8, end);
    if (crc32(bytes.subarray(offset + 4, end)) !== bytes.readUInt32BE(end)) {
      throw new Error('Invalid PNG checksum in ' + type + '.');
    }
    if (offset === 8 && type !== 'IHDR') throw new Error('The first PNG chunk must be IHDR.');
    switch (type) {
      case 'IHDR':
        if (header || length !== 13) throw new Error('Invalid PNG image header.');
        header = body;
        break;
      case 'PLTE':
        if (palette || compressed.length || length < 3 || length > 768 || length % 3) {
          throw new Error('Invalid PNG palette.');
        }
        palette = body;
        break;
      case 'tRNS':
        if (transparency || compressed.length) throw new Error('Invalid PNG transparency chunk.');
        transparency = body;
        break;
      case 'IDAT':
        compressed.push(body);
        break;
      case 'IEND':
        if (length || !compressed.length || end + 4 !== bytes.length) throw new Error('Invalid PNG end chunk.');
        return { header, palette, transparency, compressed };
      default:
        if (/^[A-Z]/.test(type)) throw new Error('Unknown critical PNG chunk ' + type + '.');
    }
    offset = end + 4;
  }
  throw new Error('Missing PNG end chunk.');
}

function paeth(left, above, diagonal) {
  const a = Math.abs(above - diagonal);
  const b = Math.abs(left - diagonal);
  const c = Math.abs(left + above - 2 * diagonal);
  if (a <= b && a <= c) return left;
  return b <= c ? above : diagonal;
}

function restoreRow(filter, bytes, row, previous, stride) {
  for (let i = 0; i < bytes.length; i++) {
    const left = i >= stride ? row[i - stride] : 0;
    const above = previous[i];
    const diagonal = i >= stride ? previous[i - stride] : 0;
    let predictor = 0;
    switch (filter) {
      case 0: break;
      case 1: predictor = left; break;
      case 2: predictor = above; break;
      case 3: predictor = (left + above) >>> 1; break;
      case 4: predictor = paeth(left, above, diagonal); break;
      default: throw new Error('Invalid PNG scanline filter.');
    }
    row[i] = bytes[i] + predictor;
  }
}

function sample(row, index, depth) {
  if (depth === 8) return row[index];
  if (depth === 16) return row.readUInt16BE(index * 2);
  const bit = index * depth;
  return (row[bit >>> 3] >>> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
}

function convertPixel(row, start, format, out, target) {
  const { color, depth, palette, transparency } = format;
  const first = sample(row, start, depth);
  if (color === 3) {
    const index = first * 3;
    if (index + 2 >= palette.length) throw new Error('PNG pixel references a missing palette entry.');
    out[target] = palette[index];
    out[target + 1] = palette[index + 1];
    out[target + 2] = palette[index + 2];
    out[target + 3] = transparency?.[first] ?? 255;
    return;
  }
  const max = (1 << depth) - 1;
  const toByte = value => Math.round(value * 255 / max);
  if (color === 0 || color === 4) {
    out[target] = out[target + 1] = out[target + 2] = toByte(first);
    const alpha = color === 4 ? sample(row, start + 1, depth) : max;
    out[target + 3] = first === transparency?.readUInt16BE(0) ? 0 : toByte(alpha);
    return;
  }
  out[target] = toByte(first);
  const green = sample(row, start + 1, depth);
  const blue = sample(row, start + 2, depth);
  out[target + 1] = toByte(green);
  out[target + 2] = toByte(blue);
  const keyMatch = transparency && first === transparency.readUInt16BE(0) &&
    green === transparency.readUInt16BE(2) && blue === transparency.readUInt16BE(4);
  out[target + 3] = keyMatch ? 0 : color === 6 ? toByte(sample(row, start + 3, depth)) : 255;
}

export function decodePng(bytes) {
  const { header, palette, transparency, compressed } = readChunks(bytes);
  const width = header.readUInt32BE(0);
  const height = header.readUInt32BE(4);
  checkDimensions(width, height);
  const [depth, color, compression, filter, interlace] = header.subarray(8);
  const format = formats.get(color);
  if (!format?.depths.includes(depth) || compression || filter || interlace > 1) {
    throw new Error('Unsupported PNG image header.');
  }
  if (color === 3 && (!palette || palette.length / 3 > 2 ** depth)) throw new Error('Missing or invalid indexed PNG palette.');
  const keyLength = color === 0 ? 2 : color === 2 ? 6 : color === 3 ? palette.length / 3 : 0;
  if (transparency && (!keyLength || !transparency.length ||
      (color === 3 ? transparency.length > keyLength : transparency.length !== keyLength))) {
    throw new Error('Invalid PNG transparency data.');
  }

  const { channels } = format;
  const stride = Math.max(1, Math.ceil(channels * depth / 8));
  const passes = [];
  let expected = 0;
  for (const [x, y, stepX, stepY] of interlace ? adam7 : [[0, 0, 1, 1]]) {
    const columns = Math.ceil((width - x) / stepX);
    const rows = Math.ceil((height - y) / stepY);
    if (columns <= 0 || rows <= 0) continue;
    const rowBytes = Math.ceil(columns * channels * depth / 8);
    passes.push({ x, y, stepX, stepY, columns, rows, rowBytes });
    expected += rows * (rowBytes + 1);
  }
  const scanlines = inflateSync(Buffer.concat(compressed), { maxOutputLength: expected });
  if (scanlines.length !== expected) throw new Error('Unexpected PNG scanline length.');
  const data = Buffer.alloc(width * height * 4);
  const pixelFormat = { color, depth, palette, transparency };
  let position = 0;
  for (const { x, y, stepX, stepY, columns, rows, rowBytes } of passes) {
    let previous = Buffer.alloc(rowBytes);
    let row = Buffer.alloc(rowBytes);
    for (let line = 0; line < rows; line++) {
      restoreRow(scanlines[position], scanlines.subarray(position + 1, position + 1 + rowBytes), row, previous, stride);
      position += rowBytes + 1;
      for (let column = 0; column < columns; column++) {
        const target = ((y + line * stepY) * width + x + column * stepX) * 4;
        convertPixel(row, column * channels, pixelFormat, data, target);
      }
      [row, previous] = [previous, row];
    }
  }
  return { width, height, data, hasAlpha: color === 4 || color === 6 || Boolean(transparency) };
}
