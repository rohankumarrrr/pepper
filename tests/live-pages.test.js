const test = require('node:test');
const assert = require('node:assert');
const { Demo, D, TODAY, NOON, SIM, EDITS, stored, lately, everything, docOf, put, push, stampOf, decidedToSell, hubTab, until, sameAsFresh } = require('./helpers/live.js');

const HUB = 'GET /api/hub';
const taxed = async (store, n) => Object.assign(await docOf(store, 'profile/assumptions'), { savedAt: stampOf(n), salesTax: n });
const changeTax = async (T, store, n) => { await put(store, 'profile/assumptions', await taxed(store, n)); await T.tell(['profile/assumptions']); };

test('a change that lands while the live connection is down shows once it is back, and a page with nothing new asks for nothing', async () => {
  const store = await everything(), T = await hubTab({ store });
  const nothing = await T.since(async () => T.cut());
  assert.deepStrictEqual([nothing.requests, nothing.draws], [[], 0], 'back with the same version');
  const missed = await T.since(async () => { T.net.socket = false; T.cut(); await put(store, 'profile/assumptions', await taxed(store, 1)); await T.quiet(); T.net.socket = true; });
  assert.deepStrictEqual(missed.requests, [HUB]);
  assert.ok(missed.bytes < 5000, `${missed.bytes} characters`);
  assert.strictEqual(T.S.assumptions.salesTax, 1);
  await sameAsFresh(T, store, 'after the missed change');
});

test('a live change is one small read and one redraw, and a message about no document is neither', async () => {
  const store = await everything(), T = await hubTab({ store });
  const saved = await T.since(() => changeTax(T, store, 2));
  assert.deepStrictEqual([saved.requests, saved.draws], [[HUB], 1]);
  assert.ok(saved.bytes < 5000, `${saved.bytes} characters`);
  const agents = await T.since(() => T.tell(['agent-writes']));
  assert.deepStrictEqual(agents.requests, [], 'an agent’s change that touched no document');
  const note = await T.since(async () => { await store.putDoc(`notes/${SIM}`, 'call them back', {}); await T.tell([`notes/${SIM}`]); });
  assert.deepStrictEqual([note.requests, note.draws], [[HUB], 1], 'a page can read a document of its own when it is drawn');
  assert.ok(note.bytes < 300, `${note.bytes} characters`);
  const rows = await T.since(async () => { const r = await push(store, { transactions: { upsert: [Object.assign({}, D.series.transactions.at(-1), { amount: 9.25 })] }, daily: { delete: [D.series.daily.at(-1)] } }); await T.tell(r.changed); });
  assert.deepStrictEqual([rows.requests, rows.draws], [[HUB], 1]);
  await sameAsFresh(T, store, 'after a pull');
});

test('a catch-up that fails is tried again, slower each time, and the page says it is behind until one works', async () => {
  const store = await everything(), T = await hubTab({ store });
  for (const how of ['up', 'broken', 'hang']) {
    if (how === 'up') T.net.up = false; else T.net[how] = true;
    T.R.waits.length = 0;
    await changeTax(T, store, 3);
    const tries = () => T.R.waits.filter(ms => ms >= 1000 && ms !== 20000 && ms !== 120000);
    await until(`${how}: a third try`, () => tries().length >= 3);
    assert.match(T.note(), /^Trying again/, how);
    assert.deepStrictEqual([T.status().dataset.sync, T.status().textContent, T.bar()], ['behind', 'Not up to date', true], how);
    assert.deepStrictEqual(tries().slice(0, 3), [1000, 2000, 4000], how);
    assert.ok(Math.max(...tries()) <= 60000, how);
    if (how === 'up') T.net.up = true; else T.net[how] = false;
    await until(`${how}: caught up`, () => T.S.behind === null);
    await T.quiet();
    assert.doesNotMatch(T.note(), /Trying again/, how);
  }
  await sameAsFresh(T, store, 'after the network came back');
});

test('a live connection that went quiet without closing is dropped, and coming back to the page or online checks for changes', async () => {
  const store = await everything(), T = await hubTab({ store }), healthy = T.net.sockets.length;
  await T.since(async () => T.ping());
  assert.strictEqual(T.net.sockets.length, healthy, 'a connection that answers is kept');
  T.net.answers = false;
  await changeTax(T, store, 4);
  await T.quiet();
  assert.notStrictEqual(T.S.assumptions.salesTax, 4, 'the page never heard of it');
  T.ping();
  await until('a new connection brings it', () => T.S.assumptions.salesTax === 4);
  T.net.answers = true;
  await T.quiet();
  for (const [n, event] of [[5, 'visibilitychange'], [6, 'online']]) {
    await put(store, 'profile/assumptions', await taxed(store, n));
    const back = await T.since(async () => T.R.fire(event));
    assert.deepStrictEqual([back.requests, T.S.assumptions.salesTax], [[HUB], n], event);
  }
  const idle = await T.since(async () => T.R.fire('online'));
  assert.ok(idle.bytes < 200 && idle.draws === 0, `${idle.bytes} characters, ${idle.draws} redraws`);
});

test('a page that lost its connection while the banks were being checked doesn’t go on saying so', async () => {
  const store = await lately(), T = await hubTab({ store }), hear = m => T.net.sockets.at(-1).onmessage({ data: JSON.stringify(m) });
  hear({ t: 'pull', state: 'running' });
  assert.match(T.note(), /Checking your banks/);
  T.cut();
  await T.quiet();
  assert.doesNotMatch(T.note(), /Checking your banks/);
});

