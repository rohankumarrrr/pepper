const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const F = require(path.join(__dirname, '..', 'core', 'fidelity.js'));
const INV = require(path.join(__dirname, '..', 'core', 'investments.js'));
const file = n => fs.readFileSync(path.join(__dirname, 'fixtures', 'fidelity', n), 'utf8');

const accounts = [
  { id: 'brk', name: 'Fidelity individual brokerage', bucket: 'brokerage', bank: { institution: 'Fidelity', subtype: 'brokerage' } },
  { id: 'roth', name: 'Fidelity Roth IRA', bucket: 'roth', bank: { institution: 'Fidelity', subtype: 'roth' } },
  { id: 'ira', name: 'Fidelity rollover IRA', bucket: 'ira', active: false, bank: { institution: 'Fidelity', subtype: 'ira' } },
  { id: 'k401', name: 'A 401(k)', bucket: 'k401', active: false, bank: { institution: 'Fidelity', subtype: '401k' } },
  { id: 'chk', name: 'Checking', bucket: 'cash' },
];
const fill = (n, f) => Array.from({ length: n }, (x, i) => f(i));
const holdings = {
  asOf: '2026-04-29',
  holdings: [
    { account: 'brk', ticker: 'AAA', name: 'AAA ETF', type: 'etf', cash: false, qty: 3, price: 110, value: 330 },
    { account: 'brk', ticker: 'FUND', name: 'An Index Fund', type: 'mutual fund', cash: false, qty: 10.02, price: 50, value: 501 },
    { account: 'brk', ticker: 'SPAXX', name: 'Fidelity Government Money Market Fund', type: 'mutual fund', cash: true, qty: 5, price: 1, value: 5 },
    { account: 'roth', ticker: 'AAA', name: 'AAA ETF', type: 'etf', cash: false, qty: 1, price: 110, value: 110 },
    { account: 'roth', ticker: 'SPAXX', name: 'Fidelity Government Money Market Fund', type: 'mutual fund', cash: true, qty: 105, price: 1, value: 105 },
  ],
  prices: { AAA: { from: '2026-01-01', p: fill(119, i => (i < 89 ? 100 : 110)) }, FUND: { from: '2026-01-01', p: fill(119, () => 50) } },
  qty: { 'brk/AAA': [['2026-04-01', 3]], 'brk/FUND': [['2026-04-01', 10.02]], 'brk/SPAXX': [['2026-04-01', 5]], 'roth/AAA': [['2026-04-29', 1]], 'roth/SPAXX': [['2026-04-29', 105]] },
  noHistory: ['roth/AAA', 'roth/SPAXX'],
};
const lots = { accounts: { brk: { asOf: '2026-01-05', lots: [
  { ticker: 'AAA', acquired: '2025-01-10', qty: 1, cost: 80 }, { ticker: 'AAA', acquired: '2025-12-01', qty: 1, cost: 95 },
  { ticker: 'FUND', acquired: '2025-01-05', qty: 10, cost: 400 },
] } } };
const parsed = ['q1.csv', 'april.csv', 'positions.csv'].map(n => F.parse(file(n)));
const R = F.merge(null, parsed, accounts, '2026-04-29T12:00:00Z');
const M = INV.model({ holdings, lots, fidelity: R.plan, accounts, today: '2026-04-29' });
const at = (key, d) => (M.history.byFund[key] || [])[M.history.days.indexOf(d)];

test('reads both exports, without account numbers, and knows the days each covers', () => {
  const [q1, apr, pos] = parsed;
  assert.deepStrictEqual([q1.kind, q1.from, q1.to], ['activity', '2026-01-01', '2026-03-31'], 'a past quarter: all of it');
  assert.deepStrictEqual([apr.from, apr.to], ['2026-03-20', '2026-04-29'], 'recent days: from its first row through the day it was downloaded');
  assert.deepStrictEqual([pos.kind, pos.asOf], ['positions', '2026-04-29']);
  assert.ok(!JSON.stringify(parsed).includes('X00000001') && !JSON.stringify(parsed).includes('800000001'), 'no account numbers');
  const k = q1.rows.find(r => r.plan);
  assert.deepStrictEqual([k.kind, k.ticker, k.qty, k.amount], ['contribution', 'TARGET 2060', 2, 200], 'a plan’s trust gets a name of its own');
  assert.deepStrictEqual(pos.rows.map(r => [r.ticker, r.qty, r.cost, r.cash]), [['SPAXX', 5, 5, true], ['AAA', 3, 275, false], ['FUND', 10.02, 401.05, false], ['SPAXX', 105, 105, true], ['AAA', 1, 110, false]]);
  assert.throws(() => F.parse('Date,Amount\n1,2'), /Fidelity/);
});

