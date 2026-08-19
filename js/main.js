// main.js — bootstrap + game state machine.
// Title → Playing ↔ Paused → Gameover (+ Victory stub).
// Browser-only entry point (pure logic lives in the other modules).

import { bus, createFixedTimestep, createBulletPool, syncPoolWithPlayerState } from './engine.js';
import { createPlayer } from './player.js';
import { Level, CAMERA_Y, CHECKPOINT_X } from './level.js';
import { buildPlayerSprites, buildEnemySprites } from './sprites.js';
import { BULLET_DIR } from './engine.js';
import audio from './audio.js';
import { createEnemyManager } from './enemies.js';
import { createParticles } from './particles.js';
import { createBoss } from './boss.js';
import { buildBossSprites } from './sprites.js';
import { createHitStop } from './hitstop.js';
import * as hud from './hud.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
ctx.imageSmoothingEnabled = false;

const level = new Level();
const sprites = buildPlayerSprites();
const enemySprites = buildEnemySprites();
const bossSprites = buildBossSprites();

// ---------------------------------------------------------------------------
// Fixed-timestep loop (60 Hz, accumulator clamped at 50 ms)
// ---------------------------------------------------------------------------
const fixed = createFixedTimestep(60, 50);
let rafLast = null;

function frame(now) {
  if (rafLast === null) rafLast = now;
  fixed.update(now - rafLast, step);
  rafLast = now;
  render();
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------
const input = { left: false, right: false, up: false, down: false, shoot: false, dash: false };
const edges = { jumpPressed: false, jumpReleased: false, enter: false, pause: false };

const KEYMAP = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowDown: 'down',
  z: 'shoot',
  Z: 'shoot',
  x: 'dash',
  X: 'dash',
};

window.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowUp') {
    if (!input.up) edges.jumpPressed = true;
    input.up = true;
    e.preventDefault();
    return;
  }
  const k = KEYMAP[e.key];
  if (k) {
    input[k] = true;
    e.preventDefault();
    return;
  }
  if (e.key === 'Enter') edges.enter = true;
  if (e.key === 'p' || e.key === 'P') edges.pause = true;
  if (e.key === 'm' || e.key === 'M') audio.toggleMute();
});

window.addEventListener('keyup', (e) => {
  if (e.key === 'ArrowUp') {
    input.up = false;
    edges.jumpReleased = true;
    return;
  }
  const k = KEYMAP[e.key];
  if (k) input[k] = false;
});

// ---------------------------------------------------------------------------
// Audio (step 8): context gated on title Enter ('start'), bus → SFX, M = mute.
// ---------------------------------------------------------------------------
document.addEventListener('visibilitychange', () => audio.onVisibility());

bus.on('start', () => {
  audio.init(); // unlock the AudioContext (first user gesture)
  audio.setMusic('stage');
});
bus.on('shoot', () => audio.sfx('shoot'));
bus.on('dash', () => audio.sfx('dash'));
bus.on('jump', () => audio.sfx('jump'));
bus.on('land', () => audio.sfx('land'));
bus.on('playerHit', () => audio.sfx('hit'));
bus.on('enemyHit', () => audio.sfx('enemy-hit'));
bus.on('enemyDeath', () => audio.sfx('enemy-death'));
// Step 10 hit-stop: ~150 ms world freeze on enemy death, player hit, boss death.
bus.on('enemyDeath', () => hitStop.trigger());
bus.on('playerHit', () => hitStop.trigger());
bus.on('bossDeath', () => hitStop.trigger());
bus.on('checkpoint', () => audio.sfx('checkpoint'));
bus.on('bossHit', () => audio.sfx('boss-hit'));
bus.on('pause', () => audio.setMusic(null));
bus.on('unpause', () => audio.setMusic('stage'));
bus.on('victory', () => {
  audio.setMusic(null);
  audio.sfx('victory');
  commitHighScore();
  state = STATE.VICTORY; // boss emits victory after its death flash
});
bus.on('gameOver', () => {
  audio.setMusic(null);
  audio.sfx('gameover');
  commitHighScore();
});

// High score: persist the best at gameover/victory (node-safe hud module).
function commitHighScore() {
  if (!player) return;
  highScore = hud.updateHighScore(highScore, player.score);
  hud.saveHighScore(highScore);
}

// ---------------------------------------------------------------------------
// Game state
// ---------------------------------------------------------------------------
const STATE = { TITLE: 'title', PLAYING: 'playing', PAUSED: 'paused', GAMEOVER: 'gameover', VICTORY: 'victory' };
let state = STATE.TITLE;

let player = null;
let bullets = null;
let enemyManager = null;
let particles = null;
let boss = null;
let camX = 0;
let titleFrame = 0;
let highScore = hud.loadHighScore(); // persisted best (node-safe hud module)
let hitStop = createHitStop(); // step 10: pure counter, triggered via bus
let checkpointHit = false; // mid-level checkpoint passed this run

const playerSpawn = { x: level.spawnX, y: level.spawnY };

function startGame() {
  // Bullet pool of 8, shared (enemies reuse it via the manager)
  bullets = createBulletPool(8, level);
  bullets.clear(); // brand-new pool, but keep the invariant explicit
  player = createPlayer({
    level,
    x: playerSpawn.x,
    y: playerSpawn.y,
    spawnX: playerSpawn.x,
    spawnY: playerSpawn.y,
  });
  particles = createParticles();
  enemyManager = createEnemyManager({
    level,
    bullets,
    particles,
    onScore: (pts) => { if (player) player.score += pts; },
  });
  camX = 0;
  boss = null;
  checkpointHit = false; // reset the mid-level checkpoint each run
  hitStop.reset();
  state = STATE.PLAYING;
  bus.emit('start'); // hook: audio agent (step 8) unlocks AudioContext here
}

