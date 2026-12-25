'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { answers } = require('./helpers/answers.js');
const { d1 } = require('./helpers/d1-sqlite.js');
const { FakePlaid, household } = require('./helpers/fake-plaid.js');
const root = path.join(__dirname, '..');
const { D1Store } = require(path.join(root, 'api', 'stores', 'd1.js'));
const API = require(path.join(root, 'api', 'handlers.js'));
const BR = require(path.join(root, 'api', 'brain.js'));
const CN = require(path.join(root, 'api', 'connections.js'));
const Demo = require(path.join(root, 'api', 'demo.js'));
const MCP = require(path.join(root, 'api', 'mcp.js'));
const SYNC = require(path.join(root, 'importers', 'plaid', 'sync-core.js'));
const AL = require(path.join(root, 'core', 'alerts.js'));
const CF = require(path.join(root, 'core', 'cashflow.js'));
const FC = require(path.join(root, 'core', 'forecast.js'));
const OV = require(path.join(root, 'core', 'overview.js'));
const T = require(path.join(root, 'core', 'tax.js'));

const FILED = '2027-02-09', REFUND = 2140, NJ = 610, IRS = 1320, UNTIL = '2027-05-31', OPENING = 1450;
const refund = { id: 'r', date: '2027-03-02', amount: REFUND, name: 'IRS TREAS 310 TAX REF', kind: 'tax', account: 'chk' };
const newJersey = { id: 'n', date: '2027-03-09', amount: NJ, name: 'NJ DIV TAXATION', account: 'chk' }, irs = { id: 'i', date: '2027-03-16', amount: IRS, name: 'IRS USATAXPYMT', account: 'chk' };
const back = { id: 'tr', label: '2026 federal tax refund', date: '2027-03', amount: REFUND, source: 'taxes/2026', applies: 'both' }, owesIRS = Object.assign({}, back, { label: '2026 federal tax due', date: '2027-04', amount: -IRS });
const owesNJ = { id: 'tnj', label: '2026 NJ tax due', date: '2027-04', amount: -NJ, source: 'taxes/2026', applies: 'both' };

function simulate(today, { opening = OPENING, settings = {}, events = [back, owesNJ], filedOn = FILED, money = [refund, newJersey, irs] } = {}) {
  const has = id => events.some(e => e.id === id), landed = money.filter(x => x.date <= today);
  const deposits = landed.filter(x => x.kind === 'tax' || x.kind === 'payroll'), taxPayments = landed.filter(x => (x === newJersey && has('tnj')) || (x.name === irs.name && events.includes(owesIRS)));
  const balance = opening + (events.includes(back) ? deposits.filter(x => x.kind === 'tax').reduce((a, x) => a + x.amount, 0) : 0) - taxPayments.reduce((a, x) => a + x.amount, 0);
  const ctx = { today, until: UNTIL, accounts: [{ id: 'chk', name: 'Checking', bucket: 'cash', active: true }], balances: [{ account: 'chk', date: today, balance }], events, periods: [], lastImport: {}, coverage: {}, statements: [], transactions: [], filedOn, deposits, taxPayments, settings };
  ctx.events = OV.onDayMoved(events, OV.movedEarly(events, deposits, taxPayments, []), []);
  ctx.forecast = FC.run(Object.assign({}, ctx, { events: [] }), { until: UNTIL, assumptions: {} });
  return CF.run(ctx);
}
const taxDays = R => R.days.flatMap(d => d.events.filter(e => e.kind === 'tax').map(e => [d.date, e.amount]));
const end = R => R.days[R.days.length - 1].bank;

test('a refund and New Jersey’s payment count once: ahead until they land, then in the balance', () => {
  assert.deepStrictEqual(taxDays(simulate('2027-03-01')), [['2027-03-02', REFUND], ['2027-04-15', -NJ]]);
  assert.deepStrictEqual(taxDays(simulate('2027-03-02')), [['2027-04-15', -NJ]], 'the day the refund lands');
  assert.deepStrictEqual(taxDays(simulate('2027-03-09')), [], 'the day New Jersey is paid');
  assert.deepStrictEqual(taxDays(simulate('2027-05-11')), []);
  for (const day of ['2027-03-01', '2027-03-02', '2027-03-08', '2027-03-09', '2027-05-11']) assert.strictEqual(end(simulate(day)), OPENING + REFUND - NJ, `the same end, seen from ${day}`);
});

