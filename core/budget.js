(function (root) {
'use strict';

const DAY = 86400000;
const dnum = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10) || 1) / DAY;
const dstr = n => new Date(n * DAY).toISOString().slice(0, 10);
const span = (a, b) => Math.max(0, dnum(b) - dnum(a) + 1);
const addDays = (s, n) => dstr(dnum(s) + n);
const minD = (a, b) => (a < b ? a : b), maxD = (a, b) => (a > b ? a : b);
const round2 = v => Math.round(v * 100) / 100;
const sum = (xs, f) => xs.reduce((a, x) => a + (f ? f(x) : x), 0);
const CATCH_UP_DAYS = 7, CHECK_SLIP_DAYS = 5;
function markReceived(x, on, today) {
  if (!on) delete x.markedOn; else if (today && !x.received) x.markedOn = today;
  x.received = on;
}
const stillToCome = x => (x.received ? 0 : Math.max(0, x.receivedSoFar ? round2(x.amount - x.receivedSoFar) : +x.amount || 0));
const checksToCome = x => (x.received ? [] : (x.checks || []).filter(c => !x.receivedOn || c.date > addDays(x.receivedOn, CHECK_SLIP_DAYS)));
function catchingUp(off, moves) {
  const ms = moves.slice(0, 12);
  for (let k = 1; k < 1 << ms.length; k++) {
    const pick = ms.filter((m, i) => k & (1 << i));
    if (Math.abs(sum(pick, m => +m.amount) - off) <= 1) return pick;
  }
  return null;
}

function latestBalances(rows, onOrBefore) {
  const by = {};
  for (const r of rows) {
    if (onOrBefore && r.date > onOrBefore) continue;
    if (!by[r.account] || r.date > by[r.account].date) by[r.account] = r;
  }
  return by;
}
function cashOf(balances, accounts) {
  const rows = [];
  for (const a of accounts) {
    if (a.active === false || (a.bucket !== 'cash' && a.bucket !== 'card')) continue;
    const b = balances[a.id];
    rows.push({ id: a.id, name: a.name, bucket: a.bucket, balance: b ? +b.balance : null, date: b ? b.date : null });
  }
  const known = rows.filter(r => r.balance != null);
  return {
    rows, total: round2(sum(known, r => r.balance)),
    liquid: round2(sum(known.filter(r => r.bucket === 'cash'), r => r.balance)),
    cards: round2(sum(known.filter(r => r.bucket === 'card'), r => r.balance)),
    missing: rows.filter(r => r.balance == null).map(r => r.id),
    oldest: known.length ? known.reduce((m, r) => minD(m, r.date), known[0].date) : null,
  };
}

const BUCKET_LABELS = { events: 'One-time items', business: 'Business', debt: 'Loan payments' };
function linesFor(categories) {
  const out = categories.map(([key, label]) => ({ key, label, kind: 'category' }));
  out.push({ key: 'business', label: BUCKET_LABELS.business, kind: 'business' });
  out.push({ key: 'oneTime', label: 'Other one-time spending', kind: 'oneTime' });
  return out;
}
function lineOf(row, period) {
  if (row.reserve) return 'reserve:' + row.reserve;
  for (const r of period.reserves || []) {
    if ((r.match || []).includes(row.key) && row.date >= (r.from || period.start) && row.date <= (r.to || period.end)) return 'reserve:' + r.id;
    if (r.payback && r.payback.into === row.key) return 'reserve:' + r.id;
  }
  const claims = (period.reserves || []).find(r => (r.claimKeys || []).includes(row.key));
  if (claims) return 'reserve:' + claims.id;
  if (row.key.indexOf('events/') === 0) return 'oneTime';
  return row.key;
}

function movedPurchases(period) {
  const out = [];
  for (const r of period.reserves || []) for (const p of r.purchases || []) if (lineOf({ date: p.date, key: p.key }, period) !== 'reserve:' + r.id) out.push({ r, p });
  return out;
}
function movePurchases(rows, period) {
  const extra = [];
  for (const { r, p } of movedPurchases(period)) extra.push({ date: p.date, key: p.key, amount: -p.amount, moved: true }, { date: p.date, key: p.key, amount: p.amount, reserve: r.id, moved: true });
  return extra.length ? (rows || []).concat(extra) : rows;
}

const Ev = typeof module !== 'undefined' && module.exports && typeof require === 'function' ? require('./events.js') : root.Events;
const TX = typeof module !== 'undefined' && module.exports && typeof require === 'function' ? require('./tax.js') : root.Tax;
function resolvePeriod(period, events, path, today) {
  if (!events || !Ev) return period;
  const f = Ev.forPeriod(period, events, path, today);
  return Object.assign({}, period, { reserves: (period.reserves || []).concat(f.reserves), incoming: (period.incoming || []).concat(f.incoming) });
}
const EVER = { start: '0000-01-01', end: '9999-12-31' };
function planLines(events, path) {
  return Object.assign({}, EVER, { reserves: Ev ? Ev.forPeriod(EVER, events || [], path).reserves : [] });
}
function planOf(row, P) {
  const line = row.key ? lineOf(row, P) : '', r = P.reserves.find(z => line === 'reserve:' + z.id);
  return (r && r.expense) || null;
}
function planSpending(x, ctx) {
  const from = x.matchFrom || x.start || null, to = x.end || x.start || null;
  const all = planLines(ctx.events, ctx.path).reserves, at = all.findIndex(r => r.expense === x.id);
  const mine = Object.assign({ purchases: [] }, all[at] || { id: 'plan:' + x.id, expense: x.id }, { match: from ? (x.match || []).slice() : [], from, to });
  const P = Object.assign({}, EVER, { reserves: at < 0 ? all.concat([mine]) : all.map((r, k) => (k === at ? mine : r)) }), line = 'reserve:' + mine.id;
  const itsKeys = new Set([line].concat(P.reserves.filter(r => r.id === mine.id).flatMap(r => (r.match || []).concat((r.payback || {}).into))));
  const onLine = r => !!r.key && (!!r.reserve || itsKeys.has(r.key)) && lineOf(r, P) === line;
  const rows = movePurchases(ctx.daily || [], P).filter(r => Math.abs(+r.amount) >= 0.005 && onLine(r));
  const moved = movedPurchases(P).filter(m => m.p.tx), into = new Set(moved.filter(m => m.r === mine).map(m => m.p.tx));
  const away = new Set(moved.filter(m => m.r !== mine && onLine(m.p)).map(m => m.p.tx));
  const buys = (ctx.transactions || []).filter(t => into.has(t.id) || (!away.has(t.id) && onLine(t)));
  const spent = round2(sum(rows, r => +r.amount));
  return { rows, buys, spent, left: x.kind === 'envelope' ? round2((+x.cap || 0) - spent) : null, from, to };
}
const fromAgency = (dp, x, near) => { const who = x.agency && TX.isRefund(dp) ? TX.agencyIn(dp.name, [x.agency]) : null; return who ? who === x.agency && dp.amount >= Math.min(100, 0.8 * x.amount) : near; };
const claimSeen = (key, rows) => (rows || []).some(r => r.key === key && +r.amount > 0.005);
const paymentsTo = ctx => (Ev ? Ev.placePayments(ctx.events, ctx.rows, ctx.path) : { paid: new Map(), unplaced: new Set() });
const setAside = (r, before = +r.spentBefore || 0) => Math.max(r.part ? +r.total : r.paidBefore ? -Math.max(0, +(r.payback || {}).amount || 0) : 0, (+r.total || 0) - before);
function carriedClaims(P, ctx) {
  const rows = ctx.rows || [], from = rows.reduce((m, r) => (!m || r.date < m ? r.date : m), null), today = ctx.today;
  if (!Ev || !ctx.events || !from || !today || P.start > today) return [];
  const have = new Set((P.reserves || []).map(r => r.id)), { paid, unplaced } = paymentsTo(ctx), paidIn = (e, from, to) => (paid.get(e) || []).filter(p => p.date >= from && p.date <= to);
  const before = e => paidIn(e, '', addDays(P.start, -1)).concat(((e.early || {}).paid || []).filter(p => !p.filed)), paidBefore = e => round2(sum(before(e), p => p.amount));
  const paybackOf = e => { const amount = e.payback ? Ev.owedBack(e, before(e)) : 0; return amount ? { payback: Object.assign({}, e.payback, { amount }) } : {}; };
  return ctx.events.filter(e => e && e.claim && !(e.payments || []).length && !e.archived && !e.expense && +e.amount < 0 && !have.has(e.id) && Ev.applies(e, ctx.path)
    && Ev.day(e.date) < P.start && Ev.day(e.date) >= from && (paidIn(e, P.start, P.end).some(p => p.amount > 0) || (Ev.paidSoFar(before(e)) < 0.005 && !unplaced.has(Ev.claimKey(e)))))
    .map(e => Object.assign({ id: e.id, label: e.label, date: Ev.day(e.date), total: round2(-e.amount), spentBefore: paidBefore(e), paidBefore: paidBefore(e), match: [Ev.claimKey(e)], event: true, note: e.note, claimKeys: [Ev.claimKey(e)], purchases: (e.purchases || []).filter(p => p.date >= P.start && p.date <= P.end), carried: true }, paybackOf(e)));
}
const basePath = decisions => Object.fromEntries((decisions || []).filter(d => d.base || d.decided).map(d => [d.id, d.decided || d.base]));

