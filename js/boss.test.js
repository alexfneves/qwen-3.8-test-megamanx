// boss.test.js — pure boss-logic tests (Node, zero DOM/canvas/audio).
// Run either way:
//   node --test js/boss.test.js
//   node --test
//
// Covers: phase thresholds, full-body hit rule + body-contact damage,
// P1 sweep period/count,
// P2 slug fire rate + homing, P3 burst pattern + orbit geometry, death →
// victory emit + score, saw minion damage/scoring.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { bus, BULLET_DIR, createBulletPool } from './engine.js';
import { Level } from './level.js';
import {
  BOSS_STATS,
  BOSS_OWNER,
  BOSS_SCORE,
  SAW_HIT_SCORE,
  SAW_KILL_SCORE,
  phaseFor,
  createBoss,
} from './boss.js';

const lv = new Level();

// ---------------------------------------------------------------------------
// Fakes (no canvas, no audio)
// ---------------------------------------------------------------------------
function fakePlayer(x = lv.arenaX + 40, y = 128) {
  return {
    x, y, w: 12, h: 16,
    dead: false,
    power: 9,
    hurt() {
      this.power--;
      return true;
    },
  };
}

function makeFixture(player = fakePlayer()) {
  const bullets = createBulletPool(8, lv);
  const scores = [];
  const boss = createBoss({
    level: lv,
    bullets,
    particles: { spark() {}, burst() {} },
    onScore: (pts) => scores.push(pts),
  });
  return { boss, bullets, player, scores };
}

// Advance n 60 Hz frames the way main.js does: boss AI, then pool move.
function frames(n, boss, player, bullets) {
  for (let i = 0; i < n; i++) {
    boss.update(player);
    bullets.update();
  }
}

function bossShotCount(bullets) {
  return bullets.bullets.filter((b) => b.active && b.owner === BOSS_OWNER).length;
}

// Fire `n` player bullets (unowned) into the boss body, resolved each frame.
function hitBoss(n, boss, bullets, player) {
  for (let i = 0; i < n; i++) {
    bullets.fire(boss.x + boss.w / 2, boss.y + boss.h / 2, BULLET_DIR.RIGHT);
    boss.update(player);
  }
}

// ---------------------------------------------------------------------------
// Phase thresholds
// ---------------------------------------------------------------------------
test('phaseFor: P1 (60..46), P2 (45..31), P3 (30..0)', () => {
  assert.equal(phaseFor(60), 1);
  assert.equal(phaseFor(46), 1);
  assert.equal(phaseFor(45), 2);
  assert.equal(phaseFor(31), 2);
  assert.equal(phaseFor(30), 3);
  assert.equal(phaseFor(1), 3);
  assert.equal(phaseFor(0), 3);
});

test('boss transitions phases at the HP thresholds', () => {
  const { boss, bullets, player } = makeFixture();
  assert.equal(boss.phase, 1);
  hitBoss(14, boss, bullets, player);
  assert.equal(boss.hp, 46);
  assert.equal(boss.phase, 1);
  hitBoss(1, boss, bullets, player);
  assert.equal(boss.hp, 45);
  assert.equal(boss.phase, 2);
  hitBoss(14, boss, bullets, player);
  assert.equal(boss.hp, 31);
  assert.equal(boss.phase, 2);
  hitBoss(1, boss, bullets, player);
  assert.equal(boss.hp, 30);
  assert.equal(boss.phase, 3);
});

// ---------------------------------------------------------------------------
// Full-body hit rule
// ---------------------------------------------------------------------------
test('any body shot takes 1 hp (full-size hitbox, no armor absorption)', () => {
  const { boss, bullets, player } = makeFixture();
  const hitEvents = [];
  const off = bus.on('bossHit', (e) => hitEvents.push(e));

  // Corner of the body, far from any "core" region: must still connect.
  bullets.fire(boss.x + 5, boss.y + 5, BULLET_DIR.RIGHT);
  boss.update(player);
  assert.equal(boss.hp, 59);
  assert.equal(hitEvents.length, 1);
  assert.equal(hitEvents[0].hp, 59);

  // Center of the body: same rule.
  bullets.fire(boss.x + boss.w / 2, boss.y + boss.h / 2, BULLET_DIR.RIGHT);
  boss.update(player);
  assert.equal(boss.hp, 58);
  assert.equal(hitEvents.length, 2);

  off();
});

// ---------------------------------------------------------------------------
// Contact damage
// ---------------------------------------------------------------------------
test('touching the boss body hurts Megaman (no pass-through)', () => {
  const { boss, player } = makeFixture();
  player.x = boss.x + boss.w / 2 - player.w / 2;
  player.y = boss.y + boss.h - player.h; // standing inside the body
  const powerBefore = player.power;
  boss.update(player);
  assert.equal(player.power, powerBefore - 1);
});

// ---------------------------------------------------------------------------
// P1 ground laser sweep
// ---------------------------------------------------------------------------
test('P1 sweep: first at f120, 5 shots @ 8f spacing, horizontal only when player below', () => {
  const { boss, bullets, player } = makeFixture(); // player on the ground (y 128)
  frames(119, boss, player, bullets);
  assert.equal(bossShotCount(bullets), 0);
  frames(1, boss, player, bullets); // f120: sweep starts, shot #1 immediate
  assert.equal(bossShotCount(bullets), 1);
  frames(32, boss, player, bullets); // f152: shots #2..#5 land
  assert.equal(bossShotCount(bullets), 5);
  frames(1, boss, player, bullets); // no 6th
  assert.equal(bossShotCount(bullets), 5);
});

