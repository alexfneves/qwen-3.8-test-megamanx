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
//   arena 234..273      boss arena, 640 px wide, raised interior rows 3..8
//                       (96 px tall). Ceiling row 2, side walls cols 233/274
//                       rows 3..7 — walk-in gap at row 8 (24 px), jump-out
//                       blocked. Two fight platforms (row 6, cols 238..245
//                       and 262..269): reachable with a normal jump (48px vs
//                       the 63px jump) so Megaman can hop over the boss.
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
  // Interior rows 3..8 (96 px tall, raised): room for the fight platforms.
  // Ceiling row 2; side walls cols 233/274 rows 3..7 → walk-in gap at row 8
  // (y 120..144, 24 px: player body is 128..144 → passes, can't jump out).
  // Platforms at row 6 (top y=96, 48px above the floor — a 63px jump lands
  // on them) sit just above the 62px-tall boss, so Megaman can cross over
  // him to the other side instead of being cornered against a wall.
  for (let c = ARENA_START_COL; c <= ARENA_END_COL; c++) {
    for (let r = 2; r <= 2; r++) set(r, c, '#'); // ceiling
    for (let r = 9; r <= 13; r++) set(r, c, '#'); // floor
  }
  rect(6, ARENA_START_COL + 4, 6, ARENA_START_COL + 11, '#'); // left platform
  rect(6, ARENA_END_COL - 11, 6, ARENA_END_COL - 4, '#');     // right platform
  for (let r = 3; r <= 7; r++) {
    set(r, ARENA_START_COL - 1, '|');
    set(r, ARENA_END_COL + 1, '|');
  }

  // Tail: solid cap so nothing leaks past the arena.
  for (let c = ARENA_END_COL + 1; c < COLS; c++) {
    for (let r = 9; r <= 13; r++) set(r, c, '#');
    for (let r = 3; r <= 7; r++) set(r, c, '|');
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
    // Per-tile zone selection: a 384 px screen can span two zone columns,
    // so skins must switch at the exact zone boundary (cols 97 / 180 / 188 / 234).
    const c0 = Math.max(0, Math.floor(camX / TILE));
    const c1 = Math.min(COLS - 1, Math.floor((camX + 384) / TILE) + 1);
    const r0 = Math.max(0, Math.floor(camY / TILE));
    const r1 = Math.min(ROWS - 1, Math.floor((camY + 216) / TILE) + 1);
    for (let ty = r0; ty <= r1; ty++) {
      for (let tx = c0; tx <= c1; tx++) {
        const ch = this.tileAt(tx, ty);
        if (ch === '.' || ch === ' ') continue;
        const zone = this.zoneAt(tx * TILE);
        drawTileChar(ctx, tx * TILE - camX, ty * TILE - camY, ch, TILE_COLORS[zone], zone, tx, ty);
      }
    }
  }

  drawBackground(ctx, camX) {
    // 2-3 procedural parallax layers per zone (theme: Neo-Canyon Industrial):
    //   A = industrial canyon (rock silhouettes + pipe skyline)
    //   B = mid canyon (taller strata + hanging cables)
    //   C = deep industrial (dark strata + girders/tanks)
    //   3 = arena (deep industrial, dim red + near girder lattice)
    const zone = this.zoneAt(camX + 192);
    const spec = ZONE_BG[zone];
    ctx.fillStyle = spec.sky;
    ctx.fillRect(0, 0, 384, 216);
    for (const layer of spec.layers) drawBgLayer(ctx, camX, layer);
  }
}

// ---------------------------------------------------------------------------
// Background layers (browser only). Deterministic procedural pixel patterns —
// each world cell (w px wide) gets a stable hash so nothing pops as the camera
// scrolls: parallax = offset by camera × layer factor.
// ---------------------------------------------------------------------------
function pPeaks(ctx, x, y, h) {
  const hh = (h % 5) * 10;
  ctx.fillRect(x + 10, y + 30 + hh, 60, 216 - (y + 30 + hh));
  ctx.fillRect(x + 22, y + 16 + hh, 36, 14);
  if (h % 3 === 0) ctx.fillRect(x + 30, y + 4 + hh, 20, 12);
}

