/** Line geometry for the nozzle's path, one layer at a time (no three.js, so it can be tested). */
import { FEATURES } from './core';
import type { Toolpath } from './core';

export interface PathLayerArrays {
  /** Printing segments: 2 points × xyz each, in three.js coordinates (print X, Z up, -Y). */
  printPositions: Float32Array;
  /** sRGB colour per printing segment, from its feature. */
  printHex: string[];
  /** Per vertex, filled by the caller with linear colour (2 × rgb per segment). */
  printColors: Float32Array;
  /** Move index of each printing segment, rising. */
  printMoves: Int32Array;
  travelPositions: Float32Array;
  travelMoves: Int32Array;
}

/** Layer k's moves as line segments, lifted `lift` mm above the layer top. */
export function pathLayerArrays(tp: Toolpath, k: number, offsetX: number, offsetY: number, lift: number): PathLayerArrays {
  const { firstMove, endMove, z } = tp.layers[k];
  const y = z + lift;
  const print: number[] = []; const travel: number[] = [];
  const printMoves: number[] = []; const travelMoves: number[] = [];
  const printHex: string[] = [];
  for (let i = firstMove; i < endMove; i++) {
    const seg = [tp.x0[i] - offsetX, y, -(tp.y0[i] - offsetY), tp.x1[i] - offsetX, y, -(tp.y1[i] - offsetY)];
    if (tp.printing[i]) {
      print.push(...seg);
      printMoves.push(i);
      printHex.push(FEATURES[tp.feature[i] - 1]?.color ?? '#6B7280');
    } else {
      travel.push(...seg);
      travelMoves.push(i);
    }
  }
  return {
    printPositions: Float32Array.from(print),
    printHex,
    printColors: new Float32Array(print.length),
    printMoves: Int32Array.from(printMoves),
    travelPositions: Float32Array.from(travel),
    travelMoves: Int32Array.from(travelMoves),
  };
}

/** How many segments belong to moves already done (move index < done). moves is rising. */
export function segmentsBefore(moves: Int32Array, done: number): number {
  let lo = 0; let hi = moves.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (moves[mid] < done) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
