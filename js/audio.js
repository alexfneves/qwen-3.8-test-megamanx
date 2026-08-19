// audio.js — all sound is Web-Audio synthesized (zero audio files, zero build).
//
// Gate (plan premortem #1): the AudioContext is only CREATED on the first
// user gesture — Enter on the title emits 'start' on the bus and main.js
// calls audio.init() there. The context is also resumed/suspended on
// visibilitychange so a tab-switch never leaves audio locked or burst-stuffed.
//
// Scheduler (plan premortem #8): setInterval(25 ms) tick; every note is
// placed on the AudioContext clock via osc.start(t)/stop(t), looking ahead
// one full 16th step (~101 ms @ 148 BPM) so nothing is ever scheduled late.
// SFX are one-shot gain ramps to zero, capped at 8 simultaneous voices.
//
// Node-safe: importable with zero AudioContext (node --test). All Web Audio
// access is guarded; pure helpers (noteFreq, musicStepNotes) are exported
// for unit tests.

const BPM = 148;
const STEPS_PER_BAR = 16; // 16th-note grid
const BARS = 4; // 4-bar loop
export const STEP_S = 60 / BPM / 4; // seconds per 16th step
export const LOOKAHEAD_S = Math.max(0.025, STEP_S); // schedule ≥1 step ahead
const TICK_MS = 25;

// Gains per plan: master 0.4, music 0.55, SFX 0.7.
const GAIN = { master: 0.4, music: 0.55, sfx: 0.7 };
const SFX_CAP = 8; // max simultaneous SFX voices

// ---------------------------------------------------------------------------
// Pure helpers (no AudioContext — unit-testable in Node)
// ---------------------------------------------------------------------------

/** MIDI note number → frequency (A4 = 69 = 440 Hz). */
export function noteFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

// 4-bar C-minor loop: i / VII / bIII / bVII  (Cm · Ab · Eb · Bb)
// MIDI numbers; null = rest.
const BASS = [ // triangle, 8ths (steps 0,2,…,14): root pumping, 5th on beat 4
  [36, 36, 36, 36, 36, 36, 28, 36], // Cm:  C2 …, G1
  [32, 32, 32, 32, 32, 32, 27, 32], // Ab:  Ab1 …, Eb1
  [39, 39, 39, 39, 39, 39, 36, 39], // Eb:  Eb2 …, C2
  [34, 34, 34, 34, 34, 34, 43, 34], // Bb:  Bb1 …, G2
];
const ARP = [ // square, 16ths cycling [root, m3, 5th, m3]
  [60, 63, 67, 63], // C4 Eb4 G4
  [56, 60, 63, 60], // Ab3 C4 Eb4
  [63, 67, 71, 67], // Eb4 G4 Bb4
  [59, 62, 65, 62], // Bb3 D4 F4
];
const LEAD = [ // square, 8ths: 4-note figure per bar, repeated
  [75, 72, 75, 70, 75, 72, 75, 70], // Eb5 C5 Eb5 Bb4
  [80, 77, 80, 75, 80, 77, 80, 75], // Ab5 F5 Ab5 Eb5
  [75, 71, 75, 67, 75, 71, 75, 67], // Eb5 B4  Eb5 G4
  [70, 65, 70, 62, 70, 65, 70, 62], // Bb4 F4  Bb4 D4
];
const DRUMS = {
  hat: 16, // closed hat on every 16th
  kick: [0, 4, 8, 12, 14], // quarters + anticipation (stage only)
  snare: [4, 12], // beats 2 & 4 (stage only)
};

const TRACK_VOL = { bass: 0.5, arp: 0.22, lead: 0.32, hat: 0.12, kick: 0.42, snare: 0.3 };

/**
 * Pure: the notes the sequencer should fire for one 16th step.
 * step: 0..63 across the 4-bar loop. Returns [{ track, midi?, drum?, durSteps }].
 * durSteps is in 16th units (fractional ok).
 */