test('tax owed to the IRS counts once too, beside New Jersey’s, whichever is paid first', () => {
  const events = [owesIRS, owesNJ], seen = day => taxDays(simulate(day, { events }));
  assert.deepStrictEqual(seen('2027-03-08'), [['2027-04-15', -IRS], ['2027-04-15', -NJ]]);
  assert.deepStrictEqual(seen('2027-03-09'), [['2027-04-15', -IRS]], 'New Jersey’s payment isn’t taken for the IRS’s');
  assert.deepStrictEqual(seen('2027-03-16'), []);
  assert.deepStrictEqual(taxDays(simulate('2027-03-16', { events, money: [irs] })), [['2027-04-15', -NJ]], 'nor the IRS’s for New Jersey’s');
  for (const day of ['2027-03-08', '2027-03-09', '2027-03-16', '2027-05-11']) assert.strictEqual(end(simulate(day, { events })), OPENING - IRS - NJ, `the same end, seen from ${day}`);
});

test('part of what the IRS is owed, paid early, comes off it in a cash-flow simulation and in the alert', () => {
  const events = [owesIRS], money = [Object.assign({}, irs, { amount: 500 })], seen = day => simulate(day, { events, money });
  assert.deepStrictEqual([taxDays(seen('2027-03-15')), taxDays(seen('2027-03-16'))], [[['2027-04-15', -IRS]], [['2027-04-15', 500 - IRS]]]);
  for (const day of ['2027-03-15', '2027-03-16', '2027-04-02']) assert.strictEqual(end(seen(day)), OPENING - IRS, `the same end, seen from ${day}`);
  const [alert] = AL.alerts({ today: '2027-03-20', tax: { year: 2026, inputs: { filed: FILED }, result: { year: 2026, chosenFederalRefund: -IRS }, deposits: [], taxPayments: money } }).filter(a => /^tax-/.test(a.id));
  assert.match(alert.title, /\$820\b/);
});

test('an estimated payment in January isn’t taken for what’s owed in April', () => {
  assert.deepStrictEqual([...OV.taxMoved([owesIRS], [], [Object.assign({}, irs, { date: '2027-01-15' })])], []);
  assert.deepStrictEqual([...OV.taxMoved([owesIRS], [], [irs])], ['tr']);
});

test('pay from an employer whose name holds the letters of IRS isn’t a refund', () => {
  const pay = { id: 'p', date: '2027-02-26', amount: 1900, name: 'FIRST AVENUE BOOKS PAYROLL', kind: 'payroll', account: 'chk' };
  assert.deepStrictEqual(taxDays(simulate('2027-03-01', { money: [pay] })), [['2027-03-02', REFUND], ['2027-04-15', -NJ]]);
  for (const name of ['IRS TREAS 310 TAX REF', 'TAX REFUND', 'US TREASURY REFUND']) assert.deepStrictEqual([...OV.taxMoved([back], [{ date: '2027-03-02', amount: 500, name }], [])], ['tr'], name);
});

test('a refund that’s late still counts, and once landed it leaves the simulation’s list of tax money', () => {
  assert.deepStrictEqual(taxDays(simulate('2027-03-01', { filedOn: '2027-01-29' }))[0], ['2027-03-01', REFUND]);
  const done = simulate('2027-03-11').tax;
  assert.deepStrictEqual([done.refund, done.due, done.counted, done.dueOn], [null, null, false, null]);
});

test('the tax reminders read the same answer', () => {
  const tax = (deposits, taxPayments) => ({ year: 2026, inputs: { filed: FILED }, result: { year: 2026, chosenFederalRefund: REFUND, newJersey: { balanceDue: NJ } }, deposits, taxPayments });
  const ids = (deposits, taxPayments) => AL.alerts({ today: '2027-03-20', tax: tax(deposits, taxPayments) }).map(a => a.id).filter(id => /^tax-/.test(id)).sort();
  assert.deepStrictEqual(ids([], []), ['tax-nj-2026', 'tax-refund-2026']);
  assert.deepStrictEqual(ids([refund], []), ['tax-nj-2026']);
  assert.deepStrictEqual(ids([refund], [newJersey]), []);
});

test('the connector’s simulation doesn’t add a refund that’s already in checking', async () => {
  const day = '2027-03-18', B = Demo.build(day), text = v => (typeof v === 'string' ? v : JSON.stringify(v));
  const inputs = JSON.parse(text(B.docs['taxes/2026/inputs'])), deposits = JSON.parse(text(B.docs['budgets/deposits'])).deposits;
  assert.ok(deposits.some(d => /IRS TREAS/.test(d.name) && d.date > FILED && d.date <= day), 'the demo’s refund has landed by then');
  const docs = Object.fromEntries(Object.entries(Object.assign({}, B.docs, { 'taxes/2026/inputs': Object.assign(inputs, { filed: FILED }) })).map(([k, v]) => [k, text(v)]));
  const P = await MCP.stateOf(docs, B.series, day), R = P.flowModel(Demo.FLOW_ID).C.none;
  assert.deepStrictEqual(taxDays(R), []);
  assert.deepStrictEqual(answers(P)[`simulation/${Demo.FLOW_ID}`].withoutAction.lowPoint, R.sum.low);
});

