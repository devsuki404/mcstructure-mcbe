// World overview mesh: one textured column per (downsampled) map cell — top face + exposed cliff sides + water.
import * as THREE from 'three';
import { TINT } from './textures.js';

const NONE = -32768;
const dec = (b64, T) => { const bin = atob(b64); const u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i); return new T(u8.buffer); };

export function decodeWorld(d) {
  return { ...d, top: dec(d.top, Int16Array), idx: dec(d.idx, Uint16Array), side: dec(d.side, Uint16Array), wat: dec(d.wat, Int16Array), gnd: dec(d.gnd, Int16Array), gidx: dec(d.gidx, Uint16Array), wall: d.wall ? dec(d.wall, Uint16Array) : dec(d.idx, Uint16Array) };
}

class Buf {
  constructor() { this.pos = []; this.uv = []; this.col = []; this.idx = []; this.n = 0; }
  quad(ps, r, c, uvScale = [1, 1]) {
    const [u0, v0, u1, v1] = r;
    const uvs = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
    for (let i = 0; i < 4; i++) { this.pos.push(...ps[i]); this.uv.push(...uvs[i]); this.col.push(...c); }
    const b = this.n; this.idx.push(b, b + 1, b + 2, b, b + 2, b + 3); this.n += 4;
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.n > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere(); return g;
  }
}

function tintFor(name) {
  if (name === 'grass_block') return TINT.grass;
  if (/leaves/.test(name) && !/cherry|azalea|pale_oak/.test(name)) return name.includes('birch') ? TINT.birch : name.includes('spruce') ? TINT.spruce : TINT.foliage;
  if (/short_grass|^fern|tall_grass/.test(name)) return TINT.grass;
  return [1, 1, 1];
}

