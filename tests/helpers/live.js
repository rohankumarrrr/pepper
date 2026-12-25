'use strict';
const assert = require('node:assert');
const path = require('path');
const { d1 } = require('./d1-sqlite.js');
const { run } = require('./hub.js');

const root = path.join(__dirname, '..', '..');
const API = require(path.join(root, 'api/handlers.js'));
const Demo = require(path.join(root, 'api/demo.js'));
const { D1Store } = require(path.join(root, 'api/stores/d1.js'));
const { Writes } = require(path.join(root, 'api/writes.js'));

const TODAY = '2026-12-16', NOON = Date.parse(TODAY + 'T17:00:00Z'), SIM = Demo.SIM_ID, FLOW = Demo.FLOW_ID, D = Demo.build(TODAY);
const FROM = { balances: '2026-11-22', netWorth: '2026-11-22', transactions: '2026-10-15', daily: '2026-10-15', actuals: '2026-09' };

async function newStore(series) {
  const store = new D1Store(d1());
  await store.migrate();
  for (const [k, v] of Object.entries(D.docs)) await store.putDoc(k, typeof v === 'string' ? v : JSON.stringify(v, null, 2) + '\n', {});
  for (const [n, rows] of Object.entries(series)) await store.upsertSeries(n, rows);
  return store;
}
const lately = () => newStore(Object.fromEntries(Object.entries(D.series).map(([n, rows]) => [n, rows.filter(r => (r.date || r.month) >= FROM[n])])));
const everything = () => newStore(D.series);
const asked = (query, build) => { const q = new URLSearchParams(query); return { build, since: q.get('since'), held: q.get('build') }; };
const parts = ({ docs, series, taxYears, expenses }) => ({ docs, series, taxYears, expenses });
const whole = async store => parts(JSON.parse((await API.hub(store)).raw));
const docOf = async (store, key) => { const d = await store.getDoc(key); return d && JSON.parse(d.text); };
function differs(a, b, at) {
  if (JSON.stringify(a) === JSON.stringify(b)) return null;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return `${at} is ${JSON.stringify(a)}, not ${JSON.stringify(b)}`.slice(0, 300);
  const A = Object.keys(a), B = Object.keys(b), only = (X, Y) => X.filter(k => !Y.includes(k)).slice(0, 5).join(', ') || 'nothing';
  if (A.join() !== B.join()) return `${at} has ${only(A, B)} extra and lacks ${only(B, A)}, or in another order`;
  return A.map(k => differs(a[k], b[k], `${at}.${k}`)).find(Boolean);
}
function dice(seed) {
  let s = seed;
  const next = () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const below = n => Math.floor(next() * n);
  return { chance: p => next() < p, below, pick: list => list[below(list.length)] };
}

