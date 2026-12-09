// City/ruin tools test: apartment + ruin in a model, roads/vehicles/street placement in a world, then the checker.
import fs from 'node:fs';
import { setBlockData } from '../core/blocks.js';
import { Session } from '../core/dsl.js';
import { lint } from '../core/lint.js';
setBlockData(JSON.parse(fs.readFileSync('core/data/blocks.json', 'utf8')));
const s = new Session();
s.templateStore = { list: () => fs.readdirSync('templates').filter((f) => f.endsWith('.mcb')).map((f) => f.slice(0, -4)), get: (n) => (fs.existsSync(`templates/${n}.mcb`) ? fs.readFileSync(`templates/${n}.mcb`, 'utf8') : null), save() {} };
let r = s.run('new aptest\napartment 0 0 0 14 10 5 style=concrete face=s\nruin 0 0 0 13 21 9 pct=25');
console.log(r.summary, r.errors.join('|') || 'ok');
console.log(lint(s.current).text.split('\n').slice(0, 4).join('\n'));
r = s.run(`new shop\napartment 0 0 0 9 9 2 style=brick face=s
world ct size=200 seed=5 preset=plains
road 10,100 190,100 w=7 lamps=14 decay=30
road 100,10 100,190 w=5 lamps=14
street 20,100 90,100 shop side=both
apartment 120 top(120,70)+1 60 14 12 6 style=terracotta face=s
tpl car_wreck 60 top(60,99)+1 98 facing=e
tpl car 70 top(70,103)+1 102 facing=w
tpl bus 130 top(130,101)+1 100 facing=w`);
console.log(r.summary, r.errors.join('|') || 'ok');
console.log(lint(s.current).text.split('\n').slice(0, 6).join('\n'));
