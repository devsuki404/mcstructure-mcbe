import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TexturePack } from './textures.js';
import { Mesher } from './mesher.js';
import { Editor } from './editor.js';
import { decodeWorld, buildWorldMesh } from './worldmesh.js';
import { SERVER, HOSTED } from './server.js';
import { Connect } from './connect.js';

const $ = (s) => document.querySelector(s);
const api = (p, opts) => fetch(SERVER + p, opts).then(async (r) => { const j = await r.json(); if (!r.ok || j.error) throw new Error(j.error || r.statusText); return j; });
const post = (p, body) => api(p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

// ------------------------------------------------------------------ three setup
const viewport = $('#viewport');
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, alpha: true });
renderer.setClearColor(0x000000, 0);
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
renderer.outputColorSpace = THREE.SRGBColorSpace;
viewport.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, 1, 0.05, 5000);
camera.position.set(20, 16, 20);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true; controls.dampingFactor = 0.12; controls.screenSpacePanning = true;
const helpers = new THREE.Group(); scene.add(helpers);
let structureGroup = null;
const hoverBox = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1.002, 1.002, 1.002)), new THREE.LineBasicMaterial({ color: 0x18181b, transparent: true, opacity: 0.9 }));
hoverBox.visible = false; scene.add(hoverBox);

