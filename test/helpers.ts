
/** A closed axis-aligned box as a Part (12 outward-facing triangles). */
import { cellIndex, type Grid, type Part } from '../src/core';

export function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, slot = 1, { skipBottom = false } = {}): Part {
  const v = [
    [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
    [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
  ];
  const faces = [
    [0, 2, 1], [0, 3, 2], // bottom (-Z)
    [4, 5, 6], [4, 6, 7], // top (+Z)
    [0, 1, 5], [0, 5, 4], // -Y
    [2, 3, 7], [2, 7, 6], // +Y
    [1, 2, 6], [1, 6, 5], // +X
    [3, 0, 4], [3, 4, 7], // -X
  ].slice(skipBottom ? 2 : 0);
  const triangles = new Float32Array(faces.length * 9);
  faces.forEach((face, i) => face.forEach((vi, j) => triangles.set(v[vi], i * 9 + j * 3)));
  return { name: `box${slot}`, slot, color: '#888888', triangles };
}

/** A hand-built grid: slots is an array of layers, each an array of rows (iy) of slots (ix). */
export function makeGrid(slots: number[][][], width = 1, zBounds?: number[]): Grid {
  const layers = slots.length;
  const ny = slots[0].length;
  const nx = slots[0][0].length;
  const grid: Grid = {
    nx, ny, layers, width,
    zBounds: Float64Array.from(zBounds || Array.from({ length: layers + 1 }, (_, k) => k)),
    originX: 0, originY: 0,
    cells: new Uint8Array(nx * ny * layers),
    colors: {},
    voxelSize: { width, layerHeight: 1, firstLayer: 1 },
  };
  slots.forEach((rows, k) => rows.forEach((row, iy) => row.forEach((slot, ix) => {
    grid.cells[cellIndex(grid, ix, iy, k)] = slot;
  })));
  return grid;
}