// ---------------------------------------------------------------------------
// Camera: lookahead 100px toward facing, lerp 0.1, integer-snapped.
// Boss arena = fixed camera.
// ---------------------------------------------------------------------------
function updateCamera() {
  const target = player.x + player.w / 2 + player.facing * 100 - 192;
  camX += (target - camX) * 0.1;
  // Inside the arena the camera pans only across the arena (boss stays visible).
  const inArena = player.x + player.w >= level.arenaX;
  const min = inArena ? level.arenaX : 0;
  const max = inArena ? level.arenaX + level.arenaWidth - 384 : level.width - 384;
  if (camX < min) camX = min;
  if (camX > max) camX = max;
}

// ---------------------------------------------------------------------------
// 60 Hz step
// ---------------------------------------------------------------------------
function step() {
  titleFrame++;

  if (state === STATE.TITLE) {
    if (edges.enter) startGame();
  } else if (state === STATE.PLAYING) {
    if (edges.pause) {
      state = STATE.PAUSED;
      bus.emit('pause');
    } else if (hitStop.active) {
      // Hit-stop: freeze player/enemy/boss/particle updates this step
      // (rendering continues in render()).
      hitStop.tick();
    } else {
      const wasDead = player.dead;
      player.update({ ...input, jumpPressed: edges.jumpPressed, jumpReleased: edges.jumpReleased }, { level, bullets });
      // Player death / respawn: never let shots persist from the old spot.
      syncPoolWithPlayerState(bullets, wasDead, player.dead);
      // Boss: spawn on arena entry (checkpoint SFX); tick while active/dying.
      if (!boss && player.x + player.w >= level.arenaX) {
        boss = createBoss({
          level,
          bullets,
          particles,
          onScore: (pts) => { if (player) player.score += pts; },
        });
        particles.sparkle(player.x + player.w / 2, player.y + 4); // step 10
        bus.emit('checkpoint', { x: player.x });
      }
      if (boss) boss.update(player);
      // Dash trail (step 10): zero-g pixel at the trailing edge while dashing.
      if (player.state === 'dash' && particles) {
        particles.trail(player.x + (player.facing > 0 ? 1 : 11), player.y + 5,
          titleFrame % 2 ? '#00d0e8' : '#f0f0f8');
      }
      // Mid-level checkpoint (start of zone C, x=CHECKPOINT_X): power refill +
      // enemy table reset (manager recreation = SPAWN_TABLE reset; the manager
      // exposes no in-range reset) + 'checkpoint' SFX + sparkle. Arena entry
      // stays 2nd.
      if (!checkpointHit && player.x > CHECKPOINT_X) {
        checkpointHit = true;
        hud.refillPower(player);
        enemyManager = createEnemyManager({
          level,
          bullets,
          particles,
          onScore: (pts) => { if (player) player.score += pts; },
        });
        particles.sparkle(player.x + player.w / 2, player.y + 4); // step 10
        bus.emit('checkpoint', { x: CHECKPOINT_X });
      }
      if (enemyManager) enemyManager.update(player); // moves bullets + resolves enemy/player collisions
      if (particles) particles.update();
      updateCamera();
      if (player.gameOver) state = STATE.GAMEOVER;
    }
  } else if (state === STATE.PAUSED) {
    if (edges.pause) {
      state = STATE.PLAYING;
      bus.emit('unpause');
    }
  } else if (state === STATE.GAMEOVER || state === STATE.VICTORY) {
    if (edges.enter) {
      state = STATE.TITLE;
      hitStop.reset();
      audio.setMusic('title'); // music unlocked by then; calm title loop
    }
  }

  // Consume edges once per step
  edges.jumpPressed = false;
  edges.jumpReleased = false;
  edges.enter = false;
  edges.pause = false;
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------
function render() {
  const camY = CAMERA_Y;
  const cx = Math.round(camX);

  // Background + tiles
  level.drawBackground(ctx, cx);
  level.drawTiles(ctx, cx, camY);

  if (state === STATE.TITLE) {
    level.drawBackground(ctx, (titleFrame * 2) % 4512 * 0.25);
    hud.renderTitle(ctx, titleFrame, highScore);
    return;
  }

  // Bullets (2×2 white)
  ctx.fillStyle = '#ffffff';
  if (bullets) {
    for (const b of bullets.bullets) {
      if (!b.active) continue;
      const bx = Math.round(b.x - cx);
      const by = Math.round(b.y - camY);
      ctx.fillRect(bx - 1, by - 1, 3, 3);
    }
  }

  // Enemies
  if (enemyManager) enemyManager.render(ctx, cx, camY, enemySprites);

  // Boss
  if (boss) boss.render(ctx, cx, camY, bossSprites);

  // Player
  if (player) player.render(ctx, cx, camY, sprites);

  // Particles
  if (particles) particles.render(ctx, cx, camY);

  // Full HUD (step 9): top 32px strip + power bar while PLAYING.
  hud.renderHud(ctx, player);

  // Boss death: white full-screen flash while the boss counts down.
  if (boss && boss.deathFlash > 0) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 384, 216);
  }

  // State screens (step 9): pause / gameover / victory overlays.
  if (state === STATE.PAUSED) {
    hud.renderPause(ctx);
  } else if (state === STATE.GAMEOVER) {
    hud.renderGameOver(ctx, titleFrame, player ? player.score : 0);
  } else if (state === STATE.VICTORY) {
    hud.renderVictory(ctx, titleFrame, player ? player.score : 0);
  }
}



requestAnimationFrame(frame);
