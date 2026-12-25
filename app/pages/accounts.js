(function () {
'use strict';
const U = window.UI, SR = window.Search, { esc } = U;
const UIS = { range: '6m', msg: {}, saidUnread: {}, busy: {}, readMsg: null, replace: false, confirm: null };
const RANGES = [['3m', '3M', 91], ['6m', '6M', 183], ['1y', '1Y', 365], ['all', 'All', Infinity]];
const BRANCH_HUES = ['var(--good)', 'var(--c-restaurants)', 'var(--warn)', 'var(--info)'];
const GROUPS = [
  { key: 'cash', title: 'Cash', buckets: ['cash'], tints: ['var(--info)', 'var(--acc-ink)', 'var(--c-gym)', 'var(--c-selfcare)'] },
  { key: 'invested', title: 'Invested', buckets: ['brokerage', 'roth', 'k401', 'ira'], tints: ['var(--good)', 'var(--c-rent)', 'var(--c-nightlife)', 'var(--c-selfcare)'] },
  { key: 'owed', title: 'Owed', buckets: ['card', 'loan'], tints: ['var(--c-restaurants)', 'var(--c-subscriptions)', 'var(--c-wellness)', 'var(--c-commute)'] },
];
const KIND = { brokerage: 'Brokerage · taxable', roth: 'Roth IRA · retirement', k401: '401(k) · retirement', ira: 'Traditional IRA · retirement', loan: 'Loan' };
const n0 = v => Math.round(+v || 0).toLocaleString('en-US');
const sgnN = v => `${v < 0 ? U.MINUS : '+'}${n0(Math.abs(v))}`;
const cap = s => String(s || '').charAt(0).toUpperCase() + String(s || '').slice(1);
const kShort = v => `$${+(v / 1000).toFixed(v % 1000 ? 1 : 0)}k`;
async function changeRewards(fn) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const got = await fetch('/api/data/profile/rewards', { cache: 'no-store' });
    if (!got.ok) throw new Error(`profile/rewards: ${got.status}`);
    const doc = await got.json();
    fn(doc);
    const r = await fetch('/api/data/profile/rewards', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(doc, null, 2) });
    if (r.ok) return doc;
  }
  throw new Error('Couldn’t save that. Try again.');
}
const recordReading = (est, id, today, balance, pending) => changeRewards(doc => {
  const prog = (doc.programs || []).find(x => x.id === id);
  if (!prog) throw new Error('That program isn’t in Pepper any more.');
  prog.readings = (prog.readings || []).concat([window.Rewards.reading(est, id, { on: today, balance, pending, by: 'you' })]).slice(-24);
});
const initial = a => esc(String(((a.bank || {}).institution) || a.name || '?').trim().charAt(0).toUpperCase());

function balancesOf(ctx) {
  const S = ctx.S, li = S.lastImport || {}, bal = ctx.PS.latestBalances(S), newest = Object.values(bal).map(b => b.date).sort().pop();
  const pend = {};
  for (const p of ((li.coverage || {}).pending || []).filter(x => x.inBalance === false)) pend[p.account] = (pend[p.account] || 0) + (+p.net || 0);
  const valueOf = a => (bal[a.id] ? +bal[a.id].balance : null);
  const cards = Object.fromEntries(window.Overview.cardsView({ accounts: S.accounts.accounts, balances: S.balances, limits: li.limits || {}, pending: (li.coverage || {}).pending || [] }).cards.map(c => [c.id, c]));
  const apy = Object.fromEntries((li.interestAccounts || []).filter(x => x.apy).map(x => [x.account, x.apy]));
  return { bal, newest, pend, valueOf, cards, apy, buckets: S.accounts.buckets || {} };
}

function kindOf(a, B) {
  if (a.bucket === 'cash') return `${cap((a.bank || {}).subtype) || 'Cash'}${B.apy[a.id] ? ` · ${B.apy[a.id]}% interest` : ''}`;
  if (a.bucket === 'card') { const c = B.cards[a.id]; return `Credit card${c && c.credit ? ' · in credit' : c && c.util != null && c.limit ? ` · ${Math.round(c.util * 100)}% of ${kShort(c.limit)} used` : ''}`; }
  return KIND[a.bucket] || B.buckets[a.bucket] || a.bucket;
}

