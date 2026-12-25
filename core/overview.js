(function (root) {
'use strict';
const node = typeof module !== 'undefined' && module.exports && typeof require === 'function';
const B = node ? require('./budget.js') : root.Budget;
const Ev = node ? require('./events.js') : root.Events;
const FC = node ? require('./forecast.js') : root.Forecast;
const FL = node ? require('./flows.js') : root.Flows;
const TX = node ? require('./tax.js') : root.Tax;
const { span, addDays, latestBalances } = B;
const round2 = v => Math.round(v * 100) / 100;
const sum = (xs, f) => xs.reduce((a, x) => a + (f ? f(x) : x), 0);
const addMonths = (d, n) => {
  const y = +d.slice(0, 4), m = +d.slice(5, 7) - 1 + n, day = +d.slice(8, 10);
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(day, last))).toISOString().slice(0, 10);
};

const againstToday = (net, bill) => (Math.abs(net) < 0.005 ? 0 : net - bill);
const billToday = (l, today) => sum((l.bills || []).filter(b => b.date === today), b => b.amount);

function todayView(A, today) {
  if (!A || A.opening.projected) return null;
  const k = A.dayList.indexOf(today), P = A.period, movedOut = {};
  for (const { p } of B.movedPurchases(P)) if (p.date === today) movedOut[p.key] = (movedOut[p.key] || 0) + +p.amount;
  const allowance = A.totals.perDayPlanFree;
  const spentToday = k >= 0 && k < A.known ? round2(sum(A.lines, l => {
    const moved = movedOut[l.key] || 0, feed = (l.actual[k] || 0) - (k ? l.actual[k - 1] || 0 : 0) + moved;
    return againstToday(feed - Math.min(moved, Math.max(0, feed)), billToday(l, today));
  })) : 0;
  const late = A.totals.fresh ? round2(sum(A.lines, l => l.late || 0)) : 0;
  const lateBy = A.totals.fresh ? A.lines.filter(l => Math.abs(l.late || 0) >= 0.005).map(l => ({ key: l.key, label: l.label, amount: round2(l.late) })) : [];
  const projectedEnd = round2(A.now.cash.total + A.onTheWayNow - Math.max(0, A.totals.left) - A.reservesLeft);
  const paceEnd = A.known >= 7 ? round2(A.now.cash.total + A.onTheWayNow - A.totals.spent / A.known * A.after - A.reservesLeft) : null;
  const goal = +P.cashGoal || 0;
  return {
    inPeriod: k >= 0, allowance, spentToday, late, lateBy, leftToday: round2(allowance - spentToday - late), pace: A.totals.pace, fresh: A.totals.fresh,
    goal, goalDate: addDays(P.end, 1), projectedEnd, gap: round2(projectedEnd - goal), paceEnd, daysLeft: A.after, label: P.label, start: P.start,
  };
}

function todayCard(T, SP) {
  const allowance = Math.max(0, T.allowance), late = T.late || 0, rest = round2(T.spentToday - SP.counted);
  const loose = Math.max(0, rest), unitemized = Math.max(0, -rest), early = Math.max(0, late), back = Math.max(0, -late);
  const used = round2(SP.spent + loose + early), money = round2(allowance + back + SP.credit + unitemized);
  return { allowance, used, money, left: round2(money - used), loose, early, back, credit: SP.credit, unitemized, extra: round2(money - Math.max(used, allowance)) };
}

