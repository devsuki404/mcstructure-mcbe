// Export a World to a Bedrock .mcworld (zip of level.dat + LevelDB). Node only.
// Format follows what Minecraft 1.26.60 writes (checked on a real world): chunk version 42, SubChunkPrefix v9
// paletted storage, Data3D (heightmap + per-subchunk biome palette with 0xFF = copy below), FinalizedState=2.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { writeNBT, readNBT, nbt, T } from './nbt.js';
import { getBlockInfo, stripNs, blockDataVersion } from './blocks.js';
import { writeLevelDB } from './leveldb.js';
import { MIN_Y, MAX_Y, HEIGHT } from './world.js';
import { unpackKey } from './structure.js';

const CHUNK_VERSION = 42;
const TAG = { DATA3D: 43, VERSION: 44, SUBCHUNK: 47, BLOCK_ENTITY: 49, FINALIZED: 54 };

function statesTag(name, states) {
  const info = getBlockInfo(name); const out = {};
  for (const [k, v] of Object.entries(states || {})) {
    const t = info?.states[k]?.t || (typeof v === 'string' ? 's' : 'i');
    out[k] = t === 's' ? nbt.string(String(v)) : t === 'b' ? nbt.byte(Number(v)) : nbt.int(Number(v));
  }
  return out;
}
function blockNBT(p, ver) {
  const b = writeNBT({ name: '', type: T.COMPOUND, value: { name: nbt.string('minecraft:' + stripNs(p.name)), states: nbt.compound(statesTag(p.name, p.states)), version: nbt.int(ver) } });
  return Buffer.from(b);
}

const BITS = [1, 2, 3, 4, 5, 6, 8, 16];
/** encode one 16^3 subchunk (indices in XZY order, y fastest) as SubChunkPrefix v9 */
function encodeSubchunk(yIndex, idx, paletteNBT) {
  const local = new Map(); const order = [];
  const ids = new Uint16Array(4096);
  for (let i = 0; i < 4096; i++) { let l = local.get(idx[i]); if (l === undefined) { l = order.length; local.set(idx[i], l); order.push(idx[i]); } ids[i] = l; }
  const bits = BITS.find((b) => (1 << b) >= order.length);
  const per = Math.floor(32 / bits), words = Math.ceil(4096 / per);
  const out = Buffer.alloc(3 + 1 + words * 4 + 4);
  out[0] = 9; out[1] = 1; out.writeInt8(yIndex, 2); out[3] = bits << 1;
  for (let w = 0, i = 0; w < words; w++) {
    let word = 0;
    for (let j = 0; j < per && i < 4096; j++, i++) word |= ids[i] << (j * bits);
    out.writeUInt32LE(word >>> 0, 4 + w * 4);
  }
  out.writeInt32LE(order.length, 4 + words * 4);
  return Buffer.concat([out, ...order.map((g) => paletteNBT(g))]);
}

function chunkKey(cx, cz, tag, sub) {
  const k = Buffer.alloc(sub === undefined ? 9 : 10);
  k.writeInt32LE(cx, 0); k.writeInt32LE(cz, 4); k[8] = tag; if (sub !== undefined) k.writeInt8(sub, 9);
  return k;
}

