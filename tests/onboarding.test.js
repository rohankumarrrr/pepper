'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { d1 } = require('./helpers/d1-sqlite.js');
const { FakePlaid, household, addDays } = require('./helpers/fake-plaid.js');
const { D1Store } = require('../api/stores/d1.js');
const BR = require('../api/brain.js');
const API = require('../api/handlers.js');
const CN = require('../api/connections.js');
const SYNC = require('../importers/plaid/sync-core.js');

const TODAY = '2026-06-15', NOW = new Date(`${TODAY}T16:00:00Z`);
const BANKS = { bank: ['ins_1', 'First Bank'], card: ['ins_2', 'Summit'], invest: ['ins_3', 'Index Funds'] };

async function person(more) {
  const home = household(TODAY), web = new FakePlaid(Object.assign({}, home, more)), store = new D1Store(d1());
  await store.migrate();
  const plaid = { clientId: 'cid', secret: 'shh', base: 'https://sandbox.plaid.com' };
  const ctx = o => Object.assign({ store, plaid, timeZone: 'America/New_York', now: NOW, fetchImpl: web.fetchImpl, source: 'timer' }, o);
  const connect = async bank => CN.linked({ store, call: SYNC.plaidClient({ fetchImpl: web.fetchImpl, ...plaid }), plaid, st: (await BR.loadPlaid(store)).st, now: NOW }, { publicToken: web.publicToken(bank), institution: { institution_id: BANKS[bank][0], name: BANKS[bank][1] } });
  const doc = async key => JSON.parse((await store.getDoc(key)).text);
  return { home, web, store, plaid, ctx, connect, doc, pull: o => BR.pull(ctx(o)) };
}

test('an empty Pepper opens, and says what it needs first: keys, then a bank', async () => {
  const p = await person();
  const hub = JSON.parse((await API.hub(p.store)).raw);
  assert.deepStrictEqual([hub.docs.decisions, hub.docs['profile/me'], hub.docs['profile/accounts'].accounts], [[], { name: '' }, []]);
  assert.strictEqual((await BR.ready(p.store, null)).needs, 'keys');
  assert.strictEqual((await BR.ready(p.store, p.plaid)).needs, 'bank');
});

test('connecting three banks fills everything in: accounts, balances, spending, pay, statements and funds', async () => {
  const p = await person();
  for (const b of ['bank', 'card', 'invest']) await p.connect(b);
  const r = await p.pull();
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual((await p.doc('profile/accounts')).accounts.map(a => [a.name, a.bucket]), [['First Bank Everyday Checking', 'cash'], ['First Bank High Yield Savings', 'cash'], ['Summit Rewards Card', 'card'], ['Index Funds Individual', 'brokerage'], ['Index Funds Roth IRA', 'roth']]);
  const nw = await p.store.series('netWorth');
  assert.strictEqual(nw[nw.length - 1].net_worth, 3200 + 8400 - 410.55 + 5000 + 2500);
  const may = Object.fromEntries((await p.store.series('actuals')).filter(a => a.month === '2026-05').map(a => [a.cat, a.actual]));
  assert.strictEqual(may.rent, 1450);
  assert.ok(may.restaurants > 100 && may.groceries > 200 && may.commute > 0, JSON.stringify(may));
  const li = await p.doc('imports/banks');
  assert.strictEqual(li.incomeByMonth['2026-05'].pay, 4800);
  assert.deepStrictEqual(li.statements.map(s => [s.balance, s.closedOn]), [[380, '2026-06-05']]);
  assert.strictEqual((await p.doc('imports/holdings')).holdings.length, 2);
  const text = JSON.stringify(Object.values(await p.store.getDocs()));
  assert.ok(!text.includes('access-sandbox') && !text.includes('shh'));
});

test('a disconnected bank stops counting, and connecting it again picks up where it left off, with no row twice', async () => {
  const p = await person(), first = await p.connect('bank');
  await p.connect('card');
  await p.pull();
  const rows = async () => (await p.store.series('transactions')).length, before = await rows(), named = (await p.doc('profile/accounts')).accounts.map(a => a.id);
  await BR.disconnect(p.ctx(), first.item_id);
  await p.pull({ source: 'relabel' });
  const closed = (await p.doc('profile/accounts')).accounts.filter(a => a.active === false).map(a => a.id);
  assert.deepStrictEqual(closed, named.slice(0, 2));
  assert.strictEqual(await rows(), before, 'what the bank already sent stays');
  const again = await p.connect('bank');
  assert.notStrictEqual(again.item_id, first.item_id);
  await p.pull();
  assert.deepStrictEqual((await p.doc('profile/accounts')).accounts.map(a => [a.id, a.active]), named.map(id => [id, true]));
  assert.strictEqual(await rows(), before);
});