function resize() {
  const w = viewport.clientWidth, h = viewport.clientHeight;
  renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(viewport);
resize();
(function loop() { controls.update(); renderer.render(scene, camera); requestAnimationFrame(loop); })();

// ------------------------------------------------------------------ state
const tp = new TexturePack();
const mesher = new Mesher(tp);
const S = { state: null, data: null, modelName: null, hidden: new Set(), framedFor: null, building: false, pendingRebuild: false };

function setStatus(kind, text) { const d = $('#liveDot'); d.className = 'live ' + kind; d.querySelector('span').textContent = text; }

// ------------------------------------------------------------------ rendering
async function rebuild() {
  if (S.world && !S.data) return rebuildWorld();
  if (!S.data) return;
  if (S.building) { S.pendingRebuild = true; return; }
  S.building = true; $('#loading').classList.remove('hidden');
  try {
    const d = S.data;
    let blocks = d.blocks;
    if (S.hidden.size) {
      blocks = Int32Array.from(d.blocks);
      for (let i = 0; i < blocks.length; i++) if (blocks[i] >= 0 && S.hidden.has(d.palette[blocks[i]].name)) blocks[i] = -1;
    }
    const g = await mesher.build({ ...d, blocks }, { yMin: +$('#yMin').value, yMax: +$('#yMax').value, ao: $('#optAO').checked });
    if (structureGroup) { scene.remove(structureGroup); structureGroup.traverse((o) => o.geometry?.dispose()); }
    const [sx, sy, sz] = d.size; const mn = d.min || [0, 0, 0];
    // keep the world anchored in model coordinates so edits that grow the model don't move the view
    if (S.framedFor !== d.name || !S.anchor) S.anchor = [mn[0] + sx / 2, mn[1], mn[2] + sz / 2];
    g.position.set(mn[0] + sx / 2 - S.anchor[0], mn[1] - S.anchor[1], mn[2] + sz / 2 - S.anchor[2]);
    structureGroup = g; scene.add(g);
    updateHelpers();
    $('#stats').innerHTML = `<b>${esc(d.name)}</b> · ${sx}×${sy}×${sz} · ${countBlocks(d).toLocaleString()} blocks · ${g.userData.faces.toLocaleString()} faces`;
    if (S.framedFor !== d.name) { frame('iso'); S.framedFor = d.name; }
  } catch (e) { console.error(e); $('#stats').textContent = 'render error: ' + e.message; }
  finally {
    S.building = false; $('#loading').classList.add('hidden');
    if (S.pendingRebuild) { S.pendingRebuild = false; rebuild(); }
  }
}

// ------------------------------------------------------------------ world overview
async function rebuildWorld() {
  if (S.building) { S.pendingRebuild = true; return; }
  S.building = true; $('#loading').classList.remove('hidden');
  try {
    const w = S.world;
    let mn = Infinity, mx = -Infinity; for (const v of w.top) { if (v < mn) mn = v; if (v > mx) mx = v; }
    if (S.framedFor !== w.name || !S.anchor) S.anchor = [w.x0 + w.w / 2, mn, w.z0 + w.d / 2];
    const g = await buildWorldMesh(w, mesher, tp, S.anchor);
    // buildings & other structures: real block meshes on top of the simplified terrain
    let structs = [];
    try { structs = await api('/api/structures?name=' + encodeURIComponent(w.name)); } catch (e) { console.warn(e); }
    let sFaces = 0;
    for (const c of structs) {
      const bin = atob(c.blocks); const u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      c.blocks = new Int16Array(u8.buffer);
      const mg = await mesher.build({ size: c.size, palette: c.palette, blocks: c.blocks, water: null }, { ao: $('#optAO').checked });
      mg.position.set(c.min[0] + c.size[0] / 2 - S.anchor[0], c.min[1] - S.anchor[1], c.min[2] + c.size[2] / 2 - S.anchor[2]);
      g.add(mg); sFaces += mg.userData.faces;
    }
    w.structs = structs;
    if (structureGroup) { scene.remove(structureGroup); structureGroup.traverse((o) => o.geometry?.dispose()); }
    g.traverse((o) => { if (o.material) clipMaterial(o.material); });
    structureGroup = g; scene.add(g); helpers.clear();
    S.viewSize = [w.w, mx - mn + 1, w.d];
    setTimeout(() => updateNear(true), 0);
    $('#stats').innerHTML = `<b>${esc(w.name)}</b> · world ${w.w}×${w.d}${w.step > 1 ? ` (overview 1:${w.step})` : ''} · ${esc(w.summary.split('\n')[1] || '')}`;
    if (S.framedFor !== w.name) { frame('iso'); S.framedFor = w.name; }
  } catch (e) { console.error(e); $('#stats').textContent = 'render error: ' + e.message; }
  finally { S.building = false; $('#loading').classList.add('hidden'); if (S.pendingRebuild) { S.pendingRebuild = false; rebuild(); } }
}
// ------------------------------------------------------------------ near-camera detail (LOD)
// The overview is one column per map cell: fine far away, wrong up close (trees, small builds). Around the
// camera target we load the real voxels (terrain + trees + everything) and cut that rectangle out of the
// overview with a tiny shader discard, so nothing is drawn twice.
const NEAR_HALF = 64, NEAR_DIST = 260, NEAR_MOVE = 24;
const clipU = { value: new THREE.Vector4(1e9, 1e9, -1e9, -1e9) };
function clipMaterial(mat) {
  for (const m of Array.isArray(mat) ? mat : [mat]) {
    if (m.userData.clip) continue; m.userData.clip = true;
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uClip = clipU;
      sh.vertexShader = 'varying vec3 vWPos;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n  vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = 'uniform vec4 uClip;\nvarying vec3 vWPos;\n' + sh.fragmentShader.replace('void main() {', 'void main() {\n  if (vWPos.x > uClip.x && vWPos.x < uClip.z && vWPos.z > uClip.y && vWPos.z < uClip.w) discard;');
    };
    m.customProgramCacheKey = () => 'clip';
    m.needsUpdate = true;
  }
}
const near = { group: null, data: null, cx: null, cz: null, loading: false, again: false };
function clearNear() {
  if (near.group) { scene.remove(near.group); near.group.traverse((o) => o.geometry?.dispose()); }
  near.group = null; near.data = null; near.cx = near.cz = null; clipU.value.set(1e9, 1e9, -1e9, -1e9);
}
async function updateNear(force = false) {
  if (!S.world || S.data || !$('#optNear').checked) { clearNear(); return; }
  const A = S.anchor || [0, 0, 0];
  const dist = camera.position.distanceTo(controls.target);
  if (dist > NEAR_DIST) { clearNear(); return; }
  const tx = Math.round(controls.target.x + A[0]), tz = Math.round(controls.target.z + A[2]);
  if (!force && near.group && Math.abs(tx - near.cx) < NEAR_MOVE && Math.abs(tz - near.cz) < NEAR_MOVE) return;
  if (near.loading) { near.again = true; return; }
  near.loading = true;
  try {
    const name = S.world.name;
    const d = await api(`/api/model?name=${encodeURIComponent(name)}&region=${tx - NEAR_HALF},${tz - NEAR_HALF},${tx + NEAR_HALF - 1},${tz + NEAR_HALF - 1}&enc=b64`);
    if (!S.world || S.world.name !== name || S.data) return;
    const bin = atob(d.blocks); const u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    d.blocks = new Int16Array(u8.buffer);
    const g = await mesher.build({ size: d.size, palette: d.palette, blocks: d.blocks, water: null }, { ao: $('#optAO').checked });
    const [sx, , sz] = d.size, mn = d.min;
    g.position.set(mn[0] + sx / 2 - A[0], mn[1] - A[1], mn[2] + sz / 2 - A[2]);
    if (near.group) { scene.remove(near.group); near.group.traverse((o) => o.geometry?.dispose()); }
    near.group = g; near.data = d; near.cx = tx; near.cz = tz; scene.add(g);
    clipU.value.set(mn[0] - A[0], mn[2] - A[2], mn[0] + sx - A[0], mn[2] + sz - A[2]);
  } catch (e) { console.warn('near detail', e); }
  finally { near.loading = false; if (near.again) { near.again = false; updateNear(); } }
}
let nearTimer = null;
controls.addEventListener('change', () => { clearTimeout(nearTimer); nearTimer = setTimeout(() => updateNear(), 350); });

function worldBlockAt(x, y, z) {
  const w = S.world; if (!w) return null;
  const nd = near.data;
  if (nd) { const lx = x - nd.min[0], ly = y - nd.min[1], lz = z - nd.min[2]; if (lx >= 0 && ly >= 0 && lz >= 0 && lx < nd.size[0] && ly < nd.size[1] && lz < nd.size[2]) { const v = nd.blocks[(lx * nd.size[1] + ly) * nd.size[2] + lz]; return v >= 0 ? nd.palette[v] : null; } }
  for (const c of w.structs || []) {
    const lx = x - c.min[0], ly = y - c.min[1], lz = z - c.min[2];
    if (lx >= 0 && ly >= 0 && lz >= 0 && lx < c.size[0] && ly < c.size[1] && lz < c.size[2]) { const v = c.blocks[(lx * c.size[1] + ly) * c.size[2] + lz]; if (v >= 0) return c.palette[v]; }
  }
  const i = Math.floor((x - w.x0) / w.step), j = Math.floor((z - w.z0) / w.step);
  if (i < 0 || j < 0 || i >= w.W || j >= w.D) return null;
  const k = j * w.W + i; return w.top[k] === y ? w.palette[w.idx[k]] : null;
}
function showWorldBar(on, detail) {
  $('#worldBar').classList.toggle('hidden', !on);
  $('#btnDetail').classList.toggle('active', !!detail); $('#btnOverview').classList.toggle('active', on && !detail);
  document.querySelector('.slicer').classList.toggle('hidden', on && !detail);
}

function countBlocks(d) { let n = 0; const air = new Set(d.palette.map((p, i) => (/^(air|structure_void)$/.test(p.name) ? i : -1))); for (const v of d.blocks) if (v >= 0 && !air.has(v)) n++; return n; }

function updateHelpers() {
  helpers.clear();
  if (structureGroup) helpers.position.copy(structureGroup.position);
  if (!S.data || !$('#optGrid').checked) return;
  const [sx, , sz] = S.data.size;
  const n = Math.max(sx, sz) + 8;
  const grid = new THREE.GridHelper(n, n, 0xcfcfd6, 0xe2e2e7);
  grid.position.set(sx % 2 === n % 2 ? 0 : 0.5, -0.001, sz % 2 === n % 2 ? 0 : 0.5);
  if ((n % 2) !== (sx % 2)) grid.position.x = 0.5; else grid.position.x = 0;
  if ((n % 2) !== (sz % 2)) grid.position.z = 0.5; else grid.position.z = 0;
  helpers.add(grid);
  // axis arrows from structure corner: +x east (red), +z south (blue)
  const o = new THREE.Vector3(-sx / 2, 0.01, -sz / 2);
  helpers.add(new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), o, Math.min(6, sx + 1), 0xef4444, 0.5, 0.3));
  helpers.add(new THREE.ArrowHelper(new THREE.Vector3(0, 0, 1), o, Math.min(6, sz + 1), 0x3b82f6, 0.5, 0.3));
  helpers.add(new THREE.ArrowHelper(new THREE.Vector3(0, 1, 0), o, 2, 0x22c55e, 0.4, 0.25));
}

