// main.js — bootstrap + game state machine.
// Title → Playing ↔ Paused → Gameover (+ Victory stub).
// Browser-only entry point (pure logic lives in the other modules).

import { bus, createFixedTimestep, createBulletPool } from './engine.js';
import { createPlayer } from './player.js';
import { Level, CAMERA_Y } from './level.js';
import { buildPlayerSprites, buildEnemySprites, drawText } from './sprites.js';
import { BULLET_DIR } from './engine.js';
import audio from './audio.js';
import { createEnemyManager } from './enemies.js';
import { createParticles } from './particles.js';
import { createBoss } from './boss.js';
import { buildBossSprites } from './sprites.js';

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
bus.on('checkpoint', () => audio.sfx('checkpoint'));
bus.on('bossHit', () => audio.sfx('boss-hit'));
bus.on('pause', () => audio.setMusic(null));
bus.on('unpause', () => audio.setMusic('stage'));
bus.on('victory', () => {
  audio.setMusic(null);
  audio.sfx('victory');
  state = STATE.VICTORY; // boss emits victory after its death flash
});
bus.on('gameOver', () => {
  audio.setMusic(null);
  audio.sfx('gameover');
});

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

const playerSpawn = { x: level.spawnX, y: level.spawnY };

function startGame() {
  // Bullet pool of 8, shared (enemies reuse it via the manager)
  bullets = createBulletPool(8, level);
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
    } else {
      player.update({ ...input, jumpPressed: edges.jumpPressed, jumpReleased: edges.jumpReleased }, { level, bullets });
      // Boss: spawn on arena entry (checkpoint SFX); tick while active/dying.
      if (!boss && player.x + player.w >= level.arenaX) {
        boss = createBoss({
          level,
          bullets,
          particles,
          onScore: (pts) => { if (player) player.score += pts; },
        });
        bus.emit('checkpoint', { x: player.x });
      }
      if (boss) boss.update(player);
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
    drawTitle();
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

  // HUD placeholder (step 9 replaces with the full HUD)
  drawHUD();

  // Boss death: white full-screen flash while the boss counts down.
  if (boss && boss.deathFlash > 0) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 384, 216);
  }

  if (state === STATE.PAUSED) {
    ctx.fillStyle = 'rgba(0,0,8,0.5)';
    ctx.fillRect(0, 0, 384, 216);
    blinkText('PAUSE', 138, 100, '#f0f0f8');
  } else if (state === STATE.GAMEOVER) {
    ctx.fillStyle = 'rgba(0,0,8,0.6)';
    ctx.fillRect(0, 0, 384, 216);
    blinkText('GAMEOVER', 126, 96, '#e03030');
    blinkText('PRESS ENTER', 142, 120, '#f0f0f8');
  } else if (state === STATE.VICTORY) {
    ctx.fillStyle = 'rgba(0,8,16,0.6)';
    ctx.fillRect(0, 0, 384, 216);
    blinkText('VICTORY', 134, 96, '#00d0e8');
  }
}

function drawHUD() {
  if (!player) return;
  // Top 32px strip, wired to the player
  ctx.fillStyle = 'rgba(0,0,10,0.55)';
  ctx.fillRect(0, 0, 384, 32);
  drawText(ctx, `LIVES:${player.lives}`, 8, 8, '#f0f0f8');
  drawText(ctx, `PWR:${player.power}/9`, 110, 8, '#00d0e8');
  drawText(ctx, `SCORE:${String(player.score).padStart(6, '0')}`, 216, 8, '#f0f0f8');
  // Power pips
  for (let i = 0; i < 9; i++) {
    ctx.fillStyle = i < player.power ? '#00d0e8' : '#203048';
    ctx.fillRect(8 + i * 10, 22, 8, 6);
  }
}

function blinkText(str, x, y, color) {
  if ((titleFrame >> 4) % 2 === 0) drawText(ctx, str, x, y, color);
}

function drawTitle() {
  level.drawBackground(ctx, (titleFrame * 2) % 4512 * 0.25);
  drawText(ctx, 'MEGAMANX', 122, 40, '#00d0e8');
  drawText(ctx, 'DEMO', 162, 64, '#8090a0');
  if ((titleFrame >> 4) % 2 === 0) drawText(ctx, 'PRESS ENTER', 142, 104, '#f0f0f8');
  drawText(ctx, 'ARROWS MOVE  Z SHOOT  X DASH', 68, 150, '#8090a0');
  drawText(ctx, 'UP JUMP  DOWN SLIDE  P PAUSE', 58, 170, '#8090a0');
}

requestAnimationFrame(frame);
