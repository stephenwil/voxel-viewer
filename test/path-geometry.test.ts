import { expect, test } from 'bun:test';
import { FEATURES, featureId, parseGcode } from '../src/core';
import { pathLayerArrays, segmentsBefore } from '../src/path-geometry';

const square = parseGcode(await Bun.file(new URL('./fixtures/square.gcode', import.meta.url)).text());

test('one layer: printing and travel segments in move order, in three coordinates', () => {
  const a = pathLayerArrays(square, 0, 5, 5, 0.02);
  expect(a.printMoves.length).toBe(5);
  expect(a.travelMoves.length).toBe(2);
  expect(a.printPositions.length).toBe(5 * 2 * 3);
  // First wall side: bed (0,0)->(10,0) is grid (-5,-5)->(5,-5); three = (x, z, -y), z = layer top + lift.
  expect(Array.from(a.printPositions.slice(0, 6))).toEqual([-5, expect.closeTo(0.22, 5), 5, 5, expect.closeTo(0.22, 5), 5] as never);
  for (let k = 1; k < a.printMoves.length; k++) expect(a.printMoves[k]).toBeGreaterThan(a.printMoves[k - 1]);
  // Colours: walls in the outer-wall colour, the infill line in the sparse-infill colour (linear floats 0..1).
  expect(a.printColors.length).toBe(5 * 2 * 3);
  const wall = FEATURES[featureId('Outer wall') - 1].color;
  expect(a.printHex[0]).toBe(wall);
  expect(a.printHex[4]).toBe(FEATURES[featureId('Sparse infill') - 1].color);
});

test('segmentsBefore counts segments of moves before the playhead', () => {
  const moves = Int32Array.from([3, 5, 9, 12]);
  expect(segmentsBefore(moves, 0)).toBe(0);
  expect(segmentsBefore(moves, 4)).toBe(1); // moves done = 4: move indices 0..3
  expect(segmentsBefore(moves, 6)).toBe(2);
  expect(segmentsBefore(moves, 100)).toBe(4);
});
