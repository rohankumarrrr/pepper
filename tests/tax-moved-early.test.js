'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const root = path.join(__dirname, '..');
const { d1 } = require('./helpers/d1-sqlite.js');
const { FakePlaid, household } = require('./helpers/fake-plaid.js');
const { run } = require('./helpers/hub.js');
const { D1Store } = require('../api/stores/d1.js');
const BR = require('../api/brain.js');
const CN = require('../api/connections.js');
const Demo = require('../api/demo.js');
const MCP = require('../api/mcp.js');
const SYNC = require('../importers/plaid/sync-core.js');
const EV = require('../core/events.js');
const OV = require('../core/overview.js');
const T = require('../core/tax.js');

const PLAID = { clientId: 'cid', secret: 'shh', base: 'https://sandbox.plaid.com' }, SAVED = '2027-01-02T12:00:00.000Z', CASH = 5200, DUE = 300, REFUND = 900;
const MONTHS = [['feb', '2027-02-01', '2027-02-28'], ['mar', '2027-03-01', '2027-03-31'], ['apr', '2027-04-01', '2027-04-30'], ['jun', '2027-06-01', '2027-06-30']];
const UPCOMING = MCP.TOOLS.find(t => t.name === 'upcoming');
const taxEvent = amount => {
  const plan = { events: [] };
  T.applyLedgerEvents(plan, { year: 2026, net: {}, federal: { aotc: 0 }, chosenFederalRefund: amount, newYork: null, newJersey: null, otherStates: [] }, { applies: 'all', source: 'taxes/2026' });
  return plan.events[0];
};
const owed = (id, label, amount, date, name) => ({ id, label, amount: -amount, date, applies: 'all', claim: { name } });
const row = (id, date, amount, name) => ({ id, account: 'chk', date, amount, name, merchant: null, pfc: amount > 0 ? ['GOVERNMENT_AND_NON_PROFIT', 'TAX_PAYMENT'] : ['INCOME', 'INCOME_TAX_REFUND'] });
const paid = (date, amount = DUE, name = 'IRS USATAXPYMT') => row(`paid-${date}-${amount}`, date, amount, name), landed = date => row('refund', date, -REFUND, 'IRS TREAS 310 TAX REF');
const store = (id, date, amount, name) => Object.assign(row(id, date, amount, name), { pfc: ['FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES'] });
const shopping = (date, amount) => store('shopping', date, amount, 'CORNER STORE'), back = (date, amount) => store(`back-${date}`, date, -amount, 'MONEY BACK');

