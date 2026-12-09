// Token-cheap text views of a model for verification by the LLM.
import { unpackKey, packKey } from './structure.js';
import { isAir, getFacing, stripNs } from './blocks.js';

const CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789@$%&*+=?!<>~^';

export function summary(model, top = 25) {
  const { min, max } = model.bounds();
  const sz = model.size();
  const counts = model.counts().filter(([n]) => !isAir(n));
  const lines = [
    `model "${model.name}" size ${sz.join('x')} (x${min[0]}..${max[0]} y${min[1]}..${max[1]} z${min[2]}..${max[2]}), ${model.nonAirCount()} blocks, ${counts.length} types`,
    counts.slice(0, top).map(([n, c]) => `${n}:${c}`).join(' ') + (counts.length > top ? ` +${counts.length - top} more` : ''),
  ];
  return lines.join('\n');
}

function legendFor(entries) {
  // entries: Map paletteName -> char
  return [...entries.entries()].map(([n, c]) => `${c}=${n}`).join(' ');
}

const ARROW = { north: '^', south: 'v', east: '>', west: '<' };

/**
 * ASCII slice. axis 'y' = top-down layer at level (rows=z, cols=x).
 * axis 'z' = front view (rows=y top→down, cols=x); axis 'x' = side (rows=y, cols=z).
 * opts.states: show stairs/door facing via arrows in legend keys.
 */
export function slice(model, axis = 'y', level = 0, { region = null, max = 96 } = {}) {
  const { min, max: mx } = model.bounds();
  const lo = region ? region[0] : min, hi = region ? region[1] : mx;
  const map = new Map(); let ci = 0;
  const charOf = (b) => {
    const key = b.name + (getFacing(b.name, b.states) && /stairs|door|trapdoor/.test(b.name) ? ':' + getFacing(b.name, b.states) : '');
    let c = map.get(key);
    if (!c) { c = CHARS[ci++ % CHARS.length]; map.set(key, c); }
    return c;
  };
  const rows = [];
  if (axis === 'y') {
    const z0 = lo[2], z1 = Math.min(hi[2], z0 + max - 1), x0 = lo[0], x1 = Math.min(hi[0], x0 + max - 1);
    for (let z = z0; z <= z1; z++) {
      let r = '';
      for (let x = x0; x <= x1; x++) { const b = model.get(x, level, z); r += !b ? '.' : isAir(b.name) ? '_' : charOf(b); }
      rows.push(r);
    }
    return `layer y=${level} rows z${z0}..${z1}, cols x${x0}..${x1} ('.'=void '_'=air)\n${rows.join('\n')}\n${legendFor(map)}`;
  }
  const horiz = axis === 'z' ? 0 : 2;
  const a0 = lo[horiz], a1 = Math.min(hi[horiz], a0 + max - 1);
  for (let y = Math.min(hi[1], lo[1] + max - 1); y >= lo[1]; y--) {
    let r = '';
    for (let h = a0; h <= a1; h++) {
      const b = axis === 'z' ? model.get(h, y, level) : model.get(level, y, h);
      r += !b ? '.' : isAir(b.name) ? '_' : charOf(b);
    }
    rows.push(r);
  }
  return `slice ${axis}=${level} rows y top→down, cols ${axis === 'z' ? 'x' : 'z'}${a0}..${a1}\n${rows.join('\n')}\n${legendFor(map)}`;
}

/** Height map / top-down projection of the highest non-air block (cheap overview). */
export function topView(model, max = 96) {
  const { min, max: mx } = model.bounds();
  const map = new Map(); let ci = 0;
  const rows = [];
  for (let z = min[2]; z <= Math.min(mx[2], min[2] + max - 1); z++) {
    let r = '';
    for (let x = min[0]; x <= Math.min(mx[0], min[0] + max - 1); x++) {
      let ch = '.';
      for (let y = mx[1]; y >= min[1]; y--) {
        const b = model.get(x, y, z);
        if (b && !isAir(b.name)) { let c = map.get(b.name); if (!c) { c = CHARS[ci++ % CHARS.length]; map.set(b.name, c); } ch = c; break; }
      }
      r += ch;
    }
    rows.push(r);
  }
  return `top view (highest block), rows z${min[2]}.., cols x${min[0]}..\n${rows.join('\n')}\n${legendFor(map)}`;
}

/** List blocks in a small region as "x,y,z name[states]" lines. */
export function listRegion(model, p1, p2, limit = 200) {
  const out = [];
  for (let x = Math.min(p1[0], p2[0]); x <= Math.max(p1[0], p2[0]); x++)
    for (let y = Math.min(p1[1], p2[1]); y <= Math.max(p1[1], p2[1]); y++)
      for (let z = Math.min(p1[2], p2[2]); z <= Math.max(p1[2], p2[2]); z++) {
        const b = model.get(x, y, z);
        if (b && !isAir(b.name)) { out.push(`${x},${y},${z} ${b.key}`); if (out.length >= limit) return out.join('\n') + '\n…(limit)'; }
      }
  return out.join('\n') || '(empty)';
}
