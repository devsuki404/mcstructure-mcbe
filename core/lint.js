// Build checker: finds common placement mistakes cheaply (text output for the LLM).
import { unpackKey, packKey } from './structure.js';
import { isAir, getFacing, isDoor, DIRS, OPP, stripNs } from './blocks.js';

const PLANT = /(sapling|dandelion|poppy|orchid|allium|azure_bluet|tulip|oxeye_daisy|cornflower|lily_of_the_valley|wither_rose|torchflower$|short_grass|^fern$|tall_grass|large_fern|sunflower|lilac|rose_bush|peony|dead_bush|deadbush|sweet_berry_bush|mushroom$|bush$|wildflowers|pink_petals)/;
const CROP = /^(wheat|carrots|potatoes|beetroot|melon_stem|pumpkin_stem|torchflower_crop|pitcher_crop)$/;
const PLANT_SOIL = /(grass_block|dirt|podzol|mycelium|farmland|moss_block|rooted_dirt|dirt_with_roots|mud|grass_path|coarse_dirt|pale_moss_block)$/;
const NEEDS_FLOOR = /(carpet$|pressure_plate$|^rail$|_rail$|redstone_wire|^snow_layer$|^cake$|candle$|^flower_pot$|^sea_pickle$|^turtle_egg$|standing_sign$|standing_banner$)/;