function todaySpending(A, transactions, today) {
  if (!A || A.opening.projected) return null;
  const P = A.period, lines = new Map(A.lines.map(l => [l.key, l]));
  const reserveOf = id => (P.reserves || []).find(r => r.id === id) || {};
  const moved = [];
  for (const r of P.reserves || []) for (const p of r.purchases || []) if (p.date === today) moved.push({ r, p, used: false });
  const txs = (transactions || []).filter(t => t.date === today && Math.abs(+t.amount || 0) >= 0.005);
  const exact = new Map();
  for (const t of txs) {
    const named = moved.filter(x => x.p.tx === t.id), m = named[0] || moved.find(x => !x.used && !x.p.tx && !x.p.splitTx && x.p.key === t.key && Math.abs(+x.p.amount - +t.amount) < 0.01);
    if (m) { for (const x of named.length ? named : [m]) x.used = true; exact.set(t, m); }
  }
  const items = [];
  for (const t of txs) {
    const m = exact.get(t);
    const splits = !m ? moved.filter(x => !x.used && ((x.p.splitTx && x.p.splitTx === t.id) || (!x.p.tx && !x.p.splitTx && +t.amount < 0 && +x.p.amount < 0 && x.p.key === t.key && Math.abs(+x.p.amount) < Math.abs(+t.amount) - 0.005))) : [];
    const push = (amt, line) => {
      const amount = round2(amt), it = { id: t.id, name: merchantName(t.name), raw: t.name || '', key: t.key, account: t.account || null, pending: !!t.pending, amount, line, counted: 0 };
      if (line.indexOf('reserve:') === 0) items.push(Object.assign(it, { kind: 'reserve', aside: reserveOf(line.slice(8)).label || 'A big expense' }));
      else { const L = lines.get(line); items.push(Object.assign(it, L ? { kind: 'everyday', label: L.label } : { kind: 'outside', label: line })); }
    };
    if (m) push(+t.amount, 'reserve:' + m.r.id);
    else if (splits.length) {
      let rem = round2(+t.amount);
      for (const x of splits) {
        if (Math.abs(+x.p.amount) > Math.abs(rem) + 0.005) continue;
        x.used = true;
        push(+x.p.amount, 'reserve:' + x.r.id);
        rem = round2(rem - +x.p.amount);
      }
      if (Math.abs(rem) >= 0.005) push(rem, B.lineOf({ date: t.date, key: t.key, amount: rem }, P));
    } else push(+t.amount, B.lineOf({ date: t.date, key: t.key, amount: t.amount }, P));
  }
  let counted = 0;
  for (const [key, L] of lines) {
    let bill = round2(billToday(L, today));
    const mine = items.filter(it => it.kind === 'everyday' && it.line === key);
    for (const it of mine.slice().sort((a, b) => Math.abs(a.amount - bill) - Math.abs(b.amount - bill))) {
      const take = it.amount > 0 && bill > 0 ? Math.min(it.amount, bill) : 0;
      it.billed = round2(take); it.counted = round2(it.amount - take); bill = round2(bill - take);
      if (take >= 0.005) it.aside = (L.bills.find(b => b.date === today) || {}).name || 'A bill due today';
    }
    counted += againstToday(sum(mine, it => it.amount), billToday(L, today));
  }
  counted = round2(counted);
  const spent = round2(sum(items.filter(it => it.kind === 'everyday' && it.counted > 0), it => it.counted));
  const order = { everyday: 0, outside: 1, reserve: 2 };
  items.sort((a, b) => order[a.kind] - order[b.kind] || b.amount - a.amount);
  return { items, counted, spent, credit: round2(spent - counted), aside: round2(sum(items.filter(it => it.kind !== 'everyday'), it => it.amount) + sum(items, it => it.billed || 0)), through: A.through };
}

