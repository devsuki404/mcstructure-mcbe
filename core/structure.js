// Structure model (sparse, growable) + .mcstructure read/write.
import { readNBT, writeNBT, simplify, nbt, T } from './nbt.js';
import {
  blockKey, stripNs, getBlockInfo, blockDataVersion, isAir, isStairs, isFence, isFenceGate, isWall, isPane,
  getFacing, DIRS, CW, CCW, OPP,
} from './blocks.js';

const OFF = 2048, SPAN = 4096;
export const packKey = (x, y, z) => ((x + OFF) * SPAN + (y + OFF)) * SPAN + (z + OFF);
export const unpackKey = (k) => {
  const z = (k % SPAN) - OFF; k = Math.floor(k / SPAN);
  const y = (k % SPAN) - OFF; const x = Math.floor(k / SPAN) - OFF;
  return [x, y, z];
};

export class Model {
  constructor(name = 'untitled') {
    this.name = name;
    this.palette = [];            // [{ name, states, key }]
    this.paletteIndex = new Map(); // key -> idx
    this.blocks = new Map();       // packed pos -> palette idx (includes explicit air)
    this.water = new Map();        // packed pos -> palette idx (layer 2, e.g. waterlogging)
    this.blockEntities = new Map(); // packed pos -> tagged NBT compound value
    this.entities = [];            // tagged NBT compounds (kept from loaded files)
    this.fixedSize = null;         // [sx,sy,sz] for loaded structures (keeps empty borders)
    this.origin = [0, 0, 0];
    this.version = 0;              // bumps on every change
  }

  intern(name, states = {}) {
    const key = blockKey(name, states);
    let i = this.paletteIndex.get(key);
    if (i === undefined) {
      i = this.palette.length;
      this.palette.push({ name: stripNs(name), states: { ...states }, key });
      this.paletteIndex.set(key, i);
    }
    return i;
  }

  set(x, y, z, block) {
    const k = packKey(x, y, z);
    if (block == null) { this.blocks.delete(k); this.water.delete(k); this.blockEntities.delete(k); return; }
    const idx = this.intern(block.name, block.states);
    this.blocks.set(k, idx);
    this.blockEntities.delete(k);
    if (block.extra?.waterlogged) this.water.set(k, this.intern('water', { liquid_depth: 0 }));
    else this.water.delete(k);
  }

  get(x, y, z) {
    const i = this.blocks.get(packKey(x, y, z));
    return i === undefined ? null : this.palette[i];
  }

  isSolidAt(x, y, z) {
    const b = this.get(x, y, z);
    if (!b || isAir(b.name)) return false;
    const info = getBlockInfo(b.name);
    return info ? !info.transparent : true;
  }

  bounds() {
    if (this.fixedSize) {
      const [ox, oy, oz] = this.origin;
      return { min: [ox, oy, oz], max: [ox + this.fixedSize[0] - 1, oy + this.fixedSize[1] - 1, oz + this.fixedSize[2] - 1] };
    }
    if (!this.blocks.size) return { min: [0, 0, 0], max: [-1, -1, -1] };
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (const k of this.blocks.keys()) {
      const p = unpackKey(k);
      for (let a = 0; a < 3; a++) { if (p[a] < min[a]) min[a] = p[a]; if (p[a] > max[a]) max[a] = p[a]; }
    }
    return { min, max };
  }

  size() { const { min, max } = this.bounds(); return [max[0] - min[0] + 1, max[1] - min[1] + 1, max[2] - min[2] + 1]; }

  counts() {
    const c = new Map();
    for (const i of this.blocks.values()) { const n = this.palette[i].name; c.set(n, (c.get(n) || 0) + 1); }
    return [...c.entries()].sort((a, b) => b[1] - a[1]);
  }

  nonAirCount() { let n = 0; for (const i of this.blocks.values()) if (!isAir(this.palette[i].name)) n++; return n; }

