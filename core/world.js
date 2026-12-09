// Large-world model: terrain = heightmap + per-column materials + water level (computed on the fly),
// everything else (trees, buildings, paths) = sparse voxel edits stored per 16^3 subchunk.
// Implements the same interface the DSL uses on Model (get/set/intern/palette/blocks/bounds…),
// so every build command (fill, tpl, roof…) also works inside a world.
import { blockKey, stripNs, getBlockInfo, isAir, makeBlock } from './blocks.js';
import { packKey, unpackKey } from './structure.js';
import { Noise2D, hashSeed } from './noise.js';

export const MIN_Y = -64, MAX_Y = 319, HEIGHT = MAX_Y - MIN_Y + 1;
const NONE = -32768;
const SOIL = /grass_block|dirt|podzol|mycelium|moss_block|farmland|mud|sand|clay|gravel|grass_path|terracotta/;
const TREE = /leaves|_log$|_wood$/;
const PLANTS = /grass$|fern|flower|poppy|dandelion|tulip|daisy|bush|petals|orchid|allium|bluet|cornflower|lily|rose|lilac|peony|wildflowers/;

// Bedrock biome ids (stable legacy ids)
export const CLIMATES = { temperate: 0, desert: 1, badlands: 2, snowy: 3, swamp: 4, jungle: 5, savanna: 6 };
export const BIOMES = { ocean: 0, plains: 1, desert: 2, extreme_hills: 3, forest: 4, taiga: 5, swampland: 6, river: 7, ice_plains: 12, beach: 16, birch_forest: 27, roofed_forest: 29, cold_taiga: 30, mega_taiga: 32, savanna: 35, mesa: 37, jungle: 21, meadow: 186, cherry_grove: 192 };

function h3(x, y, z, s = 0) {
  let h = (Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647) ^ Math.imul(s, 1274126177)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0; return (h ^ (h >>> 16)) >>> 0;
}

export class World {
  constructor(name, w, d, { x0 = 0, z0 = 0, seed = 1 } = {}) {
    this.name = name; this.isWorld = true;
    this.x0 = x0; this.z0 = z0; this.w = w; this.d = d;
    this.seed = seed >>> 0; this.noise = new Noise2D(this.seed);
    this.seaLevel = 62; this.snowLine = 130; this.ores = true;
    this.palette = []; this.paletteIndex = new Map(); this.version = 0;
    const n = w * d;
    this.heights = new Int16Array(n).fill(64);
    this.surf = new Uint16Array(n); this.fillB = new Uint16Array(n);
    this.water = new Int16Array(n).fill(NONE);
    this.biome = new Uint8Array(n).fill(BIOMES.plains);
    this.painted = new Uint8Array(n); // 1 = material set by hand, auto() keeps it
    this.clim = new Uint8Array(n); // climate per column (CLIMATES) -> material rules
    this.bandOff = new Int8Array(n); // badlands: wavy offset of the terracotta stripes
    this.edits = new Map(); // subchunk key -> Uint16Array(4096) of paletteIdx+1 (0 = no edit)
    this.editCount = 0;
    this.blockEntities = new Map(); // packed pos -> tagged compound value (chest loot etc.)
    this.AIR = this.intern('air'); this.WATER = this.intern('water', { liquid_depth: 0 });
    this.STONE = this.intern('stone'); this.DEEPSLATE = this.intern('deepslate', { pillar_axis: 'y' }); this.BEDROCK = this.intern('bedrock', { infiniburn_bit: 0 });
    this.GRASS = this.intern('grass_block'); this.DIRT = this.intern('dirt');
    this.ORES = [['coal_ore', 0.012, -16, 160], ['iron_ore', 0.007, -48, 72], ['copper_ore', 0.005, -16, 96], ['deepslate_iron_ore', 0.006, -64, 0], ['deepslate_diamond_ore', 0.0012, -64, -40], ['deepslate_redstone_ore', 0.004, -64, -16], ['gold_ore', 0.002, -32, 32]].map(([n2, p, a, b]) => [this.intern(n2), p, a, b]);
    this.surf.fill(this.GRASS); this.fillB.fill(this.DIRT);
    this.ICE = this.intern('ice'); this.RED_SAND = this.intern('red_sand');
    // badlands strata, repeating bottom->top (vanilla-like palette, several thin + thick layers)
    this.BANDS = ['terracotta', 'orange_terracotta', 'orange_terracotta', 'terracotta', 'yellow_terracotta', 'terracotta', 'brown_terracotta', 'red_terracotta', 'red_terracotta', 'terracotta', 'white_terracotta', 'light_gray_terracotta', 'orange_terracotta', 'terracotta', 'terracotta', 'red_terracotta'].map((nm) => this.intern(nm));
    this.blocks = this.makeFacade();
    this.water_ = { set() {}, delete() {}, has() { return false }, get() {} };
  }

  // ---------- palette ----------
  intern(name, states) {
    const info = getBlockInfo(name);
    const st = states ?? (info ? { ...info.defaults } : {});
    const key = blockKey(name, st);
    let i = this.paletteIndex.get(key);
    if (i === undefined) { i = this.palette.length; this.palette.push({ name: stripNs(name), states: { ...st }, key }); this.paletteIndex.set(key, i); }
    return i;
  }
  idxOf(block) { return block ? this.intern(block.name, block.states) : this.AIR; }

  // ---------- coordinates ----------
  inside(x, z) { return x >= this.x0 && z >= this.z0 && x < this.x0 + this.w && z < this.z0 + this.d; }
  col(x, z) { return (z - this.z0) * this.w + (x - this.x0); }
  heightAt(x, z) { return this.inside(x, z) ? this.heights[this.col(x, z)] : null; }