async function pulled(day, events, money, { only, filed } = {}) {
  const home = household(day), web = new FakePlaid(home), store = new D1Store(d1()), now = new Date(`${day}T16:00:00Z`), here = money.filter(m => m.date <= day), balance = CASH - here.reduce((n, m) => n + m.amount, 0);
  home.bank.accounts.forEach((a, k) => Object.assign(a, k ? { balance: 0, available: 0 } : { balance, available: balance }));
  home.bank.transactions = here;
  await store.migrate();
  await CN.linked({ store, call: SYNC.plaidClient({ fetchImpl: web.fetchImpl, ...PLAID }), plaid: PLAID, st: (await BR.loadPlaid(store)).st, now }, { publicToken: web.publicToken('bank'), institution: { institution_id: 'ins_1', name: 'First Bank' } });
  await store.putDoc('plans/events', JSON.stringify({ savedAt: SAVED, plan: { events } }));
  await store.putDoc('budgets/periods', JSON.stringify({ savedAt: SAVED, plan: { periods: MONTHS.filter(([id]) => !only || only.includes(id)).map(([id, start, end]) => ({ id, label: id, start, end, cashGoal: 0, plans: [{ at: start, budgets: {} }] })) } }));
  await store.putDoc('profile/assumptions', JSON.stringify({ cashApy: 0, investReturn: 0 }));
  const pull = () => BR.pull({ store, plaid: PLAID, timeZone: 'America/New_York', now, fetchImpl: web.fetchImpl, source: 'timer' });
  await pull();
  if (filed) {
    const theirs = (await store.series('transactions')).filter(t => filed[t.name]);
    await store.putDoc('budgets/txn-overrides', JSON.stringify({ overrides: Object.fromEntries(theirs.map(t => [t.id, { key: filed[t.name], by: 'you' }])) }));
    await pull();
  }
  const docs = Object.fromEntries(Object.entries(await store.getDocs()).map(([k, v]) => [k, typeof v === 'string' ? v : v.text])), series = {};
  for (const s of ['daily', 'actuals', 'balances', 'netWorth', 'transactions']) series[s] = await store.series(s);
  assert.deepStrictEqual(JSON.parse(docs['plans/events']).plan.events, events, 'the events you have are never changed');
  const P = await MCP.stateOf(docs, series, day), F = P.timeline().F, called = new Map(events.map(e => [e.label, e.id])), ours = x => called.has(x.label);
  const set = Object.fromEntries(P.periods().map(p => { const A = P.analyzePeriod(p); return [p.id, A.reserves.filter(ours).map(r => [r.date, r.reserved, r.spent, r.left]).concat(A.incoming.filter(ours).map(x => [x.date, x.amount, x.received]))]; }));
  const calendar = MCP.calendarOf(P).items.filter(x => [...called.keys()].some(l => x.title.includes(l)) && !/\((paid|arrived)\)/.test(x.title));
  return { P, set, end: F.days[F.days.length - 1].cash, ahead: F.items.filter(ours).map(x => x.amount), calendar, open: calendar.length, coming: UPCOMING.view(P).items.filter(ours).map(x => -x.amount) };
}
const oneByOne = async (list, f) => { const out = []; for (const x of list) out.push(await f(x)); return out; };
const seen = r => ({ end: r.end, ahead: r.ahead, open: r.open, coming: r.coming });

const CASES = {
  'tax you pay in March and owe in April': { event: taxEvent(-DUE), money: paid('2027-03-20'), before: '2027-03-19', since: ['2027-03-20', '2027-04-05', '2027-04-29'], end: CASH - DUE, from: 'mar', planned: 'apr', counted: ['2027-03-20', DUE, DUE, 0] },
  'a refund that lands in February and was planned for March': { event: taxEvent(REFUND), money: landed('2027-02-10'), before: '2027-02-09', since: ['2027-02-10', '2027-03-05', '2027-04-02'], end: CASH + REFUND, from: 'feb', planned: 'mar', counted: ['2027-02-10', REFUND, true] },
  'anything else you pay for in March and planned for April': { event: owed('show', 'Theater tickets', 120, '2027-04-10', 'box office'), money: paid('2027-03-20', 120, 'CITY BOX OFFICE'), before: '2027-03-19', since: ['2027-03-20', '2027-04-05', '2027-04-29'], end: CASH - 120, from: 'mar', planned: 'apr', counted: ['2027-03-20', 120, 120, 0] },
};
for (const [what, C] of Object.entries(CASES)) for (const only of [null, ['feb', 'jun']]) test(`${what} counts once, ${only ? 'between' : 'in'} budget periods: the forecast ends the same before and after the money moves`, async () => {
  const [was, ...after] = await oneByOne([C.before, ...C.since], day => pulled(day, [C.event], [C.money], { only }));
  assert.deepStrictEqual([was.end, was.ahead], [C.end, [-C.money.amount]], 'still ahead');
  after.forEach((now, k) => {
    assert.deepStrictEqual(seen(now), { end: C.end, ahead: [], open: 0, coming: [] }, `on ${C.since[k]}`);
    if (!only) assert.deepStrictEqual([now.set[C.from], now.set[C.planned]], [[C.counted], []], `on ${C.since[k]}, the month the money moved in has it, and the month it was planned for keeps nothing for it`);
  });
});

