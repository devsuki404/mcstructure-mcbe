// Block registry + friendly state translation for Bedrock.
// Block spec syntax:  name[key=val,key=val]   e.g. oak_stairs[facing=north,half=top]
// Friendly keys (Java-style) are mapped onto real Bedrock states per block:
//   facing=n|s|e|w|up|down  half=top|bottom  axis=x|y|z  open  hinge=left|right
//   lit  powered  age  waterlogged(water layer)  shape=...(stairs corner)
// Real Bedrock state names are always accepted too (prefix "minecraft:" optional).

let DATA = null; // { _version, blocks: { name: { s: {state:"t:v1|v2"}, tr, l } } }
let PARSED = new Map(); // name -> { states: {k:{t, values}}, defaults: {k:v} }

export function setBlockData(data) { DATA = data; PARSED = new Map(); }
export function blockDataVersion() { return DATA?._version ?? 18168865; }
export function hasBlockData() { return !!DATA; }

export const stripNs = (n) => (n.startsWith('minecraft:') ? n.slice(10) : n);

// Common aliases (Java names / shorthand → Bedrock name)
export const ALIASES = {
  grass: 'grass_block', dirt_path: 'grass_path', oak_door: 'wooden_door', oak_trapdoor: 'trapdoor',
  oak_fence_gate: 'fence_gate', oak_button: 'wooden_button', oak_pressure_plate: 'wooden_pressure_plate',
  oak_sign: 'standing_sign', oak_wall_sign: 'wall_sign', chain: 'iron_chain', sugar_cane: 'reeds',
  spawner: 'mob_spawner', snow_block: 'snow', snow: 'snow_layer', terracotta: 'hardened_clay',
  cobweb: 'web', lily_pad: 'waterlily', magma_block: 'magma', nether_bricks: 'nether_brick',
  red_nether_bricks: 'red_nether_brick', jack_o_lantern: 'lit_pumpkin', rose: 'poppy',
  water_cauldron: 'cauldron', powered_rail: 'golden_rail', end_stone_bricks: 'end_bricks',
  wall_torch: 'torch', stone_slab: 'smooth_stone_slab', redstone_lamp_lit: 'lit_redstone_lamp',
  bricks: 'brick_block', slime: 'slime', note_block: 'noteblock', melon: 'melon_block',
  quartz_pillar: 'quartz_pillar', moving_piston: 'moving_block', tall_seagrass: 'seagrass',
};

function parseEntry(name) {
  if (PARSED.has(name)) return PARSED.get(name);
  const raw = DATA?.blocks?.[name];
  if (!raw) return null;
  const states = {}, defaults = {};
  for (const [k, spec] of Object.entries(raw.s || {})) {
    const t = spec[0];
    const values = spec.slice(2).split('|').map((v) => (t === 's' ? v : Number(v)));
    states[k] = { t, values };
    defaults[k] = values[0];
  }
  const e = { name, states, defaults, transparent: !!raw.tr, light: raw.l || 0 };
  PARSED.set(name, e);
  return e;
}

export function getBlockInfo(name) { return DATA ? parseEntry(stripNs(name)) : null; }
export function allBlockNames() { return DATA ? Object.keys(DATA.blocks) : []; }

export function resolveName(name) {
  let n = stripNs(String(name).trim().toLowerCase());
  if (!DATA) return n;
  if (DATA.blocks[n]) return n;
  if (ALIASES[n] && DATA.blocks[ALIASES[n]]) return ALIASES[n];
  return null;
}

export function suggest(name, max = 5) {
  const q = stripNs(String(name).toLowerCase());
  const names = allBlockNames();
  const scored = [];
  const qt = q.split('_');
  for (const n of names) {
    let s = 0;
    if (n.includes(q)) s += 10 - Math.min(9, Math.abs(n.length - q.length) / 2);
    for (const t of qt) if (t && n.includes(t)) s += 2;
    if (s > 0) scored.push([s, n]);
  }
  scored.sort((a, b) => b[0] - a[0] || a[1].length - b[1].length);
  return scored.slice(0, max).map((x) => x[1]);
}

