(function (root) {
'use strict';

const DAY = 864e5;
const dnum = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / DAY;
const dstr = n => new Date(n * DAY).toISOString().slice(0, 10);
const addDays = (d, n) => dstr(dnum(d) + n);
const r2 = v => Math.round(v * 100) / 100;
const SHARE_DECIMALS = 4;
const roundShares = v => Math.round(v * 10 ** SHARE_DECIMALS) / 10 ** SHARE_DECIMALS;
const EPS = 0.0005;
const INVESTED = ['brokerage', 'roth', 'k401', 'ira'];
const CORE = /^(SPAXX|FDRXX|FZFXX|SPRXX|FZDXX|FCASH|CORE)$/i;
const isCash = h => !!(h && (h.cash || CORE.test(h.ticker || '') || /money market/i.test(h.name || '')));
const averaged = h => !isCash(h) && /mutual fund/i.test(h.type || '');

function longFrom(acquired) {
  const y = +acquired.slice(0, 4) + 1, m = +acquired.slice(5, 7), d = +acquired.slice(8, 10);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return addDays(`${y}-${String(m).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`, 1);
}

const priceAt = P => d => { if (!P || !P.p || !P.p.length) return null; const i = dnum(d) - dnum(P.from); return i < 0 ? null : P.p[Math.min(i, P.p.length - 1)]; };
const qtyAt = pts => d => { let q = null; for (const [day, v] of pts) { if (day > d) break; q = v; } return q; };
function dense(by, to) {
  const days = Object.keys(by).filter(d => by[d] != null).sort();
  if (!days.length) return null;
  const end = to && to > days[days.length - 1] ? to : days[days.length - 1], p = [];
  let last = null;
  for (let n = dnum(days[0]); n <= dnum(end); n++) { const d = dstr(n); if (by[d] != null) last = by[d]; p.push(last); }
  return { from: days[0], p };
}
const unpack = P => { const by = {}; if (P && P.p) P.p.forEach((v, i) => { if (v != null) by[addDays(P.from, i)] = v; }); return by; };
const squeeze = pts => pts.filter((x, i) => i === 0 || Math.abs(x[1] - pts[i - 1][1]) > 1e-9);
function merge(prev, next) {
  if (!prev || !prev.qty) return next;
  const out = Object.assign({}, next, { prices: {}, qty: {} });
  for (const t of new Set(Object.keys(prev.prices || {}).concat(Object.keys(next.prices || {})))) {
    const P = dense(Object.assign(unpack((prev.prices || {})[t]), unpack((next.prices || {})[t])), null);
    if (P) out.prices[t] = P;
  }
  const accts = new Set((next.holdings || []).map(h => h.account));
  for (const k of new Set(Object.keys(prev.qty || {}).concat(Object.keys(next.qty || {})))) {
    const a = (prev.qty || {})[k] || [], b = (next.qty || {})[k] || [];
    let pts;
    if (b.length) pts = a.filter(([d]) => d < b[0][0]).concat(b);
    else { pts = a.slice(); if (accts.has(k.split('/')[0]) && pts.length && pts[pts.length - 1][1] !== 0 && next.asOf > pts[pts.length - 1][0]) pts.push([next.asOf, 0]); }
    if (pts.length) out.qty[k] = squeeze(pts);
  }
  return out;
}
const text = doc => JSON.stringify(doc, null, 2).replace(/\[\s+([^[\]{}]*?)\s+\]/g, (m, inner) => `[${inner.split(/,\s*\n\s*/).join(', ')}]`) + '\n';

function lotsOf(o) {
  const { fund, pts, price, today, first, pos } = o, avg = averaged(fund), lots = [], sold = [], checks = [];
  const byDate = (a, b) => ((a.acquired || '') < (b.acquired || '') ? -1 : (a.acquired || '') > (b.acquired || '') ? 1 : 0);
  let start = o.start;
  for (const l of (o.opening || []).slice().sort(byDate)) lots.push(Object.assign({ source: 'fidelity' }, l, { qty: +l.qty, paid: l.paid != null ? +l.paid : +l.cost }));
  if (!lots.length && !o.events && pts.length && start == null) {
    const [d0, q0] = pts[0], p0 = price(d0);
    if (q0 > EPS) lots.push({ acquired: d0, qty: q0, paid: p0 != null ? q0 * p0 : 0, source: 'feed', before: !first || d0 <= first, unknown: p0 == null });
    start = d0;
  }
  if (o.seedCheck && start) {
    const there = qtyAt(pts)(start), had = lots.reduce((a, l) => a + l.qty, 0);
    if (there != null && Math.abs(there - had) > EPS) checks.push({ kind: 'seed', on: start, lots: roundShares(had), feed: roundShares(there) });
  }
  let total = lots.reduce((a, l) => a + l.paid, 0);
  const sell = (d, qty, p) => {
    let left = qty;
    const each = total / Math.max(EPS, lots.reduce((a, l) => a + l.qty, 0));
    while (left > EPS && lots.length) {
      const l = lots[0], take = Math.min(l.qty, left), basis = avg ? take * each : l.paid * take / l.qty;
      sold.push({ date: d, acquired: l.acquired, qty: roundShares(take), proceeds: p != null ? r2(take * p) : null, cost: r2(basis), long: !!l.acquired && d >= longFrom(l.acquired), unknown: !!l.unknown });
      l.paid -= avg ? 0 : basis; l.qty -= take; total -= basis; left -= take;
      if (l.qty <= EPS) lots.shift();
    }
    if (left > EPS) checks.push({ kind: 'oversold', on: d, qty: roundShares(left) });
  };
  for (const e of o.events || []) {
    if (e.qty > EPS) { lots.push({ acquired: e.date, qty: e.qty, paid: e.cost, source: 'fidelity' }); total += e.cost; }
    else if (e.qty < -EPS) sell(e.date, -e.qty, e.price);
  }
  let prev = start != null ? qtyAt(pts)(start) : null;
  if (prev == null) prev = lots.reduce((a, l) => a + l.qty, 0);
  for (const [d, q] of pts) {
    if (start != null && d <= start) continue;
    const dq = q - prev, p = price(d);
    prev = q;
    if (dq > EPS) { lots.push({ acquired: d, qty: dq, paid: p != null ? dq * p : 0, source: 'feed', unknown: p == null }); total += p != null ? dq * p : 0; }
    else if (dq < -EPS) sell(d, -dq, p);
  }
  const shares = lots.reduce((a, l) => a + l.qty, 0);
  if (pos && pos.cost != null && Math.abs(pos.qty - shares) <= EPS) {
    if (avg) total = pos.cost;
    else if (Math.abs(pos.cost - lots.reduce((a, l) => a + l.paid, 0)) > 0.015) checks.push({ kind: 'cost', fidelity: pos.cost, lots: r2(lots.reduce((a, l) => a + l.paid, 0)) });
  }
  const each = shares > EPS ? total / shares : 0;
  const costs = lots.map(l => r2(avg ? l.qty * each : l.paid));
  if (avg && costs.length) {
    const big = costs.indexOf(Math.max(...costs));
    costs[big] = r2(costs[big] + r2(total) - r2(costs.reduce((a, c) => a + c, 0)));
  }
  const out = lots.map((l, i) => {
    const cost = costs[i], value = r2(l.qty * fund.price), lf = l.acquired ? longFrom(l.acquired) : null;
    return { account: fund.account, ticker: fund.ticker, acquired: l.acquired, qty: roundShares(l.qty), cost, value, gain: r2(value - cost),
      longFrom: lf, long: !lf || today >= lf, source: l.source, before: !!l.before, unknown: !!l.unknown };
  });
  if (Math.abs(shares - fund.qty) > EPS) checks.push({ kind: 'count', lots: roundShares(shares), feed: roundShares(fund.qty) });
  if (pos && Math.abs(pos.qty - fund.qty) > EPS) checks.push({ kind: 'positions', fidelity: roundShares(pos.qty), feed: roundShares(fund.qty) });
  return { lots: out, sold, checks, avg, average: each };
}

const sharesOf = r => (!r.cash && r.ticker && r.qty ? r.qty : 0);
function cashOf(r) {
  if (r.plan || r.kind === 'marketValue') return 0;
  if (r.cash && r.kind === 'reinvest') return 0;
  if (!r.cash && r.ticker && r.qty && !/^(buy|sell|reinvest)$/.test(r.kind)) return 0;
  return r.amount;
}
function between(points) {
  const P = points.filter(x => x[1] != null && isFinite(x[1]) && x[1] > 0).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  if (!P.length) return () => null;
  return d => {
    if (d <= P[0][0]) return P[0][1];
    for (let i = 1; i < P.length; i++) if (d <= P[i][0]) { const a = P[i - 1], b = P[i], t = (dnum(d) - dnum(a[0])) / Math.max(1, dnum(b[0]) - dnum(a[0])); return a[1] + (b[1] - a[1]) * t; }
    return P[P.length - 1][1];
  };
}

function dividendsOf(account, funds, Q, P, first, through) {
  const cash = funds.filter(isCash), held = funds.filter(f => !isCash(f));
  const qc = d => cash.reduce((a, f) => a + (Q[f.key](d) || 0), 0);
  const valueOn = d => funds.reduce((a, f) => { const q = Q[f.key](d), p = isCash(f) ? 1 : P[f.ticker](d); return a + (q != null && p != null ? q * p : 0); }, 0);
  const days = [...new Set(funds.flatMap(f => f.points.map(x => x[0])))].filter(d => d > first && d <= through).sort();
  const moves = [];
  for (const d of days) {
    const before = addDays(d, -1), dc = qc(d) - qc(before);
    if (Math.abs(dc) >= 0.005) moves.push({ d, kind: 'cash', amount: dc });
    for (const f of held) {
      const q0 = Q[f.key](before) || 0, q1 = Q[f.key](d), p = P[f.ticker](d);
      if (q1 == null || Math.abs(q1 - q0) <= EPS || p == null) continue;
      moves.push({ d, kind: q1 > q0 ? 'buy' : 'sell', fund: f, amount: Math.abs(q1 - q0) * p, before: q0 * p });
    }
  }
  const near = (m, kind, lo, hi, test) => moves.find(x => !x.used && x.kind === kind && x.d >= addDays(m.d, lo) && x.d <= addDays(m.d, hi) && test(x));
  const items = [];
  for (const m of moves.filter(x => x.kind === 'buy')) {
    const paidFrom = near(m, 'cash', -3, 5, x => x.amount < 0 && -x.amount >= 0.8 * m.amount);
    if (paidFrom) { paidFrom.used = true; continue; }
    if (averaged(m.fund) && m.amount <= 0.03 * m.before) items.push({ date: m.d, account, ticker: m.fund.ticker, amount: r2(m.amount), kind: 'reinvested' });
  }
  for (const m of moves.filter(x => x.kind === 'cash' && x.amount > 0)) {
    if (near(m, 'sell', -5, 0, x => x.amount >= 0.8 * m.amount)) continue;
    const spent = near(m, 'cash', 1, 7, x => x.amount < 0 && -x.amount >= 0.9 * m.amount);
    if (spent) { spent.used = true; continue; }
    if (m.amount <= Math.max(1, 0.01 * valueOn(m.d))) items.push({ date: m.d, account, ticker: null, amount: r2(m.amount), kind: 'cash' });
  }
  return items.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

function model(o) {
  const H = o.holdings || {}, seeds = (o.lots && o.lots.accounts) || {}, today = o.today || H.asOf;
  const FD = o.fidelity || {}, FA = FD.activity && FD.activity.from && FD.activity.through ? FD.activity : null, FP = FD.positions || null;
  const all = (o.accounts || []).filter(a => INVESTED.includes(a.bucket));
  const rows = FA ? FA.rows.filter(r => r.date >= FA.from && r.date <= FA.through && all.some(a => a.id === r.account)) : [];
  const accts = all.filter(a => a.active !== false || rows.some(r => r.account === a.id));
  const byId = Object.fromEntries(accts.map(a => [a.id, a]));
  const covered = id => !!FA && /fidelity/i.test(`${(byId[id].bank || {}).institution || ''} ${byId[id].name || ''}`);
  const P = {}, Q = {}, estPrice = new Set();
  const price = t => P[t] || (P[t] = priceAt((H.prices || {})[t]));
  const funds = (H.holdings || []).filter(h => byId[h.account] && byId[h.account].active !== false).map(h => {
    const key = `${h.account}/${h.ticker}`, points = ((H.qty || {})[key] || []).slice();
    return Object.assign({}, h, { key, points, cash: isCash(h), est: (H.noHistory || []).includes(key) || !points.length });
  });
  const coreOf = id => (funds.find(f => f.account === id && f.cash) || {}).ticker || 'SPAXX';
  const addGone = (k, name, type) => {
    if (funds.some(f => f.key === k)) return;
    const [account, ticker] = [k.slice(0, k.indexOf('/')), k.slice(k.indexOf('/') + 1)];
    funds.push({ key: k, account, ticker, name: name || ticker, type: type || '', cash: CORE.test(ticker), qty: 0, price: 0, value: 0, points: ((H.qty || {})[k] || []).slice(), est: false, gone: true });
  };
  for (const k of Object.keys(H.qty || {})) if (byId[k.slice(0, k.indexOf('/'))]) addGone(k);
  for (const r of rows) {
    if (r.ticker && !r.cash) addGone(`${r.account}/${r.ticker}`, r.name, r.plan ? 'plan' : /S&P|ETF/i.test(r.name) ? 'etf' : '');
    if (cashOf(r) && !r.plan) addGone(`${r.account}/${coreOf(r.account)}`, 'Cash');
  }
  const first = {};
  for (const f of funds) if (!f.est && f.points.length && (!first[f.account] || f.points[0][0] < first[f.account])) first[f.account] = f.points[0][0];
  if (FA) for (const id of Object.keys(byId)) if (covered(id)) first[id] = FA.from;
  for (const f of funds) {
    const q = qtyAt(f.points), from = first[f.account] || (f.points[0] || [H.asOf])[0], q0 = (f.points[0] || [null, f.qty])[1];
    let Qf = f.est ? (d => (d < from ? null : q(d) != null ? q(d) : q0)) : q;
    if (covered(f.account)) {
      const mine = rows.filter(r => r.account === f.account), deltas = f.cash
        ? mine.map(r => [r.settle && r.settle > r.date ? r.settle : r.date, cashOf(r)]).filter(x => x[1])
        : mine.filter(r => r.ticker === f.ticker).map(r => [r.settle && r.settle > r.date ? r.settle : r.date, sharesOf(r)]).filter(x => x[1]);
      const atEnd = q(FA.through) != null ? q(FA.through) : f.gone ? 0 : f.qty, fed = Qf;
      const act = d => roundShares(atEnd - deltas.reduce((a, [on, v]) => a + (on > d && on <= FA.through ? v : 0), 0));
      Qf = d => (d < FA.from ? fed(d) : d <= FA.through ? act(d) : fed(d) != null ? fed(d) : atEnd);
      f.act = deltas.length > 0;
      if (deltas.length) f.est = false;
    }
    Q[f.key] = Qf;
    if (!f.cash) {
      const p = price(f.ticker), known = rows.filter(r => r.ticker === f.ticker && r.qty).map(r => [r.date, r.price != null ? r.price : Math.abs(r.amount / r.qty)]);
      const guess = between(known), plan = f.type === 'plan' || rows.some(r => r.ticker === f.ticker && r.plan);
      P[f.ticker] = d => { const v = plan ? null : p(d); if (v != null) return v; if (d >= H.asOf && f.price) return f.price; const g = guess(d); if (g != null) estPrice.add(f.ticker); return g; };
      if (plan) f.est = true;
    }
  }
  for (const f of funds) if (f.gone && !f.cash) f.price = P[f.ticker](H.asOf) || 0;

  const lots = [], sold = [], checks = [], fundsOut = [];
  for (const f of funds) {
    const A = byId[f.account], taxable = A.bucket === 'brokerage';
    const out = { key: f.key, account: f.account, ticker: f.ticker, name: f.name, type: f.type, cash: f.cash, qty: f.qty, price: f.price, value: r2(f.value), est: f.est, gone: !!f.gone, cost: null, gain: null, lots: [], average: null };
    if (taxable && f.cash) { out.cost = out.value; out.gain = 0; }
    if (taxable && !f.cash) {
      const S = seeds[f.account], mine = S ? (S.lots || []).filter(l => l.ticker === f.ticker) : [];
      const pos = FP && FP.asOf >= (FA ? FA.through : '') ? (FP.rows || []).find(x => x.account === f.account && x.ticker === f.ticker) : null;
      let L;
      if (covered(f.account)) {
        const opening = mine.filter(l => l.acquired < FA.from).map(l => ({ acquired: l.acquired, qty: +l.qty, paid: +l.cost }));
        const had = Q[f.key](FA.from) - rows.filter(r => r.account === f.account && r.ticker === f.ticker && (r.settle && r.settle > r.date ? r.settle : r.date) === FA.from).reduce((a, r) => a + sharesOf(r), 0);
        const extra = roundShares((had || 0) - opening.reduce((a, l) => a + l.qty, 0));
        if (extra > EPS) { const p0 = P[f.ticker](FA.from); opening.push({ acquired: null, qty: extra, paid: p0 != null ? extra * p0 : 0, unknown: true, source: 'unknown' }); }
        const events = rows.filter(r => r.account === f.account && r.ticker === f.ticker && sharesOf(r)).map(r => ({ date: r.date, qty: sharesOf(r), cost: Math.abs(r.amount), price: r.price }));
        L = lotsOf({ fund: f, opening, start: FA.through, events, pts: f.points, price: d => P[f.ticker](d), today, first: first[f.account], pos });
        for (const l of mine.filter(x => x.acquired >= FA.from && x.acquired <= FA.through)) if (!events.some(e => e.date === l.acquired && Math.abs(e.qty - l.qty) <= EPS)) L.checks.push({ kind: 'seedRow', on: l.acquired, qty: l.qty });
      } else {
        L = lotsOf({ fund: f, opening: S ? mine : null, start: S ? S.asOf : null, seedCheck: !!S, pts: f.points, price: d => P[f.ticker](d), today, first: first[f.account], pos });
      }
      out.lots = L.lots; out.average = L.avg ? r2(L.average) : null;
      out.cost = r2(L.lots.reduce((a, l) => a + l.cost, 0)); out.gain = r2(out.value - out.cost);
      lots.push(...L.lots);
      sold.push(...L.sold.map(s => Object.assign({ account: f.account, ticker: f.ticker }, s)));
      checks.push(...L.checks.filter(c => !(f.gone && c.kind === 'count')).map(c => Object.assign({ account: f.account, ticker: f.ticker }, c)));
    }
    if (!f.gone) fundsOut.push(out);
  }
  for (const [account, S] of Object.entries(seeds)) for (const t of [...new Set((S.lots || []).map(l => l.ticker))]) if (byId[account] && byId[account].active !== false && !funds.some(f => f.account === account && f.ticker === t && !f.gone)) checks.push({ account, ticker: t, kind: 'missing' });
  if (FA) for (const f of funds.filter(x => covered(x.account))) { const lo = Math.min(...[FA.from].concat(rows.filter(r => r.account === f.account).map(r => r.date)).map(d => Q[f.key](d) || 0)); if (lo < -0.01) checks.push({ account: f.account, ticker: f.ticker, kind: 'negative', qty: roundShares(lo) }); }

  const accounts = accts.map(A => {
    const fs = fundsOut.filter(f => f.account === A.id), taxable = A.bucket === 'brokerage';
    const value = r2(fs.reduce((a, f) => a + f.value, 0)), cost = taxable ? r2(fs.reduce((a, f) => a + (f.cost || 0), 0)) : null;
    return { id: A.id, name: A.name, bucket: A.bucket, taxable, closed: A.active === false, value, cash: r2(fs.filter(f => f.cash).reduce((a, f) => a + f.value, 0)), cost, gain: taxable ? r2(value - cost) : null, from: first[A.id] || null,
      seed: seeds[A.id] ? { asOf: seeds[A.id].asOf, source: seeds[A.id].source || '' } : null };
  }).filter(a => fundsOut.some(f => f.account === a.id) || funds.some(f => f.account === a.id && f.gone));

  const terms = [];
  for (const l of lots) {
    const on = l.long ? null : l.longFrom;
    let g = terms.find(x => x.on === on);
    if (!g) terms.push(g = { on, value: 0, cost: 0, gain: 0, lots: [] });
    g.value += l.value; g.cost += l.cost; g.gain += l.gain; g.lots.push(l);
  }
  terms.forEach(g => { g.value = r2(g.value); g.cost = r2(g.cost); g.gain = r2(g.gain); });
  terms.sort((a, b) => (a.on == null ? -1 : b.on == null ? 1 : a.on < b.on ? -1 : 1));

  const dividends = [];
  for (const A of accounts.filter(a => a.taxable && a.from)) {
    const mine = rows.filter(r => r.account === A.id);
    if (covered(A.id)) for (const r of mine.filter(x => x.kind === 'dividend' && x.amount > 0)) {
      const re = !r.cash && mine.some(x => x.kind === 'reinvest' && x.ticker === r.ticker && x.date === r.date);
      dividends.push({ date: r.date, account: A.id, ticker: r.ticker, amount: r2(r.amount), kind: re ? 'reinvested' : 'cash', qualified: !r.cash, from: 'fidelity' });
    }
    const after = covered(A.id) ? FA.through : A.from, fs = funds.filter(f => f.account === A.id && f.points.length);
    if (after < H.asOf) dividends.push(...dividendsOf(A.id, fs, Q, P, after, H.asOf).map(d => Object.assign(d, { qualified: true, from: 'feed' })));
  }
  dividends.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  const from = Object.values(first).sort()[0] || H.asOf, days = [];
  if (from) for (let n = dnum(from); n <= dnum(H.asOf || from); n++) days.push(dstr(n));
  const byFund = {}, move = {};
  for (const f of funds) {
    const vals = days.map(d => { const q = Q[f.key](d), p = f.cash ? 1 : P[f.ticker](d); return q != null && p != null ? r2(q * p) : null; });
    if (!vals.some(v => v != null && Math.abs(v) >= 0.005)) continue;
    byFund[f.key] = vals;
    move[f.key] = days.map((d, i) => { if (!i || f.cash) return 0; const q = Q[f.key](days[i - 1]), a = P[f.ticker](days[i - 1]), b = P[f.ticker](d); return q != null && a != null && b != null ? q * (b - a) : 0; });
  }
  const prices = {};
  for (const f of funds) if (!f.cash && byFund[f.key] && !prices[f.ticker]) prices[f.ticker] = days.map(d => { const p = P[f.ticker](d); return p == null ? null : r2(p); });
  const basis = {};
  for (const A of accounts.filter(a => a.taxable)) {
    const steps = [];
    for (const l of lots.filter(x => x.account === A.id)) steps.push([l.acquired || from, l.cost]);
    for (const x of sold.filter(y => y.account === A.id)) { steps.push([x.acquired || from, x.cost]); steps.push([x.date, -x.cost]); }
    const cash = funds.filter(f => f.account === A.id && f.cash).map(f => f.key);
    basis[A.id] = days.map((d, i) => r2(steps.reduce((a, [on, v]) => a + (on <= d ? v : 0), 0) + cash.reduce((a, k) => a + ((byFund[k] || [])[i] || 0), 0)));
  }

  return {
    asOf: H.asOf || null, pulledAt: H.pulledAt || null, syncedAt: H.syncedAt || null, today, accounts, funds: fundsOut.sort((a, b) => (a.cash - b.cash) || b.value - a.value), lots, sold, terms, checks,
    dividends, history: { days, byFund, move, price: prices, basis, est: funds.filter(f => f.est || estPrice.has(f.ticker)).map(f => f.key), names: Object.fromEntries(funds.map(f => [f.key, f.name])) },
    fidelity: FA ? { from: FA.from, through: FA.through, positions: FP ? FP.asOf : null, rows: rows.length } : null,
    value: r2(accounts.reduce((a, x) => a + x.value, 0)),
  };
}

function conversions(fidelity, year, accounts) {
  const A = (fidelity && fidelity.activity) || null;
  if (!A || !A.rows) return null;
  const ira = new Set((accounts || []).filter(a => a.bucket === 'ira' || a.bucket === 'k401').map(a => a.id));
  const out = A.rows.filter(r => r.kind === 'convertOut' && ira.has(r.account) && r.date.startsWith(String(year)));
  if (!out.length) return null;
  return { year: +year, amount: r2(-out.reduce((a, r) => a + r.amount, 0)), rows: out.length, from: out[0].date, to: out[out.length - 1].date, through: A.through };
}

function saleLots(M) {
  if (!M) return null;
  const out = M.terms.map(g => ({ longFrom: g.on, value: g.value, cost: g.cost }));
  const cash = M.accounts.filter(a => a.taxable).reduce((a, x) => a + x.cash, 0);
  if (cash >= 0.005) { const now = out.find(x => x.longFrom == null); if (now) { now.value = r2(now.value + cash); now.cost = r2(now.cost + cash); } else out.unshift({ longFrom: null, value: r2(cash), cost: r2(cash) }); }
  return out.length ? out : null;
}

function dividendYear(M, year) {
  if (!M || !M.dividends) return null;
  const A = M.accounts.filter(a => a.taxable && a.from);
  if (!A.length) return null;
  const y0 = `${year}-01-01`, y1 = `${year}-12-31`, start = A.map(a => a.from).sort()[0], from = start > y0 ? start : y0, through = M.asOf < y1 ? M.asOf : y1;
  if (from > through) return null;
  const items = M.dividends.filter(d => d.date >= from && d.date <= through), actual = r2(items.reduce((a, d) => a + d.amount, 0));
  const covered = dnum(through) - dnum(from) + 1, missing = (dnum(y1) - dnum(y0) + 1) - covered;
  const pace = covered > 0 ? actual / covered : 0, qualified = r2(items.filter(d => d.qualified !== false).reduce((a, d) => a + d.amount, 0));
  const byMonth = {};
  for (const d of items) { const m = d.date.slice(0, 7); byMonth[m] = r2((byMonth[m] || 0) + d.amount); }
  return { year, from, through, actual, qualified, projected: r2(actual + pace * missing), projectedQualified: r2(qualified + (actual ? qualified / actual : 1) * pace * missing), missing, items, byMonth,
    reinvested: r2(items.filter(d => d.kind === 'reinvested').reduce((a, d) => a + d.amount, 0)), fidelity: items.filter(d => d.from === 'fidelity').length, fidelityThrough: M.fidelity ? M.fidelity.through : null };
}

const api = { model, saleLots, dividendYear, conversions, longFrom, merge, dense, unpack, text, isCash, averaged, CORE };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
root.Investments = api;
})(typeof window !== 'undefined' ? window : globalThis);
