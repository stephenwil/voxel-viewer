import { expect, test } from 'bun:test';
import { cellIndex, featureId, fitToolpathWidth, MAX_CELLS, layerOfMove, orderKeys, parseGcode, voxelizeToolpath, type GcodeGrid } from '../src/core';

const fixture = (name: string) => Bun.file(new URL(`./fixtures/${name}`, import.meta.url)).text();
const square = parseGcode(await fixture('square.gcode'));
const toolchange = parseGcode(await fixture('toolchange.gcode'));

/** Cells of one layer as [centreX, centreY, cell index] in grid mm (object centred on 0). */
function cells(g: GcodeGrid, layer: number) {
  const out: { x: number; y: number; i: number }[] = [];
  for (let iy = 0; iy < g.ny; iy++) {
    for (let ix = 0; ix < g.nx; ix++) {
      out.push({ x: g.originX + (ix + 0.5) * g.width, y: g.originY + (iy + 0.5) * g.width, i: cellIndex(g, ix, iy, layer) });
    }
  }
  return out;
}

test('square wall is a closed one-to-two-cell ring', () => {
  const g = voxelizeToolpath(square, 0.4);
  const layer0 = cells(g, 0);
  // The square runs from -5 to 5 in grid mm. For every column along each side, 1 or 2 cells sit on the wall.
  for (const side of [-5, 5]) {
    const columns = new Map<number, number>();
    for (const c of layer0) {
      if (Math.abs(c.y - side) <= 0.4 && c.x > -4.6 && c.x < 4.6 && g.cells[c.i]) columns.set(c.x, (columns.get(c.x) ?? 0) + 1);
    }
    const xs = layer0.filter((c) => c.y === layer0[0].y && c.x > -4.6 && c.x < 4.6).length;
    expect(columns.size).toBe(xs);
    for (const n of columns.values()) expect(n === 1 || n === 2).toBe(true);
  }
  // Inside the ring, away from the infill line (y = 0), nothing is printed.
  const inside = layer0.filter((c) => Math.abs(c.x) < 4 && Math.abs(c.y) < 4 && Math.abs(c.y) > 0.8);
  expect(inside.length).toBeGreaterThan(0);
  for (const c of inside) expect(g.cells[c.i]).toBe(0);
  // The infill line is there, as Sparse infill.
  const infill = layer0.filter((c) => Math.abs(c.y) < 0.2 && Math.abs(c.x) < 2.8);
  for (const c of infill) expect(g.feature[c.i]).toBe(featureId('Sparse infill'));
});

test('first move keeps the cell', () => {
  const tp = parseGcode(`M83\n;LAYER_CHANGE\n;Z:0.2\n;HEIGHT:0.2\n;TYPE:Outer wall\n;WIDTH:0.42\nG0 X0 Y5\nG1 X10 Y5 E0.4 F1200\n;TYPE:Sparse infill\nG0 X5 Y0\nG1 X5 Y10 E0.4\n`);
  const g = voxelizeToolpath(tp, 0.4);
  const crossing = cells(g, 0).filter((c) => Math.abs(c.x) < 0.2 && Math.abs(c.y) < 0.2);
  expect(crossing.length).toBeGreaterThan(0);
  for (const c of crossing) {
    expect(g.feature[c.i]).toBe(featureId('Outer wall'));
    expect(g.move[c.i]).toBe(2); // move index 1 (after the travel) + 1
  }
});

test('move numbers follow the print order around the square', () => {
  const g = voxelizeToolpath(square, 0.4);
  const at = (x: number, y: number) => {
    const c = cells(g, 0).find((cell) => Math.abs(cell.x - x) <= 0.2 && Math.abs(cell.y - y) <= 0.2 && g.cells[cell.i])!;
    return g.move[c.i];
  };
  // Sides in order: bottom (y -5), right (x 5), top (y 5), left (x -5).
  expect(at(0, -5)).toBeLessThan(at(5, 0));
  expect(at(5, 0)).toBeLessThan(at(0, 5));
  expect(at(0, 5)).toBeLessThan(at(-5, 0));
});

test('slot is tool + 1 and colours come from the file', () => {
  const g = voxelizeToolpath(toolchange, 0.4);
  expect(new Set([...g.cells].filter(Boolean))).toEqual(new Set([1, 2]));
  expect(g.colors[1]).toBe('#FF0000');
  expect(g.colors[2]).toBe('#00FF00');
});

test('object centred without the prime tower', () => {
  const g = voxelizeToolpath(toolchange, 0.4);
  expect(g.offsetX).toBeCloseTo(5);
  expect(g.offsetY).toBeCloseTo(5);
  expect(g.objectSize.x).toBeCloseTo(10.42, 1);
  expect(g.objectSize.y).toBeCloseTo(10.42, 1);
  // The grid still reaches the tower at bed (20, 20) = grid (15, 15).
  expect(g.originX + g.nx * g.width).toBeGreaterThan(15);
  expect(g.originY + g.ny * g.width).toBeGreaterThan(15);
});

test('zBounds and voxel size from the file', () => {
  const g = voxelizeToolpath(square, 0.4);
  expect([...g.zBounds].map((z) => Math.round(z * 1000) / 1000)).toEqual([0, 0.2, 0.4]);
  expect(g.layers).toBe(2);
  expect(g.voxelSize).toEqual({ width: 0.4, layerHeight: 0.2, firstLayer: 0.2, fromFile: true });
  expect(g.objectSize.z).toBeCloseTo(0.4);
});

test('orderKeys bands rise through a layer', () => {
  const g = voxelizeToolpath(square, 0.4);
  const keys = orderKeys(g, 32);
  const layer0 = cells(g, 0).filter((c) => g.cells[c.i]);
  const byMove = [...layer0].sort((a, b) => g.move[a.i] - g.move[b.i]);
  expect(keys[byMove[0].i]).toBe(1);
  expect(keys[byMove[byMove.length - 1].i]).toBe(32);
  for (let k = 1; k < byMove.length; k++) expect(keys[byMove[k].i]).toBeGreaterThanOrEqual(keys[byMove[k - 1].i]);
  for (const c of cells(g, 0)) if (!g.cells[c.i]) expect(keys[c.i]).toBe(0);
});

test('layerOfMove', () => {
  expect(layerOfMove(square, 0)).toBe(0);
  expect(layerOfMove(square, square.layers[1].firstMove)).toBe(1);
  expect(layerOfMove(square, square.count - 1)).toBe(1);
});

test('too many cells is refused', () => {
  expect(() => voxelizeToolpath(square, 0.0005)).toThrow(/Too many voxels/);
});

test('fitToolpathWidth keeps the width when it fits and enlarges it when it does not', () => {
  expect(fitToolpathWidth(square, 0.4)).toEqual({ width: 0.4, scaled: false });
  const fitted = fitToolpathWidth(square, 0.0005);
  expect(fitted.scaled).toBe(true);
  expect(fitted.width).toBeGreaterThan(0.0005);
  const g = voxelizeToolpath(square, fitted.width);
  expect(g.nx * g.ny * g.layers).toBeLessThanOrEqual(MAX_CELLS);
});
