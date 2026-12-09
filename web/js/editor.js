// In-viewer editor. Every edit is sent to the shared session as an mcb command, so Claude (MCP)
// sees the same model, and the generated commands double as precise instructions.
const $ = (s) => document.querySelector(s);
const TOOLS = {
  view: { key: 'Q', label: 'Orbit', tip: 'Orbit the camera. Drag to rotate, right-drag to pan, scroll to zoom.' },
  inspect: { key: 'V', label: 'Inspect', tip: 'Click a block to see and edit its states.' },
  place: { key: 'B', label: 'Place', tip: 'Click a face to place the brush block. Right-click deletes.' },
  erase: { key: 'D', label: 'Delete', tip: 'Click a block to delete it.' },
  pick: { key: 'I', label: 'Pick', tip: 'Click a block to copy it, with its states, into the brush.' },
  box: { key: 'F', label: 'Box', tip: 'Click two corners to fill, hollow, wall or delete a box.' },
  replace: { key: 'R', label: 'Replace', tip: 'Click a block to replace every block of that type with the brush.' },
  tpl: { key: 'T', label: 'Template', tip: 'Click a face to place the selected template.' },
  note: { key: 'N', label: 'Note', tip: 'Click a block (Shift+click a second corner for a region) and write an instruction for the AI.' },
};
const ICONS = {
  view: '<circle cx="12" cy="12" r="8.5"/><ellipse cx="12" cy="12" rx="8.5" ry="3.2"/>',
  inspect: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
  place: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M12 8.5v7M8.5 12h7"/>',
  erase: '<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5"/>',
  pick: '<path d="m14.5 4.5 5 5-2.2 2.2-5-5z"/><path d="M12.8 6.2 5 14v5h5l7.8-7.8"/>',
  box: '<path d="M12 3.5 4 7.7v8.6l8 4.2 8-4.2V7.7z"/><path d="M4 7.7 12 12l8-4.3M12 12v8.5"/>',
  replace: '<path d="M4 9h13l-3.5-3.5"/><path d="M20 15H7l3.5 3.5"/>',
  tpl: '<path d="m12 3.5 8.5 4.5-8.5 4.5L3.5 8z"/><path d="m3.5 12.5 8.5 4.5 8.5-4.5"/>',
  note: '<path d="M5 4h14v11l-5 5H5z"/><path d="M14 20v-5h5"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
};
const H4 = ['south', 'west', 'north', 'east'];

