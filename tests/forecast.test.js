const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const F = require(path.join(__dirname, '..', 'core', 'forecast.js'));
const D = require(path.join(__dirname, '..', 'core', 'decision.js'));
const Ev = require(path.join(__dirname, '..', 'core', 'events.js'));

const accounts = [
  { id: 'checking', bucket: 'cash' }, { id: 'hysa', bucket: 'cash' }, { id: 'card', bucket: 'card' },
  { id: 'roth', bucket: 'roth' }, { id: 'brk', bucket: 'brokerage' }, { id: 'old', bucket: 'k401', active: false },
];
const balances = [
  { date: '2026-12-10', account: 'checking', balance: 1000 }, { date: '2026-12-10', account: 'hysa', balance: 5000 },
  { date: '2026-12-10', account: 'card', balance: -400 }, { date: '2026-12-10', account: 'roth', balance: 3000 },
  { date: '2026-12-10', account: 'brk', balance: 2000 }, { date: '2026-12-10', account: 'old', balance: 999 },
];
const events = [
  { id: 'trip', label: 'Trip', date: '2026-12-20', amount: -500, applies: 'all' },
  { id: 'course', label: 'Course', date: '2027-01', amount: -1000, applies: 'all' },
  { id: 'desk', label: 'Desk', date: '2027-02-05', amount: -300, applies: { job: ['a'] } },
  { id: 'gift', label: 'Gift', date: '2027-02-10', amount: 200, applies: 'all' },
  { id: 'late', label: 'After the branch', date: '2027-03', amount: -9999, applies: 'all' },
];
const periods = [
  { id: 'dec', label: 'December', start: '2026-12-01', end: '2026-12-31', cashGoal: 3000,
    opening: { asOf: '2026-12-01', accounts: { checking: 1100, hysa: 5000, card: -300 } },
    plans: [{ at: '2026-12-01', budgets: { restaurants: 620 } }] },
  { id: 'jan', label: 'January', start: '2027-01-01', end: '2027-01-31', cashGoal: null,
    plans: [{ at: '2027-01-01', budgets: { restaurants: 310 } }] },
];
const rows = [{ date: '2026-12-03', key: 'restaurants', amount: 100 }, { date: '2026-12-10', key: 'restaurants', amount: 100 }];
const ctx = {
  today: '2026-12-10', periods, rows, balances, accounts, events, path: { job: 'a' },
  categories: [['restaurants', 'Restaurants']], coverage: { transactionsThrough: '2026-12-10' },
};

test('the forecast spends what each period’s plan has left, and each event once, on its date', () => {
  const R = F.run(ctx, { until: '2027-02-15', assumptions: {}, gapMonthly: 300 });
  assert.deepStrictEqual(R.start, { cash: 5600, roth: 3000, brokerage: 2000, k401: 0, loan: 0, nw: 10600 }, 'closed accounts are left out');
  const dec31 = F.on(R, '2026-12-31');
  assert.strictEqual(dec31.cash, 5600 - 420 - 500);
  const feb14 = R.at;
  assert.strictEqual(Math.round(feb14.cash * 100) / 100, Math.round((5600 - 420 - 500 - 310 - 1000 - 300 * 12 / 365 * 14 - 300 + 200) * 100) / 100);
  assert.deepStrictEqual(R.uncovered.map(u => [u.from, u.to, u.days]), [['2027-02-01', '2027-02-14', 14]]);
  assert.ok(!R.items.some(i => i.id === 'late'), 'nothing after the end date');
  const ids = R.items.map(i => i.id);
  assert.strictEqual(new Set(ids).size, ids.length, 'every event counted once');
  const B = F.run(Object.assign({}, ctx, { path: { job: 'b' } }), { until: '2027-02-15', assumptions: {}, gapMonthly: 300 });
  assert.strictEqual(Math.round((B.at.cash - feb14.cash) * 100) / 100, 300);
});

test('interest and investment growth follow the shared assumptions', () => {
  const R = F.run(ctx, { until: '2027-01-01', assumptions: { investReturn: 6, cashApy: 3 } });
  const days = 21;
  assert.ok(Math.abs(R.at.roth - 3000 * Math.pow(1 + 0.06 / 12, 12 / 365 * days)) < 0.01);
  assert.ok(R.at.cash > 5600 - 420 - 500, 'cash earns interest');
  assert.ok(R.at.cash - (5600 - 420 - 500) < 5600 * 0.03 * days / 365 + 0.01);
});

