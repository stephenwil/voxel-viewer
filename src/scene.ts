import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { $ } from './dom';
import type { Size3 } from './core';

const canvas = $<HTMLCanvasElement>('canvas');
const viewport = $('viewport');

export const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

export const scene = new THREE.Scene();
scene.background = new THREE.Color(0x080b10);
export const camera = new THREE.PerspectiveCamera(40, 1, 0.05, 5000);
export const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;

// three.js now uses physical light units: step 1's intensities × π give the same look.
scene.add(new THREE.HemisphereLight(0xe0f2fe, 0x0f172a, 0.75 * Math.PI));
const keyLight = new THREE.DirectionalLight(0xffffff, 0.85 * Math.PI);
keyLight.position.set(1, 2.2, 1.4);
scene.add(keyLight);
const fillLight = new THREE.DirectionalLight(0x93c5fd, 0.3 * Math.PI);
fillLight.position.set(-1.5, 0.6, -1);
scene.add(fillLight);

let bedGrid: THREE.GridHelper | null = null;

/** A bed grid sized to the model footprint. */
export function updateBed(size: Size3): void {
  if (bedGrid) {
    scene.remove(bedGrid);
    bedGrid.geometry.dispose();
    (bedGrid.material as THREE.Material).dispose();
  }
  const span = Math.max(size.x, size.y);
  const step = span > 60 ? 10 : span > 15 ? 5 : 1;
  const extent = Math.ceil((span * 1.4) / step) * step;
  bedGrid = new THREE.GridHelper(extent, extent / step, 0x334155, 0x1e293b);
  bedGrid.position.y = -0.02;
  scene.add(bedGrid);
}

/** Frames the whole model; stackHeight includes layer spacing. */
export function resetView(size: Size3 | null, stackHeight: number): void {
  if (!size) {
    camera.position.set(60, 50, 70);
    controls.target.set(0, 0, 0);
  } else {
    const span = Math.max(size.x, size.y, size.z, 1);
    controls.target.set(0, stackHeight / 2, 0);
    camera.position.set(span * 0.95, span * 0.9 + stackHeight / 2, span * 1.2);
  }
  camera.near = Math.max(0.01, (size ? Math.max(size.x, size.y) : 50) / 5000);
  camera.updateProjectionMatrix();
  controls.update();
}

const frameCallbacks: ((now: number) => void)[] = [];

let focus: { start: number; duration: number; fromTarget: THREE.Vector3; toTarget: THREE.Vector3; fromCamera: THREE.Vector3; toCamera: THREE.Vector3 } | null = null;
// Dragging the view stops a focus move.
controls.addEventListener('start', () => { focus = null; });

/**
 * Swings the view onto target: the orbit centre moves there and the camera ends
 * distance away, keeping the current viewing direction.
 */
export function focusOn(target: THREE.Vector3, distance: number, durationMs = 600): void {
  const direction = camera.position.clone().sub(controls.target).normalize();
  focus = {
    start: performance.now(),
    duration: durationMs,
    fromTarget: controls.target.clone(),
    toTarget: target.clone(),
    fromCamera: camera.position.clone(),
    toCamera: target.clone().addScaledVector(direction, distance),
  };
}

function stepFocus(now: number): void {
  if (!focus) return;
  const t = Math.min(1, (now - focus.start) / focus.duration);
  const eased = t * t * (3 - 2 * t); // smoothstep
  controls.target.lerpVectors(focus.fromTarget, focus.toTarget, eased);
  camera.position.lerpVectors(focus.fromCamera, focus.toCamera, eased);
  if (t >= 1) focus = null;
}

/** Runs cb every animation frame, before rendering. */
export function onFrame(cb: (now: number) => void): void {
  frameCallbacks.push(cb);
}

function resize(): void {
  const w = viewport.clientWidth;
  const h = viewport.clientHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / Math.max(1, h);
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(viewport);

function animate(now: number): void {
  requestAnimationFrame(animate);
  for (const cb of frameCallbacks) cb(now);
  stepFocus(now);
  controls.update();
  renderer.render(scene, camera);
}

export function start(): void {
  resize();
  resetView(null, 0);
  requestAnimationFrame(animate);
}