function historyOf(ctx, a) {
  return ctx.S.balances.filter(r => r.account === a.id).sort((x, y) => (x.date < y.date ? -1 : 1)).slice(-60).map(r => +r.balance);
}
function spark(vals, hue) {
  const lo = Math.min(...vals), hi = Math.max(...vals), range = Math.max(hi - lo, Math.abs(hi) * 0.06, 1), w = 72, h = 22;
  const d = vals.map((v, k) => `${k ? 'L' : 'M'}${(k / (vals.length - 1) * w).toFixed(1)} ${(h - 2 - ((v - lo) / range) * (h - 4)).toFixed(1)}`).join('');
  return `<svg class="ac-spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><path d="${d}" fill="none" stroke="${hue}" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>`;
}
function groupCard(ctx, G, N, B) {
  const list = ctx.S.accounts.accounts.filter(a => a.active !== false && G.buckets.includes(a.bucket));
  if (!list.length) return '';
  const total = G.key === 'cash' ? N.cash : G.key === 'invested' ? N.invested : N.owed, title = G.key === 'owed' ? N.owedLabel : G.title;
  const withPend = a => (B.valueOf(a) || 0) - (B.pend[a.id] || 0);
  const parts = list.map(a => Math.max(0, G.key === 'owed' ? -withPend(a) : withPend(a))), whole = parts.reduce((t, v) => t + v, 0);
  const shares = parts.map(v => (whole >= 0.5 ? v / whole : 0));
  const tint = k => G.tints[k % G.tints.length];
  const bar = `<div class="ac-bar" role="img" aria-label="${esc(list.map((a, k) => `${a.name} ${Math.round(shares[k] * 100)} percent`).join(', '))}">${list.map((a, k) => `<span style="width:${(shares[k] * 100).toFixed(1)}%;background:${tint(k)}"></span>`).join('')}</div>`;
  const rows = list.map((a, k) => {
    const v = B.valueOf(a), p = B.pend[a.id] || 0, stale = B.bal[a.id] && B.bal[a.id].date < B.newest ? ` · as of ${U.dateLabel(B.bal[a.id].date)}` : '';
    return `<div class="row ac-row"><span class="circ ini" style="--h:${tint(k)}">${initial(a)}</span><div class="grow"><div class="name">${esc(a.name)}</div><div class="sub">${esc(kindOf(a, B))}${stale}${a.note ? ` · ${esc(a.note)}` : ''}</div></div>
      ${(h => (h.length >= 8 ? `<div class="ac-share has-spark">${spark(h, tint(k))}${list.length > 1 ? `<span class="sub num">${Math.round(shares[k] * 100)}%</span>` : ''}</div>` : list.length > 1 ? `<div class="ac-share">${U.meter(shares[k])}<span class="sub num">${Math.round(shares[k] * 100)}%</span></div>` : ''))(historyOf(ctx, a))}
      <div class="ac-val"><div class="amt">${v == null ? '—' : U.money(v, 0)}</div>${Math.abs(p) >= 0.005 ? `<div class="sub num">${U.money(Math.abs(p), 2)} pending</div>` : ''}</div></div>`;
  }).join('');
  const meta = G.key === 'owed' ? `${list.length} ${list.every(a => a.bucket === 'card') ? (list.length === 1 ? 'card' : 'cards') : 'accounts'}${Object.keys(B.pend).some(id => list.some(a => a.id === id)) ? ', with pending' : ''}` : `${list.length} account${list.length === 1 ? '' : 's'}`;
  let foot = '';
  if (G.key === 'invested') foot = `<a class="row ac-foot" href="#investments"><span class="sub grow">Funds, lots and dividends</span><span class="link">Investments</span><span class="chev">${U.icon('chev')}</span></a>`;
  if (G.key === 'owed') {
    const SB = window.Forecast.startBalances(ctx.PS.forecastCtx(ctx.S));
    foot = `<div class="row"><div class="grow"><div class="name">Cash after cards</div><div class="sub">What’s left if every card were paid today</div></div><div class="ac-val"><div class="amt strong">${U.money(SB.b.cash, 0)}</div></div></div>`;
  }
  return `<section class="card" aria-label="${title}"><div class="ch"><h2>${title}</h2><span class="meta">${meta}</span><span class="figm ac-gtot">${U.money(total, 0)}</span></div>${list.length > 1 ? bar : ''}${rows}${foot}</section>`;
}

function closedFold(ctx, B) {
  const closed = ctx.S.accounts.accounts.filter(a => a.active === false);
  if (!closed.length) return '';
  return `<details class="card ac-closed"><summary class="ch"><h2>Closed accounts</h2><span class="meta">${closed.length}</span></summary>${closed.map(a => U.row({ lead: `<span class="circ ini" style="--h:var(--ink-3)">${initial(a)}</span>`, name: esc(a.name), sub: esc(kindOf(a, B)), amt: B.valueOf(a) == null ? '—' : U.money(B.valueOf(a), 0) })).join('')}</details>`;
}

function windowOf(ctx, pts, T) {
  const R = RANGES.find(r => r[0] === UIS.range) || RANGES[1];
  const horizon = T && T.M && T.M.horizon ? `${T.M.horizon}-12-31` : null;
  const lastAhead = [].concat(T && T.F ? T.F.days.map(d => d.date) : [], ...(T ? T.branches.map(b => b.points.map(p => p.date)) : [])).sort().pop() || ctx.today;
  if (R[0] === 'all') return { from: pts.length ? pts[0].date : ctx.today, to: horizon && horizon < lastAhead ? horizon : lastAhead };
  const to = U.addDays(ctx.today, R[2]);
  return { from: U.addDays(ctx.today, -R[2]), to: to < lastAhead ? to : lastAhead > ctx.today ? lastAhead : to };
}

