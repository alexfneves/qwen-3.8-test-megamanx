// boss.js — N-7 N-7: 64×62 tank boss (32×31 art drawn 2×), 3-phase FSM keyed
// to HP.
// Pure logic: importable in Node (render() only runs in the browser when
// called, like enemies.js).
//
// ---------------------------------------------------------------------------
// Design choices (step 7 documentation):
//  - The boss is NOT a createEnemy() instance: the 5 enemy classes share the
//    generic patrol/hover/idle FSM, but N-7 needs its own 3-phase FSM keyed
//    to HP, a core-only hitbox, and ownership of its own bullets — so this
//    module keeps a dedicated lightweight boss object.
//  - Minions / orbiting saws: lightweight saw objects (not createEnemy):
//    ground saws have no AI beyond walk-toward-player, orbiting saws are
//    purely kinematic around the boss, neither shoots, and orbiting saws are
//    indestructible (P3 armor).
//  - ALL boss projectiles (sweep shots, homing slugs, burst shots) use the
//    shared bullet pool. Boss bullets are tagged `owner = BOSS_OWNER` (-1
//    sentinel): the enemy manager resolves tagged bullets by looking the
//    shooter up in ITS enemies list, cannot find the boss, and skips them —
//    no double resolution. boss.update() resolves boss bullets vs the player
//    itself.
//
// Weak point: central 16×16 chest core — only the core takes damage (1 per
// bullet, consistent with enemies). Body shots are absorbed (spark, no HP).
// Boss body contact never hurts the player (armor); ground saws + orbiting
// saws DO (player.hurt, invuln handled there).
//
// Phases (transition the moment hp crosses the threshold):
//  P1 (hp 60-46): walks; ground laser sweep every 120f — 5 horizontal shots
//    spaced 8f apart + 1 DOWN shot if the player is above the tank; spawns 2
//    saw minions at activation.
//  P2 (hp 45-31): adds homing "slug" projectiles from the tank barrel
//    (every 60f, speed 3, re-aimed at the player each frame); sweep + walk
//    continue.
//  P3 (hp <= 30): enrage — 4 orbiting saws (radius 64, 1 orbit/120f) +
//    3-way burst (every 90f: UP, DOWN, horizontal); sweep + slugs stop;
//    walks faster.
//
// Death: state 'dying' — deathFlash = 60f (main.js renders a white
// full-screen flash), all projectiles/saws despawn; +5000 via onScore; when
// the flash ends, emit 'victory' (audio fanfare + state machine already
// listen) and go 'dead'.
// ---------------------------------------------------------------------------

import { bus, AABB, BULLET_DIR } from './engine.js';
import { TILE } from './level.js';

export const BOSS_OWNER = -1;
export const BOSS_SCORE = 5000;
export const SAW_HIT_SCORE = 100;
export const SAW_KILL_SCORE = 500;

export const BOSS_STATS = {
  // 32×31 sprite drawn 2× → 64×62; the body hitbox equals the visible sprite
  // (sprites.js trims the art's transparent padding so box == pixels).
  w: 64,
  h: 62,
  hp: 60,
  coreW: 16,
  coreH: 16,
  speed: 0.5,          // P1/P2 walk px/f
  enrageSpeed: 0.75,   // P3
  // P1 ground laser sweep: 5 shots @ 8f spacing, cycle 120f
  sweep: { interval: 120, shots: 5, gap: 8 },
  // P2 homing slug from the barrel: every 60f, speed 3 px/f
  slug: { interval: 60, speed: 3 },
  // P3 orbiting saws: 4 @ radius 64, one revolution per 120f
  orbit: { count: 4, radius: 64, period: 120 },
  // P3 3-way burst: every 90f (UP, DOWN, horizontal)
  burst: { interval: 90 },
  deathFlash: 60,
};

// Phase from hp: P1 (60..46), P2 (45..31), P3 (30..0).
export function phaseFor(hp) {
  if (hp > 45) return 1;
  if (hp > 30) return 2;
  return 3;
}

// Boss core box: central 16×16 of the 96×72 body.
export function coreBoxOf(b) {
  return {
    x: b.x + (b.w - BOSS_STATS.coreW) / 2,
    y: b.y + (b.h - BOSS_STATS.coreH) / 2,
    w: BOSS_STATS.coreW,
    h: BOSS_STATS.coreH,
  };
}

export function bodyBoxOf(b) {
  return { x: b.x, y: b.y, w: b.w, h: b.h };
}

let nextSawId = 1;

