'use strict';
const assert = require('node:assert');
const path = require('path');
const root = path.join(__dirname, '..', '..');
const BU = require(path.join(root, 'core', 'budget.js'));
const OV = require(path.join(root, 'core', 'overview.js'));
const ST = require(path.join(root, 'core', 'state.js'));
const MCP = require(path.join(root, 'api', 'mcp.js'));
const { queryRows } = require(path.join(root, 'api', 'stores', 'query.js'));

const r2 = v => Math.round(v * 100) / 100;
const FROM = '2026-06-20', ROTH = 1500, OPENING = { checking: 700, savings: 900, card: -150 };
const FIDELITY = 'FID BKG SVC LLC MONEYLINE';
const FLOW = 'covering-the-deposit';
const daysTo = today => { const out = []; for (let d = FROM; d <= today; d = BU.addDays(d, 1)) out.push(d); return out; };

function household(o) {
  const { today } = o, events = (o.events || []).filter(e => (e.on || e.made) <= today), of = kind => events.filter(e => e.kind === kind), days = daysTo(today);
  const posted = of('row').filter(e => e.posted && e.posted <= today), pending = of('row').filter(e => !e.posted || e.posted > today);
  const bank = (account, day) => r2(OPENING[account] + of('buy').filter(e => e.on <= day && (e.account || 'checking') === account).reduce((a, e) => a - e.amount, 0)
    + of('deposit').filter(e => e.on <= day && account === 'checking').reduce((a, e) => a + e.amount, 0)
    + of('between').filter(e => e.on <= day).reduce((a, e) => a + (account === (e.to || 'savings') ? e.amount : account === 'checking' ? -e.amount : 0), 0)
    + of('unknown').filter(e => e.on <= day && account === 'checking').reduce((a, e) => a + e.amount, 0)
    + posted.filter(e => (e.held || e.posted) <= day && (e.to || 'checking') === account).reduce((a, e) => a + e.amount, 0));
  const readings = of('reading').slice().sort((a, b) => (a.on < b.on ? -1 : 1)), readOn = day => (readings.filter(e => e.on <= day).pop() || { value: o.held }).value;
  const unread = day => (o.unreadFrom && day >= o.unreadFrom ? BU.addDays(o.unreadFrom, -1) : day);
  const balances = [], netWorth = [];
  for (const date of days) {
    for (const account of Object.keys(OPENING)) balances.push({ date, account, bucket: account === 'card' ? 'card' : 'cash', balance: bank(account, date), active: true });
    if (unread(date) === date) balances.push({ date, account: 'brokerage', bucket: 'brokerage', balance: readOn(date), active: true });
    balances.push({ date, account: 'roth', bucket: 'roth', balance: ROTH, active: true });
    const cash = r2(Object.keys(OPENING).reduce((a, id) => a + bank(id, date), 0)), brokerage = readOn(unread(date));
    netWorth.push({ date, net_worth: r2(cash + brokerage + ROTH), source: 'Banks', cash, brokerage, retirement: ROTH, loans: 0 });
  }
  const period = (id, start, end) => {
    const before = BU.addDays(start, -1);
    return Object.assign({ id, label: id, start, end, cashGoal: 500, incoming: (o.byHand || []).filter(x => x.date >= start && x.date <= end), reserves: (o.reserves || []).filter(r => r.date >= start && r.date <= end), weights: { groceries: 300 }, plans: [{ at: start, budgets: { groceries: 300 } }] },
      start <= today ? { opening: Object.assign({ asOf: start, accounts: Object.fromEntries(Object.keys(OPENING).map(a => [a, bank(a, before)])), pendingNet: 0, pendingByAccount: {}, source: 'Bank balances', auto: true }, o.opening && o.opening.period === id ? { asOf: o.opening.asOf, accounts: Object.fromEntries(Object.keys(OPENING).map(a => [a, bank(a, o.opening.day)])), auto: false } : {}, o.pendingAtStart && id === 'august' ? { pendingNet: -o.pendingAtStart, pendingByAccount: { checking: -o.pendingAtStart } } : {}, o.settlesOn && id === 'august' ? { settlesOn: o.settlesOn } : {}) } : {});
  };
  const periods = [period('july', '2026-07-01', '2026-07-31'), period('august', '2026-08-01', '2026-09-30')];
  const listFrom = periods.filter(p => p.end >= today).map(p => p.start).sort()[0] || today;
  const moves = of('row').map(e => ({ account: e.to || 'checking', date: e.made, amount: -e.amount })).concat(of('between').flatMap(e => [{ account: 'checking', date: e.on, amount: e.amount }, { account: e.to || 'savings', date: e.on, amount: -e.amount }])).filter(m => m.date >= listFrom);
  const transit = {};
  for (const e of pending) transit[e.to || 'checking'] = r2((transit[e.to || 'checking'] || 0) - e.amount);
  const buys = of('buy').map((e, k) => ({ id: `buy-${k}`, date: e.on, account: e.account || 'checking', name: 'CORNER MARKET', amount: e.amount, key: 'groceries', pending: false }));
  const daily = [...new Set(buys.map(b => b.date))].map(date => ({ date, key: 'groceries', amount: r2(buys.filter(b => b.date === date).reduce((a, b) => a + b.amount, 0)) }));
  const overrides = {}, filed = [];
  of('row').forEach((e, k) => {
    const row = { name: e.name || FIDELITY, date: e.made, amount: -e.amount, key: 'ignore' };
    if (e.filedBy === null) return;
    if (e.filedBy === 'pepper') { if (e.made >= BU.addDays(today, -21)) filed.push(Object.assign({ id: `row-${k}`, account: 'Harbor Checking', pending: pending.includes(e), kind: 'transfer', why: 'named' }, row)); } else overrides[`row-${k}`] = Object.assign({ was: 'uncategorized', setOn: e.made, by: 'you' }, row);
  });
  const change = (id, value) => ({ account: id, ticker: 'SPAXX', name: 'Cash (money market)', type: 'cash', cash: true, qty: value, price: 1, value, cost: value });
  const qty = readings.filter(e => e.on === unread(e.on)).reduce((pts, e) => pts.filter(p => p[0] !== e.on).concat([[e.on, e.value]]), [[FROM, o.held]]), now = readOn(unread(today)), C = o.chosen === undefined ? { path: 'sell', decidedOn: '2026-07-08' } : o.chosen;
  const flow = { id: FLOW, type: 'cashflow', title: 'Covering the deposit', kind: 'Cash flow', summary: '', opened: '2026-06-24', status: C ? 'decided' : 'deciding', options: [{ key: 'sell', name: 'Sell the brokerage' }, { key: 'family', name: 'Borrow from family' }] };
  const docs = {
    'profile/me': { name: 'Jordan Avery' }, 'profile/assumptions': { investReturn: 6, cashApy: 0 },
    'profile/accounts': { accounts: [{ id: 'checking', name: 'Harbor Checking', bucket: 'cash', institution: 'Harbor' }, { id: 'savings', name: 'Harbor Savings', bucket: 'cash', institution: 'Harbor' }, { id: 'card', name: 'Harbor Card', bucket: 'card', institution: 'Harbor' },
      { id: 'brokerage', name: 'Fidelity brokerage', bucket: 'brokerage', institution: o.broker || 'Fidelity' }, { id: 'roth', name: 'Fidelity Roth IRA', bucket: 'roth', institution: 'Fidelity' }].concat(o.accounts || []).map(({ institution, ...a }) => Object.assign({ active: true, bank: { institution } }, a)) },
    'budgets/category-map': { categories: [['groceries', 'Groceries', 'variable']], map: {} }, 'budgets/periods': { savedAt: '2026-07-01T12:00:00.000Z', plan: { periods } },
    'budgets/deposits': { deposits: of('deposit').map((e, k) => ({ id: `dep-${k}`, date: e.on, account: 'checking', name: 'MOBILE CHECK DEPOSIT', amount: e.amount, kind: 'other', income: true })), taxPayments: [] },
    'budgets/bills': { bills: [] }, 'plans/events': { savedAt: '2026-07-01T12:00:00.000Z', plan: { events: [] } }, 'budgets/txn-overrides': { overrides }, 'imports/review': { asOf: today, ask: [], filed, lines: [], events: [] },
    'imports/banks': { asOf: today, importedAt: `${today}T12:00:00.000Z`, previous: null, statements: [], limits: { card: 3000 }, interestAccounts: [], notes: [], incomeByMonth: {}, interestByMonth: {},
      coverage: { transactionsFrom: FROM, transactionsThrough: buys.map(b => b.date).concat(of('deposit').map(e => e.on), o.through || [], FROM).sort().pop(), pendingCount: 0, uncategorized: null, connections: [], moves,
        pending: Object.entries(transit).map(([account, t]) => ({ account, net: 0, count: 0, inBalance: false, transit: t })) } },
    'imports/holdings': { asOf: today, holdings: [change('brokerage', now), change('roth', ROTH)].filter(h => h.value > 0), prices: {}, qty: { 'brokerage/SPAXX': qty, 'roth/SPAXX': [[FROM, ROTH]] }, noHistory: [] },
    decisions: C && C.deleted ? [] : [Object.assign(flow, C ? { decided: C.path, decidedOn: C.decidedOn } : {}, C && C.archived ? { archived: C.archived } : {})],
    [`decision/${FLOW}`]: { type: 'cashflow', title: 'Covering the deposit', plan: { settings: { cushion: 200 }, paths: { sell: { name: 'Sell the brokerage', archived: (C && C.pathArchived) || null, bridge: Object.assign({ source: 'brokerage', sellOn: '2026-07-20', rest: 'family' }, C && C.bridge) }, family: { name: 'Borrow from family', bridge: { source: 'family' } } } } },
  };
  return { today, docs: Object.fromEntries(Object.entries(docs).map(([k, v]) => [k, JSON.stringify(v)])), series: { balances, netWorth, daily, transactions: buys, actuals: ['2026-04', '2026-05', '2026-06'].map(month => ({ month, cat: 'groceries', actual: 1000, txn_count: 9, complete: true })) } };
}