function projection(ctx, W, T) {
  const x = d => U.days(W.from, d), now = ctx.today;
  const plan = T && T.F ? T.F.days.filter(d => d.date >= now && d.date <= W.to).map(d => ({ x: x(d.date), y: d.nw, date: d.date })) : [];
  const branches = (T ? T.branches : []).map((b, k) => ({ b, hue: b.base ? 'var(--acc-ink)' : BRANCH_HUES[k % BRANCH_HUES.length],
    pts: b.points.filter(p => p.date <= W.to && p.date >= now).map(p => ({ x: x(p.date), y: p.v, date: p.date })) })).filter(r => r.pts.length > 1 || (r.pts.length === 1 && plan.length));
  for (const r of branches) if (plan.length && r.pts[0] && r.pts[0].x > plan[plan.length - 1].x) r.pts.unshift(plan.filter(p => p.x <= r.pts[0].x).pop() || plan[plan.length - 1]);
  return { plan, branches };
}

function hero(ctx, N, pts) {
  const T = ctx.PS.netWorthTimeline(ctx.S), W = windowOf(ctx, pts, T), shown = pts.filter(p => p.date >= W.from), y0 = pts.find(p => p.date >= `${ctx.today.slice(0, 4)}-01-01`);
  const ytd = y0 ? N.latest - +y0.net_worth : null, P = projection(ctx, W, T);
  const delta = (v, label) => (v == null ? '' : `<span class="sub num"><span class="${v < -0.5 ? 'bad' : v > 0.5 ? 'good' : ''}">${U.signed(v, 0)}</span> since ${label}</span>`);
  const seg = `<div class="seg sm glass" role="tablist" aria-label="Range">${RANGES.map(([k, l]) => `<button type="button" role="tab" data-ac-range="${k}" aria-selected="${UIS.range === k}">${l}</button>`).join('')}</div>`;
  const keys = [`<span><i class="ln"></i>Net worth</span>`].concat(P.plan.length > 1 ? ['<span><i class="dash" style="--k:var(--acc-ink)"></i>Your plan</span>'] : [],
    P.branches.map(r => `<span><i class="dash" style="--k:${r.hue}"></i>${esc(r.b.name)}</span>`));
  return { W, T, P, shown, html: `<section class="card lit ac-hero" aria-label="Net worth">
    <div class="ac-hero-top"><div class="ac-hero-fig"><p class="lbl">Net worth</p><p class="figx">${U.money(N.latest, 0)}</p>
      <p class="ac-deltas">${delta(N.sinceWeek, N.weekDate ? U.dateLabel(N.weekDate) : '')}${y0 ? delta(ytd, U.dateLabel(y0.date)) : ''}</p></div>
      <div class="ac-hero-side">${seg}<div class="ac-legend sub">${keys.join('')}</div></div></div>
    ${N.note ? `<p class="sub ac-proj-note">${esc(N.note)}</p>` : ''}
    <div class="chart ac-chart"></div>
    <p class="sub ac-proj-note">${P.plan.length > 1 || P.branches.length ? 'Solid is what happened. Dashed and hatched is what your plan and each option project.' : ''}</p></section>` };
}