/** generator of [key, value] for every chunk of the world */
function* chunkEntries(world, stats) {
  const ver = blockDataVersion();
  const nbtCache = new Map();
  const paletteNBT = (g) => { let b = nbtCache.get(g); if (!b) { b = blockNBT(world.palette[g], ver); nbtCache.set(g, b); } return b; };
  const cx0 = Math.floor(world.x0 / 16), cx1 = Math.floor((world.x0 + world.w - 1) / 16);
  const cz0 = Math.floor(world.z0 / 16), cz1 = Math.floor((world.z0 + world.d - 1) / 16);
  const cols = new Int32Array(256 * HEIGHT); // column cache for one chunk
  // block entities grouped by chunk (chest loot etc.)
  const beByChunk = new Map();
  for (const [k, v] of world.blockEntities || []) { const [x, , z] = unpackKey(k); const ck = (x >> 4) + ',' + (z >> 4); if (!beByChunk.has(ck)) beByChunk.set(ck, []); beByChunk.get(ck).push(v); }
  const sub = new Uint16Array(4096);
  for (let cz = cz0; cz <= cz1; cz++) for (let cx = cx0; cx <= cx1; cx++) {
    let top = MIN_Y; const biomeCount = new Map(); const hm = Buffer.alloc(512);
    for (let lx = 0; lx < 16; lx++) for (let lz = 0; lz < 16; lz++) {
      const x = cx * 16 + lx, z = cz * 16 + lz, base = (lx * 16 + lz) * HEIGHT;
      if (!world.inside(x, z)) { cols.fill(world.AIR, base, base + HEIGHT); continue; }
      const c = world.col(x, z);
      for (let y = MIN_Y; y <= MAX_Y; y++) cols[base + y - MIN_Y] = world.terrainIdx(x, y, z, c);
      const t = Math.max(world.heights[c], world.water[c]); if (t > top) top = t;
      biomeCount.set(world.biome[c], (biomeCount.get(world.biome[c]) || 0) + 1);
    }
    // apply voxel edits of this chunk column
    for (let cy = -4; cy <= 19; cy++) {
      const e = world.edits.get(world.subKey(cx, cy, cz)); if (!e) continue;
      for (let i = 0; i < 4096; i++) if (e[i]) { const lx = i >> 8, lz = (i >> 4) & 15, ly = i & 15; const y = cy * 16 + ly; cols[(lx * 16 + lz) * HEIGHT + y - MIN_Y] = e[i] - 1; if (y > top) top = y; }
    }
    // heightmap: first air above the highest non-air block, relative to MIN_Y
    for (let lx = 0; lx < 16; lx++) for (let lz = 0; lz < 16; lz++) {
      const base = (lx * 16 + lz) * HEIGHT; let y = HEIGHT - 1;
      while (y > 0 && cols[base + y] === world.AIR) y--;
      hm.writeInt16LE(y + 1, (lz * 16 + lx) * 2);
    }
    const biome = [...biomeCount.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 1;
    const bio = Buffer.alloc(5 + 23); bio[0] = 1; bio.writeInt32LE(biome, 1); bio.fill(0xff, 5);
    yield [chunkKey(cx, cz, TAG.VERSION), Buffer.from([CHUNK_VERSION])];
    yield [chunkKey(cx, cz, TAG.DATA3D), Buffer.concat([hm, bio])];
    const maxCy = Math.min(19, Math.floor(top / 16));
    for (let cy = -4; cy <= maxCy; cy++) {
      let anyBlock = false;
      for (let lx = 0; lx < 16; lx++) for (let lz = 0; lz < 16; lz++) {
        const base = (lx * 16 + lz) * HEIGHT + cy * 16 - MIN_Y, o = (lx * 16 + lz) * 16;
        for (let ly = 0; ly < 16; ly++) { const v = cols[base + ly]; sub[o + ly] = v; if (v !== world.AIR) anyBlock = true; }
      }
      if (!anyBlock) continue;
      yield [chunkKey(cx, cz, TAG.SUBCHUNK, cy), encodeSubchunk(cy, sub, paletteNBT)];
      stats.subchunks++;
    }
    const bes = beByChunk.get(cx + ',' + cz);
    if (bes) { yield [chunkKey(cx, cz, TAG.BLOCK_ENTITY), Buffer.concat(bes.map((v) => Buffer.from(writeNBT({ name: '', type: T.COMPOUND, value: v }))))]; stats.blockEntities = (stats.blockEntities || 0) + bes.length; }
    yield [chunkKey(cx, cz, TAG.FINALIZED), Buffer.from([2, 0, 0, 0])];
    stats.chunks++;
  }
}

// ---------- level.dat ----------
const VOID_LAYERS = JSON.stringify({ biome_id: 1, block_layers: [{ block_name: 'minecraft:air', count: 1 }], encoding_version: 6, structure_options: null, world_version: 'version.post_1_18' });

export function buildLevelDat(world, { templatePath, levelName } = {}) {
  let root;
  if (templatePath && fs.existsSync(templatePath)) {
    const buf = fs.readFileSync(templatePath); root = readNBT(buf.subarray(8)).value;
  } else root = {};
  const S = (v) => nbt.string(v), I = (v) => nbt.int(v), B = (v) => nbt.byte(v), Lg = (v) => nbt.long(v);
  const [sx, sz] = world.spawn || [Math.round(world.x0 + world.w / 2), Math.round(world.z0 + world.d / 2)]; // 'terrain spawn X Z'
  const sy = Math.max(world.heights[world.col(sx, sz)], world.water[world.col(sx, sz)]) + 2;
  Object.assign(root, {
    LevelName: S(levelName || world.name), Generator: I(2), FlatWorldLayers: S(VOID_LAYERS),
    GameType: I(1), Difficulty: I(1), SpawnX: I(sx), SpawnY: I(sy), SpawnZ: I(sz),
    RandomSeed: Lg(world.seed), LastPlayed: Lg(Math.floor(Date.now() / 1000)), StorageVersion: I(10),
    commandsEnabled: B(1), cheatsEnabled: B(1), hasBeenLoadedInCreative: B(1), spawnMobs: B(1), dodaylightcycle: B(1),
  });
  if (!root.NetworkVersion) Object.assign(root, { NetworkVersion: I(2225), lastOpenedWithVersion: nbt.list(T.INT, [1, 26, 60, 5, 0]), MinimumCompatibleClientVersion: nbt.list(T.INT, [1, 26, 60, 0, 0]), InventoryVersion: S('1.26.60'), WorldVersion: I(1), Platform: I(2) });
  const body = Buffer.from(writeNBT({ name: '', type: T.COMPOUND, value: root }));
  const hdr = Buffer.alloc(8); hdr.writeInt32LE(10, 0); hdr.writeInt32LE(body.length, 4);
  return Buffer.concat([hdr, body]);
}

// ---------- zip (deflate) ----------
const CRC = (() => { const t = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[i] = c >>> 0; } return t; })();
function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
export function zipFiles(files) { // files: [{name, data}]
  const parts = [], central = []; let off = 0;
  for (const f of files) {
    const name = Buffer.from(f.name); const comp = zlib.deflateRawSync(f.data, { level: 6 }); const crc = crc32(f.data);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0, 6); lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(0, 10); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(f.data.length, 22); lh.writeUInt16LE(name.length, 26);
    parts.push(lh, name, comp);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0, 8); ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(0, 12); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(f.data.length, 24); ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(off, 42);
    central.push(ch, name);
    off += 30 + name.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, end]);
}

