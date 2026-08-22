// physics.js — pure movement/physics constants and rules.
// No DOM/canvas: importable in Node for core-tests.

export const TILE = 16;

// Gravity & fall (px/frame, px/frame^2)
export const GRAVITY = 0.42;
export const FAST_FALL_GRAVITY = 0.72; // holding ↓ airborne
export const MAX_FALL_SPEED = 10;
export const MAX_FAST_FALL_SPEED = 12;

// Jump
export const JUMP_VY = -7.2; // initial jump velocity (up = negative)
export const JUMP_CUT_VY = -1.2; // releasing ↑ clamps vy to at least this (variable jump)
export const COYOTE_FRAMES = 6; // jump grace frames after leaving a ledge

// Horizontal
export const WALK_SPEED = 2.0; // px/frame
export const DASH_SPEED = 5; // px/frame
export const DASH_FRAMES = 60; // dash duration → 1 s at 60 Hz (300 px)
export const DASH_COOLDOWN = 30; // 0.5 s between dashes
export const DASH_TOLERANCE = 30; // px before respawn/exit point

// Wall-slide
export const WALL_SLIDE_SPEED = 1; // max fall speed while wall-sliding (px/frame)
export const WALL_JUMP_VY = -7.5; // wall-jump (jump off wall) velocity
export const WALL_JUMP_VX = 7; // wall-jump horizontal velocity, away from wall

// Combat
export const BULLET_SPEED = 6; // px/frame
export const BULLET_LIFE = 90; // frames
export const FIRE_COOLDOWN = 10; // frames → 6 rounds/s at 60 Hz

// ---------------------------------------------------------------------------
// Sub-stepping: each sub-step moves at most 4 px, so nothing tunnels through
// a 16 px wall. Walk (4) → 1 sub-step, dash (5) → 2 sub-steps.
// ---------------------------------------------------------------------------
export function substepsForVelocity(vx, vy) {
  const speed = Math.max(Math.abs(vx || 0), Math.abs(vy || 0));
  return Math.max(1, Math.ceil(speed / 4));
}

// ---------------------------------------------------------------------------
// Vertical velocity helpers
// ---------------------------------------------------------------------------
export function applyGravity(vy, fastFall) {
  const g = fastFall ? FAST_FALL_GRAVITY : GRAVITY;
  const max = fastFall ? MAX_FAST_FALL_SPEED : MAX_FALL_SPEED;
  return Math.min(vy + g, max);
}

// Variable jump: releasing ↑ cuts the upward velocity.
// vy <= -9 (fast rising) → clamps to JUMP_CUT_VY; falling (vy > 0) → no-op.
export function jumpCut(vy) {
  return Math.max(vy, JUMP_CUT_VY);
}

// ---------------------------------------------------------------------------
// Wall-slide rules
// Requires BOTH: airborne + pressed into the wall (direction matches).
// ---------------------------------------------------------------------------
export function canWallSlide({ grounded, wallDir, inputDir, vy }) {
  return (
    !grounded &&
    wallDir !== 0 &&
    inputDir === wallDir &&
    vy >= 0
  );
}

// Limit the fall speed while wall-sliding.
export function wallSlideVY(vy) {
  return Math.min(vy, WALL_SLIDE_SPEED);
}

// Wall jump: jump OFF the wall (vy up, vx away from the wall).
export function wallJumpVelocity(wallDir) {
  return { vy: WALL_JUMP_VY, vx: -wallDir * WALL_JUMP_VX };
}

// ---------------------------------------------------------------------------
// Jump simulation (pure) — used by core-tests for the jump-height check.
// Mirrors the player's per-frame integration: vy += g (optionally cut),
// clamp to max fall, y += vy.
// ---------------------------------------------------------------------------
export function simulateJump({ vy0 = JUMP_VY, gravity = GRAVITY, cutFrame = 0, cutVy = JUMP_CUT_VY, maxFall = MAX_FALL_SPEED } = {}) {
  let vy = vy0;
  let y = 0; // displacement; negative = up
  let peak = 0;
  let apexFrame = 0;
  for (let f = 1; f <= 120; f++) {
    vy = Math.min(vy + gravity, maxFall);
    if (f === cutFrame) vy = jumpCut(vy);
    y += vy;
    if (y < peak) {
      peak = y;
      apexFrame = f;
    }
    if (vy > 0 && y >= 0) break; // back at start
  }
  return { maxHeight: -peak, apexFrame };
}