  // ---------- terrain rule ----------
  terrainIdx(x, y, z, c = this.col(x, z)) {
    const h = this.heights[c];
    if (y > h) { const wt = this.water[c]; return y <= wt ? (y === wt && this.clim[c] === 3 ? this.ICE : this.WATER) : this.AIR; }
    if (this.clim[c] === 2 && y > this.seaLevel && y >= h - 48 && this.painted[c] !== 1 && !(this.surf[c] !== this.BANDS[0] && y >= h - (this.surf[c] === this.RED_SAND ? 1 : 0))) return this.BANDS[(((y + this.bandOff[c]) % this.BANDS.length) + this.BANDS.length) % this.BANDS.length];
    if (y === h) return this.surf[c];
    if (y > h - 4) return this.fillB[c];
    if (y <= MIN_Y) return this.BEDROCK;
    if (y <= MIN_Y + 3 && (h3(x, y, z, 7) & 3) < MIN_Y + 4 - y) return this.BEDROCK;
    if (this.ores) {
      const r = (h3(x, y, z, this.seed) % 100000) / 100000;
      let acc = 0;
      for (const [idx, p, a, b] of this.ORES) { if (y >= a && y <= b) { acc += p; if (r < acc) return idx; } }
    }
    if (y < 0 || (y < 8 && (h3(x, y, z, 3) & 7) < 8 - y)) return this.DEEPSLATE;
    return this.STONE;
  }
  /** fill out[0..HEIGHT) with terrain palette indices of one column (fast path for export) */
  columnInto(x, z, out) { const c = this.col(x, z); for (let y = MIN_Y; y <= MAX_Y; y++) out[y - MIN_Y] = this.terrainIdx(x, y, z, c); }

  // ---------- edits (sparse subchunks) ----------
  subKey(cx, cy, cz) { return ((cx + 2048) * 64 + (cy + 8)) * 4096 + (cz + 2048); }
  editIdx(x, y, z) {
    const a = this.edits.get(this.subKey(x >> 4, y >> 4, z >> 4));
    if (!a) return -1;
    const v = a[((x & 15) * 16 + (z & 15)) * 16 + (y & 15)];
    return v ? v - 1 : -1;
  }
  setEditIdx(x, y, z, idx) {
    const k = this.subKey(x >> 4, y >> 4, z >> 4);
    let a = this.edits.get(k);
    if (!a) { if (idx < 0) return; a = new Uint16Array(4096); this.edits.set(k, a); }
    const i = ((x & 15) * 16 + (z & 15)) * 16 + (y & 15);
    if (!a[i] && idx >= 0) this.editCount++; else if (a[i] && idx < 0) this.editCount--;
    a[i] = idx < 0 ? 0 : idx + 1;
  }
  idxAt(x, y, z) {
    if (!this.inside(x, z) || y < MIN_Y || y > MAX_Y) return this.AIR;
    const e = this.editIdx(x, y, z);
    return e >= 0 ? e : this.terrainIdx(x, y, z);
  }

  // ---------- Model-compatible API ----------
  get(x, y, z) { return this.palette[this.idxAt(x, y, z)]; }
  set(x, y, z, block) {
    if (!this.inside(x, z) || y < MIN_Y || y > MAX_Y) return;
    if (this.blockEntities.size) this.blockEntities.delete(packKey(x, y, z));
    this.setEditIdx(x, y, z, block ? this.intern(block.name, block.states) : this.AIR);
  }
  isSolidAt(x, y, z) { const b = this.get(x, y, z); if (!b || isAir(b.name) || /water|lava/.test(b.name)) return false; const info = getBlockInfo(b.name); return info ? !info.transparent : true; }
  makeFacade() {
    const w = this;
    return {
      get(k) { const [x, y, z] = unpackKey(k); const e = w.editIdx(x, y, z); return e >= 0 ? e : undefined; },
      set(k, idx) { const [x, y, z] = unpackKey(k); if (w.inside(x, z)) w.setEditIdx(x, y, z, idx); },
      has(k) { return this.get(k) !== undefined; },
      delete(k) { const [x, y, z] = unpackKey(k); w.setEditIdx(x, y, z, -1); },
      *keys() { for (const [sk, a] of w.edits) { const cz = (sk % 4096) - 2048, r = Math.floor(sk / 4096), cy = (r % 64) - 8, cx = Math.floor(r / 64) - 2048; for (let i = 0; i < 4096; i++) if (a[i]) { const lx = i >> 8, lz = (i >> 4) & 15, ly = i & 15; yield packKey(cx * 16 + lx, cy * 16 + ly, cz * 16 + lz); } } },
      *entries() { for (const k of this.keys()) yield [k, this.get(k)]; },
      [Symbol.iterator]() { return this.entries(); },
      get size() { return w.editCount; },
    };
  }
  get water() { return this._waterArr; }
  set water(v) { this._waterArr = v; }
  maxTop() { let m = MIN_Y; for (let i = 0; i < this.heights.length; i++) { const h = Math.max(this.heights[i], this.water[i]); if (h > m) m = h; } for (const sk of this.edits.keys()) { const cy = (Math.floor(sk / 4096) % 64) - 8; m = Math.max(m, cy * 16 + 15); } return m; }
  bounds() { return { min: [this.x0, MIN_Y, this.z0], max: [this.x0 + this.w - 1, this.maxTop(), this.z0 + this.d - 1] }; }
  size() { const b = this.bounds(); return [this.w, b.max[1] - MIN_Y + 1, this.d]; }
  nonAirCount() { return this.editCount; }
  counts() {
    const c = new Map();
    for (const a of this.edits.values()) for (let i = 0; i < 4096; i++) if (a[i]) { const n = this.palette[a[i] - 1].name; c.set(n, (c.get(n) || 0) + 1); }
    return [...c.entries()].sort((p, q) => q[1] - p[1]);
  }
  snapshot() {
    const e = new Map(); for (const [k, a] of this.edits) e.set(k, a.slice());
    return { heights: this.heights.slice(), surf: this.surf.slice(), fillB: this.fillB.slice(), water: this.water.slice(), biome: this.biome.slice(), painted: this.painted.slice(), edits: e, editCount: this.editCount, sea: this.seaLevel, be: new Map(this.blockEntities), clim: this.clim ? this.clim.slice() : null };
  }
  restore(s) { Object.assign(this, { heights: s.heights, surf: s.surf, fillB: s.fillB, biome: s.biome, painted: s.painted, edits: s.edits, editCount: s.editCount, seaLevel: s.sea, blockEntities: s.be || new Map() }); if (s.clim) this.clim = s.clim; this.water = s.water; this.version++; }

