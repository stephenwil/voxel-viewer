import { test } from 'bun:test';
import assert from 'node:assert/strict';
import * as VoxelCore from '../src/core';

const near = (actual: number, expected: number, eps = 1e-6) =>
  assert.ok(Math.abs(actual - expected) < eps, `${actual} ≉ ${expected}`);

test('multi-layer table with thicker first layer', () => {
  const z = VoxelCore.layerTable(4.8, 0.25, 0.2);
  assert.equal(z.length, 25);
  assert.equal(z[0], 0);
  assert.equal(z[1], 0.25);
  near(z[2], 0.45);
  near(z[23], 4.65);
  assert.equal(z[24], 4.8);
});

test('uniform exact multiple', () => {
  const z = VoxelCore.layerTable(1.0, 0.2, 0.2);
  assert.equal(z.length, 6);
  assert.equal(z[5], 1.0);
});

test('thinner than first layer', () => {
  assert.deepEqual(Array.from(VoxelCore.layerTable(0.1, 0.25, 0.2)), [0, 0.1]);
});

test('defaults', () => {
  assert.deepEqual(VoxelCore.defaultVoxelSize(null),
    { width: 0.4, layerHeight: 0.2, firstLayer: 0.2, fromFile: false });
  assert.deepEqual(VoxelCore.defaultVoxelSize({ nozzle: 0.4, layerHeight: 0.2, firstLayer: 0.25 }),
    { width: 0.4, layerHeight: 0.2, firstLayer: 0.25, fromFile: true });
});

test('layer range', () => {
  assert.deepEqual(VoxelCore.layerHeightRange(0.4), { min: 0.1, max: 0.32 });
  assert.deepEqual(VoxelCore.layerHeightRange(0.25), { min: 0.06, max: 0.2 });
});

test('cell limit constant', () => {
  assert.equal(VoxelCore.MAX_CELLS, 25000000);
});
