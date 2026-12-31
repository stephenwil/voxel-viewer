import { expect, test } from 'bun:test';
import { layerTable } from '../src/core';
import { markerText } from '../src/view-state';

test('marker names the layer, its thickness and its height band', () => {
  const z = layerTable(1, 0.3, 0.2); // 0, 0.3, 0.5, 0.7, 0.9, 1.0
  expect(markerText(z, 0)).toEqual({ title: 'Layer 1 of 5', detail: '0.30 mm thick · z 0.00–0.30 mm' });
  expect(markerText(z, 2).detail).toBe('0.20 mm thick · z 0.50–0.70 mm');
  // The last layer is clamped to the model top, so it can be thinner.
  expect(markerText(z, 4).detail).toBe('0.10 mm thick · z 0.90–1.00 mm');
});