const EVERY = { weekly: [7, 'd'], 'bi-weekly': [14, 'd'], biweekly: [14, 'd'], 'semi-monthly': [15, 'd'], monthly: [1, 'm'], bimonthly: [2, 'm'], quarterly: [3, 'm'],
  'semi-annually': [6, 'm'], semiannually: [6, 'm'], annually: [12, 'm'], yearly: [12, 'm'] };
function addMonthsKeep(d, n, day) {
  const y = +d.slice(0, 4), m = +d.slice(5, 7) - 1 + n, Y = y + Math.floor(m / 12), M = ((m % 12) + 12) % 12;
  const dim = new Date(Date.UTC(Y, M + 1, 0)).getUTCDate();
  return `${Y}-${String(M + 1).padStart(2, '0')}-${String(Math.min(day, dim)).padStart(2, '0')}`;
}
function billDates(bill, from, to) {
  const e = EVERY[String(bill.frequency || '').toLowerCase()], out = [];
  if (!bill.date) return out;
  if (bill.until && bill.until < to) to = bill.until;
  const day = +bill.date.slice(8, 10);
  for (let d = bill.date, k = 0; d <= to && k < 400; k++) {
    if (d >= from) out.push(d);
    if (!e) break;
    d = e[1] === 'd' ? addDays(bill.date, e[0] * (k + 1)) : addMonthsKeep(bill.date, e[0] * (k + 1), day);
  }
  return out;
}
function billsUntilMove(bills, moveYm) {
  const before = /^\d{4}-\d{2}$/.test(moveYm || '') ? addDays(moveYm + '-01', -1) : null;
  return (bills || []).map(b => (b && b.untilMove && before && !(b.until && b.until < before) ? Object.assign({}, b, { until: before }) : b));
}
function billsIn(bills, from, to) {
  const out = [];
  for (const b of bills || []) if (b.key && +b.amount > 0) for (const d of billDates(b, from, to)) out.push(Object.assign({ date: d, name: b.name, amount: +b.amount, key: b.key }, b.paid === false && d === b.date ? { unpaid: true } : {}));
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}
function billMonthly(bill) {
  const e = EVERY[String(bill.frequency || '').toLowerCase()];
  if (!e) return 0;
  return +bill.amount * (e[1] === 'd' ? 365 / 12 / e[0] : 1 / e[0]);
}
function billsInAMonth(bills, from) {
  const out = {};
  for (const b of bills || []) if (b.key && !(b.until && b.until < from)) out[b.key] = (out[b.key] || 0) + billMonthly(b);
  return out;
}

function bankHoliday(d) {
  const y = +d.slice(0, 4), m = +d.slice(5, 7), day = +d.slice(8, 10), wd = new Date(Date.UTC(y, m - 1, day)).getUTCDay();
  const nth = (n, w) => wd === w && Math.ceil(day / 7) === n, lastOf = w => wd === w && day + 7 > new Date(Date.UTC(y, m, 0)).getUTCDate();
  const fixed = [[1, 1], [6, 19], [7, 4], [11, 11], [12, 25]].some(([fm, fd]) => m === fm && (day === fd || (wd === 1 && day === fd + 1)));
  return fixed || (m === 1 && nth(3, 1)) || (m === 2 && nth(3, 1)) || (m === 5 && lastOf(1)) || (m === 9 && nth(1, 1)) || (m === 10 && nth(2, 1)) || (m === 11 && nth(4, 4));
}
function businessDayOnOrBefore(ym, day) {
  const y = +ym.slice(0, 4), m = +ym.slice(5, 7), dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
  let d = `${ym}-${String(Math.min(day, dim)).padStart(2, '0')}`;
  for (let k = 0; k < 7; k++) { const wd = new Date(dnum(d) * 864e5).getUTCDay(); if (wd !== 0 && wd !== 6 && !bankHoliday(d)) break; d = addDays(d, -1); }
  return d;
}
function interestItems(ia, from, to, o) {
  o = o || {};
  if (!ia || !(ia.dailyRate > 0) || !ia.lastPayment || !ia.payDay) return [];
  const rate = ia.dailyRate, last = ia.lastPayment.date, out = [];
  for (const p of ia.payments || []) if (p.date >= from && p.date <= to) out.push({ date: p.date, amount: p.amount, paid: true });
  const dayIn = ym => { const y = +ym.slice(0, 4), m = +ym.slice(5, 7); return `${ym}-${String(Math.min(ia.payDay, new Date(Date.UTC(y, m, 0)).getUTCDate())).padStart(2, '0')}`; };
  let start = dayIn(last.slice(0, 7)), bal = +ia.balance || 0, known = ia.cycle && ia.cycle.from === start ? ia.cycle : null;
  const nextYm = ym => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 1)).toISOString().slice(0, 7);
  for (let ym = nextYm(last.slice(0, 7)), k = 0; k < 40; k++, ym = nextYm(ym)) {
    const date = businessDayOnOrBefore(ym, ia.payDay);
    if (date > to) break;
    const end = addDays(dayIn(ym), -1), days = span(start, end);
    const kd = known ? span(start, known.through) : 0, earned = known && kd > 0 ? +known.balanceDays * Math.min(1, days / kd) : 0;
    const ahead = Math.max(0, known ? span(maxD(start, addDays(known.through, 1)), end) : days);
    let amount = round2((earned + ahead * bal) * rate);
    const share = o.since && start < o.since ? Math.max(0, span(o.since, end)) / days : 1;
    if (date >= from) out.push({ date, amount: round2(amount * share), estimate: true, earned: round2(earned * rate * share), projected: round2(ahead * bal * rate * share), cycleFrom: start, cycleTo: end, balance: bal, apy: Math.round((Math.pow(1 + rate, 365) - 1) * 10000) / 100, rateFrom: ia.rateFrom });
    bal = round2(bal + amount); start = dayIn(ym); known = null;
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}

