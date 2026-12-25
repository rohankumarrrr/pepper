'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { register } = require('node:module');
const { pathToFileURL } = require('node:url');
const { FakePlaid, household } = require('./fake-plaid.js');
const { run } = require('./hub.js');
const { root, TODAY, NOON: NOW, lately } = require('./live.js');
const API = require('../../api/handlers.js');
const BR = require('../../api/brain.js');
const CN = require('../../api/connections.js');
const Demo = require('../../api/demo.js');
const SYNC = require('../../importers/plaid/sync-core.js');

register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { return s === 'cloudflare:workers' ? { url: 'data:text/javascript,export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }', shortCircuit: true } : n(s, c); }"));

const HOUR = 3600e3, MINUTE = 60e3, TZ = 'America/New_York', KEYS = { clientId: 'cid', secret: 'shh', base: 'https://sandbox.plaid.com' };
const BANKS = { bank: 'First Bank', card: 'Summit' };
const said = html => String(html).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const clock = (ms, timeZone) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone }).format(ms).replace(/\u202f/g, ' ');

const realTimeout = setTimeout, unasked = [];
globalThis.fetch = async url => { unasked.push(String(url)); throw new Error('no bank is standing in'); };
test.after(() => assert.deepStrictEqual(unasked, [], 'nothing here asks a bank for anything outside its stand-in'));

const SETUP_TOKEN = Buffer.from('https://beta-bridge.simplefin.org/simplefin/claim/abc').toString('base64');
const refusal = code => ({ ok: false, status: 400, json: async () => ({ error_code: code, error_message: 'refused' }) });
const simplefin = up => async url => (/\/claim\//.test(url) ? { ok: true, status: 200, text: async () => 'https://user:pass@beta-bridge.simplefin.org/simplefin' }
  : up ? { ok: true, status: 200, json: async () => ({ errlist: [], errors: [], connections: [], accounts: [] }) } : { ok: false, status: 503, json: async () => ({}) });