test('each row on its account, once however many files carry it; the history leans on the latest unbroken stretch', () => {
  assert.strictEqual(R.added, 15);
  assert.strictEqual(R.skipped, 1, 'the March 20 dividend is in both files');
  assert.deepStrictEqual(R.plan.activity.ranges, [['2026-01-01', '2026-04-29']]);
  assert.deepStrictEqual([...new Set(R.plan.activity.rows.map(r => r.account))].sort(), ['brk', 'ira', 'k401', 'roth']);
  assert.strictEqual(F.merge(R.plan, parsed, accounts).added, 0, 'reading them in again adds nothing');
  const gap = F.merge(null, [F.parse(file('q1.csv').replace(/03\/20\/2026,Individual.*\n/g, '').replace(/03\/10\/2026.*\n|03\/02\/2026.*\n/g, ''))], accounts);
  assert.deepStrictEqual(gap.plan.activity.ranges, [['2026-01-01', '2026-03-31']]);
  const crypto = F.parse(file('april.csv').replace('04/10/2026,', '04/15/2026,Fidelity Crypto®,Z00000009,YOU BOUGHT BITCOIN (BTC) (Cash),BTC,BITCOIN,Cash,90000,0.001,"","","","-90",""\n04/10/2026,'));
  const C = F.merge(null, [crypto], accounts);
  assert.ok(crypto.rows.some(r => r.ticker === 'BTC'));
  assert.deepStrictEqual([C.added, C.unmatched, C.plan.activity.rows.some(r => r.ticker === 'BTC')], [F.merge(null, [parsed[1]], accounts).added, [], false], 'a Crypto account’s rows are left out, quietly');
});

test('every account day by day from the activity, closed ones too; shares and cash move when a trade settles', () => {
  assert.strictEqual(M.history.days[0], '2026-01-01', 'from the first day the activity covers, not the bank feed’s Apr 1');
  assert.strictEqual(at('brk/BBB', '2026-01-15'), 100, 'five shares of a fund sold Jan 15, at its trade price (no daily closes)');
  assert.strictEqual(at('brk/BBB', '2026-01-16'), 0, 'gone the day the sale settles');
  assert.strictEqual(at('brk/SPAXX', '2026-01-15'), 2.5);
  assert.strictEqual(at('brk/SPAXX', '2026-01-16'), 102.5, 'the sale’s cash lands the day it settles');
  assert.strictEqual(at('brk/AAA', '2026-03-10'), 200);
  assert.strictEqual(at('brk/AAA', '2026-03-11'), 300, 'the buy settles Mar 11');
  assert.strictEqual(at('k401/TARGET 2060', '2026-02-16'), 200);
  assert.strictEqual(at('ira/SPAXX', '2026-04-21'), 210, 'the rollover in cash, the buy not settled yet');
  assert.deepStrictEqual([at('ira/SPAXX', '2026-04-22'), at('ira/AAA', '2026-04-22')], [0, 110]);
  assert.deepStrictEqual([at('roth/SPAXX', '2026-04-22'), at('roth/AAA', '2026-04-23')], [105, 110], 'converted in, cash then shares in kind');
  assert.strictEqual(at('roth/AAA', '2026-04-01'), 0, 'the Roth’s AAA isn’t drawn at today’s shares before it arrived');
  assert.deepStrictEqual(M.history.est.sort(), ['brk/BBB', 'k401/TARGET 2060'], 'estimated: priced from its own rows');
  assert.deepStrictEqual(M.accounts.map(a => [a.id, !!a.closed]), [['brk', false], ['roth', false], ['ira', true], ['k401', true]]);
  assert.deepStrictEqual(M.checks, []);
});

test('lots: Fidelity’s from before the activity, then its rows at their exact cost; the cost basis trued up to its positions', () => {
  const A = M.funds.find(f => f.account === 'brk' && f.ticker === 'AAA'), U = M.funds.find(f => f.account === 'brk' && f.ticker === 'FUND');
  assert.deepStrictEqual(A.lots.map(l => [l.acquired, l.qty, l.cost, l.source]), [['2025-01-10', 1, 80, 'fidelity'], ['2025-12-01', 1, 95, 'fidelity'], ['2026-03-10', 1, 100, 'fidelity']], 'bought on the trade day, held from it');
  assert.strictEqual(U.cost, 401.05, 'an average-cost fund takes Fidelity’s basis');
  assert.deepStrictEqual(M.sold.map(s => [s.ticker, s.qty, s.unknown]), [['BBB', 5, true]], 'held before the activity, bought when no file says');
  const off = INV.model({ holdings, lots, fidelity: Object.assign({}, R.plan, { positions: Object.assign({}, R.plan.positions, { rows: R.plan.positions.rows.map(r => (r.ticker === 'AAA' && r.account === 'brk' ? Object.assign({}, r, { cost: 280 }) : r)) }) }), accounts, today: '2026-04-29' });
  assert.deepStrictEqual(off.checks.map(c => [c.ticker, c.kind]), [['AAA', 'cost']], 'a basis that doesn’t match Fidelity’s is flagged');
});

test('dividends from Fidelity’s rows (money market ones aren’t qualified) and the year’s Roth conversions', () => {
  assert.deepStrictEqual(M.dividends.map(d => [d.date, d.ticker, d.amount, d.kind, d.qualified]), [['2026-03-02', 'AAA', 2, 'cash', true], ['2026-03-20', 'FUND', 1, 'reinvested', true], ['2026-04-10', 'SPAXX', 0.5, 'cash', false]]);
  const Y = INV.dividendYear(M, 2026);
  assert.deepStrictEqual([Y.from, Y.actual, Y.qualified, Y.fidelity], ['2026-01-01', 3.5, 3, 3]);
  assert.deepStrictEqual(INV.conversions(R.plan, 2026, accounts), { year: 2026, amount: 215, rows: 2, from: '2026-04-22', to: '2026-04-23', through: '2026-04-29' });
});
