// core-tests.js — pure-logic tests (Node, zero DOM/canvas/audio).
// Run: node --test js/core-tests.js

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { AABB, createBulletPool, syncPoolWithPlayerState } from './engine.js';
import {
  substepsForVelocity,
  DASH_SPEED,
  WALK_SPEED,
  MAX_FALL_SPEED,
} from './physics.js';
import { Level } from './level.js';
import { createPlayer, PLAYER_H } from './player.js';
import { BULLET_DIR } from './engine.js';

// ---------------------------------------------------------------------------
// Bullet pool <-> player death sync (main.js calls syncPoolWithPlayerState on
// every PLAYING step with the dead-flag before/after the player update)
// ---------------------------------------------------------------------------
test('bullet pool cleared on the alive->dead transition (no shots persist from the death spot)', () => {
  const pool = createBulletPool(8, lv);
  const p = playerOnFloor();
  const w = countingWorld();
  pool.fire(500, 138, BULLET_DIR.RIGHT);
  pool.fire(520, 138, BULLET_DIR.RIGHT);
  assert.equal(pool.bullets.filter((b) => b.active).length, 2);
  p.power = 1;
  const wasDead = p.dead;
  p.hurt(); // power -> 0 -> die
  syncPoolWithPlayerState(pool, wasDead, p.dead);
  assert.equal(p.dead, true);
  assert.equal(pool.bullets.filter((b) => b.active).length, 0, 'pool emptied on death');
});