export function musicStepNotes(state, step) {
  const bar = Math.floor(step / STEPS_PER_BAR) % BARS;
  const s = step % STEPS_PER_BAR;
  const ev = [];
  if (s % 2 === 0) ev.push({ track: 'bass', midi: BASS[bar][s / 2], dur: 1.4 });
  ev.push({ track: 'arp', midi: ARP[bar][s % 4], dur: 0.8 });
  if (s % 2 === 0) ev.push({ track: 'lead', midi: LEAD[bar][s / 2], dur: 1.8 });
  ev.push({ track: 'hat', drum: true, dur: 0.35 });
  if (state === 'stage') {
    if (DRUMS.kick.includes(s)) ev.push({ track: 'kick', drum: true, dur: 0.9 });
    if (DRUMS.snare.includes(s)) ev.push({ track: 'snare', drum: true, dur: 1.1 });
  }
  return ev;
}

// ---------------------------------------------------------------------------
// Module state
// ---------------------------------------------------------------------------

const audio = {
  ctx: null, // AudioContext (created on first init)
  master: null,
  musicGain: null,
  sfxGain: null,
  muted: false,
  failed: false, // true if WebAudio is unavailable (all calls no-op)
};

let activeSfx = 0; // voices in flight (cap 8)
let noiseBuf = null; // shared white-noise buffer

const music = {
  state: null, // 'title' | 'stage' | null (null = stopped)
  timer: null, // setInterval id
  step: 0, // 0..63
  nextTime: 0, // context-clock time of the next unscheduled step
  live: new Set(), // scheduled-but-not-finished sources (stopped on change)
};

// ---------------------------------------------------------------------------
// Context + gain chain
// ---------------------------------------------------------------------------

/** Gate: create/resume the AudioContext. Must be called from a user gesture
 *  ('start' event = Enter on the title). Safe to call repeatedly. */
export function init() {
  if (audio.ctx) {
    audio.ctx.resume().catch(() => {});
    return;
  }
  if (typeof window === 'undefined') return; // Node
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) {
    audio.failed = true;
    return;
  }
  try {
    const ctx = new AC();
    const master = ctx.createGain();
    master.gain.value = audio.muted ? 0 : GAIN.master;
    master.connect(ctx.destination);
    const musicGain = ctx.createGain();
    musicGain.gain.value = GAIN.music;
    musicGain.connect(master);
    const sfxGain = ctx.createGain();
    sfxGain.gain.value = GAIN.sfx;
    sfxGain.connect(master);
    Object.assign(audio, { ctx, master, musicGain, sfxGain });
    if (music.state) restartScheduler(); // context created mid-game
  } catch {
    audio.failed = true;
  }
}

// ---------------------------------------------------------------------------
// Voice builders (one-shot, gain ramps to zero)
// ---------------------------------------------------------------------------

function reg(src) {
  music.live.add(src);
  const kill = () => music.live.delete(src);
  src.onended = kill;
  // Belt & braces: also forget it slightly after stop time.
  setTimeout(kill, 2000);
}

function tone(t, freq, dur, type, dest, vol, glideTo) {
  const ctx = audio.ctx;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (glideTo) o.frequency.linearRampToValueAtTime(glideTo, t + dur * 0.85);
  g.gain.setValueAtTime(vol, t);
  g.gain.linearRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(dest);
  o.start(t);
  o.stop(t + dur + 0.02);
  reg(o);
}