test('P1 sweep adds a DOWN shot only when the player is above the tank', () => {
  const above = makeFixture(fakePlayer(lv.arenaX + 40, 40)); // y 40..56 < 80
  frames(120, above.boss, above.player, above.bullets);
  assert.ok(above.boss.shots.some((b) => b.dir === BULLET_DIR.DOWN));

  const below = makeFixture(); // ground player
  frames(120, below.boss, below.player, below.bullets);
  assert.ok(!below.boss.shots.some((b) => b.dir === BULLET_DIR.DOWN));
});

// ---------------------------------------------------------------------------
// P2 homing slugs
// ---------------------------------------------------------------------------
test('P2: slug every 60f from the barrel, speed 3, re-aimed at the player', () => {
  const { boss, bullets, player } = makeFixture();
  hitBoss(15, boss, bullets, player);
  assert.equal(boss.phase, 2);
  boss.slugT = BOSS_STATS.slug.interval; // reset on phase entry (as in production)

  frames(59, boss, player, bullets);
  assert.equal(boss.shots.filter((b) => b.active && b.homing).length, 0);
  frames(1, boss, player, bullets); // f60
  const slugs = boss.shots.filter((b) => b.active && b.homing);
  assert.equal(slugs.length, 1);

  const slug = slugs[0];
  const speed = Math.hypot(slug.vx, slug.vy);
  assert.ok(Math.abs(speed - 3) < 1e-6, `slug speed ${speed}`);
  // aimed at the player center
  const px = player.x + player.w / 2, py = player.y + player.h / 2;
  if (px !== slug.x) assert.equal(Math.sign(px - slug.x), Math.sign(slug.vx));
  if (py !== slug.y) assert.equal(Math.sign(py - slug.y), Math.sign(slug.vy));

  // second slug on schedule (f120)
  frames(60, boss, player, bullets);
  assert.ok(boss.shots.filter((b) => b.homing).length >= 2);
});

// ---------------------------------------------------------------------------
// P3 orbiting saws + 3-way burst
// ---------------------------------------------------------------------------
test('P3: 4 orbiting saws at radius 64; 3-way burst every 90f (horizontal, UP, DOWN)', () => {
  const { boss, bullets, player } = makeFixture();
  hitBoss(30, boss, bullets, player);
  assert.equal(boss.phase, 3);
  boss.burstT = BOSS_STATS.burst.interval; // reset on phase entry (as in production)

  frames(89, boss, player, bullets);
  assert.equal(bossShotCount(bullets), 0); // sweep + slugs off in P3
  frames(1, boss, player, bullets); // f90: burst
  // Burst fired UP + DOWN + horizontal (LEFT: player enters from the left).
  const fired = boss.shots.map((b) => b.dir);
  assert.ok(fired.includes(BULLET_DIR.UP));
  assert.ok(fired.includes(BULLET_DIR.DOWN));
  assert.ok(fired.includes(BULLET_DIR.LEFT));
  // 2 in flight at this instant: the DOWN shot (muzzle y 140) meets the
  // floor on its first move; UP + horizontal live out their 90f.
  assert.equal(bossShotCount(bullets), 2);

  assert.equal(boss.orbit.length, 4);
  const cx = boss.x + boss.w / 2, cy = boss.y + boss.h / 2;
  for (const o of boss.orbit) {
    const d = Math.hypot(o.x + 7 - cx, o.y + 7 - cy);
    assert.ok(Math.abs(d - BOSS_STATS.orbit.radius) < 1e-6, `orbit r ${d}`);
  }
});

// ---------------------------------------------------------------------------
// Death → victory
// ---------------------------------------------------------------------------
test('death: white flash 60f, then victory emit + score +5000; no further hits', () => {
  const { boss, bullets, player, scores } = makeFixture();
  hitBoss(59, boss, bullets, player);
  assert.equal(boss.hp, 1);
  assert.equal(boss.state, 'active');

  bullets.fire(boss.x + boss.w / 2, boss.y + boss.h / 2, BULLET_DIR.RIGHT);
  boss.update(player);
  assert.equal(boss.hp, 0);
  assert.equal(boss.state, 'dying');
  assert.equal(boss.deathFlash, 60);
  assert.ok(scores.includes(BOSS_SCORE));

  let victory = false;
  const off = bus.on('victory', () => { victory = true; });
  frames(60, boss, player, bullets);
  off();
  assert.equal(victory, true);
  assert.equal(boss.state, 'dead');
  assert.equal(boss.applyHit(), false); // hits after death do nothing
});

// ---------------------------------------------------------------------------
// Saw minions
// ---------------------------------------------------------------------------
test('saw minions: contact hurts; 2 hits to kill; hit/kill score (100/500)', () => {
  const { boss, bullets, player, scores } = makeFixture();
  const saw = boss.saws[0];
  assert.ok(!saw.dead);

  // Contact: player on the saw.
  player.x = saw.x - 4;
  player.y = saw.y;
  const powerBefore = player.power;
  boss.update(player);
  assert.equal(player.power, powerBefore - 1);

  bullets.fire(saw.x + 8, saw.y + 8, BULLET_DIR.RIGHT);
  boss.update(player);
  assert.equal(saw.hp, 1);
  assert.ok(scores.includes(SAW_HIT_SCORE));

  bullets.fire(saw.x + 8, saw.y + 8, BULLET_DIR.RIGHT);
  boss.update(player);
  assert.equal(saw.dead, true);
  assert.ok(scores.includes(SAW_KILL_SCORE));
});
