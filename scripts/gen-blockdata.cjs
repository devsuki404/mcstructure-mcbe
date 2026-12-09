// Generates core/data/blocks.json from minecraft-data (bedrock). Run: node scripts/gen-blockdata.cjs [version]
const fs = require('fs'), path = require('path');
const ver = process.argv[2] || '1.26.60';
const D = path.join(__dirname, '..', 'node_modules/minecraft-data/minecraft-data/data/bedrock', ver);
const bs = JSON.parse(fs.readFileSync(path.join(D, 'blockStates.json')));
const bl = JSON.parse(fs.readFileSync(path.join(D, 'blocks.json')));
const T = { byte: 'b', int: 'i', string: 's' };
const out = { _version: bs[0].version, _mcdata: ver, blocks: {} };
for (const b of bl) {
  const def = bs[b.defaultState];
  if (!def || def.name !== b.name) { console.warn('default mismatch', b.name); }
  const states = {};
  for (let id = b.minStateId; id <= b.maxStateId; id++) {
    const s = bs[id]; if (!s || s.name !== b.name) continue;
    for (const [k, v] of Object.entries(s.states)) {
      const e = states[k] || (states[k] = { t: T[v.type] || v.type, v: [] });
      if (!e.v.includes(v.value)) e.v.push(v.value);
    }
  }
  const entry = {};
  if (Object.keys(states).length) {
    entry.s = {};
    for (const [k, e] of Object.entries(states)) {
      const d = def ? def.states[k].value : e.v[0];
      e.v.sort((a, b) => (a === d ? -1 : b === d ? 1 : 0)); // default first
      entry.s[k] = e.t + ':' + e.v.join('|');
    }
  }
  if (b.transparent) entry.tr = 1;
  if (b.emitLight) entry.l = b.emitLight;
  out.blocks[b.name] = entry;
}
fs.writeFileSync(path.join(__dirname, '..', 'core/data/blocks.json'), JSON.stringify(out));
console.log('blocks', Object.keys(out.blocks).length, 'version', out._version);