  // ---------- terrain generation ----------
  generate(p = {}) {
    const preset = p.preset || 'hills';
    const P = {
      flat: { base: 64, amp: 0, scale: 100, oct: 1 },
      plains: { base: 66, amp: 7, scale: 220, oct: 4 },
      hills: { base: 70, amp: 22, scale: 150, oct: 5 },
      mountains: { base: 70, amp: 18, scale: 160, oct: 5, ridge: 95, rscale: 320 },
      islands: { base: 64, amp: 34, scale: 110, oct: 5, island: 1 },
      valley: { base: 74, amp: 26, scale: 180, oct: 5, valley: 1 },
      desert: { base: 68, amp: 9, scale: 160, oct: 4, dunes: 7, climate: 'desert' },
      badlands: { base: 74, amp: 22, scale: 150, oct: 5, terrace: 7, ridge: 40, rscale: 220, climate: 'badlands' },
      canyon: { base: 92, amp: 6, scale: 200, oct: 4, canyon: 38, climate: 'badlands' },
      swamp: { base: 62, amp: 6, scale: 60, oct: 4, climate: 'swamp' },
      tundra: { base: 72, amp: 20, scale: 150, oct: 5, climate: 'snowy' },
      jungle: { base: 72, amp: 26, scale: 110, oct: 5, climate: 'jungle' },
      archipelago: { base: 50, amp: 12, scale: 90, oct: 5, archipelago: 1 },
    }[preset] || {};
    const base = Number(p.base ?? P.base ?? 66), amp = Number(p.amp ?? P.amp ?? 20), scale = Number(p.scale ?? P.scale ?? 150), oct = Number(p.oct ?? P.oct ?? 5);
    const ridge = Number(p.ridge ?? P.ridge ?? 0), rscale = Number(p.rscale ?? P.rscale ?? 300);
    if (p.sea !== undefined) this.seaLevel = Number(p.sea);
    if (p.snow !== undefined) this.snowLine = Number(p.snow);
    const N = this.noise; const cx = this.x0 + this.w / 2, cz = this.z0 + this.d / 2, R = Math.min(this.w, this.d) / 2;
    for (let z = this.z0; z < this.z0 + this.d; z++) for (let x = this.x0; x < this.x0 + this.w; x++) {
      let h = base + amp * N.warped(x / scale, z / scale, oct, 0.5);
      if (ridge) { const mask = Math.max(0, N.fbm(x / (rscale * 1.7) + 40, z / (rscale * 1.7) - 40, 3) + 0.15); h += ridge * Math.pow(N.ridged(x / rscale, z / rscale, 5), 2) * Math.min(1, mask * 2.2); }
      if (P.island) { const d = Math.hypot(x - cx, z - cz) / R; h = this.seaLevel - 18 + (h - this.seaLevel + 18) * Math.max(0, 1 - Math.pow(d, 2.2)) * 1.25; }
      if (P.valley) { const v = Math.abs(N.fbm(x / (scale * 2.5) + 99, z / (scale * 2.5), 3)); h -= (1 - Math.min(1, v * 6)) * 22; }
      if (P.dunes) { const d = N.noise(x / 38 + N.noise(z / 120, 3) * 2, z / 95); h += P.dunes * (1 - Math.abs(d)) * (1 - Math.abs(d)); } // wind-aligned dune crests
      if (P.terrace) { const st = P.terrace; const q = Math.floor(h / st) * st; const t = (h - q) / st; h = q + st * Math.max(0, Math.min(1, (t - 0.7) * 3.3)); } // flat mesas with steep steps
      if (P.canyon) { const v = Math.abs(N.fbm(x / 230 + 7, z / 230 - 3, 3)); const k = Math.max(0, 1 - v / 0.07); h -= P.canyon * Math.min(1, k * 1.6); if (k > 0.05) h = Math.floor(h / 5) * 5 + Math.min(4, (h % 5)); }
      if (P.archipelago) { const m = N.fbm(x / 110 + 31, z / 110 - 17, 4); h = this.seaLevel - 14 + Math.max(0, m + 0.12) * 95 + amp * N.fbm(x / scale, z / scale, oct) * 0.5; }
      this.heights[this.col(x, z)] = Math.max(MIN_Y + 5, Math.min(MAX_Y - 40, Math.round(h)));
    }
    this.painted.fill(0);
    const cl = p.climate ?? P.climate;
    if (cl !== undefined) { const id = CLIMATES[cl]; if (id === undefined) throw new Error('climate: ' + Object.keys(CLIMATES).join('|')); this.clim.fill(id); }
    this.auto();
  }

  /** paint a climate (material rules) in a radius with a ragged edge; climate=temperate|desert|badlands|snowy|swamp|jungle|savanna */
  setClimate(name, x, z, r, edge = 0.35) {
    const id = CLIMATES[name]; if (id === undefined) throw new Error('climate: ' + Object.keys(CLIMATES).join('|'));
    if (r === undefined) { this.clim.fill(id); this.auto(); return; }
    this.each(x, z, r, (X, Z, c, f) => { if (f > edge * (0.5 + 0.5 * this.noise.noise(X / 14, Z / 14))) this.clim[c] = id; });
    this.auto(x - r - 1, z - r - 1, x + r + 1, z + r + 1);
  }

