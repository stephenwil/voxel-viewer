import './style.css';
import * as THREE from 'three';
import { defaultVoxelSize, fitVoxelSize, MAX_CELLS, normalizeParts, type Part, type Settings, type VoxelSize } from './core';
import { $, fmt, showMessage } from './dom';
import { clearSelection, focusSelected, initInspect, inspectAt, placeOutline, selectVoxel } from './inspect';
import { LayerMarker } from './layer-marker';
import { LayerMeshes } from './layer-meshes';
import { flipPlacement } from './view-state';
import { cancelVoxelize, demoParts, isGcodeName, loadToolpath, partsFromFile, voxelize } from './load';
import { controls, onFrame, resetView as frameView, scene, start, updateBed } from './scene';
import { app } from './state';
import { exploreState, isShown, initExplore, onShownChange, pause, play, resetExplore, setCut, setHiddenMode, setLayerRange, setOneLayer, setPlayhead, setSlots } from './ui/explore';
import { renderInfo } from './ui/info';
import {
  initPrintPath, printPathState, resetPrintPath, setColorBy, setCompare, setCompareExplode, setCompareView, setFeatures, setShowPath,
} from './ui/print-path';
import { CompareGhost } from './compare-ghost';
import { PathLines } from './path-lines';
import { renderLegend } from './ui/legend';
import { initSizeControls, initSizeEvents, renderSizeControls, updateEstimate } from './ui/size';

const layerGroup = new THREE.Group();
scene.add(layerGroup);
const layerMeshes = new LayerMeshes(layerGroup);
initInspect(layerMeshes);
const layerMarker = new LayerMarker(layerGroup, layerMeshes);
onFrame(() => layerMarker.update());
const pathLines = new PathLines(layerGroup);
initExplore(layerMeshes);
initPrintPath(layerMeshes, pathLines, new CompareGhost(layerGroup));
onShownChange((shown, playhead, cut) => {
  pathLines.setRange(shown.from, shown.to);
  pathLines.setPlayhead(playhead);
  setCompareView(shown.from, shown.to, cut);
});

const input = (id: string) => $<HTMLInputElement>(id);
function resetView(): void {
  const stackHeight = app.size ? app.size.z + (app.grid ? (app.grid.layers - 1) * app.explodeGap : 0) : 0;
  frameView(app.size, stackHeight);
}

// ---------------------------------------------------------------------------
// Layers
// ---------------------------------------------------------------------------
/** Step 1's "show the bottom n layers", now a range from layer 1. */
function setVisibleLayers(n: number): void {
  setLayerRange(1, n);
}

/** Turns the stack over (or back) about X, resting on the bed: see flipPlacement. */
function applyPlacement(): void {
  const g = app.grid;
  const top = g ? g.zBounds[g.layers] + (g.layers - 1) * app.explodeGap : 0;
  const placement = flipPlacement(app.faceUp, top);
  layerGroup.rotation.z = placement.rotationZ;
  layerGroup.position.y = placement.y;
  layerGroup.updateMatrixWorld();
}

/** "Show face up" for face-down prints: the side printed on the bed is drawn on top. */
function setFaceUp(on: boolean): void {
  app.faceUp = on;
  $('btn-face-up').setAttribute('aria-pressed', String(on));
  applyPlacement();
  placeOutline();
}

function setExplode(gapMm: number): void {
  app.explodeGap = gapMm;
  input('explode-slider').value = String(gapMm);
  layerMeshes.setExplode(gapMm);
  pathLines.setExplode(gapMm);
  setCompareExplode(gapMm);
  applyPlacement();
  $('explode-label').textContent = `${fmt(gapMm)} mm`;
  placeOutline();
}

function setupLayerSliders(): void {
  const grid = app.grid!;
  const explode = input('explode-slider');
  explode.max = String(Math.max(0.05, 3 * grid.voxelSize.layerHeight).toFixed(2));
  explode.step = String(Math.max(0.01, grid.voxelSize.layerHeight / 20).toFixed(3));
  if (app.explodeGap > Number(explode.max)) app.explodeGap = Number(explode.max);
  explode.value = String(app.explodeGap);
  setExplode(app.explodeGap);
  clearSelection();
  resetExplore(grid);
}

