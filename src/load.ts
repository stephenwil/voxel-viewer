import * as THREE from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { unzipSync } from 'fflate';
import { createVoxelizer, read3mf, type GcodeGrid, type Grid, type Part, type Settings, type Size3, type Toolpath, type VoxelSize } from './core';
import { $ } from './dom';
import type { WorkerIn, WorkerOut } from './gcode-worker';

export { isGcodeName } from './gcode-file';

const IMPORT_COLOR = '#38BDF8';

function trianglesFromObject(root: THREE.Object3D): Float32Array {
  root.updateMatrixWorld(true);
  const chunks: ArrayLike<number>[] = [];
  root.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry || !mesh.geometry.attributes.position) return;
    const geometry = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
    geometry.applyMatrix4(mesh.matrixWorld);
    chunks.push(geometry.attributes.position.array);
    geometry.dispose();
  });
  const total = chunks.reduce((sum, a) => sum + a.length, 0);
  const triangles = new Float32Array(total);
  let offset = 0;
  for (const chunk of chunks) { triangles.set(chunk, offset); offset += chunk.length; }
  return triangles;
}

/** Reads an STL, OBJ or 3MF into parts (and, for 3MF, the slicer's print settings). */
export function partsFromFile(name: string, buffer: ArrayBuffer): { parts: Part[]; settings: Settings | null } {
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (ext === 'stl') {
    const geometry = new STLLoader().parse(buffer);
    const triangles = trianglesFromObject(new THREE.Mesh(geometry));
    geometry.dispose();
    return { parts: [{ name, slot: 1, color: IMPORT_COLOR, triangles }], settings: null };
  }
  if (ext === 'obj') {
    const root = new OBJLoader().parse(new TextDecoder().decode(buffer));
    return { parts: [{ name, slot: 1, color: IMPORT_COLOR, triangles: trianglesFromObject(root) }], settings: null };
  }
  if (ext === '3mf') {
    let files: Record<string, Uint8Array>;
    try {
      files = unzipSync(new Uint8Array(buffer));
    } catch {
      throw new Error("This 3MF can't be opened (damaged or encrypted).");
    }
    return read3mf(files);
  }
  throw new Error('Choose an STL, OBJ or 3MF file.');
}

/** A small three-colour stack for trying the viewer without a file. */
export function demoParts(): Part[] {
  const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, slot: number, color: string): Part => {
    const v = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
    const faces = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [2, 3, 7], [2, 7, 6], [1, 2, 6], [1, 6, 5], [3, 0, 4], [3, 4, 7]];
    const triangles = new Float32Array(faces.length * 9);
    faces.forEach((face, i) => face.forEach((vi, j) => triangles.set(v[vi], i * 9 + j * 3)));
    return { name: `Block ${slot}`, slot, color, triangles };
  };
  return [
    box(-20, -20, 0, 20, 20, 3, 1, '#292A2A'),
    box(-15, -15, 3, 15, 15, 4, 2, '#00A66F'),
    box(-5, -5, 4, 5, 5, 5.2, 3, '#F3F3EC'),
  ];
}

let activeJob: { cancelled: boolean } | null = null;
let activeWorker: { worker: Worker; reject: (error: Error) => void } | null = null;

export function cancelVoxelize(): void {
  if (activeJob) activeJob.cancelled = true;
  if (activeWorker) {
    activeWorker.worker.terminate();
    activeWorker.reject(new Error('Cancelled'));
    activeWorker = null;
    $('progress').hidden = true;
  }
}

/**
 * Reads a G-code file (.gcode or .gcode.3mf) and builds its voxels in a worker,
 * with the progress bar and Cancel. width null: the file's nozzle size.
 */
export function loadToolpath(name: string, buffer: ArrayBuffer, width: number | null = null): Promise<{ toolpath: Toolpath; grid: GcodeGrid }> {
  cancelVoxelize();
  const worker = new Worker(new URL('./gcode-worker.ts', import.meta.url), { type: 'module' });
  $('progress').hidden = false;
  $('progress-bar').style.width = '0%';
  $('progress-text').textContent = 'Reading G-code… 0%';
  return new Promise((resolve, reject) => {
    const handle = { worker, reject };
    activeWorker = handle;
    const finish = () => {
      worker.terminate();
      if (activeWorker === handle) { activeWorker = null; $('progress').hidden = true; }
    };
    worker.onmessage = (event: MessageEvent<WorkerOut>) => {
      const message = event.data;
      if (message.type === 'progress') {
        // Reading is the first 70% of the bar, building voxels the rest.
        const pct = Math.round(100 * (message.stage === 'Reading' ? 0.7 * message.fraction : 0.7 + 0.3 * message.fraction));
        $('progress-bar').style.width = `${pct}%`;
        $('progress-text').textContent = `${message.stage === 'Reading' ? 'Reading G-code' : 'Building voxels'}… ${pct}%`;
      } else if (message.type === 'done') {
        finish();
        resolve({ toolpath: message.toolpath, grid: message.grid });
      } else {
        finish();
        reject(new Error(message.message));
      }
    };
    worker.onerror = (event) => {
      event.preventDefault();
      finish();
      reject(new Error(event.message || "The G-code couldn't be read."));
    };
    worker.postMessage({ name, buffer, width } satisfies WorkerIn, [buffer]);
  });
}

/** Runs a voxelizer across animation frames with a progress bar. Rejects with 'Cancelled'. */
export function voxelize(parts: Part[], size: Size3, voxelSize: VoxelSize): Promise<Grid> {
  cancelVoxelize();
  const job = createVoxelizer(parts, size, voxelSize); // throws when too many cells
  const handle = { cancelled: false };
  activeJob = handle;
  $('progress').hidden = false;
  $('progress-bar').style.width = '0%';
  return new Promise((resolve, reject) => {
    let chunk = 256;
    const step = () => {
      if (handle.cancelled) {
        if (activeJob === handle) { activeJob = null; $('progress').hidden = true; }
        reject(new Error('Cancelled'));
        return;
      }
      try {
        const started = performance.now();
        const done = job.run(chunk);
        const elapsed = performance.now() - started;
        chunk = Math.max(16, Math.round(chunk * (elapsed > 0 ? Math.min(4, 12 / elapsed) : 4)));
        const pct = Math.round((job.columnsDone / job.totalColumns) * 100);
        $('progress-bar').style.width = `${pct}%`;
        $('progress-text').textContent = `Building voxels… ${pct}%`;
        if (done) {
          activeJob = null;
          $('progress').hidden = true;
          resolve(job.grid);
        } else {
          requestAnimationFrame(step);
        }
      } catch (error) {
        activeJob = null;
        $('progress').hidden = true;
        reject(error);
      }
    };
    requestAnimationFrame(step);
  });
}
