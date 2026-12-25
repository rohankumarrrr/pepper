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

const accountsOf = ctx => (ctx.accounts && ctx.accounts.accounts) || ctx.accounts || [];
function startBalances(ctx) {
  const accounts = accountsOf(ctx);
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

const analyzeIn = (ctx, p, path, periods) => B.analyze(p, Object.assign({}, ctx, { rows: ctx.rows || ctx.daily || [], accounts: accountsOf(ctx), coverage: (ctx.lastImport && ctx.lastImport.coverage) || ctx.coverage || {}, events: ctx.events || [], path, periods: periods || ctx.periods || ((ctx.doc && ctx.doc.plan) || {}).periods }));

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
  const envelopes = new Set(), countedBefore = r => { const id = r.parent || r.id, seen = envelopes.has(id); if (r.envelope) envelopes.add(id); return seen; };
  const covered = [];

  const P0 = periodOn(periods, today);
  let A0 = null, transit = 0;
  if (P0) {
    A0 = analyzeIn(ctx, P0, path, periods);
    if (A0.now.cash.ledger != null) { transit = r2(A0.now.cash.ledger - A0.now.cash.fromBalances); if (transit) { bal.cash = r2(bal.cash + transit); start = snap(bal); } }
    const after = A0.after, first = A0.through ? B.addDays(A0.through, 1) : P0.start;
    const due = [].concat(...A0.lines.map(l => (l.bills || []).filter(b => b.date >= first)));
    for (const b of due) item(b.date, b.name, -b.amount, 'bill', `${b.key}:${b.date}`);
    const left = Math.max(0, A0.totals.left - due.reduce((a, b) => a + b.amount, 0));
    const leftBy = Object.fromEntries(A0.lines.map(l => [l.key, l.left - (l.bills || []).filter(b => b.date >= first).reduce((a, b) => a + b.amount, 0)]));
    for (let k = 0; k < after; k++) { const d = B.addDays(first, k); addSpend(d < today ? today : d, left / after, leftBy); }
    for (const r of A0.reserves) { countedBefore(r); if (r.left > 0) reserveItem(r, r.date || P0.end, r.left); }
    for (const r of A0.reserves) if (r.owed > 0) item(r.payback.by || P0.end, paybackLabel(r), r.owed, 'incoming', r.id + ':payback');
    for (const x of A0.incoming) if (x.kind !== 'interest') item(x.date || today, x.label, B.stillToCome(x), 'incoming', x.id);
    covered.push({ id: P0.id, label: P0.label, from: today, to: P0.end });
  }
  const cov = (ctx.lastImport && ctx.lastImport.coverage) || ctx.coverage || {}, rows = ctx.rows || ctx.daily || [];
  const rawThrough = cov.transactionsThrough || today;
  const through = A0 && A0.now.cash.ledger != null && rawThrough > P0.end ? P0.end : rawThrough;
  const tripState = new Map();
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
      if (countedBefore(r)) continue;
      const bctx = { daily: rows, transactions: ctx.transactions, events, path, periods, today, through };
      if (r.ownKey) {
        if (!tripState.has(r.id)) tripState.set(r.id, B.tripForecastState(events.find(x => x && x.id === r.id) || r, bctx));
        const slices = [...tripState.get(r.id).values()].filter(st => st.date >= P.start && st.date <= P.end);
        if (slices.length && slices.some(st => st.used)) {
          const grossLeft = r2(slices.reduce((a, st) => a + st.grossLeft, 0)), owed = r2(slices.reduce((a, st) => a + st.owed, 0));
          if (grossLeft >= 0.005) reserveItem(r, r.date || P.end, grossLeft);
          if (owed >= 0.005) item(r.payback.by || P.end, paybackLabel(r), owed, 'incoming', r.id + ':payback');
          continue;
        }
      }
      const back = r.payback ? Math.max(0, +r.payback.amount || 0) : 0;
      const before = B.spentBeforeOf(r, R, bctx), owed = Math.max(0, r2(back - B.paidBackBeforeOf(r, R, bctx)));
      reserveItem(r, r.date || P.end, B.setAside(r, before != null ? before : +r.spentBefore || 0) + owed);
      if (owed) item(r.payback.by || P.end, paybackLabel(r), owed, 'incoming', r.id + ':payback');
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
        if (countedBefore(e)) continue;
        const own = Ev.tripKey(e);
        if (own) {
          const pid = e.parent || e.id;
          if (!tripState.has(pid)) tripState.set(pid, B.tripForecastState(events.find(x => x && x.id === pid) || e, { daily: rows, transactions: ctx.transactions, events, path, periods, today, through }));
          const st = tripState.get(pid).get(e.id);
          if (st) {
            item(d, e.label, -st.grossLeft, 'event', e.id);
            if (st.owed) item(e.payback.by || d, paybackLabel(e), st.owed, 'incoming', e.id + ':payback');
            continue;
          }
        }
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

const dayBefore = day => B.addDays(day, -1);
const monthAfter = ym => B.addDays(`${ym}-01`, 32).slice(0, 7);
const readAsOpen = r => r.active !== false && r.active !== 'false';
const coverageOf = ctx => (ctx.lastImport && ctx.lastImport.coverage) || ctx.coverage || {};
function recordedDay(ctx, evening) {
  const rows = ctx.balances || [];
  if (!rows.length) return evening;
  const first = rows.reduce((d, r) => (r.date < d ? r.date : d), rows[0].date);
  return first > evening ? first : evening;
}
function recorded(ctx, evening) {
  const rows = ctx.balances || [];
  if (!rows.length) return null;
  const day = recordedDay(ctx, evening);
  const balances = rows.filter(r => r.date <= day), latest = B.latestBalances(balances), stillOpen = new Set(rows.filter(r => r.date >= day && readAsOpen(r)).map(r => r.account));
  const accounts = accountsOf(ctx).map(a => Object.assign({}, a, { active: a.active !== false || stillOpen.has(a.id) })), open = accounts.filter(a => a.active);
  const oldest = open.filter(a => latest[a.id]).map(a => latest[a.id].date).sort()[0];
  const firstRead = a => rows.filter(r => r.account === a.id).map(r => r.date).sort()[0], unread = open.filter(a => !latest[a.id] && firstRead(a)).map(a => ({ name: a.name || a.id, from: firstRead(a) }));
  const { b } = startBalances(Object.assign({}, ctx, { accounts, balances, lastImport: null, coverage: null })), onTheWay = r2(-((coverageOf(ctx).notInBalances || {})[day] || 0));
  b.cash += onTheWay;
  return Object.assign(snap(b), { day, oldest, unread, onTheWay });
}
const inParts = e => !!e && Array.isArray(e.payments) && e.payments.length > 0;
const partIn = (e, q) => !!q.paid && !e.expense && +q.amount > 0, partId = (e, k) => `${e.id}#${k + 1}`;
const partsIn = events => (events || []).filter(inParts).flatMap(e => e.payments.map((q, k) => ({ id: partId(e, k), received: partIn(e, q), markedOn: q.markedOn })));
const marksIn = (p, events) => new Map((p.incoming || []).concat(Object.entries(p.eventNotes || {}).map(([id, n]) => Object.assign({}, n, { id })), partsIn(events)).filter(x => x.received).map(x => [x.id, x.markedOn || null]));
const partsWithoutMarks = (events, drop) => (events || []).map(e => (inParts(e) ? Object.assign({}, e, { payments: e.payments.map((q, k) => (partIn(e, q) && drop(partId(e, k)) ? Object.assign({}, q, { paid: false }) : q)) }) : e));
function withoutMarks(p, drop, keep) {
  const clear = (id, x) => (x.received && id != null && drop(id) ? Object.assign({}, x, { received: false }) : x);
  const notes = Object.fromEntries(Object.entries(p.eventNotes || {}).map(([id, n]) => [id, clear(id, n)]));
  for (const id of keep || []) notes[id] = Object.assign({}, notes[id], { received: true });
  return Object.assign({}, p, { incoming: (p.incoming || []).map(x => clear(x.id, x)), eventNotes: notes });
}
const DUE_DAYS = 6, OPEN_DAYS = 7, EARLY_DAYS = 15, SHARED_LATE_DAYS = 21, LATEST_DAYS = 45, MARK_DAYS = 5;
const total = rows => rows.reduce((a, r) => a + Math.abs(+r.amount), 0), near = (amount, wanted) => Math.abs(Math.abs(amount) - wanted) <= wanted / 4, equal = (amount, wanted) => Math.abs(amount - wanted) <= Math.max(25, wanted * 0.05);
const lastDue = date => (String(date).length === 7 ? dayBefore(`${monthAfter(date)}-01`) : Ev.day(date));
function waitsUntil(evening, last, today) { return last >= B.addDays(evening, -DUE_DAYS) && today <= B.addDays(last > evening ? last : evening, OPEN_DAYS); }

function depositsIn(ctx, periods, evening, balDay) {
  const byRows = Object.assign({}, ctx, { deposits: (ctx.deposits || []).map(d => Object.assign({}, d, { income: false })) }), used = new Set(), items = [];
  for (const p of periods) {
    const marks = marksIn(p, ctx.events), otherWay = new Set(), dated = id => !otherWay.has(id), read = c => analyzeIn(Object.assign({}, c, { today: null, events: partsWithoutMarks(ctx.events, dated) }), withoutMarks(p, dated, otherWay), ctx.path);
    const tooLate = x => !otherWay.has(x.id) && marks.get(x.id) && x.receivedOn > B.addDays(marks.get(x.id), MARK_DAYS);
    let A = read(byRows);
    for (let x; (x = A.incoming.find(tooLate)); A = read(byRows)) otherWay.add(x.id);
    const then = read(Object.assign({}, byRows, { deposits: byRows.deposits.filter(d => d.date <= balDay) }));
    for (const id of A.depositsUsed.concat(then.depositsUsed)) used.add(id);
    if (p.start <= evening) A.incoming.forEach((x, k) => { if (!items.some(i => i.x.id === x.id)) items.push({ x, then: then.incoming[k] || x, marked: marks.has(x.id), markedOn: marks.get(x.id) || null }); });
  }
  const filed = new Set((ctx.transactions || []).filter(r => +r.amount < 0 && r.key !== 'uncategorized').flatMap(r => [r.id, `${r.date} ${r2(-r.amount)}`]));
  const unclaimed = byRows.deposits.filter(d => d.kind !== 'interest' && !used.has(d.id));
  return { items, unclaimed, free: unclaimed.filter(d => !filed.has(d.id) && !filed.has(`${d.date} ${r2(d.amount)}`)) };
}
const checkAmount = c => r2((+c.regular || 0) + (+c.oneTime || 0) + (+c.signOn || 0) + (+c.back || 0));
function lateIncome(ctx, evening, balDay, { items, unclaimed, free }) {
  const dates = new Map(Ev.slices(ctx.events).map(s => [s.id, s.date])), out = [];
  for (const { x, then, marked, markedOn } of items) {
    const date = dates.get(x.id) || x.date, due = date && Ev.day(date);
    if (x.kind === 'interest' || x.expense || !due) continue;
    const say = amount => { if (amount >= 0.005) out.push({ id: x.id, label: x.label, amount: r2(amount) }); };
    if (x.matchAll) {
      const checks = Array.isArray(x.checks) && x.checks.length ? x.checks : null;
      if (checks) {
        const dueChecks = checks.filter(c => c.date <= evening), nextCheck = checks.find(c => c.date > evening);
        if (!dueChecks.length) continue;
        const lastCheck = dueChecks[dueChecks.length - 1].date, open = (!marked || markedOn > balDay) && waitsUntil(balDay, lastDue(lastCheck), ctx.today);
        if (!nextCheck) {
          if (then.received) continue;
          const late = r2((x.receivedSoFar || 0) - (then.receivedSoFar || 0));
          if (late > 0) say(late); else if (open && B.checksToCome(then).some(c => c.date <= evening && c.date >= B.addDays(evening, -DUE_DAYS))) say(B.stillToCome(then));
        } else {
          const dueTotal = r2(dueChecks.reduce((a, c) => a + checkAmount(c), 0)), missing = r2(dueTotal - (then.receivedSoFar || 0));
          if (missing < dueTotal * 0.1) continue;
          const after = (x.got || []).filter(d => d.date > balDay && d.date <= B.addDays(lastCheck, OPEN_DAYS) && Math.abs(B.dnum(d.date) - B.dnum(lastCheck)) < Math.abs(B.dnum(d.date) - B.dnum(nextCheck.date)));
          const late = r2(after.reduce((a, d) => a + +d.amount, 0));
          if (late > 0) say(late); else if (open) say(missing);
        }
        continue;
      }
      if (due > evening || then.received) continue;
      const late = r2((x.receivedSoFar || 0) - (then.receivedSoFar || 0));
      if (late > 0) say(late); else if ((!marked || markedOn > balDay) && waitsUntil(balDay, lastDue(date), ctx.today)) say(B.stillToCome(then));
      continue;
    }
    if (due > evening) continue;
    const waits = waitsUntil(balDay, lastDue(date), ctx.today);
    const from = B.addDays(due, -EARLY_DAYS), inTime = free.filter(d => d.date >= from && d.date <= balDay);
    if (x.receivedOn) { if (x.receivedOn > balDay && !then.receivedOn && !inTime.some(d => equal(d.amount, x.amount))) say(x.receivedAmount); continue; }
    const his = markedOn > balDay ? unclaimed.filter(d => d.date >= from && d.date <= B.addDays(markedOn, MARK_DAYS) && near(d.amount, x.amount)) : [];
    if (his.length) { if (his.every(d => d.date > balDay)) say(his[0].amount); continue; }
    if (waits && (!marked || markedOn > balDay) && total(inTime) < x.amount / 2) say(x.amount);
  }
  return out;
}
function nextCycleCap(rows, x, maxLate) {
  let cap = B.addDays(lastDue(x.date), maxLate);
  if (!x.cost || x.keys.every(k => /^events\//.test(k))) return cap;
  const costDay = (x.cost.rows[0] && x.cost.rows[0].date) || Ev.day(x.cost.date), after = B.addDays(costDay, DUE_DAYS);
  const next = rows.filter(r => +r.amount > 0 && !/^events\//.test(r.key) && x.cost.keys.includes(r.key) && !x.cost.rows.includes(r) && r.date > after && near(r.amount, x.cost.amount)).map(r => r.date).sort()[0];
  if (next) { const before = B.addDays(next, -DUE_DAYS); if (before < cap) cap = before; }
  return cap;
}
function lateEvents(ctx, evening, balDay, free) {
  const rows = (ctx.transactions || []).some(r => r.date <= balDay) ? ctx.transactions : ctx.daily || [];
  const unfiled = ctx.unfiled || [], out = [], ofItsOwn = r => /^events\//.test(r.key);
  const placedBefore = Ev.placePayments(ctx.events, rows.filter(r => r.date <= balDay), ctx.path).paid;
  const costs = [], backs = [], taken = new Set(), usedFree = new Set();
  for (const e of ctx.events || []) {
    if (e.expense || e.archived || !Ev.applies(e, ctx.path)) continue;
    for (const s of Ev.slices([e])) {
      const pb = e.early ? e.payback : s.payback, back = Math.max(0, +((pb || {}).amount) || 0), amt = s.whole != null ? +s.whole : +s.amount;
      const own = s.payKey || (s.claim && !s.payment ? Ev.claimKey(e) : null), keys = (s.match || []).concat(own || []);
      if (!s.date || amt > 0 || back - amt < 0.005 || !keys.length) continue;
      const placed = !!s.claim && !s.payment, filed = placed ? placedBefore.get(e) || [] : [];
      const unfiledTax = e.early ? e.early.paid.filter(p => !p.filed && p.date <= balDay) : [];
      const beforePlaced = filed.concat(unfiledTax);
      const earlyPaid = placed || unfiledTax.length ? Ev.paidSoFar(beforePlaced) : 0;
      const earlyBack = (placed || unfiledTax.length) && back ? Math.max(0, r2(back - Ev.owedBack(e, beforePlaced))) : 0;
      const earlySettled = !!(e.early && e.early.settled && unfiledTax.length && !filed.some(p => !p.back && p.amount < 0));
      const cost = { label: e.label, sign: 1, amount: back - amt, date: s.date, own, keys, paid: s.paid, placed, earlySettled, earlyBefore: earlyPaid, rows: [] };
      costs.push(cost);
      if (back) backs.push(cost.back = { label: paybackLabel({ label: s.label, payback: pb }), sign: -1, amount: back, date: pb.by || s.date, own, keys: keys.concat(pb.into || []), placed, earlyBefore: earlyBack, cost, rows: [] });
    }
  }
  const latestOf = (x, r) => (ofItsOwn(r) ? B.addDays(lastDue(x.date), LATEST_DAYS) : nextCycleCap(rows, x, SHARED_LATE_DAYS));
  const awayOf = (r, x) => (r.key === x.own ? 0 : near(r.amount, x.amount) ? 1e3 : 1e6) + Math.abs(B.dnum(r.date) - B.dnum(Ev.day(x.date)));
  const costPairs = [];
  for (const r of rows) for (const x of costs) {
    if (r.amount > 0 && x.keys.includes(r.key) && (ofItsOwn(r) || near(r.amount, x.amount)) && r.date >= B.addDays(Ev.day(x.date), -EARLY_DAYS) && r.date <= latestOf(x, r)) costPairs.push({ r, x, away: awayOf(r, x) });
  }
  costPairs.sort((a, b) => a.away - b.away || (a.r.date < b.r.date ? -1 : a.r.date > b.r.date ? 1 : 0));
  for (const { r, x } of costPairs) {
    if (taken.has(r)) continue;
    if (!ofItsOwn(r) && total(x.rows) >= x.amount * 0.75) continue;
    x.rows.push(r); taken.add(r);
  }
  for (const r of withoutOtherPaybacks(rows, costs)) {
    const its = backs.filter(x => r.amount < 0 && x.keys.includes(r.key) && r.date >= B.addDays(Ev.day(x.date), -EARLY_DAYS) && r.date <= latestOf(x, r)).sort((a, b) => awayOf(r, a) - awayOf(r, b))[0];
    if (its) { its.rows.push(r); taken.add(r); }
  }
  const judge = x => {
    const due = Ev.day(x.date), last = lastDue(x.date), ownOnly = x.keys.every(k => /^events\//.test(k)), itsOwn = x.sign < 0 || ownOnly;
    if (due > evening) return { is: 'ahead' };
    if (x.earlySettled) return { is: 'settled' };
    const inBank = x.rows.filter(r => r.date <= balDay && !(x.placed && r.key === x.own));
    const before = r2((x.earlyBefore || 0) + total(inBank)), rest = r2(x.amount - before);
    if ((x.paid && !x.rows.length && !x.placed) || rest < x.amount * 0.1 || (before >= x.amount * 0.1 && !itsOwn)) return { is: 'settled' };
    const maxLate = ownOnly ? LATEST_DAYS : SHARED_LATE_DAYS;
    if (last < B.addDays(evening, itsOwn ? -maxLate : -DUE_DAYS)) return { is: 'unknown' };
    const later = x.rows.filter(r => r.date > balDay).sort((p, q) => (p.date < q.date ? -1 : 1)), clear = later.filter(r => ofItsOwn(r) || near(r.amount, x.amount) || near(r.amount, rest));
    let after = x.sign < 0 ? inOddAmounts(later.filter(r => clear.includes(r) || r.date <= B.addDays(last, EARLY_DAYS)), clear, rest) : clear, fromFree = false;
    if (x.sign < 0 && !after.length) {
      const cap = nextCycleCap(rows, x, maxLate);
      after = free.filter(d => !usedFree.has(d) && d.date > balDay && d.date <= cap && (equal(d.amount, rest) || equal(d.amount, x.amount))).slice(0, 1);
      fromFree = after.length > 0;
    }
    const came = after.filter((r, k) => total(after.slice(0, k)) < rest * 0.9);
    if (came.length) { if (fromFree) for (const d of came) usedFree.add(d); return { is: 'late', amount: total(came) }; }
    if (total(inBank.filter(ofItsOwn)) + (x.sign > 0 ? x.earlyBefore || 0 : 0) >= x.amount * 0.1 || before >= x.amount / 2) return { is: 'settled' };
    const from = B.addDays(due, -EARLY_DAYS), inTime = d => d.date >= from && d.date <= balDay;
    const onItsLines = rows.filter(r => inTime(r) && x.keys.includes(r.key) && x.sign * r.amount > 0 && !taken.has(r));
    const other = r => inTime(r) && x.sign * r.amount > 0 && near(r.amount, x.amount);
    const maybe = rows.some(r => !x.keys.includes(r.key) && other(r)) || unfiled.some(other) || total(onItsLines) >= x.amount / 2 || (x.sign < 0 && total(free.filter(inTime)) >= x.amount / 2);
    return !maybe && waitsUntil(balDay, last, ctx.today) ? { is: 'open', amount: rest } : { is: 'unknown' };
  };
  for (const x of costs) {
    const cost = judge(x), back = x.back ? judge(x.back) : { is: 'ahead' };
    const counts = { cost: cost.is === 'late' || (cost.is === 'open' && back.is !== 'unknown'), back: back.is === 'late' || (back.is === 'open' && cost.is !== 'unknown') };
    if (counts.cost) out.push({ label: x.label, amount: r2(-cost.amount) });
    if (counts.back) out.push({ label: x.back.label, amount: r2(back.amount) });
  }
  return out;
}
function withoutOtherPaybacks(rows, costs) {
  const shared = costs.filter(x => x.back);
  if (!shared.length) return rows;
  const itsLines = new Set(costs.flatMap(x => (x.back || x).keys)), onItsLines = rows.filter(r => itsLines.has(r.key)), repays = new Set();
  for (const c of onItsLines.filter(r => +r.amount > 0 && !shared.some(x => x.rows.includes(r) || near(r.amount, x.amount)))) {
    const away = r => Math.abs(B.dnum(r.date) - B.dnum(c.date)), inTime = r => r.date >= B.addDays(c.date, -DUE_DAYS) && r.date <= B.addDays(c.date, LATEST_DAYS);
    const back = onItsLines.filter(r => !repays.has(r) && inTime(r) && Math.abs(+r.amount + +c.amount) < 0.005).sort((a, b) => away(a) - away(b))[0];
    if (back) repays.add(back);
  }
  return rows.filter(r => !repays.has(r));
}
function inOddAmounts(later, clear, rest) {
  const all = [clear, later.filter(r => Math.abs(r.amount) >= rest / 2), later];
  return all.find(rows => total(rows) >= rest * 0.9) || (total(later) >= rest / 2 ? later : clear);
}
function lateToTheBank(ctx, evening, balDay = evening) {
  const money = depositsIn(ctx, (ctx.periods || []).filter(p => p.start <= ctx.today && p.start <= B.addDays(balDay, LATEST_DAYS) && p.end >= B.addDays(evening, -DUE_DAYS)), evening, balDay);
  return lateEvents(ctx, evening, balDay, money.free).concat(lateIncome(ctx, evening, balDay, money));
}
function cameIn(ctx, path, from) {
  return (ctx.periods || []).filter(p => p.start <= ctx.today && p.end >= from).flatMap(p => analyzeIn(ctx, p, path).incoming.filter(x => x.kind !== 'interest' && (x.received || x.receivedSoFar)).map(x => {
    const day = x.receivedOn || x.date || p.start;
    return { id: x.id, date: day > ctx.today ? ctx.today : day, label: x.label, amount: r2(x.received ? x.amount : x.receivedSoFar) };
  }));
}
function spentIn(ctx, from, to) {
  const events = new Map();
  let living = 0;
  for (const r of ctx.daily || []) {
    if (r.date < from || r.date > to) continue;
    const event = /^events\/(.+)/.exec(r.key);
    if (event) events.set(event[1], (events.get(event[1]) || 0) - r.amount); else living += +r.amount;
  }
  return { living, events: [...events].map(([label, amount]) => ({ label, amount: r2(amount) })) };
}

function handoff(ctx, F, date, firstYear, paid, expected = []) {
  const decEnd = `${firstYear - 1}-12-31`, ahead = F.from <= decEnd, started = date <= F.from;
  const withPaid = (b, day) => { const got = paid.filter(p => p.date <= day).reduce((a, p) => a + p.amount, 0); return Object.assign({}, b, { cash: r2(b.cash + got), nw: r2(b.nw + got) }); };
  const recordedOn = day => withPaid(recorded(ctx, day), day), planned = b => withPaid(b, F.from);
  const eve = dayBefore(date);
  const settledOn = day => { const b = recordedOn(day), due = expected.reduce((a, x) => a + x.amount, 0); return Object.assign(b, { cash: r2(b.cash + due), nw: r2(b.nw + due), onTheWay: r2(b.onTheWay + due) }); };
  const evening = day => (started && day === eve ? settledOn(day) : recordedOn(day)), opening = ahead ? planned(on(F, decEnd)) : evening(decEnd);
  const lead = [], landed = `${firstYear}-01-01` <= F.from ? cameIn(ctx, F.path, `${firstYear}-01-01`).filter(x => x.date < date && !expected.some(e => e.id && e.id === x.id)) : [];
  for (let ym = `${firstYear}-01`; ym <= date.slice(0, 7); ym = monthAfter(ym)) {
    const x = started ? null : F.months.find(m => m.ym === ym), first = `${ym}-01`, next = `${monthAfter(ym)}-01`;
    const past = first < F.from ? spentIn(ctx, first, dayBefore([next, date, F.from].sort()[0])) : null;
    if (!x && !past) continue;
    lead.push({
      ym, living: r2((past ? past.living : 0) + (x ? x.living : 0)), interest: x ? x.interest : 0, growth: x ? x.growth : 0,
      events: (past ? past.events : []).concat(landed.filter(x => x.date.slice(0, 7) === ym).map(x => ({ label: x.label, amount: x.amount })), paid.filter(p => p.date.slice(0, 7) === ym).map(p => ({ label: p.label, amount: p.amount })), eve.slice(0, 7) === ym ? expected.map(e => ({ label: e.label, amount: e.amount })) : [], x ? x.events.map(e => ({ label: e.label, amount: e.amount })) : []),
      end: x ? planned(x.end) : evening(dayBefore(next)), partial: ym === date.slice(0, 7),
    });
  }
  const rest = F.months.filter(x => x.ym < `${firstYear}-01`);
  const restItems = [].concat(...rest.map(x => x.events));
  const restDays = ahead ? B.span(B.addDays(F.from, 1), decEnd) : 0;
  return {
    date, started, at: started ? settledOn(eve) : planned(F.at), opening: Object.assign({ date: decEnd }, opening), lead, start: Object.assign({ date: F.from }, F.start), asOf: F.asOf,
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
  const yearOf = day => +String(day).slice(0, 4), starts = options.filter(o => o.start).map(o => yearOf(o.start));
  const firstYear = Math.min(yearOf(ctx.today) + 1, ...starts);
  for (const o of options) {
    if (!o.start) continue;
    const path = Object.assign({}, ctx.path, { [decision]: o.key }), payments = o.payments || [];
    const paid = payments.filter(p => !p.inPlan && p.date <= ctx.today && p.date < o.start), ahead = payments.filter(p => !paid.includes(p));
    const plan = Object.assign({}, ctx, { path, events: (ctx.events || []).concat(ahead) }, notStarted && o.start > planJob ? { periods: upTo(periods, planJob) } : {});
    const F = run(plan, { until: o.start, assumptions: opt.assumptions, gapMonthly: opt.gapMonthly ? opt.gapMonthly(o.key, firstYear) : 0, gapProfile: opt.gapProfile ? opt.gapProfile(o.key, firstYear) : null });
    out[o.key] = Object.assign(handoff(ctx, F, o.start, firstYear, paid, o.start <= ctx.today ? lateToTheBank(plan, dayBefore(o.start), recordedDay(ctx, dayBefore(o.start))) : []), { forecast: F, withPlanPay: !!planJob && !notStarted && planJob < o.start });
  }
  return out;
}

const api = { run, on, handoff, forDecision, firstPayday, startBalances };
if (node) module.exports = api; else root.Forecast = api;
})(typeof window !== 'undefined' ? window : globalThis);
