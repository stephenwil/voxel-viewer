/** The model's own voxels drawn as a faint ghost behind the G-code's, so the air in the print shows. */
import * as THREE from 'three';
import { makeCutKeepMm, meshLayer, type Axis, type Grid, type Keep } from './core';
import { toThreeArray } from './layer-meshes';
import { makeGhostDepthMaterial, makeGhostMaterial } from './material';
import { layerContaining } from './view-state';

const depthMaterial = makeGhostDepthMaterial();
const tintMaterial = makeGhostMaterial();
const GHOST_TINT = '#E2E8F0';

export class CompareGhost {
  private group = new THREE.Group();
  private pairs: { layer: number; meshes: THREE.Mesh[] }[] = [];
  private grid: Grid | null = null;
  /** The cut the meshes were built with, and the one wanted (built only while visible). */
  private cutKey: string | null = null;
  private wantedCut: { axis: Axis; mm: number; keepHigh: boolean } | null = null;
  private visible = false;
  private range = { from: 0, to: Infinity };
  private gap = 0;
  private gcodeZBounds: Float64Array | null = null;

  constructor(parent: THREE.Object3D) {
    this.group.visible = false;
    parent.add(this.group);
  }

  /** One ghost pair (depth pass + tint pass) per layer of the model grid. */
  build(grid: Grid): void {
    this.dispose();
    this.grid = grid;
    this.cutKey = null; // meshed when first shown
    this.wantedCut = null;
    this.range = { from: 0, to: Infinity };
  }

  /** Meshes for the wanted cut, if shown and not already built for it. */
  private sync(): void {
    if (!this.grid || !this.visible) return;
    const cut = this.wantedCut;
    const key = cut ? `${cut.axis}:${cut.mm}:${cut.keepHigh}` : '';
    if (key !== this.cutKey) {
      this.cutKey = key;
      this.mesh(cut ? makeCutKeepMm(this.grid, cut) : null);
    } else {
      this.place();
    }
  }

  private clearMeshes(): void {
    for (const { meshes } of this.pairs) {
      this.group.remove(...meshes);
      meshes[0].geometry.dispose(); // shared by the pair
    }
    this.pairs = [];
  }

  private mesh(keep: Keep | null): void {
    this.clearMeshes();
    const grid = this.grid!;
    // A light neutral tint, not the filament colours: a black ghost over black infill can't be seen.
    const tint = new THREE.Color(GHOST_TINT);
    for (let k = 0; k < grid.layers; k++) {
      const data = meshLayer(grid, k, keep);
      if (!data.quadCount) continue;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(toThreeArray(data.positions), 3));
      const rgb = new Float32Array(data.slots.length * 3);
      for (let v = 0; v < data.slots.length; v++) rgb.set([tint.r, tint.g, tint.b], v * 3);
      geometry.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
      geometry.setIndex(new THREE.BufferAttribute(data.indices, 1));
      geometry.computeBoundingSphere();
      const depth = new THREE.Mesh(geometry, depthMaterial);
      depth.renderOrder = 1;
      const tinted = new THREE.Mesh(geometry, tintMaterial);
      tinted.renderOrder = 2;
      this.group.add(depth, tinted);
      this.pairs.push({ layer: k, meshes: [depth, tinted] });
    }
    this.place();
  }

  /**
   * Follows the G-code view: only model layers whose mid-height falls in the
   * shown G-code layers, and the same cut (in mm, since the grids differ).
   */
  setView(from: number, to: number, cut: { axis: Axis; mm: number; keepHigh: boolean } | null): void {
    if (!this.grid) return;
    this.range = { from, to };
    this.wantedCut = cut;
    this.sync();
  }

  setVisible(on: boolean): void {
    this.visible = on && Boolean(this.grid);
    this.group.visible = this.visible;
    this.sync();
  }

  /** Each model layer moves up by the gap times the G-code layer that holds its mid-height. */
  setExplode(gapMm: number, gcodeZBounds: Float64Array): void {
    this.gap = gapMm;
    this.gcodeZBounds = gcodeZBounds;
    this.place();
  }

  private place(): void {
    const grid = this.grid;
    if (!grid) return;
    for (const { layer, meshes } of this.pairs) {
      const mid = (grid.zBounds[layer] + grid.zBounds[layer + 1]) / 2;
      const k = this.gcodeZBounds ? layerContaining(this.gcodeZBounds, mid) : layer;
      for (const mesh of meshes) {
        mesh.position.y = this.gap * k;
        mesh.visible = k >= this.range.from && k <= this.range.to;
      }
    }
  }

  dispose(): void {
    this.clearMeshes();
    this.grid = null;
    this.cutKey = null;
    this.visible = false;
    this.group.visible = false;
  }
}
