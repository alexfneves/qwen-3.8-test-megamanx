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
    // Grounded probe (robust even on frames without motion)
    if (
      world.solidAt(x + 2, y + body.h + 1) ||
      world.solidAt(x + body.w - 2, y + body.h + 1)
    ) {
      result.grounded = true;
    }
  }
  body.x = x;
  body.y = y;
  return result;
}
