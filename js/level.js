// level.js — level data (tilemap string), parser, solid queries, camera, background.
// Pure module: importable in Node. Canvas drawing helpers are guarded.
//
// Tile chars: '#' platform · '|' side wall · '~' bottom · '.' air
// One tile = 16 px. Level grid: 282 cols × 14 rows = 4512 × 224 px.
// The canvas shows 384 × 216; the level is 8 px taller than the screen
// (cameraY = 8 fixes the vertical view).
//
// Layout (cols):
//   zone A    0..96     industrial start (floor row 9 = y144)
//   zone B   97..179    mid canyon (floor row 9)
//   shaft 180..187      64px-deep pit: left wall col 180 (floor-level, slide on it),
//                       pit cols 181..186, exit floor col 187. Escape requires a
//                       wall-jump (hold ← into wall, press ↑) — a normal jump (63px)
//                       cannot clear the 64px depth.
//   zone C 188..233     pre-arena runway (floor row 9)
//   arena 234..273      boss arena, 640 px wide (40 cols), interior rows 4..8
//                       (80 px tall). Ceiling row 3, side walls cols 233/274 rows 4..7
//                       — walk-in gap at row 8 (24 px), jump-out blocked.
//   tail   274..281     solid cap past the arena

export const TILE = 16;
export const ROWS = 14;
export const COLS = 282;
export const LEVEL_WIDTH = COLS * TILE; // 4512
export const LEVEL_HEIGHT = ROWS * TILE; // 224
export const CAMERA_Y = 8;

export const SHAFT_PIT_COLS = [180, 186]; // wall col .. last pit col
export const ARENA_START_COL = 234;
export const ARENA_COLS = 40; // 640 px
export const ARENA_END_COL = ARENA_START_COL + ARENA_COLS - 1; // 273
// Step 9 (HUD/states): mid-level checkpoint = start of zone C (col 188),
// just past the shaft. Crossing it refills the player's power to 9,
// recreates the enemy manager (resets the SPAWN_TABLE) and emits
// 'checkpoint'. The boss arena entry is the second checkpoint.
export const CHECKPOINT_X = 188 * TILE; // 3008 px

function buildTilemap() {
  const rows = Array.from({ length: ROWS }, () => new Array(COLS).fill('.'));
  const set = (r, c, ch) => {
    if (r >= 0 && r < ROWS && c >= 0 && c < COLS) rows[r][c] = ch;
  };
  const rect = (r0, c0, r1, c1, ch) => {
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) set(r, c, ch);
  };

  // Corridor floor: rows 9..13 solid everywhere, except the shaft pit.
  for (let c = 0; c < COLS; c++) {
    if (c >= SHAFT_PIT_COLS[0] && c <= SHAFT_PIT_COLS[1]) continue;
    for (let r = 9; r <= 13; r++) set(r, c, '#');
  }

  // Shaft: pit cols 181..186 rows 9..12 open; pit floor row 13;
  // left wall col 180 rows 9..13 ('|' = side wall, floor-level).
  for (let c = SHAFT_PIT_COLS[0] + 1; c <= SHAFT_PIT_COLS[1]; c++) {
    for (let r = 9; r <= 12; r++) set(r, c, '.');
    set(13, c, '#');
  }
  for (let r = 9; r <= 13; r++) set(r, SHAFT_PIT_COLS[0], '|');

  // Zone A platforms (stand-on rows)
  rect(7, 30, 7, 42, '#');   // raised
  rect(11, 60, 11, 72, '#'); // low step
  rect(5, 78, 5, 88, '#');   // high

  // Zone B platforms
  rect(7, 105, 7, 118, '#');
  rect(11, 130, 11, 142, '#');
  rect(6, 150, 6, 162, '#');

  // Zone C platforms
  rect(7, 196, 7, 208, '#');
  rect(11, 216, 11, 228, '#');
  rect(6, 222, 6, 230, '#');

  // Arena (cols 234..273): boss arena, 640 px wide.
  // Interior rows 4..8 (80 px tall): full jump fits (apex head = 65, ceiling bottom = 64).
  // Ceiling row 3; side walls cols 233/274 rows 4..7 → walk-in gap at row 8
  // (y 120..144, 24 px: player body is 128..144 → passes, can't jump out).
  for (let c = ARENA_START_COL; c <= ARENA_END_COL; c++) {
    for (let r = 3; r <= 3; r++) set(r, c, '#'); // ceiling
    for (let r = 9; r <= 13; r++) set(r, c, '#'); // floor
  }
  for (let r = 4; r <= 7; r++) {
    set(r, ARENA_START_COL - 1, '|');
    set(r, ARENA_END_COL + 1, '|');
  }

  // Tail: solid cap so nothing leaks past the arena.
  for (let c = ARENA_END_COL + 1; c < COLS; c++) {
    for (let r = 9; r <= 13; r++) set(r, c, '#');
    for (let r = 4; r <= 7; r++) set(r, c, '|');
  }

  return rows.map((row) => row.join('')).join('\n');
}

export const LEVEL_STRING = buildTilemap();

function parseTilemap(str) {
  const lines = str.split('\n').filter((l) => l.length > 0);
  if (lines.length !== ROWS) throw new Error(`tilemap must be ${ROWS} rows, got ${lines.length}`);
  const width = lines[0].length;
  if (width !== COLS) throw new Error(`tilemap rows must be ${COLS} cols, got ${width}`);
  const grid = lines.map((line) => Array.from(line));
  return { grid, width };
}

