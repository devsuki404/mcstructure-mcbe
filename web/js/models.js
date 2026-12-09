// Block → render model. Elements are boxes in 1/16 units:
//   { from:[x,y,z], to:[x,y,z], faces:{ up|down|north|south|east|west: { tex, uv?, tint?, cull? } } }
// plus "planes" for cross plants: { quad:[[x,y,z]x4], tex, tint, uv }.
import { TINT } from './textures.js';
import { getFacing, isStairs, isFence, isFenceGate, isWall, isPane, isSlab, isDoor, isTrap, stripNs } from '../core/blocks.js';

const DIRS6 = ['up', 'down', 'north', 'south', 'east', 'west'];
const CWD = { north: 'east', east: 'south', south: 'west', west: 'north', up: 'up', down: 'down' };
const ROT_STEPS = { north: 0, east: 1, south: 2, west: 3 }; // cw quarter turns from north

const PLANT_RE = /(sapling|^dandelion$|^poppy$|orchid|allium|azure_bluet|tulip|oxeye_daisy|cornflower|lily_of_the_valley|wither_rose|torchflower$|^short_grass$|^fern$|^tall_grass$|large_fern|sunflower|lilac|rose_bush|peony|deadbush|dead_bush|sweet_berry_bush|^wheat$|^carrots$|^potatoes$|^beetroot$|mushroom$|nether_wart$|^web$|^reeds$|seagrass|^kelp$|propagule|hanging_roots|cave_vines|crimson_roots|warped_roots|nether_sprouts|fungus$|^bush$|firefly_bush|short_dry_grass|tall_dry_grass|pitcher_crop|torchflower_crop|eyeblossom|cactus_flower|^wildflowers$|leaf_litter|spore_blossom|melon_stem|pumpkin_stem|^iron_chain$|chain$)/;
const TINTED_PLANTS = /^(short_grass|fern|tall_grass|large_fern|reeds|seagrass|kelp)$/;
const isLeaves = (n) => n.endsWith('leaves') || n.endsWith('leaves_flowered');
const BLEND = /(stained_glass|^ice$|slime|honey_block|^water$|flowing_water)/;
const CUTOUT_CUBE = /(^glass$|leaves|spawner|^mob_spawner$|tinted_glass|^hard_glass$|^barrier$)/;

// ------------------------------------------------------------- element helpers
function autoUV(dir, f, t) {
  switch (dir) {
    case 'up': return [f[0], f[2], t[0], t[2]];
    case 'down': return [f[0], 16 - t[2], t[0], 16 - f[2]];
    case 'north': return [16 - t[0], 16 - t[1], 16 - f[0], 16 - f[1]];
    case 'south': return [f[0], 16 - t[1], t[0], 16 - f[1]];
    case 'west': return [f[2], 16 - t[1], t[2], 16 - f[1]];
    case 'east': return [16 - t[2], 16 - t[1], 16 - f[2], 16 - f[1]];
  }
}

/** box with textures per dir (string or {dir:tex}); cull = faces on the block boundary */
export function box(from, to, tex, opts = {}) {
  const faces = {};
  for (const d of DIRS6) {
    if (opts.skip && opts.skip.includes(d)) continue;
    const t = typeof tex === 'string' ? tex : tex[d];
    if (!t) continue;
    const onEdge = (d === 'up' && to[1] === 16) || (d === 'down' && from[1] === 0) || (d === 'north' && from[2] === 0) || (d === 'south' && to[2] === 16) || (d === 'west' && from[0] === 0) || (d === 'east' && to[0] === 16);
    faces[d] = { tex: t, tint: opts.tint, cull: onEdge ? d : null };
  }
  return { from: [...from], to: [...to], faces };
}

/** rotate an element by quarter turns clockwise (seen from above) around block centre */
function rotEl(el, q) {
  q = ((q % 4) + 4) % 4;
  if (!q || el.quad) {
    if (el.quad && q) { let p = el.quad; for (let i = 0; i < q; i++) p = p.map(([x, y, z]) => [16 - z, y, x]); return { ...el, quad: p }; }
    return el;
  }
  let { from, to, faces } = el;
  for (let i = 0; i < q; i++) {
    const nf = [16 - to[2], from[1], from[0]], nt = [16 - from[2], to[1], to[0]];
    from = nf; to = nt;
    const nfa = {};
    for (const [d, f] of Object.entries(faces)) nfa[CWD[d]] = { ...f, cull: f.cull ? CWD[f.cull] : null };
    faces = nfa;
  }
  return { from, to, faces };
}

