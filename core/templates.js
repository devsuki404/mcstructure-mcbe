// Template (prefab) helpers. A template is an .mcb script with a small header:
//   # tpl window_arched: 2-wide arched window with shutters
//   # params: glass=glass_pane arch=stone_brick_stairs shutter=spruce_trapdoor
//   # origin: lower-left glass block, wall plane z=0, outside = +z (south)
// Body uses $param tokens. Templates are authored facing SOUTH; `tpl … facing=e` rotates them.
import { isAir } from './blocks.js';

export function parseTemplate(text, fallbackName = 'tpl') {
  const head = { name: fallbackName, desc: '', params: {}, origin: '' };
  for (const line of String(text).split(/\r?\n/)) {
    const m = line.match(/^#\s*(tpl|params|origin)\s*:?\s*(.*)$/i);
    if (!m) continue;
    const k = m[1].toLowerCase(), v = m[2].trim();
    if (k === 'tpl') { const mm = v.match(/^([\w-]+)\s*:?\s*(.*)$/); if (mm) { head.name = mm[1]; head.desc = mm[2]; } }
    else if (k === 'params') for (const t of v.split(/\s+/)) { const e = t.indexOf('='); if (e > 0) head.params[t.slice(0, e)] = t.slice(e + 1); }
    else head.origin = v;
  }
  return { ...head, body: text };
}

/** Substitute $param tokens (longest names first). */
export function applyParams(tpl, given = {}) {
  const vals = { ...tpl.params, ...given };
  let out = tpl.body;
  for (const k of Object.keys(vals).sort((a, b) => b.length - a.length)) out = out.split('$' + k).join(vals[k]);
  const missing = out.match(/\$[a-z_]\w*/i);
  if (missing) throw new Error(`template ${tpl.name}: no value for ${missing[0]}`);
  return out;
}

export function listTemplates(store) {
  return store.list().map((name) => {
    const t = parseTemplate(store.get(name), name);
    const ps = Object.entries(t.params).map(([k, v]) => `${k}=${v}`).join(' ');
    return `${t.name}${ps ? ` [${ps}]` : ''} — ${t.desc}${t.origin ? ` (origin: ${t.origin})` : ''}`;
  });
}

const CH = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789@%&*+=?!<>~^';

/** Turn a region into a compact template script (pal + one ASCII layer per y). */
export function regionToMcb(model, p1, p2, name, desc = '') {
  const lo = [0, 1, 2].map((i) => Math.min(p1[i], p2[i])), hi = [0, 1, 2].map((i) => Math.max(p1[i], p2[i]));
  const chars = new Map(); const pal = [];
  const layers = [];
  for (let y = lo[1]; y <= hi[1]; y++) {
    const rows = []; let any = false;
    for (let z = lo[2]; z <= hi[2]; z++) {
      let r = '';
      for (let x = lo[0]; x <= hi[0]; x++) {
        const b = model.get(x, y, z);
        if (!b) { r += '.'; continue; }
        if (isAir(b.name)) { r += '_'; continue; }
        let c = chars.get(b.key);
        if (!c) { c = CH[chars.size]; if (!c) throw new Error('too many block types for one template (max 74)'); chars.set(b.key, c); pal.push(`${c}=${b.key.replace(/ /g, '')}`); }
        r += c; any = true;
      }
      rows.push(r.replace(/\.+$/, '') || '.');
    }
    if (any) layers.push(`layer ${y - lo[1]}\n${rows.join('\n')}\nend`);
  }
  return [`# tpl ${name}: ${desc || 'saved from region'}`, `# origin: min corner of the saved box (authored facing south)`, `pal ${pal.join(' ')}`, ...layers].join('\n') + '\n';
}