const VIEWS = { iso: [1, 0.85, 1.15], front: [0, 0.25, 1], back: [0, 0.25, -1], left: [-1, 0.25, 0], right: [1, 0.25, 0], top: [0, 1, 0.0001] };
function viewPose(view, aspect = camera.aspect) {
  const [sx, sy, sz] = S.data ? S.data.size : S.viewSize || [8, 8, 8];
  const target = new THREE.Vector3(0, sy / 2, 0);
  if (structureGroup) target.add(structureGroup.position);
  const radius = Math.sqrt(sx * sx + sy * sy + sz * sz) / 2;
  const fov = THREE.MathUtils.degToRad(camera.fov);
  const dist = (radius / Math.sin(Math.min(fov, fov * aspect) / 2)) * 0.8;
  const dir = new THREE.Vector3(...VIEWS[view] || VIEWS.iso).normalize();
  return { target, pos: target.clone().addScaledVector(dir, dist) };
}
function frame(view) {
  markView(view);
  const p = viewPose(view);
  controls.target.copy(p.target); camera.position.copy(p.pos); camera.near = 0.05; camera.far = 5000; camera.updateProjectionMatrix();
}
function markView(v) { document.querySelectorAll('[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === v)); }
document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => frame(b.dataset.view)));
controls.addEventListener('start', () => markView(null));
// close the display menu when clicking elsewhere
document.addEventListener('click', (e) => document.querySelectorAll('details.menu[open]').forEach((d) => { if (!d.contains(e.target)) d.open = false; }));

