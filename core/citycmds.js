// City / ruin tools (inspired by studying a real Bedrock city map: asphalt roads with yellow centre lines and
// raised slab sidewalks, flat-roof blocks with window grids and floor bands, decay with cracked/mossy blocks,
// broken windows, vines and rubble).
import { makeBlock, isAir, getBlockInfo, stripNs, getFacing, DIRS, OPP } from './blocks.js';
import { packKey, unpackKey } from './structure.js';
import { rotateStates } from './blocks.js';
import { hashSeed } from './noise.js';
import { containerNBT, containerId, parseItems, LOOT_TABLES } from './loot.js';
import { nbt, T as NT } from './nbt.js';

export const CITY_HELP = `CITY & RUINS (worlds; apartment/ruin also work in normal models)
road x,z x,z.. [w=5] [style=asphalt|cobble|stone|dirt] [walk=2] [lamps=16] [lamp=street_lamp|lamp_post] [decay=0..60]   graded road with curbs/sidewalks, centre line, street lamps
street x1,z1 x2,z2 MODEL[,MODEL2..] [side=both|left|right] [gap=3] [setback=2] [w=5] [walk=2] [skip=a-b,c-d]   line buildings up along a straight road, fronts facing it
apartment X Y Z W D FLOORS [style=concrete|brick|quartz|terracotta|ruined] [face=s|n|e|w] [roof=flat|garden]   flat-roof block: window grid, floor bands, entrance, rooftop units
ruin x1 y1 z1 x2 y2 z2 [pct=25] [moss=35] [vines=20] [webs=6] [debris=40] [seed=1]   decay: collapse (top-heavy), broken glass, cracked/mossy blocks, vines, cobwebs, rubble, moss
paste MODEL X Z [face=s|n|e|w] [pad] [margin=3] [keepground] [found=B]   front (+z when built) faces 'face'; drops the model's lawn layer; fills foundations
loot X Y Z [table=NAME] [items=bread:6,iron_ingot:3]  |  loot x1 y1 z1 x2 y2 z2 table=NAME   fill chests/barrels (tables: ${LOOT_TABLES.slice(0, 12).join(' ')} village/... ; aliases dungeon bonus house blacksmith church outpost treasure)
templates: street_lamp car car_wreck bus chimney chimney_roof`;

export const CITY_CMDS = new Set(['road', 'street', 'apartment', 'ruin', 'loot']);
const PLANTS = /grass$|fern|flower|poppy|dandelion|tulip|daisy|bush|petals|orchid|allium|bluet|cornflower|lily|rose|lilac|peony|wildflowers|sapling/;
const GROUND = /^(grass_block|dirt|grass_path|coarse_dirt|gravel|sand|podzol|moss_block|farmland|mycelium|snow|rooted_dirt|dirt_with_roots|mud|red_sand|snow_layer)$/;

