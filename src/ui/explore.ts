/** The exploring controls: layer range, one-layer mode, build playback, cut and colour filter. */
import { cellIndex, FEATURES, layerOfMove, makeKeep, type Axis, type CutSpec, type GcodeGrid, type Grid, type Keep, type Toolpath } from '../core';
import { $, fmt } from '../dom';
import { clearSelection, placeOutline, selected } from '../inspect';
import type { HiddenMode, LayerMeshes } from '../layer-meshes';
import { camera, onFrame } from '../scene';
import { app } from '../state';
import {
  cutPositionMm, defaultCutIndex, formatDuration, movesPerSecond, playbackMove, playbackTop, setFrom, setOneLayer as collapse, setTo,
  voxelShown, type LayerRange,
} from '../view-state';

const input = (id: string) => $<HTMLInputElement>(id);

let layers: LayerMeshes;
let grid: Grid | null = null;
let range: LayerRange = { from: 0, to: 0 };
let oneLayer = false;
let speed = 4;
let playback: { start: number; top: number } | null = null;
/** G-code only: moves done (0..count), or null for the whole range. */
let playhead: number | null = null;
let movePlayback: { start: number; startMove: number } | null = null;

const toolpath = (): Toolpath | null => app.toolpath;
let cut: CutSpec | null = null;
let slots: Set<number> | null = null;
let keep: Keep | null = null;
let features: Set<number> | null = null;
let featureOf: Uint8Array | null = null;
let hiddenMode: HiddenMode = 'gone';

/** The layer the playhead is in (-1 before the first move). */
function playheadLayer(tp: Toolpath, move: number): number {
  return move > 0 ? layerOfMove(tp, move - 1) : -1;
}

/** The layers on screen: the range, or From up to the playback's current top (or the playhead's layer). */
export function shownRange(): LayerRange {
  const tp = toolpath();
  if (tp && playhead !== null) return { from: range.from, to: Math.min(range.to, playheadLayer(tp, playhead)) };
  return playback ? { from: range.from, to: playback.top } : range;
}

/** Whether a voxel is on screen now. */
export function isShown(ix: number, iy: number, layer: number): boolean {
  if (!grid) return false;
  const i = cellIndex(grid, ix, iy, layer);
  if (playhead !== null && toolpath() && (grid as GcodeGrid).move[i] > playhead) return false;
  return voxelShown(shownRange(), keep, ix, iy, layer, grid.cells[i], i);
}

/** What the explore controls are set to (for the testing hook). */
export function exploreState() {
  return { range: { ...range }, oneLayer, hiddenMode, playing: Boolean(playback || movePlayback), speed, playhead, cut: cut && { ...cut }, slots: slots && [...slots], features: features && [...features] };
}

function labelFor(k: number): string {
  return `L${k + 1} · ${fmt(grid!.zBounds[k + 1])} mm`;
}

/** The move slider and its label (G-code only). */
function renderMoves(tp: Toolpath): void {
  const slider = input('move-slider');
  slider.max = String(tp.count);
  slider.value = String(playhead ?? tp.count);
  if (playhead === null) {
    $('move-label').textContent = `All ${tp.count.toLocaleString('en-GB')} moves`;
  } else if (playhead === 0) {
    $('move-label').textContent = `Move 0 of ${tp.count.toLocaleString('en-GB')} · not started`;
  } else {
    const i = playhead - 1;
    const feature = FEATURES[tp.feature[i] - 1]?.name ?? '';
    $('move-label').textContent = `Move ${playhead.toLocaleString('en-GB')} of ${tp.count.toLocaleString('en-GB')} · L${tp.layer[i] + 1} · ` +
      `${tp.printing[i] ? feature : 'travel'} · ${formatDuration(tp.tEnd[i])} (approx.)`;
  }
}

export type CutMm = { axis: Axis; mm: number; keepHigh: boolean };
type ShownListener = (shown: LayerRange, playhead: number | null, cut: CutMm | null) => void;
const shownListeners: ShownListener[] = [];
/** Called whenever the shown layers or the playhead change (e.g. for the path lines). */
export function onShownChange(listener: ShownListener): void {
  shownListeners.push(listener);
}

/** Pushes the shown range to the meshes, labels and selection. */
function apply(): void {
  if (!grid) return;
  const shown = shownRange();
  layers.setRange(shown.from, shown.to);
  const tp = toolpath();
  if (tp) {
    const top = playhead === null ? -1 : playheadLayer(tp, playhead);
    const partial = playhead !== null && top >= range.from && top <= range.to && playhead < tp.layers[top].endMove;
    const moves = (grid as GcodeGrid).move;
    const m = playhead ?? 0;
    layers.setTopKeep(partial ? top : null, partial ? (_ix, _iy, _slot, i) => moves[i] <= m : null);
    renderMoves(tp);
  }
  input('from-slider').value = String(range.from + 1);
  input('to-slider').value = String(range.to + 1);
  $('from-label').textContent = labelFor(range.from);
  $('to-label').textContent = playback ? `Building ${labelFor(playback.top)}` : labelFor(range.to);
  const cutMm = cut
    ? { axis: cut.axis, mm: cutPositionMm(cut.axis === 'x' ? grid.originX : grid.originY, grid.width, cut.index), keepHigh: cut.keepHigh }
    : null;
  for (const listener of shownListeners) listener(shown, toolpath() ? playhead : null, cutMm);
  const current = selected();
  if (current && !isShown(current.ix, current.iy, current.layer)) clearSelection();
  else placeOutline();
}

