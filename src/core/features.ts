/** The kinds of line a slicer prints, as a short fixed list. */
export interface FeatureInfo { id: number; name: string; color: string }

const LIST: [string, string][] = [
  ['Outer wall', '#F59E0B'],
  ['Inner wall', '#FBBF24'],
  ['Overhang wall', '#F97316'],
  ['Top surface', '#EF4444'],
  ['Bottom surface', '#A855F7'],
  ['Internal solid infill', '#8B5CF6'],
  ['Sparse infill', '#22C55E'],
  ['Gap infill', '#14B8A6'],
  ['Bridge', '#3B82F6'],
  ['Support', '#94A3B8'],
  ['Prime tower', '#64748B'],
  ['Skirt/brim', '#CBD5E1'],
  ['Other', '#6B7280'],
];

export const FEATURES: FeatureInfo[] = LIST.map(([name, color], i) => ({ id: i + 1, name, color }));
const ID: Record<string, number> = Object.fromEntries(FEATURES.map((f) => [f.name.toLowerCase(), f.id]));
export const PRIME_TOWER = ID['prime tower'];
const OTHER = ID.other;

/** Slicer names (OrcaSlicer ;TYPE:, Bambu ; FEATURE:, PrusaSlicer) to a feature id. */
const ALIASES: Record<string, string> = {
  'external perimeter': 'outer wall',
  perimeter: 'inner wall',
  'overhang perimeter': 'overhang wall',
  'top solid infill': 'top surface',
  'bottom solid infill': 'bottom surface',
  'solid infill': 'internal solid infill',
  'internal infill': 'sparse infill',
  'wipe tower': 'prime tower',
  skirt: 'skirt/brim',
  brim: 'skirt/brim',
};

export function featureId(type: string): number {
  const name = type.trim().toLowerCase();
  if (ID[name]) return ID[name];
  if (ALIASES[name]) return ID[ALIASES[name]];
  if (name.includes('bridge')) return ID.bridge;
  if (name.startsWith('support')) return ID.support;
  if (name.includes('skirt') || name.includes('brim')) return ID['skirt/brim'];
  return OTHER;
}
