#!/usr/bin/env node
// mcstructure MCP server + local web viewer host.
//   node mcp/server.js            → MCP over stdio + viewer on http://localhost:3517
//   node mcp/server.js --http-only → viewer/API only (npm start)
// If another instance already owns the port, MCP tool calls are proxied to it so the
// browser and Claude always share one session.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setBlockData, searchBlocks, describeBlock, resolveName, suggest, allBlockNames, getBlockInfo } from '../core/blocks.js';
import { parseMcstructure, serializeMcstructure, modelToViewerJSON, packKey } from '../core/structure.js';
import { Session, DSL_HELP } from '../core/dsl.js';
import { summary, slice, topView, listRegion } from '../core/views.js';
import { lint } from '../core/lint.js';
import { guideText } from '../core/guide.js';
import { exportMcworld } from '../core/mcworld.js';
import { MIN_Y } from '../core/world.js';
import { WorldReader } from '../core/worldread.js';
import os from 'node:os';
import { listTemplates } from '../core/templates.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const portArg = process.argv.indexOf('--port');
const PORT = Number(portArg > 0 ? process.argv[portArg + 1] : process.env.MCB_PORT || 3517);
const HTTP_ONLY = process.argv.includes('--http-only');
const OUT_DIR = path.join(ROOT, 'output');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
// Web pages allowed to use this local server (the hosted studio on GitHub Pages). Add more with MCB_ALLOW_ORIGIN=a,b
const ALLOWED_ORIGINS = new Set(['https://devsuki404.github.io', ...(process.env.MCB_ALLOW_ORIGIN || '').split(',').map((s) => s.trim()).filter(Boolean)]);
// what the viewer's connect screen shows: which AI app is attached and when it last called a tool
const mcpState = { client: null, since: null, lastCall: null, calls: 0 };
const noteMcpCall = () => { mcpState.lastCall = Date.now(); mcpState.calls++; };
const log = (...a) => console.error('[mcb]', ...a);

setBlockData(JSON.parse(fs.readFileSync(path.join(ROOT, 'core/data/blocks.json'), 'utf8')));
const session = new Session();

// ---------------------------------------------------------------- tools
const SAFE_DIRS = [ROOT];
function resolveUserPath(p, { forWrite = false } = {}) {
  if (!p) return null;
  let abs = path.isAbsolute(p) ? path.normalize(p) : path.join(ROOT, p);
  if (!/\.mcstructure$/i.test(abs) && forWrite) abs += '.mcstructure';
  return abs;
}

function listFiles() {
  const out = [];
  const walk = (dir, depth) => {
    let ents = []; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (e.name === 'node_modules' || e.name === '.git' || e.name === 'resource_pack') continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory() && depth < 3) walk(p, depth + 1);
      else if (/\.mcstructure$/i.test(e.name)) { const st = fs.statSync(p); out.push({ path: path.relative(ROOT, p).replace(/\\/g, '/'), size: st.size, mtime: st.mtimeMs }); }
    }
  };
  walk(ROOT, 0);
  return out.sort((a, b) => b.mtime - a.mtime);
}

function getModel(name) {
  if (!name) return session.current;
  const m = session.models.get(name);
  if (!m) throw new Error(`no model "${name}" (have: ${[...session.models.keys()].join(', ')})`);
  return m;
}

async function loadFile(p, asName) {
  const abs = resolveUserPath(p);
  if (!abs || !fs.existsSync(abs)) throw new Error(`file not found: ${p}`);
  const name = asName || path.basename(abs).replace(/\.mcstructure$/i, '').replace(/\s+/g, '_');
  const m = await parseMcstructure(fs.readFileSync(abs), name);
  // loaded models become sparse/growable but remember original size
  session.addModel(m);
  m.version++;
  session.emit({ type: 'load', model: m.name });
  return m;
}

function saveModel(m, p, useVoid) {
  const abs = resolveUserPath(p || path.join('output', m.name), { forWrite: true });
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const bytes = serializeMcstructure(m, { void: !!useVoid });
  fs.writeFileSync(abs, bytes);
  session.emit({ type: 'save', model: m.name, path: abs });
  return { abs, bytes: bytes.length };
}

