# MegaMan X — single-level platformer demo

A scrolling MegaMan X-style 2D platformer in vanilla HTML + ES modules.
No build step, no dependencies, no external assets — every sprite and font
glyph is drawn from a 6-character pixel palette.

## Run

```sh
cd megamanx
python3 -m http.server 8123        # any FREE port — 8080 is owned by the env
# open http://localhost:8123, press Enter to start
```

Serve from the repo root (the browser needs `index.html` + `js/`). Port
8080 is taken by the environment's web wrapper; pick a free port (e.g.
8123). `node --test js/` runs the full pure-logic suite (no DOM).

## Controls

| Key     | Action                                                    |
| ------- | --------------------------------------------------------- |
| ← / →  | Move (wall-slide when holding into a wall while falling)  |
| ↑       | Jump / wall-jump (variable height — release to cut)       |
| ↓       | Fast-fall / in-air slide                                  |
| Z       | Shoot sideways only (hold = 6 rounds/s)                   |
| X       | Dash (grounded, 5 px/frame for 1 s, 0.5 s cooldown)        |
| Enter   | Start / restart (title, gameover, victory)                |
| P       | Pause / unpause                                           |
| M       | Mute audio                                                |

## The level

4512 × 224 px (282 × 14 tiles of 16 px), three zones plus:

- **Zone A** (cols 0..96) — industrial start.
- **Zone B** (cols 97..179) — mid canyon.
- **The shaft** (~x 2880): a 96 px pit, 64 px deep. A normal jump (58 px)
  cannot escape; hold ← into the wall to wall-slide, press ↑ to wall-jump.
- **Zone C** (cols 188..233) — pre-arena runway; **mid-level checkpoint**
  at its start (x = 3008): power refill to 9 + enemy table reset.
- **The boss arena** (~x 3744, 640 px wide): walk-in arena with a raised
  ceiling and two fight platforms (row 6, near each side wall) so Megaman
  can hop over the boss; second checkpoint; boss N-7 N-7 fights on a
  fixed camera. The boss takes damage over his full body (no weak-point
  core), and touching him hurts.

### Zone backgrounds (step 10) — theme "Neo-Canyon Industrial"

Each zone renders a distinct procedural parallax background (2–3 layers,
offset by camera × layer factor, deterministic pixel patterns) plus a
per-zone tile skin (base + edge colors + accent micro-pattern). Tile skins
switch at the exact zone column, so a 384 px screen spanning two zones
shows both skins:

| Zone        | Parallax layers (far → near)                 | Tile skin               |
| ----------- | -------------------------------------------- | ----------------------- |
| A           | rock silhouettes + pipe/skyline              | steel plates + rivets   |
| B           | taller rock strata + hanging cables/pipes    | stone bricks            |
| C           | dark strata + girders/tank silhouettes       | hazard chevrons         |
| Arena       | dark strata + tanks + near girder lattice    | riveted armor plates    |

## Hit-stop (step 10)

A ~150 ms (9 frames @ 60 Hz) freeze of world updates — player, enemies,
boss, particles, and camera all stop; rendering continues. Triggered on
enemy death, player hit, and boss death (bus events → `hitstop.js` pure
counter in `main.js`). The counter resets on a new run and on returning to
the title. `js/hitstop.test.js` covers the counter math in Node.

## Checkpoints & game states

- **Checkpoints**: mid-level (start of zone C — power refill + enemy
  reset) and boss arena entry (boss spawn + SFX). Both emit a sparkle.
- **States**: `TITLE` → `PLAYING` ↔ `PAUSED` → `GAMEOVER` / `VICTORY`
  (Enter returns to title). Title shows a scrolling background + high
  score; gameover/victory show the final score and commit the high score
  (localStorage). Boss death runs a white full-screen flash, then victory.

## Architecture (file map)

- `index.html` — canvas 384 × 216 page.
- `js/main.js` — bootstrap + state machine (title/playing/paused/gameover/
  victory), bus → audio/hit-stop wiring, camera, render.
