/* Generates authentic 16x16 pixel block textures as tiny SVGs.
   Deterministic: same seed -> same texture on every run. */
const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, '..', 'public', 'assets', 'tex');
fs.mkdirSync(OUT, { recursive: true });

function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a += 0x6d2b79f5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (r, arr) => arr[Math.floor(r() * arr.length)];

function noise(seed, palette) {
  const r = rng(seed);
  const g = [];
  for (let y = 0; y < 16; y++) {
    const row = [];
    for (let x = 0; x < 16; x++) row.push(pick(r, palette));
    g.push(row);
  }
  return g;
}

function blobs(seed, palette, dark) {
  const g = noise(seed, palette);
  const r = rng(seed ^ 0x9e37);
  for (let i = 0; i < 26; i++) {
    const x = Math.floor(r() * 15);
    const y = Math.floor(r() * 15);
    const c = pick(r, palette);
    g[y][x] = c; g[y][x + 1] = c; g[y + 1][x] = c; g[y + 1][x + 1] = c;
  }
  for (let i = 0; i < 30; i++) g[Math.floor(r() * 16)][Math.floor(r() * 16)] = dark;
  return g;
}

function planks(seed, pal, dark) {
  const r = rng(seed);
  const g = [];
  for (let y = 0; y < 16; y++) {
    const row = [];
    for (let x = 0; x < 16; x++) row.push(r() < 0.25 ? pal[1] : r() < 0.12 ? pal[2] : pal[0]);
    g.push(row);
  }
  for (let y = 3; y < 16; y += 4) for (let x = 0; x < 16; x++) g[y][x] = dark;
  [11, 5, 13, 7].forEach((sx, b) => {
    for (let y = b * 4; y < b * 4 + 3; y++) if (g[y]) g[y][sx] = dark;
  });
  for (let i = 0; i < 14; i++) {
    const y = Math.floor(r() * 16);
    if (y % 4 === 3) continue;
    const x = Math.floor(r() * 13);
    for (let k = 0; k < 3; k++) g[y][x + k] = pal[2];
  }
  return g;
}

function bricks(seed, pal, mortar) {
  const r = rng(seed);
  const g = [];
  for (let y = 0; y < 16; y++) {
    const row = [];
    for (let x = 0; x < 16; x++) row.push(r() < 0.3 ? pal[1] : pal[0]);
    g.push(row);
  }
  for (let y = 3; y < 16; y += 4) for (let x = 0; x < 16; x++) g[y][x] = mortar;
  for (let b = 0; b < 4; b++) {
    const sx = b % 2 === 0 ? 7 : 15;
    for (let y = b * 4; y < b * 4 + 3; y++) {
      g[y][sx % 16] = mortar;
      if (b % 2 !== 0) g[y][0] = mortar;
    }
  }
  return g;
}

function stoneBricks(seed, pal, mortar) {
  const g = noise(seed, pal);
  for (let x = 0; x < 16; x++) { g[7][x] = mortar; g[15][x] = mortar; }
  for (let y = 0; y < 8; y++) g[y][7] = mortar;
  for (let y = 8; y < 16; y++) g[y][15] = mortar;
  return g;
}

function grassSide(seed) {
  const r = rng(seed);
  const dirt = ['#866043', '#79553a', '#8f6849', '#6f4f37'];
  const grass = ['#5b8a35', '#6a9c3d', '#4f7a2e', '#79ad48'];
  const g = noise(seed, dirt);
  for (let x = 0; x < 16; x++) {
    const depth = 3 + Math.floor(r() * 3);
    for (let y = 0; y < depth; y++) g[y][x] = pick(r, grass);
  }
  return g;
}

function gem(seed, base, gemPal) {
  const g = noise(seed, base);
  const r = rng(seed ^ 0x55);
  const spots = [[2, 2], [8, 2], [13, 3], [4, 7], [10, 8], [2, 12], [7, 12], [13, 12]];
  for (const [x, y] of spots) {
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 2; dx++) {
        if (g[y + dy] && g[y + dy][x + dx] !== undefined) g[y + dy][x + dx] = pick(r, gemPal);
      }
    }
  }
  return g;
}

