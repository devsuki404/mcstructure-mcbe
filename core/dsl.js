// Compact build script ("mcb") interpreter. One command per line (or separated by ';').
// See DSL_HELP for the syntax. Shared by the MCP server and the web viewer console.
import { Model, packKey, unpackKey, autoShape } from './structure.js';
import { parseTemplate, applyParams, regionToMcb } from './templates.js';
import { STYLES } from './styles.js';
import { WORLD_CMDS, worldCommand } from './worldcmds.js';
import { CITY_CMDS, cityCommand } from './citycmds.js';
import { allBlockNames, parseBlockSpec, makeBlock, resolveName, suggest, rotateStates, mirrorStates, isAir, isDoor, isStairs, getBlockInfo, DIRS, setFacing, normDir, stripNs } from './blocks.js';

export const DSL_HELP = `mcb build script. Coords: x=east,y=up,z=south; ints or expressions (w-1, i*2). '#' comments, ';' separates.
new NAME | use NAME            start/switch model
pal k=block[st=v] k2=block ... case-sensitive aliases usable anywhere a block goes (1-char ones work in 'layer')
var w=9 h=5                    variables for expressions
at X Y Z                       origin offset for following coords
set B x,y,z [x,y,z..]          place blocks (doors/beds/tall plants auto-place their other half)
fill x1 y1 z1 x2 y2 z2 B [hollow|outline|keep|replace=B2]
walls x1 y1 z1 x2 y2 z2 B      4 side walls only
clear x1 y1 z1 x2 y2 z2        remove (void); 'air' block = explicit air
line x1 y1 z1 x2 y2 z2 B
sphere cx cy cz r B [hollow] [dome]
cyl cx cy cz r h B [hollow] [axis=x|y|z]
roof x1 z1 x2 z2 y STAIRS [ridge=x|z] [over=1] [pitch=1|2] [gable=B] [edge=STAIRS] [cap=B] [body=B] [under]
                               gable roof; pitch=2 steep; edge = contrasting gable-end trim; under = eave braces
frame x1 y1 z1 x2 y2 z2 LOG [every=3] [beams=y,y] [out]   timber frame/pillars on the box perimeter (out = 1 proud)
scatter x1 y z1 x2 z2 B [pct=20]   decoration on empty cells resting on blocks (plants only on soil)
style NAME                     load a palette into role aliases (view mode=guide topic=styles)
replace B1 B2 [x1 y1 z1 x2 y2 z2]
copy x1 y1 z1 x2 y2 z2 dx dy dz [rot=90|180|270] [mirror=x|z] [move]
layer Y [X0 Z0] then rows of chars (rows→+z, chars→+x; '.'/space skip, '_' air) until 'end'
for i A B [STEP] ... end       loop (inclusive)
tpl NAME x y z [facing=s|w|n|e] [k=v..]   place a prefab (view mode=templates lists them; authored facing south)
tpl save NAME x1 y1 z1 x2 y2 z2 [desc=".."]   save a region as a new template
world/terrain/tree/forest/cover/rocks/paste: big terrains -> view mode=guide topic=world
road/street/apartment/ruin: cities & ruins -> view mode=guide topic=city
gallery [words] [cols=40] [gap=2]   every block (matching words) on a spaced grid
undo
Blocks: name[states] | alias | mix(a:6,b:3,c) = weighted random texture (walls, roofs, paths).
Block states: java-style facing=n|s|e|w|up|down half=top|bottom axis=x|y|z open hinge=l|r lit waterlogged, or raw bedrock states.
facing = java semantics: stairs = direction you walk to go up; door = direction you look when placing (panel hugs the side you stand on); torch/ladder/wall signs = away from the wall they hang on.
Fences/walls/panes/stair corners connect automatically.`;

const MAX_VOL = 4_000_000;

/** split "a,b,c" at commas that are not inside parentheses (so top(x,z) survives) */
function splitTop(p) { const out = []; let d = 0, cur = ''; for (const ch of p) { if (ch === '(') d++; if (ch === ')') d--; if (ch === ',' && d === 0) { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out; }

// ---------- block mixes: mix(a:6,b:3,c) picks deterministically per position ----------
export function hash3(x, y, z, seed = 0) {
  let h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791) ^ Math.imul(seed + 1, 0x9e3779b1)) >>> 0;
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b) >>> 0; h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35) >>> 0; h ^= h >>> 16;
  return h >>> 0;
}
function parseMix(tok, resolve) {
  const inner = tok.slice(tok.indexOf('(') + 1, -1);
  const parts = []; let depth = 0, cur = '';
  for (const ch of inner) { if (ch === '[') depth++; if (ch === ']') depth--; if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; } else cur += ch; }
  if (cur.trim()) parts.push(cur);
  const items = parts.map((p) => {
    const m = p.trim().match(/^(.*?)(?::(\d+(?:\.\d+)?))?$/);
    const b = resolve(m[1]); if (b.mix) throw new Error('nested mix');
    return { b, w: m[2] ? Number(m[2]) : 1 };
  });
  if (!items.length) throw new Error('empty mix');
  return { mix: items, total: items.reduce((t, it) => t + it.w, 0) };
}
function pickMix(mx, x, y, z) {
  let r = ((hash3(x, y, z) % 100000) / 100000) * mx.total;
  for (const it of mx.mix) { r -= it.w; if (r < 0) return it.b; }
  return mx.mix[mx.mix.length - 1].b;
}
/** full block matching a stairs block (dark_oak_stairs -> dark_oak_planks, stone_brick_stairs -> stone_bricks ...) */
function fullBlockFor(stairsName) {
  const b = stairsName.replace(/_stairs$/, '');
  for (const c of [b + '_planks', b + 's', b, b + '_block', b.replace(/_tile$/, '_tiles')]) {
    const n = resolveName(c); if (n) return makeBlock(n, {});
  }
  return makeBlock('stone', {});
}

