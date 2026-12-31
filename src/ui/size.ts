import { defaultVoxelSize, estimateCells, layerHeightRange, MAX_CELLS, type VoxelSize } from '../core';
import { $, fmt } from '../dom';
import { app } from '../state';

const NOZZLES = [0.25, 0.4, 0.6, 0.8];
type Mode = 'file' | 'nozzle' | 'custom';
const ui: { mode: Mode; nozzle: number; layerHeight: number } = { mode: 'nozzle', nozzle: 0.4, layerHeight: 0.2 };

const input = (id: string) => $<HTMLInputElement>(id);

function fileSizeAvailable(): boolean {
  return Boolean(app.settings && defaultVoxelSize(app.settings).fromFile);
}

/** The voxel size the controls currently describe (not yet applied). */
export function draftVoxelSize(): VoxelSize {
  if (ui.mode === 'file' && fileSizeAvailable()) return defaultVoxelSize(app.settings);
  if (ui.mode === 'custom') {
    return {
      width: Number(input('custom-width').value),
      layerHeight: Number(input('custom-layer').value),
      firstLayer: Number(input('custom-first').value),
      fromFile: false,
    };
  }
  return { width: ui.nozzle, layerHeight: ui.layerHeight, firstLayer: ui.layerHeight, fromFile: false };
}

/** Sets the controls from the newly loaded model. */
export function initSizeControls(): void {
  const fromFile = fileSizeAvailable();
  input('mode-file').disabled = !fromFile;
  const v = app.voxelSize!;
  ui.nozzle = NOZZLES.reduce((best, n) => (Math.abs(n - v.width) < Math.abs(best - v.width) ? n : best), 0.4);
  ui.layerHeight = v.layerHeight;
  ui.mode = fromFile ? 'file' : 'nozzle';
  input('custom-width').value = fmt(v.width);
  input('custom-layer').value = fmt(v.layerHeight);
  input('custom-first').value = fmt(v.firstLayer);
  document.querySelector<HTMLInputElement>(`input[name=size-mode][value=${ui.mode}]`)!.checked = true;
  const lineWidth = app.settings && app.settings.lineWidth;
  $('line-width-info').textContent = lineWidth ? `Slicer line width ${fmt(lineWidth)} mm` : '';
  renderSizeControls();
}

export function renderSizeControls(): void {
  $('panel-file').hidden = ui.mode !== 'file';
  $('panel-nozzle').hidden = ui.mode !== 'nozzle';
  $('panel-custom').hidden = ui.mode !== 'custom';
  if (ui.mode === 'file') {
    if (fileSizeAvailable()) {
      const v = defaultVoxelSize(app.settings);
      const nozzle = app.settings!.nozzle ? `${fmt(app.settings!.nozzle)} mm nozzle` : 'default width';
      $('panel-file').innerHTML =
        `<span class="mono">${fmt(v.width)} × ${fmt(v.width)} × ${fmt(v.layerHeight)} mm</span>` +
        `<br><span class="muted">${nozzle}, first layer ${fmt(v.firstLayer)} mm</span>`;
    } else {
      $('panel-file').textContent = 'This file has no print settings.';
    }
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-nozzle]')) {
    button.classList.toggle('active', Number(button.dataset.nozzle) === ui.nozzle);
  }
  const range = layerHeightRange(ui.nozzle);
  const slider = input('layer-height');
  slider.min = String(range.min);
  slider.max = String(range.max);
  ui.layerHeight = Math.min(range.max, Math.max(range.min, ui.layerHeight));
  slider.value = String(ui.layerHeight);
  $('layer-height-label').textContent = `${fmt(ui.layerHeight)} mm`;
  updateEstimate();
}

export function updateEstimate(): void {
  const out = $('size-estimate');
  const apply = $<HTMLButtonElement>('btn-apply');
  if (!app.size) {
    out.textContent = 'Open a model to see the voxel count.';
    apply.disabled = true;
    return;
  }
  const draft = draftVoxelSize();
  if (!(draft.width > 0 && draft.layerHeight > 0 && draft.firstLayer > 0)) {
    out.textContent = 'Enter sizes above zero.';
    apply.disabled = true;
    return;
  }
  const estimate = estimateCells(app.size, draft);
  const current = app.grid ? app.grid.nx * app.grid.ny * app.grid.layers : estimate.cells;
  const ratio = estimate.cells / current;
  const tooMany = estimate.cells > MAX_CELLS;
  out.textContent = tooMany
    ? `≈ ${estimate.cells.toLocaleString('en-GB')} cells: too many (limit ${MAX_CELLS.toLocaleString('en-GB')}). Choose a larger voxel size.`
    : `≈ ${estimate.cells.toLocaleString('en-GB')} cells · ${estimate.layers} layers · ${ratio >= 10 ? Math.round(ratio) : ratio.toFixed(ratio < 1 ? 2 : 1)}× now`;
  apply.disabled = tooMany;
}

/** Wires the size controls; onApply gets the draft size. */
export function initSizeEvents(onApply: (voxelSize: VoxelSize) => void): void {
  $('btn-apply').addEventListener('click', () => onApply(draftVoxelSize()));
  for (const radio of document.querySelectorAll<HTMLInputElement>('input[name=size-mode]')) {
    radio.addEventListener('change', () => { ui.mode = radio.value as Mode; renderSizeControls(); });
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-nozzle]')) {
    button.addEventListener('click', () => { ui.nozzle = Number(button.dataset.nozzle); renderSizeControls(); });
  }
  input('layer-height').addEventListener('input', () => {
    ui.layerHeight = Number(input('layer-height').value);
    $('layer-height-label').textContent = `${fmt(ui.layerHeight)} mm`;
    updateEstimate();
  });
  for (const id of ['custom-width', 'custom-layer', 'custom-first']) input(id).addEventListener('input', updateEstimate);
}