const TOWNS = ['NEW YORK', 'BROOKLYN', 'JERSEY CITY', 'NEWARK', 'BOSTON', 'PHILADELPHIA', 'WASHINGTON', 'ATLANTA', 'MIAMI', 'CHICAGO', 'MINNEAPOLIS', 'AUSTIN', 'DALLAS', 'HOUSTON', 'DENVER', 'PHOENIX', 'LOS ANGELES', 'SAN DIEGO', 'SAN FRANCISCO', 'OAKLAND', 'PORTLAND', 'SEATTLE'];
function merchantName(raw) {
  let s = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!s) return 'Purchase';
  s = s.replace(/^(APLPAY|APL\*|SQ ?\*|TST ?\*|PAYPAL ?\*|PP ?\*|SP ?\*|DD ?\*|IC ?\*|GOOGLE ?\*|APPLE\.COM\/BILL)\s*/i, '');
  s = s.replace(/\*\s*[A-Z0-9]{4,}\b.*$/i, '').replace(/\s#?[A-Z]?\d{3,}\b.*$/i, '').replace(/,?\s+(INC|LLC|CO|CORP|LTD)\.?(\s+\w)?$/i, '');
  if (/^AMAZON\b|^AMZN\b/i.test(s)) return 'Amazon';
  for (const t of TOWNS) { const u = s.toUpperCase(); if (u.endsWith(t) && u.length - t.length >= 3) { s = s.slice(0, s.length - t.length).trim(); break; } }
  const small = new Set(['of', 'the', 'and', 'at', 'to', 'for', 'from', 'a', 'in', 'on']);
  return s.toLowerCase().split(' ').filter(Boolean).map((w, k) => (k && small.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ').replace(/'S\b/g, "'s").replace(/\bMc([a-z])/g, (m, c) => 'Mc' + c.toUpperCase()).replace(/-([a-z])/g, (m, c) => '-' + c.toUpperCase());
}
const logoName = raw => merchantName(raw).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
function logoPath(doc, raw) {
  const key = doc && doc.names ? doc.names[logoName(raw)] : null;
  return key && /^[0-9a-f]{16}$/.test(key) ? `/logo/${key}` : null;
}

function statementsDue(statements, today) {
  return (statements || []).filter(x => !x.missing && x.left >= 1 && x.closedOn < today)
    .map(x => Object.assign({}, x, { daysLeft: B.dnum(x.dueOn) - B.dnum(today), overdue: x.dueOn < today, partial: x.paid >= 1 }))
    .sort((a, b) => (a.dueOn < b.dueOn ? -1 : 1));
}

function settledReturns(open, rows, enough, took = {}) {
  const got = new Map(open.map(r => [r.key, 0])), on = {};
  const count = (r, row) => { got.set(r.key, got.get(r.key) + +row.amount); (took[r.key] = took[r.key] || []).push(row); if (!on[r.key] && got.get(r.key) >= enough(r)) on[r.key] = row.date; };
  const states = open.map(r => r.key), named = row => TX.agencyIn(row.name, states), of = key => open.find(r => r.key === key) || open.find(r => r.combined && !(key === 'NJ' && r.besideNJ)), byDay = rows.slice().sort((a, b) => (a.date < b.date ? -1 : 1));
  for (const row of byDay.filter(named)) { const r = of(named(row)); if (r) count(r, row); }
  for (const row of byDay.filter(x => !named(x))) {
    const [nearest] = open.filter(r => !on[r.key]).sort((a, b) => Math.abs(a.amount - row.amount) - Math.abs(b.amount - row.amount));
    if (nearest) count(nearest, row);
  }
  return on;
}
function taxMoney(year, returns, deposits, taxPayments, took) {
  const next = +year + 1, landed = (deposits || []).filter(d => d.date >= `${next}-01-15` && TX.isRefund(d));
  const paid = (taxPayments || []).filter(p => String(p.date || '') > `${next}-01-20`);
  return Object.assign(settledReturns(returns.filter(r => !r.owes), landed, r => Math.min(100, 0.8 * r.amount)), settledReturns(returns.filter(r => r.owes), paid, r => 0.8 * r.amount, took));
}
const isReturn = e => /^taxes\/\d{4}$/.test(e.source || '');
function returnPayments(events, taxPayments) {
  const room = {}, keep = (key, amount) => { room[key] = (room[key] || 0) + amount; };
  for (const e of (events || []).filter(x => !isReturn(x))) {
    for (const key of e.match || []) keep(key, Infinity);
    if ((e.payments || []).length) e.payments.forEach((p, k) => p.claim && keep(Ev.claimKey(e, k), Math.abs(+p.amount || 0)));
    else if (e.claim) keep(Ev.claimKey(e), Math.max(0, Ev.priceOf(e)));
  }
  return (taxPayments || []).slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)).flatMap(p => {
    if (!p.filed || !(p.filed in room)) return p;
    const itsOwn = Math.min(+p.amount, room[p.filed]), rest = round2(+p.amount - itsOwn);
    room[p.filed] -= itsOwn;
    return rest >= 0.5 ? Object.assign({}, p, { amount: rest, filed: undefined }) : [];
  });
}
function taxMovedOn(events, deposits, taxPayments, paidOf = new Map()) {
  const moved = new Map(), byYear = {};
  for (const e of events || []) if (isReturn(e) && TX.returnOf(e.id)) (byYear[e.source.slice(6)] = byYear[e.source.slice(6)] || []).push(e);
  for (const [year, list] of Object.entries(byYear)) {
    const took = {}, on = taxMoney(year, list.map(e => ({ key: TX.returnOf(e.id), combined: e.id === 'tr' && !e.agency, besideNJ: list.some(x => x.id === 'tnj'), owes: +e.amount < 0, amount: Math.abs(+e.amount) })), deposits, taxPayments, took);
    for (const e of list) paidOf.set(e, took[TX.returnOf(e.id)] || []);
    for (const e of list) if (on[TX.returnOf(e.id)]) moved.set(e.id, on[TX.returnOf(e.id)]);
  }
  return moved;
}
const taxMoved = (events, deposits, taxPayments) => new Set(taxMovedOn(events, deposits, taxPayments).keys());
function movedEarly(events, deposits, taxPayments, rows, path) {
  const out = new Map(), taxPaid = new Map(), movedOn = taxMovedOn(events, deposits, taxPayments, taxPaid), claimed = Ev.claimedPayments(events, rows, path);
  for (const e of events || []) {
    const due = Ev.day(e.date), on = movedOn.get(e.id);
    if (+e.months > 1) continue;
    if (+e.amount > 0) { if (on < due) out.set(e, { settled: true, paid: [{ date: on, amount: +e.amount }] }); continue; }
    const elsewhere = (taxPaid.get(e) || []).filter(p => !p.filed).map(p => ({ date: p.date, amount: +p.amount, filed: false }));
    const paid = (claimed.get(e) || []).concat(elsewhere).filter(p => p.date < due).sort((x, y) => (x.date < y.date ? -1 : 1));
    if (paid.length) out.set(e, { settled: on < due || Ev.paidSoFar(paid) >= Ev.priceOf(e) - 0.5, paid });
  }
  return out;
}
const onDayMoved = (events, early, rows, path) => {
  const paid = Ev.claimedPayments(events, rows, path), nameOf = e => (e.claim ? Ev.claimKey(e) : null), sameName = e => nameOf(e) && events.filter(x => nameOf(x) === nameOf(e)).length > 1;
  const itsOwn = e => (paid.has(e) && sameName(e) ? { purchases: paid.get(e).map(p => ({ date: p.date, key: nameOf(e), amount: p.amount })) } : null), moved = e => (+e.amount > 0 ? { date: early.get(e).paid[0].date, landed: true } : { early: early.get(e) });
  return events.map(e => (early.has(e) || itsOwn(e) ? Object.assign({}, e, itsOwn(e), early.has(e) ? moved(e) : null) : e));
};