- `js/engine.js` — event bus (`bus.on/emit`), fixed-timestep loop
  (`createFixedTimestep(60, 50)` = 60 Hz, accumulator clamped at 50 ms),
  `AABB`, `move()` (axis-separated collision with velocity sub-stepping —
  dash = 5 px/frame is split into 2 sub-steps so nothing tunnels a 16 px
  wall), `createBulletPool(8)` (shared pool; oldest-first steal).
  Events: `shoot, dash, jump, land, playerHit, enemyHit, enemyDeath,
  bossHit, bossDeath, checkpoint, start, pause, unpause, gameOver,
  victory`.
- `js/physics.js` — pure constants + helpers (`applyGravity`, `jumpCut`,
  `canWallSlide`, `wallSlideVY`, `wallJumpVelocity`, `substepsForVelocity`).
- `js/level.js` — `Level` with `width, height, solidAt(x, y),
  tileAt(tx, ty)`, spawn/camera helpers, zone detection, per-zone tile
  skins + 2–3-layer parallax backgrounds (`ZONE_BG` patterns).
- `js/player.js` — state machine (`idle | run | dash | slide | wallslide |
  jump | dead`) with a sideways-only shoot sub-pose (`shootR` art, flipped
  for left-facing shots); `update(input, world)`.
- `js/enemies.js` — enemy manager (spawn table, per-type AI, scoring,
  particle hooks).
- `js/boss.js` — N-7 N-7 three-phase FSM (sweep shots → homing slugs →
  orbiting saws + 3-way burst), full-body damage + contact damage,
  death flash → victory.
- `js/particles.js` — deterministic particle system: `burst`, `spark`,
  `deathBurst` (rich enemy-death), `sparkle` (checkpoint), `trail` (dash);
  per-particle gravity multiplier (`g = 0` for the trail).
- `js/hitstop.js` — pure hit-stop frame counter (node-testable).
- `js/sprites.js` — pixel-string arrays → offscreen canvases; 8 × 8 font.
  All canvas construction is DOM-guarded, so the data validates in Node.
- `js/audio.js` — WebAudio: stage/title music + SFX, M = mute, visibility
  gating; context unlocked on title Enter.
- `js/hud.js` — score/lives/power HUD, title/pause/gameover/victory
  screens, high-score persistence (localStorage, guarded), checkpoint
  power-refill rule.
- Tests (Node, zero DOM): `js/core-tests.js` (27 tests: engine/physics/
  level/player), `js/audio-tests.js`, `js/enemies.test.js`, `js/boss.test.js`,
  `js/hud.test.js`, `js/hitstop.test.js` (hit-stop counter).

## Physics cheat-sheet

| Constant          | Value                          |
| ----------------- | ------------------------------ |
| Timestep          | 60 Hz, accumulator clamp 50 ms |
| Gravity / fast-fall | 0.42 / 0.72 px/f²            |
| Max fall          | 10 px/f (12 fast-fall)         |
| Jump              | vy = -7.2 → 58 px full, ~2.3 px tap |
| Coyote            | 6 frames                       |
| Walk / dash       | 2.0 px/f / 5 px/f × 60 f (cd 30 f) |
| Wall-jump         | vy = -7.5, vx = 7 × 16 f lock  |
| Fire cooldown     | 10 frames (6 rounds/s)         |
| Bullets           | 6 px/f, pool of 8, life 90 f   |
| Power / lives     | 9 units / 3 lives              |
| Hit-stop          | 9 frames (~150 ms) @ 60 Hz     |

## Notes / deviations

- Wall-slide is automatic (airborne + pressing into a wall); ↑ on a wall =
  wall-jump. The plan's "hold ↑ to slide" was interpreted as this standard
  MMX mechanic.
- Arena interior is 640 × 80 px (rows 4–8) rather than the plan's 216 px
  height: the walk-in gap (row 8) and jump-out prevention need the side
  walls at rows 4–7.
- Port 8080 is owned by the environment's web wrapper; serve on a free
  port (e.g. 8123).
