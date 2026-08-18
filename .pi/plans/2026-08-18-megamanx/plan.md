# Megaman X Demo — Implementation Plan

## Target
A single-level, scrolling 2D platformer at `/tmp/megamanx` in vanilla HTML + JS. No external assets, no build step. Run via `python3 -m http.server`. Served locally because ES modules refuse on `file://`.

## Scope
Player (move, dash, jump, shoot, wall-slide) + 5 enemies + boss at level end. Title / pause / gameover states. Music + SFX via Web Audio. Sprites are pixel-string arrays rendered to canvas.

## Decisions (autonomous — user delegated)

### Canvas
- Logical size **384×216 px** (16:9). CSS upscales ~3× with `image-rendering: pixelated`. No anti-alias; camera snapped to integers; player/enemies snapped.

### Controls (keyboard)
`←/→` move · `↑` up/stand wall-slide · `↓` down/in-air slide (fast fall) · `Z` shoot · `X` dash · `Enter` start/confirm · `P` pause.

**Shooting scheme**: state = `direction ∈ {down, left, right, up}` chosen as:
- grounded: `down` (if `↓`), else `right`/`left` (based on facing)
- jumping/sliding/jumping-up: `up`; grounded while running left/right is always horizontal
Hold `Z` for rapid fire (6 rounds/s); a single pulse between shots. All directions are first-class.

### Enemies
1. **"Slugs"** — walking grunts (16px, walk-in-place, melee + fire).
2. **"Drops"** — flying, drift up-down, drop 1 projectile.
3. **"Snipers"** — fixed turret, charge-up + 1 projectile every 1.5s.
4. **"Tanks"** — walking armored (high HP, no melee, 3 hits).
5. **"Jets"** — flying, horizontal dash-charge, 2 HP.

**Boss: "N-7 N-7"** — large (96×72 px tank-boss). 3 phases:
- **P1 (HP 100-75)**: ground-laser sweep + 2 saw minions.
- **P2 (HP 75-50)**: add homing "slugs" from a tank barrel.
- **P3 (HP <50)**: enrage — orbiting saws + 3-way burst.
Weak-point: chest core (takes normal shots). Death → white flash → victory state.

### HUD (top 32 px, canvas render, pixel-font in sprites)
`1-UP:0000 · LIVES:3 · STAGE 1-2 · SCORE:012450`
+ a **power bar** (9/9) that refills at the boss checkpoint.

### Health / Lives
- **9 power units** (armor) — lose 1 per enemy hit; regen on checkpoint.
- **3 lives**; checkpoint reset power + enemies in range of room; lives decrease on death.
- Score: hit=100, enemy-kill=1000, boss-kill=5000.

### Palette
Base 12 px × 8 palette. Colors: navy (BG/bricks), steel, cyan (accents/red-hero), red (hero/body), black, white. Pixel string chars: `.` = transparent, `K` = black, `N` = navy, `S` = steel, `C` = cyan, `R` = red, `W` = white.

### Audio
**Title screen** requires keypress (`Enter`) to enter AudioContext.
- **Music**: 148 BPM, **C minor**, 16-step bars, 4-track (bass/tri, arp/square, lead/square, drums/noise); sequencer via `next-bar` scheduler `setInterval(25ms)`.
- **SFX**: `shoot` (260 Hz square 0.08s), `dash` (noise burst 0.1s), `jump` (rising square), `hit` (low square), `enemy-death` (rising-noise chirp), `boss-hit` (metallic pinging), `checkpoint` (2 rising notes), `victory` (4-note fanfare). All from a 1-channel gain per SFX (limit 8 active SFX to avoid audio spam).
- Master gain 0.4; music 0.55; SFX 0.7. Volume toggle `M`.

### Level
Single corridor, **~4500 px wide**, themed "Neo-Canyon Industrial": 3 room segments in one corridor (different parallax background palettes + tile skins), vertical shaft mid-point requires **wall-slide** (press `↑` while moving right into the wall, then release `↑` to jump off). Boss arena is a closed 640×216 block.

### Tilemap format
`#` = platform, `|` = side wall, `~` = bottom, `. ` = air. Rows are 16 px. One giant string per level (or JSON); parser → tile array.

### States
`Title` → `Playing` ↔ `Paused` → `Gameover`. `VICTORY`. Escalate to title on death (if lives remain). Level data is a const in one JS file.