// ------------------------------------------------------------------ data loading
async function loadModel(name, { reframe = false } = {}) {
  const reg = S.detail && S.detail.name === name ? '&region=' + S.detail.region.join(',') : '';
  const d = await api('/api/model?name=' + encodeURIComponent(name) + reg);
  if (d.isWorld) {
    if (d.name !== S.modelName || editor.model !== d.name) editor.loadNotes(d.name);
    S.world = decodeWorld(d); S.data = null; S.modelName = d.name; S.detail = null;
    if (reframe) S.framedFor = null;
    showWorldBar(true, false);
    $('#blockCount').textContent = ''; $('#paletteList').innerHTML = `<li class="muted small" style="white-space:normal">${esc(d.summary).replace(/\n/g, '<br>')}</li>`;
    return rebuildWorld();
  }
  if (!d.isCrop) { S.world = null; S.detail = null; showWorldBar(false); } else showWorldBar(true, true);
  clearNear();
  const sizeChanged = !S.data || S.data.name !== d.name || S.data.size.join() !== d.size.join();
  if (d.name !== S.modelName || !editor.model || editor.model !== d.name) editor.loadNotes(d.name);
  S.data = d; S.modelName = d.name;
  if (reframe) S.framedFor = null;
  if (sizeChanged) setupSlicer(d.size[1]);
  renderPalette();
  await rebuild();
}

function setupSlicer(sy) {
  for (const id of ['#yMin', '#yMax']) { $(id).max = Math.max(0, sy - 1); }
  $('#yMin').value = 0; $('#yMax').value = sy - 1;
  $('#yMinV').textContent = 0; $('#yMaxV').textContent = sy - 1;
}
let sliceTimer = null;
for (const id of ['#yMin', '#yMax']) $(id).addEventListener('input', () => {
  let a = +$('#yMin').value, b = +$('#yMax').value;
  if (a > b) { if (document.activeElement === $('#yMin')) $('#yMax').value = b = a; else $('#yMin').value = a = b; }
  $('#yMinV').textContent = a; $('#yMaxV').textContent = b;
  clearTimeout(sliceTimer); sliceTimer = setTimeout(rebuild, 60);
});

