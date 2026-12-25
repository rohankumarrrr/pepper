'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { d1 } = require('./helpers/d1-sqlite.js');
const { FakePlaid, household } = require('./helpers/fake-plaid.js');
const { D1Store } = require('../api/stores/d1.js');
const BR = require('../api/brain.js');
const CN = require('../api/connections.js');
const MCP = require('../api/mcp.js');
const SYNC = require('../importers/plaid/sync-core.js');

const PLAID = { clientId: 'cid', secret: 'shh', base: 'https://sandbox.plaid.com' }, SAVED = '2027-01-02T12:00:00.000Z', CASH = 5200;
const MONTHS = [['feb', '2027-02-01', '2027-02-28'], ['mar', '2027-03-01', '2027-03-31'], ['apr', '2027-04-01', '2027-04-30'], ['may', '2027-05-01', '2027-05-31']];
const part = (date, amount = 100, more) => Object.assign({ date, amount: -amount, claim: { name: 'music school' } }, more);
const lessons = (...payments) => ({ id: 'lessons', label: 'Lessons', amount: payments.reduce((a, p) => a + p.amount, 0), date: payments[0].date, applies: 'all', payments });
const paid = (id, date, amount = 100, more) => Object.assign({ id, account: 'chk', date, amount, name: 'MUSIC SCHOOL', merchant: 'Music School', pfc: ['GENERAL_SERVICES', 'EDUCATION'] }, more);
const ON_TIME = [paid('first', '2027-03-10'), paid('second', '2027-04-10')];

async function household2027(event, money, others = []) {
  const from = '2027-02-20';
  const home = household(from), web = new FakePlaid(home), store = new D1Store(d1()), rows = home.bank.transactions = [], now = new Date(`${from}T16:00:00Z`);
  await store.migrate();
  await CN.linked({ store, call: SYNC.plaidClient({ fetchImpl: web.fetchImpl, ...PLAID }), plaid: PLAID, st: (await BR.loadPlaid(store)).st, now }, { publicToken: web.publicToken('bank'), institution: { institution_id: 'ins_1', name: 'First Bank' } });
  await store.putDoc('plans/events', JSON.stringify({ savedAt: SAVED, plan: { events: [event, ...others] } }));
  await store.putDoc('budgets/periods', JSON.stringify({ savedAt: SAVED, plan: { periods: MONTHS.map(([id, start, end]) => ({ id, label: id, start, end, cashGoal: 0, plans: [{ at: start, budgets: {} }] })) } }));
  await store.putDoc('profile/assumptions', JSON.stringify({ cashApy: 0, investReturn: 0 }));
  const events = async () => JSON.parse((await store.getDoc('plans/events')).text).plan.events;
  return {
    store, events,
    again: async id => {
      const { st, save } = await BR.loadPlaid(store), old = st.transactions[`item-1:${id}`];
      delete st.transactions[`item-1:${id}`];
      st.transactions[`item-1:${id}-again`] = Object.assign({}, old, { transaction_id: `item-1:${id}-again` });
      await save(st, '2027-03-13');
    },
    on: async (day, pulls = 3) => {
      const seen = [];
      for (const m of money) if (m.date <= day && !rows.includes(m)) rows.push(m);
      const balance = CASH - rows.reduce((a, m) => a + m.amount, 0);
      home.bank.accounts.forEach((a, k) => Object.assign(a, k ? { balance: 0, available: 0 } : { balance, available: balance }));
      for (let k = 0; k < pulls; k++) {
        await BR.pull({ store, plaid: PLAID, timeZone: 'America/New_York', now: new Date(Date.parse(`${day}T16:00:00Z`) + k * 18e5), fetchImpl: web.fetchImpl, source: 'timer' });
        const docs = Object.fromEntries(Object.entries(await store.getDocs()).map(([key, v]) => [key, typeof v === 'string' ? v : v.text])), series = {};
        for (const s of ['daily', 'actuals', 'balances', 'netWorth', 'transactions']) series[s] = await store.series(s);
        const P = await MCP.stateOf(docs, series, day), days = P.timeline().F.days, set = P.periods().map(p => [p.id, P.analyzePeriod(p)]);
        seen.push({ end: days[days.length - 1].cash, filed: Object.fromEntries(P.S.transactions.filter(t => /MUSIC/i.test(t.name)).map(t => [t.id.replace(/^plaid:item-1:/, ''), t.key])),
          left: Object.fromEntries(set.map(([id, A]) => [id, A.reserves.filter(r => r.label === 'Lessons').reduce((a, r) => a + r.left, 0)]).filter(([, v]) => v)), paid: (await events())[0].payments.map(p => !!p.paid) });
      }
      seen.forEach((s, k) => assert.deepStrictEqual(s, seen[0].paid.join() === s.paid.join() ? seen[0] : Object.assign({}, seen[0], { paid: s.paid }), `${day}: pull ${k + 1} says what the first did`));
      return seen.pop();
    },
  };
}

test('a payment filed to one part of an event stays filed to it at every later pull, and the forecast ends the same', async () => {
  const H = await household2027(lessons(part('2027-03-10'), part('2027-04-10')), ON_TIME);
  assert.deepStrictEqual(await H.on('2027-03-01'), { end: CASH - 200, filed: {}, left: { mar: 100, apr: 100 }, paid: [false, false] });
  assert.deepStrictEqual(await H.on('2027-03-12'), { end: CASH - 200, filed: { first: 'events/Lessons #1' }, left: { apr: 100 }, paid: [true, false] });
  assert.deepStrictEqual(await H.on('2027-04-12'), { end: CASH - 200, filed: { first: 'events/Lessons #1', second: 'events/Lessons #2' }, left: {}, paid: [true, true] });
});

