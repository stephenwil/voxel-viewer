import * as THREE from 'three';
import { cellIndex, FEATURES, type GcodeGrid } from './core';
import { $, fmt } from './dom';
import { formatDuration } from './view-state';
import type { LayerMeshes } from './layer-meshes';
import { camera, focusOn, scene } from './scene';
import { app } from './state';

export interface VoxelRef { ix: number; iy: number; layer: number }

const outlineMaterial = new THREE.LineBasicMaterial({ color: 0x38bdf8, depthTest: false, transparent: true });
let outline: THREE.LineSegments | null = null;
let current: VoxelRef | null = null;
let layers: LayerMeshes;
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();

export function initInspect(layerMeshes: LayerMeshes): void {
  layers = layerMeshes;
  const canvas = $<HTMLCanvasElement>('canvas');
  // A click is a press and release without much movement (dragging orbits).
  let pressAt: { x: number; y: number } | null = null;
  canvas.addEventListener('pointerdown', (event) => { pressAt = { x: event.clientX, y: event.clientY }; });
  canvas.addEventListener('pointerup', (event) => {
    if (pressAt && Math.hypot(event.clientX - pressAt.x, event.clientY - pressAt.y) < 5 && event.button === 0) {
      inspectAt(event.clientX, event.clientY);
    }
    pressAt = null;
  });
  canvas.addEventListener('dblclick', (event) => {
    const hit = pickAt(event.clientX, event.clientY);
    if (hit && selectVoxel(hit.ix, hit.iy, hit.layer)) focusSelected();
  });
}

/** Voxels across the view after a focus. */
const FOCUS_VOXELS = 25;

/** Swings the camera onto the selected voxel. */
export function focusSelected(): boolean {
  if (!current || !app.grid) return false;
  focusOn(voxelCentre(current.ix, current.iy, current.layer), FOCUS_VOXELS * app.grid.width);
  return true;
}

export function selected(): VoxelRef | null {
  return current;
}

/** The voxel's centre in world space, including layer spacing and "Show face up". */
export function voxelCentre(ix: number, iy: number, layer: number): THREE.Vector3 {
  const g = app.grid!;
  const z0 = g.zBounds[layer];
  const z1 = g.zBounds[layer + 1];
  return layers.toWorld(new THREE.Vector3(
    g.originX + (ix + 0.5) * g.width,
    (z0 + z1) / 2 + layer * app.explodeGap,
    -(g.originY + (iy + 0.5) * g.width)));
}

export function clearSelection(): void {
  current = null;
  if (outline) {
    scene.remove(outline);
    outline.geometry.dispose();
    outline = null;
  }
  $('inspector').innerHTML = '<span class="muted">Click a voxel to inspect it.</span>';
}

/** Moves the outline to the selected voxel (after spacing or range changes). */
export function placeOutline(): void {
  if (!outline || !current || !app.grid) return;
  outline.position.copy(voxelCentre(current.ix, current.iy, current.layer));
  outline.visible = layers.layerVisible(current.layer);
}

export function selectVoxel(ix: number, iy: number, layer: number): boolean {
  const g = app.grid;
  if (!g) return false;
  const i = cellIndex(g, ix, iy, layer);
  const slot = g.cells[i];
  if (!slot) return false;
  clearSelection();
  current = { ix, iy, layer };
  const z0 = g.zBounds[layer];
  const z1 = g.zBounds[layer + 1];
  outline = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(g.width * 1.04, (z1 - z0) * 1.04, g.width * 1.04)),
    outlineMaterial);
  outline.renderOrder = 10;
  scene.add(outline);
  placeOutline();
  const cx = g.originX + (ix + 0.5) * g.width;
  const cy = g.originY + (iy + 0.5) * g.width;
  const color = g.colors[slot] || '#888888';
  let printRows = '';
  if (app.toolpath) {
    const gg = g as GcodeGrid;
    const m = gg.move[i] - 1;
    const feature = FEATURES[gg.feature[i] - 1];
    printRows = `
      <dt>Feature</dt><dd><span class="swatch" style="display:inline-block;vertical-align:-2px;background:${feature.color}"></span> ${feature.name}</dd>
      <dt>Move</dt><dd class="mono">${(m + 1).toLocaleString('en-GB')} of ${app.toolpath.count.toLocaleString('en-GB')}</dd>
      <dt>Laid at</dt><dd class="mono">${formatDuration(app.toolpath.tEnd[m])}, approx.</dd>
      <dt>Bed position</dt><dd class="mono">X ${fmt(cx + gg.offsetX, 1)} Y ${fmt(cy + gg.offsetY, 1)} mm</dd>`;
  }
  $('inspector').innerHTML = `
    <dl class="kv">
      <dt>Grid cell</dt><dd class="mono">${ix + 1}, ${iy + 1}</dd>
      <dt>Layer</dt><dd class="mono">${layer + 1} / ${g.layers}</dd>
      <dt>Z</dt><dd class="mono">${fmt(z0)} – ${fmt(z1)} mm</dd>
      <dt>Centre X, Y</dt><dd class="mono">${fmt(cx)}, ${fmt(cy)} mm</dd>
      <dt>Size</dt><dd class="mono">${fmt(g.width)} × ${fmt(g.width)} × ${fmt(z1 - z0)} mm</dd>
      <dt>Filament</dt><dd><span class="swatch" style="display:inline-block;vertical-align:-2px;background:${color}"></span> Slot ${slot}</dd>${printRows}
    </dl>
    <div class="row" style="margin-top:8px"><button id="btn-focus" type="button">Focus</button><span class="small muted">or double-click a voxel</span></div>`;
  $('btn-focus').addEventListener('click', focusSelected);
  return true;
}

/** The voxel under a screen point, or null. */
export function pickAt(clientX: number, clientY: number): VoxelRef | null {
  const g = app.grid;
  if (!g) return null;
  const canvas = $<HTMLCanvasElement>('canvas');
  const rect = canvas.getBoundingClientRect();
  pointer.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
  const hits = raycaster.intersectObjects(layers.pickables(), false);
  for (const hit of hits) {
    if (!hit.face) continue;
    const local = hit.object.worldToLocal(hit.point.clone());
    local.addScaledVector(hit.face.normal, -0.25 * Math.min(g.width, g.zBounds[1]));
    const ix = Math.floor((local.x - g.originX) / g.width);
    const iy = Math.floor((-local.z - g.originY) / g.width);
    const layer = hit.object.userData.layer as number;
    if (ix >= 0 && iy >= 0 && ix < g.nx && iy < g.ny && g.cells[cellIndex(g, ix, iy, layer)]) return { ix, iy, layer };
  }
  return null;
}

export function inspectAt(clientX: number, clientY: number): void {
  const hit = pickAt(clientX, clientY);
  if (hit) selectVoxel(hit.ix, hit.iy, hit.layer);
  else clearSelection();
}