function upcoming(opts) {
  const { today, days, bills, A, daily } = opts;
  const start = opts.from && opts.from > today ? opts.from : today, end = opts.to || addDays(today, (days || 14) - 1), items = [];
  const inWin = d => d >= start && d <= end, now = start === today;
  const noteOf = b => (b.key && opts.labels && opts.labels[b.key]) || b.category;
  for (const b of bills || []) {
    const late = b.when === 'overdue';
    if (late && now) items.push({ date: b.date, kind: 'bill', label: b.name, note: noteOf(b), key: b.key, amount: b.amount, overdue: true });
    for (const d of B.billDates(b, start, end)) if (!((b.paid || late) && d === b.date)) items.push({ date: d, kind: 'bill', label: b.name, note: noteOf(b), key: b.key, amount: b.amount });
  }
  if (A) {
    for (const r of A.reserves) if (r.date && inWin(r.date.length === 7 ? r.date + '-01' : r.date) && r.left > 0.5) items.push({ date: r.date.length === 7 ? r.date + '-01' : r.date, kind: 'reserve', label: r.label,
      note: r.owed > 0.5 ? (r.reserved < 0 ? `${fmt(-r.reserved)} ${!(r.paidBefore || r.spentBefore > 0.5) ? 'paid back early' : 'already fronted'}; ${fmt(r.owed)} ${r.payback.from || 'they'} pays back` : `your ${fmt(r.reserved)} share, plus the ${fmt(r.owed)} ${r.payback.from || 'they'} pays back`) : (r.reserved < 0 ? `${fmt(r.left)} left after ${fmt(-r.reserved)} paid back early` : `left of the ${fmt(r.reserved)} reserved`), amount: r.left });
    for (const x of A.incoming) if (x.date && !x.received && inWin(x.date) && B.stillToCome(x)) items.push({ date: x.date, kind: 'in', label: x.label, amount: -B.stillToCome(x), expense: x.expense });
    for (const r of A.reserves) {
      const by = r.owed > 0.5 ? (r.payback.by || A.period.end) : null;
      if (by && (inWin(by) || (by < start && now))) items.push({ date: by, kind: 'in', label: `${r.payback.from || 'Paid back'}: ${r.payback.for || r.label}`, note: 'paid back', amount: -r.owed, overdue: by < start || undefined, expense: r.expense });
    }
    const goalDay = addDays(A.period.end, 1);
    if (inWin(A.period.end)) items.push({ date: A.period.end, kind: 'goal', label: `${A.period.label} ends`, note: A.goalless ? `spending plan; about ${fmt(A.endCash)} left on ${goalDay}` : `cash goal ${fmt(+A.period.cashGoal || 0)} on ${goalDay}`, amount: null });
  }
  for (const r of opts.reminders || []) if (inWin(r.date)) items.push({ date: r.date, kind: 'remind', label: r.label, note: r.note, amount: null });
  for (const x of statementsDue(opts.statements, today)) if ((x.overdue && now) || inWin(x.dueOn)) items.push({ date: x.dueOn, kind: 'card', label: `${x.name} statement`, account: x.account, note: (x.partial ? `${fmt(x.paid)} of ${fmt(x.balance)} paid` : `not paid yet; closed ${B.label(x.closedOn)}`) + (x.credited >= 1 ? `; ${fmt(x.credited)} credited` : ''), amount: x.left, overdue: x.overdue });
  items.sort((a, b) => (a.overdue !== b.overdue ? (a.overdue ? -1 : 1) : a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return {
    from: start, to: end, items,
    bills: round2(sum(items.filter(i => i.kind === 'bill'), i => i.amount)),
    reserved: round2(sum(items.filter(i => i.kind === 'reserve'), i => i.amount)),
  };
}

const weekStart = d => addDays(d, -new Date(B.dnum(d) * 864e5).getUTCDay());
function weekView(opts) {
  const today = opts.today, from = weekStart(opts.from || today), to = addDays(from, 6);
  const tx = opts.transactions || [], daily = opts.daily || [], events = opts.events || [];
  const first = list => list.reduce((m, r) => (r.date && (!m || r.date < m) ? r.date : m), null);
  const txFrom = first(tx), rowsFrom = first(daily), dataFrom = [txFrom, rowsFrom].filter(Boolean).sort()[0] || null;
  const applies = e => !Ev || Ev.applies(e, opts.path);
  const expenses = (opts.expenses || []).filter(x => !x.archived && x.start).filter(x => { const e = events.find(ev => ev.expense === x.id); return !e || applies(e); })
    .map(x => Object.assign({}, x, { matchTo: x.end || null, end: x.end && x.end >= x.start ? x.end : x.start }));
  const expenseOf = r => B.expenseForRow(r, expenses, events, opts.path, { periods: opts.periods, today });
  const ahead = to >= today ? upcoming({ today, from, to, bills: opts.bills, A: opts.A, daily, transactions: tx, statements: opts.statements, labels: opts.labels, reminders: opts.reminders }).items.filter(i => i.kind !== 'reserve') : [];
  const held = (((opts.A || {}).reserves) || []).filter(r => r.event && !r.expense && !r.invest && !r.closed && +r.left > 0.5).map(r => {
    const e = events.find(x => x.id === r.id) || {};
    const due = (e.payments || []).filter(p => !p.paid).map(p => String(p.date).slice(0, 10)).concat(r.date ? [r.date] : []).filter(d => d.length === 10 && d < today).sort()[0];
    return due ? { r, due } : null;
  }).filter(Boolean);
  const heldIds = new Set(held.map(h => h.r.id));
  const receivedIds = new Set((((opts.A || {}).incoming) || []).filter(x => x.received).map(x => x.id));
  const days = [];
  for (let k = 0; k < 7; k++) {
    const date = addDays(from, k), items = [];
    if (date <= today) {
      const tag = r => { const x = expenseOf(r); return { expense: x ? { id: x.id, name: x.name, kind: x.kind } : null }; };
      if (txFrom && date >= txFrom) {
        for (const t of tx) if (t.date === date && Math.abs(+t.amount || 0) >= 0.005) items.push(Object.assign({ kind: 'buy', id: t.id, name: merchantName(t.name), raw: t.name || '', key: t.key, account: t.account || null, pending: !!t.pending, amount: round2(+t.amount) }, tag(t)));
      } else {
        for (const r of daily) if (r.date === date && Math.abs(+r.amount || 0) >= 0.005) items.push(Object.assign({ kind: 'cat', key: r.key, amount: round2(+r.amount), count: +r.count || null }, tag(r)));
      }
      items.sort((a, b) => b.amount - a.amount);
    }
    for (const i of ahead) if (i.overdue ? date === today : i.date === date) items.push(Object.assign({}, i, i.overdue ? { dueOn: i.date } : {}));
    if (date === today) for (const { r, due } of held) items.push({ kind: 'event', id: r.id, label: r.label, amount: round2(+r.left), note: r.note || '', overdue: true, dueOn: due, match: r.match || [] });
    for (const e of Ev ? Ev.slices(events) : events) {
      if (e.archived || e.expense || String(e.date).length !== 10 || e.date !== date || !applies(e) || e.landed || (e.early && e.early.settled)) continue;
      if (heldIds.has(e.parent || e.id) && date <= today) continue;
      if (+e.amount > 0 && (receivedIds.has(e.id) || receivedIds.has(e.parent) || items.some(i => i.kind === 'in' && i.label === e.label))) continue;
      items.push({ kind: 'event', id: e.id, label: e.label, amount: round2(e.early ? Ev.priceOf(e) : -(+e.amount || 0)), note: e.note || '', payback: e.payback || null, match: e.match || [] });
    }
    for (const x of expenses) for (const n of x.next || []) {
      const late = n.bookBy < today;
      if (late ? date === today : n.bookBy === date) items.push(Object.assign({ kind: 'book', label: n.name, stage: n.stage, expense: { id: x.id, name: x.name, kind: x.kind } }, late ? { overdue: true, dueOn: n.bookBy } : {}));
    }
    const bought = items.filter(i => i.kind === 'buy' || i.kind === 'cat');
    days.push({
      date, past: date < today, today: date === today, items,
      spent: round2(sum(bought.filter(i => i.amount > 0), i => i.amount)), back: round2(-sum(bought.filter(i => i.amount < 0), i => i.amount)) || 0,
      expected: round2(sum(items.filter(i => i.kind === 'bill'), i => i.amount)), due: round2(sum(items.filter(i => i.kind === 'card'), i => i.amount)),
      data: date > today ? 'ahead' : !dataFrom || date < dataFrom ? 'none' : !bought.length && opts.through && date > opts.through ? 'later' : 'in',
    });
  }
  const spans = expenses.filter(x => x.start <= to && x.end >= from).map(x => {
    const hasMatch = !!(x.match || []).length, rows = hasMatch || (Ev && Ev.tripKey(x)) ? daily.filter(r => expenseOf(r) === x) : [];
    const counted = hasMatch || rows.length ? round2(sum(rows, r => +r.amount)) : null;
    return { id: x.id, name: x.name, kind: x.kind, icon: x.icon || null, start: x.start, end: x.end, from: x.start < from ? from : x.start, to: x.end > to ? to : x.end,
      before: x.start < from, after: x.end > to, days: span(x.start, x.end), expected: x.expected != null ? +x.expected : null, cap: x.cap != null ? +x.cap : null,
      spent: counted, left: counted != null && x.expected != null ? round2(+x.expected - counted) : null };
  }).sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : b.days - a.days));
  const lanes = [];
  for (const s of spans) { let l = lanes.findIndex(end => end < s.from); if (l < 0) { l = lanes.length; lanes.push(s.to); } else lanes[l] = s.to; s.lane = l; }
  return {
    from, to, days, spans, lanes: lanes.length, dataFrom,
    spent: round2(sum(days, d => d.spent)), expected: round2(sum(days, d => d.expected)), due: round2(sum(days, d => d.due)),
  };
}

