import type { Axis, Grid, Keep, ViewFilter } from './types';

/** A keep test for a cut, a colour filter and a feature filter, or null when nothing is filtered. */
export function makeKeep(filter: ViewFilter): Keep | null {
  const { cut, slots } = filter;
  const features = filter.featureOf ? filter.features ?? null : null;
  const featureOf = filter.featureOf;
  if (!cut && !slots && !features) return null;
  return (ix, iy, slot, i) => {
    if (slots && !slots.has(slot)) return false;
    if (features && !features.has(featureOf![i])) return false;
    if (cut) {
      const c = cut.axis === 'x' ? ix : iy;
      if (cut.keepHigh ? c < cut.index : c >= cut.index) return false;
    }
    return true;
  };
}

/** A cut given in millimetres (for a grid other than the one the cut was made on): keeps cells by their centres. */
export function makeCutKeepMm(
  grid: Pick<Grid, 'originX' | 'originY' | 'width'>, cut: { axis: Axis; mm: number; keepHigh: boolean },
): Keep {
  const origin = cut.axis === 'x' ? grid.originX : grid.originY;
  return (ix, iy) => {
    const centre = origin + ((cut.axis === 'x' ? ix : iy) + 0.5) * grid.width;
    return cut.keepHigh ? centre >= cut.mm : centre < cut.mm;
  };
}