test('a payment in the month it’s due, and a refund in its own month, count as they did', async () => {
  const due = await pulled('2027-04-20', [taxEvent(-DUE)], [paid('2027-04-08')]), back = await pulled('2027-03-20', [taxEvent(REFUND)], [landed('2027-03-11')]);
  assert.deepStrictEqual([due.set.apr, due.ahead, due.end], [[['2027-04-15', DUE, DUE, 0]], [], CASH - DUE]);
  assert.deepStrictEqual([back.set.mar, back.ahead, back.end], [[['2027-03-01', REFUND, true]], [], CASH + REFUND]);
});

test('part of it paid in an earlier period comes off what’s set aside, and the rest is still ahead until it’s paid', async () => {
  const event = taxEvent(-DUE), money = [paid('2027-03-20', 100), paid('2027-04-10', 200)];
  for (const only of [null, ['feb', 'jun']]) {
    const [before, part, late, done] = await oneByOne(['2027-03-19', '2027-03-22', '2027-04-05', '2027-04-12'], day => pulled(day, [event], money, { only }));
    assert.deepStrictEqual([before.end, before.ahead], [CASH - DUE, [-DUE]]);
    for (const now of [part, late]) {
      assert.deepStrictEqual(seen(now), { end: CASH - DUE, ahead: [-200], open: 1, coming: [-200] });
      assert.match(now.calendar[0].detail || now.calendar[0].description, /\$100 of it is paid/);
      if (!only) assert.deepStrictEqual([now.set.mar, now.set.apr], [[['2027-03-20', 100, 100, 0]], [['2027-04-15', 200, 0, 200]]]);
    }
    assert.deepStrictEqual(seen(done), { end: CASH - DUE, ahead: [], open: 0, coming: [] });
    if (!only) assert.deepStrictEqual([done.set.mar, done.set.apr], [[['2027-03-20', 100, 100, 0]], [['2027-04-15', 200, 200, 0]]]);
  }
});

test('an early payment you filed in another category isn’t set aside for again, all of it or part of it', async () => {
  const [all, part] = await oneByOne([DUE, 100], amount => pulled('2027-03-22', [taxEvent(-DUE)], [paid('2027-03-20', amount)], { filed: { 'IRS USATAXPYMT': 'other' } }));
  assert.ok(all.P.S.daily.some(r => r.amount === DUE && r.key === 'other'), 'it’s in the category you picked');
  assert.deepStrictEqual([seen(all), all.set.mar, all.set.apr], [{ end: CASH - DUE, ahead: [], open: 0, coming: [] }, [], []]);
  assert.deepStrictEqual([seen(part), part.set.mar, part.set.apr], [{ end: CASH - DUE, ahead: [-200], open: 1, coming: [-200] }, [], [['2027-04-15', 200, 0, 200]]]);
});

