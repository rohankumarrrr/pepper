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
const offSpan = (d, a, b) => Math.max(0, dnum(a) - dnum(d), dnum(d) - dnum(b));
function betterSpan(d, a, b) {
  const da = offSpan(d, a.span[0], a.span[1]), db = offSpan(d, b.span[0], b.span[1]);
  if (da !== db) return da < db;
  if (a.span[0] !== b.span[0]) return a.span[0] < b.span[0];
  if (a.span[1] !== b.span[1]) return a.span[1] < b.span[1];
  return String(a.id || '') < String(b.id || '');
}
const paybackMatches = (pb, key) => !!pb && (pb.into === key || (Array.isArray(pb.intos) && pb.intos.includes(key)));
function pbSpanFor(r, d, key, period) {
  const sl = r.pbSlices && r.pbSlices.length ? r.pbSlices.filter(x => (x.into ? x.into === key : r.ownKey === key || (r.match || []).includes(key))) : null;
  if (sl) {
    const bounds = d && period.pbBounds ? period.pbBounds(d) : null;
    const eligible = bounds ? sl.filter(x => x.date >= bounds[0] && x.date <= bounds[1]) : sl;
    if (!eligible.length) return null;
    if (!d) return [eligible[0].date, eligible[eligible.length - 1].date];
    const best = eligible.reduce((a, b) => {
      const da = Math.abs(dnum(a.date) - dnum(d)), db = Math.abs(dnum(b.date) - dnum(d));
      return db < da || (db === da && b.date < a.date) ? b : a;
    });
    return [best.date, best.date];
  }
  const sp = r.ownSpan || r.span || [r.from || r.date || period.start, r.to || r.date || period.end];
  if (d && period.pbBounds) {
    const [lo, hi] = period.pbBounds(d);
    if (sp[1] < lo || sp[0] > hi) return null;
  }
  return sp;
}
function matchIn(r, d, period) {
  if (r.from || r.to) return d >= (r.from || period.start) && d <= (r.to || period.end);
  if (period.pbBounds && d) {
    const [lo, hi] = period.pbBounds(d);
    if (r.rollSpan && r.rollSpan[0] <= hi && r.rollSpan[1] >= lo) return true;
    if (r.sliceDates && r.sliceDates.length) return r.sliceDates.some(x => x >= lo && x <= hi);
    const sp = r.span || (r.date ? [r.date, r.date] : null);
    return !sp || (sp[1] >= lo && sp[0] <= hi);
  }
  return d >= period.start && d <= period.end;
}
function lineOf(row, period) {
  if (row.fromLine) return row.fromLine;
  if (row.reserve) return 'reserve:' + row.reserve;
  const reserves = period.reserves || [];
  const refOf = z => ({ id: z.id, span: z.ownSpan || z.span || [z.from || z.date || period.start, z.to || z.date || period.end] });
  const bestOf = list => (list.length === 1 || !row.date ? list[0] : list.reduce((best, x) => (betterSpan(row.date, { id: x.r.id, span: x.span }, { id: best.r.id, span: best.span }) ? x : best)));
  for (const r of reserves) {
    if ((r.match || []).includes(row.key) && matchIn(r, row.date, period)) return 'reserve:' + r.id;
  }
  const claims = reserves.find(r => (r.claimKeys || []).includes(row.key));
  if (claims) return 'reserve:' + claims.id;
  const own = reserves.filter(r => r.ownKey && r.ownKey === row.key);
  let winOwn = null;
  if (own.length) {
    const pick = own.length === 1 || !row.date ? own[0] : own.reduce((best, r) => (betterSpan(row.date, refOf(r), refOf(best)) ? r : best));
    const blocked = pick.otherBlockers && pick.otherBlockers.some(b => (!b.from || !row.date || row.date >= b.from) && (!b.to || !row.date || row.date <= b.to));
    const closer = !!row.date && !!(pick.otherSpans && pick.otherSpans.some(o => betterSpan(row.date, o, refOf(pick))));
    if (!blocked && !closer) winOwn = pick;
  }
  const neg = !row.moved && +row.amount < 0;
  const isDirectPb = r => (paybackMatches(r.payback, row.key) && r.ownKey !== row.key) || (neg && r === winOwn && keysForBack(r.payback, r).includes(row.key));
  const pbs = reserves.filter(isDirectPb)
    .map(r => ({ r, span: pbSpanFor(r, row.date, row.key, period) })).filter(x => x.span);
  if (neg && pbs.length) return 'reserve:' + bestOf(pbs).r.id;
  if (neg && reserves.some(r => keysForBack(r.payback, r).includes(row.key) && (r.ownKey !== row.key || r === winOwn) && pbSpanFor(r, row.date, row.key, period))) return row.key.indexOf('events/') === 0 ? 'oneTime' : row.key;
  if (winOwn && pbs.length) {
    const bp = bestOf(pbs), ro = refOf(winOwn);
    return 'reserve:' + (!row.date || betterSpan(row.date, { id: bp.r.id, span: bp.span }, ro) ? bp.r.id : winOwn.id);
  }
  const ownInP = !!(winOwn && (!row.date || (() => {
    const [lo, hi] = period.pbBounds ? period.pbBounds(row.date) : [period.start, period.end];
    const sp = refOf(winOwn).span;
    return sp[1] >= lo && sp[0] <= hi;
  })()));
  if (winOwn && (!neg || ownInP)) return 'reserve:' + winOwn.id;
  if (pbs.length) return 'reserve:' + bestOf(pbs).r.id;
  if (neg && period.crossFrom && winOwn) {
    if (lineOf(row, period.crossFrom) !== 'reserve:' + winOwn.id) return row.key.indexOf('events/') === 0 ? 'oneTime' : row.key;
  }
  if (period.pbBounds && neg) {
    const cross = reserves.filter(r => keysForBack(r.payback, r).includes(row.key) && (r.ownKey !== row.key || r === winOwn))
      .map(r => ({ r, span: pbSpanFor(r, row.date, row.key, EVER) })).filter(x => {
        if (!x.span) return false;
        const lo = x.r.ownSpan && x.r.ownSpan[0] < x.span[0] ? x.r.ownSpan[0] : x.span[0];
        return !row.date || row.date >= addDays(lo, -60);
      });
    if (cross.length) {
      const w = bestOf(cross).r;
      if (isDirectPb(w)) return 'reserve:' + w.id;
      return row.key.indexOf('events/') === 0 ? 'oneTime' : row.key;
    }
  }
  if (winOwn) return 'reserve:' + winOwn.id;
  if (row.key.indexOf('events/') === 0) return 'oneTime';
  return row.key;
}

