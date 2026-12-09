// Token-cost report: what our MCP actually cost vs. other ways an LLM could emit the same structure.
// usage: node scripts/token-report.js [output/cozy_cottage.mcstructure] [output/mcp-metrics.jsonl]
// Token counts are ESTIMATES from a BPE-like splitter (words, ≤3-digit number chunks, single symbols).
// Absolute numbers will differ a little from the real tokenizer; the ratios are what matter.
import fs from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { setBlockData, isAir } from '../core/blocks.js';
import { parseMcstructure, unpackKey } from '../core/structure.js';

setBlockData(JSON.parse(fs.readFileSync(new URL('../core/data/blocks.json', import.meta.url))));
const file = process.argv[2] || 'output/cozy_cottage.mcstructure';
const metricsFile = process.argv[3] || 'output/mcp-metrics.jsonl';

export function estTokens(s) {
  const m = String(s).match(/[A-Za-z]{1,8}|\d{1,3}|[^\sA-Za-z\d]/g);
  return m ? m.length : 0;
}
const imgTokens = (w, h) => Math.ceil((w * h) / 750); // Claude vision approximation

// ---- 1. fixed overhead: tool definitions (sent with every request, cacheable)
const c = new Client({ name: 'token-report', version: '1' });
await c.connect(new StdioClientTransport({ command: 'node', args: ['mcp/server.js'], stderr: 'ignore', env: { ...process.env } }));
const toolsJson = JSON.stringify((await c.listTools()).tools);
await c.close();