function showGrid(): void {
  const grid = app.grid!;
  document.body.classList.toggle('gcode', Boolean(app.toolpath));
  layerMeshes.build(grid);
  updateBed(app.size!);
  setupLayerSliders();
  renderLegend(grid);
  renderInfo(app);
  resetPrintPath();
}

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------
const isCancel = (error: unknown) => error instanceof Error && error.message === 'Cancelled';
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Voxelizes and, only on success, replaces the current model. */
async function setModel(name: string, rawParts: Part[], settings: Settings | null): Promise<void> {
  const { parts, size } = normalizeParts(rawParts);
  const fitted = fitVoxelSize(size, defaultVoxelSize(settings));
  const voxelSize = fitted.voxelSize;
  const grid = await voxelize(parts, size, voxelSize);
  const sizeSource = fitted.scaled ? 'enlarged to fit' : (voxelSize.fromFile ? 'settings from file' : 'default');
  Object.assign(app, { name, parts, size, settings, voxelSize, grid, sizeSource, toolpath: null, compareGrid: null });
  showGrid();
  initSizeControls();
  resetView();
  if (fitted.scaled) {
    showMessage(`This model is large, so its voxels were enlarged to ${fmt(voxelSize.width)} × ${fmt(voxelSize.width)} × ${fmt(voxelSize.layerHeight)} mm to stay under ${MAX_CELLS.toLocaleString('en-GB')} cells.`);
  }
}

/** Opens sliced G-code; a model open before it is kept for the comparison ghost. */
async function setGcode(name: string, buffer: ArrayBuffer): Promise<void> {
  const { toolpath, grid } = await loadToolpath(name, buffer);
  const compareGrid = app.toolpath ? app.compareGrid : app.grid;
  const s = toolpath.settings;
  const settings: Settings = { nozzle: s.nozzle, layerHeight: s.layerHeight, firstLayer: s.firstLayer, printerModel: s.printerModel };
  Object.assign(app, {
    name, parts: null, size: grid.objectSize, settings, voxelSize: grid.voxelSize, grid,
    sizeSource: 'from the G-code', toolpath, compareGrid,
  });
  showGrid();
  resetView();
  const nozzle = s.nozzle ?? 0.4;
  if (grid.width > nozzle + 1e-9) {
    showMessage(`This print is large, so its voxels were widened to ${fmt(grid.width)} mm (the nozzle is ${fmt(nozzle)} mm) to stay under ${MAX_CELLS.toLocaleString('en-GB')} cells.`);
  }
}

async function applyVoxelSize(voxelSize: VoxelSize): Promise<void> {
  if (!app.parts || !app.size || app.toolpath) return;
  showMessage('');
  try {
    const grid = await voxelize(app.parts, app.size, voxelSize);
    Object.assign(app, { voxelSize, grid, sizeSource: voxelSize.fromFile ? 'settings from file' : 'your setting' });
    showGrid();
  } catch (error) {
    if (!isCancel(error)) showMessage(messageOf(error));
  }
  updateEstimate();
}

async function loadFile(file: File): Promise<void> {
  showMessage('');
  try {
    if (isGcodeName(file.name)) {
      await setGcode(file.name, await file.arrayBuffer());
      return;
    }
    const { parts, settings } = partsFromFile(file.name, await file.arrayBuffer());
    await setModel(file.name, parts, settings);
  } catch (error) {
    if (!isCancel(error)) showMessage(messageOf(error));
  }
}

const SAMPLE_GCODE_URL = './samples/multicolor-arch.gcode';

async function loadDemo(): Promise<void> {
  showMessage('');
  try {
    await setModel('Demo', demoParts(), null);
  } catch (error) {
    if (!isCancel(error)) showMessage(messageOf(error));
  }
}