function drawHero(host, ctx, N, H) {
  const MP = window.MoneyKit, W = H.W, P = H.P, x = d => U.days(W.from, d), now = x(ctx.today), x1 = Math.max(now, x(W.to));
  const pts = H.shown.map(p => ({ date: p.date, x: x(p.date), y: +p.net_worth, p }));
  if (pts.length < 2) { host.innerHTML = `<p class="sub">Not enough history yet.</p>`; return; }
  const all = pts.concat(P.plan, ...P.branches.map(r => r.pts)), lo = Math.min(...all.map(p => p.y)), hi = Math.max(...all.map(p => p.y)), pad = Math.max((hi - lo) * 0.1, 50);
  const span = x1, narrow = MP.phone(), ticks = [];
  const years = U.days(W.from, W.to) > 730;
  for (let d = `${W.from.slice(0, 7)}-01`; d <= W.to; d = `${U.addDays(d, 32).slice(0, 7)}-01`) if (d >= W.from && (!years || d.slice(5, 7) === '01')) ticks.push(d);
  const every = Math.ceil(ticks.length / (narrow ? 4 : 8));
  const crosses = W.from.slice(0, 4) !== W.to.slice(0, 4);
  const kept = ticks.filter((d, k) => k % every === 0).filter(d => Math.abs(x(d) - now) > span * 0.07 && x(d) > span * 0.03 && x(d) < span * 0.97);
  const xTicks = kept.map((d, k) => ({ x: x(d), label: years ? d.slice(0, 4) : crosses && (k === 0 || kept[k - 1].slice(0, 4) !== d.slice(0, 4)) ? `${MP.monthLabel(d)} ${d.slice(0, 4)}` : MP.monthLabel(d) }))
    .concat([{ x: now, label: 'Today', hi: true, anchor: now > span * 0.9 ? 'end' : now < span * 0.1 ? 'start' : 'middle' }]);
  const plan = P.plan.length > 1 ? [pts[pts.length - 1]].concat(P.plan.filter(p => p.x > now)) : [];
  const lines = [{ pts, stroke: 'var(--acc-ink)', fill: 'nw', width: 2.4 }]
    .concat(plan.length > 1 ? [{ pts: plan, stroke: 'var(--acc-ink)', dash: '5 4', width: 1.8, hatch: true }] : [])
    .concat(P.branches.map(r => ({ pts: r.pts, stroke: r.hue, dash: r.b.base ? '7 3' : '2 4', width: 1.6 })));
  const starts = P.branches.filter(r => r.b.start > ctx.today && r.b.start <= W.to).map(r => ({ x: x(r.b.start), label: `${r.b.name} starts`, hue: r.hue }));
  const ahead = plan.slice(1).concat(...P.branches.filter(r => r.b.base).map(r => r.pts.filter(p => !plan.length || p.x > plan[plan.length - 1].x)));
  const hoverPts = pts.concat(ahead.sort((a, b) => a.x - b.x));
  const valAt = (list, xx) => { const q = list.filter(p => p.x <= xx + 0.5).pop(); return q && xx - q.x <= 40 ? q : null; };
  MP.series(host, {
    h: narrow ? 200 : 236, m: { l: 52, r: 14, t: 18, b: 26 }, x0: 0, x1, y0: lo - pad, y1: hi + pad, yN: 4, xTicks, future: now, endDot: true,
    label: `Net worth from ${U.dateLabel(W.from)} to today, and what your plan projects to ${U.dateLabel(W.to)}`,
    lines,
    over: f => starts.map((v, k) => `<line class="mp-today" x1="${f.X(v.x).toFixed(1)}" x2="${f.X(v.x).toFixed(1)}" y1="${f.m.t}" y2="${f.H - f.m.b}" style="stroke:${v.hue}"/>${k === 0 || Math.abs(f.X(v.x) - f.X(starts[k - 1].x)) > 90 ? (right => `<text class="cf-lb" x="${(f.X(v.x) + (right ? -4 : 4)).toFixed(1)}" y="${f.m.t - 4}"${right ? ' text-anchor="end"' : ''}>${esc(v.label)}</text>`)(f.X(v.x) + 4 + v.label.length * 6 > f.W - f.m.r) : ''}`).join('')
      + (N.weekDate && N.weekDate >= W.from ? (q => (q ? `<circle cx="${f.X(q.x).toFixed(1)}" cy="${f.Y(q.y).toFixed(1)}" r="3" class="cf-pin"/>` : ''))(pts.find(p => p.date === N.weekDate)) : ''),
    hoverPts, hoverStart: pts.length - 1,
    tip: k => {
      const h = hoverPts[k], row = window.Kit.tipRow;
      if (h.p) {
        const p = h.p;
        return `<div class="t">${U.dateYear(p.date)}</div>${row('var(--acc-ink)', 'Net worth', U.money(+p.net_worth, 0))}`
          + (p.cash !== '' && p.cash != null ? [['Cash, after cards', p.cash], ['Brokerage', p.brokerage], ['Retirement', p.retirement]].concat(+p.loans ? [['Loans', p.loans]] : []).map(([l, v]) => row('', l, U.money(+v, 0))).join('') : '');
      }
      const pl = valAt(plan, h.x);
      return `<div class="t">${U.dateYear(h.date)} · projected</div>${pl ? row('var(--acc-ink)', 'Your plan', U.money(pl.y, 0)) : ''}${P.branches.map(r => { const q = valAt(r.pts, h.x); return q ? row(r.hue, r.b.name, U.money(q.y, 0)) : ''; }).join('')}`;
    },
  });
}