function flipY(el) {
  const from = [el.from[0], 16 - el.to[1], el.from[2]], to = [el.to[0], 16 - el.from[1], el.to[2]];
  const faces = {};
  for (const [d, f] of Object.entries(el.faces)) {
    const nd = d === 'up' ? 'down' : d === 'down' ? 'up' : d;
    faces[nd] = { ...f, cull: f.cull === 'up' ? 'down' : f.cull === 'down' ? 'up' : f.cull };
  }
  return { from, to, faces };
}

function cross(tex, tint, h = 16, inset = 0.8) {
  const a = inset, b = 16 - inset;
  return [
    { quad: [[a, 0, a], [b, 0, b], [b, h, b], [a, h, a]], tex, tint },
    { quad: [[a, 0, b], [b, 0, a], [b, h, a], [a, h, b]], tex, tint },
  ];
}

function crops(tex, tint) {
  // '#' pattern like Java crops
  const out = [];
  for (const p of [4, 12]) {
    out.push({ quad: [[p, 0, 0], [p, 0, 16], [p, 16, 16], [p, 16, 0]], tex, tint });
    out.push({ quad: [[0, 0, p], [16, 0, p], [16, 16, p], [0, 16, p]], tex, tint });
  }
  return out;
}

// ------------------------------------------------------------- main
/**
 * @returns {{ elements:any[], full:boolean, layer:'solid'|'blend', cullSame?:boolean, liquid?:string }}
 */