async function refreshState() {
  const st = await api('/api/state');
  S.state = st;
  const sel = $('#modelSelect');
  sel.innerHTML = st.models.map((m) => `<option value="${esc(m.name)}">${esc(m.name)} (${m.size.join('×')})</option>`).join('');
  sel.value = S.modelName || st.current;
  $('#modelList').innerHTML = st.models.map((m) => `<li data-name="${esc(m.name)}" class="${m.name === (S.modelName || st.current) ? 'active' : ''}"><span>${esc(m.name)}</span><span class="muted">${m.blocks.toLocaleString()}</span></li>`).join('');
  $('#help').textContent = st.help;
  $('#aliases').textContent = Object.entries(st.aliases).map(([k, v]) => `${k} = ${v}`).join('\n') || '(none yet)';
  renderActivity(st.log);
  return st;
}

async function refreshFiles() {
  const files = await api('/api/files');
  $('#fileList').innerHTML = files.map((f) => `<li data-path="${esc(f.path)}" title="${esc(f.path)}"><span>${esc(f.path.split('/').pop())}</span><span class="muted">${fmtSize(f.size)}</span></li>`).join('') || '<li class="muted small">No files yet</li>';
}

$('#modelSelect').addEventListener('change', async (e) => { await post('/api/select', { name: e.target.value }); S.modelName = e.target.value; await loadModel(e.target.value, { reframe: true }); refreshState(); });
$('#modelList').addEventListener('click', async (e) => { const li = e.target.closest('li[data-name]'); if (!li) return; await post('/api/select', { name: li.dataset.name }); S.modelName = li.dataset.name; await loadModel(li.dataset.name, { reframe: true }); refreshState(); });
$('#fileList').addEventListener('click', async (e) => {
  const li = e.target.closest('li[data-path]'); if (!li) return;
  const r = await post('/api/open', { path: li.dataset.path });
  S.modelName = r.name; S.hidden.clear(); await refreshState(); await loadModel(r.name, { reframe: true });
});
$('#btnRefreshFiles').addEventListener('click', refreshFiles);

// ------------------------------------------------------------------ palette
const swatchCache = new Map();
async function swatch(name) {
  if (swatchCache.has(name)) return swatchCache.get(name);
  const p = (async () => {
    try {
      const f = tp.faces(name); const img = await tp.loadImage(f.north || f.up);
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      c.getContext('2d').putImageData(img, 0, 0); return c.toDataURL();
    } catch { return ''; }
  })();
  swatchCache.set(name, p); return p;
}
function renderPalette() {
  const d = S.data; if (!d) return;
  const counts = new Map();
  for (const v of d.blocks) if (v >= 0) { const n = d.palette[v].name; counts.set(n, (counts.get(n) || 0) + 1); }
  counts.delete('air'); counts.delete('structure_void');
  const items = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  $('#blockCount').textContent = items.length;
  const q = $('#paletteFilter').value.trim().toLowerCase();
  const ul = $('#paletteList');
  ul.innerHTML = items.filter(([n]) => !q || n.includes(q)).map(([n, c]) => `<li class="${S.hidden.has(n) ? 'dim' : ''}" data-block="${esc(n)}"><label><input type="checkbox" ${S.hidden.has(n) ? '' : 'checked'}><i class="sw" data-sw="${esc(n)}"></i>${esc(n)}</label><span class="muted">${c}</span></li>`).join('');
  ul.querySelectorAll('[data-sw]').forEach(async (el) => { const u = await swatch(el.dataset.sw); if (u) el.style.backgroundImage = `url(${u})`; });
}
$('#paletteFilter').addEventListener('input', renderPalette);
$('#paletteList').addEventListener('change', (e) => {
  const li = e.target.closest('li'); if (!li) return;
  const n = li.dataset.block;
  if (e.target.checked) S.hidden.delete(n); else S.hidden.add(n);
  li.classList.toggle('dim', !e.target.checked);
  rebuild();
});