// ---- templates (shipped in templates/, user-saved in templates/user/)
const TPL_DIRS = [path.join(ROOT, 'templates', 'user'), path.join(ROOT, 'templates')];
session.templateStore = {
  list() {
    const names = new Set();
    for (const d of TPL_DIRS) { try { for (const f of fs.readdirSync(d)) if (f.endsWith('.mcb')) names.add(f.slice(0, -4)); } catch {} }
    return [...names].sort();
  },
  get(name) {
    if (!/^[\w-]+$/.test(name)) return null;
    for (const d of TPL_DIRS) { const f = path.join(d, name + '.mcb'); if (fs.existsSync(f)) return fs.readFileSync(f, 'utf8'); }
    return null;
  },
  save(name, text) { fs.mkdirSync(TPL_DIRS[0], { recursive: true }); fs.writeFileSync(path.join(TPL_DIRS[0], name + '.mcb'), text); },
};
function templatesText() {
  const l = listTemplates(session.templateStore);
  return l.length ? `templates (place with: tpl NAME x y z facing=s|w|n|e k=v):\n${l.join('\n')}` : '(no templates)';
}

// ---- user notes pinned in the viewer (instructions for Claude), persisted per model
const NOTES_DIR = path.join(ROOT, 'output', 'notes');
const notesFile = (m) => path.join(NOTES_DIR, m.replace(/[^\w-]/g, '_') + '.json');
function getNotes(m) { try { return JSON.parse(fs.readFileSync(notesFile(m), 'utf8')); } catch { return []; } }
function setNotes(m, notes) { fs.mkdirSync(NOTES_DIR, { recursive: true }); fs.writeFileSync(notesFile(m), JSON.stringify(notes, null, 1)); }
function notesText(m) {
  const n = getNotes(m).filter((x) => !x.done);
  if (!n.length) return `no open notes for "${m}"`;
  return `user notes for "${m}" (coords are model coords):\n` + n.map((x, i) => `${i + 1}. ${x.region ? `[${x.region.join(' ')}]` : x.at ? `@${x.at.join(',')}${x.block ? ' (' + x.block + ')' : ''}` : ''} ${x.text}`).join('\n');
}

const pendingSnaps = new Map();
let snapSeq = 0;
const sseClients = new Set();
function broadcast(evt) {
  const data = `data: ${JSON.stringify(evt)}\n\n`;
  for (const res of sseClients) { try { res.write(data); } catch {} }
}
session.onChange((e) => broadcast({ ...e, current: session.current.name, version: session.current.version }));

