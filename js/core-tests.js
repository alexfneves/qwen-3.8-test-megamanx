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
import { Level } from './level.js';
import { createPlayer, PLAYER_H } from './player.js';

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

// ---------------------------------------------------------------------------
// State-machine transitions (deterministic level + scripted input)
// ---------------------------------------------------------------------------
const lv = new Level();
const NO_INPUT = { left: false, right: false, up: false, down: false, shoot: false, dash: false, jumpPressed: false, jumpReleased: false };
const inp = (over) => ({ ...NO_INPUT, ...over });

// Place the player on the corridor floor (feet on the row-9 top, y=144).
function playerOnFloor(x = 400) {
  const p = createPlayer({ level: lv, x, y: 144 - PLAYER_H, spawnX: x, spawnY: 144 - PLAYER_H });
  // warm-up tick so grounded/coyote are established
  p.update(inp({}), { level: lv });
  return p;
}

const tick = (p, input) => p.update(input, { level: lv });

// ---------------------------------------------------------------------------
// grounded -> jump
// ---------------------------------------------------------------------------
test('grounded -> jump: press jump on the floor, vy goes negative', () => {
  const p = playerOnFloor();
  assert.equal(p.grounded, true);
  tick(p, inp({ jumpPressed: true }));
  assert.ok(p.vy < 0, `vy=${p.vy}`);
  assert.equal(p.state, 'jump');
  assert.equal(p.grounded, false);
});

// ---------------------------------------------------------------------------
// jump -> fall (arc: rise, then fall)
// ---------------------------------------------------------------------------
test('jump -> fall: after apex the player falls and lands', () => {
  const p = playerOnFloor();
  tick(p, inp({ jumpPressed: true }));
  let sawRise = false;
  let sawFall = false;
  const y0 = p.y;
  for (let f = 0; f < 40 && !p.grounded; f++) {
    tick(p, inp({}));
    if (p.y < y0 - 10) sawRise = true;
    if (p.vy > 0) sawFall = true;
  }
  assert.equal(p.grounded, true, 'lands');
  assert.ok(sawRise, 'rose at least 10px');
  assert.ok(sawFall, 'fell after apex');
  assert.ok(Math.abs(p.y - (144 - PLAYER_H)) < 0.01, `back on the floor line (y=${p.y})`);
});

// ---------------------------------------------------------------------------
// jump height (full jump = 63 px ≈ 3.9 tiles)
// ---------------------------------------------------------------------------
test('full jump rises 63 px (55-70 accepted)', () => {
  const p = playerOnFloor();
  const feet0 = p.y + PLAYER_H;
  tick(p, inp({ jumpPressed: true }));
  let minFeet = feet0;
  for (let f = 0; f < 40; f++) {
    tick(p, inp({}));
    minFeet = Math.min(minFeet, p.y + PLAYER_H);
    if (p.grounded && f > 20) break;
  }
  const rise = feet0 - minFeet;
  assert.ok(rise > 55 && rise < 70, `rise=${rise}`);
});

// ---------------------------------------------------------------------------
// wall-slide in / out (shaft wall, col 180)
// ---------------------------------------------------------------------------
test('wall-slide in: airborne + pressed into wall -> slide (vy capped)', () => {
  // Player starts just inside the shaft pit, flush against the shaft's left wall
  // (wall col 180 = x 2880..2896; player left edge x = 2896 = wall right face).
  const p = createPlayer({ level: lv, x: 2896, y: 150, spawnX: 2896, spawnY: 150 });
  tick(p, inp({ left: true })); // falling, pushing into the wall
  let slid = false;
  for (let f = 0; f < 30; f++) {
    tick(p, inp({ left: true }));
    if (p.state === 'wallslide') slid = true;
    if (p.grounded) break;
  }
  assert.ok(slid, 'entered wallslide');
  assert.ok(p.vy <= 1, `vy capped while sliding: ${p.vy}`);
  assert.equal(p.wallDir, -1);
});

test('wall-slide out: release the wall -> free fall resumes', () => {
  const p = createPlayer({ level: lv, x: 2896, y: 150, spawnX: 2896, spawnY: 150 });
  tick(p, inp({ left: true }));
  let slid = false;
  for (let f = 0; f < 30 && !slid; f++) {
    tick(p, inp({ left: true }));
    slid = p.state === 'wallslide';
    if (p.grounded) break;
  }
  assert.ok(slid, 'in slide first');
  // release: step away from the wall, no input
  let vyBefore = p.vy;
  let fellFaster = false;
  for (let f = 0; f < 10; f++) {
    tick(p, inp({}));
    if (p.vy > vyBefore + 0.5) fellFaster = true;
    if (p.grounded) break;
  }
  assert.notEqual(p.state, 'wallslide', 'no longer sliding');
  assert.ok(fellFaster, 'fall accelerated after releasing the wall');
});

// ---------------------------------------------------------------------------
// dash start (airborne + direction held)
// ---------------------------------------------------------------------------
test('dash start: airborne + right + dash -> vx = 10, state = dash', () => {
  const p = playerOnFloor();
  tick(p, inp({ jumpPressed: true })); // airborne
  tick(p, inp({ right: true, dash: true }));
  assert.equal(p.state, 'dash');
  assert.equal(p.vx, 10);
});

test('dash cannot start while grounded', () => {
  const p = playerOnFloor();
  tick(p, inp({ right: true, dash: true }));
  assert.notEqual(p.state, 'dash');
  assert.ok(p.dashTime <= 0);
});
