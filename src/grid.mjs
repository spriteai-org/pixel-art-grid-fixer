import { checkDimensions } from './png.mjs';

function neutral(data, index) {
  const r = data[index];
  const g = data[index + 1];
  const b = data[index + 2];
  const light = Math.round((r + g + b) / 3);
  return data[index + 3] >= 240 && light >= 120 && Math.max(r, g, b) - Math.min(r, g, b) <= 14
    ? light : -1;
}

function samples(length, pixel) {
  const step = Math.max(1, Math.ceil(length / 4096));
  const list = [];
  for (let position = 0; position < length; position += step) list.push([position, pixel(position)]);
  return list;
}

function fitCheckerboard({ width, height, data }) {
  if (Math.min(width, height) < 8) return null;
  const sides = [
    samples(width, x => x * 4),
    samples(width, x => ((height - 1) * width + x) * 4),
    samples(height, y => y * width * 4),
    samples(height, y => (y * width + width - 1) * 4),
  ];
  const histogram = new Uint32Array(256);
  let perimeterSamples = 0;
  for (const side of sides) {
    for (const [, index] of side) {
      const luma = neutral(data, index);
      if (luma >= 0) histogram[luma]++;
      perimeterSamples++;
    }
  }
  const intensity = Array.from({ length: 136 }, (_, i) => i + 120);
  const mass = v => histogram[v] + (histogram[v - 1] ?? 0) + (histogram[v + 1] ?? 0);
  intensity.sort((a, b) => mass(b) - mass(a));
  const first = intensity[0];
  const second = intensity.find(value => Math.abs(value - first) >= 22);
  const [dark, light] = [first, second].sort((a, b) => a - b);
  const tolerance = Math.min(16, (light - dark) / 3);
  const classify = luma => Math.abs(luma - dark) <= tolerance ? -1
    : Math.abs(luma - light) <= tolerance ? 1 : 0;
  const edges = sides.map(side => side.map(([pos, index]) => [pos, classify(neutral(data, index))])
    .filter(([, kind]) => kind));
  const count = edges.reduce((total, edge) => total + edge.length, 0);
  const darkCount = edges.flat().filter(([, kind]) => kind < 0).length;
  if (count < perimeterSamples * 0.55 || Math.min(darkCount, count - darkCount) < count * 0.12) return null;

  function phaseVotes(edge, size) {
    return Int32Array.from({ length: size }, (_, phase) => {
      let votes = 0;
      for (const [pos, kind] of edge) {
        votes += Math.floor((pos - phase) / size) & 1 ? -kind : kind;
      }
      return votes;
    });
  }
  let best = null;
  const maxCell = Math.min(64, Math.min(width, height), Math.floor(Math.max(width, height) / 3));
  for (let size = 2; size <= maxCell; size++) {
    const [top, bottom, left, right] = edges.map(edge => phaseVotes(edge, size));
    for (let offsetY = 0; offsetY < size; offsetY++) {
      const bottomSign = Math.floor((height - 1 - offsetY) / size) & 1 ? -1 : 1;
      const topSign = offsetY ? -1 : 1;
      for (let offsetX = 0; offsetX < size; offsetX++) {
        const rightSign = Math.floor((width - 1 - offsetX) / size) & 1 ? -1 : 1;
        const leftSign = offsetX ? -1 : 1;
        const votes = topSign * top[offsetX] + bottomSign * bottom[offsetX] +
          leftSign * left[offsetY] + rightSign * right[offsetY];
        const agreement = (1 + Math.abs(votes) / count) / 2;
        if (agreement >= 0.9 && (!best || agreement > best.agreement)) {
          best = { size, offsetX, offsetY, sign: Math.sign(votes), agreement, classify };
        }
      }
    }
    if (best?.agreement === 1) break;
  }
  return best;
}