const ok = (r, what) => { assert.strictEqual(r.status, 200, `${what}: ${JSON.stringify(r)}`); return r; };
const put = async (store, key, doc) => ok(await API.data(store, { method: 'PUT', key, body: JSON.stringify(doc), ifMatch: ((await store.getDoc(key)) || {}).savedAt || null }), key);
const push = async (store, series, docs) => ok(await API.importPush(store, { series, docs }), 'a push');
const stampOf = n => new Date(NOON + n).toISOString();
const decidedToSell = async store => { const reg = await docOf(store, 'decisions'); Object.assign(reg.find(d => d.id === FLOW), { status: 'decided', decided: 'sell', decidedOn: '2026-12-15' }); await store.putDoc('decisions', JSON.stringify(reg), {}); };
const CHANGES = {
  'save a document': async (store, R, n) => { const key = R.pick(['budgets/periods', 'plans/events', 'profile/assumptions', `plan/${SIM}`]), doc = await docOf(store, key); doc.savedAt = stampOf(n); return put(store, key, doc); },
  'save tax inputs': async (store, R, n) => { const doc = await docOf(store, 'taxes/2026/inputs'); doc.note = `edit ${n}`; return put(store, 'taxes/2026/inputs', doc); },
  'start or drop a tax year': async store => { const key = 'taxes/2025/inputs'; if (await store.getDoc(key)) return store.deleteDoc(key); return put(store, key, await docOf(store, 'taxes/2026/inputs')); },
  'save a plan': async (store, R, n) => {
    const id = R.pick(['montreal', 'gifts', `extra-${R.below(3)}`]), doc = await docOf(store, `expenses/${id}`) || await docOf(store, 'expenses/montreal');
    doc.plan.name = `Plan ${n}`; doc.savedAt = stampOf(n);
    if (R.chance(0.3)) doc.plan.archived = TODAY; else delete doc.plan.archived;
    delete doc.plan.event;
    return put(store, `expenses/${id}`, doc);
  },
  'delete a plan': async (store, R) => API.data(store, { method: 'DELETE', key: `expenses/extra-${R.below(3)}` }),
  'add a simulation': async (store, R, n) => { const doc = await docOf(store, `decision/${SIM}`); doc.title = `Offer ${n}`; ok(await API.simulations(store, { method: 'POST', body: JSON.stringify({ doc, today: TODAY }) }), 'a new simulation'); },
  'edit a simulation': async (store, R, n) => { const reg = await docOf(store, 'decisions'); ok(await API.simulations(store, { method: 'PUT', id: R.pick(reg).id, body: JSON.stringify({ meta: { summary: `Summary ${n}` }, today: TODAY }) }), 'its summary'); },
  'edit a simulation’s terms': async (store, R, n) => {
    const doc = await docOf(store, `decision/${SIM}`), over = await docOf(store, `plan/${SIM}`);
    doc.summary = `Terms ${n}`;
    ok(await API.simulations(store, { method: 'PUT', id: SIM, body: JSON.stringify({ doc, savedAt: doc.savedAt, planSavedAt: over && over.savedAt, today: TODAY }) }), 'its terms');
  },
  'remove a simulation': async store => { const reg = await docOf(store, 'decisions'), gone = reg.pop(); if (reg.length < 2) return; await store.putDoc('decisions', JSON.stringify(reg), {}); await store.deleteDoc(`decision/${gone.id}`); await store.deleteDoc(`plan/${gone.id}`); },
  'pull: add and change rows': async (store, R, n) => {
    const date = `2026-1${R.below(3)}-0${1 + R.below(9)}`;
    return push(store, { transactions: { upsert: [{ id: `t${R.below(12)}`, date, key: 'clothes', amount: n, name: 'CORNER SHOP', account: 'blue-cash', pending: R.chance(0.5) }] }, daily: { upsert: [{ date, key: 'clothes', amount: n, count: 1 }] }, balances: { upsert: [{ date, account: 'ally-savings', bucket: 'cash', balance: n, active: true }] } });
  },
  'pull: drop rows': async (store, R) => push(store, { transactions: { delete: [R.pick(await store.series('transactions')), { id: `t${R.below(12)}` }] }, daily: { delete: [R.pick(await store.series('daily'))] } }),
  'pull: replace the months': async (store, R, n) => push(store, { actuals: { replace: true, upsert: (await store.series('actuals')).map((r, i) => (i % 7 ? r : Object.assign({}, r, { actual: n }))) } }),
  'pull: net worth and the import': async (store, R, n) => push(store, { netWorth: { upsert: [{ date: `2026-12-0${1 + R.below(9)}`, net_worth: n, source: 'Banks', cash: 1, brokerage: 2, retirement: 3, loans: 0 }] } }, { 'imports/banks': Object.assign(await docOf(store, 'imports/banks'), { importedAt: stampOf(n) }) }),
  'an agent change, undone': async (store, R, n) => {
    const writes = new Writes(store.db), key = R.pick(['plans/events', 'expenses/gifts', 'expenses/undone']), doc = await docOf(store, key) || await docOf(store, 'expenses/gifts');
    doc.savedAt = stampOf(n);
    const { id } = await writes.record({ tool: 'test', title: 'A change' }, async () => { await store.putDoc(key, JSON.stringify(doc), {}); return [key]; });
    if (R.chance(0.7)) await writes.undo(id);
  },
  'save something only its own page reads': async (store, R, n) => R.pick([() => store.putDoc(`notes/${FLOW}`, `note ${n}`, {}), () => store.putDoc('taxes/2026/estimate', `{"n":${n}}`, {}), async () => { const doc = await docOf(store, 'budgets/bill-list'); doc.bills[0].name = `Bill ${n}`; return put(store, 'budgets/bill-list', doc); }])(),
};