// ------------------------------------------------------------------ activity
let lastLogLen = -1;
function renderActivity(log) {
  if (!log || log.length === lastLogLen) return;
  lastLogLen = log.length;
  $('#activity').innerHTML = log.map((l) => `<li class="${l.source} ${l.errors.length ? 'haserr' : ''}">
    <div class="meta"><span class="who"><i></i>${l.source === 'mcp' ? 'AI assistant' : 'Console'}</span><span>${new Date(l.time).toLocaleTimeString()}</span></div>
    <div class="sum">${esc(l.summary)}</div>
    ${l.errors.length ? `<div class="errs">${l.errors.map(esc).join('<br>')}</div>` : ''}
    <details><summary>Script, ${l.script.split('\n').length} lines</summary><pre>${esc(l.script)}</pre></details></li>`).join('');
}

// ------------------------------------------------------------------ console
async function runScript() {
  const script = $('#script').value;
  const r = await post('/api/build', { script });
  const el = $('#runResult');
  el.className = 'result ' + (r.ok ? 'ok' : 'err');
  el.textContent = r.summary + (r.errors.length ? '\n' + r.errors.join('\n') : '');
}
$('#btnRun').addEventListener('click', runScript);
$('#btnUndo').addEventListener('click', () => post('/api/build', { script: 'undo' }));
$('#script').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); runScript(); }
  if (e.key === 'Tab') { e.preventDefault(); const t = e.target; const s = t.selectionStart; t.setRangeText('  ', s, t.selectionEnd, 'end'); }
});
document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => {
  document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === t));
  document.querySelectorAll('.tabpane').forEach((p) => p.classList.toggle('active', p.id === 'tab-' + t.dataset.tab));
}));

// ------------------------------------------------------------------ hover / pick
const ray = new THREE.Raycaster(); const mouse = new THREE.Vector2();
function pick(ev) {
  if (!structureGroup || !S.data) return null;
  const r = renderer.domElement.getBoundingClientRect();
  mouse.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(mouse, camera);
  const hits = ray.intersectObjects(near.group ? [near.group, structureGroup] : structureGroup.children, true);
  const A = S.anchor || [0, 0, 0];
  if (!hits.length) {
    // fall back to the ground plane (model y = min) so you can place on empty space
    const yW = (S.data.min ? S.data.min[1] : 0) - A[1];
    const t = (yW - ray.ray.origin.y) / ray.ray.direction.y;
    if (!(t > 0)) return null;
    const p = ray.ray.origin.clone().addScaledVector(ray.ray.direction, t);
    const x = Math.floor(p.x + A[0]), z = Math.floor(p.z + A[2]), y = Math.floor(yW + A[1]) - 1;
    return { x, y, z, block: null, normal: [0, 1, 0], ground: true };
  }
  const h = hits[0];
  const p = h.point.clone().addScaledVector(h.face.normal, -0.01);
  const x = Math.floor(p.x + A[0]), y = Math.floor(p.y + A[1]), z = Math.floor(p.z + A[2]);
  return { x, y, z, block: blockAt(x, y, z), normal: [Math.round(h.face.normal.x), Math.round(h.face.normal.y), Math.round(h.face.normal.z)] };
}
/** block at model coords from the loaded dense data (or null) */
function blockAt(x, y, z) {
  const d = S.data; if (!d) return worldBlockAt(x, y, z); const mn = d.min || [0, 0, 0]; const [sx, sy, sz] = d.size;
  const lx = x - mn[0], ly = y - mn[1], lz = z - mn[2];
  if (lx < 0 || ly < 0 || lz < 0 || lx >= sx || ly >= sy || lz >= sz) return null;
  const v = d.blocks[(lx * sy + ly) * sz + lz];
  return v >= 0 ? d.palette[v] : null;
}
function worldOf(x, y, z) { const A = S.anchor || [0, 0, 0]; return [x - A[0], y - A[1], z - A[2]]; }
const editor = new Editor({ THREE, scene, renderer, controls, S, pick, blockAt, worldOf, post, api, tp, esc: (s) => esc(s), refreshState: () => refreshState() });
let hoverRaf = 0;
renderer.domElement.addEventListener('pointermove', (ev) => {
  cancelAnimationFrame(hoverRaf);
  hoverRaf = requestAnimationFrame(() => {
    const h = pick(ev);
    if (editor.onHover(h)) return; // editor shows its own ghost/preview
    if (!h || !h.block) { hoverBox.visible = false; $('#hover').innerHTML = ''; return; }
    hoverBox.visible = true; hoverBox.position.set(...worldOf(h.x + 0.5, h.y + 0.5, h.z + 0.5));
    const st = Object.entries(h.block.states || {}).map(([k, v]) => `${k.replace('minecraft:', '')}=${v}`).join(', ');
    $('#hover').innerHTML = `<b>${esc(h.block.name)}</b> <span class="muted">@ ${h.x}, ${h.y}, ${h.z}</span>${st ? `<br><span class="muted">${esc(st)}</span>` : ''}`;
  });
});
renderer.domElement.addEventListener('click', (ev) => {
  if (!ev.shiftKey) return;
  const h = pick(ev); if (!h) return;
  const t = $('#script'); const txt = `${h.x} ${h.y} ${h.z} `;
  t.setRangeText(txt, t.selectionStart, t.selectionEnd, 'end'); t.focus();
});