// ---- world helpers
function mojangWorldsDir() {
  const base = path.join(process.env.APPDATA || '', 'Minecraft Bedrock', 'Users');
  try { for (const u of fs.readdirSync(base)) { if (u === 'Shared') continue; const d = path.join(base, u, 'games', 'com.mojang', 'minecraftWorlds'); if (fs.existsSync(d)) return d; } } catch {}
  const uwp = path.join(process.env.LOCALAPPDATA || '', 'Packages', 'Microsoft.MinecraftUWP_8wekyb3d8bbwe', 'LocalState', 'games', 'com.mojang', 'minecraftWorlds');
  return fs.existsSync(uwp) ? uwp : null;
}
const b64 = (ta) => Buffer.from(ta.buffer, ta.byteOffset, ta.byteLength).toString('base64');
function worldOverviewJSON(w) {
  const step = Math.max(1, Math.ceil(Math.max(w.w, w.d) / 384));
  const o = w.overview(step);
  return { isWorld: true, name: w.name, x0: w.x0, z0: w.z0, w: w.w, d: w.d, sea: w.seaLevel, step, W: o.W, D: o.D, palette: w.palette.map((p) => ({ name: p.name, states: p.states })), top: b64(o.top), idx: b64(o.idx), side: b64(o.side), wat: b64(o.wat), gnd: b64(o.gnd), gidx: b64(o.gidx), wall: b64(o.wall), version: w.version, summary: w.summaryText() };
}
function worldCropJSON(w, [x1, z1, x2, z2], { b64enc = false } = {}) {
  const lo = [Math.max(w.x0, Math.min(x1, x2)), Math.max(w.z0, Math.min(z1, z2))], hi = [Math.min(w.x0 + w.w - 1, Math.max(x1, x2)), Math.min(w.z0 + w.d - 1, Math.max(z1, z2))];
  if ((hi[0] - lo[0] + 1) * (hi[1] - lo[1] + 1) > 160 * 160) throw new Error('detail region too large (max 160x160)');
  let ymin = Infinity, ymax = -Infinity;
  for (let z = lo[1]; z <= hi[1]; z++) for (let x = lo[0]; x <= hi[0]; x++) { const h = w.heightAt(x, z); ymin = Math.min(ymin, h - 3); ymax = Math.max(ymax, h, w.water[w.col(x, z)]); }
  ymin = Math.max(MIN_Y, ymin); ymax = Math.min(319, ymax + 40);
  const sx = hi[0] - lo[0] + 1, sy = ymax - ymin + 1, sz = hi[1] - lo[1] + 1;
  const remap = new Map(); const pal = []; const blocks = b64enc ? new Int16Array(sx * sy * sz) : new Array(sx * sy * sz);
  let i = 0, top = ymin;
  for (let x = lo[0]; x <= hi[0]; x++) for (let y = ymin; y <= ymax; y++) for (let z = lo[1]; z <= hi[1]; z++, i++) {
    const g = w.idxAt(x, y, z); if (g === w.AIR) { blocks[i] = -1; continue; }
    let r = remap.get(g); if (r === undefined) { r = pal.length; pal.push({ name: w.palette[g].name, states: w.palette[g].states }); remap.set(g, r); }
    blocks[i] = r; if (y > top) top = y;
  }
  return { name: w.name, isCrop: true, size: [sx, sy, sz], min: [lo[0], ymin, lo[1]], palette: pal, blocks: b64enc ? b64(blocks) : blocks, enc: b64enc ? 'b64i16' : undefined, water: null, version: w.version };
}

