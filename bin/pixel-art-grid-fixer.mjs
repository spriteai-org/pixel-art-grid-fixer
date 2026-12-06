#!/usr/bin/env node
import { readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { basename, dirname, extname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { decodePng, encodePng } from '../src/png.mjs';
import { detectGrid, quantize, removeCheckerboard, snapGrid, upscale } from '../src/grid.mjs';

const help = [
  'Usage: pixel-art-grid-fixer <input.png> [-o output.png]',
  '  --remove-checkerboard      Remove a border-connected gray/white checkerboard',
  '  --auto-grid                Detect grid size and offset (default)',
  '  --scale <N>                Set a grid size explicitly, anchored at the image origin',
  '  --colors <N>               Limit the opaque RGB palette',
  '  --alpha-threshold <0-255>  Alpha cutoff (default: 128)',
  '  --upscale <N>              Nearest-neighbor output multiplier (default: 1)',
].join('\n');

function integer(value, label, min, max = Number.MAX_SAFE_INTEGER) {
  const number = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(number) || number < min || number > max) {
    throw new Error(label + ' must be an integer between ' + min + ' and ' + max + '.');
  }
  return number;
}

function writePng(path, bytes) {
  const temp = join(dirname(path), '.' + basename(path) + '.' + randomUUID() + '.tmp');
  try {
    writeFileSync(temp, bytes, { flag: 'wx' });
    renameSync(temp, path);
  } catch (error) {
    try { unlinkSync(temp); } catch (cleanup) { if (cleanup.code !== 'ENOENT') throw cleanup; }
    throw error;
  }
}

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      output: { type: 'string', short: 'o' },
      'remove-checkerboard': { type: 'boolean' },
      'auto-grid': { type: 'boolean' },
      scale: { type: 'string' },
      colors: { type: 'string' },
      'alpha-threshold': { type: 'string', default: '128' },
      upscale: { type: 'string', default: '1' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    console.log(help);
  } else {
    if (positionals.length !== 1) throw new Error('Supply exactly one input PNG. See --help.');
    const [input] = positionals;
    const suffix = extname(input);
    const output = values.output ?? join(dirname(input), basename(input, suffix) + '.fixed.png');
    const threshold = integer(values['alpha-threshold'], '--alpha-threshold', 0, 255);
    const colors = values.colors === undefined ? null : integer(values.colors, '--colors', 1, 2 ** 24);
    const scale = values.scale === undefined ? null : integer(values.scale, '--scale', 1);
    const factor = integer(values.upscale, '--upscale', 1);
    const image = decodePng(readFileSync(input));
    const removed = values['remove-checkerboard'] ? removeCheckerboard(image) : 0;
    const grid = scale === null ? detectGrid(image) : { scale, offsetX: 0, offsetY: 0 };
    const snapped = snapGrid(image, grid, threshold);
    if (colors !== null) quantize(snapped, colors);
    const final = upscale(snapped, factor);
    writePng(output, encodePng(final));
    console.log([
      'scale=' + grid.scale, 'offsetX=' + grid.offsetX, 'offsetY=' + grid.offsetY,
      'removed=' + removed, 'output=' + final.width + 'x' + final.height,
    ].join(' '));
  }
} catch (error) {
  console.error('pixel-art-grid-fixer: ' + error.message);
  process.exitCode = 1;
}
