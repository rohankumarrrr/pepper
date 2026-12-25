(function (root) {
'use strict';

const node = typeof module !== 'undefined' && module.exports && typeof require === 'function';
const BU = node ? require('./budget.js') : root.Budget;
const DE = node ? require('./decision.js') : root.Decision;
const EV = node ? require('./events.js') : root.Events;
const FC = node ? require('./forecast.js') : root.Forecast;
const CF = node ? require('./cashflow.js') : root.Cashflow;
const FL = node ? require('./flows.js') : root.Flows;
const AL = node ? require('./alerts.js') : root.Alerts;
const IV = node ? require('./investments.js') : root.Investments;
const T = node ? require('./tax.js') : root.Tax;
const OV = node ? require('./overview.js') : root.Overview;
const RW = node ? require('./rewards.js') : root.Rewards;

const r2 = v => Math.round(v * 100) / 100;
const clone = o => JSON.parse(JSON.stringify(o));
function mergeDeep(base, saved) {
  if (Array.isArray(saved)) return clone(saved);
  if (saved && typeof saved === 'object' && base && typeof base === 'object' && !Array.isArray(base)) {
    const out = clone(base);
    for (const k of Object.keys(saved)) out[k] = k in base ? mergeDeep(base[k], saved[k]) : clone(saved[k]);
    return out;
  }
  return saved === undefined ? base : saved;
}
const summaryOf = (entry, def) => ((def && def.plan ? def : entry).summary || '');
const isArchived = d => !!(d && d.archived);
const goalYearOf = O => (O && O.start ? DE.parseD(O.start).y : null);
const kindsFor = O => {
  const st = DE.parseD(O.start), workStart = st.d <= 15 ? O.start.slice(0, 7) + '-01' : (st.m === 12 ? `${st.y + 1}-01` : `${st.y}-${String(st.m + 1).padStart(2, '0')}`) + '-01';
  const move = DE.moveMonth(O), city = move ? move + '-01' : '9999-12-31';
  return date => (date >= city ? 'city' : date < workStart ? 'preStart' : 'home');
};
const simRow = (M, key, ym) => { const sim = M && M.sims && M.sims[key]; return sim ? sim.rows.find(x => x.i === DE.ymOf(ym) && !x.lead) : null; };
const rateOf = r => DE.monthRates(r).lump;
const payPartsOfOption = (M, key) => ym => {
  const r = simRow(M, key, ym), R = DE.monthRates(r), t = R.reg, tl = R.lump;
  return r ? { regular: (r.salary + r.perkWages) * (1 - t) - r.k401 - (r.premiums || 0) - (r.hsa || 0) - (r.mega || 0) + (r.perkCommute || 0), signOn: r.signOn * (1 - tl) + (r.perkOneTime || 0) - (r.perkBack || 0), oneTime: r.bonus * (1 - tl),
    signOnGross: r.signOn || 0, workState: DE.workStateOf(M.shared.options[key]), perkOneTime: (r.perkOneTime || 0) - (r.perkBack || 0), back: r.perkBack || 0, backs: r.perkBacks || [],
    taxedBacks: (r.perkBacksTaxed || []).map(b => ({ label: b.label, amount: b.amount * (1 - t), taxed: true })) } : { regular: 0, signOn: 0, oneTime: 0 };
};
const payOfOption = (M, key) => { const parts = payPartsOfOption(M, key); return ym => { const p = parts(ym); return p.regular + p.signOn + p.oneTime + (p.back || 0); }; };
const vestsOfOption = (M, key) => {
  const sim = M && M.sims && M.sims[key], E = ((M && M.shared && M.shared.options[key]) || {}).equity || {};
  if (!sim || E.kind !== 'rsu' || M.shared.global.rsuHandling === 'hold') return [];
  const day = String(Math.min(28, +E.grantDay || 15)).padStart(2, '0');
  return sim.rows.filter(r => r.rsu > 0 && !r.lead).map(r => ({ date: `${DE.ymStr(r.i)}-${day}`, amount: r.rsu * (1 - rateOf(r)), gross: r.rsu }));
};
const investOfOption = (M, key) => ym => {
  const sim = M && M.sims && M.sims[key], r = simRow(M, key, ym);
  if (!r) return {};
  const Y = DE.savingsYear(sim, r.year);
  return { roth: r.ira || 0, rothLabel: sim.annual.find(a => a.year === r.year).iraRoute.label, brokerage: Y && Y.taxableFromI != null && r.i >= Y.taxableFromI ? Y.taxablePerMonth : 0 };
};
const netOf = r => (r ? r.net[r.net.usedInLedger] : 0);
const dayS = n => new Date(n * 864e5).toISOString().slice(0, 10);
const partsOfBal = b => ({ cash: b.cash, brokerage: b.brokerage, retirement: (b.roth || 0) + (b.roth401 || 0) + (b.k401 || 0) + (b.hsa || 0), held: b.held || 0, loans: +b.loan || 0 });

const CATS = S => S.catMap.categories || [];
const periodList = S => (S.periods.plan || {}).periods || [];
const baseDecision = S => S.decisions.find(d => d.base) || S.decisions.find(d => d.status !== 'decided') || S.decisions[0];
const modelOf = (S, d) => { const M = d && S.models[d.id]; return M && !M.flow && M.sims ? M : null; };
const storedEvents = S => S.eventsDoc.plan.events || [];
const movedEarly = (S, list = storedEvents(S)) => OV.movedEarly(list, S.deposits, S.taxPayments, S.daily, S.path);
const movedEvents = (S, list = storedEvents(S), early = movedEarly(S, list)) => OV.onDayMoved(list, early, S.daily, S.path);
function planEvents(S) {
  const d = baseDecision(S), M = modelOf(S, d), O = M && M.shared.options[d.decided || d.base];
  return O ? movedEvents(S).concat(DE.oneTimePayments(O)) : movedEvents(S);
}
const UNFILED = new WeakMap();
const forecastCtx = (S, path) => ({ today: S.today, periods: periodList(S), daily: S.daily, balances: S.balances, accounts: S.accounts,
  lastImport: S.lastImport, events: S.events, path: path || S.path, categories: CATS(S), deposits: S.deposits, bills: S.bills, transactions: S.transactions, unfiled: UNFILED.get(S) || [], sales: S.sales || [] });

function netWorthTimeline(S) {
  const today = S.today, d = baseDecision(S), M = modelOf(S, d), H = M && M.handoff;
  const baseKey = M ? (d.decided || d.base || M.ranking[0]) : null;
  const lastEnd = periodList(S).map(p => p.end).sort().pop();
  const ahead = key => !!H && !!H[key] && !H[key].started;
  const F = ahead(baseKey) ? H[baseKey].forecast : lastEnd && lastEnd >= today ? FC.run(forecastCtx(S), { until: BU.addDays(lastEnd, 1), assumptions: S.assumptions || {} }) : null;
  const branches = H ? M.options.filter(o => ahead(o.key)).map(o => {
    const sim = M.sims[o.key], h = H[o.key];
    const rows = sim.rows.filter(r => r.i >= sim.handoff.i).map(r => ({ date: dayS(Date.UTC(Math.floor(r.i / 12), r.i % 12 + 1, 0) / 864e5), v: r.nw, parts: partsOfBal(r.bal) }));
    return { key: o.key, name: o.name, start: h.date, at: h.at.nw, base: o.key === baseKey, points: [{ date: h.date, v: h.at.nw, parts: partsOfBal(h.at) }].concat(rows) };
  }) : [];
  return { today, d, M, H, F, baseKey, branches };
}

function bankInterest(S, year) {
  const ti = ((S.tax[year] || {}).inputs || {}).otherIncome?.taxableInterest || {};
  const fromCache = (S.lastImport && S.lastImport.interestByMonth) || {}, given = ti.months || {};
  const by = Object.assign({}, given, fromCache);
  const months = Object.keys(by).filter(m => m.startsWith(year + '-')).sort();
  if (!months.length) return null;
  const actual = r2(months.reduce((a, m) => a + by[m], 0)), last = months[months.length - 1];
  const F = netWorthTimeline(S).F, IA = F && F.interest, ahead = [];
  for (let m = +last.slice(5, 7) + 1; m <= 12; m++) {
    const ym = `${year}-${String(m).padStart(2, '0')}`, fm = F && F.months.find(x => x.ym === ym);
    ahead.push({ ym, amount: fm && fm.interestPayment != null ? fm.interestPayment : IA ? r2(IA.balance * IA.monthlyRate) : by[last] });
  }
  return { actual, from: months[0], through: last, ahead, projected: r2(actual + ahead.reduce((a, x) => a + x.amount, 0)), given: Object.keys(given).filter(m => !(m in fromCache) && m.startsWith(year + '-')).sort(),
    rate: IA ? Math.round((Math.pow(1 + IA.monthlyRate, 12) - 1) * 10000) / 100 : null, fromForecast: !!(F && F.interest) };
}
const bankDividends = (S, year) => (S.inv ? IV.dividendYear(S.inv, +year) : null);
const fidelityConversion = (S, year) => (S.fidelityDoc && S.fidelityDoc.plan ? IV.conversions(S.fidelityDoc.plan, year, S.accounts.accounts) : null);
const otherIncomeOf = (S, year) => { const I = S.tax[year] && S.tax[year].inputs; return (I && I.otherIncome) || {}; };
function follow(input, status, source, amount) {
  if (!input || input.status !== status || !source || +input.amount === amount) return false;
  input.amount = amount;
  return true;
}
const applyBankInterest = (S, year) => { const c = bankInterest(S, year); return follow(otherIncomeOf(S, year).taxableInterest, 'feed', c, c && c.projected); };
const applyBankDividends = (S, year) => { const c = bankDividends(S, year); return follow(otherIncomeOf(S, year).qualifiedDividends, 'feed', c, c && c.projectedQualified); };
const applyFidelityConversion = (S, year) => { const c = fidelityConversion(S, year); return follow(otherIncomeOf(S, year).rothConversion, 'fidelity', c, c && c.amount); };

const GAIN_INPUTS = { longTermGains: 'lt', shortTermGains: 'st' };
function brokerageGains(S, year) {
  const y = String(year), sold = ((S.inv && S.inv.sold) || []).filter(x => x.date.startsWith(y) && x.proceeds != null);
  const realized = { lt: r2(sold.filter(x => x.long).reduce((a, x) => a + x.proceeds - x.cost, 0)), st: r2(sold.filter(x => !x.long).reduce((a, x) => a + x.proceeds - x.cost, 0)), sales: sold.length };
  const sales = (S.sales || []).filter(x => x.on.startsWith(y));
  const planned = sales.length ? { on: sales[0].on, from: sales[0].from, lt: r2(sales.reduce((a, x) => a + x.lt, 0)), st: r2(sales.reduce((a, x) => a + x.st, 0)) } : null;
  return { year: +year, realized, planned, lt: r2(realized.lt + (planned ? planned.lt : 0)), st: r2(realized.st + (planned ? planned.st : 0)) };
}
function applyBrokerageGains(S, year) {
  const g = brokerageGains(S, year), oi = otherIncomeOf(S, year);
  for (const [k, part] of Object.entries(GAIN_INPUTS)) {
    const input = oi[k];
    if (!input) continue;
    if (input.status !== 'sales' && input.planned) input.amount = r2((+input.amount || 0) - (+input.planned.amount || 0));
    if (input.status === 'sales') input.amount = g[part];
    if (input.status === 'sales' && g.planned && g.planned[part]) input.planned = { on: g.planned.on, from: g.planned.from, amount: g.planned[part] };
    else delete input.planned;
  }
}

function followTax(S, y) {
  applyBankInterest(S, y); applyBankDividends(S, y); applyFidelityConversion(S, y); applyBrokerageGains(S, y);
  delete S.tax[y].result;
}
function takeTax(S, y, inputs, saved) {
  S.tax[y] = { inputs: clone(inputs), saved: saved || null };
  followTax(S, y);
}
const FOLLOWED = new Set(['feed', 'fidelity', 'sales']);
function retakeTax(S, y, inputs) {
  const shown = otherIncomeOf(S, y);
  takeTax(S, y, inputs, S.tax[y].saved);
  for (const [k, input] of Object.entries(otherIncomeOf(S, y))) {
    if (!shown[k] || !FOLLOWED.has(input.status) || shown[k].status !== input.status) continue;
    input.amount = shown[k].amount;
    if (shown[k].planned) input.planned = shown[k].planned; else delete input.planned;
  }
}

function withShared(S, d, plan, defaults) {
  const keys = (d.options || []).map(o => o.key);
  if (keys.length) {
    const stored = storedEvents(S), shared = EV.forDecision(stored, d.id, keys, S.path);
    plan.events = (plan.events || []).filter(e => !shared.some(x => x.id === e.id) && !stored.some(x => x.id === e.id) && e.local).concat(shared);
    if (plan.global && plan.global.q4Events) plan.global.q4Events = [];
  }
  if (plan.global) plan.global = DE.applyAssumptions(plan.global, defaults.global || {}, S.assumptions);
  return plan;
}
function markEnvelopes(expenses, events) {
  const byId = new Map(expenses.map(x => [x.id, x]));
  for (const e of events) if (byId.has(e.expense)) {
    const x = byId.get(e.expense);
    if (x.kind === 'envelope') e.envelope = true; else delete e.envelope;
    if (x.kind !== 'envelope' && x.archived) {
      const lastPay = (e.payments || []).map(p => p.date).sort().pop() || null;
      const arch = typeof x.archived === 'string' ? x.archived : x.archivedOn || lastPay;
      if (arch) {
        const end = lastPay || arch;
        if (e.date && e.date > arch) e.date = end;
        if ((e.to && e.to > arch) || ((e.match || []).length && e.from && !e.to)) e.to = arch;
      }
    }
    if (x.kind === 'trip' && (!x.archived || (e.payments || []).length)) e.trip = true; else delete e.trip;
  }
  return events;
}
function handoffFor(S, d, shared, events) {
  if (!S.balances.length || shared.global.startFrom === 'typed') return null;
  const keys = Object.keys(shared.options || {}), base = baseDecision(S), followed = base && ((S.plans[base.id] || {}).options || {})[base.decided || base.base];
  const planPays = followed ? DE.oneTimePayments(followed) : [];
  const sameJob = O => !!followed && O.start === followed.start && String(O.name || '').startsWith(followed.name);
  const paymentsOf = O => DE.oneTimePayments(O).map(p => Object.assign(p, { inPlan: planPays.some(x => (x.date === p.date && x.amount === p.amount) || (sameJob(O) && (x.label === p.label || x.date === p.date))) }));
  const list = events ? markEnvelopes(S.expenses, events.map(e => Object.assign({}, e))) : storedEvents(S);
  const moved = movedEarly(S, list);
  const H = FC.forDecision(Object.assign(forecastCtx(S), { events: movedEvents(S, list, moved) }), d.id, keys.map(k => ({ key: k, start: shared.options[k].start, payments: paymentsOf(shared.options[k]) })), {
    assumptions: S.assumptions || shared.global,
    gapMonthly: (k, y) => DE.sumCats(DE.costsFor(shared, k, 'preStart', y).prof),
    gapProfile: (k, y) => DE.costsFor(shared, k, 'preStart', y).prof,
  });
  const early = Object.fromEntries([...moved].map(([e, m]) => [e.id, m]));
  for (const h of Object.values(H)) Object.assign(h, { early }, h.withPlanPay ? { payFrom: (followed && followed.name) || 'your job' } : {});
  return Object.keys(H).length ? H : null;
}
const namesOf = d => (d.options || []).map(o => ({ key: o.key, name: o.name }));
const reasonOf = e => (/^(Type|Range|Reference)Error$/.test(e.name) ? `Part of it is missing or can’t be read (${e.message}).` : e.message);
function failedModel(d, M, e) {
  for (const k of ['sims', 'ranking', 'horizon', 'handoff']) delete M[k];
  return Object.assign(M, { error: reasonOf(e), options: M.options && M.options.length ? M.options : namesOf(d) });
}
function simulateDecision(S, id) {
  const d = S.decisions.find(x => x.id === id), M = S.models[id];
  try { runDecision(S, d, M); } catch (e) { failedModel(d, M, e); }
}
function runDecision(S, d, M) {
  M.plan = S.plans[d.id];
  M.shared = DE.normalize(M.plan);
  if (!d.archived) M.shared.bills = S.billsRaw;
  const problems = DE.validate(M.shared);
  if (problems.length) throw new Error(problems.join(' '));
  M.handoff = handoffFor(S, d, M.shared);
  if (M.handoff) M.shared.handoff = M.handoff;
  const c = DE.compare(M.shared);
  M.options = c.keys.map(k => ({ key: k, name: M.shared.options[k].name }));
  Object.assign(M, { sims: c.sims, ranking: c.ranking, horizon: c.horizon });
}

const SALE_NAMES = { fidelity: ['fidelity', 'fid bkg svc'], schwab: ['schwab'] };
const SAME_READING = 1, SMALL_MOVE = 0.02, PENDING_DAYS = 14, POSTING_DAYS = 4, STRETCHES = 3, MOST_TRIES = 5000;
const plain = v => ` ${String(v || '').toLowerCase().replace(/[^a-z]+/g, ' ').trim()} `;
const cents = v => Math.round(+v * 100);
function addsUpTo(total, rows, within = 0) {
  const parts = rows.map(m => cents(m.amount)).sort((a, b) => Math.abs(b) - Math.abs(a)), room = parts.map((v, k) => parts.slice(k).reduce(([lo, hi], x) => [lo + Math.min(0, x), hi + Math.max(0, x)], [0, 0]));
  let tries = MOST_TRIES;
  const go = (k, left) => Math.abs(left) <= within || (k < parts.length && tries-- > 0 && left >= room[k][0] - within && left <= room[k][1] + within && (go(k + 1, left - parts[k]) || go(k + 1, left)));
  return go(0, cents(total)) || (tries > 0 ? false : null);
}
const withSavedPaths = (def, saved) => mergeDeep(clone(def.plan), (saved && saved.plan) || {});
function flowPlan(id, doc) {
  const def = doc(`decision/${id}`);
  return def && def.type === 'cashflow' && def.plan ? withSavedPaths(def, doc(`plan/${id}`)) : null;
}
function saleChosenOn(decisions, doc) {
  return (decisions || []).filter(d => {
    const plan = d.decided && !isArchived(d) && flowPlan(d.id, doc), path = plan && (plan.paths || {})[d.decided];
    return path && !path.archived && (path.bridge || {}).source === 'brokerage';
  }).map(d => d.decidedOn).filter(Boolean).sort()[0] || null;
}
function saleRows(o) {
  if (!o.lastImport) return [];
  const li = o.lastImport, cov = li.coverage || {}, moves = cov.moves || [], open = o.accounts.filter(a => a.active !== false), banks = new Set(open.filter(a => a.bucket === 'cash').map(a => a.id));
  const names = a => { const own = plain((a.bank || {}).institution); return [own].concat(Object.entries(SALE_NAMES).filter(([bank]) => own.includes(plain(bank))).flatMap(([, wordings]) => wordings.map(plain))).filter(w => w.trim()); };
  const listFrom = (o.periods || []).filter(p => p.end >= li.asOf).map(p => p.start).sort()[0] || li.asOf;
  const yours = (o.overrides || {}).overrides || {}, filed = Object.values(yours).concat(((o.review || {}).filed || []).filter(r => !yours[r.id]));
  return filed.filter(r => r && r.date && r.key === 'ignore' && +r.amount < 0).flatMap(r => {
    const at = open.filter(a => a.bucket === 'brokerage' && names(a).some(w => plain(r.name).includes(w)));
    const rows = moves.filter(m => banks.has(m.account) && m.date === r.date && cents(m.amount) === cents(r.amount)), [listed] = rows;
    const waiting = (cov.pending || []).filter(p => +p.transit && (!listed || rows.some(m => m.account === p.account))).map(p => {
      const others = moves.filter(m => m !== listed && m.account === p.account).concat(filed.filter(x => x !== r && x.key === 'ignore' && x.date < listFrom)).filter(m => m.date >= BU.addDays(li.asOf, -PENDING_DAYS));
      const withIt = addsUpTo(p.transit - r.amount, others), without = addsUpTo(p.transit, others);
      return withIt && without === false ? 'pending' : withIt === false && without ? 'posted' : 'unclear';
    });
    return at.length === 1 && !waiting.includes('pending') && (listed || r.date < listFrom) ? [{ date: r.date, amount: -r.amount, at: at[0], listed, account: (listed || {}).account, sure: !waiting.includes('unclear') && (!!listed || r.by === 'you'), times: rows.length || Infinity }] : [];
  }).filter((r, k, all) => all.slice(0, k).filter(x => x.date === r.date && x.amount === r.amount && x.at === r.at).length < r.times);
}
function stillShown(row, readings) {
  const on = readings.find(r => r.date === row.date), before = readings.filter(r => r.date < row.date).pop();
  const start = [on, before].find(r => r && Math.abs(r.balance - row.amount) <= SAME_READING), small = row.amount * SMALL_MOVE;
  if (!start) return null;
  let was = +start.balance, left = start === on && before && before.balance - was >= row.amount - small ? 0 : row.amount;
  const days = [[row.date, Math.min(left, was)]];
  let ended = null, again = false;
  const near = () => Math.abs(was - row.amount) <= small;
  for (const r of readings.filter(x => x.date > start.date)) {
    const moved = r.balance - was, still = left > 0;
    was = +r.balance;
    if (moved <= small) left += moved;
    if (left <= small || was < 1) left = 0;
    if (still && !left && !near()) ended = r.date;
    again = !!ended && near() && (again || r.date <= BU.addDays(ended, PENDING_DAYS));
    days.push([r.date, Math.min(left, was)]);
  }
  return Object.assign({ left, again, days }, row);
}
function landing(o, row) {
  const banks = o.accounts.filter(a => a.active !== false && (a.bucket === 'cash' || a.bucket === 'card')).map(a => a.id), last = BU.addDays(row.date, PENDING_DAYS), of = {};
  for (const b of o.balances) if (banks.includes(b.account) && b.date <= last) (of[b.account] = of[b.account] || []).push(b);
  for (const id of Object.keys(of)) of[id].sort((a, b) => (a.date < b.date ? -1 : 1));
  const on = (id, day) => (of[id] || []).filter(b => b.date <= day).pop(), days = [...new Set(Object.values(of).flat().map(b => b.date))].filter(d => d >= BU.addDays(row.date, -PENDING_DAYS)).sort();
  const paid = (o.transactions || []).concat((o.deposits || []).filter(x => !(o.transactions || []).some(t => t.account === x.account && t.date === x.date && cents(t.amount) === -cents(x.amount))).map(x => ({ account: x.account, date: x.date, amount: -x.amount })));
  const ways = [[banks, paid]].concat(row.account ? [[[row.account], paid.concat(((o.lastImport.coverage || {}).moves || []).filter(m => m !== row.listed))]] : []);
  let unsure = o.lastImport.asOf > last;
  for (const day of days.filter(d => d >= row.date)) {
    let here = false, notYet = false;
    for (const base of days.filter(d => d < day).slice(-STRETCHES)) for (const [ids, rows] of ways) {
      if (ids.some(id => on(id, day) && !on(id, base))) continue;
      const total = d => ids.reduce((a, id) => a + +(on(id, d) || { balance: 0 }).balance, 0), fell = total(base) - total(day), known = rows.filter(t => ids.includes(t.account) && t.date > BU.addDays(base, -POSTING_DAYS) && t.date <= day);
      const flat = addsUpTo(fell, known, SAME_READING * 100), rose = addsUpTo(fell + row.amount, known, SAME_READING * 100);
      if (rose && flat === false) here = true;
      if (flat && rose === false) notYet = true;
    }
    if (here && !notYet) return { landed: day, unsure: false };
    if (here || !notYet) unsure = true;
  }
  return { landed: null, unsure };
}
function lessCash(H, x, off) {
  if (!H) return H;
  const row = H.holdings.find(h => h.account === x.at.id && IV.isCash(h)) || { account: x.at.id, ticker: 'SPAXX', name: 'Cash (money market)', type: 'cash', cash: true, price: 1, qty: 0 };
  const key = `${row.account}/${row.ticker}`, pts = (H.qty || {})[key] || [], held = d => (pts.filter(p => p[0] <= d).pop() || [d, 0])[1], qty = r2(row.qty - off('9999'));
  const days = [...new Set(x.days.concat(pts).map(p => p[0]).concat(x.landed).filter(d => d >= x.landed))].sort();
  return Object.assign({}, H, { holdings: H.holdings.filter(h => h !== row).concat(qty ? [Object.assign({}, row, { qty, value: qty })] : []), qty: Object.assign({}, H.qty, { [key]: pts.filter(p => p[0] < x.landed).concat(days.map(d => [d, r2(held(d) - off(d))])) }) });
}
const readings = (o, id) => o.balances.filter(b => b.account === id).sort((a, b) => (a.date < b.date ? -1 : 1));
const saleHits = o => saleRows(o).map(r => stillShown(r, readings(o, r.at.id))).filter(Boolean);
function settleSale(o) {
  const hits = saleHits(o).map(h => Object.assign(h, landing(o, h)));
  const chosen = hits.filter(h => h.sure && o.chosenOn && h.date >= o.chosenOn), one = chosen.length === 1 ? chosen[0] : null, x = one && one.landed ? one : null;
  const maybe = hits.filter(h => h !== x && (h.landed || h.unsure)), twice = maybe.find(h => h.left) || hits.find(h => (h.landed || h.unsure) && h.again), sale = one && { date: one.date, landed: one.landed, amount: one.amount, account: one.account, label: one.at.name };
  const say = more => Object.assign({}, o.lastImport, { coverage: Object.assign({}, o.lastImport.coverage, more) }), what = h => [(h.at.bank || {}).institution, BU.fmt(h.amount), BU.label(h.date)];
  const mayBeTwice = h => { const [who, much, day] = what(h); return { saleNote: `The ${much} from ${who} that landed in your bank on ${day} may be counted twice, because ${who} ${h.left ? 'still shows it' : 'shows it again'}. This clears up by itself when ${who} catches up.` }; };
  if (!x) return sale || twice ? Object.assign({}, o, { lastImport: say(Object.assign(sale ? { sale } : {}, twice ? mayBeTwice(twice) : {})) }) : o;
  const [who, much, day] = what(x), off = d => (d < x.landed ? 0 : x.days.filter(p => p[0] <= d).pop()[1]);
  const shown = readings(o, x.at.id).filter(r => r.date <= x.landed).pop(), unread = shown.date < x.landed ? [Object.assign({}, shown, { date: x.landed })] : [];
  const less = keys => r => (off(r.date) ? Object.assign({}, r, Object.fromEntries(keys.map(k => [k, r2(r[k] - off(r.date))]))) : r), brokerage = less(['balance']);
  return Object.assign({}, o, {
    balances: o.balances.concat(unread).map(r => (r.account === x.at.id ? brokerage(r) : r)), netWorth: o.netWorth.map(less(['brokerage', 'net_worth'])), holdings: lessCash(o.holdings, x, off),
    lastImport: say(Object.assign({ sale }, twice ? mayBeTwice(twice) : x.left ? { saleNote: `${who} still shows the ${much} that landed in your bank on ${day}. Pepper counts it once, in your cash, until ${who} catches up.` } : {})),
  });
}

const HUB_SERIES = { 'profile/balances': 'balances', 'profile/net-worth': 'netWorth', 'budgets/actuals': 'actuals', 'budgets/daily': 'daily', 'budgets/transactions': 'transactions' };
const fromHub = H => ({ docs: H.docs, expenses: H.expenses, series: Object.fromEntries(Object.entries(HUB_SERIES).map(([k, n]) => [n, Array.isArray(H.series[k]) ? H.series[k] : []])) });

function load(S, data) {
  const doc = k => (data.docs || {})[k], series = n => ((data.series || {})[n]) || [];
  S.models = {};
  const decisions = (Array.isArray(doc('decisions')) ? clone(doc('decisions')) : []).map(d => Object.assign(d, { summary: summaryOf(d, doc(`decision/${d.id}`)) }));
  const history = doc('budgets/history'), deposits = doc('budgets/deposits') || {}, bills = doc('budgets/bills') || {};
  const eventsDoc = doc('plans/events'), assumptions = doc('profile/assumptions'), lastImport = doc('imports/banks');
  S.history = history && history.months ? history : null;
  S.expenses = Array.isArray(data.expenses) ? data.expenses : [];
  S.transactions = series('transactions');
  S.deposits = deposits.deposits || [];
  S.connections = doc('imports/connections') || null;
  S.rewardsDoc = doc('profile/rewards') || null;
  S.rewardsRows = doc('imports/rewards') || null;
  S.alertsDoc = Object.assign({ dismissed: {} }, doc('profile/alerts') || {});
  S.alertsDoc.dismissed = S.alertsDoc.dismissed || {};
  S.bills = S.billsRaw = bills.bills || [];
  S.eventsDoc = eventsDoc && eventsDoc.plan ? clone(eventsDoc) : { plan: { events: [] } };
  S.events = storedEvents(S);
  S.taxPayments = OV.returnPayments(S.events, deposits.taxPayments);
  S.reminders = S.eventsDoc.plan.reminders || [];
  markEnvelopes(S.expenses, S.events);
  S.assumptions = assumptions && assumptions.investReturn != null ? assumptions : null;
  S.path = BU.basePath(decisions);
  const periods = doc('budgets/periods');
  Object.assign(S, {
    decisions, me: doc('profile/me') || {}, accounts: doc('profile/accounts') || { accounts: [] }, balances: series('balances'), netWorth: series('netWorth'),
    actuals: series('actuals'), catMap: doc('budgets/category-map') || { categories: [] }, periods: periods && periods.plan ? clone(periods) : { plan: { periods: [] } },
    daily: series('daily'), lastImport: lastImport && lastImport.asOf ? lastImport : null,
  });
  S.accounts.accounts = S.accounts.accounts || [];
  S.taxYears = Object.keys(data.docs || {}).map(k => (k.match(/^taxes\/(\d{4})\/inputs$/) || [])[1]).filter(Boolean).sort();
  const lots = doc('profile/lots'), fidelity = doc('profile/fidelity'), holdings = doc('imports/holdings');
  S.lotsDoc = lots && lots.plan ? lots : null;
  S.fidelityDoc = fidelity && fidelity.plan ? fidelity : { savedAt: null, plan: null };
  const asRead = holdings && holdings.holdings ? holdings : null;
  const review = doc('imports/review') || null;
  UNFILED.set(S, (review && review.ask) || []);
  const settled = settleSale({ accounts: S.accounts.accounts, balances: S.balances, netWorth: S.netWorth, lastImport: S.lastImport, holdings: asRead, periods: periodList(S), overrides: doc('budgets/txn-overrides'), review, transactions: S.transactions, deposits: S.deposits, chosenOn: saleChosenOn(decisions, doc) });
  Object.assign(S, { balances: settled.balances, netWorth: settled.netWorth, lastImport: settled.lastImport, holdingsDoc: settled.holdings });
  S.inv = null;
  delete S.invError;
  if (S.holdingsDoc) {
    const invOf = H => IV.model({ holdings: H, lots: S.lotsDoc && S.lotsDoc.plan, fidelity: S.fidelityDoc.plan, accounts: S.accounts.accounts, today: S.today });
    try { S.inv = invOf(S.holdingsDoc); if (S.holdingsDoc !== asRead) S.inv.dividends = invOf(asRead).dividends; }
    catch (e) { S.invError = e.message; }
  }
  S.sales = [];
  for (const y of S.taxYears) takeTax(S, y, doc(`taxes/${y}/inputs`), doc(`taxes/${y}/estimate`));
  S.taxYear = S.taxYears[S.taxYears.length - 1] || null;
  for (const d of S.decisions) {
    try { takeDecision(S, d, doc(`decision/${d.id}`) || {}, doc(`plan/${d.id}`) || {}); } catch (e) { failedModel(d, S.models[d.id], e); }
  }
  return S;
}
function takeDecision(S, d, def, saved) {
  const M = S.models[d.id] = def.type === 'cashflow' ? { flow: true, defaults: def.plan || {} } : {};
  if (!def.plan) throw new Error('Its terms are missing.');
  if (M.flow) {
    M.options = Object.entries(def.plan.paths || {}).map(([key, X]) => ({ key, name: X.name }));
    S.plans[d.id] = withSavedPaths(def, saved);
    return;
  }
  M.defaults = DE.normalize(def.plan);
  S.plans[d.id] = withShared(S, d, mergeDeep(DE.clone(M.defaults), saved.plan || {}), M.defaults);
  simulateDecision(S, d.id);
}

function refreshPlannedPeriods(S) {
  const today = S.today, d = baseDecision(S), M = modelOf(S, d), key = d && (d.decided || d.base);
  S.bills = BU.billsUntilMove(S.billsRaw, M && M.shared.options[key] && DE.moveMonth(M.shared.options[key]));
  let list = (S.periods.plan.periods || []).filter(p => !p.virtual), followed = false;
  if (M) {
    list = list.map(p => {
      const O = p.follow && p.follow.decision === d.id && M.shared.options[p.follow.option];
      const q = O ? BU.followDecision(p, (k, y) => DE.costsFor(M.shared, p.follow.option, k, y).prof, kindsFor(O), today, S.bills) : p;
      if (q !== p && JSON.stringify(q.plans[0].budgets) !== JSON.stringify(p.plans[0].budgets)) followed = true;
      return q;
    });
  }
  const O = M && M.shared.options[key], sim = M && M.sims[key];
  let planned = [];
  if (O && sim && O.start) {
    const cover = list.find(p => p.start <= O.start && p.end >= O.start);
    const from = cover ? BU.addDays(cover.end, 1) : O.start;
    const after = list.filter(p => p.start >= from), lastEnd = list.map(p => p.end).sort().pop() || from;
    const prev = list.slice().sort((a, b) => (a.start < b.start ? -1 : 1)).filter(p => p.start <= from).pop() || {};
    planned = BU.monthlyPeriods({
      from, until: [BU.addDays(today, 45), lastEnd, `${goalYearOf(O)}-12-01`].sort().pop(), min: 2 + after.length, key, decision: d.id, payLabel: `${O.name} pay`, name: O.name, matchName: O.name,
      payOf: payOfOption(M, key), payParts: payPartsOfOption(M, key), payStart: O.start, vests: vestsOfOption(M, key), investOf: investOfOption(M, key),
      profileOf: (k, y) => DE.costsFor(M.shared, key, k, y).prof, kindOf: kindsFor(O), bills: S.bills,
      weights: prev.weights,
      note: `Planned from ${d.title}: ${O.name}’s living costs, take-home pay, stock sold at vest, and what goes to your Roth IRA and taxable brokerage. It’s saved as a period of its own when it starts, or when you change it.`,
    }).filter(v => !list.some(p => p.start <= v.end && p.end >= v.start));
  }
  const started = planned.filter(p => p.start <= today);
  for (const p of started) delete p.virtual;
  S.periods.plan.periods = list.concat(planned).sort((a, b) => (a.start < b.start ? -1 : 1));
  return started.length || followed ? list.concat(started) : null;
}

function startsAfterThePlansJob(S, M) {
  const day = FC.firstPayday(periodList(S));
  return !!day && Object.values(M.shared.options).some(O => O.start > day);
}
function settle(S, simulate) {
  simulate = simulate || (id => simulateDecision(S, id));
  const again = which => { for (const d of S.decisions) { const M = S.models[d.id]; if (M && !M.flow && !M.error && (!which || which(M))) simulate(d.id); } };
  S.events = planEvents(S);
  let changed = refreshPlannedPeriods(S);
  if (changed) { again(); changed = refreshPlannedPeriods(S) || changed; }
  for (let round = 0; round < 3; round++) {
    const sales = plannedSales(S);
    if (JSON.stringify(sales) === JSON.stringify(S.sales)) break;
    S.sales = sales;
    again();
    for (const y of S.taxYears) followTax(S, y);
    changed = refreshPlannedPeriods(S) || changed;
  }
  again(M => startsAfterThePlansJob(S, M));
  for (const y of S.taxYears) followTax(S, y);
  return changed;
}

function planGoal(S) {
  const d = baseDecision(S), M = modelOf(S, d), key = d && (d.decided || d.base), sim = M && key && M.sims[key];
  if (!sim) return null;
  const Y = DE.savingsYear(sim, goalYearOf(M.shared.options[key]));
  if (!Y) return null;
  return Object.assign({}, Y, { decision: d.id, title: d.title, option: key, name: M.shared.options[key].name, date: `${Y.year}-12-31`, vests: vestsOfOption(M, key).filter(v => v.date.startsWith(String(Y.year))) });
}

const openingFor = (S, timeline, day) => {
  let F = timeline.F;
  if (!F || day > F.until) F = FC.run(forecastCtx(S), { until: day, assumptions: S.assumptions || {} });
  const x = F && FC.on(F, BU.addDays(day, -1)); return x ? x.cash : null;
};
const flowDecisions = S => S.decisions.filter(x => !isArchived(x) && S.models[x.id] && S.models[x.id].flow && !S.models[x.id].error);
function firstFlow(S, flowModel) {
  for (const d of flowDecisions(S)) { const m = flowModel(d.id); if (m && m.C) return { d, m }; }
  return { d: null, m: flowModel(null) };
}
const bankRun = (S, flowModel) => {
  const { d, m } = firstFlow(S, flowModel), C = m && m.C, chosen = C && d && d.decided && C.paths[d.decided];
  return !C ? null : chosen ? chosen.R.after || chosen.R : C.none;
};

const latestBalances = S => { const by = {}; for (const r of S.balances) if (!by[r.account] || r.date > by[r.account].date) by[r.account] = r; return by; };
function gainTax(S, year, g, sim, M) {
  const lt = +g.lt || 0, st = +g.st || 0;
  if (!lt && !st) return 0;
  const t = S.tax[year];
  if (t && t.inputs) {
    try {
      const base = T.withoutPlanned(t.inputs), I = clone(base), oi = I.otherIncome = I.otherIncome || {};
      for (const [k, part] of Object.entries(GAIN_INPUTS)) oi[k] = Object.assign({}, oi[k], { amount: (+(oi[k] || {}).amount || 0) + (part === 'lt' ? lt : st) });
      return netOf(T.estimateReturn(base)) - netOf(T.estimateReturn(I));
    } catch (e) {  }
  }
  const rows = sim ? sim.rows.filter(r => r.year === year && !r.lead) : [];
  if (!rows.length || !M || !M.shared) return null;
  const wages = rows.reduce((a, r) => a + r.wages, 0), pretax = rows.reduce((a, r) => a + r.k401, 0), inCity = rows.filter(r => r.inCity).reduce((a, r) => a + r.wages, 0);
  const R = T.investRates(year, wages, pretax, wages > 0 ? inCity / wages : 0, +M.shared.global.bracketIndex || 0, 0, DE.workStateOf(M.shared.options[sim.which]));
  return lt * R.ltcg + st * R.ord;
}
function flowCtx(S, id) {
  const M = id == null ? null : S.models[id];
  if ((id != null && !(M && M.flow)) || !S.balances.length) return null;
  const today = S.today, d = baseDecision(S), BM = modelOf(S, d), key = d && (d.decided || d.base), O = BM && key ? BM.shared.options[key] : null;
  const until = [BU.addDays(today, 150), O && O.start ? BU.addDays(O.start, 60) : today].sort().pop();
  const periods = periodList(S), li = S.lastImport || {}, bal = latestBalances(S);
  const value = S.accounts.accounts.filter(a => a.active !== false && a.bucket === 'brokerage').reduce((s, a) => s + (bal[a.id] ? +bal[a.id].balance : 0), 0);
  const inputs = S.taxYear && S.tax[S.taxYear] ? S.tax[S.taxYear].inputs : null, hysa = (li.interestAccounts || [])[0];
  const sim = BM && key ? BM.sims[key] : null;
  return {
    today, until, forecast: FC.run(Object.assign(forecastCtx(S), { sales: [] }), { until, assumptions: S.assumptions || {} }),
    accounts: S.accounts.accounts, balances: S.balances, coverage: li.coverage || {}, statements: li.statements || [], transactions: S.transactions,
    periods, events: S.events, lastImport: S.lastImport, limits: li.limits || {},
    brokerage: { value: r2(value), lots: S.inv ? IV.saleLots(S.inv) : null },
    filedOn: inputs && inputs.filed ? inputs.filed : null, deposits: S.deposits, taxPayments: S.taxPayments,
    assumptions: Object.assign({}, S.assumptions || {}, hysa && hysa.apy ? { cashApy: hysa.apy } : {}),
    taxOnGain: (y, g) => gainTax(S, y, g, sim, BM),
  };
}
function plannedSales(S) {
  const saleOf = d => {
    const ctx = flowCtx(S, d.id), sale = ctx && CF.plannedSale(ctx, S.plans[d.id], d.decided);
    return sale && Object.assign(sale, { id: `sale:${d.id}`, decision: d.id, from: `${d.title}: ${S.plans[d.id].paths[d.decided].name}` });
  };
  return flowDecisions(S).filter(d => d.decided).map(d => {
    try { return saleOf(d); } catch (e) { failedModel(d, S.models[d.id], e); return null; }
  }).filter(Boolean).sort((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : 0)).slice(0, 1);
}
function flowModel(S, id, plan) {
  const { error } = S.models[id] || {};
  if (error) throw new Error(error);
  const ctx = flowCtx(S, id);
  return ctx && { C: CF.compare(ctx, plan || S.plans[id] || {}), ctx };
}
const flowError = (S, id) => { try { flowModel(S, id); return null; } catch (e) { return reasonOf(e); } };
function whyBroken(S, id, flowModel) {
  const M = S.models[id];
  if (!M || M.error || !M.flow) return (M && M.error) || null;
  const m = flowModel(id);
  return m ? m.error || null : flowError(S, id);
}
const brokenSimulations = (S, flowModel) => S.decisions.filter(d => !isArchived(d)).map(d => ({ id: d.id, title: d.title, inPlan: d === baseDecision(S), error: whyBroken(S, d.id, flowModel) })).filter(x => x.error);
function flowAlerts(S, flowModel) {
  const out = [], sims = flowDecisions(S).filter(d => (flowModel(d.id) || {}).C);
  for (const d of sims.length ? sims : [{ id: null, title: 'Cash flow' }]) {
    const m = flowModel(d.id), C = m && m.C;
    if (!C || !C.none.sum.need) continue;
    const chosen = d.decided && C.paths[d.decided];
    out.push({ id: d.id || 'ahead', title: d.title, page: !d.id, need: C.none.sum.need, low: C.none.sum.low, cushion: C.none.settings.cushion,
      chosen: chosen ? { key: chosen.key, name: chosen.name, short: chosen.short, blocked: chosen.blocked, low: chosen.after && chosen.after.low } : null,
      best: C.best ? { key: C.best.key, name: C.best.name, cost: C.best.cost } : null });
  }
  return out;
}

const rewards = S => { const d = S.rewardsDoc; return d && ((d.programs || []).length || (d.credits || []).length) ? RW.estimate({ doc: d, rows: S.rewardsRows, accounts: S.accounts.accounts, expenses: S.expenses, today: S.today }) : null; };

const preTaxIra = S => { const by = latestBalances(S); return S.accounts.accounts.filter(a => a.bucket === 'ira' && a.active !== false && by[a.id]).reduce((t, a) => t + Math.max(0, +by[a.id].balance), 0); };
function iraRoutes(S, live, M, sim) {
  const G = M.shared.global, idx = +G.bracketIndex || 0, P = preTaxIra(S), out = {};
  for (const y of S.taxYears) {
    const F = (live.taxResult(y) || {}).federal;
    if (F) out[y] = T.iraRoute(+y, F.agi - F.rothConversion + F.studentLoanInterestDeduction, +G.iraAnnual || 0, idx, P);
  }
  for (const a of sim ? sim.annual : []) out[a.year] = T.iraRoute(a.year, a.iraRoute.magi, a.ira, idx, P);
  return out;
}
function alerts(S, live) {
  const year = S.taxYear, li = S.lastImport || {}, d = baseDecision(S), M = modelOf(S, d), key = d && (d.decided || d.base);
  const O = M && key && M.shared.options[key];
  return AL.alerts({
    today: S.today, statements: li.statements, balances: S.balances, accounts: S.accounts.accounts, coverage: li.coverage, notes: li.notes,
    now: live.now, figures: live.figures, pullError: live.pullError, daily: S.daily, transactions: S.transactions, events: S.events, path: S.path, A: live.A, bills: S.bills, expenses: S.expenses,
    tax: year ? { year, inputs: S.tax[year].inputs, result: live.taxResult(year), deposits: S.deposits, taxPayments: S.taxPayments } : null,
    plan: O ? { name: O.name, start: O.start, iraAnnual: +M.shared.global.iraAnnual || 0, ira: iraRoutes(S, live, M, M.sims[key]), k401Annual: +O.k401Annual || 0, health: O.health || null } : null,
    cashflow: flowAlerts(S, live.flowModel), broken: brokenSimulations(S, live.flowModel), connections: S.connections, rewards: live.rewards(),
    dismissed: S.alertsDoc.dismissed,
  });
}

function cashFlow(S, timeline) {
  const M = timeline.M, key = timeline.baseKey, sim = M && key && M.sims[key], O = sim && M.shared.options[key], li = S.lastImport || {};
  return FL.months({
    today: timeline.today, actuals: S.actuals, income: li.incomeByMonth || {}, through: (li.coverage || {}).transactionsThrough || null, history: S.history,
    forecast: timeline.F, model: sim ? { rows: sim.rows, name: O.name, hold: M.shared.global.rsuHandling === 'hold' } : null,
  });
}

function build(data, opt) {
  opt = opt || {};
  const today = opt.today, S = load({ today, plans: {}, models: {}, tax: {} }, data);
  settle(S);

  let timeline = null;
  const TL = () => timeline || (timeline = netWorthTimeline(S));
  function taxResult(year) {
    const t = S.tax[year];
    if (!t) return null;
    if (t.result === undefined) { try { t.result = T.estimateReturn(t.inputs); } catch (e) { t.result = null; t.error = e.message; } }
    return t.result;
  }
  const flows = {};
  function flowModelOnce(id) {
    if (flows[id] !== undefined) return flows[id];
    try { return (flows[id] = flowModel(S, id)); } catch (e) { return (flows[id] = { error: reasonOf(e) }); }
  }
  let rewardsMemo;
  const rewardsOnce = () => (rewardsMemo !== undefined ? rewardsMemo : (rewardsMemo = rewards(S)));

  const currentPeriod = (list, day) => list.find(p => p.start <= day && day <= p.end) || list.filter(p => p.start > day).sort((a, b) => (a.start < b.start ? -1 : 1))[0] || list[list.length - 1] || null;
  function analyzePeriod(p) {
    const list = periodList(S), prev = list.filter(x => x.end < p.start).sort((a, b) => (a.end < b.end ? -1 : 1)).pop();
    return BU.analyze(p, {
      rows: S.daily, balances: S.balances, accounts: S.accounts.accounts, categories: CATS(S), transactions: S.transactions,
      coverage: (S.lastImport && S.lastImport.coverage) || {}, today, previousGoal: prev ? prev.cashGoal : 0,
      events: S.events, path: S.path, periods: list, deposits: S.deposits, bills: S.bills, lastImport: S.lastImport,
      openingForecast: openingFor(S, TL(), p.start),
      bankRun: () => bankRun(S, flowModelOnce),
    });
  }
  const paceOf = l => { const tol = Math.max(5, 0.03 * Math.abs(l.budget)); return l.pace > tol ? 'over' : l.pace < -tol ? 'under' : 'on'; };
  function budgetSummary(id) {
    const list = periodList(S), p = id ? list.find(x => x.id === id) : currentPeriod(list, today);
    if (!p) return null;
    const A = analyzePeriod(p);
    return { period: p, A, warnings: A.flags.filter(f => f.level === 'warn'), over: A.lines.filter(l => paceOf(l) === 'over') };
  }
  function alertsNow() {
    const bs = budgetSummary();
    return alerts(S, { A: bs && bs.A, now: Date.now(), pullError: null, taxResult, flowModel: flowModelOnce, rewards: rewardsOnce });
  }

  return {
    S, today, baseDecision: () => baseDecision(S), modelOf: d => modelOf(S, d), timeline: TL, planGoal: () => planGoal(S), budgetSummary, analyzePeriod, paceOf, currentPeriod, periods: () => periodList(S),
    flowModel: flowModelOnce, flowAlerts: () => flowAlerts(S, flowModelOnce), alerts: alertsNow, rewards: rewardsOnce, cashFlow: () => cashFlow(S, TL()), taxResult, latestBalances: () => latestBalances(S), startBalances: () => FC.startBalances(forecastCtx(S)), forecastCtx: path => forecastCtx(S, path),
  };
}

const api = {
  build, load, fromHub, summaryOf, handoffFor, planEvents, mergeDeep, isArchived, kindsFor, netOf, partsOfBal, baseDecision, forecastCtx,
  payOfOption, payPartsOfOption, vestsOfOption, investOfOption, withShared, simulateDecision, refreshPlannedPeriods, settle, planGoal,
  netWorthTimeline, bankInterest, bankDividends, fidelityConversion, applyBankInterest, applyBankDividends, applyFidelityConversion, brokerageGains, applyBrokerageGains, FOLLOWED, retakeTax, plannedSales, saleChosenOn, saleRows, saleHits, settleSale, PENDING_DAYS,
  openingFor, bankRun, latestBalances, flowModel, firstFlow, flowError, reasonOf, flowAlerts, rewards, alerts, cashFlow,
};
if (node) module.exports = api; else root.PepperState = api;
})(typeof window !== 'undefined' ? window : globalThis);