export function buildModel(block, tp) {
  const name = stripNs(block.name);
  const s = block.states || {};
  const F = tp.faces(name);
  const all = F.up;
  const R = (els, extra = {}) => ({ elements: els, full: false, layer: 'solid', ...extra });

  if (/^(air|cave_air|void_air|structure_void|light_block(_\d+)?|barrier|invisible_bedrock|moving_block)$/.test(name)) return null;

  // ---- liquids
  if (/^(flowing_)?(water|lava)$/.test(name)) {
    const lava = name.includes('lava');
    const tex = lava ? tp.key('still_lava') : tp.key('still_water_grey');
    const el = box([0, 0, 0], [16, 14, 16], tex, { tint: lava ? null : TINT.water });
    el.faces.up.cull = null;
    return { elements: [el], full: false, layer: lava ? 'solid' : 'blend', liquid: lava ? 'lava' : 'water' };
  }

  // ---- plants / cross
  if (PLANT_RE.test(name) && !name.includes('potted') && name !== 'kelp_plant' && !name.endsWith('_block')) {
    let tex = all;
    if ('upper_block_bit' in s) tex = s.upper_block_bit ? F.up : F.down;
    if ('growth' in s) tex = tp.indexed(name, s.growth, 8);
    if ('age' in s && name === 'nether_wart') tex = tp.indexed(name, s.age, 4);
    if (name.endsWith('chain')) {
      const ax = s.pillar_axis || 'y';
      const els = cross(F.side || F.north, null, 16, 6.5);
      return R(ax === 'y' ? els : els.map((e) => ({ ...e, quad: e.quad.map(([x, y, z]) => (ax === 'x' ? [y, 16 - x, z] : [x, 16 - z, y])) })));
    }
    const tint = TINTED_PLANTS.test(name) ? TINT.grass : null;
    if (/^(wheat|carrots|potatoes|beetroot|nether_wart|pitcher_crop|torchflower_crop)$/.test(name)) return R(crops(tex, tint));
    return R(cross(tex, tint));
  }
  if (name === 'waterlily') return R([{ quad: [[0, 0.25, 16], [16, 0.25, 16], [16, 0.25, 0], [0, 0.25, 0]], tex: all, tint: TINT.lily }]);

  // ---- leaves & glass-like full cubes
  if (isLeaves(name)) {
    const tint = /cherry|azalea|pale_oak/.test(name) ? null : name.includes('birch') ? TINT.birch : name.includes('spruce') ? TINT.spruce : TINT.foliage;
    return { elements: [box([0, 0, 0], [16, 16, 16], F, { tint })], full: false, layer: 'solid', cullSame: true, cubeLike: true };
  }
  if (BLEND.test(name) && !isPane(name)) return { elements: [box([0, 0, 0], [16, 16, 16], F)], full: false, layer: 'blend', cullSame: true, cubeLike: true };
  if (CUTOUT_CUBE.test(name) && !isPane(name)) return { elements: [box([0, 0, 0], [16, 16, 16], F)], full: false, layer: 'solid', cullSame: true, cubeLike: true };

  // ---- slabs
  if (isSlab(name)) {
    const top = s['minecraft:vertical_half'] === 'top' || s.top_slot_bit === 1;
    return R([box([0, top ? 8 : 0, 0], [16, top ? 16 : 8, 16], F)]);
  }

  // ---- stairs
  if (isStairs(name)) {
    const facing = getFacing(name, s) || 'east';
    const corner = s['minecraft:corner'] || 'none';
    const els = [box([0, 0, 0], [16, 8, 16], F)];
    // top quadrants in "facing north" frame: back = north (z 0..8)
    const q = { NW: [0, 0], NE: [8, 0], SW: [0, 8], SE: [8, 8] };
    let quads;
    switch (corner) {
      case 'outer_left': quads = ['NW']; break;
      case 'outer_right': quads = ['NE']; break;
      case 'inner_left': quads = ['NW', 'NE', 'SW']; break;
      case 'inner_right': quads = ['NW', 'NE', 'SE']; break;
      default: quads = ['NW', 'NE'];
    }
    for (const k of quads) els.push(box([q[k][0], 8, q[k][1]], [q[k][0] + 8, 16, q[k][1] + 8], F));
    let out = els.map((e) => rotEl(e, ROT_STEPS[facing]));
    // keep base slab un-rotated textures (rotation keeps uv auto)
    if (s.upside_down_bit) out = out.map(flipY);
    return R(out);
  }

  // ---- fences
  if (isFence(name)) {
    const els = [box([6, 0, 6], [10, 16, 10], all)];
    const c = (d) => s['minecraft:connection_' + d];
    const arm = (d) => {
      const a = [box([7, 12, 0], [9, 15, 6], all), box([7, 6, 0], [9, 9, 6], all)];
      return a.map((e) => rotEl(e, ROT_STEPS[d]));
    };
    for (const d of ['north', 'east', 'south', 'west']) if (c(d)) els.push(...arm(d));
    return R(els);
  }
  if (isFenceGate(name)) {
    const facing = getFacing(name, s) || 'south';
    const dy = s.in_wall_bit ? -3 : 0;
    const t = all;
    let els;
    if (s.open_bit) {
      els = [box([0, 5 + dy, 7], [2, 16 + dy, 9], t), box([14, 5 + dy, 7], [16, 16 + dy, 9], t),
        box([0, 6 + dy, 9], [2, 15 + dy, 13], t), box([14, 6 + dy, 9], [16, 15 + dy, 13], t)];
    } else {
      els = [box([0, 5 + dy, 7], [2, 16 + dy, 9], t), box([14, 5 + dy, 7], [16, 16 + dy, 9], t),
        box([2, 6 + dy, 7], [14, 9 + dy, 9], t), box([2, 12 + dy, 7], [14, 15 + dy, 9], t), box([6, 9 + dy, 7], [10, 12 + dy, 9], t)];
    }
    return R(els.map((e) => rotEl(e, ROT_STEPS[facing] + (facing === 'north' || facing === 'south' ? 0 : 0))));
  }

  // ---- walls
  if (isWall(name) && 'wall_post_bit' in s) {
    const els = [];
    if (s.wall_post_bit) els.push(box([4, 0, 4], [12, 16, 12], all));
    for (const d of ['north', 'east', 'south', 'west']) {
      const t = s['wall_connection_type_' + d];
      if (t && t !== 'none') els.push(rotEl(box([5, 0, 0], [11, t === 'tall' ? 16 : 14, 8], all), ROT_STEPS[d]));
    }
    if (!els.length) els.push(box([4, 0, 4], [12, 16, 12], all));
    return R(els);
  }

  // ---- panes / bars
  if (isPane(name)) {
    const tex = F.north; const edge = F.east;
    const els = [box([7, 0, 7], [9, 16, 9], { up: edge, down: edge, north: tex, south: tex, east: tex, west: tex })];
    for (const d of ['north', 'east', 'south', 'west']) {
      if (s['minecraft:connection_' + d]) els.push(rotEl(box([7, 0, 0], [9, 16, 7], { up: edge, down: edge, east: tex, west: tex, north: edge }), ROT_STEPS[d]));
    }
    return R(els, { layer: /stained/.test(name) ? 'blend' : 'solid' });
  }

  // ---- doors
  if (isDoor(name)) {
    const facing = getFacing(name, s) || 'south'; // java-style facing
    const tex = s.upper_block_bit ? F.north : F.up;
    // closed door occupies the side opposite to facing (Bedrock: facing = direction player looked when placing)
    let el = box([0, 0, 0], [16, 16, 3], tex);
    // base: thin slab at north side for facing south? we model: door slab at the "back" edge relative to facing
    let rot = { south: 0, west: 1, north: 2, east: 3 }[facing];
    // our slab is at z 0..3 (north edge) in the facing-south frame → for facing south the door sits on north edge
    if (s.open_bit) rot += s.door_hinge_bit ? 3 : 1;
    return R([rotEl(el, rot)]);
  }

  // ---- trapdoors
  if (isTrap(name)) {
    const facing = getFacing(name, s) || 'north';
    if (s.open_bit) {
      // open trapdoor stands against the side opposite to facing
      return R([rotEl(box([0, 0, 13], [16, 16, 16], all), ROT_STEPS[facing])]);
    }
    const top = s.upside_down_bit;
    return R([box([0, top ? 13 : 0, 0], [16, top ? 16 : 3, 16], all)]);
  }

  // ---- torches
  if (/torch$/.test(name) && 'torch_facing_direction' in s) {
    const f = getFacing(name, s); // java-style: away from wall
    const t = F.up;
    if (f === 'up') return R([box([7, 0, 7], [9, 10, 9], t)]);
    const el = box([7, 3, 11], [9, 13, 13], t); // in "facing north" frame: wall at south
    return R([rotEl(el, ROT_STEPS[f])]);
  }

  // ---- carpets / plates / layers
  if (/carpet$/.test(name)) return R([box([0, 0, 0], [16, 1, 16], all)]);
  if (/pressure_plate$/.test(name)) return R([box([1, 0, 1], [15, 1, 15], all)]);
  if (name === 'snow_layer') { const h = ((s.height ?? 0) + 1) * 2; return R([box([0, 0, 0], [16, h, 16], all)]); }
  if (name === 'farmland' || name === 'grass_path') return R([box([0, 0, 0], [16, 15, 16], F)]);

  // ---- buttons
  if (/button$/.test(name)) {
    const fd = s.facing_direction ?? 1;
    const base = box([5, 0, 6], [11, 2, 10], all);
    if (fd === 1) return R([base]);
    if (fd === 0) return R([flipY(base)]);
    const d = ['down', 'up', 'north', 'south', 'west', 'east'][fd];
    return R([rotEl(box([5, 6, 14], [11, 10, 16], all), ROT_STEPS[d])]);
  }

  // ---- ladder / vine / wall attachments
  if (name === 'ladder') {
    const d = ['down', 'up', 'north', 'south', 'west', 'east'][s.facing_direction ?? 2];
    return R([rotEl(box([0, 0, 15], [16, 16, 16], all, { skip: [] }), ROT_STEPS[d] ?? 0)]);
  }
  if (name === 'vine') {
    const bits = s.vine_direction_bits ?? 1; const els = [];
    const m = { 1: 'south', 2: 'west', 4: 'north', 8: 'east' };
    for (const [b, d] of Object.entries(m)) if (bits & Number(b)) els.push(rotEl(box([0, 0, 0], [16, 16, 0.8], all, { tint: TINT.vine }), ROT_STEPS[d])); // panel on the wall side
    if (!els.length) els.push(box([0, 15.2, 0], [16, 16, 16], all, { tint: TINT.vine }));
    return R(els);
  }
  if (/wall_banner$/.test(name)) {
    const d = ['down', 'up', 'north', 'south', 'west', 'east'][s.facing_direction ?? 2];
    return R([rotEl(box([1, 0, 14], [15, 16, 15.5], tp.key('wool_colored_white', 'white_wool')), ROT_STEPS[d] ?? 0)]);
  }
  if (/standing_banner$/.test(name)) return R([box([7, 0, 7], [9, 14, 9], tp.key('planks', 'oak_planks')), box([1, 2, 7.5], [15, 30 > 16 ? 16 : 30, 8.5], tp.key('wool_colored_white', 'white_wool'))]);
  if (/wall_sign$/.test(name)) {
    const d = ['down', 'up', 'north', 'south', 'west', 'east'][s.facing_direction ?? 2];
    return R([rotEl(box([0, 4.5, 14], [16, 12.5, 16], all), ROT_STEPS[d] ?? 0)]);
  }
  if (/standing_sign$/.test(name)) return R([box([7.25, 0, 7.25], [8.75, 9, 8.75], all), box([0, 9, 7.25], [16, 17 > 16 ? 16 : 17, 8.75], all)]);
  if (/hanging_sign$/.test(name)) return R([box([1, 0, 7], [15, 10, 9], all)]);

  // ---- small decorative blocks
  if (/lantern$/.test(name) && name !== 'sea_lantern' && name !== 'jack_o_lantern') {
    return R(lanternModel(all, !!s.hanging));
  }
  if (/candle$/.test(name)) return R([box([7, 0, 7], [9, 6, 9], all)]);
  if (/^(chest|trapped_chest|ender_chest)$/.test(name)) {
    const f = getFacing(name, s) || 'south';
    const faces = rotFaces(F, f);
    const el = box([1, 0, 1], [15, 14, 15], faces);
    for (const fc of Object.values(el.faces)) fc.uv = [0, 0, 16, 16]; // show the whole 16px texture (lid + lock)
    return R([el]);
  }
  if (name === 'bed') {
    const top = tp.key('wool_colored_red', 'red_wool');
    return R([box([0, 3, 0], [16, 9, 16], { up: top, down: all, north: top, south: top, east: top, west: top }), box([0, 0, 0], [3, 3, 3], all), box([13, 0, 13], [16, 3, 16], all)]);
  }
  if (name === 'cake') return R([box([1, 0, 1], [15, 8, 15], F)]);
  if (name === 'enchanting_table') return R([box([0, 0, 0], [16, 12, 16], F)]);
  if (name === 'end_portal_frame') return R([box([0, 0, 0], [16, 13, 16], F)]);
  if (/daylight_detector/.test(name)) return R([box([0, 0, 0], [16, 6, 16], F)]);
  if (/campfire$/.test(name)) return R([box([0, 0, 0], [16, 7, 16], { up: F.up, down: F.down, north: F.north, south: F.north, east: F.down, west: F.down })]);
  if (name === 'flower_pot' || name.startsWith('potted')) return R([box([5, 0, 5], [11, 6, 11], tp.faces('flower_pot').up)]);
  if (name === 'lectern') return R([box([0, 0, 0], [16, 2, 16], F), box([4, 2, 4], [12, 13, 12], F), box([0, 12, 0], [16, 16, 16], F)]);
  if (name === 'stonecutter') return R([box([0, 0, 0], [16, 9, 16], F)]);
  if (/^(brewing_stand)$/.test(name)) return R([box([7, 0, 7], [9, 14, 9], all), box([2, 0, 2], [14, 2, 14], tp.faces('stone').up)]);
  if (/^(anvil|chipped_anvil|damaged_anvil)$/.test(name)) return R([box([2, 0, 2], [14, 4, 14], F.down || all), box([4, 4, 3], [12, 10, 13], all), box([3, 10, 0], [13, 16, 16], F.up)]);
  if (name === 'grindstone') return R([box([4, 4, 2], [12, 16, 14], all)]);
  if (name === 'bell') return R([box([5, 4, 5], [11, 11, 11], all), box([4, 4, 4], [12, 6, 12], all)]);
  if (name === 'hopper') return R([box([0, 10, 0], [16, 16, 16], F), box([4, 4, 4], [12, 10, 12], F), box([6, 0, 6], [10, 4, 10], F)]);
  if (name === 'cauldron') return R(cauldronModel(tp, s));
  if (name === 'composter') return R([box([0, 0, 0], [16, 16, 16], F)]);
  if (name === 'turtle_egg') return R([box([5, 0, 4], [9, 7, 8], all)]);
  if (name === 'sea_pickle') return R([box([6, 0, 6], [10, 6, 10], all)]);
  if (name === 'end_rod' || name === 'lightning_rod') return R([box([7, 0, 7], [9, 16, 9], all)]);
  if (name === 'tripwire_hook') return R([rotEl(box([6, 1, 14], [10, 9, 16], all), ROT_STEPS[getFacing(name, s)] ?? 0)]);
  if (name === 'lever') return R([box([5, 0, 4], [11, 3, 12], tp.faces('cobblestone').up), box([7, 3, 7], [9, 10, 9], all)]);
  if (name === 'scaffolding') return R([box([0, 14, 0], [16, 16, 16], F), box([0, 0, 0], [2, 14, 2], F), box([14, 0, 0], [16, 14, 2], F), box([0, 0, 14], [2, 14, 16], F), box([14, 0, 14], [16, 14, 16], F)]);
  if (/^(bamboo)$/.test(name)) return R([box([6.5, 0, 6.5], [9.5, 16, 9.5], all)]);
  if (name === 'cactus') return R([box([1, 0, 1], [15, 16, 15], F)]);
  if (/^(azalea|flowering_azalea)$/.test(name)) return R([box([0, 8, 0], [16, 16, 16], F), ...cross(F.north, null, 8)]);
  if (/rail$/.test(name)) return R([box([0, 0, 0], [16, 1, 16], all)]);
  if (name === 'redstone_wire') return R([box([0, 0, 0], [16, 0.25, 16], all, { tint: [0.8, 0.1, 0.1] })]);
  if (/(skull|head)$/.test(name)) return R([box([4, 0, 4], [12, 8, 12], all)]);
  if (/^(frame|glow_frame)$/.test(name)) { const d = ['down', 'up', 'north', 'south', 'west', 'east'][s.facing_direction ?? 2]; return R([rotEl(box([2, 2, 15], [14, 14, 16], all), ROT_STEPS[d] ?? 0)]); }
  if (/^(pointed_dripstone|amethyst_cluster|large_amethyst_bud|medium_amethyst_bud|small_amethyst_bud|glow_lichen|sculk_vein|pink_petals)$/.test(name)) return R(cross(all, null, 12));
  if (name === 'conduit') return R([box([5, 5, 5], [11, 11, 11], all)]);
  if (name === 'decorated_pot') return R([box([1, 0, 1], [15, 16, 15], F)]);
  if (/^(piston_arm_collision|sticky_piston_arm_collision)$/.test(name)) return null;

  // ---- full cube (with orientation)
  let faces = F;
  if ('pillar_axis' in s && s.pillar_axis !== 'y') {
    const top = F.up, side = F.north;
    faces = s.pillar_axis === 'x'
      ? { up: side, down: side, north: side, south: side, east: top, west: top }
      : { up: side, down: side, north: top, south: top, east: side, west: side };
  } else {
    const f = getFacing(name, s);
    if (f && /^(north|south|east|west)$/.test(f) && !('facing_direction' in s || 'minecraft:facing_direction' in s)) faces = rotFaces(F, f, frontDir(F));
    else if (f && ('facing_direction' in s || 'minecraft:facing_direction' in s)) faces = sixFaces(F, f, frontDir(F, true));
  }
  return { elements: [box([0, 0, 0], [16, 16, 16], faces, { tint: name === 'grass_block' ? null : null })], full: true, layer: 'solid', cubeLike: true, grassTop: name === 'grass_block' };
}

