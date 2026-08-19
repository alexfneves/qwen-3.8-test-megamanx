// audio-tests.js — pure-logic tests for the audio module (Node, zero AudioContext).
// Run: node --test js/audio-tests.js
//
// These tests import js/audio.js in Node to prove it is importable with no
// WebAudio/DOM at import time, and unit-test the pure math (note mapping,
// 148 BPM step math, per-step note selection, SFX roster, no-op gating).

import { test } from 'node:test';
import assert from 'node:assert/strict';

import audio, {
  noteFreq,
  STEP_S,
  LOOKAHEAD_S,
  musicStepNotes,
  sfxNames,
  SFX_DEFS,
  init,
  sfx,
  setMusic,
  onVisibility,
  toggleMute,
} from './audio.js';

// ---------------------------------------------------------------------------
// Node import safety
// ---------------------------------------------------------------------------

test('audio.js imports in Node with zero AudioContext (ctx is null, nothing throws)', () => {
  assert.equal(audio.ctx, null);
  assert.equal(typeof audio.init, 'function');
  assert.equal(typeof audio.sfx, 'function');
  assert.equal(typeof audio.setMusic, 'function');
  assert.equal(typeof audio.toggleMute, 'function');
  assert.equal(typeof audio.onVisibility, 'function');
});

test('audio API calls are safe no-ops in Node (no gesture, no context)', () => {
  assert.doesNotThrow(() => init());
  assert.doesNotThrow(() => sfx('shoot'));
  assert.doesNotThrow(() => setMusic('stage'));
  assert.doesNotThrow(() => setMusic(null));
  assert.doesNotThrow(() => toggleMute());
  assert.doesNotThrow(() => onVisibility());
  // No context was ever created in Node.
  assert.equal(audio.ctx, null);
});

// ---------------------------------------------------------------------------
// Note frequency mapping (pure math)
// ---------------------------------------------------------------------------

test('noteFreq: A4 = 440 Hz exactly', () => {
  assert.equal(noteFreq(69), 440);
});

test('noteFreq: middle C ≈ 261.63 Hz', () => {
  assert.ok(Math.abs(noteFreq(60) - 261.6256) < 0.01, `C4=${noteFreq(60)}`);
});

test('noteFreq: one octave up doubles the frequency', () => {
  assert.ok(Math.abs(noteFreq(84) - 2 * noteFreq(72)) < 1e-9);
});

// ---------------------------------------------------------------------------
// Scheduler math (148 BPM, 16th-note steps)
// ---------------------------------------------------------------------------

test('STEP_S: 16th at 148 BPM ≈ 101.35 ms', () => {
  assert.ok(Math.abs(STEP_S - 60 / 148 / 4) < 1e-12);
  assert.ok(STEP_S > 0.1 && STEP_S < 0.11);
});

test('LOOKAHEAD_S: scheduler looks ahead at least one full step (never late)', () => {
  assert.ok(LOOKAHEAD_S >= STEP_S);
  assert.ok(LOOKAHEAD_S >= 0.025);
});

// ---------------------------------------------------------------------------
// Per-step note selection (pure pattern lookup)
// ---------------------------------------------------------------------------

test('musicStepNotes: stage step 0 fires bass+arp+lead+hat+kick (no snare)', () => {
  const evs = musicStepNotes('stage', 0);
  const tracks = evs.map((e) => e.track);
  assert.ok(tracks.includes('bass'));
  assert.ok(tracks.includes('arp'));
  assert.ok(tracks.includes('lead'));
  assert.ok(tracks.includes('hat'));
  assert.ok(tracks.includes('kick'));
  assert.ok(!tracks.includes('snare'));
  // Cm bar: bass C2, arp C4, lead Eb5
  assert.equal(evs.find((e) => e.track === 'bass').midi, 36);
  assert.equal(evs.find((e) => e.track === 'arp').midi, 60);
  assert.equal(evs.find((e) => e.track === 'lead').midi, 75);
});

test('musicStepNotes: snare on beats 2 & 4 (steps 4 and 12), stage only', () => {
  assert.ok(musicStepNotes('stage', 4).some((e) => e.track === 'snare'));
  assert.ok(musicStepNotes('stage', 12).some((e) => e.track === 'snare'));
  assert.ok(!musicStepNotes('stage', 2).some((e) => e.track === 'snare'));
  assert.ok(!musicStepNotes('title', 4).some((e) => e.track === 'snare'));
  assert.ok(!musicStepNotes('title', 12).some((e) => e.track === 'snare'));
});

test('musicStepNotes: title has no kick (calm: bass + arp + hat only)', () => {
  const evs = musicStepNotes('title', 0);
  const tracks = evs.map((e) => e.track);
  assert.ok(!tracks.includes('kick'));
  assert.ok(!tracks.includes('snare'));
  assert.ok(tracks.includes('hat'));
});

test('musicStepNotes: bass/lead are 8ths (even steps only), arp/hat are 16ths', () => {
  for (const step of [1, 3, 5, 7]) {
    const evs = musicStepNotes('stage', step);
    assert.ok(!evs.some((e) => e.track === 'bass'));
    assert.ok(!evs.some((e) => e.track === 'lead'));
    assert.ok(evs.some((e) => e.track === 'arp'));
    assert.ok(evs.some((e) => e.track === 'hat'));
  }
});

test('musicStepNotes: 4-bar loop — bar index follows step // 16 and wraps at 64', () => {
  // Bar 3 (Bb) root: bass Bb1 = 34; bar 0 (Cm) root: C2 = 36
  assert.equal(musicStepNotes('stage', 48).find((e) => e.track === 'bass').midi, 34);
  assert.equal(musicStepNotes('stage', 0).find((e) => e.track === 'bass').midi, 36);
  // Step 63 is the last step of bar 3
  assert.ok(musicStepNotes('stage', 63).some((e) => e.track === 'hat'));
  // Same shape on every even step within a bar (deterministic loop)
  assert.deepEqual(
    musicStepNotes('stage', 16).map((e) => e.track).sort(),
    musicStepNotes('stage', 0).map((e) => e.track).sort()
  );
});

// ---------------------------------------------------------------------------
// SFX roster (plan list)
// ---------------------------------------------------------------------------

test('SFX roster covers the plan list (8 plan SFX + fills for the bus)', () => {
  for (const name of [
    'shoot',
    'dash',
    'jump',
    'hit',
    'enemy-death',
    'boss-hit',
    'checkpoint',
    'victory',
  ]) {
    assert.ok(sfxNames.includes(name), `missing SFX: ${name}`);
  }
  // Every bus event that expects a sound has a name (except state events).
  for (const name of ['land', 'enemy-hit', 'gameover']) {
    assert.ok(sfxNames.includes(name), `missing SFX: ${name}`);
  }
});

test('every SFX is a one-shot with a positive duration (gain ramps to zero)', () => {
  for (const name of sfxNames) {
    const def = SFX_DEFS[name];
    assert.ok(def.dur > 0, `${name} has a duration`);
    assert.equal(typeof def.at, 'function');
  }
});
