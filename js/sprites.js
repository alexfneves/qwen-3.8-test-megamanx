// sprites.js — pixel-string sprites rendered to offscreen canvases.
// Palette chars: . transparent, K black, N navy, S steel, C cyan, R red, W white.
// All canvas creation is guarded by `typeof document` checks inside functions —
// the module is import-safe in Node (data + validation only at import time).

export const PALETTE = {
  K: '#000000',
  N: '#001f4d',
  S: '#8090a0',
  C: '#00d0e8',
  R: '#e03030',
  W: '#f0f0f8',
};

function validate(rows, name) {
  if (!rows.length) throw new Error(`${name}: no rows`);
  const w = rows[0].length;
  for (const row of rows) {
    if (row.length !== w) throw new Error(`${name}: ragged row "${row}"`);
  }
  for (const row of rows) for (const ch of row) {
    if (ch !== '.' && !PALETTE[ch]) throw new Error(`${name}: bad char "${ch}"`);
  }
}

// Font glyphs use '#' = opaque pixel, '.' = transparent (tinted at blit).
function validateFont(rows, name) {
  if (!rows.length || rows.length !== 8) throw new Error(`${name}: font glyphs are 8x8`);
  for (const row of rows) {
    if (row.length !== 8) throw new Error(`${name}: ragged row "${row}"`);
    for (const ch of row) if (ch !== '#' && ch !== '.') throw new Error(`${name}: bad char "${ch}"`);
  }
}

// Builds an 8x8 canvas from font rows ('#' = white pixel) — tinted by caller.
function makeFontGlyph(rows) {
  if (typeof document === 'undefined') return null;
  validateFont(rows, 'font');
  const c = document.createElement('canvas');
  c.width = 8;
  c.height = 8;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff';
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    if (rows[y][x] === '#') g.fillRect(x, y, 1, 1);
  }
  return c;
}

function makeCanvas(rows) {
  if (typeof document === 'undefined') return null;
  validate(rows);
  const w = rows[0].length;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = rows.length;
  const g = c.getContext('2d');
  rows.forEach((row, y) => {
    for (let x = 0; x < w; x++) {
      const col = PALETTE[row[x]];
      if (col) {
        g.fillStyle = col;
        g.fillRect(x, y, 1, 1);
      }
    }
  });
  return c;
}