function pPipes(ctx, x, y, h) {
  ctx.fillRect(x, y, 130, 4);
  ctx.fillRect(x + 8, y - 4, 6, 4);
  if (h % 2) {
    ctx.fillRect(x + 70, y + 4, 8, 30);
    ctx.fillRect(x + 66, y + 32, 16, 5);
  } else {
    ctx.fillRect(x + 40, y - 12, 14, 8);
    ctx.fillRect(x + 44, y - 16, 6, 4);
  }
}

function pStrata(ctx, x, y, h) {
  const hh = (h % 4) * 16;
  ctx.fillRect(x + 8, y + 24 + hh, 80, 216 - (y + 24 + hh));
  ctx.fillRect(x + 20, y + 10 + hh, 56, 14);
  if (h % 3 === 0) ctx.fillRect(x + 28, y + hh, 40, 10);
}

function pCables(ctx, x, y, h) {
  ctx.fillRect(x, y, 140, 2);
  for (let i = 0; i < 3; i++) {
    const cx = x + 24 + i * 40;
    const len = 18 + (Math.abs(h + i) % 5) * 8;
    ctx.fillRect(cx, y + 2, 2, len);
    ctx.fillRect(cx - 2, y + len, 6, 4);
  }
  if (h % 2) ctx.fillRect(x + 60, y - 10, 8, 10);
}

function pTanks(ctx, x, y, h) {
  ctx.fillRect(x + 6, y - 16, 6, 216 - (y - 16));
  ctx.fillRect(x, y - 18, 100, 5);
  ctx.fillRect(x + 40, y - 14, 4, 14);
  if (h % 2) {
    ctx.fillRect(x + 50, y, 36, 22);
    ctx.fillRect(x + 54, y - 6, 28, 6);
  } else {
    ctx.fillRect(x + 44, y + 10, 44, 12);
    ctx.fillRect(x + 50, y + 4, 12, 6);
  }
}

function pGirders(ctx, x, y, h) {
  ctx.fillRect(x + 10, y - 12, 8, 216 - (y - 12));
  ctx.fillRect(x + 80, y - 12, 8, 216 - (y - 12));
  ctx.fillRect(x, y - 16, 110, 5);
  if (h % 2) ctx.fillRect(x + 20, y - 11, 55, 3);
  else ctx.fillRect(x + 24, y - 11, 50, 3);
}

const BG_PATTERNS = { peaks: pPeaks, pipes: pPipes, strata: pStrata, cables: pCables, tanks: pTanks, girders: pGirders };

// { f = parallax factor (camera × f), w = cell width px, y = anchor row,
//   color, pattern }. Zone 3 (arena) carries a third, nearer layer.
const ZONE_BG = [
  { sky: '#0a1030', layers: [
    { f: 0.15, w: 160, y: 120, color: '#16204a', pattern: 'peaks' },
    { f: 0.4, w: 140, y: 150, color: '#223060', pattern: 'pipes' },
  ]},
  { sky: '#101838', layers: [
    { f: 0.15, w: 190, y: 96, color: '#1c2a56', pattern: 'strata' },
    { f: 0.4, w: 150, y: 130, color: '#2a3a6a', pattern: 'cables' },
  ]},
  { sky: '#141030', layers: [
    { f: 0.15, w: 200, y: 88, color: '#241c4a', pattern: 'strata' },
    { f: 0.4, w: 170, y: 140, color: '#342856', pattern: 'tanks' },
  ]},
  { sky: '#201018', layers: [
    { f: 0.15, w: 200, y: 88, color: '#301824', pattern: 'strata' },
    { f: 0.4, w: 170, y: 140, color: '#442030', pattern: 'tanks' },
    { f: 0.65, w: 220, y: 150, color: '#2c1418', pattern: 'girders' },
  ]},
];

function drawBgLayer(ctx, camX, layer) {
  ctx.fillStyle = layer.color;
  const originX = camX * layer.f;
  const first = Math.floor(originX / layer.w) - 1;
  const count = Math.ceil(384 / layer.w) + 3;
  for (let i = 0; i < count; i++) {
    const idx = first + i;
    const x = idx * layer.w - originX;
    const h = Math.abs(idx) % 8; // stable per-world-cell hash
    BG_PATTERNS[layer.pattern](ctx, x, layer.y, h);
  }
}