const INVESTED = ['roth', 'brokerage', 'k401', 'ira'];
function netWorthView(opts) {
  const rows = (opts.netWorth || []).slice().sort((a, b) => (a.date < b.date ? -1 : 1));
  const latest = rows[rows.length - 1] || null;
  const prev = opts.lastImport && opts.lastImport.previous;
  const weekAgo = latest ? rows.filter(r => r.date <= addDays(latest.date, -7)).pop() : null;
  const bal = latestBalances(opts.balances || []);
  const active = (opts.accounts || []).filter(a => a.active !== false), bucketOf = Object.fromEntries(active.map(a => [a.id, a.bucket]));
  const part = f => round2(sum(active.filter(a => f(a.bucket) && bal[a.id]), a => +bal[a.id].balance));
  const pend = (((opts.lastImport && opts.lastImport.coverage) || {}).pending || []).filter(x => x.inBalance === false);
  const pendingOn = f => round2(-sum(pend.filter(x => f(bucketOf[x.account])), x => +x.net || 0));
  const pending = pendingOn(b => b === 'cash' || b === 'card');
  const recorded = latest ? +latest.net_worth : null, now = recorded == null ? null : round2(recorded + pending);
  const owed = round2(part(b => b === 'card' || b === 'loan') + pendingOn(b => b === 'card')), { saleNote } = (opts.lastImport && opts.lastImport.coverage) || {};
  return Object.assign(saleNote ? { note: saleNote } : {}, {
    latest: now, recorded, pending, date: latest ? latest.date : null,
    sincePrevious: latest && prev && prev.netWorth != null ? round2(recorded - prev.netWorth) : null, previousAt: prev ? prev.importedAt : null,
    sinceWeek: latest && weekAgo ? round2(now - +weekAgo.net_worth) : null, weekDate: weekAgo ? weekAgo.date : null,
    cash: round2(part(b => b === 'cash') + pendingOn(b => b === 'cash')), invested: part(b => INVESTED.includes(b)),
    owed, owedLabel: owed >= 0.5 ? 'Card credit' : 'Owed',
  });
}

