import { expect, test } from 'bun:test';
import { strToU8, zipSync } from 'fflate';
import { featureId, parseGcode, PRIME_TOWER, type Toolpath } from '../src/core';
import { gcodeText, isGcodeName } from '../src/gcode-file';

const fixture = (name: string) => Bun.file(new URL(`./fixtures/${name}`, import.meta.url)).text();
const square = await fixture('square.gcode');
const squareM82 = await fixture('square-m82.gcode');
const arc = await fixture('arc.gcode');
const toolchange = await fixture('toolchange.gcode');
const nocomments = await fixture('nocomments.gcode');

const indices = (tp: Toolpath) => [...Array(tp.count).keys()];
const printed = (tp: Toolpath) => indices(tp).filter((i) => tp.printing[i]);
const length = (tp: Toolpath, i: number) => Math.hypot(tp.x1[i] - tp.x0[i], tp.y1[i] - tp.y0[i]);

test('square: layers, features, colours, settings', () => {
  const tp = parseGcode(square);
  expect(tp.layers.map((l) => [l.z, l.height])).toEqual([[0.2, 0.2], [0.4, 0.2]]);
  expect(tp.colors).toEqual(['#FF0000', '#00FF00']);
  expect(tp.settings).toMatchObject({ printerModel: 'Test Printer', nozzle: 0.4, layerHeight: 0.2, firstLayer: 0.2, estimatedSeconds: 60 });
  const p = printed(tp);
  expect(p.length).toBe(10); // 4 wall sides + 1 infill line, per layer
  expect(p.filter((i) => tp.feature[i] === featureId('Outer wall')).length).toBe(8);
  expect(p.filter((i) => tp.feature[i] === featureId('Sparse infill')).length).toBe(2);
  expect(tp.width[p[0]]).toBeCloseTo(0.42);
  expect(tp.width[p[4]]).toBeCloseTo(0.45);
  // The start G-code purge (before the first layer) is dropped.
  expect(indices(tp).some((i) => tp.x1[i] === 50)).toBe(false);
  // Layer move ranges cover every move in order.
  expect(tp.layers[0].firstMove).toBe(0);
  expect(tp.layers[0].endMove).toBe(tp.layers[1].firstMove);
  expect(tp.layers[1].endMove).toBe(tp.count);
  for (const i of indices(tp)) expect(tp.layer[i]).toBe(i < tp.layers[1].firstMove ? 0 : 1);
});

test('retract and unretract are not printing moves', () => {
  const tp = parseGcode(square);
  for (const i of printed(tp)) expect(length(tp, i)).toBeGreaterThan(0);
  for (const i of indices(tp)) if (!tp.printing[i]) expect(tp.width[i]).toBe(0);
});

test('M82 with G92 gives the same printing moves as M83', () => {
  const a = parseGcode(square);
  const b = parseGcode(squareM82);
  const shape = (tp: Toolpath) => printed(tp).map((i) => [tp.x0[i], tp.y0[i], tp.x1[i], tp.y1[i], tp.layer[i]]);
  expect(shape(b)).toEqual(shape(a));
});

test('arc is split into pieces along a radius-5 half circle', () => {
  const tp = parseGcode(arc);
  const pieces = printed(tp).slice(1); // after the straight line
  expect(pieces.length).toBeGreaterThanOrEqual(18);
  for (const i of pieces) {
    expect(Math.hypot(tp.x1[i] - 5, tp.y1[i])).toBeCloseTo(5, 2);
    expect(tp.width[i]).toBeCloseTo(0.42);
  }
  // Clockwise from (10, 0) to (0, 0) about (5, 0) passes below the X axis.
  expect(Math.min(...pieces.map((i) => tp.y1[i]))).toBeCloseTo(-5, 1);
  const last = pieces[pieces.length - 1];
  expect(tp.x1[last]).toBeCloseTo(0, 5);
  expect(tp.y1[last]).toBeCloseTo(0, 5);
});

test('tool change: prime tower inside the block, slot by tool', () => {
  const tp = parseGcode(toolchange);
  const tower = indices(tp).find((i) => tp.x1[i] === 20 && tp.y1[i] === 20)!;
  expect(tp.printing[tower]).toBe(1);
  expect(tp.feature[tower]).toBe(PRIME_TOWER);
  expect(tp.tool[tower]).toBe(1);
  expect(tp.width[tower]).toBeCloseTo(0.5);
  const last = tp.count - 1;
  expect(tp.tool[last]).toBe(1);
  expect(tp.feature[last]).toBe(featureId('Outer wall'));
  expect(tp.tool[printed(tp)[0]]).toBe(0);
});

test('no layer comments: layers from Z, Z-hop ignored', () => {
  const tp = parseGcode(nocomments);
  expect(tp.layers.map((l) => l.z)).toEqual([0.2, 0.4]);
  expect(tp.layers[0].height).toBeCloseTo(0.2, 6);
  expect(tp.layers[1].height).toBeCloseTo(0.2, 6);
  expect(printed(tp).map((i) => tp.layer[i])).toEqual([0, 0, 1]);
});

