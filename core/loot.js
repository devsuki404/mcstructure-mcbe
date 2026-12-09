// Container contents (chest/barrel/… loot) as Bedrock block-entity NBT.
// Two ways: a vanilla LootTable (the game rolls items the first time the container is opened) or explicit Items.
import { nbt, T } from './nbt.js';
import { stripNs } from './blocks.js';
import { hashSeed } from './noise.js';

export const CONTAINER_ID = { chest: 'Chest', trapped_chest: 'Chest', barrel: 'Barrel', dispenser: 'Dispenser', dropper: 'Dropper', hopper: 'Hopper', shulker_box: 'ShulkerBox', undyed_shulker_box: 'ShulkerBox', ender_chest: null };
export const containerId = (name) => { const n = stripNs(name); if (/shulker_box$/.test(n)) return 'ShulkerBox'; return CONTAINER_ID[n] ?? null; };
export const SLOTS = { Chest: 27, Barrel: 27, ShulkerBox: 27, Dispenser: 9, Dropper: 9, Hopper: 5 };

// Vanilla Bedrock chest loot tables (behavior pack paths "loot_tables/chests/<name>.json")
export const LOOT_TABLES = [
  'simple_dungeon', 'abandoned_mineshaft', 'buriedtreasure', 'desert_pyramid', 'igloo_chest', 'jungle_temple', 'pillager_outpost',
  'ruined_portal', 'shipwreck', 'shipwrecksupply', 'shipwrecktreasure', 'stronghold_corridor', 'stronghold_crossing', 'stronghold_library',
  'underwater_ruin_small', 'underwater_ruin_big', 'woodland_mansion', 'spawn_bonus_chest', 'end_city_treasure', 'nether_bridge', 'bastion_treasure',
  'ancient_city', 'village/village_weaponsmith', 'village/village_toolsmith', 'village/village_armorer', 'village/village_cartographer',
  'village/village_mason', 'village/village_shepherd', 'village/village_butcher', 'village/village_fletcher', 'village/village_fisher',
  'village/village_tannery', 'village/village_temple', 'village/village_plains_house', 'village/village_taiga_house',
  'village/village_savanna_house', 'village/village_snowy_house', 'village/village_desert_house',
];
const ALIAS = { dungeon: 'simple_dungeon', mineshaft: 'abandoned_mineshaft', treasure: 'buriedtreasure', pyramid: 'desert_pyramid', temple: 'jungle_temple', outpost: 'pillager_outpost', portal: 'ruined_portal', bonus: 'spawn_bonus_chest', blacksmith: 'village/village_weaponsmith', weaponsmith: 'village/village_weaponsmith', toolsmith: 'village/village_toolsmith', armorer: 'village/village_armorer', house: 'village/village_plains_house', church: 'village/village_temple', library: 'stronghold_library', fisher: 'village/village_fisher', butcher: 'village/village_butcher', farm: 'village/village_plains_house' };

export function lootTablePath(t) {
  if (!t) return null;
  if (t.startsWith('loot_tables/')) return t;
  const n = ALIAS[t] || t;
  return `loot_tables/chests/${n}.json`;
}

/** items spec "bread:6,iron_ingot:3,diamond" -> [{name,count}] */
export function parseItems(spec) {
  return String(spec || '').split(',').filter(Boolean).map((t) => {
    const m = t.trim().match(/^([a-z0-9_:]+?)(?::(\d+))?$/i); if (!m) throw new Error(`bad item "${t}"`);
    return { name: m[1].includes(':') ? m[1] : 'minecraft:' + m[1], count: Math.max(1, Math.min(64, Number(m[2] || 1))) };
  });
}

/** Build the block-entity compound (tagged values) for a container at x,y,z */
export function containerNBT(blockName, x, y, z, { table, items, seed } = {}) {
  const id = containerId(blockName); if (!id) throw new Error(`${blockName} is not a container (chest, barrel, trapped_chest, shulker_box, dispenser, dropper, hopper)`);
  const v = { id: nbt.string(id), x: nbt.int(x), y: nbt.int(y), z: nbt.int(z), isMovable: nbt.byte(1), Findable: nbt.byte(0) };
  if (table) { v.LootTable = nbt.string(lootTablePath(table)); v.LootTableSeed = nbt.int((seed ?? hashSeed(`${x},${y},${z}`)) | 0); }
  if (items && items.length) {
    const n = SLOTS[id] || 27; const used = new Set();
    const list = items.slice(0, n).map((it, i) => {
      let slot = hashSeed(`${x},${y},${z},${i}`) % n; while (used.has(slot)) slot = (slot + 1) % n; used.add(slot); // scattered like real loot
      return { Name: nbt.string(it.name), Count: nbt.byte(it.count), Damage: nbt.short(0), Slot: nbt.byte(slot), WasPickedUp: nbt.byte(0) };
    });
    v.Items = nbt.list(T.COMPOUND, list);
  }
  return v;
}