// ---------------------------------------------------------------------------
// Player poses (12×14). Facing right; left-facing flips horizontally.
// ---------------------------------------------------------------------------
const P_IDLE = [
  '...RRRRRR...',
  '..RRRRRRRR..',
  '..RCCCCCCR..',
  '..RRRRRRRR..',
  '...RRRRRR...',
  '..SRRRRRRS..',
  '.SRRRRRRRRS.',
  '.SRRCCCCRRS.',
  '.SRRCCCCRRS.',
  '..RRRRRRRR..',
  '...RR..RR...',
  '...SS..SS...',
  '...SS..SS...',
  '..SS....SS..',
];
const P_RUN1 = [
  '...RRRRRR...',
  '..RRRRRRRR..',
  '..RCCCCCCR..',
  '..RRRRRRRR..',
  '...RRRRRR...',
  '..SRRRRRRS..',
  '.SRRRRRRRRS.',
  '.SRRCCCCRRS.',
  '.SRRCCCCRRS.',
  '..RRRRRRRR..',
  '...RR.RR....',
  '...SS.SS....',
  '..SS..SS....',
  '.SS......SS.',
];
const P_RUN2 = [
  '...RRRRRR...',
  '..RRRRRRRR..',
  '..RCCCCCCR..',
  '..RRRRRRRR..',
  '...RRRRRR...',
  '..SRRRRRRS..',
  '.SRRRRRRRRS.',
  '.SRRCCCCRRS.',
  '.SRRCCCCRRS.',
  '..RRRRRRRR..',
  '....RR..RR..',
  '....SS..SS..',
  '....SS..SS..',
  '...SS....SS.',
];
const P_DASH = [
  '...RRRRRR...',
  '..RRRRRRRR..',
  '..RCCCCCCR..',
  '..RRRRRRRR..',
  '...RRRRRR...',
  '..SRRRRRRS..',
  '.SRRRRRRRRS.',
  '.SRRCCCCRRS.',
  '.SRRCCCCRRS.',
  '..RRRRRRRR..',
  '...RRRRRR...',
  '...SSSSSS...',
  '..SS....SS..',
  '.SS......SS.',
];
const P_SLIDE = [
  '............',
  '...RRRRRR...',
  '..RCCCCCCR..',
  '..RRRRRRRR..',
  '...RRRRRR...',
  '.SRRRRRRRRS.',
  '.SRRCCCCRRS.',
  '.SRRCCCCRRS.',
  '..RRRRRRRR..',
  '...RR..RR...',
  '..SS....SS..',
  '.SS......SS.',
  '............',
  '............',
];
const P_WALLSLIDE = [
  '...RRRRRR...',
  '..RRRRRRRR..',
  '..RCCCCCCR..',
  '..RRRRRRRR..',
  '...RRRRRR...',
  '.SRRRRRRRRS.',
  '.SRRRRRRRRS.',
  '.SRRCCCCRRS.',
  '.SRRCCCCRRS.',
  '..RRRRRRRR..',
  '...RR.RR....',
  '...SS.SS....',
  '..SS..SS....',
  '............',
];
const P_JUMP = [
  '...RRRRRR...',
  '..RRRRRRRR..',
  '..RCCCCCCR..',
  '..RRRRRRRR..',
  '...RRRRRR...',
  '..SRRRRRRS..',
  '.SRRRRRRRRS.',
  '.SRRCCCCRRS.',
  '.SRRCCCCRRS.',
  '..RRRRRRRR..',
  '..RR.RR.....',
  '..SS.SS.....',
  '............',
  '............',
];
// Shoot sub-poses (arm extended in the firing direction)
const P_SHOOT_R = [
  '...RRRRRR...',
  '..RRRRRRRR..',
  '..RCCCCCCR..',
  '..RRRRRRRR..',
  '...RRRRRR...',
  '..SRRRRRRS..',
  '.SRRRRRRRRSS',
  '.SRRCCCCRRSS',
  '.SRRCCCCRRS.',
  '..RRRRRRRR..',
  '...RR..RR...',
  '...SS..SS...',
  '...SS..SS...',
  '..SS....SS..',
];
const P_SHOOT_L = P_SHOOT_R.map((row) => row.split('').reverse().join(''));
const P_SHOOT_U = [
  '...RRRRRR.S.',
  '..RRRRRRRR.S',
  '..RCCCCCCR.S',
  '..RRRRRRRR..',
  '...RRRRRR...',
  '..SRRRRRRS..',
  '.SRRRRRRRRS.',
  '.SRRCCCCRRS.',
  '.SRRCCCCRRS.',
  '..RRRRRRRR..',
  '...RR..RR...',
  '...SS..SS...',
  '...SS..SS...',
  '..SS....SS..',
];
const P_SHOOT_D = [
  '...RRRRRR...',
  '..RRRRRRRR..',
  '..RCCCCCCR..',
  '..RRRRRRRR..',
  '...RRRRRR...',
  '..SRRRRRRS..',
  '.SRRRRRRRRS.',
  '.SRRCCCCRRS.',
  '.SRRCCCCRRS.',
  '..RRRRRRRR..',
  '...RR..RR.S.',
  '...SS..SS.S.',
  '...SS..SS...',
  '..SS....SS..',
];

export const PLAYER_POSES = {
  idle: P_IDLE,
  run1: P_RUN1,
  run2: P_RUN2,
  dash: P_DASH,
  slide: P_SLIDE,
  wallslide: P_WALLSLIDE,
  jump: P_JUMP,
  shootR: P_SHOOT_R,
  shootL: P_SHOOT_L,
  shootU: P_SHOOT_U,
  shootD: P_SHOOT_D,
};