function cardsView(opts) {
  const bal = latestBalances(opts.balances || []), limits = opts.limits || {};
  const pend = (opts.pending || []).filter(p => p.inBalance === false);
  const cards = (opts.accounts || []).filter(a => a.active !== false && a.bucket === 'card').map(a => {
    const balance = bal[a.id] ? round2(+bal[a.id].balance) : null, owed = balance == null ? null : Math.max(0, -balance), limit = +limits[a.id] || null;
    const pending = round2(sum(pend.filter(p => p.account === a.id), p => +p.net || 0));
    return Object.assign({ id: a.id, name: a.name, owed, limit, pending, util: owed != null && limit ? round2(owed / limit) : null }, balance > 0 ? { credit: balance } : {});
  });
  const owed = round2(sum(cards.filter(c => c.owed != null), c => c.owed));
  const limited = cards.filter(c => c.limit && c.owed != null);
  const limit = round2(sum(limited, c => c.limit)), owedLimited = round2(sum(limited, c => c.owed));
  const liquid = round2(sum((opts.accounts || []).filter(a => a.active !== false && a.bucket === 'cash' && bal[a.id]), a => +bal[a.id].balance));
  return { cards, owed, limit, util: limit ? round2(owedLimited / limit) : null, liquid, covers: liquid >= owed };
}

