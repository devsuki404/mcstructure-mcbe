// World/terrain commands for the mcb DSL (WorldEdit / game-engine style brushes).
import { World, BIOMES, MIN_Y } from './world.js';
import { genTree, TREE_TYPES } from './trees.js';
import { hashSeed } from './noise.js';
import { rotateStates, isAir, stripNs } from './blocks.js';
import { packKey, unpackKey } from './structure.js';
import { pasteModel } from './citycmds.js';

export const WORLD_HELP = `WORLD (big terrain, export .mcworld with file save). Y is optional where the surface is meant; top(x,z) = surface height in expressions.
world NAME [size=256|w=..,d=..] [seed=1] [preset=plains|hills|mountains|islands|valley|flat|desert|badlands|canyon|swamp|tundra|jungle|archipelago] [climate=..] [sea=62]
terrain climate temperate|desert|badlands|snowy|swamp|jungle|savanna [X Z R] [edge=0.35]   material rules (sand+sandstone, striped terracotta, snow+ice, mud…); mix climates on one map
terrain gen [preset=] [seed=] [base=] [amp=] [scale=] [ridge=] [sea=] [snow=]
terrain raise|lower X Z R [h=4] | smooth X Z R [it=2] | flatten X Z R Y | mountain X Z R H | mesa X Z R H [tiers=2] | crater X Z R D
terrain noise|terrace|erode X1 Z1 X2 Z2 [amp= scale=|step=|it=] | auto [X1 Z1 X2 Z2] | sea Y | biome X Z R NAME
terrain spawn X Z (player start in the .mcworld; default centre)
terrain river x,z x,z.. [w=4] [depth=3] | lake X Z R [depth=4] [y=] | paint X Z R B [on=a,b] | path x,z x,z.. B [w=3]\ntrail x,z x,z.. [w=3] [style=auto|forest|dirt|gravel|cobble|sand|snow|badlands|swamp] [wander=1] [lights=0] [b=MIX] [nograde] [nobridge]   natural path: A* around slopes/water/buildings, meanders, ragged mixed edges, plank bridges, lantern posts every N samples
tree TYPE X Z [seed=]        types: ${Object.keys(TREE_TYPES).join(' ')}
forest X1 Z1 X2 Z2 oak:3,birch:1 [spacing=5] [density=0.7] [maxslope=2] [minh=] [maxh=] [on=grass_block,podzol,dirt] [biome=forest]
cover X1 Z1 X2 Z2 B [pct=30] [on=grass_block] [onwater]   plants on the surface (B may be mix()); onwater = lily pads on still water
deforest X1 Z1 X2 Z2                 remove trees/plants in an area (clear a building site; buildings stay)
rocks X1 Z1 X2 Z2 [count=8] [size=2] [B=mix(stone:4,andesite:3,mossy_cobblestone:2)]
paste MODEL X Z [face=s|n|e|w] [pad] [margin=3] [keepground] [found=B]   place a model on the terrain: front faces 'face', lawn layer dropped, foundations filled (pad = level + clear trees)`;

export const WORLD_CMDS = new Set(['world', 'terrain', 'tree', 'forest', 'cover', 'rocks', 'paste', 'deforest', 'trail']);

const pts = (toks, ctx) => toks.filter((t) => /^-?[^=]+,[^=]+$/.test(t) && !t.includes('(')).map((t) => t.split(',').map((v) => ctx.num(v)));

