'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { REFUND, OWED, PLACES, owingNewYork, event, estimateMoves, dashboard, budgetPage } = require('./helpers/tax-events.js');
const { d1 } = require('./helpers/d1-sqlite.js');
const { FakePlaid, household } = require('./helpers/fake-plaid.js');
const { D1Store } = require('../api/stores/d1.js');
const BR = require('../api/brain.js');
const CN = require('../api/connections.js');
const ICAL = require('../api/ical.js');
const MCP = require('../api/mcp.js');
const SYNC = require('../importers/plaid/sync-core.js');
const B = require('../core/budget.js');
const T = require('../core/tax.js');

const EXTRA = { applies: 'all', source: 'taxes/2026' };

for (const [what, typed] of [['an amount', { [REFUND]: 1310, [OWED]: -145 }], ['a 0', { [REFUND]: 0, [OWED]: 0 }]]) {
  test(`${what} typed over a refund and over money owed is saved the same from every place, and stays when the estimate moves`, async () => {
    const saved = {};
    for (const [place, type] of Object.entries(PLACES)) {
      const W = await owingNewYork(), both = async () => [await event(W, REFUND), await event(W, OWED)], amounts = list => list.map(e => e.amount), was = await both();
      assert.deepStrictEqual(was.map(e => [e.amount < 0, 'kind' in e]), [[false, false], [true, false]], 'the estimates, not touched yet');
      await type(W, typed);
      saved[place] = await both();
      assert.deepStrictEqual(amounts(saved[place]), Object.values(typed), place);
      await estimateMoves(W);
      assert.deepStrictEqual(amounts(await both()), Object.values(typed), `typed on ${place}, they stay`);
    }
    const [first, ...rest] = Object.values(saved);
    for (const both of rest) assert.deepStrictEqual(both, first);
  });
}

test('an emptied amount box is nothing typed, on the dashboard and on the Budget page', async () => {
  const W = await owingNewYork();
  const both = async () => [await event(W, REFUND), await event(W, OWED)], was = await both(), D = await dashboard(W);
  for (const id of [REFUND, OWED]) await D.edit(id, 'amount', '');
  const B = await budgetPage(W);
  for (const id of [REFUND, OWED]) await B.type(id, '');
  assert.deepStrictEqual(await both(), was);
});

test('a new amount after a typed 0 goes the way the event did', async () => {
  const W = await owingNewYork(), now = async () => [(await event(W, REFUND)).amount, (await event(W, OWED)).amount];
  for (const [place, first] of [['the MCP server', 265], ['the Budget page', 275]]) {
    await PLACES[place](W, { [REFUND]: 0, [OWED]: 0 });
    assert.deepStrictEqual(await now(), [0, 0], place);
    await PLACES[place](W, { [REFUND]: first + 700, [OWED]: first });
    assert.deepStrictEqual(await now(), [first + 700, -first], place);
  }
});

test('a month picked on the dashboard stays when the estimate moves, for a refund and for money owed', async () => {
  for (const [refund, payment] of [['2027-04', '2027-03'], ['2027-06', '2027-05']]) {
    const W = await owingNewYork(), R = await dashboard(W);
    await R.edit(REFUND, 'date', refund);
    await R.edit(OWED, 'date', payment);
    const taxes = await estimateMoves(W);
    assert.deepStrictEqual([(await event(W, REFUND)).date, (await event(W, OWED)).date], [refund, payment]);
    const said = () => String(taxes.dom.getSel('#view').innerHTML);
    await taxes.go('#taxes');
    assert.ok(said().includes('Plan has a date you picked') && said().includes('Use the estimate'), 'Taxes says whose date it is');
  }
});

test('an amount typed for a refund isn’t kept once money is owed, nor one typed the other way round', () => {
  const federal = (typed, estimate) => { const events = [{ id: 'tr', agency: 'federal', date: typed.amount < 0 || typed.kind === 'out' ? '2027-04-15' : '2027-03', ...typed, ...EXTRA }]; const { amount, kind } = T.applyLedgerEvents({ events }, { ...owed, chosenFederalRefund: estimate, newJersey: null }, EXTRA).events[0]; return [amount, kind]; };
  for (const amount of [900, 0]) assert.deepStrictEqual([federal({ amount, kind: 'in' }, 520), federal({ amount, kind: 'in' }, -210)], [[amount, 'in'], [-210, undefined]]);
  for (const amount of [-90, 0]) assert.deepStrictEqual([federal({ amount, kind: 'out' }, -210), federal({ amount, kind: 'out' }, 520)], [[amount, 'out'], [520, undefined]]);
});

