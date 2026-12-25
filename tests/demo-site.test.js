const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { makeServer } = require('../demo/client.js');

function tab() {
  const kept = new Map();
  return { get length() { return kept.size; }, key: i => [...kept.keys()][i] ?? null, getItem: k => (kept.has(k) ? kept.get(k) : null), setItem: (k, v) => { kept.set(k, String(v)); }, removeItem: k => { kept.delete(k); } };
}
const ask = (server, method, at, body, ifMatch) => server.answer({ method, path: at, body: body && JSON.stringify(body), ifMatch: ifMatch || null });
const json = r => r.json || JSON.parse(r.raw);

test('the demo site answers the app from the browser tab alone: Jordan’s data, a save that outlives a reload, and Start over', async () => {
  const storage = tab(), server = makeServer(storage), heard = [];
  server.sockets.add({ hear: m => heard.push(m) });
  const hub = json(await ask(server, 'GET', '/api/hub'));
  assert.ok(JSON.stringify(hub).includes('Jordan Avery'));
  const me = json(await ask(server, 'GET', '/api/data/profile/me'));
  assert.strictEqual((await ask(server, 'PUT', '/api/data/profile/me', Object.assign({}, me, { name: 'Robin' }))).status, 200);
  await new Promise(yes => setImmediate(yes));
  assert.deepStrictEqual(heard, [{ t: 'data', keys: ['profile/me'], at: json(await ask(server, 'GET', '/api/hub')).at }], 'other open pages hear what changed, and which version it made');
  const reloaded = makeServer(storage);
  assert.strictEqual(json(await ask(reloaded, 'GET', '/api/data/profile/me')).name, 'Robin');
  assert.strictEqual((await ask(reloaded, 'POST', '/api/demo/start')).status, 200);
  assert.strictEqual(json(await ask(reloaded, 'GET', '/api/data/profile/me')).name, 'Jordan Avery');
});

test('the demo site connects no bank, reads no other site, and says so', async () => {
  const server = makeServer(tab());
  assert.strictEqual((await ask(server, 'POST', '/api/connections/link', { kind: 'bank' })).status, 403);
  const r = await ask(server, 'POST', '/api/unfurl', { url: 'https://example.com' });
  assert.deepStrictEqual([r.status, /can’t read other sites/.test(r.json.message)], [422, true]);
  assert.strictEqual((await ask(server, 'GET', '/api/nothing-here')).status, 404);
});

test('the built demo is static files that load nothing from the network, and its server can’t reach any', async () => {
  const { buildDemo } = await import('../demo/build.mjs'), out = fs.mkdtempSync(path.join(os.tmpdir(), 'pepper-demo-')), dir = path.join(out, 'dist');
  await buildDemo(dir);
  for (const f of ['index.html', 'dashboard.html']) {
    const page = fs.readFileSync(path.join(dir, f), 'utf8');
    assert.ok(page.includes('window.PepperSite='), f);
    assert.deepStrictEqual([...page.matchAll(/<(?:script|link|img)\b[^>]*\b(?:src|href)="((?:https?:)?\/[^"]*)"/g)].map(m => m[1]), [], `${f} loads only files beside it`);
  }
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'pepper-demo.js'), 'utf8'), /plaid\.com|simplefin\.org/, 'the bank code isn’t shipped');
  fs.rmSync(out, { recursive: true, force: true });
});