export function worldCommand(ctx, cmd, a, opt, flag) {
  const s = ctx.s;
  if (cmd === 'world') {
    const name = a[0] && !a[0].includes('=') ? a[0] : 'world';
    const size = Number(opt('size') || 256); const w = Number(opt('w') || size), d = Number(opt('d') || size);
    if (w * d > 4096 * 4096) throw new Error('world too large (max 4096x4096)');
    const seedTok = opt('seed') ?? '1'; const seed = /^\d+$/.test(seedTok) ? Number(seedTok) : hashSeed(seedTok);
    const wd = new World(name, w, d, { seed, x0: Number(opt('x0') || 0), z0: Number(opt('z0') || 0) });
    if (opt('sea')) wd.seaLevel = Number(opt('sea'));
    wd.generate({ preset: opt('preset') || 'hills', climate: opt('climate') });
    // replace an existing model of the same name (like 'new'), so 'use NAME' in later scripts hits this world
    s.models.set(name, wd); s.current = wd; s.undo.set(name, []); wd.version++; ctx.origin = [0, 0, 0];
    return;
  }
  const W = ctx.m;
  if (!W.isWorld) throw new Error('not a world model (create one with: world NAME size=256)');
  const n = (i) => ctx.num(a[i]);
  const P = (i) => [n(i), n(i + 1)];
  const blockPicker = (tok) => { const b = ctx.block(tok); return b.mix ? (x, y, z) => pickFromMix(b, x, y, z) : () => b; };

  switch (cmd) {
    case 'terrain': {
      const sub = (a[0] || '').toLowerCase(); const b = a.slice(1);
      const o = (k) => { const t = b.find((x) => x.toLowerCase().startsWith(k + '=')); return t ? t.slice(k.length + 1) : undefined; };
      const N = (i) => ctx.num(b[i]);
      switch (sub) {
        case 'gen': {
          const p = {}; for (const k of ['preset', 'base', 'amp', 'scale', 'ridge', 'rscale', 'sea', 'snow', 'oct']) if (o(k) !== undefined) p[k] = o(k);
          if (o('seed') !== undefined) { const st = o('seed'); W.seed = /^\d+$/.test(st) ? Number(st) : hashSeed(st); W.noise = new (W.noise.constructor)(W.seed); }
          W.generate(p); return;
        }
        case 'raise': return W.raise(N(0), N(1), N(2), Number(o('h') || 4));
        case 'lower': return W.raise(N(0), N(1), N(2), -Number(o('h') || 4));
        case 'smooth': return W.smooth(N(0), N(1), N(2), Number(o('it') || 2));
        case 'flatten': return W.flatten(N(0), N(1), N(2), N(3), Number(o('k') || 1));
        case 'mountain': return W.mountain(N(0), N(1), N(2), N(3), Number(o('sharp') || 1.6));
        case 'crater': return W.crater(N(0), N(1), N(2), N(3));
        case 'mesa': return W.mesa(N(0), N(1), N(2), N(3), Number(o('tiers') || 2));
        case 'noise': return W.noiseAdd(N(0), N(1), N(2), N(3), Number(o('amp') || 6), Number(o('scale') || 40));
        case 'terrace': return W.terrace(N(0), N(1), N(2), N(3), Number(o('step') || 4));
        case 'erode': return W.erode(N(0), N(1), N(2), N(3), Number(o('it') || 20));
        case 'auto': return b.length >= 4 ? W.auto(N(0), N(1), N(2), N(3)) : W.auto();
        case 'sea': return W.setSea(N(0));
        case 'spawn': { if (!W.inside(N(0), N(1))) throw new Error('spawn outside world'); W.spawn = [N(0), N(1)]; return; }
        case 'river': { const p = pts(b, ctx); if (p.length < 2) throw new Error('terrain river x,z x,z ...'); return W.river(p, Number(o('w') || 4), Number(o('depth') || 3)); }
        case 'lake': return W.lake(N(0), N(1), N(2), Number(o('depth') || 4), o('y') !== undefined ? Number(o('y')) : undefined);
        case 'paint': { const pick = blockPicker(b[3]); return W.paint(N(0), N(1), N(2), pick, { where: o('on') ? o('on').split(',') : null, edge: Number(o('edge') || 0) }); }
        case 'path': { const p = pts(b, ctx); const bt = b.find((t) => !/[,=]/.test(t) || /^mix\(/.test(t)); if (p.length < 2 || !bt) throw new Error('terrain path x,z x,z ... B [w=3]'); return W.path(p, Number(o('w') || 3), blockPicker(bt)); }
        case 'climate': return b.length >= 4 ? W.setClimate(b[0], N(1), N(2), N(3), Number(o('edge') ?? 0.35)) : W.setClimate(b[0]);
        case 'biome': { const id = BIOMES[b[3]] ?? Number(b[3]); if (!Number.isFinite(id)) throw new Error(`biome: ${Object.keys(BIOMES).join('|')}`); W.each(N(0), N(1), N(2), (X, Z, c) => { W.biome[c] = id; }); return; }
        default: throw new Error('terrain gen|raise|lower|smooth|flatten|mountain|crater|noise|terrace|erode|river|lake|paint|path|sea|auto|biome');
      }
    }
    case 'trail': {
      const p = trailPts(a, ctx); if (p.length < 2) throw new Error('trail x,z x,z ... [w=3] [style=auto|forest|dirt|gravel|cobble|sand|snow|badlands|swamp]');
      const style = opt('style') || 'auto';
      const w = Number(opt('w') || 3);
      let pick, edgePick, bridge;
      if (style === 'auto') { // palette follows the climate under each column: the trail changes as it crosses regions
        const CL = ['forest', 'sand', 'badlands', 'snow', 'swamp', 'forest', 'dirt'].map((k) => TRAIL_STYLES[k]);
        const mains = CL.map((st) => blockPicker(st[0])), edges = CL.map((st) => blockPicker(st[1]));
        pick = (x, y, z) => mains[W.clim[W.col(x, z)]](x, y, z); edgePick = (x, y, z) => edges[W.clim[W.col(x, z)]](x, y, z);
        bridge = ctx.block(CL[W.clim[W.col(p[0][0], p[0][1])]][2]);
      } else {
        const st = TRAIL_STYLES[style]; if (!st) throw new Error('style: auto|' + Object.keys(TRAIL_STYLES).join('|'));
        pick = blockPicker(st[0]); edgePick = blockPicker(st[1]); bridge = ctx.block(st[2]);
      }
      if (opt('b')) pick = blockPicker(opt('b'));
      const out = W.trail(p, { w, pick, edgePick, wander: Number(opt('wander') ?? 1), grade: !flag('nograde'), bridge: flag('nobridge') ? null : bridge });
      const every = Number(opt('lights') || 0); // signposting: lantern posts along the trail, alternating sides
      if (every) {
        const post = ctx.block(opt('post') || 'spruce_fence'), lamp = ctx.block('lantern'); let side = 1, acc = 0;
        for (let i = 1; i < out.length - 1; i++) {
          if (++acc < every) continue;
          const { x, z, dx, dz } = out[i]; const off = Math.ceil(w / 2) + 1;
          const X = Math.round(x - dz * off * side), Z = Math.round(z + dx * off * side); const h = W.heightAt(X, Z);
          if (h === null || W.water[W.col(X, Z)] > h || W.editIdx(X, h + 1, Z) >= 0) continue;
          ctx.put(X, h + 1, Z, post); ctx.put(X, h + 2, Z, post); ctx.put(X, h + 3, Z, lamp); side = -side; acc = 0;
        }
      }
      return;
    }
    case 'deforest': { const [x1, z1] = P(0), [x2, z2] = P(2); W.deforest(x1, z1, x2, z2); return; }
    case 'tree': {
      const type = a[0]; const x = n(1), z = n(2);
      const h = W.heightAt(x, z); if (h === null) throw new Error('outside world');
      placeTree(ctx, W, type, x, h + 1, z, Number(opt('seed') ?? hashSeed(`${x},${z}`)));
      return;
    }
    case 'forest': {
      const [x1, z1] = P(0), [x2, z2] = P(2);
      const types = parseWeights(a[4] || 'oak');
      const spacing = Math.max(2, Number(opt('spacing') || 5)), density = Number(opt('density') ?? 0.7), maxSlope = Number(opt('maxslope') ?? 2);
      const on = (opt('on') || 'grass_block,podzol,dirt,coarse_dirt,snow,moss_block').split(',');
      const minh = opt('minh') !== undefined ? Number(opt('minh')) : -Infinity, maxh = opt('maxh') !== undefined ? Number(opt('maxh')) : Infinity;
      const biome = opt('biome') ? (BIOMES[opt('biome')] ?? null) : null;
      let placed = 0;
      for (let gz = Math.min(z1, z2); gz <= Math.max(z1, z2); gz += spacing) for (let gx = Math.min(x1, x2); gx <= Math.max(x1, x2); gx += spacing) {
        const hs = hashSeed(`${gx}:${gz}:${W.seed}`);
        if ((hs % 1000) / 1000 >= density) continue;
        const x = gx + (hs >>> 10) % spacing, z = gz + (hs >>> 20) % spacing;
        if (!W.inside(x, z)) continue;
        const c = W.col(x, z), h = W.heights[c];
        if (W.water[c] > h || h < minh || h > maxh) continue;
        if (!on.includes(W.palette[W.surf[c]].name)) continue;
        // keep roads clear: no trees on or right next to path blocks
        let nearPath = false;
        for (let dz = -2; dz <= 2 && !nearPath; dz++) for (let dx = -2; dx <= 2; dx++) { if (!W.inside(x + dx, z + dz)) continue; const sn = W.palette[W.surf[W.col(x + dx, z + dz)]].name; if (sn === 'grass_path' || sn === 'gravel') { nearPath = true; break; } }
        if (nearPath) continue;
        let slope = 0; for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nh = W.heightAt(x + dx, z + dz); if (nh !== null) slope = Math.max(slope, Math.abs(nh - h)); }
        if (slope > maxSlope) continue;
        if (W.editIdx(x, h + 1, z) >= 0) continue;
        placeTree(ctx, W, pickWeighted(types, hs), x, h + 1, z, hs);
        if (biome !== null) W.each(x, z, 3, (X, Z, cc) => { W.biome[cc] = biome; });
        placed++;
      }
      ctx.placed += placed;
      return;
    }
    case 'cover': {
      const [x1, z1] = P(0), [x2, z2] = P(2); const b = ctx.block(a[4]); const pct = Number(opt('pct') || 30);
      const on = (opt('on') || 'grass_block').split(',');
      for (let z = Math.min(z1, z2); z <= Math.max(z1, z2); z++) for (let x = Math.min(x1, x2); x <= Math.max(x1, x2); x++) {
        if (!W.inside(x, z)) continue; const c = W.col(x, z), h = W.heights[c];
        // check the real block underneath (rocks/paths may have replaced the terrain surface)
        if ((hashSeed(`${x}|${z}|c`) % 100) >= pct) continue;
        if (flag('onwater')) { // lily pads etc. on still water
          const wt = W.water[c]; if (!(wt > h) || W.editIdx(x, wt + 1, z) >= 0) continue;
          ctx.put(x, wt + 1, z, b); continue;
        }
        if (W.water[c] > h || !on.includes(W.palette[W.idxAt(x, h, z)].name)) continue;
        if (W.editIdx(x, h + 1, z) >= 0 || W.editIdx(x, h + 2, z) >= 0) continue;
        ctx.put(x, h + 1, z, b);
      }
      return;
    }
    case 'rocks': {
      const [x1, z1] = P(0), [x2, z2] = P(2); const count = Number(opt('count') || 8), size = Number(opt('size') || 2);
      const b = ctx.block(opt('b') || opt('B') || 'mix(stone:4,andesite:3,cobblestone:2,mossy_cobblestone:2)');
      for (let i = 0; i < count; i++) {
        const hs = hashSeed(`rock${i}:${x1},${z1}:${W.seed}`);
        const x = Math.min(x1, x2) + hs % (Math.abs(x2 - x1) + 1), z = Math.min(z1, z2) + (hs >>> 12) % (Math.abs(z2 - z1) + 1);
        const h = W.heightAt(x, z); if (h === null) continue;
        const r = size * (0.6 + ((hs >>> 24) % 10) / 15);
        const ri = Math.ceil(r);
        for (let dy = -ri; dy <= ri; dy++) for (let dx = -ri; dx <= ri; dx++) for (let dz = -ri; dz <= ri; dz++) {
          if (dx * dx + dy * dy * 2 + dz * dz > r * r) continue;
          ctx.put(x + dx, h + dy, z + dz, b);
        }
        // plants left standing on top of the rock would float on stone: remove them
        for (let dx = -ri; dx <= ri; dx++) for (let dz = -ri; dz <= ri; dz++) for (let Y = h - ri; Y <= h + ri + 2; Y++) {
          const e = W.editIdx(x + dx, Y, z + dz);
          if (e >= 0 && /grass$|fern|flower|poppy|dandelion|tulip|daisy|bush|petals|orchid|allium|bluet|cornflower|lily|rose|lilac|peony/.test(W.palette[e].name)) {
            const below = W.palette[W.idxAt(x + dx, Y - 1, z + dz)].name;
            if (!/grass_block|dirt|podzol|moss_block|farmland|mud/.test(below) && !/tall|rose|lilac|peony|large_fern/.test(below)) W.setEditIdx(x + dx, Y, z + dz, -1);
          }
        }
      }
      return;
    }
    case 'paste': {
      const src = s.models.get(a[0]);
      if (!src || src.isWorld) throw new Error(`paste: no structure model "${a[0]}" (build or load one first)`);
      pasteModel(ctx, W, src, n(1), n(2), { face: opt('face'), rot: opt('rot'), pad: flag('pad'), margin: opt('margin'), keepground: flag('keepground'), found: opt('found'), y: opt('y') !== undefined && opt('y') !== 'auto' ? ctx.num(opt('y')) : undefined });
      return;
    }
  }
}