// ---------------------------------------------------------------------------
// Enemy sprites (step 6). Facing right; left-facing flips horizontally.
// ---------------------------------------------------------------------------
// Slug — 16×12 walking grunt (red body, visor, S-arms/legs).
const E_SLUG = [
  '................',
  '.....KKKKKK.....',
  '...KRRRRRRRRK...',
  '...KRCC.CCRK....',
  '...KRRRRRRRRK...',
  '.....KRRRRK.....',
  '...SKRRRRRRKSK..',
  '...SKRRRRRRKSK..',
  '.....KRRRRK.....',
  '...KSSSSSSSSK...',
  '...KS.SS.SS.K...',
  '................',
];
// Drop — 10×8 flying blob (steel body, N shading, C visor).
const E_DROP = [
  '...KKKK...',
  '..KNSSNK..',
  '.KNCCCCKN.',
  '.KNSSSSNK.',
  '.KNSSSSNK.',
  '..KNSSNK..',
  '..KNKKNK..',
  '...KKKK...',
];
// Sniper — 14×12 fixed turret (S armor, C barrel + antenna + eyes).
const E_SNIPER = [
  '......C.......',
  '....KKKKKK....',
  '...KSSSSSSK...',
  '...KSCSSCSK...',
  '...KSSSSSSK...',
  '...KSSSSSSK...',
  '..KSSSSSSSSK..',
  '..KSKSSSSKSK..',
  '...KSSSSSSK...',
  '...KSSSSSSK...',
  '...KNNSSNNK...',
  '....KKKKKK....',
];
// Tank — 16×14 armored walker (heavy plate, 3-hit armor).
const E_TANK = [
  '................',
  '....KKKKKKKK....',
  '..SKSSSSSSKKS...',
  '..SKSSSSSSKKS...',
  '...KSSSSSSSSK...',
  '...KSCSSSSCSK...',
  '...KSSSSSSSSK...',
  '..SKSSSSSSSSKS..',
  '..SKSSSSSSSSKS..',
  '...KSSSSSSSSK...',
  '...KSSSSSSSSK...',
  '...KSSSSSSSSK...',
  '...KS.SS.SS.K...',
  '................',
];
// Jet — 14×10 fighter (nose right, C canopy, dash-charge flyer).
const E_JET = [
  '..........KKK.',
  '.........KSSK.',
  '......KKCSSSK.',
  '....KKSSSSSSK.',
  '..KKSSCCSSSSK.',
  '..SSSSSSSSSSK.',
  '....KSSSSSSK..',
  '.....KKSSKKK..',
  '......KKKK....',
  '..............',
];

export const ENEMY_POSES = {
  slug: E_SLUG,
  drop: E_DROP,
  sniper: E_SNIPER,
  tank: E_TANK,
  jet: E_JET,
};

export function buildPlayerSprites() {
  if (typeof document === 'undefined') return null;
  return Object.fromEntries(
    Object.entries(PLAYER_POSES).map(([k, rows]) => [k, makeCanvas(rows)])
  );
}

export function buildEnemySprites() {
  if (typeof document === 'undefined') return null;
  return Object.fromEntries(
    Object.entries(ENEMY_POSES).map(([k, rows]) => [k, makeCanvas(rows)])
  );
}

