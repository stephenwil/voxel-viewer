import * as THREE from 'three';
import { meshLayer, type Grid, type Keep } from './core';
import { makeGhostDepthMaterial, makeGhostMaterial, makeVoxelMaterial, setGridUniforms } from './material';

export type HiddenMode = 'gone' | 'ghost';
const ghostDepthMaterial = makeGhostDepthMaterial();
const ghostMaterial = makeGhostMaterial();

/** Print (x, y, z) with Z up -> three (x, z, -y) with Y up. */
export function toThreeArray(src: Float32Array): Float32Array {
  const out = new Float32Array(src.length);
  for (let i = 0; i < src.length; i += 3) {
    out[i] = src[i];
    out[i + 1] = src[i + 2];
    out[i + 2] = -src[i + 1];
  }
  return out;
}

/**
 * One mesh per layer, so layers can be hidden and spaced apart. With a keep
 * test (cut or colour filter), each layer in range also gets a filtered mesh
 * built without the hidden voxels, shown instead of the full one.
 */
export class LayerMeshes {
  grid: Grid | null = null;
  private meshes: THREE.Mesh[] = [];
  private filtered: (THREE.Mesh | null)[] = [];
  private dirty: boolean[] = [];
  private keep: Keep | null = null;
  /** Playback inside a layer: that layer also hides cells topKeep rejects. */
  private topLayer: number | null = null;
  private topKeep: Keep | null = null;
  /** Per layer: the full geometry drawn faintly for Ghost mode, as [depth pass, tint pass]. */
  private ghosts: THREE.Mesh[][] = [];
  private hiddenMode: HiddenMode = 'gone';
  private slotColors: Record<number, THREE.Color> = {};
  /** Per-cell colour keys ("Colour by"), or null for filament colours. */
  private keys: Uint8Array | null = null;
  private range = { from: 0, to: -1 };
  private gap = 0;

  constructor(private readonly parent: THREE.Object3D) {}

  build(grid: Grid): void {
    this.dispose();
    this.grid = grid;
    setGridUniforms(grid.width, grid.originX, grid.originY);
    this.keys = null;
    this.setColors(grid.colors);
    for (let k = 0; k < grid.layers; k++) {
      const mesh = new THREE.Mesh(this.geometry(k), makeVoxelMaterial(grid.zBounds[k], grid.zBounds[k + 1]));
      mesh.userData.layer = k;
      this.parent.add(mesh);
      this.meshes.push(mesh);
      const ghostDepth = new THREE.Mesh(mesh.geometry, ghostDepthMaterial);
      ghostDepth.renderOrder = 1; // after the shown voxels
      const ghostTint = new THREE.Mesh(mesh.geometry, ghostMaterial);
      ghostTint.renderOrder = 2;
      this.parent.add(ghostDepth, ghostTint);
      this.ghosts.push([ghostDepth, ghostTint]);
    }
    this.filtered = new Array(grid.layers).fill(null);
    this.dirty = new Array(grid.layers).fill(false);
    this.keep = null;
    this.topLayer = null;
    this.topKeep = null;
    this.range = { from: 0, to: grid.layers - 1 };
    this.apply();
  }

  private setColors(colors: Record<number, string>): void {
    this.slotColors = {};
    for (const [key, hex] of Object.entries(colors)) this.slotColors[Number(key)] = new THREE.Color(hex);
  }

  /**
   * Colours cells by key (one per cell, e.g. feature or order band) with these
   * colours, or by filament with keys null and the grid's colours. Rebuilds the
   * full meshes now; filtered ones are rebuilt in update().
   */
  setColoring(keys: Uint8Array | null, colors: Record<number, string>): void {
    if (!this.grid) return;
    this.keys = keys;
    this.setColors(colors);
    this.meshes.forEach((mesh, k) => {
      const old = mesh.geometry;
      mesh.geometry = this.geometry(k);
      for (const ghost of this.ghosts[k]) ghost.geometry = mesh.geometry;
      old.dispose();
    });
    if (this.keep) this.dirty.fill(true);
    else if (this.topLayer !== null) this.dirty[this.topLayer] = true;
    this.apply();
  }

