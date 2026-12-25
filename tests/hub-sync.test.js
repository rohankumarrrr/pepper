const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { root, API, Demo, D, TODAY, SIM, lately, everything, asked, parts, whole, docOf, differs, dice, put, push, stampOf, CHANGES } = require('./helpers/live.js');
const JR = require(path.join(root, 'api/journal.js'));
const { SERIES } = require(path.join(root, 'api/stores/d1.js'));
const { Held } = require(path.join(root, 'app/sync.js'));

const RUNS = +process.env.HUB_SYNC_RUNS || 28;
function tabStorage() {
  const kept = new Map();
  return { get length() { return kept.size; }, key: i => [...kept.keys()][i] ?? null, getItem: k => (kept.has(k) ? kept.get(k) : null), setItem: (k, v) => { kept.set(k, String(v)); }, removeItem: k => { kept.delete(k); } };
}
async function everyStore() {
  const mine = await lately(), out = [[mine, 'your data'], [Demo.storeOn(mine.db, TODAY), 'demo mode'], [Demo.storeInTab(tabStorage(), TODAY), 'the demo site']];
  for (const [store] of out.slice(1)) await store.ready();
  return out;
}

let checkedDraws = 0;
async function play(seed, steps) {
  const R = dice(seed), store = await lately(), log = [];
  const versions = new Map([[await store.hubAt(), await whole(store)]]), { batch } = store.db;
  store.db.batch = async stmts => { const r = await batch(stmts), at = await store.hubAt(); if (!versions.has(at) && stmts.length > 1 && !stmts.every(s => /^\s*select/i.test(s.sql))) versions.set(at, JSON.stringify(await whole(store))); return r; };
  let build = 'v1';
  const tabs = [0, 1, 2].map(() => ({ held: new Held(), shows: null, told: new Set(), late: [], reads: 0 }));
  const hears = (tab, at, version) => { tab.told.add(at); tab.held.hear(at, version); };
  const hub = async (query, between) => {
    let once = between;
    const slow = !between ? store : new Proxy(store, { get: (t, k) => (k === 'snapshot' || k === 'journal' ? async (...a) => { const got = await t[k](...a), f = once; once = null; if (f) await f(); return got; } : typeof t[k] === 'function' ? t[k].bind(t) : t[k]) });
    return JSON.parse((await API.hub(slow, asked(query, build))).raw);
  };
  const draw = tab => {
    tab.shows = tab.held.fresh(); tab.held.drew();
    const then = versions.get(tab.shows.at), why = then && differs(parts(tab.shows), typeof then === 'string' ? JSON.parse(then) : then, 'the tab');
    assert.ok(!why, `seed ${seed}, tab ${tabs.indexOf(tab)}: it drew a mix, not the data as it was at the version it says. ${why}. After: ${log.join('; ')}`);
    if (then) checkedDraws++;
  };
  const catchUp = async (tab, between, fails) => {
    if (tab.held.payload && !tab.held.due()) return;
    const ask = tab.held.ask(), got = await hub(ask.query, between);
    if (fails) { ask.failed(); return; }
    tab.reads++;
    if (!tab.held.take(got)) tab.held.take(await hub(''));
    if (tab.held.undrawn) draw(tab);
  };
  const change = async n => { const what = R.pick(Object.keys(CHANGES)); log.push(what); await CHANGES[what](store, R, n); };
  const saveOwn = async (tab, n, meanwhile) => {
    const key = R.pick(['profile/alerts', 'profile/rewards']), doc = tab.shows.docs[key];
    doc.mine = n;
    log.push(`tab ${tabs.indexOf(tab)} saves ${key}`);
    if (meanwhile) await meanwhile();
    const { at } = (await put(store, key, doc)).json;
    if (R.chance(0.2)) await change(n);
    hears(tab, at);
    if (R.chance(0.5)) hears(tab, at);
  };
  const matches = async (tab, when) => {
    const why = differs(parts(tab.shows), await whole(store), 'the tab');
    assert.ok(!why, `seed ${seed}, tab ${tabs.indexOf(tab)}, ${when}: what the tab shows isn't what a fresh load gives. ${why}. After: ${log.join('; ')}`);
  };
  const check = async (tab, when) => {
    hears(tab, await store.hubAt(), build);
    for (let k = 0; tab.held.due(); k++) { assert.ok(k < 3, 'it settles'); await catchUp(tab); }
    await matches(tab, when);
  };
  for (const tab of tabs) await catchUp(tab);
  for (let n = 1; n <= steps; n++) {
    const own = R.chance(0.25) ? R.pick(tabs) : null;
    if (own) await saveOwn(own, n, async () => {
      if (R.chance(0.3)) await change(n);
      if (R.chance(0.2)) { own.held.doubt(); await catchUp(own); }
    });
    else await change(n);
    if (R.chance(0.05)) { build = `v${n + 1}`; log.push('a deploy'); }
    const at = await store.hubAt();
    for (const tab of tabs) {
      if (R.chance(0.15)) tab.held.doubt();
      if (R.chance(0.1)) hears(tab, at, build);
      for (const old of tab.late.splice(0)) hears(tab, old);
      if (R.chance(0.35)) continue;
      if (R.chance(0.2)) { tab.late.push(at); continue; }
      hears(tab, at);
      if (R.chance(0.2)) hears(tab, at);
      if (R.chance(0.6)) await catchUp(tab, R.pick([null, null, () => change(1000 + n), () => saveOwn(tab, 1000 + n)]), R.chance(0.15));
    }
    const now = await store.hubAt();
    for (const tab of tabs) if (tab.told.has(now) && !tab.held.due()) await matches(tab, `told of the latest version and with nothing due, after ${n} changes`);
    if (R.chance(0.15)) await check(R.pick(tabs), `after ${n} changes`);
  }
  for (const tab of tabs) await check(tab, 'at the end');
  return tabs.reduce((a, t) => a + t.reads, 0);
}
for (const part of [0, 1, 2, 3]) test(`after any changes, and messages lost, late or twice, a tab that catches up shows exactly what a fresh load gives (${part + 1} of 4)`, async () => {
  let reads = 0;
  for (let seed = part; seed < RUNS; seed += 4) reads += await play(seed + 1, 24);
  assert.ok(reads > 100 && checkedDraws > reads / 2, `${reads} catch-ups, ${checkedDraws} draws checked against the version they name`);
});