/** Tool implementations shared by MCP and HTTP. Return string or {text, image}. */
const TOOLS = {
  async build({ script }) {
    const r = session.run(script || '', { source: 'mcp' });
    let out = (r.ok ? 'ok: ' : 'done with errors: ') + r.summary + (r.errors.length ? '\n' + r.errors.join('\n') : '');
    // auto-check: a few lines of warnings are much cheaper than a broken build
    if (session.current.isWorld && session.current.editCount > 150000) return out; // checker too slow for huge worlds; use view mode=check
    const chk = lint(session.current, { max: 5 });
    if (chk.issues.length && !/^\s*gallery\b/m.test(script || '')) out += '\n' + chk.text + (chk.issues.length > 5 ? '\n(view mode=check for all)' : '');
    return out;
  },

  async view({ mode = 'summary', level, region, model, topic }) {
    if (mode === 'guide') return guideText(topic);
    const m = getModel(model);
    const reg = Array.isArray(region) && region.length === 6 ? [[region[0], region[1], region[2]].map((v, i) => Math.min(v, region[i + 3])), [region[0], region[1], region[2]].map((v, i) => Math.max(v, region[i + 3]))] : null;
    const { min } = m.bounds();
    switch (mode) {
      case 'summary': return (m.isWorld ? m.summaryText() : summary(m)) + `\nmodels: ${[...session.models.keys()].join(', ')}`;
      case 'layer': return slice(m, 'y', level ?? min[1], { region: reg });
      case 'front': return slice(m, 'z', level ?? min[2], { region: reg });
      case 'side': return slice(m, 'x', level ?? min[0], { region: reg });
      case 'top': return m.isWorld ? m.mapText(level || 64) : topView(m);
      case 'list': if (!reg) throw new Error('list needs region [x1,y1,z1,x2,y2,z2]'); return listRegion(m, reg[0], reg[1]);
      case 'check': return lint(m).text;
      case 'notes': return notesText(m.name);
      case 'templates': return templatesText();
      case 'log': return session.log.slice(-5).map((l) => `${new Date(l.time).toLocaleTimeString()} [${l.source}] ${l.summary}${l.errors.length ? ' ERR ' + l.errors.join('; ') : ''}`).join('\n') || '(empty)';
      default: throw new Error('mode: summary|layer|front|side|top|list|check|notes|templates|guide|log');
    }
  },

  async blocks({ query = '', limit = 40 }) {
    const exact = resolveName(query);
    if (exact) return describeBlock(exact);
    const r = searchBlocks(query, limit);
    if (!r.total) { const s = suggest(query, 8); return `no match. similar: ${s.join(', ')}`; }
    return `${r.total} match${r.total > r.items.length ? ` (first ${r.items.length})` : ''}: ${r.items.join(' ')}`;
  },

  async file({ action = 'list', path: p, model, void: useVoid, as, install, region }) {
    if (action === 'load' && p && (/\.mcworld$/i.test(p) || (fs.existsSync(resolveUserPath(p) || '') && fs.statSync(resolveUserPath(p)).isDirectory()))) {
      // read an existing Bedrock world (folder or .mcworld): without region -> overview text, with region -> import as model
      const wr = new WorldReader(resolveUserPath(p) || p); const ex = wr.extent();
      if (!region) return `world "${wr.level.LevelName}" (game ${wr.level.lastOpenedWithVersion?.join('.')}), ${ex.chunks} chunks, x${ex.x0}..${ex.x1} z${ex.z0}..${ex.z1}
import an area with region=[x1,y1,z1,x2,y2,z2] (max 256x256)`;
      const [x1, y1, z1, x2, y2, z2] = region;
      if (Math.abs(x2 - x1) > 256 || Math.abs(z2 - z1) > 256) throw new Error('region too large (max 256x256)');
      const m = wr.toModel(as || 'imported', x1, y1, z1, x2, y2, z2); session.addModel(m); m.version++; session.emit({ type: 'load', model: m.name });
      return `imported as model "${m.name}"
` + summary(m, 20);
    }
    if (action === 'list') {
      const files = listFiles().slice(0, 40).map((f) => `${f.path} (${(f.size / 1024).toFixed(1)}KB)`);
      return `files:\n${files.join('\n') || '(none)'}\nmodels: ${[...session.models.keys()].map((n) => (n === session.current.name ? '*' + n : n)).join(', ')}`;
    }
    if (action === 'load') { const m = await loadFile(p, as); return `loaded as model "${m.name}"\n` + summary(m, 15); }
    if (action === 'save' && getModel(model).isWorld) {
      const m = getModel(model);
      const outFile = resolveUserPath(p || path.join('output', m.name + '.mcworld'));
      const target = outFile.endsWith('.mcworld') ? outFile : outFile.replace(/\.mcstructure$/i, '') + '.mcworld';
      let folder = null;
      if (install) {
        const dir = mojangWorldsDir(); if (!dir) throw new Error('com.mojang/minecraftWorlds not found');
        folder = path.join(dir, 'mcb_' + m.name.replace(/[^\w-]/g, '_') + '_' + Date.now().toString(36));
      }
      const st = exportMcworld(m, { outFile: target, folder, templatePath: path.join(ROOT, 'core/data/level_template.dat') });
      session.emit({ type: 'save', model: m.name, path: target });
      return `saved ${target} (${(st.bytes / 1e6).toFixed(1)} MB, ${st.chunks} chunks, ${st.subchunks} subchunks, ${st.ms} ms)${folder ? `\ninstalled to ${folder}` : ''}\nopen the .mcworld with Minecraft to import it`;
    }
    if (action === 'save') { const m = getModel(model); const r = saveModel(m, p, useVoid); return `saved ${r.abs} (${r.bytes} bytes, ${m.size().join('x')})`; }
    if (action === 'delete_model') { if (session.models.size <= 1) throw new Error('cannot delete last model'); session.models.delete(model); if (session.current.name === model) session.current = [...session.models.values()][0]; session.emit({ type: 'select' }); return 'ok'; }
    throw new Error('action: list|load|save|delete_model');
  },

  async snapshot({ angle = 'iso', size = 512, model }) {
    if (!sseClients.size) return `no viewer open — ask the user to open http://localhost:${PORT}`;
    if (model) { session.current = getModel(model); session.emit({ type: 'select' }); }
    const id = String(++snapSeq);
    const p = new Promise((resolve, reject) => {
      pendingSnaps.set(id, resolve);
      setTimeout(() => { if (pendingSnaps.delete(id)) reject(new Error('viewer did not respond (is the tab open/visible?)')); }, 15000);
    });
    broadcast({ type: 'snapshot', id, angle, size: Math.min(1024, Math.max(128, size)), model: session.current.name });
    const dataUrl = await p;
    const mm = String(dataUrl).match(/^data:(image\/\w+);base64,(.*)$/);
    if (!mm) throw new Error('bad snapshot');
    return { text: `snapshot ${angle} of "${session.current.name}"`, image: { data: mm[2], mimeType: mm[1] } };
  },
};