test('a tab nobody is looking at reads nothing for each change, and catches up once when it is shown', async () => {
  const store = await everything(), T = await hubTab({ store });
  T.R.dom.document.visibilityState = 'hidden';
  const away = await T.since(async () => { for (const n of [7, 8, 9]) { await changeTax(T, store, n); await T.quiet(); } });
  assert.deepStrictEqual([away.requests, away.draws], [[], 0]);
  const back = await T.since(async () => T.see(true));
  assert.deepStrictEqual([back.requests, back.draws], [[HUB], 1]);
  await sameAsFresh(T, store, 'after it was shown');
});

for (const [what, { on, key, edit }] of Object.entries(EDITS)) test(`you change ${what}: it is saved, read back once, small, and the page says what a fresh load says`, async () => {
  const store = await lately();
  await decidedToSell(store);
  const T = await hubTab({ store, hash: on });
  await T.quiet();
  let read;
  const saved = await T.since(async () => { read = edit(T, 137); });
  assert.strictEqual(read(await stored(store, key)), 137);
  assert.ok(saved.requests.includes(HUB) && saved.requests.includes(`PUT /api/data/${key}`), saved.requests.join(', '));
  assert.ok(saved.bytes < 12000 && saved.draws > 0, `${saved.bytes} characters`);
  assert.deepStrictEqual(T.net.refused, []);
  await sameAsFresh(T, store, `after ${what}`);
  await T.go('#networth/cashflow');
  await sameAsFresh(T, store, `after ${what}, on Cash flow`);
});

test('a page never redraws under a field you are in: what you saved is read back once you leave it, or leave it alone for a minute', async () => {
  const focused = type => ({ tagName: 'INPUT', type, matches: sel => sel.split(',').some(s => s.trim().startsWith('input') && !s.includes(`[type="${type}"]`)) });
  const { on, edit } = EDITS['a budget line'];
  for (const [type, stays, leaves] of [['number', 58, true], ['text', 58, false], ['range', 2, false]]) {
    const store = await lately(), T = await hubTab({ store, hash: on });
    const seconds = async n => { T.R.setNow(NOON + n * 1000); await T.quiet(); }, reads = r => r.requests.filter(x => x === HUB).length;
    T.R.dom.document.activeElement = focused(type);
    const during = await T.since(async () => { T.R.fire('pointerdown'); edit(T, 289); await T.quiet(); await seconds(stays); });
    assert.ok(during.requests.includes('PUT /api/data/budgets/periods'), `${type}: saved at once`);
    assert.strictEqual(reads(during), 0, `${type}: ${stays} seconds later you are still in it`);
    const after = await T.since(async () => { if (leaves) T.R.dom.document.activeElement = null; else await seconds(stays + 3); });
    assert.deepStrictEqual([reads(after), after.draws], [1, 1], `${type}: then it catches up`);
    await sameAsFresh(T, store, `after a ${type} field`, NOON + (stays + 3) * 1000);
  }
});

test('one lost message is noticed within a few minutes, and an answered ping never passes for being up to date', async () => {
  const store = await lately(), T = await hubTab({ store }), at = T.S.syncedAt;
  await put(store, 'profile/assumptions', await taxed(store, 8.25));
  const minutes = async (from, to) => { for (let s = from * 60 + 20; s <= to * 60; s += 20) { T.R.setNow(NOON + s * 1000); T.ping(); await T.R.settle(); } };
  const before = await T.since(() => minutes(0, 2));
  assert.deepStrictEqual([before.requests, T.S.syncedAt], [[], at], 'pings alone confirm nothing');
  const noticed = await T.since(() => minutes(2, 5));
  assert.deepStrictEqual([noticed.requests, T.S.assumptions.salesTax], [[HUB], 8.25]);
  const idle = await T.since(() => minutes(5, 10));
  assert.ok(idle.requests.length <= 2 && idle.bytes < 300 && !idle.draws, `${idle.requests.length} reads, ${idle.bytes} characters, ${idle.draws} redraws`);
  T.see(false);
  assert.deepStrictEqual((await T.since(() => minutes(10, 20))).requests, [], 'and none while nobody is looking');
});

test('a window never draws an answer from the other mode: it reloads into it', async () => {
  const store = await lately(), demo = Demo.storeOn(store.db, TODAY), me = await docOf(store, 'profile/me');
  await store.putDoc('profile/me', JSON.stringify(Object.assign(me, { name: 'Morgan Lee' })), {});
  await demo.ready();
  let on = false;
  const site = new Proxy({}, { get: (t, k) => { const from = on ? demo : store, v = from[k]; return typeof v === 'function' ? v.bind(from) : v; }, has: (t, k) => k in (on ? demo : store) });
  const T = await hubTab({ store: site }), was = T.view();
  on = true;
  await T.since(() => T.tell(['imports/banks']));
  assert.ok(T.reloads() > 0);
  assert.deepStrictEqual([T.S.me.name, T.view()], ['Morgan Lee', was]);
});

test('pages never change a row they are given, so the copy a tab keeps stays what the server sent', async () => {
  const store = await everything(), T = await hubTab({ store });
  for (const n of ['daily', 'actuals', 'balances', 'netWorth', 'transactions']) for (const r of T.S[n]) Object.freeze(r);
  for (const view of ['home', 'transactions', 'budget', 'bills', 'networth', 'networth/cashflow', 'networth/investments', 'taxes', 'plans', 'simulations', 'activity', 'settings']) {
    T.W.location.hash = '#' + view;
    assert.doesNotThrow(() => T.R.H.route(), view);
    await T.R.settle();
  }
  await T.R.H.loadAll();
  await sameAsFresh(T, store, 'after every page drew');
});
