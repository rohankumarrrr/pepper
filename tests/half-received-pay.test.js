'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { run } = require('./helpers/hub.js');
const { answers } = require('./helpers/answers.js');
const root = path.join(__dirname, '..');
const Demo = require(path.join(root, 'api', 'demo.js'));
const MCP = require(path.join(root, 'api', 'mcp.js'));

const BUILT = '2026-11-06', FIRST = '2026-11-13', LAST = '2026-11-30', CHECKING = 'ally-checking', USUAL = [1840, 1840];
const r2 = v => Math.round(v * 100) / 100;
const check = (date, regular) => ({ date, regular, signOn: 0, oneTime: 0, back: 0 });
const lands = (date, amount) => ({ id: `marlow-${date}`, date, amount, name: 'MARLOW BOOKS PAYROLL', account: CHECKING, income: true });

function household({ day, checks = USUAL, landed = [] }) {
  const B = Demo.build(BUILT), docs = Object.assign({}, B.docs), series = Object.assign({}, B.series), days = [FIRST, LAST].slice(0, checks.length);
  const edit = (key, change) => { docs[key] = JSON.parse(typeof docs[key] === 'string' ? docs[key] : JSON.stringify(docs[key])); change(docs[key]); };
  edit('budgets/periods', d => {
    d.plan.periods[0].reserves = [];
    d.plan.periods[0].incoming = [{ id: 'pay-2026-11', label: 'Marlow pay, Nov', amount: checks.reduce((a, v) => a + v, 0), matchName: 'marlow', matchAll: true, window: ['2026-11-01', '2026-12-05'], date: days[days.length - 1], estimate: true, checks: checks.map((v, k) => check(days[k], v)) }];
  });
  edit('profile/assumptions', d => Object.assign(d.plan || d, { cashApy: 0, investReturn: 0 }));
  edit('imports/banks', d => { d.interestAccounts = []; d.coverage.transactionsThrough = day; });
  edit('budgets/deposits', d => { d.deposits = (d.deposits || []).concat(landed); });
  const paid = r2(landed.reduce((a, x) => a + x.amount, 0));
  series.balances = B.series.balances.concat(B.series.balances.filter(b => b.date === BUILT).map(b => Object.assign({}, b, { date: day, balance: r2(b.balance + (b.account === CHECKING ? paid : 0)) })))
    .filter((b, k, all) => !all.some((x, j) => j > k && x.account === b.account && x.date === b.date));
  return { docs: Object.fromEntries(Object.entries(docs).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)])), series };
}

const isPay = x => /^Marlow pay/.test(x.label);
async function models(o) {
  const H = household(o), P = await MCP.stateOf(H.docs, H.series, o.day), said = answers(P), F = P.timeline().F, flow = P.flowModel(Demo.FLOW_ID).C.none, A = P.budgetSummary().A;
  const one = list => { assert.ok(list.length <= 1, `listed once: ${JSON.stringify(list)}`); return list.length ? Math.abs(list[0].amount) : 0; };
  return {
    F, flow, said,
    coming: {
      budget: r2(A.onTheWayNow - A.reserves.reduce((a, r) => a + (r.owed || 0), 0) - A.incoming.filter(x => !isPay(x) && !x.received).reduce((a, x) => a + x.amount, 0)),
      forecast: one(F.items.filter(isPay)),
      cashFlow: r2(flow.checks.filter(c => c.label === 'Marlow' && c.date >= o.day && c.date <= LAST).reduce((a, c) => a + c.amount, 0)),
      'connector upcoming': one(said.upcoming.items.filter(isPay)),
      'connector forecast': one(said.forecast.months.flatMap(m => m.items).filter(isPay)),
    },
  };
}
const same = (coming, left, why) => assert.deepStrictEqual(coming, Object.fromEntries(Object.keys(coming).map(k => [k, left])), why);

const text = html => String(html).replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
async function pages(o) {
  const R = await run(root, { seed: household(o), now: Date.parse(`${o.day}T15:00:00`), quiet: true });
  await R.boot();
  const on = async hash => { R.ctx.location.hash = hash; R.H.route(); await R.settle(); return text(R.shown('#view')); };
  const home = await on('#home'), budget = await on('#budget');
  assert.deepStrictEqual(R.log.filter(l => l.consoleError), []);
  for (const [page, card] of [[home, 'Coming up next'], [budget, 'Money on its way'], [budget, 'Still on its way']]) assert.ok(page.includes(card), card);
  const after = (t, re) => { const m = t.match(re); return m ? +m[1].replace(/,/g, '') : 0; };
  return {
    'Home, on its way': after(home, /On its way Marlow pay, Nov · Nov 30 \+\$([\d,.]+\d)/),
    'Home, Coming up': after(home.slice(home.indexOf('Coming up next')), /Marlow pay, Nov \+\$([\d,.]+\d)/),
    'Budget, money on its way': after(budget.slice(budget.indexOf('Money on its way')), /Marlow pay, Nov From your plan Nov 30 \$([\d,.]+\d)/),
    'Budget, still on its way': after(budget.slice(budget.indexOf('Still on its way')), /^.*?Marlow pay, Nov \$([\d,.]+\d)/),
  };
}

