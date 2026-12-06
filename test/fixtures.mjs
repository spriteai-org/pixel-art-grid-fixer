export function image(width, height, pixel) {
  const data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) data.set(pixel(x, y), (y * width + x) * 4);
  }
  return { width, height, data };
}

export function pixelAt({ data, width }, x, y) {
  const start = (y * width + x) * 4;
  return Array.from(data.subarray(start, start + 4));
}

export function checkerboard() {
  return image(55, 47, (x, y) => {
    if (x >= 15 && x < 40 && y >= 12 && y < 34) {
      return x > 18 && x < 36 && y > 15 && y < 30 ? [210, 210, 210, 255] : [180, 20, 90, 255];
    }
    const value = (Math.floor((x - 2) / 5) + Math.floor((y - 3) / 5)) & 1 ? 210 : 255;
    return [value, value, value, 255];
  });
}

export function mixels(scale, offsetX, offsetY) {
  const colors = [[40, 105, 235, 255], [233, 50, 17, 255], [24, 156, 96, 255], [250, 201, 56, 255]];
  const source = (x, y) => {
    const px = Math.floor((x - offsetX) / scale);
    const py = Math.floor((y - offsetY) / scale);
    const seed = (Math.imul(px, 374761393) ^ Math.imul(py, 668265263)) >>> 0;
    return colors[((Math.imul(seed ^ (seed >>> 13), 1274126177) >>> 22) & 3)];
  };
  const rendered = image(11 * scale + 1, 10 * scale + 2, (x, y) => {
    const rgb = [0, 0, 0];
    // Apply an independent separable [1, 6, 1] blur through the pixel edges.
    const weights = [1, 6, 1];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const neighbor = source(x + dx, y + dy);
        for (let c = 0; c < 3; c++) rgb[c] += neighbor[c] * weights[dx + 1] * weights[dy + 1];
      }
    }
    return [...rgb.map(value => Math.round(value / 64)), 255];
  });
  return { rendered, source };
}
