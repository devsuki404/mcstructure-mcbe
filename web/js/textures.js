// Resource-pack texture resolution + atlas building (PNG + TGA).
import * as THREE from 'three';

import { SERVER } from './server.js';
const RP = SERVER + '/rp/';
const TILE = 16;

export const TINT = {
  grass: [0.49, 0.74, 0.36],
  foliage: [0.38, 0.65, 0.22],
  birch: [0.5, 0.65, 0.33],
  spruce: [0.38, 0.6, 0.38],
  water: [0.25, 0.46, 0.89],
  vine: [0.38, 0.65, 0.22],
  lily: [0.13, 0.5, 0.19],
};

// RP blocks.json name fixes (data name → RP name)
const RP_ALIAS = { grass_block: 'grass', terracotta: 'hardened_clay', iron_chain: 'chain', sea_lantern: 'seaLantern', underwater_torch: 'torch', colored_torch_red: 'torch', colored_torch_blue: 'torch', colored_torch_green: 'torch', colored_torch_purple: 'torch', trip_wire: 'tripWire', invisible_bedrock: 'invisibleBedrock', moving_block: 'movingBlock', piston_arm_collision: 'pistonArmCollision', sticky_piston_arm_collision: 'stickyPistonArmCollision' };

function stripJsonComments(t) { return t.replace(/^\s*\/\/.*$/gm, ''); }

const okText = (r) => { if (!r.ok) throw new Error('resource pack not installed (npm run setup)'); return r.text(); };

export class TexturePack {
  constructor() { this.blocks = null; this.terrain = null; this.tiles = new Map(); this.pending = new Map(); this.list = []; }

  async init() {
    const [b, t] = await Promise.all([
      fetch(RP + 'blocks.json').then(okText),
      fetch(RP + 'textures/terrain_texture.json').then(okText),
    ]);
    this.blocks = JSON.parse(stripJsonComments(b));
    this.terrain = JSON.parse(stripJsonComments(t)).texture_data;
  }

  rpEntry(name) {
    if (this.blocks[name]) return this.blocks[name];
    if (RP_ALIAS[name] && this.blocks[RP_ALIAS[name]]) return this.blocks[RP_ALIAS[name]];
    if (name.startsWith('hard_') && this.blocks[name.slice(5)]) return this.blocks[name.slice(5)];
    // heuristics for derived shapes
    const tries = [];
    const base = name.replace(/_(stairs|slab|double_slab|wall|fence|fence_gate|button|pressure_plate|trapdoor|door)$/, '');
    tries.push(base, base + 's', base + '_planks', base + '_block', base.replace(/_brick$/, '_bricks'));
    for (const t of tries) if (this.blocks[t]) return this.blocks[t];
    return null;
  }

  /** Pick the texture path for a terrain key, choosing the best-matching array variant for the block name. */
  terrainPath(key, blockName) {
    const e = this.terrain[key];
    if (!e) {
      // sometimes blocks.json points straight at a file name
      return { path: 'textures/blocks/' + key, overlay: null };
    }
    let t = e.textures;
    const norm = (v) => (typeof v === 'string' ? { path: v } : v);
    if (Array.isArray(t)) {
      if (t.length === 1) t = t[0];
      else {
        const tokens = blockName.split('_').filter((x) => x.length > 1 && !['block', 'stairs', 'slab', 'door', 'trapdoor', 'fence', 'wall', 'gate', 'button', 'double'].includes(x));
        let best = t[0], bestScore = -1;
        for (const v of t) {
          const p = norm(v).path.split('/').pop();
          let s = 0;
          for (const tok of tokens) if (p.includes(tok)) s += tok.length;
          if (blockName === 'wooden_door' || blockName === 'trapdoor') s = 0;
          if (s > bestScore) { bestScore = s; best = v; }
        }
        t = best;
      }
    }
    t = norm(t);
    return { path: t.path, overlay: t.overlay_color || t.tint_color || null };
  }

  /** Return { up, down, north, south, east, west } texture paths for a block. */
  faces(name) {
    const e = this.rpEntry(name);
    const out = {};
    const tex = e?.textures;
    const dirs = ['up', 'down', 'north', 'south', 'east', 'west'];
    if (!tex) { for (const d of dirs) out[d] = 'textures/blocks/' + name; return out; }
    if (typeof tex === 'string') { const p = this.terrainPath(tex, name).path; for (const d of dirs) out[d] = p; return out; }
    for (const d of dirs) {
      const key = tex[d] || (d === 'up' || d === 'down' ? tex[d] || tex.side : tex.side) || tex.up || Object.values(tex)[0];
      out[d] = this.terrainPath(key, name).path;
    }
    return out;
  }

  /** Texture for growth/age stage idx of n (crops). */
  indexed(name, idx, n) {
    const e = this.rpEntry(name);
    const key = typeof e?.textures === 'string' ? e.textures : e?.textures?.up || e?.textures?.side;
    const t = key && this.terrain[key]?.textures;
    if (!Array.isArray(t)) return this.faces(name).up;
    const v = t[Math.min(t.length - 1, Math.floor((idx * t.length) / n))];
    return typeof v === 'string' ? v : v.path;
  }

  /** Direct texture path for a terrain key (used by models for special parts). */
  key(k, blockName = '') { return this.terrainPath(k, blockName).path; }