const OPP6 = { north: 'south', south: 'north', east: 'west', west: 'east', up: 'down', down: 'up' };

/**
 * Which face of the RP default orientation is the block's "front". The vanilla RP is inconsistent
 * (chest/furnace front = south, barrel/loom/lectern = north, dispenser = up?), so detect it from texture names.
 */
function frontDir(F, six = false) {
  const dirs = six ? ['north', 'south', 'east', 'west', 'up', 'down'] : ['south', 'north', 'east', 'west'];
  const count = (t) => dirs.filter((d) => F[d] === t).length;
  const score = (d) => {
    const p = (F[d] || '').split('/').pop();
    let sc = 0;
    if (/front/.test(p)) sc += 10;
    if (six && /_top($|_)/.test(p) && d !== 'up') sc += 6; // barrel: lid texture sits on north
    if (count(F[d]) === 1) sc += 2;
    if (d === 'south') sc += 1; // tie-break: RP default
    return sc;
  };
  return dirs.reduce((best, d) => (score(d) > score(best) ? d : best), dirs[0]);
}

/** Rotate the 4 horizontal faces so the RP front (`front`) ends up on `facing`. */
function rotFaces(F, facing, front = 'south') {
  const ring = ['south', 'west', 'north', 'east'];
  const steps = (ring.indexOf(facing) - ring.indexOf(front) + 4) % 4;
  const out = { up: F.up, down: F.down };
  for (let i = 0; i < 4; i++) out[ring[(i + steps) % 4]] = F[ring[i]];
  return out;
}