  /** Geometry for one layer (vertex colours are linear; THREE.Color converts from sRGB). */
  private geometry(k: number, keep: Keep | null = null): THREE.BufferGeometry {
    const data = meshLayer(this.grid!, k, keep, this.keys);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(toThreeArray(data.positions), 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(toThreeArray(data.normals), 3));
    const fallback = Object.values(this.slotColors)[0] ?? new THREE.Color(0x888888);
    const colors = new Float32Array(data.slots.length * 3);
    for (let v = 0; v < data.slots.length; v++) {
      const c = this.slotColors[data.slots[v]] ?? fallback;
      colors[v * 3] = c.r; colors[v * 3 + 1] = c.g; colors[v * 3 + 2] = c.b;
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.setIndex(new THREE.BufferAttribute(data.indices, 1));
    geometry.computeBoundingSphere();
    return geometry;
  }

  /** Shows layers from..to (0-based, inclusive). */
  setRange(from: number, to: number): void {
    this.range = { from, to };
    this.apply();
  }

  setExplode(gapMm: number): void {
    this.gap = gapMm;
    this.apply();
  }

  /** Gone removes hidden voxels; Ghost draws the whole model faintly behind what is shown. */
  setHiddenMode(mode: HiddenMode): void {
    this.hiddenMode = mode;
    this.apply();
  }

  /** Hides the voxels keep rejects (null shows them all). Rebuilds happen in update(). */
  setKeep(keep: Keep | null): void {
    this.keep = keep;
    if (!keep) {
      this.filtered.forEach((_, k) => this.disposeFiltered(k));
      if (this.topLayer !== null) this.dirty[this.topLayer] = true;
    } else {
      this.dirty.fill(true);
    }
    this.apply();
  }

  /**
   * Playback inside a layer: shows only the cells of that layer that keep
   * accepts (on top of the cut and filters). null clears it.
   */
  setTopKeep(layer: number | null, keep: Keep | null): void {
    const previous = this.topLayer;
    this.topLayer = keep ? layer : null;
    this.topKeep = keep;
    if (previous !== null && previous !== this.topLayer) {
      if (this.keep) this.dirty[previous] = true;
      else this.disposeFiltered(previous);
    }
    if (this.topLayer !== null) this.dirty[this.topLayer] = true;
    this.apply();
  }

  /** The keep test for one layer: the filters, and playback on the top layer. */
  private keepFor(k: number): Keep | null {
    const a = this.keep;
    const b = k === this.topLayer ? this.topKeep : null;
    if (a && b) return (ix, iy, slot, i) => a(ix, iy, slot, i) && b(ix, iy, slot, i);
    return a || b;
  }

  /** Once per frame: rebuilds the filtered meshes of layers in range that are out of date. */
  update(): void {
    if (!this.grid) return;
    let rebuilt = false;
    for (let k = this.range.from; k <= this.range.to; k++) {
      if (!this.dirty[k]) continue;
      const keep = this.keepFor(k);
      if (!keep) { this.dirty[k] = false; continue; }
      const geometry = this.geometry(k, keep);
      const existing = this.filtered[k];
      if (existing) {
        existing.geometry.dispose();
        existing.geometry = geometry;
      } else {
        // Shares the full mesh's material: same layer, same grid lines.
        const mesh = new THREE.Mesh(geometry, this.meshes[k].material);
        mesh.userData.layer = k;
        this.parent.add(mesh);
        this.filtered[k] = mesh;
      }
      this.dirty[k] = false;
      rebuilt = true;
    }
    if (rebuilt) this.apply();
  }

  private disposeFiltered(k: number): void {
    const mesh = this.filtered[k];
    if (!mesh) return;
    this.parent.remove(mesh);
    mesh.geometry.dispose();
    this.filtered[k] = null;
    this.dirty[k] = false;
  }

  private apply(): void {
    this.meshes.forEach((mesh, k) => {
      const inRange = k >= this.range.from && k <= this.range.to;
      const filteredLayer = Boolean(this.keep) || k === this.topLayer;
      mesh.visible = inRange && !filteredLayer;
      mesh.position.y = k * this.gap;
      const ghostVisible = this.hiddenMode === 'ghost' && (!inRange || filteredLayer);
      for (const ghost of this.ghosts[k]) {
        ghost.visible = ghostVisible;
        ghost.position.y = k * this.gap;
      }
      const filtered = this.filtered[k];
      if (filtered) {
        filtered.visible = inRange && filteredLayer;
        filtered.position.y = k * this.gap;
      }
    });
  }

  /** A point in the layers' own space (print layout, before any flip) to world space. */
  toWorld(point: THREE.Vector3): THREE.Vector3 {
    this.parent.updateMatrixWorld();
    return point.applyMatrix4(this.parent.matrixWorld);
  }

  layerVisible(k: number): boolean {
    return k >= this.range.from && k <= this.range.to;
  }

  /** Meshes a click can hit. */
  pickables(): THREE.Mesh[] {
    return [...this.meshes, ...this.filtered].filter((mesh): mesh is THREE.Mesh => Boolean(mesh && mesh.visible));
  }

  dispose(): void {
    this.filtered.forEach((_, k) => this.disposeFiltered(k));
    for (const pair of this.ghosts) this.parent.remove(...pair); // they share the full mesh's geometry
    this.ghosts = [];
    for (const mesh of this.meshes) {
      this.parent.remove(mesh);
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
    this.meshes = [];
    this.grid = null;
  }
}