test('a catch-up reads only what changed, and answers in a few bytes when nothing did', async () => {
  const store = await everything(), full = (await API.hub(store, { build: 'v1' })).raw, tab = new Held();
  tab.take(JSON.parse(full)); tab.drew();
  const answer = async () => { tab.doubt(); return (await API.hub(store, asked(tab.ask().query, 'v1'))).raw; };
  assert.ok((await answer()).length < 120, 'nothing new');
  const doc = await docOf(store, 'profile/alerts');
  doc.savedAt = stampOf(0);
  await put(store, 'profile/alerts', doc);
  const one = JSON.parse(await answer());
  assert.deepStrictEqual([Object.keys(one.docs), one.rows, one.keys, one.expenses], [['profile/alerts'], {}, undefined, undefined]);
  await push(store, { transactions: { upsert: [Object.assign({}, D.series.transactions.at(-1), { amount: 1 })] } });
  const two = await answer(), { rows } = JSON.parse(two), month = TODAY.slice(0, 7);
  assert.deepStrictEqual([Object.keys(rows), rows['budgets/transactions'].from, rows['budgets/transactions'].to], [['budgets/transactions'], month, month]);
  assert.ok(two.length < full.length / 10, `${two.length} of ${full.length} characters`);
});

test('a version the server can’t answer from gets a whole load: another deploy, another database, one ahead of it, none', async () => {
  const store = await lately(), { at } = JSON.parse((await API.hub(store, { build: 'v1' })).raw), [id, n] = at.split('.');
  const isWhole = async o => Object.keys(JSON.parse((await API.hub(store, Object.assign({ build: 'v1', held: 'v1', since: at }, o))).raw).series || {}).length === 5;
  assert.strictEqual(await isWhole({}), false);
  for (const o of [{ held: 'v0' }, { held: null }, { since: `other.${n}` }, { since: `${id}.${+n + 1}` }, { since: 'x' }, { since: null }]) assert.strictEqual(await isWhole(o), true, JSON.stringify(o));
  const demo = Demo.storeOn(store.db, TODAY);
  await demo.ready();
  const first = JSON.parse((await API.hub(demo, { build: 'v1', held: 'v1', since: at })).raw);
  assert.deepStrictEqual([first.docs['profile/me'].name, first.demo], ['Jordan Avery', true], 'demo mode starts from its own whole load, and says so');
  assert.strictEqual(JSON.parse((await API.hub(store, { build: 'v1', held: 'v1', since: at })).raw).demo, false);
  await demo.putDoc('budgets/bills', '{"bills":[]}', {});
  assert.ok(JSON.parse((await API.hub(demo, { build: 'v1', held: 'v1', since: first.at })).raw).series, 'a demo change is a whole load');
});