/** 6-way facing blocks (barrel, dispenser, observer…): put the RP front on `facing`, back opposite. */
function sixFaces(F, facing, front = 'up') {
  if (facing === front) return F;
  const fr = F[front], back = F[OPP6[front]];
  const side = ['east', 'west', 'north', 'south', 'up', 'down'].map((d) => F[d]).find((t) => t !== fr && t !== back) || F.east;
  const out = { up: side, down: side, north: side, south: side, east: side, west: side };
  out[facing] = fr; out[OPP6[facing]] = back;
  return out;
}

/** Lantern with Java-style sub-texture UVs (the texture is a sprite sheet). */
function lanternModel(tex, hanging) {
  const o = hanging ? 1 : 0;
  const uvBox = (from, to, side, cap) => { const el = box(from, to, tex); for (const [d, f] of Object.entries(el.faces)) f.uv = d === 'up' || d === 'down' ? cap : side; return el; };
  const body = uvBox([5, o, 5], [11, 7 + o, 11], [0, 2, 6, 9], [0, 9, 6, 15]);
  const head = uvBox([6, 7 + o, 6], [10, 9 + o, 10], [1, 0, 5, 2], [1, 10, 5, 14]);
  const top = 9 + o, hTop = hanging ? 16 : 11;
  const handle = [
    { quad: [[6.5, top, 8], [9.5, top, 8], [9.5, hTop, 8], [6.5, hTop, 8]], tex, uv: [11, 1, 14, 3] },
    { quad: [[8, top, 6.5], [8, top, 9.5], [8, hTop, 9.5], [8, hTop, 6.5]], tex, uv: [11, 1, 14, 3] },
  ];
  return [body, head, ...handle];
}

