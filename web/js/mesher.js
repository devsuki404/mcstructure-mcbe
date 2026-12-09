// Dense structure → THREE meshes (solid+cutout, blend). Face culling + simple AO.
import * as THREE from 'three';
import { buildModel, collectTextures, autoUV } from './models.js';
import { TINT } from './textures.js';

const SHADE = { up: 1, down: 0.5, north: 0.8, south: 0.8, east: 0.62, west: 0.62 };
const NORMAL = { up: [0, 1, 0], down: [0, -1, 0], north: [0, 0, -1], south: [0, 0, 1], east: [1, 0, 0], west: [-1, 0, 0] };
const AO_LEVEL = [0.5, 0.68, 0.84, 1];

function corners(dir, f, t) {
  const [x0, y0, z0] = f, [x1, y1, z1] = t;
  switch (dir) {
    case 'north': return [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]];
    case 'south': return [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
    case 'east': return [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]];
    case 'west': return [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]];
    case 'up': return [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]];
    case 'down': return [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]];
  }
}

class Buf {
  constructor() { this.pos = []; this.uv = []; this.col = []; this.idx = []; this.n = 0; }
  quad(ps, uvs, cols) {
    for (let i = 0; i < 4; i++) { this.pos.push(ps[i][0], ps[i][1], ps[i][2]); this.uv.push(uvs[i][0], uvs[i][1]); this.col.push(cols[i][0], cols[i][1], cols[i][2]); }
    const b = this.n;
    // flip diagonal for nicer AO interpolation
    const a0 = cols[0][0] + cols[2][0], a1 = cols[1][0] + cols[3][0];
    if (a0 < a1) this.idx.push(b + 1, b + 2, b + 3, b + 1, b + 3, b);
    else this.idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    this.n += 4;
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.n > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    return g;
  }
}

export class Mesher {
  constructor(tp) { this.tp = tp; this.modelCache = new Map(); this.atlas = null; this.atlasPaths = new Set(); }

  modelFor(p) {
    const key = p.name + JSON.stringify(p.states);
    if (this.modelCache.has(key)) return this.modelCache.get(key);
    let m = null;
    try { m = buildModel(p, this.tp); } catch (e) { console.warn('model', p.name, e); m = null; }
    this.modelCache.set(key, m);
    return m;
  }

  async ensureAtlas(models) {
    const need = new Set();
    for (const m of models) collectTextures(m, need);
    let missing = false;
    for (const p of need) if (!this.atlasPaths.has(p)) { missing = true; break; }
    if (!missing && this.atlas) return this.atlas;
    for (const p of need) this.atlasPaths.add(p);
    if (this.atlas) this.atlas.texture.dispose();
    this.atlas = await this.tp.buildAtlas([...this.atlasPaths]);
    return this.atlas;
  }

