/** Turning a toolpath's beads into voxels on the usual grid. */
import { PRIME_TOWER } from './features';
import { MAX_CELLS } from './voxelize';
import type { GcodeGrid, Toolpath } from './types';

const DEFAULT_COLORS = ['#F3F3EC', '#00A66F', '#292A2A', '#E11D48', '#2563EB', '#F59E0B', '#A855F7', '#14B8A6'];

/** Bounding box of the printing moves that pass the test, each widened by half its bead. */
function bounds(tp: Toolpath, include: (i: number) => boolean) {
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  for (let i = 0; i < tp.count; i++) {
    if (!tp.printing[i] || !include(i)) continue;
    const r = tp.width[i] / 2;
    minX = Math.min(minX, tp.x0[i] - r, tp.x1[i] - r);
    maxX = Math.max(maxX, tp.x0[i] + r, tp.x1[i] + r);
    minY = Math.min(minY, tp.y0[i] - r, tp.y1[i] - r);
    maxY = Math.max(maxY, tp.y0[i] + r, tp.y1[i] + r);
  }
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
}

/** Where the grid sits: the object (prime tower excluded) centred on 0, every printed move inside. */
function layout(tp: Toolpath, width: number) {
  const all = bounds(tp, () => true);
  if (!all) throw new Error('No printed moves found in this file.');
  const object = bounds(tp, (i) => tp.feature[i] !== PRIME_TOWER) ?? all;
  const offsetX = (object.minX + object.maxX) / 2;
  const offsetY = (object.minY + object.maxY) / 2;
  const originX = Math.floor((all.minX - offsetX) / width) * width - width;
  const originY = Math.floor((all.minY - offsetY) / width) * width - width;
  const nx = Math.ceil((all.maxX - offsetX + width - originX) / width);
  const ny = Math.ceil((all.maxY - offsetY + width - originY) / width);
  return { object, offsetX, offsetY, originX, originY, nx, ny };
}

/**
 * The voxel width to use: the one asked for, or (when the print would need
 * more than MAX_CELLS) the smallest wider one, in 0.01 mm steps, that fits.
 */
export function fitToolpathWidth(tp: Toolpath, width: number): { width: number; scaled: boolean } {
  const cells = (w: number) => { const { nx, ny } = layout(tp, w); return nx * ny * tp.layers.length; };
  if (cells(width) <= MAX_CELLS) return { width, scaled: false };
  let factor = Math.sqrt(cells(width) / MAX_CELLS);
  for (;;) {
    const w = Math.ceil(width * factor * 100) / 100;
    if (cells(w) <= MAX_CELLS) return { width: w, scaled: true };
    factor *= 1.05;
  }
}

/**
 * A cell is filled by a printing move when its centre is within half the bead
 * width of the move's line; the first move to reach a cell keeps it. The
 * object (prime tower excluded) is centred on 0 so it lines up with a model grid.
 */
export function voxelizeToolpath(tp: Toolpath, width: number, onProgress?: (fraction: number) => void): GcodeGrid {
  const { object, offsetX, offsetY, originX, originY, nx, ny } = layout(tp, width);
  const layers = tp.layers.length;
  const cellCount = nx * ny * layers;
  if (cellCount > MAX_CELLS) {
    throw new Error(`Too many voxels (${cellCount.toLocaleString('en-GB')}). Choose a larger voxel size.`);
  }

  const cells = new Uint8Array(cellCount);
  const move = new Uint32Array(cellCount);
  const feature = new Uint8Array(cellCount);
  const colors: Record<number, string> = {};

  for (let i = 0; i < tp.count; i++) {
    if (onProgress && i % 10000 === 0) onProgress(i / tp.count);
    if (!tp.printing[i]) continue;
    const tool = tp.tool[i];
    colors[tool + 1] ??= tp.colors[tool] || DEFAULT_COLORS[tool % DEFAULT_COLORS.length];
    const ax = tp.x0[i] - offsetX; const ay = tp.y0[i] - offsetY;
    const bx = tp.x1[i] - offsetX; const by = tp.y1[i] - offsetY;
    const r = tp.width[i] / 2 + 1e-6;
    const r2 = r * r;
    const dx = bx - ax; const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const ix0 = Math.max(0, Math.ceil((Math.min(ax, bx) - r - originX) / width - 0.5));
    const ix1 = Math.min(nx - 1, Math.floor((Math.max(ax, bx) + r - originX) / width - 0.5));
    const iy0 = Math.max(0, Math.ceil((Math.min(ay, by) - r - originY) / width - 0.5));
    const iy1 = Math.min(ny - 1, Math.floor((Math.max(ay, by) + r - originY) / width - 0.5));
    const base = tp.layer[i] * nx * ny;
    for (let iy = iy0; iy <= iy1; iy++) {
      const py = originY + (iy + 0.5) * width;
      for (let ix = ix0; ix <= ix1; ix++) {
        const c = base + iy * nx + ix;
        if (cells[c]) continue;
        const px = originX + (ix + 0.5) * width;
        const s = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
        const ex = ax + s * dx - px; const ey = ay + s * dy - py;
        if (ex * ex + ey * ey > r2) continue;
        cells[c] = tool + 1;
        move[c] = i + 1;
        feature[c] = tp.feature[i];
      }
    }
  }
  onProgress?.(1);

  const zBounds = new Float64Array(layers + 1);
  tp.layers.forEach((layer, k) => { zBounds[k + 1] = layer.z; });
  return {
    nx, ny, layers, width, zBounds, originX, originY, cells, colors,
    voxelSize: { width, layerHeight: tp.settings.layerHeight ?? 0.2, firstLayer: tp.layers[0].height, fromFile: true },
    move, feature, offsetX, offsetY,
    objectSize: { x: object.maxX - object.minX, y: object.maxY - object.minY, z: zBounds[layers] },
  };
}

/** Colour keys by feature (the feature id per cell). */
export function featureKeys(g: GcodeGrid): Uint8Array {
  return g.feature;
}

/** Colour keys by order: 1..bands through each layer's printed cells, first to last move (0 = empty). */
export function orderKeys(g: GcodeGrid, bands = 32): Uint8Array {
  const keys = new Uint8Array(g.cells.length);
  const perLayer = g.nx * g.ny;
  for (let k = 0; k < g.layers; k++) {
    const start = k * perLayer;
    let lo = Infinity; let hi = -Infinity;
    for (let c = start; c < start + perLayer; c++) {
      const m = g.move[c];
      if (!m) continue;
      if (m < lo) lo = m;
      if (m > hi) hi = m;
    }
    if (lo > hi) continue;
    for (let c = start; c < start + perLayer; c++) {
      const m = g.move[c];
      if (m) keys[c] = hi > lo ? 1 + Math.round(((m - lo) * (bands - 1)) / (hi - lo)) : 1;
    }
  }
  return keys;
}

/** The layer a move belongs to (binary search over the layers' move ranges). */
export function layerOfMove(tp: Toolpath, m: number): number {
  const layers = tp.layers;
  let lo = 0; let hi = layers.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (layers[mid].firstMove <= m) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}