const FREEDOM_MONTHS = 3, FREEDOM_LOOKBACK = 6;
function monthsOfFreedom(I) {
  const { b } = FC.startBalances({ accounts: I.accounts, balances: I.balances, lastImport: I.lastImport });
  const cur = I.today.slice(0, 7), past = FL.months({ today: I.today, history: I.history, actuals: I.actuals }).months.filter(m => m.ym < cur).slice(-FREEDOM_LOOKBACK).reverse();
  const counted = [], passed = [];
  for (const m of past) {
    if (counted.length === FREEDOM_MONTHS) break;
    if (m.kind === 'actual' && !m.partial) counted.push({ month: m.ym, spent: m.burn.actual });
    else passed.push({ month: m.ym, spent: m.kind === 'actual' ? m.burn.actual : null });
  }
  if (!counted.length) return null;
  const oldest = counted[counted.length - 1].month, monthly = round2(sum(counted, m => m.spent) / counted.length);
  if (!(monthly > 0)) return null;
  const cash = round2(b.cash), taxable = round2(b.brokerage), money = round2(cash + taxable);
  return { months: Math.max(0, Math.floor(money / monthly * 10 + 1e-9) / 10), money, cash, taxable, monthly, counted: counted.reverse(), leftOut: passed.filter(m => m.month > oldest).reverse() };
}

