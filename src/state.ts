import type { Grid, Part, Settings, Size3, Toolpath, VoxelSize } from './core';

/** The loaded model and its voxel grid. */
export interface AppState {
  name: string | null;
  /** Normalized parts (print coordinates, mm). */
  parts: Part[] | null;
  size: Size3 | null;
  /** Print settings from the file, or null. */
  settings: Settings | null;
  /** The applied voxel size. */
  voxelSize: VoxelSize | null;
  grid: Grid | null;
  sizeSource: string;
  explodeGap: number;
  /** The open G-code's moves (null for a model). */
  toolpath: Toolpath | null;
  /** The model's grid that was open before the G-code, for the comparison ghost. */
  compareGrid: Grid | null;
  /** "Show face up": the stack is drawn turned over, bed side on top. Kept across files. */
  faceUp: boolean;
}

export const app: AppState = {
  name: null,
  parts: null,
  size: null,
  settings: null,
  voxelSize: null,
  grid: null,
  sizeSource: '',
  explodeGap: 0,
  toolpath: null,
  compareGrid: null,
  faceUp: false,
};
