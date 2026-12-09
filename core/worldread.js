// Read existing Bedrock worlds (folder or .mcworld): decode chunks/subchunks, analyse, import regions as models.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { readLevelDB } from './leveldb.js';
import { readNBT, simplify } from './nbt.js';
import { Model } from './structure.js';
import { stripNs } from './blocks.js';

/** unzip a .mcworld into a temp folder (stored + deflate entries) */
function unzipToTemp(file) {
  const buf = fs.readFileSync(file); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcw-read-'));
  let o = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const n = buf.readUInt16LE(o + 10); let p = buf.readUInt32LE(o + 16);
  for (let i = 0; i < n; i++) {
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), nlen = buf.readUInt16LE(p + 28), elen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), lo = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nlen).toString(); p += 46 + nlen + elen + clen;
    if (name.endsWith('/')) continue;
    const ds = lo + 30 + buf.readUInt16LE(lo + 26) + buf.readUInt16LE(lo + 28);
    const raw = buf.subarray(ds, ds + csize);
    const data = method === 8 ? zlib.inflateRawSync(raw) : raw;
    const out = path.join(dir, name); fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, data);
  }
  return dir;
}

function decodeSubchunk(v) {
  const ver = v[0]; let o = 1, storages = 1;
  if (ver === 8 || ver === 9) { storages = v[o++]; if (ver === 9) o++; }
  else if (ver !== 1) return null; // legacy formats not supported
  const layers = [];
  for (let s = 0; s < storages; s++) {
    const hdr = v[o++]; const bits = hdr >> 1;
    let idx;
    if (bits === 0) idx = new Uint16Array(4096);
    else {
      const per = Math.floor(32 / bits), words = Math.ceil(4096 / per), mask = (1 << bits) - 1; idx = new Uint16Array(4096);
      for (let w = 0, i = 0; w < words; w++) { const word = v.readUInt32LE(o + w * 4); for (let j = 0; j < per && i < 4096; j++, i++) idx[i] = (word >>> (j * bits)) & mask; }
      o += words * 4;
    }
    const n = bits === 0 ? 1 : v.readInt32LE(o); if (bits !== 0) o += 4; else o += 4; // 0-bit storages still store palette size
    const pal = [];
    for (let i = 0; i < n; i++) { const r = readNBT(v.subarray(o)); const b = simplify(r); pal.push({ name: stripNs(b.name), states: b.states || {} }); o += r.length; }
    layers.push({ idx, pal });
  }
  return layers;
}

export class WorldReader {
  constructor(src) {
    this.src = src;
    this.dir = fs.statSync(src).isDirectory() ? src : unzipToTemp(src);
    const ld = fs.readFileSync(path.join(this.dir, 'level.dat'));
    this.level = simplify(readNBT(ld.subarray(8)));
    this.db = readLevelDB(path.join(this.dir, 'db'));
    this.subs = new Map(); // "cx,cz,cy" -> value buffer (overworld only)
    this.chunks = new Set();
    for (const { key, value } of this.db.values()) {
      if (key.length === 10 && key[8] === 47) { const cx = key.readInt32LE(0), cz = key.readInt32LE(4), cy = key.readInt8(9); this.subs.set(`${cx},${cz},${cy}`, value); this.chunks.add(`${cx},${cz}`); }
    }
    this.cache = new Map();
  }
  sub(cx, cy, cz) {
    const k = `${cx},${cz},${cy}`;
    if (this.cache.has(k)) return this.cache.get(k);
    const v = this.subs.get(k); const d = v ? decodeSubchunk(v) : null;
    if (this.cache.size > 4000) this.cache.clear();
    this.cache.set(k, d); return d;
  }
  /** block {name, states} at x,y,z (layer 0), or null for air/unloaded */
  get(x, y, z) {
    const s = this.sub(x >> 4, y >> 4, z >> 4); if (!s) return null;
    const L = s[0]; const b = L.pal[L.idx[((x & 15) * 16 + (z & 15)) * 16 + (y & 15)]];
    return b && b.name !== 'air' ? b : null;
  }
  extent() {
    let a = [Infinity, Infinity], b = [-Infinity, -Infinity];
    for (const c of this.chunks) { const [cx, cz] = c.split(',').map(Number); a = [Math.min(a[0], cx), Math.min(a[1], cz)]; b = [Math.max(b[0], cx), Math.max(b[1], cz)]; }
    return { cx0: a[0], cz0: a[1], cx1: b[0], cz1: b[1], x0: a[0] * 16, z0: a[1] * 16, x1: b[0] * 16 + 15, z1: b[1] * 16 + 15, chunks: this.chunks.size };
  }
  topAt(x, z, yMax = 319, yMin = -64) {
    for (let y = yMax; y >= yMin; y--) { const b = this.get(x, y, z); if (b) return { y, b }; }
    return null;
  }
  /** import a box as a Model (for the viewer / templates) */
  toModel(name, x1, y1, z1, x2, y2, z2) {
    const m = new Model(name);
    for (let x = Math.min(x1, x2); x <= Math.max(x1, x2); x++) for (let y = Math.min(y1, y2); y <= Math.max(y1, y2); y++) for (let z = Math.min(z1, z2); z <= Math.max(z1, z2); z++) {
      const b = this.get(x, y, z); if (b) m.set(x - Math.min(x1, x2), y - Math.min(y1, y2), z - Math.min(z1, z2), b);
    }
    return m;
  }
}
