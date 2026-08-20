// enemies.js — 5 enemy classes + spawn table + shared AI loop.
// Pure logic: importable in Node (no DOM at import time; render() only runs
// in the browser when called).
//
// All enemies share:
//   - the bullet pool (projectiles) — enemy bullets are tagged `owner` so the
//     manager can separate player bullets (hit enemies) from enemy bullets
//     (hit the player)
//   - engine.move() for world collision (walkers / jet dash-charge)
//   - hit-flash on damage, particle burst on death
//   - bus events 'enemyHit' / 'enemyDeath' (payload: { id, type, x, y, hp,
//     score }) — the audio agent (step 8) subscribes to these
//   - contact / projectile damage calls player.hurt() (invuln handled there)
//
// ctx = { bullets, particles, onKill, onHit } — bullets/particles are
// required; onScore-style callbacks (onKill/e, onHit/e) take (enemy, points).

import { bus, AABB, BULLET_DIR, move } from './engine.js';
import { substepsForVelocity } from './physics.js';

// ---------------------------------------------------------------------------
// Tunables (px/frame @ 60 Hz, frames)
// ---------------------------------------------------------------------------
export const ENEMY_STATS = {
  // walker grunt: patrols 48px either side of home, 1 horizontal shot / 2s
  slug: { w: 14, h: 12, hp: 2, speed: 1.0, patrolRange: 48, fireInterval: 120, melee: true, range: 160 },
  // flyer: drifts up-down, drops exactly one DOWN shot per 150f cycle
  drop: { w: 10, h: 10, hp: 1, speed: 0, fireInterval: 0, melee: true, driftAmpl: 8, cycle: 150, range: 200 },
  // fixed turret: 30f charge-up, one aimed shot / 1.5s (90f)
  sniper: { w: 14, h: 12, hp: 2, speed: 0, fireInterval: 90, melee: true, chargeFrames: 30, range: 192 },
  // armored walker: 3 hits, no melee, no shots
  tank: { w: 16, h: 14, hp: 3, speed: 0.8, patrolRange: 48, melee: false },
  // flyer: hover -> horizontal dash-charge (4px/f) -> recover, 2 HP
  jet: { w: 14, h: 10, hp: 2, speed: 4, melee: true, hoverFrames: 90, chargeFrames: 24, recoverFrames: 20, range: 256 },
};

export const KILL_SCORE = 1000;
export const HIT_SCORE = 100;

// ---------------------------------------------------------------------------
// Spawn table per zone (3 zone segments + shaft + arena).
// x = spawn x (px), feetY = floor/step top (px).
// The arena entry is the structure step 7 (boss) will extend — kept empty
// so the arena stays clear.
// ---------------------------------------------------------------------------
export const SPAWN_TABLE = [
  // Zone A (cols 0..96, industrial start)
  {
    zone: 0,
    entries: [
      { type: 'slug', x: 14 * 16, feetY: 144 },
      { type: 'slug', x: 22 * 16, feetY: 144 },
      { type: 'drop', x: 36 * 16, feetY: 7 * 16 },
      { type: 'slug', x: 48 * 16, feetY: 144 },
      { type: 'drop', x: 64 * 16, feetY: 11 * 16 - 10 },
    ],
  },
  // Zone B (cols 97..179, mid canyon)
  {
    zone: 1,
    entries: [
      { type: 'slug', x: 102 * 16, feetY: 144 },
      { type: 'drop', x: 112 * 16, feetY: 104 },
      { type: 'slug', x: 122 * 16, feetY: 144 },
      { type: 'sniper', x: 128 * 16, feetY: 144 },
      { type: 'tank', x: 140 * 16, feetY: 144 },
      { type: 'drop', x: 152 * 16, feetY: 120 },
      { type: 'sniper', x: 164 * 16, feetY: 144 },
    ],
  },
  // Zone C (cols 188..233, pre-arena runway; shaft 180..187 left clear)
  {
    zone: 2,
    entries: [
      { type: 'tank', x: 192 * 16, feetY: 144 },
      { type: 'jet', x: 198 * 16, feetY: 124 },
      { type: 'tank', x: 206 * 16, feetY: 144 },
      { type: 'jet', x: 214 * 16, feetY: 124 },
      { type: 'sniper', x: 226 * 16, feetY: 144 },
    ],
  },
  // Boss arena (cols 234..273) — step 7 extends this entry.
  { zone: 3, entries: [] },
];

