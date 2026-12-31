import { expect, test } from 'bun:test';
import { FEATURES } from '../src/core';
import { featurePalette, orderPalette } from '../src/color-by';

test('order palette runs dark blue, cyan, yellow over 32 bands', () => {
  const p = orderPalette(32);
  expect(Object.keys(p).length).toBe(32);
  expect(p[1]).toBe('#1E3A8A');
  expect(p[32]).toBe('#FDE047');
  // Band 16.5 would be exactly cyan; 16 and 17 sit either side of it.
  const channel = (hex: string, k: number) => parseInt(hex.slice(1 + 2 * k, 3 + 2 * k), 16);
  expect(Math.abs(channel(p[16], 2) - 0xEE)).toBeLessThan(12);
  expect(Math.abs(channel(p[17], 1) - 0xD3)).toBeLessThan(12);
});

test('feature palette is the feature colours by id', () => {
  const p = featurePalette();
  for (const f of FEATURES) expect(p[f.id]).toBe(f.color);
});