export function removeCheckerboard(image) {
  const fit = fitCheckerboard(image);
  if (!fit) return 0;
  const { size, offsetX, offsetY, sign, classify } = fit;
  const { width, height, data } = image;
  const visited = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);
  let tail = 0;
  function enqueue(x, y) {
    const p = y * width + x;
    if (visited[p]) return;
    visited[p] = 1;
    const alternate = (Math.floor((x - offsetX) / size) + Math.floor((y - offsetY) / size)) & 1;
    if (classify(neutral(data, p * 4)) === (alternate ? -sign : sign)) queue[tail++] = p;
  }
  for (let x = 0; x < width; x++) {
    enqueue(x, 0);
    enqueue(x, height - 1);
  }
  for (let y = 0; y < height; y++) {
    enqueue(0, y);
    enqueue(width - 1, y);
  }
  for (let head = 0; head < tail; head++) {
    const p = queue[head];
    const x = p % width;
    const y = Math.floor(p / width);
    data.fill(0, p * 4, p * 4 + 4);
    if (x > 0) enqueue(x - 1, y);
    if (x + 1 < width) enqueue(x + 1, y);
    if (y > 0) enqueue(x, y - 1);
    if (y + 1 < height) enqueue(x, y + 1);
  }
  return tail;
}

function transition(data, a, b) {
  const alphaA = data[a + 3];
  const alphaB = data[b + 3];
  let distance = 2 * Math.abs(alphaA - alphaB);
  for (let channel = 0; channel < 3; channel++) {
    distance += Math.abs(data[a + channel] * alphaA - data[b + channel] * alphaB) / 255;
  }
  return distance;
}

function gradients({ width, height, data }) {
  const horizontal = new Float64Array(width);
  const vertical = new Float64Array(height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const here = (y * width + x) * 4;
      if (x) horizontal[x] += transition(data, here, here - 4);
      if (y) vertical[y] += transition(data, here, here - width * 4);
    }
  }
  return [horizontal, vertical];
}

function axisEvidence(signal, period) {
  if (signal.length < period * 3 + 1) return null;
  const count = signal.length - 1;
  const energy = signal.reduce((sum, strength) => sum + strength, 0);
  if (!energy) return null;
  const mean = energy / count;
  let products = 0, firstEnergy = 0, secondEnergy = 0;
  const bins = new Float64Array(period);
  for (let i = 1; i < signal.length; i++) {
    bins[i % period] += signal[i];
    if (i + period >= signal.length) continue;
    const a = signal[i] - mean;
    const b = signal[i + period] - mean;
    products += a * b;
    firstEnergy += a * a;
    secondEnergy += b * b;
  }
  const correlation = products / (Math.sqrt(firstEnergy * secondEnergy) || 1);
  let peak = 0, offset = 0;
  const adjacentWeight = period >= 4 ? 0.30 : 0;
  for (let phase = 0; phase < period; phase++) {
    const strength = bins[phase] + adjacentWeight *
      (bins[(phase + period - 1) % period] + bins[(phase + 1) % period]);
    if (strength > peak) {
      peak = strength;
      offset = phase;
    }
  }
  const randomShare = (1 + adjacentWeight * 2) / period;
  const concentration = (peak / energy - randomShare) / (1 - randomShare);
  return { correlation, concentration, offset };
}

export function detectGrid(image) {
  const [horizontal, vertical] = gradients(image);
  let best = { scale: 1, offsetX: 0, offsetY: 0 };
  let bestScore = 0;
  for (let period = 2; period <= 32; period++) {
    const axes = [axisEvidence(horizontal, period), axisEvidence(vertical, period)];
    const supported = axes.filter(axis => axis && axis.correlation >= 0.19 && axis.concentration >= 0.23);
    if (!supported.length) continue;
    const score = supported.reduce((total, axis) =>
      total + 0.45 * axis.correlation + 0.55 * axis.concentration, 0) / supported.length
      + (supported.length === 2 ? 0.10 : 0);
    if (score > bestScore + 0.04) {
      bestScore = score;
      best = { scale: period, offsetX: axes[0]?.offset ?? 0, offsetY: axes[1]?.offset ?? 0 };
    }
  }
  return best;
}

function median(counts, count) {
  let accum = 0;
  for (let value = 0; value < counts.length; value++) {
    accum += counts[value];
    if (accum > (count - 1) / 2) return value;
  }
  return 0;
}

function opaque(alpha, threshold) {
  return alpha > 0 && alpha >= threshold;
}

function rgb(data, index) {
  return (data[index] << 16) | (data[index + 1] << 8) | data[index + 2];
}

function writeRgb(out, index, color) {
  out[index] = color >> 16;
  out[index + 1] = color >> 8;
  out[index + 2] = color;
}