/** w: decoded world overview; anchor: [ax, ay, az] model coords at the world origin of the scene */
export async function buildWorldMesh(w, mesher, tp, anchor) {
  const used = new Set([...w.idx, ...w.side, ...w.gidx, ...w.wall, w.palette.findIndex((p) => p.name === 'dirt')].filter((g) => g >= 0));
  const paths = new Set([tp.key('still_water_grey')]);
  const topTex = new Map(), sideTex = new Map();
  for (const g of used) {
    const n = w.palette[g].name; const f = tp.faces(n);
    // plants on top of a column read better as the ground's grass colour: use their own texture anyway
    topTex.set(g, f.up); sideTex.set(g, f.north || f.up); paths.add(f.up); paths.add(f.north || f.up);
  }
  const atlas = await mesher.ensureAtlas([{ elements: [...paths].map((p) => ({ quad: true, tex: p })) }]);
  const solid = new Buf(), blend = new Buf(), leaf = new Buf();
  const { W, D, step, top, idx, side, wat, gnd, gidx, wall } = w;
  const DIRT = w.palette.findIndex((p) => p.name === 'dirt');
  const [ax, ay, az] = anchor;
  let minTop = Infinity; for (let i = 0; i < top.length; i++) minTop = Math.min(minTop, top[i]);
  const floorY = minTop - 4;
  const T = (i, j) => (i < 0 || j < 0 || i >= W || j >= D ? floorY - 1 : top[j * W + i]);
  const G = (i, j) => (i < 0 || j < 0 || i >= W || j >= D ? floorY - 1 : gnd[j * W + i]);
  const sideTint = (g) => (w.palette[g].name === 'grass_block' ? [1, 1, 1] : tintFor(w.palette[g].name));
  /** vertical side quads between yLo and yHi (block units) on the edges where neighbour height < h */
  const walls = (i, j, h, NH, g, maxUnits, x0, z0, x1, z1) => {
    const sr = atlas.uv(sideTex.get(g)); const st = sideTint(g);
    for (const [ni, nj, a, b, sh] of [[i, j + 1, [x0, z1], [x1, z1], 0.8], [i, j - 1, [x1, z0], [x0, z0], 0.8], [i + 1, j, [x1, z1], [x1, z0], 0.62], [i - 1, j, [x0, z0], [x0, z1], 0.62]]) {
      const nh = Math.max(NH(ni, nj), h - maxUnits); if (nh >= h) continue;
      const cnt = h - nh, units = Math.min(cnt, 24), unit = cnt / units;
      for (let u = 0; u < units; u++) {
        const yb = nh + 1 + u * unit - ay, yt = nh + 1 + (u + 1) * unit - ay;
        solid.quad([[a[0], yb, a[1]], [b[0], yb, b[1]], [b[0], yt, b[1]], [a[0], yt, a[1]]], sr, [st[0] * sh, st[1] * sh, st[2] * sh]);
      }
    }
  };
  const waterTex = atlas.uv(tp.key('still_water_grey'));
  const topQuad = (buf, x0, z0, x1, z1, y, g, ao) => { const t = tintFor(w.palette[g].name); buf.quad([[x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0]], atlas.uv(topTex.get(g)), [t[0] * ao, t[1] * ao, t[2] * ao]); };
  for (let j = 0; j < D; j++) for (let i = 0; i < W; i++) {
    const k = j * W + i, h = gnd[k], t = top[k];
    const x0 = w.x0 + i * step - ax, z0 = w.z0 + j * step - az, x1 = x0 + step, z1 = z0 + step;
    // ground: surface top + cliff sides against lower neighbours (valley shading as cheap AO)
    const nmax = Math.max(G(i - 1, j), G(i + 1, j), G(i, j - 1), G(i, j + 1));
    topQuad(solid, x0, z0, x1, z1, h + 1 - ay, gidx[k], 1 - Math.min(0.35, Math.max(0, nmax - h) * 0.07));
    walls(i, j, h, G, DIRT >= 0 ? DIRT : gidx[k], 1e9, x0, z0, x1, z1);
    if (t > h) {
      const g = idx[k]; const isLeaf = /leaves/.test(w.palette[g].name);
      if (isLeaf) {
        // tree crown: a slab 3 blocks deep floating over the ground (trunks are too thin to show at this scale)
        topQuad(leaf, x0, z0, x1, z1, t + 1 - ay, g, 1);
        walls(i, j, t, (a, b) => (T(a, b) > G(a, b) ? T(a, b) : -1e9), g, 3, x0, z0, x1, z1);
        const yb = Math.max(h + 1, t - 2) - ay; const sr = atlas.uv(topTex.get(g)); const st = tintFor(w.palette[g].name);
        leaf.quad([[x0, yb, z0], [x1, yb, z0], [x1, yb, z1], [x0, yb, z1]], sr, [st[0] * 0.5, st[1] * 0.5, st[2] * 0.5]);
      } else {
        // building / structure: solid column from the ground up, roof block on top, real wall texture on the sides
        topQuad(solid, x0, z0, x1, z1, t + 1 - ay, g, 1);
        walls(i, j, t, (a, b) => { const nt = T(a, b), ng = G(a, b); return nt > ng && !/leaves/.test(w.palette[idx[b * W + a]]?.name || '') ? nt : ng; }, wall[k], 1e9, x0, z0, x1, z1);
      }
    }
    if (wat[k] !== NONE) { const wy = wat[k] + 0.88 - ay; blend.quad([[x0, wy, z1], [x1, wy, z1], [x1, wy, z0], [x0, wy, z0]], waterTex, [TINT.water[0], TINT.water[1], TINT.water[2]]); }
  }
  // far-away overview: mipmapped copy of the atlas avoids sparkle; canopies drawn opaque (no see-through holes)
  const tex = atlas.texture.clone(); tex.needsUpdate = true; tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.NearestFilter; tex.anisotropy = 4;
  const sm = new THREE.Mesh(solid.geometry(), new THREE.MeshBasicMaterial({ map: tex, vertexColors: true, alphaTest: 0.05, side: THREE.DoubleSide }));
  const lm = new THREE.Mesh(leaf.geometry(), new THREE.MeshBasicMaterial({ map: tex, vertexColors: true, side: THREE.DoubleSide }));
  lm.onBeforeRender = () => {};
  const bm = new THREE.Mesh(blend.geometry(), new THREE.MeshBasicMaterial({ map: tex, vertexColors: true, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide }));
  sm.name = 'solid'; bm.name = 'blend'; bm.renderOrder = 1;
  lm.name = 'leaf';
  const grp = new THREE.Group(); grp.add(sm, lm, bm); grp.userData = { faces: (solid.n + blend.n + leaf.n) / 4 };
  return grp;
}