// ------------------------------------------------------------------ files / buttons
async function uploadFiles(files) {
  for (const f of files) {
    const buf = await f.arrayBuffer();
    const r = await fetch(SERVER + '/api/upload?name=' + encodeURIComponent(f.name), { method: 'POST', body: buf }).then((x) => x.json());
    if (r.error) { alert(r.error); continue; }
    S.modelName = r.name; S.hidden.clear();
  }
  await refreshState(); await loadModel(S.modelName, { reframe: true });
}
$('#btnOpen').addEventListener('click', () => $('#fileInput').click());
$('#fileInput').addEventListener('change', (e) => uploadFiles(e.target.files));
const stage = document.querySelector('.stage');
stage.addEventListener('dragover', (e) => { e.preventDefault(); stage.classList.add('dragging'); });
stage.addEventListener('dragleave', () => stage.classList.remove('dragging'));
stage.addEventListener('drop', (e) => { e.preventDefault(); stage.classList.remove('dragging'); uploadFiles(e.dataTransfer.files); });
$('#btnDownload').addEventListener('click', async () => {
  if (!S.modelName) return;
  try {
    const r = await fetch(SERVER + '/api/download?name=' + encodeURIComponent(S.modelName)); if (!r.ok) throw new Error(r.statusText);
    const a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob());
    a.download = S.modelName + (S.world && !S.data ? '.mcworld' : '.mcstructure'); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  } catch (e) { editor.toast('Download failed: ' + e.message, true); }
});
$('#btnSave').addEventListener('click', async () => {
  const r = await post('/api/save', { name: S.modelName });
  $('#runResult').className = 'result ok'; $('#runResult').textContent = 'saved ' + r.path;
  refreshFiles();
  flash('Saved ' + r.path.split(/[\\/]/).pop());
});
$('#btnShot').addEventListener('click', () => {
  const a = document.createElement('a'); a.href = renderer.domElement.toDataURL('image/png'); a.download = (S.modelName || 'structure') + '.png'; a.click();
});
$('#optGrid').addEventListener('change', updateHelpers);
$('#btnDetail').addEventListener('click', async () => {
  if (!S.world && !S.detail) return;
  const name = S.modelName; const A = S.anchor || [0, 0, 0];
  const cx = Math.round(controls.target.x + A[0]), cz = Math.round(controls.target.z + A[2]);
  S.detail = { name, region: [cx - 48, cz - 48, cx + 47, cz + 47] };
  await loadModel(name); frame('iso');
});
$('#btnOverview').addEventListener('click', async () => { S.detail = null; S.data = null; await loadModel(S.modelName); });
$('#btnGallery').addEventListener('click', async () => {
  const words = prompt('Show every block (optionally filter, e.g. "stairs" or "copper"):', '') ;
  if (words === null) return;
  const name = 'block_gallery' + (words.trim() ? '_' + words.trim().replace(/\W+/g, '_') : '');
  await post('/api/build', { script: `new ${name}
gallery ${words.trim()}` });
  S.modelName = name; S.hidden.clear(); await refreshState(); await loadModel(name, { reframe: true });
});
$('#optAO').addEventListener('change', rebuild);
$('#optNear').addEventListener('change', () => updateNear(true));
function flash(msg) { $('#stats').innerHTML += ` · <span style="color:var(--accent)">${esc(msg)}</span>`; }

