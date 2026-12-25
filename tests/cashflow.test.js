const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const CF = require(path.join(__dirname, '..', 'core', 'cashflow.js'));
const B = require(path.join(__dirname, '..', 'core', 'budget.js'));

const accounts = [
  { id: 'checking', bucket: 'cash', name: 'Checking' },
  { id: 'gold', bucket: 'card', name: 'Amex Gold', bank: { institution: 'American Express' }, statement: { closes: 18, due: { daysAfter: 26 } } },
  { id: 'citi', bucket: 'card', name: 'Citi Double Cash', bank: { institution: 'Citi' }, statement: { closes: 12, due: { dayOfNextMonth: 8 } } },
];
const balances = [
  { date: '2025-12-01', account: 'checking', balance: 3000 }, { date: '2025-12-01', account: 'gold', balance: -400 }, { date: '2025-12-01', account: 'citi', balance: 0 },
];
const statements = [{ account: 'gold', name: 'Amex Gold', closedOn: '2025-11-18', dueOn: '2025-12-14', balance: 250, paid: 0, left: 250, owedNow: 400, postedSince: 150 }];
const transactions = [
  { date: '2025-11-10', account: 'gold', key: 'restaurants', amount: 90 }, { date: '2025-11-11', account: 'citi', key: 'groceries', amount: 10 },
  { date: '2025-11-12', account: 'citi', key: 'events/Travel', amount: 900 }, { date: '2025-11-13', account: 'checking', key: 'rent', amount: 1200 },
];
const spend = {};
for (let d = '2025-12-01'; d < '2026-04-01'; d = B.addDays(d, 1)) spend[d] = 10;
const forecast = {
  until: '2026-04-01', spend, months: [],
  items: [
    { date: '2026-01-08', kind: 'reserve', id: 'course', label: 'Course', amount: -4000 },
    { date: '2026-01-10', kind: 'incoming', id: 'gift:payback', label: 'Sam: Concert', amount: 500 },
    { date: '2026-02-28', kind: 'incoming', id: 'pay-2026-02', label: 'Acme pay, Feb', amount: 2000 },
    { date: '2026-03-01', kind: 'reserve', id: 'lease#1', label: 'Lease (1 of 3)', amount: -600 },
    { date: '2026-03-01', kind: 'incoming', id: 'tr', label: '2025 refund', amount: 3000 },
  ],
};
const events = [
  { id: 'course', label: 'Course', amount: -4000 }, { id: 'lease', label: 'Lease', amount: -1800, months: 3 },
  { id: 'tr', label: '2025 refund', amount: 3000, source: 'taxes/2025' }, { id: 'tnj', label: '2025 NJ tax', amount: -900, source: 'taxes/2025' },
];
const periods = [
  { id: 'feb', incoming: [{ id: 'pay-2026-02', label: 'Acme pay, Feb', date: '2026-02-28', amount: 2000, checks: [{ date: '2026-02-28', regular: 2000, signOn: 0, oneTime: 0 }] }] },
  { id: 'mar', incoming: [{ id: 'pay-2026-03', label: 'Acme pay, Mar 15 and Mar 31', date: '2026-03-31', amount: 20000,
    checks: [{ date: '2026-03-15', regular: 4000, signOn: 12000, signOnGross: 15000, perkOneTime: 500, oneTime: 0 }, { date: '2026-03-31', regular: 4000, signOn: 0, oneTime: 0 }] }] },
];
const ctx = settings => ({ today: '2025-12-01', until: '2026-04-01', forecast, accounts, balances, statements, transactions, periods, events, settings: settings || {},
  brokerage: { value: 2000 }, assumptions: { investReturn: 5, cashApy: 3 }, taxOnGain: (y, g) => (y === 2025 ? 0.05 : 0.2) * g.lt + 0.3 * g.st });
const on = (R, d) => R.days.find(x => x.date === d);

