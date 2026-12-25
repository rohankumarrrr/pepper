(function () {
'use strict';
const U = window.UI, SR = window.Search, { esc } = U;
const UIS = { range: '1m', scope: 'all', msg: null, view: 'total', hidden: new Set() };
const VIEWS = [['total', 'Total'], ['fund', 'By fund']];
const RANGES = [['1w', '1W', 7], ['1m', '1M', 30], ['3m', '3M', 91], ['ytd', 'YTD', 0], ['1y', '1Y', 365], ['all', 'ALL', Infinity]];
const HUES = ['rent', 'groceries', 'nightlife', 'commute', 'gas', 'clothes', 'restaurants', 'wellness'].map(h => `var(--c-${h})`);
const ACCT = { brokerage: 'Brokerage', roth: 'Roth IRA', k401: '401(k)', ira: 'Traditional IRA' };
const acctLabel = a => (a ? ACCT[a.bucket] || a.name : '');
const KEEP = /^(ETF|S&P|US|II|III|SPDR|QQQ|ESG|REIT|TR)$/;
const nameOf = n => (n && n === n.toUpperCase() ? n.toLowerCase().split(' ').map(w => (KEEP.test(w.toUpperCase()) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1))).join(' ') : n || '');
const checkText = c => {
  const src = 'Your bank feed', t = c.ticker;
  return {
    missing: `Fidelity’s lots have ${t}, which your bank feed doesn’t show.`,
    oversold: `${t} sold past its lots on ${U.dateLabel(c.on)}.`,
    cost: `Fidelity puts ${t}’s cost basis at ${U.money(c.fidelity, 2)}; the lots add up to ${U.money(c.lots, 2)}.`,
    positions: `Fidelity’s positions show ${c.fidelity} ${t} shares; your bank feed shows ${c.feed}.`,
    seedRow: `A ${t} lot from ${U.dateYear(c.on)} isn’t in Fidelity’s activity.`,
    negative: `Fidelity’s activity leaves ${t} below zero on some day: a quarter may be missing.`,
  }[c.kind] || `${c.kind === 'count' ? `${src} shows` : 'The share counts show'} ${c.feed} ${t} shares; the lots add up to ${c.lots}.`;
};
const HOWTO = 'On fidelity.com: Activity & Orders → History, pick a quarter (the site goes back four), then Download → CSV; repeat for each quarter. Positions → Download for today’s cost basis. Add them all at once or one at a time.';
const moveFig = v => U.signed(v, Math.abs(v) < 100 ? 2 : 0);
const pctOf = (a, b) => (b > 0 ? `${a >= 0 ? '+' : U.MINUS}${Math.abs(a / b * 100).toFixed(1)}%` : '');
const tone = v => (Math.abs(v) < 0.5 ? '' : v > 0 ? 'good' : 'bad');
const sum = (arr, f) => arr.reduce((a, x) => a + (f ? f(x) : x), 0);

function huesOf(M) {
  const tot = {};
  for (const f of M.funds) if (!f.cash) tot[f.ticker] = (tot[f.ticker] || 0) + f.value;
  const out = {};
  Object.keys(tot).sort((a, b) => tot[b] - tot[a]).forEach((t, i) => { out[t] = HUES[i % HUES.length]; });
  for (const f of M.funds) if (f.cash) out[f.ticker] = 'var(--ink-2)';
  return out;
}

function scoped(M, today) {
  const H = M.history, accts = M.accounts.filter(a => UIS.scope === 'all' || a.id === UIS.scope), ids = new Set(accts.map(a => a.id));
  const n = H.days.length, R = RANGES.find(r => r[0] === UIS.range) || RANGES[1];
  const i0 = R[0] === 'ytd' ? Math.max(0, H.days.findIndex(d => d >= `${today.slice(0, 4)}-01-01`)) : Math.max(0, n - 1 - (isFinite(R[2]) ? R[2] : n));
  const days = H.days.slice(i0), by = {};
  for (const [k, vals] of Object.entries(H.byFund)) {
    if (!ids.has(k.split('/')[0])) continue;
    const t = k.split('/')[1], v = vals.slice(i0);
    by[t] = by[t] ? by[t].map((x, i) => (x == null && v[i] == null ? null : (x || 0) + (v[i] || 0))) : v;
  }
  const total = days.map((d, i) => sum(Object.values(by), v => v[i] || 0));
  const taxable = accts.filter(a => a.taxable), onlyTaxable = accts.length && accts.every(a => a.taxable);
  const basis = onlyTaxable ? days.map((d, i) => sum(accts, a => (H.basis[a.id] || [])[i0 + i] || 0)) : null;
  const moves = Object.fromEntries(Object.entries(H.move || {}).filter(([k]) => ids.has(k.split('/')[0])).map(([k, v]) => [k, sum(v.slice(i0 + 1))]));
  const priceFrom = t => { const p = ((H.price || {})[t] || []).slice(i0); return [p.find(x => x != null), p[p.length - 1]]; };
  const funds = M.funds.filter(f => ids.has(f.account));
  return { accts, ids, funds, days, by, total, basis, moves, moved: sum(Object.values(moves)), priceFrom, since: days[0] ? (days[0].slice(0, 4) !== (days[days.length - 1] || '').slice(0, 4) ? U.dateYear(days[0]) : U.dateLabel(days[0])) : '',
    cost: sum(taxable, a => a.cost || 0), gain: sum(taxable, a => a.gain || 0), taxable: taxable.length > 0, value: sum(funds, f => f.value), cash: sum(funds.filter(f => f.cash), f => f.value), i0 };
}
function itemsOf(M, S) {
  const by = new Map();
  for (const f of S.funds) { if (!by.has(f.ticker)) by.set(f.ticker, { t: f.ticker, name: f.name, cash: f.cash, funds: [] }); by.get(f.ticker).funds.push(f); }
  return [...by.values()].map(it => {
    const keys = it.funds.map(f => `${f.account}/${f.ticker}`), moved = keys.filter(k => k in S.moves), [p0, p1] = S.priceFrom(it.t);
    return Object.assign(it, { value: sum(it.funds, f => f.value), price: it.funds[0].price, move: moved.length ? sum(moved, k => S.moves[k]) : null, pc: !it.cash && p0 && p1 != null ? pctOf(p1 - p0, p0) : '',
      accounts: it.funds.map(f => acctLabel(M.accounts.find(a => a.id === f.account))) });
  }).sort((a, b) => (a.cash - b.cash) || b.value - a.value);
}

function hero(S) {
  const seg = `<div class="seg sm glass" role="tablist" aria-label="Range">${RANGES.map(([k, l]) => `<button type="button" role="tab" data-iv-range="${k}" aria-selected="${UIS.range === k}">${l}</button>`).join('')}</div>`;
  return `<section class="card lit iv-hero" aria-label="Value"><div class="iv-hero-top"><div class="iv-hero-fig"><p class="lbl">Value</p><p class="figx">${U.money(S.value, 0)}</p>
    <p class="sub num iv-delta"><span class="${tone(S.moved)}">${moveFig(S.moved)}</span> from prices since ${esc(S.since)}</p></div>${seg}</div><div class="chart iv-chart"></div>
    <div class="iv-bar"><div class="seg sm glass" role="tablist" aria-label="How the chart shows it">${VIEWS.map(([k, l]) => `<button type="button" role="tab" data-iv-view="${k}" aria-selected="${UIS.view === k}">${l}</button>`).join('')}</div><div class="iv-chips"></div></div></section>`;
}
function drawHero(card, S, hue) {
  const MK = window.MoneyKit, n = S.days.length, host = card.querySelector('.iv-chart'), box = card.querySelector('.iv-chips');
  if (n < 2) { host.innerHTML = '<p class="sub">Not enough history yet.</p>'; card.querySelector('.iv-bar').hidden = true; return; }
  const last = t => { const v = S.by[t]; for (let i = v.length - 1; i >= 0; i--) if (v[i] != null) return v[i]; return 0; };
  const funds = Object.keys(S.by).filter(t => S.by[t].some(v => v != null && Math.abs(v) >= 0.005)).sort((a, b) => last(b) - last(a));
  for (const t of [...UIS.hidden]) if (!funds.includes(t)) UIS.hidden.delete(t);
  box.innerHTML = funds.length > 1 ? MK.chips(funds.map(t => ({ key: t, label: t, color: hue[t] || 'var(--ink-2)', on: !UIS.hidden.has(t), value: U.money(last(t), 0) })), { label: 'Funds on the chart', id: 'iv-chips' }) : '';
  const draw = () => drawValue(host, S, hue, funds.filter(t => !UIS.hidden.has(t)), funds.length);
  draw();
  if (box.firstElementChild) MK.wireChips(box.firstElementChild, { host, keys: funds, hidden: UIS.hidden, change: draw });
  card.querySelectorAll('[data-iv-view]').forEach(b => b.addEventListener('click', () => {
    UIS.view = b.dataset.ivView;
    card.querySelectorAll('[data-iv-view]').forEach(x => x.setAttribute('aria-selected', String(x === b)));
    draw();
  }));
}
function drawValue(host, S, hue, shown, all) {
  const MK = window.MoneyKit, n = S.days.length, every = shown.length === all;
  if (!shown.length) { host.innerHTML = '<p class="sub iv-none">No funds shown. Turn one on below, or All.</p>'; return; }
  const total = S.days.map((d, i) => sum(shown, t => S.by[t][i] || 0)), basisOn = every && S.basis;
  const pts = total.map((y, x) => ({ x, y })), basis = basisOn ? S.basis.map((y, x) => ({ x, y })) : [];
  const ys = total.concat(basisOn ? S.basis : []), lo = Math.min(...ys), hi = Math.max(...ys), pad = Math.max((hi - lo) * 0.12, 20);
  const ticks = [];
  if (n <= 46) { for (let k = n - 1; k >= 0; k -= 7) ticks.push(k); }
  else S.days.forEach((d, i) => { if (d.slice(8) === '01') ticks.push(i); });
  const xTicks = ticks.sort((a, b) => a - b).filter(i => i === n - 1 || n - 1 - i > n * 0.08).map(i => ({ x: i, label: i === n - 1 ? 'Today' : n <= 46 ? U.dateLabel(S.days[i]) : MK.monthLabel(S.days[i], true), hi: i === n - 1, anchor: i === n - 1 ? 'end' : i === 0 ? 'start' : 'middle' }));
  const word = every ? 'Value' : shown.length === 1 ? shown[0] : 'These funds';
  const tip = k => {
    const rows = shown.map(t => [t, S.by[t][k]]).filter(([, v]) => v != null && Math.abs(v) >= 0.005).sort((a, b) => b[1] - a[1]);
    return `<div class="t">${U.dateYear(S.days[k])}</div>${window.Kit.tipRow(UIS.view === 'fund' ? '' : 'var(--acc-ink)', word, U.money(total[k], 2))}${rows.map(([t, v]) => window.Kit.tipRow(hue[t] || 'var(--ink-2)', t, U.money(v, 2))).join('')}`
      + (basisOn ? window.Kit.tipRow('var(--ink-2)', 'Cost basis', U.money(S.basis[k], 2)) + window.Kit.tipRow('', 'Gain', moveFig(total[k] - S.basis[k])) : '');
  };
  const h = MK.phone() ? 200 : 259, m = { l: 52, r: 10, t: 12, b: 26 };
  if (UIS.view === 'fund') {
    MK.stack(host, { n, known: n, h, m, yN: 4, xTicks, plan: basisOn ? S.basis : null, tip: k => tip(k),
      label: `Value by fund from ${U.dateYear(S.days[0])} to today, ${U.money(total[n - 1], 0)} today`,
      layers: shown.map(t => ({ key: t, color: hue[t] || 'var(--ink-2)', vals: S.by[t].map(v => v || 0) })) });
    return;
  }
  MK.series(host, {
    h, m, x0: 0, x1: n - 1, y0: lo - pad, y1: hi + pad, yN: 4, xTicks,
    label: `${word} from ${U.dateYear(S.days[0])} to today, ${U.money(total[0], 0)} to ${U.money(total[n - 1], 0)}`,
    lines: [{ pts, stroke: 'var(--acc-ink)', fill: 'iv', width: 2.2 }].concat(basis.length ? [{ pts: basis, stroke: 'var(--ink-2)', dash: '5 4', width: 1.5 }] : []),
    under: f => `<line class="iv-base" x1="${f.m.l}" x2="${f.W - f.m.r}" y1="${f.Y(total[0]).toFixed(1)}" y2="${f.Y(total[0]).toFixed(1)}"/>`,
    over: f => `<circle cx="${f.X(0).toFixed(1)}" cy="${f.Y(total[0]).toFixed(1)}" r="3" class="cf-pin dim"/>`,
    tip,
  });
}

function side(ctx, M, S) {
  const now = M.terms.find(g => g.on == null), Y = window.Investments.dividendYear(M, +(M.asOf || ctx.today).slice(0, 4));
  const bs = ctx.summary(), A = bs && bs.A, buy = A ? (A.reserves || []).filter(r => r.invest && r.left > 0.5 && (!r.date || r.date >= ctx.today)).sort((a, b) => (a.date < b.date ? -1 : 1))[0] : null;
  const gain = S.taxable ? U.card({ title: 'Unrealized gain', meta: S.accts.length > 1 ? 'brokerage' : '', cls: 'iv-gain' }, `<p class="figl ${tone(S.gain)}">${U.signed(S.gain, 0)}</p><p class="sub num">${pctOf(S.gain, S.cost)} on the ${U.money(S.cost, 0)} you put in</p>
    ${now ? `<div class="iv-rows">${U.row({ name: 'Long-term now', sub: `${now.lots.length} lot${now.lots.length === 1 ? '' : 's'} · ${esc([...new Set(now.lots.map(l => l.ticker))].join(', '))}`, amt: `${U.money(now.value, 0)}<div class="sub num ${tone(now.gain)}">${U.signed(now.gain, 0)} gain</div>` })}</div>` : ''}`) : '';
  const rows = [];
  if (Y) rows.push(U.row({ button: 'data-iv-div', name: `Dividends ${Y.year}`, sub: `so far · about ${U.money(Y.projected, 0)} for the year`, amt: U.signed(Y.actual, 2), tone: 'good' }));
  if (buy) rows.push(U.row({ name: `Next buy · ${esc(String(buy.label).split(': ').pop())}`, sub: `${buy.date ? U.dateLabel(buy.date) + ' · ' : ''}set aside in ${esc(A.period.label)}`, amt: U.money(buy.left, 2) }));
  const div = rows.length ? U.card({ title: buy ? 'Dividends and buys' : 'Dividends', cls: 'iv-div' }, rows.join('')) : '';
  return gain || div ? `<div class="col iv-side">${gain}${div}</div>` : '';
}

function fundsCard(ctx, M, S, hue) {
  const its = itemsOf(M, S), checks = (M.checks || []).filter(c => S.ids.has(c.account)), sold = Object.keys(S.by).filter(t => !its.some(i => i.t === t) && S.by[t].some(v => v != null && v > 0.005));
  const row = it => `<button type="button" class="row iv-row" data-iv-fund="${esc(it.t)}"><span class="iv-tk" style="--h:${hue[it.t] || 'var(--ink-2)'}">${esc(it.t)}</span>
    <span class="grow"><span class="name">${it.cash ? 'Cash not invested' : esc(nameOf(it.name))}</span><span class="sub">${it.cash ? esc(nameOf(it.name)) : esc([...new Set(it.accounts)].join(' and '))}</span></span>
    <span class="iv-share">${U.meter(S.value > 0 ? it.value / S.value : 0)}</span><span class="iv-val amt">${U.money(it.value, 0)}</span>
    <span class="iv-move">${it.cash || it.move == null ? '<span class="amt dim">—</span>' : `<span class="amt ${tone(it.move)}">${moveFig(it.move)}</span><span class="amt iv-pct ${tone(it.move)}">${it.pc}</span>`}</span></button>`;
  return { its, html: U.card({ title: 'Funds', meta: `${its.length} holding${its.length === 1 ? '' : 's'}`, cls: 'iv-funds' },
    `<div class="iv-thead"><span class="lbl iv-c-tk">Ticker</span><span class="lbl grow">Fund</span><span class="lbl iv-share">Share of value</span><span class="lbl iv-val r">Value</span><span class="lbl iv-move">Since ${esc(S.since)}</span></div>
    ${its.map(row).join('')}
    ${sold.length ? `<p class="sub iv-note">Sold in this range: ${esc(sold.join(', '))}</p>` : ''}
    ${checks.length ? `<p class="sub iv-note warn">${esc(checks.map(c => checkText(c)).join(' '))} Import Fidelity’s latest files to true them up.</p>` : ''}`) };
}

function saleSims(ctx) {
  const S = ctx.S;
  return (S.decisions || []).filter(d => !ctx.PS.isArchived(d) && S.models[d.id] && S.models[d.id].flow).map(d => {
    const m = ctx.flowModel(d.id), P = m && m.C ? Object.values(m.C.paths).filter(p => !p.archived && p.sale) : [];
    return P.length ? { id: d.id, title: d.title, on: P[0].sale.on, paths: Object.values(m.C.paths).filter(p => !p.archived && !p.blocked).length } : null;
  }).filter(Boolean);
}

function termsCard(ctx, M, sims) {
  const T = M.terms;
  if (!T.length) return '';
  const groups = T.map(g => U.row({ name: g.on ? U.dateYear(g.on) : 'Long-term now', sub: `${g.lots.length} lot${g.lots.length === 1 ? '' : 's'} · ${esc([...new Set(g.lots.map(l => l.ticker))].join(', '))}`, amt: `${U.money(g.value, 0)}<div class="sub num ${tone(g.gain)}">${U.signed(g.gain, 0)}</div>` })).join('');
  const links = sims.map(s => `<a class="row iv-sim" href="#sim/${encodeURIComponent(s.id)}"><span class="circ" style="--h:var(--acc-ink)">${U.icon('chart')}</span><span class="grow"><span class="name">${esc(s.title)} prices a sale from these lots</span><span class="sub">One of its ${s.paths} paths sells the brokerage on ${U.dateLabel(s.on)}</span></span><span class="chev">${U.icon('chev')}</span></a>`).join('');
  return U.card({ title: 'When gains turn long-term', meta: 'a sale after this pays the lower tax rate', cls: 'iv-terms' },
    `<div class="chart iv-tchart"></div><div class="iv-legend sub"></div>${links}<details class="iv-fold"><summary class="link">Every date</summary>${groups}</details>`);
}
function drawTerms(host, legend, M, sims) {
  const MK = window.MoneyKit, T = M.terms, now = T.find(g => g.on == null), later = T.filter(g => g.on), sale = sims[0] || null;
  const bars = (now ? [now] : []).concat(later), n = bars.length, top = Math.max(1, ...(later.length ? later : bars).map(g => g.value));
  const narrow = MK.phone(), off = now && later.length && now.value > top * 1.15;
  const f = MK.frame(host, { h: narrow ? 170 : 196, m: { l: 44, r: 4, t: 24, b: 26 }, x0: 0, x1: 1, y0: 0, y1: top, yN: 2 }), { W, H, m, Y } = f;
  const band = (W - m.l - m.r) / n, cx = k => m.l + band * (k + 0.5), bw = Math.min(narrow ? 18 : 34, band * 0.6);
  const dayX = d => {
    const xs = bars.map((g, k) => [g.on || M.today, cx(k)]);
    if (d <= xs[0][0]) return xs[0][1];
    for (let k = 1; k < xs.length; k++) if (d <= xs[k][0]) { const a = xs[k - 1], b = xs[k], t = U.days(a[0], d) / (U.days(a[0], b[0]) || 1); return a[1] + (b[1] - a[1]) * t; }
    return xs[xs.length - 1][1];
  };
  let s = '';
  bars.forEach((g, k) => {
    const isNow = g === now, w = isNow ? Math.min(narrow ? 24 : 44, band * 0.7) : bw, x = cx(k) - w / 2, v = isNow && off ? top * 1.1 : g.value, y = Math.max(m.t - 10, Y(v)), pale = sale && g.on && g.on > sale.on;
    s += `<rect class="iv-bar${isNow ? ' now' : ''}${pale ? ' pale' : ''}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${Math.max(1, Y(0) - y).toFixed(1)}" rx="5"/>`;
    if (isNow && off) { const yb = y + 28; s += `<path d="M${(x - 6).toFixed(1)} ${yb + 6} L${(x + w + 6).toFixed(1)} ${yb - 4} L${(x + w + 6).toFixed(1)} ${yb + 6} L${(x - 6).toFixed(1)} ${yb + 16} Z" class="iv-break"/><path d="M${(x - 6).toFixed(1)} ${yb + 6} L${(x + w + 6).toFixed(1)} ${yb - 4} M${(x - 6).toFixed(1)} ${yb + 16} L${(x + w + 6).toFixed(1)} ${yb + 6}" class="iv-break-l"/>`; }
    if (!narrow || k % 2 === 0 || isNow) s += `<text class="mp-ax${isNow ? ' hi' : ''}" x="${cx(k).toFixed(1)}" y="${H - 6}" text-anchor="middle">${isNow ? 'Now' : U.dateLabel(g.on)}</text>`;
  });
  if (sale) {
    const sx = dayX(sale.on), day = `${U.dateLabel(sale.on)} · the sale`, right = t => sx + 8 + t.length * 6.2 <= W, left = t => sx - 8 - t.length * 6.2 >= 0;
    const text = [`${day} ${sale.title.split(' ')[0]} prices`, day].find(t => right(t) || left(t)) || U.dateLabel(sale.on), flip = !right(text);
    s += `<line class="iv-sale" x1="${sx.toFixed(1)}" x2="${sx.toFixed(1)}" y1="${m.t - 14}" y2="${Y(0)}"/><text class="cf-lb hi" x="${(flip ? sx - 8 : sx + 8).toFixed(1)}" y="${m.t - 6}"${flip ? ' text-anchor="end"' : ''}>${esc(text)}</text>`;
  }
  host.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`${now ? `${now.lots.length} lots are long-term now. ` : ''}${later.length} more dates turn long-term through ${later.length ? U.dateYear(later[later.length - 1].on) : ''}.`)}">${f.yAxis(false)}${s}<rect class="mp-hit" x="${m.l}" y="${m.t}" width="${W - m.l - m.r}" height="${H - m.t - m.b}" fill="transparent"/></svg>`;
  MK.hover(host, { n, W, H, x: cx, start: 0, tip: k => {
    const g = bars[k];
    return `<div class="t">${g.on ? `Long-term from ${U.dateYear(g.on)}` : 'Long-term now'}</div>${g.lots.slice().sort((a, b) => b.value - a.value).slice(0, 6).map(l => window.Kit.tipRow('', `${l.ticker} · ${l.acquired ? U.dateYear(l.acquired) : 'before the activity'}`, U.money(l.value, 2))).join('')}${g.lots.length > 6 ? window.Kit.tipRow('', `${g.lots.length - 6} more`, '') : ''}${window.Kit.tipRow('', 'Gain', moveFig(g.gain))}`;
  } });
  const vals = later.map(g => g.value), tickers = [...new Set(later.flatMap(g => g.lots.map(l => l.ticker)))];
  if (legend) legend.innerHTML = [now ? `<span><i class="now"></i>Long-term now · ${now.lots.length} lot${now.lots.length === 1 ? '' : 's'}${off ? ', off the scale' : ''}</span>` : '',
    later.length ? `<span><i></i>${later.length === 1 ? '1 later date' : `${later.length} later dates`}${tickers.length === 1 ? ` · ${esc(tickers[0])}` : ''} · ${vals.length > 1 ? `${U.money(Math.min(...vals), 0)}–${U.money(Math.max(...vals), 0)} each` : U.money(vals[0], 0)}</span>` : '',
    sale && later.some(g => g.on > sale.on) ? `<span><i class="pale"></i>Turns long-term after ${U.dateLabel(sale.on)}</span>` : ''].join('');
}

