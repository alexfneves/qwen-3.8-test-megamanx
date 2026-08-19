// hitstop.test.js — pure hit-stop counter tests (Node, zero DOM/canvas).
// Run: node --test js/hitstop.test.js
// Covers: initial state, trigger duration, tick countdown, clamping,
// re-trigger refill, reset, and the ~150 ms @ 60 Hz spec.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createHitStop, HITSTOP_FRAMES } from './hitstop.js';

// ---------------------------------------------------------------------------
// Initial state
// ---------------------------------------------------------------------------

test('initially inactive with remaining 0', () => {
  const h = createHitStop();
  assert.equal(h.active, false);
  assert.equal(h.remaining, 0);
});

// ---------------------------------------------------------------------------
// Trigger
// ---------------------------------------------------------------------------

test('trigger sets the full duration', () => {
  const h = createHitStop();
  assert.equal(h.trigger(), HITSTOP_FRAMES);
  assert.equal(h.active, true);
  assert.equal(h.remaining, HITSTOP_FRAMES);
});

test('default duration is ~150 ms at 60 Hz', () => {
  const ms = (HITSTOP_FRAMES * 1000) / 60;
  assert.ok(Math.abs(ms - 150) < 1, `9 frames = ${ms} ms`);
});

// ---------------------------------------------------------------------------
// Tick
// ---------------------------------------------------------------------------

test('tick counts down to inactive', () => {
  const h = createHitStop();
  h.trigger();
  for (let i = 0; i < HITSTOP_FRAMES; i++) h.tick();
  assert.equal(h.active, false);
  assert.equal(h.remaining, 0);
});

test('tick while inactive stays clamped at 0', () => {
  const h = createHitStop();
  for (let i = 0; i < 5; i++) h.tick();
  assert.equal(h.active, false);
  assert.equal(h.remaining, 0);
});

test('remaining decreases by one per tick', () => {
  const h = createHitStop();
  h.trigger();
  assert.equal(h.tick(), HITSTOP_FRAMES - 1);
  assert.equal(h.tick(), HITSTOP_FRAMES - 2);
});

// ---------------------------------------------------------------------------
// Re-trigger + reset
// ---------------------------------------------------------------------------

test('re-triggering during an active freeze refills duration', () => {
  const h = createHitStop();
  h.trigger();
  h.tick();
  h.tick();
  h.trigger();
  assert.equal(h.remaining, HITSTOP_FRAMES);
});

test('reset clears an active freeze', () => {
  const h = createHitStop();
  h.trigger();
  h.reset();
  assert.equal(h.active, false);
  assert.equal(h.remaining, 0);
});