// ---------- tokenizer ----------
function tokenize(line) {
  const out = []; let cur = ''; let depth = 0; let q = null;
  for (const ch of line) {
    if (q) { cur += ch; if (ch === q) q = null; continue; }
    if (ch === '"' || ch === "'") { q = ch; cur += ch; continue; }
    if (ch === '[') depth++;
    if (ch === ']') depth--;
    if (/\s/.test(ch) && depth <= 0) { if (cur) out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

function splitLines(script) {
  const lines = [];
  String(script).split(/\r?\n/).forEach((raw, i) => {
    const noComment = raw.replace(/#.*$/, '');
    // layer rows must keep spaces/semicolons; split ';' only when not inside a layer block (handled later)
    lines.push({ n: i + 1, raw, text: noComment });
  });
  return lines;
}

// ---------- session ----------
export class Session {
  constructor() {
    this.models = new Map();
    this.current = null;
    this.aliases = new Map(); // key -> { name, props }
    this.vars = {};
    this.undo = new Map(); // model name -> [snapshots]
    this.log = []; // recent scripts {time, script, summary}
    this.listeners = new Set();
    this.newModel('untitled');
  }

  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(evt) { for (const fn of this.listeners) try { fn(evt); } catch {} }

  newModel(name) {
    const m = new Model(name);
    this.models.set(name, m); this.current = m; this.undo.set(name, []);
    return m;
  }

  addModel(m) {
    let name = m.name; let i = 2;
    while (this.models.has(name) && this.models.get(name) !== m) name = `${m.name}_${i++}`;
    m.name = name; this.models.set(name, m); this.current = m; this.undo.set(name, []);
    return m;
  }

  pushUndo(m) {
    const st = this.undo.get(m.name) || []; st.push(m.snapshot());
    if (st.length > (m.isWorld ? 4 : 25)) st.shift(); // world snapshots are big
    this.undo.set(m.name, st);
  }

  /** Run a script; returns { ok, summary, errors[] } */
  run(script, { source = 'mcp' } = {}) {
    const ctx = new Ctx(this);
    const startModel = this.current;
    this.pushUndo(startModel);
    const before = startModel.nonAirCount();
    const t0 = Date.now();
    try { ctx.exec(splitLines(script)); }
    catch (e) { ctx.errors.push(e.message); }
    // auto-connect neighbours of touched blocks
    for (const [m, keys] of ctx.touched) if (keys.size) autoShape(m, keys);
    // worlds: tidy plants left floating/buried/on non-soil by this script's edits
    for (const [m, keys] of ctx.touched) if (m.isWorld && keys.size) {
      let a = [1e9, 1e9], b = [-1e9, -1e9];
      for (const k of keys) { const [x, , z] = unpackKey(k); a = [Math.min(a[0], x), Math.min(a[1], z)]; b = [Math.max(b[0], x), Math.max(b[1], z)]; }
      m.settlePlants(Math.max(m.x0, a[0] - 1), Math.max(m.z0, a[1] - 1), Math.min(m.x0 + m.w - 1, b[0] + 1), Math.min(m.z0 + m.d - 1, b[1] + 1));
    }
    for (const m of ctx.touchedModels()) m.version++;
    const m = this.current;
    const sz = m.size();
    const after = m.nonAirCount();
    const summary = `${ctx.cmds} cmds, ${ctx.placed} placed, model "${m.name}" ${sz[0]}x${sz[1]}x${sz[2]}, ${after} blocks (${after - (m === startModel ? before : 0) >= 0 ? '+' : ''}${after - (m === startModel ? before : 0)}), ${Date.now() - t0}ms`;
    const res = { ok: ctx.errors.length === 0, summary, errors: ctx.errors.slice(0, 15), model: m.name };
    this.log.push({ time: Date.now(), source, script: String(script).slice(0, 4000), summary, errors: res.errors });
    if (this.log.length > 100) this.log.shift();
    this.emit({ type: 'build', model: m.name, source, summary, errors: res.errors });
    return res;
  }

  doUndo(m = this.current) {
    const st = this.undo.get(m.name) || [];
    // the snapshot taken for the current 'undo' run itself is on top; drop it then restore previous
    const s = st.pop();
    if (!s) return false;
    m.restore(s);
    return true;
  }

  resolveBlock(tok) {
    tok = String(tok);
    if (/^mix\(.*\)$/i.test(tok)) return parseMix(tok, (t) => this.resolveBlock(t));
    const m = String(tok).match(/^([a-z0-9_:.\-]+)\s*(?:\[(.*)\])?$/i);
    if (!m) throw new Error(`bad block "${tok}"`);
    const base = m[1];
    const props = {};
    if (m[2]) for (const part of m[2].split(',')) {
      if (!part.trim()) continue;
      const eq = part.indexOf('=');
      props[(eq < 0 ? part : part.slice(0, eq)).trim()] = eq < 0 ? 'true' : part.slice(eq + 1).trim().replace(/^"|"$/g, '');
    }
    const al = this.aliases.get(base); // aliases are case-sensitive (S != s)
    if (al && al.mix) return this.resolveBlock(al.mix);
    if (al) return makeBlock(al.name, { ...al.props, ...props });
    const name = resolveName(base.toLowerCase());
    if (!name) { const s = suggest(base); throw new Error(`unknown block "${base}"${s.length ? ' (did you mean ' + s.join(', ') + '?)' : ''}`); }
    return makeBlock(name, props);
  }
}

// ---------- execution context ----------
class Ctx {
  constructor(s) { this.s = s; this.errors = []; this.cmds = 0; this.placed = 0; this.touched = new Map(); this.origin = [0, 0, 0]; this.blockCache = new Map(); }
  get m() { return this.s.current; }
  touchedModels() { return [...this.touched.keys()]; }

  num(tok) {
    if (tok === undefined) throw new Error('missing number');
    if (/^-?\d+$/.test(tok)) return Number(tok);
    if (/top\(/.test(tok)) {
      // top(x,z) = terrain surface height in a world
      tok = String(tok).replace(/top\(([^(),]+),([^(),]+)\)/g, (_, a, b) => {
        if (!this.m.isWorld) throw new Error('top() only works in a world');
        const h = this.m.heightAt(this.num(a), this.num(b)); if (h === null) throw new Error('top(): outside world'); return `(${h})`;
      });
    }
    const expr = String(tok).replace(/[a-z_][a-z0-9_]*/gi, (v) => {
      if (v in this.s.vars) return `(${this.s.vars[v]})`;
      throw new Error(`unknown variable "${v}"`);
    });
    if (!/^[\d+\-*/%().\s]+$/.test(expr)) throw new Error(`bad number "${tok}"`);
    // eslint-disable-next-line no-new-func
    const v = Function(`"use strict";return (${expr});`)();
    if (!Number.isFinite(v)) throw new Error(`bad number "${tok}"`);
    return Math.round(v);
  }
  pt(a, b, c) { return [this.num(a) + this.origin[0], this.num(b) + this.origin[1], this.num(c) + this.origin[2]]; }
  block(tok) {
    if (tok === undefined) throw new Error('missing block');
    let b = this.blockCache.get(tok);
    if (!b) { b = this.s.resolveBlock(tok); this.blockCache.set(tok, b); }
    return b;
  }

  touch(k) { let t = this.touched.get(this.m); if (!t) this.touched.set(this.m, (t = new Set())); t.add(k); }

  put(x, y, z, b, { keep = false } = {}) {
    const m = this.m;
    if (keep && m.get(x, y, z) && !isAir(m.get(x, y, z).name)) return;
    if (b === null) { m.set(x, y, z, null); this.touch(packKey(x, y, z)); return; }
    if (b.mix) b = pickMix(b, x, y, z);
    m.set(x, y, z, b); this.placed++; this.touch(packKey(x, y, z));
    // multi-block auto placement
    const st = b.states;
    if ('upper_block_bit' in st && st.upper_block_bit === 0 && !b.extra?.single) {
      m.set(x, y + 1, z, { name: b.name, states: { ...st, upper_block_bit: 1 } }); this.touch(packKey(x, y + 1, z));
    } else if ('head_piece_bit' in st && st.head_piece_bit === 0) {
      const dir = ['south', 'west', 'north', 'east'][st.direction ?? 0];
      const v = DIRS[dir];
      m.set(x + v[0], y, z + v[2], { name: b.name, states: { ...st, head_piece_bit: 1 } }); this.touch(packKey(x + v[0], y, z + v[2]));
    } else if (b.extra?.double && /_slab$/.test(b.name)) {
      const dn = b.name.replace(/_slab$/, '_double_slab');
      if (getBlockInfo(dn)) m.set(x, y, z, makeBlock(dn, {}));
    }
  }

  checkVol(x1, y1, z1, x2, y2, z2) {
    const v = (Math.abs(x2 - x1) + 1) * (Math.abs(y2 - y1) + 1) * (Math.abs(z2 - z1) + 1);
    if (v > MAX_VOL) throw new Error(`region too large (${v} > ${MAX_VOL})`);
  }

  exec(lines) {
    for (let i = 0; i < lines.length; i++) {
      const L = lines[i];
      const parts = L.text.split(';');
      for (let p = 0; p < parts.length; p++) {
        const toks = tokenize(parts[p]);
        if (!toks.length) continue;
        const cmd = toks[0].toLowerCase();
        try {
          if (cmd === 'layer') { i = this.layer(toks, lines, i); break; }
          if (cmd === 'for') { i = this.loop(toks, lines, i); break; }
          if (cmd === 'end') continue;
          this.cmds++;
          this.command(cmd, toks.slice(1));
        } catch (e) {
          this.errors.push(`L${L.n} ${cmd}: ${e.message}`);
        }
      }
    }
  }

  // collect lines until matching 'end'
  block_(lines, i) {
    const body = []; let depth = 1; let j = i + 1;
    for (; j < lines.length; j++) {
      const t = tokenize(lines[j].text);
      const c = (t[0] || '').toLowerCase();
      if (c === 'for' || c === 'layer') depth++;
      if (c === 'end') { depth--; if (depth === 0) break; }
      body.push(lines[j]);
    }
    return { body, end: j };
  }

  loop(toks, lines, i) {
    const v = toks[1]; const a = this.num(toks[2]); const b = this.num(toks[3]); const step = toks[4] ? this.num(toks[4]) : (a <= b ? 1 : -1);
    if (!v || !/^[a-z_]\w*$/i.test(v)) throw new Error('for VAR A B [STEP]');
    const { body, end } = this.block_(lines, i);
    if (!step) throw new Error('step 0');
    let n = 0;
    for (let x = a; step > 0 ? x <= b : x >= b; x += step) {
      if (++n > 10000) throw new Error('loop limit');
      this.s.vars[v] = x;
      this.exec(body);
    }
    return end;
  }

  layer(toks, lines, i) {
    this.cmds++;
    const y = this.num(toks[1]) + this.origin[1];
    const x0 = (toks[2] !== undefined ? this.num(toks[2]) : 0) + this.origin[0];
    const z0 = (toks[3] !== undefined ? this.num(toks[3]) : 0) + this.origin[2];
    let j = i + 1; let row = 0;
    for (; j < lines.length; j++) {
      const raw = lines[j].raw.replace(/\s+$/, '');
      if (/^\s*end\s*$/i.test(raw)) break;
      if (raw.trim() === '' ) break;
      for (let c = 0; c < raw.length; c++) {
        const ch = raw[c];
        if (ch === '.' || ch === ' ') continue;
        if (ch === '_') { this.put(x0 + c, y, z0 + row, makeBlock('air', {})); continue; }
        const al = this.s.aliases.get(ch);
        if (!al) { this.errors.push(`L${lines[j].n} layer: no alias '${ch}'`); continue; }
        this.put(x0 + c, y, z0 + row, this.block(ch));
      }
      row++;
    }
    return j;
  }

  command(cmd, a) {
    const m = this.m;
    const opt = (name) => { const t = a.find((x) => x.toLowerCase().startsWith(name + '=')); return t ? t.slice(name.length + 1) : undefined; };
    const flag = (name) => a.some((x) => x.toLowerCase() === name);
    switch (cmd) {
      case 'new': this.s.newModel(a[0] || 'untitled'); this.origin = [0, 0, 0]; return;
      case 'use': {
        const t = this.s.models.get(a[0]); if (!t) throw new Error(`no model "${a[0]}" (have ${[...this.s.models.keys()].join(', ')})`);
        this.s.current = t; return;
      }
      case 'pal': case 'alias':
        for (const t of a) {
          const eq = t.indexOf('='); if (eq < 1) throw new Error(`pal k=block`);
          const k = t.slice(0, eq); const spec = t.slice(eq + 1);
          const b = this.s.resolveBlock(spec); // validate now
          if (b.mix) { this.s.aliases.set(k, { mix: spec }); this.blockCache.clear(); continue; }
          const mm = spec.match(/^([a-z0-9_:.\-]+)\s*(?:\[(.*)\])?$/i);
          const base = this.s.aliases.get(mm[1]);
          if (base && base.mix) throw new Error(`alias ${mm[1]} is a mix; states can't be added`);
          const props = {};
          if (base) Object.assign(props, base.props);
          if (mm[2]) for (const part of mm[2].split(',')) { const e = part.indexOf('='); if (part.trim()) props[(e < 0 ? part : part.slice(0, e)).trim()] = e < 0 ? 'true' : part.slice(e + 1).trim(); }
          this.s.aliases.set(k, { name: b.name, props });
          this.blockCache.clear();
        }
        return;
      case 'var':
        for (const t of a) { const [k, v] = t.split('='); if (!k || v === undefined) throw new Error('var k=v'); this.s.vars[k] = this.num(v); }
        return;
      case 'at': this.origin = [this.num(a[0]), this.num(a[1]), this.num(a[2])]; return;
      case 'set': {
        if (a.length >= 4 && !a[0].includes(',') && /^-?[\w+\-*/()]+$/.test(a[0]) && !this.s.aliases.has(a[0]) && a[1] !== undefined && !a[1].includes(',') && !resolveName(a[0])) {
          // set x y z B
          const [x, y, z] = this.pt(a[0], a[1], a[2]); this.put(x, y, z, this.block(a[3])); return;
        }
        const b = this.block(a[0]);
        if (a.length < 2) throw new Error('set B x,y,z');
        for (const p of a.slice(1)) {
          const c = splitTop(p); if (c.length !== 3) throw new Error(`bad point "${p}"`);
          const [x, y, z] = this.pt(c[0], c[1], c[2]); this.put(x, y, z, b);
        }
        return;
      }
      case 'fill': case 'box': case 'walls': case 'clear': {
        const [x1, y1, z1] = this.pt(a[0], a[1], a[2]); const [x2, y2, z2] = this.pt(a[3], a[4], a[5]);
        this.checkVol(x1, y1, z1, x2, y2, z2);
        const b = cmd === 'clear' ? null : this.block(a[6]);
        const hollow = cmd === 'box' || flag('hollow'); const outline = flag('outline'); const keep = flag('keep'); const walls = cmd === 'walls';
        const rep = opt('replace'); const repB = rep ? this.block(rep) : null;
        const [ax, bx] = [Math.min(x1, x2), Math.max(x1, x2)], [ay, by] = [Math.min(y1, y2), Math.max(y1, y2)], [az, bz] = [Math.min(z1, z2), Math.max(z1, z2)];
        for (let x = ax; x <= bx; x++) for (let y = ay; y <= by; y++) for (let z = az; z <= bz; z++) {
          const ex = x === ax || x === bx, ey = y === ay || y === by, ez = z === az || z === bz;
          const edge = ex || ey || ez;
          if (walls && !(ex || ez)) continue;
          if (hollow && !edge) { this.put(x, y, z, makeBlock('air', {})); continue; }
          if (outline && !edge) continue;
          if (repB) { const cur = m.get(x, y, z); if (!cur || cur.name !== repB.name) continue; }
          this.put(x, y, z, b, { keep });
        }
        return;
      }
      case 'line': {
        const p1 = this.pt(a[0], a[1], a[2]); const p2 = this.pt(a[3], a[4], a[5]); const b = this.block(a[6]);
        const n = Math.max(...[0, 1, 2].map((i) => Math.abs(p2[i] - p1[i])));
        for (let i = 0; i <= n; i++) {
          const t = n ? i / n : 0;
          this.put(Math.round(p1[0] + (p2[0] - p1[0]) * t), Math.round(p1[1] + (p2[1] - p1[1]) * t), Math.round(p1[2] + (p2[2] - p1[2]) * t), b);
        }
        return;
      }
      case 'sphere': {
        const [cx, cy, cz] = this.pt(a[0], a[1], a[2]); const r = Number(this.num(a[3])); const b = this.block(a[4]);
        const hollow = flag('hollow'), dome = flag('dome');
        this.checkVol(cx - r, cy - r, cz - r, cx + r, cy + r, cz + r);
        const r2 = (r + 0.5) ** 2, ri2 = (r - 0.5) ** 2;
        for (let x = -r; x <= r; x++) for (let y = dome ? 0 : -r; y <= r; y++) for (let z = -r; z <= r; z++) {
          const d = x * x + y * y + z * z;
          if (d > r2) continue;
          if (hollow && d < ri2) continue;
          this.put(cx + x, cy + y, cz + z, b);
        }
        return;
      }
      case 'cyl': {
        const [cx, cy, cz] = this.pt(a[0], a[1], a[2]); const r = this.num(a[3]); const h = this.num(a[4]); const b = this.block(a[5]);
        const hollow = flag('hollow'); const axis = (opt('axis') || 'y').toLowerCase();
        const r2 = (r + 0.5) ** 2, ri2 = (r - 0.5) ** 2;
        for (let u = -r; u <= r; u++) for (let v = -r; v <= r; v++) {
          const d = u * u + v * v; if (d > r2 || (hollow && d < ri2)) continue;
          for (let t = 0; t < h; t++) {
            if (axis === 'y') this.put(cx + u, cy + t, cz + v, b);
            else if (axis === 'x') this.put(cx + t, cy + u, cz + v, b);
            else this.put(cx + u, cy + v, cz + t, b);
          }
        }
        return;
      }
      case 'roof': return this.roof(a, opt, flag);
      case 'replace': {
        const b1 = this.block(a[0]); const b2 = this.block(a[1]);
        if (b1.mix) throw new Error('replace: the block to find cannot be a mix');
        const sameStates = /\[/.test(a[0]);
        const keys = [...m.blocks.keys()];
        let box = null;
        if (a.length >= 8) { const p1 = this.pt(a[2], a[3], a[4]), p2 = this.pt(a[5], a[6], a[7]); box = [p1, p2].reduce((acc, p) => acc, null) || [p1.map((v, i) => Math.min(v, p2[i])), p1.map((v, i) => Math.max(v, p2[i]))]; }
        for (const k of keys) {
          const cur = m.palette[m.blocks.get(k)];
          if (cur.name !== b1.name) continue;
          if (sameStates && cur.key !== m.palette[m.intern(b1.name, b1.states)].key) continue;
          const [x, y, z] = unpackKey(k);
          if (box && (x < box[0][0] || y < box[0][1] || z < box[0][2] || x > box[1][0] || y > box[1][1] || z > box[1][2])) continue;
          // keep compatible states (e.g. stairs → stairs keeps facing)
          const info = getBlockInfo(b2.name);
          const ns = { ...b2.states };
          if (info && !/\[/.test(a[1])) for (const [sk, sv] of Object.entries(cur.states)) if (sk in info.states && info.states[sk].values.includes(sv)) ns[sk] = sv;
          if (b2.mix) m.set(x, y, z, pickMix(b2, x, y, z)); else m.set(x, y, z, { name: b2.name, states: ns });
          this.placed++; this.touch(k);
        }
        return;
      }
      case 'copy': {
        const [x1, y1, z1] = this.pt(a[0], a[1], a[2]); const [x2, y2, z2] = this.pt(a[3], a[4], a[5]);
        const dx = this.num(a[6]), dy = this.num(a[7]), dz = this.num(a[8]);
        const rot = ((Number(opt('rot') || 0) / 90) | 0) % 4; const mir = opt('mirror'); const move = flag('move');
        const [ax, bx] = [Math.min(x1, x2), Math.max(x1, x2)], [ay, by] = [Math.min(y1, y2), Math.max(y1, y2)], [az, bz] = [Math.min(z1, z2), Math.max(z1, z2)];
        const W = bx - ax, D = bz - az;
        const buf = [];
        for (let x = ax; x <= bx; x++) for (let y = ay; y <= by; y++) for (let z = az; z <= bz; z++) {
          const k = packKey(x, y, z); const i = m.blocks.get(k); if (i === undefined) continue;
          buf.push([x - ax, y - ay, z - az, m.palette[i], m.water.get(k)]);
        }
        if (move) for (const [lx, ly, lz] of buf) m.set(ax + lx, ay + ly, az + lz, null);
        for (let [lx, ly, lz, p, w] of buf) {
          let st = p.states;
          if (mir === 'x') { lx = W - lx; st = mirrorStates(p.name, st, 'x'); }
          else if (mir === 'z') { lz = D - lz; st = mirrorStates(p.name, st, 'z'); }
          let rx = lx, rz = lz;
          for (let r = 0; r < rot; r++) { const t = rx; rx = (r % 2 === 0 ? D : W) - rz; rz = t; }
          // simple rotation about region origin: (x,z)->(D-z, x) per 90° cw
          if (rot) st = rotateStates(p.name, st, rot);
          const tx = ax + dx + rx, ty = ay + dy + ly, tz = az + dz + rz;
          m.set(tx, ty, tz, { name: p.name, states: st, extra: { waterlogged: w !== undefined } });
          this.placed++; this.touch(packKey(tx, ty, tz));
        }
        return;
      }
      case 'undo': {
        // pop the snapshot taken at the start of this run, then restore the one before it
        const st = this.s.undo.get(m.name) || [];
        st.pop();
        if (!this.s.doUndo(m)) throw new Error('nothing to undo');
        this.s.pushUndo(m); // keep stack consistent with run() bookkeeping
        st.pop();
        return;
      }
      case 'tpl': return this.tpl(a, opt);
      case 'style': {
        const st = STYLES[(a[0] || '').toLowerCase()];
        if (!st) throw new Error(`style: ${Object.keys(STYLES).join('|')}`);
        for (const [k, spec] of Object.entries(st.pal)) {
          const b = this.s.resolveBlock(spec);
          if (b.mix) { this.s.aliases.set(k, { mix: spec }); continue; }
          const mm = spec.match(/^([a-z0-9_:.\-]+)\s*(?:\[(.*)\])?$/i); const props = {};
          if (mm[2]) for (const part of mm[2].split(',')) { const e = part.indexOf('='); props[part.slice(0, e).trim()] = part.slice(e + 1).trim(); }
          this.s.aliases.set(k, { name: b.name, props });
        }
        this.blockCache.clear();
        return;
      }
      case 'frame': return this.frame(a, opt, flag);
      case 'scatter': {
        // scatter x1 y z1 x2 z2 B [pct=20]: decoration on empty cells that rest on a block (plants only on soil)
        const x1 = this.num(a[0]) + this.origin[0], y = this.num(a[1]) + this.origin[1], z1 = this.num(a[2]) + this.origin[2];
        const x2 = this.num(a[3]) + this.origin[0], z2 = this.num(a[4]) + this.origin[2];
        const b = this.block(a[5]); const pct = Number(opt('pct') || 20);
        const PLANT = /grass|fern|flower|poppy|dandelion|tulip|daisy|bush|sapling|allium|orchid|bluet|cornflower|lily|rose|lilac|peony|wheat|carrot|potato|petals|wildflowers/;
        for (let x = Math.min(x1, x2); x <= Math.max(x1, x2); x++) for (let z = Math.min(z1, z2); z <= Math.max(z1, z2); z++) {
          if (hash3(x, y, z, 7) % 100 >= pct) continue;
          const cur = m.get(x, y, z), below = m.get(x, y - 1, z);
          if ((cur && !isAir(cur.name)) || !below || isAir(below.name)) continue;
          const pick = b.mix ? pickMix(b, x, y, z) : b;
          if (PLANT.test(stripNs(pick.name)) && !/grass_block|dirt|podzol|moss_block|farmland|mud/.test(below.name)) continue;
          this.put(x, y, z, pick);
        }
        return;
      }
      case 'gallery': {
        // gallery [filter words] [cols=40] [gap=2]: every block, spaced out on a grid, for texture testing
        const words = a.filter((t) => !t.includes('='));
        const cols = Number(opt('cols') || 40), step = Number(opt('gap') || 2) + 1;
        const SKIP = /^(air|structure_void|unknown|moving_block|client_request_placeholder_block|element_\d+|light_block_\d+|.*piston_arm_collision|chemical_heat|compound_creator|material_reducer|element_constructor|lab_table|hard_.*|colored_torch_.*|underwater_t.*|chalkboard|disc_press|border_block|allow|deny|info_update2?)$/;
        const names = allBlockNames().filter((n) => !SKIP.test(n) && words.every((w) => n.includes(w))).sort();
        names.forEach((n, i) => this.put((i % cols) * step + this.origin[0], this.origin[1], Math.floor(i / cols) * step + this.origin[2], makeBlock(n, {})));
        return;
      }
      case 'rename': { const old = m.name; this.s.models.delete(old); m.name = a[0]; this.s.models.set(a[0], m); this.s.undo.set(a[0], this.s.undo.get(old) || []); return; }
      default:
        if (WORLD_CMDS.has(cmd)) return worldCommand(this, cmd, a, opt, flag);
        if (CITY_CMDS.has(cmd)) return cityCommand(this, cmd, a);
        throw new Error(`unknown command (try: ${['set', 'fill', 'walls', 'box', 'line', 'sphere', 'cyl', 'roof', 'replace', 'copy', 'layer', 'pal', 'var', 'for', 'at', 'new', 'use', 'undo'].join(' ')})`);
    }
  }

  // tpl NAME x y z [facing=s|w|n|e] [param=value..]   |   tpl save NAME x1 y1 z1 x2 y2 z2 [desc="..."]
  tpl(a, opt) {
    const store = this.s.templateStore;
    if (!store) throw new Error('templates unavailable here');
    if (a[0] === 'save') {
      const p1 = this.pt(a[2], a[3], a[4]), p2 = this.pt(a[5], a[6], a[7]);
      if (!/^[\w-]+$/.test(a[1] || '')) throw new Error('tpl save NAME x1 y1 z1 x2 y2 z2');
      store.save(a[1], regionToMcb(this.m, p1, p2, a[1], (opt('desc') || '').replace(/^"|"$/g, '')));
      return;
    }
    const raw = store.get(a[0]);
    if (!raw) throw new Error(`unknown template "${a[0]}" (have: ${store.list().join(', ')})`);
    const t = parseTemplate(raw, a[0]);
    const [x, y, z] = this.pt(a[1], a[2], a[3]);
    const facing = normDir(opt('facing') || 'south');
    const steps = { south: 0, west: 1, north: 2, east: 3 }[facing];
    if (steps === undefined) throw new Error('facing must be n|s|e|w');
    const params = {};
    for (const tok of a.slice(4)) { const e = tok.indexOf('='); if (e > 0 && tok.slice(0, e) !== 'facing') params[tok.slice(0, e)] = tok.slice(e + 1); }
    const body = applyParams(t, params);
    // run the template into a scratch model, isolating aliases/vars/origin
    const saved = { cur: this.s.current, al: new Map(this.s.aliases), vars: { ...this.s.vars }, origin: this.origin, touched: this.touched };
    const scratch = new Model('_tpl');
    this.s.current = scratch; this.origin = [0, 0, 0]; this.touched = new Map(); this.blockCache.clear();
    const errBefore = this.errors.length;
    try { this.exec(splitLines(body)); }
    finally {
      this.s.current = saved.cur; this.s.aliases = saved.al; this.s.vars = saved.vars; this.origin = saved.origin; this.touched = saved.touched; this.blockCache.clear();
    }
    for (let i = errBefore; i < this.errors.length; i++) this.errors[i] = `[tpl ${t.name}] ${this.errors[i]}`;
    autoShape(scratch);
    for (const [k, idx] of scratch.blocks) {
      let [lx, ly, lz] = unpackKey(k);
      for (let r = 0; r < steps; r++) { const tx = lx; lx = -lz; lz = tx; }
      const p = scratch.palette[idx];
      const st = steps ? rotateStates(p.name, p.states, steps) : p.states;
      this.m.set(x + lx, y + ly, z + lz, { name: p.name, states: st, extra: { waterlogged: scratch.water.has(k) } });
      this.touch(packKey(x + lx, y + ly, z + lz));
      const be = scratch.blockEntities.get(k); // chest loot set inside the template travels with it
      if (be) {
        const X = x + lx, Y = y + ly, Z = z + lz, v = { ...be.block_entity_data.value };
        v.x = { type: 3, value: X }; v.y = { type: 3, value: Y }; v.z = { type: 3, value: Z }; delete v.pairx; delete v.pairz;
        this.m.blockEntities.set(packKey(X, Y, Z), this.m.isWorld ? v : { block_entity_data: { type: 10, value: v } });
      }
    }
  }

  // frame x1 y1 z1 x2 y2 z2 LOG [every=3] [beams=y,y] [out]: timber frame posts + beams on the box perimeter
  frame(a, opt, flag) {
    const [x1, y1, z1] = this.pt(a[0], a[1], a[2]); const [x2, y2, z2] = this.pt(a[3], a[4], a[5]);
    if (!a[6]) throw new Error('frame x1 y1 z1 x2 y2 z2 LOG [every=3] [beams=y,y] [out]');
    const base = this.block(a[6]); if (base.mix) throw new Error('frame needs a single log block');
    const every = Math.max(1, Number(opt('every') || 3)); const out = flag('out') ? 1 : 0;
    const [ax, bx] = [Math.min(x1, x2), Math.max(x1, x2)], [az, bz] = [Math.min(z1, z2), Math.max(z1, z2)], [ay, by] = [Math.min(y1, y2), Math.max(y1, y2)];
    const beams = opt('beams') ? opt('beams').split(',').map((v) => this.num(v) + this.origin[1]) : [ay, by];
    const withAxis = (axis) => ('pillar_axis' in base.states ? makeBlock(base.name, { ...base.states, axis }) : base);
    const post = withAxis('y');
    const sides = [['z', az, ax, bx, [0, -out]], ['z', bz, ax, bx, [0, out]], ['x', ax, az, bz, [-out, 0]], ['x', bx, az, bz, [out, 0]]];
    for (const [fix, fv, r0, r1, off] of sides) {
      const len = r1 - r0;
      for (let i = 0; i <= len; i++) {
        const r = r0 + i; const isPost = i === 0 || i === len || i % every === 0;
        const [x, z] = fix === 'z' ? [r + off[0], fv + off[1]] : [fv + off[0], r + off[1]];
        if (isPost) for (let y = ay; y <= by; y++) this.put(x, y, z, post);
        else for (const y of beams) this.put(x, y, z, withAxis(fix === 'z' ? 'x' : 'z'));
      }
    }
  }

  // roof x1 z1 x2 z2 y STAIRS [ridge=x|z] [over=1] [pitch=1|2] [cap=B] [gable=B] [edge=STAIRS] [body=B] [under]
  roof(a, opt, flag) {
    let x1 = this.num(a[0]) + this.origin[0], z1 = this.num(a[1]) + this.origin[2], x2 = this.num(a[2]) + this.origin[0], z2 = this.num(a[3]) + this.origin[2];
    const y0 = this.num(a[4]) + this.origin[1];
    const stairs = this.block(a[5]);
    if (stairs.mix || !isStairs(stairs.name)) throw new Error('roof needs a stairs block (not a mix)');
    [x1, x2] = [Math.min(x1, x2), Math.max(x1, x2)]; [z1, z2] = [Math.min(z1, z2), Math.max(z1, z2)];
    const ridge = (opt('ridge') || (x2 - x1 >= z2 - z1 ? 'x' : 'z')).toLowerCase();
    const over = Number(opt('over') ?? 0);
    const pitch = Math.max(1, Math.min(3, Number(opt('pitch') || 1)));
    const gable = opt('gable') ? this.block(opt('gable')) : null;
    const edge = opt('edge') ? this.block(opt('edge')) : null;
    if (edge && (edge.mix || !isStairs(edge.name))) throw new Error('edge= needs a stairs block');
    const body = opt('body') ? this.block(opt('body')) : fullBlockFor(stairs.name);
    const slabName = stairs.name.replace(/_stairs$/, '_slab');
    const cap = opt('cap') ? this.block(opt('cap')) : (getBlockInfo(slabName) ? makeBlock(slabName, {}) : body);
    const under = flag('under');
    const mk = (b, facing, top = false) => makeBlock(b.name, { ...b.states, facing, half: top ? 'top' : 'bottom' });
    const lo = ridge === 'x' ? z1 : x1, hi = ridge === 'x' ? z2 : x2;
    const a1 = (ridge === 'x' ? x1 : z1) - over, a2 = (ridge === 'x' ? x2 : z2) + over;
    const fLo = ridge === 'x' ? 'south' : 'east', fHi = ridge === 'x' ? 'north' : 'west';
    const at = (u, y, v, b) => (ridge === 'x' ? this.put(u, y, v, b) : this.put(v, y, u, b));
    const stairY = (i) => y0 + i * pitch + (pitch - 1);
    const isEdge = (u) => edge && (u === a1 || u === a2);
    const edgeBody = edge ? fullBlockFor(edge.name) : null;
    let i = 0;
    for (let l = lo - over, h = hi + over; l <= h; l++, h--, i++) {
      const sy = stairY(i);
      const bodyFrom = Math.max(y0, y0 + i * pitch - (pitch - 1));
      for (let u = a1; u <= a2; u++) {
        if (isEdge(u) && pitch > 1 && l !== h) {
          // gable trim as a solid band: edge-material blocks with an upside-down stair at the bottom (smooth underside)
          for (let y = bodyFrom; y < sy; y++) {
            const low = y === bodyFrom;
            at(u, y, l, low ? mk(edge, fLo, true) : edgeBody); at(u, y, h, low ? mk(edge, fHi, true) : edgeBody);
          }
        } else for (let y = bodyFrom; y < sy; y++) { at(u, y, l, body); if (h !== l) at(u, y, h, body); }
        if (l === h) { at(u, sy, l, isEdge(u) ? mk(edge, fLo) : cap); continue; }
        const st = isEdge(u) ? edge : stairs;
        at(u, sy, l, mk(st, fLo)); at(u, sy, h, mk(st, fHi));
        if (h - l === 1 && opt('cap')) { at(u, sy + 1, l, cap); at(u, sy + 1, h, cap); }
      }
      // braces under the eaves (overhang rows only)
      if (under && l < lo) for (let u = a1; u <= a2; u++) { at(u, bodyFrom - 1, l, mk(stairs, fLo, true)); at(u, bodyFrom - 1, h, mk(stairs, fHi, true)); }
    }
    if (gable) {
      // gable triangle at both end walls: everything under the rafters, inside the wall line
      for (let v = lo; v <= hi; v++) {
        const iv = Math.min(v - (lo - over), (hi + over) - v);
        const top = Math.max(y0, y0 + iv * pitch - (pitch - 1)); // stop below the roof body so the slope stays roof
        for (let y = y0; y < top; y++) { at(a1 + over, y, v, gable); at(a2 - over, y, v, gable); }
      }
    }
  }
}