function bankLow(R, start, end) {
  const last = R && R.days.find(d => d.date === end);
  if (!last) return null;
  let low = null, paid = 0;
  for (const d of R.days.filter(x => x.date >= start)) {
    if (!low || d.bank < low.bank) low = d;
    if (d.date > end) paid += sum(d.events.filter(e => e.kind === 'statement'), e => -e.amount);
    if (d.date >= end && paid >= last.cards - 0.004) break;
  }
  return { date: low.date, bank: low.bank, cushion: R.settings.cushion };
}
function startingPlanOf(first, lines) {
  const kept = lines.map(l => ({ key: l.key, label: l.label, budget: l.budgetUnder[0], spent: l.spent, over: round2(l.spent - l.budgetUnder[0]) }))
    .filter(l => Math.abs(l.budget) >= 0.005 || Math.abs(l.spent) >= 0.005).sort((a, b) => b.over - a.over);
  const budget = round2(sum(kept, l => l.budget)), spent = round2(sum(kept, l => l.spent));
  return { at: first.at, budget, spent, over: round2(spent - budget), lines: kept };
}
function analyze(period, ctx) {
  const today = ctx.today, P0 = resolvePeriod(period, ctx.events, ctx.path, ctx.today), cov = ctx.coverage || {};
  const P = Object.assign({}, P0, { reserves: (P0.reserves || []).concat(carriedClaims(P0, ctx)) }), daily = ctx.rows || [];
  ctx = Object.assign({}, ctx, { rows: movePurchases(ctx.rows, P) });
  const N = span(P.start, P.end);
  const through = cov.transactionsThrough ? minD(minD(cov.transactionsThrough, today || cov.transactionsThrough), P.end) : null;
  const known = through && through >= P.start ? span(P.start, through) : 0;
  const after = N - known;
  const paceDay = known && today && today > through && today <= P.end ? today : through;
  const measured = known ? span(P.start, paceDay) : 0;
  const dayList = []; for (let k = 0; k < N; k++) dayList.push(addDays(P.start, k));
  const flags = [];
  const flag = (level, text, kind) => flags.push({ level, text, kind: kind || 'data' });

  const projected = !P.opening || !P.opening.accounts;
  const goalless = P.cashGoal == null || P.cashGoal === '';
  const goal = goalless ? 0 : +P.cashGoal || 0;
  const fromForecast = projected && ctx.openingForecast != null;
  const openingCash = projected ? round2(fromForecast ? +ctx.openingForecast : +(ctx.previousGoal || 0)) : round2(sum(Object.values(P.opening.accounts)) - (+P.opening.pendingNet || 0) + (+P.opening.betweenAccounts || 0));
  const openingRows = projected ? [] : Object.entries(P.opening.accounts).map(([id, bal]) => {
    const a = (ctx.accounts || []).find(x => x.id === id) || {};
    return { id, name: a.name || id, bucket: a.bucket, balance: +bal };
  });
  const started = projected && ctx.today && P.start <= ctx.today, stoodIn = `so its opening cash is ${fromForecast ? 'the forecast' : 'projected from the previous period’s goal'} (${fmt(openingCash)})`;
  if (started && (cov.openingsUnread || []).includes(P.id)) flag('warn', `This period started ${label(P.start)}, but Pepper can’t read its record of what was pending as each period began, ${stoodIn} until that’s repaired. Then Pepper sets it by itself. The README says how to repair it.`, 'projected');
  else if (started) flag('warn', `This period started ${label(P.start)}, but the balance history doesn’t cover every cash and card account on ${label(addDays(P.start, -1))}, ${stoodIn}. Under Period, “Start with today’s balances” sets one by hand.`, 'projected');
  else if (projected) flag('info', `This period hasn’t started. Its opening cash is ${fromForecast ? 'what your plan forecasts for that morning' : 'projected from the previous period’s goal'} (${fmt(openingCash)}); it’s replaced by real balances when the period starts.`, 'projected');

  const rows = (ctx.rows || []).filter(r => r.date >= P.start && r.date <= P.end && (!through || r.date <= through));
  const byLine = {};
  for (const r of rows) {
    const l = lineOf(r, P);
    (byLine[l] = byLine[l] || {})[r.date] = ((byLine[l] || {})[r.date] || 0) + +r.amount;
  }
  const thruAll = cov.transactionsThrough ? minD(cov.transactionsThrough, P.end) : null;
  const rowsAll = (ctx.rows || []).filter(r => r.date >= P.start && r.date <= P.end && (!thruAll || r.date <= thruAll));
  const settled = l => sum(rowsAll.filter(r => lineOf(r, P) === l), r => +r.amount);

  const firstRow = (ctx.rows || []).reduce((m, r) => (!m || r.date < m ? r.date : m), null);
  const rowsFrom = d => !!firstRow && firstRow <= d;

  const used = new Set();
  const landedBefore = (x, day) => (x.got ? sum(x.got.filter(d => d.date < day), d => d.amount) : x.received && x.receivedOn && x.receivedOn < day ? x.amount : 0);
  const accName = id => ((ctx.accounts || []).find(a => a.id === id) || {}).name || id;
  const interestDue = [].concat(...(ctx.interestAccounts || (ctx.lastImport && ctx.lastImport.interestAccounts) || []).map(ia => interestItems(ia, P.start, P.end, { since: fromForecast ? P.start : null })
    .map(x => Object.assign({ id: `interest:${ia.account}:${x.date}`, label: `${accName(ia.account)} interest`, kind: 'interest', account: ia.account }, x))));
  const incoming = (P.incoming || []).concat(interestDue).map(x => {
    const out = Object.assign({}, x, { amount: +x.amount || 0 }), byHand = !!out.received;
    const landed = d => { used.add(d.id); Object.assign(out, { received: true, receivedOn: d.date, receivedAmount: d.amount, expected: out.amount, amount: d.amount, got: [d] }, byHand ? {} : { receivedFrom: 'feed' }); };
    if (x.kind === 'interest') {
      const d = (ctx.deposits || []).filter(dp => !used.has(dp.id) && dp.kind === 'interest' && dp.account === x.account && dp.date >= addDays(x.date, -10) && dp.date <= addDays(x.date, 10))
        .sort((a, b) => Math.abs(dnum(a.date) - dnum(x.date)) - Math.abs(dnum(b.date) - dnum(x.date)))[0];
      if (d) landed(d);
      return out;
    }
    if (x.matchAll && x.matchName) {
      const name = new RegExp(x.matchName, 'i'), [lo, hi] = x.window || [P.start, P.end];
      const got = (ctx.deposits || []).filter(dp => !used.has(dp.id) && dp.date >= lo && dp.date <= hi && name.test(dp.name));
      got.forEach(dp => used.add(dp.id));
      const total = round2(sum(got, dp => dp.amount));
      if (got.length) Object.assign(out, { receivedSoFar: total, receivedOn: got.map(dp => dp.date).sort().pop(), receivedFrom: null, expected: out.amount, got });
      if (total >= out.amount || (total >= out.amount * 0.9 && !checksToCome(out).length)) Object.assign(out, { received: true, receivedAmount: total, amount: total }, got.length ? { receivedFrom: 'feed' } : {});
      return out;
    }
    const lo = addDays(x.date || P.start, -10), hi = addDays(x.date || P.end, 45), tol = Math.max(25, Math.abs(out.amount) * 0.05);
    const name = x.matchName ? new RegExp(x.matchName, 'i') : null;
    const d = (ctx.deposits || []).filter(dp => !used.has(dp.id) && (dp.income || !byHand) && dp.date >= lo && dp.date <= hi && (name ? name.test(dp.name) : dp.kind !== 'interest' && fromAgency(dp, x, Math.abs(dp.amount - out.amount) <= tol)))
      .sort((a, b) => Math.abs(a.amount - out.amount) - Math.abs(b.amount - out.amount))[0];
    if (d) landed(d);
    return out;
  });
  const incomingLeft = sum(incoming, stillToCome);
  for (const x of incoming) x.dueAtStart = projected && !fromForecast ? x.amount : round2(x.amount - landedBefore(x, P.start));
  const onTheWayAtStart = sum(incoming, x => x.dueAtStart);
  const inTxns = Array.isArray(ctx.transactions) ? ctx.transactions.filter(t => t.date >= P.start && t.date <= P.end && (!thruAll || t.date <= thruAll)) : null;
  const moneyIn = id => -sum((inTxns || rowsAll).filter(x => +x.amount < 0 && lineOf(x, P) === 'reserve:' + id), x => +x.amount);
  const { paid: paidTo, unplaced } = paymentsTo(ctx), paidFor = new Set((ctx.events || []).filter(e => Ev.paidSoFar(paidTo.get(e) || []) >= 0.005 || (e.early && Ev.paidSoFar(e.early.paid) >= 0.005)).map(e => e.id)), single = new Set((ctx.events || []).filter(e => e.claim && !(e.payments || []).length).map(e => e.id));
  const reserves = (P.reserves || []).map(r => {
    const before = r.envelope && r.from < P.start && rowsFrom(r.from) ? planSpending({ id: r.expense, match: r.match, matchFrom: r.from, end: addDays(P.start, -1) }, { daily, events: ctx.events, path: ctx.path }).spent
      : r.countFrom && rowsFrom(r.countFrom) ? round2((ctx.rows || []).filter(x => (r.match || []).includes(x.key) && x.date < P.start && x.date >= r.countFrom).reduce((a, x) => a + +x.amount, 0)) : r.paidBefore || null;
    const spentBefore = before != null ? before : +r.spentBefore || 0;
    const owes = r.payback ? Math.max(0, +r.payback.amount || 0) : 0;
    const full = setAside(r, spentBefore);
    if (r.invest) { const moved = !!(today && r.date && today >= r.date); return Object.assign({}, r, { spentBefore: 0, reserved: full, full, spent: moved ? full : 0, left: moved ? 0 : full, over: false, closed: false, closesOn: null, released: 0, moved }); }
    const spent = round2(settled('reserve:' + r.id));
    const paidBack = owes ? round2(Math.min(owes, moneyIn(r.id))) : 0, owed = round2(owes - paidBack);
    const waiting = single.has(r.id) ? !paidFor.has(r.id) && !r.claimKeys.some(k => unplaced.has(k)) : (r.claimKeys || []).some(k => !claimSeen(k, ctx.rows));
    const closesOn = r.date ? addDays(r.until && r.until > r.date ? r.until : r.date, 7) : null, closed = !waiting && !!(today && closesOn && today > closesOn);
    const released = closed ? round2(Math.max(0, full - Math.max(0, spent - owed))) : 0;
    const reserved = round2(full - released);
    return Object.assign({}, r, { spentBefore, spentBeforeFrom: before != null ? 'feed' : 'typed', typedBefore: +r.spentBefore || 0, reserved, full, spent, left: round2(reserved - spent + owed), over: spent - owed > reserved + 0.5, closed, closesOn, released, countedBefore: before }, waiting ? { waiting } : {},
      owes ? { owes, paidBack, owed } : {});
  });
  const reservedAtStart = sum(reserves, r => r.reserved);
  const reservesLeft = sum(reserves, r => Math.max(0, r.left));
  const onTheWayNow = incomingLeft + sum(reserves, r => r.owed || 0);

  const plans = (P.plans || []).slice().sort((a, b) => (a.at < b.at ? -1 : 1));
  const current = plans[plans.length - 1] || { at: P.start, budgets: {} };
  const planTotal = round2(sum(Object.values(current.budgets || {}), v => +v || 0));
  const pot = goalless ? planTotal : round2(openingCash + onTheWayAtStart - goal - reservedAtStart);
  const lineDefs = linesFor(ctx.categories || []);
  if (byLine.debt && !lineDefs.some(l => l.key === 'debt')) lineDefs.push({ key: 'debt', label: 'Debt payments', kind: 'debt' });
  const thruIdx = known - 1;
  const monthlyBills = billsInAMonth(ctx.bills, P.start);

  const billsP = billsIn(ctx.bills, P.start, P.end).map(b => (b.unpaid && paceDay && b.date <= paceDay ? Object.assign({}, b, { date: addDays(paceDay, 1), dueOn: b.date }) : b))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const lines = lineDefs.map(L => {
    const lineBills = billsP.filter(b => b.key === L.key);
    let run = 0;
    const actual = dayList.map((d, k) => { if (k >= measured) return null; if (k <= thruIdx) run += (byLine[L.key] || {})[d] || 0; return round2(run); });
    const actualThrough = d => { const k = span(P.start, d) - 1; return k < 0 ? 0 : k > thruIdx ? (thruIdx >= 0 ? actual[thruIdx] : 0) : actual[k]; };
    const segs = plans.map((pl, s) => {
      const budget = +(pl.budgets || {})[L.key] || 0, bills = lineBills.filter(b => b.date >= pl.at);
      const base = pl.at <= P.start ? 0 : pl.spent ? +pl.spent[L.key] || 0 : actualThrough(addDays(pl.at, -1));
      return { at: pl.at, until: s + 1 < plans.length ? addDays(plans[s + 1].at, -1) : P.end, budget, bills, rest: Math.max(0, budget - sum(bills, b => b.amount)), base };
    });
    const plan = dayList.map(d => {
      const sg = segs.filter(x => x.at <= d || (x.at > P.start && addDays(x.at, -1) === d)).pop();
      if (!sg) return 0;
      return round2(sg.base + sg.rest * span(sg.at, d) / span(sg.at, P.end) + Math.min(sg.budget, sum(sg.bills.filter(b => b.date <= d), b => b.amount)));
    });
    const last = segs[segs.length - 1] || { at: P.start, budget: 0, base: 0 };
    const total = round2(last.base + last.budget);
    const spent = known ? actual[thruIdx] : 0;
    const expected = known ? plan[measured - 1] : 0;
    const left = round2(total - spent);
    const billsLeft = round2(sum(lineBills.filter(b => b.date > (through || addDays(P.start, -1))), b => b.amount));
    const late = round2(actualThrough(addDays(last.at, -1)) - last.base);
    return {
      key: L.key, label: L.label, kind: L.kind, budget: total, budgetUnder: segs.map(s => round2(s.base + s.budget)), segmentBudget: last.budget, segmentFrom: last.at,
      usual: Math.max(0, Math.floor(((+(P.weights || {})[L.key] || 0) - (monthlyBills[L.key] || 0)) * 100) / 100),
      bills: lineBills, billsTotal: round2(sum(lineBills, b => b.amount)), billsLeft, perDayFree: after > 0 ? round2((left - billsLeft) / after) : null,
      perDayPlanFree: round2(Math.max(0, last.budget - sum(lineBills.filter(b => b.date >= last.at), b => b.amount)) / span(last.at, P.end)),
      spent: round2(spent), expected: round2(expected),
      pace: round2(spent - expected), left, late,
      actual, plan, active: total > 0 || Math.abs(spent) >= 0.5,
    };
  });

  const T = {
    budget: round2(sum(lines, l => l.budget)), spent: round2(sum(lines, l => l.spent)), expected: round2(sum(lines, l => l.expected)),
  };
  T.left = round2(T.budget - T.spent);
  T.fresh = !!known && current.at > P.start && paceDay <= current.at;
  T.pace = round2(T.spent - T.expected);
  T.billsLeft = round2(sum(lines, l => l.billsLeft));
  T.perDayFree = after > 0 ? round2((T.left - T.billsLeft) / after) : null;
  T.perDayPlanFree = round2(sum(lines, l => l.perDayPlanFree));
  const allocatedNow = sum(lineDefs, L => +(current.budgets || {})[L.key] || 0);
  const releasedSince = sum(reserves.filter(r => r.closed && r.closesOn >= current.at), r => r.released);
  const potNow = goalless ? allocatedNow : plans.length > 1 && current.basis ? +current.basis.pot + (+current.basis.goal - goal) + releasedSince : pot;
  T.unallocated = round2(potNow - allocatedNow);
  T.series = {
    actual: dayList.map((d, k) => (k >= measured ? null : round2(sum(lines, l => l.actual[k])))),
    plan: dayList.map((d, k) => round2(sum(lines, l => l.plan[k]))),
  };

  const latest = latestBalances(ctx.balances || []);
  const cashNow = cashOf(latest, ctx.accounts || []);
  const cashIds = new Set(cashNow.rows.map(r => r.id));
  const pend = (cov.pending || []).filter(x => cashIds.has(x.account));
  const pendingAdj = round2(-sum(pend.filter(x => x.inBalance === false), x => (+x.net || 0) + (+x.transit || 0)));
  if (pendingAdj) { cashNow.balances = cashNow.total; cashNow.total = round2(cashNow.total + pendingAdj); }
  cashNow.pendingAdj = pendingAdj;
  const balancesCash = cashNow.total;
  const from = projected ? P.start : maxD(P.start, P.opening.asOf || P.start);
  const gotSince = x => round2((x.received ? x.amount : x.receivedSoFar || 0) - landedBefore(x, from));
  const interestIn = (ctx.deposits || []).filter(dp => dp.kind === 'interest' && !used.has(dp.id) && cashIds.has(dp.account) && dp.date >= from);
  const incomeIn = (ctx.deposits || []).filter(dp => dp.income && !used.has(dp.id) && cashIds.has(dp.account) && dp.date >= from);
  const sale = !projected && cov.sale && cov.sale.landed && cov.sale.landed >= from && cov.sale.landed <= P.end ? cov.sale : null;
  const moneyWasPending = !projected && !P.opening.settlesOn && Object.values(P.opening.pendingByAccount || { all: P.opening.pendingNet }).some(v => +v < 0);
  const notInOpening = !!sale && !moneyWasPending && (sale.landed > from || !!P.opening.auto);
  let ledger = null, kept = notInOpening ? sale.amount : 0;
  if (!projected && thruAll && thruAll >= P.start) {
    const since = rowsAll.filter(r => r.date >= from);
    const spentSince = sum(since, r => +r.amount);
    const interest = round2(sum(interestIn, dp => dp.amount));
    const invested = sum(reserves.filter(r => r.invest && r.moved && (!r.date || r.date >= from)), r => r.full), saleIn = [];
    const arrivedNow = () => sum(incoming, gotSince) + sum(incomeIn.concat(saleIn), dp => dp.amount);
    if (sale) {
      const byHand = incoming.find(x => x.received && gotSince(x) && !x.got && Math.abs(x.amount - sale.amount) <= Math.max(25, sale.amount * 0.05));
      const missing = Math.abs(balancesCash - (openingCash - spentSince + arrivedNow() + interest - invested) - sale.amount) <= 1;
      if (missing) kept = sale.amount;
      if (missing || (notInOpening && !byHand)) saleIn.push({ name: sale.label, amount: sale.amount, date: sale.landed });
      else if (notInOpening) byHand.amount = sale.amount;
    }
    const arrived = arrivedNow();
    ledger = round2(openingCash - spentSince + arrived + interest - invested);
    const parts = { from, opening: openingCash, spent: round2(spentSince), arrived: round2(arrived), interest, invested: round2(invested),
      arrivedItems: incoming.map(x => ({ label: x.label, amount: round2(gotSince(x)), on: x.receivedOn || null })).filter(x => Math.abs(x.amount) >= 0.005)
        .concat(incomeIn.concat(saleIn).map(dp => ({ label: dp.name, amount: dp.amount, on: dp.date }))) };
    Object.assign(cashNow, { fromBalances: balancesCash, ledger, total: ledger, source: 'transactions', interest, parts });
  }
  const replanPot = goalless ? round2(Math.max(0, T.left)) : round2(cashNow.total + onTheWayNow - goal - reservesLeft - kept);
  const live = !projected && !goalless;
  T.spare = live ? round2(replanPot - T.left) : T.unallocated;
  const endCash = projected ? round2(openingCash + onTheWayAtStart - T.budget - reservedAtStart)
    : round2(cashNow.total + onTheWayNow - Math.max(0, T.left) - reservesLeft);

  if (!cov.transactionsThrough) flag('warn', `No daily spending imported for this period yet. Press Refresh.`, 'missing');
  else if (through < P.end) {
    const gap = today ? span(addDays(cov.transactionsThrough, 1), minD(addDays(today, -1), P.end)) : 0;
    if (gap > 0) flag('warn', `Spending after ${label(cov.transactionsThrough)} isn’t imported yet (${gap} day${gap === 1 ? '' : 's'}). Those days count as $0 until the next import, so you may be further along than this shows.`, 'stale');
  }
  for (const c of cov.connections || []) if (c.needsAttention) flag('warn', `${c.via === 'simplefin' ? 'SimpleFIN’s' : 'Pepper’s'} connection to ${c.institution} needs attention (${c.status || 'error'}), so its accounts may be out of date. Sign in again under Connections on the Accounts page.`, 'connection');
  if (cov.pendingCount) flag('info', `${cov.pendingCount} pending transaction${cov.pendingCount === 1 ? ' is' : 's are'} included; amounts can change when they post.${pendingAdj ? ` Cash counts ${fmt(Math.abs(pendingAdj))} ${pendingAdj > 0 ? 'coming in' : 'going out'} that your balances don’t show yet.` : ''}`, 'pending');
  for (const x of pend.filter(x => x.inBalance === true)) flag('info', `${((ctx.accounts || []).find(a => a.id === x.account) || {}).name || x.account}’s balance is ahead of its transactions: it already holds ${x.count === 1 ? 'a charge' : `${x.count} charges`} (${fmt(x.net)}) that your bank’s feed still lists as pending. Pepper counts ${x.count === 1 ? 'it' : 'them'} once, and this clears up by itself when ${x.count === 1 ? 'it posts' : 'they post'}.`, 'pending');
  for (const x of pend.filter(x => x.inBalance == null && Math.abs(+x.net || 0) >= 1)) flag('warn', `Pepper can’t tell whether ${((ctx.accounts || []).find(a => a.id === x.account) || {}).name || x.account}’s ${fmt(Math.abs(+x.net))} pending is in its balance, so cash may be off by that much.`, 'pending');
  const U = cov.uncategorized;
  if (U && U.count) {
    if (+U.net > 5) flag('warn', `${U.count} uncategorized transaction${U.count === 1 ? '' : 's'} since ${label(U.since)} add up to ${fmt(+U.net)} of spending that isn’t in any category. File them under To file on Transactions.`, 'uncategorized');
    else flag('info', `${U.count} uncategorized transaction${U.count === 1 ? '' : 's'} since ${label(U.since)} net to ${fmt(-(+U.net))} coming in (transfers between your accounts and interest), so no spending is missing.`, 'uncategorized');
  }
  for (const r of cashNow.rows) {
    if (r.balance == null) flag('warn', `No balance for ${r.name}, so cash is missing it.`, 'balance');
    else if (today && span(r.date, today) > 3) flag('warn', `${r.name}’s balance is from ${label(r.date)}. Refresh its connection on Accounts.`, 'balance');
  }
  for (const r of reserves) {
    if (r.over) flag('warn', `${r.label} has used ${fmt(r.spent)} of its ${fmt(r.reserved)} reserve.`, 'reserve');
    if (r.closed && r.released >= 1) flag('info', `${r.label} closed ${label(r.closesOn)} with ${fmt(r.released)} unspent. It’s back in the plan as buffer until you re-plan.`, 'reserve');
    if (r.owed > 0.5) {
      const who = r.payback.from || 'Someone', what = r.payback.for || r.label, by = r.payback.by;
      const cats = (r.payback.into ? [r.payback.into] : r.match || []).map(m => m.replace('events/', '')).join(' or ') || 'its category';
      if (by && today && today > addDays(by, 7)) flag('warn', `${who} was to pay back ${fmt(r.owed)} for ${what} by ${label(by)}, and it hasn’t landed in ${cats} yet.`, 'payback');
      else flag('info', `${who} owes you ${fmt(r.owed)} for ${what}${by ? ` (by ${label(by)})` : ''}. It counts as money on its way until it lands in ${cats}.`, 'payback');
    }
  }
  for (const x of incoming) {
    if (x.receivedFrom === 'feed') flag('info', `${x.label}: ${fmt(x.receivedAmount)} arrived ${label(x.receivedOn)}${Math.abs(x.receivedAmount - x.expected) >= 1 ? ` (you expected ${fmt(x.expected)})` : ''}. Marked received from your bank’s feed.`, 'incoming');
    else if (!x.received && x.date && today && today > addDays(x.date, 7)) flag('warn', `${x.receivedSoFar ? `The last ${fmt(stillToCome(x))} of ${x.label}` : `${x.label} (${fmt(x.amount)})`} was expected ${label(x.date)} and hasn’t shown up yet.`, 'incoming');
  }
  let recon = null;
  if (ledger != null) {
    const diff = round2(balancesCash - ledger);
    const txs = ctx.transactions || null, openPend = P.opening.pendingByAccount || null;
    const isSale = m => cov.sale && m.account === cov.sale.account && m.date === cov.sale.date && Math.abs(+m.amount + cov.sale.amount) < 0.005, counted = m => (isSale(m) ? kept : m.date >= from && (kept || !thruAll || m.date <= thruAll));
    const accounts = [], acctName = id => ((ctx.accounts || []).find(a => a.id === id) || {}).name || id;
    if (txs) for (const r of cashNow.rows) {
      const open = P.opening.accounts[r.id];
      if (open == null || r.balance == null) continue;
      const mine = txs.filter(t => t.account === r.id);
      if (!openPend && +P.opening.pendingNet && mine.length) continue;
      const pendNow = sum(pend.filter(x => x.account === r.id && x.inBalance === false), x => (+x.net || 0) + (+x.transit || 0));
      const movedOwn = sum((cov.moves || []).filter(m => m.account === r.id && counted(m)), m => +m.amount);
      const spent = sum(mine.filter(t => t.date >= from && (!thruAll || t.date <= thruAll)), t => +t.amount);
      const arrived = sum(incoming, x => sum((x.got || []).filter(d => d.date >= from && d.account === r.id), d => d.amount)) + sum(interestIn.concat(incomeIn).filter(dp => dp.account === r.id), dp => dp.amount);
      const moved = round2((r.balance - pendNow) - (open - ((openPend || {})[r.id] || 0)));
      const off = round2(moved + spent + movedOwn - arrived);
      if (Math.abs(off) < 25) continue;
      const recent = today ? (cov.moves || []).filter(m => m.account === r.id && counted(m) && span(m.date, today) <= CATCH_UP_DAYS) : [];
      const lag = catchingUp(off, recent);
      accounts.push(Object.assign({ id: r.id, name: r.name, off, noTransactions: !mine.length && !(ctx.deposits || []).some(dp => dp.account === r.id) }, recent.length ? { moving: true } : {}, lag ? { catchingUp: lag.map(m => {
        const other = (cov.moves || []).find(o => o.account !== r.id && o.date === m.date && Math.abs(+o.amount + +m.amount) < 0.005);
        return { date: m.date, amount: round2(+m.amount), other: other ? other.account : null };
      }) } : {}));
    }
    const lagging = accounts.filter(a => a.catchingUp), unexplained = round2(diff - sum(lagging, a => a.off));
    recon = { from, through: thruAll, ledger, balances: balancesCash, diff, accounts, catchingUp: round2(sum(lagging, a => a.off)), unexplained };
    if (lagging.length && Math.abs(diff) >= 25) {
      const said = lagging.map(a => a.catchingUp.map(m => `${a.name} hasn’t reported the ${fmt(Math.abs(m.amount))} that moved ${m.amount > 0 ? `out${m.other ? ` to ${acctName(m.other)}` : ''}` : `in${m.other ? ` from ${acctName(m.other)}` : ''}`} on ${label(m.date)} yet`).join('; ')).join('; ');
      flag('info', `${said}. Pepper counts that money once, from your transactions (cash ${fmt(ledger)}), and this clears up by itself when the balance catches up.`, 'recon');
    }
    if (Math.abs(unexplained) >= 25) {
      const unmatched = accounts.filter(a => !a.catchingUp);
      const where = unmatched.map(a => `${a.name} is ${fmt(Math.abs(a.off))} ${a.off < 0 ? 'lower' : 'higher'}${a.noTransactions ? ` with nothing behind it (Pepper gets only its balance, no transactions)` : ' than its transactions explain'}`);
      flag('warn', `Your balances are ${fmt(Math.abs(unexplained))} ${unexplained < 0 ? 'lower' : 'higher'} than your transactions since ${label(from)} explain, so cash is counted from your transactions: ${fmt(ledger)}. `
        + (where.length ? `${where.join('; ')}. ` : '')
        + (unmatched.some(a => a.moving) ? `Money moved between your accounts in the last ${CATCH_UP_DAYS} days, and a transfer or a card payment that has left one and not reached the other yet clears up when it lands${cov.pendingCount ? ` (there are ${cov.pendingCount} pending)` : ''}. ` : '')
        + `If money really came or went with no transaction (a deposit, a fee, a move to an investment), retake the opening under Period so cash matches your balances.`, 'recon');
    }
  }
  for (const l of lines) if (l.billsTotal > l.budget + 0.5) flag('warn', `${l.label}: ${fmt(l.billsTotal)} of bills are due in this period (${l.bills.map(b => `${b.name} ${label(b.date)}`).join(', ')}), more than its ${fmt(l.budget)} budget.`, 'bills');
  if (goalless && endCash < -0.5) {
    const usd = v => fmt(Math.abs(v) < 100 ? v : Math.round(v)), low = bankLow(ctx.bankRun && ctx.bankRun(), P.start, P.end);
    const where = !low ? '' : low.bank < -0.004 ? `, and your bank goes ${usd(-low.bank)} under $0 on ${label(low.date)}`
      : `, carried on your cards into the next period, and ${low.bank < low.cushion - 0.004 ? `your bank drops to ${usd(low.bank)} on ${label(low.date)}, under your ${usd(low.cushion)} cushion` : `your lowest bank balance is ${usd(low.bank)} on ${label(low.date)}`}`;
    flag('warn', `This plan spends ${usd(-endCash)} more than it starts with${where}. Cash on ${label(addDays(P.end, 1))} counts what you owe on your cards. Your bank pays each card when its statement comes due.`, 'plan');
  }
  if (Math.abs(T.spare) >= 1) flag(T.spare < 0 && (!live || T.spare <= -25) ? 'warn' : 'info', T.spare >= 0 ? `${fmt(T.spare)} isn’t assigned to a category. It’s a buffer unless you give it one.`
    : live ? `Your categories have ${fmt(-T.spare)} more left than today’s cash leaves for them. Re-plan to bring them back in line.` : `Your category budgets add up to ${fmt(-T.spare)} more than the plan has to spend.`, 'plan');

  return {
    period: P, days: N, dayList, through, known, after, today, paceDay, measured,
    opening: { cash: openingCash, rows: openingRows, asOf: projected ? null : P.opening.asOf, projected, fromForecast, pendingNet: projected ? 0 : +P.opening.pendingNet || 0, betweenAccounts: projected ? 0 : +P.opening.betweenAccounts || 0, source: projected ? null : P.opening.source || null, corrections: projected ? [] : P.opening.corrections || [] },
    goalless, goal, endCash,
    incoming, incomeIn, depositsUsed: [...used], onTheWayAtStart: round2(onTheWayAtStart), onTheWayNow: round2(onTheWayNow),
    reserves, reservedAtStart: round2(reservedAtStart), reservesLeft: round2(reservesLeft),
    pot, potPerDay: round2(pot / N), plans, current, lines, totals: T, startingPlan: plans.length ? startingPlanOf(plans[0], lines) : null,
    now: Object.assign({ cash: cashNow, replanPot, replanFrom: today && today > P.start ? minD(today, P.end) : P.start }, kept ? { kept } : {}),
    recon, flags,
  };
}

