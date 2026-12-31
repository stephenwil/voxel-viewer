/** Print coordinates in millimetres: X and Y on the bed, Z up. */

export interface Part {
  name: string;
  slot: number;
  color: string;
  /** Flat triangle list: 9 numbers (3 vertices × xyz) per triangle. */
  triangles: Float32Array;
}

/** Print settings read from a slicer project (any may be missing). */
export interface Settings {
  nozzle?: number;
  lineWidth?: number;
  layerHeight?: number;
  firstLayer?: number;
  printerModel?: string;
}

export interface VoxelSize {
  width: number;
  layerHeight: number;
  firstLayer: number;
  fromFile?: boolean;
}

export interface Size3 { x: number; y: number; z: number }

export interface Grid {
  nx: number;
  ny: number;
  layers: number;
  width: number;
  /** layers + 1 boundaries from 0 to the model top. */
  zBounds: Float64Array;
  originX: number;
  originY: number;
  /** Slot per cell (0 = empty), indexed (layer * ny + iy) * nx + ix. */
  cells: Uint8Array;
  colors: Record<number, string>;
  voxelSize: VoxelSize;
}

export interface MeshData {
  positions: Float32Array;
  normals: Float32Array;
  slots: Uint8Array;
  indices: Uint32Array;
  quadCount: number;
}

/** Whether a cell is shown: (ix, iy, slot, cell index) -> keep it. */
export type Keep = (ix: number, iy: number, slot: number, i: number) => boolean;
export type Axis = 'x' | 'y';
/** A vertical cut: keeps cells at index and above (keepHigh) or below index. */
export interface CutSpec { axis: Axis; index: number; keepHigh: boolean }
export interface ViewFilter {
  cut: CutSpec | null;
  slots: Set<number> | null;
  /** Feature ids to show (null: all), looked up per cell in featureOf. */
  features?: Set<number> | null;
  featureOf?: Uint8Array | null;
}

/** Voxels made from a toolpath: the usual grid plus, per cell, which move laid it. */
export interface GcodeGrid extends Grid {
  /** Per cell: index + 1 of the move that first filled it (0 = empty). */
  move: Uint32Array;
  /** Per cell: feature id of that move. */
  feature: Uint8Array;
  /** Bed mm = grid mm + offset (the object's centre on the bed). */
  offsetX: number;
  offsetY: number;
  /** Bounding box of the printed object, prime tower excluded. */
  objectSize: Size3;
}

/** Print settings read from a G-code file's comments (any may be missing). */
export interface GcodeSettings {
  printerModel?: string;
  nozzle?: number;
  layerHeight?: number;
  firstLayer?: number;
  estimatedSeconds?: number;
}

/** One printed layer of a toolpath: its moves are [firstMove, endMove). */
export interface ToolpathLayer { z: number; height: number; firstMove: number; endMove: number }

/** The moves of a sliced print, one entry per move (struct of arrays), in print order. */
export interface Toolpath {
  count: number;
  x0: Float32Array; y0: Float32Array; x1: Float32Array; y1: Float32Array;
  layer: Int32Array;
  feature: Uint8Array;
  tool: Uint8Array;
  /** 1 = extrudes over a length; 0 = travel. */
  printing: Uint8Array;
  /** Bead width in mm (0 for travel). */
  width: Float32Array;
  /** Seconds from the start of the print to the end of this move (approximate). */
  tEnd: Float32Array;
  layers: ToolpathLayer[];
  /** Filament colour per tool index. */
  colors: string[];
  settings: GcodeSettings;
}