test('a decision starts from the forecast on each option’s start date, and the line is continuous', () => {
  const plan = D.normalize(require(path.join(__dirname, '..', 'api', 'decision-template.json')).plan);
  plan.global.asOf = '2026-12-10';
  const keys = Object.keys(plan.options);
  plan.options[keys[0]].start = '2027-04-12';
  plan.options[keys[1]].start = '2027-03-15';
  const H = F.forDecision(Object.assign({}, ctx, { path: {} }), 'job', keys.map(k => ({ key: k, start: plan.options[k].start })), { assumptions: { investReturn: 5, cashApy: 3 }, gapMonthly: () => 300 });
  plan.handoff = H;
  plan.events = Ev.forDecision(events, 'job', keys);
  for (const k of keys.slice(0, 2)) {
    const h = H[k], sim = D.simulate(plan, k);
    assert.strictEqual(sim.opening.cash, h.opening.cash, `${k}: Dec 31 opening is the forecast’s`);
    assert.strictEqual(sim.rows[0].i, D.ym(2027, 1));
    const hand = sim.rows.find(r => r.handoff);
    assert.strictEqual(hand.label, k === keys[0] ? 'Apr 2027' : 'Mar 2027');
    for (const r of sim.rows.filter(r => r.lead)) {
      const L = h.lead.find(x => D.ymOf(x.ym) === r.i);
      assert.ok(Math.abs(r.nw - L.end.nw) < 0.01, `${k} ${r.label}: a forecast month`);
    }
    const evs = [].concat(...sim.rows.map(r => r.events.map(e => e.label)));
    assert.strictEqual(evs.filter(l => l === 'Course').length, 1);
    assert.ok(!sim.annual[0].events.some(e => e.label === 'Trip'), 'the 2026 trip belongs to the rest of 2026');
    assert.ok(sim.q4.fromPlan && sim.q4.items.some(e => e.label === 'Trip'));
  }
});

test('the forecast charges bills on their due dates, not spread over the period', () => {
  const bills = [{ name: 'Big bill', key: 'restaurants', amount: 300, frequency: 'monthly', date: '2026-12-20' }];
  const R = F.run(Object.assign({}, ctx, { bills }), { until: '2027-01-01', assumptions: {} });
  const d19 = F.on(R, '2026-12-19'), d20 = F.on(R, '2026-12-20');
  assert.strictEqual(Math.round((d19.cash - d20.cash) * 100) / 100, Math.round((300 + 500 + (420 - 300) / 21) * 100) / 100);
  assert.strictEqual(F.on(R, '2026-12-31').cash, 5600 - 420 - 500, 'the same total by the end of the period');
});

test('interest is earned on savings that move with the plan: today’s gap over cash, at the account’s own rate', () => {
  const lastImport = { interestAccounts: [{ account: 'hysa', balance: 5000, monthlyRate: 0.003 }] };
  const R = F.run(Object.assign({}, ctx, { lastImport }), { until: '2027-01-01', assumptions: { cashApy: 0 } });
  assert.strictEqual(R.interest.gap, 5000 - 5600, 'the HYSA sits $600 below cash net of cards here (checking holds the rest)');
  const dec = R.months.find(m => m.ym === '2026-12');
  assert.ok(dec.avgEarning < 5000 && dec.avgEarning > 5000 - 420 - 500 - 1, 'savings fall as the plan spends cash');
  assert.strictEqual(dec.interestPayment, Math.round(dec.avgEarning * 0.003 * 100) / 100);
  assert.ok(R.at.cash > 5600 - 420 - 500, 'and the forecast earns it');
});

test('money moved to an investment leaves cash on its date and lands in that account', () => {
  const planned = periods.concat([{ id: 'feb', label: 'February', start: '2027-02-01', end: '2027-02-28', cashGoal: null, plans: [{ at: '2027-02-01', budgets: {} }],
    reserves: [{ id: 'roth-2027-02', label: 'Roth IRA, Feb', date: '2027-02-10', total: 750, spentBefore: 0, match: [], invest: 'roth' }] }]);
  const R = F.run(Object.assign({}, ctx, { periods: planned }), { until: '2027-02-15', assumptions: {} });
  const before = F.on(R, '2027-02-09'), after = F.on(R, '2027-02-10');
  assert.strictEqual(Math.round((before.cash - after.cash) * 100) / 100, 750 - 200, 'cash drops by the contribution (the $200 gift lands the same day)');
  assert.strictEqual(Math.round((after.roth - before.roth) * 100) / 100, 750, 'and the Roth IRA rises by it');
  assert.strictEqual(Math.round((after.nw - before.nw) * 100) / 100, 200, 'net worth only moves by the gift');
});

test('interest the budget period expects isn’t added on top of the interest the forecast earns day by day', () => {
  const ia = { account: 'hysa', balance: 5000, monthlyRate: 0.003, dailyRate: 0.0001, payDay: 28, lastPayment: { date: '2026-11-28', amount: 15 }, payments: [], cycle: { from: '2026-11-28', through: '2026-12-10', balanceDays: 13 * 5000 } };
  const lastImport = { interestAccounts: [ia] };
  const R = F.run(Object.assign({}, ctx, { lastImport }), { until: '2027-01-01', assumptions: { cashApy: 0 } });
  const without = F.run(Object.assign({}, ctx, { lastImport: { interestAccounts: [Object.assign({}, ia, { payDay: null })] } }), { until: '2027-01-01', assumptions: { cashApy: 0 } });
  assert.ok(!R.items.some(x => /interest/i.test(x.label)), 'no Dec 28 payment among the dated items');
  assert.strictEqual(R.at.cash, without.at.cash);
});