function fundSheet(ctx, M, S, it) {
  const lots = it.funds.filter(f => (f.lots || []).length);
  const accts = it.funds.map(f => {
    const A = M.accounts.find(a => a.id === f.account), mv = S.moves[`${f.account}/${f.ticker}`];
    return U.row({ name: esc(acctLabel(A)), sub: `${f.cash ? 'cash' : `${(+f.qty).toLocaleString('en-US', { maximumFractionDigits: 3 })} shares`}${!f.cash && mv != null ? ` · ${moveFig(mv)} from prices` : ''}`,
      amt: `${U.money(f.value, 2)}<div class="sub num ${f.cost != null && !f.cash ? tone(f.gain) : ''}">${f.cost != null && !f.cash ? `${moveFig(f.gain)} · ${pctOf(f.gain, f.cost)}` : A && A.bucket === 'roth' && !f.cash ? 'tax-free' : ''}</div>` });
  }).join('');
  const lotRows = f => f.lots.slice().sort((a, b) => (a.acquired < b.acquired ? 1 : -1)).map(l => U.row({ name: l.acquired ? `${l.before ? 'by ' : ''}${U.dateYear(l.acquired)}` : 'Before the activity',
    sub: `${l.qty.toFixed(3)} shares · cost ${U.money(l.cost, 2)} · long-term ${l.long ? 'now' : U.dateLabel(l.longFrom)}`, amt: `${U.money(l.value, 2)}<div class="sub num ${tone(l.gain)}">${moveFig(l.gain)}</div>` })).join('');
  const html = `<p class="sub">${it.cash ? 'Cash, not invested' : `${U.money(it.price, 2)} a share${it.pc ? ` · ${it.pc} since ${esc(S.since)}` : ''}`}</p>
    <div class="iv-sheet-sec"><p class="lbl">Accounts</p>${accts}</div>
    ${lots.map(f => `<div class="iv-sheet-sec"><p class="lbl">${it.funds.length > 1 ? `${esc(acctLabel(M.accounts.find(a => a.id === f.account)))} lots` : 'Lots'} · ${U.money(f.cost, 2)} cost, ${moveFig(f.gain)}</p>${lotRows(f)}${f.average != null ? `<p class="sub wrap">Average cost ${U.money(f.average, 2)} a share, Fidelity’s method for mutual funds.</p>` : ''}</div>`).join('')}`;
  window.MoneyKit.sheet(ctx, `${it.t} · ${it.cash ? 'Cash' : nameOf(it.name)}`, U.money(it.value, 2), html);
}

