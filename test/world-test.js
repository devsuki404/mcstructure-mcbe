// Builds a small world with the DSL, exports .mcworld, reads the LevelDB back and verifies blocks.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { setBlockData } from '../core/blocks.js';
import { Session } from '../core/dsl.js';
import { exportMcworld } from '../core/mcworld.js';
import { readLevelDB } from '../core/leveldb.js';
import { readNBT, simplify } from '../core/nbt.js';
setBlockData(JSON.parse(fs.readFileSync('core/data/blocks.json', 'utf8')));
const s = new Session();
const t0 = Date.now();
const r = s.run(`world testland size=128 seed=42 preset=hills
terrain mountain 90 40 30 45
terrain lake 40 90 12
terrain river 0,64 64,70 127,60 w=3
forest 0 0 127 127 oak:3,birch:1,spruce:1 spacing=6 density=0.6
cover 0 0 127 127 mix(short_grass:8,poppy:1,dandelion:1) pct=25
rocks 0 0 127 127 count=6
set gold_block 64,top(64,64)+1,64`);
console.log(r.summary, r.errors.join(' | ') || 'no errors', Date.now() - t0, 'ms');
const w = s.current;
console.log(w.summaryText());
console.log(w.mapText(32));
fs.mkdirSync('output', { recursive: true });
const folder = 'output/testland_world';
fs.rmSync(folder, { recursive: true, force: true });
const st = exportMcworld(w, { outFile: 'output/testland.mcworld', folder, templatePath: 'core/data/level_template.dat' });
console.log('export', JSON.stringify(st));
// ---- read back
const db = readLevelDB(folder + '/db');
const get = (x, y, z) => {
  const cx = x >> 4, cz = z >> 4, cy = y >> 4;
  const k = Buffer.alloc(10); k.writeInt32LE(cx, 0); k.writeInt32LE(cz, 4); k[8] = 47; k.writeInt8(cy, 9);
  const e = db.get(k.toString('hex')); if (!e) return 'air(no subchunk)';
  const v = e.value; const bits = v[3] >> 1; const per = Math.floor(32 / bits); const words = Math.ceil(4096 / per);
  const i = ((x & 15) * 16 + (z & 15)) * 16 + (y & 15);
  const word = v.readUInt32LE(4 + Math.floor(i / per) * 4); const id = (word >>> ((i % per) * bits)) & ((1 << bits) - 1);
  let o = 4 + words * 4; const n = v.readInt32LE(o); o += 4;
  // walk palette NBT entries
  const pal = []; let buf = v.subarray(o);
  for (let j = 0; j < n; j++) { const rr = readNBT(buf); pal.push(simplify(rr).name); buf = buf.subarray(nbtLen(buf)); }
  return pal[id];
};
function nbtLen(b) { // length of one root compound
  let o = 0; const str = () => { const n = b.readUInt16LE(o); o += 2 + n; };
  const pay = (t) => { switch (t) { case 1: o += 1; break; case 2: o += 2; break; case 3: case 5: o += 4; break; case 4: case 6: o += 8; break; case 8: str(); break; case 7: { const n = b.readInt32LE(o); o += 4 + n; break; } case 9: { const et = b[o++]; const n = b.readInt32LE(o); o += 4; for (let i = 0; i < n; i++) pay(et); break; } case 10: for (;;) { const ct = b[o++]; if (!ct) break; str(); pay(ct); } break; case 11: { const n = b.readInt32LE(o); o += 4 + n * 4; break; } case 12: { const n = b.readInt32LE(o); o += 4 + n * 8; break; } } };
  const t = b[o++]; str(); pay(t); return o;
}
let ok = 0, bad = 0;
for (let i = 0; i < 400; i++) {
  const x = (i * 37) % 128, z = (i * 91) % 128, y = w.heightAt(x, z) - 2 + (i % 8);
  const want = w.get(x, y, z).name, got = get(x, y, z).replace('minecraft:', '');
  if (want === got || (want === 'air' && got.startsWith('air'))) ok++; else { bad++; if (bad < 5) console.log('MISMATCH', x, y, z, want, got); }
}
const gy = w.heightAt(64, 64) + 1;
console.log('readback', ok, 'ok', bad, 'bad; gold block:', get(64, gy, 64), '; keys', db.size);
const ld = fs.readFileSync(folder + '/level.dat'); const lv = simplify(readNBT(ld.subarray(8)));
console.log('level.dat', ld.readInt32LE(0), lv.LevelName, 'gen', lv.Generator, 'spawn', lv.SpawnX, lv.SpawnY, lv.SpawnZ, 'ver', lv.lastOpenedWithVersion.join('.'));
