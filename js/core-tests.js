// core-tests.js — pure-logic tests (Node, zero DOM/canvas/audio).
// Run: node --test js/core-tests.js

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { AABB } from './engine.js';
import {
  substepsForVelocity,
  DASH_SPEED,
  WALK_SPEED,
  MAX_FALL_SPEED,
} from './physics.js';

// ---------------------------------------------------------------------------
// AABB overlap
// ---------------------------------------------------------------------------
test('AABB: overlapping boxes intersect', () => {
  assert.equal(AABB.overlaps({ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: 5, w: 10, h: 10 }), true);
});

test('AABB: touching edges do not overlap', () => {
  assert.equal(AABB.overlaps({ x: 0, y: 0, w: 10, h: 10 }, { x: 10, y: 0, w: 5, h: 5 }), false);
  assert.equal(AABB.overlaps({ x: 0, y: 0, w: 10, h: 10 }, { x: 0, y: 10, w: 5, h: 5 }), false);
});

test('AABB: separated boxes do not overlap', () => {
  assert.equal(AABB.overlaps({ x: 0, y: 0, w: 5, h: 5 }, { x: 20, y: 20, w: 5, h: 5 }), false);
});

test('AABB: point containment', () => {
  const box = { x: 4, y: 4, w: 8, h: 8 };
  assert.equal(AABB.pointIn(8, 8, box), true);
  assert.equal(AABB.pointIn(4, 4, box), true);
  assert.equal(AABB.pointIn(12, 8, box), false); // right edge exclusive
});

// ---------------------------------------------------------------------------
// Dash sub-step counts
// ---------------------------------------------------------------------------
test('dash velocity (10 px/frame) uses 3 sub-steps', () => {
  assert.equal(substepsForVelocity(DASH_SPEED, 0), 3);
  assert.equal(substepsForVelocity(-DASH_SPEED, 0), 3);
});

test('walk velocity (4 px/frame) uses 1 sub-step', () => {
  assert.equal(substepsForVelocity(WALK_SPEED, 0), 1);
});

test('max fall velocity uses 3 sub-steps', () => {
  assert.equal(substepsForVelocity(0, MAX_FALL_SPEED), 3);
});

test('sub-steps never drop below 1', () => {
  assert.equal(substepsForVelocity(0, 0), 1);
  assert.equal(substepsForVelocity(1, 1), 1);
});

test('each dash sub-step moves at most 4 px (no tunneling through 16px walls)', () => {
  const n = substepsForVelocity(DASH_SPEED, 0);
  assert.ok(DASH_SPEED / n <= 4);
});