  /**
   * data: { size:[sx,sy,sz], palette:[{name,states}], blocks: Int32Array|Array, water?: same }
   * opts: { yMax, ao }
   */
  async build(data, opts = {}) {
    const [sx, sy, sz] = data.size;
    const models = data.palette.map((p) => this.modelFor(p));
    const waterModel = this.modelFor({ name: 'water', states: {} });
    const atlas = await this.ensureAtlas([...models, waterModel]);
    const blocks = data.blocks, water = data.water;
    const yMax = opts.yMax ?? sy - 1, yMin = opts.yMin ?? 0;
    const ao = opts.ao !== false;
    const idx = (x, y, z) => (x * sy + y) * sz + z;
    const at = (x, y, z) => {
      if (x < 0 || y < yMin || z < 0 || x >= sx || y > yMax || z >= sz) return -1;
      return blocks[idx(x, y, z)];
    };
    const fullAt = (x, y, z) => { const v = at(x, y, z); return v >= 0 && models[v] && models[v].full; };
    const liquidAt = (x, y, z, kind) => {
      const v = at(x, y, z);
      if (v >= 0 && models[v]?.liquid === kind) return true;
      if (kind === 'water' && water && x >= 0 && y >= yMin && z >= 0 && x < sx && y <= yMax && z < sz && water[idx(x, y, z)] >= 0) return true;
      return false;
    };
    const solid = new Buf(), blend = new Buf();
    const ox = -sx / 2, oz = -sz / 2;
    let faces = 0;

    const emit = (m, x, y, z, pIndex) => {
      const out = m.layer === 'blend' ? blend : solid;
      for (const el of m.elements) {
        if (el.quad) {
          const r = atlas.uv(el.tex);
          const ps = el.quad.map(([a, b, c]) => [x + ox + a / 16, y + b / 16, z + oz + c / 16]);
          let uvs = [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]];
          if (el.uv) { // sub-rectangle of the texture, in 0..16 pixel space (v down)
            const du = (r[2] - r[0]) / 16, dv = (r[3] - r[1]) / 16;
            const u0 = r[0] + el.uv[0] * du, u1 = r[0] + el.uv[2] * du, vT = r[3] - el.uv[1] * dv, vB = r[3] - el.uv[3] * dv;
            uvs = [[u0, vB], [u1, vB], [u1, vT], [u0, vT]];
          }
          const t = el.tint || [1, 1, 1]; const s = 0.9;
          const c = [t[0] * s, t[1] * s, t[2] * s];
          out.quad(ps, uvs, [c, c, c, c]);
          faces++;
          continue;
        }
        const isFullEl = el.from[0] === 0 && el.from[1] === 0 && el.from[2] === 0 && el.to[0] === 16 && el.to[1] === 16 && el.to[2] === 16;
        for (const [dir, f] of Object.entries(el.faces)) {
          let fTo = el.to;
          if (f.cull) {
            const n = NORMAL[f.cull];
            const nx = x + n[0], ny = y + n[1], nz = z + n[2];
            if (fullAt(nx, ny, nz)) continue;
            if (m.cullSame) { const v = at(nx, ny, nz); if (v >= 0 && data.palette[v].name === data.palette[pIndex].name) continue; }
            if (m.liquid && liquidAt(nx, ny, nz, m.liquid)) continue;
          }
          // liquid surface: full height if same liquid above
          if (m.liquid && liquidAt(x, y + 1, z, m.liquid)) {
            fTo = [el.to[0], 16, el.to[2]];
            if (dir === 'up') continue;
          }
          const ps = corners(dir, el.from, fTo).map(([a, b, c]) => [x + ox + a / 16, y + b / 16, z + oz + c / 16]);
          const uvp = f.uv || autoUV(dir, el.from, fTo);
          const r = atlas.uv(f.tex);
          const du = (r[2] - r[0]) / 16, dv = (r[3] - r[1]) / 16;
          const u0 = r[0] + uvp[0] * du, u1 = r[0] + uvp[2] * du;
          const vTop = r[3] - uvp[1] * dv, vBot = r[3] - uvp[3] * dv;
          const uvs = [[u0, vBot], [u1, vBot], [u1, vTop], [u0, vTop]];
          let tint = f.tint || (m.grassTop && dir === 'up' ? TINT.grass : null) || [1, 1, 1];
          const sh = SHADE[dir];
          let cols;
          if (ao && isFullEl && f.cull && m.cubeLike) {
            const n = NORMAL[dir];
            const cs = corners(dir, [0, 0, 0], [1, 1, 1]);
            cols = cs.map((c) => {
              const off = [c[0] ? 1 : -1, c[1] ? 1 : -1, c[2] ? 1 : -1];
              const axes = [0, 1, 2].filter((a) => n[a] === 0);
              const base = [x + n[0], y + n[1], z + n[2]];
              const s1 = [...base]; s1[axes[0]] += off[axes[0]];
              const s2 = [...base]; s2[axes[1]] += off[axes[1]];
              const cc = [...base]; cc[axes[0]] += off[axes[0]]; cc[axes[1]] += off[axes[1]];
              const a = fullAt(...s1) ? 1 : 0, b = fullAt(...s2) ? 1 : 0, d = fullAt(...cc) ? 1 : 0;
              const lvl = a && b ? 0 : 3 - (a + b + d);
              const k = sh * AO_LEVEL[lvl];
              return [tint[0] * k, tint[1] * k, tint[2] * k];
            });
          } else {
            const c = [tint[0] * sh, tint[1] * sh, tint[2] * sh];
            cols = [c, c, c, c];
          }
          out.quad(ps, uvs, cols);
          faces++;
        }
      }
    };

    for (let x = 0; x < sx; x++) for (let y = yMin; y <= Math.min(yMax, sy - 1); y++) for (let z = 0; z < sz; z++) {
      const i = idx(x, y, z);
      const v = blocks[i];
      if (v >= 0) { const m = models[v]; if (m) emit(m, x, y, z, v); }
      if (water && water[i] >= 0 && !(v >= 0 && models[v]?.liquid)) emit(waterModel, x, y, z, v);
    }

    const solidMat = new THREE.MeshBasicMaterial({ map: atlas.texture, vertexColors: true, alphaTest: 0.5, side: THREE.DoubleSide });
    const blendMat = new THREE.MeshBasicMaterial({ map: atlas.texture, vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, opacity: 0.85 });
    const group = new THREE.Group();
    const sm = new THREE.Mesh(solid.geometry(), solidMat); sm.name = 'solid';
    const bm = new THREE.Mesh(blend.geometry(), blendMat); bm.name = 'blend'; bm.renderOrder = 1;
    group.add(sm, bm);
    group.userData = { faces, offset: [ox, 0, oz] };
    return group;
  }
}
