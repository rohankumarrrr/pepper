const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const B = require(path.join(__dirname, '..', 'core', 'budget.js'));
const { explore } = require('./helpers/explore.js');

const START = '2026-11-01', END = '2026-11-30', TODAY = '2026-11-20';
const USUAL = ['restaurants', 'nightlife', 'groceries'];
const categories = USUAL.concat('subscriptions', 'software').map(k => [k, k]);
const accounts = [{ id: 'checking', name: 'Checking', bucket: 'cash' }];
const BILLS = [{ name: 'Photos', key: 'subscriptions', amount: 9, frequency: 'monthly', date: '2026-11-24' },
  { name: 'Design app', key: 'software', amount: 180, frequency: 'monthly', date: '2026-11-24' }];
const YEARLY = { name: 'Backups', key: 'subscriptions', amount: 264, frequency: 'annually', date: '2027-03-01' };
const DUE = { subscriptions: 9, software: 180 };
const SPENT = [{ date: '2026-11-10', key: 'restaurants', amount: 400 }, { date: '2026-11-12', key: 'nightlife', amount: 100 }];
const CASH = 3000 - 500;
const FIRST = { at: START, budgets: { restaurants: 640, nightlife: 160, groceries: 80, subscriptions: 24, software: 180 } };
const LEFT = { restaurants: 240, nightlife: 60, groceries: 80, subscriptions: 24, software: 180 };
const total = budgets => Object.values(budgets).reduce((a, v) => a + v, 0);
const AS_PLANNED = CASH - total(LEFT);

const WEIGHTS = { restaurants: 640, nightlife: 160, groceries: 80, subscriptions: 31, software: 180 };
const period = (goal, plans, weights = WEIGHTS) => ({ id: 'nov', label: 'November', start: START, end: END, cashGoal: goal, opening: { asOf: START, accounts: { checking: 3000 } }, incoming: [], reserves: [],
  weights, plans });
function press(goal, plans, o = {}) {
  const today = o.today || TODAY, rows = SPENT.concat(o.rows || []);
  const A = B.analyze(period(goal, plans, o.weights), { rows, accounts, categories, today, bills: o.bills || BILLS.concat(YEARLY), coverage: { transactionsThrough: B.addDays(today, -1) },
    balances: [{ date: today, account: 'checking', balance: 3000 - rows.reduce((a, r) => a + r.amount, 0) }] });
  const next = B.replan(A);
  return plans.filter(p => p.at < next.at).concat(next);
}
const last = plans => plans[plans.length - 1].budgets;

test('a goal that leaves only bills, then a lower one, gives the same split as the lower one at once', () => {
  const short = press(2350, [FIRST]);
  assert.deepStrictEqual(USUAL.map(k => last(short)[k]), [undefined, undefined, undefined], '$150 doesn’t cover the $189 of bills');
  assert.deepStrictEqual(last(press(1350, short)), last(press(1350, [FIRST])));
});

test('new money goes by the usual month, less the bills in it, on top of what each category had left', () => {
  assert.deepStrictEqual(last(press(AS_PLANNED - 88, [FIRST])), { restaurants: 240 + 64, nightlife: 60 + 16, groceries: 80 + 8, subscriptions: 24, software: 180 });
});

test('a shortfall comes out of what each category has beyond its bills', () => {
  const now = last(press(AS_PLANNED + 91, [FIRST]));
  assert.deepStrictEqual(now, { restaurants: 184, nightlife: 46, groceries: 61, subscriptions: 20, software: 180 });
});

test('a category over its budget pays its overage back out of new money first', () => {
  const now = last(press(AS_PLANNED - 88, [FIRST], { rows: [{ date: '2026-11-15', key: 'nightlife', amount: 68 }] }));
  assert.deepStrictEqual(now, { restaurants: 304, nightlife: 8, groceries: 88, subscriptions: 24, software: 180 });
});

