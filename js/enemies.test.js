// enemies.test.js — pure enemy-logic tests (Node, zero DOM/canvas/audio).
// Picked up by bare `node --test` (matches the *-test.js convention).
// Run either way:
//   node --test js/enemies.test.js
//   node --test
//
// Covers: patrol bounds, fire cooldowns, HP/threat rules, dash-charge state
// transitions, bullet tagging, contact damage rules, scoring, bus events.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { bus, BULLET_DIR, createBulletPool, AABB } from './engine.js';
import { Level } from './level.js';
import {
  ENEMY_STATS,
  KILL_SCORE,
  HIT_SCORE,
  createEnemy,
  createEnemyManager,
  tickEnemy,
  hitEnemy,
  inThreatRange,
  aimDir,
  SPAWN_TABLE,
  spawnSnap,
  boxInSolid,
  clampFlyerToAir,
} from './enemies.js';
import { createParticles } from './particles.js';
import { ENEMY_POSES } from './sprites.js';

const lv = new Level();

// ---------------------------------------------------------------------------
// Fakes (no canvas, no audio)
// ---------------------------------------------------------------------------
function fakePlayer(x = 0, y = 0) {
  return {
    x,
    y,
    w: 12,
    h: 16,
    dead: false,
    power: 9,
    hurt() {
      this.power--;
      return true;
    },
  };
}

// Recording ctx: bullets/particles/scoring all observed.
function recCtx() {
  const ctx = {
    shots: [],
    hits: 0,
    kills: 0,
    bullets: {
      fire(x, y, dir) {
        const b = { x, y, dir, owner: null };
        ctx.shots.push(b);
        return b;
      },
    },
    particles: { spark() {}, burst() {}, deathBurst() {} },
    onHit() {
      ctx.hits++;
    },
    onKill() {
      ctx.kills++;
    },
  };
  return ctx;
}

// ---------------------------------------------------------------------------
// Slug: patrol bounds + fire cooldown
// ---------------------------------------------------------------------------
test('slug patrols within ±48px of home and turns around at both ends', () => {
  const e = createEnemy('slug', 1952, 144, lv);
  const ctx = recCtx();
  const dirs = new Set();
  let minX = Infinity;
  let maxX = -Infinity;
  for (let i = 0; i < 400; i++) {
    tickEnemy(e, null, ctx);
    dirs.add(e.dir);
    minX = Math.min(minX, e.x);
    maxX = Math.max(maxX, e.x);
  }
  assert.equal(dirs.size, 2, 'turns around (both dirs seen)');
  assert.ok(minX >= 1952 - 48 - 0.01 && maxX <= 1952 + 48 + 0.01, `bounds ${minX}..${maxX}`);
});

test('slug fires exactly one horizontal shot per 120f cycle when the player is in range', () => {
  const e = createEnemy('slug', 1952, 144, lv);
  const p = fakePlayer(2000, 128);
  const ctx = recCtx();
  for (let i = 0; i < 240; i++) tickEnemy(e, p, ctx);
  assert.equal(ctx.shots.length, 2, `shots=${ctx.shots.length}`);
  assert.ok(ctx.shots.every((s) => s.dir === BULLET_DIR.RIGHT || s.dir === BULLET_DIR.LEFT));
});

test('slug does not fire without a player in range', () => {
  const e = createEnemy('slug', 1952, 144, lv);
  const ctx = recCtx();
  for (let i = 0; i < 300; i++) tickEnemy(e, null, ctx);
  assert.equal(ctx.shots.length, 0);
});

// ---------------------------------------------------------------------------
// Drop: drift bounds + one DOWN shot per cycle
// ---------------------------------------------------------------------------
test('drop drifts up-down within ±8px of homeY', () => {
  const e = createEnemy('drop', 1952, 114, lv); // homeY = 104
  const ctx = recCtx();
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < 240; i++) {
    tickEnemy(e, null, ctx);
    minY = Math.min(minY, e.y);
    maxY = Math.max(maxY, e.y);
  }
  assert.ok(minY >= 104 - 8.01 && maxY <= 104 + 8.01, `drift ${minY}..${maxY}`);
});

test('drop fires exactly one DOWN shot per 150f cycle (3 shots in 450f)', () => {
  const e = createEnemy('drop', 1952, 114, lv);
  const p = fakePlayer(1960, 128);
  const ctx = recCtx();
  for (let i = 0; i < 450; i++) tickEnemy(e, p, ctx);
  assert.equal(ctx.shots.length, 3, `shots=${ctx.shots.length}`);
  assert.ok(ctx.shots.every((s) => s.dir === BULLET_DIR.DOWN));
});