async function loadSampleGcode(): Promise<void> {
  showMessage('');
  try {
    const response = await fetch(SAMPLE_GCODE_URL);
    if (!response.ok) throw new Error(`Couldn't load the sample G-code (${response.status}).`);
    await setGcode('multicolor-arch.gcode', await response.arrayBuffer());
  } catch (error) {
    if (!isCancel(error)) showMessage(messageOf(error));
  }
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------
input('file-input').addEventListener('change', (event) => {
  const target = event.target as HTMLInputElement;
  const file = target.files && target.files[0];
  if (file) loadFile(file);
  target.value = '';
});
$('btn-demo').addEventListener('click', loadDemo);
$('btn-demo-gcode').addEventListener('click', loadSampleGcode);
$('btn-cancel').addEventListener('click', cancelVoxelize);
$('btn-reset-view').addEventListener('click', resetView);
$('btn-layer-marker').addEventListener('click', () => layerMarker.setOn(!layerMarker.enabled));
$('btn-face-up').addEventListener('click', () => setFaceUp(!app.faceUp));
input('explode-slider').addEventListener('input', () => setExplode(Number(input('explode-slider').value)));
initSizeEvents(applyVoxelSize);

let dragDepth = 0;
window.addEventListener('dragenter', (event) => { event.preventDefault(); dragDepth++; $('drop-overlay').hidden = false; });
window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) $('drop-overlay').hidden = true; });
window.addEventListener('dragover', (event) => event.preventDefault());
window.addEventListener('drop', (event) => {
  event.preventDefault();
  dragDepth = 0;
  $('drop-overlay').hidden = true;
  const file = event.dataTransfer && event.dataTransfer.files[0];
  if (file) loadFile(file);
});

start();
renderSizeControls();

// URL options: ?demo, ?demo=gcode, or ?model=<url of an STL/OBJ/3MF/G-code>;
// &spacing=<mm>, &embed=1, &layer=<1-based>, &progress=<0..1>, &onelayer=1, &ghost=1, &marker=1, &faceup=1.
const urlParams = new URLSearchParams(location.search);
let wantMarker = urlParams.get('marker') === '1' || urlParams.get('marker') === 'true';
if (urlParams.get('embed') === '1' || urlParams.get('embed') === 'true') {
  document.body.classList.add('embed');
}

function applyProgressLayer(layer: number | null, progress: number | null = null, onlyThisLayer = false): void {
  if (!app.grid) return;
  if (layer === null || !Number.isFinite(layer)) {
    setLayerRange(1, app.grid.layers);
    pathLines.setAlwaysShowMarker(false);
    layerMarker.setLiveStatus(null);
    layerMarker.setOn(wantMarker);
    return;
  }
  const n = Math.round(layer);
  if (n <= 0 && app.toolpath) {
    setLayerRange(1, app.grid.layers);
    setPlayhead(0);
    pathLines.setAlwaysShowMarker(false);
    layerMarker.setLiveStatus(null);
    layerMarker.setOn(false);
    return;
  }
  const k = Math.max(1, Math.min(app.grid.layers, n));
  setLayerRange(onlyThisLayer ? k : 1, k);
  const p = progress !== null && Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : null;
  if (app.toolpath && p !== null && p < 0.999) {
    const tpLayer = app.toolpath.layers[k - 1];
    if (tpLayer) {
      const move = Math.round(tpLayer.firstMove + p * (tpLayer.endMove - tpLayer.firstMove));
      setPlayhead(move);
      pathLines.setAlwaysShowMarker(true);
    } else {
      pathLines.setAlwaysShowMarker(false);
    }
  } else {
    pathLines.setAlwaysShowMarker(false);
  }
  layerMarker.setLiveStatus({ layer: k, progress: p });
  layerMarker.setOn(wantMarker);
}

type ProgressMessage = {
  type: 'voxel-progress';
  layer?: number | null;
  progress?: number | null;
  oneLayer?: boolean;
  ghost?: boolean;
  marker?: boolean;
  faceUp?: boolean;
};
let pendingProgress: ProgressMessage | null = null;
let liveLayer: number | null = null;
let liveProgress: number | null = null;
let liveOneLayer = urlParams.get('onelayer') === '1' || urlParams.get('onelayer') === 'true';