function divSheet(ctx, M) {
  const year = +(M.asOf || ctx.today).slice(0, 4), Y = window.Investments.dividendYear(M, year), S = ctx.S, ty = S.taxYear;
  const qd = ty && S.tax[ty] && S.tax[ty].inputs && S.tax[ty].inputs.otherIncome ? S.tax[ty].inputs.otherIncome.qualifiedDividends : null, taxes = qd && +ty === year ? qd : null, follows = taxes && taxes.status === 'feed';
  const html = `<p class="figm">${U.fig(Y.actual)}</p><p class="sub">so far, brokerage · about ${U.money(Y.projected, 0)} for the year</p><div class="chart iv-dchart"></div>
    <div class="iv-legend sub"><span><i style="background:var(--c-events)"></i>Paid in cash ${U.money(Y.actual - Y.reinvested, 2)}</span><span><i style="background:var(--c-gym)"></i>Reinvested ${U.money(Y.reinvested, 2)}</span></div>
    ${taxes ? `<div class="iv-sheet-sec">${U.row({ name: follows ? 'Taxes use this' : 'Taxes have a typed figure', sub: follows ? 'It follows every refresh' : `${U.money(+taxes.amount || 0, 0)} typed in`, amt: follows ? U.money(+taxes.amount || 0, 0) : '' })}
      ${follows ? '' : `<button type="button" class="btn pri sm" data-iv-usediv>Use this for ${year} taxes</button>`}<a class="link" href="#taxes">Taxes</a></div>` : ''}
    <p class="sub wrap">Your 1099-DIV is the figure to file.</p>`;
  const body = window.MoneyKit.sheet(ctx, `Dividends, ${year}`, `${U.money(Y.actual, 2)} so far`, html);
  const host = body.querySelector('.iv-dchart'), cur = M.asOf.slice(0, 7);
  const list = Array.from({ length: 12 }, (x, i) => { const ym = `${year}-${String(i + 1).padStart(2, '0')}`, items = Y.items.filter(d => d.date.startsWith(ym)); return { ym, items, cash: sum(items.filter(d => d.kind === 'cash'), d => d.amount), re: sum(items.filter(d => d.kind === 'reinvested'), d => d.amount) }; });
  if (host) window.MoneyKit.bars(host, { h: 150, m: { l: 34, r: 4, t: 10, b: 22 }, label: `Dividends by month in ${year}`, start: Math.max(0, list.findIndex(x => x.ym === cur)),
    months: list.map((x, i) => ({ label: U.monthName(x.ym + '-01').charAt(0), hi: x.ym === cur, groups: [[{ v: x.cash, color: 'var(--c-events)' }, { v: x.re, color: 'var(--c-gym)' }]] })),
    tip: k => `<div class="t">${U.monthName(list[k].ym + '-01')} ${year}</div>${list[k].items.map(d => window.Kit.tipRow(d.kind === 'cash' ? 'var(--c-events)' : 'var(--c-gym)', `${U.dateLabel(d.date)} · ${d.ticker || 'cash'}`, U.money(d.amount, 2))).join('') || (list[k].ym > cur ? 'Still to come' : 'None')}` });
  const b = body.querySelector('[data-iv-usediv]');
  if (b) b.addEventListener('click', async () => {
    const div = S.tax[ty].inputs.otherIncome.qualifiedDividends;
    div.status = 'feed';
    ctx.PS.applyBankDividends(S, ty);
    const { status, amount } = div;
    ctx.editTax(ty, I => Object.assign(I.otherIncome.qualifiedDividends, { status, amount }));
    await ctx.saveTax();
    divSheet(ctx, M);
  });
}

