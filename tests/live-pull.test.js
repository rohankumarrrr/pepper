const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { register } = require('node:module');
const { pathToFileURL } = require('node:url');
const { FakePlaid, household } = require('./helpers/fake-plaid.js');
const { root, TODAY, NOON, lately, whole, differs, plain, hubTab, sameAsFresh } = require('./helpers/live.js');
const BR = require('../api/brain.js');
const CN = require('../api/connections.js');
const SYNC = require('../importers/plaid/sync-core.js');

register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { return s === 'cloudflare:workers' ? { url: 'data:text/javascript,export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }', shortCircuit: true } : n(s, c); }"));
globalThis.WebSocketRequestResponsePair = class {};

const KEYS = { clientId: 'cid', secret: 'shh', base: 'https://sandbox.plaid.com' };
function losesWrite(db, fault) {
  const count = sql => { if (/^\s*(insert|update|delete)/i.test(sql) && ++fault.writes === fault.nth) throw new Error('D1_ERROR: the database stopped answering'); };
  const wrap = (sql, s) => ({ bind: (...a) => wrap(sql, s.bind(...a)), first: col => s.first(col), all: () => s.all(), run: async () => { count(sql); return s.run(); }, _run: () => { count(sql); return s._run(); } });
  return Object.assign({}, db, { prepare: sql => wrap(sql, db.prepare(sql)) });
}
async function workerPulls(store, web, fault, sockets) {
  const [{ Live }, { Brain }] = await Promise.all(['live.js', 'brain.js'].map(f => import(pathToFileURL(path.join(root, 'worker/src', f)).href)));
  const live = new Live({ setWebSocketAutoResponse() {}, getWebSockets: () => sockets().map(ws => ({ send: data => queueMicrotask(() => ws.onmessage({ data })) })) }, { DB: store.db });
  const kept = new Map(), waiting = [], storage = { get: async k => kept.get(k), put: async (k, v) => { for (const [a, b] of typeof k === 'object' ? Object.entries(k) : [[k, v]]) kept.set(a, b); }, getAlarm: async () => 1, setAlarm: async () => {} };
  const brain = new Brain({ storage, waitUntil: p => waiting.push(p) }, { DB: losesWrite(store.db, fault), TIME_ZONE: 'America/New_York', PLAID_CLIENT_ID: KEYS.clientId, PLAID_SECRET: KEYS.secret, PLAID_ENV: 'sandbox', LIVE: { idFromName: n => n, get: () => live } });
  return async () => {
    const own = globalThis.fetch;
    globalThis.fetch = web.fetchImpl;
    try { const r = await brain.pull('timer'); while (waiting.length) await waiting.shift(); return r; } finally { globalThis.fetch = own; }
  };
}

test('a pull that fails at any one of its writes: the page that was open throughout shows what it did save, as soon as the pull ends', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: NOON });
  const store = await lately(), home = household(TODAY), web = new FakePlaid(home), fault = { nth: 0, writes: 0 };
  let T = null;
  await store.ensureBlobs();
  await CN.linked({ store, call: SYNC.plaidClient({ fetchImpl: web.fetchImpl, ...KEYS }), plaid: KEYS, st: (await BR.loadPlaid(store)).st, now: new Date(NOON) }, { publicToken: web.publicToken('card'), institution: { institution_id: 'ins_2', name: 'Summit' } });
  const pull = await workerPulls(store, web, fault, () => (T ? T.net.sockets.filter(ws => ws.open && !ws.gone) : []));
  const spend = n => { home.card.accounts[0].balance += 7; home.card.transactions.push({ id: `cafe-${n}`, account: 'crd', date: TODAY, amount: 7, name: `CAFE ${n}`, merchant: 'Cafe', pfc: ['FOOD_AND_DRINK', 'RESTAURANT'] }); };
  const first = await pull();
  assert.ok(first.ok, first.message);
  T = await hubTab({ store, hash: '#networth/accounts' });
  let halfSaved = 0;
  for (let nth = 1; fault.writes >= fault.nth; nth++) {
    spend(nth);
    Object.assign(fault, { nth, writes: 0 });
    const was = await store.hubAt(), r = await pull(), moved = await store.hubAt() !== was;
    await T.quiet();
    const when = `after a pull ${r.ok ? 'that worked' : `that failed at write ${nth}`}`, now = await whole(store);
    for (const [name, rows] of Object.entries(now.series)) if (Array.isArray(T.S[name])) assert.ok(!differs(plain(T.S[name]), rows, name), `${when}: ${differs(plain(T.S[name]), rows, name)}`);
    if (!r.ok && moved && !halfSaved++) await sameAsFresh(T, store, when);
  }
  assert.ok(halfSaved > 2, `${halfSaved} pulls saved something and then failed`);
  assert.strictEqual(T.S.transactions.filter(x => /^cafe/i.test(x.name)).length, fault.nth, 'every charge is on the page, once');
  await sameAsFresh(T, store, 'after the last pull');
});