// ---------------------------------------------------------------------------
// Boss sprites (step 7): N-7 N-7, 96×72 tank.
// Art is 48×36 and drawn 2x by boss.render (imageSmoothing off → crisp).
// 3 phase poses (P1 barrel level, P2 barrel raised, P3 enraged), core
// weak point art + shared saw art. Hit flash is a white overlay in
// boss.render (same convention as enemies).
// ---------------------------------------------------------------------------
const BOSS_P1 = [
  '................................................',
  '................................................',
  '................................................',
  '................................................',
  '....................KKKKKKKK....................',
  '...................KNNNNNNNNK...................',
  '..................KNNNNNNNNNNK..................',
  '.................KNNSSSSSSSSNNK..KSSSK..........',
  '.................KSCSSSSSSSSCSK..KSSSK..........',
  '..................KNNNNNNNNNNK..................',
  '..................KNNNNNNNNNNK..................',
  '................KSSSSSSSSSSSSSSK................',
  '..............KSSSSSSSSSSSSSSSSSSK..............',
  '............KSSSSSSSSSSSSSSSSSSSSSSK............',
  '..........KSSSSSSSSSKCCCCCCKSSSSSSSSSK..........',
  '..........KSSSSSSSSSKCWWWWCKSSSSSSSSSK..........',
  '..........KSSSSSSSSSKCWWWWCKSSSSSSSSSK..........',
  '..........KSSSSSSSSSKCCCCCCKSSSSSSSSSK..........',
  '..........KSSSSSSSSSKCCCCCCKSSSSSSSSSK..........',
  '..........KSSSSSSSSSKCCCCCCKSSSSSSSSSK..........',
  '..........KSSSSSSSSSKCCCCCCKSSSSSSSSSK..........',
  '..........KSSSSSSSSSKCCCCCCKSSSSSSSSSK..........',
  '..........KSSSSSSSSSSSSSSSSSSSSSSSSSSK..........',
  '..........KSSSSSSSSSSSSSSSSSSSSSSSSSSK..........',
  '..........KSSSSSSSSSSSSSSSSSSSSSSSSSSK..........',
  '..........KSSSSSSSSSSSSSSSSSSSSSSSSSSK..........',
  '..........KSSSSSSSSSSSSSSSSSSSSSSSSSSK..........',
  '..........KSSSSSSSSSSSSSSSSSSSSSSSSSSK..........',
  '..........KSSSSSSSSSSSSSSSSSSSSSSSSSSK..........',
  '...........KSSSSSSSSSSSSSSSSSSSSSSSSK...........',
  '........KNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNK........',
  '........KNNNKNNNKNNNKNNNKNNNKNNNKNNNKNNK........',
  '........KNNNKNNNKNNNKNNNKNNNKNNNKNNNKNNK........',
  '........KNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNK........',
  '.........KKKKKKKKKKKKKKKKKKKKKKKKKKKKKK.........',
  '................................................',
];
const BOSS_P2 = [
  '................................................',
  '................................................',
  '................................................',
  '................................................',
  '..................KNNNNNNNNNNK..................',
  '.................KNNSSSSSSSSNNK.................',
  '.................KSCSSSSSSSSCSK.................',
  '.................KNNNNNNNNNNNNK.................',
  '.................KNNNNNNNNNNNNK.................',
  '.................KNNNNNNNNNNNNK.................',
  '.................KNNNNNNNNNNNNK.................',
  '................KSSSSSSSSSSSSSSK................',
  '..............KSSSSSSSSSSSSSSSSSSK..............',
  '............KSSSSSSSSSSSSSSSSSSSSSSK............',
  '..........KSSSSSSSSSKCCCCCCKSSSSSSSSSK..........',
  '..........KSSSSSSSSSKCWWWWCKSSSSSSSSSK..........',
  '..........KSSSSSSSSSKCWWWWCKSSSSSSSSSK..........',
  '..........KSSSSSSSSSKCCCCCCKSSSSSSSSSK..........',
  '..........KSSSSSSSSSKCCCCCCKSSSSSSSSSK..........',
  '..........KSSSSSSSSSKCCCCCCKSSSSSSSSSK..........',
  '..........KSSSSSSSSSKCCCCCCKSSSSSSSSSK..........',
  '..........KSSSSSSSSSKCCCCCCKSSSSSSSSSK..........',
  '..........KSSSSSSSSSSSSSSSSSSSSSSSSSSK..........',
  '..........KSSSSSSSSSSSSSSSSSSSSSSSSSSK..........',
  '..........KSSSSSSSSSSSSSSSSSSSSSSSSSSK..........',
  '..........KSSSSSSSSSSSSSSSSSSSSSSSSSSK..........',
  '..........KSSSSSSSSSSSSSSSSSSSSSSSSSSK..........',
  '..........KSSSSSSSSSSSSSSSSSSSSSSSSSSK..........',
  '..........KSSSSSSSSSSSSSSSSSSSSSSSSSSK..........',
  '...........KSSSSSSSSSSSSSSSSSSSSSSSSK...........',
  '........KNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNK........',
  '........KNNNKNNNKNNNKNNNKNNNKNNNKNNNKNNK........',
  '........KNNNKNNNKNNNKNNNKNNNKNNNKNNNKNNK........',
  '........KNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNK........',
  '.........KKKKKKKKKKKKKKKKKKKKKKKKKKKKKK.........',
  '................................................',
];
const BOSS_P3 = [
  '................................................',
  '................................................',
  '................................................',
  '................................................',
  '..................KNNNNNNNNNNK..................',
  '.................KNNSSSSSSSSNNK.................',
  '.................KRRSSSSSSSSSRK.................',
  '.................KNNNNNNNNNNNNK.................',
  '.................KNNNNNNNNNNNNK.................',
  '.................KNNNNNNNNNNNNK.................',
  '.................KNNNNNNNNNNNNK.................',
  '................KSSSSSSSSSSSSSSK................',
  '..............KSSSSSSSSSSSSSSSSSSK..............',
  '............KSSSSSSSSSSSSSSSSSSSSSSK............',
  '..........KSSSSSSSSSKCCCCCCKSSSSSSSSSK..........',
  '..........KSSSSSSSSSKCRRRRCKSSSSSSSSSK..........',
  '..........KSSSSSSSSSKCRRRRCKSSSSSSSSSK..........',
  '..........KSSSSSSSSSKCCCCCCKSSSSSSSSSK..........',
  '..........KSSSSSSSSSKCCCCCCKSSSSSSSSSK..........',
  '..........KSSSSSSSSSKCCCCCCKSSSSSSSSSK..........',
  '..........KSSSSSSSSSKCCCCCCKSSSSSSSSSK..........',
  '..........KSSSSSSSSSKCCCCCCKSSSSSSSSSK..........',
  '..........KSSSSSSSSSSSSSSSSSSSSSSSSSSK..........',
  '..........KSSSSSSSSSSSSSSSSSSSSSSSSSSK..........',
  '..........KSSSSSSSSSSSSSSSSSSSSSSSSSSK..........',
  '..........KSSSSSSSSSSSSSSSSSSSSSSSSSSK..........',
  '..........KSSSSSSSSSSSSSSSSSSSSSSSSSSK..........',
  '..........KSSSSSSSSSSSSSSSSSSSSSSSSSSK..........',
  '..........KSSSSSSSSSSSSSSSSSSSSSSSSSSK..........',
  '...........KSSSSSSSSSSSSSSSSSSSSSSSSK...........',
  '........KNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNK........',
  '........KNNNRNNNRNNNRNNNRNNNRNNNRNNNRNNK........',
  '........KNNNRNNNRNNNRNNNRNNNRNNNRNNNRNNK........',
  '........KNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNK........',
  '.........KKKKKKKKKKKKKKKKKKKKKKKKKKKKKK.........',
  '................................................',
];
const BOSS_CORE = [
  'KKKKKKKKKKKKKKKK',
  'KCCCCCCCCCCCCCCK',
  'KCWWWWWWWWWWWWCK',
  'KCWKKKKKKKKKKWCK',
  'KCWKCCCCCCCKKWCK',
  'KCWKCCCCCCCKKWCK',
  'KCWKCCCCCCCKKWCK',
  'KCWKCCCCCCCKKWCK',
  'KCWKCCCCCCCKKWCK',
  'KCWKCCCCCCCKKWCK',
  'KCWKCCCCCCCKKWCK',
  'KCWKCCCCCCCKKWCK',
  'KCWKKKKKKKKKKWCK',
  'KCWWWWWWWWWWWWCK',
  'KCCCCCCCCCCCCCCK',
  'KKKKKKKKKKKKKKKK',
];
const BOSS_SAW = [
  '.....KKKK.....',
  '...KKSSSSKK...',
  '..KSSSSSSSSK..',
  '.KSSSSSSSSSSK.',
  '.KSSSSSSSSSSK.',
  'KSSSSSSSSSSSSK',
  'KSSSSSWWSSSSSK',
  'KSSSSSWWSSSSSK',
  'KSSSSSSSSSSSSK',
  '.KSSSSSSSSSSK.',
  '.KSSSSSSSSSSK.',
  '..KSSSSSSSSK..',
  '...KKSSSSKK...',
  '.....KKKK.....',
];

