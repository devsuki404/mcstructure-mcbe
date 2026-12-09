// Downloads the block textures the viewer needs from Mojang's official vanilla resource pack
// (github.com/Mojang/bedrock-samples) into ./resource_pack. The textures are Mojang's and are not part of
// this repository. Needs git. Runs automatically after `npm install`.
//
//   node scripts/setup-textures.js            install if missing
//   node scripts/setup-textures.js --force    download again (e.g. after a Minecraft update)
//   node scripts/setup-textures.js --out DIR  install somewhere else
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const outIdx = args.indexOf('--out');
const OUT = outIdx >= 0 ? path.resolve(args[outIdx + 1]) : path.join(ROOT, 'resource_pack');
const FORCE = args.includes('--force');
const REPO = 'https://github.com/Mojang/bedrock-samples.git';
const PARTS = ['blocks', 'colormap', 'environment', 'items', 'misc', 'particle'].map((d) => `resource_pack/textures/${d}`);

const log = (m) => console.log(`[textures] ${m}`);
const fail = (m) => {
  console.log(`[textures] ${m}`);
  console.log('[textures] The viewer needs these textures. Fix the problem above and run: npm run setup');
  process.exit(0); // never break `npm install`
};

if (!FORCE && fs.existsSync(path.join(OUT, 'blocks.json')) && fs.existsSync(path.join(OUT, 'textures', 'blocks'))) {
  log(`already installed in ${path.relative(ROOT, OUT) || OUT}`);
  process.exit(0);
}
if (spawnSync('git', ['--version'], { stdio: 'ignore' }).status !== 0) fail('git was not found. Install git from https://git-scm.com');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcb-rp-'));
const git = (...a) => spawnSync('git', a, { stdio: ['ignore', 'ignore', 'inherit'] }).status === 0;
try {
  log('downloading the vanilla resource pack from Mojang/bedrock-samples (about 25 MB)...');
  if (!git('clone', '--depth', '1', '--filter=blob:none', '--sparse', REPO, tmp)) fail('git clone failed (check your internet connection).');
  if (!git('-C', tmp, 'sparse-checkout', 'set', ...PARTS)) fail('git sparse-checkout failed.');
  const src = path.join(tmp, 'resource_pack');
  if (!fs.existsSync(path.join(src, 'blocks.json'))) fail('the download did not contain resource_pack/blocks.json.');
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.cpSync(src, OUT, { recursive: true });
  log(`done: ${path.relative(ROOT, OUT) || OUT}`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
}