const NJ = 300, owed = { year: 2026, net: {}, federal: { aotc: 0 }, chosenFederalRefund: 0, newYork: null, newJersey: { tax: 390, creditForNY: 0, withheld: 90, balanceDue: NJ }, otherStates: [] };
const month = d => ({ id: d.slice(0, 7), label: d.slice(0, 7), start: `${d.slice(0, 7)}-01`, end: new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7), 0)).toISOString().slice(0, 10), cashGoal: 0, opening: { asOf: `${d.slice(0, 7)}-01`, accounts: {} }, plans: [{ at: `${d.slice(0, 7)}-01`, budgets: {} }] });
async function paidFromTheBank(due, paid, today) {
  const home = household(today), web = new FakePlaid(home), store = new D1Store(d1()), PLAID = { clientId: 'cid', secret: 'shh', base: 'https://sandbox.plaid.com' }, plan = T.applyLedgerEvents({ events: [] }, owed, EXTRA);
  if (due) plan.events[0].date = due;
  T.applyLedgerEvents(plan, owed, EXTRA);
  await store.migrate();
  await store.putDoc('plans/events', JSON.stringify({ plan }));
  await store.putDoc('budgets/periods', JSON.stringify({ plan: { periods: [month(plan.events[0].date)] } }));
  if (paid) home.bank.transactions.push({ id: 'nj', account: 'chk', date: paid, amount: NJ, name: 'NJ DIV OF TAXATION WEB PMT', pfc: ['GOVERNMENT_AND_NON_PROFIT', 'TAX_PAYMENT'] });
  await CN.linked({ store, call: SYNC.plaidClient({ fetchImpl: web.fetchImpl, ...PLAID }), plaid: PLAID, st: {}, now: new Date(`${today}T16:00:00Z`) }, { publicToken: web.publicToken('bank'), institution: { institution_id: 'ins_1', name: 'First Bank' } });
  await BR.pull({ store, plaid: PLAID, timeZone: 'America/New_York', now: new Date(`${today}T16:00:00Z`), fetchImpl: web.fetchImpl, source: 'timer' });
  const series = Object.fromEntries(await Promise.all(['daily', 'actuals', 'balances', 'netWorth', 'transactions'].map(async n => [n, await store.series(n)])));
  const P = await MCP.stateOf(await store.getDocs(), series, today), A = P.analyzePeriod(P.S.periods.plan.periods.find(p => p.id === month(plan.events[0].date).id));
  const { spent, left } = A.reserves.find(r => r.id === 'tnj');
  return { spent, left, elsewhere: A.lines.find(l => l.key === 'oneTime').spent, P };
}
for (const [what, due, paid, today] of [
  ['before its new day', '2027-05-10', '2027-05-06', '2027-05-21'],
  ['on its new day, posting two days later', '2027-05-10', '2027-05-12', '2027-05-21'],
  ['in a month picked for it', '2027-05', '2027-05-24', '2027-05-28'],
  ['on Apr 15, posting the day after', null, '2027-04-16', '2027-04-20'],
  ['on a day picked before the return could be filed', '2027-01-06', '2027-01-06', '2027-01-14'],
]) {
  test(`a New Jersey payment made ${what} counts toward the money set aside for it`, async () => {
    const { spent, left, elsewhere } = await paidFromTheBank(due, paid, today);
    assert.deepStrictEqual({ spent, left, elsewhere }, { spent: NJ, left: 0, elsewhere: 0 });
  });
}

test('of two events with one name, a payment counts toward the one whose days it’s in, and a late one is never lost', () => {
  const claimKeys = ['events/Estimated tax'], reserves = [{ id: 'first', from: '2027-04-01', to: '2027-04-10' }, { id: 'second', from: '2027-04-11', to: '2027-04-25' }].map(r => ({ ...r, match: claimKeys, claimKeys }));
  const lineOn = date => B.lineOf({ date, key: claimKeys[0] }, { start: '2027-04-01', end: '2027-04-30', reserves });
  assert.deepStrictEqual(['2027-04-08', '2027-04-19', '2027-04-28'].map(lineOn), ['reserve:first', 'reserve:second', 'reserve:first']);
});

test('a New Jersey payment moved to a later day is on the calendar until that day, not overdue since Apr 15', async () => {
  const onCalendar = async due => { const { P } = await paidFromTheBank(due, null, '2027-04-20'), { start, end, title } = ICAL.view(P, () => []).items.find(x => x.uid === 'event-tnj'); return [start, end, /overdue/.test(title)]; };
  assert.deepStrictEqual(await onCalendar('2027-05-10'), ['2027-02-15', '2027-05-10', false]);
  assert.deepStrictEqual(await onCalendar('2027-05'), ['2027-02-15', '2027-05-31', false]);
  assert.deepStrictEqual(await onCalendar(null), ['2027-04-20', undefined, true], 'one not moved is overdue');
});