// Trim fully-transparent padding rows/columns so a sprite canvas contains
// exactly its visible pixels (the boss hitbox size derives from this).
function trim(rows) {
  let minX = Infinity, maxX = -1, minY = Infinity, maxY = -1;
  rows.forEach((r, y) => {
    for (let x = 0; x < r.length; x++) {
      if (r[x] !== '.') {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  });
  return rows.slice(minY, maxY + 1).map((r) => r.slice(minX, maxX + 1));
}

// Trimmed poses: the raw art is padded inside its grid, which used to render
// a small visible tank inside a much larger invisible collision box.
export const BOSS_POSES = {
  1: trim(BOSS_P1),
  2: trim(BOSS_P2),
  3: trim(BOSS_P3),
};

export function buildBossSprites() {
  if (typeof document === 'undefined') return null;
  return {
    BOSS_POSES: Object.fromEntries(
      Object.entries(BOSS_POSES).map(([k, rows]) => [k, makeCanvas(rows)])
    ),
    bossCore: makeCanvas(BOSS_CORE),
    bossSaw: makeCanvas(BOSS_SAW),
  };
}

// ---------------------------------------------------------------------------
// 8×8 pixel font: digits 0-9, letters A-Z, and ':'.
// No canvas fillText anywhere — HUD text is blitted from these glyphs.
// ---------------------------------------------------------------------------
export const FONT = {
  '0': ['..##....', '#..#....', '#...#...', '#....#..', '#....#..', '#...#...', '#..#....', '..##....'],
  '1': ['...#....', '..##....', '...#....', '...#....', '...#....', '...#....', '..###...', '........'],
  '2': ['..###...', '#...#...', '....#...', '...#....', '..#.....', '.#......', '######..', '........'],
  '3': ['..###...', '#...#...', '....#...', '...#....', '....#...', '#...#...', '..###...', '........'],
  '4': ['...#....', '..#.#...', '.#..#...', '#...#...', '######..', '...#....', '...#....', '........'],
  '5': ['........', '.####...', '##..#...', '###.....', '####....', '...#....', '...#....', '..###...'],
  '6': ['........', '..###...', '.#..#...', '###.#...', '###.#...', '###.#...', '#...#...', '..###...'],
  '7': ['........', '######..', '...#....', '...#....', '...#....', '...#....', '...#....', '...#....'],
  '8': ['........', '..###...', '.#...#..', '#...#...', '#...#...', '#...#...', '#...#...', '..###...'],
  '9': ['........', '..###...', '.#...#..', '#...#...', '#...#...', '..#..#..', '...#.#..', '..###...'],
  A: ['........', '..###...', '.#...#..', '#...#...', '#######.', '#...#...', '#...#...', '#...#...'],
  B: ['........', '###.....', '#...#...', '###.#...', '#...#...', '#...#...', '#...#...', '###.....'],
  C: ['........', '..###...', '.#...#..', '#....#..', '#....#..', '#....#..', '.#...#..', '..###...'],
  D: ['........', '###.#...', '#...#...', '#...#...', '#...#...', '#...#...', '#...#...', '###.#...'],
  E: ['........', '####....', '##......', '##......', '####....', '##......', '##......', '####....'],
  F: ['........', '####....', '##......', '##......', '####....', '##......', '##......', '##......'],
  G: ['........', '..###...', '.#...#..', '#....#..', '#....#..', '#...#..#', '.#...#..', '..###...'],
  H: ['........', '#...#...', '#...#...', '#...#...', '#######.', '#...#...', '#...#...', '#...#...'],
  I: ['........', '.###....', '...#....', '...#....', '...#....', '...#....', '...#....', '.###....'],
  J: ['........', '....#...', '....#...', '....#...', '....#...', '....#...', '#...#...', '..###...'],
  K: ['........', '#...#...', '#..#....', '#.#.....', '##......', '#.#.....', '#..#....', '#...#...'],
  L: ['........', '##......', '##......', '##......', '##......', '##......', '##......', '######..'],
  M: ['........', '#....#..', '##..##..', '#...#...', '#....#..', '#....#..', '#....#..', '#....#..'],
  N: ['........', '#...#...', '##..#...', '#...#...', '#...#...', '#...#...', '#...#...', '#...#...'],
  O: ['........', '..###...', '.#...#..', '#...#...', '#...#...', '#...#...', '.#...#..', '..###...'],
  P: ['........', '####....', '#...#...', '###.#...', '#...#...', '#...#...', '#...#...', '###.#...'],
  Q: ['........', '..###...', '.#...#..', '#...#...', '#...#...', '#...#...', '.#...#..', '..###.#.'],
  R: ['........', '####....', '#...#...', '###.#...', '#...#...', '#..#....', '#.#.....', '#..#....'],
  S: ['........', '..###...', '.#......', '##......', '..##....', '......#.', '...#.#..', '..###...'],
  T: ['........', '#######.', '...#....', '...#....', '...#....', '...#....', '...#....', '...#....'],
  U: ['........', '#...#...', '#...#...', '#...#...', '#...#...', '#...#...', '.#...#..', '..###...'],
  V: ['........', '#...#...', '#...#...', '#...#...', '#...#...', '.#...#..', '.#...#..', '..###...'],
  W: ['........', '#...#...', '#...#...', '#...#...', '##.##...', '##.##...', '##.##...', '#...#...'],
  X: ['........', '#...#...', '#...#...', '.#.#....', '..#.....', '.#.#....', '#...#...', '#...#...'],
  Y: ['........', '#...#...', '.#...#..', '..#.#...', '...#....', '...#....', '...#....', '...#....'],
  Z: ['........', '######..', '...#....', '..#.....', '.#......', '#.......', '######..', '........'],
  ':': ['........', '........', '..#.....', '........', '........', '..#.....', '........', '........'],
};

// Validate all sprite data at import time (pure; runs in Node too).
for (const [k, rows] of Object.entries(PLAYER_POSES)) validate(rows, `pose:${k}`);
for (const [k, rows] of Object.entries(ENEMY_POSES)) validate(rows, `enemy:${k}`);
for (const [k, rows] of Object.entries(BOSS_POSES)) validate(rows, `boss:${k}`);
validate(BOSS_CORE, 'boss:core');
validate(BOSS_SAW, 'boss:saw');
for (const [ch, rows] of Object.entries(FONT)) validateFont(rows, `font:${ch}`);

// Tinted glyph cache (per color) — built lazily in the browser.
const glyphCache = new Map(); // color -> Map(char -> canvas)

export function buildFontAtlas() {
  if (typeof document === 'undefined') return null;
  // Validate all glyphs up front (pure data check)
  for (const [ch, rows] of Object.entries(FONT)) validate(rows, `font:${ch}`);
  return FONT;
}

// Returns a tinted 8×8 canvas for one character (cached per color).
function glyph(ch, color) {
  let byColor = glyphCache.get(color);
  if (!byColor) {
    byColor = new Map();
    glyphCache.set(color, byColor);
  }
  if (!byColor.has(ch)) {
    if (ch === ' ') {
      byColor.set(ch, document.createElement('canvas')); // space = blank
      byColor.get(ch).width = 8;
      byColor.get(ch).height = 8;
    } else {
      const base = makeFontGlyph(FONT[ch] || FONT['0']); // unknown chars fall back to 0
      const c = document.createElement('canvas');
      c.width = 8;
      c.height = 8;
      const g = c.getContext('2d');
      g.drawImage(base, 0, 0);
      g.globalCompositeOperation = 'source-in';
      g.fillStyle = color;
      g.fillRect(0, 0, 8, 8);
      byColor.set(ch, c);
    }
  }
  return byColor.get(ch);
}

// Blit a string with the 8×8 pixel font. (No canvas fillText — ever.)
export function drawText(ctx, str, x, y, color) {
  if (typeof document === 'undefined') return;
  let cx = x;
  for (const ch of str) {
    const g = glyph(ch, color);
    if (g) ctx.drawImage(g, cx, y);
    cx += 8;
  }
}

// ---------------------------------------------------------------------------
// Sprite blitting
// ---------------------------------------------------------------------------
export function drawSprite(ctx, img, x, y, flip = false) {
  if (!img) return;
  if (flip) {
    ctx.save();
    ctx.translate(x + img.width, y);
    ctx.scale(-1, 1);
    ctx.drawImage(img, 0, 0);
    ctx.restore();
  } else {
    ctx.drawImage(img, x, y);
  }
}

// Muzzle flash pixel (4×4 star), tinted.
export function drawMuzzleFlash(ctx, x, y, dir) {
  const px = (dx, dy) => ctx.fillRect(x + dx, y + dy, 1, 1);
  ctx.fillStyle = '#ffffff';
  if (dir === 'R') { px(0, 0); px(0, 1); px(1, 0); px(1, 1); }
  else if (dir === 'L') { px(0, 0); px(0, 1); px(1, 0); px(1, 1); }
  else if (dir === 'U') { px(0, 0); px(1, 0); px(2, 0); px(3, 0); }
  else { px(0, 0); px(1, 0); px(2, 0); px(3, 0); }
}