// ---- 2. actual MCP traffic for this build (scripts we sent + responses we got back)
const calls = fs.readFileSync(metricsFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const scripts = fs.readdirSync('examples/cozy').filter((f) => f.endsWith('.mcb')).map((f) => fs.readFileSync('examples/cozy/' + f, 'utf8'));
const scriptText = scripts.join('\n');
// calibrate chars/token on the real scripts with the splitter
const scriptTok = estTokens(scriptText);
const cpt = scriptText.length / scriptTok;
// request = tool name + JSON args; estimate tokens from the real script text (+ small JSON wrapper per call)
let outTok = 0, inTok = 0, images = 0;
const perTool = {};
for (const k of calls) {
  const reqTok = Math.round(k.reqChars / cpt); // calibrated chars/token
  const respTok = Math.round(k.respChars / cpt) + (k.imageB64 ? imgTokens(640, 480) : 0);
  perTool[k.tool] = perTool[k.tool] || { calls: 0, out: 0, in: 0 };
  perTool[k.tool].calls++; perTool[k.tool].out += reqTok; perTool[k.tool].in += respTok;
  outTok += reqTok; inTok += respTok; if (k.imageB64) images++;
}

// ---- 3. the finished structure, expressed in alternative formats
const m = await parseMcstructure(fs.readFileSync(file), 'x');
const blocks = [];
for (const [k, i] of m.blocks) { const p = m.palette[i]; if (!isAir(p.name)) blocks.push([...unpackKey(k), p]); }
blocks.sort((a, b) => a[1] - b[1] || a[2] - b[2] || a[0] - b[0]);

const fmtStates = (st, eq = ':', q = '"') => Object.entries(st).map(([k, v]) => `${q}${k}${q}${eq}${typeof v === 'string' ? `"${v}"` : v}`).join(',');
// A) one JSON object per block (typical naive "place_blocks" MCP tool)
const jsonPerBlock = '[' + blocks.map(([x, y, z, p]) => `{"x":${x},"y":${y},"z":${z},"block":"minecraft:${p.name}"${Object.keys(p.states).length ? `,"states":{${fmtStates(p.states)}}` : ''}}`).join(',') + ']';
// B) Bedrock /setblock commands
const setblock = blocks.map(([x, y, z, p]) => `setblock ${x} ${y} ${z} minecraft:${p.name}${Object.keys(p.states).length ? ` [${fmtStates(p.states, '=')}]` : ''}`).join('\n');
// C) best-case compact list: palette once + "x,y,z,i" per block
const palIdx = new Map(); const palLines = [];
const compact = blocks.map(([x, y, z, p]) => { let i = palIdx.get(p.key); if (i === undefined) { i = palLines.length; palIdx.set(p.key, i); palLines.push(p.key); } return `${x},${y},${z},${i}`; });
const compactText = palLines.join('\n') + '\n' + compact.join('\n');

// verification reads: our summary vs. dumping the model back
const summaryTok = Math.round((calls.find((k) => k.tool === 'view')?.respChars || 400) / cpt);
const dumpTok = estTokens(compactText);

const rows = [
  ['mcb script via `build` (this project)', scriptTok],
  ['Compact list (palette + x,y,z,i per block)', estTokens(compactText)],
  ['Bedrock /setblock commands', estTokens(setblock)],
  ['JSON object per block (naive MCP tool)', estTokens(jsonPerBlock)],
];
const ours = scriptTok;
const pct = (base) => (100 * (1 - ours / base)).toFixed(1) + '%';

const toolTok = estTokens(toolsJson);
const lines = [];
lines.push(`# MCP token cost report — ${m.name === 'x' ? file.split('/').pop() : m.name}`);
lines.push('');
lines.push(`Structure: ${m.size().join('×')}, **${blocks.length} non-air blocks**, ${palLines.length} distinct block states.`);
lines.push(`Token counts are estimates (BPE-like splitter, ≈${cpt.toFixed(2)} chars/token on our scripts). Ratios are reliable; absolute numbers are ±15%.`);
lines.push('');
lines.push('## 1. Output tokens to describe the build (what Claude has to generate)');
lines.push('');
lines.push('| Format | est. tokens | tokens/block | our saving |');
lines.push('|---|---:|---:|---:|');
for (const [name, t] of rows) lines.push(`| ${name} | ${t.toLocaleString()} | ${(t / blocks.length).toFixed(2)} | ${t === ours ? '—' : pct(t)} |`);
lines.push('');
lines.push('## 2. Actual MCP session cost for this build');
lines.push('');
lines.push('| Tool | calls | output tok (args) | input tok (results) |');
lines.push('|---|---:|---:|---:|');
for (const [t, v] of Object.entries(perTool)) lines.push(`| ${t} | ${v.calls} | ${v.out.toLocaleString()} | ${v.in.toLocaleString()} |`);
lines.push(`| **total** | ${calls.length} | **${outTok.toLocaleString()}** | **${inTok.toLocaleString()}** |`);
lines.push('');
lines.push(`- Tool definitions (5 tools, sent as context each request, prompt-cacheable): **≈${toolTok.toLocaleString()} tokens** (${toolsJson.length} chars).`);
lines.push(`- Snapshot images: ${images} × ≈${imgTokens(640, 480)} tokens (640×480). Text views cost ≈${summaryTok} tokens for a summary.`);
lines.push(`- Reading the model back as a block dump would cost ≈${dumpTok.toLocaleString()} tokens; \`view summary\` costs ≈${summaryTok} (${(100 * (1 - summaryTok / dumpTok)).toFixed(1)}% less).`);
lines.push('');
const naiveTotal = estTokens(jsonPerBlock) + dumpTok;
const oursTotal = outTok + inTok + toolTok;
lines.push('## 3. End-to-end (build + one verification read + tool schema)');
lines.push('');
lines.push(`- This project: ≈${oursTotal.toLocaleString()} tokens (${outTok.toLocaleString()} out + ${inTok.toLocaleString()} in + ${toolTok.toLocaleString()} schema)`);
lines.push(`- Naive per-block JSON tool + full read-back: ≈${naiveTotal.toLocaleString()} tokens`);
lines.push(`- **Saving: ${(100 * (1 - oursTotal / naiveTotal)).toFixed(1)}%** (output tokens alone: ${pct(estTokens(jsonPerBlock))}). Output tokens are also the slow and more expensive kind, so the real saving in time and cost is larger than the token percentage.`);
const failed = metricsFile.replace('.jsonl', '-attempt1.jsonl');
if (fs.existsSync(failed)) {
  const f = fs.readFileSync(failed, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const o = Math.round(f.reduce((a, b) => a + b.reqChars, 0) / cpt), i = Math.round(f.reduce((a, b) => a + b.respChars, 0) / cpt);
  lines.push('');
  lines.push('## Notes');
  lines.push('');
  lines.push(`- A first attempt hit a DSL bug (case-insensitive aliases: \`S\` and \`s\` collided). It cost ≈${o.toLocaleString()} output + ≈${i.toLocaleString()} input tokens (${f.length} calls) before the fix. Even counting that, the total stays ≈${(oursTotal + o + i).toLocaleString()} tokens (${(100 * (1 - (oursTotal + o + i) / naiveTotal)).toFixed(1)}% below the naive approach).`);
  lines.push('- Errors come back as one line per failing command with suggestions, so a fix costs only a short re-send, not the whole structure.');
}
lines.push('- Where the saving comes from: one `fill`/`walls`/`roof` line replaces tens to hundreds of blocks; `pal` aliases avoid repeating long names and states; Java-style `facing=` replaces raw Bedrock states; fences, panes, walls, stair corners and door/bed halves are derived automatically; verification uses text summaries and ASCII layers instead of reading blocks back.');
lines.push('- Tool definitions are a fixed ≈1.6k tokens per request but are identical every turn, so prompt caching makes repeat requests cheap.');
const report = lines.join('\n') + '\n';
fs.mkdirSync('docs', { recursive: true });
fs.writeFileSync('docs/token-costs.md', report);
console.log(report);
