import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeHub } from './hub.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, '..'), dist = path.join(here, 'dist');
const STATIC = /\.(js|css|svg|html|png|webmanifest)$/i;
fs.rmSync(dist, { recursive: true, force: true });
let n = 0;
for (const dir of ['app', 'ui', 'core']) {
  fs.mkdirSync(path.join(dist, dir), { recursive: true });
  for (const f of fs.readdirSync(path.join(root, dir))) {
    const from = path.join(root, dir, f);
    if (!STATIC.test(f) || !fs.statSync(from).isFile()) continue;
    fs.copyFileSync(from, path.join(dist, dir, f));
    n++;
  }
}
writeHub(root, dist);
console.log(`worker/dist: ${n} files, and the app as one page`);