const pts = (toks, ctx) => toks.filter((t) => /^-?[^=(]+,[^=(]+$/.test(t)).map((t) => t.split(',').map((v) => ctx.num(v)));
const optOf = (a) => (k) => { const t = a.find((x) => x.toLowerCase().startsWith(k + '=')); return t ? t.slice(k.length + 1) : undefined; };
const flagOf = (a) => (k) => a.some((x) => x.toLowerCase() === k);
const rnd = (x, y, z, s) => (hashSeed(`${x},${y},${z},${s}`) % 100000) / 100000;

// ---------------------------------------------------------------- paste (shared with worldcmds)
const FACE_ROT = { s: 0, south: 0, w: 1, west: 1, n: 2, north: 2, e: 3, east: 3 };
export function pasteModel(ctx, W, src, x, z, o = {}) {
  const rot = o.face !== undefined ? FACE_ROT[o.face] ?? 0 : (((Number(o.rot || 0) / 90) | 0) % 4 + 4) % 4;
  const { min, max } = src.bounds();
  const sx = max[0] - min[0] + 1, sz = max[2] - min[2] + 1, sy = max[1] - min[1] + 1;
  const fw = rot % 2 ? sz : sx, fd = rot % 2 ? sx : sz;
  const hs = []; for (let dz = 0; dz < fd; dz++) for (let dx = 0; dx < fw; dx++) { const h = W.heightAt(x + dx, z + dz); if (h !== null) hs.push(h); }
  if (!hs.length) throw new Error('paste: footprint outside world');
  if (o.skipWater) { let wet = 0; for (let dz = 0; dz < fd; dz++) for (let dx = 0; dx < fw; dx++) if (W.inside(x + dx, z + dz)) { const c = W.col(x + dx, z + dz); if (W.water[c] > W.heights[c]) wet++; } if (wet > fw * fd * 0.12) return null; }
  hs.sort((p, q) => p - q);
  const gy = o.y !== undefined && o.y !== 'auto' ? o.y : hs[hs.length >> 1];
  const m = Number(o.margin ?? 3);
  if (o.pad) {
    for (let dz = -m; dz < fd + m; dz++) for (let dx = -m; dx < fw + m; dx++) {
      const X = x + dx, Z = z + dz; if (!W.inside(X, Z)) continue;
      const out = Math.max(0, -dx, dx - fw + 1, -dz, dz - fd + 1); const c = W.col(X, Z);
      const t = out === 0 ? 1 : Math.max(0, 1 - out / (m + 1));
      W.heights[c] = Math.round(W.heights[c] + (gy - W.heights[c]) * t);
    }
    W.auto(x - m, z - m, x + fw + m, z + fd + m);
    for (let dz = -m; dz < fd + m; dz++) for (let dx = -m; dx < fw + m; dx++) {
      const X = x + dx, Z = z + dz; if (!W.inside(X, Z)) continue;
      const h0 = W.heights[W.col(X, Z)];
      for (let Y = Math.min(h0, gy) - 1; Y <= gy + sy + 12; Y++) if (W.editIdx(X, Y, Z) >= 0) W.setEditIdx(X, Y, Z, -1);
    }
  }
  const found = o.found ? ctx.block(o.found) : ctx.block('mix(cobblestone:3,stone_bricks:2,mossy_cobblestone:1)');
  const tr = (bx, bz) => { let lx = bx - min[0], lz = bz - min[2]; for (let r = 0; r < rot; r++) { const t = lx; lx = (r % 2 === 0 ? sz : sx) - 1 - lz; lz = t; } return [x + lx, z + lz]; };
  let placed = 0;
  for (const [k, idx] of src.blocks) {
    const [bx, by, bz] = unpackKey(k); const p = src.palette[idx];
    if (p.name === 'structure_void') continue;
    if (!o.keepground && by === min[1] && GROUND.test(p.name)) continue; // the model's own lawn/path layer: keep the terrain instead
    if (!o.keepground && by === min[1] + 1 && PLANTS.test(p.name)) continue;
    const [X, Z] = tr(bx, bz); const Y = gy + (by - min[1]);
    const st = rot ? rotateStates(p.name, p.states, rot) : p.states;
    W.set(X, Y, Z, { name: p.name, states: st }); ctx.touch(packKey(X, Y, Z)); placed++;
    const be = src.blockEntities.get(k); // chest loot etc. travels with the building
    if (be) { const v = { ...(be.block_entity_data ? be.block_entity_data.value : be) }; v.x = nbt.int(X); v.y = nbt.int(Y); v.z = nbt.int(Z); delete v.pairx; delete v.pairz; W.blockEntities.set(packKey(X, Y, Z), v); }
    // foundation: fill gaps between the model's bottom layer and lower terrain
    if (by === min[1] && !isAir(p.name)) { const h = W.heightAt(X, Z); for (let fy = h + 1; fy < Y; fy++) ctx.put(X, fy, Z, found); }
  }
  ctx.placed += placed;
  return { x, z, w: fw, d: fd, y: gy };
}

// ---------------------------------------------------------------- commands
export function cityCommand(ctx, cmd, a) {
  const opt = optOf(a), flag = flagOf(a);
  const M = ctx.m;
  switch (cmd) {
    case 'road': return road(ctx, M, a, opt, flag);
    case 'street': return street(ctx, M, a, opt, flag);
    case 'apartment': return apartment(ctx, M, a, opt, flag);
    case 'ruin': return ruin(ctx, M, a, opt, flag);
    case 'loot': return loot(ctx, M, a, opt);
  }
}

const ROAD_STYLES = {
  asphalt: { deck: 'smooth_stone', rail: 'iron_bars', road: 'mix(gray_concrete:6,cyan_terracotta:2,andesite:1)', line: 'yellow_terracotta', walk: 'smooth_stone_slab', curb: 'smooth_stone', crack: 'mix(coarse_dirt:3,moss_block:2,cobblestone:2,gravel:1)' },
  cobble: { road: 'mix(cobblestone:4,stone_bricks:3,andesite:2,mossy_cobblestone:1)', walk: null, crack: 'mix(gravel:2,mossy_cobblestone:2,coarse_dirt:1)' },
  stone: { deck: 'stone_bricks', rail: 'stone_brick_wall', road: 'mix(stone_bricks:5,polished_andesite:3,cracked_stone_bricks:1)', walk: 'stone_brick_slab', curb: 'stone_bricks', crack: 'mix(cobblestone:2,gravel:1,mossy_stone_bricks:2)' },
  dirt: { road: 'mix(grass_path:3,coarse_dirt:2,gravel:1)', walk: null, crack: 'mix(coarse_dirt:2,grass_block:1)' },
};

function road(ctx, W, a, opt, flag) {
  if (!W.isWorld) throw new Error('road needs a world (use fill/line in models)');
  const P = pts(a, ctx); if (P.length < 2) throw new Error('road x,z x,z ... [w=5]');
  const st = ROAD_STYLES[opt('style') || 'asphalt']; if (!st) throw new Error('style: ' + Object.keys(ROAD_STYLES).join('|'));
  const w = Number(opt('w') || 5), walk = st.walk ? Number(opt('walk') ?? 2) : 0, decay = Number(opt('decay') || 0), lampEvery = Number(opt('lamps') || 0);
  const half = w / 2, outer = half + walk;
  const roadB = ctx.block(st.road), lineB = st.line ? ctx.block(st.line) : null, crackB = ctx.block(st.crack);
  const walkB = st.walk ? ctx.block(st.walk) : null, curbB = st.curb ? ctx.block(st.curb) : null;
  // samples along the polyline with running distance
  const S = []; let dist = 0;
  for (let i = 0; i < P.length - 1; i++) {
    const [ax, az] = P[i], [bx, bz] = P[i + 1]; const L = Math.hypot(bx - ax, bz - az); const n = Math.max(1, Math.ceil(L * 2));
    for (let t = 0; t <= n; t++) { const x = ax + (bx - ax) * t / n, z = az + (bz - az) * t / n; S.push({ x, z, d: dist + L * t / n, dir: [(bx - ax) / (L || 1), (bz - az) / (L || 1)] }); }
    dist += L;
  }
  // graded height: smoothed terrain along the road (no bumps), never below sea+1
  const raw = S.map((s) => W.heightAt(Math.round(s.x), Math.round(s.z)) ?? W.seaLevel + 1);
  const win = 12; const grade = raw.map((_, i) => { let sum = 0, n = 0; for (let j = Math.max(0, i - win); j <= Math.min(raw.length - 1, i + win); j++) { sum += raw[j]; n++; } return Math.max(W.seaLevel + 1, Math.round(sum / n)); });
  // best (closest) sample per column
  const cells = new Map();
  S.forEach((s, i) => {
    const r = Math.ceil(outer + 3);
    for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
      const X = Math.round(s.x) + dx, Z = Math.round(s.z) + dz; if (!W.inside(X, Z)) continue;
      const dd = Math.hypot(X - s.x, Z - s.z); if (dd > outer + 3) continue;
      const k = X * 100003 + Z; const cur = cells.get(k);
      if (!cur || dd < cur.dd) cells.set(k, { X, Z, dd, y: grade[i], along: s.d, side: Math.sign((X - s.x) * -s.dir[1] + (Z - s.z) * s.dir[0]) });
    }
  });
  const deckB = ctx.block(st.deck || 'spruce_planks'), railB = ctx.block(st.rail || 'spruce_fence');
  for (const c of cells.values()) {
    const col = W.col(c.X, c.Z);
    const wet = W.water[col] !== -32768 && W.water[col] >= W.heights[col];
    if (wet && c.dd <= outer + 0.5) {
      // bridge: deck one above the water surface, railings on the edges, water stays underneath
      const dy = Math.max(c.y, W.water[col] + 1);
      for (let Y = dy; Y <= dy + 24; Y++) if (W.editIdx(c.X, Y, c.Z) >= 0) W.setEditIdx(c.X, Y, c.Z, -1);
      W.set(c.X, dy, c.Z, deckB.mix ? pickMix(deckB, c.X, dy, c.Z) : deckB);
      if (c.dd > outer - 0.6) W.set(c.X, dy + 1, c.Z, railB);
      continue;
    }
    if (wet) continue;
    if (c.dd <= outer + 0.5) {
      W.heights[col] = c.y; W.water[col] = -32768; W.painted[col] = 1;
      for (let Y = c.y + 1; Y <= c.y + 24; Y++) if (W.editIdx(c.X, Y, c.Z) >= 0) W.setEditIdx(c.X, Y, c.Z, -1); // clear trees/plants on the road
      for (let Y = c.y - 3; Y <= c.y; Y++) if (W.editIdx(c.X, Y, c.Z) >= 0) W.setEditIdx(c.X, Y, c.Z, -1);
      let b;
      if (c.dd <= half) {
        b = roadB;
        if (lineB && c.dd < 0.6 && Math.floor(c.along / 3) % 2 === 0) b = lineB;
        if (decay && rnd(c.X, 0, c.Z, 41) * 100 < decay * 0.6) {
          b = crackB; const pk = crackB.mix ? pickMix(crackB, c.X, c.y, c.Z) : crackB;
          // grass only grows in cracks that are soil (coarse dirt / moss), never on cobble or gravel
          if (/coarse_dirt|moss_block|grass_block/.test(pk.name) && rnd(c.X, 1, c.Z, 42) * 100 < decay * 1.5) ctx.put(c.X, c.y + 1, c.Z, ctx.block(decay > 30 ? 'mix(short_grass:5,fern:2)' : 'short_grass'));
        }
      } else {
        b = curbB || roadB; // the sidewalk sits half a block higher (slab on top) for a curb
        if (walkB) { W.set(c.X, c.y + 1, c.Z, walkB.mix ? null : walkB); }
        if (decay && rnd(c.X, 2, c.Z, 43) * 100 < decay * 0.3) { W.setEditIdx(c.X, c.y + 1, c.Z, -1); b = crackB; }
      }
      const pick = b.mix ? pickMix(b, c.X, c.y, c.Z) : b;
      W.surf[col] = W.intern(pick.name, pick.states); W.fillB[col] = W.intern('gravel');
    } else {
      // shoulders: blend terrain towards the road grade
      const t = 1 - (c.dd - outer) / 3.5; W.heights[col] = Math.round(W.heights[col] + (c.y - W.heights[col]) * Math.max(0, t));
    }
  }
  W.auto(...bbox(cells));
  // street lamps on alternating sides, arm over the road
  if (lampEvery) {
    for (let d = lampEvery / 2, side = 1; d < dist; d += lampEvery, side = -side) {
      const s = S.reduce((b, q) => (Math.abs(q.d - d) < Math.abs(b.d - d) ? q : b), S[0]);
      const nx = -s.dir[1] * side, nz = s.dir[0] * side; // normal pointing to this side
      const edge = walk ? outer - 0.5 : outer + 1; const X = Math.round(s.x + nx * edge), Z = Math.round(s.z + nz * edge); if (!W.inside(X, Z)) continue;
      const facing = Math.abs(nx) > Math.abs(nz) ? (nx > 0 ? 'w' : 'e') : (nz > 0 ? 'n' : 's'); // arm points back to the road
      const lampT = opt('lamp') || 'street_lamp';
      ctx.tpl([lampT, String(X), String(W.heightAt(X, Z) + (walk && walkB ? 2 : 1)), String(Z), `facing=${facing}`], (k) => (k === 'facing' ? facing : undefined));
    }
  }
}

function street(ctx, W, a, opt, flag) {
  if (!W.isWorld) throw new Error('street needs a world');
  if (a.length < 3) throw new Error('street x1,z1 x2,z2 MODEL[,MODEL..]');
  const P = [a[0], a[1]].map((t) => t.split(',').map((v) => ctx.num(v)));
  const names = a[2].split(',').filter(Boolean);
  if (!names.length) throw new Error('street: list model names');
  const models = names.map((n) => { const m = ctx.s.models.get(n); if (!m || m.isWorld) throw new Error(`street: no model "${n}"`); return m; });
  const side = opt('side') || 'both', gap = Number(opt('gap') ?? 3), setback = Number(opt('setback') ?? 2), w = Number(opt('w') || 5), walk = Number(opt('walk') ?? 2);
  const [[x1, z1], [x2, z2]] = P; const alongX = Math.abs(x2 - x1) >= Math.abs(z2 - z1);
  const skips = (opt('skip') || '').split(',').filter(Boolean).map((r) => r.split('-').map(Number)); // keep crossroads/plazas free
  const off = Math.ceil(w / 2 + walk) + setback;
  let i = 0;
  for (const sd of side === 'both' ? ['left', 'right'] : [side]) {
    let pos = alongX ? Math.min(x1, x2) : Math.min(z1, z2); const end = alongX ? Math.max(x1, x2) : Math.max(z1, z2);
    while (true) {
      const m = models[i++ % models.length]; const { min, max } = m.bounds(); const sx = max[0] - min[0] + 1, sz = max[2] - min[2] + 1;
      // the building's front must face the road
      const face = alongX ? (sd === 'left' ? 's' : 'n') : (sd === 'left' ? 'e' : 'w');
      const fw = (FACE_ROT[face] % 2) ? sz : sx, fd = (FACE_ROT[face] % 2) ? sx : sz;
      const width = alongX ? fw : fd, depth = alongX ? fd : fw;
      if (pos + width - 1 > end) break;
      const hit = skips.find(([a0, b0]) => pos <= b0 && pos + width - 1 >= a0);
      if (hit) { pos = hit[1] + 1; i--; continue; }
      const t = alongX ? (pos + width / 2 - x1) / ((x2 - x1) || 1) : (pos + width / 2 - z1) / ((z2 - z1) || 1);
      const cl = alongX ? z1 + (z2 - z1) * t : x1 + (x2 - x1) * t; // road centre line at this point
      let X, Z;
      if (alongX) { X = pos; Z = sd === 'left' ? Math.round(cl - off - depth + 1) : Math.round(cl + off); }
      else { Z = pos; X = sd === 'left' ? Math.round(cl - off - depth + 1) : Math.round(cl + off); }
      const r = pasteModel(ctx, W, m, X, Z, { face, pad: true, margin: Number(opt('margin') ?? 3), skipWater: true });
      if (!r) { pos += 4; i--; continue; } // lot is in water: try a bit further along
      pos += width + gap;
    }
  }
}

const APT = {
  concrete: { wall: 'mix(light_gray_concrete:6,white_concrete:2,smooth_stone:1)', pillar: 'gray_concrete', band: 'smooth_stone', glass: 'gray_stained_glass_pane', roof: 'smooth_stone_slab', floor: 'smooth_stone', door: 'iron_door', sill: 'smooth_stone_slab[half=top]' },
  brick: { wall: 'mix(brick_block:6,granite:1)', pillar: 'stone_bricks', band: 'stone_bricks', glass: 'glass_pane', roof: 'stone_brick_slab', floor: 'spruce_planks', door: 'dark_oak_door', sill: 'stone_brick_slab[half=top]' },
  quartz: { wall: 'mix(quartz_block:6,smooth_quartz:2)', pillar: 'quartz_pillar', band: 'smooth_stone', glass: 'light_blue_stained_glass_pane', roof: 'quartz_slab', floor: 'polished_andesite', door: 'iron_door', sill: 'quartz_slab[half=top]' },
  terracotta: { wall: 'mix(white_terracotta:5,light_gray_terracotta:2)', pillar: 'cyan_terracotta', band: 'light_gray_terracotta', glass: 'glass_pane', roof: 'smooth_stone_slab', floor: 'birch_planks', door: 'birch_door', sill: 'smooth_stone_slab[half=top]' },
  ruined: { wall: 'mix(stone_bricks:4,cracked_stone_bricks:3,mossy_stone_bricks:2,andesite:1)', pillar: 'chiseled_stone_bricks', band: 'mix(stone_bricks:2,cracked_stone_bricks:1)', glass: 'iron_bars', roof: 'stone_brick_slab', floor: 'mix(stone:3,cobblestone:1)', door: 'iron_door', sill: 'stone_brick_slab[half=top]' },
};

function apartment(ctx, M, a, opt, flag) {
  const x0 = ctx.num(a[0]), y0 = ctx.num(a[1]), z0 = ctx.num(a[2]);
  const W = Math.max(5, ctx.num(a[3])), D = Math.max(5, ctx.num(a[4])), F = Math.max(1, ctx.num(a[5]));
  const st = APT[opt('style') || 'concrete']; if (!st) throw new Error('style: ' + Object.keys(APT).join('|'));
  const B = (s) => ctx.block(s);
  const wall = B(st.wall), pillar = B(st.pillar), band = B(st.band), glass = B(st.glass), roof = B(st.roof), floor = B(st.floor);
  const face = (opt('face') || 's')[0];
  const fh = 4, H = F * fh;
  const put = (x, y, z, b) => ctx.put(x0 + x, y0 + y, z0 + z, b);
  // floors, shell, corner pillars, floor bands
  for (let f = 0; f <= F; f++) for (let x = 0; x < W; x++) for (let z = 0; z < D; z++) put(x, f * fh, z, f === 0 || f === F ? floor : floor);
  for (let y = 1; y < H; y++) for (let x = 0; x < W; x++) for (let z = 0; z < D; z++) {
    const edge = x === 0 || z === 0 || x === W - 1 || z === D - 1; if (!edge) { put(x, y, z, makeBlock('air', {})); continue; }
    const corner = (x === 0 || x === W - 1) && (z === 0 || z === D - 1);
    const lvl = y % fh;
    if (corner) { put(x, y, z, pillar); continue; }
    if (lvl === 0) { put(x, y, z, band); continue; }
    // window bays: pillar every 3rd column, glass at levels 1..2 between
    const u = x === 0 || x === W - 1 ? z : x;
    const isPier = u % 3 === 0;
    put(x, y, z, !isPier && (lvl === 1 || lvl === 2) ? glass : wall);
  }
  // entrance on the front face, ground floor: 2-wide doorway with a canopy
  const mid = (face === 'n' || face === 's' ? Math.floor(W / 2) : Math.floor(D / 2));
  const front = { s: [mid, D - 1], n: [mid, 0], e: [W - 1, mid], w: [0, mid] }[face];
  const dirs = { s: [1, 0], n: [1, 0], e: [0, 1], w: [0, 1] }[face];
  const doorFacing = { s: 'north', n: 'south', e: 'west', w: 'east' }[face];
  for (const k of [0, 1]) {
    const dx = front[0] + dirs[0] * (k - 0), dz = front[1] + dirs[1] * (k - 0);
    put(dx, 1, dz, B(`${st.door}[facing=${doorFacing},hinge=${k ? 'right' : 'left'}]`));
  }
  // roof: parapet + rooftop units (AC boxes, water tank, stair hut)
  for (let x = 0; x < W; x++) for (let z = 0; z < D; z++) if (x === 0 || z === 0 || x === W - 1 || z === D - 1) put(x, H + 1, z, roof);
  const r = (k) => Math.floor(rnd(x0, y0 + k, z0, 9) * 1000);
  if (opt('roof') === 'garden') {
    for (let x = 1; x < W - 1; x++) for (let z = 1; z < D - 1; z++) put(x, H, z, B('grass_block'));
    for (let i = 0; i < Math.floor(W * D / 18); i++) put(1 + r(i) % (W - 2), H + 1, 1 + r(i + 50) % (D - 2), B('mix(short_grass:4,azalea:1,poppy:1)'));
  } else {
    const units = Math.max(1, Math.floor(W * D / 60));
    for (let i = 0; i < units; i++) { const ux = 2 + r(i) % Math.max(1, W - 4), uz = 2 + r(i + 7) % Math.max(1, D - 4); put(ux, H + 1, uz, B('iron_block')); put(ux, H + 2, uz, B('iron_trapdoor[half=bottom]')); }
    if (W >= 8 && D >= 8) { for (let x = 1; x <= 3; x++) for (let z = 1; z <= 3; z++) for (let y = H + 1; y <= H + 3; y++) put(x, y, z, x === 2 && z === 2 && y < H + 3 ? makeBlock('air', {}) : wall); put(2, H + 1, 3, B(`${st.door}[facing=south]`)); }
  }
}

function ruin(ctx, M, a, opt, flag) {
  const [x1, y1, z1] = [ctx.num(a[0]), ctx.num(a[1]), ctx.num(a[2])].map((v, i) => v + ctx.origin[i]);
  const [x2, y2, z2] = [ctx.num(a[3]), ctx.num(a[4]), ctx.num(a[5])].map((v, i) => v + ctx.origin[i]);
  const lo = [Math.min(x1, x2), Math.min(y1, y2), Math.min(z1, z2)], hi = [Math.max(x1, x2), Math.max(y1, y2), Math.max(z1, z2)];
  const vol = (hi[0] - lo[0] + 1) * (hi[1] - lo[1] + 1) * (hi[2] - lo[2] + 1); if (vol > 3e6) throw new Error('ruin region too large');
  const pct = Number(opt('pct') ?? 25) / 100, moss = Number(opt('moss') ?? 35) / 100, vines = Number(opt('vines') ?? 20) / 100, webs = Number(opt('webs') ?? 6) / 100, debris = Number(opt('debris') ?? 40) / 100, seed = Number(opt('seed') || 1);
  const AGE = { stone_bricks: ['cracked_stone_bricks', 'mossy_stone_bricks'], cobblestone: ['cobblestone', 'mossy_cobblestone'], brick_block: ['brick_block', 'mossy_cobblestone'], stone_brick_stairs: ['stone_brick_stairs', 'mossy_stone_brick_stairs'], stone_brick_slab: ['stone_brick_slab', 'mossy_stone_brick_slab'], deepslate_bricks: ['cracked_deepslate_bricks', 'cracked_deepslate_bricks'], polished_blackstone_bricks: ['cracked_polished_blackstone_bricks', 'cracked_polished_blackstone_bricks'] };
  const get = (x, y, z) => M.get(x, y, z); const air = (b) => !b || isAir(b.name);
  const H = hi[1] - lo[1] + 1;
  const fallen = [];
  for (let x = lo[0]; x <= hi[0]; x++) for (let z = lo[2]; z <= hi[2]; z++) {
    // a collapse noise per column: some columns lose a lot more (holes, missing corners)
    const colN = rnd(x >> 2, 0, z >> 2, seed);
    for (let y = hi[1]; y >= lo[1]; y--) {
      const b = get(x, y, z); if (air(b) || /water|lava|bedrock/.test(b.name)) continue;
      if (M.isWorld && y <= M.heightAt(x, z)) continue; // never eat the terrain
      if ('upper_block_bit' in b.states || 'head_piece_bit' in b.states) continue; // doors/beds/tall plants stay whole
      const hRel = (y - lo[1]) / H, r = rnd(x, y, z, seed);
      let pRemove = pct * (0.25 + 1.6 * hRel) * (0.4 + 1.4 * colN);
      if (/glass|pane/.test(b.name)) pRemove = Math.max(pRemove, 0.55);
      if (r < pRemove) { ctx.put(x, y, z, makeBlock('air', {})); if (!/glass|pane|leaves|plant|grass|flower/.test(b.name) && rnd(x, y, z, seed + 1) < debris) fallen.push([x, y, z]); continue; }
      const age = AGE[stripNs(b.name)];
      if (age && rnd(x, y, z, seed + 2) < moss) ctx.put(x, y, z, makeBlock(age[rnd(x, y, z, seed + 3) < 0.5 ? 0 : 1], b.states));
    }
  }
  // blocks left hanging with no solid neighbour fall down too
  for (let x = lo[0]; x <= hi[0]; x++) for (let z = lo[2]; z <= hi[2]; z++) for (let y = lo[1] + 1; y <= hi[1]; y++) {
    const b = get(x, y, z); if (air(b) || (M.isWorld && y <= M.heightAt(x, z))) continue;
    if ('upper_block_bit' in b.states || /vine|web|carpet/.test(b.name)) continue;
    const n = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].filter(([dx, dy, dz]) => !air(get(x + dx, y + dy, z + dz))).length;
    if (n === 0) { ctx.put(x, y, z, makeBlock('air', {})); fallen.push([x, y, z]); }
  }
  // small chunks no longer connected to the ground (bits of collapsed roof) come down as rubble
  {
    const K = (x, y, z) => `${x},${y},${z}`; const seen = new Set(); const stack = [];
    const inR = (x, y, z) => x >= lo[0] && x <= hi[0] && y >= lo[1] && y <= hi[1] && z >= lo[2] && z <= hi[2];
    const grounded = (x, y, z) => y === lo[1] || (M.isWorld && y - 1 <= M.heightAt(x, z)) || (!inR(x, y - 1, z) && !air(get(x, y - 1, z)));
    for (let x = lo[0]; x <= hi[0]; x++) for (let z = lo[2]; z <= hi[2]; z++) for (let y = lo[1]; y <= hi[1]; y++) { const b = get(x, y, z); if (!air(b) && grounded(x, y, z)) { seen.add(K(x, y, z)); stack.push([x, y, z]); } }
    while (stack.length) { const [x, y, z] = stack.pop(); for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) { const X = x + dx, Y = y + dy, Z = z + dz; if (!inR(X, Y, Z) || seen.has(K(X, Y, Z)) || air(get(X, Y, Z))) continue; seen.add(K(X, Y, Z)); stack.push([X, Y, Z]); } }
    const done = new Set();
    for (let x = lo[0]; x <= hi[0]; x++) for (let z = lo[2]; z <= hi[2]; z++) for (let y = lo[1]; y <= hi[1]; y++) {
      const k = K(x, y, z); if (seen.has(k) || done.has(k) || air(get(x, y, z))) continue;
      const comp = []; const st = [[x, y, z]]; done.add(k);
      while (st.length && comp.length < 60) { const p = st.pop(); comp.push(p); for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) { const X = p[0] + dx, Y = p[1] + dy, Z = p[2] + dz, kk = K(X, Y, Z); if (!inR(X, Y, Z) || done.has(kk) || seen.has(kk) || air(get(X, Y, Z))) continue; done.add(kk); st.push([X, Y, Z]); } }
      if (comp.length < 60) for (const [cx, cy, cz] of comp) {
        const b = get(cx, cy, cz);
        if (b && 'upper_block_bit' in b.states) { const oy = b.states.upper_block_bit ? cy - 1 : cy + 1; const o = get(cx, oy, cz); if (o && o.name === b.name) ctx.put(cx, oy, cz, makeBlock('air', {})); }
        ctx.put(cx, cy, cz, makeBlock('air', {})); fallen.push([cx, cy, cz]);
      }
    }
  }
  // rubble: fallen blocks land on the first solid surface below (as cobble/gravel piles)
  const rubble = ctx.block('mix(cobblestone:3,gravel:2,mossy_cobblestone:1,andesite:1)');
  for (const [x, y0, z] of fallen) { let y = y0 - 1; while (y >= lo[1] - 1 && air(get(x, y, z))) y--; if (!air(get(x, y, z)) && air(get(x, y + 1, z))) ctx.put(x, y + 1, z, rubble); } // only lands on something solid
  // overgrowth: vines on outside walls, cobwebs in interior corners, moss on floors
  for (let x = lo[0]; x <= hi[0]; x++) for (let z = lo[2]; z <= hi[2]; z++) for (let y = lo[1]; y <= hi[1] + 1; y++) {
    const b = get(x, y, z); if (!air(b)) continue;
    const r = rnd(x, y, z, seed + 5);
    const solid = (dx, dy, dz) => M.isSolidAt(x + dx, y + dy, z + dz);
    const wallDir = [['north', 0, -1], ['south', 0, 1], ['west', -1, 0], ['east', 1, 0]].find(([, dx, dz]) => solid(dx, 0, dz));
    const below = get(x, y - 1, z);
    if (wallDir && r < vines * 0.25 && !solid(0, 1, 0)) {
      const facing = { north: 'south', south: 'north', west: 'east', east: 'west' }[wallDir[0]]; // vine faces away from its wall
      const len = 1 + Math.floor(rnd(x, y, z, seed + 6) * 5);
      for (let k = 0; k < len && air(get(x, y - k, z)); k++) ctx.put(x, y - k, z, makeBlock('vine', { facing }));
    } else if (solid(0, 1, 0) && wallDir && r < webs) ctx.put(x, y, z, makeBlock('web', {}));
    else if (below && !air(below) && M.isSolidAt(x, y - 1, z) && r < moss * 0.12) ctx.put(x, y, z, ctx.block('mix(moss_carpet:4,azalea_leaves:1)'));
  }
  // attachments whose wall/ceiling/floor collapsed (ladders, vines, torches, lanterns) drop too; repeat for chains
  const filled = (x, y, z) => !air(get(x, y, z));
  for (let pass = 0; pass < 6; pass++) {
    let n = 0;
    for (let x = lo[0] - 1; x <= hi[0] + 1; x++) for (let z = lo[2] - 1; z <= hi[2] + 1; z++) for (let y = lo[1]; y <= hi[1] + 1; y++) {
      const b = get(x, y, z); if (air(b)) continue; const nm = stripNs(b.name), s = b.states; let ok = true;
      if (nm === 'ladder' || 'torch_facing_direction' in s) { const f = getFacing(nm, s); if (f === 'up') ok = filled(x, y - 1, z); else if (f && f !== 'down') { const v = DIRS[OPP[f]]; ok = M.isSolidAt(x + v[0], y, z + v[2]); } }
      else if (nm === 'vine') { const bits = s.vine_direction_bits || 0; ok = filled(x, y + 1, z) && stripNs(get(x, y + 1, z).name) === 'vine'; for (const [bit, d] of [[1, 'south'], [2, 'west'], [4, 'north'], [8, 'east']]) if (bits & bit) { const v = DIRS[d]; if (M.isSolidAt(x + v[0], y, z + v[2])) ok = true; } }
      else if (/lantern$/.test(nm) && nm !== 'sea_lantern') ok = s.hanging ? filled(x, y + 1, z) : filled(x, y - 1, z);
      if (!ok) { ctx.put(x, y, z, makeBlock('air', {})); n++; }
    }
    if (!n) break;
  }
}