export class Editor {
  constructor(ctx) {
    Object.assign(this, ctx);
    this.tool = 'view';
    this.brush = { name: 'oak_planks', states: {} };
    this.info = null; // brush block info {states:{k:{t,values}}}
    this.boxA = null;
    this.noteTarget = null;
    this.notes = [];
    this.cmdLog = [];
    this.selected = null;
    const { THREE } = ctx;
    const mk = (color, opacity) => new THREE.Mesh(new THREE.BoxGeometry(1.01, 1.01, 1.01), new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false }));
    this.ghost = mk(0x16a34a, 0.3); this.ghost.visible = false; this.ghost.renderOrder = 5;
    this.boxGhost = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), new THREE.LineBasicMaterial({ color: 0xd97706 }));
    this.boxGhost.visible = false;
    ctx.scene.add(this.ghost, this.boxGhost);
    this.buildUI();
    this.bindPointer();
  }

  /** server data (block names, templates, brush info); called once the server is reachable */
  loadRemote() {
    this.loadBlockList();
    this.setBrush(this.brush.name, this.brush.states);
    this.api('/api/templates').then((list) => {
      $('#tplSelect').innerHTML = list.map((t) => `<option value="${t.name}" title="${this.esc(t.desc)}">${t.name}</option>`).join('');
      this.tplList = list; this.showTplDesc();
    }).catch(() => {});
  }

  // ------------------------------------------------------------ UI
  buildUI() {
    const bar = $('#toolbar');
    bar.innerHTML = Object.entries(TOOLS).map(([id, t]) => `<button data-tool="${id}" data-tip="${t.label}  ${t.key}" aria-label="${t.label}"><svg viewBox="0 0 24 24">${ICONS[id]}</svg></button>`).join('') +
      `<div class="sep"></div><button id="edUndo" data-tip="Undo  Ctrl+Z" aria-label="Undo"><svg viewBox="0 0 24 24">${ICONS.undo}</svg></button>`;
    bar.addEventListener('click', (e) => { const b = e.target.closest('[data-tool]'); if (b) this.setTool(b.dataset.tool); });
    $('#edUndo').addEventListener('click', () => this.send('undo', 'undo'));
    document.addEventListener('keydown', (e) => {
      if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); this.send('undo', 'undo'); return; }
      if (e.key === 'Escape') { this.boxA = null; this.boxGhost.visible = false; this.setTool('view'); return; }
      const t = Object.entries(TOOLS).find(([, v]) => v.key.toLowerCase() === e.key.toLowerCase());
      if (t && !e.ctrlKey && !e.metaKey && !e.altKey) this.setTool(t[0]);
    });
    $('#brushName').addEventListener('change', () => this.setBrush($('#brushName').value.trim(), {}));
    $('#brushStates').addEventListener('change', (e) => {
      const k = e.target.dataset.state; if (!k) return;
      const st = this.info?.states?.[k]; let v = e.target.value; if (st && st.t !== 's') v = Number(v);
      this.brush.states[k] = v; this.renderBrushSpec();
    });
    $('#autoFace').addEventListener('change', () => this.renderBrushSpec());
    $('#noteAdd').addEventListener('click', () => this.addNote());
    $('#noteCopy').addEventListener('click', () => { navigator.clipboard?.writeText(this.notesAsText()); this.toast('Notes copied. Paste them into your AI chat.'); });
    $('#notesList').addEventListener('click', (e) => {
      const li = e.target.closest('li[data-i]'); if (!li) return; const i = +li.dataset.i;
      if (e.target.matches('.del')) { this.notes.splice(i, 1); this.saveNotes(); }
      else if (e.target.matches('input[type=checkbox]')) { this.notes[i].done = e.target.checked; this.saveNotes(); }
    });
    $('#cmdCopy').addEventListener('click', () => { navigator.clipboard?.writeText(this.cmdLog.join('\n')); this.toast('Commands copied'); });
    $('#selApply').addEventListener('click', () => this.applySelected());
    $('#selBrush').addEventListener('click', () => { if (this.selected?.block) this.setBrush(this.selected.block.name, { ...this.selected.block.states }); });
    $('#selCoords').addEventListener('click', () => { if (this.selected) { navigator.clipboard?.writeText(`${this.selected.x} ${this.selected.y} ${this.selected.z}`); this.toast('Coords copied'); } });
    $('#tplSelect').addEventListener('change', () => this.showTplDesc());
    this.setTool('view');
  }

  showTplDesc() { const t = (this.tplList || []).find((x) => x.name === $('#tplSelect').value); $('#tplDesc').textContent = t ? t.desc : ''; }

  async loadBlockList() {
    try { const names = await this.api('/api/blocklist'); $('#blockNames').innerHTML = names.map((n) => `<option value="${n}">`).join(''); } catch {}
  }

  setTool(t) {
    this.tool = t;
    document.querySelectorAll('#toolbar [data-tool]').forEach((b) => b.classList.toggle('active', b.dataset.tool === t));
    this.ghost.visible = false; if (t !== 'box') { this.boxA = null; this.boxGhost.visible = false; }
    $('#toolHint').textContent = TOOLS[t].tip;
    if (t !== 'view') document.querySelector('.tab[data-tab="editor"]')?.click();
  }

  async setBrush(name, states) {
    this.brush = { name, states: { ...states } };
    $('#brushName').value = name;
    try { this.info = await this.api('/api/blockinfo?name=' + encodeURIComponent(name)); } catch { this.info = null; }
    if (!this.info) { $('#brushStates').innerHTML = `<div class="err small">Unknown block</div>`; this.renderBrushSpec(); return; }
    for (const [k, d] of Object.entries(this.info.defaults || {})) if (!(k in this.brush.states)) this.brush.states[k] = d;
    $('#brushStates').innerHTML = Object.entries(this.info.states).map(([k, st]) => `<label>${k.replace('minecraft:', '')}<select data-state="${k}">${st.values.map((v) => `<option ${v === this.brush.states[k] ? 'selected' : ''}>${v}</option>`).join('')}</select></label>`).join('') || '<span class="muted small">No states</span>';
    this.renderBrushSpec();
    try {
      const f = this.tp.faces(name); const img = await this.tp.loadImage(f.north || f.up);
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; c.getContext('2d').putImageData(img, 0, 0);
      $('#brushSwatch').style.backgroundImage = `url(${c.toDataURL()})`;
    } catch {}
  }

  hasFacing() { const s = this.info?.states || {}; return ['weirdo_direction', 'minecraft:cardinal_direction', 'facing_direction', 'direction', 'torch_facing_direction', 'minecraft:facing_direction'].some((k) => k in s); }

  /** brush as an mcb block spec; only non-default states are written (shorter commands). */
  brushSpec(extra = {}) {
    const parts = [];
    const d = this.info?.defaults || {};
    for (const [k, v] of Object.entries(this.brush.states)) if (d[k] !== v && !(extra.facing && this.isFacingKey(k))) parts.push(`${k.replace('minecraft:', '')}=${v}`);
    for (const [k, v] of Object.entries(extra)) parts.push(`${k}=${v}`);
    return this.brush.name + (parts.length ? `[${parts.join(',')}]` : '');
  }
  isFacingKey(k) { return /weirdo_direction|cardinal_direction|facing_direction|^direction$|torch_facing_direction/.test(k); }
  renderBrushSpec() { $('#brushSpec').textContent = this.brushSpec(); }

  /** facing toward which the camera looks (horizontal) — like a player placing a block */
  lookFacing() {
    const v = new this.THREE.Vector3(); this.controls.object.getWorldDirection(v);
    return Math.abs(v.x) > Math.abs(v.z) ? (v.x > 0 ? 'east' : 'west') : (v.z > 0 ? 'south' : 'north');
  }

  /** template front ("outside", +z when authored) → clicked wall normal, else toward the camera */
  autoTplFacing(h) {
    const n = h.normal || [0, 1, 0];
    if (n[1] === 0) return n[0] > 0 ? 'east' : n[0] < 0 ? 'west' : n[2] > 0 ? 'south' : 'north';
    return { north: 'south', south: 'north', east: 'west', west: 'east' }[this.lookFacing()];
  }

  // ------------------------------------------------------------ pointer
  bindPointer() {
    const el = this.renderer.domElement;
    let down = null;
    el.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, b: e.button }; });
    el.addEventListener('pointerup', (e) => {
      if (!down) return; const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5; const btn = down.b; down = null;
      if (moved || this.tool === 'view' || e.shiftKey && this.tool !== 'note' && this.tool !== 'box') return;
      const h = this.pick(e); if (!h) return;
      this.click(h, btn, e);
    });
    el.addEventListener('contextmenu', (e) => { if (this.tool !== 'view') e.preventDefault(); });
  }

  target(h) { return h.ground || !h.block ? [h.x, h.y + 1, h.z] : [h.x + h.normal[0], h.y + h.normal[1], h.z + h.normal[2]]; }

  click(h, btn, e) {
    const at = `${h.x},${h.y},${h.z}`;
    switch (this.tool) {
      case 'inspect': this.select(h); break;
      case 'place': {
        if (btn === 2) { if (h.block) this.send(`clear ${h.x} ${h.y} ${h.z} ${h.x} ${h.y} ${h.z}`, `delete ${h.block.name} @${at}`); break; }
        const [x, y, z] = this.target(h);
        const extra = $('#autoFace').checked && this.hasFacing() ? { facing: this.lookFacing() } : {};
        this.send(`set ${this.brushSpec(extra)} ${x},${y},${z}`, `place ${this.brush.name} @${x},${y},${z}`);
        break;
      }
      case 'erase': if (h.block) this.send(`clear ${h.x} ${h.y} ${h.z} ${h.x} ${h.y} ${h.z}`, `delete ${h.block.name} @${at}`); break;
      case 'pick': if (h.block) { this.setBrush(h.block.name, { ...h.block.states }); this.toast(`brush: ${h.block.name}`); this.setTool('place'); } break;
      case 'replace': if (h.block) this.send(`replace ${h.block.name} ${this.brushSpec()}`, `replace all ${h.block.name} → ${this.brush.name}`); break;
      case 'tpl': {
        const name = $('#tplSelect').value;
        // windows/doors are authored inside the wall plane: use the clicked wall block itself
        const inWall = /window|door/.test(name) && h.block && h.normal[1] === 0;
        const [x, y, z] = inWall ? [h.x, h.y, h.z] : this.target(h);
        const facing = $('#tplFacing').value === 'auto' ? this.autoTplFacing(h) : $('#tplFacing').value;
        const params = $('#tplParams').value.trim();
        this.send(`tpl ${name} ${x} ${y} ${z} facing=${facing}${params ? ' ' + params : ''}`, `template ${name} @${x},${y},${z} facing ${facing}`);
        break;
      }
      case 'box': {
        const mode = $('#boxMode').value;
        const p = mode === 'clear' || mode === 'replace' ? [h.x, h.y, h.z] : this.target(h);
        if (!this.boxA) { this.boxA = p; this.toast('Corner 1 set. Click corner 2, or press Esc to cancel.'); break; }
        const [a, b] = [this.boxA, p]; this.boxA = null; this.boxGhost.visible = false;
        const coords = `${a.join(' ')} ${b.join(' ')}`;
        if (mode === 'clear') this.send(`clear ${coords}`, `delete box ${coords}`);
        else if (mode === 'walls') this.send(`walls ${coords} ${this.brushSpec()}`, `walls ${coords}`);
        else if (mode === 'hollow') this.send(`fill ${coords} ${this.brushSpec()} hollow`, `hollow box ${coords}`);
        else this.send(`fill ${coords} ${this.brushSpec()}`, `fill ${coords}`);
        break;
      }
      case 'note': {
        if (e.shiftKey && this.noteTarget?.at) { this.noteTarget = { region: [...this.noteTarget.at, h.x, h.y, h.z] }; }
        else this.noteTarget = { at: [h.x, h.y, h.z], block: h.block?.name };
        $('#noteWhere').textContent = this.noteTarget.region ? `region ${this.noteTarget.region.join(' ')}` : `@ ${this.noteTarget.at.join(', ')}${this.noteTarget.block ? ' (' + this.noteTarget.block + ')' : ''}`;
        $('#noteText').focus();
        break;
      }
    }
  }

  /** returns true if the editor took over the hover display */
  onHover(h) {
    if (this.tool === 'view' || this.tool === 'inspect' || !h) { this.ghost.visible = false; if (this.tool !== 'box') this.boxGhost.visible = false; return false; }
    const g = this.ghost;
    let p, color = 0x16a34a, label = '';
    if (this.tool === 'place' || this.tool === 'tpl') { p = this.target(h); label = `${this.tool === 'tpl' ? $('#tplSelect').value : this.brushSpec()} → ${p.join(', ')}`; }
    else if (this.tool === 'box') {
      const mode = $('#boxMode').value; p = mode === 'clear' ? [h.x, h.y, h.z] : this.target(h);
      if (this.boxA) {
        const lo = [0, 1, 2].map((i) => Math.min(this.boxA[i], p[i])), hi = [0, 1, 2].map((i) => Math.max(this.boxA[i], p[i]));
        const w = this.worldOf((lo[0] + hi[0] + 1) / 2, (lo[1] + hi[1] + 1) / 2, (lo[2] + hi[2] + 1) / 2);
        this.boxGhost.position.set(...w); this.boxGhost.scale.set(hi[0] - lo[0] + 1.02, hi[1] - lo[1] + 1.02, hi[2] - lo[2] + 1.02); this.boxGhost.visible = true;
        label = `box ${lo.join(' ')} → ${hi.join(' ')} (${(hi[0] - lo[0] + 1) * (hi[1] - lo[1] + 1) * (hi[2] - lo[2] + 1)} blocks)`;
      } else label = `corner 1: ${p.join(', ')}`;
      color = mode === 'clear' ? 0xdc2626 : 0xd97706;
    } else { if (!h.block) { g.visible = false; return true; } p = [h.x, h.y, h.z]; color = this.tool === 'erase' ? 0xdc2626 : this.tool === 'note' ? 0x7c3aed : 0x2563eb; label = `${h.block.name} @ ${p.join(', ')}`; }
    g.material.color.setHex(color); g.position.set(...this.worldOf(p[0] + 0.5, p[1] + 0.5, p[2] + 0.5)); g.visible = true;
    $('#hover').innerHTML = `<span class="muted">${TOOLS[this.tool].label}</span> ${this.esc(label)}`;
    return true;
  }

  // ------------------------------------------------------------ inspect
  async select(h) {
    this.selected = h;
    const box = $('#selInfo');
    if (!h.block) { box.innerHTML = `<span class="muted">Empty at ${h.x}, ${h.y}, ${h.z}</span>`; return; }
    let info = null; try { info = await this.api('/api/blockinfo?name=' + encodeURIComponent(h.block.name)); } catch {}
    const st = info?.states || {};
    box.innerHTML = `<div><b>${this.esc(h.block.name)}</b> <span class="muted">@ ${h.x}, ${h.y}, ${h.z}</span></div>` +
      (Object.keys(st).length ? Object.entries(st).map(([k, s]) => `<label>${k.replace('minecraft:', '')}<select data-sel="${k}" data-t="${s.t}">${s.values.map((v) => `<option ${v === h.block.states[k] ? 'selected' : ''}>${v}</option>`).join('')}</select></label>`).join('') : '<span class="muted small">no states</span>');
    $('#selActions').classList.remove('hidden');
  }
  applySelected() {
    const h = this.selected; if (!h?.block) return;
    const parts = [];
    document.querySelectorAll('#selInfo [data-sel]').forEach((s) => parts.push(`${s.dataset.sel.replace('minecraft:', '')}=${s.value}`));
    this.send(`set ${h.block.name}${parts.length ? '[' + parts.join(',') + ']' : ''} ${h.x},${h.y},${h.z}`, `edit ${h.block.name} @${h.x},${h.y},${h.z}`);
  }

  // ------------------------------------------------------------ notes
  async loadNotes(model) {
    this.model = model;
    try { this.notes = await this.api('/api/notes?model=' + encodeURIComponent(model)); } catch { this.notes = []; }
    this.renderNotes();
  }
  addNote() {
    const text = $('#noteText').value.trim(); if (!text) return;
    this.notes.push({ ...(this.noteTarget || {}), text, done: false, time: Date.now() });
    $('#noteText').value = ''; this.noteTarget = null; $('#noteWhere').textContent = 'General note (or pick a block with the Note tool)';
    this.saveNotes();
  }
  saveNotes() { this.post('/api/notes', { model: this.model, notes: this.notes }); this.renderNotes(); }
  renderNotes() {
    $('#notesList').innerHTML = this.notes.map((n, i) => `<li data-i="${i}" class="${n.done ? 'done' : ''}"><input type="checkbox" ${n.done ? 'checked' : ''} title="done"><div><span class="muted small">${n.region ? 'region ' + n.region.join(' ') : n.at ? '@ ' + n.at.join(', ') + (n.block ? ' · ' + n.block : '') : 'general'}</span><br>${this.esc(n.text)}</div><button class="del mini" title="Remove">&times;</button></li>`).join('') || '<li class="muted small">No notes yet. Pick a block with the Note tool (N) and write what the AI should change.</li>';
  }
  notesAsText() {
    const open = this.notes.filter((n) => !n.done);
    return `In model "${this.model}" please:\n` + open.map((n, i) => `${i + 1}. ${n.region ? `[region ${n.region.join(' ')}] ` : n.at ? `[at ${n.at.join(',')}${n.block ? ' ' + n.block : ''}] ` : ''}${n.text}`).join('\n') + '\n(Claude can also read these with the MCP: view mode=notes)';
  }

  // ------------------------------------------------------------ commands
  async send(script, label) {
    try {
      const r = await this.post('/api/build', { script: `use ${this.S.modelName}\n${script}` });
      this.cmdLog.push(script); if (this.cmdLog.length > 200) this.cmdLog.shift();
      $('#cmdLog').textContent = this.cmdLog.slice(-30).join('\n');
      $('#cmdLog').scrollTop = 1e9;
      if (r.errors?.length) this.toast(r.errors[0], true); else if (label) this.toast(label);
    } catch (e) { this.toast(e.message, true); }
  }

  toast(msg, err = false) {
    const t = $('#toast'); t.textContent = msg; t.className = 'toast show' + (err ? ' err' : '');
    clearTimeout(this._tt); this._tt = setTimeout(() => (t.className = 'toast'), 2200);
  }
}
