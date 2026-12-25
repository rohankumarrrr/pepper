(function (root) {
'use strict';

const node = typeof module !== 'undefined' && module.exports && typeof require === 'function';
const B = node ? require('./budget.js') : root.Budget;
const Ev = node ? require('./events.js') : root.Events;

const r2 = v => Math.round(v * 100) / 100;
const INVEST = { roth: 'roth', brokerage: 'brokerage', k401: 'k401', ira: 'k401' };
const KEYS = ['cash', 'roth', 'brokerage', 'k401', 'loan'];
const nwOf = b => b.cash + b.roth + b.brokerage + b.k401 + b.loan;
const snap = b => { const o = {}; for (const k of KEYS) o[k] = r2(b[k]); o.nw = r2(nwOf(b)); return o; };

const periodOn = (periods, day) => periods.find(p => p.start <= day && day <= p.end) || null;
const paybackLabel = e => `${e.payback.from || 'Paid back'}: ${e.payback.for || e.label}`;

function startBalances(ctx) {
  const accounts = (ctx.accounts && ctx.accounts.accounts) || ctx.accounts || [];
  const latest = B.latestBalances(ctx.balances || []);
  const cash = B.cashOf(latest, accounts);
  const cashIds = new Set(cash.rows.map(r => r.id));
  const cov = (ctx.lastImport && ctx.lastImport.coverage) || ctx.coverage || {};
  const pendingAdj = r2(-(cov.pending || []).filter(x => cashIds.has(x.account) && x.inBalance === false).reduce((a, x) => a + (+x.net || 0) + (+x.transit || 0), 0));
  const b = { cash: cash.total + pendingAdj, roth: 0, brokerage: 0, k401: 0, loan: 0 };
  let asOf = null;
  for (const a of accounts) {
    if (a.active === false || !latest[a.id]) continue;
    const k = INVEST[a.bucket] || (a.bucket === 'loan' ? 'loan' : null);
    if (k) b[k] += +latest[a.id].balance;
  }
  for (const a of accounts) if (a.active !== false && latest[a.id] && (!asOf || latest[a.id].date > asOf)) asOf = latest[a.id].date;
  return { b, pendingAdj, asOf };
}

function run(ctx, opt) {
  const today = ctx.today, until = opt.until, path = ctx.path || {};
  const events = ctx.events || [];
  const periods = (ctx.periods || ((ctx.doc && ctx.doc.plan) || {}).periods || []).slice().sort((a, b) => (a.start < b.start ? -1 : 1));
  const A = opt.assumptions || {};
  const apyDay = (+A.cashApy || 0) / 100 / 365;
  const growDay = Math.pow(1 + (+A.investReturn || 0) / 100 / 12, 12 / 365);
  const gapDay = (+opt.gapMonthly || 0) * 12 / 365;

  const S = startBalances(ctx), bal = Object.assign({}, S.b);
  let start = snap(bal);
  const IA = ((ctx.lastImport || {}).interestAccounts || []).filter(a => a.monthlyRate > 0 && a.balance > 0);
  const iaBal = IA.reduce((a, x) => a + x.balance, 0);
  const iaRate = iaBal ? IA.reduce((a, x) => a + x.balance * x.monthlyRate, 0) / iaBal : 0;
  const iaDay = Math.pow(1 + iaRate, 12 / 365) - 1, iaGap = iaBal - S.b.cash;
  const lastDay = B.addDays(until, -1);
  const N = Math.max(0, B.span(today, lastDay) - 1);

  const spend = new Map(), spendBy = new Map(), items = [];
  const addSpend = (d, v, by) => {
    spend.set(d, (spend.get(d) || 0) + v);
    const w = Object.entries(by || {}).filter(([, x]) => x > 0), t = w.reduce((a, [, x]) => a + x, 0), o = spendBy.get(d) || {};
    for (const [k, x] of t > 0 ? w : [['other', 1]]) o[k] = (o[k] || 0) + v * x / (t || 1);
    spendBy.set(d, o);
  };
  const gapBy = opt.gapProfile || null;
  const item = (date, label, amount, kind, id, to, taken) => { if (Math.abs(amount) >= 0.005 && date < until) items.push({ date: date < today ? today : date, label, amount: r2(amount), kind, id, to, taken }); };
  const reserveItem = (r, date, left) => (r.invest ? item(date, r.label, -left, 'invest', r.id, INVEST[r.invest] || 'brokerage') : item(date, r.label, -left, 'reserve', r.id));
  const covered = [];

  const P0 = periodOn(periods, today);
  let A0 = null, transit = 0;
  if (P0) {
    A0 = B.analyze(P0, Object.assign({}, ctx, { rows: ctx.rows || ctx.daily || [], accounts: (ctx.accounts && ctx.accounts.accounts) || ctx.accounts, coverage: (ctx.lastImport && ctx.lastImport.coverage) || ctx.coverage || {}, events, path }));
    if (A0.now.cash.ledger != null) { transit = r2(A0.now.cash.ledger - A0.now.cash.fromBalances); if (transit) { bal.cash = r2(bal.cash + transit); start = snap(bal); } }
    const after = A0.after, first = A0.through ? B.addDays(A0.through, 1) : P0.start;
    const due = [].concat(...A0.lines.map(l => (l.bills || []).filter(b => b.date >= first)));
    for (const b of due) item(b.date, b.name, -b.amount, 'bill', `${b.key}:${b.date}`);
    const left = Math.max(0, A0.totals.left - due.reduce((a, b) => a + b.amount, 0));
    const leftBy = Object.fromEntries(A0.lines.map(l => [l.key, l.left - (l.bills || []).filter(b => b.date >= first).reduce((a, b) => a + b.amount, 0)]));
    for (let k = 0; k < after; k++) { const d = B.addDays(first, k); addSpend(d < today ? today : d, left / after, leftBy); }
    for (const r of A0.reserves) if (r.left > 0) reserveItem(r, r.date || P0.end, r.left);
    for (const r of A0.reserves) if (r.owed > 0) item(r.payback.by || P0.end, paybackLabel(r), r.owed, 'incoming', r.id + ':payback');
    for (const x of A0.incoming) if (x.kind !== 'interest') item(x.date || today, x.label, B.stillToCome(x), 'incoming', x.id);
    covered.push({ id: P0.id, label: P0.label, from: today, to: P0.end });
  }
  for (const P of periods) {
    if (P.start <= today || P.start >= until) continue;
    const R = B.resolvePeriod(P, events, path, today);
    const plans = (R.plans || []).slice().sort((a, b) => (a.at < b.at ? -1 : 1)), cur = plans[plans.length - 1];
    const total = cur ? Object.values(cur.budgets || {}).reduce((a, v) => a + (+v || 0), 0) : 0;
    const from = cur && cur.at > P.start ? cur.at : P.start, n = B.span(from, P.end);
    const due = B.billsIn(ctx.bills, from, P.end).filter(b => cur && +(cur.budgets || {})[b.key] > 0);
    for (const b of due) item(b.date, b.name, -b.amount, 'bill', `${b.key}:${b.date}`);
    const rest = Math.max(0, total - due.reduce((a, b) => a + b.amount, 0));
    const restBy = Object.fromEntries(Object.entries((cur && cur.budgets) || {}).map(([k, v]) => [k, (+v || 0) - due.filter(b => b.key === k).reduce((a, b) => a + b.amount, 0)]));
    for (let k = 0; k < n; k++) addSpend(B.addDays(from, k), rest / n, restBy);
    for (const r of R.reserves || []) {
      const back = r.payback ? Math.max(0, +r.payback.amount || 0) : 0;
      reserveItem(r, r.date || P.end, Math.max(0, (+r.total || 0) - (+r.spentBefore || 0)) + back);
      if (back) item(r.payback.by || P.end, paybackLabel(r), back, 'incoming', r.id + ':payback');
    }
    for (const x of R.incoming || []) item(x.date || P.start, x.label, B.stillToCome(x), 'incoming', x.id);
    covered.push({ id: P.id, label: P.label, from: P.start, to: P.end });
  }
  for (const s of ctx.sales || []) item(s.arrive, s.label, s.value, 'sale', s.id, 'brokerage', s.held);
  const brokerageGrowsAfter = (ctx.sales || []).map(s => s.arrive).sort().pop() || null;
  const uncovered = [];
  let gapFrom = null;
  for (let k = 1; k <= N; k++) {
    const d = B.addDays(today, k);
    const inside = periods.some(p => p.start <= d && d <= p.end);
    if (!inside) {
      if (!gapFrom) gapFrom = d;
      addSpend(d, gapDay, gapBy);
      for (const e of Ev.between(events, d, d, path, today)) {
        const back = e.payback ? Math.max(0, +e.payback.amount || 0) : 0;
        item(d, e.label, +e.amount - back, 'event', e.id);
        if (back) item(e.payback.by || d, paybackLabel(e), back, 'incoming', e.id + ':payback');
      }
    }
    if ((inside || k === N) && gapFrom) { const to = inside ? B.addDays(d, -1) : d; uncovered.push({ from: gapFrom, to, days: B.span(gapFrom, to) }); gapFrom = null; }
  }
  items.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  const days = [], months = [];
  let m = null;
  const monthOf = d => {
    const key = d.slice(0, 7);
    if (!m || m.ym !== key) { m = { ym: key, living: 0, livingBy: {}, events: [], interest: 0, growth: 0, end: null, earning: 0, days: 0 }; months.push(m); }
    return m;
  };
  for (let k = 0; k <= N; k++) {
    const d = B.addDays(today, k), mo = monthOf(d);
    const out = spend.get(d) || 0;
    bal.cash -= out; mo.living += out;
    for (const [k, v] of Object.entries(spendBy.get(d) || {})) mo.livingBy[k] = (mo.livingBy[k] || 0) + v;
    for (const x of items) if (x.date === d) { bal.cash += x.amount; if (x.to) bal[x.to] -= x.taken != null ? x.taken : x.amount; mo.events.push({ label: x.label, amount: x.amount, date: d, kind: x.kind, id: x.id }); }
    const earning = IA.length ? Math.max(0, bal.cash + iaGap) : Math.max(0, bal.cash);
    mo.earning += earning; mo.days++;
    if (k > 0) {
      const int = earning * (IA.length ? iaDay : apyDay);
      bal.cash += int; mo.interest += int;
      for (const key of ['roth', 'brokerage', 'k401']) { if (key === 'brokerage' && brokerageGrowsAfter && d <= brokerageGrowsAfter) continue; const g = bal[key] * (growDay - 1); bal[key] += g; mo.growth += g; }
    }
    const s = snap(bal);
    days.push(Object.assign({ date: d }, s));
    mo.end = s;
  }
  for (const x of months) {
    x.living = r2(x.living); x.interest = r2(x.interest); x.growth = r2(x.growth);
    for (const k of Object.keys(x.livingBy)) { x.livingBy[k] = r2(x.livingBy[k]); if (!x.livingBy[k]) delete x.livingBy[k]; }
    x.avgEarning = x.days ? r2(x.earning / x.days) : 0;
    x.interestPayment = IA.length ? r2(x.avgEarning * iaRate) : null;
    delete x.earning;
  }
  const at = days.length ? days[days.length - 1] : Object.assign({ date: lastDay }, start), { saleNote } = (ctx.lastImport && ctx.lastImport.coverage) || {};
  return Object.assign(saleNote ? { note: saleNote } : {}, {
    spend: Object.fromEntries(spend),
    from: today, until, path, asOf: S.asOf, pendingAdj: S.pendingAdj, transit, start, at: snap(at), days, months, items, covered, uncovered,
    assumptions: { cashApy: +A.cashApy || 0, investReturn: +A.investReturn || 0 }, period: A0 ? { id: P0.id, label: P0.label, end: P0.end, incoming: A0.incoming } : null,
    interest: IA.length ? { accounts: IA.map(a => a.account), balance: r2(iaBal), monthlyRate: iaRate, gap: r2(iaGap) } : null,
  });
}

function on(F, day) {
  if (day < F.from) return null;
  const d = F.days.find(x => x.date === day);
  return d || (day >= F.until ? F.at : null);
}

function handoff(F, date, firstYear) {
  const decEnd = `${firstYear - 1}-12-31`;
  if (date <= `${firstYear}-01-01` || F.from > decEnd) return null;
  const opening = on(F, decEnd);
  const lead = F.months.filter(x => x.ym >= `${firstYear}-01` && x.ym <= date.slice(0, 7)).map(x => ({
    ym: x.ym, living: x.living, interest: x.interest, growth: x.growth,
    events: x.events.map(e => ({ label: e.label, amount: e.amount })),
    end: x.end, partial: x.ym === date.slice(0, 7),
  }));
  const rest = F.months.filter(x => x.ym < `${firstYear}-01`);
  const restItems = [].concat(...rest.map(x => x.events));
  const restDays = B.span(B.addDays(F.from, 1), decEnd);
  return {
    date, at: F.at, opening: Object.assign({ date: decEnd }, opening), lead, start: Object.assign({ date: F.from }, F.start), asOf: F.asOf,
    rest: { days: restDays, months: restDays / (365 / 12), living: r2(rest.reduce((a, x) => a + x.living, 0)), items: restItems.map(e => ({ label: e.label, amount: e.amount })),
      events: r2(restItems.reduce((a, e) => a + e.amount, 0)), growth: r2(rest.reduce((a, x) => a + x.interest + x.growth, 0)) },
    uncovered: F.uncovered, covered: F.covered,
  };
}

const firstDay = x => (x.window ? x.window[0] : x.date);
function firstPayday(periods) { return periods.flatMap(p => p.incoming || []).filter(x => /^pay-/.test(x.id)).map(firstDay).sort()[0] || null; }
const upTo = (periods, day) => periods.filter(p => p.start < day).map(p => Object.assign({}, p, {
  incoming: (p.incoming || []).filter(x => !firstDay(x) || firstDay(x) < day), reserves: (p.reserves || []).filter(r => !r.invest || r.date < day),
}));

function forDecision(ctx, decision, options, opt) {
  const out = {}, periods = ctx.periods || [], planJob = firstPayday(periods), notStarted = planJob && planJob > ctx.today;
  const firstYear = +String(ctx.today).slice(0, 4) + 1;
  for (const o of options) {
    if (!o.start) continue;
    const path = Object.assign({}, ctx.path, { [decision]: o.key });
    const F = run(Object.assign({}, ctx, { path, events: (ctx.events || []).concat(o.payments || []) }, notStarted && o.start > planJob ? { periods: upTo(periods, planJob) } : {}), { until: o.start, assumptions: opt.assumptions, gapMonthly: opt.gapMonthly ? opt.gapMonthly(o.key) : 0, gapProfile: opt.gapProfile ? opt.gapProfile(o.key) : null });
    const H = handoff(F, o.start, firstYear);
    if (H) out[o.key] = Object.assign(H, { forecast: F });
  }
  return out;
}

const api = { run, on, handoff, forDecision, firstPayday, startBalances };
if (node) module.exports = api; else root.Forecast = api;
})(typeof window !== 'undefined' ? window : globalThis);