function noiseHit(t, dur, dest, vol, { filter = 'highpass', f0 = 1000, f1 = null, q = 0.9 } = {}) {
  const ctx = audio.ctx;
  if (!noiseBuf) {
    const len = Math.max(1, Math.floor(ctx.sampleRate * 0.5));
    noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const ch = noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
  }
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  src.loop = true;
  const f = ctx.createBiquadFilter();
  f.type = filter;
  f.Q.value = q;
  f.frequency.setValueAtTime(f0, t);
  if (f1) f.frequency.linearRampToValueAtTime(f1, t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.linearRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(dest);
  src.start(t);
  src.stop(t + dur + 0.02);
  reg(src);
}

function kick(t) {
  const ctx = audio.ctx;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = 'sine';
  o.frequency.setValueAtTime(150, t);
  o.frequency.exponentialRampToValueAtTime(45, t + 0.08);
  g.gain.setValueAtTime(TRACK_VOL.kick, t);
  g.gain.linearRampToValueAtTime(0.0001, t + 0.11);
  o.connect(g).connect(audio.musicGain);
  o.start(t);
  o.stop(t + 0.13);
  reg(o);
}

// ---------------------------------------------------------------------------
// SFX (plan list + small fills for the remaining bus events)
// ---------------------------------------------------------------------------

export const SFX_DEFS = {
  // 260 Hz square, 0.08 s
  shoot: { dur: 0.08, at(t) { tone(t, 260, 0.08, 'square', audio.sfxGain, 0.8); } },
  // noise burst, 0.1 s
  dash: { dur: 0.1, at(t) { noiseHit(t, 0.1, audio.sfxGain, 0.6, { filter: 'bandpass', f0: 900, f1: 2400, q: 0.7 }); } },
  // rising square
  jump: { dur: 0.16, at(t) { tone(t, 330, 0.16, 'square', audio.sfxGain, 0.55, 700); } },
  // landing thud (bus 'land')
  land: { dur: 0.05, at(t) { noiseHit(t, 0.05, audio.sfxGain, 0.3, { filter: 'lowpass', f0: 300 }); } },
  // low square (player hurt)
  hit: { dur: 0.18, at(t) { tone(t, 110, 0.18, 'square', audio.sfxGain, 0.75, 55); } },
  // mid blip (enemy hurt)
  'enemy-hit': { dur: 0.1, at(t) { tone(t, 320, 0.1, 'square', audio.sfxGain, 0.5, 210); } },
  // rising-noise chirp
  'enemy-death': { dur: 0.22, at(t) { noiseHit(t, 0.22, audio.sfxGain, 0.6, { filter: 'bandpass', f0: 300, f1: 2200, q: 1.6 }); } },
  // metallic pinging (boss; used later)
  'boss-hit': {
    dur: 0.35,
    at(t) {
      const g = audio.sfxGain;
      tone(t, 1175, 0.3, 'square', g, 0.32); // F#6
      tone(t, 1777, 0.35, 'square', g, 0.22); // inharmonic 5th-ish ping
      tone(t + 0.02, 2637, 0.16, 'triangle', g, 0.18); // bright partial
    },
  },
  // 2 rising notes
  checkpoint: {
    dur: 0.28,
    at(t) {
      tone(t, 659, 0.09, 'square', audio.sfxGain, 0.5); // E5
      tone(t + 0.1, 987, 0.14, 'square', audio.sfxGain, 0.5); // B5
    },
  },
  // 4-note fanfare
  victory: {
    dur: 0.9,
    at(t) {
      const g = audio.sfxGain;
      tone(t, 784, 0.16, 'square', g, 0.55); // G5
      tone(t + 0.18, 987, 0.16, 'square', g, 0.55); // B5
      tone(t + 0.36, 784, 0.16, 'square', g, 0.55); // G5
      tone(t + 0.54, 1568, 0.34, 'square', g, 0.6); // G6 (held)
    },
  },
  // descending sting (game over)
  gameover: {
    dur: 0.8,
    at(t) {
      const g = audio.sfxGain;
      tone(t, 392, 0.16, 'square', g, 0.5); // G4
      tone(t + 0.18, 311, 0.16, 'square', g, 0.5); // Eb4
      tone(t + 0.36, 262, 0.32, 'square', g, 0.55, 196); // C4 falling
    },
  },
};

/** Play a one-shot SFX by name. No-op without a running context;
 *  drops the sound when the 8-voice cap is reached (plan premortem #8). */
export function sfx(name) {
  if (!audio.ctx || audio.ctx.state !== 'running') return;
  const def = SFX_DEFS[name];
  if (!def) return;
  if (activeSfx >= SFX_CAP) return;
  activeSfx++;
  def.at(audio.ctx.currentTime + 0.001);
  setTimeout(() => {
    if (--activeSfx < 0) activeSfx = 0;
  }, (def.dur + 0.06) * 1000);
}

// ---------------------------------------------------------------------------
// Music sequencer
// ---------------------------------------------------------------------------

function scheduleStep(step, t) {
  for (const ev of musicStepNotes(music.state, step)) {
    const dur = ev.dur * STEP_S;
    const dest = audio.musicGain;
    const vol = TRACK_VOL[ev.track] || 0.3;
    switch (ev.track) {
      case 'bass':
        tone(t, noteFreq(ev.midi), dur, 'triangle', dest, vol);
        break;
      case 'arp':
        tone(t, noteFreq(ev.midi), dur, 'square', dest, vol);
        break;
      case 'lead':
        tone(t, noteFreq(ev.midi), dur, 'square', dest, vol);
        break;
      case 'hat':
        noiseHit(t, dur * 0.7, dest, vol, { filter: 'highpass', f0: 8500 });
        break;
      case 'snare':
        noiseHit(t, dur, dest, vol, { filter: 'highpass', f0: 1800 });
        break;
      case 'kick':
        kick(t);
        break;
    }
  }
}

/** setInterval(25 ms) tick: place every step due before `now + LOOKAHEAD`
 *  on the context clock (Chris-Wilson-style lookahead scheduler). */
function tick() {
  const ctx = audio.ctx;
  if (!music.state || !ctx) return;
  if (ctx.state !== 'running') {
    music.nextTime = 0; // resync after resume; no burst
    return;
  }
  if (!music.nextTime) music.nextTime = ctx.currentTime + 0.05;
  while (music.nextTime < ctx.currentTime + LOOKAHEAD_S) {
    scheduleStep(music.step, Math.max(music.nextTime, ctx.currentTime + 0.001));
    music.nextTime += STEP_S;
    music.step = (music.step + 1) % (STEPS_PER_BAR * BARS);
  }
}

function restartScheduler() {
  if (music.timer) clearInterval(music.timer);
  music.timer = setInterval(tick, TICK_MS);
}

function killLive() {
  const t = audio.ctx ? audio.ctx.currentTime : 0;
  for (const src of music.live) {
    try {
      src.stop(Math.max(0, t + 0.02));
    } catch {
      /* already stopped */
    }
  }
  music.live.clear();
}

/** Switch the music state: 'title', 'stage', or null to stop.
 *  Title = bass + arp + hat (calm); stage = full 4-track pattern. */
export function setMusic(state) {
  state = state && (state === 'title' || state === 'stage') ? state : null;
  if (state === music.state) return;
  music.state = state;
  if (!audio.ctx) return; // pre-gate: state is remembered, applied at init()
  if (state) {
    music.step = 0;
    music.nextTime = 0;
    restartScheduler();
  } else {
    if (music.timer) clearInterval(music.timer);
    music.timer = null;
    killLive();
  }
}

/** Tab hidden → suspend; visible → resume + restart the scheduler. */
export function onVisibility() {
  if (!audio.ctx || typeof document === 'undefined') return;
  if (document.visibilityState === 'visible') {
    audio.ctx.resume().catch(() => {});
    if (music.state && !music.timer) restartScheduler();
  } else {
    audio.ctx.suspend();
    if (music.timer) clearInterval(music.timer);
    music.timer = null;
  }
}

/** M toggles the master gain (0.4 ↔ 0) with a short ramp. */
export function toggleMute() {
  if (!audio.ctx) return;
  audio.muted = !audio.muted;
  const t = audio.ctx.currentTime;
  audio.master.gain.cancelScheduledValues(t);
  audio.master.gain.setValueAtTime(audio.master.gain.value, t);
  audio.master.gain.linearRampToValueAtTime(audio.muted ? 0 : GAIN.master, t + 0.04);
}

// Public API (default export): { init, sfx, setMusic, toggleMute, onVisibility, ... }
const defaultExport = {
  get ctx() { return audio.ctx; },
  get muted() { return audio.muted; },
  get failed() { return audio.failed; },
  init,
  sfx,
  setMusic,
  toggleMute,
  onVisibility,
};

export const sfxNames = Object.keys(SFX_DEFS);

export default defaultExport;