function importSheet(ctx, M) {
  const html = `<p class="sub wrap">${esc(HOWTO)}</p><label class="lbl" for="iv-file">Fidelity’s CSV files</label><input class="field" id="iv-file" type="file" accept=".csv,text/csv" multiple><div class="iv-imp"></div>`;
  const body = window.MoneyKit.sheet(ctx, 'Import from Fidelity', 'Activity and positions', html), input = body.querySelector('#iv-file'), out = body.querySelector('.iv-imp');
  const show = async list => {
    const files = [], bad = [];
    for (const f of list) { try { files.push(window.Fidelity.parse(await f.text())); } catch (e) { bad.push(`${f.name}: ${e.message}`); } }
    if (!files.length) { out.innerHTML = `<p class="sub wrap bad">${esc(bad.join(' '))}</p>`; return; }
    const S = ctx.S, R = window.Fidelity.merge(S.fidelityDoc.plan, files, S.accounts.accounts, new Date().toISOString());
    const N = window.Investments.model({ holdings: S.holdingsDoc, lots: S.lotsDoc && S.lotsDoc.plan, fidelity: R.plan, accounts: S.accounts.accounts, today: ctx.today });
    const yr = +(N.asOf || ctx.today).slice(0, 4), d0 = window.Investments.dividendYear(M, yr), d1 = window.Investments.dividendYear(N, yr);
    const brk = x => x.accounts.find(a => a.taxable) || {}, was = brk(M).cost || 0, now = brk(N).cost || 0;
    const lines = [['Files', files.map(f => (f.kind === 'positions' ? `Positions ${U.dateYear(f.asOf)}` : `Activity ${U.dateLabel(f.from)} – ${U.dateYear(f.to)}`)).join(' · ')], ['New rows', `${R.added}${R.skipped ? `, ${R.skipped} already in` : ''}`],
      ['History', N.history.days.length ? `from ${U.dateYear(N.history.days[0])}` : '—'], ['Brokerage cost basis', `${U.money(now, 2)}${Math.abs(now - was) >= 0.005 ? ` (was ${U.money(was, 2)})` : ''}`]]
      .concat(d1 ? [[`Dividends, ${yr}`, `${U.money(d1.actual, 2)}${d0 && Math.abs(d0.actual - d1.actual) >= 0.005 ? ` (was ${U.money(d0.actual, 2)})` : ''}`]] : []);
    const warn = bad.concat(R.unmatched.length ? [`No account in Pepper for ${R.unmatched.join(', ')}; its rows are left out.`] : [], (R.plan.activity.ranges || []).length > 1 ? ['A quarter is missing between the files, so history starts after it.'] : [], N.checks.map(c => checkText(c)));
    out.innerHTML = `${lines.map(([k, v]) => `<div class="kv"><span class="k">${esc(k)}</span><span class="v sub">${esc(v)}</span></div>`).join('')}${warn.length ? `<p class="sub wrap warn">${esc(warn.join(' '))}</p>` : ''}
      <div class="iv-acts"><button type="button" class="btn pri sm" data-iv-save>Save</button><button type="button" class="btn txt sm" data-iv-cancel>Cancel</button></div>`;
    out.querySelector('[data-iv-cancel]').addEventListener('click', () => { out.innerHTML = ''; input.value = ''; });
    out.querySelector('[data-iv-save]').addEventListener('click', async ev => {
      const save = ev.currentTarget;
      save.disabled = true; ctx.setStatus('saving');
      try {
        for (let onto = S.fidelityDoc, tries = 3; ; tries--) {
          const doc = { savedAt: new Date().toISOString(), plan: window.Fidelity.merge(onto.plan, files, S.accounts.accounts, new Date().toISOString()).plan };
          try { await ctx.put('profile/fidelity', doc, onto.savedAt ? { 'if-match': onto.savedAt } : {}); break; } catch (e) {
            if (e.code !== 'conflict' || tries === 1) throw e;
            onto = await ctx.get('profile/fidelity');
          }
        }
        ctx.setStatus('saved'); ctx.panel.hide(); await ctx.reload(); if (ctx.syncTaxEvents) ctx.syncTaxEvents();
      } catch (e) { ctx.setStatus('error'); save.disabled = false; out.insertAdjacentHTML('beforeend', `<p class="sub wrap bad">${e.code === 'conflict' ? 'Pepper has newer Fidelity data; reload and add the files again.' : 'Couldn’t save; try again.'}</p>`); }
    });
  };
  input.addEventListener('change', () => { if (input.files.length) show([...input.files]); });
  body.addEventListener('dragover', e => e.preventDefault());
  body.addEventListener('drop', e => { e.preventDefault(); const fs = [...((e.dataTransfer && e.dataTransfer.files) || [])].filter(f => /\.csv$/i.test(f.name)); if (fs.length) show(fs); });
}

