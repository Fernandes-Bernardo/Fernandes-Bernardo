// The banner tests lean on these helpers to call collisions and line of sight,
// so a bug here would let a broken animation pass. Hand-checked cases only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { angleDiff, polysOverlap, rectPoly, segmentHitsRect } from './helpers/geometry.mjs';

test('angleDiff wraps around the circle', () => {
  assert.equal(angleDiff(350, 10), 20);
  assert.equal(angleDiff(-90, 270), 0);
  assert.equal(angleDiff(0, 180), 180);
});

test('polysOverlap separates a square from a rotated square beside it', () => {
  const a = rectPoly({ x: 0, y: 0, w: 10, h: 10 });
  const diamondFar = [[20, 5], [25, 0], [30, 5], [25, 10]];
  const diamondTouchingInside = [[8, 5], [13, 0], [18, 5], [13, 10]];
  assert.equal(polysOverlap(a, diamondFar), false);
  assert.equal(polysOverlap(a, diamondTouchingInside), true);
});

test('polysOverlap does not count shared edges as a collision', () => {
  const a = rectPoly({ x: 0, y: 0, w: 10, h: 10 });
  const b = rectPoly({ x: 10, y: 0, w: 10, h: 10 });
  assert.equal(polysOverlap(a, b), false);
});

test('segmentHitsRect sees a ray crossing a box and misses one passing beside it', () => {
  const box = { x: 10, y: 10, w: 10, h: 10 };
  assert.equal(segmentHitsRect([0, 15], [30, 15], box), true);
  assert.equal(segmentHitsRect([0, 5], [30, 5], box), false);
  assert.equal(segmentHitsRect([0, 15], [9, 15], box), false);
});