test('width from extrusion when the file gives none', () => {
  const tp = parseGcode(nocomments);
  // 0.4 mm of 1.75 mm filament over 10 mm at 0.2 mm layers: 0.4 * 2.405 / (10 * 0.2) = 0.48 mm.
  expect(tp.width[printed(tp)[0]]).toBeCloseTo(0.481, 2);
});

test('times rise and pin to M73 marks', () => {
  const tp = parseGcode(square);
  for (let i = 1; i < tp.count; i++) expect(tp.tEnd[i]).toBeGreaterThanOrEqual(tp.tEnd[i - 1]);
  expect(tp.tEnd[tp.count - 1]).toBeCloseTo(60, 0);
  expect(tp.tEnd[tp.layers[0].endMove - 1]).toBeCloseTo(30, 0);
});

test('times without marks are distance over feed rate', () => {
  const tp = parseGcode(arc);
  // travel 0 mm, then 10 mm at 1200 mm/min = 0.5 s, then the half circle (5π mm) = 0.785 s.
  expect(tp.tEnd[tp.count - 1]).toBeCloseTo(0.5 + (5 * Math.PI) / 20, 1);
});

test('no printed moves throws', () => {
  expect(() => parseGcode('G28\nG1 X10 F600\n')).toThrow('No printed moves found in this file.');
  expect(() => parseGcode('hello world')).toThrow('No printed moves found in this file.');
});

test('featureId maps OrcaSlicer and Bambu names', () => {
  expect(featureId('Internal Bridge')).toBe(featureId('Bridge'));
  expect(featureId('Custom')).toBe(featureId('Other'));
  expect(featureId(' Outer wall')).toBe(featureId('Outer wall'));
  expect(featureId('outer wall')).toBe(featureId('Outer wall'));
  expect(featureId('Brim')).toBe(featureId('Skirt/brim'));
  expect(featureId('Support interface')).toBe(featureId('Support'));
  expect(featureId('Prime tower')).toBe(PRIME_TOWER);
  expect(featureId('Outer wall')).not.toBe(featureId('Inner wall'));
});

test('progress is reported', () => {
  const seen: number[] = [];
  parseGcode(square, (f) => seen.push(f));
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.every((f) => f >= 0 && f <= 1)).toBe(true);
  expect(seen[seen.length - 1]).toBe(1);
});

test('isGcodeName', () => {
  for (const name of ['a.gcode', 'B.GCODE', 'x.gco', 'plate.gcode.3mf', 'P.GCODE.3MF']) expect(isGcodeName(name)).toBe(true);
  for (const name of ['a.3mf', 'a.stl', 'gcode', 'a.gcode.zip']) expect(isGcodeName(name)).toBe(false);
});

test('gcodeText reads plain G-code and the G-code inside a .gcode.3mf', () => {
  const plain = new TextEncoder().encode(square).buffer as ArrayBuffer;
  expect(gcodeText('a.gcode', plain)).toBe(square);
  const zip = zipSync({ '3D/3dmodel.model': strToU8('<model/>'), 'Metadata/plate_1.gcode': strToU8(square) });
  expect(gcodeText('a.gcode.3mf', zip.buffer as ArrayBuffer)).toBe(square);
  const empty = zipSync({ '3D/3dmodel.model': strToU8('<model/>') });
  expect(() => gcodeText('a.gcode.3mf', empty.buffer as ArrayBuffer)).toThrow('This file has no sliced G-code inside.');
});

test('built-in sample multicolor-arch.gcode parses and voxelizes with all key features', async () => {
  const { readFileSync } = await import('node:fs');
  const { voxelizeToolpath } = await import('../src/core/gcode-voxels');
  const text = readFileSync(new URL('../public/samples/multicolor-arch.gcode', import.meta.url), 'utf8');
  const tp = parseGcode(text);
  expect(tp.layers.length).toBe(48);
  expect(tp.colors.length).toBe(4);
  expect(tp.settings.nozzle).toBeCloseTo(0.4, 6);
  expect(tp.settings.layerHeight).toBeCloseTo(0.2, 6);

  const feats = new Set<number>();
  for (let i = 0; i < tp.count; i++) if (tp.printing[i]) feats.add(tp.feature[i]);
  for (const name of ['Outer wall', 'Inner wall', 'Overhang wall', 'Bottom surface', 'Sparse infill', 'Bridge', 'Internal solid infill', 'Top surface', 'Prime tower']) {
    expect(feats.has(featureId(name))).toBe(true);
  }

  const grid = voxelizeToolpath(tp, tp.settings.nozzle ?? 0.4);
  expect(grid.layers).toBe(48);
  expect(Object.keys(grid.colors).length).toBe(4);
});
