/** Normalizing parts and filling the voxel grid with vertical rays. */
import { layerTable } from './layers';
import type { Grid, Part, Size3, VoxelSize } from './types';

export const MAX_CELLS = 25_000_000;

/** Copies parts so their XY bounds are centred on 0 and the lowest point is Z = 0. */
export function normalizeParts(parts: Part[]): { parts: Part[]; size: Size3 } {
  let minX = Infinity; let minY = Infinity; let minZ = Infinity;
  let maxX = -Infinity; let maxY = -Infinity; let maxZ = -Infinity;
  for (const part of parts) {
    const t = part.triangles;
    for (let i = 0; i < t.length; i += 3) {
      if (t[i] < minX) minX = t[i];
      if (t[i] > maxX) maxX = t[i];
      if (t[i + 1] < minY) minY = t[i + 1];
      if (t[i + 1] > maxY) maxY = t[i + 1];
      if (t[i + 2] < minZ) minZ = t[i + 2];
      if (t[i + 2] > maxZ) maxZ = t[i + 2];
    }
  }
  if (!Number.isFinite(minX)) throw new Error('The model has no triangles.');
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const moved = parts.map((part) => {
    const t = new Float32Array(part.triangles.length);
    for (let i = 0; i < t.length; i += 3) {
      t[i] = part.triangles[i] - cx;
      t[i + 1] = part.triangles[i + 1] - cy;
      t[i + 2] = part.triangles[i + 2] - minZ;
    }
    return { ...part, triangles: t };
  });
  return { parts: moved, size: { x: maxX - minX, y: maxY - minY, z: maxZ - minZ } };
}

export function estimateCells(size: Size3, voxelSize: VoxelSize): { nx: number; ny: number; layers: number; cells: number } {
  const nx = Math.max(1, Math.ceil(size.x / voxelSize.width - 1e-9));
  const ny = Math.max(1, Math.ceil(size.y / voxelSize.width - 1e-9));
  const height = size.z > 0 ? size.z : voxelSize.firstLayer;
  const layers = layerTable(height, voxelSize.firstLayer, voxelSize.layerHeight).length - 1;
  return { nx, ny, layers, cells: nx * ny * layers };
}

/**
 * Enlarges a voxel size (keeping its shape) until the model fits MAX_CELLS,
 * so a big model can still be opened and then explored at a coarser size.
 */
export function fitVoxelSize(size: Size3, voxelSize: VoxelSize): { voxelSize: VoxelSize; scaled: boolean } {
  if (estimateCells(size, voxelSize).cells <= MAX_CELLS) return { voxelSize, scaled: false };
  let factor = Math.cbrt(estimateCells(size, voxelSize).cells / MAX_CELLS);
  for (;;) {
    const scaledSize = {
      width: Math.ceil(voxelSize.width * factor * 100) / 100,
      layerHeight: Math.ceil(voxelSize.layerHeight * factor * 100) / 100,
      firstLayer: Math.ceil(voxelSize.firstLayer * factor * 100) / 100,
      fromFile: false,
    };
    if (estimateCells(size, scaledSize).cells <= MAX_CELLS) return { voxelSize: scaledSize, scaled: true };
    factor *= 1.05;
  }
}

export function cellIndex(grid: Pick<Grid, 'nx' | 'ny'>, ix: number, iy: number, layer: number): number {
  return (layer * grid.ny + iy) * grid.nx + ix;
}

export function countBySlot(grid: Pick<Grid, 'cells'>): Record<number, number> {
  const counts: Record<number, number> = {};
  const cells = grid.cells;
  for (let i = 0; i < cells.length; i++) {
    const slot = cells[i];
    if (slot) counts[slot] = (counts[slot] || 0) + 1;
  }
  return counts;
}

/** Buckets each triangle under every column whose centre its XY bounding box covers (CSR layout). */
function bucketTriangles(triangles: Float32Array, nx: number, ny: number, colX: number, colY: number, width: number) {
  const count = triangles.length / 9;
  const ranges = new Int32Array(count * 4);
  const counts = new Int32Array(nx * ny + 1);
  for (let t = 0; t < count; t++) {
    const o = t * 9;
    const minX = Math.min(triangles[o], triangles[o + 3], triangles[o + 6]);
    const maxX = Math.max(triangles[o], triangles[o + 3], triangles[o + 6]);
    const minY = Math.min(triangles[o + 1], triangles[o + 4], triangles[o + 7]);
    const maxY = Math.max(triangles[o + 1], triangles[o + 4], triangles[o + 7]);
    const ix0 = Math.max(0, Math.ceil((minX - colX) / width));
    const ix1 = Math.min(nx - 1, Math.floor((maxX - colX) / width));
    const iy0 = Math.max(0, Math.ceil((minY - colY) / width));
    const iy1 = Math.min(ny - 1, Math.floor((maxY - colY) / width));
    ranges.set([ix0, ix1, iy0, iy1], t * 4);
    for (let iy = iy0; iy <= iy1; iy++) {
      for (let ix = ix0; ix <= ix1; ix++) counts[iy * nx + ix + 1]++;
    }
  }
  for (let i = 1; i < counts.length; i++) counts[i] += counts[i - 1];
  const items = new Int32Array(counts[counts.length - 1]);
  const fill = counts.slice(0, nx * ny);
  for (let t = 0; t < count; t++) {
    const [ix0, ix1, iy0, iy1] = ranges.subarray(t * 4, t * 4 + 4);
    for (let iy = iy0; iy <= iy1; iy++) {
      for (let ix = ix0; ix <= ix1; ix++) items[fill[iy * nx + ix]++] = t;
    }
  }
  return { starts: counts, items };
}