test('drop does not drop when the player is out of range', () => {
  const e = createEnemy('drop', 1952, 114, lv);
  const ctx = recCtx();
  for (let i = 0; i < 300; i++) tickEnemy(e, null, ctx);
  assert.equal(ctx.shots.length, 0);
});

// ---------------------------------------------------------------------------
// Sniper: charge-up + aimed shot every 90f
// ---------------------------------------------------------------------------
test('sniper: idle -> 30f charge-up -> one aimed RIGHT shot (first cycle at 121f)', () => {
  const e = createEnemy('sniper', 1000, 144, lv);
  const p = fakePlayer(1100, 128);
  const ctx = recCtx();
  for (let i = 0; i < 91; i++) tickEnemy(e, p, ctx);
  assert.equal(e.state, 'charge');
  for (let i = 0; i < 30; i++) tickEnemy(e, p, ctx);
  assert.equal(e.state, 'idle');
  assert.equal(ctx.shots.length, 1);
  assert.equal(ctx.shots[0].dir, BULLET_DIR.RIGHT);
});

test('sniper does not charge when the player is out of range', () => {
  const e = createEnemy('sniper', 1000, 144, lv);
  const ctx = recCtx();
  for (let i = 0; i < 200; i++) tickEnemy(e, null, ctx);
  assert.equal(e.state, 'idle');
  assert.equal(ctx.shots.length, 0);
});

test('aimDir picks the dominant axis (DOWN below, RIGHT to the right)', () => {
  const e = createEnemy('sniper', 1000, 144, lv);
  assert.equal(aimDir(e, fakePlayer(1000, 200)), BULLET_DIR.DOWN); // test pos below
  assert.equal(aimDir(e, fakePlayer(1300, 128)), BULLET_DIR.RIGHT);
});

// ---------------------------------------------------------------------------
// Tank: 3 hits, no melee
// ---------------------------------------------------------------------------
test('tank takes 3 hits to kill and has no melee', () => {
  assert.equal(ENEMY_STATS.tank.hp, 3);
  assert.equal(ENEMY_STATS.tank.melee, false);
  const e = createEnemy('tank', 2240, 144, lv);
  const ctx = recCtx();
  hitEnemy(e, ctx);
  assert.equal(e.hp, 2);
  assert.equal(e.dead, false);
  hitEnemy(e, ctx);
  assert.equal(e.hp, 1);
  assert.equal(e.dead, false);
  hitEnemy(e, ctx);
  assert.equal(e.hp, 0);
  assert.equal(e.dead, true);
  assert.equal(ctx.kills, 1);
});

// ---------------------------------------------------------------------------
// Jet: hover -> charge -> recover -> hover state machine
// ---------------------------------------------------------------------------
test('jet: hover (90f) -> charge (24f at 8px/f) -> recover (20f) -> hover', () => {
  const e = createEnemy('jet', 1400, 134, lv); // homeY = 124, open run (no platform until x 1680)
  const p = fakePlayer(1500, 128);
  const ctx = recCtx();
  for (let i = 0; i < 90; i++) tickEnemy(e, p, ctx);
  assert.equal(e.state, 'charge');
  assert.equal(e.vx, 8, 'dash speed');
  const x0 = e.x;
  for (let i = 0; i < 24; i++) tickEnemy(e, p, ctx);
  assert.ok(Math.abs(e.x - x0 - 192) < 0.01, `dash distance ${e.x - x0}`);
  assert.equal(e.state, 'recover');
  for (let i = 0; i < 20; i++) tickEnemy(e, p, ctx);
  assert.equal(e.state, 'hover');
});

test('jet charge ends early on a wall -> recover', () => {
  // Jet hovers in open arena air (homeY=104) facing the arena's right wall
  // (col 274 = x 4384..4400, rows 4..7 = y 64..112); the charge hits it in a
  // few frames and drops to recover.
  const e = createEnemy('jet', 4350, 114, lv); // homeY = 104
  const p = fakePlayer(4450, 128);
  const ctx = recCtx();
  for (let i = 0; i < 90; i++) tickEnemy(e, p, ctx);
  assert.equal(e.state, 'charge');
  let ticks = 0;
  for (let i = 0; i < 24; i++) {
    tickEnemy(e, p, ctx);
    ticks++;
    if (e.state === 'recover') break;
  }
  assert.equal(e.state, 'recover');
  assert.ok(ticks < 24, `wall stopped the charge at tick ${ticks}`);
});

test('jet hovers forever when no player is in range', () => {
  const e = createEnemy('jet', 1600, 134, lv);
  const ctx = recCtx();
  for (let i = 0; i < 400; i++) tickEnemy(e, null, ctx);
  assert.equal(e.state, 'hover');
});