  /** derive surface/filler/water/biome from height and slope (keeps hand-painted columns) */
  auto(x1 = this.x0, z1 = this.z0, x2 = this.x0 + this.w - 1, z2 = this.z0 + this.d - 1) {
    const I = (n, st) => this.intern(n, st);
    const SAND = I('sand'), GRAVEL = I('gravel'), STONE = this.STONE, SNOW = I('snow'), ANDESITE = I('andesite'), CLAY = I('clay'), SANDSTONE = I('sandstone'), COARSE = I('coarse_dirt');
    const MUD = I('mud'), PODZOL = I('podzol'), MOSS = I('moss_block'), SMOOTH_SS = I('smooth_sandstone');
    const sea = this.seaLevel;
    [x1, x2] = [Math.max(this.x0, Math.min(x1, x2)), Math.min(this.x0 + this.w - 1, Math.max(x1, x2))];
    [z1, z2] = [Math.max(this.z0, Math.min(z1, z2)), Math.min(this.z0 + this.d - 1, Math.max(z1, z2))];
    for (let z = z1; z <= z2; z++) for (let x = x1; x <= x2; x++) {
      const c = this.col(x, z), h = this.heights[c];
      const hN = this.heightAt(x, z - 1), hS = this.heightAt(x, z + 1), hE = this.heightAt(x + 1, z), hW = this.heightAt(x - 1, z);
      const slope = Math.max(hN === null ? 0 : Math.abs(hN - h), hS === null ? 0 : Math.abs(hS - h), hE === null ? 0 : Math.abs(hE - h), hW === null ? 0 : Math.abs(hW - h));
      if (this.painted[c] !== 2) this.water[c] = h < sea ? sea : NONE; // 2 = lake/river column keeps its own water level
      if (this.painted[c]) continue;
      const r = h3(x, 0, z, 11) % 100, cl = this.clim[c];
      let s, f, b = BIOMES.plains;
      if (h < sea - 4) { s = r < 70 ? SAND : r < 90 ? GRAVEL : CLAY; f = s === CLAY ? CLAY : s; b = BIOMES.ocean; if (cl === 4) { s = r < 50 ? CLAY : MUD; f = CLAY; b = BIOMES.swampland; } }
      else if (h <= sea + 1 && cl !== 4 && this.nearWater(x, z, 3)) { s = cl === 2 ? this.RED_SAND : SAND; f = SANDSTONE; b = cl === 3 ? BIOMES.ice_plains : BIOMES.beach; }
      else if (cl === 1) { s = slope >= 3 ? (r < 60 ? SANDSTONE : SMOOTH_SS) : SAND; f = SANDSTONE; b = BIOMES.desert; }
      else if (cl === 2) { this.bandOff[c] = Math.round(this.noise.noise(x / 70, z / 70) * 4); s = slope >= 2 ? this.BANDS[0] : (r < 75 ? this.RED_SAND : COARSE); f = this.RED_SAND; if (slope < 2 && h > sea + 30 && r < 45) s = this.GRASS; b = BIOMES.mesa; }
      else if (cl === 3) { s = slope >= 4 ? (r < 60 ? STONE : SNOW) : SNOW; f = slope >= 4 ? STONE : this.DIRT; b = BIOMES.ice_plains; }
      else if (cl === 4) { s = r < 14 ? MUD : r < 20 ? CLAY : this.GRASS; f = this.DIRT; b = BIOMES.swampland; }
      else if (h >= this.snowLine) { s = SNOW; f = STONE; b = BIOMES.ice_plains; }
      else if (slope >= 4) { s = r < 70 ? STONE : r < 85 ? ANDESITE : GRAVEL; f = STONE; b = BIOMES.extreme_hills; }
      else if (slope >= 3 && r < 40) { s = COARSE; f = this.DIRT; }
      else if (h >= this.snowLine - 12 && r < (h - this.snowLine + 12) * 8) { s = STONE; f = STONE; b = BIOMES.extreme_hills; }
      else if (cl === 5) { s = r < 12 ? PODZOL : r < 18 ? MOSS : this.GRASS; f = this.DIRT; b = BIOMES.jungle; }
      else if (cl === 6) { s = r < 18 ? COARSE : this.GRASS; f = this.DIRT; b = BIOMES.savanna; }
      else { s = this.GRASS; f = this.DIRT; }
      this.surf[c] = s; this.fillB[c] = f; if (cl || (this.biome[c] !== BIOMES.forest && this.biome[c] !== BIOMES.taiga && this.biome[c] !== BIOMES.cherry_grove)) this.biome[c] = b;
    }
    if (this.editCount) this.settlePlants(x1, z1, x2, z2);
    this.version++;
  }

  /** after terrain changes: drop plant edits that ended up buried in the ground or floating in the air */
  settlePlants(x1, z1, x2, z2) {
    for (let z = z1; z <= z2; z++) for (let x = x1; x <= x2; x++) {
      const h = this.heights[this.col(x, z)];
      for (let y = h - 12; y <= h + 12; y++) {
        const e = this.editIdx(x, y, z); if (e < 0 || !PLANTS.test(this.palette[e].name) || /pot/.test(this.palette[e].name)) continue;
        const below = this.palette[this.idxAt(x, y - 1, z)].name, me = this.palette[e];
        const upper = 'upper_block_bit' in me.states && me.states.upper_block_bit === 1 && below === me.name;
        const ok = y > h && (upper || SOIL.test(below));
        if (!ok) this.setEditIdx(x, y, z, -1);
      }
    }
  }

  /** remove trees and plants (logs, leaves, vegetation edits) in a box of columns; buildings stay */
  deforest(x1, z1, x2, z2) {
    let n = 0;
    for (let z = Math.min(z1, z2); z <= Math.max(z1, z2); z++) for (let x = Math.min(x1, x2); x <= Math.max(x1, x2); x++) {
      if (!this.inside(x, z)) continue; const h = this.heights[this.col(x, z)];
      for (let y = h - 2; y <= h + 40; y++) { const e = this.editIdx(x, y, z); const nm = e >= 0 ? this.palette[e].name : ''; if (e >= 0 && !/pot/.test(nm) && (/_log$|leaves|vine|mushroom/.test(nm) || PLANTS.test(nm))) { this.setEditIdx(x, y, z, -1); n++; } }
    }
    this.version++; return n;
  }

