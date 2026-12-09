// Procedural tree generators. Each returns [[dx,dy,dz,'block[states]'], ...] relative to the trunk base.
// Randomness comes from a seeded rng, so the same seed/position always gives the same tree.
import { rng } from './noise.js';

const L = (wood, axis = 'y') => `${wood}_log[axis=${axis}]`;
function blob(out, cx, cy, cz, r, leaves, r01, holes = 0.12) {
  const ri = Math.ceil(r);
  for (let dy = -ri; dy <= ri; dy++) for (let dx = -ri; dx <= ri; dx++) for (let dz = -ri; dz <= ri; dz++) {
    const d = Math.sqrt(dx * dx + dy * dy * 1.6 + dz * dz);
    if (d > r + 0.3) continue;
    if (d > r - 0.7 && r01() < holes) continue;
    out.push([cx + dx, cy + dy, cz + dz, leaves]);
  }
}
function disc(out, cy, r, leaves, r01, cut = 0.5, cx = 0, cz = 0) {
  const ri = Math.ceil(r);
  for (let dx = -ri; dx <= ri; dx++) for (let dz = -ri; dz <= ri; dz++) {
    const d = Math.hypot(dx, dz); if (d > r + 0.2) continue;
    if (Math.abs(dx) === ri && Math.abs(dz) === ri && r01() < cut) continue;
    out.push([cx + dx, cy, cz + dz, leaves]);
  }
}
const trunk = (out, h, wood, x = 0, z = 0, y0 = 0) => { for (let y = y0; y < y0 + h; y++) out.push([x, y, z, L(wood)]); };