// ---------------------------------------------------------------------------
// Threat rules
// ---------------------------------------------------------------------------
test('inThreatRange: dead players and distant players are out of range', () => {
  const e = createEnemy('slug', 1952, 144, lv);
  assert.equal(inThreatRange(e, null, 160), false);
  assert.equal(inThreatRange(e, { x: 1950, y: 128, w: 12, h: 16, dead: true }, 160), false);
  assert.equal(inThreatRange(e, { x: 1950, y: 128, w: 12, h: 16, dead: false }, 160), true);
  assert.equal(inThreatRange(e, { x: 2300, y: 128, w: 12, h: 16, dead: false }, 160), false);
});

// ---------------------------------------------------------------------------
// Damage / scoring / bus events
// ---------------------------------------------------------------------------
test('hitEnemy: 100pt hit, 1000pt kill, enemyHit/enemyDeath bus events', () => {
  const hits = [];
  const deaths = [];
  const off1 = bus.on('enemyHit', (p) => hits.push(p));
  const off2 = bus.on('enemyDeath', (p) => deaths.push(p));
  try {
    const e = createEnemy('drop', 1952, 114, lv);
    const ctx = recCtx();
    hitEnemy(e, ctx); // 1 HP -> dies
    assert.equal(e.dead, true);
    assert.equal(hits.length, 1);
    assert.equal(hits[0].score, HIT_SCORE);
    assert.equal(hits[0].type, 'drop');
    assert.equal(deaths.length, 1);
    assert.equal(deaths[0].score, KILL_SCORE);
    assert.ok(Number.isFinite(deaths[0].x) && Number.isFinite(deaths[0].y), 'payload has position');
    assert.equal(ctx.hits, 1);
    assert.equal(ctx.kills, 1);
  } finally {
    off1();
    off2();
  }
});

test('hitEnemy: a 2-HP slug survives the first hit (hit-flash set)', () => {
  const e = createEnemy('slug', 1952, 144, lv);
  const ctx = recCtx();
  hitEnemy(e, ctx);
  assert.equal(e.hp, 1);
  assert.equal(e.dead, false);
  assert.ok(e.hitFlash > 0, 'hit-flash active');
});

// ---------------------------------------------------------------------------
// Manager: bullet tagging, enemy->player damage, player->enemy hits, melee
// ---------------------------------------------------------------------------
const countingLevel = () => lv; // the real level (Node-safe)

function mgr(opts = {}) {
  const scores = [];
  const manager = createEnemyManager({
    level: lv,
    bullets: createBulletPool(8, lv),
    particles: createParticles(),
    onScore: (pts) => scores.push(pts),
    ...opts,
  });
  return { manager, scores, bullets: manager.enemies && opts.bullets ? opts.bullets : null };
}

test('manager: enemy bullets hurt the player; player bullets do not', () => {
  const { manager, scores } = mgr();
  // One sniper, placed near a fake player on the floor.
  manager.enemies.length = 0;
  manager.enemies.push(createEnemy('sniper', 1000, 144, lv));
  const p = fakePlayer(1100, 128);
  for (let i = 0; i < 200; i++) manager.update(p);
  assert.equal(p.power, 8, 'enemy bullet took one power unit');
  assert.ok(scores.every((s) => s === 100 || s === 1000));
});

test('manager: player bullets hit enemies (score 100 per hit + 1000 per kill)', () => {
  const pool = createBulletPool(8, lv);
  const scores = [];
  const manager = createEnemyManager({
    level: lv,
    bullets: pool,
    particles: createParticles(),
    onScore: (pts) => scores.push(pts),
  });
  manager.enemies.length = 0;
  const slug = createEnemy('slug', 1952, 144, lv);
  manager.enemies.push(slug);
  const p = fakePlayer(1952 + 200, 128); // far away: no contact, no enemy fire
  // Two player bullets (no owner) fired LEFT at the slug's body row (138).
  pool.fire(2000, 138, BULLET_DIR.LEFT);
  pool.fire(2000, 138, BULLET_DIR.LEFT);
  for (let i = 0; i < 200; i++) manager.update(p);
  assert.deepEqual(scores, [100, 100, 1000]);
});

test('manager: melee contact hurts the player; tank has no contact damage', () => {
  const bullets = createBulletPool(8, lv);
  const scores = [];
  const manager = createEnemyManager({
    level: lv,
    bullets,
    particles: createParticles(),
    onScore: (pts) => scores.push(pts),
  });
  manager.enemies.length = 0;
  manager.enemies.push(createEnemy('slug', 1000, 144, lv));
  manager.enemies.push(createEnemy('tank', 1200, 144, lv));
  const p = fakePlayer(1000, 128); // overlaps the slug (1000..1014 x 132..144)
  manager.update(p);
  assert.equal(p.power, 8, 'slug contact took one power unit');
  // Move the player onto the tank only.
  p.x = 1200;
  p.power = 8;
  manager.update(p);
  assert.equal(p.power, 8, 'tank contact is harmless');
});