function makeSaw(x, feetY) {
  const w = 16, h = 16;
  return {
    id: nextSawId++,
    x, y: feetY - h, w, h,
    hp: 2, hpMax: 2,
    dir: 1, facing: 1, speed: 1.2,
    hitFlash: 0, dead: false, frame: 0,
  };
}

export function createBoss({ level, bullets, particles, onScore }) {
  const s = BOSS_STATS;
  const minX = level.arenaX + 2;
  const maxX = level.arenaX + level.arenaWidth - s.w - 2;
  const sawMaxX = level.arenaX + level.arenaWidth - 18;
  const feetY = 9 * TILE; // arena floor top (row 9)

  const boss = {
    type: 'boss',
    x: level.arenaBossX,
    y: feetY - s.h,
    w: s.w, h: s.h,
    hp: s.hp, hpMax: s.hp,
    phase: 1,
    state: 'active', // active | dying | dead
    facing: -1,      // player enters from the left
    hitFlash: 0,
    deathFlash: 0,
    frame: 0,
    sweepT: s.sweep.interval,
    sweepShots: 0,
    sweepGapT: 0,
    slugT: s.slug.interval,
    burstT: s.burst.interval,
    orbit: null, // P3: array of {x,y,w,h} orbiting saws
    saws: [
      makeSaw(level.arenaBossX - 96, feetY),
      makeSaw(level.arenaBossX + 96, feetY),
    ],
  };

  // ------------------------------------------------------------------
  // Firing (shared bullet pool; tagged for boss-owned resolution)
  // ------------------------------------------------------------------
  // Muzzle positions, recomputed each fire (the boss walks).
  function muzzleFor(dir) {
    const cx = boss.x + boss.w / 2;
    switch (dir) {
      case BULLET_DIR.LEFT: return { x: boss.x, y: boss.y + (boss.h >> 1) }; // horizontal, facing left
      case BULLET_DIR.RIGHT: return { x: boss.x + boss.w, y: boss.y + (boss.h >> 1) }; // horizontal, facing right
      case BULLET_DIR.UP: return { x: cx, y: boss.y };
      default: return { x: cx, y: boss.y + boss.h - 4 }; // DOWN
    }
  }
  function barrelMuzzle() {
    return boss.facing < 0
      ? { x: boss.x + 10, y: boss.y + 14 }
      : { x: boss.x + boss.w - 10, y: boss.y + 14 };
  }

  function fire(dir, pos, homing) {
    const b = bullets.fire(pos.x, pos.y, dir);
    b.owner = BOSS_OWNER;
    b.homing = !!homing; // explicit: pool slots are reused and stale flags linger
    return b;
  }

  function horizontalDir() {
    return boss.facing < 0 ? BULLET_DIR.LEFT : BULLET_DIR.RIGHT;
  }

  // ------------------------------------------------------------------
  // Damage / phase / death
  // ------------------------------------------------------------------
  function applyHit() {
    if (boss.state !== 'active') return false;
    boss.hp--;
    boss.hitFlash = 16;
    bus.emit('bossHit', { x: boss.x, y: boss.y, hp: boss.hp, phase: boss.phase });
    if (particles) particles.spark(boss.x + boss.w / 2, boss.y + boss.h / 2, '#ffffff');
    const np = phaseFor(boss.hp);
    if (np !== boss.phase) {
      boss.phase = np;
      if (np === 3) boss.burstT = s.burst.interval; // P3: first burst on schedule
    }
    if (boss.hp <= 0) beginDeath();
    return true;
  }

  function beginDeath() {
    boss.state = 'dying';
    boss.deathFlash = s.deathFlash;
    boss.orbit = null; // armor saws despawn with the tank
    for (const w of boss.saws) w.dead = true;
    for (const b of bullets.bullets) {
      if (b.active && b.owner === BOSS_OWNER) b.active = false;
    }
    if (onScore) onScore(BOSS_SCORE);
    bus.emit('bossDeath', { x: boss.x, y: boss.y, score: BOSS_SCORE });
  }

  boss.update = function update(player) {
    if (boss.state === 'dead') return;
    boss.frame++;
    if (boss.hitFlash > 0) boss.hitFlash--;

    // Death sequence: count down the white flash, then victory.
    if (boss.state === 'dying') {
      boss.deathFlash--;
      if (boss.deathFlash <= 0) {
        boss.state = 'dead';
        bus.emit('victory', { x: boss.x, y: boss.y, score: BOSS_SCORE });
      }
      return;
    }

    const alive = player && !player.dead;

    // Face the player.
    if (alive) boss.facing = player.x + player.w / 2 < boss.x + boss.w / 2 ? -1 : 1;

    // Walk toward the player, clamped inside the arena.
    const speed = boss.phase === 3 ? s.enrageSpeed : s.speed;
    if (alive) {
      const dx = player.x + player.w / 2 - (boss.x + boss.w / 2);
      if (Math.abs(dx) > 8) boss.x += Math.sign(dx) * speed;
    }
    boss.x = Math.max(minX, Math.min(maxX, boss.x));

    // --- P1/P2: ground laser sweep (5 horizontal @ 8f; +DOWN if player above)
    if (boss.phase <= 2) {
      boss.sweepT--;
      if (boss.sweepT <= 0) {
        boss.sweepT = s.sweep.interval;
        boss.sweepShots = s.sweep.shots;
        boss.sweepGapT = 0;
        if (alive && player.y + player.h < boss.y + 8) fire(BULLET_DIR.DOWN, muzzleFor(BULLET_DIR.DOWN));
      }
      if (boss.sweepShots > 0) {
        boss.sweepGapT--;
        if (boss.sweepGapT <= 0) {
          boss.sweepGapT = s.sweep.gap;
          fire(horizontalDir(), muzzleFor(horizontalDir()));
          boss.sweepShots--;
        }
      }
    }

    // --- P2: homing slugs from the barrel (P3 replaces them with orbit + burst)
    if (boss.phase === 2) {
      boss.slugT--;
      if (boss.slugT <= 0) {
        boss.slugT = s.slug.interval;
        if (alive) {
          const dir = horizontalDir();
          fire(dir, barrelMuzzle(), true);
        }
      }
    }

    // --- P3: orbiting saws + 3-way burst
    const cx = boss.x + boss.w / 2, cy = boss.y + boss.h / 2;
    if (boss.phase === 3) {
      const a0 = (boss.frame * 2 * Math.PI) / s.orbit.period;
      boss.orbit = [];
      for (let i = 0; i < s.orbit.count; i++) {
        const a = a0 + (i * 2 * Math.PI) / s.orbit.count;
        boss.orbit.push({
          x: cx + Math.cos(a) * s.orbit.radius - 7,
          y: cy + Math.sin(a) * s.orbit.radius - 7,
          w: 14, h: 14,
        });
      }
      boss.burstT--;
      if (boss.burstT <= 0) {
        boss.burstT = s.burst.interval;
        if (alive) {
          fire(BULLET_DIR.UP, muzzleFor(BULLET_DIR.UP));
          fire(BULLET_DIR.DOWN, muzzleFor(BULLET_DIR.DOWN));
          fire(horizontalDir(), muzzleFor(horizontalDir()));
        }
      }
    } else {
      boss.orbit = null;
    }

    // --- Homing: re-aim slug bullets (speed 3) at the player each frame
    if (alive) {
      const px = player.x + player.w / 2, py = player.y + player.h / 2;
      for (let i = 0; i < bullets.bullets.length; i++) {
        const b = bullets.bullets[i];
        if (!b.active || !b.homing) continue;
        const d = Math.hypot(px - b.x, py - b.y) || 1;
        b.vx = ((px - b.x) / d) * s.slug.speed;
        b.vy = ((py - b.y) / d) * s.slug.speed;
      }
    }

    // --- Player bullets vs boss core / body / saws
    for (const b of bullets.bullets) {
      if (!b.active || b.owner !== undefined) continue; // player bullets only
      const box = { x: b.x - 1, y: b.y - 1, w: 3, h: 3 };
      if (AABB.overlaps(box, coreBoxOf(boss))) {
        b.active = false;
        applyHit();
      } else if (AABB.overlaps(box, bodyBoxOf(boss))) {
        b.active = false; // absorbed by the armor
        if (particles) particles.spark(b.x, b.y, '#8090a0');
      } else {
        for (const w of boss.saws) {
          if (!w.dead && AABB.overlaps(box, w)) {
            b.active = false;
            w.hp--;
            w.hitFlash = 16;
            bus.emit('enemyHit', { id: w.id, type: 'saw', x: w.x, y: w.y, hp: w.hp, score: SAW_HIT_SCORE });
            if (particles) particles.spark(b.x, b.y, '#f0f0f8');
            if (onScore) onScore(SAW_HIT_SCORE);
            if (w.hp <= 0) {
              w.dead = true;
              bus.emit('enemyDeath', { id: w.id, type: 'saw', x: w.x, y: w.y, score: SAW_KILL_SCORE });
              if (particles) particles.burst(w.x + w.w / 2, w.y + w.h / 2, '#8090a0', 10, 3);
              if (onScore) onScore(SAW_KILL_SCORE);
            }
            break;
          }
        }
      }
    }

    // --- Boss bullets vs player
    if (alive) {
      for (let i = 0; i < bullets.bullets.length; i++) {
        const b = bullets.bullets[i];
        if (!b.active || b.owner !== BOSS_OWNER) continue;
        const box = { x: b.x - 1, y: b.y - 1, w: 3, h: 3 };
        if (AABB.overlaps(box, player)) {
          b.active = false;
          player.hurt();
        }
      }
    }

    // --- Ground saw minions: walk toward the player; contact hurts
    for (const w of boss.saws) {
      if (w.dead) continue;
      w.frame++;
      if (w.hitFlash > 0) w.hitFlash--;
      if (alive) {
        w.facing = player.x + player.w / 2 < w.x + w.w / 2 ? -1 : 1;
        w.x += w.facing * w.speed;
        w.x = Math.max(minX, Math.min(sawMaxX, w.x));
        if (AABB.overlaps(w, player) && player.hurt()) {
          if (particles) particles.spark(player.x + player.w / 2, player.y + player.h / 2, '#ffffff');
        }
      }
    }

    // --- Orbiting saws (P3): contact hurts; indestructible
    if (boss.orbit && alive) {
      for (const o of boss.orbit) {
        if (AABB.overlaps(o, player)) {
          player.hurt();
          break;
        }
      }
    }
  };

  // Browser only (render loop).
  boss.render = function render(ctx, camX, camY, sprites) {
    if (boss.state === 'dead') return;
    const sx = Math.round(boss.x - camX), sy = Math.round(boss.y - camY);
    if (sprites) {
      const pose = sprites.BOSS_POSES && sprites.BOSS_POSES[boss.phase - 1];
      if (pose) {
        // 48×36 art drawn 2x → 96×72 (smoothing off in main.js)
        if (boss.facing < 0) {
          ctx.save();
          ctx.translate(sx + boss.w, sy);
          ctx.scale(-1, 1);
          ctx.drawImage(pose, 0, 0, boss.w, boss.h);
          ctx.restore();
        } else {
          ctx.drawImage(pose, sx, sy, boss.w, boss.h);
        }
      }
      // Core weak point highlight: pulsing cyan frame around the 16×16 core.
      const c = coreBoxOf(boss);
      const ccx = Math.round(c.x - camX), ccy = Math.round(c.y - camY);
      if (sprites.bossCore) ctx.drawImage(sprites.bossCore, ccx, ccy);
      if ((boss.frame >> 3) % 2 === 0) {
        ctx.fillStyle = '#00d0e8';
        ctx.fillRect(ccx - 1, ccy - 1, 18, 1);
        ctx.fillRect(ccx - 1, ccy + 17, 18, 1);
        ctx.fillRect(ccx - 1, ccy - 1, 1, 18);
        ctx.fillRect(ccx + 17, ccy - 1, 1, 18);
      }
      // Hit flash (same white-overlay convention as enemies)
      if (boss.hitFlash > 0 && (boss.hitFlash >> 2) % 2 === 0) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(sx, sy, boss.w, boss.h);
      }
      // Ground saws + orbiting saws
      const saw = sprites.bossSaw;
      for (const w of boss.saws) {
        if (!w.dead && saw) ctx.drawImage(saw, Math.round(w.x - camX) - 1, Math.round(w.y - camY));
      }
      if (boss.orbit && saw) {
        for (const o of boss.orbit) ctx.drawImage(saw, Math.round(o.x - camX), Math.round(o.y - camY));
      }
    }
  };

  boss.coreBox = () => coreBoxOf(boss);
  boss.bodyBox = () => bodyBoxOf(boss);
  boss.applyHit = () => applyHit();

  // Live boss-owned bullets (owner === BOSS_OWNER). The shared 8-slot
  // bullet pool recycles slot objects, so we never cache live references
  // (that reintroduced the stale-homing self-hit bug): derive them from the
  // pool on access by owner. We do NOT filter on `active` here: tests, and the
  // boss-death despawn loop, need to see shots that have already finished.
  // The homing loop and the vs-player loop in update() gate on `active` and
  // `homing` themselves, so a finished bullet is never re-aimed or applied
  // (and engine.resetReuse clears `homing`/`owner` on every fire).
  Object.defineProperty(boss, 'shots', {
    configurable: true,
    get() {
      const out = [];
      for (let i = 0; i < bullets.bullets.length; i++) {
        const b = bullets.bullets[i];
        if (b.owner === BOSS_OWNER) out.push(b);
      }
      return out;
    },
  });

  return boss;
}