test('a changed Plaid secret never loses the bank access the old one locked, and says how to go on', async () => {
  const p = await person(), first = await p.connect('bank'), other = Object.assign({}, p.plaid, { secret: 'new' });
  await p.connect('card');
  await p.pull();
  const kept = await CN.tokens(p.store, p.plaid), link = CN.linked({ store: p.store, call: SYNC.plaidClient({ fetchImpl: p.web.fetchImpl, ...other }), plaid: other, st: {}, now: NOW }, { publicToken: p.web.publicToken('invest') });
  p.web.asked.length = 0;
  await assert.rejects(link, /Put the old PLAID_SECRET back/);
  await assert.rejects(p.pull({ plaid: other }), /disconnect each bank on Accounts/);
  assert.deepStrictEqual(p.web.asked, [], 'nothing is asked of Plaid, so no connection is used up');
  assert.deepStrictEqual(await CN.tokens(p.store, p.plaid), kept, 'the old secret still opens both');
  assert.strictEqual((await p.pull()).ok, true);

  await BR.disconnect(p.ctx({ plaid: other }), first.item_id);
  assert.deepStrictEqual(await CN.tokens(p.store, p.plaid), kept, 'the bank still connected keeps its access');
  await BR.disconnect(p.ctx({ plaid: other }), (await CN.itemsOf(p.store))[0].item_id);
  assert.deepStrictEqual([await CN.itemsOf(p.store), await CN.tokens(p.store, other)], [[], {}], 'with every bank disconnected, the new secret starts fresh');
});

test('connecting the same login twice is refused, and its extra token is given back', async () => {
  const p = await person();
  await p.connect('bank');
  await p.pull();
  await assert.rejects(p.connect('bank'), /already connected/);
  assert.strictEqual((await CN.itemsOf(p.store)).length, 1);
  assert.ok(p.web.asked.includes('/item/remove'));
});

test('while older transactions are still arriving, Pepper says so and doesn\'t ask about old rows', async () => {
  const home = household(TODAY), late = addDays(TODAY, -30);
  const p = await person({ bank: Object.assign({}, home.bank, { transactions: home.bank.transactions.slice().sort((a, b) => (a.date < b.date ? 1 : -1)).map(t => Object.assign({}, t, { arrives: t.date >= late ? 1 : 2 })) }) });
  await p.connect('bank');
  for (const it of p.web.items.values()) it.ready = 1;
  const r = await p.pull();
  assert.deepStrictEqual(r.summary.arriving, ['First Bank']);
  assert.strictEqual((await p.doc('imports/connections')).connections[0].arriving, true);
  for (const it of p.web.items.values()) it.ready = Infinity;
  const done = await p.pull();
  assert.deepStrictEqual(done.summary.arriving || [], []);
  assert.ok((await p.store.series('transactions')).some(t => t.date < late));
  assert.ok((await p.doc('imports/review')).ask.every(t => t.date >= addDays(TODAY, -60)));
});

test('a bank that wants a new sign-in is marked, and what it sent stands', async () => {
  const p = await person();
  await p.connect('bank');
  await p.pull();
  const nw = (await p.store.series('netWorth')).slice(-1)[0].net_worth;
  for (const it of p.web.items.values()) it.login = true;
  await p.pull({ now: new Date(NOW.getTime() + 864e5) });
  assert.strictEqual((await p.doc('imports/connections')).connections[0].state, 'login');
  assert.strictEqual((await p.store.series('netWorth')).slice(-1)[0].net_worth, nw);
});

test('a second pull with nothing new changes nothing', async () => {
  const p = await person();
  for (const b of ['card', 'invest']) await p.connect(b);
  await p.pull();
  const r = await p.pull({ now: new Date(NOW.getTime() + 60e3) });
  assert.deepStrictEqual([r.unchanged, r.changed.filter(k => k !== 'imports/connections')], [true, []]);
});
