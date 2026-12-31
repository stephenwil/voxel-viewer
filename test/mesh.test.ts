import { test } from 'bun:test';
import assert from 'node:assert/strict';
import * as VoxelCore from '../src/core';
import type { MeshData } from '../src/core';
import { makeGrid } from './helpers';

type V = number[];
function triangles(mesh: MeshData) {
  const out: { p: V; n: V }[][] = [];
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const tri = [0, 1, 2].map((j) => {
      const v = mesh.indices[i + j];
      return { p: Array.from(mesh.positions.subarray(v * 3, v * 3 + 3)), n: Array.from(mesh.normals.subarray(v * 3, v * 3 + 3)) };
    });
    out.push(tri);
  }
  return out;
}

const sub = (a: V, b: V) => a.map((v, i) => v - b[i]);
const cross = (a: V, b: V) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V, b: V) => a.reduce((s, v, i) => s + v * b[i], 0);

test('solid rectangle merges to 6 quads', () => {
  const mesh = VoxelCore.meshLayer(makeGrid([[[1, 1, 1], [1, 1, 1]]]), 0);
  assert.equal(mesh.quadCount, 6);
  assert.equal(mesh.indices.length, 36);
  assert.equal(mesh.positions.length, 6 * 4 * 3);
  assert.equal(mesh.slots.length, 6 * 4);
});

test('checkerboard does not merge across slots', () => {
  const mesh = VoxelCore.meshLayer(makeGrid([[[1, 2], [2, 1]]]), 0);
  // 4 tops + 4 bottoms; outer walls: 8 cell edges on the boundary, no two
  // neighbours share a slot, so 8 side strips; no inner walls (no empty cells).
  assert.equal(mesh.quadCount, 16);
});

test('hole gets inner walls', () => {
  const mesh = VoxelCore.meshLayer(makeGrid([[[1, 1, 1], [1, 0, 1], [1, 1, 1]]]), 0);
  // Inner walls face into the hole: centre (1.5, 1.5).
  const inner = triangles(mesh).filter(([a]) => a.n[2] === 0 &&
    dot(a.n, sub([1.5, 1.5, a.p[2]], a.p)) > 0 &&
    a.p[0] >= 1 && a.p[0] <= 2 && a.p[1] >= 1 && a.p[1] <= 2);
  const directions = new Set(inner.map(([a]) => a.n.join(',')));
  assert.equal(directions.size, 4);
  // tops/bottoms: a ring needs 4 rectangles each with greedy X-then-Y merging.
  assert.equal(mesh.quadCount, 4 + 4 + 4 + 4);
});

test('outward winding', () => {
  const mesh = VoxelCore.meshLayer(makeGrid([[[1, 1, 0], [1, 2, 2], [0, 2, 1]]]), 0);
  for (const [a, b, c] of triangles(mesh)) {
    assert.ok(dot(cross(sub(b.p, a.p), sub(c.p, a.p)), a.n) > 0, `bad winding at ${a.p}`);
  }
});

test('layer z range', () => {
  const grid = makeGrid([[[1]], [[1]], [[1]]], 0.4, [0, 0.25, 0.45, 0.6]);
  const mesh = VoxelCore.meshLayer(grid, 1);
  for (let i = 2; i < mesh.positions.length; i += 3) {
    assert.ok(mesh.positions[i] >= 0.25 - 1e-9 && mesh.positions[i] <= 0.45 + 1e-9);
  }
});

test('empty layer gives an empty mesh', () => {
  const mesh = VoxelCore.meshLayer(makeGrid([[[0, 0]]]), 0);
  assert.equal(mesh.quadCount, 0);
  assert.equal(mesh.indices.length, 0);
});