test('a card charge leaves the bank only when its statement is due; spending splits the way you’ve paid lately', () => {
  const R = CF.run(ctx());
  assert.deepStrictEqual([R.share.gold, R.share.citi, R.share.bank].map(v => Math.round(v * 100)), [90, 10, 0], 'the flight and the rent are left out of the split');
  assert.strictEqual(R.fallback, 'gold', 'big expenses go on the card most spending does');
  assert.strictEqual(on(R, '2025-12-13').bank, 3000, 'nothing leaves checking before a statement is due');
  assert.strictEqual(on(R, '2025-12-14').bank, 2750, 'the unpaid Nov 18 statement, $250, on its due date');
  const dust = CF.run(Object.assign(ctx(), { statements: statements.concat([{ account: 'citi', name: 'Citi Double Cash', closedOn: '2025-11-12', dueOn: '2025-12-08', balance: 300.5, paid: 100, left: 0.5, owedNow: 500, postedSince: 299.5 }]) }));
  assert.ok(!dust.statements.some(s => s.card === 'citi' && s.closedOn === '2025-11-12'), 'dust under $1 follows Overview.statementsDue');
  const jan = R.statements.find(s => s.card === 'gold' && s.closedOn === '2026-01-18');
  assert.strictEqual(jan.dueOn, '2026-02-13', 'closes the 18th, due 26 days later');
  assert.deepStrictEqual(jan.items.map(i => [i.label, i.amount]), [['Course', 4000]]);
  assert.strictEqual(jan.everyday, 279, '31 days of $9 on Gold');
  assert.strictEqual(R.statements.find(s => s.card === 'citi' && s.closedOn === '2026-01-12').dueOn, '2026-02-08', 'due the 8th of the next month');
  assert.strictEqual(on(R, '2026-01-10').bank - on(R, '2026-01-09').bank, 500, 'a payback lands in checking');
  assert.strictEqual(on(R, '2026-03-01').bank - on(R, '2026-02-28').bank, -600, 'rent-like installments come out of checking');
});

test('each paycheck on its own day, the sign-on withheld at flat bonus rates; the low point and what it takes', () => {
  const R = CF.run(ctx()), checks = R.checks;
  assert.deepStrictEqual(checks.map(c => c.date), ['2026-02-27', '2026-03-13', '2026-03-31'], 'Feb 28, 2026 is a Saturday and Mar 15 a Sunday: each is paid the Friday before');
  assert.strictEqual(checks[1].signOn, Math.round((15000 * (1 - 0.22 - 0.062 - 0.0145 - 0.117) + 500) * 100) / 100, 'the gross at 22% + 7.65% + NY 11.70%, plus the untaxed reimbursement');
  const s = R.sum;
  assert.strictEqual(s.need.from, '2026-02-13', 'the Jan 18 statement is what takes it under the cushion');
  assert.strictEqual(s.need.cause.statement.name, 'Amex Gold');
  assert.strictEqual(s.need.back, '2026-03-13', 'back above the cushion with the sign-on check');
  assert.strictEqual(s.need.amount, Math.round((500 - s.low.bank) * 100) / 100, 'enough to stay at the $500 cushion at the low');
  assert.strictEqual(s.need.ask % 100, 0, 'rounded up to $100');
  assert.strictEqual(R.tax.due.amount, -900, 'what every return together still owes');
  assert.ok(!R.tax.counted && R.tax.dueOn === '2026-04-15', 'the refund isn’t counted until you say so; NJ is paid on its due date');
});

