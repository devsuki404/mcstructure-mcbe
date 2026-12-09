// Quick self test: parse samples, run a DSL build, round-trip save/load.
import fs from 'node:fs';
import { setBlockData } from '../core/blocks.js';
import { parseMcstructure, serializeMcstructure } from '../core/structure.js';
import { Session } from '../core/dsl.js';
import { summary, slice } from '../core/views.js';
setBlockData(JSON.parse(fs.readFileSync(new URL('../core/data/blocks.json', import.meta.url))));
const SAMPLES = ['examples/cozy/cozy_cottage.mcstructure', 'examples/styled/styled_house_medieval.mcstructure'];
for (const f of SAMPLES) {
  const m = await parseMcstructure(fs.readFileSync(f), f);
  console.log(summary(m, 8));
  const bytes = serializeMcstructure(m);
  const m2 = await parseMcstructure(bytes, 'rt');
  console.log(' roundtrip', m2.size().join('x'), m2.nonAirCount() === m.nonAirCount() ? 'OK' : 'MISMATCH', 'bes', m2.blockEntities.size);
}
const s = new Session();
const r = s.run(`new test_hut
pal p=oak_planks l=oak_log c=cobblestone g=glass_pane s=oak_stairs f=oak_fence
var w=6 d=5
fill 0 0 0 w 0 d c
walls 0 1 0 w 3 d p
set l 0,1,0 w,1,0 0,1,d w,1,d
for y 2 3
set l 0,y,0 w,y,0 0,y,d w,y,d
end
set wooden_door[facing=south] 3,1,d
set g 0,2,2 w,2,2
roof 0 0 w d 4 s over=1 gable=p
line 0 1 -2 w 1 -2 f
set torch[facing=south] 3,3,d+1
set bogus_block 1,1,1
`);
console.log(r);
console.log(summary(s.current));
console.log(slice(s.current, 'y', 1));
console.log(slice(s.current, 'z', 3));
fs.mkdirSync('output', { recursive: true });
fs.writeFileSync('output/test_hut.mcstructure', serializeMcstructure(s.current));
const back = await parseMcstructure(fs.readFileSync('output/test_hut.mcstructure'), 'x');
console.log('hut roundtrip', back.size().join('x'), back.nonAirCount());
