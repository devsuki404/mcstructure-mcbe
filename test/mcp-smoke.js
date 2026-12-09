// Spawns the MCP server over stdio and exercises the tools.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
const t = new StdioClientTransport({ command: 'node', args: ['mcp/server.js'], env: { ...process.env } });
const c = new Client({ name: 'smoke', version: '1' });
await c.connect(t);
const tools = await c.listTools();
console.log('tools:', tools.tools.map((x) => x.name).join(', '), '| schema chars:', JSON.stringify(tools).length);
const call = async (name, args) => { const r = await c.callTool({ name, arguments: args }); for (const x of r.content) console.log(`[${name}]`, x.type === 'text' ? x.text : `<image ${x.mimeType} ${x.data.length}b64>`); };
await call('build', { script: `new cottage
pal c=cobblestone p=spruce_planks l=stripped_spruce_log[axis=y] g=glass_pane s=spruce_stairs w=white_wool
fill 0 0 0 8 0 6 c
walls 0 1 0 8 4 6 p
set l 0,1,0 8,1,0 0,1,6 8,1,6
for y 2 4
set l 0,y,0 8,y,0 0,y,6 8,y,6
end
set g 2,2,0 6,2,0 2,3,0 6,3,0 2,2,6 6,2,6
set spruce_door[facing=north] 4,1,0
roof 0 0 8 6 5 s over=1 gable=p
fill 1 1 1 7 3 5 air
set lantern[hanging=true] 4,4,3
fill 1 0 7 7 0 9 grass_path
set oak_fence 0,1,8 0,1,9 8,1,8 8,1,9` });
await call('view', { mode: 'summary' });
await call('view', { mode: 'layer', level: 1 });
await call('blocks', { query: 'spruce_trapdoor' });
await call('blocks', { query: 'cherry' });
await call('file', { action: 'save' });
await call('snapshot', { angle: 'iso', size: 384 });
await c.close();