function handleProgressMessage(msg: ProgressMessage): void {
  if (typeof msg.ghost === 'boolean') setHiddenMode(msg.ghost ? 'ghost' : 'gone');
  if (typeof msg.marker === 'boolean') {
    wantMarker = msg.marker;
    if (app.grid) layerMarker.setOn(wantMarker);
  }
  if (typeof msg.faceUp === 'boolean') setFaceUp(msg.faceUp);
  if (typeof msg.oneLayer === 'boolean') liveOneLayer = msg.oneLayer;
  if ('progress' in msg) liveProgress = msg.progress === null || msg.progress === undefined ? null : Number(msg.progress);
  if ('layer' in msg) liveLayer = msg.layer === null || msg.layer === undefined ? null : Number(msg.layer);
  if ('layer' in msg || 'progress' in msg || 'oneLayer' in msg) {
    applyProgressLayer(liveLayer, liveProgress, liveOneLayer);
  }
}

window.addEventListener('message', (event) => {
  if (event.origin !== location.origin) return;
  const msg = event.data;
  if (!msg || typeof msg !== 'object' || msg.type !== 'voxel-progress') return;
  if (!app.grid) {
    pendingProgress = msg as ProgressMessage;
    return;
  }
  handleProgressMessage(msg as ProgressMessage);
});

(async () => {
  if (urlParams.get('ghost') === '1' || urlParams.get('ghost') === 'true') {
    setHiddenMode('ghost');
  }
  if (urlParams.get('faceup') === '1' || urlParams.get('faceup') === 'true') {
    setFaceUp(true);
  }
  if (urlParams.has('model')) {
    const url = urlParams.get('model')!;
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Couldn't download the model (${response.status}).`);
      const name = decodeURIComponent(url.split('/').pop()!.split('?')[0]) || 'model';
      await loadFile(new File([await response.blob()], name));
    } catch (error) {
      showMessage(messageOf(error));
    }
  } else if (urlParams.has('demo')) {
    if (urlParams.get('demo') === 'gcode') await loadSampleGcode();
    else await loadDemo();
  }
  if (app.grid) {
    const spacing = Number(urlParams.get('spacing'));
    if (spacing > 0) {
      input('explode-slider').value = String(spacing);
      setExplode(Math.min(spacing, Number(input('explode-slider').max)));
      resetView();
    }
    if (urlParams.has('layer')) {
      liveLayer = Number(urlParams.get('layer'));
      liveProgress = urlParams.has('progress') ? Number(urlParams.get('progress')) : null;
      applyProgressLayer(liveLayer, liveProgress, liveOneLayer);
    } else if (wantMarker) {
      layerMarker.setOn(true);
    }
    if (pendingProgress) {
      const p = pendingProgress;
      pendingProgress = null;
      handleProgressMessage(p);
    }
    if (window.parent !== window) {
      window.parent.postMessage({ type: 'voxel-ready', layers: app.grid.layers, name: app.name }, location.origin);
    }
  }
})();

/** Selects a voxel and swings the camera onto it; false if it is empty or hidden. */
function focusVoxel(ix: number, iy: number, layer: number): boolean {
  if (!app.grid || !isShown(ix, iy, layer) || !selectVoxel(ix, iy, layer)) return false;
  return focusSelected();
}

// Testing hook: drives the page from headless checks.
const hook = {
  app, loadFile, loadDemo, loadSampleGcode, applyVoxelSize, setVisibleLayers, setExplode, resetView, inspectAt, selectVoxel,
  controls, layerMeshes, setLayerRange, setOneLayer, play, pause, setCut, setSlots, setHiddenMode, exploreState, focusVoxel,
  setColorBy, setFeatures, printPathState, setPlayhead, setShowPath, setCompare, setFaceUp,
  setLayerMarker: (on: boolean) => layerMarker.setOn(on),
};
declare global { interface Window { voxelViewer: typeof hook } }
window.voxelViewer = hook;
