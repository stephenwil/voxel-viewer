/** Per-layer face meshing. */
import type { Grid, Keep, MeshData } from './types';

/**
 * Builds one layer as a closed slab of merged quads: greedy rectangles for
 * the top and bottom, and merged strips for walls that face empty cells or
 * the grid edge. Print coordinates in mm; quads wind counter-clockwise seen
 * from outside. Cells that keep rejects count as empty, so cut faces get walls.
 * With keys (one per cell, like cells), quads merge and are labelled by the
 * cell's key instead of its slot; MeshData.slots then holds the keys.
 */
export function meshLayer(grid: Grid, layer: number, keep?: Keep | null, keys?: Uint8Array | null): MeshData {
  const { nx, ny, width, originX, originY, cells } = grid;
  const z0 = grid.zBounds[layer];
  const z1 = grid.zBounds[layer + 1];
  const base = layer * nx * ny;
  const slotAt = (ix: number, iy: number): number => {
    if (ix < 0 || iy < 0 || ix >= nx || iy >= ny) return 0;
    const i = base + iy * nx + ix;
    const slot = cells[i];
    return slot && keep && !keep(ix, iy, slot, i) ? 0 : slot; // a hidden cell counts as empty
  };
  /** What a shown cell is labelled (and merged) by: its key, or its slot. 0 = not shown. */
  const labelAt = keys
    ? (ix: number, iy: number): number => (slotAt(ix, iy) ? keys[base + iy * nx + ix] || 255 : 0)
    : slotAt;
  const xAt = (ix: number) => originX + ix * width;
  const yAt = (iy: number) => originY + iy * width;

  const positions: number[] = [];
  const normals: number[] = [];
  const slots: number[] = [];
  const indices: number[] = [];
  let quadCount = 0;

  function quad(corners: number[][], normal: number[], slot: number) {
    const first = quadCount * 4;
    for (const corner of corners) {
      positions.push(corner[0], corner[1], corner[2]);
      normals.push(normal[0], normal[1], normal[2]);
      slots.push(slot);
    }
    indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
    quadCount++;
  }

  // Top and bottom: greedy rectangles of one slot (grow along X, then Y).
  const visited = new Uint8Array(nx * ny);
  for (let iy = 0; iy < ny; iy++) {
    for (let ix = 0; ix < nx; ix++) {
      const slot = labelAt(ix, iy);
      if (!slot || visited[iy * nx + ix]) continue;
      let ix1 = ix + 1;
      while (ix1 < nx && labelAt(ix1, iy) === slot && !visited[iy * nx + ix1]) ix1++;
      let iy1 = iy + 1;
      rows: while (iy1 < ny) {
        for (let x = ix; x < ix1; x++) {
          if (labelAt(x, iy1) !== slot || visited[iy1 * nx + x]) break rows;
        }
        iy1++;
      }
      for (let y = iy; y < iy1; y++) visited.fill(1, y * nx + ix, y * nx + ix1);
      const xa = xAt(ix); const xb = xAt(ix1);
      const ya = yAt(iy); const yb = yAt(iy1);
      quad([[xa, ya, z1], [xb, ya, z1], [xb, yb, z1], [xa, yb, z1]], [0, 0, 1], slot);
      quad([[xa, yb, z0], [xb, yb, z0], [xb, ya, z0], [xa, ya, z0]], [0, 0, -1], slot);
    }
  }

  // Walls along X (faces at fixed x, strips merged along Y).
  for (const dir of [1, -1]) {
    for (let ix = 0; ix < nx; ix++) {
      const x = dir > 0 ? xAt(ix + 1) : xAt(ix);
      let iy = 0;
      while (iy < ny) {
        const slot = labelAt(ix, iy);
        if (!slot || slotAt(ix + dir, iy)) { iy++; continue; }
        let iy1 = iy + 1;
        while (iy1 < ny && labelAt(ix, iy1) === slot && !slotAt(ix + dir, iy1)) iy1++;
        const ya = yAt(iy); const yb = yAt(iy1);
        if (dir > 0) quad([[x, ya, z0], [x, yb, z0], [x, yb, z1], [x, ya, z1]], [1, 0, 0], slot);
        else quad([[x, ya, z1], [x, yb, z1], [x, yb, z0], [x, ya, z0]], [-1, 0, 0], slot);
        iy = iy1;
      }
    }
  }

  // Walls along Y (faces at fixed y, strips merged along X).
  for (const dir of [1, -1]) {
    for (let iy = 0; iy < ny; iy++) {
      const y = dir > 0 ? yAt(iy + 1) : yAt(iy);
      let ix = 0;
      while (ix < nx) {
        const slot = labelAt(ix, iy);
        if (!slot || slotAt(ix, iy + dir)) { ix++; continue; }
        let ix1 = ix + 1;
        while (ix1 < nx && labelAt(ix1, iy) === slot && !slotAt(ix1, iy + dir)) ix1++;
        const xa = xAt(ix); const xb = xAt(ix1);
        if (dir > 0) quad([[xb, y, z0], [xa, y, z0], [xa, y, z1], [xb, y, z1]], [0, 1, 0], slot);
        else quad([[xb, y, z1], [xa, y, z1], [xa, y, z0], [xb, y, z0]], [0, -1, 0], slot);
        ix = ix1;
      }
    }
  }

  return {
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    slots: Uint8Array.from(slots),
    indices: Uint32Array.from(indices),
    quadCount,
  };
}
