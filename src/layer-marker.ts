/** "Layer marker": an outline at the top of the top shown layer, with a badge naming it and its thickness. */
import * as THREE from 'three';
import { $ } from './dom';
import type { LayerMeshes } from './layer-meshes';
import { camera } from './scene';
import { app } from './state';
import { shownRange } from './ui/explore';
import { markerText } from './view-state';

export interface LiveLayerStatus { layer: number; progress: number | null }

export class LayerMarker {
  private on = false;
  private live: LiveLayerStatus | null = null;
  private line: THREE.LineLoop | null = null;
  private builtFor: unknown = null;
  private readonly badge = $('layer-badge');
  private readonly corner = new THREE.Vector3();

  constructor(private readonly parent: THREE.Group, private readonly meshes: LayerMeshes) {}

  setOn(on: boolean): void {
    this.on = on;
    $('btn-layer-marker').setAttribute('aria-pressed', String(on));
    if (!on) this.hide();
  }

  setLiveStatus(live: LiveLayerStatus | null): void {
    this.live = live;
  }

  get enabled(): boolean { return this.on; }

  private hide(): void {
    if (this.line) this.line.visible = false;
    this.badge.hidden = true;
  }

  private build(): void {
    const g = app.grid!;
    if (this.line) {
      this.parent.remove(this.line);
      this.line.geometry.dispose();
    }
    const x0 = g.originX, x1 = g.originX + g.nx * g.width;
    const z0 = -(g.originY), z1 = -(g.originY + g.ny * g.width);
    const points = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]].map(([x, z]) => new THREE.Vector3(x, 0, z));
    this.line = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints(points),
      new THREE.LineBasicMaterial({ color: 0xfacc15, depthTest: false, transparent: true }));
    this.line.renderOrder = 9;
    this.parent.add(this.line);
    this.builtFor = g;
  }

  /** Call every frame. */
  update(): void {
    const g = app.grid;
    if (!this.on || !g) { this.hide(); return; }
    if (this.builtFor !== g) this.build();
    const targetK = this.live ? this.live.layer - 1 : shownRange().to;
    const k = Math.min(g.layers - 1, Math.max(0, targetK));
    const y = g.zBounds[k + 1] + k * app.explodeGap;
    const line = this.line!;
    line.visible = true;
    line.position.y = y;
    // Badge at the outline's front-right corner, projected to the screen.
    const x1 = g.originX + g.nx * g.width;
    const z1 = -(g.originY);
    this.corner.set(x1, y, z1);
    const world = this.meshes.toWorld(this.corner);
    const ndc = world.project(camera);
    if (ndc.z > 1) { this.badge.hidden = true; return; }
    const view = $('viewport');
    const text = markerText(g.zBounds, k);
    const title = this.live
      ? `Printing ${text.title.toLowerCase()}${this.live.progress !== null ? ` · ${Math.round(this.live.progress * 100)}%` : ''}`
      : text.title;
    this.badge.hidden = false;
    this.badge.innerHTML = `<strong>${title}</strong><span>${text.detail}</span>`;
    const px = (ndc.x * 0.5 + 0.5) * view.clientWidth;
    const py = (-ndc.y * 0.5 + 0.5) * view.clientHeight;
    this.badge.style.transform = `translate(${Math.round(px + 10)}px, ${Math.round(py - 14)}px)`;
  }
}