test('a payment to the IRS pulled from the bank settles the tax owed: the forecast stops taking it out and the calendar marks it paid', async () => {
  const day = '2027-04-13', web = home => new FakePlaid(home), plaid = { clientId: 'cid', secret: 'shh', base: 'https://sandbox.plaid.com' }, now = new Date(`${day}T16:00:00Z`);
  const period = { id: '2027-04-month', label: 'Apr', start: '2027-04-01', end: '2027-04-30', cashGoal: 0, opening: { asOf: '2027-03-31', accounts: {} }, plans: [{ at: '2027-04-01', budgets: { groceries: 300 } }] };
  const plan = { events: [] };
  T.applyLedgerEvents(plan, { year: 2026, net: {}, federal: { aotc: 0 }, chosenFederalRefund: -IRS, newYork: null, newJersey: null, otherStates: [] }, { applies: 'all', source: 'taxes/2026' });
  async function seen(rows) {
    const home = household(day), W = web(home), store = new D1Store(d1());
    home.bank.transactions.push(...rows);
    await store.migrate();
    await API.hub(store);
    await CN.linked({ store, call: SYNC.plaidClient({ fetchImpl: W.fetchImpl, ...plaid }), plaid, st: (await BR.loadPlaid(store)).st, now }, { publicToken: W.publicToken('bank'), institution: { institution_id: 'ins_1', name: 'First Bank' } });
    await store.putDoc('plans/events', JSON.stringify({ savedAt: '2027-04-13T12:00:00.000Z', plan }));
    await store.putDoc('budgets/periods', JSON.stringify({ savedAt: '2027-04-13T12:00:00.000Z', plan: { periods: [period] } }));
    await BR.pull({ store, plaid, timeZone: 'America/New_York', now, fetchImpl: W.fetchImpl, source: 'timer' });
    const docs = Object.fromEntries(Object.entries(await store.getDocs()).map(([k, v]) => [k, typeof v === 'string' ? v : v.text])), series = {};
    for (const s of ['daily', 'actuals', 'balances', 'netWorth', 'transactions']) series[s] = await store.series(s);
    const P = await MCP.stateOf(docs, series, day), calendar = MCP.calendarOf(P).items.filter(x => /federal tax/.test(x.title));
    return { forecast: P.timeline().F.items.filter(x => /federal tax/.test(x.label)).map(x => x.amount), calendar: calendar.map(x => x.title), filedUnder: series.transactions.filter(x => /USATAXPYMT/.test(x.name)).map(x => x.key) };
  }
  const row = { id: 'irs-1', account: 'chk', date: '2027-04-12', amount: IRS, name: 'IRS USATAXPYMT', merchant: null, pfc: ['GOVERNMENT_AND_NON_PROFIT', 'TAX_PAYMENT'] };
  const before = await seen([]), after = await seen([row]);
  assert.deepStrictEqual(before.forecast, [-IRS]);
  assert.deepStrictEqual(after.filedUnder, [`events/${plan.events[0].label}`]);
  assert.deepStrictEqual(after.forecast, []);
  assert.ok(before.calendar.some(t => !/paid/i.test(t)) && after.calendar.every(t => /paid/i.test(t)), JSON.stringify([before.calendar, after.calendar]));
});

test('with checking already under the cushion, borrowed money is due today, the day it’s needed by, not yesterday', () => {
  const day = '2026-11-19';
  for (const source of ['family', 'loan']) {
    const R = simulate(day, { opening: 220, events: [], filedOn: null, settings: { bridge: { source } } });
    assert.strictEqual(R.sum.need.by, day);
    assert.strictEqual(R.bridge.parts[0].on, day, source);
  }
  const ahead = simulate('2027-03-01', { opening: 1050, events: [owesNJ], filedOn: null, settings: { bridge: { source: 'family' } } });
  assert.deepStrictEqual([ahead.sum.need.from, ahead.sum.need.by, ahead.bridge.parts[0].on], ['2027-04-15', '2027-04-14', '2027-04-14'], 'a shortfall still ahead is covered the day before it, as it was');
});