function heads(ctx) {
  const T = ctx.PS.netWorthTimeline(ctx.S), base = T.branches.find(b => b.base), alt = T.branches.filter(b => !b.base), F = T.F;
  if (!base && !F) return { html: '' };
  const y = base ? +base.start.slice(0, 4) : +F.until.slice(0, 4), end = `${y}-12-31`;
  const endOf = b => { const r = T.M && T.M.sims[b.key] && T.M.sims[b.key].annual.find(a => a.year === y); return r ? r.endNW : null; };
  const rows = [];
  if (base) rows.push(U.row({ name: U.dateYear(base.start), sub: `${esc(base.name)} starts`, amt: U.money(base.at, 0) }));
  if (base && endOf(base) != null) rows.push(U.row({ name: `End of ${y}`, sub: `with ${esc(base.name)}${alt.map(b => (endOf(b) != null ? ` · ${U.money(endOf(b), 0)} with ${esc(b.name)}` : '')).join('')}`, amt: `<b class="strong">${U.money(endOf(base), 0)}</b>` }));
  if (!base && F) rows.push(U.row({ name: `Your plan, ${U.dateLabel(U.addDays(F.until, -1))}`, sub: 'Where your budget periods take it', amt: U.money(F.at.nw, 0) }));
  const notes = [];
  if (F && F.note) notes.push(F.note);
  if (F && Math.abs(F.transit || 0) >= 25) notes.push(`Banks show ${U.money(Math.abs(F.transit), 0)} ${F.transit > 0 ? 'less' : 'more'} than your transactions explain.`);
  if (F && (F.uncovered || []).length) notes.push(`No budget period for ${F.uncovered.map(u => U.span(u.from, u.to)).join(', ')}: the offer’s costs stand in.`);
  return { T, base, alt, end, html: U.card({ title: 'Where it heads', more: T.d ? [T.d.title, `#sim/${encodeURIComponent(T.d.id)}`] : null, cls: 'ac-heads' },
    `${rows.join('')}${notes.map(n => `<p class="sub ac-note">${esc(n)}</p>`).join('')}`) };
}
function points(ctx) {
  const E = ctx.rewards();
  if (!E || !E.any) return '';
  const R = E.reconcile, over = R && ctx.today >= R.due;
  const tints = ['var(--c-subscriptions)', 'var(--c-commute)', 'var(--c-nightlife)', 'var(--c-gym)'];
  const progs = E.programs.map((p, k) => `<div class="row ac-row"><span class="circ ini" style="--h:${tints[k % tints.length]}">${esc(p.name.charAt(0))}</span>
    <div class="grow"><div class="name">${esc(p.name)}</div><div class="sub num">${p.estimate == null ? 'No balance yet' : `${n0(p.reading.balance + (p.reading.pending || 0))} on ${U.dateLabel(p.reading.on)}, ${sgnN(p.estimate - p.start)} since`}</div></div>
    <div class="ac-val w"><div class="amt">${p.estimate == null ? '—' : `${n0(p.estimate)} ${p.unit === 'miles' ? 'mi' : 'pts'}`}</div>${p.estimate == null ? '' : `<div class="sub num">about ${U.money(p.value, 0)} · est.</div>`}</div></div>`);
  const credits = E.credits.map((c, k) => `<div class="row ac-row"><span class="circ ini" style="--h:${tints[(k + E.programs.length) % tints.length]}">${esc(c.name.charAt(0))}</span>
    <div class="grow"><div class="name">${esc(c.name)}</div><div class="sub">${c.expired ? 'Expired' : `Travel by ${U.dateYear(c.travelBy)}`}${c.airline ? ` · ${esc(c.airline)} only` : ''}</div></div>
    <div class="ac-val w"><div class="amt">${U.money(c.remaining, 2)}</div><div class="sub${!c.expired && c.planned < 0.005 && c.used < 0.005 ? ' warn' : ''}">${c.planned >= 0.005 ? `${U.money(c.left, 2)} after plans` : c.used >= 0.005 ? `of ${U.money(c.amount, 2)}` : c.expired ? '' : 'nothing planned'}</div></div></div>`);
  const cents = [...new Set(E.programs.filter(p => p.cents).map(p => p.cents))];
  const unplanned = E.credits.some(c => !c.expired && c.planned < 0.005 && c.used < 0.005);
  return `<section class="card" aria-label="Points and credits"><div class="ch"><h2>Points and credits</h2>${U.badge('not in net worth')}</div>
    ${R ? `<div class="ac-due"><span class="${over ? 'warn' : 'dim'}">${U.icon(over ? 'alert' : 'calendar')}</span><span class="sub grow">${over ? `Reading overdue since ${U.dateLabel(R.due)}` : `Next reading by ${U.dateLabel(R.due)}`}</span><button type="button" class="link" data-ac-readings>Update readings</button></div>` : ''}
    ${progs.concat(credits).join('')}
    ${cents.length || unplanned ? `<div class="row ac-foot">${cents.length ? `<span class="sub grow">Points valued at ${cents.join('¢, ')}¢ each</span>` : '<span class="grow"></span>'}${unplanned ? '<a class="link" href="#plans">Plan a trip</a>' : ''}</div>` : ''}
    ${R ? '' : '<div class="row ac-foot"><span class="grow"></span><button type="button" class="link" data-ac-readings>Update readings</button></div>'}</section>`;
}

function readingsHTML(ctx) {
  const E = ctx.rewards();
  if (!E || !E.any) return U.empty('No points programs', 'Add them to profile/rewards.');
  const prog = p => {
    const card = !!p.card, miles = p.unit === 'miles', last = (p.checks || []).slice(-1)[0];
    return `<section class="ac-read" data-prog="${esc(p.id)}"><div class="panel-sub"><b>${esc(p.name)}</b><span class="sub num">${p.estimate == null ? 'No balance yet' : `${n0(p.estimate)} ${miles ? 'miles' : 'points'} now, estimated`}</span></div>
      <label class="lbl" for="ac-bal-${esc(p.id)}">${miles ? 'Miles' : 'Points'} the app shows</label><input class="field" id="ac-bal-${esc(p.id)}" type="number" min="0" step="1" inputmode="numeric" value="${p.estimate != null ? p.estimate : ''}">
      ${card && !miles ? `<label class="lbl" for="ac-pend-${esc(p.id)}">Pending, if the app shows any</label><input class="field" id="ac-pend-${esc(p.id)}" type="number" step="1" inputmode="numeric">` : ''}
      <button type="button" class="btn pri sm" data-ac-save="${esc(p.id)}">Save</button>
      ${p.planned ? `<p class="sub">${n0(p.planned)} planned for flights you haven’t bought.</p>` : ''}
      ${last ? `<p class="sub">Last check: Pepper had ${n0(last.estimate)}, the app ${n0(last.app)}.</p>` : ''}
      ${p.partial ? `<p class="sub wrap">${esc(p.partial)}</p>` : ''}
      ${(p.recent || []).length ? `<details class="ac-fold"><summary class="link">From ${p.rows} transaction${p.rows === 1 ? '' : 's'}</summary>${p.recent.map(r => U.row({ name: esc(r.name), sub: `${U.dateLabel(r.date)} · ${esc(r.kind)} · ${U.money(r.amount, 2)}${r.pending ? ' · pending' : ''}`, amt: sgnN(r.points) })).join('')}</details>` : ''}</section>`;
  };
  const credit = c => `<section class="ac-read"><div class="panel-sub"><b>${esc(c.name)}</b><span class="sub num">${U.money(c.remaining, 2)} left${c.travelBy ? ` · travel by ${U.dateYear(c.travelBy)}` : ''}</span></div>
    ${(c.uses || []).map(u => `<p class="sub">${esc(u.name)}${u.expenseName ? ` (${esc(u.expenseName)})` : ''}: ${U.money(u.covered, 2)}${u.bought ? '' : ', planned'}</p>`).join('')}${c.note ? `<p class="sub wrap">${esc(c.note)}</p>` : ''}</section>`;
  return `<p class="sub wrap">Pepper adds what each card earned since your last reading. Enter what the app shows about once a month.</p>
    ${UIS.readMsg ? `<p class="ac-msg" role="status">${esc(UIS.readMsg)}</p>` : ''}${E.programs.map(prog).join('')}${E.credits.map(credit).join('')}`;
}
function openReadings(ctx) {
  const E = ctx.rewards(), body = window.MoneyKit.sheet(ctx, 'Points and credits', E ? `About ${U.money(E.value, 0)} in all` : '', readingsHTML(ctx));
  body.querySelectorAll('[data-ac-save]').forEach(b => b.addEventListener('click', async () => {
    const id = b.dataset.acSave, bal = body.querySelector(`#ac-bal-${CSS.escape(id)}`), pend = body.querySelector(`#ac-pend-${CSS.escape(id)}`);
    const v = bal && bal.value !== '' ? Math.round(+bal.value) : NaN;
    if (!(v >= 0)) { if (bal) bal.setAttribute('aria-invalid', 'true'); return; }
    b.disabled = true;
    try {
      await recordReading(ctx.rewards(), id, ctx.today, v, pend && pend.value !== '' ? Math.round(+pend.value) : null);
      UIS.readMsg = 'Saved. The estimate starts from it now.';
      await ctx.reload();
    } catch (e) { UIS.readMsg = e.message; }
    openReadings(ctx);
  }));
}