test('two events paid to one payee, or with one name, never share a payment', async () => {
  const payee = [taxEvent(-DUE), owed('est', 'Estimated tax', 250, '2027-04-20', 'irs')], name = [owed('q1', 'Estimated tax', 250, '2027-04-15', 'irs'), owed('q2', 'Estimated tax', 250, '2027-06-15', 'irs')];
  const first = paid('2027-03-22', DUE), second = paid('2027-03-28', 250);
  const [one, both] = await oneByOne(['2027-03-24', '2027-03-30'], day => pulled(day, payee, [first, second]));
  assert.deepStrictEqual([one.end, one.ahead, one.coming, one.open], [CASH - DUE - 250, [-250], [-250], 1]);
  assert.deepStrictEqual([one.set.mar, one.set.apr], [[['2027-03-22', DUE, DUE, 0]], [['2027-04-20', 250, 0, 250]]]);
  assert.deepStrictEqual([both.end, both.ahead, both.coming, both.open], [CASH - DUE - 250, [], [], 0]);
  const quarters = [paid('2027-03-20', 250), paid('2027-06-01', 250)], [q1, q2, stillDue] = await oneByOne([['2027-03-22', quarters], ['2027-06-03', quarters], ['2027-06-03', [shopping('2027-02-20', 10), quarters[1]]]], ([day, money]) => pulled(day, name, money));
  assert.deepStrictEqual([q1.end, q1.ahead, q1.open, q1.set.apr, q1.set.jun], [CASH - 500, [-250], 1, [], [['2027-06-15', 250, 0, 250]]]);
  assert.deepStrictEqual([q2.end, q2.ahead, q2.open, q2.set.jun], [CASH - 500, [], 0, [['2027-06-15', 250, 250, 0]]]);
  assert.deepStrictEqual([stillDue.end, stillDue.ahead], [CASH - 510, [-250]], 'one payment, so one of the two is still ahead');
  const near = [owed('q1', 'Estimated tax', 250, '2027-03-13', 'irs'), owed('q2', 'Estimated tax', 200, '2027-04-16', 'irs')], together = await pulled('2027-03-30', near, [paid('2027-03-06', 250), paid('2027-03-29', 200)]);
  assert.deepStrictEqual([together.end, together.ahead, together.set.mar, together.set.apr], [CASH - 450, [], [['2027-03-13', 250, 250, 0], ['2027-03-29', 200, 200, 0]], []], 'both paid in one month');
  for (const money of [[row('a', '2027-03-20', 250, 'IRS USATAXPYMT'), row('b', '2027-03-20', 200, 'IRS USATAXPYMT')], [paid('2027-03-20', 450)]]) {
    const at = await pulled('2027-03-22', [near[0], near[1]].map((e, k) => Object.assign({}, e, { date: ['2027-04-10', '2027-04-16'][k] })), money);
    assert.deepStrictEqual([at.end, at.ahead, at.set.mar, at.set.apr], [CASH - 450, [], [['2027-03-20', 250, 250, 0], ['2027-03-20', 200, 200, 0]], []], `both paid on one day, in ${money.length === 1 ? 'one payment' : 'two'}`);
  }
});

test('of two events with one name, a late payment is for the one that’s overdue, and the next is still ahead', async () => {
  const dues = [owed('mar', 'Club dues', 250, '2027-03-28', 'rowing club'), owed('apr', 'Club dues', 250, '2027-04-28', 'rowing club')], money = [shopping('2027-02-20', 10), paid('2027-04-03', 250, 'ROWING CLUB')];
  const inApril = await pulled('2027-04-05', dues, money), between = await pulled('2027-04-05', dues, money, { only: ['feb', 'jun'] });
  for (const now of [inApril, between]) assert.deepStrictEqual([now.end, now.ahead], [CASH - 510, [-250]]);
  assert.deepStrictEqual(inApril.set.apr, [['2027-04-28', 250, 0, 250], ['2027-03-28', 250, 250, 0]]);
  const skipped = await pulled('2027-04-30', dues, [money[0], paid('2027-04-22', 250, 'ROWING CLUB')]);
  assert.deepStrictEqual(skipped.set.apr, [['2027-04-28', 250, 250, 0], ['2027-03-28', 250, 0, 250]], 'one never paid doesn’t take the next one’s payment');
  const higher = await pulled('2027-04-05', dues, [money[0], paid('2027-03-30', 290, 'ROWING CLUB')]);
  assert.deepStrictEqual([higher.end, higher.ahead, higher.set.mar, higher.set.apr], [CASH - 550, [-250], [['2027-03-28', 250, 290, -40]], [['2027-04-28', 250, 0, 250]]], 'one that cost more than planned isn’t a start on the next');
});

test('the rest of an overdue payment counts on its event, in the month you pay it', async () => {
  const fee = owed('fee', 'Club fee', 300, '2027-03-15', 'rowing club'), late = await pulled('2027-04-05', [fee], [shopping('2027-02-20', 10), paid('2027-03-10', 100, 'ROWING CLUB'), paid('2027-04-03', 200, 'ROWING CLUB')]);
  assert.deepStrictEqual([late.set.apr, late.end], [[['2027-03-15', 200, 200, 0]], CASH - 310]);
});

test('a refund that landed early is on its week once, as the deposit', async () => {
  const { P } = await pulled('2027-02-20', [taxEvent(REFUND)], [landed('2027-02-10')]), { today, S } = P;
  const week = OV.weekView({ today, from: '2027-02-10', transactions: S.transactions.concat({ id: 'in', date: '2027-02-10', amount: -REFUND, name: 'IRS TREAS 310 TAX REF', key: 'other' }), daily: S.daily, events: S.events, path: S.path, A: null });
  assert.deepStrictEqual(week.days.flatMap(d => d.items).map(i => [i.kind, i.amount]), [['buy', -REFUND]]);
});