function movedPurchases(period) {
  const out = [];
  for (const r of period.reserves || []) for (const p of r.purchases || []) if (lineOf({ date: p.date, key: p.key, amount: p.amount }, period) !== 'reserve:' + r.id) out.push({ r, p });
  return out;
}
function movePurchases(rows, period) {
  const extra = [];
  for (const { r, p } of movedPurchases(period)) {
    const from = lineOf({ date: p.date, key: p.key, amount: p.amount }, period);
    extra.push(Object.assign({ date: p.date, key: p.key, amount: -p.amount, moved: true }, from.indexOf('reserve:') === 0 ? { reserve: from.slice(8) } : { fromLine: from }), { date: p.date, key: p.key, amount: p.amount, reserve: r.id, moved: true });
  }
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
function pbBoundsOf(periods, P0) {
  const raw = Array.isArray(periods) ? periods : periods && (periods.periods || ((periods.doc && periods.doc.plan) || {}).periods);
  const list = Array.isArray(raw) ? raw : raw && raw.plan && Array.isArray(raw.plan.periods) ? raw.plan.periods : null;
  return d => {
    if (P0 && d >= P0.start && d <= P0.end) return [P0.start, P0.end];
    if (list && list.length) {
      const q = list.find(p => p && p.start <= d && d <= p.end);
      if (q) return [q.start, q.end];
    }
    return [d.slice(0, 7) + '-01', monthEnd(d)];
  };
}
function planLines(events, path, periods, P0, today) {
  return Object.assign({}, EVER, { reserves: Ev ? Ev.forPeriod(EVER, events || [], path, today).reserves : [], pbBounds: pbBoundsOf(periods, P0) });
}
function expenseForRow(row, expenses, events, path, periods) {
  const byId = new Map((events || []).filter(Boolean).map(e => [e.expense, e]));
  const list = (expenses || []).filter(x => {
    if (!x || x.archived) return false;
    const e = byId.get(x.id);
    if (e && Array.isArray(e.payments) && !e.payments.length && Math.abs(+e.amount || 0) < 0.005) return false;
    return !Ev || (e ? !e.archived && Ev.applies(e, path) : Ev.applies(x, path));
  });
  if (!row || !list.length) return null;
  const byTx = row.id && list.find(x => (x.txs || []).includes(row.id));
  if (byTx) return byTx;
  if (!row.key) return null;
  const idOf = x => (byId.has(x.id) ? byId.get(x.id).id : x.id);
  const live = events && events.length ? planLines(events, path, periods, null, periods && periods.today) : null;
  const liveById = live ? new Map(live.reserves.map(r => [r.id, r])) : null;
  const matchTo = x => ('matchTo' in x ? x.matchTo : x.end);
  const byMatch = list.find(x => {
    if (!(x.match || []).includes(row.key)) return false;
    const mf = x.matchFrom || x.start, mt = matchTo(x);
    if (mf) return row.date >= mf && (!mt || row.date <= mt);
    const r = liveById && liveById.get(idOf(x));
    return !!(r && (!row.date || matchIn(r, row.date, live)));
  });
  if (byMatch) return byMatch;
  if (!Ev) return null;
  const byKey = list.filter(x => (byId.has(x.id) ? Ev.tripKey(byId.get(x.id)) : Ev.tripKey(x)) === row.key);
  if (!byKey.length) return null;
  const spanOf = x => {
    const sp = byId.has(x.id) ? Ev.tripSpan(byId.get(x.id)) : null;
    if (sp) return sp;
    return x.start ? [x.start, x.end && x.end >= x.start ? x.end : x.start] : null;
  };
  const pick = byKey.length === 1 || !row.date ? byKey[0] : byKey.reduce((best, x) => {
    const sb = spanOf(best), sx = spanOf(x);
    if (!sx) return best;
    if (!sb) return x;
    return betterSpan(row.date, { id: idOf(x), span: sx }, { id: idOf(best), span: sb }) ? x : best;
  });
  if (live) {
    const sp = spanOf(pick), pid = idOf(pick);
    const pickR = liveById.get(pid);
    const pickPb = pickR && keysForBack(pickR.payback, pickR).includes(row.key) ? pbSpanFor(pickR, row.date, row.key, live) : null;
    const pickPbEver = pickR && keysForBack(pickR.payback, pickR).includes(row.key) ? pbSpanFor(pickR, row.date, row.key, EVER) : null;
    const pickInP = !!(sp && (!row.date || (() => { const [lo, hi] = live.pbBounds(row.date); return sp[1] >= lo && sp[0] <= hi; })()));
    const hasSamePb = +row.amount < 0 && live.reserves.some(z => keysForBack(z.payback, z).includes(row.key) && (z.ownKey !== row.key || z.id === pid) && pbSpanFor(z, row.date, row.key, live));
    const stolen = live.reserves.some(r => {
      if (r.id === pid) return false;
      if ((r.match || []).includes(row.key) && (!row.date || matchIn(r, row.date, live))) return true;
      if ((r.claimKeys || []).includes(row.key)) return true;
      if (paybackMatches(r.payback, row.key) && r.ownKey !== row.key) {
        const rs = pbSpanFor(r, row.date, row.key, live);
        const cmp = +row.amount < 0 ? pickPb : sp;
        if (rs && (!cmp || !row.date || betterSpan(row.date, { id: r.id, span: rs }, { id: pid, span: cmp }))) return true;
      }
      if (+row.amount < 0 && keysForBack(r.payback, r).includes(row.key) && r.ownKey !== row.key) {
        if (!pickPb && pbSpanFor(r, row.date, row.key, live)) return true;
        if (!pickInP && !hasSamePb) {
          const re = pbSpanFor(r, row.date, row.key, EVER);
          const lo = re && (r.ownSpan && r.ownSpan[0] < re[0] ? r.ownSpan[0] : re[0]);
          if (re && (!row.date || row.date >= addDays(lo, -60)) && (!pickPbEver || !row.date || betterSpan(row.date, { id: r.id, span: re }, { id: pid, span: pickPbEver }))) return true;
        }
      }
      return !!(row.date && r.ownKey === row.key && r.ownSpan && (!sp || betterSpan(row.date, { id: r.id, span: r.ownSpan }, { id: pid, span: sp })));
    });
    if (stolen) return null;
  }
  return pick;
}
function planOf(row, P) {
  const line = row.key ? lineOf(row, P) : '', r = P.reserves.find(z => line === 'reserve:' + z.id);
  return (r && r.expense) || null;
}
function expandDaily(daily, transactions) {
  if (!Array.isArray(transactions) || !transactions.length) return daily || [];
  const dSum = new Map(), tMap = new Map();
  for (const r of daily || []) if (r && r.key) {
    const k = r.date + '|' + r.key;
    dSum.set(k, round2((dSum.get(k) || 0) + +r.amount));
  }
  for (const t of transactions) if (t && t.key && Math.abs(+t.amount || 0) >= 0.005) {
    const k = t.date + '|' + t.key;
    if (!tMap.has(k)) tMap.set(k, []);
    tMap.get(k).push(t);
  }
  const replace = new Set();
  for (const [k, list] of tMap) {
    if (list.length > 1 && list.some(t => +t.amount > 0) && list.some(t => +t.amount < 0) && Math.abs(sum(list, t => +t.amount) - (dSum.get(k) || 0)) < 0.01) replace.add(k);
  }
  if (!replace.size) return daily || [];
  const out = (daily || []).filter(r => !r || !r.key || !replace.has(r.date + '|' + r.key));
  for (const k of replace) for (const t of tMap.get(k)) out.push({ date: t.date, key: t.key, amount: +t.amount });
  return out;
}
function planSpending(x, ctx) {
  const base = planLines(ctx.events, ctx.path, ctx, null, ctx.today), all = base.reserves, at = all.findIndex(r => r.expense === x.id);
  const arch = x.kind !== 'envelope' && x.archived ? (typeof x.archived === 'string' ? x.archived : x.archivedOn || null) : null;
  let from = (all[at] && x.archived && all[at].from) || x.matchFrom || x.start || null;
  let to = (all[at] && x.archived && all[at].to) || x.end || null;
  if (arch && ((to && to > arch) || ((x.match || []).length && from && !to))) to = arch;
  const ev = (ctx.events || []).find(e => e && e.expense === x.id);
  const emptyEv = !!(ev && Array.isArray(ev.payments) && !ev.payments.length && Math.abs(+ev.amount || 0) < 0.005);
  const own = Ev ? (ev ? Ev.tripKey(ev) : Ev.tripKey(x)) : null;
  const ownSpan = (all[at] && all[at].ownSpan) || (own && from ? [from, to && to >= from ? to : from] : null);
  const expDaily = expandDaily(ctx.daily || ctx.rows || [], ctx.transactions);
  let extraBack = [];
  if (ev && own && all[at] && all[at].payback) {
    const evCtx = { daily: expDaily, transactions: ctx.transactions, events: ctx.events, path: ctx.path, periods: ctx, today: ctx.today, through: ctx.through };
    const L = tripLedger(ev, null, evCtx, { P: base, daily: expDaily, transactions: Array.isArray(ctx.transactions) ? ctx.transactions : null, moved: movedPurchases(base) });
    extraBack = L.usedBackMoves || [];
  }
  const basePur = (all[at] && all[at].purchases) || [];
  const mine = Object.assign({ purchases: [] }, all[at] || { id: 'plan:' + x.id, expense: x.id }, { match: !emptyEv && (from || at >= 0) ? (x.match || []).slice() : [], from, to, purchases: extraBack.length ? basePur.concat(extraBack) : basePur }, own && (at >= 0 || ownSpan || !all.some(r => r.ownKey === own)) ? { ownKey: own } : {}, ownSpan ? { ownSpan } : {});
  const P = Object.assign({}, base, { reserves: at < 0 ? all.concat([mine]) : all.map((r, k) => (k === at ? mine : r)) }), line = 'reserve:' + mine.id;
  const itsKeys = new Set([line].concat(P.reserves.filter(r => r.id === mine.id).flatMap(r => (r.match || []).concat((r.payback || {}).into, (r.payback || {}).intos || [], r.ownKey).filter(Boolean))));
  const onLine = r => !!r.key && (!!r.reserve || itsKeys.has(r.key)) && lineOf(r, P) === line;
  const rows = movePurchases(expDaily, P).filter(r => Math.abs(+r.amount) >= 0.005 && onLine(r));
  const moved = movedPurchases(P).filter(m => m.p.tx), into = new Set(moved.filter(m => m.r === mine).map(m => m.p.tx));
  const away = new Set(moved.filter(m => m.r !== mine && onLine(m.p)).map(m => m.p.tx));
  const buys = (ctx.transactions || []).filter(t => into.has(t.id) || (!away.has(t.id) && onLine(t)));
  const spent = round2(sum(rows, r => +r.amount));
  return { rows, buys, spent, left: x.kind === 'envelope' ? round2((+x.cap || 0) - spent) : null, from, to };
}
const fromAgency = (dp, x, near) => { const who = x.agency && TX.isRefund(dp) ? TX.agencyIn(dp.name, [x.agency]) : null; return who ? who === x.agency && dp.amount >= Math.min(100, 0.8 * x.amount) : near; };
const claimSeen = (key, rows) => (rows || []).some(r => r.key === key && +r.amount > 0.005);
const paymentsTo = ctx => (Ev ? Ev.placePayments(ctx.events, ctx.rows, ctx.path) : { paid: new Map(), unplaced: new Set() });
const setAside = (r, before = +r.spentBefore || 0) => Math.max(r.part ? +r.total : (r.paidBefore || r.earlyBack || (r.ownKey && before > 0)) ? -(Math.max(0, +(r.payback || {}).amount || 0) + (+r.earlyBack || 0)) : 0, (+r.total || 0) - before) || 0;
function everRowsOf(ctx, P0) {
  const P = planLines(ctx.events, ctx.path, ctx, P0, ctx.today);
  return { P, daily: expandDaily(ctx.daily || ctx.rows || [], ctx.transactions), transactions: Array.isArray(ctx.transactions) ? ctx.transactions : null, moved: movedPurchases(P) };
}
function backFromOf(slices, ownSpan) {
  const out = {}, start = ownSpan && ownSpan[0];
  for (const s of slices) for (const k of s.backKeys) {
    const f = addDays(start && start < s.date ? start : s.date, -60);
    if (!out[k] || f < out[k]) out[k] = f;
  }
  return out;
}
function tripRowsIn(e, rEver, ever, inRange, backKeys, backFrom) {
  const { P, daily, transactions, moved } = ever, id = e.id, line = 'reserve:' + id;
  const inMatch = x => (rEver.match || []).includes(x.key) && matchIn(rEver, x.date, P);
  const isOwn = x => !!rEver.ownKey && x.key === rEver.ownKey;
  const ownOrMatch = x => isOwn(x) || inMatch(x);
  const backOwner = x => {
    const l = lineOf(x, P);
    const inLine = l.indexOf('reserve:') === 0 ? (P.reserves || []).find(z => z.id === l.slice(8)) : null;
    if (inLine && (!paybackMatches(inLine.payback, x.key) || !!pbSpanFor(inLine, x.date, x.key, P) || ((inLine.match || []).includes(x.key) && matchIn(inLine, x.date, P)) || (inLine.claimKeys || []).includes(x.key) || inLine.ownKey === x.key)) return inLine.id;
    const pick = list => (list.length <= 1 || !x.date ? (list[0] ? list[0].r.id : null) : list.reduce((best, z) => (betterSpan(x.date, { id: z.r.id, span: z.span }, { id: best.r.id, span: best.span }) ? z : best)).r.id);
    const same = (P.reserves || []).filter(r => keysForBack(r.payback, r).includes(x.key)).map(r => ({ r, span: pbSpanFor(r, x.date, x.key, P) })).filter(z => z.span);
    if (same.length) return pick(same);
    return pick((P.reserves || []).filter(r => keysForBack(r.payback, r).includes(x.key)).map(r => ({ r, span: pbSpanFor(r, x.date, x.key, EVER) })).filter(z => {
      if (!z.span) return false;
      const lo = z.r.ownSpan && z.r.ownSpan[0] < z.span[0] ? z.r.ownSpan[0] : z.span[0];
      return !x.date || x.date >= addDays(lo, -60);
    }));
  };
  const isBackOnly = x => +x.amount < 0 && !!backKeys && backKeys.has(x.key) && !(ownOrMatch(x) && lineOf(x, P) === line) && (!backFrom || !backFrom[x.key] || x.date >= backFrom[x.key]) && backOwner(x) === id;
  const direct = daily.filter(x => inRange(x.date) && !!x.key && ownOrMatch(x) && lineOf(x, P) === line);
  const added = (e.purchases || []).filter(p => inRange(p.date) && !!p.key && !(ownOrMatch(p) && lineOf(p, P) === line)).map(p => ({ date: p.date, key: p.key, amount: +p.amount, reserve: id }));
  const takenMoved = moved.filter(m => m.r.id !== id && inRange(m.p.date) && ownOrMatch(m.p) && lineOf(m.p, P) === line);
  const taken = takenMoved.map(m => ({ date: m.p.date, key: m.p.key, amount: -(+m.p.amount) }));
  const takenTxs = new Set(takenMoved.map(m => m.p.tx).filter(Boolean));
  const takenLoose = takenMoved.filter(m => !m.p.tx).map(m => ({ p: m.p, used: false }));
  const isTakenTx = x => {
    if (x.id && takenTxs.has(x.id)) return true;
    const hit = takenLoose.find(t => !t.used && t.p.date === x.date && t.p.key === x.key && Math.abs(+t.p.amount - +x.amount) < 0.01);
    if (hit) { hit.used = true; return true; }
    return false;
  };
  const txFrom = transactions && transactions.length ? transactions.reduce((m, t) => (!m || t.date < m ? t.date : m), null) : null;
  const creditRows = [], backRows = [], posOwn = [];
  let hasRawTx = false;
  const addCred = (x, own, withTx) => { if (+x.amount < 0 && x.key) { const amt = round2(-(+x.amount)); creditRows.push(Object.assign({ date: x.date, key: x.key, amount: amt, own }, withTx && x.id ? { tx: x.id } : {})); } };
  const visit = (list, dateOk, withTx) => {
    for (const x of list) {
      if (!dateOk(x.date) || !inRange(x.date) || !x.key) continue;
      if (withTx && ownOrMatch(x) && lineOf(x, P) === line && isTakenTx(x)) continue;
      if (ownOrMatch(x) && lineOf(x, P) === line) {
        if (withTx && Math.abs(+x.amount) >= 0.005) hasRawTx = true;
        if (+x.amount >= 0.005) posOwn.push({ date: x.date, key: x.key, amount: +x.amount });
        else if (+x.amount < 0) addCred(x, true, withTx);
      } else if (+x.amount < 0 && isBackOnly(x)) {
        addCred(x, false, withTx);
        backRows.push(Object.assign({ date: x.date, key: x.key, amount: +x.amount }, withTx && x.id ? { tx: x.id } : {}));
      }
    }
  };
  if (txFrom) {
    visit(transactions, d => d >= txFrom, true);
    visit(daily, d => d < txFrom, false);
  } else visit(daily, () => true, false);
  const ownRows = direct.concat(added, taken);
  return { ownRows, posOwn, creditRows, backRows, hasRawTx };
}
function keysForBack(payback, rEver) {
  if (!payback || !(+payback.amount > 0)) return [];
  const explicit = Array.isArray(payback.intos) && payback.intos.length ? payback.intos : payback.into ? [payback.into] : [];
  const def = !explicit.length || payback.open ? [rEver.ownKey].concat(rEver.match || []).filter(Boolean) : [];
  return [...new Set(explicit.concat(def))];
}
function consumeCredits(slices, creditRows, posOwn) {
  const keyBackOf = k => round2(sum(slices.filter(s => s.backKeys.includes(k)), s => s.back));
  const isCancelRefund = cr => cr.amount > keyBackOf(cr.key) + 0.005 && (posOwn || []).some(p => p.key === cr.key && p.date <= cr.date && Math.abs(+p.amount - cr.amount) < 0.01);
  const sorted = creditRows.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.own !== b.own ? (a.own ? -1 : 1) : a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const pool = sorted.filter(cr => !(cr.own && isCancelRefund(cr))).map(cr => Object.assign({}, cr, { rem: cr.amount, used: 0 }));
  let total = 0;
  for (const s of slices) {
    let need = s.back, got = 0;
    const by = {};
    for (const cr of pool) {
      if (need < 0.005) break;
      if (!s.backKeys.includes(cr.key) || cr.rem < 0.005) continue;
      const take = round2(Math.min(need, cr.rem));
      cr.rem = round2(cr.rem - take);
      cr.used = round2(cr.used + take);
      need = round2(need - take);
      got = round2(got + take);
      by[cr.key] = round2((by[cr.key] || 0) + take);
    }
    s.paidBack = got;
    s.paidBackBy = by;
    s.owed = round2(s.back - got);
    total = round2(total + got);
  }
  const usedOwnBack = [], usedBackMoves = [];
  for (const cr of pool) {
    if (cr.used < 0.005) continue;
    if (cr.own) usedOwnBack.push({ date: cr.date, amount: cr.used });
    else usedBackMoves.push(Object.assign({ date: cr.date, key: cr.key, amount: -cr.used }, cr.tx ? (Math.abs(cr.used - cr.amount) < 0.005 ? { tx: cr.tx } : { splitTx: cr.tx }) : {}));
  }
  return { total, usedOwnBack, usedBackMoves };
}
function tripLedger(e, cutoff, ctx, ever) {
  const ev = ever || everRowsOf(ctx), rEver = ev.P.reserves.find(z => z.id === e.id) || { id: e.id, ownKey: Ev.tripKey(e), ownSpan: Ev.tripSpan(e), match: e.match || [], from: e.from, to: e.to };
  const slices = Ev.slices([e], ctx.today).map(s => {
    const back = s.payback ? Math.max(0, +s.payback.amount || 0) : 0, net = round2(-(+s.amount || 0));
    return { id: s.id, date: Ev.day(s.date), paid: !!s.paid, net, back, gross: round2(net + back), backKeys: keysForBack(s.payback, rEver), paidBack: 0, paidBackBy: {}, owed: back, grossUsed: 0, grossLeft: round2(net + back) };
  }).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const allBackKeys = new Set(slices.flatMap(s => s.backKeys));
  const maxDay = ctx.through || ctx.today || null;
  const inRange = d => (!cutoff || d < cutoff) && (!maxDay || d <= maxDay);
  const { ownRows, posOwn, creditRows, backRows } = tripRowsIn(e, rEver, ev, inRange, allBackKeys, backFromOf(slices, rEver.ownSpan));
  if (!ownRows.length && !backRows.length) return { hasRows: false, slices, usedBackMoves: [], rEver };
  const { total: consumedBack, usedOwnBack, usedBackMoves } = consumeCredits(slices, creditRows, posOwn);
  if (!ownRows.length && consumedBack < 0.005) return { hasRows: false, slices, usedBackMoves: [], rEver };
  const byDay = new Map();
  for (const x of ownRows) byDay.set(x.date, round2((byDay.get(x.date) || 0) + +x.amount));
  for (const u of usedOwnBack) byDay.set(u.date, round2((byDay.get(u.date) || 0) + u.amount));
  const pool = [...byDay.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([date, amt]) => ({ date, amt }));
  const matchPaid = (loOff, hiOff) => {
    const pairs = [];
    for (const s of slices) {
      if (!s.paid || s.gross - s.grossUsed < 0.005) continue;
      const lo = addDays(s.date, loOff), hi = addDays(s.date, hiOff), sd = dnum(s.date);
      for (const p of pool) {
        if (p.date < lo || p.date > hi || p.amt < 0.005) continue;
        pairs.push({ s, p, d: Math.abs(dnum(p.date) - sd) });
      }
    }
    pairs.sort((a, b) => a.d - b.d || (a.s.date < b.s.date ? -1 : a.s.date > b.s.date ? 1 : a.p.date < b.p.date ? -1 : a.p.date > b.p.date ? 1 : a.s.id < b.s.id ? -1 : a.s.id > b.s.id ? 1 : 0));
    for (const { s, p } of pairs) {
      const room = round2(s.gross - s.grossUsed);
      if (room < 0.005 || p.amt < 0.005) continue;
      const take = round2(Math.min(p.amt, room));
      p.amt = round2(p.amt - take);
      s.grossUsed = round2(s.grossUsed + take);
      s.matchedOn = s.matchedOn && s.matchedOn < p.date ? s.matchedOn : p.date;
    }
  };
  matchPaid(-3, 5);
  for (const s of slices) {
    if (!s.paid || s.grossUsed >= 0.005 || s.gross < 0.005) continue;
    const lo = addDays(s.date, -30), hi = addDays(s.date, -4);
    for (let i = pool.length - 1; i >= 0; i--) {
      const p = pool[i];
      if (p.date < lo || p.date > hi) continue;
      if (Math.abs(p.amt - s.gross) < 0.01) {
        p.amt = 0;
        s.grossUsed = s.gross;
        s.matchedOn = p.date;
        break;
      }
    }
  }
  const matchedPaid = slices.filter(s => s.paid && s.grossUsed >= 0.005).sort((a, b) => (a.matchedOn < b.matchedOn ? -1 : a.matchedOn > b.matchedOn ? 1 : a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1));
  for (let i = 0; i < pool.length; i++) {
    const p = pool[i];
    if (p.amt > -0.005) continue;
    let rem = round2(-p.amt);
    let exQ = null, exS = null;
    for (let j = i - 1; j >= 0; j--) if (Math.abs(pool[j].amt - rem) < 0.01) { exQ = pool[j]; break; }
    for (let k = matchedPaid.length - 1; k >= 0; k--) {
      const s = matchedPaid[k];
      if (s.matchedOn <= p.date && Math.abs(s.grossUsed - rem) < 0.01) { exS = s; break; }
    }
    if (exQ || exS) {
      if (exS && (!exQ || exQ.date < exS.matchedOn)) {
        const cut = round2(Math.min(exS.grossUsed, rem));
        exS.grossUsed = round2(exS.grossUsed - cut);
        exS.refundedOn = p.date;
        exS.refundedAmt = round2((exS.refundedAmt || 0) + cut);
        p.amt = round2(p.amt + cut);
        rem = round2(rem - cut);
      } else {
        const cut = round2(Math.min(exQ.amt, rem));
        exQ.amt = round2(exQ.amt - cut);
        p.amt = round2(p.amt + cut);
        rem = round2(rem - cut);
      }
    }
    for (let j = i - 1; j >= 0 && rem >= 0.005; j--) {
      const q = pool[j];
      if (q.amt < 0.005) continue;
      const cut = round2(Math.min(q.amt, rem));
      q.amt = round2(q.amt - cut);
      p.amt = round2(p.amt + cut);
      rem = round2(rem - cut);
    }
    for (let k = matchedPaid.length - 1; k >= 0 && rem >= 0.005; k--) {
      const s = matchedPaid[k];
      if (s.matchedOn > p.date || s.grossUsed < 0.005) continue;
      const cut = round2(Math.min(s.grossUsed, rem));
      s.grossUsed = round2(s.grossUsed - cut);
      s.refundedOn = p.date;
      s.refundedAmt = round2((s.refundedAmt || 0) + cut);
      p.amt = round2(p.amt + cut);
      rem = round2(rem - cut);
    }
  }
  for (const s of slices) {
    if (!s.paid || s.grossUsed >= 0.005 || (s.refundedAmt || 0) < 0.005) continue;
    const need = Math.min(round2(s.gross - s.grossUsed), s.refundedAmt);
    if (need < 0.005) continue;
    const lo = s.refundedOn, hi = addDays(s.refundedOn, 5);
    for (const p of pool) {
      if (p.date < lo || p.date > hi || Math.abs(p.amt - need) >= 0.01) continue;
      if (slices.some(u => !u.paid && Math.abs(dnum(p.date) - dnum(u.date)) <= 3)) continue;
      p.amt = 0;
      s.grossUsed = round2(s.grossUsed + need);
      s.refundedAmt = round2(s.refundedAmt - need);
      break;
    }
  }
  for (const s of slices) if (s.paid) s.grossLeft = round2(s.gross - s.grossUsed);
  for (const s of slices) {
    if (s.paid) continue;
    let need = s.gross;
    for (const p of pool) {
      if (need < 0.005) break;
      if (p.amt < 0.005) continue;
      const use = round2(Math.min(need, p.amt));
      p.amt = round2(p.amt - use);
      s.grossUsed = round2(s.grossUsed + use);
      need = round2(need - use);
    }
    s.grossLeft = round2(s.gross - s.grossUsed);
  }
  for (const s of slices) {
    if (!s.paid || s.grossLeft < 0.005) continue;
    for (const p of pool) {
      if (s.grossLeft < 0.005) break;
      if (p.amt < 0.005 || p.date >= s.date) continue;
      const use = round2(Math.min(s.grossLeft, p.amt));
      p.amt = round2(p.amt - use);
      s.grossUsed = round2(s.grossUsed + use);
      s.grossLeft = round2(s.grossLeft - use);
    }
  }
  return { hasRows: true, slices, usedBackMoves, rEver };
}
function tripBeforeInfo(r, P, ctx, ever) {
  if (!Ev || r.part || !r.ownKey || !r.expense || !ctx.events) return { before: null, paidBack: 0 };
  const e = ctx.events.find(x => x && x.id === r.id && x.expense === r.expense);
  if (!e) return { before: null, paidBack: 0 };
  const L = tripLedger(e, P.start, ctx, ever);
  if (!L.hasRows) return { before: null, paidBack: 0 };
  const cur = L.slices.filter(s => s.date >= P.start && s.date <= P.end);
  const paidBack = round2(sum(cur, s => s.paidBack));
  const before = round2(sum(cur, s => s.grossUsed - s.paidBack));
  if (Math.abs(before) < 0.005 && paidBack < 0.005) return { before: null, paidBack: 0 };
  return { before, paidBack };
}
function tripPaidBackInfo(r, P, ctx, ever) {
  if (!Ev || r.part || !r.ownKey || !r.expense || !ctx.events) return null;
  const e = ctx.events.find(x => x && x.id === r.id && x.expense === r.expense);
  if (!e) return null;
  const L = tripLedger(e, addDays(P.end, 1), ctx, ever);
  const cur = L.slices.filter(s => s.date >= P.start && s.date <= P.end);
  return { paidBack: round2(sum(cur, s => s.paidBack)), owedKeys: [...new Set(cur.filter(s => s.owed > 0.5).flatMap(s => s.backKeys))] };
}
function tripForecastState(e, ctx) {
  const out = new Map();
  if (!Ev || !e || !Ev.tripKey(e)) return out;
  const L = tripLedger(e, null, ctx, null);
  for (const s of L.slices) out.set(s.id, { grossLeft: s.grossLeft, owed: s.owed, date: s.date, used: s.grossUsed >= 0.005 || s.paidBack >= 0.005 });
  return out;
}
function spentBeforeOf(r, P, ctx, ever) {
  const daily = ctx.daily || ctx.rows || [], first = daily.reduce((m, x) => (!m || x.date < m ? x.date : m), null);
  const rowsFrom = d => !!first && first <= d;
  if (r.envelope && r.from < P.start && rowsFrom(r.from)) {
    return planSpending({ id: r.expense, match: r.match, matchFrom: r.from, end: addDays(P.start, -1) }, { daily, events: ctx.events, path: ctx.path, periods: ctx.periods }).spent;
  }
  if (r.countFrom && rowsFrom(r.countFrom)) {
    return round2((ctx.rows || daily).filter(x => (r.match || []).includes(x.key) && x.date < P.start && x.date >= r.countFrom).reduce((a, x) => a + +x.amount, 0));
  }
  const { before } = tripBeforeInfo(r, P, ctx, ever);
  if (before != null) return before;
  return r.paidBefore || null;
}
function paidBackBeforeOf(r, P, ctx, ever) {
  return tripBeforeInfo(r, P, ctx, ever).paidBack;
}
function applyEarlyTrips(P, ctx, ever) {
  if (!Ev || !ctx.events) return P.reserves || [];
  const res = (P.reserves || []).map(r => Object.assign({}, r)), byId = new Map(res.map(r => [r.id, r]));
  const { byKey: tripByKey, blockers: tripBlockers } = Ev.ownCompetitors(ctx.events, ctx.path);
  const nextDay = addDays(P.end, 1), maxDay = ctx.through || ctx.today || null;
  const inP = d => d >= P.start && d <= P.end && (!maxDay || d <= maxDay);
  for (const e of ctx.events) {
    const own = Ev.tripKey(e);
    if (!own || e.archived || !Ev.applies(e, ctx.path)) continue;
    const L0 = tripLedger(e, P.start, ctx, ever);
    const future0 = L0.slices.filter(s => s.date > P.end), past0 = L0.slices.filter(s => s.date < P.start), cur0 = L0.slices.filter(s => s.date >= P.start && s.date <= P.end);
    const futureOpen = round2(sum(future0, s => s.grossLeft)) >= 0.005 || round2(sum(future0, s => s.grossUsed)) >= 0.005 || round2(sum(future0, s => s.owed)) >= 0.005;
    const pastOwed = round2(sum(past0, s => s.owed)) >= 0.005, curOwed = round2(sum(cur0, s => s.owed)) >= 0.005;
    const pastPaid = past0.some(s => s.paid && (s.grossUsed >= 0.005 || (s.grossLeft >= 0.005 && addDays(s.date, 5) >= P.start) || ((s.refundedAmt || 0) >= 0.005 && s.refundedOn && addDays(s.refundedOn, 5) >= P.start)));
    if (!futureOpen && !pastOwed && !curOwed && !pastPaid) continue;
    const L1 = tripLedger(e, nextDay, ctx, ever);
    const byS0 = new Map(L0.slices.map(s => [s.id, s]));
    let delta = 0;
    for (const s1 of L1.slices) {
      const s0 = byS0.get(s1.id);
      if (!s0) continue;
      const dBack = round2(s1.paidBack - s0.paidBack);
      if (s1.date > P.end) delta = round2(delta + round2(s1.grossUsed - s0.grossUsed) - dBack);
      else if (s1.date < P.start) {
        const dGross = future0.length || s1.paid ? round2(s1.grossUsed - s0.grossUsed) : 0;
        if (Math.abs(dGross) >= 0.005) delta = round2(delta + dGross);
        if (dBack > 0) delta = round2(delta - dBack);
      }
    }
    const allBackKeys = new Set(L1.slices.flatMap(s => s.backKeys));
    const { ownRows, hasRawTx } = tripRowsIn(e, L1.rEver, ever, inP, allBackKeys, backFromOf(L1.slices, L1.rEver.ownSpan));
    const backMoves = (L1.usedBackMoves || []).filter(b => inP(b.date) && lineOf(b, P) !== 'reserve:' + e.id);
    const have = byId.get(e.id);
    if (have) {
      if (Math.abs(delta) >= 0.005) have.total = round2((+have.total || 0) + delta);
      if (delta < -0.005) have.earlyBack = round2((+have.earlyBack || 0) - delta);
      if (backMoves.length) have.purchases = (have.purchases || []).concat(backMoves);
      continue;
    }
    if (!futureOpen && !pastOwed && !curOwed && Math.abs(delta) < 0.005) continue;
    const dayNet = new Map();
    for (const x of ownRows) {
      const dk = x.date + '|' + x.key;
      dayNet.set(dk, round2((dayNet.get(dk) || 0) + +x.amount));
    }
    const hasActivity = backMoves.length > 0 || hasRawTx || [...dayNet.values()].some(v => Math.abs(v) >= 0.005);
    if (!hasActivity && Math.abs(delta) < 0.005) continue;
    const spentInP = round2(sum(ownRows, x => +x.amount) + sum(backMoves, m => +m.amount));
    const future1 = L1.slices.filter(s => s.date > P.end);
    const due = (future1.length ? future1 : L1.slices).map(s => s.date).sort()[0];
    const last = ownRows.concat(backMoves).map(x => x.date).sort().pop() || P.end, ts = Ev.tripSpan(e);
    const others = (tripByKey.get(own) || []).filter(x => x.id !== e.id);
    const blocks = (tripBlockers.get(own) || []).filter(x => x.id !== e.id).map(({ from, to }) => ({ from, to }));
    const w = Ev.windowOf(e), partTotal = Math.min(spentInP, delta);
    const inPDate = !!(L1.rEver && (L1.rEver.rollSpan || L1.rEver.sliceDates || L1.rEver.span || L1.rEver.date) && matchIn(L1.rEver, P.start, ever.P));
    res.push(Object.assign({ id: e.id, label: e.label, date: last, total: partTotal, spentBefore: 0, match: w.from || w.to || inPDate ? (e.match || []).slice() : [], ownKey: own, event: true, expense: e.expense, note: e.note, part: { due, settled: future1.length ? future1.every(s => s.grossLeft < 0.5) : true } }, w, ts ? { ownSpan: ts } : {}, others.length ? { otherSpans: others } : {}, blocks.length ? { otherBlockers: blocks } : {}, backMoves.length ? { purchases: backMoves } : {}));
  }
  const order = new Map(ctx.events.map((e, k) => [e && e.id, k]));
  const rankOf = r => (r.event && order.has(r.id) ? order.get(r.id) : -1);
  res.sort((a, b) => rankOf(a) - rankOf(b));
  return res;
}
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
  const today = ctx.today, P0 = resolvePeriod(period, ctx.events, ctx.path, ctx.today), cov = ctx.coverage || {}, daily = expandDaily(ctx.rows || [], ctx.transactions);
  const thruAll0 = cov.transactionsThrough ? minD(cov.transactionsThrough, P0.end) : null;
  const ever = everRowsOf({ daily, transactions: ctx.transactions, events: ctx.events, path: ctx.path, periods: ctx.periods, today }, P0);
  const P = Object.assign({}, P0, { reserves: applyEarlyTrips(P0, { daily, transactions: ctx.transactions, events: ctx.events, path: ctx.path, periods: ctx.periods, today, through: thruAll0 }, ever).concat(carriedClaims(P0, ctx)), crossFrom: ever.P });
  ctx = Object.assign({}, ctx, { rows: movePurchases(daily, P) });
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
  const movedNeg = movedPurchases(P).filter(m => +m.p.amount < 0 && m.p.date >= P.start && m.p.date <= P.end && (!thruAll || m.p.date <= thruAll));
  const inTxns = Array.isArray(ctx.transactions) ? ctx.transactions.filter(t => t.date >= P.start && t.date <= P.end && (!thruAll || t.date <= thruAll)) : null;
  const moneyIn = id => {
    const line = 'reserve:' + id;
    const raw = -sum((inTxns || rowsAll.filter(x => !x.moved)).filter(x => +x.amount < 0 && lineOf(x, P) === line), x => +x.amount);
    const out = -sum(movedNeg.filter(m => lineOf({ date: m.p.date, key: m.p.key, amount: m.p.amount }, P) === line), m => +m.p.amount);
    const into = -sum(movedNeg.filter(m => m.r.id === id), m => +m.p.amount);
    return Math.max(0, round2(raw - out + into));
  };
  const { paid: paidTo, unplaced } = paymentsTo(ctx), paidFor = new Set((ctx.events || []).filter(e => Ev.paidSoFar(paidTo.get(e) || []) >= 0.005 || (e.early && Ev.paidSoFar(e.early.paid) >= 0.005)).map(e => e.id)), single = new Set((ctx.events || []).filter(e => e.claim && !(e.payments || []).length).map(e => e.id));
  const reserves = (P.reserves || []).map(r => {
    const beforeCtx = { daily, rows: ctx.rows, transactions: ctx.transactions, events: ctx.events, path: ctx.path, periods: ctx.periods, today, through: thruAll };
    const before = spentBeforeOf(r, P, beforeCtx, ever);
    const spentBefore = before != null ? before : +r.spentBefore || 0;
    const owes = r.payback ? Math.max(0, +r.payback.amount || 0) : 0;
    const full = setAside(r, spentBefore);
    if (r.invest) { const moved = !!(today && r.date && today >= r.date); return Object.assign({}, r, { spentBefore: 0, reserved: full, full, spent: moved ? full : 0, left: moved ? 0 : full, over: false, closed: false, closesOn: null, released: 0, moved }); }
    const spent = round2(settled('reserve:' + r.id));
    const tripPb = owes ? tripPaidBackInfo(r, P, beforeCtx, ever) : null;
    const paidBack = owes ? round2(Math.min(owes, tripPb != null ? tripPb.paidBack : moneyIn(r.id))) : 0, owed = round2(owes - paidBack);
    const waiting = single.has(r.id) ? !paidFor.has(r.id) && !r.claimKeys.some(k => unplaced.has(k)) : (r.claimKeys || []).some(k => !claimSeen(k, ctx.rows));
    const closesOn = r.date ? addDays(r.until && r.until > r.date ? r.until : r.date, 7) : null, closed = !waiting && !!(today && closesOn && today > closesOn);
    const released = closed ? round2(Math.max(0, full - Math.max(Math.min(0, spent), spent - owed))) : 0;
    const reserved = round2(full - released);
    return Object.assign({}, r, { spentBefore, spentBeforeFrom: before != null ? 'feed' : 'typed', typedBefore: +r.spentBefore || 0, reserved, full, spent, left: round2(reserved - spent + owed), over: spent - owed > reserved + 0.5, closed, closesOn, released, countedBefore: before }, waiting ? { waiting } : {},
      owes ? Object.assign({ owes, paidBack, owed }, tripPb && tripPb.owedKeys.length ? { owedKeys: tripPb.owedKeys } : {}) : {});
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
    if (r.over) flag('warn', r.reserved < 0 ? `${r.label} is ${fmt(-r.left)} over after ${fmt(-r.reserved)} ${r.part ? 'paid back' : !(r.paidBefore || r.spentBefore > 0.5) ? 'paid back earlier' : 'fronted earlier'}.` : `${r.label} has used ${fmt(r.spent)} of its ${fmt(r.reserved)} reserve.`, 'reserve');
    if (r.closed && r.released >= 1) flag('info', `${r.label} closed ${label(r.closesOn)} with ${fmt(r.released)} unspent. It’s back in the plan as buffer until you re-plan.`, 'reserve');
    if (r.owed > 0.5) {
      const who = r.payback.from || 'Someone', what = r.payback.for || r.label, by = r.payback.by;
      const pbKeys = r.owedKeys && r.owedKeys.length ? r.owedKeys : keysForBack(r.payback, r);
      const cats = pbKeys.map(m => m.replace('events/', '')).join(' or ') || 'its category';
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

const api = { markReceived, stillToCome, checksToCome, setAside, BUCKET_LABELS, BILL_EVERY: EVERY, billsUntilMove, dnum, dstr, span, addDays, bankHoliday, businessDayOnOrBefore, latestBalances, cashOf, linesFor, lineOf, movedPurchases, planLines, planOf, expenseForRow, planSpending, spentBeforeOf, paidBackBeforeOf, tripForecastState, analyze, replan, resolvePeriod, basePath, fmt, label, monthShares, budgetsFrom, usualMonth, followDecision, monthlyPeriods, vestItems, investItems, planItems, billDates, billsIn, billMonthly };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Budget = api;
})(typeof window !== 'undefined' ? window : globalThis);
