/** The nozzle's path drawn over the voxels: printing moves solid, travel dashed, and a nozzle marker. */
import * as THREE from 'three';
import { layerOfMove, type Toolpath } from './core';
import { pathLayerArrays, segmentsBefore, type PathLayerArrays } from './path-geometry';

const LIFT = 0.02;
const printMaterial = new THREE.LineBasicMaterial({ vertexColors: true });
const travelMaterial = new THREE.LineDashedMaterial({ color: 0x94a3b8, dashSize: 0.6, gapSize: 0.4 });

interface LayerLines { print: THREE.LineSegments; travel: THREE.LineSegments; arrays: PathLayerArrays }

export class PathLines {
  private group = new THREE.Group();
  private layers: (LayerLines | null)[] = [];
  private tp: Toolpath | null = null;
  private offsetX = 0;
  private offsetY = 0;
  private visible = false;
  private alwaysShowMarker = false;
  private range = { from: 0, to: -1 };
  private playhead: number | null = null;
  private gap = 0;
  private marker: THREE.Mesh;

  constructor(parent: THREE.Object3D) {
    parent.add(this.group);
    const cone = new THREE.ConeGeometry(0.3, 1, 16);
    cone.rotateX(Math.PI); // point down
    cone.translate(0, 0.5, 0); // tip at the origin
    this.marker = new THREE.Mesh(cone, new THREE.MeshBasicMaterial({ color: 0xf8fafc }));
    this.marker.renderOrder = 5;
    this.marker.visible = false;
    parent.add(this.marker);
  }

  /** Nothing is drawn until shown; each layer's lines are built the first time it is. */
  build(tp: Toolpath, offsetX: number, offsetY: number): void {
    this.dispose();
    this.tp = tp;
    this.offsetX = offsetX;
    this.offsetY = offsetY;
    this.layers = new Array(tp.layers.length).fill(null);
    this.range = { from: 0, to: tp.layers.length - 1 };
    this.playhead = null;
    this.apply();
  }

  setVisible(on: boolean): void { this.visible = on; this.apply(); }
  setAlwaysShowMarker(on: boolean): void { this.alwaysShowMarker = on; this.apply(); }
  setRange(from: number, to: number): void { this.range = { from, to }; this.apply(); }
  setPlayhead(move: number | null): void { this.playhead = move; this.apply(); }
  setExplode(gapMm: number): void { this.gap = gapMm; this.apply(); }

  /** White printing lines instead of feature colours (used when the voxels are coloured by feature). */
  setPlain(on: boolean): void {
    printMaterial.vertexColors = !on;
    printMaterial.color.set(on ? 0xf8fafc : 0xffffff);
    printMaterial.needsUpdate = true;
  }

  private ensure(k: number): LayerLines {
    const existing = this.layers[k];
    if (existing) return existing;
    const arrays = pathLayerArrays(this.tp!, k, this.offsetX, this.offsetY, LIFT);
    const color = new THREE.Color();
    arrays.printHex.forEach((hex, s) => {
      color.set(hex); // linear, as three.js wants vertex colours
      for (const v of [0, 1]) arrays.printColors.set([color.r, color.g, color.b], (s * 2 + v) * 3);
    });
    const printGeometry = new THREE.BufferGeometry();
    printGeometry.setAttribute('position', new THREE.BufferAttribute(arrays.printPositions, 3));
    printGeometry.setAttribute('color', new THREE.BufferAttribute(arrays.printColors, 3));
    const travelGeometry = new THREE.BufferGeometry();
    travelGeometry.setAttribute('position', new THREE.BufferAttribute(arrays.travelPositions, 3));
    const lines = {
      print: new THREE.LineSegments(printGeometry, printMaterial),
      travel: new THREE.LineSegments(travelGeometry, travelMaterial),
      arrays,
    };
    lines.travel.computeLineDistances();
    this.group.add(lines.print, lines.travel);
    this.layers[k] = lines;
    return lines;
  }

  private apply(): void {
    const tp = this.tp;
    this.group.visible = this.visible && Boolean(tp);
    this.marker.visible = false;
    if (!tp) return;
    const top = this.playhead !== null && this.playhead > 0 ? layerOfMove(tp, this.playhead - 1) : -1;
    if (this.visible) {
      for (let k = 0; k < this.layers.length; k++) {
        const inRange = k >= this.range.from && k <= this.range.to;
        if (!inRange) {
          const lines = this.layers[k];
          if (lines) lines.print.visible = lines.travel.visible = false;
          continue;
        }
        const lines = this.ensure(k);
        lines.print.visible = lines.travel.visible = true;
        lines.print.position.y = lines.travel.position.y = k * this.gap;
        if (this.playhead !== null && k === top) {
          lines.print.geometry.setDrawRange(0, 2 * segmentsBefore(lines.arrays.printMoves, this.playhead));
          lines.travel.geometry.setDrawRange(0, 2 * segmentsBefore(lines.arrays.travelMoves, this.playhead));
        } else {
          lines.print.geometry.setDrawRange(0, Infinity);
          lines.travel.geometry.setDrawRange(0, Infinity);
        }
      }
    }
    if ((this.visible || this.alwaysShowMarker) && this.playhead !== null && this.playhead > 0 && top >= this.range.from && top <= this.range.to) {
      const i = this.playhead - 1;
      this.marker.scale.setScalar(this.visible ? 1 : 3.5);
      this.marker.position.set(tp.x1[i] - this.offsetX, tp.layers[top].z + LIFT + top * this.gap, -(tp.y1[i] - this.offsetY));
      this.marker.visible = true;
    }
  }

  dispose(): void {
    for (const lines of this.layers) {
      if (!lines) continue;
      this.group.remove(lines.print, lines.travel);
      lines.print.geometry.dispose();
      lines.travel.geometry.dispose();
    }
    this.layers = [];
    this.tp = null;
    this.marker.visible = false;
  }
}