function updateSpeedLabel(): void {
  $('speed-label').textContent = toolpath() ? `${movesPerSecond(speed).toLocaleString('en-GB')} moves/s` : `${speed} layers/s`;
}

/** Shows layers from..to, 1-based as in the sidebar. Stops playback. */
export function setLayerRange(from: number, to: number): void {
  if (!grid) return;
  pause();
  playhead = null;
  range = setTo(setFrom({ from: 0, to: grid.layers - 1 }, from - 1, grid.layers, oneLayer), to - 1, grid.layers, oneLayer);
  if (oneLayer) range = { from: range.to, to: range.to };
  apply();
}

export function setOneLayer(on: boolean): void {
  oneLayer = on;
  $('btn-one-layer').setAttribute('aria-pressed', String(on));
  pause();
  playhead = null;
  range = collapse(range, on);
  apply();
}

/**
 * Sets the playhead for G-code: n moves done (0..count) shows the print up
 * to that move; null shows the whole range. Stops playback.
 */
export function setPlayhead(move: number | null): void {
  const tp = toolpath();
  if (!grid || !tp) return;
  pause();
  playhead = move === null ? null : Math.max(0, Math.min(tp.count, Math.round(move)));
  apply();
}

/** Builds the model up from From to To at the chosen speed (for G-code: move by move). */
export function play(): void {
  if (!grid) return;
  const tp = toolpath();
  if (tp) {
    const first = tp.layers[range.from].firstMove;
    const end = tp.layers[range.to].endMove;
    const startMove = playhead !== null && playhead >= first && playhead < end ? playhead : first;
    playhead = startMove;
    movePlayback = { start: performance.now(), startMove };
    $('btn-play').textContent = '❚❚ Pause';
    apply();
    return;
  }
  playback = { start: performance.now(), top: range.from };
  $('btn-play').textContent = '❚❚ Pause';
  apply();
}

export function pause(): void {
  if (movePlayback) {
    movePlayback = null;
    $('btn-play').textContent = '▶ Play';
    apply();
    return;
  }
  if (!playback) return;
  playback = null;
  $('btn-play').textContent = '▶ Play';
  apply();
}

/** Rebuilds the keep test from the cut and colour filter. */
function applyFilter(): void {
  keep = makeKeep({ cut, slots, features, featureOf });
  layers.setKeep(keep);
  renderCut();
  apply();
}

function renderCut(): void {
  const slider = input('cut-slider');
  const radio = document.querySelector<HTMLInputElement>(`input[name=cut-axis][value=${cut ? cut.axis : 'off'}]`);
  if (radio) radio.checked = true;
  slider.disabled = !cut;
  $<HTMLButtonElement>('btn-flip').disabled = !cut;
  if (!cut || !grid) {
    $('cut-label').textContent = '–';
    $('cut-side').textContent = '';
    return;
  }
  slider.max = String(cut.axis === 'x' ? grid.nx : grid.ny);
  slider.value = String(cut.index);
  const origin = cut.axis === 'x' ? grid.originX : grid.originY;
  const mm = fmt(cutPositionMm(origin, grid.width, cut.index));
  $('cut-label').textContent = `${cut.axis.toUpperCase()} ${mm} mm`;
  $('cut-side').textContent = `Keeping ${cut.axis.toUpperCase()} ${cut.keepHigh ? '≥' : '<'} ${mm} mm`;
}

/** Keeps the half whose cut face looks towards the camera, so the cut is visible. */
function facingHalf(axis: Axis, index: number): boolean {
  const g = grid!;
  // Print X is three X (or -X when the stack is shown face up); print Y is three -Z.
  const cutMm = cutPositionMm(axis === 'x' ? g.originX : g.originY, g.width, index);
  const cameraMm = axis === 'x' ? (app.faceUp ? -camera.position.x : camera.position.x) : -camera.position.z;
  return cameraMm < cutMm;
}

/**
 * Cuts along an axis at a cell index (default: the middle), or null for no cut.
 * keepHigh defaults to the half whose cut face looks towards the camera.
 */
export function setCut(axis: Axis | null, index?: number, keepHigh?: boolean): void {
  if (!grid) return;
  if (!axis) {
    cut = null;
  } else {
    const cells = axis === 'x' ? grid.nx : grid.ny;
    const i = index ?? defaultCutIndex(cells);
    const clamped = Math.min(cells, Math.max(0, Math.round(i)));
    cut = { axis, index: clamped, keepHigh: keepHigh ?? facingHalf(axis, clamped) };
  }
  applyFilter();
}

