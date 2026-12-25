'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const root = path.join(__dirname, '..');
const Ex = require(path.join(root, 'core', 'expenses.js'));
const Ev = require(path.join(root, 'core', 'events.js'));
const B = require(path.join(root, 'core', 'budget.js'));
const F = require(path.join(root, 'core', 'forecast.js'));
const OV = require(path.join(root, 'core', 'overview.js'));
const PS = require(path.join(root, 'core', 'state.js'));
const Build = require(path.join(root, 'importers', 'plaid', 'build.js'));
const { matchAccounts } = require(path.join(root, 'importers', 'bank', 'summary.js'));
const Demo = require(path.join(root, 'api', 'demo.js'));
const { D1Store } = require(path.join(root, 'api', 'stores', 'd1.js'));
const { d1 } = require(path.join(root, 'tests', 'helpers', 'd1-sqlite.js'));
const { run: runHub } = require(path.join(root, 'tests', 'helpers', 'hub.js'));
const MCP = require(path.join(root, 'api', 'mcp.js'));
const API = require(path.join(root, 'api', 'handlers.js'));

const round2 = v => Math.round(v * 100) / 100;
const CATS = [['groceries', 'Groceries'], ['restaurants', 'Restaurants'], ['other', 'Other']];
const ACCTS = [{ id: 'chk', name: 'Checking', bucket: 'cash', active: true }];

const makeTrip = (over = {}) => Object.assign({
  id: 'portland',
  name: 'Portland Trip',
  kind: 'trip',
  start: '2027-02-04',
  end: '2027-02-07',
  match: [],
  unplanned: { amount: 100 },
  items: [
    { id: 'flights', name: 'Flights', guess: 300, options: [] },
    { id: 'hotel', name: 'Hotel', guess: 400, options: [] },
    { id: 'food', name: 'Food', guess: 50, per: 'day', options: [] },
  ],
}, over);

const makePeriod = (id, start, end, opening, budgets = { groceries: 400, other: 200 }) => ({
  id, label: id, start, end, cashGoal: 3000,
  opening: opening == null ? null : { asOf: start, accounts: { chk: opening }, pendingNet: 0, source: 'test' },
  plans: [{ at: start, budgets }],
});

const legacyStoredEvent = trip => {
  const e = Ex.toEvent(trip, null);
  delete e.trip;
  return e;
};

function runBudget(period, { today, through = today, events, daily, transactions = [], balance = 5000, periods }) {
  return B.analyze(period, {
    today,
    events,
    periods,
    rows: daily,
    transactions,
    balances: [{ date: today, account: 'chk', balance }],
    accounts: ACCTS,
    categories: CATS,
    bills: [],
    deposits: [],
    coverage: { transactionsThrough: through },
    path: {},
  });
}

test('unmarked trip charges filed under events/<trip name> count against the trip reserve (empty or null match, legacy stored event, and explicit match)', () => {
  for (const [label, trip, asLegacy] of [
    ['empty match []', makeTrip({ match: [] }), false],
    ['null match', makeTrip({ match: null }), false],
    ['legacy stored event without trip flag', makeTrip({ match: [] }), true],
    ['explicit match [events/Travel] plus events/<trip name>', makeTrip({ match: ['events/Travel'] }), false],
  ]) {
    const event = asLegacy ? legacyStoredEvent(trip) : Ex.toEvent(trip, null);
    const savedTrip = JSON.stringify(trip), savedEvent = JSON.stringify(event);
    const feb = makePeriod('feb', '2027-02-01', '2027-02-28', 5000);
    const daily = [
      { date: '2027-02-01', key: 'events/Portland Trip', amount: 280 },
      { date: '2027-02-05', key: 'events/Portland Trip', amount: 150 },
      { date: '2027-02-09', key: 'events/Portland Trip', amount: 45 },
      ...(trip.match && trip.match.includes('events/Travel') ? [
        { date: '2027-02-06', key: 'events/Travel', amount: 75 },
        { date: '2027-02-08', key: 'events/Travel', amount: 60 },
      ] : []),
    ];
    const transactions = daily.map((r, i) => ({ id: `t${i}`, date: r.date, key: r.key, amount: r.amount, name: `Charge ${i}`, account: 'chk', pending: false }));
    const spentOnTrip = trip.match && trip.match.includes('events/Travel') ? 550 : 475;
    const oneTimeExp = trip.match && trip.match.includes('events/Travel') ? 60 : 0;
    const totalOut = spentOnTrip + oneTimeExp;
    const bal = round2(5000 - totalOut);

    const A = runBudget(feb, { today: '2027-02-09', events: [event], daily, transactions, balance: bal });
    const res = A.reserves.find(r => r.id === 'portland');
    const oneTime = A.lines.find(l => l.key === 'oneTime');
    assert.strictEqual(oneTime.spent, oneTimeExp, `${label}: unmarked trip charges stay out of oneTime`);
    assert.deepStrictEqual([res.total, res.spent, res.left, !!res.waiting], [1000, spentOnTrip, round2(1000 - spentOnTrip), false], `${label}: reserve tracks spent and left without waiting`);
    assert.strictEqual(A.recon.diff, 0, `${label}: budget reconciles`);

    const spToday = OV.todaySpending(A, transactions, '2027-02-05');
    const tvToday = OV.todayView(A, '2027-02-05');
    assert.strictEqual(spToday.items[0].kind, 'reserve', `${label}: Today card marks trip charge as reserve`);
    assert.strictEqual(spToday.items[0].aside, 'Portland Trip', `${label}: Today card names the trip`);
    assert.strictEqual(tvToday.spentToday, 0, `${label}: trip charge does not count against everyday allowance`);

    const ps = B.planSpending(trip, { events: [event], daily, transactions, path: {} });
    assert.strictEqual(ps.spent, spentOnTrip, `${label}: planSpending agrees with reserve`);
    assert.strictEqual(ps.buys.length, trip.match && trip.match.includes('events/Travel') ? 4 : 3, `${label}: planSpending lists each trip charge`);

    const FC = F.run({
      today: '2027-02-09', periods: [feb], events: [event], daily, transactions,
      balances: [{ date: '2027-02-09', account: 'chk', balance: bal }], accounts: ACCTS,
      categories: CATS, bills: [], deposits: [], coverage: { transactionsThrough: '2027-02-09' }, path: {},
    }, { until: '2027-03-01', assumptions: {} });
    const tripEvents = FC.months.flatMap(m => m.events).filter(e => e.id === 'portland');
    assert.strictEqual(round2(tripEvents.reduce((s, e) => s + e.amount, 0)), -round2(1000 - spentOnTrip), `${label}: forecast deducts only remaining trip reserve`);

    const week = OV.weekView({
      today: '2027-02-09', from: '2027-02-05', transactions, daily, events: [event],
      expenses: [{ id: trip.id, name: trip.name, kind: trip.kind, start: trip.start, end: trip.end, match: trip.match || [], expected: 1000 }],
      A, path: {},
    });
    const feb5 = week.days.find(d => d.date === '2027-02-05');
    assert.strictEqual(feb5.items[0].expense && feb5.items[0].expense.id, 'portland', `${label}: weekView tags charge with trip`);
    assert.strictEqual(week.spans[0].spent, spentOnTrip, `${label}: weekView span shows spent`);

    const settledTrip = makeTrip({ match: trip.match, items: trip.items.map(it => Object.assign({}, it, { paid: { amount: it.per ? it.guess * 4 : it.guess, date: '2027-02-07', by: 'you' } })), unplanned: { amount: 0 } });
    const settledEv = asLegacy ? legacyStoredEvent(settledTrip) : Ex.toEvent(settledTrip, null);
    const afterClose = runBudget(feb, { today: '2027-02-18', events: [settledEv], daily, transactions, balance: bal });
    assert.strictEqual(afterClose.reserves.find(r => r.id === 'portland').closed, true, `${label}: trip reserve still closes 7 days after its date (never stuck waiting)`);

    assert.strictEqual(JSON.stringify(trip), savedTrip, `${label}: stored trip doc not mutated`);
    assert.strictEqual(JSON.stringify(event), savedEvent, `${label}: stored event doc not mutated`);
  }
});

test('mixed same-period case: items marked bought (with and without paid.tx, ordinary key, trip key, or no key) alongside unmarked events/<trip name> charges neither double-count nor double-deduct', () => {
  const cases = [
    ['bought with paid.tx + ordinary key', { amount: 300, date: '2027-02-02', by: 'agent', tx: 'tx-fl', key: 'other' }, 'other'],
    ['bought with paid.tx + trip key', { amount: 300, date: '2027-02-02', by: 'agent', tx: 'tx-fl', key: 'events/Portland Trip' }, 'events/Portland Trip'],
    ['bought without paid.tx + ordinary key', { amount: 300, date: '2027-02-02', by: 'you', key: 'other' }, 'other'],
    ['bought without paid.tx + trip key', { amount: 300, date: '2027-02-02', by: 'you', key: 'events/Portland Trip' }, 'events/Portland Trip'],
    ['bought manually without paid.tx or paid.key (charge filed under trip)', { amount: 300, date: '2027-02-02', by: 'you', settled: true }, 'events/Portland Trip'],
  ];
  for (const [label, paid, flightKey] of cases) {
    const trip = makeTrip();
    trip.items[0].paid = paid;
    const event = Ex.toEvent(trip, null);
    const feb = makePeriod('feb', '2027-02-01', '2027-02-28', 5000);
    const daily = [
      { date: '2027-02-02', key: flightKey, amount: 300 },
      { date: '2027-02-05', key: 'events/Portland Trip', amount: 180 },
    ];
    const transactions = [
      { id: 'tx-fl', date: '2027-02-02', key: flightKey, amount: 300, name: 'AIRLINE', account: 'chk', pending: false },
      { id: 'tx-dn', date: '2027-02-05', key: 'events/Portland Trip', amount: 180, name: 'BISTRO', account: 'chk', pending: false },
    ];
    const A = runBudget(feb, { today: '2027-02-06', events: [event], daily, transactions, balance: 4520 });
    const res = A.reserves.find(r => r.id === 'portland');
    const other = A.lines.find(l => l.key === 'other');
    const oneTime = A.lines.find(l => l.key === 'oneTime');
    assert.deepStrictEqual(
      { other: other.spent, oneTime: oneTime.spent, total: res.total, spent: res.spent, left: res.left },
      { other: 0, oneTime: 0, total: 1000, spent: 480, left: 520 },
      label,
    );
    const ps = B.planSpending(trip, { events: [event], daily, transactions, path: {} });
    assert.strictEqual(ps.spent, 480, `${label}: planSpending spent`);
    assert.strictEqual(ps.buys.length, paid.tx || flightKey === 'events/Portland Trip' ? 2 : 1, `${label}: planSpending buys deduplicated`);
  }
});

test('early unmarked trip charges in an earlier period count once across that period, the trip period, and the forecast (covered and uncovered)', () => {
  const trip = makeTrip({ match: [] });
  const event = Ex.toEvent(trip, null);
  const jan = makePeriod('jan', '2027-01-01', '2027-01-31', 5000);
  const feb = makePeriod('feb', '2027-02-01', '2027-02-28', null);
  const daily = [{ date: '2027-01-15', key: 'events/Portland Trip', amount: 300 }];
  const transactions = [{ id: 'tx1', date: '2027-01-15', key: 'events/Portland Trip', amount: 300, name: 'AIRLINE', account: 'chk', pending: false }];

  const Ajan = runBudget(jan, { today: '2027-01-20', events: [event], daily, transactions, balance: 4700 });
  const rJan = Ajan.reserves.find(r => r.id === 'portland');
  assert.strictEqual(Ajan.lines.find(l => l.key === 'oneTime').spent, 0, 'Jan oneTime does not absorb early trip charge');
  assert.deepStrictEqual([rJan.total, rJan.spent, rJan.left, !!rJan.part], [300, 300, 0, true], 'Jan holds exact paid part');
  assert.strictEqual(OV.todayView(Ajan, '2027-01-15').spentToday, 0, 'early trip charge does not hit Jan everyday allowance');

  const Afeb = runBudget(makePeriod('feb', '2027-02-01', '2027-02-28', 4100), {
    today: '2027-02-05', events: [event],
    daily: daily.concat({ date: '2027-02-05', key: 'events/Portland Trip', amount: 180 }),
    balance: 3920,
  });
  const rFeb = Afeb.reserves.find(r => r.id === 'portland');
  assert.deepStrictEqual([rFeb.total, rFeb.spentBefore, rFeb.reserved, rFeb.spent, rFeb.left], [1000, 300, 700, 180, 520], 'Feb subtracts Jan trip spend once');

  const runFc = periods => F.run({
    today: '2027-01-20', periods, events: [event], daily, transactions,
    balances: [{ date: '2027-01-20', account: 'chk', balance: 4700 }], accounts: ACCTS,
    categories: CATS, bills: [], deposits: [], coverage: { transactionsThrough: '2027-01-20' }, path: {},
  }, { until: '2027-03-01', assumptions: {}, gapMonthly: 0 });
  for (const [name, periods] of [['covered Feb period', [jan, feb]], ['uncovered Feb gap', [jan]]]) {
    const FC = runFc(periods);
    const febEvs = FC.months.find(m => m.ym === '2027-02').events.filter(e => e.id === 'portland' || String(e.id).startsWith('portland#'));
    assert.strictEqual(round2(febEvs.reduce((s, e) => s + e.amount, 0)), -700, `${name}: forecast deducts only remaining $700 in Feb`);
  }

  const overDaily = [{ date: '2027-01-15', key: 'events/Portland Trip', amount: 1200 }];
  const AjanOver = runBudget(jan, { today: '2027-01-20', events: [event], daily: overDaily, balance: 3800 });
  const rJanOver = AjanOver.reserves.find(r => r.id === 'portland');
  assert.deepStrictEqual([rJanOver.total, rJanOver.spent, rJanOver.over], [1000, 1200, true], 'over-budget early spend flags over in Jan');
  const AfebOver = runBudget(makePeriod('feb', '2027-02-01', '2027-02-28', 3800), { today: '2027-02-05', events: [event], daily: overDaily, balance: 3800 });
  assert.strictEqual(AfebOver.reserves.find(r => r.id === 'portland').reserved, 0, 'Feb reserves $0 when Jan already exceeded trip total');

  const futurePeek = runBudget(feb, {
    today: '2027-01-20', events: [event],
    daily: daily.concat({ date: '2027-01-25', key: 'events/Portland Trip', amount: 250 }),
    balance: 4700,
  });
  assert.strictEqual(futurePeek.reserves.find(r => r.id === 'portland').spentBefore, 300, 'future-dated rows past today never leak into spentBefore');

  const matchTrip = makeTrip({ match: ['events/Travel'], matchFrom: '2027-01-01' });
  const matchEv = Ex.toEvent(matchTrip, null);
  const AjanMatch = runBudget(jan, { today: '2027-01-20', events: [matchEv], daily: [{ date: '2027-01-15', key: 'events/Travel', amount: 300 }], balance: 4700 });
  assert.strictEqual(AjanMatch.lines.find(l => l.key === 'oneTime').spent, 0, 'early matchFrom trip charge stays out of oneTime');
  assert.deepStrictEqual([AjanMatch.reserves.find(r => r.id === 'portland').total, AjanMatch.reserves.find(r => r.id === 'portland').spent, AjanMatch.reserves.find(r => r.id === 'portland').left], [300, 300, 0], 'early matchFrom part reserve keeps match window');
});

test('cross-period mixed bought (with and without paid.tx) plus unmarked trip charges, and roll-forward after trip ends, neither double-count nor double-deduct', () => {
  const janCases = [
    ['Jan bought with paid.tx (other) only', { amount: 300, date: '2027-01-15', by: 'agent', tx: 'tx-fl', key: 'other' }, 'other', 0, 0, 700],
    ['Jan bought with paid.tx (trip key) only', { amount: 300, date: '2027-01-15', by: 'agent', tx: 'tx-fl', key: 'events/Portland Trip' }, 'events/Portland Trip', 0, 0, 700],
    ['Jan manual bought without paid.tx (filed under trip) only', { amount: 300, date: '2027-01-15', by: 'you', settled: true }, 'events/Portland Trip', 0, 0, 700],
    ['Jan manual bought without paid.tx (paid outside feed) only', { amount: 300, date: '2027-01-15', by: 'you', settled: true }, null, 0, 0, 700],
    ['Jan bought with paid.tx (other) + unmarked Jan hotel', { amount: 300, date: '2027-01-15', by: 'agent', tx: 'tx-fl', key: 'other' }, 'other', 400, 400, 300],
    ['Jan bought with paid.tx (trip key) + unmarked Jan hotel', { amount: 300, date: '2027-01-15', by: 'agent', tx: 'tx-fl', key: 'events/Portland Trip' }, 'events/Portland Trip', 400, 400, 300],
    ['Jan manual bought without paid.tx (filed under trip) + unmarked Jan hotel', { amount: 300, date: '2027-01-15', by: 'you', settled: true }, 'events/Portland Trip', 400, 400, 300],
  ];
  for (const [label, paid, flightKey, unmarkedJan, expBefore, expReserved] of janCases) {
    const trip = makeTrip();
    trip.items[0].paid = paid;
    const event = Ex.toEvent(trip, null);
    const daily = [];
    if (flightKey) daily.push({ date: '2027-01-15', key: flightKey, amount: 300 });
    if (unmarkedJan) daily.push({ date: '2027-01-18', key: 'events/Portland Trip', amount: unmarkedJan });
    daily.push({ date: '2027-02-05', key: 'events/Portland Trip', amount: 180 });
    const feb = makePeriod('feb', '2027-02-01', '2027-02-28', 4000);
    const A = runBudget(feb, { today: '2027-02-06', events: [event], daily, balance: 3820 });
    const r = A.reserves.find(x => x.id === 'portland');
    assert.deepStrictEqual([r.total, r.spentBefore, r.reserved, r.spent, r.left], [700, expBefore, expReserved, 180, round2(expReserved - 180)], label);
  }

  const trip = makeTrip();
  trip.items[0].paid = { amount: 300, date: '2027-02-02', by: 'agent', tx: 'tx-fl', key: 'other' };
  const event = Ex.toEvent(trip, null);
  const mar = makePeriod('mar', '2027-03-01', '2027-03-31', 4000);
  const febDaily = [
    { date: '2027-02-02', key: 'other', amount: 300 },
    { date: '2027-02-05', key: 'events/Portland Trip', amount: 550 },
  ];
  const Amar = runBudget(mar, { today: '2027-03-05', events: [event], daily: febDaily, balance: 4000 });
  const rMar = Amar.reserves.find(x => x.id === 'portland');
  assert.deepStrictEqual([rMar.total, rMar.spentBefore, rMar.reserved, rMar.left], [700, 550, 150, 150], 'rolled-forward trip in March reserves only the unspent $150');

  const AmarFull = runBudget(mar, {
    today: '2027-03-05', events: [event],
    daily: febDaily.concat({ date: '2027-02-07', key: 'events/Portland Trip', amount: 200 }),
    balance: 4000,
  });
  assert.deepStrictEqual([AmarFull.reserves.find(x => x.id === 'portland').reserved, AmarFull.reserves.find(x => x.id === 'portland').left], [0, 0], 'rolled-forward trip reserves $0 once Feb spending reached or exceeded plan');
});

test('paybacks, non-trip expenses, duplicate trip names, To file options, and live state/MCP agree without mutating stored docs', async () => {
  const sharedTrip = makeTrip({
    items: [
      { id: 'hotel', name: 'Hotel', guess: 600, paid: { amount: 600, date: '2027-02-04', by: 'agent', tx: 'tx-h', key: 'other' }, payback: { from: 'Sam', amount: 300, by: '2027-02-15' }, options: [] },
      { id: 'food', name: 'Food', guess: 50, per: 'day', options: [] },
    ],
    unplanned: { amount: 0 },
  });
  const sharedEv = Ex.toEvent(sharedTrip, null);
  const jan = makePeriod('jan', '2027-01-01', '2027-01-31', 5000);
  const feb = makePeriod('feb', '2027-02-01', '2027-02-28', 4800);
  const janOther = [{ date: '2027-01-12', key: 'other', amount: 200 }];
  const Ajan = runBudget(jan, { today: '2027-01-20', events: [sharedEv], daily: janOther, balance: 4800 });
  assert.ok(!Ajan.reserves.some(r => r.id === 'portland'), 'ordinary Jan other spending is not swept into Feb trip payback.into');
  const Afeb = runBudget(feb, { today: '2027-02-05', events: [sharedEv], daily: janOther, balance: 4800 });
  assert.strictEqual(Afeb.reserves.find(r => r.id === 'portland').spentBefore, 0, 'Jan other spending does not count as Feb trip spentBefore');

  const frontedTrip = makeTrip({
    items: [{ id: 'hotel', name: 'Hotel', guess: 600, payback: { from: 'Sam', amount: 300, by: '2027-02-20' }, options: [] }],
    unplanned: { amount: 0 },
  });
  const frontedEv = Ex.toEvent(frontedTrip, null);
  const frontedDaily = [{ date: '2027-01-20', key: 'events/Portland Trip', amount: 600 }];
  const AjanF = runBudget(jan, { today: '2027-01-25', events: [frontedEv], daily: frontedDaily, balance: 4400 });
  assert.deepStrictEqual([AjanF.reserves.find(r => r.id === 'portland').total, AjanF.reserves.find(r => r.id === 'portland').over], [600, false], 'fronting shared hotel in Jan is not flagged over gross budget');
  const AfebF = runBudget(makePeriod('feb', '2027-02-01', '2027-02-28', 4400), { today: '2027-02-05', events: [frontedEv], daily: frontedDaily, balance: 4400 });
  const rFebF = AfebF.reserves.find(r => r.id === 'portland');
  assert.deepStrictEqual([rFebF.spentBefore, rFebF.reserved, rFebF.left, rFebF.owed], [600, -300, 0, 300], 'Feb expects Sam payback without double-reserving the already-fronted hotel');

  const proj = Ex.toEvent({ id: 'desk', name: 'Desk', kind: 'project', start: '2027-02-01', end: '2027-02-28', match: [], items: [{ id: 'a', name: 'Desk', guess: 500, options: [] }] }, null);
  const env = Ex.toEvent({ id: 'grad', name: 'Graduation', kind: 'envelope', start: '2027-02-01', end: '2027-02-28', cap: 400, match: [], items: [] }, null);
  const nonTripRes = Ev.forPeriod(feb, [proj, env]).reserves;
  assert.ok(nonTripRes.every(r => !r.ownKey), 'projects and envelopes do not get implicit ownKey');

  const ski1 = makeTrip({ id: 'ski-jan', name: 'Ski Trip', start: '2027-01-10', end: '2027-01-12', items: [{ id: 'a', name: 'Pass', guess: 300, options: [] }], unplanned: { amount: 0 } });
  const ski2 = makeTrip({ id: 'ski-mar', name: 'Ski Trip', start: '2027-03-10', end: '2027-03-12', items: [{ id: 'a', name: 'Pass', guess: 300, options: [] }], unplanned: { amount: 0 } });
  const skiEvents = [Ex.toEvent(ski1, null), Ex.toEvent(ski2, null)];
  const skiDaily = [
    { date: '2027-01-11', key: 'events/Ski Trip', amount: 120 },
    { date: '2027-03-11', key: 'events/Ski Trip', amount: 210 },
  ];
  assert.strictEqual(B.planSpending(ski1, { events: skiEvents, daily: skiDaily, path: {} }).spent, 120, 'nearest same-name trip gets Jan charge');
  assert.strictEqual(B.planSpending(ski2, { events: skiEvents, daily: skiDaily, path: {} }).spent, 210, 'nearest same-name trip gets Mar charge');

  const built = Build.build({
    st: { items: {}, accounts: {}, transactions: {}, removed: {}, balances: {}, liabilities: {}, holdings: {}, inBalance: {} },
    today: '2027-02-05',
    catMap: { categories: CATS, map: {} },
    overrides: {},
    ledgerAccounts: ACCTS,
    billList: { bills: [] },
    matchAccounts,
    expenses: [
      makeTrip({ id: 't1', name: 'Portland Trip' }),
      makeTrip({ id: 't2', name: 'Archived Trip', archived: '2027-01-01' }),
      makeTrip({ id: 't3', name: '   ' }),
      { id: 'p1', name: 'Desk', kind: 'project', items: [] },
    ],
  });
  assert.deepStrictEqual(built.review.events, ['events/Portland Trip'], 'To file offers only active named trips');

  const day = '2026-12-10', demo = Demo.build(day);
  const montreal = demo.docs['expenses/montreal'].plan;
  montreal.match = [];
  const evList = demo.docs['plans/events'].plan.events;
  const idx = evList.findIndex(e => e.expense === 'montreal');
  evList[idx] = legacyStoredEvent(Object.assign({ id: 'montreal' }, montreal));
  const tripStart = montreal.start;
  demo.series.daily.push({ date: day, key: 'events/Montreal', amount: 220, count: 1 });
  demo.series.transactions.push({ id: 'montreal-flight', date: day, key: 'events/Montreal', amount: 220, name: 'AIR CANADA', account: 'blue-cash', pending: false });
  const beforeExpense = JSON.stringify(demo.docs['expenses/montreal']);
  const beforeEvents = JSON.stringify(demo.docs['plans/events']);

  const store = new D1Store(d1());
  await store.migrate();
  for (const [k, v] of Object.entries(demo.docs)) await store.putDoc(k, typeof v === 'string' ? v : JSON.stringify(v));
  for (const [k, rows] of Object.entries(demo.series)) await store.upsertSeries(k, rows);
  const askMcp = async (name, args) => JSON.parse((await MCP.handle(store, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { today: day, timeZone: 'America/New_York' })).json.result.content[0].text);
  const budgetMcp = await askMcp('budget', {});
  assert.strictEqual((budgetMcp.lines.find(l => l.key === 'oneTime') || { spent: 0 }).spent, 0, 'MCP budget keeps unmarked events/Montreal out of oneTime');
  const mNow = budgetMcp.setAside.find(r => r.label === 'Montreal');
  assert.deepStrictEqual([mNow.total, mNow.spent, mNow.left], [220, 220, 0], 'MCP budget counts early events/Montreal on Montreal part reserve');
  const tripPeriod = (budgetMcp.periods || []).find(p => p.start <= tripStart && p.end >= tripStart);
  assert.ok(tripPeriod, 'future period covering Montreal exists');
  const tripMcp = await askMcp('budget', { period: tripPeriod.id });
  const mTrip = tripMcp.setAside.find(r => r.label === 'Montreal');
  assert.strictEqual(mTrip.reserved, round2(mTrip.total - 220), 'MCP future trip period subtracts early events/Montreal once');
  assert.strictEqual((await store.getDoc('expenses/montreal')).text, beforeExpense, 'MCP/load never mutates stored expense doc');
  assert.strictEqual((await store.getDoc('plans/events')).text, beforeEvents, 'MCP/load never mutates stored events doc');
});