/** Hollow cauldron: 2px walls, floor at y=3..4, corner legs, optional liquid. */
function cauldronModel(tp, s) {
  const side = tp.key('cauldron_side'), top = tp.key('cauldron_top'), inner = tp.key('cauldron_inner'), bottom = tp.key('cauldron_bottom');
  const wall = (from, to, innerDir) => {
    const t = { up: top, down: bottom, north: side, south: side, east: side, west: side };
    t[innerDir] = inner;
    return box(from, to, t);
  };
  const els = [
    wall([0, 3, 0], [2, 16, 16], 'east'), wall([14, 3, 0], [16, 16, 16], 'west'),
    wall([2, 3, 0], [14, 16, 2], 'south'), wall([2, 3, 14], [14, 16, 16], 'north'),
    box([2, 3, 2], [14, 4, 14], { up: inner, down: bottom }),
  ];
  for (const [x, z] of [[0, 0], [12, 0], [0, 12], [12, 12]]) els.push(box([x, 0, z], [x + 4, 3, z + 4], side));
  const lvl = s.fill_level || 0;
  if (lvl > 0) {
    const h = 4 + Math.round((lvl / 6) * 11);
    const lava = s.cauldron_liquid === 'lava';
    els.push(box([2, h - 0.01, 2], [14, h, 14], { up: lava ? tp.key('still_lava') : tp.key('still_water_grey') }, { tint: lava ? null : TINT.water }));
  }
  return els;
}

export function collectTextures(model, set) {
  if (!model) return;
  for (const el of model.elements) {
    if (el.quad) set.add(el.tex);
    else for (const f of Object.values(el.faces)) set.add(f.tex);
  }
}

export { autoUV };