export const TREE_TYPES = {
  oak(r) { const o = [], h = 4 + Math.floor(r() * 3); trunk(o, h, 'oak'); disc(o, h - 2, 2, 'oak_leaves', r); disc(o, h - 1, 2, 'oak_leaves', r, 0.8); disc(o, h, 1, 'oak_leaves', r); disc(o, h + 1, 1, 'oak_leaves', r, 1); return o; },
  birch(r) { const o = [], h = 5 + Math.floor(r() * 3); trunk(o, h, 'birch'); disc(o, h - 2, 2, 'birch_leaves', r, 0.9); disc(o, h - 1, 2, 'birch_leaves', r, 0.9); disc(o, h, 1, 'birch_leaves', r); disc(o, h + 1, 1, 'birch_leaves', r, 1); return o; },
  spruce(r) {
    const o = [], h = 7 + Math.floor(r() * 4); trunk(o, h, 'spruce');
    let rad = 1; for (let y = h; y >= 2; y--) { disc(o, y, rad, 'spruce_leaves', r, 0.6); rad = rad >= 2 + (h > 9 ? 1 : 0) ? 1 : rad + 1; }
    o.push([0, h, 0, 'spruce_leaves'], [0, h + 1, 0, 'spruce_leaves']); return o;
  },
  pine(r) { const o = [], h = 10 + Math.floor(r() * 5); trunk(o, h, 'spruce'); disc(o, h - 3, 2, 'spruce_leaves', r, 0.7); disc(o, h - 2, 1, 'spruce_leaves', r); disc(o, h - 1, 2, 'spruce_leaves', r, 0.8); disc(o, h, 1, 'spruce_leaves', r); o.push([0, h + 1, 0, 'spruce_leaves']); return o; },
  dark_oak(r) {
    const o = [], h = 5 + Math.floor(r() * 3);
    for (const [x, z] of [[0, 0], [1, 0], [0, 1], [1, 1]]) trunk(o, h, 'dark_oak', x, z);
    for (const [y, rad] of [[h - 1, 3.5], [h, 3], [h + 1, 2]]) disc(o, y, rad, 'dark_oak_leaves', r, 0.7, 0.5, 0.5);
    return o.map(([x, y, z, b]) => [Math.round(x), y, Math.round(z), b]);
  },
  big_oak(r) {
    const o = [], h = 8 + Math.floor(r() * 4); trunk(o, h, 'oak');
    const n = 3 + Math.floor(r() * 3);
    for (let i = 0; i < n; i++) {
      const a = r() * Math.PI * 2, y0 = Math.floor(h * (0.45 + r() * 0.4)), len = 2 + Math.floor(r() * 3);
      let x = 0, z = 0, y = y0;
      for (let s = 1; s <= len; s++) { x = Math.round(Math.cos(a) * s); z = Math.round(Math.sin(a) * s); y = y0 + Math.floor(s / 2); o.push([x, y, z, L('oak', Math.abs(Math.cos(a)) > Math.abs(Math.sin(a)) ? 'x' : 'z')]); }
      blob(o, x, y + 1, z, 2.2, 'oak_leaves', r);
    }
    blob(o, 0, h, 0, 2.6, 'oak_leaves', r); return o;
  },
  jungle(r) { const o = [], h = 10 + Math.floor(r() * 7); trunk(o, h, 'jungle'); blob(o, 0, h, 0, 3, 'jungle_leaves', r, 0.2); disc(o, h - 3, 2, 'jungle_leaves', r, 0.9); return o; },
  acacia(r) {
    const o = [], h = 4 + Math.floor(r() * 2); trunk(o, h, 'acacia');
    const dx = r() < 0.5 ? 1 : -1, dz = r() < 0.5 ? 1 : 0; let x = 0, z = 0, y = h;
    for (let s = 0; s < 2 + Math.floor(r() * 2); s++) { x += dx; z += dz; o.push([x, y, z, L('acacia')]); y++; }
    disc(o, y, 3, 'acacia_leaves', r, 0.9, x, z); disc(o, y + 1, 1.5, 'acacia_leaves', r, 0.9, x, z); return o;
  },
  cherry(r) {
    const o = [], h = 4 + Math.floor(r() * 3); trunk(o, h, 'cherry');
    for (const s of [-1, 1]) { o.push([s, h - 1, 0, L('cherry', 'x')], [2 * s, h, 0, L('cherry', 'x')]); blob(o, 2 * s, h + 1, 0, 2.4, 'cherry_leaves', r, 0.15); }
    blob(o, 0, h + 1, 0, 2.6, 'cherry_leaves', r, 0.15); return o;
  },
  dead(r) { const o = [], h = 3 + Math.floor(r() * 3); trunk(o, h, 'oak'); o.push([1, h - 1, 0, L('oak', 'x')], [-1, h - 2, 0, L('oak', 'x')]); return o; },
  bush(r) { const o = [[0, 0, 0, L('oak')]]; blob(o, 0, 0, 0, 1.3 + r() * 0.4, 'oak_leaves', r, 0.25); return o; },
  // --- added: research-based shapes (trunk + branches + airy canopy, roots on big trees)
  mega_spruce(r) {
    const o = [], h = 18 + Math.floor(r() * 8);
    for (const [x, z] of [[0, 0], [1, 0], [0, 1], [1, 1]]) trunk(o, h, 'spruce', x, z);
    for (const [x, z] of [[-1, 0], [2, 1], [0, 2], [1, -1]]) if (r() < 0.7) o.push([x, 0, z, 'podzol']);
    let rad = 1.5;
    for (let y = h + 1; y >= Math.floor(h * 0.35); y--) { disc(o, y, rad, 'spruce_leaves', r, 0.6, 0.5, 0.5); rad = (h - y) % 3 === 2 ? Math.min(rad + 0.9, 5) : Math.max(1.5, rad - 0.6); }
    return o.map(([x, y, z, b]) => [Math.round(x), y, Math.round(z), b]);
  },
  fir(r) { const o = [], h = 9 + Math.floor(r() * 5); trunk(o, h, 'spruce'); for (let y = 2; y <= h; y++) disc(o, y, Math.max(0.6, (h - y) * 0.32 + 0.6), 'spruce_leaves', r, 0.5); o.push([0, h + 1, 0, 'spruce_leaves']); return o; },
  tall_birch(r) { const o = [], h = 9 + Math.floor(r() * 4); trunk(o, h, 'birch'); for (let y = h - 4; y <= h; y++) disc(o, y, y >= h - 1 ? 1 : 1.8, 'birch_leaves', r, 0.8); o.push([0, h + 1, 0, 'birch_leaves']); return o; },
  willow(r) {
    const o = [], h = 6 + Math.floor(r() * 2); trunk(o, h, 'oak');
    blob(o, 0, h, 0, 3.2, 'oak_leaves', r, 0.18);
    // drooping curtains of leaves + vines from the canopy rim
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 7) {
      const x = Math.round(Math.cos(a) * 3.3), z = Math.round(Math.sin(a) * 3.3); const len = 2 + Math.floor(r() * 4);
      for (let y = h - 1; y > h - 1 - len && y > 0; y--) o.push([x, y, z, y === h - 1 || r() < 0.6 ? 'oak_leaves' : `vine[facing=${Math.abs(x) > Math.abs(z) ? (x > 0 ? 'east' : 'west') : (z > 0 ? 'south' : 'north')}]`]);
    }
    return o;
  },
  swamp_oak(r) {
    const o = [], h = 5 + Math.floor(r() * 3); trunk(o, h, 'oak');
    disc(o, h - 2, 3, 'oak_leaves', r, 0.7); disc(o, h - 1, 3, 'oak_leaves', r, 0.9); disc(o, h, 2, 'oak_leaves', r); disc(o, h + 1, 1, 'oak_leaves', r, 1);
    for (const [x, z, f] of [[-4, 0, 'west'], [4, 0, 'east'], [0, -4, 'north'], [0, 4, 'south']]) { const len = 1 + Math.floor(r() * 3); for (let y = h - 2; y > h - 2 - len; y--) o.push([x, y, z, `vine[facing=${f}]`]); }
    return o;
  },
  palm(r) {
    const o = [], h = 7 + Math.floor(r() * 4); const lean = r() < 0.5 ? [1, 0] : [0, 1]; const sgn = r() < 0.5 ? -1 : 1;
    let x = 0, z = 0;
    for (let y = 0; y < h; y++) { if (y > 2 && y % 3 === 0) { x += lean[0] * sgn; z += lean[1] * sgn; } o.push([x, y, z, L('jungle')]); }
    o.push([x, h, z, 'jungle_leaves']);
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
      const len = dx && dz ? 2 : 3;
      for (let k = 1; k <= len; k++) o.push([x + dx * k, h - (k === len ? 1 : 0), z + dz * k, 'jungle_leaves']);
    }
    if (r() < 0.5) o.push([x + 1, h - 1, z, 'cocoa[facing=west]']);
    return o;
  },
  mangrove(r) {
    const o = [], h = 6 + Math.floor(r() * 3), base = 2;
    for (let y = base; y < base + h; y++) o.push([0, y, 0, L('mangrove')]);
    // arching roots down to the ground on all sides
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1]]) { o.push([dx, base, dz, 'mangrove_roots'], [dx * 2, base - 1, dz * 2, 'mangrove_roots'], [dx * 2, 0, dz * 2, 'muddy_mangrove_roots']); if (Math.abs(dx) + Math.abs(dz) === 1) o.push([dx * 2, base, dz * 2, 'mangrove_roots']); }
    o.push([0, 0, 0, 'mangrove_roots'], [0, 1, 0, 'mangrove_roots']);
    blob(o, 0, base + h, 0, 2.8, 'mangrove_leaves', r, 0.18);
    return o;
  },
  pale_oak(r) {
    const o = [], h = 6 + Math.floor(r() * 3);
    for (const [x, z] of [[0, 0], [1, 0], [0, 1], [1, 1]]) trunk(o, h, 'pale_oak', x, z);
    for (const [y, rad] of [[h - 1, 3.4], [h, 3], [h + 1, 2]]) disc(o, y, rad, 'pale_oak_leaves', r, 0.7, 0.5, 0.5);
    for (let i = 0; i < 6; i++) { const a = r() * Math.PI * 2; const x = Math.round(0.5 + Math.cos(a) * 3), z = Math.round(0.5 + Math.sin(a) * 3); o.push([x, h - 2, z, 'pale_hanging_moss']); }
    return o.map(([x, y, z, b]) => [Math.round(x), y, Math.round(z), b]);
  },
  mushroom_red(r) {
    const o = [], h = 5 + Math.floor(r() * 3); for (let y = 0; y < h; y++) o.push([0, y, 0, 'mushroom_stem']);
    for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) { if (Math.abs(dx) === 2 && Math.abs(dz) === 2) continue; o.push([dx, h, dz, 'red_mushroom_block']); if (Math.abs(dx) === 2 || Math.abs(dz) === 2) o.push([dx, h - 1, dz, 'red_mushroom_block'], [dx, h - 2, dz, 'red_mushroom_block']); }
    return o;
  },
  mushroom_brown(r) {
    const o = [], h = 4 + Math.floor(r() * 3); for (let y = 0; y < h; y++) o.push([0, y, 0, 'mushroom_stem']);
    for (let dx = -3; dx <= 3; dx++) for (let dz = -3; dz <= 3; dz++) { if (Math.abs(dx) === 3 && Math.abs(dz) === 3) continue; o.push([dx, h, dz, 'brown_mushroom_block']); }
    return o;
  },
  azalea(r) { const o = []; trunk(o, 2, 'oak'); blob(o, 0, 2, 0, 1.8, 'azalea_leaves', r, 0.2); for (let i = 0; i < 4; i++) o.push([Math.round(r() * 2 - 1), 2 + Math.round(r() * 2 - 1), Math.round(r() * 2 - 1), 'azalea_leaves_flowered']); return o; },
};

/** generate a tree; logs win over leaves where they overlap */
export function genTree(type, seed) {
  const fn = TREE_TYPES[type];
  if (!fn) throw new Error(`tree type: ${Object.keys(TREE_TYPES).join('|')}`);
  const parts = fn(rng(seed));
  const map = new Map();
  for (const p of parts) { const k = `${p[0]},${p[1]},${p[2]}`; const cur = map.get(k); if (!cur || (/_log/.test(p[3]) && !/_log/.test(cur[3]))) map.set(k, p); }
  return [...map.values()];
}
