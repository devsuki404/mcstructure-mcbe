// Places every template in all 4 facings on a test pad and runs the checker.
import fs from 'node:fs';
import path from 'node:path';
import { setBlockData } from '../core/blocks.js';
import { Session } from '../core/dsl.js';
import { lint } from '../core/lint.js';
setBlockData(JSON.parse(fs.readFileSync('core/data/blocks.json', 'utf8')));
const s = new Session();
s.templateStore = {
  list: () => fs.readdirSync('templates').filter((f) => f.endsWith('.mcb')).map((f) => f.slice(0, -4)),
  get: (n) => { const f = path.join('templates', n + '.mcb'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null; },
  save: () => {},
};
const BIG = new Set(['watchtower', 'windmill', 'blacksmith', 'tavern', 'chapel', 'market_stall', 'barn', 'dock']);
const names = s.templateStore.list().filter((n) => !BIG.has(n));
let script = 'new tpl_test\nfill -4 -1 -4 ' + (names.length * 12) + ' -1 60 grass_block\n';
names.forEach((n, i) => ['s', 'w', 'n', 'e'].forEach((f, j) => {
  const x = i * 12, z = j * 14;
  // a backing wall for wall-mounted prefabs so the checker has support
  if (/window|door/.test(n)) {
    const wall = { s: [x - 3, 0, z, x + 3, 4, z], n: [x - 3, 0, z, x + 3, 4, z], w: [x, 0, z - 3, x, 4, z + 3], e: [x, 0, z - 3, x, 4, z + 3] }[f];
    script += `fill ${wall.join(' ')} stone_bricks\n`;
  }
  script += `tpl ${n} ${x} ${n === 'chimney' || /bed|kitchen|table|bookshelf/.test(n) ? 0 : /window_small/.test(n) ? 2 : /window|door/.test(n) ? 1 : 0} ${z} facing=${f}\n`;
}));
const r = s.run(script);
console.log(r.summary); console.log(r.errors.join('\n') || 'no errors');
console.log(lint(s.current).text);

// whole buildings: each one alone on a grass pad in all 4 facings (they are too big for the shared pad)
let bad = 0;
for (const n of BIG) {
  const out = [];
  for (const f of ['s', 'w', 'n', 'e']) {
    const r2 = s.run(`new b_${n}_${f}
fill -14 -1 -14 24 -1 24 grass_block
fill -14 -6 -14 24 -2 24 water
tpl ${n} 0 0 0 facing=${f}`);
    const L = lint(s.current); const be = s.current.blockEntities.size;
    if (r2.errors.length || L.issues.length) { bad++; out.push(`${f}: ${r2.errors.join('; ')} ${L.text}`); } else out.push(`${f} ok`);
    if (f === 's') out.push(`${s.current.blocks.size} blocks, ${be} loot`);
  }
  console.log(`${n}: ${out.join(' | ')}`);
}
if (bad) { console.log(`${bad} building placement(s) with issues`); process.exitCode = 1; }
