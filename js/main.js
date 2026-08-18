// main.js — bootstrap + game loop.
// Step 2 scaffold: canvas setup, fixed-timestep loop, a test tile and a
// placeholder idle player. Later steps layer on input, level, states, HUD.

import { createFixedTimestep } from './engine.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
ctx.imageSmoothingEnabled = false;

// Simple test world: solid ground strip along the bottom (pixel-space).
const world = {
  solidAt(x, y) {
    return y >= 200; // 16px floor at the bottom of the 216px canvas
  },
};

// Placeholder idle "player" (will become the real state machine in step 4).
const player = { x: 180, y: 184, w: 12, h: 16 };

const fixed = createFixedTimestep(60);

function render() {
  // Background
  ctx.fillStyle = '#001f4d';
  ctx.fillRect(0, 0, 384, 216);
  // Test tile (ground block)
  ctx.fillStyle = '#8090a0';
  ctx.fillRect(0, 200, 384, 16);
  // Placeholder player (idle)
  ctx.fillStyle = '#e03030';
  ctx.fillRect(player.x, player.y, player.w, player.h);
}

function frame(now) {
  fixed.update(now - (frame.last || now), () => {
    // (no game logic in the scaffold yet)
  });
  frame.last = now;
  render();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
