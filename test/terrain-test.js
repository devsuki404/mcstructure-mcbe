// Terrain presets, climates, mesa and natural trails: every preset builds, climates give their materials,
// trails reach their end points and avoid water/buildings, and the checker stays clean.
import fs from 'node:fs';
import { setBlockData } from '../core/blocks.js';
import { Session } from '../core/dsl.js';
import { lint } from '../core/lint.js';
setBlockData(JSON.parse(fs.readFileSync('core/data/blocks.json', 'utf8')));
const s = new Session();
let fail = 0;
const ok = (cond, msg) => { if (!cond) { fail++; console.log('FAIL', msg); } };
const run = (src) => { const r = s.run(src); ok(!r.errors.length, r.errors.join('; ')); return r; };

for (const p of ['plains', 'hills', 'mountains', 'islands', 'valley', 'flat', 'desert', 'badlands', 'canyon', 'swamp', 'tundra', 'jungle', 'archipelago']) {
  const t = Date.now(); run(`world t_${p} size=192 seed=3 preset=${p}`); const st = s.current.stats();
  console.log(`${p.padEnd(12)} ${String(Date.now() - t).padStart(4)}ms h ${st.mn}..${st.mx} water ${st.wetPct}% ${st.surf.slice(0, 3).map(([n, c]) => `${n} ${Math.round(c / 368.64)}%`).join(', ')}`);
}
const top = (m, n) => m.stats().surf.find(([k]) => k === n);
ok(top(s.models.get('t_desert'), 'sand'), 'desert has sand');
ok(top(s.models.get('t_swamp'), 'mud'), 'swamp has mud');
ok(s.models.get('t_swamp').stats().wetPct > 5, 'swamp has water');
ok(top(s.models.get('t_tundra'), 'snow'), 'tundra has snow');
{ // badlands cliffs show terracotta strata
  const W = s.models.get('t_badlands'); let bands = 0;
  for (let x = 0; x < 192; x += 7) for (let z = 0; z < 192; z += 7) { const c = W.col(x, z); for (let y = W.heights[c] - 6; y < W.heights[c] - 1; y++) if (/terracotta/.test(W.palette[W.terrainIdx(x, y, z, c)].name)) bands++; }
  ok(bands > 100, `badlands strata (${bands})`);
}
{ // snowy lakes freeze
  run('world t_ice size=128 seed=2 preset=tundra\nterrain lake 64 64 12 depth=3');
  const W = s.current; const c = W.col(64, 64); ok(W.palette[W.idxAt(64, W.water[c], 64)].name === 'ice', 'tundra lake surface is ice');
}
{ // mesa raises a flat top
  run('world t_mesa size=128 seed=2 preset=plains climate=badlands'); const W = s.current; const h0 = W.heightAt(64, 64);
  run('terrain mesa 64 64 20 18'); ok(W.heightAt(64, 64) - h0 >= 17 && W.heightAt(64, 64) === W.heightAt(66, 63), 'mesa flat top');
}
{ // trails: reach both ends, cross a river by boardwalk, avoid a building, climate palettes
  run('world t_trail size=256 seed=7 preset=hills\nterrain river 0,140 255,120 w=5\nforest 0 0 255 255 oak:3,birch:1 spacing=6 on=grass_block\nfill 120 top(120,60)+1 50 130 top(120,60)+6 70 stone_bricks\nterrain climate desert 200 200 50');
  const W = s.current; const t = Date.now();
  run('trail 20,20 125,40 230,230 w=3 lights=20');
  const ms = Date.now() - t; let path = 0, sand = 0;
  for (let i = 0; i < W.surf.length; i++) if (W.painted[i] === 1) { path++; if (/sand/.test(W.palette[W.surf[i]].name)) sand++; }
  const isPath = (x, z) => W.painted[W.col(x, z)] === 1;
  let bridge = 0; for (let x = 0; x < 256; x++) for (let z = 100; z < 160; z++) { const c = W.col(x, z); if (W.water[c] > W.heights[c] && W.editIdx(x, W.water[c], z) >= 0 && /planks/.test(W.palette[W.editIdx(x, W.water[c], z)].name)) bridge++; }
  let throughHouse = 0; for (let x = 120; x <= 130; x++) for (let z = 50; z <= 70; z++) if (isPath(x, z)) throughHouse++;
  console.log(`trail: ${ms}ms, ${path} path columns, ${sand} sandy (desert part), ${bridge} boardwalk blocks, ${throughHouse} under the building`);
  ok(path > 600, 'trail painted'); ok(isPath(20, 20) || isPath(21, 21), 'trail start'); ok(sand > 20, 'auto palette follows climate'); ok(bridge > 0, 'boardwalk over river'); ok(throughHouse === 0, 'trail avoids building');
  ok(lint(W).issues.length === 0, 'trail world check: ' + lint(W).text);
}
if (fail) { console.log(`${fail} terrain check(s) failed`); process.exitCode = 1; } else console.log('terrain tests ok');