const unreadOf = c => window.Overview.unreadBanks({ connections: [c] }, { now: Date.now() })[0];
function messageOf(c) {
  if (UIS.saidUnread[c.id] && !unreadOf(c)) UIS.msg[c.id] = UIS.saidUnread[c.id] = null;
  return UIS.msg[c.id];
}
function connState(c, today) {
  const ago = window.ConnectionsCard ? window.ConnectionsCard.ago(c.bankAt) : null, st = window.Alerts && window.Alerts.connectionStale(c, today);
  const unread = unreadOf(c);
  if (c.state === 'login') return [`Needs you to sign in again${unread ? `. ${unread.lastRead}` : ''}`, 'bad'];
  if (unread) return [`${unread.lastRead} (${unread.code})`, unread.old ? 'bad' : ''];
  if (st) return [`No new data since ${U.dateLabel(st.since)}, ${st.days} days: retry it`, 'warn'];
  if (c.state === 'error') return [`Not updating (${c.error || 'error'})`, 'bad'];
  if (c.state === 'new') return ['Connected; its first read is on its way', ''];
  return [ago ? `The bank’s data is from ${ago}` : 'No update from the bank yet', ''];
}
function statusLine(ctx) {
  const S = ctx.S, li = S.lastImport || {}, cov = li.coverage || {}, conns = (S.connections || {}).connections || [];
  const needsYou = c => { const unread = unreadOf(c); return c.state === 'login' || (unread ? unread.old : c.state === 'error'); };
  const bad = conns.some(needsYou) || (cov.connections || []).some(c => c.needsAttention);
  const bits = [conns.length ? `${conns.length} connection${conns.length === 1 ? '' : 's'}` : 'No banks connected'];
  if (cov.transactionsThrough) bits.push(`transactions through ${U.dateLabel(cov.transactionsThrough)}`);
  const refreshed = ctx.refreshed();
  return `<div class="ac-status"><span class="dot${bad ? ' bad' : conns.length ? '' : ' off'}"></span><span class="sub grow">${bad ? 'A bank needs you · ' : ''}${esc(bits.join(' · '))}${refreshed ? ` · refreshed ${refreshed}` : ''}</span><button type="button" class="link" data-ac-conns>Connections</button></div>`;
}
const THROUGH = { simplefin: ' · through SimpleFIN' };
function connectionsHTML(ctx, compact) {
  const S = ctx.S, conns = (S.connections || {}).connections || [], B = balancesOf(ctx), demo = window.Setup.demoOn();
  const accts = list => list.map(a => { const b = B.bal[a.id]; return U.row({ name: esc(a.name), amt: b ? U.money(+b.balance, 2) : '—' }); }).join('');
  const tokenForm = id => `<form class="ac-sf" data-sf-form="${esc(id)}"><label class="lbl" for="ac-sf">New SimpleFIN setup token</label><div class="ac-sf-row"><input class="field" id="ac-sf" type="password" autocomplete="off" spellcheck="false" autocapitalize="off"><button type="submit" class="btn out sm">Connect</button></div></form>`;
  const conn = c => {
    const id = esc(c.id), sf = c.via === 'simplefin', off = UIS.busy[c.id] ? ' disabled' : '', [line, tone] = connState(c, ctx.today), asking = UIS.confirm === c.id, msg = messageOf(c);
    const acts = [(c.state === 'login' || (unreadOf(c) || {}).old) && !sf ? `<button type="button" class="btn pri sm" data-cn-login="${id}"${off}>Sign in again</button>` : '',
      `<button type="button" class="btn sm" data-cn-refresh="${id}"${off}${off ? ' aria-busy="true"' : ''}>${off ? 'Working…' : 'Refresh'}</button>`,
      sf && !compact ? `<button type="button" class="btn txt sm" data-sf-replace aria-expanded="${!!UIS.replace}"${off}>Replace token</button>` : '',
      !compact && !asking ? `<button type="button" class="btn txt sm" data-cn-drop="${id}"${off}>Disconnect</button>` : ''].join('');
    return `<section class="ac-conn"><div class="panel-sub"><b>${esc(c.institution || 'A bank')}</b><span class="sub ${tone}">${esc(line)}${THROUGH[c.via] || ''}</span></div>
      ${demo ? '' : `<div class="ac-acts">${acts}</div>`}${!compact && (c.accounts || []).length ? accts(c.accounts) : ''}
      ${c.arriving ? '<p class="sub wrap">Older transactions are still arriving.</p>' : ''}${(c.problems || []).map(p => `<p class="sub wrap warn">${esc(p)}</p>`).join('')}
      ${asking ? `<p class="sub wrap">Disconnect ${esc(c.institution || 'it')}? Pepper deletes its access and stops counting its accounts. What it already sent stays in your history.</p><div class="ac-acts"><button type="button" class="btn dng sm" data-cn-drop-yes="${id}">Disconnect</button><button type="button" class="btn txt sm" data-cn-keep>Keep it</button></div>` : ''}
      ${sf && UIS.replace && !compact ? tokenForm(c.id) : ''}${msg ? `<p class="ac-msg" role="status">${esc(msg)}</p>` : ''}</section>`;
  };
  const loose = S.accounts.accounts.filter(a => a.active !== false && !conns.some(c => (c.accounts || []).some(x => x.id === a.id)));
  return `${conns.map(conn).join('')}
    ${conns.length && loose.length && !compact ? `<section class="ac-conn"><div class="panel-sub"><b>Not connected</b><span class="sub">Kept by hand, or closed to new activity</span></div>${accts(loose)}</section>` : ''}
    ${compact || demo ? '' : `<section class="ac-conn"><div class="panel-sub"><b>Add another</b></div>${window.Setup.connectHTML(ctx)}</section>`}
    ${!conns.length && demo ? U.empty('No connections yet', 'They show here after Pepper’s next refresh.') : ''}`;
}
function wireConnections(root, ctx, redraw) {
  const doc = ctx.S.connections || {}, name = id => (((doc.connections || []).find(c => c.id === id) || {}).institution) || 'the bank';
  const isUnread = id => ((ctx.S.connections || {}).connections || []).some(c => c.id === id && unreadOf(c));
  const run = async (id, job) => {
    UIS.busy[id] = true; UIS.msg[id] = UIS.saidUnread[id] = null; redraw();
    UIS.msg[id] = await job(); UIS.busy[id] = false;
    try { await ctx.checkSetup(); await ctx.reload(); } catch (e) { UIS.msg[id] = e.message; }
    UIS.saidUnread[id] = isUnread(id);
    redraw();
  };
  root.querySelectorAll('[data-cn-refresh]').forEach(b => b.addEventListener('click', () => run(b.dataset.cnRefresh, () => window.ConnectionsCard.refresh(b.dataset.cnRefresh, name(b.dataset.cnRefresh)))));
  root.querySelectorAll('[data-cn-login]').forEach(b => b.addEventListener('click', () => run(b.dataset.cnLogin, () => window.ConnectionsCard.link({ id: b.dataset.cnLogin }))));
  root.querySelectorAll('[data-cn-drop]').forEach(b => b.addEventListener('click', () => { UIS.confirm = b.dataset.cnDrop; redraw(); }));
  root.querySelectorAll('[data-cn-keep]').forEach(b => b.addEventListener('click', () => { UIS.confirm = null; redraw(); }));
  root.querySelectorAll('[data-cn-drop-yes]').forEach(b => b.addEventListener('click', () => {
    const id = b.dataset.cnDropYes, c = (doc.connections || []).find(x => x.id === id) || {};
    UIS.confirm = null;
    run(id, () => (c.via === 'simplefin' ? window.ConnectionsCard.simplefin({ disconnect: true }) : window.ConnectionsCard.disconnect(id)));
  }));
  root.querySelectorAll('[data-sf-replace]').forEach(b => b.addEventListener('click', () => { UIS.replace = !UIS.replace; redraw(); }));
  root.querySelectorAll('[data-sf-form]').forEach(f => f.addEventListener('submit', e => {
    e.preventDefault();
    const input = f.querySelector('input'), token = input.value.trim();
    if (!token) { input.setAttribute('aria-invalid', 'true'); input.focus(); return; }
    UIS.replace = false;
    run(f.dataset.sfForm, () => window.ConnectionsCard.simplefin({ token }));
  }));
  window.Setup.wireConnect(root, ctx, redraw);
}
function openAccounts(ctx) {
  const draw = () => {
    const body = window.MoneyKit.sheet(ctx, 'Your accounts', 'What each one is, and whether it counts', window.Setup.accountsHTML(ctx));
    window.Setup.wireAccounts(body, ctx, draw);
  };
  draw();
}
function openConnections(ctx) {
  const S = ctx.S, doc = S.connections || {}, body = window.MoneyKit.sheet(ctx, 'Connections', doc.at ? `Checked ${window.ConnectionsCard.ago(S.checkedAt || doc.at) || ''}` : '', connectionsHTML(ctx));
  wireConnections(body, ctx, () => openConnections(ctx));
}
function connectionsCard(ctx) {
  const doc = ctx.S.connections || {};
  if (!(doc.connections || []).length) return '';
  return U.card({ title: 'Connections', meta: doc.at ? `checked ${esc(window.ConnectionsCard ? window.ConnectionsCard.ago(ctx.S.checkedAt || doc.at) || '' : '')}` : '', cls: 'ac-conns' }, connectionsHTML(ctx, true));
}

