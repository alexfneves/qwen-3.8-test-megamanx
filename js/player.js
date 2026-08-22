// player.js — player state machine + combat.
// Pure logic: importable in Node (no DOM at import time; rendering is a method
// that only runs in the browser with a sprite atlas passed in).
//
// States: idle | run | dash | slide | wallslide | jump | dead
// Shoot is a sub-pose layered over the base state (shootR/L/U/D).

import { bus, BULLET_DIR } from './engine.js';
import {
  JUMP_VY,
  COYOTE_FRAMES,
  WALK_SPEED,
  DASH_SPEED,
  DASH_FRAMES,
  DASH_COOLDOWN,
  substepsForVelocity,
  applyGravity,
  jumpCut,
  canWallSlide,
  wallSlideVY,
  wallJumpVelocity,
  FIRE_COOLDOWN,
} from './physics.js';
import { move } from './engine.js';
import { drawSprite, drawMuzzleFlash } from './sprites.js';

export const PLAYER_W = 12;
export const PLAYER_H = 16;
export const DEATH_FRAMES = 90; // pause before respawn
const WALL_JUMP_LOCK = 16; // frames of locked launch vx after a wall jump

export function createPlayer({
  level,
  x,
  y,
  spawnX,
  spawnY,
  lives = 3,
  power = 9,
}) {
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
    dashCd: 0,
    dashDir: 1,
    wallJumpTime: 0, // frames remaining in the wall-jump launch (vx locked)
    wallJumpVX: 0,
    // Combat
    shootDir: 0,
    fireCd: 0,
    muzzle: 0,
    hitFlash: 0,
    invuln: 0,
    power,
    powerMax: 9,
    lives,
    score: 0,
    dead: false,
    deadTimer: 0,
    gameOver: false,
    spawnX,
    spawnY,
  };

  // ------------------------------------------------------------------
  // Combat
  // ------------------------------------------------------------------
  p.shootDirFor = (input) => {
    // Sideways only: always the facing dir, grounded or airborne.
    // No up/down shooting (those are enemy-only directions).
    return p.facing > 0 ? BULLET_DIR.RIGHT : BULLET_DIR.LEFT;
  };

  p.tryFire = (world, input) => {
    if (p.dead || p.fireCd > 0 || !input.shoot) return false;
    const dir = p.shootDirFor(input);
    p.fireCd = FIRE_COOLDOWN; // 6 rounds/s at 60 Hz
    p.shootDir = dir;
    p.muzzle = 4;
    const sx = p.x + (dir === BULLET_DIR.RIGHT ? p.w : dir === BULLET_DIR.LEFT ? 0 : p.w / 2);
    const sy = p.y + (dir === BULLET_DIR.UP ? 0 : dir === BULLET_DIR.DOWN ? p.h : p.h / 2);
    const b = world.bullets.fire(sx, sy, dir);
    bus.emit('shoot', { dir, x: b.x, y: b.y });
    return true;
  };

  // ------------------------------------------------------------------
  // Damage / death / respawn
  // ------------------------------------------------------------------
  p.hurt = () => {
    if (p.dead || p.invuln > 0) return false;
    p.power--;
    p.hitFlash = 24;
    bus.emit('playerHit', { power: p.power });
    if (p.power <= 0) {
      p.die();
    } else {
      p.invuln = 60;
    }
    return true;
  };

  p.die = () => {
    if (p.dead) return;
    p.dead = true;
    p.deadTimer = 0;
    p.lives--;
    if (p.lives <= 0) {
      p.gameOver = true;
      bus.emit('gameOver', { lives: p.lives, score: p.score });
    }
  };

  p.respawn = () => {
    p.x = p.spawnX;
    p.y = p.spawnY;
    p.vx = 0;
    p.vy = 0;
    p.dead = false;
    p.deadTimer = 0;
    p.power = p.powerMax;
    p.invuln = 90; // grace after respawn
    p.dashTime = 0;
    p.dashCd = 0;
    p.fireCd = 0;
    p.wallJumpTime = 0;
    p.state = 'idle';
    p.facing = 1;
  };

  // ------------------------------------------------------------------
  // Per-tick update: update(input, world)
  // input: { left, right, up, down, shoot, dash, jumpPressed, jumpReleased }
  // world: { level, bullets }
  // ------------------------------------------------------------------
  p.update = (input, world) => {
    // Timers
    if (p.fireCd > 0) p.fireCd--;
    if (p.muzzle > 0) p.muzzle--;
    if (p.hitFlash > 0) p.hitFlash--;
    if (p.invuln > 0) p.invuln--;

    if (p.dead) {
      p.deadTimer++;
      if (p.deadTimer >= DEATH_FRAMES && p.lives > 0 && !p.gameOver) p.respawn();
      p.state = 'dead';
      p.pose = 'idle';
      return;
    }

    const wasGrounded = p.grounded;

    // ---- Horizontal
    const inputDir = (input.left ? -1 : 0) + (input.right ? 1 : 0);
    if (p.dashTime > 0) {
      // DASHING — locked in the dash direction. Horizontal only, ignores left/right input.
      if (input.dash) {
        p.dashTime--;
        p.vx = p.facing * DASH_SPEED;
        // Natural expiry also starts the cooldown, so holding X can't
        // chain dashes back-to-back (1 s dash + 0.5 s pause rhythm).
        if (p.dashTime <= 0) p.dashCd = DASH_COOLDOWN;
      } else {
        p.dashTime = 0;       // releasing the dash button stops the dash immediately
        p.dashCd = DASH_COOLDOWN;
        p.vx = 0;
      }
    } else if (p.wallJumpTime > 0) {
      // Wall-jump launch: vx locked for a few frames (can't steer or dash).
      p.vx = p.wallJumpVX;
      p.wallJumpTime--;
    } else if (p.dashCd > 0) {
      p.dashCd--;
      if (inputDir !== 0) { p.vx = inputDir * WALK_SPEED; p.facing = inputDir; }
      else p.vx = 0;
    } else if (input.dash && (p.grounded || p.coyote > 0)) {
      // Dash start: held + grounded (or coyote). Facing is the dash direction;
      // holding left/right only sets the facing, the dash drives it.
      if (inputDir !== 0) p.facing = inputDir;
      p.dashTime = DASH_FRAMES;
      p.dashCd = 0;
      bus.emit('dash');
      p.vx = p.facing * DASH_SPEED;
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

    // ---- Combat
    p.tryFire(world, input);

    // ---- Fall out of the world → death (respawn comes from die/respawn)
    if (p.y > p.level.height + 32) {
      p.die();
      return;
    }

    if (!wasGrounded && p.grounded) bus.emit('land');

    // ---- State
    if (!p.grounded && sliding) p.state = 'wallslide';
    else if (p.dashTime > 0) p.state = 'dash';
    else if (!p.grounded && input.down && p.vy > 0) p.state = 'slide';
    else if (!p.grounded) p.state = 'jump';
    else if (Math.abs(p.vx) >= WALK_SPEED) p.state = 'run';
    else p.state = 'idle';

    // ---- Pose
    p.runFrame++;
    if (p.fireCd > 0) {
      // shoot sub-pose (layered over the base state). The arm art is
      // right-facing; render() flips it for left-facing shots, so both
      // directions use the same sprite (no double-flip).
      p.pose = 'shootR';
    } else if (p.state === 'run') {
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
    // Blink while invulnerable; flicker while dying
    const blink = p.invuln > 0 && (p.invuln >> 3) % 2 === 0;
    if (p.dead && (p.deadTimer >> 2) % 2 === 0) return;
    const sx = Math.round(p.x - camX);
    const sy = Math.round(p.y + p.h - 14 - camY); // 14px-tall art in a 16px body
    const flip = p.facing < 0;
    if (p.hitFlash > 0 && (p.hitFlash >> 2) % 2 === 0) {
      // hit-flash: solid white box behind the sprite
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(sx - 1, sy - 1, 14, 16);
    }
    if (!blink) drawSprite(ctx, sprites[p.pose], sx, sy, flip);
    if (p.muzzle > 0) {
      const mx = sx + (p.shootDir === BULLET_DIR.RIGHT ? 12 : p.shootDir === BULLET_DIR.LEFT ? 0 : 5);
      const my = sy + (p.shootDir === BULLET_DIR.UP ? 0 : p.shootDir === BULLET_DIR.DOWN ? 14 : 6);
      const m =
        p.shootDir === BULLET_DIR.RIGHT
          ? 'R'
          : p.shootDir === BULLET_DIR.LEFT
            ? 'L'
            : p.shootDir === BULLET_DIR.UP
              ? 'U'
              : 'D';
      drawMuzzleFlash(ctx, mx, my, m);
    }
  };

  return p;
}
