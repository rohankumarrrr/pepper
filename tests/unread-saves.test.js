const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { run } = require('./helpers/hub.js');
const { d1 } = require('./helpers/d1-sqlite.js');
const root = path.join(__dirname, '..');
const API = require(path.join(root, 'api', 'handlers.js'));
const Demo = require(path.join(root, 'api', 'demo.js'));
const { D1Store } = require(path.join(root, 'api', 'stores', 'd1.js'));
const { FileStore } = require(path.join(root, 'api', 'stores', 'file.js'));
const { memfs } = require(path.join(root, 'api', 'memfs.js'));

const DAY = '2026-11-19', NOW = Date.parse(`${DAY}T17:00:00Z`), ID = Demo.SIM_ID, PLAN = `plan/${ID}`;
const KEPT = { savedAt: '2026-11-18T09:12:00.000Z', plan: { options: { fieldstone: { pay: { raise: 6 } } } } };
const FAILURES = {
  'the connection drops': () => { throw new TypeError('Failed to fetch'); },
  'Pepper answers 500': resp => resp(500, 'Pepper hit an error: D1_ERROR', 'text/plain'),
  'a sign-in page comes back': resp => resp(200, '<!doctype html><title>Sign in</title>', 'text/html'),
  'half the answer arrives': resp => resp(200, JSON.stringify(KEPT).slice(0, 40), 'application/json'),
};
const isRead = o => !o.method || o.method === 'GET';
function seed(change) {
  const B = Demo.build(DAY), docs = Object.assign({}, B.docs, { [PLAN]: KEPT });
  if (change) change(docs);
  return { docs, series: B.series };
}
async function open(data, opts) {
  const R = await run(root, Object.assign({ seed: data, now: NOW, quiet: true, page: 'app/decision.html', pathname: `/d/${ID}/` }, opts));
  R.sockets = [];
  R.ctx.WebSocket = class { constructor() { R.sockets.push(this); } };
  await R.settle();
  R.edit = async (at, value) => { if (!R.html('#levers').includes(`data-path="${at}"`)) return; R.dom.fire('change', { type: 'number', value: String(value), dataset: { path: at, kind: 'num' }, closest: () => null }); await R.settle(); };
  R.press = async act => { R.dom.fire('click', { closest: sel => (sel === '[data-act]' ? { dataset: { act } } : null) }); await R.settle(); };
  R.saves = () => R.log.filter(l => l.method === 'PUT' && l.key === PLAN);
  R.stored = async () => { const d = await R.store.getDoc(PLAN); return d && JSON.parse(d.text); };
  R.html = sel => String(R.dom.getSel(sel).innerHTML);
  return R;
}
const failing = (url, fail, state) => ({ fetch: (u, o, resp) => (u === url && isRead(o) && state.down ? fail(resp) : undefined) });

for (const [why, fail] of Object.entries(FAILURES)) {
  test(`a simulation whose saved plan can’t be read says so, shows no numbers and saves nothing over it, then opens it on Try again: ${why}`, async () => {
    const state = { down: true }, R = await open(seed(), failing(`/api/data/${PLAN}`, fail, state));
    await R.edit('options.northwind.equity.priceGrowth', 9);
    assert.deepStrictEqual(await R.stored(), KEPT, 'the saved plan is as it was left');
    assert.deepStrictEqual(R.saves(), [], 'nothing was sent to save');
    for (const id of ['#hero', '#panel-overview', '#panel-ledger', '#panel-inputs', '#levers']) assert.strictEqual(R.html(id), '', `${id} shows none of the defaults`);
    assert.strictEqual(R.dom.getSel('#problems').hidden, false);
    assert.match(R.html('#problems'), /Your saved plan couldn’t be loaded/);
    assert.match(R.html('#problems'), /data-act="retry"[^>]*>Try again</);
    assert.doesNotMatch(R.dom.getSel('#save-status').textContent, /save/i, 'the status isn’t about a save');

    await R.press('reset-yes');
    await R.press('retry');
    assert.match(R.html('#problems'), /Your saved plan couldn’t be loaded/, 'still down, it still says so');

    state.down = false;
    await R.press('retry');
    assert.strictEqual(R.dom.getSel('#problems').hidden, true);
    assert.match(R.html('#hero'), /\$/, 'the numbers are drawn');
    await R.edit('options.northwind.equity.priceGrowth', 9);
    assert.strictEqual(R.saves()[0].ifMatch, KEPT.savedAt, 'the save names the version it read');
    const now = await R.stored();
    assert.strictEqual(now.plan.options.fieldstone.pay.raise, 6, 'what was saved before is still there');
    assert.strictEqual(now.plan.options.northwind.equity.priceGrowth, 9, 'with the new change');
  });
}