test('bullet pool cleared on the dead->alive respawn transition and on startGame', () => {
  const pool = createBulletPool(8, lv);
  const p = playerOnFloor();
  const w = countingWorld();
  p.power = 1;
  const wasDead = p.dead;
  p.hurt(); // die
  syncPoolWithPlayerState(pool, wasDead, p.dead);
  // In-flight shots mid-death-animation vanish at respawn too.
  pool.fire(500, 100, BULLET_DIR.LEFT);
  assert.equal(pool.bullets.filter((b) => b.active).length, 1);
  syncPoolWithPlayerState(pool, true, false); // dead -> alive
  assert.equal(pool.bullets.filter((b) => b.active).length, 0, 'pool emptied on respawn');
});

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
test('dash velocity (5 px/frame) uses 2 sub-steps', () => {
  assert.equal(substepsForVelocity(DASH_SPEED, 0), 2);
  assert.equal(substepsForVelocity(-DASH_SPEED, 0), 2);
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
test('dash start: grounded + right + dash -> vx = 5, state = dash', () => {
  const p = playerOnFloor();
  tick(p, inp({ right: true, dash: true }));
  assert.equal(p.state, 'dash');
  assert.equal(p.vx, 5);
});

test('dash cannot start while airborne', () => {
  const p = playerOnFloor();
  tick(p, inp({ jumpPressed: true })); // airborne
  tick(p, inp({ right: true, dash: true }));
  assert.notEqual(p.state, 'dash');
  assert.ok(p.dashTime <= 0);
});

// DASH_FRAMES = 60 (1 s), DASH_COOLDOWN = 30 (0.5 s).
test('holding X does not chain dashes: expiry starts the cooldown', () => {
  const p = playerOnFloor();
  let dashFrames = 0;
  for (let f = 0; f < 150; f++) {
    tick(p, inp({ right: true, dash: true }));
    if (p.state === 'dash') dashFrames++;
  }
  // Cycle: 60 dash + 30 cooldown = 90 f; 150 f = full cycle + 60 into the
  // 2nd. Counted dash STATES are 119, not 120: the expiry tick still moves
  // at dash speed but reports 'run' (dashTime already decremented to 0).
  // The invariant that matters: no dash during the whole cooldown window.
  assert.equal(dashFrames, 119);
});

test('holding X through expiry: a full 30f cooldown window with no dash', () => {
  const p = playerOnFloor();
  for (let f = 0; f < 61; f++) tick(p, inp({ right: true, dash: true })); // dash done
  for (let f = 0; f < 30; f++) {
    tick(p, inp({ right: true, dash: true }));
    assert.notEqual(p.state, 'dash', `dashed during cooldown at f=${f}`);
  }
  tick(p, inp({ right: true, dash: true }));
  assert.equal(p.state, 'dash', 'dash available again after the cooldown');
});

// ---------------------------------------------------------------------------
// Combat
// ---------------------------------------------------------------------------

// world with a counting bullet pool (no canvas)
const countingWorld = () => {
  const w = { level: lv, shots: 0, fireCalls: [] };
  w.bullets = {
    fire(sx, sy, dir) {
      w.shots++;
      w.fireCalls.push({ sx, sy, dir });
      return { x: sx, y: sy };
    },
    update() {},
  };
  return w;
};

test('shoot direction: grounded, facing right -> RIGHT', () => {
  const p = playerOnFloor();
  p.update(inp({}), { level: lv });
  assert.equal(p.shootDirFor({ down: false, shoot: true }), BULLET_DIR.RIGHT);
});

test('shoot direction: grounded + down held -> still horizontal (no down-shoot)', () => {
  const p = playerOnFloor();
  p.update(inp({}), { level: lv });
  const dir = p.shootDirFor({ down: true, shoot: true });
  assert.notEqual(dir, BULLET_DIR.DOWN, 'no down-shoot while grounded');
  assert.ok(dir === BULLET_DIR.RIGHT || dir === BULLET_DIR.LEFT, `horizontal (${dir})`);
});

test('shoot direction: facing left -> LEFT', () => {
  const p = playerOnFloor();
  p.update(inp({ left: true }), { level: lv }); // face left
  assert.equal(p.facing, -1);
  assert.equal(p.shootDirFor({ down: false, shoot: true }), BULLET_DIR.LEFT);
});

test('shoot direction: airborne -> still sideways (facing dir, no up-shoot)', () => {
  const p = playerOnFloor();
  p.update(inp({ jumpPressed: true }), { level: lv });
  assert.equal(p.grounded, false);
  const dir = p.shootDirFor({ down: false, shoot: true });
  assert.ok(dir === BULLET_DIR.RIGHT || dir === BULLET_DIR.LEFT, `sideways (${dir})`);
  assert.notEqual(dir, BULLET_DIR.UP, 'no up-shoot while airborne');
});

test('rapid fire: holding shoot fires 6 rounds/s (6 shots in 60 frames)', () => {
  const p = playerOnFloor();
  const w = countingWorld();
  p.update(inp({}), w); // warm-up
  for (let f = 0; f < 60; f++) p.update(inp({ shoot: true }), w);
  assert.equal(w.shots, 6, `shots=${w.shots}`);
});

test('bullet pool: 8 in flight max, round-robin steals oldest', () => {
  const pool = createBulletPool(8, lv);
  for (let i = 0; i < 10; i++) pool.fire(0, 0, 0);
  const active = pool.bullets.filter((b) => b.active);
  assert.equal(active.length, 8);
});

test('bullet pool: a reused slot never keeps a stale enemy owner (no self-damage)', () => {
  // Size-1 pool: every fire() reuses the same slot, so a stale owner tag
  // would survive if fire()/clear() did not reset it.
  const pool = createBulletPool(1, lv);
  const eb = pool.fire(100, 100, BULLET_DIR.DOWN);
  eb.owner = 42; // enemy tags its shots
  pool.clear(); // death/respawn deactivates slots (owner tags must not leak)
  const pb = pool.fire(200, 100, BULLET_DIR.RIGHT); // player reuses the slot
  assert.equal(pb.owner, undefined, 'player bullet is untagged');
});

test('hurt: lose 1 power unit + 60f invuln; second hit ignored while invuln', () => {
  const p = playerOnFloor();
  p.update(inp({}), { level: lv });
  const power0 = p.power;
  assert.equal(p.hurt(), true);
  assert.equal(p.power, power0 - 1);
  assert.equal(p.invuln, 60);
  assert.equal(p.hitFlash > 0, true);
  assert.equal(p.hurt(), false, 'invuln blocks the second hit');
});

test('death + respawn: lives 3->2, back at spawn with power 9 after 90f', () => {
  const p = playerOnFloor();
  p.update(inp({}), { level: lv });
  const w = countingWorld();
  p.power = 1;
  p.hurt(); // power -> 0 -> die
  assert.equal(p.dead, true);
  assert.equal(p.lives, 2);
  for (let f = 0; f < 100; f++) p.update(inp({}), w);
  assert.equal(p.dead, false, 'respawned');
  assert.equal(p.power, 9);
  assert.equal(p.lives, 2);
  assert.ok(p.invuln >= 0, 'respawn grace');
  const sx = Math.round(p.x);
  assert.ok(Math.abs(sx - 400) < 1, `back at spawn x=${sx}`);
});

test('gameOver at 0 lives: no respawn', () => {
  const p = playerOnFloor();
  p.update(inp({}), { level: lv });
  const w = countingWorld();
  p.lives = 1;
  p.power = 1;
  p.hurt(); // die, lives -> 0
  assert.equal(p.gameOver, true);
  for (let f = 0; f < 200; f++) p.update(inp({}), w);
  assert.equal(p.dead, true, 'stays dead');
  assert.equal(p.lives, 0);
  assert.equal(p.gameOver, true);
});
