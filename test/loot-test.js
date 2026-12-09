// Chest loot: structure round trip + world export (BlockEntity tag 49) read back.
import fs from 'node:fs';
import { setBlockData } from '../core/blocks.js';
import { Session } from '../core/dsl.js';
import { serializeMcstructure, parseMcstructure } from '../core/structure.js';
import { exportMcworld } from '../core/mcworld.js';
import { readLevelDB } from '../core/leveldb.js';
import { readNBT, simplify } from '../core/nbt.js';
setBlockData(JSON.parse(fs.readFileSync('core/data/blocks.json', 'utf8')));
const s = new Session();
let r = s.run(`new lootbox
fill 0 0 0 4 0 4 stone
set chest[facing=south] 1,1,1
set barrel[facing=up] 3,1,1
loot 1 1 1 table=dungeon
loot 3 1 1 items=bread:6,iron_ingot:3,diamond`);
console.log(r.summary, r.errors.join('|') || 'ok');
const back = await parseMcstructure(serializeMcstructure(s.current), 'x');
const bes = [...back.blockEntities.values()].map((t) => simplify({ type: 10, value: t.block_entity_data.value }));
console.log('structure BEs:', JSON.stringify(bes.map((b) => ({ id: b.id, LootTable: b.LootTable, items: b.Items?.map((i) => `${i.Name}x${i.Count}@${i.Slot}`) }))));
r = s.run(`world lootw size=48 seed=3 preset=flat
set chest[facing=north] 20,top(20,20)+1,20
loot 20 top(20,20)+1 20 table=village/village_weaponsmith
set barrel 22,top(22,20)+1,20
loot 22 top(22,20)+1 20 items=golden_apple:2,arrow:32`);
console.log(r.summary, r.errors.join('|') || 'ok');
fs.rmSync('output/lootw_world', { recursive: true, force: true });
const st = exportMcworld(s.current, { folder: 'output/lootw_world', templatePath: 'core/data/level_template.dat' });
console.log('export blockEntities:', st.blockEntities);
const db = readLevelDB('output/lootw_world/db');
for (const { key, value } of db.values()) if (key.length === 9 && key[8] === 49) {
  let buf = value; const out = [];
  while (buf.length) { const t = readNBT(buf); out.push(simplify(t)); buf = buf.subarray(t.length); }
  console.log('chunk', key.readInt32LE(0), key.readInt32LE(4), JSON.stringify(out.map((b) => ({ id: b.id, xyz: [b.x, b.y, b.z], LootTable: b.LootTable, items: b.Items?.length }))));
}