export function snapGrid(image, { scale, offsetX, offsetY }, threshold) {
  const originX = offsetX ? offsetX - scale : 0;
  const originY = offsetY ? offsetY - scale : 0;
  const width = Math.ceil((image.width - originX) / scale);
  const height = Math.ceil((image.height - originY) / scale);
  const data = Buffer.alloc(width * height * 4);
  const counts = Array.from({ length: 3 }, () => new Uint32Array(256));
  const margin = Math.floor(scale / 4);
  for (let y = 0; y < height; y++) {
    const cellY = originY + y * scale;
    for (let x = 0; x < width; x++) {
      const cellX = originX + x * scale;
      let left = Math.max(0, cellX + margin);
      let right = Math.min(image.width, cellX + scale - margin);
      let top = Math.max(0, cellY + margin);
      let bottom = Math.min(image.height, cellY + scale - margin);
      if (right <= left) [left, right] = [Math.max(0, cellX), Math.min(image.width, cellX + scale)];
      if (bottom <= top) [top, bottom] = [Math.max(0, cellY), Math.min(image.height, cellY + scale)];
      const target = (y * width + x) * 4;
      if (right - left === 1 && bottom - top === 1) {
        const source = (top * image.width + left) * 4;
        if (opaque(image.data[source + 3], threshold)) {
          writeRgb(data, target, rgb(image.data, source));
          data[target + 3] = 255;
        }
        continue;
      }
      for (const histogram of counts) histogram.fill(0);
      let pixels = 0;
      for (let py = top; py < bottom; py++) {
        for (let px = left; px < right; px++) {
          const source = (py * image.width + px) * 4;
          if (!opaque(image.data[source + 3], threshold)) continue;
          pixels++;
          for (let channel = 0; channel < 3; channel++) counts[channel][image.data[source + channel]]++;
        }
      }
      // An exact majority color is also the per-channel median. Without one, the median
      // resists the fringe values left by interpolation around the sampled cell.
      if (pixels * 2 < (right - left) * (bottom - top) || !pixels) continue;
      for (let channel = 0; channel < 3; channel++) data[target + channel] = median(counts[channel], pixels);
      data[target + 3] = 255;
    }
  }
  return { width, height, data };
}

function component(color, channel) {
  return (color >>> ((2 - channel) * 8)) & 255;
}

function colorBox(entries) {
  const minima = [255, 255, 255], maxima = [0, 0, 0];
  let weight = 0;
  for (const [color, count] of entries) {
    weight += count;
    for (let channel = 0; channel < 3; channel++) {
      const value = component(color, channel);
      minima[channel] = Math.min(minima[channel], value);
      maxima[channel] = Math.max(maxima[channel], value);
    }
  }
  const ranges = maxima.map((max, i) => max - minima[i]);
  const range = Math.max(...ranges);
  return { entries, weight, channel: ranges.indexOf(range), priority: range * Math.sqrt(weight) };
}

export function quantize({ data }, limit) {
  const frequencies = new Map();
  for (let i = 0; i < data.length; i += 4) {
    if (!data[i + 3]) continue;
    const color = rgb(data, i);
    frequencies.set(color, (frequencies.get(color) ?? 0) + 1);
  }
  if (frequencies.size <= limit) return;
  const boxes = [colorBox([...frequencies])];
  while (boxes.length < limit) {
    boxes.sort((a, b) => b.priority - a.priority);
    const { entries, weight, channel } = boxes.shift();
    entries.sort((a, b) => component(a[0], channel) - component(b[0], channel));
    let sum = 0, i = 0;
    while (i < entries.length - 1 && sum < weight / 2) sum += entries[i++][1];
    boxes.push(colorBox(entries.slice(0, i)), colorBox(entries.slice(i)));
  }
  const palette = new Map();
  for (const { entries, weight } of boxes) {
    const channels = [0, 0, 0];
    for (const [color, count] of entries) {
      for (let channel = 0; channel < 3; channel++) channels[channel] += component(color, channel) * count;
    }
    const representative = channels.reduce((color, sum) => (color << 8) | Math.round(sum / weight), 0);
    for (const [color] of entries) palette.set(color, representative);
  }
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3]) writeRgb(data, i, palette.get(rgb(data, i)));
  }
}

export function upscale(image, factor) {
  if (factor === 1) return image;
  const width = image.width * factor;
  const height = image.height * factor;
  checkDimensions(width, height);
  const data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const source = (Math.floor(y / factor) * image.width + Math.floor(x / factor)) * 4;
      data.set(image.data.subarray(source, source + 4), (y * width + x) * 4);
    }
  }
  return { width, height, data };
}
