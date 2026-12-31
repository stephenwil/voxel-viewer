/** Colour palettes for "Colour by": feature and print order. */
import { FEATURES } from './core';

const STOPS = ['#1E3A8A', '#22D3EE', '#FDE047'];

const rgb = (hex: string) => [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16));
const hex = (c: number[]) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase()}`;

/** Keys 1..bands from first (dark blue) through cyan to last (yellow), interpolated in sRGB. */
export function orderPalette(bands = 32): Record<number, string> {
  const out: Record<number, string> = {};
  for (let k = 1; k <= bands; k++) {
    const t = bands > 1 ? (k - 1) / (bands - 1) : 0;
    const segment = Math.min(STOPS.length - 2, Math.floor(t * (STOPS.length - 1)));
    const local = t * (STOPS.length - 1) - segment;
    const a = rgb(STOPS[segment]);
    const b = rgb(STOPS[segment + 1]);
    out[k] = hex(a.map((v, i) => v + (b[i] - v) * local));
  }
  return out;
}

/** Feature id to its colour. */
export function featurePalette(): Record<number, string> {
  return Object.fromEntries(FEATURES.map((f) => [f.id, f.color]));
}