  async loadImage(path) {
    if (this.tiles.has(path)) return this.tiles.get(path);
    if (this.pending.has(path)) return this.pending.get(path);
    const p = (async () => {
      let img = null;
      try {
        const r = await fetch(SERVER + '/rptex/' + path);
        if (r.ok) {
          const buf = new Uint8Array(await r.arrayBuffer());
          if (buf[0] === 0x89 && buf[1] === 0x50) img = await decodePNG(buf);
          else img = decodeTGA(buf);
          if (/grass_side$/.test(path) && !/snow/.test(path)) tintAlphaOverlay(img, TINT.grass);
        }
      } catch (e) { console.warn('texture', path, e); }
      if (!img) img = missingTexture();
      const fr = firstFrame(img);
      this.tiles.set(path, fr);
      return fr;
    })();
    this.pending.set(path, p);
    return p;
  }

  /** Build an atlas texture for the given paths. Returns { texture, uv(path) -> [u0,v0,u1,v1], hasAlpha(path) } */
  async buildAtlas(paths) {
    const list = [...new Set(paths)];
    await Promise.all(list.map((p) => this.loadImage(p)));
    const n = list.length + 1;
    const cols = Math.ceil(Math.sqrt(n));
    const size = THREE.MathUtils.ceilPowerOfTwo(cols * TILE);
    const perRow = size / TILE;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    const map = new Map();
    const alpha = new Map();
    const place = (p, img, i) => {
      const cx = (i % perRow) * TILE, cy = Math.floor(i / perRow) * TILE;
      const c2 = scaleTo(img, TILE);
      ctx.putImageData(c2, cx, cy);
      map.set(p, [cx / size, 1 - (cy + TILE) / size, (cx + TILE) / size, 1 - cy / size]);
      let semi = 0, cut = 0;
      for (let j = 3; j < c2.data.length; j += 4) { const a = c2.data[j]; if (a === 0) cut++; else if (a < 250) semi++; }
      alpha.set(p, semi > 4 ? 'blend' : cut > 0 ? 'cutout' : 'opaque');
    };
    place('__missing', missingTexture(), 0);
    list.forEach((p, i) => place(p, this.tiles.get(p), i + 1));
    const texture = new THREE.CanvasTexture(canvas);
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    texture.generateMipmaps = false;
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.flipY = true;
    return { texture, canvas, uv: (p) => map.get(p) || map.get('__missing'), alpha: (p) => alpha.get(p) || 'opaque', size };
  }
}

function missingTexture() {
  const d = new ImageData(TILE, TILE);
  for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
    const i = (y * TILE + x) * 4; const m = (x < 8) !== (y < 8);
    d.data[i] = m ? 248 : 0; d.data[i + 1] = 0; d.data[i + 2] = m ? 248 : 0; d.data[i + 3] = 255;
  }
  return d;
}

function firstFrame(img) {
  if (img.height <= img.width) return img;
  const w = img.width; const out = new ImageData(w, w);
  out.data.set(img.data.subarray(0, w * w * 4));
  return out;
}

function scaleTo(img, s) {
  if (img.width === s && img.height === s) return img;
  const out = new ImageData(s, s);
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    const sx = Math.floor(x * img.width / s), sy = Math.floor(y * img.height / s);
    const si = (sy * img.width + sx) * 4, di = (y * s + x) * 4;
    out.data[di] = img.data[si]; out.data[di + 1] = img.data[si + 1]; out.data[di + 2] = img.data[si + 2]; out.data[di + 3] = img.data[si + 3];
  }
  return out;
}

function tintAlphaOverlay(img, tint) {
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] > 128) { d[i] *= tint[0]; d[i + 1] *= tint[1]; d[i + 2] *= tint[2]; }
    d[i + 3] = 255;
  }
}

async function decodePNG(buf) {
  const bmp = await createImageBitmap(new Blob([buf], { type: 'image/png' }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = c.getContext('2d');
  ctx.drawImage(bmp, 0, 0);
  return ctx.getImageData(0, 0, bmp.width, bmp.height);
}

export function decodeTGA(buf) {
  const idLen = buf[0], cmapType = buf[1], type = buf[2];
  const cmapLen = buf[5] | (buf[6] << 8), cmapDepth = buf[7];
  const w = buf[12] | (buf[13] << 8), h = buf[14] | (buf[15] << 8), bpp = buf[16], desc = buf[17];
  let o = 18 + idLen + (cmapType ? cmapLen * (cmapDepth >> 3) : 0);
  const px = bpp >> 3;
  const out = new ImageData(w, h);
  const d = out.data;
  const topDown = (desc & 0x20) !== 0;
  const rle = type === 10 || type === 11;
  const gray = type === 3 || type === 11;
  let i = 0; const total = w * h;
  const write = (src) => {
    const x = i % w, y = Math.floor(i / w);
    const row = topDown ? y : h - 1 - y;
    const di = (row * w + x) * 4;
    if (gray) { d[di] = d[di + 1] = d[di + 2] = buf[src]; d[di + 3] = px === 2 ? buf[src + 1] : 255; }
    else { d[di] = buf[src + 2]; d[di + 1] = buf[src + 1]; d[di + 2] = buf[src]; d[di + 3] = px === 4 ? buf[src + 3] : 255; }
    i++;
  };
  if (!rle) { while (i < total) { write(o); o += px; } }
  else {
    while (i < total) {
      const hdr = buf[o++]; const n = (hdr & 0x7f) + 1;
      if (hdr & 0x80) { for (let k = 0; k < n && i < total; k++) write(o); o += px; }
      else { for (let k = 0; k < n && i < total; k++) { write(o); o += px; } }
    }
  }
  return out;
}
