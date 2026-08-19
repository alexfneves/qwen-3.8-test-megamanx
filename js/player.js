// player.js — player state machine (movement).
// Pure logic: importable in Node (no DOM at import time; rendering is a method
// that only runs in the browser with a sprite atlas passed in).
//
// States: idle | run | dash | slide | wallslide | jump
// (shoot is a sub-pose layered over the base state — added with combat)

import { bus } from './engine.js';
import {
  JUMP_VY,
  COYOTE_FRAMES,
  WALK_SPEED,
  DASH_SPEED,
  DASH_FRAMES,
  substepsForVelocity,
  applyGravity,
  jumpCut,
  canWallSlide,
  wallSlideVY,
  wallJumpVelocity,
} from './physics.js';
import { move } from './engine.js';
import { drawSprite } from './sprites.js';

export const PLAYER_W = 12;
export const PLAYER_H = 16;
const WALL_JUMP_LOCK = 16; // frames of locked launch vx after a wall jump

export function createPlayer({ level, x, y, spawnX, spawnY }) {
  const p = {
    level,
    x,
    y,
    w: PLAYER_W,
    h: PLAYER_H,
    vx: 0,
    vy: 0,
    facing: 1,
    grounded: false,
    coyote: 0,
    wallDir: 0, // -1 = left wall, +1 = right wall, 0 = none
    state: 'idle',
    pose: 'idle',
    runFrame: 0,
    dashTime: 0,
    dashDir: 1,
    wallJumpTime: 0, // frames remaining in the wall-jump launch (vx locked)
    wallJumpVX: 0,
    spawnX,
    spawnY,
  };

  // ------------------------------------------------------------------
  // Per-tick update: update(input, world)
  // input: { left, right, up, down, shoot, dash, jumpPressed, jumpReleased }
  // world: { level, bullets }
  // ------------------------------------------------------------------
  p.update = (input, world) => {
    // ---- Horizontal
    const inputDir = (input.left ? -1 : 0) + (input.right ? 1 : 0);
    if (p.wallJumpTime > 0) {
      // Wall-jump launch: vx locked for a few frames (can't steer or dash).
      p.vx = p.wallJumpVX;
      p.wallJumpTime--;
    } else if (p.dashTime > 0) {
      p.vx = p.dashDir * DASH_SPEED;
      p.dashTime--;
    } else if (input.dash && !p.grounded && inputDir !== 0) {
      // Dash start (airborne + direction held)
      p.dashTime = DASH_FRAMES;
      p.dashDir = inputDir;
      bus.emit('dash');
      p.vx = p.dashDir * DASH_SPEED;
    } else if (inputDir !== 0) {
      p.vx = inputDir * WALK_SPEED;
      p.facing = inputDir;
    } else {
      p.vx = 0;
    }

    // ---- Vertical
    const pushingWall = input.left ? -1 : input.right ? 1 : 0;
    const sliding = canWallSlide({ grounded: p.grounded, wallDir: p.wallDir, inputDir: pushingWall, vy: p.vy });

    if (input.jumpPressed) {
      if (p.grounded || p.coyote > 0) {
        // normal jump
        p.vy = JUMP_VY;
        p.coyote = 0;
        bus.emit('jump');
      } else if (sliding) {
        // wall jump: shoot off the wall; vx locked for WALL_JUMP_LOCK frames
        const wj = wallJumpVelocity(p.wallDir);
        p.vy = wj.vy;
        p.vx = wj.vx;
        p.wallJumpTime = WALL_JUMP_LOCK;
        p.wallJumpVX = wj.vx;
        bus.emit('jump');
      }
    }
    if (input.jumpReleased && !p.grounded) p.vy = jumpCut(p.vy);

    p.vy = applyGravity(p.vy, !p.grounded && input.down);
    if (sliding) p.vy = wallSlideVY(p.vy);

    // ---- Move with sub-steps (dash = 10px/f → 3 sub-steps)
    // move() mutates the body (p) and reports hitX/hitY/wallDir/grounded.
    const res = move(
      p,
      { solidAt: (x, y) => p.level.solidAt(x, y) },
      p.vx,
      p.vy,
      substepsForVelocity(p.vx, p.vy)
    );
    p.wallDir = res.wallDir;
    p.grounded = res.grounded;
    if (p.grounded) p.vy = 0; // reset fall speed on the ground

    // Coyote time
    if (p.grounded) p.coyote = COYOTE_FRAMES;
    else if (p.coyote > 0) p.coyote--;

    // ---- Fall out of the world → back to spawn (death/lives come with combat)
    if (p.y > p.level.height + 32) {
      p.x = p.spawnX;
      p.y = p.spawnY;
      p.vx = 0;
      p.vy = 0;
    }

    // ---- State
    if (!p.grounded && sliding) p.state = 'wallslide';
    else if (p.dashTime > 0) p.state = 'dash';
    else if (!p.grounded && input.down && p.vy > 0) p.state = 'slide';
    else if (!p.grounded) p.state = 'jump';
    else if (Math.abs(p.vx) >= WALK_SPEED) p.state = 'run';
    else p.state = 'idle';

    // ---- Pose
    p.runFrame++;
    if (p.state === 'run') {
      p.pose = Math.floor(p.runFrame / 8) % 2 ? 'run1' : 'run2';
    } else {
      p.pose = p.state;
    }
  };

  // ------------------------------------------------------------------
  // Rendering (browser only)
  // ------------------------------------------------------------------
  p.render = (ctx, camX, camY, sprites) => {
    if (!sprites) return;
    const sx = Math.round(p.x - camX);
    const sy = Math.round(p.y + p.h - 14 - camY); // 14px-tall art in a 16px body
    const flip = p.facing < 0;
    drawSprite(ctx, sprites[p.pose], sx, sy, flip);
  };

  return p;
}
