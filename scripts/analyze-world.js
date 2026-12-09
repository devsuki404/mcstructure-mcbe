// Analyse an existing Bedrock world: extent, category map (roads/buildings/nature/water), building heights,
// and the block palettes used for roads, buildings and decoration.
// usage: node scripts/analyze-world.js <worldFolder|file.mcworld> [cols=96] [--export x1,y1,z1,x2,y2,z2 name]
import fs from 'node:fs';
import { setBlockData } from '../core/blocks.js';
import { WorldReader } from '../core/worldread.js';
import { serializeMcstructure } from '../core/structure.js';
setBlockData(JSON.parse(fs.readFileSync(new URL('../core/data/blocks.json', import.meta.url))));

const src = process.argv[2]; const cols = Number(process.argv[3] || 96);
const w = new WorldReader(src);
const ex = w.extent();
console.log(`world "${w.level.LevelName}" game ${w.level.lastOpenedWithVersion?.join('.')} gen ${w.level.Generator} | ${ex.chunks} chunks, x${ex.x0}..${ex.x1} z${ex.z0}..${ex.z1}`);

const ex2 = process.argv.indexOf('--export');
if (ex2 > 0) {
  const [x1, y1, z1, x2, y2, z2] = process.argv[ex2 + 1].split(',').map(Number); const name = process.argv[ex2 + 2] || 'import';
  const m = w.toModel(name, x1, y1, z1, x2, y2, z2);
  fs.mkdirSync('output', { recursive: true }); fs.writeFileSync(`output/${name}.mcstructure`, serializeMcstructure(m));
  console.log(`exported output/${name}.mcstructure (${m.size().join('x')}, ${m.nonAirCount()} blocks)`); process.exit(0);
}

const NATURE = /grass_block|dirt|sand|gravel|stone$|^stone|deepslate|andesite|diorite|granite|tuff|clay|podzol|mycelium|snow|ice|water|lava|leaves|_log$|grass$|fern|flower|poppy|dandelion|tulip|bush|vine|kelp|seagrass|coral|bedrock|moss|mud|sandstone$|calcite|cactus|reeds|mushroom|ore$/;
const ROAD = /concrete$|black_|gray_concrete|asphalt|smooth_stone|polished_blackstone|blackstone|stone_slab|smooth_stone_slab|andesite_slab|polished_andesite|yellow_terracotta|yellow_concrete|white_concrete|light_gray_concrete/;
const W_ = ex.x1 - ex.x0 + 1, D = ex.z1 - ex.z0 + 1;
const top = new Int16Array(W_ * D).fill(-999); const topName = new Array(W_ * D);
// fast top scan per subchunk
for (const c of w.chunks) {
  const [cx, cz] = c.split(',').map(Number);
  for (let lx = 0; lx < 16; lx++) for (let lz = 0; lz < 16; lz++) {
    const k = (cz * 16 + lz - ex.z0) * W_ + (cx * 16 + lx - ex.x0);
    for (let cy = 19; cy >= -4 && top[k] === -999; cy--) {
      const s = w.sub(cx, cy, cz); if (!s) continue; const L = s[0];
      for (let ly = 15; ly >= 0; ly--) { const b = L.pal[L.idx[(lx * 16 + lz) * 16 + ly]]; if (b && b.name !== 'air' && !/^(light_block|barrier|structure_void)/.test(b.name)) { top[k] = cy * 16 + ly; topName[k] = b.name; break; } }
    }
  }
}
// ground level estimate = median of natural tops
const nat = []; for (let i = 0; i < top.length; i++) if (topName[i] && /^(grass_block|grass|dirt|sand|grass_path)$/.test(topName[i])) nat.push(top[i]);
nat.sort((a, b) => a - b); const ground = nat[nat.length >> 1] ?? 64;
const step = Math.max(1, Math.ceil(W_ / cols));
const rows = [];
const cat = (k) => {
  const n = topName[k]; if (!n) return ' ';
  if (/water/.test(n)) return '~';
  if (/leaves/.test(n)) return 'T';
  if (top[k] - ground >= 12) return '#';
  if (top[k] - ground >= 4 && !NATURE.test(n)) return 'B';
  if (ROAD.test(n) && Math.abs(top[k] - ground) <= 2) return '=';
  if (NATURE.test(n)) return /sand/.test(n) ? ':' : '.';
  return 'b';
};
for (let z = 0; z < D; z += step) { let r = ''; for (let x = 0; x < W_; x += step) r += cat(z * W_ + x); rows.push(r); }
console.log(`ground ≈ y${ground}; map 1 char = ${step}x${step}: # tall building (12+), B building (4+), b low built, = road/paving, . nature, : sand, ~ water, T trees`);
console.log(rows.join('\n'));
// statistics
const counts = (filter) => { const m = new Map(); for (let i = 0; i < topName.length; i++) if (topName[i] && filter(i)) m.set(topName[i], (m.get(topName[i]) || 0) + 1); return [...m.entries()].sort((a, b) => b[1] - a[1]); };
const total = topName.filter(Boolean).length;
const pct = (f) => Math.round(100 * topName.filter((n, i) => n && f(i)).length / total);
console.log(`\ncoverage: buildings ${pct((i) => top[i] - ground >= 4 && !NATURE.test(topName[i]))}%, roads ${pct((i) => ROAD.test(topName[i]) && Math.abs(top[i] - ground) <= 2)}%, water ${pct((i) => /water/.test(topName[i]))}%, trees ${pct((i) => /leaves/.test(topName[i]))}%`);
console.log('road/paving tops:', counts((i) => Math.abs(top[i] - ground) <= 2 && !NATURE.test(topName[i])).slice(0, 14).map(([n, c]) => `${n}:${c}`).join(' '));
console.log('roof tops:', counts((i) => top[i] - ground >= 4 && !NATURE.test(topName[i])).slice(0, 16).map(([n, c]) => `${n}:${c}`).join(' '));
const hs = []; for (let i = 0; i < top.length; i++) if (topName[i] && top[i] - ground >= 4 && !NATURE.test(topName[i])) hs.push(top[i] - ground);
hs.sort((a, b) => a - b);
if (hs.length) console.log(`building heights above ground: median ${hs[hs.length >> 1]}, p90 ${hs[Math.floor(hs.length * 0.9)]}, max ${hs[hs.length - 1]}`);
// full palette in the built layer (ground-1 .. ground+60), sampled
const built = new Map(); let samples = 0;
for (let i = 0; i < top.length; i += 7) {
  const x = ex.x0 + (i % W_), z = ex.z0 + Math.floor(i / W_);
  for (let y = ground; y <= Math.min(ground + 60, top[i]); y++) { const b = w.get(x, y, z); if (b && !NATURE.test(b.name)) { built.set(b.name, (built.get(b.name) || 0) + 1); samples++; } }
}
console.log(`built-layer palette (${samples} samples):`, [...built.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([n, c]) => `${n}:${Math.round(1000 * c / samples) / 10}%`).join(' '));
