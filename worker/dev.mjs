import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { writeHub } from './hub.mjs';
import { WRANGLER } from './config.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, '..'), dist = path.join(here, 'dist'), vars = path.join(here, '.dev.vars');
const PORT = +process.env.PORT || 8787;
const WATCH = /^(app|ui|core)\/(?:pages\/)?[\w.-]+\.(?:js|css|html|svg|png|webmanifest)$/;

if (!fs.existsSync(vars)) {
  fs.copyFileSync(path.join(here, '.dev.vars.example'), vars);
  console.log('Made worker/.dev.vars. Put your Plaid keys in it, then restart Pepper.');
}
execFileSync(process.execPath, [path.join(here, 'build.mjs')], { stdio: 'inherit' });
execFileSync(process.execPath, [WRANGLER, 'd1', 'migrations', 'apply', 'pepper', '--local'], { cwd: here, stdio: ['ignore', 'ignore', 'inherit'] });
console.log(`Pepper opens at http://127.0.0.1:${PORT}. Your data stays in worker/.wrangler on this computer.`);
const wrangler = spawn(process.execPath, [WRANGLER, 'dev', '--port', String(PORT), '--ip', '127.0.0.1'], { cwd: here, stdio: 'inherit' });
wrangler.on('exit', code => process.exit(code || 0));
['SIGINT', 'SIGTERM'].forEach(s => process.on(s, () => { wrangler.kill(s); }));

const changed = new Set();
let timer = null, busy = false;
const later = () => { clearTimeout(timer); timer = setTimeout(flush, 150); };
async function flush() {
  if (busy) return later();
  busy = true;
  const files = [...changed];
  changed.clear();
  try {
    for (const rel of files) if (!rel.includes('/pages/') && fs.existsSync(path.join(root, rel))) fs.copyFileSync(path.join(root, rel), path.join(dist, rel));
    writeHub(root, dist);
    await new Promise(r => setTimeout(r, 600));
    await fetch(`http://127.0.0.1:${PORT}/__dev/reload`, { method: 'POST', headers: { origin: `http://127.0.0.1:${PORT}` } });
    console.log(`${files.join(', ')} changed; reloading open pages`);
  } catch (e) { console.error(`Reload failed: ${e.message}`); }
  busy = false;
}
for (const dir of ['app', 'ui', 'core']) {
  fs.watch(path.join(root, dir), { recursive: true }, (event, name) => {
    const rel = name && `${dir}/${name.split(path.sep).join('/')}`;
    if (!rel || !WATCH.test(rel)) return;
    changed.add(rel);
    later();
  });
}
