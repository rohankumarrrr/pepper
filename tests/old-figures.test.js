const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { register } = require('node:module');
const { pathToFileURL } = require('node:url');
const { d1 } = require('./helpers/d1-sqlite.js');
const { FakePlaid, household } = require('./helpers/fake-plaid.js');
const { run } = require('./helpers/hub.js');
const { root, TODAY, NOON: NOW, SIM, lately } = require('./helpers/live.js');
const API = require('../api/handlers.js');
const BR = require('../api/brain.js');
const CN = require('../api/connections.js');
const Demo = require('../api/demo.js');
const OV = require('../core/overview.js');
const SF = require('../api/simplefin.js');
const SYNC = require('../importers/plaid/sync-core.js');
const { D1Store } = require('../api/stores/d1.js');
const { makeServer } = require('../demo/client.js');

register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { return s === 'cloudflare:workers' ? { url: 'data:text/javascript,export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }', shortCircuit: true } : n(s, c); }"));

const HOUR = 3600e3, MINUTE = 60e3, TZ = 'America/New_York', KEYS = { clientId: 'cid', secret: 'shh', base: 'https://sandbox.plaid.com' };
const PAGES = ['#home', '#transactions', '#budget', '#bills', '#plans', '#networth', '#networth/accounts', '#networth/cashflow', '#networth/investments', '#simulations', '#taxes', '#activity', '#settings'];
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
  const startPull = () => { waiting.push(brain.pull('timer')); };
  const net = { up: true }, over = async work => { if (!net.up) throw new TypeError('Failed to fetch'); return work(); };
  const tool = async (name, args) => JSON.parse((await (await ask('/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args || {} } }) })).json()).result.content[0].text);
  const online = (url, q) => over(() => ask(url, q)), hello = demo => over(async () => (await ask('/__live', { headers: Object.assign({ Upgrade: 'websocket' }, demo) })).hello);
  return { store, refusals, at, pull, startPull, during, tool, hello, ask: online, sockets, net };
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
  const R = await run(root, { seed: { docs: {}, series: {} }, now: Date.now(), pathname: '/', quiet: true, cookie: o.demo ? 'pepper-demo=1' : '', WebSocket: FakeSocket, absent: ['#behind-bar', '#update-bar', '#signin-bar', '#old-bar'], fetch: async (url, q, resp) => {
    if (url.startsWith('/api/refresh')) {
      asked.push(q.method === 'POST' ? q.body : 'when');
      const answer = o.onRefresh && await o.onRefresh(resp, q, P);
      if (answer) return answer;
    }
    if (!/^\/api\/(hub|refresh)/.test(url)) return undefined;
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
const HOWS = { silent: null, crashes: /the database stopped answering/, refused: /Pepper couldn’t read any of your banks \(INVALID_API_KEYS\)/ };

for (const [how, reason] of Object.entries(HOWS)) for (const hours of [1, 3, 12, 48]) test(`${how === 'silent' ? 'no pulls at all' : how === 'crashes' ? 'pulls that fail each time' : 'pulls in which every bank refuses'} for ${hours} h: ${hours < 2 ? 'the figures aren’t old yet' : 'Pepper says its figures are old and since when'}, on every page and through the MCP server`, async t => {
  const P = await after(t, how, hours), T = await openPage(P, OPENED), old = hours >= 2, here = clock(P.good), there = clock(P.good, TZ);
  for (const page of old && hours === 48 ? PAGES.concat(`#sim/${SIM}`) : ['#home', '#networth/accounts', '#settings']) {
    await T.go(page);
    if (old) assert.ok(T.bar().startsWith(`Pepper’s figures are from ${here}.`), `${page}: “${T.bar()}”`);
    else assert.strictEqual(T.bar(), '', `${page}: an hour without a pull isn’t old`);
  }
  assert.deepStrictEqual([T.status().textContent, T.note()], old ? ['Not up to date', `As of ${hours === 48 ? here : `${hours} hr ago`}`] : how === 'silent' ? ['Up to date', 'Refreshed 1 hr ago'] : ['Check failed', 'As of 1 hr ago']);
  await T.go('#networth/accounts');
  assert.ok(T.text().includes(`refreshed ${here}`), 'Accounts gives the last good pull, with its day');
  await T.go('#settings');
  if (old || reason) assert.ok(T.text().includes(`Pepper’s figures are from ${here}.`), 'Settings');
  if (reason) assert.match(T.text(), reason);
  await T.go('#home');
  assert.strictEqual(T.text().includes('Pepper couldn’t refresh'), !!reason && !old, 'Home lists a failed check until the bar takes over');

  for (const tool of ['overview', 'balances', 'budget']) {
    const F = (await P.tool(tool)).freshness;
    assert.deepStrictEqual([F.old, F.bankFiguresFrom], [old, new Date(P.good).toISOString()], tool);
    if (old || reason) assert.ok(F.note.startsWith(`Pepper’s figures are from ${there} EST.`), `${tool}: ${F.note}`);
    if (reason) assert.match(F.note, reason, tool);
    if (hours === 48) assert.strictEqual(F.balancesAsOf, '2026-12-14', tool);
  }
  const alerts = (await P.tool('alerts')).alerts.filter(a => /^(figures-old|pull-error)$/.test(a.id)).map(a => a.title);
  assert.deepStrictEqual(alerts, old ? [`Pepper’s figures are from ${there} EST`] : reason ? ['Pepper couldn’t refresh'] : []);
});

test('stored bank data Pepper can’t read stops every pull, and Home, Settings, Refresh and the MCP server say which data it is; the bar follows after two hours', async t => {
  const P = await after(t, 'silent', 1), why = /Pepper can(?:'|&#39;)t read some of the bank data it saved: your 2026 transactions\. So it asked no bank and changed nothing\. Its database has to go back to a time when it could; the README says how/;
  const whole = await P.store.getBlob('plaid/store/txns/2026');
  await P.store.putBlob('plaid/store/txns/2026', whole.slice(0, 500));
  await P.pull(NOW - 5 * MINUTE, 'answers');
  P.at(NOW);
  const T = await openPage(P, OPENED);
  assert.deepStrictEqual([T.bar(), T.status().textContent, T.note()], ['', 'Check failed', 'As of 1 hr ago']);
  assert.match(T.text(), /Pepper couldn’t refresh/);
  assert.match(T.text(), why);
  await T.go('#settings');
  assert.match(T.text(), why);
  t.mock.method(globalThis, 'setTimeout', (f, ms, ...a) => realTimeout(f, Math.min(ms || 0, 5), ...a));
  await P.during('answers', async () => { T.R.dom.fire('click', { closest: q => (q === '[data-refresh]' ? {} : null), matches: () => false }); await T.R.settle(); await T.R.settle(); });
  assert.match(T.status().textContent, why);
  assert.match((await P.tool('overview')).freshness.note, why);
  assert.match((await P.tool('alerts')).alerts.find(a => a.id === 'pull-error').detail, why);
  for (const [path, body] of [['link', { kind: 'bank' }], ['link', { id: 'item-1' }], ['linked', { publicToken: 'public-sandbox-invest', institution: { institution_id: 'ins_invest', name: 'Harbor' } }], ['refresh', { id: 'item-1' }], ['disconnect', { id: 'item-1' }], ['simplefin', { token: SETUP_TOKEN }], ['simplefin', { disconnect: true }]])
    assert.match((await (await P.ask(`/api/connections/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json()).message, why, `${path} ${JSON.stringify(body)} asks no bank meanwhile`);
  await P.pull(NOW + 80 * MINUTE, 'answers');
  T.R.setNow(NOW + 80 * MINUTE); await T.R.tick();
  assert.strictEqual(T.bar(), `Pepper’s figures are from ${clock(NOW - HOUR)}. Pepper has tried to refresh them since then and couldn’t. Refresh`);
  await P.store.putBlob('plaid/store/txns/2026', whole);
  await P.pull(NOW + 85 * MINUTE, 'answers');
  T.R.setNow(NOW + 85 * MINUTE); await T.R.tick();
  assert.deepStrictEqual([T.bar(), T.note()], ['', 'Refreshed just now']);
});

test('a pull that found nothing new is not old, however long ago the last change was', async t => {
  for (const hours of [3, 48]) {
    const P = await after(t, 'nothing new', hours), T = await openPage(P, OPENED), F = (await P.tool('overview')).freshness;
    for (const page of ['#home', '#networth/accounts', '#settings']) { await T.go(page); assert.strictEqual(T.bar(), '', page); }
    assert.deepStrictEqual([T.status().textContent, T.note(), F.old, F.note], ['Up to date', 'Refreshed 10 min ago', false, undefined]);
    await T.go('#networth/accounts');
    assert.ok(T.text().includes(`refreshed ${clock(NOW - 10 * MINUTE)}`));
    assert.ok(!(await P.tool('alerts')).alerts.some(a => /^(figures-old|pull-error)$/.test(a.id)));
    const asked = T.asked.length;
    T.R.setNow(NOW + 20 * MINUTE); await P.pull(NOW + 20 * MINUTE, 'answers'); await T.R.settle();
    assert.deepStrictEqual([T.note(), T.asked.length], ['Refreshed just now', asked], 'an open page hears of each one without asking');
  }
});

test('one bank that answers is a read, even when the one that refuses has the same name', async t => {
  for (const names of [BANKS, { bank: 'Summit', card: 'Summit' }]) {
    const P = await after(t, 'silent', 12, { names });
    P.refusals.push({ token: 'access-sandbox-1', code: 'INVALID_API_KEYS' });
    await P.pull(NOW - 5 * MINUTE, 'answers');
    P.at(NOW);
    const T = await openPage(P, OPENED), F = (await P.tool('overview')).freshness;
    assert.deepStrictEqual([T.bar(), T.note(), F.old, F.bankFiguresFrom], ['', 'Refreshed 5 min ago', false, new Date(NOW - 5 * MINUTE).toISOString()]);
  }
});

test('with one bank connected, a pull it refuses names it', async t => {
  const P = await after(t, 'refused', 3, { banks: ['card'] }), why = 'Pepper couldn’t read Summit (INVALID_API_KEYS)', T = await openPage(P, OPENED);
  await T.go('#settings');
  assert.ok(T.text().includes(why));
  assert.ok((await P.tool('overview')).freshness.note.includes(why));
});

test('a bank Plaid gives only some things for is read, however long it has been that way; one whose charges it couldn’t get isn’t', async t => {
  for (const [code, read] of [['ADDITIONAL_CONSENT_REQUIRED', true], ['INTERNAL_SERVER_ERROR', false]]) {
    const P = await pepper(t, { banks: ['card'] }), good = NOW - 6 * HOUR;
    await P.pull(good, 'answers');
    P.refusals.push({ token: 'access-sandbox-1', at: '/transactions/sync', code });
    for (const h of [4, 2, 0]) await P.pull(NOW - h * HOUR, 'answers');
    P.at(NOW);
    const T = await openPage(P, OPENED), F = (await P.tool('overview')).freshness;
    assert.deepStrictEqual([!T.bar(), F.old, F.bankFiguresFrom], [read, !read, new Date(read ? NOW : good).toISOString()], code);
  }
});

test('an open page says so once two hours pass, a failed pull never makes its figures look newer, and a good one clears it', async t => {
  const P = await after(t, 'nothing new', 3), T = await openPage(P, OPENED), later = async (ms, how) => {
    T.R.setNow(ms);
    if (how) await P.pull(ms, how); else P.at(ms);
    await T.R.tick();
  };
  await later(NOW + 100 * MINUTE);
  assert.strictEqual(T.bar(), '');
  await later(NOW + 111 * MINUTE);
  assert.strictEqual(T.bar(), `Pepper’s figures are from ${clock(NOW - 10 * MINUTE)}. Pepper hasn’t read your banks since then. Refresh`);
  for (const [k, how] of ['crashes', 'refused', 'crashes'].entries()) {
    await later(NOW + (120 + 5 * k) * MINUTE, how);
    assert.strictEqual(T.bar(), `Pepper’s figures are from ${clock(NOW - 10 * MINUTE)}. Pepper has tried to refresh them since then and couldn’t. Refresh`);
    assert.strictEqual(T.status().textContent, 'Not up to date');
  }
  await later(NOW + 140 * MINUTE, 'answers');
  assert.deepStrictEqual([T.bar(), T.status().textContent, T.note()], ['', 'Up to date', 'Refreshed just now']);
});

test('Refresh says when no bank could be read, and clears the bar when one does', async t => {
  const P = await after(t, 'silent', 12), T = await openPage(P, OPENED);
  t.mock.method(globalThis, 'setTimeout', (f, ms, ...a) => realTimeout(f, Math.min(ms || 0, 5), ...a));
  const press = async how => { await P.during(how, async () => { T.R.dom.fire('click', { closest: q => (q === '[data-refresh]' ? {} : null), matches: () => false }); await T.R.settle(); await T.R.settle(); }); };
  await press('refused');
  assert.match(T.status().textContent, /Pepper couldn’t read any of your banks \(INVALID_API_KEYS\)\. Pepper’s figures are from Dec 1\d, /);
  assert.match(T.bar(), /^Pepper’s figures are from Dec 1\d, /);
  await press('answers');
  assert.match(T.status().textContent, /^Refreshed/);
  assert.strictEqual(T.bar(), '');
});
for (const already of [false, true]) test(`back after hours away, with a pull ${already ? 'already running' : 'started by coming back'}: no bar over figures the server read 20 minutes ago, and no “Up to date” before it says so`, async t => {
  const P = await after(t, 'nothing new', 3), o = Object.assign({}, OPENED), T = await openPage(P, o);
  assert.deepStrictEqual(T.footer(), ['', 'Up to date', 'Refreshed 10 min ago']);
  T.look(true);
  P.sockets.length = 0;
  const back = NOW + 3 * HOUR;
  for (let m = 170; m >= 20; m -= 30) await P.pull(back - m * MINUTE, 'answers');
  P.at(back); T.R.setNow(back);
  await T.R.tick();
  assert.strictEqual(T.bar(), '', 'nor while the page is hidden');
  const before = T.asked.length;
  o.onRefresh = null;
  await P.during('takes its time', async () => {
    if (already) P.startPull();
    T.look(false);
    assert.deepStrictEqual(T.footer(), ['', 'Checking…', 'Checking when your banks were last read…']);
    await T.R.settle();
    assert.deepStrictEqual(T.footer(), ['', 'Up to date', 'Refreshed 20 min ago']);
    assert.deepStrictEqual(T.asked.slice(before), [AUTO]);
  });
});

for (const how of ['silent', 'crashes', 'refused']) test(`with no live connection, figures 48 hours old (${how}) are never “Up to date”: the bar shows, or the page says it can’t check`, async t => {
  const P = await after(t, how, 48);
  await P.during('takes its time', async () => {
    const T = await openPage(P, { noSocket: true });
    assert.ok(T.bar().startsWith(`Pepper’s figures are from ${clock(P.good)}.`), `“${T.bar()}”`);
    assert.strictEqual(T.status().textContent, 'Not up to date');
    const U = await openPage(P, { noSocket: true, onRefresh: () => { throw new TypeError('Failed to fetch'); } });
    assert.deepStrictEqual(U.footer(), ['', 'Can’t check now', 'Can’t check now']);
    await U.go('#networth/accounts');
    assert.match(U.text(), /refreshed …/, 'a page that never heard gives no time');
  });
});

test('a laptop that wakes with Pepper in front asks once when the banks were last read, and shows no bar', async t => {
  const P = await after(t, 'nothing new', 3), T = await openPage(P, OPENED), before = T.asked.length, back = NOW + 5 * HOUR;
  P.sockets.length = 0;
  for (let m = 280; m >= 10; m -= 30) await P.pull(back - m * MINUTE, 'answers');
  P.at(back); T.R.setNow(back);
  T.pings();
  assert.deepStrictEqual(T.footer(), ['', 'Checking…', 'Checking when your banks were last read…']);
  for (let i = 0; i < 3; i++) { T.pings(); await T.R.tick(); }
  assert.deepStrictEqual([T.footer(), T.asked.slice(before)], [['', 'Up to date', 'Refreshed 10 min ago'], [WHEN]]);
});

test('the demo left open for hours shows no bar and asks only when its own times run out', async t => {
  const P = await after(t, 'silent', 48), T = await openPage(P, { demo: true });
  assert.deepStrictEqual(T.footer(), ['', 'Up to date', 'Refreshed 4 min ago']);
  for (let m = 1, asked = 1; m <= 300; m++) {
    P.at(NOW + m * MINUTE); T.R.setNow(NOW + m * MINUTE);
    T.pings(); T.minute();
    assert.strictEqual(T.bar(), '', `${m} min`);
    if (T.asked.length > asked) { asked = T.asked.length; await T.R.settle(); assert.deepStrictEqual(T.footer(), ['', 'Up to date', 'Refreshed 4 min ago'], `${m} min`); }
  }
  assert.deepStrictEqual([T.status().textContent, T.asked], ['Up to date', [AUTO, WHEN, WHEN]]);
});

test('hours without internet: no bar, no “Up to date”, one question a minute at most, and it catches up without another pull', async t => {
  const P = await after(t, 'nothing new', 3), T = await openPage(P, OPENED), before = T.asked.length;
  P.sockets.length = 0; P.net.up = false;
  for (let s = 20; s <= 180 * 60; s += 20) {
    P.at(NOW + s * 1000); T.R.setNow(NOW + s * 1000);
    T.pings(); if (s % 60 === 0) T.minute();
    if (s >= 105 * 60) { await new Promise(ok => setTimeout(ok, 1)); assert.strictEqual(T.bar(), '', `${s / 60} min`); if (s >= 111 * 60) assert.notStrictEqual(T.status().textContent, 'Up to date', `${s / 60} min`); }
  }
  const asked = T.asked.slice(before);
  assert.ok(asked.length >= 60 && asked.length <= 71 && asked.every(x => x === WHEN), `${asked.length} questions, ${asked.filter(x => x !== WHEN).length} of them for a pull`);
  await P.pull(NOW + 170 * MINUTE, 'answers');
  P.at(NOW + 182 * MINUTE); T.R.setNow(NOW + 182 * MINUTE); P.net.up = true;
  T.pings(); T.R.fire('online'); await T.R.settle(); await T.R.settle();
  assert.deepStrictEqual([T.footer(), T.asked.filter(x => x !== WHEN).length], [['', 'Up to date', 'Refreshed 12 min ago'], 1]);
});

test('while the server can’t say when the banks were last read, the page says so, and a late answer never puts older times back', async t => {
  const P = await after(t, 'nothing new', 3), o = Object.assign({}, OPENED), T = await openPage(P, o), before = T.asked.length;
  o.onRefresh = async resp => resp(500, { error: 'down' }, 'application/json');
  for (let m = 1; m <= 130; m++) { P.at(NOW + m * MINUTE); T.R.setNow(NOW + m * MINUTE); T.pings(); T.minute(); if (m >= 105) await T.R.settle(); }
  assert.deepStrictEqual([T.footer(), T.asked.slice(before).every(x => x === WHEN)], [['', 'Can’t check now', 'Can’t check now · as of 2 hr ago'], true]);
  assert.ok(T.asked.length - before <= 21, `${T.asked.length - before} questions in the 20 minutes past two hours`);
  const old = API.pullsOf(await P.store.lastPull());
  let answer;
  o.onRefresh = resp => new Promise(ok => { answer = () => ok(resp(202, { started: true, pulls: old }, 'application/json')); });
  T.look(false);
  await P.pull(NOW + 131 * MINUTE, 'answers');
  T.R.setNow(NOW + 131 * MINUTE); await T.R.settle();
  answer(); await T.R.settle();
  assert.deepStrictEqual(T.footer(), ['', 'Up to date', 'Refreshed just now']);
});

test('when every Plaid bank refuses and SimpleFIN answers in the same pull, Pepper says it was the Plaid banks', async t => {
  for (const [up, who] of [[true, 'Plaid banks'], [false, 'banks']]) {
    const P = await pepper(t), good = NOW - 6 * HOUR;
    P.at(good); await P.during('answers', () => SF.connect(P.store, KEYS.secret, SETUP_TOKEN, { now: new Date(good), timeZone: TZ }));
    await P.pull(good, 'answers');
    await P.pull(NOW - 5 * MINUTE, 'refused', simplefin(up));
    P.at(NOW);
    const T = await openPage(P, OPENED), why = `Pepper couldn’t read any of your ${who} (INVALID_API_KEYS)`;
    assert.strictEqual(API.pullsOf(await P.store.lastPull()).message, why);
    assert.strictEqual(T.bar(), `Pepper’s figures are from ${clock(good)}. Pepper has tried to refresh them since then and couldn’t. Refresh`);
    await T.go('#settings');
    assert.ok(T.text().includes(why));
    assert.ok((await P.tool('overview')).freshness.note.includes(why));
  }
});

async function disconnectLast(P) {
  const { connections } = await (await P.ask('/api/data/imports/connections')).json(), { id } = connections.find(c => c.via === 'plaid');
  const r = await P.during('answers', () => P.ask('/api/connections/disconnect', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }) }));
  assert.strictEqual(r.status, 200, await r.text());
  P.at(NOW);
  return P;
}
for (const [who, open] of Object.entries({
  'a new Pepper': async t => { const P = await pepper(t, { banks: [] }); P.at(NOW); return P; },
  'one whose last bank was disconnected days later': async t => disconnectLast(await after(t, 'silent', 48, { banks: ['card'] })),
})) test(`with nothing connected there is nothing to be old: ${who}`, async t => {
  const P = await open(t), T = await openPage(P);
  assert.deepStrictEqual([T.bar(), T.status().textContent], ['', 'No banks yet']);
  await T.go('#settings');
  assert.doesNotMatch(T.text(), /figures are from|Last check failed/);
  const F = (await P.tool('overview')).freshness;
  assert.deepStrictEqual([F.old, F.bankFiguresFrom, F.note], [undefined, undefined, undefined]);
  assert.ok(!(await P.tool('alerts')).alerts.some(a => /^(figures-old|pull-error)$/.test(a.id)));
});

test('disconnecting your last bank takes the bar off the page you do it on', async t => {
  const P = await after(t, 'refused', 48, { banks: ['card'] }), T = await openPage(P, OPENED);
  await T.go('#networth/accounts');
  assert.match(T.bar(), /^Pepper’s figures are from/);
  await disconnectLast(P);
  await T.ctx().checkSetup();
  assert.deepStrictEqual([T.bar(), T.status().textContent], ['', 'No banks yet']);
});

test('with only SimpleFIN left, which Pepper reads only beside a Plaid bank, the figures it stopped reading say how old they are', async t => {
  const P = await pepper(t, { banks: ['card'] }), good = NOW - 48 * HOUR;
  P.at(good); await P.during('answers', () => SF.connect(P.store, KEYS.secret, SETUP_TOKEN, { now: new Date(good), timeZone: TZ }));
  await P.pull(good, 'answers');
  await disconnectLast(P);
  const T = await openPage(P);
  assert.deepStrictEqual([T.bar(), T.status().textContent], [`Pepper’s figures are from ${clock(good)}. Pepper hasn’t read your banks since then. Refresh`, 'Not up to date']);
  assert.strictEqual((await P.tool('overview')).freshness.old, true);
});

test('Accounts gives no refresh time to someone with nothing read yet', async t => {
  const P = await pepper(t, { banks: [] });
  await P.store.deleteDoc('imports/banks');
  P.at(NOW);
  const T = await openPage(P, { noSocket: true, onRefresh: () => { throw new TypeError('Failed to fetch'); } });
  await T.go('#networth/accounts');
  assert.match(T.text(), /No banks connected|connections? /);
  assert.doesNotMatch(T.text(), /refreshed/);
});

test('a failed pull recorded before Pepper kept its last good time falls back to its last import', async t => {
  const P = await after(t, 'silent', 12);
  await P.store.setLastPull({ state: 'error', checked_at: new Date(NOW - 5 * MINUTE).toISOString(), result: JSON.stringify({ ok: false, message: 'Plaid didn’t answer' }) });
  const T = await openPage(P, OPENED);
  assert.ok(T.bar().startsWith(`Pepper’s figures are from ${clock(P.good)}.`), T.bar());
  await T.go('#settings');
  assert.ok(T.text().includes('Plaid didn’t answer.'), 'the reason reaches the page, whatever letters it has');
  assert.deepStrictEqual([OV.figuresAge(null, { now: NOW }), OV.figuresAge(API.pullsOf({}), { now: NOW })], [null, null]);
});

test('the demo site’s own server is never old, however long its tab stays open', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const kept = new Map(), tab = { get length() { return kept.size; }, key: i => [...kept.keys()][i] ?? null, getItem: k => (kept.has(k) ? kept.get(k) : null), setItem: (k, v) => { kept.set(k, String(v)); }, removeItem: k => { kept.delete(k); } };
  const server = makeServer(tab), heard = [], ages = [], age = pulls => ages.push([OV.figuresAge(pulls, { now: Date.now() }).old, Date.now() - Date.parse(pulls.goodAt)]);
  server.sockets.add({ hear: m => heard.push(m) });
  for (const hours of [0, 5, 30]) {
    t.mock.timers.setTime(NOW + hours * HOUR);
    age((await server.hello()).pulls);
    for (const q of [{ method: 'GET' }, { method: 'POST', body: AUTO }]) age((await server.answer(Object.assign({ path: '/api/refresh' }, q))).json.pulls);
  }
  assert.deepStrictEqual(ages, Array(9).fill([false, 4 * MINUTE]));
  await server.answer({ path: '/api/refresh', method: 'POST', body: '{}' });
  await new Promise(ok => setImmediate(ok));
  assert.strictEqual(Date.parse(heard[0].pulls.goodAt), Date.now(), 'and pressing Refresh there refreshes it');
});