export class Level {
  constructor(tilemapString = LEVEL_STRING) {
    const { grid, width } = parseTilemap(tilemapString);
    this.grid = grid;
    this.width = width * TILE; // px
    this.height = ROWS * TILE; // px
    this.cameraY = CAMERA_Y;
    this.spawnX = 4 * TILE;
    this.spawnY = 8 * TILE; // body top; feet land on the row-9 floor (y=144)
    // Arena helpers (boss step 7 builds on these)
    this.arenaX = ARENA_START_COL * TILE;
    this.arenaWidth = ARENA_COLS * TILE; // 640
    this.arenaBossX = (ARENA_START_COL + 26) * TILE; // marker: where the boss will stand
  }

  tileAt(tx, ty) {
    if (ty < 0 || ty >= ROWS) return ' ';
    if (tx < 0 || tx >= COLS) return '|'; // out of bounds = solid (level edges)
    return this.grid[ty][tx];
  }

  isTileSolid(tx, ty) {
    const t = this.tileAt(tx, ty);
    return t === '#' || t === '|' || t === '~';
  }

  // Pixel-space solid query — the world interface used by engine.move.
  solidAt(x, y) {
    const tx = Math.floor(x / TILE);
    const ty = Math.floor(y / TILE);
    return this.isTileSolid(tx, ty);
  }

  // Fixed camera for the boss arena (closed block = one screen).
  arenaCameraX() {
    return this.arenaX;
  }

  zoneAt(x) {
    const tx = Math.floor(x / TILE);
    if (tx >= ARENA_START_COL) return 3;
    if (tx >= SHAFT_PIT_COLS[0]) return 2;
    if (tx >= 97) return 1;
    return 0;
  }

  // ------------------------------------------------------------------
  // Rendering (browser only; never called from Node)
  // ------------------------------------------------------------------
  drawTiles(ctx, camX, camY) {
    const zone = this.zoneAt(camX + 192);
    const skin = TILE_COLORS[zone];
    const c0 = Math.max(0, Math.floor(camX / TILE));
    const c1 = Math.min(COLS - 1, Math.floor((camX + 384) / TILE) + 1);
    const r0 = Math.max(0, Math.floor(camY / TILE));
    const r1 = Math.min(ROWS - 1, Math.floor((camY + 216) / TILE) + 1);
    for (let ty = r0; ty <= r1; ty++) {
      for (let tx = c0; tx <= c1; tx++) {
        const ch = this.tileAt(tx, ty);
        if (ch === '.' || ch === ' ') continue;
        drawTileChar(ctx, tx * TILE - camX, ty * TILE - camY, ch, skin);
      }
    }
  }

  drawBackground(ctx, camX) {
    const zone = this.zoneAt(camX + 192);
    const cols = BACKGROUND_COLS[zone];
    ctx.fillStyle = cols.sky;
    ctx.fillRect(0, 0, 384, 216);
    // Far silhouette layer (slow parallax)
    drawParallaxBands(ctx, camX * 0.2, 320, 120, cols.far);
    // Mid layer
    drawParallaxBands(ctx, camX * 0.5, 240, 150, cols.mid);
  }
}

function drawParallaxBands(ctx, offset, spacing, y, color) {
  ctx.fillStyle = color;
  const start = -((offset % spacing) + spacing) % spacing;
  for (let bx = start - spacing; bx < 384 + spacing; bx += spacing) {
    ctx.fillRect(bx + 20, y, 48, 216 - y);
    ctx.fillRect(bx + 40, y - 24, 24, 24);
    ctx.fillRect(bx + 76, y + 20, 40, 216 - (y + 20));
  }
}

function drawTileChar(ctx, x, y, ch, skin) {
  if (ch === '#') {
    ctx.fillStyle = skin.floor;
    ctx.fillRect(x, y, TILE, TILE);
    ctx.fillStyle = skin.floorEdge;
    ctx.fillRect(x, y, TILE, 2);
  } else if (ch === '|') {
    ctx.fillStyle = skin.wall;
    ctx.fillRect(x, y, TILE, TILE);
    ctx.fillStyle = skin.wallEdge;
    ctx.fillRect(x + 2, y, 2, TILE);
  } else if (ch === '~') {
    ctx.fillStyle = skin.floor;
    ctx.fillRect(x, y, TILE, TILE);
  }
}

// Tile skins per zone (step 10 may extend)
export const TILE_COLORS = [
  { floor: '#3a4258', floorEdge: '#5a6484', wall: '#2c3248', wallEdge: '#4a5474' },
  { floor: '#46505a', floorEdge: '#6a7484', wall: '#343c50', wallEdge: '#546478' },
  { floor: '#4a4258', floorEdge: '#6a5c84', wall: '#362e48', wallEdge: '#564870' },
  { floor: '#503840', floorEdge: '#745060', wall: '#3c2830', wallEdge: '#5c3c48' },
];

const BACKGROUND_COLS = [
  { sky: '#0a1030', far: '#16204a', mid: '#223060' },
  { sky: '#101838', far: '#1c2a56', mid: '#2a3a6a' },
  { sky: '#141030', far: '#241c4a', mid: '#342856' },
  { sky: '#201018', far: '#301824', mid: '#442030' },
];