test('a part you paid early is only that payment, not the month’s spending in the event’s category', async () => {
  const show = Object.assign(owed('show', 'Theater tickets', 200, '2027-04-10', 'box office'), { match: ['other'] });
  const now = await pulled('2027-03-25', [show], [paid('2027-03-15', 50, 'CITY BOX OFFICE'), shopping('2027-03-20', 300)], { filed: { 'CORNER STORE': 'other' } });
  assert.deepStrictEqual([now.set.mar, now.set.apr], [[['2027-03-15', 50, 50, 0]], [['2027-04-10', 150, 0, 150]]]);
});

test('when someone pays part of it back, that’s still on its way after you pay early', async () => {
  const show = Object.assign(owed('show', 'Theater tickets', 120, '2027-04-10', 'box office'), { payback: { amount: 80, from: 'Sam', by: '2027-04-12' } }), money = [paid('2027-03-20', 200, 'CITY BOX OFFICE')];
  for (const only of [null, ['feb', 'jun']]) {
    const [before, ...after] = await oneByOne(['2027-03-19', '2027-03-22', '2027-04-02', '2027-04-09'], day => pulled(day, [show], money, { only }));
    assert.strictEqual(before.end, CASH - 120);
    for (const now of after) {
      assert.deepStrictEqual([now.end, now.P.timeline().F.items.map(x => [x.date, x.amount])], [CASH - 120, [['2027-04-12', 80]]]);
      assert.deepStrictEqual(UPCOMING.view(now.P).items.filter(x => x.kind !== 'goal').map(x => [x.date, x.kind, x.amount]), [['2027-04-12', 'in', -80]]);
      if (!only) assert.deepStrictEqual([now.set.mar, now.set.apr], [[['2027-03-20', 200, 200, 0]], [['2027-04-10', -80, 0, 0]]]);
    }
  }
  const some = await pulled('2027-04-02', [show], [paid('2027-03-20', 150, 'CITY BOX OFFICE')]);
  assert.deepStrictEqual([some.end, some.ahead], [CASH - 120, [-50]], 'paid more than your share, but not all of it');
  const { today, S } = some.P, week = OV.weekView({ today, from: '2027-04-07', transactions: S.transactions, daily: S.daily, events: S.events, path: S.path, A: null });
  assert.deepStrictEqual(week.days.flatMap(d => d.items).filter(i => i.kind === 'event').map(i => i.amount), [50], 'its week says what’s left to pay');
});

test('money that comes back before the event’s day counts once too, whether someone pays you back or the payment is refunded', async () => {
  const show = Object.assign(owed('show', 'Theater tickets', 120, '2027-04-10', 'box office'), { payback: { amount: 80, from: 'Sam', by: '2027-04-12' } }), buy = date => paid(date, 200, 'CITY BOX OFFICE'), filed = { 'MONEY BACK': EV.claimKey(show), 'VENUE DOOR SALES': EV.claimKey(show) };
  const items = now => now.P.timeline().F.items.map(x => [x.date, x.amount]);
  for (const only of [null, ['feb', 'jun']]) {
    for (const [day, on] of [['2027-03-26', '2027-03-25'], ['2027-04-02', '2027-03-25'], ['2027-04-20', '2027-03-25'], ['2027-04-08', '2027-04-05']]) {
      const all = await pulled(day, [show], [buy('2027-03-20'), back(on, 80)], { only, filed });
      assert.deepStrictEqual([all.end, items(all)], [CASH - 120, []], `all of it back on ${on}, seen on ${day}`);
      if (!only && on < '2027-04-01') assert.deepStrictEqual([all.set.mar, all.set.apr], [[['2027-03-20', 120, 120, 0]], []]);
    }
    const some = await pulled('2027-04-02', [show], [buy('2027-03-20'), back('2027-03-25', 30)], { only, filed });
    assert.deepStrictEqual([some.end, items(some)], [CASH - 120, [['2027-04-12', 50]]], 'part of it back');
    const first = await pulled('2027-03-26', [show], [back('2027-03-25', 80)], { only, filed });
    assert.deepStrictEqual([first.end, items(first)], [CASH - 120, [['2027-04-10', -200]]], 'back before you paid');
    const mine = { ...show, payback: undefined }, returned = [paid('2027-03-15', 120, 'CITY BOX OFFICE'), back('2027-03-18', 120)];
    const [refunded, again] = await oneByOne([['2027-03-22', returned], ['2027-04-08', returned.concat(store('again', '2027-04-07', 120, 'VENUE DOOR SALES'))]], ([day, money]) => pulled(day, [JSON.parse(JSON.stringify(mine))], money, { only, filed }));
    assert.deepStrictEqual([refunded.end, refunded.ahead, refunded.open, again.end, again.ahead, again.open], [CASH - 120, [-120], 1, CASH - 120, [], 0], 'refunded, then paid again and filed by hand');
  }
});

