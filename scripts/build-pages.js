// Builds the hosted studio for GitHub Pages into dist/.
// The page is static: it loads three.js from a CDN and talks to the MCStructure server running on the
// visitor's own computer (http://127.0.0.1:3517). No textures or models are part of the site.
//   node scripts/build-pages.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'dist');
const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
const THREE = lock.packages['node_modules/three'].version;
const CDN = `https://cdn.jsdelivr.net/npm/three@${THREE}`;

fs.rmSync(OUT, { recursive: true, force: true });
fs.cpSync(path.join(ROOT, 'web'), OUT, { recursive: true });
fs.cpSync(path.join(ROOT, 'core'), path.join(OUT, 'core'), {
  recursive: true,
  filter: (src) => !src.endsWith('.dat'), // world export template is server-only
});

let html = fs.readFileSync(path.join(OUT, 'index.html'), 'utf8');
const importmap = `{ "imports": { "three": "${CDN}/build/three.module.js", "three/addons/": "${CDN}/examples/jsm/" } }`;
html = html
  .replace(/<script type="importmap">[\s\S]*?<\/script>/, `<script type="importmap">\n${importmap}\n</script>`)
  .replace('<meta charset="utf-8">', `<meta charset="utf-8">
<meta name="mcb-mode" content="hosted">
<meta name="description" content="Build Minecraft Bedrock structures by chatting with AI. Connect Claude, Antigravity, Cursor or any MCP app and watch every build live in 3D.">`);
if (!html.includes('mcb-mode') || !html.includes(CDN)) throw new Error('index.html rewrite failed');
fs.writeFileSync(path.join(OUT, 'index.html'), html);
fs.writeFileSync(path.join(OUT, '.nojekyll'), '');
console.log(`dist/ ready (three ${THREE} from jsDelivr)`);