function render(el, ctx) {
  const M = ctx.S.inv;
  const imp = window.Fidelity ? '<button type="button" class="btn txt" data-iv-import>Import</button>' : '';
  if (!M || !M.funds.length) {
    if (ctx.actions) ctx.actions.innerHTML = imp;
    el.innerHTML = U.empty('No investments yet', 'They show here once your brokerage connects, or after a Fidelity import.');
    wire(el, ctx, M, null, []);
    return;
  }
  const open = M.accounts.filter(a => !a.closed);
  if (UIS.scope !== 'all' && !open.some(a => a.id === UIS.scope)) UIS.scope = 'all';
  if (ctx.setSub) ctx.setSub(open.map(a => a.name).join(' and '));
  if (ctx.actions) ctx.actions.innerHTML = (open.length > 1 ? `<div class="seg sm glass" role="group" aria-label="Account">${[['all', 'All']].concat(open.map(a => [a.id, acctLabel(a)])).map(([v, l]) => `<button type="button" data-iv-scope="${esc(v)}" aria-pressed="${UIS.scope === v}">${esc(l)}</button>`).join('')}</div>` : '') + imp;
  const S = scoped(M, ctx.today), hue = huesOf(M), F = fundsCard(ctx, M, S, hue), sims = saleSims(ctx), sideHTML = side(ctx, M, S);
  el.innerHTML = `<div class="grid ${sideHTML ? 'g2' : ''}">${hero(S)}${sideHTML}</div>${F.html}${S.taxable ? termsCard(ctx, M, sims) : ''}`;
  drawHero(el.querySelector('.iv-hero'), S, hue);
  const tc = el.querySelector('.iv-tchart');
  if (tc && M.terms.length) drawTerms(tc, el.querySelector('.iv-terms .iv-legend'), M, sims);
  wire(el, ctx, M, S, F.its);
}
function wire(el, ctx, M, S, its) {
  const scope = ctx.actions || el;
  scope.querySelectorAll('[data-iv-scope]').forEach(b => b.addEventListener('click', () => { UIS.scope = b.dataset.ivScope; render(el, ctx); }));
  scope.querySelectorAll('[data-iv-import]').forEach(b => b.addEventListener('click', () => importSheet(ctx, M)));
  el.querySelectorAll('[data-iv-range]').forEach(b => b.addEventListener('click', () => { UIS.range = b.dataset.ivRange; render(el, ctx); }));
  el.querySelectorAll('[data-iv-fund]').forEach(b => b.addEventListener('click', () => { const it = its.find(x => x.t === b.dataset.ivFund); if (it) fundSheet(ctx, M, S, it); }));
  el.querySelectorAll('[data-iv-div]').forEach(b => b.addEventListener('click', () => divSheet(ctx, M)));
}

function find(ctx, Q) {
  const M = ctx.S.inv;
  if (!M || !M.funds.length) return [];
  return itemsOf(M, scoped(M, ctx.today)).filter(it => SR.named(Q, `${it.t} ${it.name}`, it.value)).map(it => ({ group: 'Investments', rank: 0, text: it.cash ? 'Cash not invested' : nameOf(it.name),
    sub: `${it.t} · ${[...new Set(it.accounts)].join(' and ')}`, amt: U.money(it.value, 0), icon: { key: 'other', glyph: 'chart' }, run: () => ctx.go('#investments') }));
}

window.Pages.investments = { title: 'Investments', render, find };
})();