function render(el, ctx) {
  if (ctx.actions) ctx.actions.innerHTML = `${window.Setup.demoOn() ? '' : '<a class="btn txt" href="#accounts/edit">Edit accounts</a>'}<button type="button" class="btn txt" data-refresh>${U.icon('refresh')}Refresh</button>`;
  const N = ctx.netWorth(), pts = ctx.nwPoints(N), B = balancesOf(ctx);
  if (N.latest == null) {
    const some = ctx.S.accounts.accounts.length || ((ctx.S.connections || {}).connections || []).length;
    el.innerHTML = U.empty('No balances yet', some ? 'Press Refresh to read them from your banks.' : 'Connect a bank and its accounts show here.') + (some ? '' : '<div class="su-acts ac-start"><a class="btn pri" href="#setup/connect">Connect a bank</a></div>') + statusLine(ctx);
    wire(el, ctx);
    if (ctx.arg === 'connections') openConnections(ctx);
    if (ctx.arg === 'edit') openAccounts(ctx);
    return;
  }
  const H = hero(ctx, N, pts), Hd = heads(ctx);
  el.innerHTML = `${H.html}
    <div class="grid ac-grid"><div class="col">${GROUPS.map(G => groupCard(ctx, G, N, B)).join('')}${closedFold(ctx, B)}</div>
      <div class="col">${connectionsCard(ctx)}${points(ctx)}${Hd.html}</div></div>
    ${statusLine(ctx)}`;
  drawHero(el.querySelector('.ac-chart'), ctx, N, H);
  wire(el, ctx);
  const cc = el.querySelector('.ac-conns');
  if (cc) wireConnections(cc, ctx, () => render(el, ctx));
  if (ctx.arg === 'readings') openReadings(ctx);
  if (ctx.arg === 'connections') openConnections(ctx);
  if (ctx.arg === 'edit') openAccounts(ctx);
}
function wire(el, ctx) {
  el.querySelectorAll('[data-ac-range]').forEach(b => b.addEventListener('click', () => { UIS.range = b.dataset.acRange; render(el, ctx); }));
  el.querySelectorAll('[data-ac-readings]').forEach(b => b.addEventListener('click', () => openReadings(ctx)));
  el.querySelectorAll('[data-ac-conns]').forEach(b => b.addEventListener('click', () => openConnections(ctx)));
}

