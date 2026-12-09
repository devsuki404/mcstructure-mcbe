// Call one MCP tool over real stdio JSON-RPC and log request/response sizes.
// usage: node scripts/mcp-call.js <tool> '<json args>'      (args.script may be "@path/to/file.mcb")
// Metrics are appended to output/mcp-metrics.jsonl (one line per call).
import fs from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const [tool, rawArgs = '{}'] = process.argv.slice(2);
const args = JSON.parse(rawArgs);
for (const [k, v] of Object.entries(args)) if (typeof v === 'string' && v.startsWith('@')) args[k] = fs.readFileSync(v.slice(1), 'utf8');

const c = new Client({ name: 'mcp-call', version: '1' });
await c.connect(new StdioClientTransport({ command: 'node', args: ['mcp/server.js'], stderr: 'ignore', env: { ...process.env } }));
const r = await c.callTool({ name: tool, arguments: args });
let respChars = 0, imageB64 = 0;
for (const x of r.content) {
  if (x.type === 'text') { respChars += x.text.length; console.log(x.text); }
  else { imageB64 += x.data.length; console.log(`<image ${x.mimeType}, ${x.data.length} b64 chars>`); fs.mkdirSync('output', { recursive: true }); fs.writeFileSync(`output/snapshot-${Date.now()}.jpg`, Buffer.from(x.data, 'base64')); }
}
fs.mkdirSync('output', { recursive: true });
fs.appendFileSync('output/mcp-metrics.jsonl', JSON.stringify({ t: Date.now(), tool, reqChars: JSON.stringify(args).length, respChars, imageB64 }) + '\n');
await c.close();