function loot(ctx, M, a, opt) {
  const nums = a.filter((t) => !t.includes('=')).map((t) => ctx.num(t));
  const table = opt('table'), items = opt('items') ? parseItems(opt('items')) : null;
  if (!table && !items) throw new Error('loot: give table=NAME or items=a:3,b:1');
  const o = ctx.origin;
  const one = (x, y, z) => {
    const b = M.get(x, y, z); if (!b || !containerId(b.name)) return false;
    const v = containerNBT(b.name, x, y, z, { table, items, seed: opt('seed') ? Number(opt('seed')) : undefined });
    if (M.isWorld) M.blockEntities.set(packKey(x, y, z), v);
    else M.blockEntities.set(packKey(x, y, z), { block_entity_data: { type: NT.COMPOUND, value: v } });
    return true;
  };
  if (nums.length >= 6) {
    const lo = [0, 1, 2].map((i) => Math.min(nums[i], nums[i + 3]) + o[i]), hi = [0, 1, 2].map((i) => Math.max(nums[i], nums[i + 3]) + o[i]);
    let n = 0;
    for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) { const b = M.get(x, y, z); if (b && containerId(b.name) && one(x, y, z)) n++; }
    if (!n) throw new Error('loot: no containers in that region');
    ctx.placed += n; return;
  }
  if (nums.length < 3) throw new Error('loot X Y Z table=NAME');
  if (!one(nums[0] + o[0], nums[1] + o[1], nums[2] + o[2])) throw new Error(`loot: no container at ${nums.slice(0, 3).join(',')}`);
}

function bbox(cells) { let a = [1e9, 1e9], b = [-1e9, -1e9]; for (const c of cells.values()) { a = [Math.min(a[0], c.X), Math.min(a[1], c.Z)]; b = [Math.max(b[0], c.X), Math.max(b[1], c.Z)]; } return [a[0], a[1], b[0], b[1]]; }
function pickMix(mx, x, y, z) { let r = ((hashSeed(`${x},${y},${z}`) % 100000) / 100000) * mx.total; for (const it of mx.mix) { r -= it.w; if (r < 0) return it.b; } return mx.mix[0].b; }