// ---------- direction helpers ----------
export const DIRS = {
  north: [0, 0, -1], south: [0, 0, 1], east: [1, 0, 0], west: [-1, 0, 0], up: [0, 1, 0], down: [0, -1, 0],
};
const DIR_ALIAS = { n: 'north', s: 'south', e: 'east', w: 'west', u: 'up', d: 'down', top: 'up', bottom: 'down', '+x': 'east', '-x': 'west', '+z': 'south', '-z': 'north', '+y': 'up', '-y': 'down' };
export const normDir = (d) => { d = String(d).toLowerCase(); return DIR_ALIAS[d] || d; };
export const OPP = { north: 'south', south: 'north', east: 'west', west: 'east', up: 'down', down: 'up' };
export const CW = { north: 'east', east: 'south', south: 'west', west: 'north', up: 'up', down: 'down' };
export const CCW = { north: 'west', west: 'south', south: 'east', east: 'north', up: 'up', down: 'down' };

// Per-state mapping between a cardinal direction and Bedrock values.
const WEIRDO = { east: 0, west: 1, south: 2, north: 3 };           // stairs
const FACING6 = { down: 0, up: 1, north: 2, south: 3, west: 4, east: 5 }; // facing_direction
const DIR4_SWNE = { south: 0, west: 1, north: 2, east: 3 };          // bed, beehive, bell, cocoa, hook...
const DIR4_TRAP = { east: 0, west: 1, south: 2, north: 3 };          // trapdoors
const inv = (m) => Object.fromEntries(Object.entries(m).map(([k, v]) => [v, k]));
const WEIRDO_I = inv(WEIRDO), FACING6_I = inv(FACING6), DIR4_SWNE_I = inv(DIR4_SWNE), DIR4_TRAP_I = inv(DIR4_TRAP);

const isTrapdoor = (n) => n.endsWith('trapdoor');
const isDoorName = (n) => n.endsWith('_door') && !n.endsWith('trapdoor');

/** Read the cardinal facing of a block (or null). */
export function getFacing(name, states) {
  name = stripNs(name);
  if ('weirdo_direction' in states) return WEIRDO_I[states.weirdo_direction];
  if ('minecraft:cardinal_direction' in states) {
    const c = states['minecraft:cardinal_direction'];
    // Bedrock doors store cardinal_direction rotated 90° cw from Java "facing"
    return isDoorName(name) ? CCW[c] : c;
  }
  if ('facing_direction' in states) return FACING6_I[states.facing_direction];
  if ('minecraft:facing_direction' in states) return states['minecraft:facing_direction'];
  if ('minecraft:block_face' in states) return states['minecraft:block_face'];
  if ('direction' in states) return (isTrapdoor(name) ? DIR4_TRAP_I : DIR4_SWNE_I)[states.direction];
  // Bedrock torch_facing_direction names the side of the supporting block (opposite of Java facing)
  if ('torch_facing_direction' in states) { const t = states.torch_facing_direction; return t === 'top' || t === 'unknown' ? 'up' : OPP[t]; }
  return null;
}

/** Return a copy of states with facing set (used by rotate and friendly). */
export function setFacing(name, states, dir) {
  name = stripNs(name);
  const s = { ...states };
  if ('weirdo_direction' in s && dir in WEIRDO) s.weirdo_direction = WEIRDO[dir];
  else if ('minecraft:cardinal_direction' in s && dir in WEIRDO) s['minecraft:cardinal_direction'] = isDoorName(name) ? CW[dir] : dir;
  else if ('facing_direction' in s && dir in FACING6) s.facing_direction = FACING6[dir];
  else if ('minecraft:facing_direction' in s) s['minecraft:facing_direction'] = dir;
  else if ('minecraft:block_face' in s) s['minecraft:block_face'] = dir;
  else if ('direction' in s && dir in WEIRDO) s.direction = (isTrapdoor(name) ? DIR4_TRAP : DIR4_SWNE)[dir];
  else if ('torch_facing_direction' in s) s.torch_facing_direction = dir === 'up' || dir === 'down' ? 'top' : OPP[dir];
  else if ('ground_sign_direction' in s && dir in WEIRDO) s.ground_sign_direction = { south: 0, west: 4, north: 8, east: 12 }[dir];
  else return null;
  return s;
}