  snapshot() { return { blocks: new Map(this.blocks), water: new Map(this.water), be: new Map(this.blockEntities), fixedSize: this.fixedSize, origin: [...this.origin] }; }
  restore(s) { this.blocks = s.blocks; this.water = s.water; this.blockEntities = s.be; this.fixedSize = s.fixedSize; this.origin = s.origin; this.version++; }

  /** Dense export: { size, palette:[{name,states}], blocks:Int32Array(-1 void), water:Int32Array|null } index order x→y→z (z fastest) */
  toDense({ emptyAsAir = true } = {}) {
    const { min } = this.bounds();
    const [sx, sy, sz] = this.size().map((v) => Math.max(1, v));
    const n = sx * sy * sz;
    const out = new Int32Array(n).fill(-1);
    const water = new Int32Array(n).fill(-1);
    // compact palette: only used entries
    const remap = new Map(); const pal = [];
    const use = (i) => { let r = remap.get(i); if (r === undefined) { r = pal.length; pal.push(this.palette[i]); remap.set(i, r); } return r; };
    let airIdx = -1;
    if (emptyAsAir) { airIdx = this.intern('air', {}); }
    let hasWater = false;
    for (const [k, i] of this.blocks) {
      const [x, y, z] = unpackKey(k);
      const lx = x - min[0], ly = y - min[1], lz = z - min[2];
      if (lx < 0 || ly < 0 || lz < 0 || lx >= sx || ly >= sy || lz >= sz) continue;
      out[(lx * sy + ly) * sz + lz] = use(i);
    }
    for (const [k, i] of this.water) {
      const [x, y, z] = unpackKey(k);
      const lx = x - min[0], ly = y - min[1], lz = z - min[2];
      if (lx < 0 || ly < 0 || lz < 0 || lx >= sx || ly >= sy || lz >= sz) continue;
      water[(lx * sy + ly) * sz + lz] = use(i); hasWater = true;
    }
    if (emptyAsAir) {
      const a = use(airIdx);
      for (let j = 0; j < n; j++) if (out[j] === -1) out[j] = a;
    }
    return { size: [sx, sy, sz], min, palette: pal.map((p) => ({ name: p.name, states: p.states })), blocks: out, water: hasWater ? water : null };
  }
}