for (const [why, fail] of Object.entries(FAILURES)) {
  test(`a simulation whose balances and budget can’t be read says so, shows no numbers and saves nothing, then opens on Try again: ${why}`, async () => {
    const state = { down: true }, R = await open(seed(), failing('/api/hub', fail, state)), events = async () => JSON.parse((await R.store.getDoc('plans/events')).text).plan.events;
    const before = (await events()).length;
    for (const id of ['#hero', '#panel-overview', '#panel-ledger', '#panel-inputs', '#levers']) assert.strictEqual(R.html(id), '', `${id} shows no figure`);
    assert.strictEqual(R.dom.getSel('#problems').hidden, false);
    assert.match(R.html('#problems'), /Your balances and budget couldn’t be loaded[\s\S]*data-act="retry"[^>]*>Try again</);
    assert.doesNotMatch(R.dom.getSel('#save-status').textContent, /save/i);
    await R.press('add-event');
    await R.press('reset-yes');
    assert.deepStrictEqual(R.log.filter(l => l.method === 'PUT'), [], 'nothing was sent to save');
    assert.deepStrictEqual(await R.stored(), KEPT);

    state.down = false;
    await R.press('retry');
    assert.strictEqual(R.dom.getSel('#problems').hidden, true);
    assert.match(R.html('#hero'), /\$/);
    await R.press('add-event');
    assert.strictEqual((await events()).length, before + 1, 'an added item reaches Pepper’s list');
    assert.strictEqual((await R.stored()).plan.options.fieldstone.pay.raise, 6);
  });
}

for (const [why, opts] of [['nothing is stored', {}], ['the answer is a plain 404', { fetch: (u, o, resp) => (u === `/api/data/${PLAN}` && isRead(o) ? resp(404, 'Unknown data', 'text/plain') : undefined) }]]) {
  test(`a simulation with no saved plan yet opens at its own terms and saves: ${why}`, async () => {
    const R = await open(seed(docs => { delete docs[PLAN]; }), opts);
    assert.strictEqual(R.dom.getSel('#problems').hidden, true);
    assert.match(R.html('#hero'), /\$/);
    await R.edit('options.northwind.equity.priceGrowth', 9);
    assert.strictEqual((await R.stored()).plan.options.northwind.equity.priceGrowth, 9);
  });
}

test('a live reload that can’t read the hub never writes the shared assumptions into the saved plan as its own', async () => {
  const state = { down: false }, data = seed(docs => { docs['profile/assumptions'] = Object.assign({}, docs['profile/assumptions'], { investReturn: 7.2 }); });
  const R = await open(data, failing('/api/hub', FAILURES['Pepper answers 500'], state));
  state.down = true;
  R.sockets[0].onmessage({ data: JSON.stringify({ t: 'data', keys: ['budgets/daily'] }) });
  await R.settle();
  await R.edit('options.northwind.equity.priceGrowth', 9);
  assert.strictEqual((await R.stored()).plan.global.investReturn, undefined, 'the return still follows Settings');
});

const PURCHASE = Object.entries(Demo.build(DAY).docs).find(([k]) => k.startsWith('expenses/'))[1].plan;
const GUARDED = ['budgets/periods', 'plans/events', 'profile/lots', 'profile/fidelity', 'taxes/2026/inputs', PLAN, 'expenses/desk'];
function tabStorage() {
  const kept = new Map();
  return { get length() { return kept.size; }, key: i => [...kept.keys()][i], getItem: k => (kept.has(k) ? kept.get(k) : null), setItem: (k, v) => { kept.set(k, String(v)); }, removeItem: k => { kept.delete(k); } };
}
const STORES = {
  D1: async () => { const s = new D1Store(d1()); await s.migrate(); return s; },
  demo: async () => { const db = d1(); await new D1Store(db).migrate(); const s = Demo.storeOn(db, DAY); await s.ready(); return s; },
  'the demo in a tab': async () => { const s = Demo.storeInTab(tabStorage(), DAY); await s.ready(); return s; },
  files: async () => new FileStore('/r', memfs()),
};
for (const [name, make] of Object.entries(STORES)) {
  test(`a save that doesn’t name the version it read never replaces a versioned document: ${name}`, async () => {
    const store = await make();
    await store.putDoc(`decision/${ID}`, '{}', {});
    for (const key of GUARDED) {
      const put = (savedAt, ifMatch) => API.data(store, { method: 'PUT', key, body: JSON.stringify({ savedAt, plan: key === 'expenses/desk' ? PURCHASE : {} }), ifMatch });
      const text = JSON.stringify({ savedAt: '2026-11-18T09:12:00.000Z', plan: { kept: 'work' } });
      await store.putDoc(key, text, {});
      const r = await put('2026-11-19T10:00:00.000Z', null);
      assert.strictEqual(r.status, 409, `${key} is refused`);
      assert.strictEqual(r.json.savedAt, '2026-11-18T09:12:00.000Z', 'with the version that is there');
      assert.deepStrictEqual(r.changed, []);
      assert.strictEqual((await store.getDoc(key)).text, text, `${key} is untouched`);
      assert.strictEqual((await put('2026-11-19T10:00:00.000Z', '2026-11-18T09:12:00.000Z')).status, 200, `${key} saves when it names the version`);
      await store.deleteDoc(key);
      assert.strictEqual((await put('2026-11-19T11:00:00.000Z', null)).status, 200, `${key} can still be saved the first time`);
    }
  });
}