test('an overdue shared cost still expects what someone pays you back', async () => {
  const show = Object.assign(owed('show', 'Theater tickets', 120, '2027-03-28', 'box office'), { payback: { amount: 80, from: 'Sam', by: '2027-04-20' } }), old = shopping('2027-02-20', 10);
  const [unpaid, now] = await oneByOne([[old], [old, paid('2027-04-03', 200, 'CITY BOX OFFICE')]], money => pulled('2027-04-05', [show], money));
  assert.deepStrictEqual([unpaid.end, unpaid.ahead, now.end, now.ahead], [CASH - 130, [-200], CASH - 130, []]);
  assert.deepStrictEqual(now.P.timeline().F.items.map(x => [x.date, x.amount]), [['2027-04-20', 80]]);
});

test('a payment you filed under an event more than 30 days ahead doesn’t keep it open for good', async () => {
  const fee = owed('gym', 'Gym fee', 200, '2027-04-10', 'iron club'), [ahead, closed, june] = await oneByOne(['2027-04-02', '2027-04-25', '2027-06-05'], day => pulled(day, [fee], [store('hand', '2027-02-20', 200, 'CITY ATHLETICS')], { filed: { 'CITY ATHLETICS': EV.claimKey(fee) } }));
  assert.ok(ahead.P.S.daily.some(r => r.date === '2027-02-20' && r.key === 'events/Gym fee'), 'it’s filed there');
  assert.deepStrictEqual([ahead.ahead, ahead.open], [[-200], 1], 'it doesn’t come off the event');
  for (const now of [closed, june]) assert.deepStrictEqual([now.end, now.ahead, now.open], [CASH - 200, [], 0]);
  assert.deepStrictEqual(june.set.jun, []);
});

test('a tax payment filed under your own smaller event settles the return with the rest of it', async () => {
  const events = [taxEvent(-3000), owed('est', 'Estimated tax', 250, '2027-01-15', 'irs')];
  const [all, small] = await oneByOne([3000, 250], amount => pulled('2027-04-12', events, [paid('2027-04-10', amount)]));
  assert.ok(all.P.S.daily.some(r => r.key === 'events/Estimated tax' && r.amount === 3000));
  assert.deepStrictEqual([all.P.S.taxPayments.map(p => p.amount), all.end, all.ahead, all.open], [[2750], CASH - 3000, [], 0]);
  assert.deepStrictEqual([small.P.S.taxPayments, small.end, small.ahead], [[], CASH - 3250, [-3000]], 'a payment the event takes whole leaves the return unpaid');
});

test('a refund you set to 0 isn’t on your calendar or in Coming up', async () => {
  const none = await pulled('2027-02-20', [Object.assign(taxEvent(REFUND), { amount: 0, kind: 'in' })], []);
  assert.deepStrictEqual([none.open, none.coming, none.set.mar], [0, [], [['2027-03-01', 0, false]]], 'it’s still on the Budget page, where you can change it');
});