// ---------------------------------------------------------------- HTTP
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.tga': 'application/octet-stream', '.svg': 'image/svg+xml', '.mcstructure': 'application/octet-stream' };
const STATIC = [
  ['/vendor/three/', path.join(ROOT, 'node_modules/three/')],
  ['/core/', path.join(ROOT, 'core/')],
  ['/rp/', path.join(ROOT, 'resource_pack/')],
  ['/', path.join(ROOT, 'web/')],
];

function sendFile(res, abs) {
  fs.stat(abs, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); res.end('not found'); return; }
    const ext = path.extname(abs).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': abs.includes('resource_pack') || abs.includes('node_modules') ? 'max-age=3600' : 'no-cache' });
    fs.createReadStream(abs).pipe(res);
  });
}

function readBody(req, limit = 64 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []; let n = 0;
    req.on('data', (c) => { n += c.length; if (n > limit) { reject(new Error('body too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };

function stateJSON() {
  return {
    app: 'mcstructure-mcbe', root: ROOT.split(path.sep).join('/'), current: session.current.name, version: session.current.version,
    models: [...session.models.values()].map((m) => ({ name: m.name, size: m.size(), blocks: m.nonAirCount(), version: m.version })),
    aliases: Object.fromEntries([...session.aliases.entries()].map(([k, v]) => [k, v.mix ? v.mix : v.name + (Object.keys(v.props || {}).length ? '[' + Object.entries(v.props).map(([a, b]) => `${a}=${b}`).join(',') + ']' : '')])),
    log: session.log.slice(-40),
    help: DSL_HELP,
  };
}

function cors(req, res) {
  const origin = req.headers.origin;
  if (!origin || !ALLOWED_ORIGINS.has(origin)) return false;
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  return true;
}

async function handle(req, res) {
  const u = new URL(req.url, 'http://localhost');
  const p = decodeURIComponent(u.pathname);
  const allowed = cors(req, res);
  // Browsers always send Origin on cross-site requests: refuse other websites outright (no blind POSTs).
  const origin = req.headers.origin;
  if (origin && !allowed && origin !== `http://localhost:${PORT}` && origin !== `http://127.0.0.1:${PORT}`) { res.writeHead(403); return res.end('origin not allowed'); }
  if (req.method === 'OPTIONS') {
    if (!allowed) { res.writeHead(403); return res.end(); }
    res.writeHead(204, {
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': req.headers['access-control-request-headers'] || 'Content-Type',
      'Access-Control-Allow-Private-Network': 'true', // Chrome: public https page -> localhost
      'Access-Control-Max-Age': '600',
    });
    return res.end();
  }
  try {
    if (p === '/api/ping') return json(res, 200, { app: 'mcstructure-mcbe' });
    if (p === '/api/status') return json(res, 200, { app: 'mcstructure-mcbe', version: PKG.version, port: PORT, root: ROOT.split(path.sep).join('/'), mcp: mcpState, viewers: sseClients.size });
    if (p === '/api/state') return json(res, 200, stateJSON());
    if (p === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write(`data: ${JSON.stringify({ type: 'hello', current: session.current.name })}\n\n`);
      sseClients.add(res);
      const ka = setInterval(() => res.write(': ka\n\n'), 20000);
      req.on('close', () => { clearInterval(ka); sseClients.delete(res); });
      return;
    }
    if (p === '/api/model') {
      const m = getModel(u.searchParams.get('name'));
      if (m.isWorld) return json(res, 200, u.searchParams.get('region') ? worldCropJSON(m, u.searchParams.get('region').split(',').map(Number), { b64enc: u.searchParams.get('enc') === 'b64' }) : worldOverviewJSON(m));
      return json(res, 200, modelToViewerJSON(m));
    }
    if (p.startsWith('/rptex/')) {
      const base = path.resolve(ROOT, 'resource_pack', p.slice(7));
      if (!base.startsWith(path.join(ROOT, 'resource_pack'))) return json(res, 403, { error: 'forbidden' });
      for (const ext of ['', '.png', '.tga']) {
        const f = base + ext;
        if (ext === '' && !/\.(png|tga)$/i.test(f)) continue;
        if (fs.existsSync(f)) return sendFile(res, f);
      }
      res.writeHead(404); return res.end('missing texture');
    }
    if (p === '/api/structures') {
      const m = getModel(u.searchParams.get('name')); if (!m.isWorld) return json(res, 200, []);
      return json(res, 200, m.structureCrops().map((c) => ({ ...c, blocks: b64(c.blocks) })));
    }
    if (p === '/api/files') return json(res, 200, listFiles());
    if (p === '/api/notes' && req.method === 'GET') return json(res, 200, getNotes(u.searchParams.get('model') || session.current.name));
    if (p === '/api/templates') return json(res, 200, session.templateStore.list().map((n) => { const raw = session.templateStore.get(n); const h = raw.match(/^#\s*tpl\s+[\w-]+\s*:?\s*(.*)$/m); return { name: n, desc: h ? h[1] : '' }; }));
    if (p === '/api/blocklist') return json(res, 200, allBlockNames());
    if (p === '/api/blockinfo') return json(res, 200, getBlockInfo(u.searchParams.get('name') || '') || null);
    if (p === '/api/file') {
      const abs = path.resolve(ROOT, u.searchParams.get('path') || '');
      if (!abs.startsWith(ROOT) || !/\.mcstructure$/i.test(abs)) return json(res, 403, { error: 'forbidden' });
      return sendFile(res, abs);
    }
    if (p === '/api/download' && getModel(u.searchParams.get('name')).isWorld) {
      const m = getModel(u.searchParams.get('name'));
      const f = path.join(os.tmpdir(), `mcb-${Date.now()}.mcworld`);
      exportMcworld(m, { outFile: f, templatePath: path.join(ROOT, 'core/data/level_template.dat') });
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${m.name}.mcworld"` });
      const s2 = fs.createReadStream(f); s2.pipe(res); s2.on('close', () => fs.rm(f, () => {}));
      return;
    }
    if (p === '/api/download') {
      const m = getModel(u.searchParams.get('name'));
      const bytes = serializeMcstructure(m, { void: u.searchParams.get('void') === '1' });
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${m.name}.mcstructure"` });
      return res.end(Buffer.from(bytes));
    }
    if (req.method === 'POST') {
      const body = await readBody(req);
      if (p === '/api/build') { const { script } = JSON.parse(body.toString('utf8')); const r = session.run(script, { source: 'viewer' }); return json(res, 200, r); }
      if (p === '/api/notes') { const { model, notes } = JSON.parse(body); setNotes(model || session.current.name, notes || []); broadcast({ type: 'notes', model }); return json(res, 200, { ok: true }); }
      if (p === '/api/select') { const { name } = JSON.parse(body); session.current = getModel(name); session.emit({ type: 'select' }); return json(res, 200, { ok: true }); }
      if (p === '/api/open') { const { path: fp } = JSON.parse(body); const m = await loadFile(fp); return json(res, 200, { ok: true, name: m.name }); }
      if (p === '/api/upload') {
        const name = (u.searchParams.get('name') || 'upload').replace(/\.mcstructure$/i, '').replace(/\s+/g, '_');
        const m = await parseMcstructure(new Uint8Array(body), name);
        session.addModel(m); m.version++; session.emit({ type: 'load', model: m.name });
        return json(res, 200, { ok: true, name: m.name });
      }
      if (p === '/api/save') { const { name, path: fp, void: v } = JSON.parse(body); const r = saveModel(getModel(name), fp, v); return json(res, 200, { ok: true, path: r.abs, bytes: r.bytes }); }
      if (p.startsWith('/api/snapshot/')) {
        const id = p.split('/').pop(); const fn = pendingSnaps.get(id);
        if (fn) { pendingSnaps.delete(id); fn(JSON.parse(body).image); }
        return json(res, 200, { ok: true });
      }
      if (p === '/api/mcp-hello') { // a second MCP process (proxy) tells the viewer owner which AI app it serves
        const { client } = JSON.parse(body); mcpState.client = client || 'MCP client'; mcpState.since = Date.now();
        broadcast({ type: 'mcp' }); return json(res, 200, { ok: true });
      }
      if (p === '/api/tool') {
        const { tool, args } = JSON.parse(body);
        if (!TOOLS[tool]) return json(res, 404, { error: 'no tool' });
        noteMcpCall();
        try { return json(res, 200, { result: await TOOLS[tool](args || {}) }); }
        catch (e) { return json(res, 200, { error: e.message }); }
      }
    }
    for (const [prefix, dir] of STATIC) {
      if (p.startsWith(prefix)) {
        let rel = p.slice(prefix.length) || 'index.html';
        const abs = path.resolve(dir, rel);
        if (!abs.startsWith(path.resolve(dir))) return json(res, 403, { error: 'forbidden' });
        return sendFile(res, abs);
      }
    }
    res.writeHead(404); res.end('not found');
  } catch (e) {
    json(res, 500, { error: e.message });
  }
}

function startHttp() {
  return new Promise((resolve) => {
    const srv = http.createServer(handle);
    srv.once('error', (e) => resolve({ ok: false, err: e }));
    srv.listen(PORT, '127.0.0.1', () => { log(`viewer at http://localhost:${PORT}`); resolve({ ok: true, srv }); });
  });
}

async function remoteIsOurs() {
  try { const r = await fetch(`http://127.0.0.1:${PORT}/api/ping`); const j = await r.json(); return j.app === 'mcstructure-mcbe'; } catch { return false; }
}

// ---------------------------------------------------------------- MCP
async function startMcp(proxy) {
  const { McpServer } = await import('@modelcontextprotocol/sdk/server/mcp.js');
  const { StdioServerTransport } = await import('@modelcontextprotocol/sdk/server/stdio.js');
  const { z } = await import('zod');

  const call = async (tool, args) => {
    if (!proxy) return TOOLS[tool](args);
    const r = await fetch(`http://127.0.0.1:${PORT}/api/tool`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tool, args }) });
    const j = await r.json(); if (j.error) throw new Error(j.error); return j.result;
  };
  const wrap = (tool) => async (args) => {
    if (!proxy) noteMcpCall();
    try {
      const r = await call(tool, args);
      if (r && typeof r === 'object' && r.image) return { content: [{ type: 'image', data: r.image.data, mimeType: r.image.mimeType }, { type: 'text', text: r.text }] };
      return { content: [{ type: 'text', text: String(r) }] };
    } catch (e) { return { content: [{ type: 'text', text: 'error: ' + e.message }], isError: true }; }
  };

  const server = new McpServer({ name: 'mcstructure', version: PKG.version }, {
    instructions: `Build Minecraft Bedrock structures. Viewer: http://localhost:${PORT}. Session persists between calls (models, aliases, vars).
Workflow: view notes (user's pinned instructions) -> view guide topic=principles (once per session) -> pick 'style NAME' (guide topic=styles) and build with its role aliases -> build in sections (shell, frame, roof, openings, interior, landscape) using tpl prefabs -> read the auto-check lines -> view check before file save -> one snapshot at the end.
Style rules: no plain boxes (L-shape, wing, porch, jetty, 2 roof heights); steep overhanging roofs (pitch=2 over=1 edge=E under); every surface a mix() of 3-4 similar blocks; darker base, lighter walls, darkest roof; timber frame posts every 3-4 placed 1 proud (frame ... out); recessed framed windows with shutters/sills; plants, paths and light around the house.
Placement rules: ground/floor y=0, walls from y=1; supports before attachments (walls before torches/vines, ceiling or iron_chain before hanging lanterns, farmland before crops, soil before flowers); keep both sides of doors free; aliases are case-sensitive.`,
  });

  server.registerTool('build', {
    description: DSL_HELP,
    inputSchema: { script: z.string().describe('mcb script, many commands per call') },
  }, wrap('build'));

  server.registerTool('view', {
    description: 'Inspect current model as compact text. summary=size+block counts; layer=top-down ASCII at y=level; front=slice at z=level; side=slice at x=level; top=highest-block map; list=blocks+states in region; check=find mistakes (floating/unsupported blocks, missing door/bed halves, bad soil, blocked doors, no light); notes=instructions the user pinned in the viewer; templates=tpl prefab list; guide=building style guide (topic=principles|plan|walls|roofs|windows|details|landscape|interior|styles|recipe); log=recent builds.',
    inputSchema: {
      mode: z.enum(['summary', 'layer', 'front', 'side', 'top', 'list', 'check', 'notes', 'templates', 'guide', 'log']).optional(),
      topic: z.string().optional().describe('guide topic: principles|plan|walls|roofs|windows|details|landscape|interior|styles|recipe'),
      level: z.number().int().optional(),
      region: z.array(z.number().int()).length(6).optional().describe('x1,y1,z1,x2,y2,z2'),
      model: z.string().optional(),
    },
  }, wrap('view'));

  server.registerTool('blocks', {
    description: 'Look up Bedrock block names. Exact name → its states/values; otherwise space-separated substring search (e.g. "oak", "glass pane").',
    inputSchema: { query: z.string(), limit: z.number().int().optional() },
  }, wrap('blocks'));

  server.registerTool('file', {
    description: 'list: .mcstructure files + models. load path [as]: open .mcstructure as model, or read a Bedrock world folder/.mcworld (add region=[x1,y1,z1,x2,y2,z2] to import an area to study or reuse). save [model] [path] [void=true: empty cells become structure_void]: write .mcstructure (default output/<model>.mcstructure); for a world model save writes output/<model>.mcworld (install=true also copies it into the Minecraft worlds folder, only when the user asked). delete_model model.',
    inputSchema: {
      action: z.enum(['list', 'load', 'save', 'delete_model']),
      path: z.string().optional(), model: z.string().optional(), as: z.string().optional(), void: z.boolean().optional(), install: z.boolean().optional(),
      region: z.array(z.number().int()).length(6).optional().describe('load from a world folder/.mcworld: x1,y1,z1,x2,y2,z2 to import'),
    },
  }, wrap('file'));

  server.registerTool('snapshot', {
    description: 'Render current model in the open web viewer and return an image (costs image tokens; use sparingly).',
    inputSchema: { angle: z.enum(['iso', 'front', 'back', 'left', 'right', 'top']).optional(), size: z.number().int().optional(), model: z.string().optional() },
  }, wrap('snapshot'));

  server.server.oninitialized = () => {
    const c = server.server.getClientVersion();
    const client = c ? `${c.title || c.name}${c.version ? ' ' + c.version : ''}` : 'MCP client';
    if (proxy) fetch(`http://127.0.0.1:${PORT}/api/mcp-hello`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client }) }).catch(() => {});
    else { mcpState.client = client; mcpState.since = Date.now(); broadcast({ type: 'mcp' }); }
  };
  await server.connect(new StdioServerTransport());
  log(`MCP ready (${proxy ? 'proxying to existing viewer' : 'local session'})`);
}

// ---------------------------------------------------------------- main
const h = await startHttp();
let proxy = false;
if (!h.ok) {
  if (h.err?.code === 'EADDRINUSE' && (await remoteIsOurs())) {
    if (HTTP_ONLY) { log(`already running at http://localhost:${PORT}`); process.exit(0); }
    proxy = true;
  } else log(`HTTP failed: ${h.err?.message}`);
}
if (!HTTP_ONLY) await startMcp(proxy);
