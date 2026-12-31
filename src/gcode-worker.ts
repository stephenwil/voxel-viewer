/// <reference lib="webworker" />
/** Reads G-code and builds its voxels off the main thread. */
import { fitToolpathWidth, parseGcode, voxelizeToolpath, type GcodeGrid, type Toolpath } from './core';
import { gcodeText } from './gcode-file';

export type WorkerIn = { name: string; buffer: ArrayBuffer; width: number | null };
export type WorkerOut =
  | { type: 'progress'; stage: 'Reading' | 'Building voxels'; fraction: number }
  | { type: 'done'; toolpath: Toolpath; grid: GcodeGrid }
  | { type: 'error'; message: string };

const post = (message: WorkerOut, transfer: Transferable[] = []) => (self as DedicatedWorkerGlobalScope).postMessage(message, transfer);

self.onmessage = (event: MessageEvent<WorkerIn>) => {
  try {
    const { name, buffer, width } = event.data;
    const text = gcodeText(name, buffer);
    const toolpath = parseGcode(text, (fraction) => post({ type: 'progress', stage: 'Reading', fraction }));
    // A print too big for the cell cap gets wider voxels (main.ts says so).
    const fitted = fitToolpathWidth(toolpath, width ?? toolpath.settings.nozzle ?? 0.4).width;
    const grid = voxelizeToolpath(toolpath, fitted,
      (fraction) => post({ type: 'progress', stage: 'Building voxels', fraction }));
    const t = toolpath;
    const transfer = [t.x0, t.y0, t.x1, t.y1, t.layer, t.feature, t.tool, t.printing, t.width, t.tEnd,
      grid.cells, grid.move, grid.feature, grid.zBounds].map((a) => a.buffer as ArrayBuffer);
    post({ type: 'done', toolpath, grid }, transfer);
  } catch (error) {
    post({ type: 'error', message: error instanceof Error ? error.message : String(error) });
  }
};