for (const [name, make] of Object.entries(STORES)) {
  test(`of two first saves at once, or two over one version, one is kept and the other is told so: ${name}`, async () => {
    const store = await make();
    await store.putDoc(`decision/${ID}`, '{}', {});
    for (const key of GUARDED) {
      await store.deleteDoc(key);
      const plan = key === 'expenses/desk' ? PURCHASE : {}, put = (savedAt, ifMatch) => API.data(store, { method: 'PUT', key, body: JSON.stringify({ savedAt, plan }), ifMatch });
      let named = null;
      for (const hour of ['15', '16']) {
        const at = [1, 2].map(n => `2026-11-19T${hour}:00:0${n}.000Z`), both = await Promise.all(at.map(savedAt => put(savedAt, named)));
        const kept = both.findIndex(r => r.status === 200), other = both[1 - kept];
        assert.deepStrictEqual(both.map(r => r.status).sort(), [200, 409], key);
        assert.deepStrictEqual([other.json.savedAt, (await store.getDoc(key)).savedAt], [at[kept], at[kept]], `${key} holds the one that was told it saved`);
        named = at[kept];
      }
    }
  });
}

for (const [why, fail] of Object.entries(FAILURES)) {
  test(`an answer on To file isn’t saved when the answers before it can’t be read: ${why}`, async () => {
    const key = 'budgets/txn-overrides', state = { down: true };
    const R = await run(root, Object.assign({ seed: seed(docs => { docs[key] = { overrides: { t1: { key: 'groceries' }, t2: { key: 'restaurants' } } }; }), now: NOW, quiet: true }, failing(`/api/data/${key}`, fail, state)));
    const save = () => R.ctx.ReviewCard.save({ id: 't3', name: 'Corner Store', date: DAY, amount: 12 }, 'clothes');
    const stored = async () => Object.keys(JSON.parse((await R.store.getDoc(key)).text).overrides);
    await assert.rejects(save(), /Couldn’t save that\. Try again\./);
    assert.deepStrictEqual(await stored(), ['t1', 't2']);
    state.down = false;
    await save();
    assert.deepStrictEqual(await stored(), ['t1', 't2', 't3']);
  });

  test(`a journal that can’t be read offers no Edit to save over it: ${why}`, async () => {
    const cut = resp => Object.assign(resp(200, '', 'text/markdown; charset=utf-8'), { text: async () => { throw new TypeError('Failed to fetch'); } });
    const state = { down: true }, R = await run(root, Object.assign({ seed: seed(), now: NOW, quiet: true, pathname: '/' }, failing(`/api/data/notes/${ID}`, why === 'half the answer arrives' ? cut : fail, state)));
    const host = { innerHTML: '', on: {}, querySelector: sel => (host.innerHTML.includes(sel.slice(1, -1)) ? { addEventListener: (t, f) => { host.on[sel] = f; } } : null) };
    R.ctx.Kit.journal(host, ID);
    await R.settle();
    assert.match(host.innerHTML, /Your notes couldn’t be loaded/);
    assert.doesNotMatch(host.innerHTML, /data-j-edit|No notes yet/);
    state.down = false;
    host.on['[data-j-retry]']();
    await R.settle();
    assert.match(host.innerHTML, /What matters/);
    assert.match(host.innerHTML, /data-j-edit/);
  });
}