const HELD = 3200, TODAY = '2026-07-24';
const sale = o => Object.assign({ kind: 'row', made: '2026-07-22', posted: '2026-07-22', amount: HELD }, o);
const reads = (on, value) => ({ kind: 'reading', on, value }), buy = (on, amount = 40, account) => ({ kind: 'buy', on, amount, account }), deposit = (on, amount) => ({ kind: 'deposit', on, amount }), between = (on, amount, to) => ({ kind: 'between', on, amount, to }), unknown = (on, amount) => ({ kind: 'unknown', on, amount });
const home = (o, ...events) => household(Object.assign({ today: TODAY, held: HELD }, o, { events: [buy('2026-07-03')].concat(events) }));
const stateOf = H => ST.build({ docs: Object.fromEntries(Object.entries(H.docs).map(([k, v]) => [k, JSON.parse(v)])), series: H.series, expenses: [] }, { today: H.today });
const worth = S => OV.netWorthView({ netWorth: S.netWorth, lastImport: S.lastImport, balances: S.balances, accounts: S.accounts.accounts });
function figures(P) {
  const S = P.S, A = P.budgetSummary().A, F = P.timeline().F, N = worth(S);
  const free = OV.monthsOfFreedom({ today: P.today, history: S.history, actuals: S.actuals, accounts: S.accounts.accounts, balances: S.balances, lastImport: S.lastImport });
  return { netWorth: N.latest, invested: N.invested, freedom: free.money, months: free.months, cash: A.now.cash.total, toSpend: A.now.replanPot, startCash: F.start.cash, start: F.start.nw, investments: S.inv.value, note: N.note || null, retake: A.flags.some(f => /retake the opening/.test(f.text)), A, F, N, S };
}
async function ask(H, name) {
  const pickOf = (keys, prefix) => Object.fromEntries(Object.entries(H.docs).filter(([k]) => (keys ? keys.includes(k) : !prefix || k.startsWith(prefix))));
  const store = { getDocs: async (keys, prefix) => pickOf(keys, prefix), getDoc: async k => (k in H.docs ? { text: H.docs[k] } : null), series: async n => H.series[n] || [], seriesQuery: async (n, q) => queryRows(n, H.series[n] || [], q) };
  const said = await MCP.handle(store, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { today: H.today } } }, { today: H.today });
  return JSON.parse(said.json.result.content[0].text);
}
const bankOf = H => { const at = id => H.series.balances.filter(r => r.account === id).pop().balance; return r2(at('checking') + at('savings') + at('card')); };
const unnamed = H => { const docs = Object.assign({}, H.docs); for (const k of ['budgets/txn-overrides', 'imports/review']) docs[k] = docs[k].split(FIDELITY).join('A TRANSFER'); return Object.assign({}, H, { docs }); };
const whole = H => JSON.stringify(stateOf(H).S, (k, v) => (k === 'coverage' ? Object.assign({}, v, { sale: undefined, saleNote: undefined }) : v));
const history = H => stateOf(H).S.netWorth.map(r => [r.date, r.net_worth]);
const trueHistory = (H, landed) => H.series.netWorth.map(r => [r.date, r.date < landed ? r.net_worth : Math.round((r.cash + ROTH) * 100) / 100]);