test('a part paid late, once the next part’s payment could have come, stays that part’s, and the next is still ahead', async () => {
  const H = await household2027(lessons(part('2027-03-10'), part('2027-04-10')), [paid('late', '2027-04-02'), paid('second', '2027-04-10')]);
  const { end, filed, paid: marked } = await H.on('2027-04-05');
  assert.deepStrictEqual([end, filed, marked], [CASH - 200, { late: 'events/Lessons #1' }, [true, false]]);
  const after = await H.on('2027-04-12');
  assert.deepStrictEqual([after.end, after.filed, after.paid], [CASH - 200, { late: 'events/Lessons #1', second: 'events/Lessons #2' }, [true, true]]);
});

test('parts of different amounts each keep their own payment, and what you pay the same place later isn’t one of them', async () => {
  const H = await household2027(lessons(part('2027-03-05', 60), part('2027-03-25', 90), part('2027-04-10', 150)), [paid('a', '2027-03-05', 60), paid('b', '2027-03-24', 90), paid('c', '2027-04-09', 150), paid('books', '2027-05-03', 40)]);
  assert.deepStrictEqual(await H.on('2027-03-26'), { end: CASH - 300, filed: { a: 'events/Lessons #1', b: 'events/Lessons #2' }, left: { apr: 150 }, paid: [true, true, false] });
  assert.deepStrictEqual((await H.on('2027-04-12')).end, CASH - 300);
  const { end, filed } = await H.on('2027-05-04');
  assert.deepStrictEqual([end, filed.a, filed.b, filed.c, /^events/.test(filed.books)], [CASH - 340, 'events/Lessons #1', 'events/Lessons #2', 'events/Lessons #3', false]);
});

test('a part marked paid before Pepper kept which payment it was gets that payment back, and a later one still goes to the next part', async () => {
  const H = await household2027(lessons(part('2027-03-10', 100, { paid: true }), part('2027-04-10')), ON_TIME);
  assert.deepStrictEqual(await H.on('2027-03-12'), { end: CASH - 200, filed: { first: 'events/Lessons #1' }, left: { apr: 100 }, paid: [true, false] });
  assert.strictEqual((await H.events())[0].payments[0].tx, 'plaid:item-1:first');
  assert.deepStrictEqual((await H.on('2027-04-12')).filed, { first: 'events/Lessons #1', second: 'events/Lessons #2' });
});

test('a payment for the next part never goes to one that’s already paid and has no transaction to show', async () => {
  for (const known of [{ paid: true }, { paid: true, tx: 'plaid:item-1:gone' }]) {
    const H = await household2027(lessons(part('2027-03-10', 100, known), part('2027-04-10')), [paid('second', '2027-04-08')]);
    const { end, filed, paid: marked } = await H.on('2027-04-12');
    assert.deepStrictEqual([end, filed, marked], [CASH - 100, { second: 'events/Lessons #2' }, [true, true]]);
  }
});

test('a part marked paid with no transaction kept takes only a payment of its own amount, that no other part or event is waiting for', async () => {
  const known = part('2027-03-10', 100, { paid: true }), books = paid('books', '2027-03-02', 15);
  const small = await household2027(lessons(known, part('2027-04-10')), [books, paid('first', '2027-03-10')]);
  assert.deepStrictEqual((await small.on('2027-03-12')).filed, { books: 'other', first: 'events/Lessons #1' });
  const cash = await household2027(lessons(known, part('2027-04-10')), [paid('books', '2027-03-22', 40)]);
  assert.deepStrictEqual((await cash.on('2027-03-24')).filed, { books: 'other' });
  const both = await household2027(lessons(known, part('2027-04-10', 100, { paid: true })), [paid('second', '2027-04-08')]);
  assert.deepStrictEqual((await both.on('2027-04-12')).filed, { second: 'events/Lessons #2' });
  const violin = { id: 'violin', label: 'Violin', amount: -100, date: '2027-03-15', applies: 'all', claim: { name: 'music school' } };
  const two = await household2027(lessons(part('2027-03-05', 100, { paid: true }), part('2027-04-10')), [paid('violin', '2027-03-15')], [violin]);
  assert.deepStrictEqual((await two.on('2027-03-17')).filed, { violin: 'events/Violin' });
});

test('a payment the bank sends again under a new id keeps its part', async () => {
  const money = [paid('first', '2027-03-10')], H = await household2027(lessons(part('2027-03-10'), part('2027-04-10')), money);
  await H.on('2027-03-12');
  await H.again('first');
  assert.deepStrictEqual((await H.on('2027-03-14')).filed, { 'first-again': 'events/Lessons #1' });
  assert.strictEqual((await H.events())[0].payments[0].tx, 'plaid:item-1:first-again');
});

test('a payment you file somewhere else stays where you put it', async () => {
  const H = await household2027(lessons(part('2027-03-10'), part('2027-04-10')), ON_TIME);
  await H.on('2027-03-12');
  await H.store.putDoc('budgets/txn-overrides', JSON.stringify({ overrides: { 'plaid:item-1:first': { key: 'groceries', by: 'you' } } }));
  assert.strictEqual((await H.on('2027-03-14')).filed.first, 'groceries');
});