export interface VoxelizeJob {
  grid: Grid;
  totalColumns: number;
  readonly columnsDone: number;
  /** Fills up to maxColumns more columns; true when the grid is complete. */
  run(maxColumns: number): boolean;
}

/**
 * Prepares a voxel grid for normalized parts and returns a job that fills it
 * column by column, so the page can spread the work across frames.
 */
export function createVoxelizer(parts: Part[], size: Size3, voxelSize: VoxelSize): VoxelizeJob {
  const { nx, ny, layers, cells: cellCount } = estimateCells(size, voxelSize);
  if (cellCount > MAX_CELLS) {
    throw new Error(`Too many voxels (${cellCount.toLocaleString('en-GB')}). Choose a larger voxel size.`);
  }
  const width = voxelSize.width;
  const zBounds = layerTable(size.z > 0 ? size.z : voxelSize.firstLayer, voxelSize.firstLayer, voxelSize.layerHeight);
  const mids = new Float64Array(layers);
  for (let k = 0; k < layers; k++) mids[k] = (zBounds[k] + zBounds[k + 1]) / 2;

  const originX = -nx * width / 2;
  const originY = -ny * width / 2;
  const offset = 1e-4 * width; // keeps column lines off exact mesh edges and vertices
  const colX = originX + width / 2 + offset;
  const colY = originY + width / 2 + offset;

  const colors: Record<number, string> = {};
  for (const part of parts) colors[part.slot] = part.color;
  const grid: Grid = {
    nx, ny, layers, width, zBounds, originX, originY,
    cells: new Uint8Array(cellCount), colors, voxelSize: { ...voxelSize },
  };
  const buckets = parts.map((part) => bucketTriangles(part.triangles, nx, ny, colX, colY, width));

  const totalColumns = nx * ny;
  let next = 0;
  let filled = 0;
  /** Crossings of one column: z, and +1 for a face pointing up, -1 down. */
  const crossings: { z: number; up: number }[] = [];

  function fillColumn(column: number) {
    const ix = column % nx;
    const iy = (column - ix) / nx;
    const px = colX + ix * width;
    const py = colY + iy * width;
    for (let p = 0; p < parts.length; p++) {
      const t = parts[p].triangles;
      const { starts, items } = buckets[p];
      crossings.length = 0;
      for (let b = starts[column]; b < starts[column + 1]; b++) {
        const o = items[b] * 9;
        const x1 = t[o]; const y1 = t[o + 1];
        const x2 = t[o + 3]; const y2 = t[o + 4];
        const x3 = t[o + 6]; const y3 = t[o + 7];
        const d = (y2 - y3) * (x1 - x3) + (x3 - x2) * (y1 - y3);
        if (Math.abs(d) < 1e-12) continue; // vertical triangle: a vertical line never crosses it
        const l1 = ((y2 - y3) * (px - x3) + (x3 - x2) * (py - y3)) / d;
        const l2 = ((y3 - y1) * (px - x3) + (x1 - x3) * (py - y3)) / d;
        const l3 = 1 - l1 - l2;
        if (l1 < -1e-9 || l2 < -1e-9 || l3 < -1e-9) continue;
        crossings.push({ z: l1 * t[o + 2] + l2 * t[o + 5] + l3 * t[o + 8], up: d > 0 ? 1 : -1 });
      }
      if (crossings.length < 2) continue;
      crossings.sort((a, b) => a.z - b.z || a.up - b.up);
      // A ray through an edge shared by two triangles of one surface hits both at
      // the same z, facing the same way: count it once. Two faces at the same z
      // facing opposite ways (two shells touching face to face) are a real exit
      // and entry, so both stay.
      let unique = 1;
      for (let i = 1; i < crossings.length; i++) {
        const last = crossings[unique - 1];
        if (crossings[i].z - last.z > 1e-7 || crossings[i].up !== last.up) crossings[unique++] = crossings[i];
      }
      const pairs = unique - (unique % 2); // an open mesh leaves one crossing unpaired: drop it
      const slot = parts[p].slot;
      let k = 0;
      for (let i = 0; i < pairs; i += 2) {
        const bottom = crossings[i].z;
        const top = crossings[i + 1].z;
        while (k < layers && mids[k] < bottom) k++;
        for (let j = k; j < layers && mids[j] < top; j++) {
          const index = (j * ny + iy) * nx + ix;
          if (!grid.cells[index]) filled++;
          grid.cells[index] = slot;
        }
      }
    }
  }

  function run(maxColumns: number): boolean {
    const end = Math.min(totalColumns, next + Math.max(1, maxColumns));
    for (; next < end; next++) fillColumn(next);
    if (next < totalColumns) return false;
    if (filled === 0) throw new Error('No solid voxels found. Is the mesh closed?');
    return true;
  }

  return { grid, totalColumns, run, get columnsDone() { return next; } };
}
