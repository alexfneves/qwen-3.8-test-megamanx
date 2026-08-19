// hud.test.js — step 9 pure-logic tests (Node, zero DOM/canvas).
// Run: node --test js/hud.test.js
// Covers: score padding, HUD string, high-score persistence math (stub
// storage), checkpoint refill rule, checkpoint enemy reset selection.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  formatScore,
  hudLine,
  loadHighScore,
  saveHighScore,
  updateHighScore,
  refillPower,
  HS_KEY,
  POWER_MAX,
} from './hud.js';
import { Level, CHECKPOINT_X, TILE } from './level.js';
import { createEnemyManager, SPAWN_TABLE } from './enemies.js';

// ---------------------------------------------------------------------------
// Score formatting
// ---------------------------------------------------------------------------

test('formatScore: 6-digit zero pad', () => {
  assert.equal(formatScore(0), '000000');
  assert.equal(formatScore(12450), '012450');
  assert.equal(formatScore(999999), '999999');
  assert.equal(formatScore(1234567), '1234567'); // over 999999 shows in full
});

// ---------------------------------------------------------------------------
// HUD line (lives + stage + zero-padded score)
// ---------------------------------------------------------------------------

test('hudLine: lives, stage, zero-padded score', () => {
  assert.equal(hudLine({ lives: 3, score: 12450 }), 'LIVES:3 STAGE 1-2 SCORE:012450');
  assert.equal(hudLine({ lives: 1, score: 0 }), 'LIVES:1 STAGE 1-2 SCORE:000000');
});

// ---------------------------------------------------------------------------
// High-score persistence (stub storage)
// ---------------------------------------------------------------------------

const stub = (init) => {
  const store = { ...init };
  return {
    store,
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
  };
};

test('loadHighScore: empty / valid / corrupt / negative', () => {
  assert.equal(loadHighScore(), 0, 'no storage at all (node)');
  assert.equal(loadHighScore(stub({})), 0);
  assert.equal(loadHighScore(stub({ [HS_KEY]: '123456' })), 123456);
  assert.equal(loadHighScore(stub({ [HS_KEY]: 'garbage' })), 0);
  assert.equal(loadHighScore(stub({ [HS_KEY]: '-5' })), 0);
});

test('updateHighScore: best-of math (only moves upward)', () => {
  assert.equal(updateHighScore(500000, 123450), 500000);
  assert.equal(updateHighScore(123450, 500000), 500000);
  assert.equal(updateHighScore(0, 0), 0);
  assert.equal(updateHighScore(1000, -10), 1000); // negative run scores ignored
});

test('saveHighScore: writes to storage; no-throw without storage', () => {
  const s = stub({});
  saveHighScore(421000, s);
  assert.equal(s.store[HS_KEY], '421000');
  assert.doesNotThrow(() => saveHighScore(100)); // node: no localStorage
});

// ---------------------------------------------------------------------------
// Checkpoint refill rule (power -> 9)
// ---------------------------------------------------------------------------

test('refillPower: power -> 9; no-op when already full', () => {
  const p = { power: 4, powerMax: 9 };
  assert.equal(refillPower(p), true);
  assert.equal(p.power, 9);
  assert.equal(refillPower(p), false, 'already full');
  assert.equal(p.power, 9);
  assert.equal(POWER_MAX, 9, 'power bar is 9 units');
});

// ---------------------------------------------------------------------------
// Checkpoint enemy reset (manager recreation = SPAWN_TABLE reset)
// ---------------------------------------------------------------------------

// Same capability main.js uses at the checkpoint: recreate the manager
// from SPAWN_TABLE (the manager exposes no in-range reset).
const makeManager = (lv) => createEnemyManager({
  level: lv,
  bullets: { update() {}, bullets: [] },
  particles: { spark() {} },
  onScore: () => {},
});

test('checkpoint reset: manager recreation revives the whole SPAWN_TABLE', () => {
  const lv = new Level();
  let mgr = makeManager(lv);
  const total = SPAWN_TABLE.reduce((n, z) => n + z.entries.length, 0);
  assert.equal(mgr.enemies.length, total, 'spawns every SPAWN_TABLE entry');
  assert.ok(mgr.enemies.every((e) => !e.dead), 'all alive at first');

  // Kill a few across the table...
  mgr.enemies.slice(0, 4).forEach((e) => { e.dead = true; e.hp = 0; });
  assert.ok(mgr.enemies.some((e) => e.dead), 'some dead');

  // ...then the checkpoint recreates the manager:
  mgr = makeManager(lv);
  assert.equal(mgr.enemies.length, total);
  assert.ok(mgr.enemies.every((e) => !e.dead), 'all enemies alive again');
});

test('CHECKPOINT_X: inside zone 2 (cols 188..233), before the arena', () => {
  assert.ok(CHECKPOINT_X >= 188 * TILE, 'past the shaft, inside zone 2');
  assert.ok(CHECKPOINT_X < 234 * TILE, 'before the boss arena');
  assert.equal(CHECKPOINT_X, 3008, '3008 px = col 188');
});
