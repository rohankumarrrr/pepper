(function () {
'use strict';
const U = window.UI, OV = window.Overview, B = window.Budget, SR = window.Search, { esc } = U;

let drawToday = null;
function today(ctx) {
  drawToday = null;
  const bs = ctx.summary(), A = bs && bs.A, T = A ? OV.todayView(A, ctx.today) : null;
  if (!T) return U.card({ title: 'Today', lit: true, cls: 'home-today' }, U.empty('No budget period covers today', 'Add one on the Budget page.') + '<p style="margin-top:12px"><a class="btn pri" href="#budget/new">New period</a></p>');
  const lines = A.lines.filter(l => l.active), known = A.measured, n = A.dayList.length;
  const actual = [], plan = A.dayList.map((_, k) => lines.reduce((s, l) => s + (l.plan[k] || 0), 0));
  for (let k = 0; k < known; k++) actual.push(lines.reduce((s, l) => s + (l.actual[k] || 0), 0));
  const budget = lines.reduce((s, l) => s + l.budget, 0), spent = actual[known - 1] || 0, planNow = plan[Math.max(0, known - 1)] || 0;
  const near = Math.abs(T.pace) <= 5;
  const tone = near ? ['On plan', 'good'] : T.pace > 0 ? [`${U.money(T.pace, 0)} ahead of pace`, 'warn'] : [`${U.money(-T.pace, 0)} under`, 'good'];
  const label = `Spending this period: ${U.money(spent, 0)} so far against a ${U.money(budget, 0)} plan`;
  drawToday = host => {
    const MP = window.MoneyKit;
    if (!MP || !host || n < 2) return;
    const done = actual.map((y, x) => ({ x, y })), planned = plan.map((y, x) => ({ x, y })), now = Math.max(0, known - 1), at = now / (n - 1);
    const xTicks = [{ x: 0, label: U.dateLabel(A.dayList[0]), anchor: 'start' }].concat(at > 0.14 && at < 0.7 ? [{ x: now, label: 'Today', hi: true }] : [], [{ x: n - 1, label: `${U.dateLabel(A.dayList[n - 1])} · plan ${U.money(budget, 0)}`, anchor: 'end' }]);
    const row = window.Kit.tipRow;
    MP.series(host, {
      h: MP.phone() ? 168 : 178, m: { l: 4, r: 6, t: 12, b: 24 }, x0: 0, x1: n - 1, y0: 0, y1: Math.max(1, ...plan, ...actual), yN: 3, yLabels: false, xTicks, label, future: now,
      lines: [{ pts: done, stroke: 'url(#home-rim)', width: 2.5 }, { pts: planned, stroke: 'var(--ink-3)', dash: '4 5', width: 1.5 }],
      under: () => '<defs><linearGradient id="home-rim" x1="0" x2="1"><stop offset="0" stop-color="#45CFFF"/><stop offset=".6" stop-color="#805CFF"/><stop offset="1" stop-color="#FF4FB8"/></linearGradient></defs>',
      over: f => (done.length ? `<circle class="home-now-halo" cx="${f.X(now).toFixed(1)}" cy="${f.Y(spent).toFixed(1)}" r="4.5"/>` : ''),
      hoverPts: planned, hoverStart: now,
      tip: k => `<div class="t">${U.dateYear(A.dayList[k])}</div>${k < known ? row('var(--acc-ink)', 'Spent', U.money(actual[k], 0)) : ''}${row('var(--ink-3)', k < known ? 'Plan by then' : 'Plan', U.money(plan[k], 0))}`,
    });
  };
  const left = T.leftToday;
  return `<section class="card lit home-today" aria-label="Today">
    <div class="today-top">
      <div class="today-hero">
        <p class="lbl">${left >= 0 ? 'Left to spend today' : 'Over today’s plan'}</p>
        <p class="figx">${U.fig(Math.abs(left))}</p>
        <p class="today-line">${U.badge(tone[0], tone[1])}<span class="sub">${esc(T.label)} · ${U.money(A.totals.left, 0)} left for ${T.daysLeft} day${T.daysLeft === 1 ? '' : 's'}</span></p>
      </div>
      <div class="today-spent">
        <p class="lbl">Spent so far</p>
        <p class="figm">${U.money(spent, 0)} <span class="sub of">of ${U.money(budget, 0)}</span></p>
        <p class="sub">plan had ${U.money(planNow, 0)} by today</p>
      </div>
    </div>
    <div class="chart home-chart" role="img" aria-label="${esc(label)}"></div>
  </section>`;
}

function outlook(ctx) {
  const bs = ctx.summary(), A = bs && bs.A, T = A ? OV.todayView(A, ctx.today) : null;
  if (!T || !(T.goal > 0)) return '';
  const ok = T.gap >= -0.5, coming = (A.incoming || []).filter(x => B.stillToCome(x) > 0), held = (A.reserves || []).filter(r => r.left > 0.004);
  const rows = coming.map(x => U.row({ name: 'On its way', sub: `${esc(x.label)}${x.date ? ` · ${U.dateLabel(x.date)}` : ''}`, amt: U.signed(B.stillToCome(x), 2), tone: 'good' }))
    .concat(held.map(r => U.row({ name: 'Set aside', sub: `${esc(r.label)}${r.date ? `, ${U.dateLabel(r.date)}` : ''}`, amt: U.money(r.left, 2) })))
    .concat(A.now.kept ? [U.row({ name: 'From your brokerage sale', sub: 'Kept out of what you have to spend', amt: U.money(A.now.kept, 2) })] : [])
    .concat(Math.abs(A.totals.spare || 0) >= 1 ? [U.row({ name: A.totals.spare > 0 ? 'Unassigned' : 'Short of the lines', sub: A.totals.spare > 0 ? 'Not in any category yet' : 'Re-plan to bring them in line', amt: U.money(Math.abs(A.totals.spare), 2), tone: A.totals.spare > 0 ? '' : 'bad' })] : []);
  return U.card({ title: `Cash on ${U.dateLabel(T.goalDate)}`, more: ['How it’s worked out', `#budget/${encodeURIComponent(A.period.id)}`] },
    `<p class="figl">${U.money(T.projectedEnd, 0)}</p>
    <div style="margin-top:16px">${U.meter(T.projectedEnd / T.goal, { tick: Math.min(1, T.goal / Math.max(T.goal, T.projectedEnd)), label: 'Cash against the goal' })}</div>
    <p class="sub" style="margin-top:10px"><span class="${ok ? 'good' : 'bad'}">${U.money(Math.abs(T.gap), 0)} ${ok ? 'above' : 'short of'}</span> the ${U.money(T.goal, 0)} goal</p>
    ${rows.length ? `<div style="margin-top:18px">${rows.join('')}</div>` : ''}`);
}

function toFile(ctx) {
  const R = ctx.docs['imports/review'] || {}, done = (ctx.docs['budgets/txn-overrides'] || {}).overrides || {};
  const ask = (R.ask || []).filter(r => !done[r.id]), lines = Object.fromEntries((R.lines || []).map(l => [l[0], l[1]]));
  if (!ask.length) return '';
  const label = k => lines[k] || (/^events\//.test(k || '') ? k.slice(7) : k);
  const rowOf = r => U.row({ lead: U.circ(r.suggest), name: esc(r.name), sub: r.suggest ? U.pill(r.suggest, label(r.suggest), true) : 'New to Pepper', amt: U.money(r.amount, 2), attrs: `data-file="${esc(r.id)}"`,
    tail: r.suggest ? `<button type="button" class="chk" data-keep="${esc(r.id)}" aria-label="Keep ${esc(r.name)} in ${esc(label(r.suggest))}">${U.icon('check')}</button>` : `<a class="btn sm" href="#transactions/${encodeURIComponent(r.id)}">File</a>` });
  return U.card({ title: 'To file', count: U.count(ask.length, true), more: ['Transactions', '#transactions'] },
    `<p class="sub card-lead">Tick to keep Pepper’s guess.</p>${ask.slice(0, 4).map(rowOf).join('')}${ask.length > 4 ? `<a class="row" href="#transactions"><span class="grow sub">${ask.length - 4} more to file</span><span class="chev">${U.icon('chev')}</span></a>` : ''}`);
}

const TONE = { urgent: ['bad', 'alert'], warn: ['warn', 'alert'], notice: ['info', 'info'] };
const HOME_OF = { cards: '#bills', cash: '#cashflow', data: '#accounts', planned: '#plans', tax: '#taxes', deadline: '#accounts' };
function waiting(ctx) {
  const list = ctx.alerts().filter(a => a.group !== 'data' || a.level !== 'notice'), W = ctx.writes() || {}, pend = W.pending || [];
  const rows = pend.map(p => U.row({ href: '#activity', lead: `<span class="circ" style="--h:var(--acc-ink)">${U.icon('agent')}</span>`, name: esc(p.title), sub: `${esc(p.app || p.by || 'An agent')} proposed this` }))
    .concat(list.map(a => {
      const go = (a.actions || []).find(x => x.act.startsWith('go:')), t = TONE[a.level] || TONE.notice, href = go ? '#' + go.act.slice(3) : HOME_OF[a.group] || '#home';
      const lead = `<span class="circ" style="--h:var(--${t[0] === 'bad' ? 'bad' : t[0]})">${U.icon(t[1])}</span>`, acts = (a.actions || []).filter(x => !x.act.startsWith('go:'));
      if (!acts.length) return U.row({ href, lead, name: esc(a.title), sub: esc(a.detail) });
      return U.row({ lead, name: `<a href="${href}">${esc(a.title)}</a>`, sub: esc(a.detail), cls: 'home-alert',
        tail: `<span class="home-acts">${acts.map(x => `<button type="button" class="btn sm out" data-alert-act="${esc(x.act)}" data-alert-id="${esc(a.id)}">${esc(x.label)}</button>`).join('')}</span>` });
    }));
  if (!rows.length) return U.card({ title: 'Waiting on you' }, U.empty('Nothing needs you', 'Pepper says here when something does.'));
  const more = rows.length > 5 ? `<details class="more-rows"><summary class="row"><span class="grow sub">${rows.length - 5} more waiting</span><span class="chev">${U.icon('chev')}</span></summary>${rows.slice(5).join('')}</details>` : '';
  return U.card({ title: 'Waiting on you', count: U.count(rows.length) }, rows.slice(0, 5).join('') + more);
}

function find(ctx, Q) {
  const all = ctx.alerts().filter(a => a.group !== 'data' || a.level !== 'notice'), idle = !Q.text, item = { group: 'Waiting on you', rank: -1 };
  const hits = idle ? all : all.filter(a => SR.named(Q, `${a.title} ${a.detail} ${(a.actions || []).map(x => x.label).join(' ')}`));
  const asks = idle ? ((ctx.writes() || {}).pending || []).map(p => Object.assign({ text: p.title, sub: `${p.app || p.by || 'An agent'} proposed this`, icon: { key: 'other', glyph: 'agent' }, run: () => ctx.go('#activity') }, item)) : [];
  return asks.concat(hits.flatMap(a => {
    const go = (a.actions || []).find(x => x.act.startsWith('go:')), href = go ? '#' + go.act.slice(3) : HOME_OF[a.group] || '#home', glyph = (TONE[a.level] || TONE.notice)[1];
    const steps = idle ? [] : (a.actions || []).filter(x => !x.act.startsWith('go:')).map(x => Object.assign({ text: `${x.label}: ${a.title}`, icon: { key: 'other', glyph: 'check' }, run: () => ctx.alertAction(x.act, a.id) }, item));
    return [Object.assign({ text: a.title, sub: a.detail, icon: { key: 'other', glyph }, run: () => ctx.go(href) }, item)].concat(steps);
  })).slice(0, idle ? 5 : 8);
}

const COMING_UP = ['bill', 'card', 'event', 'in', 'book', 'remind'];
const onItsDayToo = x => x.kind === 'remind';
function comingUp(ctx) {
  const from = OV.weekStart(ctx.today), until = U.addDays(ctx.today, 21), items = [];
  for (let w = 0; w < 4; w++) {
    const V = ctx.weekView(U.addDays(from, 7 * w));
    for (const d of V.days || []) if (d.date >= ctx.today && d.date <= until) for (const x of d.items || []) if (COMING_UP.includes(x.kind) && (d.date > ctx.today || onItsDayToo(x))) items.push({ date: d.date, x });
  }
  const seen = new Set(), rows = items.filter(({ date, x }) => { const k = date + (x.name || x.label) + (x.amount || 0); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 7)
    .map(({ date, x }) => {
      const amt = +(x.amount || 0), label = String(x.label || x.name || ''), name = x.kind === 'card' ? label.replace(/ statement$/, '') : label;
      return `<div class="row"><span class="sub num when-col">${U.dowLabel(date)}</span><span class="grow name-col"><span class="name">${esc(name)}</span>${x.kind === 'card' ? U.badge('statement') : x.kind === 'book' ? U.badge('to book', 'v') : x.kind === 'remind' ? U.badge('reminder', 'info') : ''}</span>${x.kind === 'book' || x.kind === 'remind' ? '' : `<span class="amt${amt < 0 ? ' good' : ''}">${amt < 0 ? U.signed(-amt, 2) : U.money(amt, 2)}</span>`}</div>`;
    });
  return U.card({ title: 'Coming up', meta: 'next 3 weeks', more: ['Bills', '#bills'] }, rows.length ? rows.join('') : U.empty('Nothing due', 'No bills or statements in the next three weeks.'));
}

function whereItWent(ctx) {
  const bs = ctx.summary(), A = bs && bs.A;
  if (!A || A.opening.projected) return '';
  const total = A.totals.spent, lines = A.lines.filter(l => l.spent >= 0.5).sort((a, b) => b.spent - a.spent);
  if (!lines.length || !(total > 0)) return '';
  const href = `#budget/${encodeURIComponent(A.period.id)}`, top = lines.slice(0, 5), rest = lines.slice(5);
  const bar = `<div class="home-split" role="img" aria-label="${esc(top.map(l => `${l.label} ${Math.round(l.spent / total * 100)} percent`).join(', '))}">${lines.map(l => `<i style="flex:${l.spent.toFixed(2)} 1 0;background:${U.hue(l.key)}"></i>`).join('')}</div>`;
  const rows = top.map(l => U.row({ href, lead: U.circ(l.key), name: esc(l.label), sub: `${Math.round(l.spent / total * 100)}% · ${l.left >= -0.5 ? `${U.money(l.left, 0)} left` : `<span class="bad">${U.money(-l.left, 0)} over</span>`}`, amt: U.money(l.spent, 0) }));
  const more = rest.length ? `<a class="row" href="${href}"><span class="grow sub">${rest.length} more line${rest.length === 1 ? '' : 's'} · ${U.money(rest.reduce((a, l) => a + l.spent, 0), 0)}</span><span class="chev">${U.icon('chev')}</span></a>` : '';
  return U.card({ title: 'Where it’s gone', meta: U.span(A.period.start, A.period.end), more: ['Budget', href], cls: 'home-where' }, bar + rows.join('') + more);
}

function plans(ctx) {
  const live = (ctx.S.expenses || []).filter(x => !x.archived).slice(0, 3);
  if (!live.length) return U.card({ title: 'Plans', more: ['All plans', '#plans'] }, U.empty('No plans yet', 'Trips, projects and envelopes live on Plans.'));
  const KIND = { trip: 'plane', project: 'hammer', envelope: 'envelope' };
  const rowOf = x => {
    const env = x.kind === 'envelope' && x.cap ? B.planSpending(x, ctx.S) : null, firm = +x.firm || 0, expected = +x.expected || 0;
    const right = env ? `${U.meter(env.spent / x.cap)}<div class="sub num r">${U.money(Math.abs(env.left))} ${env.left < 0 ? 'over' : 'left of'} ${U.money(x.cap, 0)}</div>`
      : expected ? `${U.meter(firm / expected)}<div class="sub num r">${U.money(firm, 0)} of ${U.money(expected, 0)} firm</div>` : '';
    const next = (x.next || [])[0];
    return U.row({ href: `#plans/${encodeURIComponent(x.id)}`, lead: U.circ(x.kind, KIND[x.kind], true), name: esc(x.name), sub: `${x.kind === 'envelope' ? 'Envelope' : x.kind === 'project' ? 'Project' : 'Trip'}${x.start ? ` · ${U.span(x.start, x.end)}` : ''}${next ? ` · next: ${esc(next.name)}` : ''}`, tail: right ? `<div class="plan-meter">${right}</div>` : '' });
  };
  return U.card({ title: 'Plans', more: ['All plans', '#plans'] }, live.map(rowOf).join(''));
}

function freedom(ctx) {
  const S = ctx.S, F = OV.monthsOfFreedom({ today: ctx.today, history: S.history, actuals: S.actuals, accounts: S.accounts.accounts, balances: S.balances, lastImport: S.lastImport });
  if (!F) return '';
  const months = F.counted.map(m => ({ m })).concat(F.leftOut.map(m => ({ m, out: m.spent == null ? 'Left out: no data' : 'Left out: the data is incomplete' }))).sort((a, b) => (a.m.month < b.m.month ? -1 : 1));
  return `<details class="home-free"><summary class="row"><div class="grow"><div class="name">Months of freedom</div><div class="sub">At ${U.money(F.monthly, 0)} a month</div></div><div class="figm">${F.months.toFixed(1)}</div></summary>
    ${U.row({ name: 'Cash after cards', sub: 'Pending charges counted', amt: U.money(F.cash, 2) })}
    ${U.row({ name: 'Brokerage', sub: 'Sells within days', amt: U.money(F.taxable, 2) })}
    ${months.map(({ m, out }) => U.row({ name: `Spent in ${U.monthName(`${m.month}-01`)}`, sub: out, amt: m.spent == null ? '—' : U.money(m.spent, 2), tone: out ? 'dim' : '' })).join('')}</details>`;
}

function netWorth(ctx) {
  const N = ctx.netWorth(), pts = ctx.nwPoints(N).filter(p => p.date >= U.addDays(ctx.today, -30));
  if (!N || !pts.length) return '';
  const first = pts[0], change = N.latest - +first.net_worth;
  const L = U.line(pts.map((p, x) => ({ x, y: +p.net_worth })), { w: 520, h: 110 });
  const area = `${L.path(pts.map((p, x) => ({ x, y: +p.net_worth })))}L${L.X(pts.length - 1)},${L.H}L${L.X(0)},${L.H}Z`;
  const svg = `<defs><linearGradient id="home-nw" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#805CFF" stop-opacity=".35"/><stop offset="1" stop-color="#805CFF" stop-opacity="0"/></linearGradient></defs>
    <path d="${area}" fill="url(#home-nw)"/><path d="${L.path(pts.map((p, x) => ({ x, y: +p.net_worth })))}" fill="none" stroke="#B9A6FF" stroke-width="2" vector-effect="non-scaling-stroke"/>`;
  return U.card({ title: 'Net worth', more: ['Accounts', '#accounts'] },
    `<p class="figl">${U.money(N.latest, 0)} <span class="sub of"><span class="${change < 0 ? 'bad' : 'good'}">${U.signed(change, 0)}</span> since ${U.dateLabel(first.date)}</span></p>${N.note ? `<p class="sub">${esc(N.note)}</p>` : ''}
    ${U.chart(L.W, L.H, svg, 'Net worth over the last month')}
    <div class="nw-split">${[['Cash', N.cash], ['Invested', N.invested], [N.owedLabel, N.owed]].map(([k, v]) => `<div><div class="lbl">${k}</div><div class="amt l">${U.money(v, 0)}</div></div>`).join('')}</div>${freedom(ctx)}`);
}

function render(el, ctx) {
  ctx.setSub ? ctx.setSub(U.longDate(ctx.today)) : null;
  const pair = [today(ctx), outlook(ctx)].filter(Boolean), mid = [toFile(ctx), waiting(ctx), comingUp(ctx)].filter(Boolean), low = [plans(ctx), netWorth(ctx)].filter(Boolean), where = whereItWent(ctx);
  if (where) (mid.length < 3 ? mid : low).push(where);
  const cols = list => (list.length >= 3 ? 'g3 home-row3' : list.length === 2 ? 'g2e' : '');
  el.innerHTML = `${window.Setup.homeCard(ctx)}<div class="grid ${pair.length > 1 ? 'g2' : ''}">${pair.join('')}</div>
    <div class="grid ${cols(mid)}">${mid.join('')}</div>
    <div class="grid ${cols(low)}">${low.join('')}</div>`;
  window.Setup.wireHome(el, ctx);
  if (drawToday) drawToday(el.querySelector('.home-chart'));
  el.querySelectorAll('[data-alert-act]').forEach(b => b.addEventListener('click', () => { b.disabled = true; ctx.alertAction(b.dataset.alertAct, b.dataset.alertId); }));
  el.querySelectorAll('[data-keep]').forEach(b => b.addEventListener('click', async () => {
    const R = ctx.docs['imports/review'] || {}, r = (R.ask || []).find(x => x.id === b.dataset.keep);
    if (!r || !window.ReviewCard) return;
    b.setAttribute('aria-pressed', 'true'); b.disabled = true;
    try { await window.ReviewCard.save(r, r.suggest); b.closest('.row').remove(); } catch (e) { b.disabled = false; b.removeAttribute('aria-pressed'); ctx.setStatus('error', e.message); }
  }));
}

window.Pages.home = { title: 'Home', render, find };
})();