test('uncovered payback gaps, refund and claim isolation, early paybacks, mixed early periods, archived trips, and duplicate-name tie-breaking', () => {
  const jan = makePeriod('jan', '2027-01-01', '2027-01-31', 5000, {});
  const feb = makePeriod('feb', '2027-02-01', '2027-02-28', null, {});
  const fcEnd = ({ events, daily, balance, periods, until = '2027-03-01' }) => {
    const R = F.run({
      today: '2027-01-25', periods, events, daily,
      balances: [{ date: '2027-01-25', account: 'chk', balance }], accounts: ACCTS,
      categories: CATS, bills: [], deposits: [], coverage: { transactionsThrough: '2027-01-25' }, path: {},
    }, { until, assumptions: {}, gapMonthly: 0 });
    return R.days[R.days.length - 1].cash;
  };

  const frontedTrip = makeTrip({
    items: [{ id: 'hotel', name: 'Hotel', guess: 600, payback: { from: 'Sam', amount: 300, by: '2027-02-20' }, options: [] }],
    unplanned: { amount: 0 },
  });
  const frontedEv = Ex.toEvent(frontedTrip, null);
  for (const [label, daily, bal] of [
    ['baseline (nothing paid yet)', [], 5000],
    ['hotel $600 fronted in Jan, Sam unpaid', [{ date: '2027-01-20', key: 'events/Portland Trip', amount: 600 }], 4400],
    ['hotel $600 fronted + Sam paid $300 in Jan', [{ date: '2027-01-20', key: 'events/Portland Trip', amount: 600 }, { date: '2027-01-22', key: 'events/Portland Trip', amount: -300 }], 4700],
    ['Sam paid $300 early in Jan, hotel unpaid', [{ date: '2027-01-20', key: 'events/Portland Trip', amount: -300 }], 5300],
  ]) {
    assert.strictEqual(fcEnd({ events: [frontedEv], daily, balance: bal, periods: [jan, feb] }), 4700, `covered ${label}`);
    assert.strictEqual(fcEnd({ events: [frontedEv], daily, balance: bal, periods: [jan] }), 4700, `uncovered ${label}`);
  }
  const fullBackEv = Ex.toEvent(makeTrip({
    items: [{ id: 'hotel', name: 'Hotel', guess: 300, payback: { from: 'Sam', amount: 300, by: '2027-02-20' }, options: [] }],
    unplanned: { amount: 0 },
  }), null);
  assert.strictEqual(fcEnd({ events: [fullBackEv], daily: [{ date: '2027-01-20', key: 'events/Portland Trip', amount: 300 }], balance: 4700, periods: [jan] }), 5000, 'uncovered 100%-reimbursed fronted item does not double-deduct');

  const multiSliceEv = Ex.toEvent(makeTrip({
    items: [
      { id: 'fl', name: 'Flight', guess: 200, payDate: '2027-02-04', options: [] },
      { id: 'hotel', name: 'Hotel', guess: 600, payDate: '2027-02-07', payback: { from: 'Sam', amount: 300, by: '2027-02-20' }, options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  assert.strictEqual(fcEnd({
    events: [multiSliceEv],
    daily: [{ date: '2027-01-15', key: 'events/Portland Trip', amount: 200 }, { date: '2027-01-18', key: 'events/Portland Trip', amount: -300 }],
    balance: 5100, periods: [jan],
  }), 4500, 'uncovered multi-slice trip with non-payback slice + early payback ends exact');

  const twoBackEv = Ex.toEvent(makeTrip({
    items: [
      { id: 'h1', name: 'Hotel 1', guess: 600, payDate: '2027-02-04', payback: { from: 'Sam', amount: 300, by: '2027-02-15' }, options: [] },
      { id: 'h2', name: 'Hotel 2', guess: 600, payDate: '2027-02-07', payback: { from: 'Sam', amount: 300, by: '2027-02-20' }, options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  assert.strictEqual(fcEnd({
    events: [twoBackEv],
    daily: [{ date: '2027-01-18', key: 'events/Portland Trip', amount: -300 }],
    balance: 5300, periods: [jan],
  }), 4400, 'single early payback offsets only one of two uncovered payback slices');

  const priorBackTrip = makeTrip({
    items: [
      { id: 'hotel', name: 'Hotel', guess: 600, paid: { amount: 600, date: '2027-01-15', by: 'agent', tx: 'tx-h', key: 'other' }, payback: { from: 'Sam', amount: 300, by: '2027-02-20' }, options: [] },
      { id: 'rest', name: 'Rest', guess: 500, options: [] },
    ],
    unplanned: { amount: 0 },
  });
  const priorBackEv = Ex.toEvent(priorBackTrip, null);
  const febOpen = makePeriod('feb', '2027-02-01', '2027-02-28', 4000);
  const withCancel = runBudget(febOpen, {
    today: '2027-02-05', events: [priorBackEv],
    daily: [{ date: '2027-01-15', key: 'other', amount: 600 }, { date: '2027-01-18', key: 'events/Portland Trip', amount: 300 }, { date: '2027-01-20', key: 'events/Portland Trip', amount: -300 }],
    balance: 4000,
  });
  assert.deepStrictEqual([withCancel.reserves.find(r => r.id === 'portland').spentBefore, withCancel.reserves.find(r => r.id === 'portland').reserved], [0, 500], 'cancelled booking refund on trip key does not settle an other-key payback');

  const otherPlan = Ex.toEvent({
    id: 'desk', name: 'Desk', kind: 'project', start: '2027-01-10', end: '2027-01-25', match: [],
    items: [{ id: 'd1', name: 'Desk', guess: 300, paid: { amount: 300, date: '2027-01-18', by: 'agent', tx: 'tx-d', key: 'events/Portland Trip' }, options: [] }],
  }, null);
  const withTaken = runBudget(febOpen, {
    today: '2027-02-05', events: [priorBackEv, otherPlan],
    daily: [{ date: '2027-01-15', key: 'other', amount: 600 }, { date: '2027-01-18', key: 'events/Portland Trip', amount: 300 }],
    balance: 4000,
  });
  assert.deepStrictEqual([withTaken.reserves.find(r => r.id === 'portland').spentBefore, withTaken.reserves.find(r => r.id === 'portland').reserved], [0, 500], 'another plan claiming a trip-key charge does not settle an unpaid payback');

  const janZeroTaken = runBudget(jan, {
    today: '2027-01-25', events: [Ex.toEvent(makeTrip(), null), otherPlan],
    daily: [{ date: '2027-01-18', key: 'events/Portland Trip', amount: 300 }],
    balance: 4700,
  });
  assert.ok(!janZeroTaken.reserves.some(r => r.id === 'portland'), 'zero-net taken row does not emit a phantom $0 part reserve');

  const mixedJanTrip = makeTrip();
  mixedJanTrip.items[0].paid = { amount: 300, date: '2027-01-15', by: 'agent', tx: 'tx-fl', key: 'other' };
  const AjanMixed = runBudget(jan, {
    today: '2027-01-25', events: [Ex.toEvent(mixedJanTrip, null)],
    daily: [{ date: '2027-01-15', key: 'other', amount: 300 }, { date: '2027-01-18', key: 'events/Portland Trip', amount: 400 }],
    balance: 4300,
  });
  const rJanMixed = AjanMixed.reserves.find(r => r.id === 'portland');
  assert.deepStrictEqual([rJanMixed.total, rJanMixed.spent, rJanMixed.left, rJanMixed.over], [700, 700, 0, false], 'mixed early period draws from future trip budget instead of falsely flagging over');

  const AjanPaybackOnly = runBudget(jan, {
    today: '2027-01-25', events: [priorBackEv],
    daily: [{ date: '2027-01-15', key: 'other', amount: 600 }],
    balance: 4400,
  });
  const rJanPb = AjanPaybackOnly.reserves.find(r => r.id === 'portland');
  assert.deepStrictEqual([rJanPb.total, rJanPb.spent, rJanPb.left, rJanPb.over], [300, 600, 0, false], 'unpaid payback in current period does not falsely inflate reserve total from future slices');

  const cancelledSki = Ex.toEvent(makeTrip({ id: 'ski-feb', name: 'Ski Trip', start: '2027-02-10', end: '2027-02-12', archived: '2027-01-15', items: [{ id: 'a', name: 'Pass', guess: 300, options: [] }], unplanned: { amount: 0 } }), null);
  const activeSki = Ex.toEvent(makeTrip({ id: 'ski-mar', name: 'Ski Trip', start: '2027-03-10', end: '2027-03-12', items: [{ id: 'a', name: 'Pass', guess: 300, options: [] }], unplanned: { amount: 0 } }), null);
  const skiEarlyDaily = [{ date: '2027-02-01', key: 'events/Ski Trip', amount: 200 }];
  const AfebSki = runBudget(makePeriod('feb', '2027-02-01', '2027-02-28', 5000), { today: '2027-02-05', events: [cancelledSki, activeSki], daily: skiEarlyDaily, balance: 4800 });
  assert.ok(!AfebSki.reserves.find(r => r.id === 'ski-feb'), 'cancelled $0 trip is not in Feb with ownKey');
  assert.strictEqual(AfebSki.reserves.find(r => r.id === 'ski-mar').spent, 200, 'active March Ski Trip captures Feb early charge');
  const AmarSki = runBudget(makePeriod('mar', '2027-03-01', '2027-03-31', 4800), { today: '2027-03-05', events: [cancelledSki, activeSki], daily: skiEarlyDaily, balance: 4800 });
  assert.deepStrictEqual([AmarSki.reserves.find(r => r.id === 'ski-mar').spentBefore, AmarSki.reserves.find(r => r.id === 'ski-mar').reserved], [200, 100], 'March Ski Trip subtracts Feb charge once');

  const ski1 = makeTrip({ id: 'ski-1', name: 'Ski Trip', start: '2027-01-10', end: '2027-01-20', items: [{ id: 'a', name: 'Pass', guess: 300, options: [] }], unplanned: { amount: 0 } });
  const ski2 = makeTrip({ id: 'ski-2', name: 'Ski Trip', start: '2027-01-25', end: '2027-01-30', items: [{ id: 'a', name: 'Pass', guess: 300, options: [] }], unplanned: { amount: 0 } });
  const skiEvs = [Ex.toEvent(ski1, null), Ex.toEvent(ski2, null)];
  const jan18 = [{ date: '2027-01-18', key: 'events/Ski Trip', amount: 100 }];
  const sp1 = B.planSpending(ski1, { events: skiEvs, daily: jan18, path: {} }).spent;
  const sp2 = B.planSpending(ski2, { events: skiEvs, daily: jan18, path: {} }).spent;
  assert.strictEqual(round2(sp1 + sp2), 100, 'two same-named trips with empty match never both claim the same charge');

  const skiJan = makeTrip({ id: 'ski-jan', name: 'Ski Trip', start: '2027-01-10', end: '2027-01-12', items: [{ id: 'a', name: 'Pass', guess: 300, options: [] }], unplanned: { amount: 0 } });
  const skiMar = makeTrip({ id: 'ski-mar', name: 'Ski Trip', start: '2027-03-10', end: '2027-03-12', items: [{ id: 'a', name: 'Pass', guess: 300, options: [] }], unplanned: { amount: 0 } });
  const rollEvs = [Ex.toEvent(skiJan, null), Ex.toEvent(skiMar, null)];
  const febTwo = [{ date: '2027-02-18', key: 'events/Ski Trip', amount: 100 }, { date: '2027-02-26', key: 'events/Ski Trip', amount: 100 }];
  const AfebRoll = runBudget(makePeriod('feb', '2027-02-01', '2027-02-28', 5000), { today: '2027-02-26', events: rollEvs, daily: febTwo, balance: 4800 });
  const rMarPart = AfebRoll.reserves.find(r => r.id === 'ski-mar');
  assert.deepStrictEqual([rMarPart.total, rMarPart.spent, rMarPart.left], [200, 200, 0], 'rolled-forward earlier same-named trip does not steal early charges from later trip');

  const travelNamed = makeTrip({ id: 'named-travel', name: 'Travel', start: '2027-02-01', end: '2027-02-03', match: [], items: [{ id: 'a', name: 'Gas', guess: 100, options: [] }], unplanned: { amount: 0 } });
  const travelMatched = makeTrip({ id: 'matched-travel', name: 'Montreal', start: '2027-02-10', end: '2027-02-15', match: ['events/Travel'], items: [{ id: 'a', name: 'Flight', guess: 300, options: [] }], unplanned: { amount: 0 } });
  const travelEvs = [Ex.toEvent(travelNamed, null), Ex.toEvent(travelMatched, null)];
  const travelTx = [{ id: 't1', date: '2027-02-12', key: 'events/Travel', amount: 250, name: 'AIR', account: 'chk', pending: false }];
  const travelDaily = [{ date: '2027-02-12', key: 'events/Travel', amount: 250 }];
  const wk = OV.weekView({
    today: '2027-02-15', from: '2027-02-12', transactions: travelTx, daily: travelDaily, events: travelEvs,
    expenses: [
      { id: travelNamed.id, name: travelNamed.name, kind: 'trip', start: travelNamed.start, end: travelNamed.end, match: [], expected: 100 },
      { id: travelMatched.id, name: travelMatched.name, kind: 'trip', start: travelMatched.start, end: travelMatched.end, match: ['events/Travel'], expected: 300 },
    ],
    path: {},
  });
  assert.strictEqual(wk.days.find(d => d.date === '2027-02-12').items[0].expense.id, 'matched-travel', 'weekView matches lineOf priority (explicit match beats tripKey)');
  const wkSki = OV.weekView({
    today: '2027-03-12', from: '2027-03-11',
    transactions: [{ id: 'ts1', date: '2027-03-11', key: 'events/Ski Trip', amount: 210, name: 'LIFT', account: 'chk', pending: false }],
    daily: [{ date: '2027-01-11', key: 'events/Ski Trip', amount: 120 }, { date: '2027-03-11', key: 'events/Ski Trip', amount: 210 }],
    events: rollEvs,
    expenses: [
      { id: skiJan.id, name: skiJan.name, kind: 'trip', start: skiJan.start, end: skiJan.end, match: [], expected: 300 },
      { id: skiMar.id, name: skiMar.name, kind: 'trip', start: skiMar.start, end: skiMar.end, match: [], expected: 300 },
    ],
    path: {},
  });
  assert.strictEqual(wkSki.days.find(d => d.date === '2027-03-11').items[0].expense.id, 'ski-mar', 'weekView tags Mar Ski Trip charge to ski-mar');
  assert.strictEqual(wkSki.spans.find(s => s.id === 'ski-mar').spent, 210, 'weekView span shows only ski-mar spending (not ski-jan + ski-mar)');
});

test('multi-period trip ledger: payback isolation, mixed payback.into, same-day aggregation, cross-period duplicate names, and expenseForRow', () => {
  const jan = makePeriod('jan', '2027-01-01', '2027-01-31', 5000, {});
  const feb = makePeriod('feb', '2027-02-01', '2027-02-28', null, {});
  const mar = makePeriod('mar', '2027-03-01', '2027-03-31', null, {});
  const fcEnd = ({ today = '2027-01-25', events, daily, transactions, balance, periods, until = '2027-04-01' }) => {
    const R = F.run({
      today, periods, events, daily, transactions,
      balances: [{ date: today, account: 'chk', balance }], accounts: ACCTS,
      categories: CATS, bills: [], deposits: [], coverage: { transactionsThrough: today }, path: {},
    }, { until, assumptions: {}, gapMonthly: 0 });
    return R.days[R.days.length - 1].cash;
  };

  const sharedTrip = makeTrip({
    items: [
      { id: 'hotel', name: 'Hotel', guess: 600, paid: { amount: 600, date: '2027-02-04', by: 'agent', tx: 'tx-h', key: 'other' }, payback: { from: 'Sam', amount: 300, by: '2027-02-15' }, options: [] },
      { id: 'food', name: 'Food', guess: 50, per: 'day', options: [] },
    ],
    unplanned: { amount: 0 },
  });
  const sharedEv = Ex.toEvent(sharedTrip, null);
  const sharedEx = [{ id: sharedTrip.id, name: sharedTrip.name, kind: 'trip', start: sharedTrip.start, end: sharedTrip.end, match: [], txs: ['tx-h'], expected: 500 }];
  const targetTx = { id: 'tx-target', date: '2027-01-12', key: 'other', amount: 200, name: 'TARGET', account: 'chk', pending: false };
  const hotelTx = { id: 'tx-h', date: '2027-02-04', key: 'other', amount: 600, name: 'HOTEL', account: 'chk', pending: false };
  const tripFoodTx = { id: 'tx-f', date: '2027-02-05', key: 'events/Portland Trip', amount: 150, name: 'BISTRO', account: 'chk', pending: false };
  assert.strictEqual(B.expenseForRow(targetTx, sharedEx, [sharedEv]), null, 'expenseForRow never sweeps unrelated other charge via payback.into');
  assert.strictEqual(B.expenseForRow(hotelTx, sharedEx, [sharedEv]).id, 'portland', 'expenseForRow keeps linked paid.tx');
  assert.strictEqual(B.expenseForRow(tripFoodTx, sharedEx, [sharedEv]).id, 'portland', 'expenseForRow matches events/<trip name>');
  const wkJan = OV.weekView({
    today: '2027-01-15', from: '2027-01-12', transactions: [targetTx], daily: [{ date: '2027-01-12', key: 'other', amount: 200 }],
    events: [sharedEv], expenses: sharedEx, path: {},
  });
  assert.strictEqual(wkJan.days.find(d => d.date === '2027-01-12').items[0].expense, null, 'weekView does not tag unrelated other charge via payback.into');
  const wkFeb = OV.weekView({
    today: '2027-02-07', from: '2027-02-04', transactions: [hotelTx, tripFoodTx],
    daily: [{ date: '2027-01-12', key: 'other', amount: 200 }, { date: '2027-02-04', key: 'other', amount: 600 }, { date: '2027-02-05', key: 'events/Portland Trip', amount: 150 }],
    events: [sharedEv], expenses: sharedEx, path: {},
  });
  assert.strictEqual(wkFeb.spans[0].spent, 150, 'weekView span excludes unrelated other charges');

  const disjointTrip = makeTrip({
    items: [
      { id: 'h1', name: 'Hotel 1', guess: 600, paid: { amount: 600, date: '2027-01-15', by: 'agent', tx: 'tx-h1', key: 'other' }, payback: { from: 'Sam', amount: 300, by: '2027-02-15' }, options: [] },
      { id: 'h2', name: 'Hotel 2', guess: 600, payDate: '2027-02-05', payback: { from: 'Alex', amount: 300, by: '2027-02-20' }, options: [] },
    ],
    unplanned: { amount: 0 },
  });
  const disjointEv = Ex.toEvent(disjointTrip, null);
  const disjointDaily = [
    { date: '2027-01-15', key: 'other', amount: 600 },
    { date: '2027-01-18', key: 'other', amount: -300 },
    { date: '2027-01-20', key: 'events/Portland Trip', amount: -300 },
  ];
  const AfebDisjoint = runBudget(makePeriod('feb', '2027-02-01', '2027-02-28', 5000, {}), { today: '2027-02-02', events: [disjointEv], daily: disjointDaily, balance: 5000 });
  const rDisjoint = AfebDisjoint.reserves.find(r => r.id === 'portland');
  assert.deepStrictEqual([rDisjoint.spentBefore, rDisjoint.reserved, rDisjoint.paidBack, rDisjoint.owed], [-300, 600, 300, 0], 'disjoint priorBackKeys credits never cancel curBackKeys early payback');
  assert.strictEqual(fcEnd({ events: [disjointEv], daily: disjointDaily, balance: 5000, periods: [jan, feb], until: '2027-03-01' }), 4400, 'disjoint backKeys covered forecast ends exact');
  assert.strictEqual(fcEnd({ events: [disjointEv], daily: disjointDaily, balance: 5000, periods: [jan], until: '2027-03-01' }), 4400, 'disjoint backKeys uncovered forecast ends exact');

  const disjointUnpaidSamDaily = [
    { date: '2027-01-15', key: 'other', amount: 600 },
    { date: '2027-01-20', key: 'events/Portland Trip', amount: -300 },
  ];
  const AjanDisjointUnpaid = runBudget(jan, { today: '2027-01-25', events: [disjointEv], daily: disjointUnpaidSamDaily, balance: 4700 });
  const rJanDU = AjanDisjointUnpaid.reserves.find(r => r.id === 'portland');
  assert.deepStrictEqual([rJanDU.paidBack, rJanDU.owed, rJanDU.left, rJanDU.over], [0, 300, 0, false], 'Alex early events/<trip> payback does not mark Sam other-key payback paid in Jan');
  assert.strictEqual(fcEnd({ events: [disjointEv], daily: disjointUnpaidSamDaily, balance: 4700, periods: [jan, feb], until: '2027-03-01' }), 4400, 'unpaid Sam + early Alex covered forecast ends exact');
  assert.strictEqual(fcEnd({ events: [disjointEv], daily: disjointUnpaidSamDaily, balance: 4700, periods: [jan], until: '2027-03-01' }), 4400, 'unpaid Sam + early Alex uncovered forecast ends exact');

  const multiPeriodEv = Ex.toEvent(makeTrip({
    items: [
      { id: 'fl', name: 'Flight', guess: 200, payDate: '2027-02-04', options: [] },
      { id: 'h', name: 'Hotel', guess: 600, payDate: '2027-03-05', payback: { from: 'Sam', amount: 300, by: '2027-03-20' }, options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  const mpDaily = [
    { date: '2027-01-15', key: 'events/Portland Trip', amount: 200 },
    { date: '2027-01-18', key: 'events/Portland Trip', amount: -300 },
  ];
  for (const [label, periods] of [['covered [jan, feb, mar]', [jan, feb, mar]], ['half-covered [jan, feb]', [jan, feb]], ['uncovered [jan]', [jan]]]) {
    assert.strictEqual(fcEnd({ events: [multiPeriodEv], daily: mpDaily, balance: 5100, periods }), 4500, `multi-period non-payback + payback ${label}`);
  }

  const frontedHotelEv = Ex.toEvent(makeTrip({
    items: [
      { id: 'h', name: 'Hotel', guess: 600, payDate: '2027-01-15', payback: { from: 'Sam', amount: 300, by: '2027-01-25' }, options: [] },
      { id: 'f', name: 'Food', guess: 500, payDate: '2027-02-05', options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  const frontedHotelDaily = [
    { date: '2026-12-20', key: 'events/Portland Trip', amount: 600 },
    { date: '2027-01-18', key: 'events/Portland Trip', amount: 200 },
  ];
  const janFronted = makePeriod('jan', '2027-01-01', '2027-01-31', 4400, {});
  const AjanFronted = runBudget(janFronted, { today: '2027-01-22', events: [frontedHotelEv], daily: frontedHotelDaily, balance: 4200 });
  const rJanFronted = AjanFronted.reserves.find(r => r.id === 'portland');
  assert.deepStrictEqual([rJanFronted.total, rJanFronted.spentBefore, rJanFronted.reserved, rJanFronted.spent, rJanFronted.owed, rJanFronted.left, rJanFronted.over], [500, 600, -100, 200, 300, 0, false], 'fronted prior payback + Jan spend on Feb slice is not flagged over');
  const AfebFrontedAhead = runBudget(feb, { today: '2027-01-22', events: [frontedHotelEv], daily: frontedHotelDaily, balance: 4200 });
  const rFebFrontedAhead = AfebFrontedAhead.reserves.find(r => r.id === 'portland');
  assert.deepStrictEqual([rFebFrontedAhead.total, rFebFrontedAhead.spentBefore, rFebFrontedAhead.reserved, rFebFrontedAhead.left], [500, 200, 300, 300], 'future Feb slice subtracts only the $200 spent toward Feb');
  const AfebFrontedRolled = runBudget(makePeriod('feb', '2027-02-01', '2027-02-28', 4200, {}), { today: '2027-02-02', events: [frontedHotelEv], daily: frontedHotelDaily, balance: 4200 });
  const rFebFrontedRolled = AfebFrontedRolled.reserves.find(r => r.id === 'portland');
  assert.deepStrictEqual([rFebFrontedRolled.total, rFebFrontedRolled.spentBefore, rFebFrontedRolled.reserved, rFebFrontedRolled.owed, rFebFrontedRolled.left], [800, 800, 0, 300, 300], 'rolled-forward unpaid Jan Hotel keeps exact $300 left and $300 Sam payback in Feb');
  assert.strictEqual(fcEnd({ today: '2027-01-22', events: [frontedHotelEv], daily: frontedHotelDaily, balance: 4200, periods: [janFronted, feb], until: '2027-03-01' }), 4200, 'fronted prior payback covered forecast ends exact');
  assert.strictEqual(fcEnd({ today: '2027-01-22', events: [frontedHotelEv], daily: frontedHotelDaily, balance: 4200, periods: [janFronted], until: '2027-03-01' }), 4200, 'fronted prior payback uncovered forecast ends exact');

  const earlyPbEv = Ex.toEvent(makeTrip({
    items: [
      { id: 'fl', name: 'Flight', guess: 200, payDate: '2027-01-15', options: [] },
      { id: 'h', name: 'Hotel', guess: 600, payDate: '2027-02-05', payback: { from: 'Sam', amount: 300, by: '2027-02-20' }, options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  for (const [label, daily, bal, expLeft] of [
    ['Flight paid + Sam early payback in Jan', [{ date: '2027-01-15', key: 'events/Portland Trip', amount: 200 }, { date: '2027-01-18', key: 'events/Portland Trip', amount: -300 }], 5100, 0],
    ['Flight unpaid + Sam early payback in Jan', [{ date: '2027-01-18', key: 'events/Portland Trip', amount: -300 }], 5300, 200],
  ]) {
    const A = runBudget(jan, { today: '2027-01-25', events: [earlyPbEv], daily, balance: bal });
    const r = A.reserves.find(x => x.id === 'portland');
    assert.deepStrictEqual([r.left, r.over], [expLeft, false], `${label}: Jan reserve left & over`);
    assert.strictEqual(fcEnd({ events: [earlyPbEv], daily, balance: bal, periods: [jan, feb], until: '2027-03-01' }), 4500, `${label}: covered forecast`);
    assert.strictEqual(fcEnd({ events: [earlyPbEv], daily, balance: bal, periods: [jan], until: '2027-03-01' }), 4500, `${label}: uncovered forecast`);
  }

  for (const [orderLabel, items] of [
    ['other-into slice first', [
      { id: 'h1', name: 'Hotel 1', guess: 600, paid: { amount: 600, date: '2027-02-04', by: 'agent', tx: 'tx-h1', key: 'other' }, payback: { from: 'Sam', amount: 300, by: '2027-02-15' }, options: [] },
      { id: 'h2', name: 'Hotel 2', guess: 600, payDate: '2027-02-07', payback: { from: 'Alex', amount: 300, by: '2027-02-20' }, options: [] },
    ]],
    ['ownKey slice first, other-into slice second', [
      { id: 'h2', name: 'Hotel 2', guess: 600, payDate: '2027-02-04', payback: { from: 'Alex', amount: 300, by: '2027-02-15' }, options: [] },
      { id: 'h1', name: 'Hotel 1', guess: 600, paid: { amount: 600, date: '2027-02-07', by: 'agent', tx: 'tx-h1', key: 'other' }, payback: { from: 'Sam', amount: 300, by: '2027-02-20' }, options: [] },
    ]],
  ]) {
    const mixedIntoEv = Ex.toEvent(makeTrip({ items, unplanned: { amount: 0 } }), null);
    const mixedDaily = [{ date: '2027-01-12', key: 'other', amount: 50 }, { date: '2027-01-20', key: 'other', amount: -300 }];
    const mixedTx = [
      { id: 'tx-u', date: '2027-01-12', key: 'other', amount: 50, name: 'MISC', account: 'chk', pending: false },
      { id: 'tx-s', date: '2027-01-20', key: 'other', amount: -300, name: 'SAM', account: 'chk', pending: false },
    ];
    for (const day of ['2027-01-25', '2027-01-31']) {
      const AjanMix = runBudget(makePeriod('jan', '2027-01-01', '2027-01-31', 5000, { other: 50 }), { today: day, events: [mixedIntoEv], daily: mixedDaily, transactions: mixedTx, balance: 5250 });
      assert.strictEqual(AjanMix.lines.find(l => l.key === 'other').spent, 50, `${orderLabel} (${day}): ordinary other spend stays on other line without fake -$300 credit`);
      const rPart = AjanMix.reserves.find(r => r.id === 'portland');
      assert.deepStrictEqual([rPart.total, rPart.spent, rPart.left, rPart.over], [-300, -300, 0, false], `${orderLabel} (${day}): Jan part reserve cleanly absorbs early other-key payback`);
      assert.strictEqual(AjanMix.recon.diff, 0, `${orderLabel} (${day}): reconciles`);
      assert.strictEqual(fcEnd({ today: day, events: [mixedIntoEv], daily: [{ date: '2027-01-20', key: 'other', amount: -300 }], transactions: [mixedTx[1]], balance: 5300, periods: [jan, feb], until: '2027-03-01' }), 4400, `${orderLabel} (${day}): covered forecast`);
      assert.strictEqual(fcEnd({ today: day, events: [mixedIntoEv], daily: [{ date: '2027-01-20', key: 'other', amount: -300 }], transactions: [mixedTx[1]], balance: 5300, periods: [jan], until: '2027-03-01' }), 4400, `${orderLabel} (${day}): uncovered forecast`);
    }
  }

  const sameDateDiffIntoEv = Ex.toEvent(makeTrip({
    items: [
      { id: 'a', name: 'Hotel A', guess: 300, paid: { amount: 300, date: '2027-01-15', by: 'agent', tx: 'tx-a', key: 'other' }, payback: { from: 'Sam', amount: 150, by: '2027-02-15' }, options: [] },
      { id: 'b', name: 'Hotel B', guess: 200, paid: { amount: 200, date: '2027-01-15', by: 'agent', tx: 'tx-b', key: 'groceries' }, payback: { from: 'Alex', amount: 100, by: '2027-02-15' }, options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  assert.deepStrictEqual(sameDateDiffIntoEv.payments.map(p => p.payback.into).sort(), ['groceries', 'other'], 'same-date paid items with distinct payback.into keep separate slices');

  const skiJanPaid = makeTrip({ id: 'ski-jan', name: 'Ski Trip', start: '2027-01-10', end: '2027-01-12', items: [{ id: 'a', name: 'Pass', guess: 300, paid: { amount: 300, date: '2027-01-10', by: 'you', settled: true }, options: [] }], unplanned: { amount: 0 } });
  const skiMarOpen = makeTrip({ id: 'ski-mar', name: 'Ski Trip', start: '2027-03-10', end: '2027-03-12', items: [{ id: 'a', name: 'Pass', guess: 300, options: [] }], unplanned: { amount: 0 } });
  const skiCrossEvs = [Ex.toEvent(skiJanPaid, null), Ex.toEvent(skiMarOpen, null)];
  const skiCrossDaily = [
    { date: '2027-02-01', key: 'events/Ski Trip', amount: 150 },
    { date: '2027-02-20', key: 'events/Ski Trip', amount: 200 },
  ];
  const AfebSkiCross = runBudget(makePeriod('feb', '2027-02-01', '2027-02-28', 5000, {}), { today: '2027-02-22', events: skiCrossEvs, daily: skiCrossDaily, balance: 4650 });
  const rSkiMar = AfebSkiCross.reserves.find(r => r.id === 'ski-mar');
  assert.deepStrictEqual([rSkiMar.total, rSkiMar.spent, rSkiMar.left, rSkiMar.over], [200, 200, 0, false], 'Feb ski-mar part reserve ignores Feb 1 charge closer to ski-jan');
  assert.strictEqual(AfebSkiCross.lines.find(l => l.key === 'oneTime').spent, 150, 'Feb 1 charge closer to finished ski-jan falls through to oneTime instead of inflating ski-mar');
  assert.strictEqual(B.planSpending(skiMarOpen, { events: skiCrossEvs, daily: skiCrossDaily, path: {} }).spent, 200, 'planSpending agrees with Feb ski-mar reserve');
  const AmarSkiCross = runBudget(makePeriod('mar', '2027-03-01', '2027-03-31', 4650, {}), { today: '2027-03-05', events: skiCrossEvs, daily: skiCrossDaily, balance: 4650 });
  assert.deepStrictEqual([AmarSkiCross.reserves.find(r => r.id === 'ski-mar').spentBefore, AmarSkiCross.reserves.find(r => r.id === 'ski-mar').reserved], [200, 100], 'March ski-mar agrees with Feb and planSpending');

  const sameDayEv = Ex.toEvent(makeTrip({
    items: [{ id: 'hotel', name: 'Hotel', guess: 600, payback: { from: 'Sam', amount: 300, by: '2027-02-20' }, options: [] }],
    unplanned: { amount: 0 },
  }), null);
  const sameDayDaily = [{ date: '2027-01-20', key: 'events/Portland Trip', amount: 300, count: 2 }];
  const sameDayTx = [
    { id: 'sd1', date: '2027-01-20', key: 'events/Portland Trip', amount: 600, name: 'HOTEL', account: 'chk', pending: false },
    { id: 'sd2', date: '2027-01-20', key: 'events/Portland Trip', amount: -300, name: 'SAM', account: 'chk', pending: false },
  ];
  const AfebSD = runBudget(makePeriod('feb', '2027-02-01', '2027-02-28', 4700, {}), { today: '2027-02-05', events: [sameDayEv], daily: sameDayDaily, transactions: sameDayTx, balance: 4700 });
  const rFebSD = AfebSD.reserves.find(r => r.id === 'portland');
  assert.deepStrictEqual([rFebSD.spentBefore, rFebSD.reserved, rFebSD.paidBack, rFebSD.owed, rFebSD.left], [300, 0, 300, 0, 0], 'same-day aggregated charge + payback on trip key is recognized from transactions');

  const sameDayOtherEv = Ex.toEvent(makeTrip({
    items: [
      { id: 'hotel', name: 'Hotel', guess: 600, paid: { amount: 600, date: '2027-01-20', by: 'agent', tx: 'sdo1', key: 'other' }, payback: { from: 'Sam', amount: 300, by: '2027-02-20' }, options: [] },
      { id: 'rest', name: 'Rest', guess: 500, payDate: '2027-02-05', options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  const sameDayOtherDaily = [{ date: '2027-01-20', key: 'other', amount: 350, count: 3 }];
  const sameDayOtherTx = [
    { id: 'sdo1', date: '2027-01-20', key: 'other', amount: 600, name: 'HOTEL', account: 'chk', pending: false },
    { id: 'sdo2', date: '2027-01-20', key: 'other', amount: -300, name: 'SAM', account: 'chk', pending: false },
    { id: 'sdo3', date: '2027-01-20', key: 'other', amount: 50, name: 'STORE', account: 'chk', pending: false },
  ];
  const AfebSDO = runBudget(makePeriod('feb', '2027-02-01', '2027-02-28', 4650, {}), { today: '2027-02-05', events: [sameDayOtherEv], daily: sameDayOtherDaily, transactions: sameDayOtherTx, balance: 4650 });
  const rFebSDO = AfebSDO.reserves.find(r => r.id === 'portland');
  assert.deepStrictEqual([rFebSDO.spentBefore, rFebSDO.reserved, rFebSDO.left], [0, 500, 500], 'same-day bought other hotel + Sam payback + unrelated other spend keeps Feb reserve exact');

  const oldRefundDaily = [
    { date: '2026-08-15', key: 'other', amount: -300 },
    { date: '2027-01-20', key: 'other', amount: 600 },
  ];
  const AjanOldRef = runBudget(jan, { today: '2027-01-25', events: [sameDayOtherEv], daily: oldRefundDaily, balance: 4400 });
  assert.deepStrictEqual([AjanOldRef.reserves.find(r => r.id === 'portland').paidBack, AjanOldRef.reserves.find(r => r.id === 'portland').owed], [0, 300], 'unrelated other refund months earlier never clears Sam payback');

  const staleDaily = [{ date: '2027-01-15', key: 'events/Portland Trip', amount: 200 }, { date: '2027-01-23', key: 'events/Portland Trip', amount: 150 }];
  const AjanStale = runBudget(jan, { today: '2027-01-25', through: '2027-01-20', events: [Ex.toEvent(makeTrip(), null)], daily: staleDaily, balance: 4800 });
  const rStale = AjanStale.reserves.find(r => r.id === 'portland');
  assert.deepStrictEqual([rStale.total, rStale.spent, rStale.left], [200, 200, 0], 'applyEarlyTrips honors transactionsThrough < today identically to analyze');

  const latePbEv = Ex.toEvent(makeTrip({
    items: [
      { id: 'hotel', name: 'Hotel', guess: 600, paid: { amount: 600, date: '2027-01-15', by: 'agent', tx: 'lp1', key: 'events/Portland Trip' }, payback: { from: 'Sam', amount: 300, by: '2027-02-20' }, options: [] },
      { id: 'food', name: 'Food', guess: 500, payDate: '2027-02-05', options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  const latePbDaily = [
    { date: '2027-01-15', key: 'events/Portland Trip', amount: 600 },
    { date: '2027-02-10', key: 'events/Portland Trip', amount: -300 },
  ];
  const AfebLatePb = runBudget(makePeriod('feb', '2027-02-01', '2027-02-28', 4400, {}), { today: '2027-02-15', events: [latePbEv], daily: latePbDaily, balance: 4700 });
  const rLatePb = AfebLatePb.reserves.find(r => r.id === 'portland');
  assert.deepStrictEqual([rLatePb.total, rLatePb.spent, rLatePb.left, rLatePb.over], [200, -300, 500, false], 'late payback for a past Jan slice arriving in Feb does not inflate Feb Food left from $500 to $800');
});

test('edge cases: overpaid/refunded parts, ownKey payback same-name isolation, midpoint ties, zero-net activity, closed negative reserves, match paybacks, archived spans, alerts, and UI', async () => {
  const jan = makePeriod('jan', '2027-01-01', '2027-01-31', 5000, {});
  const feb = makePeriod('feb', '2027-02-01', '2027-02-28', null, {});
  const mar = makePeriod('mar', '2027-03-01', '2027-03-31', null, {});
  const fcEnd = ({ today = '2027-01-25', events, daily, transactions, balance, periods, until = '2027-04-01' }) => {
    const R = F.run({
      today, periods, events, daily, transactions,
      balances: [{ date: today, account: 'chk', balance }], accounts: ACCTS,
      categories: CATS, bills: [], deposits: [], coverage: { transactionsThrough: today }, path: {},
    }, { until, assumptions: {}, gapMonthly: 0 });
    return R.days[R.days.length - 1].cash;
  };

  const overpayEv = Ex.toEvent(makeTrip({
    items: [{ id: 'h', name: 'Hotel', guess: 600, payDate: '2027-02-05', payback: { from: 'Sam', amount: 300, by: '2027-02-20' }, options: [] }],
    unplanned: { amount: 0 },
  }), null);
  const overpayDaily = [{ date: '2027-01-20', key: 'events/Portland Trip', amount: -350 }];
  const Aoverpay = runBudget(jan, { today: '2027-01-25', events: [overpayEv], daily: overpayDaily, balance: 5350 });
  assert.deepStrictEqual([Aoverpay.reserves.find(r => r.id === 'portland').total, Aoverpay.reserves.find(r => r.id === 'portland').left], [-350, 0], 'overpaid early payback creates no phantom positive left');
  assert.strictEqual(fcEnd({ events: [overpayEv], daily: overpayDaily, balance: 5350, periods: [jan, feb], until: '2027-03-01' }), 4750, 'overpaid early payback covered forecast');
  assert.strictEqual(fcEnd({ events: [overpayEv], daily: overpayDaily, balance: 5350, periods: [jan], until: '2027-03-01' }), 4750, 'overpaid early payback uncovered forecast');

  const marOnlyEv = Ex.toEvent(makeTrip({
    start: '2027-03-05', end: '2027-03-08',
    items: [{ id: 'h', name: 'Hotel', guess: 600, payDate: '2027-03-05', options: [] }],
    unplanned: { amount: 0 },
  }), null);
  const partRefDaily = [
    { date: '2026-12-20', key: 'events/Portland Trip', amount: 800 },
    { date: '2027-01-15', key: 'events/Portland Trip', amount: -300 },
  ];
  const janAfterDec = makePeriod('jan', '2027-01-01', '2027-01-31', 4200, {});
  const ApartRef = runBudget(janAfterDec, { today: '2027-01-25', events: [marOnlyEv], daily: partRefDaily, balance: 4500 });
  assert.deepStrictEqual([ApartRef.reserves.find(r => r.id === 'portland').total, ApartRef.reserves.find(r => r.id === 'portland').left], [-300, 0], 'partial refund after prior over-budget spend creates no phantom left');
  assert.strictEqual(fcEnd({ events: [marOnlyEv], daily: partRefDaily, balance: 4500, periods: [janAfterDec, feb, mar] }), 4400, 'partial refund after over-budget covered forecast');
  assert.strictEqual(fcEnd({ events: [marOnlyEv], daily: partRefDaily, balance: 4500, periods: [janAfterDec] }), 4400, 'partial refund after over-budget uncovered forecast');

  const pastPaidEv = Ex.toEvent(makeTrip({
    items: [{ id: 'h', name: 'Hotel', guess: 600, paid: { amount: 600, date: '2027-01-15', by: 'agent', tx: 'pp1', key: 'events/Portland Trip' }, payback: { from: 'Sam', amount: 300, by: '2027-02-20' }, options: [] }],
    unplanned: { amount: 0 },
  }), null);
  const pastExtraDaily = [
    { date: '2027-01-15', key: 'events/Portland Trip', amount: 600 },
    { date: '2027-02-10', key: 'events/Portland Trip', amount: -400 },
  ];
  const febAfterJan = makePeriod('feb', '2027-02-01', '2027-02-28', 4400, {});
  const ApastExtra = runBudget(febAfterJan, { today: '2027-02-15', events: [pastPaidEv], daily: pastExtraDaily, balance: 4800 });
  assert.deepStrictEqual([ApastExtra.reserves.find(r => r.id === 'portland').total, ApastExtra.reserves.find(r => r.id === 'portland').left], [-400, 0], 'past trip payback + extra refund creates no phantom left');
  assert.strictEqual(fcEnd({ today: '2027-02-15', events: [pastPaidEv], daily: pastExtraDaily, balance: 4800, periods: [febAfterJan] }), 4800, 'past trip payback + extra refund forecast');

  const skiJanOwnPb = makeTrip({
    id: 'ski-jan', name: 'Ski Trip', start: '2027-01-10', end: '2027-01-12',
    items: [{ id: 'h', name: 'Hotel', guess: 600, paid: { amount: 600, date: '2027-01-10', by: 'agent', tx: 'sj1', key: 'events/Ski Trip' }, payback: { from: 'Sam', amount: 300, by: '2027-01-20' }, options: [] }],
    unplanned: { amount: 0 },
  });
  const skiMarLater = makeTrip({
    id: 'ski-mar', name: 'Ski Trip', start: '2027-03-10', end: '2027-03-12',
    items: [{ id: 'p', name: 'Pass', guess: 300, options: [] }],
    unplanned: { amount: 0 },
  });
  const skiOwnPbEvs = [Ex.toEvent(skiJanOwnPb, null), Ex.toEvent(skiMarLater, null)];
  const skiOwnPbDaily = [
    { date: '2027-01-10', key: 'events/Ski Trip', amount: 600 },
    { date: '2027-01-18', key: 'events/Ski Trip', amount: -300 },
    { date: '2027-02-20', key: 'events/Ski Trip', amount: 200 },
    { date: '2027-03-11', key: 'events/Ski Trip', amount: 100 },
  ];
  const AfebSkiOwnPb = runBudget(makePeriod('feb', '2027-02-01', '2027-02-28', 4700, {}), { today: '2027-02-25', events: skiOwnPbEvs, daily: skiOwnPbDaily, balance: 4500 });
  assert.strictEqual(AfebSkiOwnPb.lines.find(l => l.key === 'oneTime').spent, 0, 'earlier same-named trip payback.into on events/<trip> does not hijack later trip charge');
  assert.strictEqual(AfebSkiOwnPb.reserves.find(r => r.id === 'ski-mar').spent, 200, 'Feb ski-mar part reserve captures Feb 20 charge');
  const AmarSkiOwnPb = runBudget(makePeriod('mar', '2027-03-01', '2027-03-31', 4500, {}), { today: '2027-03-12', events: skiOwnPbEvs, daily: skiOwnPbDaily, balance: 4400 });
  assert.deepStrictEqual([AmarSkiOwnPb.reserves.find(r => r.id === 'ski-mar').spentBefore, AmarSkiOwnPb.reserves.find(r => r.id === 'ski-mar').reserved], [200, 100], 'March ski-mar subtracts Feb 20 charge once');
  assert.strictEqual(B.planSpending(skiJanOwnPb, { events: skiOwnPbEvs, daily: skiOwnPbDaily, path: {} }).spent, 300, 'planSpending ski-jan keeps only Jan spend');
  assert.strictEqual(B.planSpending(skiMarLater, { events: skiOwnPbEvs, daily: skiOwnPbDaily, path: {} }).spent, 300, 'planSpending ski-mar keeps Feb+Mar spend');

  const tieA = makeTrip({ id: 'ski-jan', name: 'Ski Trip', start: '2027-01-18', end: '2027-01-18', items: [{ id: 'a', name: 'Pass', guess: 300, paid: { amount: 300, date: '2027-01-18', by: 'agent', tx: 'ta1', key: 'events/Ski Trip' }, options: [] }], unplanned: { amount: 0 } });
  const tieB = makeTrip({ id: 'ski-feb', name: 'Ski Trip', start: '2027-02-15', end: '2027-02-15', items: [{ id: 'b', name: 'Pass', guess: 300, options: [] }], unplanned: { amount: 0 } });
  for (const [label, trips] of [['chronological [ski-jan, ski-feb]', [tieA, tieB]], ['reversed [ski-feb, ski-jan]', [tieB, tieA]]]) {
    const evs = trips.map(t => Ex.toEvent(t, null));
    const tieDaily = [{ date: '2027-01-18', key: 'events/Ski Trip', amount: 300 }, { date: '2027-02-01', key: 'events/Ski Trip', amount: 200 }];
    const AfebTie = runBudget(makePeriod('feb', '2027-02-01', '2027-02-28', 4700, {}), { today: '2027-02-05', events: evs, daily: tieDaily, balance: 4500 });
    assert.strictEqual(AfebTie.reserves.find(r => r.id === 'ski-feb').spent, 0, `${label}: midpoint Feb 1 tie yields consistently to ski-jan in Feb`);
    assert.strictEqual(B.planSpending(tieA, { events: evs, daily: tieDaily, path: {} }).spent, 500, `${label}: planSpending ski-jan gets midpoint`);
    assert.strictEqual(B.planSpending(tieB, { events: evs, daily: tieDaily, path: {} }).spent, 0, `${label}: planSpending ski-feb agrees`);
    assert.strictEqual(B.expenseForRow({ date: '2027-02-01', key: 'events/Ski Trip', amount: 200 }, trips, evs).id, 'ski-jan', `${label}: expenseForRow agrees`);
  }
  const tieJan = makeTrip({ id: 'ski-jan', name: 'Ski Trip', start: '2027-01-10', end: '2027-01-10', items: [{ id: 'a', name: 'Pass', guess: 300, paid: { amount: 300, date: '2027-01-10', by: 'agent', tx: 'tj1', key: 'events/Ski Trip' }, options: [] }], unplanned: { amount: 0 } });
  const tieFeb = makeTrip({ id: 'ski-feb', name: 'Ski Trip', start: '2027-02-09', end: '2027-02-09', items: [{ id: 'b', name: 'Pass', guess: 300, options: [] }], unplanned: { amount: 0 } });
  const revEvs = [Ex.toEvent(tieFeb, null), Ex.toEvent(tieJan, null)];
  const midJanDaily = [{ date: '2027-01-10', key: 'events/Ski Trip', amount: 300 }, { date: '2027-01-25', key: 'events/Ski Trip', amount: 200 }];
  assert.strictEqual(fcEnd({ today: '2027-01-25', events: revEvs, daily: midJanDaily, balance: 4500, periods: [jan, feb], until: '2027-03-01' }), 4200, 'reversed midpoint Jan 25 covered forecast does not double-count ski-feb');
  assert.strictEqual(fcEnd({ today: '2027-01-25', events: revEvs, daily: midJanDaily, balance: 4500, periods: [jan], until: '2027-03-01' }), 4200, 'reversed midpoint Jan 25 uncovered forecast matches covered');

  const crossZeroEv = Ex.toEvent(makeTrip({
    items: [{ id: 'h', name: 'Hotel', guess: 600, paid: { amount: 600, date: '2027-02-04', by: 'agent', tx: 'cz1', key: 'other' }, payback: { from: 'Sam', amount: 300, by: '2027-02-15' }, options: [] }],
    unplanned: { amount: 0 },
  }), null);
  const crossZeroDaily = [{ date: '2027-01-15', key: 'events/Portland Trip', amount: 300 }, { date: '2027-01-20', key: 'other', amount: -300 }];
  const AcrossZero = runBudget(jan, { today: '2027-01-25', events: [crossZeroEv], daily: crossZeroDaily, balance: 5000 });
  assert.deepStrictEqual([AcrossZero.lines.find(l => l.key === 'other').spent, AcrossZero.lines.find(l => l.key === 'oneTime').spent], [0, 0], 'zero-net cross-category early spend + payback stays out of other and oneTime');
  assert.deepStrictEqual([AcrossZero.reserves.find(r => r.id === 'portland').total, AcrossZero.reserves.find(r => r.id === 'portland').spent, AcrossZero.reserves.find(r => r.id === 'portland').left], [0, 0, 0], 'cross-category zero-net part reserve balances to 0');

  const sameZeroDaily = [{ date: '2027-01-20', key: 'events/Portland Trip', amount: 300 }, { date: '2027-01-22', key: 'events/Portland Trip', amount: -300 }];
  const sameZeroTx = [
    { id: 'sz1', date: '2027-01-20', key: 'events/Portland Trip', amount: 300, name: 'DEP', account: 'chk', pending: false },
    { id: 'sz2', date: '2027-01-22', key: 'events/Portland Trip', amount: -300, name: 'SAM', account: 'chk', pending: false },
  ];
  const AsameZero = runBudget(makePeriod('jan', '2027-01-01', '2027-01-31', 5000, { groceries: 310 }), { today: '2027-01-22', events: [overpayEv], daily: sameZeroDaily, transactions: sameZeroTx, balance: 5000 });
  assert.strictEqual(AsameZero.lines.find(l => l.key === 'oneTime').spent, 0, 'zero-net same-category early spend + payback stays out of oneTime');
  assert.strictEqual(OV.todayView(AsameZero, '2027-01-22').spentToday, 0, 'todayView ignores zero-net early payback on its day');
  assert.strictEqual(OV.todaySpending(AsameZero, sameZeroTx, '2027-01-22').items[0].kind, 'reserve', 'todaySpending marks early payback as reserve');

  const closedNegEv = Ex.toEvent(makeTrip({
    items: [
      { id: 'h', name: 'Hotel', guess: 600, paid: { amount: 600, date: '2027-01-15', by: 'agent', tx: 'cn1', key: 'events/Portland Trip' }, payback: { from: 'Sam', amount: 300, by: '2027-02-20' }, options: [] },
      { id: 'f', name: 'Food', guess: 500, paid: { amount: 500, date: '2027-02-05', by: 'agent', tx: 'cn2', key: 'events/Portland Trip' }, options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  const closedNegDaily = [
    { date: '2027-01-15', key: 'events/Portland Trip', amount: 600 },
    { date: '2027-02-05', key: 'events/Portland Trip', amount: 500 },
    { date: '2027-02-08', key: 'events/Portland Trip', amount: -400 },
    { date: '2027-02-10', key: 'events/Portland Trip', amount: -300 },
  ];
  const febClosed = makePeriod('feb', '2027-02-01', '2027-02-28', 4400, {});
  const AclosedNeg = runBudget(febClosed, { today: '2027-02-15', events: [closedNegEv], daily: closedNegDaily, balance: 4600 });
  const rClosedNeg = AclosedNeg.reserves.find(r => r.id === 'portland');
  assert.deepStrictEqual([rClosedNeg.closed, rClosedNeg.released, rClosedNeg.reserved, rClosedNeg.left], [true, 400, -200, 0], 'closed reserve with negative spent releases all unspent money with $0 left');
  assert.strictEqual(fcEnd({ today: '2027-02-15', events: [closedNegEv], daily: closedNegDaily, balance: 4600, periods: [febClosed] }), 4600, 'closed negative-spent reserve traps no phantom forecast outflow');

  const matchPbEv = Ex.toEvent(makeTrip({
    match: ['events/Travel'],
    items: [{ id: 'h', name: 'Hotel', guess: 600, payDate: '2027-02-05', payback: { from: 'Sam', amount: 300, by: '2027-02-20' }, options: [] }],
    unplanned: { amount: 0 },
  }), null);
  const matchPbDaily = [{ date: '2027-01-20', key: 'events/Travel', amount: -300 }];
  const AjanMatchPb = runBudget(jan, { today: '2027-01-25', events: [matchPbEv], daily: matchPbDaily, balance: 5300 });
  assert.strictEqual(AjanMatchPb.lines.find(l => l.key === 'oneTime').spent, 0, 'early payback on explicit match key outside from..to stays out of oneTime');
  const AfebMatchPb = runBudget(makePeriod('feb', '2027-02-01', '2027-02-28', 5300, {}), { today: '2027-02-05', events: [matchPbEv], daily: matchPbDaily, balance: 5300 });
  assert.deepStrictEqual([AfebMatchPb.reserves.find(r => r.id === 'portland').paidBack, AfebMatchPb.reserves.find(r => r.id === 'portland').owed, AfebMatchPb.reserves.find(r => r.id === 'portland').left], [300, 0, 600], 'early payback on explicit match key outside from..to settles Feb payback');

  const archPaid = makeTrip({
    id: 'ski-feb', name: 'Ski Trip', start: '2027-02-10', end: '2027-02-12', archived: '2027-01-15',
    items: [
      { id: 'fl', name: 'Flight', guess: 300, paid: { amount: 300, date: '2027-01-10', by: 'agent', tx: 'ap1', key: 'events/Ski Trip' }, options: [] },
      { id: 'ht', name: 'Hotel', guess: 400, options: [] },
    ],
    unplanned: { amount: 0 },
  });
  const reschedSki = makeTrip({
    id: 'ski-mar', name: 'Ski Trip', start: '2027-03-10', end: '2027-03-12',
    items: [{ id: 'ht', name: 'Hotel', guess: 400, options: [] }],
    unplanned: { amount: 0 },
  });
  const archEv = Ex.toEvent(archPaid, null), reschedEv = Ex.toEvent(reschedSki, null);
  assert.strictEqual(archEv.date, '2027-01-10', 'cutAt clamps archived trip date to last surviving payment');
  const archDaily = [{ date: '2027-01-10', key: 'events/Ski Trip', amount: 300 }, { date: '2027-02-20', key: 'events/Ski Trip', amount: 200 }];
  const AfebArch = runBudget(makePeriod('feb', '2027-02-01', '2027-02-28', 4700, {}), { today: '2027-02-22', events: [archEv, reschedEv], daily: archDaily, balance: 4500 });
  assert.strictEqual(AfebArch.lines.find(l => l.key === 'oneTime').spent, 0, 'archived trip with historical paid item does not steal Feb 20 charge from rescheduled trip');
  assert.strictEqual(AfebArch.reserves.find(r => r.id === 'ski-mar').spent, 200, 'rescheduled ski-mar captures Feb 20 charge');
  const legacyArchEv = Object.assign({}, archEv, { date: '2027-02-10' });
  const loadedState = PS.load({ today: '2027-02-22' }, {
    docs: { 'plans/events': { plan: { events: [legacyArchEv, reschedEv], reminders: [] } } },
    expenses: [archPaid, reschedSki],
    series: {},
  });
  assert.strictEqual(loadedState.events.find(e => e.id === 'ski-feb').date, '2027-01-10', 'PepperState.load clamps legacy archived trip event date in memory');
  assert.strictEqual(legacyArchEv.date, '2027-02-10', 'PepperState.load does not mutate caller event doc');

  const multiIntoAlertEv = Ex.toEvent(makeTrip({
    items: [
      { id: 'a', name: 'Hotel A', guess: 300, paid: { amount: 300, date: '2027-02-04', by: 'agent', tx: 'ma1', key: 'other' }, payback: { from: 'Sam', amount: 150, by: '2027-02-20' }, options: [] },
      { id: 'b', name: 'Hotel B', guess: 200, paid: { amount: 200, date: '2027-02-04', by: 'agent', tx: 'ma2', key: 'groceries' }, payback: { from: 'Alex', amount: 100, by: '2027-02-20' }, options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  const Aalert = runBudget(makePeriod('feb', '2027-02-01', '2027-02-28', 5000, {}), { today: '2027-02-05', events: [multiIntoAlertEv], daily: [], balance: 5000 });
  const pbFlag = Aalert.flags.find(f => f.kind === 'payback');
  assert.ok(pbFlag && pbFlag.text.includes('other or groceries'), `payback alert names all payback.intos (${pbFlag && pbFlag.text})`);

  const day = '2026-12-10', demo = Demo.build(day);
  const montreal = demo.docs['expenses/montreal'].plan;
  montreal.match = [];
  montreal.items = [{ id: 'hotel', name: 'Hotel', guess: 600, payback: { from: 'Sam', amount: 300, by: '2027-01-25' }, options: [] }];
  montreal.unplanned = { amount: 0 };
  montreal.start = '2027-01-15';
  montreal.end = '2027-01-18';
  const evList = demo.docs['plans/events'].plan.events;
  const mIdx = evList.findIndex(e => e.expense === 'montreal');
  evList[mIdx] = Ex.toEvent(Object.assign({ id: 'montreal' }, montreal), null);
  const janP = { id: 'jan-2027', label: 'January 2027', start: '2027-01-01', end: '2027-01-31', cashGoal: 3000, opening: null, plans: [{ at: '2027-01-01', budgets: { groceries: 400 } }] };
  demo.docs['budgets/periods'].plan.periods.push(janP);
  demo.series.daily.push({ date: day, key: 'events/Montreal', amount: 600, count: 1 });
  demo.series.transactions.push({ id: 'montreal-front', date: day, key: 'events/Montreal', amount: 600, name: 'MONTREAL HOTEL', account: 'blue-cash', pending: false });
  const seedDocs = {};
  for (const [k, v] of Object.entries(demo.docs)) seedDocs[k] = typeof v === 'string' ? v : JSON.stringify(v);
  const R = await runHub(root, { seed: { docs: seedDocs, series: demo.series }, now: Date.parse(`${day}T15:00:00`), quiet: true });
  await R.boot();
  let pageCtx = null;
  const origRender = R.ctx.Pages.budget.render;
  R.ctx.Pages.budget.render = (el, c) => { pageCtx = c; return origRender(el, c); };
  R.ctx.location.hash = '#budget/jan-2027';
  R.H.route();
  await R.settle();
  const janHtml = String(R.dom.getSel('#view').innerHTML).replace(/<span class="c">([^<]*)<\/span>/g, '$1').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  assert.ok(!/spent of (−|-)/.test(janHtml), `Budget UI never renders "spent of −$..." (${janHtml})`);
  assert.ok(janHtml.includes('paid early'), 'Budget UI labels early-fronted shared trip as paid early');
  assert.ok(janHtml.includes('Paid back from earlier'), 'Projected waterfall includes negative reservedAtStart as Paid back from earlier');

  R.ctx.location.hash = '#budget/new';
  R.H.route();
  await R.settle();
  R.ctx.BudgetPage.setup.set('start', '2027-01-01');
  R.ctx.BudgetPage.setup.set('end', '2027-01-31');
  const setupRes = R.ctx.BudgetPage.setup.view(pageCtx.budgetCtx()).N.ev.reserves.find(r => r.id === 'montreal');
  assert.strictEqual(setupRes.spentBefore, 600, 'New period setup counts early trip spend via spentBeforeOf');
  assert.strictEqual(B.setAside(setupRes), -300, 'New period setup deducts early fronted hotel');

  const decId = Object.keys(R.H.S.path)[0];
  assert.ok(decId, 'demo has a decision on path');
  const offPath = makeTrip({ id: 'montreal-alt', name: 'Montreal', start: '2026-12-09', end: '2026-12-11', applies: { [decId]: ['not-chosen'] }, items: [{ id: 'a', name: 'Hotel', guess: 500, options: [] }], unplanned: { amount: 0 } });
  const offEv = Ex.toEvent(offPath, null);
  R.H.S.expenses.push(offPath);
  R.H.S.events.push(offEv);
  R.ctx.location.hash = '#transactions/montreal-front';
  R.H.route();
  await R.settle();
  const inspHtml = String(R.dom.getSel('#hub-insp-body').innerHTML);
  assert.ok(inspHtml.includes('#plans/montreal"') && !inspHtml.includes('#plans/montreal-alt'), `Transactions inspector skips non-applying simulation option trip (${inspHtml})`);
});

const fcEnd = ({ today = '2027-01-26', through = today, events, daily, transactions, balance, periods, until = '2027-04-01' }) => {
  const R = F.run({
    today, periods, events, daily, transactions,
    balances: [{ date: today, account: 'chk', balance }], accounts: ACCTS,
    categories: CATS, bills: [], deposits: [], coverage: { transactionsThrough: through }, path: {},
  }, { until, assumptions: {}, gapMonthly: 0 });
  return R.days[R.days.length - 1].cash;
};

test('competing payback.into trips, mixed explicit+default payback merging, archived match clamping and expenseForRow, loose taken txns, transactionsThrough > today, and paid-slice cap', () => {
  const jan = makePeriod('jan', '2027-01-01', '2027-01-31', 5000, {});
  const feb = makePeriod('feb', '2027-02-01', '2027-02-28', null, {});
  const mar = makePeriod('mar', '2027-03-01', '2027-03-31', null, {});

  const tripA = makeTrip({
    id: 'trip-a', name: 'Trip A', start: '2027-01-20', end: '2027-01-21',
    items: [{ id: 'ha', name: 'Hotel A', guess: 600, paid: { amount: 600, date: '2027-01-20', by: 'agent', tx: 'ta-h', key: 'other' }, payback: { from: 'Sam', amount: 300, by: '2027-01-30' }, options: [] }],
    unplanned: { amount: 0 },
  });
  const tripB = makeTrip({
    id: 'trip-b', name: 'Trip B', start: '2027-01-25', end: '2027-01-27',
    items: [{ id: 'hb', name: 'Hotel B', guess: 600, paid: { amount: 600, date: '2027-01-25', by: 'agent', tx: 'tb-h', key: 'other' }, payback: { from: 'Alex', amount: 300, by: '2027-01-30' }, options: [] }],
    unplanned: { amount: 0 },
  });
  const samePbEvs = [Ex.toEvent(tripA, null), Ex.toEvent(tripB, null)];
  const samePbDaily = [
    { date: '2027-01-20', key: 'other', amount: 600 },
    { date: '2027-01-25', key: 'other', amount: 600 },
    { date: '2027-01-26', key: 'other', amount: -300 },
  ];
  const AsamePb = runBudget(jan, { today: '2027-01-26', events: samePbEvs, daily: samePbDaily, balance: 4100 });
  const rA = AsamePb.reserves.find(r => r.id === 'trip-a'), rB = AsamePb.reserves.find(r => r.id === 'trip-b');
  assert.deepStrictEqual([rA.spent, rA.paidBack, rA.owed, rA.left, rA.over], [600, 0, 300, 0, false], 'competing payback.into trip-a keeps its own spent and owed');
  assert.deepStrictEqual([rB.spent, rB.paidBack, rB.owed, rB.left, rB.over], [300, 300, 0, 0, false], 'competing payback.into trip-b gets nearest Jan 26 payback on both spent and paidBack');
  assert.strictEqual(fcEnd({ today: '2027-01-26', events: samePbEvs, daily: samePbDaily, balance: 4100, periods: [jan], until: '2027-02-01' }), 4400, 'competing payback.into forecast ends exact');

  const mixedDefaultEv = Ex.toEvent(makeTrip({
    match: ['events/Travel'],
    items: [
      { id: 'h1', name: 'Hotel 1', guess: 600, paid: { amount: 600, date: '2027-02-04', by: 'agent', tx: 'md1', key: 'other' }, payback: { from: 'Sam', amount: 300, by: '2027-02-15' }, options: [] },
      { id: 'h2', name: 'Hotel 2', guess: 600, payDate: '2027-02-07', payback: { from: 'Alex', amount: 300, by: '2027-02-20' }, options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  const alexEarlyDaily = [{ date: '2027-01-20', key: 'events/Travel', amount: -300 }];
  const AjanAlex = runBudget(jan, { today: '2027-01-25', events: [mixedDefaultEv], daily: alexEarlyDaily, balance: 5300 });
  assert.strictEqual(AjanAlex.lines.find(l => l.key === 'oneTime').spent, 0, 'merged explicit+default payback preserves match key for early payback');
  const AfebAlex = runBudget(makePeriod('feb', '2027-02-01', '2027-02-28', 5300, {}), { today: '2027-02-02', events: [mixedDefaultEv], daily: alexEarlyDaily, balance: 5300 });
  const rFebAlex = AfebAlex.reserves.find(r => r.id === 'portland');
  assert.deepStrictEqual([rFebAlex.paidBack, rFebAlex.owed], [300, 300], 'Feb counts Alex early events/Travel payback when merged with Sam other payback');
  assert.strictEqual(fcEnd({ today: '2027-02-02', events: [mixedDefaultEv], daily: alexEarlyDaily, balance: 5300, periods: [makePeriod('feb', '2027-02-01', '2027-02-28', 5300, {})], until: '2027-03-01' }), 4400, 'merged explicit+default payback covered forecast');
  assert.strictEqual(fcEnd({ today: '2027-01-25', events: [mixedDefaultEv], daily: alexEarlyDaily, balance: 5300, periods: [jan], until: '2027-03-01' }), 4400, 'merged explicit+default payback uncovered forecast');

  const mixedAlertEv = Ex.toEvent(makeTrip({
    match: [],
    items: [
      { id: 'h1', name: 'Hotel 1', guess: 600, paid: { amount: 600, date: '2027-02-04', by: 'agent', tx: 'ma1', key: 'other' }, payback: { from: 'Sam', amount: 300, by: '2027-02-15' }, options: [] },
      { id: 'h2', name: 'Hotel 2', guess: 600, payDate: '2027-02-07', payback: { from: 'Alex', amount: 300, by: '2027-02-20' }, options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  const AfebSamPaid = runBudget(makePeriod('feb', '2027-02-01', '2027-02-28', 4700, {}), {
    today: '2027-02-06', events: [mixedAlertEv],
    daily: [{ date: '2027-02-04', key: 'other', amount: 600 }, { date: '2027-02-05', key: 'other', amount: -300 }],
    balance: 4700,
  });
  const alexAlert = AfebSamPaid.flags.find(f => f.kind === 'payback');
  assert.ok(alexAlert && alexAlert.text.includes('Portland Trip') && !alexAlert.text.includes('other'), `payback alert names only still-owed slice keys (${alexAlert && alexAlert.text})`);

  const archMatchTrip = makeTrip({
    id: 'ski-feb', name: 'Ski Trip', start: '2027-02-10', end: '2027-02-12', match: ['events/Travel'], archived: '2027-01-15',
    items: [
      { id: 'fl', name: 'Flight', guess: 300, paid: { amount: 300, date: '2027-01-10', by: 'agent', tx: 'am1', key: 'events/Ski Trip' }, options: [] },
      { id: 'ht', name: 'Hotel', guess: 400, options: [] },
    ],
    unplanned: { amount: 0 },
  });
  const activeSkiMar = makeTrip({
    id: 'ski-mar', name: 'Ski Trip', start: '2027-03-10', end: '2027-03-12',
    items: [{ id: 'ht', name: 'Hotel', guess: 400, options: [] }],
    unplanned: { amount: 0 },
  });
  const archMatchEv = Ex.toEvent(archMatchTrip, null), activeSkiMarEv = Ex.toEvent(activeSkiMar, null);
  assert.deepStrictEqual([archMatchEv.date, archMatchEv.from, archMatchEv.to], ['2027-01-10', '2027-02-10', '2027-01-15'], 'cutAt clamps date and to without pulling from backward before start');
  assert.deepStrictEqual(Ev.tripSpan(archMatchEv), ['2027-01-10', '2027-01-15'], 'archived trip with match keeps span <= archive day');
  const archMatchDaily = [{ date: '2027-01-10', key: 'events/Ski Trip', amount: 300 }, { date: '2027-02-20', key: 'events/Ski Trip', amount: 200 }];
  const AfebArchM = runBudget(makePeriod('feb', '2027-02-01', '2027-02-28', 4700, {}), { today: '2027-02-22', events: [archMatchEv, activeSkiMarEv], daily: archMatchDaily, balance: 4500 });
  assert.strictEqual(AfebArchM.lines.find(l => l.key === 'oneTime').spent, 0, 'archived trip with match does not steal Feb 20 charge from ski-mar');
  assert.strictEqual(AfebArchM.reserves.find(r => r.id === 'ski-mar').spent, 200, 'ski-mar gets Feb 20 charge');
  const legacyArchMatchEv = Object.assign({}, archMatchEv, { date: '2027-02-10', from: '2027-02-10', to: '2027-02-12' });
  const loadedArchMatch = PS.load({ today: '2027-02-22' }, {
    docs: { 'plans/events': { plan: { events: [legacyArchMatchEv, activeSkiMarEv], reminders: [] } } },
    expenses: [archMatchTrip, activeSkiMar],
    series: {},
  });
  const clampedEv = loadedArchMatch.events.find(e => e.id === 'ski-feb');
  assert.deepStrictEqual([clampedEv.date, clampedEv.from, clampedEv.to], ['2027-01-10', '2027-02-10', '2027-01-15'], 'markEnvelopes clamps date and to without pulling from backward before start');

  const archJanTx = { id: 'am1', date: '2027-01-10', key: 'events/Ski Trip', amount: 300, name: 'AIR', account: 'chk', pending: false };
  const activeFebTx = { id: 'am2', date: '2027-02-20', key: 'events/Ski Trip', amount: 200, name: 'HOTEL', account: 'chk', pending: false };
  assert.strictEqual(B.expenseForRow(archJanTx, [archMatchTrip, activeSkiMar], [archMatchEv, activeSkiMarEv], {}), null, 'expenseForRow does not attribute archived trip Jan 10 flight to active ski-mar');
  assert.strictEqual(B.expenseForRow(activeFebTx, [archMatchTrip, activeSkiMar], [archMatchEv, activeSkiMarEv], {}).id, 'ski-mar', 'expenseForRow attributes Feb 20 charge to active ski-mar');
  const wkArch = OV.weekView({
    today: '2027-03-11', from: '2027-03-10', transactions: [archJanTx, activeFebTx], daily: archMatchDaily,
    events: [archMatchEv, activeSkiMarEv],
    expenses: [archMatchTrip, { id: activeSkiMar.id, name: activeSkiMar.name, kind: 'trip', start: activeSkiMar.start, end: activeSkiMar.end, match: [], expected: 400 }],
    path: {},
  });
  assert.strictEqual(wkArch.spans.find(s => s.id === 'ski-mar').spent, 200, 'weekView span for ski-mar excludes archived ski-feb flight');

  const looseClaimPlan = Ex.toEvent({
    id: 'desk', name: 'Desk', kind: 'project', start: '2027-01-10', end: '2027-01-25', match: [],
    items: [{ id: 'd1', name: 'Desk', guess: 300, paid: { amount: 300, date: '2027-01-18', by: 'you', key: 'events/Portland Trip' }, options: [] }],
  }, null);
  const looseTakenTx = [{ id: 'tx-loose', date: '2027-01-18', key: 'events/Portland Trip', amount: 300, name: 'DESK', account: 'chk', pending: false }];
  const Aloose = runBudget(jan, {
    today: '2027-01-25', events: [Ex.toEvent(makeTrip(), null), looseClaimPlan],
    daily: [{ date: '2027-01-18', key: 'events/Portland Trip', amount: 300 }],
    transactions: looseTakenTx, balance: 4700,
  });
  assert.ok(!Aloose.reserves.some(r => r.id === 'portland'), 'zero-net taken row without paid.tx emits no phantom $0 part reserve even when transactions are passed');

  const aheadDaily = [
    { date: '2027-01-15', key: 'events/Portland Trip', amount: 300 },
    { date: '2027-01-25', key: 'events/Portland Trip', amount: 250 },
  ];
  const baseTripEv = Ex.toEvent(makeTrip(), null);
  const AfebAheadThru = runBudget(feb, { today: '2027-01-20', through: '2027-01-25', events: [baseTripEv], daily: aheadDaily, balance: 4700 });
  assert.strictEqual(AfebAheadThru.reserves.find(r => r.id === 'portland').spentBefore, 550, 'Budget.analyze(feb) aligns with transactionsThrough > today');
  assert.strictEqual(fcEnd({ today: '2027-01-20', through: '2027-01-25', events: [baseTripEv], daily: aheadDaily, balance: 4700, periods: [jan, feb], until: '2027-03-01' }), 4000, 'Forecast.run covered does not double-count rows between today and transactionsThrough');
  assert.strictEqual(fcEnd({ today: '2027-01-20', through: '2027-01-25', events: [baseTripEv], daily: aheadDaily, balance: 4700, periods: [jan], until: '2027-03-01' }), 4000, 'Forecast.run uncovered agrees when transactionsThrough > today');

  const refundFlightEv = Ex.toEvent(makeTrip({
    start: '2027-03-05', end: '2027-03-08',
    items: [
      { id: 'fl', name: 'Flight', guess: 300, paid: { amount: 300, date: '2027-01-28', by: 'agent', tx: 'rf1', key: 'events/Portland Trip' }, options: [] },
      { id: 'ht', name: 'Hotel', guess: 500, payDate: '2027-03-05', options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  const refundFlightDaily = [
    { date: '2027-01-28', key: 'events/Portland Trip', amount: 300 },
    { date: '2027-01-30', key: 'events/Portland Trip', amount: -150 },
    { date: '2027-02-02', key: 'events/Portland Trip', amount: 500 },
  ];
  const febAfterRf = makePeriod('feb', '2027-02-01', '2027-02-28', 4850, {});
  const AfebRf = runBudget(febAfterRf, { today: '2027-02-15', events: [refundFlightEv], daily: refundFlightDaily, balance: 4350 });
  const rFebRf = AfebRf.reserves.find(r => r.id === 'portland');
  assert.deepStrictEqual([rFebRf.total, rFebRf.spent, rFebRf.left, rFebRf.over], [500, 500, 0, false], 'Feb $500 charge toward Mar hotel is not swallowed by prior Jan flight price-drop refund');
  const AmarRf = runBudget(mar, { today: '2027-02-15', events: [refundFlightEv], daily: refundFlightDaily, balance: 4350 });
  assert.deepStrictEqual([AmarRf.reserves.find(r => r.id === 'portland').spentBefore, AmarRf.reserves.find(r => r.id === 'portland').reserved], [500, 0], 'Mar reserves $0 when Feb already paid the $500 hotel');
  assert.strictEqual(fcEnd({ today: '2027-02-15', events: [refundFlightEv], daily: refundFlightDaily, balance: 4350, periods: [febAfterRf, mar] }), 4350, 'prior flight refund + Feb hotel payment covered forecast');
  assert.strictEqual(fcEnd({ today: '2027-02-15', events: [refundFlightEv], daily: refundFlightDaily, balance: 4350, periods: [febAfterRf] }), 4350, 'prior flight refund + Feb hotel payment uncovered forecast');

  const offFeedFlightEv = Ex.toEvent(makeTrip({
    start: '2027-03-05', end: '2027-03-08',
    items: [
      { id: 'fl', name: 'Flight', guess: 300, paid: { amount: 300, date: '2027-01-15', by: 'you', settled: true }, options: [] },
      { id: 'ht', name: 'Hotel', guess: 500, payDate: '2027-03-05', options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  const offFeedDaily = [{ date: '2027-02-10', key: 'events/Portland Trip', amount: 500 }];
  const febOffFeed = makePeriod('feb', '2027-02-01', '2027-02-28', 5000, {});
  const AfebOff = runBudget(febOffFeed, { today: '2027-02-15', events: [offFeedFlightEv], daily: offFeedDaily, balance: 4500 });
  assert.deepStrictEqual([AfebOff.reserves.find(r => r.id === 'portland').total, AfebOff.reserves.find(r => r.id === 'portland').over], [500, false], 'Feb $500 hotel payment is not swallowed by off-feed Jan settled flight');
  assert.strictEqual(runBudget(mar, { today: '2027-02-15', events: [offFeedFlightEv], daily: offFeedDaily, balance: 4500 }).reserves.find(r => r.id === 'portland').reserved, 0, 'Mar reserves $0 after Feb paid hotel');
});

test('same-period match payback outside from..to, moneyIn with moved credits, backOwner/lineOf alignment, uncovered P0.end cap, paid-slice posting windows, open-ended match, and expenseForRow match yield', () => {
  const jan = makePeriod('jan', '2027-01-01', '2027-01-31', 5000, {});
  const febOpen = makePeriod('feb', '2027-02-01', '2027-02-28', 5000, {});
  const febProj = makePeriod('feb', '2027-02-01', '2027-02-28', null, {});
  const mar = makePeriod('mar', '2027-03-01', '2027-03-31', null, {});

  const samePeriodMatchEv = Ex.toEvent(makeTrip({
    match: ['events/Travel'],
    items: [{ id: 'ht', name: 'Hotel', guess: 600, payDate: '2027-02-05', payback: { from: 'Sam', amount: 300, by: '2027-02-20' }, options: [] }],
    unplanned: { amount: 0 },
  }), null);
  for (const [label, pbDate, today] of [['after to', '2027-02-15', '2027-02-16'], ['before from', '2027-02-01', '2027-02-16']]) {
    const spDaily = [
      { date: '2027-02-05', key: 'events/Travel', amount: 600 },
      { date: pbDate, key: 'events/Travel', amount: -300 },
    ];
    const Asp = runBudget(febOpen, { today, events: [samePeriodMatchEv], daily: spDaily, balance: 4700 });
    const rsp = Asp.reserves.find(r => r.id === 'portland');
    assert.deepStrictEqual([rsp.spent, rsp.paidBack, rsp.owed, rsp.left, rsp.over], [300, 300, 0, 0, false], `same-period match payback ${label}: reserve settles cleanly`);
    assert.strictEqual(Asp.lines.find(l => l.key === 'oneTime').spent, 0, `same-period match payback ${label}: oneTime is $0`);
    const tv = OV.todayView(Asp, pbDate);
    assert.strictEqual(tv.spentToday, 0, `same-period match payback ${label}: todayView spentToday is $0`);
    assert.strictEqual(fcEnd({ today, events: [samePeriodMatchEv], daily: spDaily, balance: 4700, periods: [febOpen], until: '2027-03-01' }), 4700, `same-period match payback ${label}: forecast ends at $4700`);
  }

  const deskMoveEv = Ex.toEvent({
    id: 'desk', name: 'Desk', kind: 'project', start: '2027-01-20', end: '2027-01-21', match: [],
    items: [{ id: 'd1', name: 'Desk', guess: 600, paid: { amount: 600, date: '2027-01-20', by: 'you', key: 'events/Travel' }, payback: { from: 'Sam', amount: 300, by: '2027-01-28' }, options: [] }],
  }, null);
  const travelMoveEv = Ex.toEvent(makeTrip({
    id: 'travel', name: 'Travel', start: '2027-01-05', end: '2027-01-06', match: [],
    items: [{ id: 'ht', name: 'Hotel', guess: 600, paid: { amount: 600, date: '2027-01-05', by: 'you', key: 'events/Travel' }, payback: { from: 'Alex', amount: 300, by: '2027-01-15' }, options: [] }],
    unplanned: { amount: 0 },
  }), null);
  const sharedMoveDaily = [
    { date: '2027-01-05', key: 'events/Travel', amount: 600 },
    { date: '2027-01-07', key: 'events/Travel', amount: -300 },
    { date: '2027-01-20', key: 'events/Travel', amount: 600 },
  ];
  const sharedMoveTxns = [
    { id: 'ot0', date: '2027-01-05', key: 'events/Travel', amount: 600, name: 'HOTEL', account: 'chk', pending: false },
    { id: 'ot1', date: '2027-01-07', key: 'events/Travel', amount: -300, name: 'ALEX', account: 'chk', pending: false },
    { id: 'ot2', date: '2027-01-20', key: 'events/Travel', amount: 600, name: 'DESK', account: 'chk', pending: false },
  ];
  for (const [tag, txns] of [['daily only', null], ['with transactions', sharedMoveTxns]]) {
    const AjanShared = runBudget(jan, { today: '2027-01-25', events: [deskMoveEv, travelMoveEv], daily: sharedMoveDaily, transactions: txns, balance: 4100 });
    const rDesk = AjanShared.reserves.find(r => r.id === 'desk');
    const rTrv = AjanShared.reserves.find(r => r.id === 'travel');
    assert.deepStrictEqual([rDesk.spent, rDesk.paidBack, rDesk.owed, rDesk.left, rDesk.over], [600, 0, 300, 0, false], `non-trip desk ${tag} does not double-count credit moved to closer same-period trip`);
    assert.deepStrictEqual([rTrv.spent, rTrv.paidBack, rTrv.owed, rTrv.left, rTrv.over], [300, 300, 0, 0, false], `closer same-period trip ${tag} receives moved credit`);
    assert.strictEqual(fcEnd({ today: '2027-01-25', events: [deskMoveEv, travelMoveEv], daily: sharedMoveDaily, transactions: txns, balance: 4100, periods: [jan, febProj], until: '2027-03-01' }), 4400, `shared moved credit covered forecast (${tag})`);
    assert.strictEqual(fcEnd({ today: '2027-01-25', events: [deskMoveEv, travelMoveEv], daily: sharedMoveDaily, transactions: txns, balance: 4100, periods: [jan], until: '2027-03-01' }), 4400, `shared moved credit uncovered forecast (${tag})`);
  }

  const montrealEv = Ex.toEvent(makeTrip({
    id: 'montreal', name: 'Montreal', start: '2027-01-20', end: '2027-01-21', match: ['events/Travel'],
    items: [{ id: 'm1', name: 'Hotel', guess: 600, payDate: '2027-01-20', payback: { from: 'Sam', amount: 300, by: '2027-01-30' }, options: [] }],
    unplanned: { amount: 0 },
  }), null);
  const travelTripEv = Ex.toEvent(makeTrip({
    id: 'travel', name: 'Travel', start: '2027-02-05', end: '2027-02-07', match: [],
    items: [{ id: 't1', name: 'Hotel', guess: 600, payDate: '2027-02-05', payback: { from: 'Alex', amount: 300, by: '2027-02-20' }, options: [] }],
    unplanned: { amount: 0 },
  }), null);
  const clashDaily = [
    { date: '2027-01-20', key: 'events/Travel', amount: 600 },
    { date: '2027-01-25', key: 'events/Travel', amount: -300 },
  ];
  const AjanClash = runBudget(jan, { today: '2027-01-26', events: [montrealEv, travelTripEv], daily: clashDaily, balance: 4700 });
  const rMon = AjanClash.reserves.find(r => r.id === 'montreal');
  const rTrv = AjanClash.reserves.find(r => r.id === 'travel');
  assert.deepStrictEqual([rMon.spent, rMon.paidBack, rMon.owed, rMon.left, rMon.over], [300, 300, 0, 0, false], 'same-period implicit match payback settles montreal instead of being stolen by future Travel ownKey');
  assert.strictEqual(rTrv, undefined, 'future Feb Travel does not steal Jan montreal payback');
  assert.strictEqual(fcEnd({ today: '2027-01-26', events: [montrealEv, travelTripEv], daily: clashDaily, balance: 4700, periods: [jan, febProj], until: '2027-03-01' }), 4400, 'same-period match payback clash covered forecast ends at $4400');
  assert.strictEqual(fcEnd({ today: '2027-01-26', events: [montrealEv, travelTripEv], daily: clashDaily, balance: 4700, periods: [jan], until: '2027-03-01' }), 4400, 'same-period match payback clash uncovered forecast ends at $4400');
  assert.strictEqual(fcEnd({ today: '2027-02-01', events: [montrealEv, travelTripEv], daily: clashDaily, balance: 4700, periods: [jan, febProj], until: '2027-03-01' }), 4400, 'same-period match payback clash stays $4400 after Jan ends');

  const febHotelEv = Ex.toEvent(makeTrip({
    items: [{ id: 'ht', name: 'Hotel', guess: 500, payDate: '2027-02-05', options: [] }],
    unplanned: { amount: 0 },
  }), null);
  const nextMonthDaily = [{ date: '2027-02-01', key: 'events/Portland Trip', amount: 500 }];
  assert.strictEqual(fcEnd({ today: '2027-01-31', through: '2027-02-01', events: [febHotelEv], daily: nextMonthDaily, balance: 5000, periods: [jan, febProj], until: '2027-03-01' }), 4500, 'covered forecast with transactionsThrough > P0.end');
  assert.strictEqual(fcEnd({ today: '2027-01-31', through: '2027-02-01', events: [febHotelEv], daily: nextMonthDaily, balance: 5000, periods: [jan], until: '2027-03-01' }), 4500, 'uncovered forecast caps through at P0.end when A0 uses ledger cash');

  const p1 = makePeriod('p1', '2027-01-01', '2027-01-15', 5000, {});
  const p2Ref = makePeriod('p2', '2027-01-16', '2027-02-15', 4850, {});
  const p2Off = makePeriod('p2', '2027-01-16', '2027-02-15', 5000, {});
  const p3 = makePeriod('p3', '2027-02-16', '2027-03-15', null, {});
  const jan10RefundEv = Ex.toEvent(makeTrip({
    start: '2027-03-05', end: '2027-03-08',
    items: [
      { id: 'fl', name: 'Flight', guess: 300, paid: { amount: 300, date: '2027-01-10', by: 'you', key: 'events/Portland Trip' }, options: [] },
      { id: 'ht', name: 'Hotel', guess: 500, payDate: '2027-03-05', options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  const customRefDaily = [
    { date: '2027-01-10', key: 'events/Portland Trip', amount: 300 },
    { date: '2027-01-12', key: 'events/Portland Trip', amount: -150 },
    { date: '2027-01-20', key: 'events/Portland Trip', amount: 500 },
  ];
  assert.strictEqual(runBudget(p3, { today: '2027-01-25', events: [jan10RefundEv], daily: customRefDaily, balance: 4350 }).reserves.find(r => r.id === 'portland').reserved, 0, 'custom mid-month periods: p3 reserves $0 after p1 refund and p2 hotel');
  assert.strictEqual(fcEnd({ today: '2027-01-25', events: [jan10RefundEv], daily: customRefDaily, balance: 4350, periods: [p1, p2Ref, p3] }), 4350, 'custom mid-month refund covered forecast');
  assert.strictEqual(fcEnd({ today: '2027-01-25', events: [jan10RefundEv], daily: customRefDaily, balance: 4350, periods: [p1, p2Ref] }), 4350, 'custom mid-month refund uncovered forecast');

  const sameWeekHotelDaily = [
    { date: '2027-01-10', key: 'events/Portland Trip', amount: 300 },
    { date: '2027-01-12', key: 'events/Portland Trip', amount: -150 },
    { date: '2027-01-14', key: 'events/Portland Trip', amount: 500 },
  ];
  assert.strictEqual(runBudget(mar, { today: '2027-01-25', events: [jan10RefundEv], daily: sameWeekHotelDaily, balance: 4350 }).reserves.find(r => r.id === 'portland').reserved, 0, 'same-week hotel after flight landed and refunded is not swallowed by flight slice');

  const jan10OffEv = Ex.toEvent(makeTrip({
    start: '2027-03-05', end: '2027-03-08',
    items: [
      { id: 'fl', name: 'Flight', guess: 300, paid: { amount: 300, date: '2027-01-10', by: 'you', settled: true }, options: [] },
      { id: 'ht', name: 'Hotel', guess: 500, payDate: '2027-03-05', options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  const jan20HotelDaily = [{ date: '2027-01-20', key: 'events/Portland Trip', amount: 500 }];
  assert.strictEqual(runBudget(p3, { today: '2027-01-25', events: [jan10OffEv], daily: jan20HotelDaily, balance: 4500 }).reserves.find(r => r.id === 'portland').reserved, 0, 'custom mid-month off-feed flight: p3 reserves $0');
  assert.strictEqual(fcEnd({ today: '2027-01-25', events: [jan10OffEv], daily: jan20HotelDaily, balance: 4500, periods: [p1, p2Off, p3] }), 4500, 'custom mid-month off-feed covered forecast');
  assert.strictEqual(fcEnd({ today: '2027-01-25', events: [jan10OffEv], daily: jan20HotelDaily, balance: 4500, periods: [p1, p2Off] }), 4500, 'custom mid-month off-feed uncovered forecast');
  assert.deepStrictEqual([
    runBudget(mar, { today: '2027-01-25', events: [jan10OffEv], daily: jan20HotelDaily, balance: 4500 }).reserves.find(r => r.id === 'portland').spentBefore,
    runBudget(mar, { today: '2027-01-25', events: [jan10OffEv], daily: jan20HotelDaily, balance: 4500 }).reserves.find(r => r.id === 'portland').reserved,
  ], [500, 0], 'same-month off-feed flight does not swallow Jan 20 hotel in standard monthly periods');
  assert.strictEqual(fcEnd({ today: '2027-01-25', events: [jan10OffEv], daily: jan20HotelDaily, balance: 4500, periods: [jan, febProj, mar] }), 4500, 'same-month off-feed covered forecast');

  const crossMonthPostEv = Ex.toEvent(makeTrip({
    start: '2027-03-05', end: '2027-03-08',
    items: [
      { id: 'fl', name: 'Flight', guess: 300, paid: { amount: 300, date: '2027-01-29', by: 'you', settled: true }, options: [] },
      { id: 'ht', name: 'Hotel', guess: 500, payDate: '2027-03-05', options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  const crossMonthDaily = [{ date: '2027-02-01', key: 'events/Portland Trip', amount: 300 }];
  const AfebPost = runBudget(febOpen, { today: '2027-02-10', events: [crossMonthPostEv], daily: crossMonthDaily, balance: 4700 });
  const rFebPost = AfebPost.reserves.find(r => r.id === 'portland');
  assert.deepStrictEqual([rFebPost.total, rFebPost.spent, rFebPost.left], [300, 300, 0], 'Feb 1 bank posting of Jan 29 bought flight stays out of oneTime via part reserve');
  assert.strictEqual(AfebPost.lines.find(l => l.key === 'oneTime').spent, 0, 'Feb 1 posting leaves oneTime at $0');
  assert.strictEqual(runBudget(mar, { today: '2027-02-10', events: [crossMonthPostEv], daily: crossMonthDaily, balance: 4700 }).reserves.find(r => r.id === 'portland').reserved, 500, 'Mar still reserves $500 for unpaid hotel when Feb 1 posting belongs to Jan 29 flight');
  assert.strictEqual(fcEnd({ today: '2027-02-10', events: [crossMonthPostEv], daily: crossMonthDaily, balance: 4700, periods: [febOpen, mar] }), 4200, 'month-boundary bank posting covered forecast ends at $4200');
  assert.strictEqual(fcEnd({ today: '2027-02-10', events: [crossMonthPostEv], daily: crossMonthDaily, balance: 4700, periods: [febOpen] }), 4200, 'month-boundary bank posting uncovered forecast ends at $4200');

  const openEndEv = Ex.toEvent(makeTrip({
    start: '2027-02-04', end: null, match: ['events/Travel'], matchFrom: '2027-01-01',
    items: [{ id: 'f', name: 'Flight', guess: 500, options: [] }],
    unplanned: { amount: 0 },
  }), null);
  const openEndDaily = [{ date: '2027-01-15', key: 'events/Travel', amount: 300 }];
  const AjanOpen = runBudget(jan, { today: '2027-01-20', events: [openEndEv], daily: openEndDaily, balance: 4700 });
  assert.strictEqual(AjanOpen.lines.find(l => l.key === 'oneTime').spent, 0, 'explicit match with end: null captures Jan charge out of oneTime');
  assert.strictEqual(AjanOpen.reserves.find(r => r.id === 'portland').total, 300, 'explicit match with end: null creates $300 early part reserve');
  const AfebOpen = runBudget(febProj, { today: '2027-01-20', events: [openEndEv], daily: openEndDaily, balance: 4700 });
  assert.deepStrictEqual([AfebOpen.reserves.find(r => r.id === 'portland').spentBefore, AfebOpen.reserves.find(r => r.id === 'portland').reserved], [300, 200], 'explicit match with end: null deducts $300 spentBefore in Feb');

  const archSkiMatch = makeTrip({
    id: 'ski-feb', name: 'Ski Trip', start: '2027-01-10', end: '2027-01-15', archived: '2027-01-15', match: ['events/Travel'],
    items: [{ id: 's1', name: 'Flight', guess: 300, paid: { amount: 300, date: '2027-01-10', by: 'you' }, options: [] }],
    unplanned: { amount: 0 },
  });
  const activeTravelMar = makeTrip({
    id: 'travel-mar', name: 'Travel', start: '2027-03-10', end: '2027-03-12', match: [],
    items: [{ id: 't1', name: 'Hotel', guess: 400, options: [] }],
    unplanned: { amount: 0 },
  });
  const archSkiMatchEv = Ex.toEvent(archSkiMatch, null), activeTravelMarEv = Ex.toEvent(activeTravelMar, null);
  assert.strictEqual(B.expenseForRow({ id: 'tx2', date: '2027-01-12', key: 'events/Travel', amount: 150 }, [archSkiMatch, activeTravelMar], [archSkiMatchEv, activeTravelMarEv], {}), null, 'expenseForRow yields to another applying event explicit match window');
  assert.strictEqual(B.expenseForRow({ id: 'tx3', date: '2027-03-11', key: 'events/Travel', amount: 150 }, [archSkiMatch, activeTravelMar], [archSkiMatchEv, activeTravelMarEv], {}).id, 'travel-mar', 'expenseForRow still matches active Travel outside archived match window');
});

test('ownCredits cap on backMoves, prior-month paid-slice refunds, >5d refunds and late Paid look-back, multi-slice non-trip pbSpan, open-ended planSpending/weekView, out-of-period match blockers, and $0 trip expenseForRow', () => {
  const jan = makePeriod('jan', '2027-01-01', '2027-01-31', 5000, {});
  const febOpen = makePeriod('feb', '2027-02-01', '2027-02-28', 5000, {});
  const febProj = makePeriod('feb', '2027-02-01', '2027-02-28', null, {});
  const mar = makePeriod('mar', '2027-03-01', '2027-03-31', null, {});

  const insidePbEv = Ex.toEvent(makeTrip({
    match: ['events/Travel'],
    items: [{ id: 'ht', name: 'Hotel', guess: 600, payDate: '2027-02-05', payback: { from: 'Sam', amount: 300, by: '2027-02-20' }, options: [] }],
    unplanned: { amount: 0 },
  }), null);
  const fullInsideDaily = [
    { date: '2027-02-05', key: 'events/Travel', amount: 600 },
    { date: '2027-02-06', key: 'events/Travel', amount: -300 },
    { date: '2027-02-10', key: 'events/Travel', amount: -200 },
  ];
  const Ainside = runBudget(febOpen, { today: '2027-02-11', events: [insidePbEv], daily: fullInsideDaily, balance: 4900 });
  const rInside = Ainside.reserves.find(r => r.id === 'portland');
  assert.deepStrictEqual([rInside.spent, rInside.paidBack, rInside.owed, rInside.left, rInside.over], [300, 300, 0, 0, false], 'inside-window payback does not pull unrelated outside-window refund');
  assert.strictEqual(Ainside.lines.find(l => l.key === 'oneTime').spent, -200, 'unrelated outside-window refund stays on oneTime');
  const fullInsideWithSpend = fullInsideDaily.concat([{ date: '2027-02-09', key: 'events/Concert', amount: 200 }]);
  assert.strictEqual(fcEnd({ today: '2027-02-11', events: [insidePbEv], daily: fullInsideWithSpend, balance: 4700, periods: [febOpen], until: '2027-03-01' }), 4700, 'inside-window payback does not steal outside refund away from oneTime in forecast');
  const splitPbDaily = [
    { date: '2027-02-05', key: 'events/Travel', amount: 600 },
    { date: '2027-02-06', key: 'events/Travel', amount: -150 },
    { date: '2027-02-10', key: 'events/Travel', amount: -300 },
  ];
  const Asplit = runBudget(febOpen, { today: '2027-02-11', events: [insidePbEv], daily: splitPbDaily, balance: 4850 });
  const rSplit = Asplit.reserves.find(r => r.id === 'portland');
  assert.deepStrictEqual([rSplit.spent, rSplit.paidBack, rSplit.owed, rSplit.left], [300, 300, 0, 0], 'partial inside-window payback only moves remaining outside-window payback');
  assert.strictEqual(Asplit.lines.find(l => l.key === 'oneTime').spent, -150, 'excess outside-window credit after partial split stays on oneTime');

  const priorPaidRefEv = Ex.toEvent(makeTrip({
    start: '2027-02-15', end: '2027-02-18',
    items: [
      { id: 'fl', name: 'Flight', guess: 300, paid: { amount: 300, date: '2027-01-29', by: 'you', key: 'events/Portland Trip' }, options: [] },
      { id: 'ht', name: 'Hotel', guess: 500, payDate: '2027-02-15', options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  const febOpen4700 = makePeriod('feb', '2027-02-01', '2027-02-28', 4700, {});
  const priorPaidRefDaily = [
    { date: '2027-01-29', key: 'events/Portland Trip', amount: 300 },
    { date: '2027-02-01', key: 'events/Portland Trip', amount: -150 },
  ];
  const ApriorRef = runBudget(febOpen4700, { today: '2027-02-05', events: [priorPaidRefEv], daily: priorPaidRefDaily, balance: 4850 });
  const rPriorRef = ApriorRef.reserves.find(r => r.id === 'portland');
  assert.deepStrictEqual([rPriorRef.total, rPriorRef.reserved, rPriorRef.spent, rPriorRef.left], [350, 350, -150, 500], 'month-boundary refund of already-landed Jan paid slice adjusts Feb total instead of inflating left');
  assert.strictEqual(fcEnd({ today: '2027-02-05', events: [priorPaidRefEv], daily: priorPaidRefDaily, balance: 4850, periods: [febOpen4700], until: '2027-03-01' }), 4350, 'month-boundary refund of Jan paid slice forecast ends at $4350');

  const lateRefEv = Ex.toEvent(makeTrip({
    start: '2027-03-05', end: '2027-03-08',
    items: [
      { id: 'fl', name: 'Flight', guess: 300, paid: { amount: 300, date: '2027-01-10', by: 'you', key: 'events/Portland Trip' }, options: [] },
      { id: 'ht', name: 'Hotel', guess: 500, payDate: '2027-03-05', options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  const lateRefDaily = [
    { date: '2027-01-10', key: 'events/Portland Trip', amount: 300 },
    { date: '2027-01-20', key: 'events/Portland Trip', amount: -150 },
    { date: '2027-02-02', key: 'events/Portland Trip', amount: 500 },
  ];
  const febOpen4850 = makePeriod('feb', '2027-02-01', '2027-02-28', 4850, {});
  const AmarLateRef = runBudget(mar, { today: '2027-02-15', events: [lateRefEv], daily: lateRefDaily, balance: 4350 });
  assert.deepStrictEqual([AmarLateRef.reserves.find(r => r.id === 'portland').spentBefore, AmarLateRef.reserves.find(r => r.id === 'portland').reserved], [500, 0], '>5d refund on Jan 10 paid flight nets against flight so Feb 2 hotel settles Mar');
  assert.strictEqual(fcEnd({ today: '2027-02-15', events: [lateRefEv], daily: lateRefDaily, balance: 4350, periods: [febOpen4850, mar] }), 4350, '>5d refund covered forecast');
  assert.strictEqual(fcEnd({ today: '2027-02-15', events: [lateRefEv], daily: lateRefDaily, balance: 4350, periods: [febOpen4850] }), 4350, '>5d refund uncovered forecast');

  const latePaidClickEv = Ex.toEvent(makeTrip({
    start: '2027-03-05', end: '2027-03-08',
    items: [
      { id: 'fl', name: 'Flight', guess: 300, paid: { amount: 300, date: '2027-01-15', by: 'you', settled: true }, options: [] },
      { id: 'ht', name: 'Hotel', guess: 500, payDate: '2027-03-05', options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  const latePaidDaily = [{ date: '2027-01-10', key: 'events/Portland Trip', amount: 300 }];
  const AjanLateClick = runBudget(jan, { today: '2027-01-25', events: [latePaidClickEv], daily: latePaidDaily, balance: 4700 });
  const rJanLateClick = AjanLateClick.reserves.find(r => r.id === 'portland');
  assert.deepStrictEqual([rJanLateClick.total, rJanLateClick.spent, rJanLateClick.released], [300, 300, 0], 'marking item Paid 5 days after bank charge still matches Jan 10 flight');
  assert.deepStrictEqual([
    runBudget(mar, { today: '2027-01-25', events: [latePaidClickEv], daily: latePaidDaily, balance: 4700 }).reserves.find(r => r.id === 'portland').spentBefore,
    runBudget(mar, { today: '2027-01-25', events: [latePaidClickEv], daily: latePaidDaily, balance: 4700 }).reserves.find(r => r.id === 'portland').reserved,
  ], [0, 500], 'late Paid click leaves Mar hotel at full $500');
  assert.strictEqual(fcEnd({ today: '2027-01-25', events: [latePaidClickEv], daily: latePaidDaily, balance: 4700, periods: [jan, febProj, mar] }), 4200, 'late Paid click covered forecast');
  assert.strictEqual(fcEnd({ today: '2027-01-25', events: [latePaidClickEv], daily: latePaidDaily, balance: 4700, periods: [jan] }), 4200, 'late Paid click uncovered forecast');

  const multiDeskEv = Ex.toEvent({
    id: 'desk', name: 'Desk', kind: 'project', start: '2027-01-05', end: '2027-03-05', match: [],
    items: [
      { id: 'd1', name: 'Desk', guess: 600, paid: { amount: 600, date: '2027-01-05', by: 'you', key: 'other' }, payback: { from: 'Sam', amount: 300, by: '2027-01-25' }, options: [] },
      { id: 'd2', name: 'Chair', guess: 200, payDate: '2027-03-05', options: [] },
    ],
  }, null);
  const febTripOtherEv = Ex.toEvent(makeTrip({
    items: [{ id: 'ht', name: 'Hotel', guess: 600, paid: { amount: 600, date: '2027-02-05', by: 'you', key: 'other' }, payback: { from: 'Alex', amount: 300, by: '2027-02-20' }, options: [] }],
    unplanned: { amount: 0 },
  }), null);
  const multiDeskDaily = [
    { date: '2027-01-05', key: 'other', amount: 600 },
    { date: '2027-01-10', key: 'other', amount: -300 },
  ];
  const multiDeskTxns = [
    { id: 'md1', date: '2027-01-05', key: 'other', amount: 600, name: 'DESK', account: 'chk', pending: false },
    { id: 'md2', date: '2027-01-10', key: 'other', amount: -300, name: 'SAM', account: 'chk', pending: false },
  ];
  const AjanMultiDesk = runBudget(jan, { today: '2027-01-20', events: [multiDeskEv, febTripOtherEv], daily: multiDeskDaily, transactions: multiDeskTxns, balance: 4700 });
  const rMultiDesk = AjanMultiDesk.reserves.find(r => r.id === 'desk');
  assert.deepStrictEqual([rMultiDesk.spent, rMultiDesk.paidBack, rMultiDesk.owed], [300, 300, 0], 'multi-slice non-trip keeps Jan 10 payback via pbSpan');
  assert.ok(!AjanMultiDesk.reserves.some(r => r.id === 'portland'), 'Feb trip does not steal multi-slice project Jan 10 payback');
  const AfebMultiDesk = runBudget(febOpen, { today: '2027-02-10', events: [multiDeskEv, febTripOtherEv], daily: [{ date: '2027-02-05', key: 'other', amount: 600 }, { date: '2027-02-06', key: 'other', amount: -300 }], transactions: null, balance: 4700 });
  assert.strictEqual(AfebMultiDesk.reserves.find(r => r.id === 'portland').paidBack, 300, 'Feb trip keeps its own Feb 6 payback when desk also has a Mar slice');

  const openEndTrip = makeTrip({
    start: '2027-02-04', end: null, match: ['events/Travel'], matchFrom: '2027-01-01',
    items: [{ id: 'f', name: 'Flight', guess: 500, options: [] }],
    unplanned: { amount: 0 },
  });
  const openEndTripEv = Ex.toEvent(openEndTrip, null);
  const openEndRow = { id: 't-open', date: '2027-02-06', key: 'events/Travel', amount: 200, name: 'AIR', account: 'chk', pending: false };
  assert.strictEqual(runBudget(febOpen, { today: '2027-02-10', events: [openEndTripEv], daily: [openEndRow], balance: 4800 }).reserves.find(r => r.id === 'portland').spent, 200, 'open-ended match analyze counts Feb 6');
  assert.strictEqual(B.planSpending(openEndTrip, { events: [openEndTripEv], daily: [openEndRow], transactions: [openEndRow], path: {} }).spent, 200, 'open-ended match planSpending agrees on Feb 6');
  assert.strictEqual(B.expenseForRow(openEndRow, [openEndTrip], [openEndTripEv], {}).id, 'portland', 'open-ended match expenseForRow agrees on Feb 6');
  const wkOpen = OV.weekView({ today: '2027-02-07', from: '2027-02-01', transactions: [openEndRow], daily: [openEndRow], events: [openEndTripEv], expenses: [Object.assign({}, openEndTrip, { expected: 500 })], path: {} });
  assert.strictEqual(wkOpen.days.find(d => d.date === '2027-02-06').items[0].expense.id, 'portland', 'weekView tags Feb 6 charge on open-ended match trip');

  const moveProj = {
    id: 'move', name: 'Move', kind: 'project', start: '2027-02-10', end: '2027-02-12', match: ['events/Travel'], matchFrom: '2027-01-01',
    items: [{ id: 'm1', name: 'Truck', guess: 500, options: [] }],
  };
  const travelJanTrip = makeTrip({
    id: 'travel', name: 'Travel', start: '2027-01-05', end: '2027-01-07', match: [],
    items: [{ id: 't1', name: 'Hotel', guess: 400, options: [] }],
    unplanned: { amount: 0 },
  });
  const moveProjEv = Ex.toEvent(moveProj, null), travelJanEv = Ex.toEvent(travelJanTrip, null);
  const blockDaily = [{ date: '2027-01-15', key: 'events/Travel', amount: 300 }];
  const AjanBlocked = runBudget(jan, { today: '2027-01-20', events: [moveProjEv, travelJanEv], daily: blockDaily, balance: 4700 });
  assert.strictEqual(AjanBlocked.reserves.find(r => r.id === 'travel').spent, 0, 'period lineOf yields ownKey to out-of-period live event explicit match window');
  assert.strictEqual(B.planSpending(moveProj, { events: [moveProjEv, travelJanEv], daily: blockDaily, path: {} }).spent, 300, 'planSpending assigns Jan 15 to move');
  assert.strictEqual(B.planSpending(travelJanTrip, { events: [moveProjEv, travelJanEv], daily: blockDaily, path: {} }).spent, 0, 'planSpending agrees travel spent is 0');
  assert.strictEqual(B.expenseForRow(blockDaily[0], [moveProj, travelJanTrip], [moveProjEv, travelJanEv], {}).id, 'move', 'expenseForRow agrees with move');

  const zeroSki = makeTrip({ id: 'ski-0', name: 'Ski Trip', start: '2027-02-01', end: '2027-02-03', items: [], unplanned: { amount: 0 } });
  const fundedSki = makeTrip({ id: 'ski-mar', name: 'Ski Trip', start: '2027-03-10', end: '2027-03-12', items: [{ id: 's1', name: 'Pass', guess: 400, options: [] }], unplanned: { amount: 0 } });
  assert.strictEqual(B.expenseForRow({ id: 'sk1', date: '2027-02-05', key: 'events/Ski Trip', amount: 150 }, [zeroSki, fundedSki], [Ex.toEvent(zeroSki, null), Ex.toEvent(fundedSki, null)], {}).id, 'ski-mar', 'expenseForRow skips $0 payments: [] trip in favor of funded same-named trip');
});

test('archivedOn through API.expenseList/MCP, unconsumed backRows isolation, chronological usedBackMoves with intra-window refunds, continuous partTotal, trip-vs-future-project payback split-brain, $0 planSpending, internal expenseForRow applies, and archived open-ended cutAt', async () => {
  const jan = makePeriod('jan', '2027-01-01', '2027-01-31', 5000, {});
  const febOpen = makePeriod('feb', '2027-02-01', '2027-02-28', 4700, { other: 200 });
  const febProj = makePeriod('feb', '2027-02-01', '2027-02-28', null, {});
  const mar = makePeriod('mar', '2027-03-01', '2027-03-31', null, {});

  const store = new D1Store(d1());
  await store.migrate();
  const skiArch = makeTrip({
    id: 'ski-feb', name: 'Ski Trip', start: '2027-02-10', end: '2027-02-12', archived: '2027-01-15',
    items: [
      { id: 'fl', name: 'Flight', guess: 300, paid: { amount: 300, date: '2027-01-10', by: 'you' }, options: [] },
      { id: 'ht', name: 'Hotel', guess: 400, payDate: '2027-02-10', options: [] },
    ],
    unplanned: { amount: 0 },
  });
  const skiMar = makeTrip({
    id: 'ski-mar', name: 'Ski Trip', start: '2027-03-10', end: '2027-03-12',
    items: [{ id: 'ht', name: 'Hotel', guess: 400, payDate: '2027-03-10', options: [] }],
    unplanned: { amount: 0 },
  });
  const legacyArchEv = Object.assign({}, Ex.toEvent(skiArch, null), { date: '2027-02-10' });
  const skiMarEv = Ex.toEvent(skiMar, null);
  const archDocs = {
    'expenses/ski-feb': { savedAt: '2027-01-15T00:00:00Z', plan: skiArch },
    'expenses/ski-mar': { savedAt: '2027-01-16T00:00:00Z', plan: skiMar },
    'plans/events': { savedAt: '2027-01-16T00:00:00Z', plan: { events: [legacyArchEv, skiMarEv], reminders: [] } },
    'budgets/periods': { savedAt: '2027-02-01T00:00:00Z', plan: { periods: [makePeriod('feb', '2027-02-01', '2027-02-28', 4700, {}), mar] } },
    'budgets/accounts': { savedAt: '2027-02-01T00:00:00Z', plan: { accounts: ACCTS } },
    'budgets/categories': { savedAt: '2027-02-01T00:00:00Z', plan: { categories: CATS } },
    'budgets/last-import': { savedAt: '2027-02-22T00:00:00Z', plan: { coverage: { transactionsThrough: '2027-02-22' } } },
  };
  for (const [k, v] of Object.entries(archDocs)) await store.putDoc(k, JSON.stringify(v));
  await store.upsertSeries('balances', [{ date: '2027-02-22', account: 'chk', bucket: 'cash', balance: 4500 }]);
  await store.upsertSeries('daily', [
    { date: '2027-01-10', key: 'events/Ski Trip', amount: 300, count: 1 },
    { date: '2027-02-20', key: 'events/Ski Trip', amount: 200, count: 1 },
  ]);
  const exList = await API.expenseList(store);
  assert.strictEqual(exList.find(x => x.id === 'ski-feb').archivedOn, '2027-01-15', 'API.expenseList preserves archivedOn date');
  const mcpBud = JSON.parse((await MCP.handle(store, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'budget', arguments: {} } }, { today: '2027-02-22', timeZone: 'America/New_York' })).json.result.content[0].text);
  assert.strictEqual((mcpBud.lines.find(l => l.key === 'oneTime') || { spent: 0 }).spent, 0, 'MCP budget clamps legacy archived trip via archivedOn so Feb 20 stays out of oneTime');
  assert.strictEqual(mcpBud.setAside.find(r => r.label === 'Ski Trip').spent, 200, 'MCP budget assigns Feb 20 charge to active ski-mar');

  const unconsumedTripEv = Ex.toEvent(makeTrip({
    items: [
      { id: 'h', name: 'Hotel', guess: 600, paid: { amount: 600, date: '2027-01-15', by: 'you', key: 'other' }, payback: { from: 'Sam', amount: 300, by: '2027-01-25' }, options: [] },
      { id: 't', name: 'Tour', guess: 500, payDate: '2027-02-05', options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  const jacketReturnDaily = [
    { date: '2027-01-15', key: 'other', amount: 600 },
    { date: '2027-01-18', key: 'other', amount: -300 },
    { date: '2027-02-01', key: 'other', amount: 200 },
    { date: '2027-02-02', key: 'other', amount: -200 },
  ];
  const AfebRet = runBudget(febOpen, { today: '2027-02-03', events: [unconsumedTripEv], daily: jacketReturnDaily, balance: 4700 });
  const rFebRet = AfebRet.reserves.find(r => r.id === 'portland');
  assert.deepStrictEqual([rFebRet.total, rFebRet.reserved, rFebRet.spent, rFebRet.left], [500, 500, 0, 500], 'unrelated jacket return on other does not slash Feb trip reserve');
  assert.strictEqual(fcEnd({ today: '2027-02-03', events: [unconsumedTripEv], daily: jacketReturnDaily, balance: 4700, periods: [febOpen], until: '2027-03-01' }), 4000, 'unrelated jacket return on other does not invent $200 in forecast');

  const janOnlyTripEv = Ex.toEvent(makeTrip({
    items: [{ id: 'h', name: 'Hotel', guess: 600, paid: { amount: 600, date: '2027-01-15', by: 'you', key: 'other' }, payback: { from: 'Sam', amount: 300, by: '2027-01-25' }, options: [] }],
    unplanned: { amount: 0 },
  }), null);
  const AfebFinished = runBudget(febOpen, { today: '2027-02-03', events: [janOnlyTripEv], daily: jacketReturnDaily, balance: 4700 });
  assert.ok(!AfebFinished.reserves.some(r => r.id === 'portland'), 'unrelated return on other does not resurrect a finished Jan-only trip in Feb');

  const marTourEv = Ex.toEvent(makeTrip({
    start: '2027-03-05', end: '2027-03-08',
    items: [
      { id: 'h', name: 'Hotel', guess: 600, paid: { amount: 600, date: '2027-01-15', by: 'you', key: 'other' }, payback: { from: 'Sam', amount: 300, by: '2027-01-25' }, options: [] },
      { id: 't', name: 'Tour', guess: 500, payDate: '2027-03-05', options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  const amzReturnDaily = [
    { date: '2027-01-15', key: 'other', amount: 600 },
    { date: '2027-01-18', key: 'other', amount: -300 },
    { date: '2027-01-20', key: 'events/Portland Trip', amount: 500 },
    { date: '2027-01-25', key: 'other', amount: -200 },
  ];
  const AmarAmz = runBudget(mar, { today: '2027-02-05', events: [marTourEv], daily: amzReturnDaily, balance: 4400 });
  assert.deepStrictEqual([AmarAmz.reserves.find(r => r.id === 'portland').spentBefore, AmarAmz.reserves.find(r => r.id === 'portland').reserved], [500, 0], 'unrelated other return does not double-count early-booked Mar tour');
  const feb4400 = makePeriod('feb', '2027-02-01', '2027-02-28', 4400, {});
  assert.strictEqual(fcEnd({ today: '2027-02-05', events: [marTourEv], daily: amzReturnDaily, balance: 4400, periods: [feb4400, mar] }), 4400, 'unrelated other return covered forecast');
  assert.strictEqual(fcEnd({ today: '2027-02-05', events: [marTourEv], daily: amzReturnDaily, balance: 4400, periods: [feb4400] }), 4400, 'unrelated other return uncovered forecast');

  const matchOutsideEv = Ex.toEvent(makeTrip({
    match: ['events/Travel'], matchFrom: '2027-01-15',
    items: [{ id: 'h', name: 'Hotel', guess: 600, payDate: '2027-02-05', payback: { from: 'Sam', amount: 300, by: '2027-02-20' }, options: [] }],
    unplanned: { amount: 0 },
  }), null);
  const chronoBackDaily = [
    { date: '2027-01-10', key: 'events/Travel', amount: -300 },
    { date: '2027-01-20', key: 'events/Travel', amount: 400 },
    { date: '2027-01-21', key: 'events/Travel', amount: -400 },
  ];
  const AjanChrono = runBudget(jan, { today: '2027-01-25', events: [matchOutsideEv], daily: chronoBackDaily, balance: 5300 });
  const rJanChrono = AjanChrono.reserves.find(r => r.id === 'portland');
  assert.deepStrictEqual([rJanChrono.total, rJanChrono.spent, rJanChrono.left, rJanChrono.over], [-300, -300, 0, false], 'chronological Jan 10 outside payback moves even with later Jan 20-21 charge+refund inside matchFrom..to');
  assert.strictEqual(AjanChrono.lines.find(l => l.key === 'oneTime').spent, 0, 'Jan 10 outside payback stays out of oneTime');
  assert.strictEqual(fcEnd({ today: '2027-01-25', events: [matchOutsideEv], daily: chronoBackDaily, balance: 5300, periods: [jan, febProj], until: '2027-03-01' }), 4700, 'chronological outside payback covered forecast');
  assert.strictEqual(fcEnd({ today: '2027-01-25', events: [matchOutsideEv], daily: chronoBackDaily, balance: 5300, periods: [jan], until: '2027-03-01' }), 4700, 'chronological outside payback uncovered forecast');

  const rebookEv = Ex.toEvent(makeTrip({
    match: ['events/Travel'],
    items: [
      { id: 'h', name: 'Hotel', guess: 600, payDate: '2027-02-05', payback: { from: 'Sam', amount: 300, by: '2027-02-20' }, options: [] },
      { id: 'f', name: 'Flight', guess: 400, payDate: '2027-02-04', options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  const rebookDaily = [
    { date: '2027-02-04', key: 'events/Travel', amount: 400 },
    { date: '2027-02-05', key: 'events/Travel', amount: 600 },
    { date: '2027-02-06', key: 'events/Travel', amount: -400 },
    { date: '2027-02-07', key: 'events/Travel', amount: 400 },
    { date: '2027-02-15', key: 'events/Travel', amount: -300 },
  ];
  const feb5000 = makePeriod('feb', '2027-02-01', '2027-02-28', 5000, {});
  const AfebRebook = runBudget(feb5000, { today: '2027-02-16', events: [rebookEv], daily: rebookDaily, balance: 4300 });
  const rRebook = AfebRebook.reserves.find(r => r.id === 'portland');
  assert.deepStrictEqual([rRebook.total, rRebook.spent, rRebook.paidBack, rRebook.owed, rRebook.left, rRebook.over], [700, 700, 300, 0, 0, false], 'intra-window flight refund+rebook does not block outside-window Sam payback');
  assert.strictEqual(AfebRebook.lines.find(l => l.key === 'oneTime').spent, 0, 'Sam outside payback moves off oneTime after flight refund+rebook');
  assert.strictEqual(fcEnd({ today: '2027-02-16', events: [rebookEv], daily: rebookDaily, balance: 4300, periods: [feb5000], until: '2027-03-01' }), 4300, 'intra-window flight refund+rebook forecast ends at $4300');

  const cliffEv = Ex.toEvent(makeTrip({
    items: [{ id: 'h', name: 'Hotel', guess: 600, payDate: '2027-02-05', payback: { from: 'Sam', amount: 300, by: '2027-02-20' }, options: [] }],
    unplanned: { amount: 0 },
  }), null);
  const jan4700 = makePeriod('jan', '2027-01-01', '2027-01-31', 4700, {});
  const cliff300 = [
    { date: '2026-12-20', key: 'events/Portland Trip', amount: 300 },
    { date: '2027-01-15', key: 'events/Portland Trip', amount: 500 },
    { date: '2027-01-20', key: 'events/Portland Trip', amount: -300 },
  ];
  const cliff299 = cliff300.slice(0, 2).concat([{ date: '2027-01-20', key: 'events/Portland Trip', amount: -299.99 }]);
  const rCliff300 = runBudget(jan4700, { today: '2027-01-25', events: [cliffEv], daily: cliff300, balance: 4500 }).reserves.find(r => r.id === 'portland');
  const rCliff299 = runBudget(jan4700, { today: '2027-01-25', events: [cliffEv], daily: cliff299, balance: 4499.99 }).reserves.find(r => r.id === 'portland');
  assert.deepStrictEqual([rCliff300.total, rCliff300.spent, rCliff300.left, rCliff300.over], [0, 200, -200, true], 'partTotal is continuous at delta === 0 without hiding over-budget early spend');
  assert.deepStrictEqual([rCliff299.total, rCliff299.spent, rCliff299.left, rCliff299.over], [0.01, 200.01, -200, true], 'partTotal matches $299.99 continuously');

  const janTripPbEv = Ex.toEvent(makeTrip({
    start: '2027-01-05', end: '2027-01-06',
    items: [{ id: 'h', name: 'Hotel', guess: 600, paid: { amount: 600, date: '2027-01-05', by: 'you', key: 'other' }, payback: { from: 'Sam', amount: 300, by: '2027-01-25' }, options: [] }],
    unplanned: { amount: 0 },
  }), null);
  const febProjPbEv = Ex.toEvent({
    id: 'desk', name: 'Desk', kind: 'project', start: '2027-02-05', end: '2027-02-06', match: [],
    items: [{ id: 'd1', name: 'Desk', guess: 600, paid: { amount: 600, date: '2027-02-05', by: 'you', key: 'other' }, payback: { from: 'Alex', amount: 300, by: '2027-02-20' }, options: [] }],
  }, null);
  const splitBrainDaily = [
    { date: '2027-01-05', key: 'other', amount: 600 },
    { date: '2027-01-29', key: 'other', amount: -300 },
  ];
  const AjanSplit = runBudget(jan, { today: '2027-01-30', events: [janTripPbEv, febProjPbEv], daily: splitBrainDaily, balance: 4700 });
  const rJanSplit = AjanSplit.reserves.find(r => r.id === 'portland');
  assert.deepStrictEqual([rJanSplit.spent, rJanSplit.paidBack, rJanSplit.owed, rJanSplit.reserved, rJanSplit.left], [300, 300, 0, 300, 0], 'current-period trip does not split-brain with future non-trip project sharing payback.into');
  assert.strictEqual(fcEnd({ today: '2027-01-30', events: [janTripPbEv, febProjPbEv], daily: splitBrainDaily, balance: 4700, periods: [jan, febProj], until: '2027-03-01' }), 4400, 'current-period trip + future non-trip covered forecast ends at $4400');
  assert.strictEqual(fcEnd({ today: '2027-01-30', events: [janTripPbEv, febProjPbEv], daily: splitBrainDaily, balance: 4700, periods: [jan], until: '2027-03-01' }), 4400, 'current-period trip + future non-trip uncovered forecast ends at $4400');

  const zeroSki = makeTrip({ id: 'ski-0', name: 'Ski Trip', start: '2027-02-01', end: '2027-02-03', items: [], unplanned: { amount: 0 } });
  const fundedSki = makeTrip({ id: 'ski-mar', name: 'Ski Trip', start: '2027-03-10', end: '2027-03-12', items: [{ id: 's1', name: 'Pass', guess: 400, options: [] }], unplanned: { amount: 0 } });
  const zeroSkiEvs = [Ex.toEvent(zeroSki, null), Ex.toEvent(fundedSki, null)];
  const skiFebDaily = [{ date: '2027-02-05', key: 'events/Ski Trip', amount: 150 }];
  assert.strictEqual(B.planSpending(zeroSki, { events: zeroSkiEvs, daily: skiFebDaily, path: {} }).spent, 0, 'planSpending skips $0 payments: [] trip');
  assert.strictEqual(B.planSpending(fundedSki, { events: zeroSkiEvs, daily: skiFebDaily, path: {} }).spent, 150, 'planSpending gives Feb 5 charge only to funded same-named trip');

  const offPath = makeTrip({ id: 'm-off', name: 'Montreal', start: '2027-01-10', end: '2027-01-12', applies: { job: ['b'] }, items: [{ id: 'a', name: 'Hotel', guess: 300, options: [] }], unplanned: { amount: 0 } });
  const onPath = makeTrip({ id: 'm-on', name: 'Montreal', start: '2027-03-10', end: '2027-03-12', applies: { job: ['a'] }, items: [{ id: 'b', name: 'Hotel', guess: 300, options: [] }], unplanned: { amount: 0 } });
  assert.strictEqual(B.expenseForRow({ id: 't1', date: '2027-01-11', key: 'events/Montreal', amount: 200 }, [offPath, onPath], [Ex.toEvent(onPath, null), Ex.toEvent(offPath, null)], { job: 'a' }).id, 'm-on', 'expenseForRow filters expenses internally by Events.applies');

  const archOpenTrip = makeTrip({
    id: 'open-arch', name: 'Open Trip', start: '2027-01-10', end: null, archived: '2027-01-15', match: ['events/Travel'],
    items: [
      { id: 'f', name: 'Flight', guess: 300, paid: { amount: 300, date: '2027-01-10', by: 'you' }, options: [] },
      { id: 'h', name: 'Hotel', guess: 400, payDate: '2027-02-10', options: [] },
    ],
    unplanned: { amount: 0 },
  });
  const archOpenEv = Ex.toEvent(archOpenTrip, null);
  assert.strictEqual(archOpenEv.to, '2027-01-15', 'cutAt clamps open-ended archived plan to: archive date so match does not stay open forever');
  const legacyOpenEv = Object.assign({}, archOpenEv);
  delete legacyOpenEv.to;
  const loadedOpen = PS.load({ today: '2027-02-20' }, {
    docs: { 'plans/events': { plan: { events: [legacyOpenEv], reminders: [] } } },
    expenses: [{ id: 'open-arch', name: 'Open Trip', kind: 'trip', archived: true, archivedOn: '2027-01-15' }],
    series: {},
  });
  assert.strictEqual(loadedOpen.events[0].to, '2027-01-15', 'markEnvelopes clamps open-ended legacy archived plan to: archivedOn');
});

test('multi-key chronological consumeCredits, cancel-refund skipping with unplanned buffer, per-slice pbSlices and custom periods, archived planSpending clamping, and pre-spend overpayment flooring', () => {
  const jan = makePeriod('jan', '2027-01-01', '2027-01-31', 5000, {});
  const feb5000 = makePeriod('feb', '2027-02-01', '2027-02-28', 5000, {});
  const febProj = makePeriod('feb', '2027-02-01', '2027-02-28', null, {});
  const mar = makePeriod('mar', '2027-03-01', '2027-03-31', null, {});

  const multiKeyEv = Ex.toEvent(makeTrip({
    match: ['events/Travel'],
    items: [
      { id: 'f', name: 'Flight', guess: 400, payDate: '2027-02-04', options: [] },
      { id: 'h', name: 'Hotel', guess: 600, payDate: '2027-02-05', payback: { from: 'Sam', amount: 300, by: '2027-02-20' }, options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  const crossKeyDaily = [
    { date: '2027-02-04', key: 'events/Portland Trip', amount: 400 },
    { date: '2027-02-05', key: 'events/Travel', amount: 600 },
    { date: '2027-02-06', key: 'events/Portland Trip', amount: -400 },
    { date: '2027-02-07', key: 'events/Portland Trip', amount: 400 },
    { date: '2027-02-15', key: 'events/Travel', amount: -300 },
  ];
  const AcrossKey = runBudget(feb5000, { today: '2027-02-16', events: [multiKeyEv], daily: crossKeyDaily, balance: 4300 });
  const rCrossKey = AcrossKey.reserves.find(r => r.id === 'portland');
  assert.deepStrictEqual([rCrossKey.total, rCrossKey.spent, rCrossKey.paidBack, rCrossKey.owed, rCrossKey.left, rCrossKey.over], [700, 700, 300, 0, 0, false], 'consumeCredits skips cancel-refund and uses chronological credit across all backKeys');
  assert.strictEqual(AcrossKey.lines.find(l => l.key === 'oneTime').spent, 0, 'chronological events/Travel payback moves off oneTime');
  assert.strictEqual(fcEnd({ today: '2027-02-16', events: [multiKeyEv], daily: crossKeyDaily, balance: 4300, periods: [feb5000], until: '2027-03-01' }), 4300, 'multi-key payback forecast ends at $4300');

  const earlierBackEv = Ex.toEvent(makeTrip({
    match: ['events/Travel'], matchFrom: '2027-01-15',
    items: [{ id: 'h', name: 'Hotel', guess: 600, payDate: '2027-02-05', payback: { from: 'Sam', amount: 300, by: '2027-02-20' }, options: [] }],
    unplanned: { amount: 0 },
  }), null);
  const earlierBackDaily = [
    { date: '2027-01-10', key: 'events/Travel', amount: -300 },
    { date: '2027-01-20', key: 'events/Portland Trip', amount: 400 },
    { date: '2027-01-21', key: 'events/Portland Trip', amount: -400 },
  ];
  const AjanEar = runBudget(jan, { today: '2027-01-25', events: [earlierBackEv], daily: earlierBackDaily, balance: 5300 });
  assert.deepStrictEqual([AjanEar.reserves.find(r => r.id === 'portland').total, AjanEar.reserves.find(r => r.id === 'portland').spent, AjanEar.lines.find(l => l.key === 'oneTime').spent], [-300, -300, 0], 'earlier events/Travel payback beats later ownKey cancel-refund in Jan');
  const feb5300 = makePeriod('feb', '2027-02-01', '2027-02-28', 5300, {});
  const AfebEar = runBudget(feb5300, { today: '2027-02-02', events: [earlierBackEv], daily: earlierBackDaily, balance: 5300 });
  assert.deepStrictEqual([AfebEar.reserves.find(r => r.id === 'portland').spentBefore, AfebEar.reserves.find(r => r.id === 'portland').reserved], [-300, 600], 'Feb still reserves full $600 for unpaid hotel after Jan early payback');
  assert.strictEqual(fcEnd({ today: '2027-02-02', events: [earlierBackEv], daily: earlierBackDaily, balance: 5300, periods: [feb5300], until: '2027-03-01' }), 4700, 'earlier chronological payback forecast ends at $4700');

  const unplannedRebookEv = Ex.toEvent(makeTrip({
    match: ['events/Travel'],
    items: [
      { id: 'f', name: 'Flight', guess: 400, payDate: '2027-02-04', options: [] },
      { id: 'h', name: 'Hotel', guess: 600, payDate: '2027-02-05', payback: { from: 'Sam', amount: 300, by: '2027-02-20' }, options: [] },
    ],
    unplanned: { amount: 100 },
  }), null);
  const rebookTravelDaily = [
    { date: '2027-02-04', key: 'events/Travel', amount: 400 },
    { date: '2027-02-05', key: 'events/Travel', amount: 600 },
    { date: '2027-02-06', key: 'events/Travel', amount: -400 },
    { date: '2027-02-07', key: 'events/Travel', amount: 400 },
    { date: '2027-02-15', key: 'events/Travel', amount: -300 },
  ];
  const Aunpl = runBudget(feb5000, { today: '2027-02-16', events: [unplannedRebookEv], daily: rebookTravelDaily, balance: 4300 });
  assert.deepStrictEqual([Aunpl.reserves.find(r => r.id === 'portland').spent, Aunpl.reserves.find(r => r.id === 'portland').left, Aunpl.lines.find(l => l.key === 'oneTime').spent], [700, 100, 0], 'cancel+rebook refund is skipped even with $100 unplanned buffer');
  const marFoodRebookEv = Ex.toEvent(makeTrip({
    match: ['events/Travel'],
    items: [
      { id: 'f', name: 'Flight', guess: 400, payDate: '2027-02-04', options: [] },
      { id: 'h', name: 'Hotel', guess: 600, payDate: '2027-02-05', payback: { from: 'Sam', amount: 300, by: '2027-02-20' }, options: [] },
      { id: 'fd', name: 'Food', guess: 200, payDate: '2027-03-05', options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  assert.strictEqual(runBudget(mar, { today: '2027-02-16', events: [marFoodRebookEv], daily: rebookTravelDaily, balance: 4300 }).reserves.find(r => r.id === 'portland').reserved, 200, 'cancel+rebook refund does not wipe out future Mar Food reserve');

  const deskNoPbFeb = Ex.toEvent({
    id: 'desk', name: 'Desk', kind: 'project', start: '2027-01-30', end: '2027-02-15', match: [],
    items: [
      { id: 'd1', name: 'Desk', guess: 600, paid: { amount: 600, date: '2027-01-30', by: 'you', key: 'other' }, payback: { from: 'Sam', amount: 300, by: '2027-02-10' }, options: [] },
      { id: 'd2', name: 'Lamp', guess: 100, payDate: '2027-02-15', options: [] },
    ],
  }, null);
  const portFeb25 = Ex.toEvent(makeTrip({
    start: '2027-02-25', end: '2027-02-26',
    items: [{ id: 'h', name: 'Hotel', guess: 600, paid: { amount: 600, date: '2027-02-25', by: 'you', key: 'other' }, payback: { from: 'Alex', amount: 300, by: '2027-02-28' }, options: [] }],
    unplanned: { amount: 0 },
  }), null);
  const feb4400 = makePeriod('feb', '2027-02-01', '2027-02-28', 4400, {});
  const noPbDaily = [
    { date: '2027-01-30', key: 'other', amount: 600 },
    { date: '2027-02-02', key: 'other', amount: -300 },
    { date: '2027-02-25', key: 'other', amount: 600 },
  ];
  const rNoPb = runBudget(feb4400, { today: '2027-02-26', events: [deskNoPbFeb, portFeb25], daily: noPbDaily, balance: 4100 }).reserves.find(r => r.id === 'portland');
  assert.deepStrictEqual([rNoPb.spent, rNoPb.paidBack, rNoPb.owed, rNoPb.left], [300, 300, 0, 0], 'non-payback project slice in Feb does not steal Feb 2 payback in EVER');

  const deskTwoPb = Ex.toEvent({
    id: 'desk', name: 'Desk', kind: 'project', start: '2027-01-05', end: '2027-02-20', match: [],
    items: [
      { id: 'd1', name: 'Desk', guess: 600, paid: { amount: 600, date: '2027-01-05', by: 'you', key: 'other' }, payback: { from: 'Sam', amount: 300, by: '2027-01-25' }, options: [] },
      { id: 'd2', name: 'Chair', guess: 600, paid: { amount: 600, date: '2027-02-20', by: 'you', key: 'other' }, payback: { from: 'Sam', amount: 300, by: '2027-02-28' }, options: [] },
    ],
  }, null);
  const portFeb5 = Ex.toEvent(makeTrip({
    start: '2027-02-05', end: '2027-02-06',
    items: [{ id: 'h', name: 'Hotel', guess: 600, paid: { amount: 600, date: '2027-02-05', by: 'you', key: 'other' }, payback: { from: 'Alex', amount: 300, by: '2027-02-20' }, options: [] }],
    unplanned: { amount: 0 },
  }), null);
  const hullDaily = [
    { date: '2027-01-05', key: 'other', amount: 600 },
    { date: '2027-01-10', key: 'other', amount: -300 },
    { date: '2027-02-05', key: 'other', amount: 600 },
    { date: '2027-02-12', key: 'other', amount: -300 },
    { date: '2027-02-20', key: 'other', amount: 600 },
  ];
  const hullTxns = hullDaily.map((r, i) => Object.assign({ id: 'h' + i, name: 'M', account: 'chk', pending: false }, r));
  const feb4700 = makePeriod('feb', '2027-02-01', '2027-02-28', 4700, {});
  const Ahull = runBudget(feb4700, { today: '2027-02-21', events: [deskTwoPb, portFeb5], daily: hullDaily, transactions: hullTxns, balance: 3800 });
  assert.deepStrictEqual([Ahull.reserves.find(r => r.id === 'portland').spent, Ahull.reserves.find(r => r.id === 'portland').paidBack, Ahull.reserves.find(r => r.id === 'portland').owed], [300, 300, 0], 'per-slice pbSlices avoids cross-month hull so Feb 12 goes to Feb 5 trip');
  assert.deepStrictEqual([Ahull.reserves.find(r => r.id === 'desk').paidBack, Ahull.reserves.find(r => r.id === 'desk').owed], [0, 300], 'desk Feb 20 payback stays owed');
  assert.strictEqual(fcEnd({ today: '2027-02-21', events: [deskTwoPb, portFeb5], daily: hullDaily, transactions: hullTxns, balance: 3800, periods: [feb4700], until: '2027-03-01' }), 4100, 'per-slice pbSlices forecast ends at $4100');

  const p1 = makePeriod('p1', '2027-01-01', '2027-01-15', 5000, {});
  const p2 = makePeriod('p2', '2027-01-16', '2027-02-15', 4400, {});
  const p3 = makePeriod('p3', '2027-02-16', '2027-03-15', null, {});
  const deskJan10 = Ex.toEvent({
    id: 'desk', name: 'Desk', kind: 'project', start: '2027-01-10', end: '2027-01-11', match: [],
    items: [{ id: 'd1', name: 'Desk', guess: 600, paid: { amount: 600, date: '2027-01-10', by: 'you', key: 'other' }, payback: { from: 'Sam', amount: 300, by: '2027-01-25' }, options: [] }],
  }, null);
  const portFeb20 = Ex.toEvent(makeTrip({
    start: '2027-02-20', end: '2027-02-21',
    items: [{ id: 'h', name: 'Hotel', guess: 600, paid: { amount: 600, date: '2027-02-20', by: 'you', key: 'other' }, payback: { from: 'Alex', amount: 300, by: '2027-03-05' }, options: [] }],
    unplanned: { amount: 0 },
  }), null);
  const custDaily = [{ date: '2027-01-10', key: 'other', amount: 600 }, { date: '2027-01-31', key: 'other', amount: -300 }];
  const Ap2 = runBudget(p2, { today: '2027-02-02', events: [deskJan10, portFeb20], daily: custDaily, balance: 4700, periods: [p1, p2, p3] });
  const Ap3 = runBudget(p3, { today: '2027-02-02', events: [deskJan10, portFeb20], daily: custDaily, balance: 4700, periods: [p1, p2, p3] });
  assert.strictEqual(Ap2.reserves.find(r => r.id === 'portland').total, -300, 'custom p2 claims Jan 31 payback for closer Feb 20 trip when periods split Jan');
  assert.deepStrictEqual([Ap3.reserves.find(r => r.id === 'portland').spentBefore, Ap3.reserves.find(r => r.id === 'portland').reserved], [-300, 600], 'custom p3 agrees with p2 using shared periods list');
  assert.strictEqual(fcEnd({ today: '2027-02-02', events: [deskJan10, portFeb20], daily: custDaily, balance: 4700, periods: [p1, p2, p3] }), 4100, 'custom periods covered forecast agrees with p2/p3');
  assert.strictEqual(fcEnd({ today: '2027-02-02', events: [deskJan10, portFeb20], daily: custDaily, balance: 4700, periods: [p1, p2] }), 4100, 'custom periods uncovered forecast agrees with covered');

  const archOpen = makeTrip({
    id: 'open-arch', name: 'Open Trip', start: '2027-01-10', end: null, archived: '2027-01-15', match: ['events/Travel'],
    items: [
      { id: 'f', name: 'Flight', guess: 300, paid: { amount: 300, date: '2027-01-10', by: 'you' }, options: [] },
      { id: 'h', name: 'Hotel', guess: 400, payDate: '2027-02-10', options: [] },
    ],
    unplanned: { amount: 0 },
  });
  const archOpenEv = Ex.toEvent(archOpen, null);
  const psArchOpen = B.planSpending(archOpen, { events: [archOpenEv], daily: [{ date: '2027-01-10', key: 'events/Travel', amount: 300 }, { date: '2027-03-01', key: 'events/Travel', amount: 500 }], path: {} });
  assert.deepStrictEqual([psArchOpen.spent, psArchOpen.to], [300, '2027-01-15'], 'planSpending honors clamped archived to on open-ended plan');

  const overpayMultiEv = Ex.toEvent(makeTrip({
    start: '2027-02-05', end: '2027-03-05',
    items: [
      { id: 'h', name: 'Hotel', guess: 600, payDate: '2027-02-05', payback: { from: 'Sam', amount: 300, by: '2027-02-20' }, options: [] },
      { id: 'f', name: 'Food', guess: 500, payDate: '2027-03-05', options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  const overpayMultiDaily = [
    { date: '2027-01-20', key: 'events/Portland Trip', amount: -350 },
    { date: '2027-02-05', key: 'events/Portland Trip', amount: 600 },
    { date: '2027-02-10', key: 'events/Portland Trip', amount: 500 },
  ];
  const feb5350 = makePeriod('feb', '2027-02-01', '2027-02-28', 5350, {});
  const AfebOver = runBudget(feb5350, { today: '2027-02-15', events: [overpayMultiEv], daily: overpayMultiDaily, balance: 4250 });
  const rFebOver = AfebOver.reserves.find(r => r.id === 'portland');
  assert.deepStrictEqual([rFebOver.reserved, rFebOver.spent, rFebOver.left, rFebOver.over], [1100, 1100, 0, false], 'pre-spend Jan overpayment does not subtract from Feb/Mar gross spending');
  const AmarOver = runBudget(mar, { today: '2027-02-15', events: [overpayMultiEv], daily: overpayMultiDaily, balance: 4250 });
  assert.deepStrictEqual([AmarOver.reserves.find(r => r.id === 'portland').spentBefore, AmarOver.reserves.find(r => r.id === 'portland').reserved], [500, 0], 'Mar Food reserves $0 once paid in Feb');
  assert.strictEqual(fcEnd({ today: '2027-02-15', events: [overpayMultiEv], daily: overpayMultiDaily, balance: 4250, periods: [feb5350, mar] }), 4250, 'pre-spend overpayment covered forecast ends at $4250');
  assert.strictEqual(fcEnd({ today: '2027-02-15', events: [overpayMultiEv], daily: overpayMultiDaily, balance: 4250, periods: [feb5350] }), 4250, 'pre-spend overpayment uncovered forecast ends at $4250');

  const mixedPbA = Ex.toEvent(makeTrip({
    id: 'trip-a', name: 'Trip A', start: '2027-05-01', end: '2027-06-05',
    items: [
      { id: 'a1', name: 'Hotel', guess: 400, paid: { amount: 400, date: '2027-05-01', by: 'you', key: 'other' }, payback: { from: 'Sam', amount: 200, by: '2027-05-10' }, options: [] },
      { id: 'a2', name: 'Food', guess: 200, payDate: '2027-06-05', payback: { from: 'Sam', amount: 100, by: '2027-06-10' }, options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  const mixedPbB = Ex.toEvent(makeTrip({
    id: 'trip-b', name: 'Trip B', start: '2027-05-20', end: '2027-05-21',
    items: [
      { id: 'b1', name: 'Hotel', guess: 400, paid: { amount: 400, date: '2027-05-20', by: 'you', key: 'other' }, payback: { from: 'Alex', amount: 200, by: '2027-05-30' }, options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  const mayP = makePeriod('may', '2027-05-01', '2027-05-31', 5000, {});
  const mixedPbDaily = [
    { date: '2027-05-01', key: 'other', amount: 400 },
    { date: '2027-05-20', key: 'other', amount: 400 },
    { date: '2027-05-27', key: 'other', amount: -200 },
  ];
  const AmixPb = runBudget(mayP, { today: '2027-05-28', events: [mixedPbA, mixedPbB], daily: mixedPbDaily, balance: 4400 });
  assert.strictEqual(AmixPb.reserves.find(r => r.id === 'trip-b').paidBack, 200, 'default payback slice on Trip A does not steal explicit other payback from closer Trip B');
  assert.strictEqual(AmixPb.reserves.find(r => r.id === 'trip-a').paidBack, 0, 'Trip A explicit other payback stays owed');

  const combEv = Ex.toEvent(makeTrip({
    id: 'comb', name: 'Comb Trip', start: '2027-02-01', end: '2027-02-28', match: ['travel'],
    items: [
      { id: 'h', name: 'Hotel', guess: 300, payDate: '2027-02-05', payback: { from: 'Sam', amount: 150, by: '2027-02-20' }, options: [] },
      { id: 'c', name: 'Car', guess: 300, payDate: '2027-02-10', payback: { from: 'Sam', amount: 150, by: '2027-02-20' }, options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  const combDaily = [
    { date: '2027-02-05', key: 'travel', amount: 300 },
    { date: '2027-02-10', key: 'travel', amount: 300 },
    { date: '2027-02-12', key: 'travel', amount: -300 },
    { date: '2027-03-05', key: 'travel', amount: -300 },
  ];
  const Acomb = runBudget(mar, { today: '2027-03-10', events: [combEv], daily: combDaily, balance: 5000 });
  const rComb = Acomb.reserves.find(r => r.id === 'comb');
  assert.deepStrictEqual([rComb.spent, rComb.spentBefore, rComb.paidBack, rComb.owed, rComb.left], [0, 300, 300, 0, 0], 'combined $300 payback inside window is kept so unrelated Mar credit cannot steal it');

  const archFuture = makeTrip({
    id: 'fut-arch', name: 'Future Trip', start: '2027-05-01', end: '2027-05-10', archived: '2027-04-15', match: ['events/Travel'],
    items: [{ id: 'h', name: 'Hotel', guess: 400, payDate: '2027-05-01', options: [] }],
    unplanned: { amount: 0 },
  });
  const archFutureEv = Ex.toEvent(archFuture, null);
  const psArchFuture = B.planSpending(archFuture, { events: [archFutureEv], daily: [{ date: '2027-04-15', key: 'events/Travel', amount: 250 }], path: {} });
  assert.strictEqual(psArchFuture.spent, 0, 'archived future plan with no paid items does not create a 1-day match window on archive date');

  const pAhead1 = makePeriod('pa1', '2027-01-01', '2027-01-15', null, {});
  const pAhead2 = makePeriod('pa2', '2027-01-16', '2027-02-15', null, {});
  const aheadEv = Ex.toEvent(makeTrip({
    id: 'ahead', name: 'Ahead Trip', start: '2027-01-24', end: '2027-02-06',
    items: [
      { id: 'i0', name: 'Hotel', guess: 200, payDate: '2027-01-31', payback: { from: 'Sam', amount: 100, by: '2027-02-10' }, options: [] },
      { id: 'i1', name: 'Flight', guess: 600, payDate: '2027-02-05', options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  const aheadDaily = [
    { date: '2027-01-09', key: 'events/Ahead Trip', amount: 400 },
    { date: '2027-01-16', key: 'events/Ahead Trip', amount: 500 },
  ];
  assert.strictEqual(fcEnd({ today: '2027-01-14', through: '2027-01-16', events: [aheadEv], daily: aheadDaily, balance: 4100, periods: [pAhead1, pAhead2] }), 4200, 'covered forecast with through >= next period start agrees with balance already holding Jan 16 spend');
  assert.strictEqual(fcEnd({ today: '2027-01-14', through: '2027-01-16', events: [aheadEv], daily: aheadDaily, balance: 4100, periods: [pAhead1] }), 4200, 'uncovered forecast with through >= next period start agrees with covered');
  const pAhead1Open = makePeriod('pa1', '2027-01-01', '2027-01-15', 5000, {});
  assert.strictEqual(fcEnd({ today: '2027-01-14', through: '2027-01-16', events: [aheadEv], daily: aheadDaily, balance: 4100, periods: [pAhead1Open, pAhead2] }), 4300, 'covered forecast with ledger cash caps through at P0.end');
  assert.strictEqual(fcEnd({ today: '2027-01-14', through: '2027-01-16', events: [aheadEv], daily: aheadDaily, balance: 4100, periods: [pAhead1Open] }), 4300, 'uncovered forecast with ledger cash matches covered');
});

test('causal monotonic consumeCredits (over-budget, multi-period, combined payback, same-day tx refund), planSpending pbBounds, and expenseForRow $0 match skip', () => {
  const jan = makePeriod('jan', '2027-01-01', '2027-01-31', 5000, {});
  const feb = makePeriod('feb', '2027-02-01', '2027-02-28', 5000, {});

  const overEv = Ex.toEvent(makeTrip({
    match: ['events/Travel'],
    items: [
      { id: 'h', name: 'Hotel', guess: 600, payDate: '2027-02-04', payback: { from: 'Sam', amount: 300, by: '2027-02-20' }, options: [] },
      { id: 'f', name: 'Food', guess: 200, payDate: '2027-02-05', options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  const overDaily = [
    { date: '2027-02-04', key: 'events/Portland Trip', amount: 600 },
    { date: '2027-02-05', key: 'events/Portland Trip', amount: -300 },
    { date: '2027-02-06', key: 'events/Portland Trip', amount: 500 },
    { date: '2027-02-10', key: 'events/Travel', amount: -300 },
  ];
  const Aover = runBudget(feb, { today: '2027-02-11', events: [overEv], daily: overDaily, balance: 4500 });
  const rOver = Aover.reserves.find(r => r.id === 'portland');
  assert.deepStrictEqual([rOver.reserved, rOver.spent, rOver.paidBack, rOver.owed, rOver.left, rOver.over], [500, 800, 300, 0, -300, true], 'over-budget trip keeps Sam payback on ownKey without hiding overspend');
  assert.strictEqual(Aover.lines.find(l => l.key === 'oneTime').spent, -300, 'unrelated outside-window refund stays on oneTime when trip overspends');

  const monoEv = Ex.toEvent(makeTrip({
    start: '2027-02-01', end: '2027-02-05', match: ['events/Travel'],
    items: [
      { id: 'h1', name: 'Hotel 1', guess: 600, paid: { amount: 600, date: '2027-01-10', by: 'you', settled: true }, payback: { from: 'Sam', amount: 300, by: '2027-01-25' }, options: [] },
      { id: 'h2', name: 'Hotel 2', guess: 600, paid: { amount: 600, date: '2027-02-05', by: 'you', key: 'events/Travel' }, payback: { from: 'Alex', amount: 300, by: '2027-02-20' }, options: [] },
      { id: 'fd', name: 'Food', guess: 600, paid: { amount: 600, date: '2027-02-10', by: 'you', settled: true }, options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  const monoDaily = [
    { date: '2027-01-10', key: 'events/Portland Trip', amount: 600 },
    { date: '2027-01-11', key: 'events/Portland Trip', amount: 300 },
    { date: '2027-01-12', key: 'events/Portland Trip', amount: -300 },
    { date: '2027-01-18', key: 'events/Travel', amount: -300 },
    { date: '2027-02-05', key: 'events/Travel', amount: 600 },
    { date: '2027-02-10', key: 'events/Portland Trip', amount: 300 },
  ];
  const feb4700 = makePeriod('feb', '2027-02-01', '2027-02-28', 4700, {});
  const Amono = runBudget(feb4700, { today: '2027-02-18', events: [monoEv], daily: monoDaily, balance: 3800, periods: [jan, feb4700] });
  const rMono = Amono.reserves.find(r => r.id === 'portland');
  assert.deepStrictEqual([rMono.paidBack, rMono.owed], [300, 0], 'later same-amount charge in Feb never reclassifies Jan payback in L1');
  assert.strictEqual(fcEnd({ today: '2027-02-18', events: [monoEv], daily: monoDaily, balance: 3800, periods: [jan, feb4700], until: '2027-03-01' }), 3800, 'monotonic L0/L1 forecast invents no phantom payback');

  const combExEv = Ex.toEvent(makeTrip({
    id: 'comb', name: 'Comb', start: '2027-02-01', end: '2027-02-20', match: ['events/Travel'],
    items: [
      { id: 'h', name: 'Hotel', guess: 300, payDate: '2027-02-05', payback: { from: 'Sam', amount: 150, by: '2027-02-20' }, options: [] },
      { id: 'c', name: 'Car', guess: 300, payDate: '2027-02-10', payback: { from: 'Sam', amount: 150, by: '2027-02-20' }, options: [] },
      { id: 'e', name: 'Excursion', guess: 300, payDate: '2027-02-15', options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  const combExDaily = [
    { date: '2027-02-05', key: 'events/Travel', amount: 300 },
    { date: '2027-02-10', key: 'events/Travel', amount: 300 },
    { date: '2027-02-12', key: 'events/Travel', amount: -300 },
    { date: '2027-02-15', key: 'events/Travel', amount: 300 },
    { date: '2027-02-25', key: 'events/Travel', amount: -300 },
  ];
  const AcombEx = runBudget(feb, { today: '2027-02-26', events: [combExEv], daily: combExDaily, balance: 4700 });
  const rCombEx = AcombEx.reserves.find(r => r.id === 'comb');
  assert.deepStrictEqual([rCombEx.reserved, rCombEx.spent, rCombEx.left], [600, 600, 0], 'combined payback inside window is kept despite later same-size excursion');
  assert.strictEqual(AcombEx.lines.find(l => l.key === 'oneTime').spent, -300, 'unrelated Feb 25 refund stays on oneTime');
  const combExWithConcert = combExDaily.concat([{ date: '2027-02-24', key: 'events/Concert', amount: 300 }]);
  assert.strictEqual(fcEnd({ today: '2027-02-26', events: [combExEv], daily: combExWithConcert, balance: 4400, periods: [feb], until: '2027-03-01' }), 4400, 'combined payback forecast does not deduct phantom reserve when unrelated Feb 25 refund stays on oneTime');

  const sameDayRebookEv = Ex.toEvent(makeTrip({
    match: ['events/Travel'],
    items: [
      { id: 'f', name: 'Flight', guess: 400, payDate: '2027-02-04', options: [] },
      { id: 'h', name: 'Hotel', guess: 600, payDate: '2027-02-04', payback: { from: 'Sam', amount: 300, by: '2027-02-20' }, options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  const sameDayDaily = [
    { date: '2027-02-04', key: 'events/Travel', amount: 1000 },
    { date: '2027-02-06', key: 'events/Travel', amount: -400 },
    { date: '2027-02-07', key: 'events/Travel', amount: 400 },
  ];
  const sameDayTxns = [
    { id: 's1', date: '2027-02-04', key: 'events/Travel', amount: 400, name: 'Airline', account: 'chk', pending: false },
    { id: 's2', date: '2027-02-04', key: 'events/Travel', amount: 600, name: 'Hotel', account: 'chk', pending: false },
    { id: 's3', date: '2027-02-06', key: 'events/Travel', amount: -400, name: 'Airline Refund', account: 'chk', pending: false },
    { id: 's4', date: '2027-02-07', key: 'events/Travel', amount: 400, name: 'Airline', account: 'chk', pending: false },
  ];
  const AsameDay = runBudget(feb, { today: '2027-02-08', events: [sameDayRebookEv], daily: sameDayDaily, transactions: sameDayTxns, balance: 4000 });
  assert.deepStrictEqual([AsameDay.reserves.find(r => r.id === 'portland').paidBack, AsameDay.reserves.find(r => r.id === 'portland').owed], [0, 300], 'same-day bundled tx refund > keyBack is skipped causally so Sam stays owed before paying');

  const marDesk = {
    id: 'desk', name: 'Desk', kind: 'project', start: '2027-03-10', end: '2027-03-20', match: [],
    items: [{ id: 'd1', name: 'Desk', guess: 600, paid: { amount: 600, date: '2027-03-15', by: 'you', key: 'events/Travel' }, payback: { from: 'Sam', amount: 300, by: '2027-03-25' }, options: [] }],
  };
  const janTravel = makeTrip({
    id: 'travel', name: 'Travel', start: '2027-01-10', end: '2027-01-12', match: [],
    items: [{ id: 'h', name: 'Hotel', guess: 400, payDate: '2027-01-10', options: [] }],
    unplanned: { amount: 0 },
  });
  const pbBoundEvs = [Ex.toEvent(marDesk, null), Ex.toEvent(janTravel, null)];
  const pbBoundDaily = [{ date: '2027-01-11', key: 'events/Travel', amount: 250 }];
  const pbBoundTxns = [{ id: 'tx1', date: '2027-01-11', key: 'events/Travel', amount: 250, name: 'Hotel', account: 'chk', pending: false }];
  assert.strictEqual(B.planSpending(janTravel, { events: pbBoundEvs, daily: pbBoundDaily, transactions: pbBoundTxns, path: {} }).spent, 250, 'planSpending uses pbBounds so Mar non-trip payback.into does not steal Jan trip');
  assert.strictEqual(B.planSpending(marDesk, { events: pbBoundEvs, daily: pbBoundDaily, transactions: pbBoundTxns, path: {} }).spent, 0, 'planSpending keeps Jan trip charge out of Mar non-trip project');

  const z0Match = makeTrip({ id: 'z0', name: 'Empty Trip', start: '2027-02-01', end: null, match: ['events/Travel'], matchFrom: '2027-01-20', items: [], unplanned: { amount: 0 } });
  const f1Match = makeTrip({ id: 'f1', name: 'Real Trip', start: '2027-02-10', end: '2027-02-20', match: ['events/Travel'], items: [{ id: 'h', name: 'Hotel', guess: 500, options: [] }], unplanned: { amount: 0 } });
  const zfEvs = [Ex.toEvent(z0Match, null), Ex.toEvent(f1Match, null)];
  assert.strictEqual(B.expenseForRow({ id: 't1', date: '2027-02-15', key: 'events/Travel', amount: 250 }, [z0Match, f1Match], zfEvs, {}).id, 'f1', 'expenseForRow skips $0 payments: [] event in byMatch branch');
});

test('PepperState pbBoundsOf unwrap, paid-slice cancel+rebook refill and exact-date priority, typed spentBefore in Forecast.run, and dateless draft planSpending', () => {
  const p1 = makePeriod('p1', '2027-01-01', '2027-01-15', 5000, {});
  const p2 = makePeriod('p2', '2027-01-16', '2027-02-15', 4400, {});
  const p3 = makePeriod('p3', '2027-02-16', '2027-03-15', null, {});
  const desk = {
    id: 'desk', name: 'Desk', kind: 'project', start: '2027-01-10', end: '2027-01-11', match: [],
    items: [{ id: 'd1', name: 'Desk', guess: 600, paid: { amount: 600, date: '2027-01-10', by: 'you', key: 'events/Travel' }, payback: { from: 'Sam', amount: 300, by: '2027-01-25' }, options: [] }],
  };
  const travel = makeTrip({
    id: 'travel', name: 'Travel', start: '2027-02-20', end: '2027-02-21', match: [],
    items: [{ id: 'h', name: 'Hotel', guess: 500, payDate: '2027-02-20', options: [] }],
    unplanned: { amount: 0 },
  });
  const tx1 = { id: 't1', date: '2027-01-22', key: 'events/Travel', amount: 250, name: 'Airline', account: 'chk', pending: false };
  const S = PS.load({ today: '2027-01-25' }, {
    docs: {
      'plans/events': { plan: { events: [Ex.toEvent(desk, null), Ex.toEvent(travel, null)], reminders: [] } },
      'budgets/periods': { plan: { periods: [p1, p2, p3] } },
    },
    expenses: [desk, travel],
    series: { daily: [{ date: '2027-01-22', key: 'events/Travel', amount: 250 }], transactions: [tx1] },
  });
  assert.strictEqual(B.expenseForRow(tx1, S.expenses, S.events, S.path, S).id, 'travel', 'expenseForRow unwraps PepperState S.periods.plan.periods on custom periods');
  assert.strictEqual(B.planSpending(travel, S).spent, 250, 'planSpending unwraps PepperState S.periods.plan.periods on custom periods');

  const feb4700 = makePeriod('feb', '2027-02-01', '2027-02-28', 4700, {});
  const mar = makePeriod('mar', '2027-03-01', '2027-03-31', null, {});
  const rebookPaidEv = Ex.toEvent(makeTrip({
    start: '2027-03-05', end: '2027-03-07',
    items: [
      { id: 'f', name: 'Flight', guess: 300, paid: { amount: 300, date: '2027-01-29', by: 'you', key: 'events/Portland Trip' }, options: [] },
      { id: 'h', name: 'Hotel', guess: 500, payDate: '2027-03-05', options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  const rebookCrossDaily = [
    { date: '2027-01-29', key: 'events/Portland Trip', amount: 300 },
    { date: '2027-02-01', key: 'events/Portland Trip', amount: -300 },
    { date: '2027-02-02', key: 'events/Portland Trip', amount: 300 },
  ];
  const AmarRebook = runBudget(mar, { today: '2027-02-05', events: [rebookPaidEv], daily: rebookCrossDaily, balance: 4700 });
  assert.deepStrictEqual([AmarRebook.reserves.find(r => r.id === 'portland').spentBefore, AmarRebook.reserves.find(r => r.id === 'portland').reserved], [0, 500], 'cross-month paid-slice cancel+rebook refills Flight instead of leaking into Mar Hotel');
  assert.strictEqual(fcEnd({ today: '2027-02-05', events: [rebookPaidEv], daily: rebookCrossDaily, balance: 4700, periods: [feb4700, mar] }), 4200, 'cross-month paid-slice cancel+rebook covered forecast ends at $4200');
  assert.strictEqual(fcEnd({ today: '2027-02-05', events: [rebookPaidEv], daily: rebookCrossDaily, balance: 4700, periods: [feb4700] }), 4200, 'cross-month paid-slice cancel+rebook uncovered forecast ends at $4200');
  const singlePaidEv = Ex.toEvent(makeTrip({
    start: '2027-01-29', end: '2027-01-30',
    items: [{ id: 'f', name: 'Flight', guess: 300, paid: { amount: 300, date: '2027-01-29', by: 'you', key: 'events/Portland Trip' }, options: [] }],
    unplanned: { amount: 0 },
  }), null);
  const AfebSingle = runBudget(feb4700, { today: '2027-02-05', events: [singlePaidEv], daily: rebookCrossDaily, balance: 4700 });
  const rSingle = AfebSingle.reserves.find(r => r.id === 'portland');
  assert.ok(!rSingle || (rSingle.total === 0 && rSingle.left === 0 && !rSingle.over), 'single-slice cancel+rebook creates no phantom negative part reserve');

  const jan = makePeriod('jan', '2027-01-01', '2027-01-31', 5000, {});
  const sameMonthPaidEv = Ex.toEvent(makeTrip({
    start: '2027-03-05', end: '2027-03-07',
    items: [
      { id: 'f', name: 'Flight', guess: 300, paid: { amount: 300, date: '2027-01-10', by: 'you', key: 'events/Portland Trip' }, options: [] },
      { id: 'h', name: 'Hotel', guess: 500, payDate: '2027-03-05', options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  const sameMonthRebookDaily = [
    { date: '2027-01-10', key: 'events/Portland Trip', amount: 300 },
    { date: '2027-01-12', key: 'events/Portland Trip', amount: -300 },
    { date: '2027-01-14', key: 'events/Portland Trip', amount: 300 },
  ];
  assert.strictEqual(runBudget(mar, { today: '2027-01-25', events: [sameMonthPaidEv], daily: sameMonthRebookDaily, balance: 4700 }).reserves.find(r => r.id === 'portland').reserved, 500, 'same-month paid-slice cancel+rebook keeps Mar Hotel at $500');
  assert.strictEqual(fcEnd({ today: '2027-01-25', events: [sameMonthPaidEv], daily: sameMonthRebookDaily, balance: 4700, periods: [jan, mar] }), 4200, 'same-month paid-slice cancel+rebook forecast ends at $4200');

  const typedTripEv = Ex.toEvent(makeTrip({
    id: 'p', start: '2027-02-04', end: '2027-02-07',
    items: [{ id: 'h', name: 'Hotel', guess: 1000, options: [] }],
    unplanned: { amount: 0 },
  }), null);
  const febTyped = Object.assign(makePeriod('feb', '2027-02-01', '2027-02-28', null, {}), { eventNotes: { p: { spentBefore: 200 } } });
  assert.strictEqual(runBudget(febTyped, { today: '2027-01-20', events: [typedTripEv], daily: [], balance: 5000 }).reserves.find(r => r.id === 'p').reserved, 800, 'Budget.analyze honors typed eventNotes.spentBefore');
  assert.strictEqual(fcEnd({ today: '2027-01-20', events: [typedTripEv], daily: [], balance: 5000, periods: [jan, febTyped], until: '2027-03-01' }), 4200, 'Forecast.run honors typed eventNotes.spentBefore on future covered trip reserve');

  const offFeedPaidEv = Ex.toEvent(makeTrip({
    start: '2027-01-30', end: '2027-02-05',
    items: [
      { id: 'f', name: 'Flight', guess: 300, paid: { amount: 300, date: '2027-01-30', by: 'you', settled: true }, options: [] },
      { id: 'h', name: 'Hotel', guess: 400, paid: { amount: 400, date: '2027-02-02', by: 'you', settled: true }, options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  const feb5000 = makePeriod('feb', '2027-02-01', '2027-02-28', 5000, {});
  const offFeedDaily = [{ date: '2027-02-02', key: 'events/Portland Trip', amount: 400 }];
  const AoffFeed = runBudget(feb5000, { today: '2027-02-05', events: [offFeedPaidEv], daily: offFeedDaily, balance: 4600 });
  const rOffFeed = AoffFeed.reserves.find(r => r.id === 'portland');
  assert.deepStrictEqual([rOffFeed.total, rOffFeed.spent, rOffFeed.left], [400, 400, 0], 'exact-date paid slice claims its own charge before an earlier off-feed paid slice steals it');
  assert.strictEqual(fcEnd({ today: '2027-02-05', events: [offFeedPaidEv], daily: offFeedDaily, balance: 4600, periods: [feb5000], until: '2027-03-01' }), 4600, 'exact-date paid slice priority forecast ends at $4600');

  const draftSki = { id: 'ski-draft', name: 'Ski Trip', kind: 'trip', start: null, end: null, match: [], items: [], unplanned: { amount: 0 } };
  const realSki = makeTrip({ id: 'ski-mar', name: 'Ski Trip', start: '2027-03-10', end: '2027-03-12', items: [{ id: 'a', name: 'Pass', guess: 300, options: [] }], unplanned: { amount: 0 } });
  const skiDaily = [{ date: '2027-03-11', key: 'events/Ski Trip', amount: 210 }];
  assert.strictEqual(B.planSpending(draftSki, { events: [Ex.toEvent(realSki, null)], daily: skiDaily, path: {} }).spent, 0, 'dateless trip draft does not steal spending from a dated same-named trip in planSpending');
  assert.strictEqual(B.planSpending(realSki, { events: [Ex.toEvent(realSki, null)], daily: skiDaily, path: {} }).spent, 210, 'dated trip keeps its own spending in planSpending');
});

test('exact-match paid refund netting beside early deposit, dateless draft vs archived trip in expenseForRow, bounded add_event match and cross-period payback.into isolation, and negative reserved notes', () => {
  const feb4500 = makePeriod('feb', '2027-02-01', '2027-02-28', 4500, {});
  const mar = makePeriod('mar', '2027-03-01', '2027-03-31', null, {});
  const depEv = Ex.toEvent(makeTrip({
    start: '2027-03-05', end: '2027-03-08',
    items: [
      { id: 'fl', name: 'Flight', guess: 300, paid: { amount: 300, date: '2027-01-10', by: 'you', key: 'events/Portland Trip' }, options: [] },
      { id: 'ht', name: 'Hotel', guess: 500, payDate: '2027-03-05', options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  for (const depDate of ['2027-01-09', '2027-01-11']) {
    const depDaily = [
      { date: depDate, key: 'events/Portland Trip', amount: 200 },
      { date: '2027-01-10', key: 'events/Portland Trip', amount: 300 },
      { date: '2027-01-12', key: 'events/Portland Trip', amount: -300 },
      { date: '2027-01-14', key: 'events/Portland Trip', amount: 300 },
    ];
    const AmarDep = runBudget(mar, { today: '2027-02-05', events: [depEv], periods: [feb4500, mar], daily: depDaily, balance: 4500 });
    assert.deepStrictEqual([AmarDep.reserves.find(r => r.id === 'portland').spentBefore, AmarDep.reserves.find(r => r.id === 'portland').reserved], [200, 300], `exact-match Flight refund beside ${depDate} deposit refills Flight and preserves $200 Hotel deposit`);
    assert.strictEqual(fcEnd({ today: '2027-02-05', events: [depEv], daily: depDaily, balance: 4500, periods: [feb4500, mar] }), 4200, `exact-match refund + ${depDate} deposit covered forecast ends at $4200`);
    assert.strictEqual(fcEnd({ today: '2027-02-05', events: [depEv], daily: depDaily, balance: 4500, periods: [feb4500] }), 4200, `exact-match refund + ${depDate} deposit uncovered forecast ends at $4200`);
  }

  const archSki = makeTrip({
    id: 'ski-old', name: 'Ski Trip', start: '2027-01-10', end: '2027-01-12', archived: '2027-01-15',
    items: [{ id: 'f', name: 'Flight', guess: 300, paid: { amount: 300, date: '2027-01-10', by: 'you' }, options: [] }],
    unplanned: { amount: 0 },
  });
  const draftSki = { id: 'ski-draft', name: 'Ski Trip', kind: 'trip', start: null, end: null, match: [], items: [], unplanned: { amount: 0 } };
  const archSkiEv = Ex.toEvent(archSki, null);
  const skiTx = { id: 'tx1', date: '2027-01-10', key: 'events/Ski Trip', amount: 300 };
  assert.strictEqual(B.expenseForRow(skiTx, [archSki, draftSki], [archSkiEv], {}), null, 'expenseForRow yields dateless draft to archived same-named trip with historical paid items');
  assert.strictEqual(B.planSpending(draftSki, { events: [archSkiEv], daily: [skiTx], path: {} }).spent, 0, 'planSpending agrees dateless draft gets $0');
  assert.strictEqual(B.planSpending(archSki, { events: [archSkiEv], daily: [skiTx], path: {} }).spent, 300, 'planSpending keeps $300 on archived trip');

  const conf = { id: 'conf', label: 'Conference', date: '2027-01-15', amount: -500, kind: 'out', applies: 'all', match: ['events/Travel'] };
  const travelFeb = makeTrip({ id: 'travel', name: 'Travel', start: '2027-02-10', end: '2027-02-12', items: [{ id: 'h', name: 'Hotel', guess: 500, options: [] }], unplanned: { amount: 0 } });
  const confEvs = [conf, Ex.toEvent(travelFeb, null)];
  const feb5000 = makePeriod('feb', '2027-02-01', '2027-02-28', 5000, {});
  const febTravelRow = { id: 'tconf', date: '2027-02-11', key: 'events/Travel', amount: 250 };
  const AfebConf = runBudget(feb5000, { today: '2027-02-12', events: confEvs, periods: [feb5000], daily: [febTravelRow], balance: 4750 });
  assert.strictEqual(AfebConf.lines.find(l => l.key === 'oneTime').spent, 0, 'Jan add_event match without from/to does not disable Feb Travel trip in oneTime');
  assert.deepStrictEqual([AfebConf.reserves.find(r => r.id === 'travel').spent, AfebConf.reserves.find(r => r.id === 'travel').left], [250, 250], 'Feb Travel trip counts Feb 11 charge');
  assert.strictEqual(B.planSpending(travelFeb, { events: confEvs, daily: [febTravelRow], path: {} }).spent, 250, 'planSpending matches Feb Travel trip despite Jan add_event');
  assert.strictEqual(B.expenseForRow(febTravelRow, [travelFeb], confEvs, {}).id, 'travel', 'expenseForRow tags Feb 11 charge to Feb Travel trip');

  const montrealJan = makeTrip({
    id: 'montreal', name: 'Montreal', start: '2027-01-10', end: '2027-01-12',
    items: [{ id: 'h', name: 'Hotel', guess: 600, paid: { amount: 600, date: '2027-01-10', by: 'you', key: 'events/Travel' }, payback: { from: 'Sam', amount: 300, by: '2027-01-20' }, options: [] }],
    unplanned: { amount: 0 },
  });
  const travelMar = makeTrip({
    id: 'travel', name: 'Travel', start: '2027-03-10', end: '2027-03-12',
    items: [{ id: 'h', name: 'Hotel', guess: 400, options: [] }],
    unplanned: { amount: 0 },
  });
  const mtEvs = [Ex.toEvent(montrealJan, null), Ex.toEvent(travelMar, null)];
  const mtDaily = [
    { date: '2027-01-10', key: 'events/Travel', amount: 600 },
    { date: '2027-01-15', key: 'events/Travel', amount: -300 },
    { date: '2027-03-11', key: 'events/Travel', amount: 200 },
  ];
  const mar5000 = makePeriod('mar', '2027-03-01', '2027-03-31', 5000, {});
  const AmarMt = runBudget(mar5000, { today: '2027-03-12', events: mtEvs, periods: [mar5000], daily: mtDaily, balance: 4800 });
  assert.strictEqual(AmarMt.lines.find(l => l.key === 'oneTime').spent, 0, 'Jan Montreal payback.into on events/Travel does not disable Mar Travel trip');
  assert.deepStrictEqual([AmarMt.reserves.find(r => r.id === 'travel').spent, AmarMt.reserves.find(r => r.id === 'travel').left], [200, 200], 'Mar Travel trip counts Mar 11 charge');
  assert.strictEqual(B.planSpending(montrealJan, { events: mtEvs, daily: mtDaily, path: {} }).spent, 300, 'planSpending(montreal) keeps only Jan net $300 without stealing Mar +$200');
  assert.strictEqual(B.planSpending(travelMar, { events: mtEvs, daily: mtDaily, path: {} }).spent, 200, 'planSpending(travelMar) counts Mar +$200');
  assert.strictEqual(B.expenseForRow({ id: 't3', date: '2027-03-11', key: 'events/Travel', amount: 200 }, [montrealJan, travelMar], mtEvs, {}).id, 'travel', 'expenseForRow tags Mar 11 charge to Mar Travel trip');
  const mtNegDaily = mtDaily.concat([{ date: '2027-03-12', key: 'events/Travel', amount: -50 }]);
  const AmarMtNeg = runBudget(mar5000, { today: '2027-03-13', events: mtEvs, periods: [mar5000], daily: mtNegDaily, balance: 4850 });
  assert.strictEqual(AmarMtNeg.reserves.find(r => r.id === 'travel').spent, 150, 'Mar Travel trip also keeps its own Mar 12 negative credit without Jan Montreal stealing it');

  const partFrontEv = Ex.toEvent(makeTrip({
    start: '2027-02-05', end: '2027-02-08',
    items: [{ id: 'h', name: 'Hotel', guess: 600, payDate: '2027-02-05', payback: { from: 'Sam', amount: 300, by: '2027-02-20' }, options: [] }],
    unplanned: { amount: 0 },
  }), null);
  const Afront = runBudget(feb4500, { today: '2027-02-02', events: [partFrontEv], periods: [feb4500], daily: [{ date: '2027-01-20', key: 'events/Portland Trip', amount: 450 }], balance: 4550 });
  const up = OV.upcoming({ today: '2027-02-02', from: '2027-02-02', to: '2027-02-28', bills: [], A: Afront, daily: [], transactions: [], statements: [], labels: {}, reminders: [] });
  const upRes = up.items.find(i => i.kind === 'reserve' && i.label === 'Portland Trip');
  assert.ok(upRes && !upRes.note.includes('−$') && !upRes.note.includes('-$') && upRes.note.includes('already fronted'), `upcoming note formats negative reserved cleanly (${upRes && upRes.note})`);

  const archProj = {
    id: 'remodel', name: 'Remodel', kind: 'project',
    start: '2027-02-10', end: '2027-02-20', match: ['home'], archived: '2027-01-30',
    items: [
      { id: 'a', name: 'Deposit', guess: 100, paid: { amount: 100, date: '2027-01-02', by: 'you', key: 'other' }, options: [] },
      { id: 'b', name: 'Materials', guess: 500, options: [] },
    ],
  };
  const archProjEv = Ex.toEvent(archProj, null);
  assert.deepStrictEqual([archProjEv.from, archProjEv.to], ['2027-02-10', '2027-01-30'], 'archived pre-start project keeps empty match window instead of fabricating [lastPay, arch]');
  const janHome = makePeriod('jan', '2027-01-01', '2027-01-31', 5000, { home: 500 });
  const homeDaily = [{ date: '2027-01-02', key: 'other', amount: 100 }, { date: '2027-01-15', key: 'home', amount: 400 }];
  const Ahome = B.analyze(janHome, { today: '2027-01-31', events: [archProjEv], periods: [janHome], rows: homeDaily, balances: [{ date: '2027-01-31', account: 'chk', balance: 4500 }], accounts: ACCTS, categories: [['home', 'Home'], ['other', 'Other']], bills: [], deposits: [], coverage: { transactionsThrough: '2027-01-31' }, path: {} });
  assert.strictEqual(Ahome.lines.find(l => l.key === 'home').spent, 400, 'archived pre-start project does not steal Jan home spend');
  assert.strictEqual(Ahome.reserves.find(r => r.id === 'remodel').spent, 100, 'archived pre-start project keeps only its $100 paid deposit');
  assert.strictEqual(B.planSpending(archProj, { events: [archProjEv], daily: homeDaily, path: {} }).spent, 100, 'planSpending agrees archived pre-start project spent $100');

  const mtMatch = makeTrip({ id: 'montreal', name: 'Montreal', start: '2027-01-10', end: '2027-01-12', match: ['events/Travel'], items: [{ id: 'h', name: 'Hotel', guess: 600, paid: { amount: 600, date: '2027-01-10', by: 'you', key: 'events/Travel' }, payback: { from: 'Sam', amount: 300, by: '2027-01-25' }, options: [] }], unplanned: { amount: 0 } });
  const ptPb = makeTrip({ id: 'portland', name: 'Portland', start: '2027-01-11', end: '2027-01-11', match: [], items: [{ id: 'h', name: 'Hotel', guess: 600, paid: { amount: 600, date: '2027-01-11', by: 'you', key: 'events/Travel' }, payback: { from: 'Alex', amount: 300, by: '2027-01-25' }, options: [] }], unplanned: { amount: 0 } });
  const mtPtEvs = [Ex.toEvent(mtMatch, null), Ex.toEvent(ptPb, null)];
  const mtPtTx = [
    { id: 't1', date: '2027-01-10', key: 'events/Travel', amount: 600, name: 'M', account: 'chk', pending: false },
    { id: 't2', date: '2027-01-11', key: 'events/Travel', amount: 600, name: 'P', account: 'chk', pending: false },
    { id: 't3', date: '2027-01-11', key: 'events/Travel', amount: -300, name: 'SAM', account: 'chk', pending: false },
  ];
  const mtPtDaily = [{ date: '2027-01-10', key: 'events/Travel', amount: 600 }, { date: '2027-01-11', key: 'events/Travel', amount: 300 }];
  const jan5000 = makePeriod('jan', '2027-01-01', '2027-01-31', 5000, {});
  const AmtPt = runBudget(jan5000, { today: '2027-01-15', events: mtPtEvs, periods: [jan5000], daily: mtPtDaily, transactions: mtPtTx, balance: 4100 });
  assert.deepStrictEqual([AmtPt.reserves.find(r => r.id === 'montreal').spent, AmtPt.reserves.find(r => r.id === 'montreal').paidBack, AmtPt.reserves.find(r => r.id === 'montreal').owed, AmtPt.reserves.find(r => r.id === 'montreal').over], [300, 300, 0, false], 'explicit match owner keeps credit without backOwner double-count');
  assert.deepStrictEqual([AmtPt.reserves.find(r => r.id === 'portland').spent, AmtPt.reserves.find(r => r.id === 'portland').paidBack, AmtPt.reserves.find(r => r.id === 'portland').owed], [600, 0, 300], 'competing payback.into trip does not double-count explicit match credit');
  assert.strictEqual(fcEnd({ today: '2027-01-15', events: mtPtEvs, daily: mtPtDaily, transactions: mtPtTx, balance: 4100, periods: [jan5000], until: '2027-02-01' }), 4400, 'explicit match + competing payback.into forecast keeps $300 owed');

  const trOwn = makeTrip({ id: 'travel', name: 'Travel', start: '2027-02-05', end: '2027-02-07', match: [], items: [{ id: 'h', name: 'Hotel', guess: 600, paid: { amount: 600, date: '2027-02-05', by: 'you', key: 'events/Travel' }, payback: { from: 'Sam', amount: 300, by: '2027-02-28' }, options: [] }], unplanned: { amount: 0 } });
  const mtPb = makeTrip({ id: 'montreal', name: 'Montreal', start: '2027-02-15', end: '2027-02-17', match: [], items: [{ id: 'h', name: 'Hotel', guess: 600, paid: { amount: 600, date: '2027-02-15', by: 'you', key: 'events/Travel' }, payback: { from: 'Alex', amount: 300, by: '2027-02-28' }, options: [] }], unplanned: { amount: 0 } });
  const colEvs = [Ex.toEvent(trOwn, null), Ex.toEvent(mtPb, null)];
  const colDaily = [{ date: '2027-02-05', key: 'events/Travel', amount: 600 }, { date: '2027-02-06', key: 'events/Travel', amount: -300 }, { date: '2027-02-15', key: 'events/Travel', amount: 600 }];
  const Acol = runBudget(feb5000, { today: '2027-02-25', events: colEvs, periods: [feb5000], daily: colDaily, balance: 4100 });
  assert.deepStrictEqual([Acol.reserves.find(r => r.id === 'travel').spent, Acol.reserves.find(r => r.id === 'travel').paidBack, Acol.reserves.find(r => r.id === 'travel').owed, Acol.reserves.find(r => r.id === 'travel').released], [300, 300, 0, 0], 'same-period ownKey/payback.into collision routes Feb 6 credit to closer Travel trip');
  assert.deepStrictEqual([Acol.reserves.find(r => r.id === 'montreal').spent, Acol.reserves.find(r => r.id === 'montreal').paidBack, Acol.reserves.find(r => r.id === 'montreal').owed, Acol.reserves.find(r => r.id === 'montreal').released], [600, 0, 300, 0], 'Montreal does not get phantom release from Travel payback');
  assert.strictEqual(fcEnd({ today: '2027-02-25', events: colEvs, daily: colDaily, balance: 4100, periods: [feb5000], until: '2027-03-01' }), 4400, 'same-period collision forecast ends at $4400');
  assert.strictEqual(B.planSpending(trOwn, { events: colEvs, daily: colDaily, path: {} }).spent, 300, 'planSpending agrees Travel gets Feb 6 credit');
  assert.strictEqual(B.planSpending(mtPb, { events: colEvs, daily: colDaily, path: {} }).spent, 600, 'planSpending agrees Montreal keeps $600');
  assert.strictEqual(B.expenseForRow({ id: 'c1', date: '2027-02-05', key: 'events/Travel', amount: 600 }, [trOwn, mtPb], colEvs, {}).id, 'travel', 'expenseForRow tags unlinked Feb 5 charge to Travel');
  assert.strictEqual(B.expenseForRow({ id: 'c2', date: '2027-02-06', key: 'events/Travel', amount: -300 }, [trOwn, mtPb], colEvs, {}).id, 'travel', 'expenseForRow tags Feb 6 payback to closer Travel');
  assert.strictEqual(B.expenseForRow({ id: 'c3', date: '2027-02-16', key: 'events/Travel', amount: -300 }, [trOwn, mtPb], colEvs, {}), null, 'expenseForRow yields Feb 16 payback to closer Montreal payback.into');

  const ordEx1 = makeTrip({ id: 'ex1', name: 'Montreal', start: '2027-02-05', end: '2027-02-10', match: ['events/Travel'], matchFrom: '2027-01-05', items: [{ id: 'i0', name: 'Hotel', guess: 400, payDate: '2027-02-10', payback: { from: 'Sam', amount: 300, by: '2027-02-20' }, options: [] }], unplanned: { amount: 0 } });
  const ordEx2 = { id: 'ex2', name: 'Gear', kind: 'project', start: '2027-01-10', end: null, match: ['events/Travel'], matchFrom: '2027-01-05', items: [{ id: 'i0', name: 'Gear', guess: 400, paid: { amount: 400, date: '2027-01-10', by: 'you', key: 'other' }, payback: { from: 'Alex', amount: 300, by: '2027-01-20' }, options: [] }] };
  const ordEvs = [Ex.toEvent(ordEx1, null), Ex.toEvent(ordEx2, null)];
  const ordDaily = [{ date: '2027-01-05', key: 'events/Travel', amount: -150 }, { date: '2027-01-10', key: 'events/Travel', amount: 200 }];
  const feb4950 = makePeriod('feb', '2027-02-01', '2027-02-28', 4950, {});
  const AordJan = runBudget(jan5000, { today: '2027-01-12', events: ordEvs, periods: [jan5000, feb4950], daily: ordDaily, balance: 4950 });
  assert.deepStrictEqual([AordJan.reserves.find(r => r.id === 'ex1').total, AordJan.reserves.find(r => r.id === 'ex1').spent, AordJan.reserves.find(r => r.id === 'ex1').left], [50, 50, 0], 'applyEarlyTrips preserves ctx.events order so ex1 precedes ex2 in Jan');
  assert.deepStrictEqual([AordJan.reserves.find(r => r.id === 'ex2').spent, AordJan.reserves.find(r => r.id === 'ex2').paidBack, AordJan.reserves.find(r => r.id === 'ex2').owed], [0, 0, 300], 'ex2 does not steal ex1 overlapping match rows in Jan');

  const feb4400 = makePeriod('feb', '2027-02-01', '2027-02-28', 4400, {});
  const AoverFront = runBudget(feb4400, { today: '2027-02-10', events: [partFrontEv], periods: [feb4400], daily: [{ date: '2027-01-20', key: 'events/Portland Trip', amount: 600 }, { date: '2027-02-06', key: 'events/Portland Trip', amount: 200 }], balance: 4200 });
  const overFlag = AoverFront.flags.find(f => f.kind === 'reserve');
  assert.strictEqual(AoverFront.reserves[0].left, -200, 'fronted trip overspend left is -$200');
  assert.ok(overFlag && overFlag.text.includes('$200 over after $300 fronted earlier'), `over-budget warning accounts for r.owed (${overFlag && overFlag.text})`);

  const twoPaidEv = Ex.toEvent(makeTrip({
    start: '2027-03-05', end: '2027-04-05',
    items: [
      { id: 'h', name: 'Hotel', guess: 500, paid: { amount: 500, date: '2027-03-05', by: 'you' }, options: [] },
      { id: 't', name: 'Tour', guess: 400, paid: { amount: 400, date: '2027-04-05', by: 'you' }, options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  const mar4495 = makePeriod('mar', '2027-03-01', '2027-03-31', 4495, {});
  const aprNull = makePeriod('apr', '2027-04-01', '2027-04-30', null, {});
  const feb505Daily = [{ date: '2027-02-18', key: 'events/Portland Trip', amount: 505 }];
  for (const td of ['2027-03-01', '2027-03-10', '2027-03-15']) {
    const rMar = runBudget(mar4495, { today: td, events: [twoPaidEv], periods: [mar4495, aprNull], daily: feb505Daily, balance: 4495 }).reserves.find(r => r.id === 'portland');
    const rApr = runBudget(aprNull, { today: td, events: [twoPaidEv], periods: [mar4495, aprNull], daily: feb505Daily, balance: 4495 }).reserves.find(r => r.id === 'portland');
    assert.deepStrictEqual([rMar.total, rMar.spentBefore, rMar.reserved, rMar.left, rMar.released], [500, 500, 0, 0, 0], `zero Mar activity keeps Mar reserve invariant on ${td}`);
    assert.deepStrictEqual([rApr.spentBefore, rApr.reserved], [5, 395], `zero Mar activity keeps Apr Tour at $395 on ${td}`);
    assert.strictEqual(fcEnd({ today: td, events: [twoPaidEv], daily: feb505Daily, balance: 4495, periods: [mar4495, aprNull], until: '2027-05-01' }), 4100, `covered forecast stays $4100 on ${td}`);
    assert.strictEqual(fcEnd({ today: td, events: [twoPaidEv], daily: feb505Daily, balance: 4495, periods: [mar4495], until: '2027-05-01' }), 4100, `uncovered forecast stays $4100 on ${td}`);
  }

  const multiConf = { id: 'conf', label: 'Conference', date: '2027-01-15', amount: -600, kind: 'out', applies: 'all', match: ['events/Travel'], payments: [{ date: '2027-01-15', amount: -300, paid: true }, { date: '2027-03-15', amount: -300 }] };
  const travelMarGap = makeTrip({ id: 'travel', name: 'Travel', start: '2027-03-10', end: '2027-03-12', items: [{ id: 'h', name: 'Hotel', guess: 500, options: [] }], unplanned: { amount: 0 } });
  const feb4750 = makePeriod('feb', '2027-02-01', '2027-02-28', 5000, {});
  const gapDaily = [{ date: '2027-02-10', key: 'events/Travel', amount: 250 }];
  const AgapFeb = runBudget(feb4750, { today: '2027-02-15', events: [multiConf, Ex.toEvent(travelMarGap, null)], periods: [jan5000, feb4750, mar], daily: gapDaily, balance: 4750 });
  assert.strictEqual(AgapFeb.lines.find(l => l.key === 'oneTime').spent, 0, 'multi-payment add_event in Jan/Mar does not create a Feb hull blocking Travel early part');
  assert.strictEqual(AgapFeb.reserves.find(r => r.id === 'travel').total, 250, 'Feb creates $250 early part for Mar Travel trip');
  assert.strictEqual(runBudget(mar, { today: '2027-02-15', events: [multiConf, Ex.toEvent(travelMarGap, null)], periods: [jan5000, feb4750, mar], daily: gapDaily, balance: 4750 }).reserves.find(r => r.id === 'travel').reserved, 250, 'Mar Travel reserves remaining $250');
  assert.strictEqual(fcEnd({ today: '2027-02-15', events: [multiConf, Ex.toEvent(travelMarGap, null)], daily: gapDaily, balance: 4750, periods: [jan5000, feb4750, mar], until: '2027-04-01' }), 4200, 'multi-payment add_event gap forecast ends at $4200');
  const travelFebGap = makeTrip({ id: 'travel', name: 'Travel', start: '2027-02-10', end: '2027-02-12', items: [{ id: 'h', name: 'Hotel', guess: 500, options: [] }], unplanned: { amount: 0 } });
  const gapFebEvs = [multiConf, Ex.toEvent(travelFebGap, null)];
  assert.strictEqual(B.planSpending(travelFebGap, { events: gapFebEvs, daily: gapDaily, path: {} }).spent, 250, 'planSpending agrees Feb Travel owns Feb 10 charge despite Jan/Mar add_event');
  assert.strictEqual(B.expenseForRow({ id: 'gf1', date: '2027-02-10', key: 'events/Travel', amount: 250 }, [travelFebGap], gapFebEvs, {}).id, 'travel', 'expenseForRow agrees Feb Travel owns Feb 10 charge');

  const datelessMatchEv = Ex.toEvent(makeTrip({
    start: null, end: null, match: ['events/Travel'],
    items: [{ id: 'h', name: 'Hotel', guess: 500, payDate: '2027-02-05', options: [] }],
    unplanned: { amount: 0 },
  }), null);
  const datelessDaily = [
    { date: '2027-01-15', key: 'events/Portland Trip', amount: 300 },
    { date: '2027-01-20', key: 'events/Travel', amount: 200 },
  ];
  const AdatelessJan = runBudget(jan5000, { today: '2027-01-25', events: [datelessMatchEv], periods: [jan5000, feb4950], daily: datelessDaily, balance: 4500 });
  const rDateJan = AdatelessJan.reserves.find(r => r.id === 'portland');
  assert.deepStrictEqual([rDateJan.total, rDateJan.spent, rDateJan.left, rDateJan.over], [300, 300, 0, false], 'dateless trip early part does not copy unbounded match and steal unrelated Jan events/Travel');
  assert.strictEqual(AdatelessJan.lines.find(l => l.key === 'oneTime').spent, 200, 'unrelated Jan events/Travel stays on oneTime');

  for (const kind of ['project', 'trip']) {
    const janExp = Object.assign({
      id: 'montreal', name: 'Montreal', kind, start: '2027-01-05', end: '2027-01-07', match: [],
      items: [{ id: 'h', name: 'Hotel', guess: 600, paid: { amount: 600, date: '2027-01-05', by: 'you', key: 'events/Travel' }, payback: { from: 'Sam', amount: 300, by: '2027-01-25' }, options: [] }],
    }, kind === 'trip' ? { unplanned: { amount: 0 } } : {});
    const febTrv = makeTrip({
      id: 'travel', name: 'Travel', start: '2027-02-05', end: '2027-02-07', match: [],
      items: [{ id: 'h', name: 'Hotel', guess: 600, payDate: '2027-02-05', payback: { from: 'Alex', amount: 300, by: '2027-02-20' }, options: [] }],
      unplanned: { amount: 0 },
    });
    const evs = [Ex.toEvent(janExp, null), Ex.toEvent(febTrv, null)];
    const dRows = [{ date: '2027-01-05', key: 'events/Travel', amount: 600 }, { date: '2027-01-25', key: 'events/Travel', amount: -300 }];
    const txRows = dRows.map((r, i) => Object.assign({ id: `m${kind}${i}`, name: i ? 'SAM' : 'HOTEL', account: 'chk', pending: false }, r));
    const feb4700 = makePeriod('feb', '2027-02-01', '2027-02-28', 4700, {});
    const AjanKeep = runBudget(jan5000, { today: '2027-01-26', events: evs, periods: [jan5000, feb4700], daily: dRows, transactions: txRows, balance: 4700 });
    assert.deepStrictEqual([AjanKeep.reserves.find(r => r.id === 'montreal').spent, AjanKeep.reserves.find(r => r.id === 'montreal').paidBack, AjanKeep.reserves.find(r => r.id === 'montreal').owed], [300, 300, 0], `same-period Jan ${kind} keeps its Jan 25 payback against Feb Travel`);
    assert.ok(!AjanKeep.reserves.some(r => r.id === 'travel'), `Feb Travel does not steal Jan ${kind} payback`);
    assert.strictEqual(B.planSpending(janExp, { events: evs, daily: dRows, transactions: txRows, path: {} }).spent, 300, `planSpending(montreal ${kind}) agrees at $300`);
    assert.strictEqual(B.planSpending(febTrv, { events: evs, daily: dRows, transactions: txRows, path: {} }).spent, 0, `planSpending(travel vs ${kind}) agrees at $0`);
    assert.strictEqual(fcEnd({ today: '2027-01-26', events: evs, daily: dRows, transactions: txRows, balance: 4700, periods: [jan5000, feb4700], until: '2027-03-01' }), 4400, `Jan ${kind} + Feb Travel forecast on Jan 26 is $4400`);
    assert.strictEqual(fcEnd({ today: '2027-02-01', events: evs, daily: dRows, transactions: txRows, balance: 4700, periods: [jan5000, feb4700], until: '2027-03-01' }), 4400, `Jan ${kind} + Feb Travel forecast stays $4400 on Feb 1`);
  }

  const rolledDatelessEv = Ex.toEvent(makeTrip({
    start: null, end: null, match: ['events/Travel'],
    items: [{ id: 'h', name: 'Hotel', guess: 500, payDate: '2027-01-30', options: [] }],
    unplanned: { amount: 0 },
  }), null);
  const rolledDaily = [{ date: '2027-01-30', key: 'events/Travel', amount: 300 }];
  const ArolledJan = runBudget(jan5000, { today: '2027-02-02', events: [rolledDatelessEv], periods: [jan5000], daily: rolledDaily, balance: 4700 });
  const rRolled = ArolledJan.reserves.find(r => r.id === 'portland');
  assert.strictEqual(ArolledJan.lines.find(l => l.key === 'oneTime').spent, 0, 'dateless match trip whose Jan 30 slice rolled to Feb keeps match on its Jan part');
  assert.deepStrictEqual([rRolled.total, rRolled.spent, rRolled.left, ArolledJan.endCash], [300, 300, 0, 4700], 'rolled-out dateless match trip settles Jan without double-counting');

  const parisCross = makeTrip({
    id: 'paris', name: 'Paris', start: '2027-01-20', end: '2027-01-22', match: [],
    items: [{ id: 'h', name: 'Hotel', guess: 600, paid: { amount: 600, date: '2027-01-20', by: 'you', key: 'events/Travel' }, payback: { from: 'Alex', amount: 300, by: '2027-02-05' }, options: [] }],
    unplanned: { amount: 0 },
  });
  const deskCross = {
    id: 'desk', name: 'Desk', kind: 'project', start: '2027-01-20', end: '2027-01-22', match: [],
    items: [{ id: 'd', name: 'Desk', guess: 600, paid: { amount: 600, date: '2027-01-20', by: 'you', key: 'shopping' }, payback: { from: 'Alex', amount: 300, by: '2027-02-05' }, options: [] }],
  };
  assert.strictEqual(B.planSpending(parisCross, { events: [Ex.toEvent(parisCross, null)], daily: [{ date: '2027-01-20', key: 'events/Travel', amount: 600 }, { date: '2027-02-05', key: 'events/Travel', amount: -300 }], path: {} }).spent, 300, 'planSpending includes cross-period trip payback.into credit');
  assert.strictEqual(B.planSpending(deskCross, { events: [Ex.toEvent(deskCross, null)], daily: [{ date: '2027-01-20', key: 'shopping', amount: 600 }, { date: '2027-02-05', key: 'shopping', amount: -300 }], path: {} }).spent, 300, 'planSpending includes cross-period project payback.into credit');

  const soloRebookEv = Ex.toEvent(makeTrip({
    start: '2027-01-10', end: '2027-01-12', match: [],
    items: [{ id: 'f', name: 'Flight', guess: 300, paid: { amount: 300, date: '2027-01-10', by: 'you' }, options: [] }],
    unplanned: { amount: 0 },
  }), null);
  const soloRebookDaily = [
    { date: '2027-01-10', key: 'events/Portland Trip', amount: 300 },
    { date: '2027-01-28', key: 'events/Portland Trip', amount: -300 },
    { date: '2027-02-01', key: 'events/Portland Trip', amount: 300 },
  ];
  const AsoloRebook = runBudget(feb5000, { today: '2027-02-05', events: [soloRebookEv], periods: [jan5000, feb5000], daily: soloRebookDaily, balance: 4700 });
  assert.strictEqual(AsoloRebook.lines.find(l => l.key === 'oneTime').spent, 0, 'solo paid-slice cross-month cancel+rebook refill stays off oneTime');
  assert.deepStrictEqual([AsoloRebook.reserves.find(r => r.id === 'portland').total, AsoloRebook.reserves.find(r => r.id === 'portland').spent, AsoloRebook.reserves.find(r => r.id === 'portland').left], [300, 300, 0], 'solo paid-slice cross-month cancel+rebook creates $300 Feb part');

  const zeroMatchTrip = makeTrip({ id: 'zero', name: 'Zero Trip', start: '2027-01-10', end: '2027-01-12', match: ['events/Travel'], items: [], unplanned: { amount: 0 } });
  const zeroMatchEv = Ex.toEvent(zeroMatchTrip, null);
  const zeroMatchDaily = [{ date: '2027-01-11', key: 'events/Travel', amount: 200 }];
  assert.strictEqual(B.planSpending(zeroMatchTrip, { events: [zeroMatchEv], daily: zeroMatchDaily, path: {} }).spent, 0, 'planSpending skips $0 payments: [] trip even when match is set');

  const partPbOverEv = Ex.toEvent(makeTrip({
    start: '2027-03-05', end: '2027-03-08',
    items: [{ id: 'h', name: 'Hotel', guess: 600, payDate: '2027-03-05', payback: { from: 'Sam', amount: 300, by: '2027-03-20' }, options: [] }],
    unplanned: { amount: 0 },
  }), null);
  const partPbOverDaily = [
    { date: '2027-01-20', key: 'events/Portland Trip', amount: 600 },
    { date: '2027-02-05', key: 'events/Portland Trip', amount: -300 },
    { date: '2027-02-06', key: 'events/Portland Trip', amount: 100 },
  ];
  const ApartPbOver = runBudget(feb4400, { today: '2027-02-10', events: [partPbOverEv], periods: [feb4400, mar], daily: partPbOverDaily, balance: 4600 });
  const partPbFlag = ApartPbOver.flags.find(f => f.kind === 'reserve');
  assert.ok(partPbFlag && partPbFlag.text.includes('$100 over after $300 paid back.'), `negative part over-budget warning says paid back (${partPbFlag && partPbFlag.text})`);

  const rollDateEv = Ex.toEvent(makeTrip({
    start: null, end: null, match: ['events/Travel'],
    items: [{ id: 'hotel', name: 'Hotel', guess: 400, payDate: '2027-01-20', options: [] }],
    unplanned: { amount: 0 },
  }), null);
  const rollDateDaily = [{ date: '2027-02-05', key: 'events/Travel', amount: 400 }];
  const mar4600 = makePeriod('mar', '2027-03-01', '2027-03-31', 4600, {});
  const ArollMar = runBudget(mar4600, { today: '2027-03-05', events: [rollDateEv], periods: [feb5000, mar4600], daily: rollDateDaily, balance: 4600 });
  const rRollMar = ArollMar.reserves.find(r => r.id === 'portland');
  assert.deepStrictEqual([rRollMar.total, rRollMar.spentBefore, rRollMar.reserved, rRollMar.left], [400, 400, 0, 0], 'rolled dateless match trip counts Feb 5 spend in Mar without double-counting');
  assert.strictEqual(fcEnd({ today: '2027-03-05', events: [rollDateEv], daily: rollDateDaily, balance: 4600, periods: [feb5000, mar4600], until: '2027-04-01' }), 4600, 'rolled dateless match trip forecast stays $4600');
  const ArollFebPast = runBudget(feb5000, { today: '2027-03-05', events: [rollDateEv], periods: [feb5000, mar4600], daily: rollDateDaily, balance: 4600 });
  assert.strictEqual(ArollFebPast.lines.find(l => l.key === 'oneTime').spent, 0, 'past Feb part for rolled dateless match trip keeps match');

  const rollPbEv = Ex.toEvent(makeTrip({
    start: null, end: null, match: ['events/Travel'],
    items: [{ id: 'hotel', name: 'Hotel', guess: 400, payDate: '2027-01-20', payback: { from: 'Sam', amount: 200, by: '2027-02-20' }, options: [] }],
    unplanned: { amount: 0 },
  }), null);
  const rollCancelDaily = [{ date: '2027-02-05', key: 'events/Travel', amount: 400 }, { date: '2027-02-06', key: 'events/Travel', amount: -400 }];
  const ArollCancel = runBudget(feb5000, { today: '2027-02-10', events: [rollPbEv], periods: [feb5000], daily: rollCancelDaily, balance: 5000 });
  const rRollCancel = ArollCancel.reserves.find(r => r.id === 'portland');
  assert.deepStrictEqual([rRollCancel.paidBack, rRollCancel.owed, rRollCancel.left], [0, 200, 400], 'rolled dateless match trip cancel-refund is not misclassified as Sam payback');

  const unpaidConf = { id: 'conf', label: 'Work Conf', date: '2027-01-15', amount: -300, kind: 'out', applies: 'all', match: ['events/Portland Trip'], payments: [{ date: '2027-01-15', amount: -300, paid: false }] };
  const portMarRoll = Ex.toEvent(makeTrip({ start: '2027-03-10', end: '2027-03-12', items: [{ id: 'h', name: 'Hotel', guess: 400, options: [] }], unplanned: { amount: 0 } }), null);
  const confRollDaily = [{ date: '2027-02-05', key: 'events/Portland Trip', amount: 300 }];
  for (const td of ['2027-02-10', '2027-02-13']) {
    const AconfFeb = runBudget(feb5000, { today: td, events: [unpaidConf, portMarRoll], periods: [jan5000, feb5000, mar], daily: confRollDaily, balance: 4700 });
    assert.ok(!AconfFeb.reserves.some(r => r.id === 'portland'), `rolled unpaid conf owns Feb 5 charge without phantom portland part on ${td}`);
    assert.strictEqual(fcEnd({ today: td, events: [unpaidConf, portMarRoll], daily: confRollDaily, balance: 4700, periods: [jan5000, feb5000, mar], until: '2027-04-01' }), 4300, `rolled unpaid conf forecast stays $4300 on ${td}`);
  }

  const projExplPb = {
    id: 'proj-b', name: 'Gear', kind: 'project', start: '2027-02-04', end: '2027-02-05', match: [],
    items: [{ id: 'g', name: 'Gear', guess: 300, paid: { amount: 300, date: '2027-02-04', by: 'you', key: 'events/Travel', tx: 'txg' }, payback: { from: 'Alex', amount: 150, by: '2027-02-20' }, options: [] }],
  };
  const tripImplPb = makeTrip({
    id: 'trip-a', name: 'Trip A', start: '2027-02-10', end: '2027-02-11', match: ['events/Travel'],
    items: [{ id: 'h', name: 'Hotel', guess: 400, payDate: '2027-02-10', payback: { from: 'Sam', amount: 200, by: '2027-02-25' }, options: [] }],
    unplanned: { amount: 0 },
  });
  const explEvs = [Ex.toEvent(projExplPb, null), Ex.toEvent(tripImplPb, null)];
  const explTxns = [
    { id: 'txg', date: '2027-02-04', key: 'events/Travel', amount: 300, name: 'GEAR', account: 'chk', pending: false },
    { id: 'txh', date: '2027-02-10', key: 'events/Travel', amount: 400, name: 'HOTEL', account: 'chk', pending: false },
    { id: 'txa', date: '2027-02-12', key: 'events/Travel', amount: -150, name: 'ALEX', account: 'chk', pending: false },
  ];
  const explDaily = explTxns.map(({ date, key, amount }) => ({ date, key, amount }));
  const Aexpl = runBudget(feb5000, { today: '2027-02-15', events: explEvs, periods: [feb5000], daily: explDaily, transactions: explTxns, balance: 4450 });
  assert.deepStrictEqual([Aexpl.reserves.find(r => r.id === 'proj-b').spent, Aexpl.reserves.find(r => r.id === 'proj-b').paidBack, Aexpl.reserves.find(r => r.id === 'proj-b').owed], [150, 150, 0], 'same-period explicit payback.into project keeps Feb 12 credit over implicit match trip');
  assert.deepStrictEqual([Aexpl.reserves.find(r => r.id === 'trip-a').spent, Aexpl.reserves.find(r => r.id === 'trip-a').paidBack, Aexpl.reserves.find(r => r.id === 'trip-a').owed], [400, 0, 200], 'implicit match trip does not steal same-period project explicit payback.into');
  assert.strictEqual(B.planSpending(projExplPb, { events: explEvs, daily: explDaily, transactions: explTxns, path: {} }).spent, 150, 'planSpending(projB) agrees with analyze');
  assert.strictEqual(B.planSpending(tripImplPb, { events: explEvs, daily: explDaily, transactions: explTxns, path: {} }).spent, 400, 'planSpending(tripA) agrees with analyze');

  const projJanExpl = Object.assign({}, projExplPb, { start: '2027-01-04', end: '2027-01-05', items: [{ id: 'g', name: 'Gear', guess: 300, paid: { amount: 300, date: '2027-01-04', by: 'you', key: 'events/Travel', tx: 'txg0' }, payback: { from: 'Alex', amount: 150, by: '2027-01-20' }, options: [] }] });
  const crossExplEvs = [Ex.toEvent(projJanExpl, null), Ex.toEvent(tripImplPb, null)];
  const crossExplDaily = [{ date: '2027-01-04', key: 'events/Travel', amount: 300 }, { date: '2027-02-10', key: 'events/Travel', amount: 400 }, { date: '2027-02-15', key: 'events/Travel', amount: -200 }];
  const AcrossExpl = runBudget(feb5000, { today: '2027-02-18', events: crossExplEvs, periods: [jan5000, feb5000], daily: crossExplDaily, balance: 4800 });
  assert.deepStrictEqual([AcrossExpl.reserves.find(r => r.id === 'trip-a').spent, AcrossExpl.reserves.find(r => r.id === 'trip-a').paidBack, AcrossExpl.reserves.find(r => r.id === 'trip-a').owed], [200, 200, 0], 'Jan project payback.into does not steal Feb implicit match trip payback');
  assert.strictEqual(B.planSpending(projJanExpl, { events: crossExplEvs, daily: crossExplDaily, path: {} }).spent, 300, 'planSpending(Jan project) does not steal Feb trip payback');

  const trUnmarked = makeTrip({ id: 'travel', name: 'Travel', start: '2027-02-05', end: '2027-02-07', match: [], items: [{ id: 'h', name: 'Hotel', guess: 600, payDate: '2027-02-05', options: [] }], unplanned: { amount: 0 } });
  const unmEvs = [Ex.toEvent(trUnmarked, null), Ex.toEvent(mtPb, null)];
  const unmDaily = [{ date: '2027-02-05', key: 'events/Travel', amount: 600 }, { date: '2027-02-15', key: 'events/Travel', amount: 600 }];
  const Aunm = runBudget(feb5000, { today: '2027-02-20', events: unmEvs, periods: [feb5000], daily: unmDaily, balance: 3800 });
  assert.deepStrictEqual([Aunm.reserves.find(r => r.id === 'travel').spent, Aunm.reserves.find(r => r.id === 'travel').left], [600, 0], 'unmarked Travel trip keeps its Feb 5 positive charge despite same-period Montreal payback.into');
  assert.deepStrictEqual([Aunm.reserves.find(r => r.id === 'montreal').spent, Aunm.reserves.find(r => r.id === 'montreal').owed], [600, 300], 'Montreal keeps only its own Feb 15 charge');
  assert.strictEqual(fcEnd({ today: '2027-02-20', events: unmEvs, daily: unmDaily, balance: 3800, periods: [feb5000], until: '2027-03-01' }), 4100, 'unmarked Travel + same-period Montreal payback.into forecast ends at $4100');

  const negBeforeEv = Ex.toEvent(makeTrip({
    start: '2027-02-10', end: '2027-02-12',
    items: [
      { id: 'd', name: 'Deposit', guess: 400, paid: { amount: 400, date: '2027-01-10', by: 'you', key: 'other' }, payback: { from: 'Sam', amount: 300, by: '2027-02-05' }, options: [] },
      { id: 'f', name: 'Flight', guess: 200, payDate: '2027-02-10', payback: { from: 'Alex', amount: 100, by: '2027-02-20' }, options: [] },
    ],
    unplanned: { amount: 0 },
  }), null);
  const negBeforeDaily = [
    { date: '2027-01-10', key: 'other', amount: 400 },
    { date: '2027-01-20', key: 'events/Portland Trip', amount: -50 },
    { date: '2027-02-05', key: 'other', amount: -300 },
    { date: '2027-02-10', key: 'events/Portland Trip', amount: 300 },
  ];
  const AnegBefore = runBudget(feb4400, { today: '2027-02-12', events: [negBeforeEv], periods: [jan5000, feb4400], daily: negBeforeDaily, balance: 4400 });
  const negBeforeFlag = AnegBefore.flags.find(f => f.kind === 'reserve');
  assert.ok(negBeforeFlag && negBeforeFlag.text.includes('paid back earlier'), `negative spentBefore + earlyBack over-budget warning says paid back earlier (${negBeforeFlag && negBeforeFlag.text})`);
  const AnegUp = runBudget(feb4400, { today: '2027-02-08', events: [negBeforeEv], periods: [jan5000, feb4400], daily: negBeforeDaily.slice(0, 3), balance: 4700 });
  const upNegItem = OV.upcoming({ today: '2027-02-08', from: '2027-02-08', to: '2027-02-28', bills: [], A: AnegUp, daily: [], transactions: [], statements: [], labels: {}, reminders: [] }).items.find(i => i.kind === 'reserve' && i.label === 'Portland Trip');
  assert.ok(upNegItem && upNegItem.note.includes('paid back early') && !upNegItem.note.includes('already fronted'), `upcoming distinguishes early payback from fronting when owed > 0 (${upNegItem && upNegItem.note})`);

  const febClosedGoal = Object.assign(makePeriod('feb', '2027-02-01', '2027-02-28', 5000, {}), { cashGoal: 5000 });
  const manualClosedPb = { id: 'man-pb', label: 'Concert', date: '2027-02-05', amount: -300, kind: 'out', applies: 'all', payback: { from: 'Sam', amount: 300, by: '2027-02-25' } };
  const AclosedOwed = runBudget(febClosedGoal, { today: '2027-02-20', events: [manualClosedPb], periods: [febClosedGoal], daily: [], balance: 5000 });
  const rClosedOwed = AclosedOwed.reserves.find(r => r.id === 'man-pb');
  assert.deepStrictEqual([rClosedOwed.released, rClosedOwed.reserved, rClosedOwed.owed, rClosedOwed.left, AclosedOwed.endCash], [300, 0, 300, 300, 5000], 'closed unspent reserve with unpaid owed > 0 never releases full + owed or invents phantom cash');
  assert.strictEqual(fcEnd({ today: '2027-02-20', events: [manualClosedPb], daily: [], balance: 5000, periods: [febClosedGoal], until: '2027-03-01' }), 5000, 'closed unspent reserve with unpaid owed > 0 forecast stays $5000');

  const datelessArchProj = {
    id: 'old-idea', name: 'Old Idea', kind: 'project', start: null, end: null, match: ['events/Travel'], archived: '2027-01-10',
    items: [{ id: 'i1', name: 'Dep', guess: 100, paid: { amount: 100, date: '2027-01-05', by: 'you' }, options: [] }],
  };
  const trip2026 = makeTrip({
    id: 'trip-2026', name: 'Travel', start: '2026-06-10', end: '2026-06-15', match: [],
    items: [{ id: 'h', name: 'Hotel', guess: 500, paid: { amount: 500, date: '2026-06-10', by: 'you' }, options: [] }],
    unplanned: { amount: 0 },
  });
  const archDatelessEv = Ex.toEvent(datelessArchProj, null), trip2026Ev = Ex.toEvent(trip2026, null);
  assert.strictEqual(archDatelessEv.to, null, 'archiving a dateless match expense does not stamp to: day with from: null');
  const jun2026 = makePeriod('jun26', '2026-06-01', '2026-06-30', 5000, {});
  const d2026 = [{ date: '2026-06-10', key: 'events/Travel', amount: 500 }, { date: '2027-01-05', key: 'events/Travel', amount: 100 }];
  assert.strictEqual(runBudget(jun2026, { today: '2026-06-30', events: [archDatelessEv, trip2026Ev], periods: [jun2026], daily: d2026, balance: 4500 }).reserves.find(r => r.id === 'trip-2026').spent, 500, 'archived dateless match expense does not hijack 2026 trip in analyze');
  assert.strictEqual(B.planSpending(trip2026, { events: [archDatelessEv, trip2026Ev], daily: d2026, path: {} }).spent, 500, 'archived dateless match expense does not hijack 2026 trip in planSpending');
  assert.strictEqual(B.expenseForRow({ id: 't26', date: '2026-06-10', key: 'events/Travel', amount: 500 }, [datelessArchProj, trip2026], [archDatelessEv, trip2026Ev], {}).id, 'trip-2026', 'archived dateless match expense does not hijack 2026 trip in expenseForRow');
  const loadedDatelessArch = PS.load({ today: '2027-02-01' }, {
    docs: { 'plans/events': { plan: { events: [Object.assign({}, archDatelessEv)], reminders: [] } } },
    expenses: [{ id: 'old-idea', name: 'Old Idea', kind: 'project', archived: true, archivedOn: '2027-01-10' }],
    series: {},
  });
  assert.strictEqual(loadedDatelessArch.events[0].to, null, 'markEnvelopes does not stamp to: archivedOn on dateless match plan');

  const evJanUnpaid = { id: 'ev-jan', label: 'Jan Flight', date: '2027-01-15', amount: -200, kind: 'out', applies: 'all', match: ['events/Travel'], payments: [{ date: '2027-01-15', amount: -200, paid: false }] };
  const tripMarEv = Ex.toEvent(makeTrip({ id: 'travel', name: 'Travel', start: '2027-03-10', end: '2027-03-12', items: [{ id: 'h', name: 'Hotel', guess: 300, options: [] }], unplanned: { amount: 0 } }), null);
  const rollGapDaily = [{ date: '2027-01-15', key: 'events/Travel', amount: 200 }, { date: '2027-02-10', key: 'events/Travel', amount: 300 }];
  const ArollFebGap = runBudget(feb5000, { today: '2027-03-15', events: [evJanUnpaid, tripMarEv], periods: [jan5000, feb5000, mar4600], daily: rollGapDaily, balance: 4500 });
  const ArollMarGap = runBudget(mar4600, { today: '2027-03-15', events: [evJanUnpaid, tripMarEv], periods: [jan5000, feb5000, mar4600], daily: rollGapDaily, balance: 4500 });
  assert.strictEqual(ArollFebGap.lines.find(l => l.key === 'oneTime').spent, 0, 'rolled past unpaid Jan add_event does not hijack Feb early trip booking into oneTime');
  assert.deepStrictEqual([ArollFebGap.reserves.find(r => r.id === 'travel').total, ArollMarGap.reserves.find(r => r.id === 'travel').spentBefore, ArollMarGap.reserves.find(r => r.id === 'travel').reserved], [300, 300, 0], 'rolled past unpaid Jan add_event keeps Jan 15 and lets Mar Travel claim Feb 10 once');
  const tripFebOwn = makeTrip({ id: 'travel', name: 'Travel', start: '2027-02-10', end: '2027-02-12', items: [{ id: 'h', name: 'Hotel', guess: 300, paid: { amount: 300, date: '2027-02-10', by: 'you' }, options: [] }], unplanned: { amount: 0 } });
  const tripFebOwnEvs = [evJanUnpaid, Ex.toEvent(tripFebOwn, null)];
  assert.strictEqual(B.planSpending(tripFebOwn, { events: tripFebOwnEvs, daily: rollGapDaily, path: {}, today: '2027-03-15' }).spent, 300, 'planSpending agrees Feb Travel owns Feb 10 despite unpaid Jan add_event');
  assert.strictEqual(B.expenseForRow({ id: 'tf1', date: '2027-02-10', key: 'events/Travel', amount: 300 }, [tripFebOwn], tripFebOwnEvs, {}, { periods: [jan5000, feb5000, mar4600], today: '2027-03-15' }).id, 'travel', 'expenseForRow agrees Feb Travel owns Feb 10');

  const mtJanCross = makeTrip({ id: 'montreal', name: 'Montreal', start: '2027-01-20', end: '2027-01-22', match: [], items: [{ id: 'h', name: 'Hotel', guess: 600, paid: { amount: 600, date: '2027-01-20', by: 'you', key: 'events/Travel' }, payback: { from: 'Sam', amount: 300, by: '2027-02-05' }, options: [] }], unplanned: { amount: 0 } });
  const trMarNoPb = makeTrip({ id: 'travel', name: 'Travel', start: '2027-03-10', end: '2027-03-12', match: [], items: [{ id: 'h', name: 'Hotel', guess: 400, options: [] }], unplanned: { amount: 0 } });
  const crossOwnEvsA = [Ex.toEvent(mtJanCross, null), Ex.toEvent(trMarNoPb, null)];
  const crossOwnDailyA = [{ date: '2027-01-20', key: 'events/Travel', amount: 600 }, { date: '2027-02-05', key: 'events/Travel', amount: -300 }];
  const AcrossOwnA = runBudget(feb4400, { today: '2027-02-10', events: crossOwnEvsA, periods: [jan5000, feb4400, mar], daily: crossOwnDailyA, balance: 4700 });
  assert.ok(!AcrossOwnA.reserves.some(r => r.id === 'travel'), 'out-of-period Mar Travel without payback does not steal Jan Montreal Feb 5 payback');
  assert.strictEqual(AcrossOwnA.reserves.find(r => r.id === 'montreal').total, -300, 'Jan Montreal settles its Feb 5 payback in Feb');
  assert.strictEqual(B.planSpending(mtJanCross, { events: crossOwnEvsA, daily: crossOwnDailyA, path: {} }).spent, 300, 'planSpending(Jan Montreal) includes Feb 5 payback');
  assert.strictEqual(B.planSpending(trMarNoPb, { events: crossOwnEvsA, daily: crossOwnDailyA, path: {} }).spent, 0, 'planSpending(Mar Travel) does not steal Jan Montreal payback');
  assert.strictEqual(B.expenseForRow({ id: 'cb1', date: '2027-02-05', key: 'events/Travel', amount: -300 }, [mtJanCross, trMarNoPb], crossOwnEvsA, {}), null, 'expenseForRow does not tag Jan Montreal Feb 5 payback as Mar Travel');

  const trJanNoPb = makeTrip({ id: 'travel', name: 'Travel', start: '2027-01-10', end: '2027-01-12', match: [], items: [{ id: 'h', name: 'Hotel', guess: 400, paid: { amount: 400, date: '2027-01-10', by: 'you', key: 'events/Travel' }, options: [] }], unplanned: { amount: 0 } });
  const mtMarEarlyPbEv = Ex.toEvent(makeTrip({ id: 'montreal', name: 'Montreal', start: '2027-03-10', end: '2027-03-12', match: [], items: [{ id: 'h', name: 'Hotel', guess: 600, payDate: '2027-03-10', payback: { from: 'Sam', amount: 300, by: '2027-03-20' }, options: [] }], unplanned: { amount: 0 } }), null);
  mtMarEarlyPbEv.payments[0].payback.into = 'events/Travel';
  const crossOwnEvsB = [Ex.toEvent(trJanNoPb, null), mtMarEarlyPbEv];
  const crossOwnDailyB = [{ date: '2027-01-10', key: 'events/Travel', amount: 400 }, { date: '2027-02-05', key: 'events/Travel', amount: -300 }];
  const feb4600 = makePeriod('feb', '2027-02-01', '2027-02-28', 4600, {});
  assert.strictEqual(fcEnd({ today: '2027-02-10', events: crossOwnEvsB, daily: crossOwnDailyB, balance: 4900, periods: [jan5000, feb4600, mar], until: '2027-04-01' }), 4300, 'Jan Travel without payback does not steal Mar Montreal early Feb 5 payback in forecast');

  const dlTrip = makeTrip({ start: null, end: null, match: ['events/Travel'], items: [{ id: 'hotel', name: 'Hotel', guess: 400, payDate: '2027-01-20', options: [] }], unplanned: { amount: 0 } });
  const dlEv = Ex.toEvent(dlTrip, null);
  const dlRow = { id: 'dl1', date: '2027-01-20', key: 'events/Travel', amount: 400 };
  assert.strictEqual(B.planSpending(dlTrip, { events: [dlEv], daily: [dlRow], path: {} }).spent, 400, 'dateless match trip counts Jan 20 spend in planSpending');
  assert.strictEqual(B.expenseForRow(dlRow, [dlTrip], [dlEv], {}, [jan5000]).id, 'portland', 'dateless match trip matches Jan 20 spend in expenseForRow');

  const outsidePbTrip = makeTrip({ match: ['events/Travel'], start: '2027-02-01', end: '2027-02-10', items: [{ id: 'h', name: 'Hotel', guess: 600, payDate: '2027-02-05', payback: { from: 'Sam', amount: 300, by: '2027-02-20' }, options: [] }], unplanned: { amount: 0 } });
  const outsidePbEv = Ex.toEvent(outsidePbTrip, null);
  const outsidePbDaily = [{ date: '2027-02-05', key: 'events/Travel', amount: 600 }, { date: '2027-02-15', key: 'events/Travel', amount: -300 }];
  assert.strictEqual(B.planSpending(outsidePbTrip, { events: [outsidePbEv], daily: outsidePbDaily, path: {} }).spent, 300, 'planSpending includes same-period match payback outside from..to agreeing with analyze');

  const overPbTodayEv = Ex.toEvent(makeTrip({
    start: '2027-02-10', end: '2027-02-12',
    items: [{ id: 'h', name: 'Hotel', guess: 600, payDate: '2027-02-10', payback: { from: 'Sam', amount: 300, by: '2027-02-20' }, options: [] }],
    unplanned: { amount: 0 },
  }), null);
  overPbTodayEv.payments[0].payback.into = 'other';
  const overPbTx = [{ id: 'op1', date: '2027-01-20', key: 'other', amount: -400, name: 'SAM', account: 'chk', pending: false }];
  const AoverPbToday = runBudget(jan5000, { today: '2027-01-20', events: [overPbTodayEv], periods: [jan5000, feb5000], daily: [{ date: '2027-01-20', key: 'other', amount: -400 }], transactions: overPbTx, balance: 5400 });
  const tvOverPb = OV.todayView(AoverPbToday, '2027-01-20');
  const spOverPb = OV.todaySpending(AoverPbToday, overPbTx, '2027-01-20');
  const cardOverPb = OV.todayCard(tvOverPb, spOverPb);
  assert.strictEqual(AoverPbToday.reserves.find(r => r.id === 'portland').total, -300, 'partial overpayment moves -$300 to Feb trip early part');
  assert.strictEqual(tvOverPb.spentToday, -100, 'remaining -$100 stays in everyday other spending');
  assert.strictEqual(spOverPb.counted, -100, 'todaySpending splits partial overpayment cleanly');
  assert.strictEqual(cardOverPb.loose, 0, 'partial usedBackMoves overpayment on today creates zero phantom loose on Today card');

  const manualBoughtEv = Ex.toEvent(makeTrip({
    start: '2027-02-10', end: '2027-02-12',
    items: [{ id: 'ub', name: 'Ride', guess: 50, paid: { amount: 50, date: '2027-02-10', by: 'you', key: 'other' }, options: [] }],
    unplanned: { amount: 0 },
  }), null);
  const manualTxBoth = [
    { id: 't1', date: '2027-02-10', key: 'other', amount: 120, name: 'TARGET', account: 'chk', pending: false },
    { id: 't2', date: '2027-02-10', key: 'other', amount: 50, name: 'UBER', account: 'chk', pending: false },
  ];
  const AmanualBoth = runBudget(feb5000, { today: '2027-02-10', events: [manualBoughtEv], periods: [feb5000], daily: [{ date: '2027-02-10', key: 'other', amount: 170 }], transactions: manualTxBoth, balance: 4830 });
  const spManualBoth = OV.todaySpending(AmanualBoth, manualTxBoth, '2027-02-10');
  assert.deepStrictEqual(spManualBoth.items.map(it => [it.id, it.amount, it.kind]), [['t1', 120, 'everyday'], ['t2', 50, 'reserve']], 'todaySpending claims exact manual bought match before splits so larger Target charge stays intact');
  const spManualOnlyBig = OV.todaySpending(AmanualBoth, [manualTxBoth[0]], '2027-02-10');
  assert.deepStrictEqual(spManualOnlyBig.items.map(it => [it.id, it.amount, it.kind]), [['t1', 120, 'everyday']], 'todaySpending never splits positive Target charge for an unlinked manual bought item');

  const ptMarImp = makeTrip({ id: 'portland', name: 'Portland', start: '2027-03-10', end: '2027-03-12', match: ['events/Travel'], items: [{ id: 'h', name: 'Hotel', guess: 600, payDate: '2027-03-10', payback: { from: 'Sam', amount: 300, by: '2027-03-20' }, options: [] }], unplanned: { amount: 0 } });
  const impCrossEvsA = [Ex.toEvent(trJanNoPb, null), Ex.toEvent(ptMarImp, null)];
  const impCrossDailyA = [{ date: '2027-01-10', key: 'events/Travel', amount: 400 }, { date: '2027-02-05', key: 'events/Travel', amount: -300 }];
  const AimpCrossA = runBudget(feb4600, { today: '2027-02-10', events: impCrossEvsA, periods: [jan5000, feb4600, mar], daily: impCrossDailyA, balance: 4900 });
  assert.ok(!AimpCrossA.reserves.some(r => r.id === 'travel'), 'Jan Travel without payback does not steal Mar Portland implicit match payback');
  assert.strictEqual(AimpCrossA.reserves.find(r => r.id === 'portland').total, -300, 'Mar Portland receives its early Feb 5 implicit match payback');
  assert.strictEqual(fcEnd({ today: '2027-02-10', events: impCrossEvsA, daily: impCrossDailyA, balance: 4900, periods: [jan5000, feb4600, mar], until: '2027-04-01' }), 4300, 'implicit match payback vs Jan Travel forecast ends at $4300 without phantom cash');
  assert.strictEqual(B.planSpending(trJanNoPb, { events: impCrossEvsA, daily: impCrossDailyA, path: {} }).spent, 400, 'planSpending(Jan Travel) keeps $400');
  assert.strictEqual(B.planSpending(ptMarImp, { events: impCrossEvsA, daily: impCrossDailyA, path: {} }).spent, -300, 'planSpending(Mar Portland) reflects early -$300 payback');
  assert.strictEqual(B.expenseForRow({ id: 'ic1', date: '2027-02-05', key: 'events/Travel', amount: -300 }, [trJanNoPb, ptMarImp], impCrossEvsA, {}), null, 'expenseForRow does not tag Mar Portland early payback as Jan Travel');

  const ptJanImp = makeTrip({ id: 'portland', name: 'Portland', start: '2027-01-10', end: '2027-01-12', match: ['events/Travel'], items: [{ id: 'h', name: 'Hotel', guess: 600, paid: { amount: 600, date: '2027-01-10', by: 'you' }, payback: { from: 'Sam', amount: 300, by: '2027-02-15' }, options: [] }], unplanned: { amount: 0 } });
  const impCrossEvsB = [Ex.toEvent(ptJanImp, null), Ex.toEvent(trMarNoPb, null)];
  const impCrossDailyB = [{ date: '2027-01-10', key: 'events/Travel', amount: 600 }, { date: '2027-02-05', key: 'events/Travel', amount: -300 }];
  const AimpCrossB = runBudget(feb4400, { today: '2027-02-10', events: impCrossEvsB, periods: [jan5000, feb4400, mar], daily: impCrossDailyB, balance: 4700 });
  assert.ok(!AimpCrossB.reserves.some(r => r.id === 'travel'), 'Mar Travel without payback does not steal Jan Portland implicit match payback');
  assert.strictEqual(AimpCrossB.reserves.find(r => r.id === 'portland').total, -300, 'Jan Portland settles Feb 5 implicit match payback');
  assert.strictEqual(B.planSpending(ptJanImp, { events: impCrossEvsB, daily: impCrossDailyB, path: {} }).spent, 300, 'planSpending(Jan Portland) nets to $300');
  assert.strictEqual(B.planSpending(trMarNoPb, { events: impCrossEvsB, daily: impCrossDailyB, path: {} }).spent, 0, 'planSpending(Mar Travel) stays $0');
  assert.strictEqual(B.expenseForRow({ id: 'ic2', date: '2027-02-05', key: 'events/Travel', amount: -300 }, [ptJanImp, trMarNoPb], impCrossEvsB, {}), null, 'expenseForRow does not tag Jan Portland Feb 5 payback as Mar Travel');

  const mtMarExp = makeTrip({ id: 'montreal', name: 'Montreal', start: '2027-03-10', end: '2027-03-12', match: [], items: [{ id: 'h', name: 'Hotel', guess: 600, paid: { amount: 600, date: '2027-03-10', by: 'you', key: 'events/Travel' }, payback: { from: 'Alex', amount: 300, by: '2027-03-20' }, options: [] }], unplanned: { amount: 0 } });
  const compCrossEvs = [Ex.toEvent(ptJanImp, null), Ex.toEvent(mtMarExp, null)];
  assert.strictEqual(B.planSpending(ptJanImp, { events: compCrossEvs, daily: impCrossDailyB, path: {} }).spent, 300, 'closer Jan Portland implicit match payback credits Jan Portland');
  assert.strictEqual(B.planSpending(mtMarExp, { events: compCrossEvs, daily: impCrossDailyB, path: {} }).spent, 0, 'farther Mar Montreal explicit payback.into does not double-count Feb 5 credit in planSpending');

  const ptFebSame = makeTrip({ id: 'portland', name: 'Portland', start: '2027-02-01', end: '2027-02-10', match: ['events/Travel'], items: [{ id: 'h', name: 'Hotel', guess: 600, paid: { amount: 600, date: '2027-02-05', by: 'you' }, payback: { from: 'Sam', amount: 300, by: '2027-02-20' }, options: [] }], unplanned: { amount: 0 } });
  const trFebSame = makeTrip({ id: 'travel', name: 'Travel', start: '2027-02-18', end: '2027-02-20', match: [], items: [{ id: 'h', name: 'Hotel', guess: 400, paid: { amount: 400, date: '2027-02-18', by: 'you', key: 'events/Travel' }, options: [] }], unplanned: { amount: 0 } });
  const sameImpEvs = [Ex.toEvent(ptFebSame, null), Ex.toEvent(trFebSame, null)];
  const sameImpDaily = [{ date: '2027-02-05', key: 'events/Travel', amount: 600 }, { date: '2027-02-15', key: 'events/Travel', amount: -300 }, { date: '2027-02-18', key: 'events/Travel', amount: 400 }];
  const AsameImp = runBudget(feb5000, { today: '2027-02-28', events: sameImpEvs, periods: [feb5000, mar], daily: sameImpDaily, balance: 4300 });
  const rPtSame = AsameImp.reserves.find(r => r.id === 'portland'), rTrSame = AsameImp.reserves.find(r => r.id === 'travel');
  assert.deepStrictEqual([rPtSame.spent, rPtSame.paidBack, rPtSame.owed, rPtSame.left], [300, 300, 0, 0], 'same-period outside-window match payback settles Portland instead of being stolen by Travel');
  assert.deepStrictEqual([rTrSame.spent, rTrSame.left, rTrSame.over], [400, 0, false], 'same-period Travel keeps $400 without receiving offsetting +$300 from movePurchases');
  assert.strictEqual(AsameImp.lines.find(l => l.key === 'oneTime').spent, 0, 'oneTime cancels moved -$300 cleanly via fromLine');
  assert.strictEqual(AsameImp.endCash, 4300, 'same-period match payback vs Travel endCash stays $4300 with zero phantom cash');
  assert.strictEqual(fcEnd({ today: '2027-02-28', events: sameImpEvs, daily: sameImpDaily, balance: 4300, periods: [feb5000, mar], until: '2027-04-01' }), 4300, 'same-period match payback vs Travel forecast stays $4300');
  assert.strictEqual(B.planSpending(ptFebSame, { events: sameImpEvs, daily: sameImpDaily, path: {} }).spent, 300, 'planSpending(Feb Portland) nets to $300');
  assert.strictEqual(B.planSpending(trFebSame, { events: sameImpEvs, daily: sameImpDaily, path: {} }).spent, 400, 'planSpending(Feb Travel) stays $400');
  assert.strictEqual(B.expenseForRow({ id: 'si1', date: '2027-02-15', key: 'events/Travel', amount: -300 }, [ptFebSame, trFebSame], sameImpEvs, {}), null, 'expenseForRow does not tag Feb Portland payback as Feb Travel');

  const t1MarPort = makeTrip({ id: 't1', name: 'Portland', start: '2027-03-15', end: '2027-03-17', match: [], items: [{ id: 'h', name: 'Hotel', guess: 1000, payDate: '2027-03-15', options: [] }], unplanned: { amount: 0 } });
  const p2FebDesk = { id: 'p2', name: 'Desk', kind: 'project', start: '2027-02-10', end: '2027-02-15', match: [], items: [{ id: 'd', name: 'Desk', guess: 300, paid: { amount: 300, date: '2027-02-15', by: 'you', key: 'events/Portland' }, payback: { from: 'Sam', amount: 100, by: '2027-02-20' }, options: [] }] };
  const partCrossDaily = [{ date: '2027-01-22', key: 'events/Portland', amount: 300 }, { date: '2027-01-25', key: 'events/Portland', amount: -100 }];
  const partCrossEvs1 = [Ex.toEvent(t1MarPort, null), Ex.toEvent(p2FebDesk, null)];
  const ApartCross1 = runBudget(jan5000, { today: '2027-01-25', events: partCrossEvs1, periods: [jan5000, feb5000, mar], daily: partCrossDaily, balance: 4800 });
  const rT1Jan1 = ApartCross1.reserves.find(r => r.id === 't1');
  assert.deepStrictEqual([rT1Jan1.total, rT1Jan1.spent, rT1Jan1.left], [300, 300, 0], 'early Mar trip part yields Jan -$100 to Feb project payback.into with zero phantom left');
  assert.strictEqual(ApartCross1.lines.find(l => l.key === 'oneTime').spent, -100, 'Jan -$100 stays in oneTime instead of draining Mar trip part');
  assert.strictEqual(fcEnd({ today: '2027-01-31', events: partCrossEvs1, daily: partCrossDaily, balance: 4800, periods: [jan5000, feb5000, mar], until: '2027-04-01' }), 3900, 'early Mar trip part + Feb project payback forecast has zero double-count (4800 - 200 - 700 = 3900)');

  const t2FebPb = makeTrip({ id: 't2', name: 'Ski', start: '2027-02-01', end: '2027-02-10', match: ['events/Portland'], items: [{ id: 's', name: 'Pass', guess: 200, payDate: '2027-02-05', payback: { from: 'Sam', amount: 60, by: '2027-02-15' }, options: [] }], unplanned: { amount: 0 } });
  const partCrossEvs2 = [Ex.toEvent(t1MarPort, null), Ex.toEvent(t2FebPb, null)];
  const ApartCross2 = runBudget(jan5000, { today: '2027-01-25', events: partCrossEvs2, periods: [jan5000, feb5000, mar], daily: partCrossDaily, balance: 4800 });
  assert.deepStrictEqual([ApartCross2.reserves.find(r => r.id === 't1').spent, ApartCross2.reserves.find(r => r.id === 't1').left], [300, 0], 'early Mar trip part does not swallow -$40 overflow from Feb trip partial payback');
  assert.deepStrictEqual([ApartCross2.reserves.find(r => r.id === 't2').total, ApartCross2.reserves.find(r => r.id === 't2').spent, ApartCross2.reserves.find(r => r.id === 't2').left], [-60, -60, 0], 'Feb trip early part takes only its $60 payback');
  assert.strictEqual(ApartCross2.lines.find(l => l.key === 'oneTime').spent, -40, 'unconsumed -$40 overflow remains in oneTime');
  assert.strictEqual(fcEnd({ today: '2027-01-31', events: partCrossEvs2, daily: partCrossDaily, balance: 4800, periods: [jan5000, feb5000, mar], until: '2027-04-01' }), 3900, 'early Mar trip + Feb trip partial payback forecast deducts $200 + $700 once (4800 - 900 = 3900)');

  const t1FebTrv = makeTrip({ id: 't1', name: 'Travel', start: '2027-02-15', end: '2027-02-17', match: [], items: [{ id: 'h', name: 'Hotel', guess: 1000, payDate: '2027-02-15', options: [] }], unplanned: { amount: 0 } });
  const t2FebSki = makeTrip({ id: 't2', name: 'Ski', start: '2027-02-01', end: '2027-02-03', match: ['events/Travel'], items: [{ id: 's', name: 'Pass', guess: 200, payDate: '2027-02-02', payback: { from: 'Sam', amount: 60, by: '2027-02-10' }, options: [] }], unplanned: { amount: 0 } });
  const sameDayEvs = [Ex.toEvent(t1FebTrv, null), Ex.toEvent(t2FebSki, null)];
  const sameDayTx = [
    { id: 'sd1', date: '2027-02-05', key: 'events/Travel', amount: 200, name: 'HOTEL', account: 'chk', pending: false },
    { id: 'sd2', date: '2027-02-05', key: 'events/Travel', amount: -60, name: 'SAM', account: 'chk', pending: false },
  ];
  const sameDayDaily = [{ date: '2027-02-05', key: 'events/Travel', amount: 140 }];
  const AsameDay = runBudget(feb5000, { today: '2027-02-05', events: sameDayEvs, periods: [feb5000], daily: sameDayDaily, transactions: sameDayTx, balance: 4860 });
  assert.strictEqual(AsameDay.lines.find(l => l.key === 'oneTime').spent, 0, 'same-day +$200/-$60 mixed sign creates zero phantom oneTime spend');
  assert.deepStrictEqual([AsameDay.reserves.find(r => r.id === 't1').spent, AsameDay.reserves.find(r => r.id === 't1').left], [200, 800], 'same-day +$200 stays intact on Travel reserve');
  assert.deepStrictEqual([AsameDay.reserves.find(r => r.id === 't2').spent, AsameDay.reserves.find(r => r.id === 't2').owed], [-60, 0], 'same-day -$60 settles Ski payback');
  assert.strictEqual(B.planSpending(t1FebTrv, { events: sameDayEvs, daily: sameDayDaily, transactions: sameDayTx, path: {} }).spent, 200, 'planSpending(Travel) counts $200 on mixed-sign day');
  assert.strictEqual(B.planSpending(t2FebSki, { events: sameDayEvs, daily: sameDayDaily, transactions: sameDayTx, path: {} }).spent, -60, 'planSpending(Ski) counts -$60 on mixed-sign day');
  const tvSameDay = OV.todayView(AsameDay, '2027-02-05'), spSameDay = OV.todaySpending(AsameDay, sameDayTx, '2027-02-05');
  assert.strictEqual(OV.todayCard(tvSameDay, spSameDay).loose, 0, 'same-day mixed-sign payback creates zero phantom loose on Today card');

  const t1MarTrv = makeTrip({ id: 't1', name: 'Travel', start: '2027-03-15', end: '2027-03-17', match: [], items: [{ id: 'h', name: 'Hotel', guess: 1000, payDate: '2027-03-15', options: [] }], unplanned: { amount: 0 } });
  const crossDayEvs = [Ex.toEvent(t1MarTrv, null), Ex.toEvent(t2FebSki, null)];
  const crossDayTx = [
    { id: 'cd1', date: '2027-01-22', key: 'events/Travel', amount: 200, name: 'HOTEL', account: 'chk', pending: false },
    { id: 'cd2', date: '2027-01-22', key: 'events/Travel', amount: -60, name: 'SAM', account: 'chk', pending: false },
  ];
  const crossDayDaily = [{ date: '2027-01-22', key: 'events/Travel', amount: 140 }];
  const AcrossDayJan = runBudget(jan5000, { today: '2027-01-25', events: crossDayEvs, periods: [jan5000, feb5000, mar], daily: crossDayDaily, transactions: crossDayTx, balance: 4860 });
  const AcrossDayMar = runBudget(mar, { today: '2027-01-25', events: crossDayEvs, periods: [jan5000, feb5000, mar], daily: crossDayDaily, transactions: crossDayTx, balance: 4860 });
  assert.deepStrictEqual([AcrossDayJan.reserves.find(r => r.id === 't1').total, AcrossDayJan.reserves.find(r => r.id === 't1').spent, AcrossDayJan.reserves.find(r => r.id === 't1').left], [200, 200, 0], 'cross-period Jan Travel part gets full $200 without -$60 net distortion');
  assert.deepStrictEqual([AcrossDayMar.reserves.find(r => r.id === 't1').spentBefore, AcrossDayMar.reserves.find(r => r.id === 't1').reserved], [200, 800], 'Mar Travel spentBefore is $200 and reserved is $800');
  assert.deepStrictEqual([AcrossDayJan.reserves.find(r => r.id === 't2').total, AcrossDayJan.reserves.find(r => r.id === 't2').spent, AcrossDayJan.reserves.find(r => r.id === 't2').left], [-60, -60, 0], 'cross-period Jan Ski part settles -$60 payback');
  assert.strictEqual(AcrossDayJan.lines.find(l => l.key === 'oneTime').spent, 0, 'cross-period mixed-sign day leaves zero phantom oneTime spend');
});