function countsOnce(H, true_, what) {
  const X = figures(stateOf(H)), brokerage = true_.brokerage || 0, nw = r2(bankOf(H) + brokerage + ROTH);
  for (const [k, v] of Object.entries({ netWorth: nw, start: nw, invested: r2(brokerage + ROTH), investments: r2(brokerage + ROTH), freedom: r2(bankOf(H) + brokerage), cash: bankOf(H), startCash: bankOf(H), retake: false })) {
    if (X[k] !== v) return `${what}: ${k} is ${X[k]}, not ${v}`;
  }
  return X;
}
const isRight = (H, true_, what) => { const X = countsOnce(H, true_, what); assert.ok(typeof X !== 'string', X); return X; };
const asBefore = (H, what, note) => {
  assert.strictEqual(whole(H), whole(unnamed(H)), `${what}: every figure is what it was`);
  const X = figures(stateOf(H));
  if (note) assert.match(X.note || '', /^The \$[\d,.]+ from Fidelity that landed in your bank on Jul \d+ may be counted twice/, `${what}: and it says so`);
  else assert.strictEqual(X.note, null, `${what}: with no note`);
  return X;
};
async function connectorAgrees(H, what) {
  const X = figures(stateOf(H)), O = await ask(H, 'overview');
  assert.deepStrictEqual([O.netWorth.total, O.invested.total, O.monthsOfFreedom.money, O.monthsOfFreedom.months, O.cash.afterCards, O.netWorth.note || null, O.netWorth.changeOverWeek], [X.netWorth, X.invested, X.freedom, X.months, r2(X.freedom - X.S.balances.filter(r => r.account === 'brokerage').sort((a, b) => (a.date < b.date ? -1 : 1)).pop().balance), X.note, X.N.sinceWeek], `${what}: the connector is the pages`);
  return O;
}

module.exports = { FIDELITY, HELD, ROTH, TODAY, asBefore, ask, bankOf, between, buy, connectorAgrees, countsOnce, deposit, figures, history, home, isRight, reads, sale, stateOf, trueHistory, unknown, unnamed, whole, worth };

