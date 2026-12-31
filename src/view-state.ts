/** Pure maths for exploring: layer range, cut position, playback. */
import type { Keep } from './core';

/** Layers shown, 0-based and inclusive. */
export interface LayerRange { from: number; to: number }

const clamp = (value: number, layers: number) => Math.min(layers - 1, Math.max(0, Math.round(value)));

/** Moves From; it can't pass To. In one-layer mode both move together. */
export function setFrom(r: LayerRange, from: number, layers: number, oneLayer: boolean): LayerRange {
  const f = clamp(from, layers);
  return oneLayer ? { from: f, to: f } : { from: Math.min(f, r.to), to: r.to };
}

/** Moves To; it can't go below From. In one-layer mode both move together. */
export function setTo(r: LayerRange, to: number, layers: number, oneLayer: boolean): LayerRange {
  const t = clamp(to, layers);
  return oneLayer ? { from: t, to: t } : { from: r.from, to: Math.max(t, r.from) };
}

/** Turning one-layer mode on collapses the range to From. */
export function setOneLayer(r: LayerRange, on: boolean): LayerRange {
  return on ? { from: r.from, to: r.from } : r;
}

/** The cut starts in the middle of the model. */
export function defaultCutIndex(cells: number): number {
  return Math.floor(cells / 2);
}

/** Where a cut at a cell index sits, in model mm. */
export function cutPositionMm(origin: number, width: number, index: number): number {
  return origin + index * width;
}

/** The top layer shown after elapsedMs of playback from From towards To. */
export function playbackTop(from: number, to: number, elapsedMs: number, layersPerSecond: number): { top: number; done: boolean } {
  const top = from + Math.floor((elapsedMs * layersPerSecond) / 1000);
  return top >= to ? { top: to, done: true } : { top, done: false };
}

/** Whether a voxel is shown by the layer range and the keep test. */
export function voxelShown(r: LayerRange, keep: Keep | null, ix: number, iy: number, layer: number, slot: number, i: number): boolean {
  if (layer < r.from || layer > r.to) return false;
  return !keep || keep(ix, iy, slot, i);
}

/** A print time for labels: "42 s", "21 m 05 s", "1 h 02 m". */
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const pad = (n: number) => String(n).padStart(2, '0');
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} m ${pad(s % 60)} s`;
  return `${Math.floor(s / 3600)} h ${pad(Math.floor((s % 3600) / 60))} m`;
}

/** The speed slider (1..20) in moves per second while G-code is open: 25 up to about 190,000. */
export function movesPerSecond(speed: number): number {
  return Math.round(25 * 1.6 ** (speed - 1));
}

/** Where move playback is after elapsedMs: moves done, from startMove up to endMove. */
export function playbackMove(startMove: number, endMove: number, elapsedMs: number, mps: number): { move: number; done: boolean } {
  const move = startMove + Math.floor((elapsedMs * mps) / 1000);
  return move >= endMove ? { move: endMove, done: true } : { move, done: false };
}

/** The layer whose [zBounds[k], zBounds[k+1]) holds z, clamped to the first and last layers. */
export function layerContaining(zBounds: Float64Array, z: number): number {
  const layers = zBounds.length - 1;
  for (let k = 0; k < layers; k++) if (z < zBounds[k + 1]) return k;
  return Math.max(0, layers - 1);
}

/**
 * "Show face up": turns the whole stack over about the front-to-back axis (as
 * you'd turn a coaster over in your hand, so the face reads upright from the
 * usual view) and lifts it by its height, so the side printed on the bed is on
 * top and the stack still rests on the bed. Print X runs the other way.
 * stackTop includes layer spacing.
 */
export function flipPlacement(faceUp: boolean, stackTop: number): { rotationZ: number; y: number } {
  return faceUp ? { rotationZ: Math.PI, y: stackTop } : { rotationZ: 0, y: 0 };
}

/** Text for the layer marker on layer k (0-based): its number, thickness and height band. */
export function markerText(zBounds: Float64Array, k: number): { title: string; detail: string } {
  const z0 = zBounds[k];
  const z1 = zBounds[k + 1];
  const mm = (v: number) => v.toFixed(2);
  return {
    title: `Layer ${k + 1} of ${zBounds.length - 1}`,
    detail: `${mm(z1 - z0)} mm thick · z ${mm(z0)}–${mm(z1)} mm`,
  };
}
