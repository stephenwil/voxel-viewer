/** The Print path section: shown while a G-code file is open. */
import { FEATURES, featureKeys, orderKeys, type GcodeGrid } from '../core';
import { featurePalette, orderPalette } from '../color-by';
import { $ } from '../dom';
import type { LayerMeshes } from '../layer-meshes';
import type { PathLines } from '../path-lines';
import type { CompareGhost } from '../compare-ghost';
import { app } from '../state';
import { setFeatureFilter, type CutMm } from './explore';

export type ColorBy = 'filament' | 'feature' | 'order';

let layers: LayerMeshes;
let pathLines: PathLines;
let showPath = false;
let compareGhost: CompareGhost;
let compare = false;
let colorBy: ColorBy = 'filament';
let features: Set<number> | null = null;
let orderCache: { grid: GcodeGrid; keys: Uint8Array } | null = null;

const gcodeGrid = (): GcodeGrid | null => (app.toolpath && app.grid ? (app.grid as GcodeGrid) : null);

export function printPathState() {
  return { colorBy, features: features && [...features], showPath, compare };
}

export function setColorBy(mode: ColorBy): void {
  const grid = gcodeGrid();
  colorBy = grid ? mode : 'filament';
  const radio = document.querySelector<HTMLInputElement>(`input[name=color-by][value=${colorBy}]`);
  if (radio) radio.checked = true;
  pathLines.setPlain(colorBy === 'feature');
  if (!grid) return;
  if (colorBy === 'filament') {
    layers.setColoring(null, grid.colors);
  } else if (colorBy === 'feature') {
    layers.setColoring(featureKeys(grid), featurePalette());
  } else {
    if (!orderCache || orderCache.grid !== grid) orderCache = { grid, keys: orderKeys(grid) };
    layers.setColoring(orderCache.keys, orderPalette());
  }
}

/** Shows only these feature ids (null: all). */
export function setFeatures(ids: number[] | null): void {
  const grid = gcodeGrid();
  features = grid && ids ? new Set(ids) : null;
  for (const box of document.querySelectorAll<HTMLInputElement>('#feature-legend input[data-feature]')) {
    box.checked = !features || features.has(Number(box.dataset.feature));
  }
  setFeatureFilter(features, grid ? grid.feature : null);
}

function renderFeatureLegend(grid: GcodeGrid): void {
  const counts = new Map<number, number>();
  for (let c = 0; c < grid.cells.length; c++) {
    if (grid.cells[c]) counts.set(grid.feature[c], (counts.get(grid.feature[c]) ?? 0) + 1);
  }
  $('feature-legend').innerHTML = FEATURES.filter((f) => counts.has(f.id)).map((f) => `
    <label class="legend-row">
      <input type="checkbox" data-feature="${f.id}" checked aria-label="Show ${f.name}">
      <span class="swatch" style="background:${f.color}"></span>
      <span class="grow">${f.name}</span>
      <span class="mono">${counts.get(f.id)!.toLocaleString('en-GB')}</span>
    </label>`).join('');
}

/** Draws the nozzle's path over the voxels. */
export function setShowPath(on: boolean): void {
  showPath = Boolean(on && gcodeGrid());
  $<HTMLInputElement>('show-path').checked = showPath;
  pathLines.setVisible(showPath);
}

/** Shows the model that was open before the G-code as a faint ghost (needs one). */
export function setCompare(on: boolean): void {
  compare = Boolean(on && gcodeGrid() && app.compareGrid);
  $<HTMLInputElement>('show-compare').checked = compare;
  compareGhost.setVisible(compare);
}

/** Keeps the comparison ghost with the shown G-code layers and the cut. */
export function setCompareView(from: number, to: number, cut: CutMm | null): void {
  if (gcodeGrid()) compareGhost.setView(from, to, cut);
}

/** Keeps the comparison ghost's layers with the G-code's when they are spaced apart. */
export function setCompareExplode(gapMm: number): void {
  const grid = gcodeGrid();
  if (grid) compareGhost.setExplode(gapMm, grid.zBounds);
}

/** A new grid: filament colours, every feature shown, path lines off (rebuilt for G-code). */
export function resetPrintPath(): void {
  const grid = gcodeGrid();
  if (grid && app.toolpath) pathLines.build(app.toolpath, grid.offsetX, grid.offsetY);
  else pathLines.dispose();
  setShowPath(false);
  if (grid && app.compareGrid) compareGhost.build(app.compareGrid);
  else compareGhost.dispose();
  const box = $<HTMLInputElement>('show-compare');
  box.disabled = !(grid && app.compareGrid);
  $('compare-hint').hidden = !box.disabled;
  setCompare(false);
  setCompareExplode(app.explodeGap);
  colorBy = 'filament';
  features = null;
  orderCache = null;
  const radio = document.querySelector<HTMLInputElement>('input[name=color-by][value=filament]');
  if (radio) radio.checked = true;
  if (grid) renderFeatureLegend(grid);
  else $('feature-legend').innerHTML = '';
}

export function initPrintPath(layerMeshes: LayerMeshes, lines: PathLines, ghost: CompareGhost): void {
  layers = layerMeshes;
  pathLines = lines;
  compareGhost = ghost;
  $('show-compare').addEventListener('change', () => setCompare($<HTMLInputElement>('show-compare').checked));
  $('show-path').addEventListener('change', () => setShowPath($<HTMLInputElement>('show-path').checked));
  for (const radio of document.querySelectorAll<HTMLInputElement>('input[name=color-by]')) {
    radio.addEventListener('change', () => setColorBy(radio.value as ColorBy));
  }
  $('feature-legend').addEventListener('change', () => {
    const all = [...document.querySelectorAll<HTMLInputElement>('#feature-legend input[data-feature]')];
    const ticked = all.filter((b) => b.checked).map((b) => Number(b.dataset.feature));
    setFeatures(ticked.length === all.length ? null : ticked);
  });
}