// ---------- reading ----------
async function inflate(u8) {
  if (typeof DecompressionStream !== 'undefined') {
    const ds = new DecompressionStream('deflate');
    const stream = new Blob([u8]).stream().pipeThrough(ds);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  const zlib = await import('node:zlib');
  return new Uint8Array(zlib.inflateSync(u8));
}

async function deflate(u8) {
  if (typeof CompressionStream !== 'undefined') {
    const cs = new CompressionStream('deflate');
    const stream = new Blob([u8]).stream().pipeThrough(cs);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  const zlib = await import('node:zlib');
  return new Uint8Array(zlib.deflateSync(u8));
}

/** Parse .mcstructure bytes (format v1 or compressed v2) into a Model. */
export async function parseMcstructure(bytes, name = 'structure') {
  const root = readNBT(bytes).value;
  let structTag = root.structure;
  const formatVersion = simplify(root.format_version) ?? 1;
  if (structTag.type === T.BYTE_ARRAY) {
    const raw = new Uint8Array(structTag.value.buffer, structTag.value.byteOffset, structTag.value.byteLength);
    const comp = simplify(root.compression) ?? 0;
    const data = comp ? await inflate(raw) : raw;
    structTag = { type: T.COMPOUND, value: readNBT(data).value };
  }
  const st = structTag.value;
  const [sx, sy, sz] = simplify(root.size);
  const layers = st.block_indices.value.items.map((l) => (l && l.items ? l.items : l));
  const palTag = st.palette.value.default?.value || Object.values(st.palette.value)[0].value;
  const bp = palTag.block_palette.value.items.map((c) => ({ name: c.name.value, states: simplify({ type: 10, value: c.states?.value || {} }), version: c.version?.value }));
  const m = new Model(name);
  m.fixedSize = [sx, sy, sz];
  m.origin = [0, 0, 0];
  m.formatVersion = formatVersion;
  m.worldOrigin = simplify(root.structure_world_origin);
  const map0 = bp.map((b) => m.intern(b.name, b.states));
  const L0 = layers[0], L1 = layers[1];
  let i = 0;
  for (let x = 0; x < sx; x++) for (let y = 0; y < sy; y++) for (let z = 0; z < sz; z++, i++) {
    const v = L0[i];
    if (v >= 0) m.blocks.set(packKey(x, y, z), map0[v]);
    if (L1 && L1[i] >= 0) m.water.set(packKey(x, y, z), map0[L1[i]]);
  }
  const bpd = palTag.block_position_data?.value || {};
  for (const [idx, tag] of Object.entries(bpd)) {
    const j = Number(idx);
    const z = j % sz, y = Math.floor(j / sz) % sy, x = Math.floor(j / (sz * sy));
    m.blockEntities.set(packKey(x, y, z), tag.value);
  }
  m.entities = st.entities?.value?.items || [];
  return m;
}

// ---------- writing ----------
function statesToTag(name, states) {
  const info = getBlockInfo(name);
  const out = {};
  for (const [k, v] of Object.entries(states)) {
    const t = info?.states[k]?.t || (typeof v === 'string' ? 's' : (v === 0 || v === 1) && k.endsWith('_bit') ? 'b' : 'i');
    out[k] = t === 's' ? nbt.string(String(v)) : t === 'b' ? nbt.byte(Number(v)) : nbt.int(Number(v));
  }
  return out;
}

/** Serialize a Model to .mcstructure bytes (classic format v1, uncompressed, max compatibility). */
export function serializeMcstructure(model, { void: useVoid = false } = {}) {
  const d = model.toDense({ emptyAsAir: !useVoid });
  const [sx, sy, sz] = d.size;
  const { min } = d;
  const ver = blockDataVersion();
  const bpd = {};
  for (const [k, tag] of model.blockEntities) {
    const [x, y, z] = unpackKey(k);
    const lx = x - min[0], ly = y - min[1], lz = z - min[2];
    if (lx < 0 || ly < 0 || lz < 0 || lx >= sx || ly >= sy || lz >= sz) continue;
    bpd[String((lx * sy + ly) * sz + lz)] = { type: T.COMPOUND, value: tag };
  }
  const L1 = d.water || new Int32Array(d.blocks.length).fill(-1);
  const root = {
    format_version: nbt.int(1),
    size: nbt.list(T.INT, [sx, sy, sz]),
    structure: nbt.compound({
      block_indices: nbt.list(T.LIST, [{ type: T.INT, items: Array.from(d.blocks) }, { type: T.INT, items: Array.from(L1) }]),
      entities: nbt.list(T.COMPOUND, model.entities || []),
      palette: nbt.compound({
        default: nbt.compound({
          block_palette: nbt.list(T.COMPOUND, d.palette.map((p) => ({
            name: nbt.string('minecraft:' + stripNs(p.name)),
            states: nbt.compound(statesToTag(p.name, p.states)),
            version: nbt.int(ver),
          }))),
          block_position_data: nbt.compound(bpd),
        }),
      }),
    }),
    structure_world_origin: nbt.list(T.INT, [0, 0, 0]),
  };
  return writeNBT({ name: '', type: T.COMPOUND, value: root });
}

// ---------- automatic neighbour-dependent states ----------
const H4 = ['north', 'east', 'south', 'west'];

function fenceFamily(n) { n = stripNs(n); return n === 'nether_brick_fence' ? 'nether' : 'wood'; }

/** Recompute connection states for fences/walls/panes and stair corners in a region (or whole model). */
export function autoShape(model, keys = null) {
  const targets = keys ? new Set() : null;
  if (keys) for (const k of keys) {
    const [x, y, z] = unpackKey(k);
    targets.add(k);
    for (const d of H4) { const v = DIRS[d]; targets.add(packKey(x + v[0], y, z + v[2])); }
    targets.add(packKey(x, y + 1, z));
  }
  const iter = targets || model.blocks.keys();
  const updates = [];
  for (const k of iter) {
    const idx = model.blocks.get(k); if (idx === undefined) continue;
    const b = model.palette[idx]; const n = b.name;
    const [x, y, z] = unpackKey(k);
    let ns = null;
    if (isFence(n) || isPane(n)) {
      if (!('minecraft:connection_north' in b.states)) continue;
      ns = { ...b.states };
      for (const d of H4) {
        const v = DIRS[d]; const o = model.get(x + v[0], y, z + v[2]);
        let c = 0;
        if (o) {
          if (isFence(n)) c = (isFence(o.name) && fenceFamily(o.name) === fenceFamily(n)) || isFenceGate(o.name) || model.isSolidAt(x + v[0], y, z + v[2]) ? 1 : 0;
          else c = isPane(o.name) || isWall(o.name) || model.isSolidAt(x + v[0], y, z + v[2]) ? 1 : 0;
        }
        ns['minecraft:connection_' + d] = c;
      }
    } else if (isWall(n) && 'wall_post_bit' in b.states) {
      ns = { ...b.states };
      const conn = {};
      for (const d of H4) {
        const v = DIRS[d]; const o = model.get(x + v[0], y, z + v[2]);
        conn[d] = !!o && (isWall(o.name) || isFenceGate(o.name) || isPane(o.name) || model.isSolidAt(x + v[0], y, z + v[2]));
      }
      const above = model.get(x, y + 1, z);
      const tall = !!above && !isAir(above.name);
      for (const d of H4) ns['wall_connection_type_' + d] = conn[d] ? (tall ? 'tall' : 'short') : 'none';
      const straight = (conn.north && conn.south && !conn.east && !conn.west) || (conn.east && conn.west && !conn.north && !conn.south);
      ns.wall_post_bit = straight && !(above && isWall(above.name) && above.states.wall_post_bit) ? 0 : 1;
      if (above && !isAir(above.name) && !isWall(above.name) && straight) ns.wall_post_bit = 0;
    } else if (isStairs(n) && 'minecraft:corner' in b.states && !b.states.__lockCorner) {
      ns = { ...b.states, 'minecraft:corner': stairShape(model, x, y, z, b) };
    }
    if (ns) {
      const ni = model.intern(n, ns);
      if (ni !== idx) updates.push([k, ni]);
    }
  }
  for (const [k, ni] of updates) model.blocks.set(k, ni);
  return updates.length;
}

function stairAt(model, x, y, z) {
  const o = model.get(x, y, z);
  return o && isStairs(o.name) ? o : null;
}

/** Java-style stair corner shape. */
export function stairShape(model, x, y, z, b) {
  const facing = getFacing(b.name, b.states);
  const half = b.states.upside_down_bit;
  const axis = (d) => (d === 'east' || d === 'west' ? 'x' : 'z');
  const can = (face) => {
    const v = DIRS[face]; const o = stairAt(model, x + v[0], y, z + v[2]);
    return !o || getFacing(o.name, o.states) !== facing || o.states.upside_down_bit !== half;
  };
  const vb = DIRS[facing];
  const back = stairAt(model, x + vb[0], y, z + vb[2]);
  if (back && back.states.upside_down_bit === half) {
    const bf = getFacing(back.name, back.states);
    if (axis(bf) !== axis(facing) && can(OPP[bf])) return bf === CCW[facing] ? 'outer_left' : 'outer_right';
  }
  const vf = DIRS[OPP[facing]];
  const front = stairAt(model, x + vf[0], y, z + vf[2]);
  if (front && front.states.upside_down_bit === half) {
    const ff = getFacing(front.name, front.states);
    if (axis(ff) !== axis(facing) && can(ff)) return ff === CCW[facing] ? 'inner_left' : 'inner_right';
  }
  return 'none';
}

/** Compact JSON-able form for the web viewer. */
export function modelToViewerJSON(model) {
  const d = model.toDense({ emptyAsAir: false });
  return {
    name: model.name, size: d.size, min: d.min, palette: d.palette,
    blocks: Array.from(d.blocks), water: d.water ? Array.from(d.water) : null,
    version: model.version,
  };
}
