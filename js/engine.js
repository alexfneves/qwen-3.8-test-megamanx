// engine.js — event bus, fixed-timestep loop, AABB utilities, movement/collision.
// Pure module: importable in Node with no DOM/canvas at import time.

// ---------------------------------------------------------------------------
// Event bus
// Games emit; audio (step 8) and enemies (step 6) subscribe.
// Events: shoot, dash, jump, land, playerHit, enemyHit, enemyDeath,
//         checkpoint, start, pause, unpause, gameOver, victory
// ---------------------------------------------------------------------------
const listeners = new Map();

export const bus = {
  on(event, cb) {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event).add(cb);
    return () => bus.off(event, cb);
  },
  off(event, cb) {
    const set = listeners.get(event);
    if (set) set.delete(cb);
  },
  emit(event, payload) {
    const set = listeners.get(event);
    if (set) for (const cb of [...set]) cb(payload);
  },
};

// ---------------------------------------------------------------------------
// Fixed-timestep accumulator (60 Hz).
// Accumulator is clamped at 50 ms so a tab-switch / hitch never runs the
// simulation thousands of steps in one go (no 8000px dash).
// ---------------------------------------------------------------------------
export function createFixedTimestep(hz = 60, maxFrameMs = 50) {
  const stepMs = 1000 / hz;
  let acc = 0;
  return {
    hz,
    stepMs,
    // Advance by dtMs of wall time; calls step() for each whole 1/60 s tick.
    update(dtMs, step) {
      const dt = Math.min(Math.max(0, dtMs), maxFrameMs);
      acc += dt;
      let n = 0;
      while (acc >= stepMs) {
        step(stepMs);
        acc -= stepMs;
        n++;
      }
      return n;
    },
    // Interpolation alpha for rendering between ticks.
    get alpha() {
      return acc / stepMs;
    },
    reset() {
      acc = 0;
    },
  };
}

// ---------------------------------------------------------------------------
// AABB utilities
// Boxes: { x, y, w, h } top-left anchored, pixel units.
// ---------------------------------------------------------------------------
export const AABB = {
  overlaps(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  },
  pointIn(px, py, box) {
    return px >= box.x && px < box.x + box.w && py >= box.y && py < box.y + box.h;
  },
};

// ---------------------------------------------------------------------------
// Projectile pool (shared by player now, enemies/boss later).
// dir: 0 = right, 1 = left, 2 = up, 3 = down.
// ---------------------------------------------------------------------------
export const BULLET_DIR = {
  RIGHT: 0,
  LEFT: 1,
  UP: 2,
  DOWN: 3,
};

export const BULLET_SPEED = 6;
export const BULLET_LIFE = 90;

export function bulletVelocity(dir) {
  switch (dir) {
    case BULLET_DIR.RIGHT: return { vx: BULLET_SPEED, vy: 0 };
    case BULLET_DIR.LEFT: return { vx: -BULLET_SPEED, vy: 0 };
    case BULLET_DIR.UP: return { vx: 0, vy: -BULLET_SPEED };
    case BULLET_DIR.DOWN: return { vx: 0, vy: BULLET_SPEED };
    default: return { vx: 0, vy: 0 };
  }
}

export function createBulletPool(size = 8, world = null) {
  const bullets = Array.from({ length: size }, () => ({
    active: false, x: 0, y: 0, vx: 0, vy: 0, dir: 0, life: 0,
  }));
  let next = 0;
  return {
    bullets,
    setWorld(w) { world = w; },
    // Steals the oldest slot (oldest-first) so 8 in flight is always possible.
    fire(x, y, dir) {
      const b = bullets[next];
      next = (next + 1) % size;
      b.active = true;
      b.x = x;
      b.y = y;
      b.dir = dir;
      b.life = BULLET_LIFE;
      const v = bulletVelocity(dir);
      b.vx = v.vx;
      b.vy = v.vy;
      // Reset the owner tag: a reused slot must not keep a stale enemy id,
      // or the manager would treat a player shot as an enemy bullet and let
      // it damage the player (self-damage, worst right after a death/respawn
      // when clear() deactivates slots but leaves their owner tags behind).
      b.owner = undefined;
      // Reset any lingering homing flag: a slot that held a boss homing slug
      // would otherwise keep homing=true and re-aim the player's own bullets
      // at Megaman on every subsequent frame.
      b.homing = false;
      return b;
    },
    update() {
      for (const b of bullets) {
        if (!b.active) continue;
        b.x += b.vx;
        b.y += b.vy;
        b.life--;
        if (b.life <= 0) b.active = false;
        else if (world && world.solidAt(b.x, b.y)) b.active = false;
      }
    },
    clear() {
      for (const b of bullets) {
        b.active = false;
        b.owner = undefined; // drop stale enemy tags so reused slots are clean
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Shared-bullet-pool lifecycle (player death sync)
// Called by main.js on every PLAYING step with the player's dead flag before
// and after the update; clears the shared pool on the alive→dead transition
// (shots must not persist from the death spot) and on respawn (dead→alive).
// ---------------------------------------------------------------------------
export function syncPoolWithPlayerState(pool, wasDead, isDead) {
  if (pool && wasDead !== isDead) pool.clear();
}

// ---------------------------------------------------------------------------
// Collision movement against a solid-query world.
// world: { solidAt(x, y) } pixel-space point query.
// Moves the body by (vx, vy) in substeps so fast bodies (dash = 10 px/frame)
// cannot tunnel through 16 px walls. Axis-separated resolution.
// ---------------------------------------------------------------------------
const EPS = 0.0001;

function collidesAt(world, x, y, w, h) {
  return (
    world.solidAt(x + 0.5, y + 0.5) ||
    world.solidAt(x + w - 0.5, y + 0.5) ||
    world.solidAt(x + 0.5, y + h - 0.5) ||
    world.solidAt(x + w - 0.5, y + h - 0.5)
  );
}

export function move(body, world, vx, vy, substeps) {
  const n = Math.max(1, substeps | 0);
  const result = { hitX: false, hitY: false, wallDir: 0, grounded: false, substeps: n };
  let x = body.x;
  let y = body.y;
  const sx = vx / n;
  const sy = vy / n;
  for (let i = 0; i < n; i++) {
    // Horizontal axis
    if (sx !== 0) {
      const nx = x + sx;
      if (collidesAt(world, nx, y, body.w, body.h)) {
        result.hitX = true;
        result.wallDir = sx > 0 ? 1 : -1;
        const tile = 16;
        if (sx > 0) x = Math.floor((nx + body.w) / tile) * tile - body.w - EPS;
        else x = Math.floor(nx / tile) * tile + tile + EPS;
      } else {
        x = nx;
      }
    }
    // Vertical axis
    if (sy !== 0) {
      const ny = y + sy;
      if (collidesAt(world, x, ny, body.w, body.h)) {
        result.hitY = true;
        const tile = 16;
        if (sy > 0) y = Math.floor((ny + body.h) / tile) * tile - body.h - EPS;
        else y = Math.floor(ny / tile) * tile + tile + EPS;
      } else {
        y = ny;
      }
    }
  }
  // Grounded probe at the FINAL position only (robust even without motion)
  if (
    world.solidAt(x + 2, y + body.h + 1) ||
    world.solidAt(x + body.w - 2, y + body.h + 1)
  ) {
    result.grounded = true;
  }
  body.x = x;
  body.y = y;
  result.x = x;
  result.y = y;
  return result;
}
