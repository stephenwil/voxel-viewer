import { expect, test } from 'bun:test';
import type { Keep } from '../src/core';
import * as THREE from 'three';
import { cutPositionMm, defaultCutIndex, flipPlacement, formatDuration, layerContaining, movesPerSecond, playbackMove, playbackTop, setFrom, setOneLayer, setTo, voxelShown } from '../src/view-state';

test('setFrom clamps to to', () => {
  expect(setFrom({ from: 0, to: 5 }, 9, 24, false)).toEqual({ from: 5, to: 5 });
});

test('setTo clamps to from', () => {
  expect(setTo({ from: 5, to: 10 }, 2, 24, false)).toEqual({ from: 5, to: 5 });
});

test('clamps to the layer count', () => {
  expect(setTo({ from: 0, to: 5 }, 99, 24, false)).toEqual({ from: 0, to: 23 });
  expect(setFrom({ from: 2, to: 5 }, -3, 24, false).from).toBe(0);
});

test('one layer moves both', () => {
  expect(setFrom({ from: 3, to: 3 }, 7, 24, true)).toEqual({ from: 7, to: 7 });
  expect(setTo({ from: 3, to: 3 }, 7, 24, true)).toEqual({ from: 7, to: 7 });
});

test('switching one layer on collapses to from', () => {
  expect(setOneLayer({ from: 2, to: 9 }, true)).toEqual({ from: 2, to: 2 });
  expect(setOneLayer({ from: 2, to: 9 }, false)).toEqual({ from: 2, to: 9 });
});

test('single-layer model', () => {
  expect(setTo({ from: 0, to: 0 }, 5, 1, false)).toEqual({ from: 0, to: 0 });
  expect(setFrom({ from: 0, to: 0 }, 5, 1, true)).toEqual({ from: 0, to: 0 });
});

test('cut defaults', () => {
  expect(defaultCutIndex(250)).toBe(125);
  expect(cutPositionMm(-50, 0.4, 125)).toBeCloseTo(0);
});

test('playback', () => {
  expect(playbackTop(2, 10, 0, 4)).toEqual({ top: 2, done: false });
  expect(playbackTop(2, 10, 1000, 4)).toEqual({ top: 6, done: false });
  expect(playbackTop(2, 10, 5000, 4)).toEqual({ top: 10, done: true });
  expect(playbackTop(4, 4, 0, 4)).toEqual({ top: 4, done: true });
});

test('voxelShown', () => {
  const range = { from: 2, to: 5 };
  const slotOne: Keep = (_ix, _iy, slot) => slot === 1;
  expect(voxelShown(range, slotOne, 0, 0, 3, 1, 0)).toBe(true);
  expect(voxelShown(range, slotOne, 0, 0, 6, 1, 0)).toBe(false);
  expect(voxelShown(range, slotOne, 0, 0, 3, 2, 0)).toBe(false);
  expect(voxelShown(range, null, 0, 0, 3, 2, 0)).toBe(true);
});

test('formatDuration', () => {
  expect(formatDuration(3528)).toBe('58 m 48 s');
  expect(formatDuration(1265)).toBe('21 m 05 s');
  expect(formatDuration(42.4)).toBe('42 s');
  expect(formatDuration(3725)).toBe('1 h 02 m');
  expect(formatDuration(0)).toBe('0 s');
});

test('movesPerSecond', () => {
  expect(movesPerSecond(1)).toBe(25);
  expect(movesPerSecond(20)).toBeGreaterThan(150_000);
  expect(movesPerSecond(20)).toBeLessThan(250_000);
  for (let s = 2; s <= 20; s++) expect(movesPerSecond(s)).toBeGreaterThan(movesPerSecond(s - 1));
});

test('playbackMove', () => {
  expect(playbackMove(100, 200, 500, 100)).toEqual({ move: 150, done: false });
  expect(playbackMove(100, 200, 5000, 100)).toEqual({ move: 200, done: true });
  expect(playbackMove(100, 200, 0, 100)).toEqual({ move: 100, done: false });
});

test('layerContaining', () => {
  const bounds = Float64Array.from([0, 0.25, 0.45, 0.65]);
  expect(layerContaining(bounds, 0.1)).toBe(0);
  expect(layerContaining(bounds, 0.35)).toBe(1);
  expect(layerContaining(bounds, 0.6)).toBe(2);
  expect(layerContaining(bounds, 5)).toBe(2); // above the top: the top layer
  expect(layerContaining(bounds, -1)).toBe(0);
});

test('flipPlacement turns the stack over and keeps it on the bed', () => {
  expect(flipPlacement(false, 3.5)).toEqual({ rotationZ: 0, y: 0 });
  const on = flipPlacement(true, 3.5);
  expect(on).toEqual({ rotationZ: Math.PI, y: 3.5 });
  // Print (x, y, z) is three (x, z, -y) inside the group; flipped, the bed side (z 0) is on top.
  const group = new THREE.Group();
  group.rotation.z = on.rotationZ;
  group.position.y = on.y;
  group.updateMatrixWorld();
  const bedSide = new THREE.Vector3(2, 0, -5).applyMatrix4(group.matrixWorld); // print (2, 5, 0)
  const back = new THREE.Vector3(2, 3.5, -5).applyMatrix4(group.matrixWorld); // print (2, 5, 3.5)
  expect(bedSide.y).toBeCloseTo(3.5);
  expect(back.y).toBeCloseTo(0);
  // Turned over about the front-to-back axis, like turning a coaster over in your hand:
  // left and right swap, front and back stay, so the face reads upright from the usual view.
  expect(bedSide.x).toBeCloseTo(-2);
  expect(bedSide.z).toBeCloseTo(-5);
});