function replan(A) {
  const at = A.now.replanFrom;
  const k = span(A.period.start, at) - 2;
  const before = l => (k < 0 ? 0 : l.actual[k] != null ? l.actual[k] : l.spent);
  const spentToday = round2(sum(A.lines, l => l.spent - before(l)));
  const pot = round2(A.now.replanPot + spentToday);
  const fundsUsual = A.plans.map(pl => A.lines.some(l => l.usual > 0 && +(pl.budgets || {})[l.key] > 0));
  const from = fundsUsual.lastIndexOf(true);
  const L = A.lines.map(l => ({
    key: l.key, usual: l.usual, left: round2((from < 0 ? l.budget : l.budgetUnder[from]) - before(l)),
    due: round2(sum((l.bills || []).filter(b => b.date >= at), b => b.amount)),
  }));
  const beyondBills = x => Math.max(0, x.left - x.due);
  const held = new Set();
  let raw;
  for (;;) {
    const free = L.filter(x => !held.has(x.key));
    const rest = pot - sum(L.filter(x => held.has(x.key)), x => x.due) - sum(free, x => x.left);
    const share = rest > 0 && free.some(x => x.usual > 0) ? x => x.usual : beyondBills, S = sum(free, share);
    raw = Object.fromEntries(L.map(x => [x.key, held.has(x.key) ? x.due : x.left + (S > 0 ? rest * share(x) / S : 0)]));
    const under = free.filter(x => raw[x.key] < x.due - 0.005);
    if (!under.length) break;
    for (const x of under) held.add(x.key);
  }
  const budgets = {};
  for (const x of L) { const v = held.has(x.key) ? x.due : Math.max(x.due, Math.floor(raw[x.key] + 1e-6)); if (v >= 0.01) budgets[x.key] = v; }
  return {
    at, budgets,
    spent: Object.fromEntries(A.lines.filter(l => Math.abs(before(l)) >= 0.005).map(l => [l.key, before(l)])),
    basis: Object.assign({ cash: A.now.cash.total, onTheWay: A.onTheWayNow, goal: A.goal, reserves: A.reservesLeft, pot },
      Math.abs(spentToday) >= 0.005 ? { spentToday } : {}, A.now.cash.ledger != null ? { cashFrom: 'transactions', balances: A.now.cash.fromBalances } : {}),
  };
}