async function pepper(t, o = {}) {
  const [{ default: worker }, { Brain }] = await Promise.all(['index.js', 'brain.js'].map(f => import(pathToFileURL(path.join(root, 'worker/src', f)).href)));
  const at = ms => { t.mock.timers.reset(); t.mock.timers.enable({ apis: ['Date'], now: ms }); };
  at(NOW - 60 * HOUR);
  const store = await lately(), db = store.db, web = new FakePlaid(household(TODAY)), broken = { now: false }, refusals = [], sockets = [];
  web.updatedAt = () => new Date(Date.now() - 20 * MINUTE).toISOString();
  await store.ensureBlobs();
  for (const which of o.banks || ['bank', 'card']) await CN.linked({ store, call: SYNC.plaidClient({ fetchImpl: web.fetchImpl, ...KEYS }), plaid: KEYS, st: (await BR.loadPlaid(store)).st, now: new Date() }, { publicToken: web.publicToken(which), institution: { institution_id: `ins_${which}`, name: (o.names || BANKS)[which] } });
  const kept = new Map(), waiting = [];
  const live = { broadcast: async m => { for (const hear of sockets) hear(JSON.parse(JSON.stringify(m))); }, fetch: async r => ({ hello: JSON.parse(r.headers.get('x-pepper-hello')) }) };
  const storage = { get: async k => kept.get(k), put: async (k, v) => { for (const [a, b] of typeof k === 'object' ? Object.entries(k) : [[k, v]]) kept.set(a, b); }, getAlarm: async () => 1, setAlarm: async () => {} };
  const pullsBreak = Object.assign({}, db, { prepare: sql => { if (broken.now && /^\s*insert into blobs/i.test(sql)) throw new Error('D1_ERROR: the database stopped answering'); return db.prepare(sql); } });
  const env = { DB: db, DEV: '1', OWNER_EMAIL: 'jordan@example.com', TIME_ZONE: TZ, CF_VERSION_METADATA: { id: 'v1' }, PLAID_CLIENT_ID: KEYS.clientId, PLAID_SECRET: KEYS.secret, PLAID_ENV: 'sandbox', LIVE: { idFromName: n => n, get: () => live } };
  const brain = new Brain({ storage, waitUntil: p => waiting.push(p) }, Object.assign({}, env, { DB: pullsBreak }));
  env.BRAIN = { idFromName: n => n, get: () => brain };
  const ask = (url, q) => worker.fetch(new Request('http://localhost' + url, q), env, { waitUntil: p => waiting.push(p) });
  const settled = async () => { while (waiting.length) await waiting.shift(); };
  const plaid = how => async (url, q) => {
    const token = JSON.parse(q.body || '{}').access_token, no = how === 'refused' ? { code: 'INVALID_API_KEYS' } : refusals.find(r => r.token === token && (!r.at || String(url).endsWith(r.at)));
    return no ? refusal(no.code) : web.fetchImpl(url, q);
  };
  const during = async (how, work, sf = simplefin(true)) => {
    const outside = globalThis.fetch, bank = plaid(how);
    let release;
    const held = how === 'takes its time' ? new Promise(ok => { release = ok; }) : null;
    broken.now = how === 'crashes'; globalThis.fetch = async (url, q) => { await held; return /simplefin/.test(url) ? sf(url, q) : bank(url, q); };
    try { return await work(); } finally { if (release) release(); broken.now = false; await settled(); globalThis.fetch = outside; }
  };
  const pull = (ms, how, sf) => { at(ms); return during(how, () => brain.pull('timer'), sf); };
  const connect = (which, name) => during('answers', () => brain.linked({ publicToken: web.publicToken(which), institution: { institution_id: `ins_${which}`, name } }));
  const disconnect = id => during('answers', () => brain.unlink(id));
  const startPull = () => { waiting.push(brain.pull('timer')); };
  const net = { up: true }, over = async work => { if (!net.up) throw new TypeError('Failed to fetch'); return work(); };
  const tool = async (name, args) => JSON.parse((await (await ask('/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args || {} } }) })).json()).result.content[0].text);
  const online = (url, q) => over(() => ask(url, q)), hello = demo => over(async () => (await ask('/__live', { headers: Object.assign({ Upgrade: 'websocket' }, demo) })).hello);
  return { brain, store, refusals, at, pull, connect, disconnect, startPull, during, tool, hello, ask: online, sockets, net };
}

async function openPage(P, o = {}) {
  const asked = [], cookie = o.demo ? { Cookie: 'pepper-demo=1' } : {}, store = o.demo ? Demo.storeOn(P.store.db, TODAY) : P.store;
  class FakeSocket {
    constructor() { setTimeout(() => this.open(), 1); }
    async open() {
      let hello = null;
      try { if (!o.noSocket) hello = await P.hello(cookie); } catch (e) {  }
      if (!hello) return this.onclose();
      this.onopen();
      this.hear = async m => this.onmessage({ data: JSON.stringify(Object.assign(m, { at: await store.hubAt() })) });
      await this.hear(hello);
      if (!o.demo) P.sockets.push(this.hear);
    }
    send(m) { if (m === 'ping' && (o.demo || P.sockets.includes(this.hear))) setTimeout(() => this.onmessage({ data: 'pong' }), 0); }
    close() {}
  }
  const R = await run(root, { seed: { docs: {}, series: {} }, now: Date.now(), pathname: '/', quiet: true, pressable: o.pressable, cookie: o.demo ? 'pepper-demo=1' : '', WebSocket: FakeSocket, absent: ['#behind-bar', '#update-bar', '#signin-bar', '#old-bar'], fetch: async (url, q, resp) => {
    if (url.startsWith('/api/refresh')) {
      asked.push(q.method === 'POST' ? q.body : 'when');
      const answer = o.onRefresh && await o.onRefresh(resp, q, P);
      if (answer) return answer;
    }
    if (!/^\/api\/(hub|refresh|connections)/.test(url)) return undefined;
    const r = await P.ask(url, q.method === 'POST' ? { method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, cookie), body: q.body } : { headers: cookie });
    return resp(r.status, await r.text(), 'application/json');
  } });
  let ctx = null;
  for (const page of Object.values(R.ctx.Pages)) { const render = page.render; page.render = (el, c) => { ctx = c; return render(el, c); }; }
  await R.boot();
  for (let i = 0; i < 12; i++) await new Promise(ok => setTimeout(ok, 4));
  const bar = () => R.dom.getSel('#main').children.filter(c => c.id === 'old-bar').map(c => said(c.innerHTML)).join('');
  const status = () => R.dom.getSel('#save-status');
  const go = async hash => { R.ctx.location.hash = hash; R.H.route(); await R.settle(); };
  const note = () => R.dom.getSel('#sync-note').textContent, footer = () => [bar(), status().textContent, note()];
  const every = ms => R.intervals.filter(x => x.ms === ms).forEach(x => x.f()), pings = () => every(20000), minute = () => every(60000);
  const look = away => { R.dom.document.visibilityState = away ? 'hidden' : 'visible'; R.dom.fire('visibilitychange', {}); };
  return { R, bar, go, note, status, footer, asked, pings, minute, look, ctx: () => ctx, text: () => said(R.shown('#view')) };
}

const AUTO = '{"auto":true}', WHEN = 'when';
const OPENED = { onRefresh: async (resp, q, P) => (q.body === AUTO ? resp(202, { running: true, pulls: API.pullsOf(await P.store.lastPull()) }, 'application/json') : null) };
async function after(t, how, hours, o) {
  const P = await pepper(t, o), good = NOW - hours * HOUR;
  await P.pull(good, 'answers');
  if (how === 'nothing new') await P.pull(NOW - 10 * MINUTE, 'answers');
  else if (how !== 'silent') for (const m of [65, 35, 5]) if (m < hours * 60) await P.pull(NOW - m * MINUTE, how);
  P.at(NOW);
  return Object.assign(P, { good });
}

module.exports = { NOW, HOUR, MINUTE, TZ, KEYS, BANKS, SETUP_TOKEN, AUTO, WHEN, OPENED, clock, realTimeout, simplefin, pepper, openPage, after };