function toSvg(grid) {
  let rects = '';
  for (let y = 0; y < 16; y++) {
    let x = 0;
    while (x < 16) {
      const c = grid[y][x];
      let w = 1;
      while (x + w < 16 && grid[y][x + w] === c) w++;
      rects += '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="1" fill="' + c + '"/>';
      x += w;
    }
  }
  return '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" shape-rendering="crispEdges">' + rects + '</svg>';
}

const T = {
  dirt: noise(11, ['#866043', '#79553a', '#8f6849', '#6f4f37', '#94704f']),
  grass_top: noise(12, ['#5b8a35', '#6a9c3d', '#4f7a2e', '#79ad48', '#568230']),
  grass_side: grassSide(13),
  stone: noise(21, ['#7a7a7a', '#858585', '#6e6e6e', '#818181', '#737373']),
  cobblestone: blobs(22, ['#8a8a8a', '#767676', '#9b9b9b', '#6b6b6b'], '#4f4f4f'),
  stone_bricks: stoneBricks(23, ['#7d7d7d', '#8b8b8b', '#717171', '#868686'], '#5a5a5a'),
  deepslate: noise(24, ['#4a4a4f', '#535359', '#414146', '#585860', '#3b3b40']),
  andesite: noise(25, ['#8e8e8b', '#9a9a97', '#828280', '#949491']),
  oak: planks(31, ['#b0824e', '#a67744', '#bb8f5c'], '#8a6238'),
  dark_oak: planks(32, ['#4d3722', '#573e28', '#43301e'], '#332415'),
  spruce: planks(33, ['#6e5334', '#7b5c3b', '#61492e'], '#4a3823'),
  obsidian: noise(41, ['#150d20', '#1d1230', '#241839', '#100a19']),
  bedrock: blobs(42, ['#575757', '#6a6a6a', '#4a4a4a', '#7a7a7a'], '#333333'),
  netherrack: blobs(43, ['#703434', '#7d3b3b', '#622d2d', '#8a4444'], '#4f2323'),
  end_stone: noise(44, ['#dcdfa4', '#d3d69a', '#e4e7ae', '#c9cc90']),
  sand: noise(45, ['#dbcf98', '#e2d7a4', '#d2c68d', '#e8dfb0']),
  bricks: bricks(46, ['#9a5b4a', '#a86452'], '#b0aead'),
  diamond: gem(51, ['#7ec7c0', '#6fb9b2', '#8ad3cc'], ['#c9f6f2', '#a9e9e4', '#e6ffff']),
  emerald: gem(52, ['#3aa35a', '#33914f', '#45b268'], ['#8ef3ab', '#6ee592', '#c6ffd8']),
  gold: gem(53, ['#e6c13a', '#d9b431', '#f2ce4c'], ['#fff0a8', '#ffe27a', '#fffbe0']),
  iron: gem(54, ['#d3d3d3', '#c6c6c6', '#dedede'], ['#f2f2f2', '#e8e8e8', '#ffffff']),
  lapis: gem(55, ['#2a49a8', '#25409a', '#3155bd'], ['#5f8ae8', '#7fa4f0', '#a9c4ff']),
  redstone: gem(56, ['#a01414', '#8e1010', '#b41c1c'], ['#ff4d4d', '#e63232', '#ff8080']),
  amethyst: gem(57, ['#7a5bb0', '#6d51a0', '#8a68c2'], ['#c4a7f0', '#b092e6', '#e3d3ff']),
};

let n = 0;
for (const [name, grid] of Object.entries(T)) {
  fs.writeFileSync(path.join(OUT, name + '.svg'), toSvg(grid));
  n++;
}
console.log('Generated ' + n + ' block textures -> public/assets/tex/');
