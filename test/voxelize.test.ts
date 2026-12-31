import { test } from 'bun:test';
import assert from 'node:assert/strict';
import * as VoxelCore from '../src/core';
import { box } from './helpers';

function voxelize(parts: VoxelCore.Part[], voxelSize: VoxelCore.VoxelSize) {
  const { parts: normalized, size } = VoxelCore.normalizeParts(parts);
  const job = VoxelCore.createVoxelizer(normalized, size, voxelSize);
  job.run(Infinity);
  return job.grid;
}

const SIZE_05 = { width: 0.5, layerHeight: 0.25, firstLayer: 0.25 };

test('cube 1mm at 0.5 x 0.25', () => {
  const grid = voxelize([box(0, 0, 0, 1, 1, 1)], SIZE_05);
  assert.equal(grid.nx, 2);
  assert.equal(grid.ny, 2);
  assert.equal(grid.layers, 4);
  assert.deepEqual(VoxelCore.countBySlot(grid), { 1: 16 });
});

test('stacked boxes keep their slots', () => {
  const grid = voxelize([box(0, 0, 0, 1, 1, 0.5, 3), box(0, 0, 0.5, 1, 1, 1, 2)], SIZE_05);
  for (let layer = 0; layer < 4; layer++) {
    for (let iy = 0; iy < 2; iy++) {
      for (let ix = 0; ix < 2; ix++) {
        assert.equal(grid.cells[VoxelCore.cellIndex(grid, ix, iy, layer)], layer < 2 ? 3 : 2);
      }
    }
  }
});

test('overlap later wins', () => {
  const grid = voxelize([box(0, 0, 0, 1, 1, 1, 1), box(0, 0, 0, 1, 1, 1, 2)], SIZE_05);
  assert.deepEqual(VoxelCore.countBySlot(grid), { 2: 16 });
});

test('normalize centres XY and puts the bottom on Z = 0', () => {
  const { parts, size } = VoxelCore.normalizeParts([box(100, 100, 5, 101, 101, 6)]);
  assert.deepEqual(size, { x: 1, y: 1, z: 1 });
  const t = parts[0].triangles;
  let minX = Infinity; let maxX = -Infinity; let minY = Infinity; let maxY = -Infinity; let minZ = Infinity; let maxZ = -Infinity;
  for (let i = 0; i < t.length; i += 3) {
    minX = Math.min(minX, t[i]); maxX = Math.max(maxX, t[i]);
    minY = Math.min(minY, t[i + 1]); maxY = Math.max(maxY, t[i + 1]);
    minZ = Math.min(minZ, t[i + 2]); maxZ = Math.max(maxZ, t[i + 2]);
  }
  assert.deepEqual([minX, maxX, minY, maxY, minZ, maxZ], [-0.5, 0.5, -0.5, 0.5, 0, 1]);
});

test('open mesh does not fill below the mesh', () => {
  // Box without its bottom face, standing on a closed plinth: the open box
  // must not leak into the plinth layers or below.
  const grid = voxelize([
    box(0, 0, 0, 1, 1, 0.5, 2),
    box(0, 0, 0.5, 1, 1, 1, 1, { skipBottom: true }),
  ], SIZE_05);
  for (let layer = 0; layer < 2; layer++) {
    assert.equal(grid.cells[VoxelCore.cellIndex(grid, 0, 0, layer)], 2);
  }
});

test('a lone triangle has no solid voxels', () => {
  const triangle = { name: 't', slot: 1, color: '#888888', triangles: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 1]) };
  const { parts, size } = VoxelCore.normalizeParts([triangle]);
  const job = VoxelCore.createVoxelizer(parts, size, SIZE_05);
  assert.throws(() => job.run(Infinity), /No solid voxels found/);
});

test('cell limit', () => {
  const { parts, size } = VoxelCore.normalizeParts([box(0, 0, 0, 1000, 1000, 100)]);
  assert.throws(
    () => VoxelCore.createVoxelizer(parts, size, { width: 0.1, layerHeight: 0.1, firstLayer: 0.1 }),
    /Too many voxels/);
});

test('estimateCells', () => {
  const estimate = VoxelCore.estimateCells({ x: 100, y: 100, z: 4.8 }, { width: 0.4, layerHeight: 0.2, firstLayer: 0.25 });
  assert.deepEqual(estimate, { nx: 250, ny: 250, layers: 24, cells: 1500000 });
});

test('run in chunks matches one run', () => {
  const parts = [box(0, 0, 0, 2, 1.5, 1, 1), box(0.5, 0.5, 1, 1.5, 1, 1.5, 2)];
  const whole = voxelize(parts, SIZE_05);
  const { parts: normalized, size } = VoxelCore.normalizeParts(parts);
  const job = VoxelCore.createVoxelizer(normalized, size, SIZE_05);
  let steps = 0;
  while (!job.run(1)) steps++;
  assert.ok(steps > 1);
  assert.deepEqual(Array.from(job.grid.cells), Array.from(whole.cells));
});

test('fitVoxelSize enlarges voxels so a big model fits the cell limit', () => {
  const size = { x: 300, y: 300, z: 300 };
  const base = { width: 0.4, layerHeight: 0.2, firstLayer: 0.2, fromFile: false };
  const { voxelSize, scaled } = VoxelCore.fitVoxelSize(size, base);
  assert.equal(scaled, true);
  assert.ok(VoxelCore.estimateCells(size, voxelSize).cells <= VoxelCore.MAX_CELLS);
  assert.ok(voxelSize.width > 0.4);
  assert.ok(Math.abs(voxelSize.layerHeight / voxelSize.width - 0.5) < 0.05, 'keeps the voxel shape');
  assert.doesNotThrow(() => VoxelCore.createVoxelizer([], size, voxelSize));
});

test('fitVoxelSize leaves a model that fits unchanged', () => {
  const base = { width: 0.4, layerHeight: 0.2, firstLayer: 0.25, fromFile: true };
  const result = VoxelCore.fitVoxelSize({ x: 100, y: 100, z: 4.8 }, base);
  assert.equal(result.scaled, false);
  assert.deepEqual(result.voxelSize, base);
});

test('two shells stacked in one part, touching face to face, fill the whole height', () => {
  // Two stacked shells (0–0.65 and 0.65–3.5) joined in one mesh.
  const base = box(0, 0, 0, 2, 2, 0.65, 2);
  const slab = box(0, 0, 0.65, 2, 2, 3.5, 2);
  const joined = new Float32Array(base.triangles.length + slab.triangles.length);
  joined.set(base.triangles);
  joined.set(slab.triangles, base.triangles.length);
  const grid = voxelize([{ ...base, triangles: joined }], { width: 0.5, layerHeight: 0.2, firstLayer: 0.25 });
  const perLayer = grid.nx * grid.ny;
  for (let k = 0; k < grid.layers; k++) {
    const filled = grid.cells.subarray(k * perLayer, (k + 1) * perLayer).filter(Boolean).length;
    assert.equal(filled, perLayer, `layer ${k + 1} at z ${grid.zBounds[k + 1]}`);
  }
});