  // ---------- brushes (heightmap) ----------
  /** visit columns within radius r of (x,z) with smooth falloff f in (0,1] */
  each(x, z, r, fn) {
    const ri = Math.ceil(r);
    for (let dz = -ri; dz <= ri; dz++) for (let dx = -ri; dx <= ri; dx++) {
      const X = x + dx, Z = z + dz; if (!this.inside(X, Z)) continue;
      const d = Math.hypot(dx, dz); if (d > r) continue;
      fn(X, Z, this.col(X, Z), 0.5 * (1 + Math.cos(Math.PI * d / Math.max(1e-6, r))), d);
    }
  }
  clampH(v) { return Math.max(MIN_Y + 5, Math.min(MAX_Y - 20, Math.round(v))); }
  raise(x, z, r, amt) { this.each(x, z, r, (X, Z, c, f) => { this.heights[c] = this.clampH(this.heights[c] + amt * f); }); this.auto(x - r - 1, z - r - 1, x + r + 1, z + r + 1); }
  flatten(x, z, r, y, k = 1) { this.each(x, z, r, (X, Z, c, f) => { const t = Math.min(1, f * 1.6 * k); this.heights[c] = this.clampH(this.heights[c] + (y - this.heights[c]) * t); }); this.auto(x - r - 1, z - r - 1, x + r + 1, z + r + 1); }
  smooth(x, z, r, it = 2) {
    for (let n = 0; n < it; n++) {
      const upd = [];
      this.each(x, z, r, (X, Z, c, f) => {
        let s = 0, k = 0;
        for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) { const h = this.heightAt(X + dx, Z + dz); if (h !== null) { s += h; k++; } }
        upd.push([c, this.heights[c] + (s / k - this.heights[c]) * f]);
      });
      for (const [c, v] of upd) this.heights[c] = this.clampH(v);
    }
    this.auto(x - r - 1, z - r - 1, x + r + 1, z + r + 1);
  }
  /** flat-topped mesa/butte: noisy outline, steep 2-3 block cliff band, optional lower second tier */
  mesa(x, z, r, height, tiers = 2) {
    const N = this.noise, base = this.heights[this.col(x, z)];
    this.each(x, z, r * 1.4, (X, Z, c, f, d) => {
      const rr = r * (1 + 0.28 * N.noise(X / 26 + 40, Z / 26) + 0.07 * N.noise(X / 7, Z / 7 + 9));
      if (d > rr) return;
      const top = tiers > 1 && d > rr * 0.62 ? base + Math.round(height * 0.55) : base + height;
      const t = Math.min(1, (rr - d) / 2.5);
      const hh = this.clampH(Math.round(this.heights[c] + (top - this.heights[c]) * t));
      if (hh > this.heights[c]) this.heights[c] = hh;
    });
    this.auto(x - r * 1.4 - 1, z - r * 1.4 - 1, x + r * 1.4 + 1, z + r * 1.4 + 1);
  }
  mountain(x, z, r, height, sharp = 1.6) {
    const N = this.noise;
    this.each(x, z, r, (X, Z, c, f, d) => {
      const ridge = N.ridged(X / 28, Z / 28, 4);
      const prof = Math.pow(1 - d / r, sharp);
      this.heights[c] = this.clampH(Math.max(this.heights[c], this.heights[c] * (1 - f) + 0) + height * prof * (0.75 + 0.45 * ridge));
    });
    this.auto(x - r - 1, z - r - 1, x + r + 1, z + r + 1);
  }
  crater(x, z, r, depth) { this.each(x, z, r, (X, Z, c, f, d) => { const rim = Math.exp(-Math.pow((d - r * 0.8) / (r * 0.15), 2)); this.heights[c] = this.clampH(this.heights[c] - depth * Math.pow(f, 0.7) + depth * 0.35 * rim); }); this.auto(x - r - 1, z - r - 1, x + r + 1, z + r + 1); }
  noiseAdd(x1, z1, x2, z2, amp, scale) {
    for (let z = Math.min(z1, z2); z <= Math.max(z1, z2); z++) for (let x = Math.min(x1, x2); x <= Math.max(x1, x2); x++) if (this.inside(x, z)) { const c = this.col(x, z); this.heights[c] = this.clampH(this.heights[c] + amp * this.noise.fbm(x / scale + 77, z / scale - 13, 4)); }
    this.auto(x1, z1, x2, z2);
  }
  terrace(x1, z1, x2, z2, step = 4) {
    for (let z = Math.min(z1, z2); z <= Math.max(z1, z2); z++) for (let x = Math.min(x1, x2); x <= Math.max(x1, x2); x++) if (this.inside(x, z)) { const c = this.col(x, z); const h = this.heights[c]; const q = Math.floor(h / step) * step; this.heights[c] = this.clampH(q + Math.min(step - 1, Math.max(0, (h - q - step / 2) * 2))); }
    this.auto(x1, z1, x2, z2);
  }
  erode(x1, z1, x2, z2, it = 20, talus = 1) {
    const lo = [Math.max(this.x0, Math.min(x1, x2)), Math.max(this.z0, Math.min(z1, z2))], hi = [Math.min(this.x0 + this.w - 1, Math.max(x1, x2)), Math.min(this.z0 + this.d - 1, Math.max(z1, z2))];
    const H = new Float32Array((hi[0] - lo[0] + 1) * (hi[1] - lo[1] + 1)); const W = hi[0] - lo[0] + 1;
    for (let z = lo[1]; z <= hi[1]; z++) for (let x = lo[0]; x <= hi[0]; x++) H[(z - lo[1]) * W + (x - lo[0])] = this.heights[this.col(x, z)];
    const D = Math.round(H.length / W);
    for (let n = 0; n < it; n++) for (let z = 1; z < D - 1; z++) for (let x = 1; x < W - 1; x++) {
      const i = z * W + x; let best = -1, bd = 0;
      for (const j of [i - 1, i + 1, i - W, i + W]) { const dd = H[i] - H[j]; if (dd > bd) { bd = dd; best = j; } }
      if (best >= 0 && bd > talus) { const m = (bd - talus) * 0.25; H[i] -= m; H[best] += m; }
    }
    for (let z = lo[1]; z <= hi[1]; z++) for (let x = lo[0]; x <= hi[0]; x++) this.heights[this.col(x, z)] = this.clampH(H[(z - lo[1]) * W + (x - lo[0])]);
    this.auto(x1, z1, x2, z2);
  }
  /** carve a river along a polyline [[x,z],...] */
  river(pts, w = 4, depth = 3) {
    const samples = []; for (let i = 0; i < pts.length - 1; i++) { const [ax, az] = pts[i], [bx, bz] = pts[i + 1]; const L = Math.ceil(Math.hypot(bx - ax, bz - az)); for (let t = 0; t <= L; t++) samples.push([ax + (bx - ax) * t / L, az + (bz - az) * t / L]); }
    // meander + water surface that never rises downstream
    let level = Infinity; const SAND = this.intern('sand'), GRAVEL = this.intern('gravel');
    samples.forEach(([x, z], i) => {
      const m = this.noise.fbm(i / 40, 3.3, 2) * w * 1.5; const ang = i + 1 < samples.length ? Math.atan2(samples[i + 1][1] - z, samples[i + 1][0] - x) : 0;
      const X = x - Math.sin(ang) * m, Z = z + Math.cos(ang) * m;
      const hh = this.heightAt(Math.round(X), Math.round(Z)); if (hh === null) return;
      level = Math.max(this.seaLevel, Math.min(level, hh - 1));
      const rw = w * (0.85 + 0.3 * this.noise.noise(i / 25, 7.7));
      this.each(Math.round(X), Math.round(Z), rw + 3, (CX, CZ, c, f, d) => {
        if (d <= rw) { const bed = level - Math.max(1, Math.round(depth * (1 - Math.pow(d / rw, 2)))); this.heights[c] = Math.min(this.heights[c], bed); this.water[c] = level; this.surf[c] = (h3(CX, 1, CZ) & 3) ? SAND : GRAVEL; this.fillB[c] = SAND; this.painted[c] = 2; this.biome[c] = BIOMES.river; }
        else { const bank = level + Math.round((d - rw) * 0.8); if (this.heights[c] > bank) this.heights[c] = Math.round(this.heights[c] + (bank - this.heights[c]) * 0.6); }
      });
    });
  }
  lake(x, z, r, depth = 4, y) {
    let rim = y; if (rim === undefined) { rim = Infinity; this.each(x, z, r, (X, Z, c, f, d) => { if (d > r - 1.5) rim = Math.min(rim, this.heights[c]); }); rim = Math.round(rim) - 1; }
    const SAND = this.intern('sand'), CLAY = this.intern('clay'), R = r + 9;
    this.each(x, z, R, (X, Z, c, f0, d) => {
      const n = this.noise.noise(X / 9, Z / 9) * 0.25, edge = r * (0.92 + n);
      if (d > edge) { // banks: slope the shore down to the water instead of leaving a cliff-walled pit
        if (this.painted[c] === 2) return;
        const cap = rim + 1 + Math.round((d - edge) * 0.75);
        if (this.heights[c] > cap) this.heights[c] = cap;
        return;
      }
      const f = 0.5 * (1 + Math.cos(Math.PI * Math.min(1, d / r)));
      this.heights[c] = Math.min(this.heights[c], rim - Math.max(1, Math.round(depth * Math.pow(f, 0.6))));
      this.water[c] = rim; this.surf[c] = (h3(X, 2, Z) % 5) ? SAND : CLAY; this.fillB[c] = SAND; this.painted[c] = 2;
    });
    this.auto(x - R - 2, z - R - 2, x + R + 2, z + R + 2);
    return rim;
  }
  paint(x, z, r, pick, { where = null, edge = 0 } = {}) {
    this.each(x, z, r, (X, Z, c, f) => {
      if (edge && f < edge * ((h3(X, 5, Z) % 100) / 100)) return; // ragged edges
      if (where && !where.includes(this.palette[this.surf[c]].name)) return;
      const b = pick(X, this.heights[c], Z); this.surf[c] = this.intern(b.name, b.states); this.painted[c] = 1;
      const sub = { grass_block: this.DIRT, podzol: this.DIRT, mycelium: this.DIRT, grass_path: this.DIRT, coarse_dirt: this.DIRT, moss_block: this.DIRT }[b.name];
      if (sub !== undefined) this.fillB[c] = sub; else if (/sand$/.test(b.name)) this.fillB[c] = this.intern(b.name); else this.fillB[c] = this.STONE;
    });
    this.version++;
  }
  path(pts, w, pick) {
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[i + 1]; const L = Math.ceil(Math.hypot(bx - ax, bz - az));
      for (let t = 0; t <= L; t++) this.paint(Math.round(ax + (bx - ax) * t / L), Math.round(az + (bz - az) * t / L), w / 2, pick, { edge: 0.5 });
    }
  }
  /** any water column within ~d (8 samples): beaches only where there is water */
  nearWater(x, z, d) {
    for (const [dx, dz] of [[d, 0], [-d, 0], [0, d], [0, -d], [d - 1, d - 1], [1 - d, d - 1], [d - 1, 1 - d], [1 - d, 1 - d]]) {
      const X = x + dx, Z = z + dz; if (!this.inside(X, Z)) continue; const c = this.col(X, Z);
      if (this.painted[c] === 2 ? this.water[c] > this.heights[c] : this.heights[c] < this.seaLevel) return true;
    }
    return false;
  }
  /** natural trail: A* over the heightmap (avoids steep slopes, water, buildings, trunks), noisy meander,
   *  ragged width, mixed palette, light grading; returns centreline samples [{x,z,dx,dz}] */
  trail(way, { w = 3, pick, edgePick, wander = 1, grade = true, bridge = null } = {}) {
    const route = [];
    for (let i = 0; i < way.length - 1; i++) { const seg = this.astar(way[i], way[i + 1], wander); if (route.length) seg.shift(); route.push(...seg); }
    let pts = route; // Chaikin smoothing
    for (let k = 0; k < 2 && pts.length > 2; k++) { const o = [pts[0]]; for (let i = 0; i < pts.length - 1; i++) { const [ax, az] = pts[i], [bx, bz] = pts[i + 1]; o.push([ax * 0.75 + bx * 0.25, az * 0.75 + bz * 0.25], [ax * 0.25 + bx * 0.75, az * 0.25 + bz * 0.75]); } o.push(pts[pts.length - 1]); pts = o; }
    const S = []; // dense samples (every half block)
    for (let i = 0; i < pts.length - 1; i++) { const [ax, az] = pts[i], [bx, bz] = pts[i + 1]; const L = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) * 2)); for (let t = 0; t < L; t++) S.push([ax + (bx - ax) * t / L, az + (bz - az) * t / L]); }
    S.push(pts[pts.length - 1]);
    const core = new Map(), out = [];
    S.forEach(([x, z], i) => {
      const j = Math.min(S.length - 1, i + 2), k = Math.max(0, i - 2); let dx = S[j][0] - S[k][0], dz = S[j][1] - S[k][1]; const L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L;
      const fade = Math.min(1, i / 20, (S.length - 1 - i) / 20); // keep the end points exact
      const off = this.noise.noise(i / 60, 7.7) * w * 0.6 * wander * fade; // sideways drift: no long straight runs
      const cx = x - dz * off, cz = z + dx * off;
      if (i % 2 === 0) out.push({ x: Math.round(cx), z: Math.round(cz), dx, dz });
      const r = (w / 2) * (0.7 + 0.55 * (this.noise.noise(i / 23, 3.1) + 1) / 2) + 0.3;
      this.each(Math.round(cx), Math.round(cz), r + 1, (X, Z, c, f, d) => {
        const ring = d > r * 0.6;
        if (d > r + 0.6 || (ring && h3(X, 9, Z) % 100 < 45 * (d / (r + 0.6)))) return; // ragged edge
        const e = core.get(c); if (!e) core.set(c, { X, Z, ring }); else if (!ring) e.ring = false;
      });
    });
    for (const [c, { X, Z, ring }] of core) {
      const h = this.heights[c];
      if (this.water[c] > h) { if (bridge && !ring) this.set(X, this.water[c], Z, bridge); continue; } // plank boardwalk at water level
      const e1 = this.editIdx(X, h + 1, Z); if (e1 >= 0 && !PLANTS.test(this.palette[e1].name)) continue; // building/trunk: leave it
      const b = ring && edgePick ? edgePick(X, h, Z) : pick(X, h, Z); if (!b) continue;
      this.surf[c] = this.intern(b.name, b.states); this.painted[c] = 1;
      this.fillB[c] = /sand$/.test(b.name) ? this.intern(b.name) : /stone|cobble|andesite|brick|terracotta|mud/.test(b.name) ? this.STONE : this.DIRT;
      for (let y = h + 1; y <= h + 2; y++) { const e = this.editIdx(X, y, Z); if (e >= 0 && PLANTS.test(this.palette[e].name)) this.setEditIdx(X, y, Z, -1); }
    }
    if (grade) { // shave single bumps along the trail so it reads as walked-in
      const nh = [];
      for (const [c, { X, Z }] of core) {
        let s = 0, n = 0; for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) { const hh = this.heightAt(X + dx, Z + dz); if (hh !== null) { s += hh; n++; } }
        const h = this.heights[c]; if (s / n < h - 0.5 && !(this.water[c] > h - 1) && this.editIdx(X, h + 1, Z) < 0 && this.editIdx(X, h, Z) < 0) nh.push(c);
      }
      for (const c of nh) this.heights[c]--;
    }
    this.version++;
    return out;
  }
  /** A* on a 2-block grid between two columns; costs: slope^2, water, buildings/trunks; noise field adds meander */
  astar([ax, az], [bx, bz], wander = 1) {
    const g = 2, L = Math.hypot(bx - ax, bz - az), m = Math.max(24, L * 0.4);
    const x0 = Math.max(this.x0, Math.floor(Math.min(ax, bx) - m)), z0 = Math.max(this.z0, Math.floor(Math.min(az, bz) - m));
    const x1 = Math.min(this.x0 + this.w - 1, Math.ceil(Math.max(ax, bx) + m)), z1 = Math.min(this.z0 + this.d - 1, Math.ceil(Math.max(az, bz) + m));
    const W = Math.floor((x1 - x0) / g) + 1, D = Math.floor((z1 - z0) / g) + 1, n = W * D;
    const X = (i) => x0 + (i % W) * g, Z = (i) => z0 + Math.floor(i / W) * g;
    const node = (x, z) => Math.max(0, Math.min(W - 1, Math.round((x - x0) / g))) + Math.max(0, Math.min(D - 1, Math.round((z - z0) / g))) * W;
    const cost = new Float32Array(n), hh = new Int16Array(n);
    for (let i = 0; i < n; i++) {
      const x = X(i), z = Z(i), c = this.col(x, z), h = this.heights[c]; hh[i] = h;
      let k = 1 + wander * 0.9 * (this.noise.noise(x / 18 + 50, z / 18) + 1) / 2;
      if (this.water[c] > h) k += 25 + 6 * (this.water[c] - h);
      const e1 = this.editIdx(x, h + 1, z), e2 = this.editIdx(x, h + 2, z);
      if ((e1 >= 0 && !PLANTS.test(this.palette[e1].name)) || (e2 >= 0 && !PLANTS.test(this.palette[e2].name))) k += 60;
      cost[i] = k;
    }
    const gS = new Float32Array(n).fill(Infinity), from = new Int32Array(n).fill(-1), closed = new Uint8Array(n);
    const s0 = node(ax, az), t0 = node(bx, bz), tx = X(t0), tz = Z(t0);
    const hf = [], hi = []; // binary heap (parallel arrays)
    const push = (f, i) => { hf.push(f); hi.push(i); let j = hf.length - 1; while (j > 0) { const p = (j - 1) >> 1; if (hf[p] <= hf[j]) break; [hf[p], hf[j]] = [hf[j], hf[p]]; [hi[p], hi[j]] = [hi[j], hi[p]]; j = p; } };
    const pop = () => { const top = hi[0], lf = hf.pop(), li = hi.pop(); if (hf.length) { hf[0] = lf; hi[0] = li; let j = 0; for (;;) { const l = 2 * j + 1, r = l + 1; let m2 = j; if (l < hf.length && hf[l] < hf[m2]) m2 = l; if (r < hf.length && hf[r] < hf[m2]) m2 = r; if (m2 === j) break; [hf[m2], hf[j]] = [hf[j], hf[m2]]; [hi[m2], hi[j]] = [hi[j], hi[m2]]; j = m2; } } return top; };
    gS[s0] = 0; push(0, s0);
    while (hf.length) {
      const i = pop(); if (closed[i]) continue; closed[i] = 1; if (i === t0) break;
      const ix = i % W, iz = (i - ix) / W, h = hh[i];
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dz) continue; const jx = ix + dx, jz = iz + dz; if (jx < 0 || jz < 0 || jx >= W || jz >= D) continue;
        const j = jx + jz * W; if (closed[j]) continue;
        const dh = Math.abs(hh[j] - h);
        const gn = gS[i] + (dx && dz ? 1.414 : 1) * g * (cost[i] + cost[j]) / 2 + (dh <= 1 ? dh * 0.6 : dh * dh * 2.5);
        if (gn < gS[j]) { gS[j] = gn; from[j] = i; push(gn + Math.hypot(X(j) - tx, Z(j) - tz), j); }
      }
    }
    const path = []; for (let i = t0; i >= 0; i = from[i]) { path.push([X(i), Z(i)]); if (i === s0) break; }
    path.reverse(); path[0] = [ax, az]; path[path.length - 1] = [bx, bz];
    return path;
  }
  setSea(y) { this.seaLevel = y; for (let i = 0; i < this.heights.length; i++) if (this.painted[i] !== 2) this.water[i] = this.heights[i] < y ? y : NONE; this.auto(); }

  // ---------- stats & text views ----------
  stats() {
    let mn = Infinity, mx = -Infinity, sum = 0, wet = 0;
    for (let i = 0; i < this.heights.length; i++) { const h = this.heights[i]; mn = Math.min(mn, h); mx = Math.max(mx, h); sum += h; if (this.water[i] !== NONE && this.water[i] > h) wet++; }
    const surf = new Map(); for (let i = 0; i < this.surf.length; i++) { const n = this.palette[this.surf[i]].name; surf.set(n, (surf.get(n) || 0) + 1); }
    return { mn, mx, avg: Math.round(sum / this.heights.length), wetPct: Math.round(100 * wet / this.heights.length), surf: [...surf.entries()].sort((a, b) => b[1] - a[1]) };
  }
  summaryText() {
    const s = this.stats(); const n = this.w * this.d;
    const trees = this.counts().filter(([k]) => /_log$/.test(k)).reduce((a, [, v]) => a + v, 0);
    return `world "${this.name}" ${this.w}x${this.d} (x${this.x0}..${this.x0 + this.w - 1} z${this.z0}..${this.z0 + this.d - 1}), seed ${this.seed}, sea ${this.seaLevel}\n` +
      `height ${s.mn}..${s.mx} avg ${s.avg}, water ${s.wetPct}%, edits ${this.editCount} blocks (${trees} log blocks)\n` +
      `surface: ${s.surf.slice(0, 8).map(([k, v]) => `${k} ${Math.round(100 * v / n)}%`).join(', ')}`;
  }
  /** downsampled ASCII height map: digits = height bands, ~ water, ^ snow, T trees/edits */
  mapText(cols = 64) {
    const step = Math.max(1, Math.ceil(this.w / cols)); const s = this.stats();
    const band = (h) => Math.max(0, Math.min(9, Math.floor((h - s.mn) / Math.max(1, (s.mx - s.mn + 1) / 10))));
    const rows = [];
    for (let z = this.z0; z < this.z0 + this.d; z += step) {
      let r = '';
      for (let x = this.x0; x < this.x0 + this.w; x += step) {
        const c = this.col(x, z), h = this.heights[c];
        let hasEdit = false; for (let y = h + 1; y <= h + 6 && !hasEdit; y++) { const e = this.editIdx(x, y, z); if (e >= 0 && !PLANTS.test(this.palette[e].name) && e !== this.AIR) hasEdit = true; }
        r += this.water[c] > h ? '~' : hasEdit ? 'T' : this.palette[this.surf[c]].name === 'snow' ? '^' : String(band(h));
      }
      rows.push(r);
    }
    return `map ${this.w}x${this.d}, 1 char = ${step}x${step}, rows z${this.z0}→, cols x${this.x0}→; 0-9 = height ${s.mn}..${s.mx}, ~ water, ^ snow, T trees/buildings\n${rows.join('\n')}`;
  }

  /** structure edits (everything that is not terrain, tree or plant) grouped into voxel crops for the viewer */
  structureCrops({ maxCells = 4_000_000 } = {}) {
    const isStruct = (g) => g !== this.AIR && !TREE.test(this.palette[g].name) && !PLANTS.test(this.palette[g].name);
    const chunks = new Map(); // "cx,cz" -> [ymin, ymax]
    for (const [sk, a] of this.edits) {
      const cz = (sk % 4096) - 2048, r = Math.floor(sk / 4096), cy = (r % 64) - 8, cx = Math.floor(r / 64) - 2048;
      for (let i = 0; i < 4096; i++) if (a[i] && isStruct(a[i] - 1)) {
        const y = cy * 16 + (i & 15), k = cx + ',' + cz; const e = chunks.get(k);
        if (!e) chunks.set(k, [y, y]); else { if (y < e[0]) e[0] = y; if (y > e[1]) e[1] = y; }
      }
    }
    // connected groups of chunks (8-neighbourhood) -> one crop each
    const seen = new Set(), crops = []; let cells = 0;
    for (const start of chunks.keys()) {
      if (seen.has(start)) continue;
      const q = [start]; seen.add(start); let a = [1e9, 1e9, 1e9], b = [-1e9, -1e9, -1e9];
      while (q.length) {
        const k = q.pop(); const [cx, cz] = k.split(',').map(Number); const [y0, y1] = chunks.get(k);
        a = [Math.min(a[0], cx * 16), Math.min(a[1], y0), Math.min(a[2], cz * 16)]; b = [Math.max(b[0], cx * 16 + 15), Math.max(b[1], y1), Math.max(b[2], cz * 16 + 15)];
        for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) { const n = (cx + dx) + ',' + (cz + dz); if (chunks.has(n) && !seen.has(n)) { seen.add(n); q.push(n); } }
      }
      a[0] = Math.max(a[0], this.x0); a[2] = Math.max(a[2], this.z0); b[0] = Math.min(b[0], this.x0 + this.w - 1); b[2] = Math.min(b[2], this.z0 + this.d - 1);
      const sx = b[0] - a[0] + 1, sy = b[1] - a[1] + 1, sz = b[2] - a[2] + 1;
      if (cells + sx * sy * sz > maxCells) continue;
      cells += sx * sy * sz;
      const remap = new Map(), pal = [], blocks = new Int16Array(sx * sy * sz).fill(-1);
      let i = 0;
      for (let x = a[0]; x <= b[0]; x++) for (let y = a[1]; y <= b[1]; y++) for (let z = a[2]; z <= b[2]; z++, i++) {
        const g = this.editIdx(x, y, z); if (g < 0 || !isStruct(g)) continue;
        let rr = remap.get(g); if (rr === undefined) { rr = pal.length; pal.push({ name: this.palette[g].name, states: this.palette[g].states }); remap.set(g, rr); }
        blocks[i] = rr;
      }
      crops.push({ min: a, size: [sx, sy, sz], palette: pal, blocks });
    }
    return crops;
  }

  /** compact overview for the 3D viewer: top block + height per column (edits included) */
  overview(step = 1) {
    const W = Math.ceil(this.w / step), D = Math.ceil(this.d / step);
    const top = new Int16Array(W * D), idx = new Uint16Array(W * D), side = new Uint16Array(W * D), wat = new Int16Array(W * D), gnd = new Int16Array(W * D), gidx = new Uint16Array(W * D), wall = new Uint16Array(W * D);
    for (let j = 0; j < D; j++) for (let i = 0; i < W; i++) {
      const x = this.x0 + i * step, z = this.z0 + j * step, c = this.col(x, z), h = this.heights[c];
      let ty = h, ti = this.surf[c];
      for (let y = Math.min(MAX_Y, h + 48); y > h; y--) { const e = this.editIdx(x, y, z); if (e >= 0 && TREE.test(this.palette[e].name)) { ty = y; ti = e; break; } }
      // building walls: first solid, non-roof-shaped block above the ground (gives the column side texture)
      let wi = ti;
      if (ty > h) for (let y = h + 1; y < ty; y++) { const e = this.editIdx(x, y, z); if (e >= 0 && e !== this.AIR) { const n = this.palette[e].name; if (!/stairs|slab|carpet|fence|pane|door|trapdoor|leaves|_log$|lantern|torch|glass|bars|wall$/.test(n) && !PLANTS.test(n)) { wi = e; break; } } }
      const k = j * W + i; top[k] = ty; idx[k] = ti; side[k] = ty === h ? this.fillB[c] : ti; wall[k] = wi; wat[k] = this.water[c] > h ? this.water[c] : NONE; gnd[k] = h; gidx[k] = this.surf[c];
    }
    return { W, D, step, top, idx, side, wat, gnd, gidx, wall };
  }
}