const trailPts = (toks, ctx) => toks.filter((t) => /^-?[^=(]+,[^=(]+$/.test(t)).map((t) => t.split(',').map((v) => ctx.num(v)));
// [main mix, ragged edge mix, bridge block]
const TRAIL_STYLES = {
  forest: ['mix(grass_path:5,coarse_dirt:3,dirt_with_roots:1,podzol:1)', 'mix(coarse_dirt:2,grass_path:1,grass_block:2)', 'spruce_planks'],
  dirt: ['mix(grass_path:6,coarse_dirt:3,gravel:1)', 'mix(coarse_dirt:2,grass_block:2)', 'oak_planks'],
  gravel: ['mix(gravel:5,andesite:2,coarse_dirt:2,cobblestone:1)', 'mix(gravel:2,coarse_dirt:2,grass_block:1)', 'spruce_planks'],
  cobble: ['mix(cobblestone:4,mossy_cobblestone:3,gravel:2,stone:1)', 'mix(gravel:2,mossy_cobblestone:1,coarse_dirt:2)', 'stone_bricks'],
  sand: ['mix(sandstone:3,smooth_sandstone:2,sand:3,gravel:1)', 'mix(sand:3,sandstone:1)', 'birch_planks'],
  snow: ['mix(gravel:3,coarse_dirt:3,grass_path:2,andesite:1)', 'mix(snow:2,gravel:1)', 'spruce_planks'],
  badlands: ['mix(coarse_dirt:3,red_sand:2,gravel:1,terracotta:1)', 'mix(red_sand:2,coarse_dirt:1)', 'dark_oak_planks'],
  swamp: ['mix(mud_bricks:2,packed_mud:2,coarse_dirt:3,dirt_with_roots:2)', 'mix(mud:2,coarse_dirt:1,grass_block:1)', 'mangrove_planks'],
};
function placeTree(ctx, W, type, x, y, z, seed) {
  const vines = [];
  for (const [dx, dy, dz, spec] of genTree(type, seed)) {
    const X = x + dx, Y = y + dy, Z = z + dz;
    if (!W.inside(X, Z)) continue;
    const cur = W.palette[W.idxAt(X, Y, Z)];
    const isLeaf = /leaves|^vine/.test(spec);
    if (isLeaf && cur && !isAir(cur.name) && !/water/.test(cur.name)) continue; // leaves never replace solid things
    W.set(X, Y, Z, ctx.block(spec));
    if (/^vine/.test(spec)) vines.push([X, Y, Z]);
  }
  // vines need a leaf/solid block on their wall side or a vine/leaf above (neighbouring trees can break that)
  vines.sort((a, b) => b[1] - a[1]);
  const held = (X, Y, Z) => { const b = W.palette[W.idxAt(X, Y, Z)]; return !!b && !isAir(b.name) && !/water|vine/.test(b.name); };
  for (const [X, Y, Z] of vines) {
    const b = W.palette[W.idxAt(X, Y, Z)]; if (!b || b.name !== 'vine') continue;
    const bits = b.states.vine_direction_bits || 0; const up = W.palette[W.idxAt(X, Y + 1, Z)];
    let ok = !!up && (up.name === 'vine' || /leaves|_log$/.test(up.name));
    for (const [bit, dx, dz] of [[1, 0, 1], [2, -1, 0], [4, 0, -1], [8, 1, 0]]) if ((bits & bit) && held(X + dx, Y, Z + dz)) ok = true;
    if (!ok) W.setEditIdx(X, Y, Z, -1);
  }
  ctx.placed++;
}

function parseWeights(s) { return s.split(',').map((t) => { const [k, w] = t.split(':'); if (!TREE_TYPES[k]) throw new Error(`tree type "${k}" (have ${Object.keys(TREE_TYPES).join(' ')})`); return [k, Number(w || 1)]; }); }
function pickWeighted(list, h) { const tot = list.reduce((s, [, w]) => s + w, 0); let r = ((h >>> 3) % 10000) / 10000 * tot; for (const [k, w] of list) { r -= w; if (r < 0) return k; } return list[0][0]; }
function pickFromMix(mx, x, y, z) { let r = ((hashSeed(`${x},${y},${z}`) % 100000) / 100000) * mx.total; for (const it of mx.mix) { r -= it.w; if (r < 0) return it.b; } return mx.mix[0].b; }