test('no route reads the journal, and each save writes one row for it', async () => {
  const store = await lately(), count = async () => (await store.db.prepare('SELECT COUNT(*) AS n FROM blobs').first()).n, before = await count();
  assert.notStrictEqual((await API.data(store, { method: 'GET', key: JR.KEY })).status, 200);
  await store.upsertSeries('daily', D.series.daily.slice(-250));
  assert.strictEqual(await count(), before, 'the same row each time');
});

test('a refused save leaves the version where it was, and one that lands moves it once, wherever Pepper keeps its data', async () => {
  const n = at => +at.split('.')[1];
  for (const [store, where] of await everyStore()) for (const key of ['plans/events', 'taxes/2026/inputs', 'budgets/periods']) {
    const doc = await docOf(store, key), first = stampOf(0);
    const save = (ifMatch, savedAt = stampOf(1)) => API.data(store, { method: 'PUT', key, body: JSON.stringify(Object.assign({}, doc, { savedAt })), ifMatch });
    assert.strictEqual((await save(doc.savedAt, first)).status, 200, `${where}, ${key}`);
    const before = await store.hubAt();
    for (const wrong of ['2020-01-01T00:00:00.000Z', null]) assert.deepStrictEqual([(await save(wrong)).status, await store.hubAt()], [409, before], `${where}, ${key}, naming ${wrong}`);
    const both = await Promise.all([save(first), save(first)]), won = both.find(r => r.status === 200), at = await store.hubAt();
    assert.deepStrictEqual([both.map(r => r.status).sort(), n(at), won.json.at], [[200, 409], n(before) + 1, at], `${where}, ${key}, saved twice at once`);
  }
});

test('two documents saved together move the version once, with both, and not at all when either has changed since it was read', async () => {
  const keys = [`decision/${SIM}`, `plan/${SIM}`];
  for (const [store, where] of await everyStore()) {
    const read = await Promise.all(keys.map(async k => (await store.getDoc(k)).text)), before = await store.hubAt(), next = read.map(text => JSON.stringify(Object.assign(JSON.parse(text), { savedAt: stampOf(0) })));
    const save = was => store.saveDocsTogether(keys.map((key, i) => ({ key, text: next[i], was: was[i] })));
    for (const was of [['other', read[1]], [read[0], 'other'], [read[0], null]]) assert.deepStrictEqual([await save(was), await store.hubAt()], [{ conflict: true }, before], where);
    assert.deepStrictEqual(await save(read), { ok: true }, where);
    const [id, n] = before.split('.');
    assert.strictEqual(await store.hubAt(), `${id}.${+n + 1}`, where);
    const got = JSON.parse((await API.hub(store, { since: before })).raw);
    if (!store.demo) assert.deepStrictEqual(Object.keys(got.docs).sort(), keys);
    assert.deepStrictEqual(keys.map(k => got.docs[k]), next.map(t => JSON.parse(t)), where);
  }
});

test('a demo built again is another version, so a page open on the old one loads the new one whole', async () => {
  for (const [store, where] of (await everyStore()).slice(1)) {
    const { at } = JSON.parse((await API.hub(store, {})).raw), id = at.split('.')[0];
    await store.ready(true);
    assert.notStrictEqual((await store.hubAt()).split('.')[0], id, where);
    assert.ok(JSON.parse((await API.hub(store, { since: at })).raw).series, where);
  }
});

test('code that changes a document or a row without telling the journal fails, by name', async () => {
  const { db } = await lately();
  for (const [sql, part] of [["UPDATE docs SET body = '{}' WHERE key = 'plans/events'", 'plans/events'], ["DELETE FROM docs WHERE key = 'plans/events'", 'plans/events'], ['DELETE FROM daily', 'series/daily/2026-1'], ["UPDATE transactions SET date = '2025-01-02' WHERE id = (SELECT id FROM transactions LIMIT 1)", 'series/transactions/20'], ["INSERT INTO net_worth (date, net_worth) VALUES ('2020-01-01', 1)", 'series/netWorth/2020-01']]) {
    const heard = new RegExp(`^${part}.*D1Store\\.write`);
    await assert.rejects(db.batch([db.prepare(sql)]), { message: heard }, sql);
    await assert.rejects(db.batch([JR.stamp(db, ['decisions']), db.prepare(sql)]), { message: heard }, `${sql}, stamped as something else`);
  }
  assert.deepStrictEqual(Object.keys(SERIES).filter(n => !SERIES[n].dated), [], 'every series says which column dates its rows');
});