/** Returns { issues: [{type, at:[x,y,z], msg}], text } */
export function lint(model, { max = 40 } = {}) {
  const issues = [];
  const get = (x, y, z) => model.get(x, y, z);
  const filled = (x, y, z) => { const b = get(x, y, z); return !!b && !isAir(b.name); };
  const solid = (x, y, z) => model.isSolidAt(x, y, z);
  const add = (type, p, msg) => issues.push({ type, at: p, msg });
  const { min: bmin } = model.bounds();
  // something you can stand an item on: any block except air, plants, liquids, carpets, vines
  const floorAt = (x, y, z) => { if (y < bmin[1]) return true; const b = get(x, y, z); return !!b && !isAir(b.name) && !/(water|lava|vine|carpet|grass$|fern|flower|sapling|torch|button|pressure_plate|rail|sign|banner)/.test(b.name) && !PLANT.test(b.name); };
  let lights = 0, total = 0;

  for (const [k, i] of model.blocks) {
    const b = model.palette[i]; const n = stripNs(b.name); if (isAir(n)) continue;
    total++;
    const [x, y, z] = unpackKey(k); const s = b.states; const p = [x, y, z];
    if (/lantern|torch|campfire|glowstone|sea_lantern|shroomlight|lamp|froglight|candle|end_rod|jack_o_lantern/.test(n)) lights++;

    // two-part blocks
    if ('upper_block_bit' in s) {
      const other = get(x, y + (s.upper_block_bit ? -1 : 1), z);
      if (!other || other.name !== n || other.states.upper_block_bit === s.upper_block_bit) add('half', p, `${n} missing its ${s.upper_block_bit ? 'lower' : 'upper'} half`);
    }
    if ('head_piece_bit' in s) {
      const dir = ['south', 'west', 'north', 'east'][s.direction ?? 0]; const v = DIRS[dir]; const sg = s.head_piece_bit ? -1 : 1;
      const o = get(x + v[0] * sg, y, z + v[2] * sg);
      if (!o || o.name !== n || o.states.head_piece_bit === s.head_piece_bit) add('half', p, `bed missing its ${s.head_piece_bit ? 'foot' : 'head'}`);
    }
    // support
    const below = get(x, y - 1, z);
    const atBottom = y === bmin[1]; // ground outside the structure is unknown
    if (atBottom) { /* skip support checks */ }
    else if (CROP.test(n) && (!below || below.name !== 'farmland')) add('soil', p, `${n} needs farmland below`);
    else if (PLANT.test(n) && !(s.upper_block_bit === 1) && (!below || !(PLANT_SOIL.test(below.name) || (/dead_?bush/.test(n) && /sand$|terracotta$/.test(below.name))))) add('soil', p, `${n} has no soil below (${below ? below.name : 'nothing'})`);
    if (NEEDS_FLOOR.test(n) && !floorAt(x, y - 1, z)) add('float', p, `${n} floating (no block below)`);
    if (/lantern$/.test(n) && n !== 'sea_lantern') {
      if (s.hanging ? !filled(x, y + 1, z) : !floorAt(x, y - 1, z)) add('float', p, `${s.hanging ? 'hanging ' : ''}${n} has nothing ${s.hanging ? 'above' : 'below'}`);
    }
    if ('torch_facing_direction' in s) {
      const f = getFacing(n, s);
      if (f === 'up') { if (!floorAt(x, y - 1, z)) add('float', p, `${n} has nothing below`); }
      else { const v = DIRS[OPP[f]]; if (!solid(x + v[0], y, z + v[2])) add('float', p, `${n} (facing ${f}) has no wall at ${OPP[f]}`); }
    }
    if (n === 'ladder' || /wall_sign$|wall_banner$|button$|^frame$|^glow_frame$|tripwire_hook/.test(n)) {
      const f = getFacing(n, s);
      if (f && f !== 'up' && f !== 'down') { const v = DIRS[OPP[f]]; if (!filled(x + v[0], y, z + v[2])) add('float', p, `${n} (facing ${f}) has no block behind it at ${OPP[f]}`); }
    }
    if (n === 'vine') {
      const bits = s.vine_direction_bits || 0; let ok = bits === 0 ? filled(x, y + 1, z) : false;
      const leafy = (X, Y, Z) => { const b = get(X, Y, Z); return !!b && /leaves/.test(b.name); }; // vines also hang on leaves
      for (const [bit, d] of [[1, 'south'], [2, 'west'], [4, 'north'], [8, 'east']]) if (bits & bit) { const v = DIRS[d]; if (solid(x + v[0], y, z + v[2]) || leafy(x + v[0], y, z + v[2]) || filled(x, y + 1, z)) ok = true; }
      if (!ok) add('float', p, 'vine with no wall behind it');
    }
    // doors must open onto free space
    if (isDoor(n) && s.upper_block_bit === 0) {
      const f = getFacing(n, s); const v = DIRS[f];
      const front = solid(x + v[0], y, z + v[2]);
      const back = solid(x - v[0], y, z - v[2]);
      if (front || back) add('door', p, `door (facing ${f}) is blocked on the ${front ? f : OPP[f]} side`);
    }
  }

  if (model.isWorld) { // terrain supports everything; skip island/light checks
    const groups0 = new Map(); for (const it of issues) { if (!groups0.has(it.msg)) groups0.set(it.msg, []); groups0.get(it.msg).push(it.at); }
    const l0 = [...groups0].slice(0, max).map(([msg, at]) => `- ${msg}: ${at.filter(Boolean).slice(0, 6).map((p) => p.join(',')).join(' ')}${at.length > 6 ? ` (+${at.length - 6})` : ''}`);
    return { issues, text: issues.length ? `check: ${issues.length} issue(s)\n${l0.join('\n')}` : `check: no issues (${total} edited blocks)` };
  }
  // floating islands (not connected to the lowest layer)
  const { min } = model.bounds();
  const seen = new Set(); const queue = [];
  for (const [k, i] of model.blocks) { const [, y] = unpackKey(k); if (y === min[1] && !isAir(model.palette[i].name)) { seen.add(k); queue.push(k); } }
  while (queue.length) {
    const [x, y, z] = unpackKey(queue.pop());
    for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
      const b = get(x + dx, y + dy, z + dz); if (!b || isAir(b.name)) continue;
      const pk = packKey(x + dx, y + dy, z + dz); if (seen.has(pk)) continue; seen.add(pk); queue.push(pk);
    }
  }
  const islands = [];
  for (const [k, i] of model.blocks) if (!seen.has(k) && !isAir(model.palette[i].name)) islands.push(unpackKey(k));
  for (const p of islands) add('island', p, 'not connected to the ground (floating)');
  if (total > 60 && lights === 0) add('light', null, 'no light sources (mobs can spawn inside)');

  // compact text grouped by type
  const groups = new Map();
  for (const it of issues) { if (!groups.has(it.msg)) groups.set(it.msg, []); groups.get(it.msg).push(it.at); }
  const lines = [];
  for (const [msg, at0] of groups) { const at = at0.filter(Boolean); lines.push(`- ${msg}${at.length ? ':' : ''} ${at.slice(0, 6).map((p) => p.join(',')).join(' ')}${at.length > 6 ? ` (+${at.length - 6})` : ''}`); if (lines.length >= max) break; }
  const text = issues.length ? `check: ${issues.length} issue(s)\n${lines.join('\n')}` : `check: no issues (${total} blocks)`;
  return { issues, text };
}
