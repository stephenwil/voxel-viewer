import { expect, test } from 'bun:test';
import { makeCutKeepMm, makeKeep, meshLayer, type MeshData } from '../src/core';
import { makeGrid } from './helpers';

const EPS = 1e-9;

/** Each quad's first vertex position and its normal. */
function quads(mesh: MeshData): { p: number[]; n: number[] }[] {
  const out = [];
  for (let q = 0; q < mesh.quadCount; q++) {
    const v = q * 4;
    out.push({
      p: Array.from(mesh.positions.subarray(v * 3, v * 3 + 3)),
      n: Array.from(mesh.normals.subarray(v * 3, v * 3 + 3)),
    });
  }
  return out;
}

function axisValues(mesh: MeshData, axis: 0 | 1): number[] {
  const out = [];
  for (let i = axis; i < mesh.positions.length; i += 3) out.push(mesh.positions[i]);
  return out;
}

const solid4x2 = () => makeGrid([[[1, 1, 1, 1], [1, 1, 1, 1]]]);

test('no filter gives null', () => {
  expect(makeKeep({ cut: null, slots: null })).toBeNull();
});

test('keep omitted matches today', () => {
  const g = makeGrid([[[1, 1, 0], [1, 2, 2], [0, 2, 1]]]);
  expect(meshLayer(g, 0, null)).toEqual(meshLayer(g, 0));
});

test('cut x keeps the high half and makes a flat wall', () => {
  const keep = makeKeep({ cut: { axis: 'x', index: 2, keepHigh: true }, slots: null });
  const mesh = meshLayer(solid4x2(), 0, keep);
  for (const x of axisValues(mesh, 0)) expect(x).toBeGreaterThanOrEqual(2 - EPS);
  expect(mesh.quadCount).toBe(6);
  expect(quads(mesh).some((q) => q.n.join() === '-1,0,0' && Math.abs(q.p[0] - 2) < EPS)).toBe(true);
});

test('flip keeps the low half', () => {
  const keep = makeKeep({ cut: { axis: 'x', index: 2, keepHigh: false }, slots: null });
  const mesh = meshLayer(solid4x2(), 0, keep);
  for (const x of axisValues(mesh, 0)) expect(x).toBeLessThanOrEqual(2 + EPS);
  expect(quads(mesh).some((q) => q.n.join() === '1,0,0' && Math.abs(q.p[0] - 2) < EPS)).toBe(true);
});

test('cut y', () => {
  const keep = makeKeep({ cut: { axis: 'y', index: 1, keepHigh: true }, slots: null });
  const mesh = meshLayer(makeGrid([[[1, 1], [1, 1], [1, 1], [1, 1]]]), 0, keep);
  expect(mesh.quadCount).toBeGreaterThan(0);
  for (const y of axisValues(mesh, 1)) expect(y).toBeGreaterThanOrEqual(1 - EPS);
});

test('colour filter drops a slot', () => {
  const keep = makeKeep({ cut: null, slots: new Set([2]) });
  const mesh = meshLayer(makeGrid([[[1, 2], [2, 1]]]), 0, keep);
  expect(Array.from(mesh.slots).every((s) => s === 2)).toBe(true);
  // 2 tops + 2 bottoms + every side of both cells (8 walls).
  expect(mesh.quadCount).toBe(12);
});

test('cut and colour combine', () => {
  const keep = makeKeep({ cut: { axis: 'x', index: 2, keepHigh: true }, slots: new Set([2]) });
  const mesh = meshLayer(makeGrid([[[1, 2, 1, 2]]]), 0, keep);
  expect(mesh.quadCount).toBe(6);
  for (const x of axisValues(mesh, 0)) expect(x).toBeGreaterThanOrEqual(3 - EPS);
});

test('empty slot set keeps nothing', () => {
  const keep = makeKeep({ cut: null, slots: new Set() });
  expect(meshLayer(solid4x2(), 0, keep).quadCount).toBe(0);
});

test('cut at the edges', () => {
  const g = solid4x2();
  const all = makeKeep({ cut: { axis: 'x', index: 0, keepHigh: true }, slots: null });
  expect(meshLayer(g, 0, all)).toEqual(meshLayer(g, 0));
  const none = makeKeep({ cut: { axis: 'x', index: g.nx, keepHigh: true }, slots: null });
  expect(meshLayer(g, 0, none).quadCount).toBe(0);
});

test('feature filter keeps only chosen features', () => {
  const g = makeGrid([[[1, 1]]]);
  const featureOf = Uint8Array.from([2, 5]);
  const keep = makeKeep({ cut: null, slots: null, features: new Set([2]), featureOf })!;
  expect(keep(0, 0, 1, 0)).toBe(true);
  expect(keep(1, 0, 1, 1)).toBe(false);
  const mesh = meshLayer(g, 0, keep);
  for (const x of axisValues(mesh, 0)) expect(x).toBeLessThanOrEqual(1 + EPS);
});

test('empty feature set keeps nothing', () => {
  const keep = makeKeep({ cut: null, slots: null, features: new Set(), featureOf: new Uint8Array(8) });
  expect(meshLayer(solid4x2(), 0, keep).quadCount).toBe(0);
});

test('no features filter still gives null', () => {
  expect(makeKeep({ cut: null, slots: null, features: null, featureOf: new Uint8Array(8) })).toBeNull();
});

test('mesh keys label quads by key', () => {
  const g = makeGrid([[[1, 1]]]);
  const mesh = meshLayer(g, 0, null, Uint8Array.from([3, 3]));
  expect(Array.from(mesh.slots).every((s) => s === 3)).toBe(true);
  expect(mesh.quadCount).toBe(6);
  const split = meshLayer(g, 0, null, Uint8Array.from([3, 4]));
  expect(new Set(split.slots)).toEqual(new Set([3, 4]));
  expect(split.quadCount).toBe(10); // two boxes of 5 outside faces each; no wall between same-slot cells
});

test('cut in millimetres keeps cells by their centres', () => {
  const g = makeGrid([[[1, 1, 1, 1]]]); // cells centred at x 0.5, 1.5, 2.5, 3.5
  const high = makeCutKeepMm(g, { axis: 'x', mm: 2, keepHigh: true });
  expect([0, 1, 2, 3].map((ix) => high(ix, 0, 1, ix))).toEqual([false, false, true, true]);
  const low = makeCutKeepMm(g, { axis: 'x', mm: 2.6, keepHigh: false });
  expect([0, 1, 2, 3].map((ix) => low(ix, 0, 1, ix))).toEqual([true, true, true, false]);
  const y = makeCutKeepMm(makeGrid([[[1], [1]]]), { axis: 'y', mm: 1, keepHigh: true });
  expect([y(0, 0, 1, 0), y(0, 1, 1, 1)]).toEqual([false, true]);
});