### Files (ES modules + 1 HTML)
- `index.html` — canvas 384×216, CSS upscaling, `type=module` → main.js
- `js/main.js` — bootstrap + game loop frame callback
- `js/engine.js` — fixed 60 Hz timestep, input (keyboard), AABB, collision, spawn helpers
- `js/physics.js` — jump velocity, variable jump cut, coyote (6 frames), dash sub-steps, wall-slide rules
- `js/sprites.js` — pixel-string arrays for player (idle/walk/run/dash/slide/shoot/jump), enemies, boss states, tiles, HUD font, particles
- `js/level.js` — tilemap string → grid, collision API, camera, background layers
- `js/enemies.js` — 5 enemy classes (+ projectiles as shared bullet object)
- `js/boss.js` — 3-state boss, state machine
- `js/audio.js` — AudioContext gated, sequencer (music + SFX)
- `js/hud.js` — draw HUD, title/pause/gameover/victory screens
- `js/player.js` — player state machine (grounded / jump / dash / slide / wall-slide / shoot)
- `js/core-tests.js` — pure-logic AABB / dash / state machine tests usable in Node
- `README.md` — how to run

### Testing
Node tests (no DOM): `node --test js/core-tests.ts` (pure AABB, dash sub-step, player state-machine transitions, jump-height checks) with zero canvas/audio. All canvas/audio tests stay manual via `python3 -m http.server` and a human.

## Implementation sequence (worker todos, tagged `megamanx`)

1. **git init** — the first step in the folder. `git init` at `/tmp/megamanx`.
2. **Scaffold** — `index.html` + `js/main.js` + `js/engine.js` stub, render a `canvas` (384×216) with a simple test tile + player idle. Runs at `python3 -m http.server 8080`.
3. **Engine core** — fixed-timestep (1/60 s) accumulator, input handlers, AABB collision, platform snap, dash sub-steps; expose `move()` that integrates velocity. Unit-test dash sub-steps in Node.
4. **Player movement** — idle/running/dashing/sliding/jumping state machine; variable jump (release `↑` cuts vy); wall-slide (press `↑` while airborne; fast-fall with `↓`); camera follows player (lookahead 100 px, lerp 0.1); level loads.
5. **Player combat** — projectile pool (8), shoot in all 4 directions (see shooting scheme), rapid-fire, muzzle flash, hit-flash when player hurt; respawn-from-death in lives; enemies spawn (spawn table per room).
6. **Enemy AI + projectiles** — 5 enemy classes: Walker (patrol + shoot), Dropper (hover + drop), Sniper (turret), Tank (heavy, 3 hits), Jet (dash-charge). Shared Projectile object with directional velocity. Death = particle burst + score.
7. **Boss** — HP 60, 3 phases (see design), spawn table per phase (saw minions, slugs, 3-way burst), core-weakpoint sprite, death → victory screen.
8. **Audio** — audio context gated on Enter; music sequencer (148 BPM, C minor, 4 track pattern); SFX list (see above); `M` toggles master; all SFX gain limited.
9. **HUD / title / states** — top-32 HUD with lives/scores/power bar; title screen (press Enter, high-score blit); `P`-pause overlay; `gameover` (lives=0) → title; `victory` after boss.
10. **Level & polish** — full level layout (3 zone segments + shaft + arena); background layers per zone; particles; hit-stop 150 ms; screen-flash on boss death; final QA pass.

## Premortem + mitigations

1. **Audio autoplay**: browsers block AudioContext before user gesture. Mitigation: `Title` requires `Enter` → `audioContext.resume()` then unlock; on `visibilitychange` resume the context.
2. **Fixed-timestep drift**: `requestAnimationFrame` callback vs game logic accumulator → no drift. Clamp accumulator at 50 ms so tab-switch doesn't cause an 8000px dash.
3. **Pixel snapping**: camera + player position rounded to integers before drawing (pixel art = 1 px shifts visible); CSS `image-rendering: pixelated` at integer scale.
4. **Collision tunneling**: sub-step player velocity if |v| > 1 tile/frame (dash = 10 px/frame, so 3 sub-steps); walls are full-tile.
5. **Boss phases**: finite-state machine with 3 discrete phases (no hidden branches); test phase timings under 100% hit rate.
6. **Wall-slide**: require 2 sub-conditions — pressed toward the wall + airborne; no accidental slip-through by pushing past the wall.
7. **Module load order**: single `main.js` bootstrap; every file runs under `python3 -m http.server` (modules cannot load on `file://`). README points at the local server.
8. **Audio spam**: 8-SFX cap via pool; each SFX is a one-shot gain ramp to zero; sequencer only schedules `setInterval(25ms)` look-ahead 25 ms ahead.
9. **Canvas text**: font rendered to pixel-string on load (8×8 glyphs for 0-9, A-F); no canvas `fillText`.
10. **Level size**: corridor ≤ 4500 px = ~12 screens; boss arena 640×216 fits in one screen (fixed camera).
11. **Input rebind**: only arrows + `Z`/`X` + `Enter`/`P` (keyboard only); document in README.

## Acceptance
Run `python3 -m http.server 8080` in `/tmp/megamanx`, open `http://localhost:8080` → press `Enter` → walk, dash, shoot, slide down a wall, clear enemies, defeat the boss, see the victory screen + score.