const CASES = [
  { name: 'neither check in', day: '2026-11-12', left: 3680 },
  { name: 'the first check in', day: '2026-11-14', landed: [lands(FIRST, 1840)], left: 1840 },
  { name: 'a first check a little larger than expected', day: '2026-11-14', landed: [lands(FIRST, 1862.35)], left: 1817.65 },
  { name: 'a first check a little smaller than expected', day: '2026-11-14', landed: [lands(FIRST, 1821.1)], left: 1858.9 },
  { name: 'a first check that is 95% of the month', day: '2026-11-14', checks: [5700, 300], landed: [lands(FIRST, 5700)], left: 300 },
  { name: 'the first check in, on its own day', day: FIRST, landed: [lands(FIRST, 1840)], left: 1840 },
  { name: 'both checks in', day: LAST, landed: [lands(FIRST, 1840), lands(LAST, 1840)], left: 0 },
  { name: 'a first check that lands four days early', day: '2026-11-10', landed: [lands('2026-11-09', 1840)], left: 1840 },
  { name: 'a first check that hasn’t landed two days after its day', day: '2026-11-15', left: 3680 },
  { name: 'a first check that lands three days late', day: '2026-11-16', landed: [lands('2026-11-16', 1840)], left: 1840 },
  { name: 'a second check that lands early', day: '2026-11-28', landed: [lands(FIRST, 1840), lands('2026-11-27', 1840)], left: 0 },
  { name: 'a month’s only check, on its payday before it posts', day: FIRST, checks: [1840], left: 1840 },
  { name: 'a month’s only check, posted on its payday', day: FIRST, checks: [1840], landed: [lands(FIRST, 1840)], left: 0 },
  { name: 'a month’s only check, posted a day early', day: '2026-11-12', checks: [1840], landed: [lands('2026-11-12', 1840)], left: 0 },
];
for (const c of CASES) {
  test(`${c.name}: every model and the connector say ${c.left} is still to come`, async () => {
    const { coming } = await models(c);
    same(coming, c.left, c.name);
  });
}
for (const c of CASES.slice(0, 5)) test(`${c.name}: Home and the Budget page say ${c.left} is still to come`, async () => same(await pages(c), c.left, c.name));

const LANDINGS = [
  { name: 'on its day', before: '2026-11-12', day: '2026-11-14', on: FIRST },
  { name: 'early', before: '2026-11-08', day: '2026-11-10', on: '2026-11-09' },
  { name: 'late', before: '2026-11-15', day: '2026-11-17', on: '2026-11-16' },
  { name: 'on its day, as 95% of the month', before: '2026-11-12', day: '2026-11-14', on: FIRST, checks: [5700, 300] },
];
for (const L of LANDINGS) {
  test(`nothing ahead moves when the first check lands ${L.name}`, async () => {
    const first = (L.checks || USUAL)[0], was = await models({ day: L.before, checks: L.checks }), now = await models({ day: L.day, checks: L.checks, landed: [lands(L.on, first)] });
    const from = F => F.days.filter(d => d.date >= LAST).map(d => [d.date, d.cash, d.nw]);
    assert.ok(from(was.F).length > 30, 'the forecast runs on past the period');
    assert.deepStrictEqual(from(now.F), from(was.F));
    const bank = R => new Map(R.flow.days.filter(d => d.date >= LAST).map(d => [d.date, r2(d.bank - d.cards)]));
    const moved = (a, b) => [...bank(a)].filter(([d]) => bank(b).has(d)).map(([d, v]) => [d, r2(bank(b).get(d) - v)]);
    const noPay = moved(await models({ day: L.before, checks: [0, 0] }), await models({ day: L.day, checks: [0, 0] }));
    assert.ok(noPay.length > 30 && noPay.every(([, by]) => Math.abs(by) < 0.1), 'without pay, two days apart moves only the cents each statement rounds');
    assert.deepStrictEqual(moved(was, now), noPay, 'the cash-flow engine, less what’s on the cards, moves by what it would with no pay at all');
    assert.deepStrictEqual(now.said.forecast.months.map(m => [m.month, m.end.cash, m.end.nw]), was.said.forecast.months.map(m => [m.month, m.end.cash, m.end.nw]), 'the connector’s month ends');
  });
}

test('with one check in, the connector’s budget says what arrived and what’s still to come', async () => {
  const { said } = await models(CASES[1]), pay = said.budget.expectedIn.find(isPay);
  assert.deepStrictEqual([pay.amount, pay.received, pay.receivedOn, pay.receivedAmount, pay.stillToCome], [3680, undefined, FIRST, 1840, 1840]);
});

test('a last check over a week late is said as the rest of the pay, not all of it', async () => {
  const B = require(path.join(root, 'core', 'budget.js'));
  const period = { id: 'p', label: 'Nov', start: '2026-11-01', end: '2026-12-31', cashGoal: 0, opening: { asOf: '2026-11-01', accounts: { bank: 700 } }, plans: [{ at: '2026-11-01', budgets: {} }],
    incoming: [{ id: 'pay-2026-11', label: 'Marlow pay, Nov', amount: 3680, matchName: 'marlow', matchAll: true, window: ['2026-11-01', '2026-12-05'], date: LAST, checks: [check(FIRST, 1840), check(LAST, 1840)] }] };
  const late = deposits => B.analyze(period, { today: '2026-12-11', accounts: [{ id: 'bank', bucket: 'cash' }], coverage: { transactionsThrough: '2026-12-10' }, deposits }).flags.filter(f => f.kind === 'incoming' && f.level === 'warn').map(f => f.text);
  assert.deepStrictEqual(late([lands(FIRST, 1840)]), ['The last $1,840 of Marlow pay, Nov was expected Nov 30 and hasn’t shown up yet.']);
  assert.deepStrictEqual(late([]), ['Marlow pay, Nov ($3,680) was expected Nov 30 and hasn’t shown up yet.']);
});
