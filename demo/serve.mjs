import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDemo } from './build.mjs';

const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', svg: 'image/svg+xml', png: 'image/png' };
export function serveDemo(dir, port) {
  const server = http.createServer((req, res) => {
    const at = decodeURIComponent(new URL(req.url, 'http://localhost').pathname), name = at === '/pepper/' ? 'index.html' : at.startsWith('/pepper/') ? at.slice('/pepper/'.length) : '';
    const file = /^[\w.-]+$/.test(name) ? path.join(dir, name) : null;
    if (at === '/' || at === '/pepper') { res.writeHead(302, { location: '/pepper/' }); return res.end(); }
    if (!file || !fs.existsSync(file)) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'content-type': TYPES[name.split('.').pop()] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  return new Promise(resolve => server.listen(port, '127.0.0.1', () => resolve(server)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist'), port = +process.env.PORT || 8788;
  await buildDemo(dir);
  await serveDemo(dir, port);
  console.log(`The demo is at http://127.0.0.1:${port}/pepper/`);
}