const text = v => (typeof v === 'string' ? v : JSON.stringify(v)), parsed = v => JSON.parse(text(v));
function demo(day, { event, on, start, amount, others = [] } = {}) {
  const B = Demo.build(day), docs = Object.assign({}, B.docs), series = Object.assign({}, B.series), events = parsed(docs['plans/events']), money = parsed(docs['budgets/deposits']);
  events.plan.events = events.plan.events.filter(e => !/^taxes\//.test(e.source || '')).concat(event || [], others);
  money.deposits = money.deposits.filter(d => !T.isRefund(d));
  if (event && event.amount < 0) {
    money.taxPayments = [{ id: 'paid', date: on, amount: amount || -event.amount, name: 'IRS USATAXPYMT', filed: EV.claimKey(event) }];
    series.daily = series.daily.concat({ date: on, key: EV.claimKey(event), amount: amount || -event.amount, count: 1 });
  } else if (event) money.deposits = money.deposits.concat({ id: 'back', date: on, amount: event.amount, name: 'IRS TREAS 310 TAX REF', account: 'ally-checking', kind: 'tax' });
  Object.assign(docs, { 'plans/events': events, 'budgets/deposits': money });
  if (start) {
    const offer = parsed(docs[`decision/${Demo.SIM_ID}`]);
    for (const O of Object.values(offer.plan.options)) O.start = start;
    docs[`decision/${Demo.SIM_ID}`] = offer;
  }
  return { docs: Object.fromEntries(Object.entries(docs).map(([k, v]) => [k, text(v)])), series };
}
const offersOn = async (day, how) => { const D = demo(day, how), M = (await MCP.stateOf(D.docs, D.series, day)).S.models[Demo.SIM_ID]; assert.strictEqual(M.error, undefined); return Object.values(M.sims).map(s => ({ end: Math.round(s.end.nw), tax: s.rows.filter(r => !r.lead).flatMap(r => r.events).filter(e => /federal tax/.test(e.label)).map(e => e.amount) })); };

test('a job offer’s simulation counts it once too, whether the job starts after the money moves or before', async () => {
  for (const [event, on, start, later] of [[taxEvent(-DUE), '2027-03-20', '2027-04-05', '2027-04-08'], [taxEvent(REFUND), '2027-02-10', '2027-02-22', '2027-02-25']]) {
    for (const day of [on, later]) {
      const [early, onItsDay] = [await offersOn(day, { event, on, start }), await offersOn(day, { event: Object.assign({}, event, { date: on }), on, start })];
      assert.deepStrictEqual(early, onItsDay, `on ${day}, for a job from ${start}, it reads as if it had been planned for the day it moved`);
    }
  }
  const taxIn = async (day, on, amount, start) => (await offersOn(day, { event: taxEvent(-DUE), on, amount, start })).map(x => x.tax);
  assert.deepStrictEqual(await taxIn('2027-03-25', '2027-03-20', DUE, '2027-03-15'), [[-DUE], [-DUE]], 'paid after the job started, it isn’t in the balances the simulation starts from');
  assert.deepStrictEqual(await taxIn('2027-03-25', '2027-02-26', 100, '2027-03-15'), [[-200], [-200]], 'part of it was paid before the job started, so only the rest is ahead');
});

test('with a refund in early, Taxes still finds your plan up to date, and a new big expense shows on Budget at once', async () => {
  const day = '2027-03-08', plan = { events: [] }, D = demo(day);
  T.applyLedgerEvents(plan, (await MCP.stateOf(D.docs, D.series, day)).taxResult('2026'), { applies: 'all', source: 'taxes/2026' });
  const [refund, ...others] = plan.events, seed = demo(day, { event: refund, on: '2027-02-10', others });
  const R = await run(root, { seed, now: Date.parse(`${day}T17:00:00Z`), quiet: true }), pages = {};
  for (const [name, page] of Object.entries(R.ctx.Pages)) { const draw = page.render; if (draw) page.render = (el, c) => { pages[name] = c; return draw(el, c); }; }
  await R.boot();
  await R.go('#taxes');
  assert.deepStrictEqual([refund.date, R.H.S.events.find(e => e.id === refund.id).date], ['2027-03', '2027-02-10']);
  assert.ok(pages.taxes.ledgerSync(pages.taxes.taxResult('2026')).every(x => x.inSync), 'the plan still has what the estimate says');
  await R.go('#budget');
  const bc = pages.budget.budgetCtx(), p = R.H.S.periods.plan.periods.find(x => x.start <= day && x.end >= day);
  R.ctx.BudgetPage.edit(bc, E => E.add(p, true, { label: 'New laptop', amount: 500, date: p.end }));
  pages.budget.rerender();
  await R.settle();
  assert.match(R.shown(), /New laptop/);
  const stored = JSON.parse((await R.store.getDoc('plans/events')).text).plan.events, theirs = JSON.parse(seed.docs['plans/events']).plan.events;
  assert.deepStrictEqual([stored.filter(e => e.label !== 'New laptop'), stored.length], [theirs, theirs.length + 1], 'and none of the events you had changed');
});

test('Budget shows what you’ve paid early where you paid it, to look at, and the rest where it’s due, to change', async () => {
  const R = await run(root, { seed: demo('2027-03-08', { event: owed('show', 'Theater tickets', DUE, '2027-04-04', 'box office'), on: '2027-03-05', amount: 100 }), now: Date.parse('2027-03-08T17:00:00Z'), quiet: true, pressable: true });
  await R.boot();
  const panel = async period => {
    await R.go(`#budget/${period}`);
    const view = R.dom.getSel('#view'), at = /data-res="(\d+)"(?:(?!data-res=).)*Theater tickets/s.exec(view.innerHTML);
    view.querySelectorAll('[data-res]').find(b => b.dataset.res === at[1]).emit('click');
    return R.dom.getSel('#hub-insp-body').innerHTML;
  };
  const [march, april] = [await panel('2027-03-month'), await panel('2027-04-before-northwind')];
  assert.match(march, /The part you’ve paid of what’s due Apr 4/);
  assert.match(march, /data-k="total"[^>]* disabled/);
  assert.doesNotMatch(march, /Remove from your plan/);
  assert.match(april, /Left<\/span><span class="v amt">\$200/);
  assert.match(april, /Remove from your plan/);
  assert.doesNotMatch(april, /data-k="total"[^>]* disabled/);
});

test('setting up the period it’s due in sets aside only what’s left', async () => {
  const seed = demo('2027-03-08', { event: owed('show', 'Theater tickets', DUE, '2027-04-04', 'box office'), on: '2027-03-05', amount: 100 }), periods = JSON.parse(seed.docs['budgets/periods']);
  periods.plan.periods = periods.plan.periods.filter(p => p.start <= '2027-03-08');
  const R = await run(root, { seed: Object.assign(seed, { docs: Object.assign(seed.docs, { 'budgets/periods': JSON.stringify(periods) }) }), now: Date.parse('2027-03-08T17:00:00Z'), quiet: true });
  await R.boot();
  await R.go('#budget/new');
  const N = R.dom.getSel('#view').innerHTML;
  assert.match(N, /Theater tickets(?:(?!Theater tickets).)*200/s);
  assert.doesNotMatch(N, /Theater tickets(?:(?!<\/tr>|<\/li>|<\/div>).)*300/s);
});

test('Budget says a shared cost is paid early, and never that you spent less than nothing', async () => {
  const show = Object.assign(owed('show', 'Theater tickets', 120, '2027-04-04', 'box office'), { payback: { amount: 80, from: 'Sam', by: '2027-04-20' } });
  const R = await run(root, { seed: demo('2027-03-08', { event: show, on: '2027-03-05', amount: 200 }), now: Date.parse('2027-03-08T17:00:00Z'), quiet: true });
  await R.boot();
  await R.go('#budget/2027-04-before-northwind');
  const page = R.dom.getSel('#view').innerHTML;
  assert.match(page, /Theater tickets(?:(?!data-res=).)*Apr 4 · paid early/s);
  assert.doesNotMatch(page, /spent of (−|-)/);
});
