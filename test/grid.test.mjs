import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { decodePng, encodePng } from '../src/png.mjs';
import { detectGrid, quantize, removeCheckerboard, snapGrid, upscale } from '../src/grid.mjs';
import { checkerboard, image, mixels, pixelAt } from './fixtures.mjs';

test('round-trips RGBA PNG and rejects corrupt chunks', () => {
  const input = image(7, 3, (x, y) => [x * 27, y * 81, 140, x * 30]);
  const png = encodePng(input);
  assert.deepEqual(decodePng(png), { ...input, hasAlpha: true });
  png[32] ^= 1;
  assert.throws(() => decodePng(png), /checksum/);
});

test('clears a cropped alternating neutral background and protects enclosed grays', () => {
  const input = checkerboard();
  assert.equal(removeCheckerboard(input), input.width * input.height - 25 * 22);
  assert.deepEqual(pixelAt(input, 0, 0), [0, 0, 0, 0]);
  assert.deepEqual(pixelAt(input, 24, 21), [210, 210, 210, 255]);
  assert.deepEqual(pixelAt(input, 15, 12), [180, 20, 90, 255]);
});

test('keeps flat gray canvases and non-checker stripe patterns intact', () => {
  for (const input of [
    image(39, 28, () => [212, 212, 212, 255]),
    image(40, 40, x => {
      const v = Math.floor(x / 5) & 1 ? 208 : 255;
      return [v, v, v, 255];
    }),
  ]) {
    const original = Buffer.from(input.data);
    assert.equal(removeCheckerboard(input), 0);
    assert.deepEqual(input.data, original);
  }
});

for (const [scale, offsetX, offsetY] of [[4, 1, 2], [8, 3, 5]]) {
  test('finds a cropped ' + scale + '× lattice through blurred pixels', () => {
    const { rendered, source } = mixels(scale, offsetX, offsetY);
    const grid = detectGrid(rendered);
    assert.deepEqual(grid, { scale, offsetX, offsetY });
    const fixed = snapGrid(rendered, grid, 128);
    assert.deepEqual(pixelAt(fixed, 3, 3), source(offsetX + 2 * scale, offsetY + 2 * scale));
    for (let y = 1; y < fixed.height - 1; y++) {
      for (let x = 1; x < fixed.width - 1; x++) {
        assert.deepEqual(pixelAt(fixed, x, y), source(offsetX + (x - 1) * scale, offsetY + (y - 1) * scale));
      }
    }
  });
}

test('handles 1× images and transparent pixels at a zero alpha threshold', () => {
  const input = image(11, 9, (x, y) => [124, 128, 132, x === 5 && y === 4 ? 0 : 140]);
  assert.equal(detectGrid(input).scale, 1);
  const fixed = snapGrid(input, { scale: 1, offsetX: 0, offsetY: 0 }, 0);
  assert.deepEqual(pixelAt(fixed, 5, 4), [0, 0, 0, 0]);
  assert.deepEqual(pixelAt(fixed, 6, 4), [124, 128, 132, 255]);
  assert.equal(pixelAt(snapGrid(input, { scale: 1, offsetX: 0, offsetY: 0 }, 141), 6, 4)[3], 0);
});

test('uses at most the requested colors and scales by repeating identical pixels', () => {
  const input = image(12, 8, (x, y) => [x * 17, y * 24, (x * y * 11) & 255, 255]);
  quantize(input, 7);
  const colors = new Set();
  for (let i = 0; i < input.data.length; i += 4) colors.add(input.data.readUInt32BE(i));
  assert.ok(colors.size <= 7 && colors.size > 1);
  const enlarged = upscale(input, 3);
  assert.deepEqual([enlarged.width, enlarged.height], [36, 24]);
  for (let y = 0; y < enlarged.height; y++) {
    for (let x = 0; x < enlarged.width; x++) {
      assert.deepEqual(pixelAt(enlarged, x, y), pixelAt(input, Math.floor(x / 3), Math.floor(y / 3)));
    }
  }
});

test('runs both README CLI examples, plus explicit scaling and the default output', () => {
  const directory = mkdtempSync(join(tmpdir(), 'pixel-grid-test-'));
  try {
    const run = (...args) => spawnSync(process.execPath, [
      new URL('../bin/pixel-art-grid-fixer.mjs', import.meta.url), ...args,
    ].map(value => value instanceof URL ? decodeURIComponent(value.pathname) : value), {
      cwd: directory, encoding: 'utf8',
    });
    const { rendered } = mixels(4, 0, 0);
    writeFileSync(join(directory, 'input.png'), encodePng(rendered));
    let result = run('input.png', '-o', 'output-clean.png', '--remove-checkerboard', '--auto-grid');
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /scale=4/);
    result = run('input.png', '-o', 'output-16c.png', '--remove-checkerboard', '--auto-grid', '--colors', '16', '--upscale', '4');
    assert.equal(result.status, 0, result.stderr);
    const clean = decodePng(readFileSync(join(directory, 'output-clean.png')));
    const enlarged = decodePng(readFileSync(join(directory, 'output-16c.png')));
    assert.deepEqual([enlarged.width, enlarged.height], [clean.width * 4, clean.height * 4]);
    assert.equal(run('input.png', '--scale', '4', '--alpha-threshold', '128').status, 0);
    assert.equal(decodePng(readFileSync(join(directory, 'input.fixed.png'))).width, clean.width);
    assert.equal(run('input.png', '--scale', '0').status, 1);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
