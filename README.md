# MegaMan X — single-level platformer demo

A scrolling MegaMan X-style 2D platformer in vanilla HTML + ES modules.
No build step, no dependencies, no external assets — every sprite and font
glyph is drawn from a 6-character pixel palette.

## Run

```sh
cd megamanx
python3 -m http.server 8080
# open http://localhost:8080
```

Serve from the repo root (the browser needs `index.html` + `js/`).
A quick `node --test js/core-tests.js` runs the pure-logic suite (no DOM).

## Controls

| Key     | Action                                                    |
| ------- | --------------------------------------------------------- |
| ← / →  | Move (wall-slide when holding into a wall while falling)  |
| ↑       | Jump / wall-jump (variable height — release to cut)       |
| ↓       | Fast-fall / in-air slide; on the ground aims shots down   |
| Z       | Shoot (hold = 6 rounds/s)                                 |
| X       | Dash (airborne, 10 px/frame for 12 frames)                |
| Enter   | Start / restart                                           |
| P       | Pause                                                      |

## The level

4512 × 224 px (282 × 14 tiles of 16 px), three zones plus:

- **The shaft** (~x 2880): a 96 px pit, 64 px deep. A normal jump (63 px)
  cannot escape; hold ← into the wall to wall-slide, press ↑ to wall-jump.
- **The boss arena** (~x 3744, 640 px wide): walk-in arena; the boss is a
  stub for later steps.

## Architecture (contracts)

- `js/engine.js` — event bus (`bus.on/emit`), fixed-timestep loop
  (`createFixedTimestep(60, 50)` = 60 Hz, accumulator clamped at 50 ms),
  `AABB`, `move()` (axis-separated collision with velocity sub-stepping —
  dash = 10 px/frame is split into 3 sub-steps so nothing tunnels a 16 px
  wall), `createBulletPool(8)` (shared pool; oldest-first steal).
  Events: `shoot, dash, jump, land, playerHit, enemyHit, enemyDeath,
  checkpoint, start, pause, unpause, gameOver, victory`.
- `js/physics.js` — pure constants + helpers (`applyGravity`, `jumpCut`,
  `canWallSlide`, `wallSlideVY`, `wallJumpVelocity`, `substepsForVelocity`).
- `js/level.js` — `Level` with `width, height, solidAt(x, y), tileAt(tx, ty)`,
  spawn/camera helpers, tile + parallax background drawing.
- `js/player.js` — state machine (`idle | run | dash | slide | wallslide |
  jump | dead`) with a shoot sub-pose (`shootR/L/U/D`); `update(input, world)`.
- `js/sprites.js` — pixel-string arrays → offscreen canvases; 8 × 8 font.
  All canvas construction is DOM-guarded, so the data validates in Node.
- `js/core-tests.js` — `node --test` suite (25 tests, zero canvas/audio).

## Physics cheat-sheet

| Constant          | Value                          |
| ----------------- | ------------------------------ |
| Timestep          | 60 Hz, accumulator clamp 50 ms |
| Gravity / fast-fall | 0.6 / 1.0 px/f²              |
| Max fall          | 10 px/f (12 fast-fall)         |
| Jump              | vy = -9 → 63 px full, 1.8 px tap |
| Coyote            | 6 frames                       |
| Walk / dash       | 4 px/f / 10 px/f × 12 f        |
| Wall-jump         | vy = -9.4, vx = 8 × 16 f lock  |
| Fire cooldown     | 10 frames (6 rounds/s)         |
| Bullets           | 6 px/f, pool of 8, life 90 f   |
| Power / lives     | 9 units / 3 lives              |

## Extension points (later steps)

- **Enemies / boss**: listen on `enemyHit`, `enemyDeath`, `shoot` (bullets
  already collide with the level via the pool's `solidAt` world).
- **Audio**: `bus.emit` hooks (`start` unlocks AudioContext; `shoot`,
  `playerHit`, `gameOver`, etc.).
- **HUD polish**: `drawHUD()` in `main.js` is already wired to
  `player.lives / power / score`.
- **Level polish**: `buildTilemap()` in `level.js`; `TILE_COLORS` /
  `BACKGROUND_COLS` skins per zone.

## Notes / deviations

- Wall-slide is automatic (airborne + pressing into a wall); ↑ on a wall =
  wall-jump. The plan's "hold ↑ to slide" was interpreted as this standard
  MMX mechanic.
- Arena interior is 640 × 80 px (rows 4–8) rather than the plan's 216 px
  height: the walk-in gap (row 8) and jump-out prevention need the side
  walls at rows 4–7.
- Port 8080 may be taken by the environment's web wrapper; verify on any
  free port (e.g. 8123).
