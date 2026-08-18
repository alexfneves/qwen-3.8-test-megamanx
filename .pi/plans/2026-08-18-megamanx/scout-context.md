# Scout Context — Megaman X 2D Platformer (2026-08-18)

## 1. Folder / OS / Node
- `/tmp/megamanx` is **empty** (ls -la: only `.`, `..`).
- OS: `Linux gmktec 7.1.5 #1-NixOS SMP PREEMPT_DYNAMIC Fri Jul 24 14:21 2026 x86_64 GNU/Linux` → **NixOS** (Linux kernel 7.1.5).
- Node: **v24.18.1**. Python: **3.13.14** (at /home/alexfneves/.nix-profile/bin).

## 2. Audio APIs available at runtime (no external files)
Plain HTML/JS page has three audio paths:
1. **Web Audio API** (recommended): `AudioContext` + `OscillatorNode` (square/sawtooth/sine/triangle), `GainNode`, `BiquadFilterNode`, `ConvolverNode`, `AnalyserNode`. **Music**: compose a chiptune sequencer in code — schedule `OscillatorNode` notes (16-bit melody/bass + noise hat via `AudioBufferSourceNode` of a generated white/pink-noise buffer). Pre-render phrases offline with `OfflineAudioContext` or schedule per-bar in a lookahead loop timed off `AudioContext.currentTime`.
2. **HTML5 `<audio>` tag**: only useful for external files/data-URI audio — pointless assetless unless we pre-bake data URIs.
3. **`new Audio()`**: same, needs a source file.
→ Generate **all SFX** procedurally: jump (square pitch sweep up), shoot (short square/saw blip with fast decay), damage (noise burst + down-sweep), enemy-hit, boss hit, dash (noise sweep), music in 2-layer/3-layer chiptune (square lead, triangle bass, or two saws; noise percussion).
Constraints in browser: audio is **gated on user gesture** (AudioContext starts `suspended` until click/keydown handler calls `resume()` — add "Press Enter to start" gate, which is genre-appropriate); sampleRate typically 44.1–48 kHz; avoid Web Workers unless needed; `AudioContext` is shared, keep polyphony modest (≤ ~24 voices).

## 3. Asset-less sprite strategy — RECOMMEND: procedural pixel sprites in canvas
- Confirmed: "code-as-pixel-art" (dakotacsk/code-as-pixelart, aka `code-as-pixel-art` npm) is an **external dependency** (strict TS doc model, CLI, sprite-sheet packing) — **not installed locally**, and adds a build toolchain we'd have to vendor offline.
- **Recommended (ONE approach): in-canvas procedural pixel sprites authored as pixel-map strings/data in JS, drawn via a `pixel sprite` helper onto an offscreen canvas and blitted with `image-rendering: pixelated`.**
  - Walk/dash/jump/slide/shoot + aim poses: per-pose pixel-map frames are hand-authored code — most direct control over X-style frame silhouettes (0-line: 1 frame per pose; 8-frame run).
  - Enemies/boss: same pixel-map approach; boss = shared palette + per-state multi-layer pixel maps, far cheaper and more controllable than a code-gen library with strict TS types + CLI (and it's uninstalled/needs npm install or vendoring).
  - Zero dependencies, zero build step, fits plain HTML+JS requirement.
Rejection in one sentence each:
- Code-pixel-art library: external uninstalled npm package with its own TS/CLI toolchain that violates the plain-HTML/JS + offline + greenfield simplicity of this project.

## 4. Local dev tooling
- **Simplest offline static server: `python3 -m http.server 8080`** (python3 3.13.14 present) — or equally `npx serve` (needs network first-run). Recommend Python http.server (guaranteed local, no network). Build-free: single `index.html` + vanilla JS modules loaded via `<script type="module">`; node v24.18.1 available for a `node server.mjs` alternative if desired.
- Note: ES modules require http context (not `file://`), hence the tiny server; or write one big non-module script if we ever want file:// play.

## 5. Git
- `/tmp/megamanx` is **NOT a git repo** (`git status` → "not a git repository (or any of the parent directories)"). `git init` will be **needed**. (Default remote none; plain local history is fine.)

## 6. Environment limitations for asset gen
- **No downloadable external sprite/audio assets**: runtime page must stay fully local (assume no CDN in the browser). Offline generation only — all sprites must be authored in-code (pixel maps in JS) and all sound synthesized (Web Audio). No `image-rendering` risk; no GPU requirement (2D canvas is enough; keep pixel-perfect: use `pixelated` CSS + integer scales).
- Network egress exists on this machine right now, but per constraints we do not rely on downloads for assets/audio at runtime.
- No headless-browser or testing harness detected — dev validation via browser; node can run pure-logic tests if we separate game core in JS modules.