async function hubTab(o) {
  const store = o.store, build = 'v1', net = { up: true, socket: true, answers: true, broken: false, hang: false, mute: false, requests: [], refused: [], sockets: [], bytes: 0, moves: 0, before: o.before || null, beforeHub: null, afterHub: null };
  const send = (ws, m) => queueMicrotask(() => { if (!ws.gone) ws.onmessage({ data: typeof m === 'string' ? m : JSON.stringify(m) }); });
  class FakeSocket {
    constructor() {
      net.sockets.push(this);
      setTimeout(async () => {
        if (this.gone) return;
        if (!net.socket || !net.up) { this.gone = true; this.onclose(); return; }
        this.open = true; this.onopen(); send(this, { t: 'hello', running: false, version: build, at: await store.hubAt() });
      }, 1);
    }
    send(m) { if (net.answers && this.open && m === 'ping') send(this, 'pong'); }
    close() { this.gone = true; }
  }
  const tell = async keys => { const at = await store.hubAt(); for (const ws of net.sockets) if (ws.open && !ws.gone && net.answers) send(ws, { t: 'data', keys, at }); };
  const R = await run(root, { seed: { docs: {}, series: {} }, now: o.now || NOON, pathname: '/', quiet: true, WebSocket: FakeSocket, absent: ['#behind-bar', '#update-bar', '#signin-bar'], fetch: async (url, q, resp) => {
    if (!/^\/api\/(hub|data|simulations)/.test(url)) return undefined;
    const method = q.method || 'GET';
    net.requests.push(`${method} ${url.split('?')[0]}`);
    net.moves++;
    if (net.hang) return new Promise((yes, no) => q.signal.addEventListener('abort', () => no(new Error('aborted'))));
    if (!net.up) throw new TypeError('Failed to fetch');
    if (net.broken || (o.readOnly && method !== 'GET')) return resp(500, 'no', 'text/plain');
    if (url.startsWith('/api/hub')) {
      if (net.beforeHub) await net.beforeHub();
      const r = await API.hub(store, asked(url.split('?')[1] || '', build));
      if (net.afterHub) await net.afterHub();
      net.bytes += r.raw.length; net.readAt = JSON.parse(r.raw).at;
      return resp(200, r.raw, 'application/json');
    }
    const key = url.slice('/api/data/'.length), ifMatch = (q.headers || {})['if-match'] || null;
    if (net.before) await net.before(method, key);
    const r = url.startsWith('/api/simulations') ? await API.simulations(store, { method, id: url.split('/')[3], body: q.body }) : await API.data(store, { method, key, body: q.body, ifMatch });
    if (r.status === 409) net.refused.push(key);
    if (r.changed.length && !net.mute) await tell(r.changed);
    return r.raw !== undefined ? resp(r.status, r.raw, 'application/json') : r.text !== undefined ? resp(r.status, r.text, r.type || 'text/plain') : resp(r.status, r.json, 'application/json');
  } });
  let draws = 0, reloads = 0, drawnWith = null;
  for (const page of Object.values(R.ctx.Pages)) {
    const render = page.render;
    page.render = (el, ctx) => { drawnWith = { ctx, budget: ctx.budgetCtx() }; return render(el, ctx); };
  }
  const main = R.dom.getSel('#view');
  R.ctx.location.reload = () => { reloads++; };
  if (o.hash) R.ctx.location.hash = o.hash;
  if (o.whileLoading) net.afterHub = () => { net.afterHub = null; return o.whileLoading(R.ctx); };
  await R.boot();
  const quiet = async () => { for (let still = 0, seen = net.moves; still < 14; still++) { await new Promise(yes => setTimeout(yes, 3)); if (net.moves !== seen) { still = 0; seen = net.moves; } } };
  await quiet();
  const html = Object.getOwnPropertyDescriptor(main, 'innerHTML').value;
  Object.defineProperty(main, 'innerHTML', { configurable: true, get: () => (main.drawn === undefined ? html : main.drawn), set: v => { draws++; main.drawn = v; } });
  const T = {
    R, S: R.H.S, W: R.ctx, net, tell, quiet, panelOpen: false,
    drawnWith: () => drawnWith, reloads: () => reloads, view: () => R.shown('#view'),
    async since(f) { net.requests.length = 0; net.bytes = 0; draws = 0; await f(); await quiet(); return { requests: net.requests.slice(), bytes: net.bytes, draws }; },
    cut() { for (const ws of net.sockets) if (!ws.gone) { ws.gone = true; ws.onclose(); } },
    async go(hash, moment) { T.panelOpen = false; R.ctx.location.hash = hash; R.H.route(); if (!moment) await R.settle(); },
    see(shown) { R.dom.document.visibilityState = shown ? 'visible' : 'hidden'; R.fire('visibilitychange'); },
    ping: () => R.intervals.find(i => i.ms === 20000).f(),
    minute: () => { for (const i of R.intervals.filter(x => x.ms === 60000)) i.f(); },
    bar: () => R.dom.getSel('#main').children.some(c => c.id === 'behind-bar'), note: () => R.dom.getSel('#sync-note').textContent, status: () => R.dom.getSel('#save-status'),
  };
  return T;
}
const until = async (what, check) => { for (let i = 0; i < 1500; i++) { if (check()) return; await new Promise(yes => setTimeout(yes, 2)); } assert.fail(`never happened: ${what}`); };
const plain = v => JSON.parse(JSON.stringify(v, (k, x) => (x instanceof Map ? [...x] : x)));
const MODEL = ['decisions', 'plans', 'planDocs', 'models', 'me', 'accounts', 'balances', 'netWorth', 'actuals', 'catMap', 'periods', 'daily', 'transactions', 'taxYears', 'tax', 'lastImport', 'events', 'eventsDoc', 'expenses', 'bills', 'deposits', 'assumptions', 'sales', 'inv', 'hubDocs'];
const model = S => { const M = Object.fromEntries(MODEL.map(k => [k, S[k] === undefined ? null : plain(S[k])])); for (const t of Object.values(M.tax)) { delete t.result; delete t.error; } return M; };
const withItsRefreshTime = T => T.view().replace(/<span data-refreshed>[^<]*<\/span>/g, () => T.drawnWith().ctx.refreshed());
const words = html => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
async function sameAsFresh(T, store, when, now) {
  const hash = T.W.location.hash, fresh = await hubTab({ store, readOnly: true, now, hash }), why = differs(model(T.S), model(fresh.S), 'S');
  assert.ok(!why, `${when}, the page isn't what a fresh load gives: ${why}`);
  const [a, b] = [T, fresh].map(withItsRefreshTime), k = [...a].findIndex((c, n) => c !== b[n]);
  if (a !== b) assert.fail(`${when}, ${hash || '#home'} doesn't say what a fresh load says: "${words(a.slice(Math.max(0, k - 200), k + 200))}", not "${words(b.slice(Math.max(0, k - 200), k + 200))}"`);
  for (const ws of fresh.net.sockets) ws.gone = true;
}