let nextId = 1;

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------
export function createEnemy(type, x, feetY, level) {
  const s = ENEMY_STATS[type];
  if (!s) throw new Error(`unknown enemy type: ${type}`);
  const e = {
    id: nextId++,
    type,
    level,
    x,
    y: feetY - s.h,
    w: s.w,
    h: s.h,
    vx: 0,
    vy: 0,
    dir: 1,
    facing: 1,
    grounded: true,
    hp: s.hp,
    hpMax: s.hp,
    hitFlash: 0,
    fireCd: s.fireInterval || 0,
    state: 'patrol', // slug/tank: patrol; drop/jet: hover; sniper: idle
    stateTimer: 0,
    homeX: x,
    homeY: feetY - s.h,
    frame: 0,
    dead: false,
  };
  if (type === 'drop' || type === 'jet') e.state = 'hover';
  if (type === 'sniper') e.state = 'idle';
  return e;
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------
// Threat range: the player must be alive and roughly over the enemy.
export function inThreatRange(e, player, range) {
  if (!player || player.dead) return false;
  const dx = player.x + player.w / 2 - (e.x + e.w / 2);
  return Math.abs(dx) <= range;
}

// Firing dir for the turret: dominant axis (bullets are 4-directional).
export function aimDir(e, player) {
  const dx = player.x + player.w / 2 - (e.x + e.w / 2);
  const dy = player.y + player.h / 2 - (e.y + e.h / 2);
  if (Math.abs(dx) >= Math.abs(dy)) return dx < 0 ? BULLET_DIR.LEFT : BULLET_DIR.RIGHT;
  return dy < 0 ? BULLET_DIR.UP : BULLET_DIR.DOWN;
}

function shot(e, dir, ctx) {
  const b = ctx.bullets.fire(e.x + e.w / 2, e.y + e.h / 2, dir);
  if (b) b.owner = e.id; // tag so only the manager can hit the player
  return b;
}

// ---------------------------------------------------------------------------
// Damage (player bullet -> enemy). Emits 'enemyHit' / 'enemyDeath'.
// ---------------------------------------------------------------------------
export function hitEnemy(e, ctx) {
  if (e.dead) return false;
  e.hp--;
  e.hitFlash = 16;
  const cx = e.x + e.w / 2;
  const cy = e.y + e.h / 2;
  bus.emit('enemyHit', { id: e.id, type: e.type, x: e.x, y: e.y, hp: e.hp, score: HIT_SCORE });
  if (ctx.particles) ctx.particles.spark(cx, cy, '#f0f0f8');
  if (ctx.onHit) ctx.onHit(e, HIT_SCORE);
  if (e.hp <= 0) {
    e.dead = true;
    bus.emit('enemyDeath', { id: e.id, type: e.type, x: e.x, y: e.y, score: KILL_SCORE });
    if (ctx.particles) ctx.particles.deathBurst(cx, cy); // step 10: richer burst
    if (ctx.onKill) ctx.onKill(e, KILL_SCORE);
  }
  return true;
}

// ---------------------------------------------------------------------------
// Terrain helpers: spawn snap + flyer clamp
// ---------------------------------------------------------------------------
// Corner-probe overlap (mirrors engine.move's collidesAt): the body box
// intersects a solid if any of its 4 inset corners lands in a solid tile.
export function boxInSolid(level, x, y, w, h) {
  return (
    level.solidAt(x + 0.5, y + 0.5) ||
    level.solidAt(x + w - 0.5, y + 0.5) ||
    level.solidAt(x + 0.5, y + h - 0.5) ||
    level.solidAt(x + w - 0.5, y + h - 0.5)
  );
}

// Walk up 1px at a time to the first free position (max 64px).
// Returns the free y, or null if the column is blocked all the way up.
export function firstFreeUp(level, x, y, w, h) {
  if (!boxInSolid(level, x, y, w, h)) return y;
  for (let dy = 1; dy <= 64; dy++) {
    const ny = y - dy;
    if (!boxInSolid(level, x, ny, w, h)) return ny;
  }
  return null;
}

// Top of the first solid row below the feet (max 64px), or null.
export function groundBelow(level, x, y, w, h) {
  for (let dy = 1; dy <= 64; dy++) {
    const py = y + h + dy;
    if (level.solidAt(x + 0.5, py) || level.solidAt(x + w - 0.5, py)) {
      return Math.floor(py / 16) * 16; // solid row top
    }
  }
  return null;
}

// Spawn-time snap: never embed a fresh enemy in terrain, and never leave a
// ground-walker floating mid-air. homeX/homeY follow the settled position so
// the AI (patrol bounds / hover centers) agrees with where the enemy is.
export function spawnSnap(e, level) {
  const free = firstFreeUp(level, e.x, e.y, e.w, e.h);
  if (free !== null && free !== e.y) e.y = free;
  // Walkers/snipers need real ground under their feet.
  if (e.type === 'slug' || e.type === 'tank' || e.type === 'sniper') {
    const g = groundBelow(level, e.x, e.y, e.w, e.h);
    if (g !== null) {
      const groundedY = g - e.h;
      if (groundedY > e.y) e.y = groundedY;
    }
  }
  e.homeX = e.x;
  e.homeY = e.y;
  return e;
}

// Flyer terrain clamp (hover/recover): after the AI computes a position, the
// body box must never intersect solids. Prefers free air above; if the column
// is fully blocked, nudges x back toward homeX in 1px steps (max 8px).
export function clampFlyerToAir(e) {
  if (!boxInSolid(e.level, e.x, e.y, e.w, e.h)) return e;
  const free = firstFreeUp(e.level, e.x, e.y, e.w, e.h);
  if (free !== null) {
    e.y = free;
    return e;
  }
  const step = Math.sign(e.homeX - e.x) || 1;
  for (let dx = 1; dx <= 8; dx++) {
    const nx = e.x + step * dx;
    if (!boxInSolid(e.level, nx, e.y, e.w, e.h)) {
      e.x = nx;
      return e;
    }
  }
  return e;
}

// ---------------------------------------------------------------------------
// Per-type ticks (pure; called once per 60 Hz step by the manager)
// ---------------------------------------------------------------------------
function solidWorld(e) {
  return { solidAt: (x, y) => e.level.solidAt(x, y) };
}

function tickWalker(e, player, ctx) {
  const s = ENEMY_STATS[e.type];
  const minX = e.homeX - s.patrolRange;
  const maxX = e.homeX + s.patrolRange;
  if (e.x <= minX) e.dir = 1;
  else if (e.x >= maxX) e.dir = -1;
  e.vx = e.dir * s.speed;
  e.facing = e.dir;
  e.vy = Math.min(e.vy + 0.6, 10); // gravity
  const res = move(e, solidWorld(e), e.vx, e.vy, 1);
  e.grounded = res.grounded;
  if (e.grounded) e.vy = 0;
  // Slug only: one horizontal shot every fireInterval frames, in facing dir.
  if (e.type === 'slug' && e.fireCd === 0 && inThreatRange(e, player, s.range)) {
    e.fireCd = s.fireInterval;
    shot(e, e.facing > 0 ? BULLET_DIR.RIGHT : BULLET_DIR.LEFT, ctx);
  }
}

function tickDrop(e, player, ctx) {
  const s = ENEMY_STATS.drop;
  // Drift up-down (sinusoid) with a gentle x wobble.
  e.y = e.homeY + Math.sin(e.frame / 20) * s.driftAmpl;
  e.x = e.homeX + Math.sin(e.frame / 17) * 3;
  clampFlyerToAir(e); // never embed in terrain
  // Drops exactly one downward projectile per cycle (when the player is near).
  if (e.frame > 0 && e.frame % s.cycle === 0 && inThreatRange(e, player, s.range)) {
    shot(e, BULLET_DIR.DOWN, ctx);
  }
}

function tickSniper(e, player, ctx) {
  const s = ENEMY_STATS.sniper;
  if (e.state === 'charge') {
    // Charge-up animation; fires at the end of the charge.
    e.stateTimer++;
    if (e.stateTimer >= s.chargeFrames) {
      e.state = 'idle';
      e.stateTimer = 0;
      e.fireCd = s.fireInterval;
      shot(e, aimDir(e, player), ctx);
    }
    return;
  }
  if (e.fireCd === 0 && inThreatRange(e, player, s.range)) {
    e.state = 'charge';
    e.stateTimer = 0;
  }
}

function tickJet(e, player, ctx) {
  const s = ENEMY_STATS.jet;
  switch (e.state) {
    case 'hover': {
      e.stateTimer++;
      e.y = e.homeY + Math.sin(e.stateTimer / 14) * 6;
      clampFlyerToAir(e); // never embed in terrain
      if (e.stateTimer >= s.hoverFrames && inThreatRange(e, player, s.range)) {
        e.state = 'charge';
        e.stateTimer = 0;
        e.dir = player.x + player.w / 2 < e.x + e.w / 2 ? -1 : 1;
        e.facing = e.dir;
        e.vx = e.dir * s.speed;   // dash velocity set at the hover->charge transition
        e.vy = 0;
      }
      break;
    }
    case 'charge': {
      // Horizontal dash-charge at 8 px/f; a wall ends it early.
      e.stateTimer++;
      e.vx = e.dir * s.speed;
      e.vy = 0;
      const res = move(e, solidWorld(e), e.vx, e.vy, substepsForVelocity(e.vx, e.vy));
      if (res.hitX || e.stateTimer >= s.chargeFrames) {
        e.state = 'recover';
        e.stateTimer = 0;
        e.vx = 0;
      }
      break;
    }
    case 'recover': {
      e.stateTimer++;
      e.vx = 0;
      const dyHome = e.homeY - e.y;
      e.y += Math.sign(dyHome) * Math.min(Math.abs(dyHome), 2);
      clampFlyerToAir(e); // never embed in terrain
      if (e.stateTimer >= s.recoverFrames) {
        e.state = 'hover';
        e.stateTimer = 0;
      }
      break;
    }
  }
}

export function tickEnemy(e, player, ctx) {
  if (e.dead) return;
  e.frame++;
  if (e.hitFlash > 0) e.hitFlash--;
  if (e.fireCd > 0) e.fireCd--;
  switch (e.type) {
    case 'slug':
    case 'tank':
      tickWalker(e, player, ctx);
      break;
    case 'drop':
      tickDrop(e, player, ctx);
      break;
    case 'sniper':
      tickSniper(e, player, ctx);
      break;
    case 'jet':
      tickJet(e, player, ctx);
      break;
  }
}

// ---------------------------------------------------------------------------
// Manager: spawns from SPAWN_TABLE, runs the shared AI loop, resolves
// bullets + melee against the player.
// ---------------------------------------------------------------------------
export function createEnemyManager({ level, bullets, particles, onScore }) {
  const enemies = SPAWN_TABLE.flatMap((zone) =>
    zone.entries.map((sp) => spawnSnap(createEnemy(sp.type, sp.x, sp.feetY, level), level))
  );

  const ctx = {
    bullets,
    particles,
    onHit: (e, pts) => onScore && onScore(pts),
    onKill: (e, pts) => onScore && onScore(pts),
  };

  return {
    enemies,

    update(player) {
      // 1) AI tick (movement / firing). Enemy shots are tagged with owner.
      for (const e of enemies) if (!e.dead) tickEnemy(e, player, ctx);

      // 2) Move the shared bullet pool (player + enemy shots).
      bullets.update();

      // 3) Bullets: player bullets (no owner) hit enemies; tagged enemy
      //    bullets hit the player (only while the shooter is alive).
      for (const b of bullets.bullets) {
        if (!b.active) continue;
        const box = { x: b.x - 1, y: b.y - 1, w: 3, h: 3 };
        if (b.owner === undefined) {
          for (const e of enemies) {
            if (!e.dead && AABB.overlaps(box, e)) {
              b.active = false;
              hitEnemy(e, ctx);
              break;
            }
          }
        } else {
          const shooter = enemies.find((e) => e.id === b.owner);
          if (shooter && !shooter.dead && player && !player.dead && AABB.overlaps(box, player)) {
            b.active = false;
            player.hurt();
          }
        }
      }

      // 4) Melee contact (tank: no melee). player.hurt() handles invuln.
      for (const e of enemies) {
        if (e.dead || !ENEMY_STATS[e.type].melee) continue;
        if (player && !player.dead && AABB.overlaps(e, player) && player.hurt()) {
          if (particles) particles.spark(player.x + player.w / 2, player.y + player.h / 2, '#ffffff');
        }
      }
    },

    // Browser only.
    render(ctx2, camX, camY, sprites) {
      for (const e of enemies) {
        if (e.dead) continue;
        const sx = Math.round(e.x - camX);
        const sy = Math.round(e.y - camY);
        if (e.hitFlash > 0 && (e.hitFlash >> 2) % 2 === 0) {
          ctx2.fillStyle = '#ffffff';
          ctx2.fillRect(sx - 1, sy - 1, e.w + 2, e.h + 2);
        }
        const img = sprites && sprites[e.type];
        if (img) {
          if (e.facing < 0) {
            ctx2.save();
            ctx2.translate(sx + e.w, sy);
            ctx2.scale(-1, 1);
            ctx2.drawImage(img, 0, 0);
            ctx2.restore();
          } else {
            ctx2.drawImage(img, sx, sy);
          }
        }
        // Extra pass effects (no sprite sheet needed)
        if (e.type === 'sniper' && e.state === 'charge') {
          // charge glow above the barrel
          ctx2.fillStyle = '#00d0e8';
          ctx2.fillRect(sx + e.w / 2 - 1, sy - 2 - Math.floor((e.stateTimer / ENEMY_STATS.sniper.chargeFrames) * 4), 2, 2);
        }
        if (e.type === 'jet' && e.state === 'charge') {
          // dash streak behind
          ctx2.fillStyle = '#f0f0f8';
          ctx2.fillRect(sx + (e.dir > 0 ? -2 : e.w + 2), sy + e.h / 2 - 1, 2, 2);
        }
      }
    },
  };
}