/** Gone or Ghost for hidden voxels; kept when a new model loads. */
export function setHiddenMode(mode: HiddenMode): void {
  hiddenMode = mode;
  const radio = document.querySelector<HTMLInputElement>(`input[name=hidden-mode][value=${mode}]`);
  if (radio) radio.checked = true;
  layers.setHiddenMode(mode);
}

/** Shows only cells whose feature (looked up in featureOf) is in the set (null: all). */
export function setFeatureFilter(list: Set<number> | null, lookup: Uint8Array | null): void {
  features = list;
  featureOf = lookup;
  applyFilter();
}

/** Shows only these filament slots (null: all). */
export function setSlots(list: number[] | null): void {
  slots = list ? new Set(list) : null;
  for (const box of document.querySelectorAll<HTMLInputElement>('#legend input[data-slot]')) {
    box.checked = !slots || slots.has(Number(box.dataset.slot));
  }
  applyFilter();
}

/** A new grid: show every layer and voxel, stop playback. One-layer mode and the cut are turned off. */
export function resetExplore(newGrid: Grid): void {
  grid = newGrid;
  cut = null;
  slots = null;
  features = null;
  featureOf = null;
  keep = null;
  layers.setKeep(null);
  layers.setHiddenMode(hiddenMode);
  renderCut();
  playback = null;
  movePlayback = null;
  playhead = null;
  $('btn-play').textContent = '▶ Play';
  updateSpeedLabel();
  oneLayer = false;
  $('btn-one-layer').setAttribute('aria-pressed', 'false');
  for (const id of ['from-slider', 'to-slider']) {
    input(id).min = '1';
    input(id).max = String(grid.layers);
  }
  range = { from: 0, to: grid.layers - 1 };
  apply();
}

export function initExplore(layerMeshes: LayerMeshes): void {
  layers = layerMeshes;
  input('from-slider').addEventListener('input', () => {
    if (!grid) return;
    pause();
    playhead = null;
    range = setFrom(range, Number(input('from-slider').value) - 1, grid.layers, oneLayer);
    apply();
  });
  input('to-slider').addEventListener('input', () => {
    if (!grid) return;
    pause();
    playhead = null;
    range = setTo(range, Number(input('to-slider').value) - 1, grid.layers, oneLayer);
    apply();
  });
  $('btn-one-layer').addEventListener('click', () => setOneLayer(!oneLayer));
  $('btn-play').addEventListener('click', () => (playback || movePlayback ? pause() : play()));
  input('speed-slider').addEventListener('input', () => {
    const next = Number(input('speed-slider').value);
    // Keep the current top (or move) when the speed changes mid-build.
    if (playback) playback.start = performance.now() - ((playback.top - range.from) * 1000) / next;
    if (movePlayback && playhead !== null) movePlayback = { start: performance.now(), startMove: playhead };
    speed = next;
    updateSpeedLabel();
  });
  input('move-slider').addEventListener('input', () => {
    const tp = toolpath();
    if (!tp) return;
    const value = Number(input('move-slider').value);
    setPlayhead(value >= tp.count ? null : value);
  });
  for (const radio of document.querySelectorAll<HTMLInputElement>('input[name=cut-axis]')) {
    radio.addEventListener('change', () => setCut(radio.value === 'off' ? null : (radio.value as Axis)));
  }
  for (const radio of document.querySelectorAll<HTMLInputElement>('input[name=hidden-mode]')) {
    radio.addEventListener('change', () => setHiddenMode(radio.value as HiddenMode));
  }
  input('cut-slider').addEventListener('input', () => {
    if (cut) setCut(cut.axis, Number(input('cut-slider').value), cut.keepHigh);
  });
  $('btn-flip').addEventListener('click', () => {
    if (cut) setCut(cut.axis, cut.index, !cut.keepHigh);
  });
  $('legend').addEventListener('change', (event) => {
    const box = event.target as HTMLInputElement;
    if (!box.dataset.slot || !grid) return;
    const all = [...document.querySelectorAll<HTMLInputElement>('#legend input[data-slot]')];
    const ticked = all.filter((b) => b.checked).map((b) => Number(b.dataset.slot));
    setSlots(ticked.length === all.length ? null : ticked);
  });
  onFrame(() => layers.update());
  onFrame((now) => {
    const tp = toolpath();
    if (!movePlayback || !tp) return;
    const end = tp.layers[range.to].endMove;
    const { move, done } = playbackMove(movePlayback.startMove, end, now - movePlayback.start, movesPerSecond(speed));
    if (move !== playhead) {
      playhead = move;
      apply();
    }
    if (done) pause();
  });
  onFrame((now) => {
    if (!playback) return;
    const { top, done } = playbackTop(range.from, range.to, now - playback.start, speed);
    if (top !== playback.top) {
      playback.top = top;
      apply();
    }
    if (done) pause();
  });
}