const charge = D.series.transactions.at(-1);
const EDITS = {
  'a budget line': { on: '#budget', key: 'budgets/periods', edit: (T, v) => {
    const { ctx, budget } = T.drawnWith(), { period, A } = ctx.summary(), line = A.lines.find(l => l.key === 'groceries');
    T.W.BudgetPage.edit(budget, E => E.line(budget.doc.plan.periods.find(x => x.id === period.id), line, v)); ctx.rerender();
    return doc => doc.plan.periods.find(x => x.id === period.id).plans.at(-1).budgets.groceries;
  } },
  'an expense on Budget': { on: '#budget', key: 'plans/events', edit: (T, v) => {
    const { ctx, budget } = T.drawnWith(), { period } = ctx.summary(), label = `Bike repair ${v}`;
    T.W.BudgetPage.edit(budget, E => E.add(period, true, { label, amount: v, date: period.end })); ctx.rerender();
    return doc => -(doc.plan.events.find(e => e.label === label) || {}).amount;
  } },
  'a plan': { on: '#plans/gifts', key: 'expenses/gifts', edit: (T, v) => { T.R.dom.getSel('#view').onchange({ target: { dataset: { plD: 'cap' }, value: String(v), closest: () => ({}) } }); return doc => doc.plan.cap; } },
  'a cash-flow setting': { on: `#sim/${FLOW}`, key: `plan/${FLOW}`, edit: (T, v) => { T.W.FlowPage.change('settings.cushion', v); return doc => doc.plan.settings.cushion; } },
  'a tax figure': { on: '#taxes', key: 'taxes/2026/inputs', edit: (T, v) => {
    if (!T.panelOpen) { T.R.dom.getSel('#view').onclick({ target: { closest: () => ({ dataset: { txEdit: '' } }) } }); T.panelOpen = true; }
    T.R.dom.getSel('#hub-insp-body').oninput({ target: { dataset: { tx: 'w2.0.federalWithheld' }, value: String(v) } });
    return doc => doc.w2[0].federalWithheld;
  } },
  'a charge’s category': { on: '#transactions', key: 'budgets/txn-overrides', edit: (T, v) => { const to = v % 2 ? 'other' : 'groceries'; T.W.ReviewCard.save(charge, to).catch(() => {}); return doc => (doc.overrides[charge.id].key === to ? v : null); } },
  'a bill': { on: '#bills', key: 'budgets/bill-list', edit: (T, v) => { T.W.BillsCard.change(doc => { doc.bills[1].amount = v; }).catch(() => {}); return doc => doc.bills[1].amount; } },
  'a note': { on: `#sim/${FLOW}/notes`, key: `notes/${FLOW}`, edit: (T, v) => { T.W.fetch(`/api/data/notes/${FLOW}`, { method: 'PUT', body: `version ${v}` }); return text => +text.split(' ')[1]; } },
  'an alert put away': { on: '#home', key: 'profile/alerts', edit: (T, v) => { T.drawnWith().ctx.alertAction('dismiss', `alert-${v}`); return doc => (doc.dismissed[`alert-${v}`] ? v : null); } },
};
const stored = async (store, key) => { const { text } = await store.getDoc(key); return key.startsWith('notes/') ? text : JSON.parse(text); };

const DAY = 864e5, DAY_BEFORE = Date.parse('2027-07-04T17:00:00Z');

module.exports = { charge, EDITS, stored, DAY, DAY_BEFORE, root, API, Demo, D, TODAY, NOON, SIM, FLOW, lately, everything, asked, parts, whole, docOf, differs, dice, put, push, stampOf, decidedToSell, CHANGES, hubTab, until, plain, sameAsFresh };
