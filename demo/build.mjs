import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { hubPage } from '../worker/hub.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, '..');
export const REPO = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).homepage;
const ICONS = ['favicon.svg', 'favicon-32.png', 'apple-touch-icon.png', 'icon-512.png'];
const SITE = `<script>window.PepperSite={home:"./",dashboard:function(id){return"dashboard.html?sim="+id},shown:function(){return new URLSearchParams(location.search).get("sim")},base:new URL(".",location.href).href.replace(/\\/$/,""),repo:${JSON.stringify(REPO)}}</script>`;

function swap(page, name, pattern, to) {
  if (!pattern.test(page)) throw new Error(`demo/build.mjs couldn't find ${name} to change. It moved in app/index.html or app/decision.html.`);
  return page.replace(pattern, () => to);
}
export async function buildDemo(out) {
  const { outputFiles: [client] } = await build({ entryPoints: [path.join(here, 'client.js')], bundle: true, minify: true, format: 'iife', platform: 'browser', target: 'es2022', charset: 'utf8', write: false, legalComments: 'none' });
  const stamp = crypto.createHash('sha256').update(client.contents).digest('hex').slice(0, 12);
  const shim = `${SITE}\n<script src="pepper-demo.js?v=${stamp}"></script>`;
  const early = /<script>(?:window\.pepperHub=[^<]*|)try\{if\([\s\S]*?<\/script>/;
  const page = (rel, start, title, about) => {
    let p = hubPage(root, rel);
    p = swap(p, 'the start-up script', early, `${shim}\n<script>${start}document.documentElement.setAttribute("data-demo","")</script>`);
    p = swap(p, 'the title', /<title>[^<]*<\/title>/, `<title>${title}</title>`);
    p = swap(p, 'the description', /<meta name="description"[^>]*>/, `<meta name="description" content="${about}">\n<meta property="og:title" content="${title}">\n<meta property="og:description" content="${about}">`);
    p = swap(p, 'the manifest', /<link rel="manifest"[^>]*>\n?/, '');
    return p.replace(/href="\/app\/([\w.-]+)(?:\?v=\d+)?"/g, 'href="$1"');
  };
  const about = 'Play with Pepper, a personal CFO you host yourself: budgets, plans, cash flow, net worth, job offers and taxes. Everyone and everything in the demo is made up.';
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'pepper-demo.js'), client.contents);
  fs.writeFileSync(path.join(out, 'index.html'), page('app/index.html', 'window.pepperHub=fetch("/api/hub",{cache:"no-store"});', 'Pepper demo', about));
  fs.writeFileSync(path.join(out, 'dashboard.html'), page('app/decision.html', '', 'Simulation · Pepper demo', about));
  fs.writeFileSync(path.join(out, '404.html'), '<!doctype html><meta charset="utf-8"><title>Pepper demo</title><p>Nothing here. <a href="/pepper/">Open the demo</a>.</p>\n');
  fs.writeFileSync(path.join(out, '.nojekyll'), '');
  for (const f of ICONS) fs.copyFileSync(path.join(root, 'app', f), path.join(out, f));
  return { files: fs.readdirSync(out).length, client: client.contents.length };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const r = await buildDemo(path.join(here, 'dist'));
  console.log(`demo/dist: ${r.files} files; the demo's server is ${Math.round(r.client / 1024)} KB`);
}
