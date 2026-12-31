import type { Settings, VoxelSize } from './types';

export const DEFAULT_WIDTH = 0.4;
export const DEFAULT_LAYER_HEIGHT = 0.2;
const EPS = 1e-6;

const round = (value: number, step: number) => Math.round(value / step) * step;
export const round6 = (value: number) => Math.round(value * 1e6) / 1e6;

/**
 * Layer boundaries from 0 to heightMm: a first layer, then layerHeightMm
 * steps. The last layer is clamped to the model top, so it can be thinner.
 */
export function layerTable(heightMm: number, firstLayerMm: number, layerHeightMm: number): Float64Array {
  if (!(heightMm > 0) || !(firstLayerMm > 0) || !(layerHeightMm > 0)) {
    throw new Error('Height, first layer and layer height must be positive.');
  }
  const bounds = [0];
  let top = Math.min(firstLayerMm, heightMm);
  bounds.push(round6(top));
  while (heightMm - top > EPS) {
    top = Math.min(top + layerHeightMm, heightMm);
    bounds.push(round6(top));
  }
  bounds[bounds.length - 1] = heightMm;
  return Float64Array.from(bounds);
}

/** Voxel size from the file's print settings, or the defaults. */
export function defaultVoxelSize(settings: Settings | null): Required<VoxelSize> {
  const width = settings && settings.nozzle! > 0 ? settings.nozzle! : DEFAULT_WIDTH;
  const layerHeight = settings && settings.layerHeight! > 0 ? settings.layerHeight! : DEFAULT_LAYER_HEIGHT;
  const firstLayer = settings && settings.firstLayer! > 0 ? settings.firstLayer! : layerHeight;
  const fromFile = Boolean(settings && (settings.nozzle! > 0 || settings.layerHeight! > 0 || settings.firstLayer! > 0));
  return { width, layerHeight, firstLayer, fromFile };
}

/** Typical layer heights for a nozzle: 25–80% of its diameter. */
export function layerHeightRange(nozzle: number): { min: number; max: number } {
  return {
    min: round6(round(nozzle * 0.25, 0.01)),
    max: round6(round(nozzle * 0.8, 0.01)),
  };
}