/**
 * Export world → .mcworld file (and optionally a plain world folder). Returns stats.
 * opts: { outFile, folder (write unzipped world dir instead/also), templatePath, levelName }
 */
export function exportMcworld(world, opts = {}) {
  const t0 = Date.now(); const stats = { chunks: 0, subchunks: 0, keys: 0 };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcworld-'));
  try {
    const dbDir = path.join(tmp, 'db');
    stats.keys = writeLevelDB(dbDir, chunkEntries(world, stats));
    const levelDat = buildLevelDat(world, opts);
    const files = [
      { name: 'level.dat', data: levelDat },
      { name: 'levelname.txt', data: Buffer.from(opts.levelName || world.name) },
      ...fs.readdirSync(dbDir).map((f) => ({ name: 'db/' + f, data: fs.readFileSync(path.join(dbDir, f)) })),
    ];
    if (opts.folder) {
      fs.mkdirSync(path.join(opts.folder, 'db'), { recursive: true });
      for (const f of files) fs.writeFileSync(path.join(opts.folder, f.name), f.data);
    }
    if (opts.outFile) { fs.mkdirSync(path.dirname(opts.outFile), { recursive: true }); fs.writeFileSync(opts.outFile, zipFiles(files)); stats.bytes = fs.statSync(opts.outFile).size; }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  stats.ms = Date.now() - t0;
  return stats;
}