const truthy = (v) => ['1', 'true', 'yes', 'on', 'y', 't'].includes(String(v).toLowerCase());

function coerce(info, key, val) {
  const st = info.states[key];
  if (st.t === 's') {
    const v = String(val);
    if (!st.values.includes(v)) throw new Error(`${info.name}: ${key} must be one of ${st.values.join('|')}`);
    return v;
  }
  let n = (val === true || val === false) ? (val ? 1 : 0) : (/^(true|false|yes|no|on|off)$/i.test(String(val)) ? (truthy(val) ? 1 : 0) : Number(val));
  if (!Number.isFinite(n) || !st.values.includes(n)) throw new Error(`${info.name}: ${key} must be one of ${st.values.join('|')}`);
  return n;
}

/**
 * Parse a block spec into { name, states, extra } where extra holds
 * placement hints (waterlogged). Throws on unknown block/state.
 */
export function parseBlockSpec(spec) {
  spec = String(spec).trim();
  const m = spec.match(/^([a-z0-9_:.\-]+)\s*(?:\[(.*)\])?$/i);
  if (!m) throw new Error(`bad block spec "${spec}"`);
  const name = resolveName(m[1]);
  if (!name) {
    const s = suggest(m[1]);
    throw new Error(`unknown block "${m[1]}"${s.length ? ' (did you mean ' + s.join(', ') + '?)' : ''}`);
  }
  const props = {};
  if (m[2]) for (const part of m[2].split(',')) {
    if (!part.trim()) continue;
    const eq = part.indexOf('=');
    const k = (eq < 0 ? part : part.slice(0, eq)).trim().replace(/^"|"$/g, '');
    const v = eq < 0 ? 'true' : part.slice(eq + 1).trim().replace(/^"|"$/g, '');
    props[k] = v;
  }
  return makeBlock(name, props);
}