const GLYPH = { cash: 'bank', card: 'card', loan: 'coins' };
function find(ctx, Q) {
  const B = balancesOf(ctx), due = window.Overview.statementsDue((ctx.S.lastImport || {}).statements, ctx.today), go = () => ctx.go('#accounts');
  const out = ctx.S.accounts.accounts.filter(a => a.active !== false && SR.named(Q, `${a.name} ${(a.bank || {}).institution || ''}`, B.valueOf(a))).map(a => {
    const v = B.valueOf(a), st = due.find(x => x.account === a.id || x.name === a.name);
    return { group: 'Accounts', rank: 0, text: a.name, sub: st ? `${U.money(st.left, 2)} statement due ${U.dateLabel(st.dueOn)}` : kindOf(a, B), amt: v == null ? '—' : U.money(v, 0), icon: { key: 'other', glyph: GLYPH[a.bucket] || 'chart' }, run: go };
  });
  const E = ctx.rewards();
  if (!E || !E.any) return out;
  for (const p of E.programs) if (SR.named(Q, `${p.name} points miles`, p.estimate)) out.push({ group: 'Accounts', rank: 0, text: p.name, sub: p.estimate == null ? 'No balance yet' : `about ${U.money(p.value, 0)} · est.`, amt: p.estimate == null ? '—' : `${n0(p.estimate)} ${p.unit === 'miles' ? 'mi' : 'pts'}`, icon: { key: 'other', glyph: 'star' }, run: go });
  for (const c of E.credits) if (SR.named(Q, `${c.name} ${c.airline || ''} credit`, c.remaining)) out.push({ group: 'Accounts', rank: 0, text: c.name, sub: c.expired ? 'Expired' : `Travel by ${U.dateYear(c.travelBy)}${c.airline ? ` · ${c.airline} only` : ''}`, amt: U.money(c.remaining, 2), icon: { key: 'other', glyph: 'plane' }, run: go });
  return out;
}

window.Pages.accounts = { title: 'Accounts', render, find };
})();