function monthShares(from, to) {
  const out = [];
  for (let d = from; d <= to; ) {
    const y = +d.slice(0, 4), m = +d.slice(5, 7), dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const monthEnd = `${d.slice(0, 7)}-${String(dim).padStart(2, '0')}`, end = monthEnd < to ? monthEnd : to;
    out.push({ ym: d.slice(0, 7), y, share: span(d, end) / dim, from: d, to: end });
    d = addDays(end, 1);
  }
  return out;
}
function budgetsFrom(from, to, profileOf, kindOf, bills) {
  const out = {};
  for (const m of monthShares(from, to)) {
    const prof = profileOf(kindOf(m.from), m.y) || {}, monthlyBills = billsInAMonth(bills, m.from);
    for (const [k, v] of Object.entries(prof)) if (+v > 0) out[k] = (out[k] || 0) + Math.max(0, v - (monthlyBills[k] || 0)) * m.share;
  }
  for (const b of billsIn(bills, from, to)) out[b.key] = (out[b.key] || 0) + b.amount;
  for (const k of Object.keys(out)) { out[k] = round2(out[k]); if (!out[k]) delete out[k]; }
  return out;
}
function usualMonth(budgets, from, to, bills) {
  const months = sum(monthShares(from, to), m => m.share), monthly = billsInAMonth(bills, from), due = {};
  for (const b of billsIn(bills, from, to)) due[b.key] = (due[b.key] || 0) + b.amount;
  return Object.fromEntries(Object.entries(budgets).map(([k, v]) => [k, round2(Math.max(0, v - (due[k] || 0)) / months + (monthly[k] || 0))]));
}
function followDecision(period, profileOf, kindOf, today, bills) {
  if (!period.follow || !(period.plans || []).length || period.start <= today) return period;
  const fresh = budgetsFrom(period.start, period.end, profileOf, kindOf, bills), edited = new Set(period.edited || []);
  const keep = Object.fromEntries(Object.entries(period.plans[0].budgets || {}).filter(([k]) => edited.has(k)));
  const plans = period.plans.slice();
  plans[0] = Object.assign({}, plans[0], { budgets: Object.assign({}, fresh, keep) });
  return Object.assign({}, period, { plans });
}
function payItems(o) {
  const start = o.start || o.from, from = o.from > start ? o.from : start;
  if (from > o.to) return [];
  const partsOf = o.partsOf || (ym => ({ regular: +o.payOf(ym) || 0 }));
  return monthShares(from, o.to).map(m => {
    const p = partsOf(m.ym) || {}, regular = +p.regular || 0, signOn = +p.signOn || 0, oneTime = +p.oneTime || 0, back = +p.back || 0;
    const mid = m.ym + '-15', end = monthEnd(m.from), first = start.slice(0, 7) === m.ym;
    const checks = first && start > mid ? [[end, regular + oneTime + signOn + back, { regular, oneTime, signOn: 1 }]]
      : [[mid, regular / 2 + (first ? 0 : signOn + back), { regular: regular / 2, signOn: first ? 0 : 1 }], [end, regular / 2 + oneTime + (first ? signOn + back : 0), { regular: regular / 2, oneTime, signOn: first ? 1 : 0 }]];
    const inside = checks.filter(([d]) => d >= o.from && d <= o.to && d >= start);
    const last = inside.length ? inside[inside.length - 1][0] : end;
    const detail = ([d, , x]) => ({ date: d, regular: round2(x.regular || 0), oneTime: round2(x.oneTime || 0), signOn: x.signOn ? round2(signOn) : 0,
      signOnGross: x.signOn && p.signOnGross != null ? round2(+p.signOnGross) : null, perkOneTime: x.signOn ? round2(+p.perkOneTime || 0) : 0, back: x.signOn ? round2(back) : 0, ...(x.signOn && p.signOnGross > 0 && p.workState ? { workState: p.workState } : {}) });
    const onCheck = (inside.find(([, , x]) => x.signOn) || [])[0];
    const includes = onCheck ? (back > 0.005 ? p.backs || [] : []).concat(p.taxedBacks || []).filter(b => b.amount >= 0.005)
      .map(b => ({ label: b.label, amount: round2(b.amount), ...(b.expense ? { expense: true } : {}), ...(b.taxed ? { taxed: true } : {}), date: onCheck })) : [];
    return {
      id: `pay-${m.ym}`, label: `${o.label}, ${inside.length === checks.length ? MON[+m.ym.slice(5, 7) - 1] : inside.map(([d]) => label(d)).join(' and ')}`,
      amount: round2(sum(inside, ([, v]) => v)), matchName: o.matchName, matchAll: true, window: [m.from, addDays(last, 5)], date: last, estimate: true,
      checks: inside.map(detail), ...(includes.length ? { includes } : {}),
    };
  }).filter(x => x.amount > 0);
}
const monthEnd = d => monthShares(d, addDays(d.slice(0, 7) + '-28', 4))[0].to;
function vestItems(o) {
  return (o.vests || []).filter(v => v.date >= o.from && v.date <= o.to && v.amount > 0).map(v => ({
    id: `vest-${v.date}`, label: `${o.name || o.label} stock sold at vest`, amount: round2(v.amount), date: v.date, window: [v.date, addDays(v.date, 10)], estimate: true, kind: 'vest',
  }));
}
function investItems(o) {
  if (!o.investOf) return [];
  const start = o.start || o.from, from = o.from > start ? o.from : start, out = [];
  if (from > o.to) return out;
  for (const m of monthShares(from, o.to)) {
    const end = monthEnd(m.from);
    if (end > o.to) continue;
    const v = o.investOf(m.ym) || {};
    if (+v.roth >= 1) out.push({ id: `roth-${m.ym}`, label: `${v.rothLabel || 'Roth IRA'}, ${MON[+m.ym.slice(5, 7) - 1]}`, date: end, total: round2(+v.roth), spentBefore: 0, match: [], invest: 'roth' });
    if (+v.brokerage >= 1) out.push({ id: `taxable-${m.ym}`, label: `Taxable brokerage, ${MON[+m.ym.slice(5, 7) - 1]}`, date: end, total: round2(+v.brokerage), spentBefore: 0, match: [], invest: 'brokerage' });
  }
  return out;
}
function planItems(o) {
  return { incoming: payItems(o).concat(vestItems(o)).sort((a, b) => (a.date < b.date ? -1 : 1)), reserves: investItems(o) };
}
function monthlyPeriods(o) {
  const out = [];
  let start = o.from;
  while (start <= o.until || out.length < (o.min || 0)) {
    const d = +start.slice(8, 10), dim = new Date(Date.UTC(+start.slice(0, 4), +start.slice(5, 7), 0)).getUTCDate();
    let end = `${start.slice(0, 7)}-${String(dim).padStart(2, '0')}`;
    if (dim - d + 1 < dim / 2) { const n = addDays(end, 1); end = monthShares(n, n)[0].ym + '-' + String(new Date(Date.UTC(+n.slice(0, 4), +n.slice(5, 7), 0)).getUTCDate()).padStart(2, '0'); }
    const months = monthShares(start, end);
    const name = d === 1 && months.length === 1 ? `${MON[+start.slice(5, 7) - 1]} ${start.slice(0, 4)}` : `${label(start)} – ${label(end)}`;
    out.push({
      id: `${start}-${o.key}`, label: name, start, end, cashGoal: null, virtual: true, opening: null,
      follow: { decision: o.decision, option: o.key }, edited: [],
      weights: Object.assign({}, o.weights),
      ...planItems({ from: start, to: end, start: o.payStart, partsOf: o.payParts, payOf: o.payOf, vests: o.vests, investOf: o.investOf, label: o.payLabel, name: o.name, matchName: o.matchName }),
      plans: [{ at: start, budgets: budgetsFrom(start, end, o.profileOf, o.kindOf, o.bills) }],
      note: o.note,
    });
    start = addDays(end, 1);
  }
  return out;
}
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function fmt(v) { const a = Math.abs(v), s = (v < 0 ? '−$' : '$') + a.toLocaleString('en-US', { minimumFractionDigits: a % 1 ? 2 : 0, maximumFractionDigits: 2 }); return s; }
function label(d) { const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']; return M[+d.slice(5, 7) - 1] + ' ' + (+d.slice(8, 10)); }

const api = { markReceived, stillToCome, checksToCome, setAside, BUCKET_LABELS, BILL_EVERY: EVERY, billsUntilMove, dnum, dstr, span, addDays, bankHoliday, businessDayOnOrBefore, latestBalances, cashOf, linesFor, lineOf, movedPurchases, planLines, planOf, planSpending, analyze, replan, resolvePeriod, basePath, fmt, label, monthShares, budgetsFrom, usualMonth, followDecision, monthlyPeriods, vestItems, investItems, planItems, billDates, billsIn, billMonthly };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Budget = api;
})(typeof window !== 'undefined' ? window : globalThis);