// ---------------------------------------------------------------------------
// Tile skins per zone (Neo-Canyon Industrial): base + edge colors and a
// per-zone accent micro-pattern (plates/bricks/hazard/rivets).
// ---------------------------------------------------------------------------
function drawTileChar(ctx, x, y, ch, skin, zone, tx, ty) {
  if (ch === '#') {
    ctx.fillStyle = skin.floor;
    ctx.fillRect(x, y, TILE, TILE);
    ctx.fillStyle = skin.floorEdge;
    ctx.fillRect(x, y, TILE, 2);
    floorPattern(ctx, x, y, zone, tx, ty);
  } else if (ch === '|') {
    ctx.fillStyle = skin.wall;
    ctx.fillRect(x, y, TILE, TILE);
    ctx.fillStyle = skin.wallEdge;
    ctx.fillRect(x + 2, y, 2, TILE);
    wallPattern(ctx, x, y, zone, tx, ty);
  } else if (ch === '~') {
    ctx.fillStyle = skin.floor;
    ctx.fillRect(x, y, TILE, TILE);
    floorPattern(ctx, x, y, zone, tx, ty);
  }
}

function floorPattern(ctx, x, y, zone, tx, ty) {
  ctx.fillStyle = TILE_COLORS[zone].accent;
  if (zone === 0) {
    // steel plates: seam + rivets
    ctx.fillRect(x, y + 8, TILE, 1);
    ctx.fillRect(x + 4 + (ty % 2) * 4, y + 5, 1, 2);
    ctx.fillRect(x + 11 - (ty % 2) * 4, y + 11, 1, 2);
  } else if (zone === 1) {
    // stone bricks: mortar lines, offset joints
    ctx.fillRect(x, y + 5, TILE, 1);
    ctx.fillRect(x, y + 11, TILE, 1);
    ctx.fillRect(3 + (tx % 2) * 5, y + 1, 1, 4);
    ctx.fillRect((tx % 2) ? 9 : 3, y + 6, 1, 5);
  } else if (zone === 2) {
    // hazard plates: chevron marks
    ctx.fillRect(x + (ty % 2) * 4, y + 6, 6, 2);
    ctx.fillRect(x + 9 - (ty % 2) * 4, y + 9, 6, 2);
  } else {
    // arena: rivets
    ctx.fillRect(x + 3, y + 4, 2, 2);
    ctx.fillRect(x + 11, y + 10, 2, 2);
  }
}

function wallPattern(ctx, x, y, zone, tx, ty) {
  ctx.fillStyle = TILE_COLORS[zone].accent;
  if (zone === 0) {
    // pipe seam + flange
    ctx.fillRect(x + 8, y, 1, TILE);
    ctx.fillRect(x + 6, y + 6, 5, 1);
  } else if (zone === 1) {
    // stone blocks
    ctx.fillRect(x, y + 5, TILE, 1);
    ctx.fillRect(x, y + 11, TILE, 1);
  } else if (zone === 2) {
    // cross braces
    ctx.fillRect(x + 3, y + 3, 3, 3);
    ctx.fillRect(x + 10, y + 10, 3, 3);
  } else {
    // rivets
    ctx.fillRect(x + 6, y + 3, 2, 2);
    ctx.fillRect(x + 6, y + 12, 2, 2);
  }
}

export const TILE_COLORS = [
  { floor: '#3a4258', floorEdge: '#5a6484', wall: '#2c3248', wallEdge: '#4a5474', accent: '#222a3e' },
  { floor: '#46505a', floorEdge: '#6a7484', wall: '#343c50', wallEdge: '#546478', accent: '#2a3240' },
  { floor: '#4a4258', floorEdge: '#6a5c84', wall: '#362e48', wallEdge: '#564870', accent: '#241e32' },
  { floor: '#503840', floorEdge: '#745060', wall: '#3c2830', wallEdge: '#5c3c48', accent: '#261618' },
];