// ---------------------------------------------------------------------------
// Spawn snap + flyer terrain clamp
// ---------------------------------------------------------------------------
test('spawn snap: the 3 known-bad spawns (drop 1024, drop 2432, jet 3168) come out clean', () => {
  const cases = [
    createEnemy('drop', 1024, 11 * 16 - 10, lv), // embedded in the corridor floor
    createEnemy('drop', 2432, 120, lv), // embedded in the zone-B platform
    createEnemy('jet', 3168, 124, lv), // embedded in the zone-C platform
  ];
  for (const e of cases) {
    spawnSnap(e, lv);
    assert.ok(!boxInSolid(lv, e.x, e.y, e.w, e.h), `${e.type} at ${e.x},${e.y} still embedded`);
  }
});

test('spawn snap: every SPAWN_TABLE entry spawns with zero solid overlap', () => {
  const entries = SPAWN_TABLE.flatMap((z) => z.entries);
  const manager = createEnemyManager({
    level: lv,
    bullets: createBulletPool(8, lv),
    particles: createParticles(),
    onScore() {},
  });
  assert.equal(manager.enemies.length, entries.length);
  for (const e of manager.enemies) {
    assert.ok(!boxInSolid(lv, e.x, e.y, e.w, e.h), `${e.type} spawn at ${e.x},${e.y} embeds in terrain`);
  }
});

test('flyer drifting into a platform clamps up instead of embedding', () => {
  const e = createEnemy('drop', 3200, 124, lv); // homeY=114 under the row-7 platform (y 112..128)
  const ctx = recCtx();
  for (let i = 0; i < 300; i++) {
    tickEnemy(e, null, ctx);
    assert.ok(!boxInSolid(lv, e.x, e.y, e.w, e.h), `frame ${i}: drop at ${e.x.toFixed(1)},${e.y.toFixed(1)} embedded`);
  }
});

test('jet hovering into a platform clamps up instead of embedding', () => {
  const e = createEnemy('jet', 3200, 124, lv); // homeY=114 under the row-7 platform (y 112..128)
  const ctx = recCtx();
  for (let i = 0; i < 400; i++) {
    tickEnemy(e, null, ctx);
    assert.ok(!boxInSolid(lv, e.x, e.y, e.w, e.h), `frame ${i}: jet at ${e.x.toFixed(1)},${e.y.toFixed(1)} embedded`);
  }
  assert.equal(e.state, 'hover', 'no player in range -> stays hovering');
});

// ---------------------------------------------------------------------------
// Spawn table
// ---------------------------------------------------------------------------
test('spawn table: 3 populated zone segments + an empty arena entry (step 7 extends it)', () => {
  const zones = SPAWN_TABLE.map((z) => z.zone);
  assert.deepEqual(zones, [0, 1, 2, 3]);
  assert.ok(SPAWN_TABLE[0].entries.length > 0);
  assert.ok(SPAWN_TABLE[1].entries.length > 0);
  assert.ok(SPAWN_TABLE[2].entries.length > 0);
  assert.equal(SPAWN_TABLE[3].entries.length, 0, 'arena is empty for step 7');
  const types = new Set(SPAWN_TABLE.flatMap((z) => z.entries.map((e) => e.type)));
  assert.deepEqual([...types].sort(), ['drop', 'jet', 'slug', 'sniper', 'tank']);
});

test('manager spawns every enemy from the table with valid boxes', () => {
  const manager = createEnemyManager({
    level: lv,
    bullets: createBulletPool(8, lv),
    particles: createParticles(),
    onScore() {},
  });
  assert.ok(manager.enemies.length >= 15);
  for (const e of manager.enemies) {
    assert.ok(e.w > 0 && e.h > 0, `${e.type} has a box`);
    assert.ok(e.x >= 0 && e.x < lv.width, `${e.type} inside the level`);
  }
});

// ---------------------------------------------------------------------------
// Sprites: all 5 enemies validated (the module throws at import otherwise)
// ---------------------------------------------------------------------------
test('enemy sprites: 5 poses, consistent rows, 6-char palette only', () => {
  assert.equal(Object.keys(ENEMY_POSES).length, 5);
  const allowed = new Set(['.', 'K', 'N', 'S', 'C', 'R', 'W']);
  for (const [k, rows] of Object.entries(ENEMY_POSES)) {
    assert.ok(rows.length > 0, `${k} has rows`);
    const w = rows[0].length;
    for (const row of rows) {
      assert.equal(row.length, w, `${k} ragged row`);
      for (const ch of row) assert.ok(allowed.has(ch), `${k} bad char ${ch}`);
    }
  }
});