function fmt(v) { return (v < 0 ? '−$' : '$') + Math.abs(v).toLocaleString('en-US', { maximumFractionDigits: Math.abs(v) % 1 ? 2 : 0, minimumFractionDigits: Math.abs(v) % 1 ? 2 : 0 }); }

const OLD_AFTER_MS = 2 * 3600e3;
const clockTime = (iso, timeZone) => new Date(iso).toLocaleString('en-US', Object.assign({ month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }, timeZone ? { timeZone, timeZoneName: 'short' } : {})).replace(/\u202f/g, ' ');
function unreadBanks(connections, { now, timeZone, figures }) {
  return ((connections || {}).connections || []).filter(c => c.unread).map(c => {
    const { since, from, never, code, oldAfter, accounts } = c.unread, bank = c.unread.bank || c.institution || 'A bank';
    return { id: c.id, bank, banks: c.unread.banks || [bank], since, code, never: !!never, old: now - Date.parse(since || from) >= (oldAfter || OLD_AFTER_MS),
      accounts: accounts || (c.accounts || []).map(a => a.id), inFiguresAge: !!figures && !!since && since >= figures.since,
      lastRead: since ? `Pepper last read it ${clockTime(since, timeZone)}` : never ? 'Pepper hasn’t read all of it yet' : 'Pepper can’t say when it last read it',
      title: since ? `${bank}’s figures are from ${clockTime(since, timeZone)}` : never ? `Pepper hasn’t read all of ${bank} yet` : `${bank}’s figures may be old` };
  });
}
function figuresAge(pulls, { now, timeZone, importedAt }) {
  if (!pulls) return null;
  const since = pulls.goodAt || (pulls.message ? importedAt : null) || null;
  if (!since) return null;
  const at = iso => clockTime(iso, timeZone);
  const old = now - Date.parse(since) >= OLD_AFTER_MS, failing = !!pulls.message;
  const why = failing ? 'Pepper has tried to refresh them since then and couldn’t.' : old ? 'Pepper hasn’t read your banks since then.' : null;
  const lastTry = failing ? `The last try${pulls.triedAt ? `, ${at(pulls.triedAt)}` : ''}: ${pulls.message.replace(/\.?$/, '.')}` : null;
  const day = new Date(since).toLocaleDateString('en-CA', timeZone ? { timeZone } : {});
  return { since, day, old, failing, title: `Pepper’s figures are from ${at(since)}`, why, detail: [why, lastTry].filter(Boolean).join(' ') || null };
}

const api = { figuresAge, unreadBanks, todayView, todayCard, todaySpending, merchantName, logoName, logoPath, upcoming, weekStart, weekView, netWorthView, cardsView, addMonths, statementsDue, taxMoney, taxMoved, returnPayments, movedEarly, onDayMoved, monthsOfFreedom };
if (node) module.exports = api; else root.Overview = api;
})(typeof window !== 'undefined' ? window : globalThis);