// ------------------------------------------------------------------ snapshots for MCP
let snapRenderer = null;
async function doSnapshot(evt) {
  if (evt.model && evt.model !== S.modelName) await loadModel(evt.model, { reframe: true });
  while (S.building || S.pendingRebuild) await new Promise((r) => setTimeout(r, 50));
  const w = evt.size, h = Math.round(evt.size * 0.75);
  if (!snapRenderer) { snapRenderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }); snapRenderer.outputColorSpace = THREE.SRGBColorSpace; }
  snapRenderer.setSize(w, h, false);
  const cam = new THREE.PerspectiveCamera(camera.fov, w / h, 0.05, 5000);
  const p = viewPose(evt.angle, w / h);
  cam.position.copy(p.pos); cam.lookAt(p.target);
  snapRenderer.setClearColor(0xf1f1f4);
  const hv = hoverBox.visible; hoverBox.visible = false;
  snapRenderer.render(scene, cam);
  hoverBox.visible = hv;
  const image = snapRenderer.domElement.toDataURL('image/jpeg', 0.85);
  await post('/api/snapshot/' + evt.id, { image });
}

// ------------------------------------------------------------------ live events
function connectEvents() {
  const es = new EventSource(SERVER + '/api/events');
  es.onopen = () => setStatus('on', 'Live');
  es.onerror = () => { setStatus('off', 'Offline'); };
  let t = null;
  es.onmessage = async (m) => {
    const e = JSON.parse(m.data);
    if (e.type === 'snapshot') { doSnapshot(e).catch((err) => console.error(err)); return; }
    if (e.type === 'hello' || e.type === 'mcp') return;
    if (e.type === 'notes') { if (e.model === S.modelName) editor.loadNotes(S.modelName); return; }
    setStatus('busy', e.type === 'build' ? 'Building' : e.type[0].toUpperCase() + e.type.slice(1));
    clearTimeout(t); t = setTimeout(() => setStatus('on', 'Live'), 1200);
    await refreshState();
    if (e.type === 'save') { refreshFiles(); return; }
    const follow = $('#optFollow').checked;
    const target = follow ? e.current : S.modelName;
    if (target && (target === e.current || e.model === S.modelName)) {
      const reframe = target !== S.modelName;
      S.modelName = target;
      await loadModel(target, { reframe });
      refreshState();
    }
  };
}

// ------------------------------------------------------------------ boot
function fmtSize(n) { return n < 1024 * 1024 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1048576).toFixed(n < 10485760 ? 1 : 0) + ' MB'; }
function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
const connect = HOSTED ? new Connect() : null;
if (connect) { $('#liveDot').style.cursor = 'pointer'; $('#liveDot').title = 'Connection and setup'; $('#liveDot').addEventListener('click', () => connect.show()); }
(async function boot() {
  if (connect) await connect.run();
  $('#loading').classList.remove('hidden'); $('#loading').textContent = 'Loading textures';
  try { await tp.init(); } catch (e) {
    console.error(e); $('#loading').classList.add('hidden');
    $('#notice').innerHTML = '<h2>Block textures are missing</h2>The viewer uses the official vanilla resource pack from Mojang. Download it once with:<pre class="code">npm run setup</pre>Then reload this page. The MCP server works without it.';
    $('#notice').classList.remove('hidden'); return;
  }
  $('#loading').textContent = 'Rendering';
  editor.loadRemote();
  const st = await refreshState();
  const root = st.root || '';
  document.querySelectorAll('.rootPath').forEach((e) => (e.textContent = root));
  $('#desktopCfg').textContent = JSON.stringify({ mcpServers: { mcstructure: { command: 'node', args: [root + '/mcp/server.js'] } } }, null, 2);
  refreshFiles();
  S.modelName = st.current;
  // if session is empty, show the first reference file
  const cur = st.models.find((m) => m.name === st.current);
  if (cur && cur.blocks === 0) {
    const files = await api('/api/files');
    if (files.length) { const r = await post('/api/open', { path: files[files.length - 1].path }); S.modelName = r.name; await refreshState(); }
  }
  await loadModel(S.modelName, { reframe: true });
  connectEvents();
})();
window.__viewer = { camera, controls, frame, S, rebuild, loadModel, editor };