/** Build a concrete block from name + friendly/raw props. */
export function makeBlock(name, props = {}) {
  name = stripNs(name);
  const info = DATA ? parseEntry(name) : null;
  if (!info) return { name, states: { ...props }, extra: {} };
  const states = { ...info.defaults };
  const extra = {};
  const has = (k) => k in info.states;
  for (let [k, v] of Object.entries(props)) {
    const key = k.toLowerCase();
    // raw state (with or without namespace)
    if (has(k)) { states[k] = coerce(info, k, v); continue; }
    if (has('minecraft:' + k)) { states['minecraft:' + k] = coerce(info, 'minecraft:' + k, v); continue; }
    switch (key) {
      case 'facing': case 'dir': case 'f': {
        const d = normDir(v);
        if ('lever_direction' in states) { states.lever_direction = coerce(info, 'lever_direction', d === 'up' ? 'up_north_south' : d === 'down' ? 'down_north_south' : d); break; }
        if (has('vine_direction_bits')) { states.vine_direction_bits = { south: 1, west: 2, north: 4, east: 8 }[OPP[d]] ?? 1; break; } // bits name the wall side
        const ns = setFacing(name, states, d);
        if (!ns) throw new Error(`${name} has no facing`);
        Object.assign(states, ns);
        break;
      }
      case 'half': case 'type': case 'h': {
        const top = /^(top|upper|up|t|1|true)$/i.test(v);
        if (key === 'type' && /double/i.test(v)) { extra.double = true; break; }
        if (has('minecraft:vertical_half')) states['minecraft:vertical_half'] = top ? 'top' : 'bottom';
        else if (has('upside_down_bit')) states.upside_down_bit = top ? 1 : 0;
        else if (has('upper_block_bit')) states.upper_block_bit = top ? 1 : 0;
        else if (has('top_slot_bit')) states.top_slot_bit = top ? 1 : 0;
        else throw new Error(`${name} has no half`);
        break;
      }
      case 'axis': case 'a':
        if (has('pillar_axis')) states.pillar_axis = coerce(info, 'pillar_axis', v);
        else if (has('portal_axis')) states.portal_axis = coerce(info, 'portal_axis', v);
        else throw new Error(`${name} has no axis`);
        break;
      case 'open': if (has('open_bit')) states.open_bit = truthy(v) ? 1 : 0; else throw new Error(`${name} has no open`); break;
      case 'hinge': if (has('door_hinge_bit')) states.door_hinge_bit = /right|r|1/i.test(v) ? 1 : 0; else throw new Error(`${name} has no hinge`); break;
      case 'powered': if (has('powered_bit')) states.powered_bit = truthy(v) ? 1 : 0; break;
      case 'lit': if (has('lit')) states.lit = truthy(v) ? 1 : 0; else if (has('extinguished')) states.extinguished = truthy(v) ? 0 : 1; break;
      case 'age': if (has('growth')) states.growth = coerce(info, 'growth', v); else if (has('age')) states.age = coerce(info, 'age', v); break;
      case 'shape': case 'corner': if (has('minecraft:corner')) states['minecraft:corner'] = coerce(info, 'minecraft:corner', v); break;
      case 'hanging': if (has('hanging')) states.hanging = truthy(v) ? 1 : 0; break;
      case 'waterlogged': case 'wl': extra.waterlogged = truthy(v); break;
      case 'layers': if (has('height')) states.height = coerce(info, 'height', Number(v) - 1); break;
      case 'candles': case 'count': if (has('candles')) states.candles = coerce(info, 'candles', Number(v) - 1); break;
      case 'rotation': if (has('ground_sign_direction')) states.ground_sign_direction = coerce(info, 'ground_sign_direction', v); break;
      case 'persistent': if (has('persistent_bit')) states.persistent_bit = truthy(v) ? 1 : 0; break;
      case 'snowy': break;
      default: throw new Error(`${name}: unknown state "${k}"${Object.keys(info.states).length ? ' (has: ' + Object.keys(info.states).map(stripNs).join(',') + ')' : ''}`);
    }
  }
  // leaves placed by builds should never decay
  if (has('persistent_bit') && !('persistent_bit' in props) && !('persistent' in props)) states.persistent_bit = 1;
  return { name, states, extra };
}

/** Rotate a block's states by quarter turns clockwise (viewed from above). */
export function rotateStates(name, states, quarters) {
  quarters = ((quarters % 4) + 4) % 4;
  if (!quarters) return states;
  let s = { ...states };
  const f = getFacing(name, s);
  if (f && f !== 'up' && f !== 'down') {
    let d = f; for (let i = 0; i < quarters; i++) d = CW[d];
    s = setFacing(name, s, d) || s;
  }
  if ('pillar_axis' in s && quarters % 2 === 1 && s.pillar_axis !== 'y') s.pillar_axis = s.pillar_axis === 'x' ? 'z' : 'x';
  if ('ground_sign_direction' in s) s.ground_sign_direction = (s.ground_sign_direction + quarters * 4) % 16;
  const rotBits = (keys) => {
    const vals = keys.map((k) => s[k]);
    for (let i = 0; i < 4; i++) s[keys[(i + quarters) % 4]] = vals[i];
  };
  if ('minecraft:connection_north' in s) rotBits(['minecraft:connection_north', 'minecraft:connection_east', 'minecraft:connection_south', 'minecraft:connection_west']);
  if ('vine_direction_bits' in s) { // S1 W2 N4 E8 -> cw: S->W->N->E->S
    let b = s.vine_direction_bits; for (let i = 0; i < quarters; i++) b = ((b << 1) | (b >> 3)) & 15; s.vine_direction_bits = b;
  }
  if ('wall_connection_type_north' in s) rotBits(['wall_connection_type_north', 'wall_connection_type_east', 'wall_connection_type_south', 'wall_connection_type_west']);
  return s;
}