test('money you gave a category by hand stays there', () => {
  const now = last(press(AS_PLANNED, [Object.assign({}, FIRST, { budgets: Object.assign({}, FIRST.budgets, { groceries: 0, oneTime: 80 }) })]));
  assert.deepStrictEqual([now.oneTime, now.groceries], [80, undefined]);
});

test('a plan that already collapsed onto one line gets its split back at the next re-plan', () => {
  const collapsed = [FIRST, { at: '2026-11-19', budgets: { subscriptions: 404, software: 180 }, spent: { restaurants: 400, nightlife: 100 } }];
  assert.deepStrictEqual(last(press(AS_PLANNED, collapsed)), LEFT);
  const credit = { date: '2026-11-18', key: 'restaurants', amount: -500 };
  assert.deepStrictEqual(last(press(AS_PLANNED, collapsed, { rows: [credit] })), Object.assign({}, LEFT, { restaurants: 740 }), 'a credit filed under Restaurants only changes Restaurants');
});

const GOALS = { 'only bills': 2350, 'a little over the bills': 2250, 'about half': 2050, 'as planned': AS_PLANNED, 'plenty': 1350 };
function everyOrder(bills) {
  const due = total(DUE), pot = s => CASH - s.goal;
  const replanned = (s, name, goal, day) => {
    const next = { goal, day, presses: s.presses + 1, plans: press(goal, s.plans, { today: B.addDays(TODAY, day), bills }) };
    return { name: `${name}, goal $${goal}: ${JSON.stringify(last(next.plans))}`, next };
  };
  return explore({
    init: { goal: AS_PLANNED, day: 0, presses: 0, plans: [FIRST] },
    steps: s => (s.presses === 4 ? [] : Object.entries(GOALS).map(([name, goal]) => replanned(s, name, goal, s.day)).concat(replanned(s, 'the next day re-plans itself', s.goal, s.day + 1))),
    invariant: s => {
      const now = last(s.plans), free = pot(s) - due, unpaid = Object.keys(DUE).find(k => (now[k] || 0) < DUE[k]);
      if (unpaid) return `${unpaid} can’t pay its bills`;
      if (total(now) > Math.max(pot(s), due) + 0.005) return 'it plans more than there is';
      if (free >= 0 && pot(s) - total(now) >= categories.length) return 'money is left out of the plan';
      if (free >= 40 && USUAL.some(k => !now[k])) return 'a usual category has nothing while there’s money to split';
      if (free >= 40 && now.restaurants < free / 2) return 'the biggest usual category isn’t the biggest';
      return null;
    },
  });
}

test('in every order of goals and daily re-plans, the money beyond the bills stays split across the usual categories', () => {
  for (const bills of [BILLS, BILLS.concat(YEARLY)]) {
    const r = everyOrder(bills);
    assert.ok(r.ok, `${r.why}:\n  ${(r.path || []).join('\n  ')}`);
    assert.ok(r.states > 200, `${r.states} states`);
  }
});

test('a period’s usual month is its budgets in dollars a month, so a line that only pays bills takes no new money', () => {
  const bills = [{ name: 'Design app', key: 'software', amount: 180, frequency: 'monthly', date: '2026-11-05' }];
  const weights = B.usualMonth({ restaurants: 1280, software: 360 }, '2026-11-01', '2026-12-31', bills);
  assert.deepStrictEqual(weights, { restaurants: 640, software: 180 });
  assert.deepStrictEqual(B.usualMonth({ restaurants: 320, software: 180 }, '2026-11-01', '2026-11-15', bills), weights, 'half a month with the whole bill in it');
});

test('a bill that isn’t whole cents a month leaves its line no share of new money', () => {
  const bills = BILLS.concat({ name: 'Backups', key: 'subscriptions', amount: 35.99, frequency: 'annually', date: '2027-05-11' });
  const o = { bills, weights: B.usualMonth(Object.assign({}, FIRST.budgets, { subscriptions: 9 }), START, END, bills) };
  assert.deepStrictEqual(last(press(1350, press(2350, [FIRST], o), o)), last(press(1350, [FIRST], o)));
});