test('paths compared: family at $0, the brokerage taxed lot by lot in the year it’s sold, loans and Pay Over Time at their rates', () => {
  const brokerage = { checked: '2025-12-01', valueThen: 2000, lots: [{ longFrom: null, value: 1500, cost: 1000 }, { longFrom: '2025-12-29', value: 500, cost: 400 }] };
  const plan = { settings: { brokerage }, paths: {
    family: { name: 'Family', bridge: { source: 'family' } },
    early: { name: 'Sell Dec 8', bridge: { source: 'brokerage', sellOn: '2025-12-08', rest: 'family' } },
    late: { name: 'Sell Dec 30', bridge: { source: 'brokerage', sellOn: '2025-12-30', rest: 'family' } },
    feb: { name: 'Sell when needed', bridge: { source: 'brokerage', rest: 'family' } },
    loan: { name: 'Amex loan', bridge: { source: 'loan' } },
    citi: { name: 'Course on Citi, loan', cards: { course: 'citi' }, bridge: { source: 'loan' } },
    pot: { name: 'Pay Over Time', bridge: { source: 'payOverTime' } },
  } };
  const C = CF.compare(ctx(), plan), P = C.paths;
  assert.strictEqual(C.best.key, 'family');
  assert.deepStrictEqual([P.early.sale.lt, P.early.sale.st], [500, 100], 'before Dec 29 the newer lot is short-term');
  assert.deepStrictEqual([P.late.sale.lt, P.late.sale.st], [600, 0], 'from Dec 29 it’s long-term');
  assert.strictEqual(P.late.tax, 30, 'sold in 2025: this year’s rate (5% in the stub)');
  assert.strictEqual(P.early.tax, 55, '5% on the long-term part, 30% on the short-term part');
  assert.strictEqual(P.feb.sale.year, 2026);
  assert.strictEqual(P.feb.tax, 120, '2026’s rate (20% in the stub)');
  assert.ok(P.late.drag > P.feb.drag, 'sold in December, it sits out of the market longer');
  assert.ok(P.loan.blocked, 'the shortfall is the Gold statement, which an Amex loan can’t pay');
  assert.strictEqual(C.order[C.order.length - 1], 'loan');
  assert.strictEqual(P.citi.need.cause.statement.name, 'Citi Double Cash', 'with the course on Citi, Citi’s bill runs short first');
  assert.ok(!P.citi.blocked && P.citi.interest > 0);
  assert.strictEqual(P.family.credit.level, 'none');
  assert.strictEqual(P.feb.credit.level, 'none');
  assert.strictEqual(P.loan.credit.short, 'Inquiry + new loan');
  const lim = CF.compare(Object.assign(ctx(), { limits: { citi: 5000 } }), plan).paths.citi.credit;
  assert.strictEqual(lim.level, 'more', 'the $4,000 course on a $5,000 limit reports most of it used');
  assert.ok(lim.util.used > 0.8 && lim.util.on === '2026-01-12');
  assert.ok(!P.pot.blocked && P.pot.bridge.parts[0].who === 'payOverTime');
  assert.strictEqual(P.pot.bridge.parts[0].apr, CF.FACTS.payOverTime.aprHigh, 'no rate given: the top of Amex’s range');
  const offer = CF.compare(ctx(), Object.assign({}, plan, { settings: Object.assign({}, plan.settings, { loan: { offerMax: 12 } }) })).paths.citi.bridge.parts[0];
  assert.deepStrictEqual([offer.apr, offer.aprFrom], [12, 'offer'], 'before you apply: your pre-approved maximum, which the rate won’t exceed');
  assert.ok(CF.compare(ctx(), Object.assign({}, plan, { settings: Object.assign({}, plan.settings, { payOverTime: { active: false } }) })).paths.pot.blocked, 'Pay Over Time switched off');
  const capped = CF.compare(ctx(), Object.assign({}, plan, { settings: Object.assign({}, plan.settings, { payOverTime: { limit: 500 } }) })).paths.pot;
  assert.strictEqual(capped.bridge.parts[0].amount, 500, 'no more than the Pay Over Time limit');
  assert.ok(capped.short > 0, 'and the rest is still short');
  assert.ok(P.pot.interest > 0 && P.pot.bridge.parts[0].amount <= P.pot.need.cause.statement.amount, 'interest, on no more than the statement');
  const L = P.loan.bridge.parts[0];
  assert.strictEqual(L.amount, Math.max(P.loan.need.ask, 3500), 'at least the $3,500 minimum');
  const withApr = CF.compare(ctx(), Object.assign({}, plan, { settings: Object.assign({}, plan.settings, { loan: { apr: 10 } }) })).paths.citi.bridge.parts[0];
  assert.strictEqual(withApr.interest, Math.round(withApr.amount * 0.10 * (B.dnum(withApr.back) - B.dnum(withApr.on)) / 365 * 100) / 100, 'your offer’s APR, day by day');
  const down = CF.compare(ctx(), Object.assign({}, plan, { settings: Object.assign({}, plan.settings, { brokerage: Object.assign({}, brokerage, { move: -10 }) }) })).paths.late;
  assert.deepStrictEqual([down.sale.value, down.sale.lt], [1800, 400], 'a 10% drop spreads over every lot');
  const live = Object.assign(ctx(), { brokerage: { value: 2000, lots: brokerage.lots } });
  const LP = CF.compare(live, Object.assign({}, plan, { settings: { brokerage: { lots: [{ longFrom: null, value: 2000, cost: 0 }], valueThen: 9999 } } })).paths;
  assert.deepStrictEqual([LP.early.sale.lt, LP.early.sale.st, LP.late.sale.lt], [500, 100, 600], 'the live lots, not the typed ones');
  const liveDown = CF.compare(live, { settings: { brokerage: { move: -10 } }, paths: plan.paths }).paths.late;
  assert.deepStrictEqual([liveDown.sale.value, liveDown.sale.lt], [1800, 400], 'a what-if move spreads over live lots too');
  const off = CF.compare(ctx(), Object.assign({}, plan, { paths: Object.assign({}, plan.paths, { family: Object.assign({}, plan.paths.family, { archived: '2025-11-20' }) }) }));
  assert.strictEqual(off.paths.family.archived, '2025-11-20');
  assert.strictEqual(off.paths.family.cost, 0, 'still costed');
  assert.notStrictEqual(off.best.key, 'family', 'the cheapest one you haven’t set aside');
  assert.strictEqual(P.family.archived, null);
});

test('a cash-flow simulation’s file: paths need names and known sources', () => {
  assert.deepStrictEqual(CF.check({ title: 'X', type: 'cashflow', plan: { paths: { family: { name: 'Family', bridge: { source: 'family' } } } } }), []);
  const errs = CF.check({ title: '', plan: { paths: { Bad: { bridge: { source: 'magic', rest: 'x' } } } } });
  assert.strictEqual(errs.length, 5);
  assert.strictEqual(CF.check({ title: 'X', plan: { paths: { family: { name: 'Family', archived: 'soon' } } } }).length, 1, 'archived is a day');
});