/** Mirror states across an axis ('x' flips east/west, 'z' flips north/south). */
export function mirrorStates(name, states, axis) {
  let s = { ...states };
  const f = getFacing(name, s);
  const flip = axis === 'x' ? { east: 'west', west: 'east' } : { north: 'south', south: 'north' };
  if (f && flip[f]) s = setFacing(name, s, flip[f]) || s;
  if ('minecraft:corner' in s) {
    const c = s['minecraft:corner'];
    if (c.endsWith('_left')) s['minecraft:corner'] = c.replace('_left', '_right');
    else if (c.endsWith('_right')) s['minecraft:corner'] = c.replace('_right', '_left');
  }
  if ('door_hinge_bit' in s) s.door_hinge_bit = s.door_hinge_bit ? 0 : 1;
  const swap = (a, b) => { if (a in s) { const t = s[a]; s[a] = s[b]; s[b] = t; } };
  if (axis === 'x') { swap('minecraft:connection_east', 'minecraft:connection_west'); swap('wall_connection_type_east', 'wall_connection_type_west'); }
  else { swap('minecraft:connection_north', 'minecraft:connection_south'); swap('wall_connection_type_north', 'wall_connection_type_south'); }
  return s;
}

export function blockKey(name, states) {
  const ks = Object.keys(states).sort();
  return stripNs(name) + (ks.length ? '[' + ks.map((k) => `${stripNs(k)}=${states[k]}`).join(',') + ']' : '');
}

/** Compact one-line description of a block's states for search results. */
export function describeBlock(name) {
  const info = getBlockInfo(name);
  if (!info) return null;
  const parts = Object.entries(info.states).map(([k, s]) => `${stripNs(k)}=${s.values.length > 8 ? s.values.slice(0, 3).join('|') + '|..' + s.values[s.values.length - 1] : s.values.join('|')}`);
  return info.name + (parts.length ? ' [' + parts.join(', ') + ']' : '');
}

export function searchBlocks(query, max = 30) {
  const q = String(query || '').toLowerCase().trim();
  const names = allBlockNames().filter((n) => !q || q.split(/\s+/).every((t) => n.includes(t)));
  names.sort((a, b) => a.length - b.length || a.localeCompare(b));
  return { total: names.length, items: names.slice(0, max) };
}

// ---------- classification used by builders & renderers ----------
export const isAir = (n) => { n = stripNs(n); return n === 'air' || n === 'structure_void' || n === 'cave_air' || n === 'void_air'; };
export const isStairs = (n) => stripNs(n).endsWith('_stairs');
export const isFence = (n) => { n = stripNs(n); return n.endsWith('_fence') || n === 'fence'; };
export const isFenceGate = (n) => stripNs(n).includes('fence_gate');
export const isWall = (n) => { n = stripNs(n); return n.endsWith('_wall') && !n.includes('banner') && !n.includes('sign') && !n.includes('fan') && !n.includes('torch') && !n.includes('head') && !n.includes('skull'); };
export const isPane = (n) => { n = stripNs(n); return n.endsWith('glass_pane') || n === 'iron_bars' || n.endsWith('_bars'); };
export const isSlab = (n) => { n = stripNs(n); return n.endsWith('_slab') && !n.includes('double'); };
export const isDoor = (n) => { n = stripNs(n); return n.endsWith('_door') && !n.includes('trapdoor'); };
export const isTrap = isTrapdoor;
