'use strict';
const API = require('./handlers.js');

const json = (status, o) => ({ status, json: o, changed: [] });
const text = (status, t) => ({ status, text: t, changed: [] });

async function lastImport(store) {
  const d = await store.getDoc('imports/banks');
  if (!d) return null;
  const l = JSON.parse(d.text);
  return { importedAt: l.importedAt, asOf: l.asOf, through: l.coverage && l.coverage.transactionsThrough };
}
async function refresh(store, req, tell) {
  const last = await lastImport(store), pulls = API.pullsOf(await store.lastPull());
  if (req.method === 'GET') return json(200, { ready: true, needs: null, running: false, last, pulls, failed: null });
  if (req.method !== 'POST') return text(405, 'Method not allowed');
  let o = {};
  try { o = JSON.parse(req.body || '{}') || {}; } catch (e) { return text(400, 'Bad JSON'); }
  if (o.auto) return json(200, { skipped: true, pulls });
  const now = new Date().toISOString(), read = { goodAt: now, triedAt: now, message: null };
  tell({ t: 'pull', state: 'unchanged', source: 'manual', pulls: read, through: last && last.through });
  return json(200, { ok: true, unchanged: true, last, pulls: read, through: last && last.through, notes: [] });
}
async function writes(store, req, rest, tell) {
  if (req.method === 'GET' && !rest) return json(200, await store.writes());
  if (req.method !== 'POST') return text(405, 'Method not allowed');
  const m = rest.match(/^(proposals|changes)\/([a-z0-9_]+)\/(apply|discard|undo)$/);
  if (!m || (m[1] === 'changes') !== (m[3] === 'undo')) return text(404, 'Not found');
  if (!(await store.decideWrite(m[1], m[2], m[3]))) return json(409, { error: 'refused', message: 'It was already decided.' });
  tell({ t: 'data', keys: ['agent-writes'] });
  return json(200, { ok: true });
}

async function answer(store, req, tell) {
  const { path, method } = req, at = name => path === `/api/${name}` || path.startsWith(`/api/${name}/`), rest = name => path.slice(`/api/${name}/`.length);
  if (path === '/api/hub' && method === 'GET') return API.hub(store, { build: req.build || null, since: req.since, held: req.held });
  if (at('data')) return API.data(store, { method, key: rest('data'), body: req.body, ifMatch: req.ifMatch || null });
  if (at('simulations')) return API.simulations(store, { method, id: rest('simulations') || undefined, body: req.body });
  if (path === '/api/refresh') return refresh(store, req, tell);
  if (at('writes')) return writes(store, req, rest('writes'), tell);
  if (at('connections')) return json(403, { ok: false, message: 'The demo has no real banks to connect.' });
  if (at('apps')) return json(200, { apps: [] });
  if (at('feeds')) return json(200, { feeds: [] });
  return null;
}
async function serve(store, req, tell) {
  const r = await answer(store, req, tell);
  if (r && r.changed && r.changed.length) tell({ t: 'data', keys: r.changed });
  return r;
}

module.exports = { serve };