test('a bridge runs through the same days: covered, or short when the numbers move', () => {
  const R = CF.run(ctx({ bridge: { source: 'family' } }));
  assert.ok(R.after && !R.after.sum.short, 'sized from the shortfall, it keeps you at the cushion');
  assert.deepStrictEqual(R.bridge.parts.map(p => [p.who, p.amount, p.on, p.back]), [['family', R.sum.need.ask, '2026-02-12', '2026-03-13']]);
  const fixed = CF.run(ctx({ bridge: { source: 'family', amount: 1000 } }));
  assert.ok(fixed.after.sum.short, 'a fixed amount that no longer covers it shows as short');
  const sell = CF.run(Object.assign(ctx({ bridge: { source: 'brokerage', rest: 'loan' } }), { brokerage: { value: 500 } }));
  assert.deepStrictEqual(sell.bridge.parts.map(p => p.who), ['brokerage', 'loan']);
  assert.ok(sell.bridge.parts[1].amount >= 3500, 'the rest borrowed is at least the loan minimum');
});

test('a late first paycheck comes with the second; the refund counts from the day you file', () => {
  const late = CF.run(ctx({ firstPay: 'late' }));
  assert.deepStrictEqual(late.checks.map(c => [c.date, c.amount]).slice(0, 1), [['2026-03-13', late.checks[0].regular + late.checks[0].signOn]]);
  assert.strictEqual(late.checks[0].regular, 6000, 'both periods’ regular pay on the second payday');
  const filed = CF.run(ctx({ taxes: { fileOn: '2026-02-03', countRefund: true, payOn: '2026-02-03' } }));
  assert.strictEqual(filed.tax.refundOn, '2026-02-24', '3 weeks after filing');
  assert.strictEqual(on(filed, '2026-02-24').bank - on(filed, '2026-02-23').bank, 3000, 'the refund lands');
  assert.strictEqual(on(filed, '2026-02-03').bank - on(filed, '2026-02-02').bank, -900, 'NJ paid the day you file');
  const notCounted = CF.run(ctx({ taxes: { fileOn: '2026-02-03' } }));
  assert.ok(!notCounted.tax.counted);
});

test('the cushion you set is what the shortfall keeps you at', () => {
  const R = CF.run(ctx({ cushion: '250' }));
  assert.strictEqual(R.sum.need.amount, Math.round((250 - R.sum.low.bank) * 100) / 100);
});

test('each paycheck from the plan’s months reaches the bank on its day, the sign-on net of flat bonus withholding', () => {
  const periods = B.monthlyPeriods({ from: '2026-02-17', until: '2026-03-31', key: 'a', decision: 'd', payLabel: 'Acme pay', matchName: 'acme', payStart: '2026-02-17', profileOf: () => ({}), kindOf: () => 'home',
    payParts: ym => (ym === '2026-03' ? { regular: 8000, signOn: 11000, signOnGross: 15000, perkOneTime: 0, back: 240, backs: [{ label: 'Phone', amount: 240 }] } : { regular: 2000 }) });
  const R = CF.run(Object.assign(ctx(), { periods }));
  const signOn = Math.round(15000 * (1 - 0.22 - 0.062 - 0.0145 - 0.117) * 100) / 100;
  assert.deepStrictEqual(R.checks.map(c => [c.date, c.regular, c.signOn, c.back, c.amount, c.planned]),
    [['2026-02-27', 2000, 0, 0, 2000, 2000], ['2026-03-13', 4000, signOn, 240, 4000 + signOn + 240, 15240], ['2026-03-31', 4000, 0, 0, 4000, 4000]]);
  for (const c of R.checks) assert.strictEqual(Math.round((on(R, c.date).bank - on(R, B.addDays(c.date, -1)).bank) * 100) / 100, c.amount, `the bank on ${c.date}`);
});

test('a sign-on is withheld for the state the job is in: New York’s rate, the one you typed, or none', () => {
  const paid = workState => {
    const periods = B.monthlyPeriods({ from: '2026-02-17', until: '2026-03-31', key: 'a', decision: 'd', payLabel: 'Acme pay', matchName: 'acme', payStart: '2026-02-17', profileOf: () => ({}), kindOf: () => 'home',
      payParts: ym => (ym === '2026-03' ? { regular: 8000, signOn: 10000, signOnGross: 15000, workState } : { regular: 2000 }) });
    return CF.run(Object.assign(ctx(), { periods })).checks.find(c => c.signOn).signOn;
  };
  const net = rate => Math.round(15000 * (1 - 0.22 - 0.062 - 0.0145 - rate) * 100) / 100;
  assert.deepStrictEqual(['NY', 'TX', 'WA', 'own:4.4', undefined].map(paid), [net(0.117), net(0), net(0), net(0.044), net(0.117)]);
});
