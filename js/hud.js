// hud.js — step 9 (HUD / title / states): canvas HUD + state screens.
// Pure logic (score formatting, high-score persistence, checkpoint refill)
// is node-safe; all canvas use is guarded by `typeof document` so the
// module imports cleanly in Node tests. No canvas fillText — only drawText
// (8×8 pixel font) + raw fillRect pixels.

import { drawText, FONT } from './sprites.js';

export const HUD_HEIGHT = 32; // top strip while PLAYING
export const POWER_MAX = 9; // units in the power bar
export const HS_KEY = 'megamanx.hiscore'; // localStorage key (guarded)

// ---------------------------------------------------------------------------
// Pure formatting (node-safe, tested)
// ---------------------------------------------------------------------------

// 6-digit zero-padded score (numbers > 999999 show in full).
export function formatScore(score) {
  return String(Math.max(0, Math.floor(score))).padStart(6, '0');
}

// HUD strip text, wired to the player: lives, stage, score.
// The demo's player module has no 1-up counter, so "1-UP" is omitted;
// lives/stage/score are the wired fields (step 9).
// Separator = single space (the pixel font renders spaces as blank;
// unknown chars would fall back to the '0' glyph).
export function hudLine(player) {
  return `LIVES:${player.lives} STAGE 1-2 SCORE:${formatScore(player.score)}`;
}

// ---------------------------------------------------------------------------
// High-score persistence (node-safe, tested with a stub storage)
// ---------------------------------------------------------------------------

function safeStorage() {
  return typeof localStorage !== 'undefined' ? localStorage : null;
}

export function loadHighScore(storage = safeStorage()) {
  try {
    const n = parseInt(storage.getItem(HS_KEY), 10);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  } catch {
    return 0; // no storage / corrupt / node
  }
}

export function saveHighScore(score, storage = safeStorage()) {
  try {
    storage.setItem(HS_KEY, String(Math.max(0, Math.floor(score))));
  } catch {
    // best-effort: never break the game over persistence
  }
}

// Best-of math: the high score only moves upward.
export function updateHighScore(best, newScore) {
  return Math.max(best, Math.max(0, Math.floor(newScore)));
}

// ---------------------------------------------------------------------------
// Checkpoint refill rule (node-safe, tested)
// ---------------------------------------------------------------------------

// Crossing the mid-level checkpoint restores the full 9/9 power bar.
export function refillPower(player) {
  const max = player.powerMax || POWER_MAX;
  if (player.power >= max) return false; // already full
  player.power = max;
  return true;
}

// ---------------------------------------------------------------------------
// Canvas rendering (browser only; guarded)
// ---------------------------------------------------------------------------

const isDom = () => typeof document !== 'undefined';
const blink = (frame) => (frame >> 4) % 2 === 0;

// In-play HUD: top 32px strip = lives/stage/score text + 9-unit power bar.
export function renderHud(ctx, player) {
  if (!isDom() || !player) return;
  ctx.fillStyle = 'rgba(0,0,10,0.55)';
  ctx.fillRect(0, 0, 384, HUD_HEIGHT);
  drawText(ctx, hudLine(player), 8, 8, '#f0f0f8');
  for (let i = 0; i < POWER_MAX; i++) {
    ctx.fillStyle = i < player.power ? '#00d0e8' : '#203048';
    ctx.fillRect(8 + i * 10, 20, 8, 6);
  }
}

// Big pixel-font glyph (2px per source pixel = 16×16).
function bigGlyph(ctx, ch, x, y, color) {
  const g = FONT[ch];
  if (!g) return;
  ctx.fillStyle = color;
  for (let r = 0; r < 8; r++)
    for (let c = 0; c < 8; c++)
      if (g[r][c] === '#') ctx.fillRect(x + c * 2, y + r * 2, 2, 2);
}

// Title screen: pixel-font art, PRESS ENTER, high score, controls.
export function renderTitle(ctx, frame, highScore) {
  if (!isDom()) return;
  drawText(ctx, 'MEGA MAN', 134, 16, '#00d0e8');
  bigGlyph(ctx, 'X', 184, 30, '#00d0e8');
  drawText(ctx, 'DEMO', 174, 52, '#8090a0');
  if (blink(frame)) drawText(ctx, 'PRESS ENTER', 142, 72, '#f0f0f8');
  drawText(ctx, `HI-SCORE:${formatScore(highScore)}`, 126, 88, '#e0c020');
  drawText(ctx, 'ARROWS MOVE Z SHOOT', 118, 116, '#8090a0');
  drawText(ctx, 'X DASH P PAUSE M MUTE', 112, 128, '#8090a0');
  drawText(ctx, 'UP JUMP DOWN SLIDE', 118, 140, '#8090a0');
}

// Pause overlay (P): dim + PAUSED.
export function renderPause(ctx) {
  if (!isDom()) return;
  ctx.fillStyle = 'rgba(0,0,8,0.5)';
  ctx.fillRect(0, 0, 384, 216);
  drawText(ctx, 'PAUSED', 146, 92, '#f0f0f8');
  drawText(ctx, 'P TO RESUME', 134, 112, '#8090a0');
}

// Gameover screen: GAME OVER + final score; Enter → TITLE.
export function renderGameOver(ctx, frame, score) {
  if (!isDom()) return;
  ctx.fillStyle = 'rgba(0,0,8,0.6)';
  ctx.fillRect(0, 0, 384, 216);
  drawText(ctx, 'GAME OVER', 134, 80, '#e03030');
  drawText(ctx, `SCORE:${formatScore(score)}`, 134, 100, '#f0f0f8');
  if (blink(frame)) drawText(ctx, 'PRESS ENTER', 142, 120, '#f0f0f8');
}

// Victory screen: STAGE CLEAR + final score; Enter → TITLE.
export function renderVictory(ctx, frame, score) {
  if (!isDom()) return;
  ctx.fillStyle = 'rgba(0,8,16,0.6)';
  ctx.fillRect(0, 0, 384, 216);
  drawText(ctx, 'STAGE CLEAR', 126, 80, '#00d0e8');
  drawText(ctx, `SCORE:${formatScore(score)}`, 134, 100, '#f0f0f8');
  if (blink(frame)) drawText(ctx, 'PRESS ENTER', 142, 120, '#f0f0f8');
}
