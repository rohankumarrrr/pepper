(function () {
'use strict';
const U = window.UI, { esc } = U;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const r1 = v => Math.round(v * 10) / 10;
const phone = () => !!(window.matchMedia && window.matchMedia('(max-width: 900px)').matches);

const kFmt = ticks => {
  const step = ticks.length > 1 ? Math.abs(ticks[1] - ticks[0]) : 1000, digits = step % 1000 === 0 ? 0 : step % 100 === 0 ? 1 : 2;
  const k = v => { const t = (Math.abs(v) / 1000).toFixed(digits); return step >= 1000 ? t.replace(/\.0+$/, '') : t; };
  return v => (Math.abs(v) < 0.5 ? '$0' : step < 1000 && Math.abs(v) < 1000 ? U.money(v, 0) : `${v < 0 ? U.MINUS : ''}$${k(v)}k`);
};
const monthLabel = (iso, full) => { const m = +iso.slice(5, 7); return m === 1 && full ? `Jan ${iso.slice(0, 4)}` : MON[m - 1]; };
const ymOf = iso => iso.slice(0, 7);

function frame(host, o) {
  const W = Math.max(o.minW || 280, Math.round((host && host.clientWidth) || o.w || 720)), H = o.h, m = o.m;
  const all = window.Kit.niceTicks(o.y0, o.y1, o.yN || 4), pad = (o.y1 - o.y0) * 0.06;
  const ticks = o.tight ? all.filter(t => t >= o.y0 - pad && t <= o.y1 + pad) : all;
  const y0 = o.tight ? Math.min(o.y0 - pad, ticks[0]) : ticks[0], y1 = o.tight ? Math.max(o.y1 + pad, ticks[ticks.length - 1]) : ticks[ticks.length - 1];
  const X = x => m.l + ((x - o.x0) / ((o.x1 - o.x0) || 1)) * (W - m.l - m.r), Y = v => H - m.b - ((v - y0) / ((y1 - y0) || 1)) * (H - m.t - m.b);
  const fmt = kFmt(ticks);
  const yAxis = (right, zero) => ticks.map(t => `<line class="mp-grid" x1="${m.l}" x2="${W - m.r}" y1="${r1(Y(t))}" y2="${r1(Y(t))}"/>`).join('')
    + (o.yLabels === false ? [] : ticks).map(t => `<text class="mp-ax${zero && t === 0 ? ' hi' : ''}" x="${right ? W - 2 : m.l - 8}" y="${r1(Y(t) + (right ? -4 : 4))}" text-anchor="end">${fmt(t)}</text>`).join('');
  return { W, H, m, X, Y, ticks, y0, y1, fmt, yAxis };
}
const path = (pts, X, Y) => pts.map((p, k) => `${k ? 'L' : 'M'}${r1(X(p.x))} ${r1(Y(p.y))}`).join('');

function hover(host, o) {
  const svg = host.querySelector('svg');
  if (!svg || !o.n) return;
  const guide = svg.querySelector('.mp-guide'), dot = svg.querySelector('.mp-dot'), hit = svg.querySelector('.mp-hit');
  const show = (k, p) => {
    const x = o.x(k), y = o.y ? o.y(k) : null;
    if (guide) { guide.setAttribute('x1', r1(x)); guide.setAttribute('x2', r1(x)); guide.setAttribute('visibility', 'visible'); }
    if (dot && y != null) { dot.setAttribute('cx', r1(x)); dot.setAttribute('cy', r1(y)); dot.setAttribute('visibility', 'visible'); }
    if (o.mark) o.mark(k);
    window.Kit.placeTip(p, o.tip(k));
  };
  const hide = () => { if (guide) guide.setAttribute('visibility', 'hidden'); if (dot) dot.setAttribute('visibility', 'hidden'); if (o.mark) o.mark(null); window.Kit.hideTip(); };
  const at = ev => {
    const r = svg.getBoundingClientRect(), px = (ev.clientX - r.left) * (o.W / (r.width || o.W));
    let best = 0;
    for (let k = 1; k < o.n; k++) if (Math.abs(o.x(k) - px) < Math.abs(o.x(best) - px)) best = k;
    return best;
  };
  if (hit) { hit.addEventListener('pointermove', ev => show(at(ev), ev)); hit.addEventListener('pointerdown', ev => show(at(ev), ev)); }
  svg.addEventListener('pointerleave', hide);
  window.Kit.scrub(svg, { n: o.n, start: o.start, show, hide, at: k => ({ x: o.x(k), y: o.y ? o.y(k) : o.H / 2 }) });
}
const tipRow = (color, label, value) => window.Kit.tipRow(color, label, value);
const guideMarks = (m, H) => `<line class="mp-guide" x1="0" x2="0" y1="${m.t}" y2="${H - m.b}" visibility="hidden"/><circle class="mp-dot" r="4" cx="0" cy="0" visibility="hidden"/>`;
const hitRect = (m, W, H) => `<rect class="mp-hit" x="${m.l}" y="${m.t}" width="${Math.max(0, W - m.l - m.r)}" height="${Math.max(0, H - m.t - m.b)}" fill="transparent"/>`;

function series(host, o) {
  const f = frame(host, o), { W, H, m, X, Y } = f, uid = 'mp' + Math.random().toString(36).slice(2, 7);
  const xTicks = (o.xTicks || []).map(t => `<text class="mp-ax${t.hi ? ' hi' : ''}" x="${r1(X(t.x))}" y="${H - 6}" text-anchor="${t.anchor || 'middle'}">${esc(t.label)}</text>`).join('');
  const lines = o.lines.filter(s => s.pts.length > 1).map(s => {
    const d = path(s.pts, X, Y), last = s.pts[s.pts.length - 1], first = s.pts[0];
    const under = `${d}L${r1(X(last.x))} ${H - m.b}L${r1(X(first.x))} ${H - m.b}Z`;
    const area = (s.fill ? `<path d="${under}" fill="url(#${uid}-${s.fill})"/>` : '') + (s.hatch ? `<path d="${under}" fill="url(#${uid}-hatch)"/>` : '');
    return area + `<path d="${d}" fill="none" stroke="${s.stroke}" stroke-width="${s.width || 2}"${s.dash ? ` stroke-dasharray="${s.dash}"` : ''} stroke-linejoin="round" stroke-linecap="round"/>`;
  }).join('');
  const future = o.future != null && o.future < o.x1 ? `<rect class="mp-future" x="${r1(X(o.future))}" y="${m.t}" width="${r1(Math.max(0, W - m.r - X(o.future)))}" height="${H - m.t - m.b}" fill="url(#${uid}-hatch)"/><line class="mp-today" x1="${r1(X(o.future))}" x2="${r1(X(o.future))}" y1="${m.t}" y2="${H - m.b}"/>` : '';
  const defs = `<defs><pattern id="${uid}-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" class="mp-hatch"/></pattern>${o.lines.filter(s => s.fill).map(s => `<linearGradient id="${uid}-${s.fill}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:${s.stroke};stop-opacity:.24"/><stop offset="1" style="stop-color:${s.stroke};stop-opacity:0"/></linearGradient>`).join('')}</defs>`;
  const end = o.lines[0].pts[o.lines[0].pts.length - 1];
  host.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.label)}">${defs}${f.yAxis(o.yRight)}${future}${o.under ? o.under(f) : ''}${lines}${o.over ? o.over(f) : ''}
    ${end && o.endDot !== false ? `<circle cx="${r1(X(end.x))}" cy="${r1(Y(end.y))}" r="9" class="mp-halo"/><circle cx="${r1(X(end.x))}" cy="${r1(Y(end.y))}" r="4.5" fill="var(--ink-hi)"/>` : ''}
    ${xTicks}${guideMarks(m, H)}${hitRect(m, W, H)}</svg>`;
  const P = o.hoverPts || o.lines[0].pts;
  if (o.tip) hover(host, { n: P.length, W, H, x: k => X(P[k].x), y: k => Y(P[k].y), tip: k => o.tip(k), start: o.hoverStart != null ? o.hoverStart : P.length - 1 });
  return f;
}

function bars(host, o) {
  const top = Math.max(1, ...o.months.map(mo => Math.max(0, ...mo.groups.map(g => g.reduce((a, s) => a + Math.max(0, s.v), 0)))));
  const f = frame(host, Object.assign({ x0: 0, x1: 1, y0: 0, y1: top, yN: 3 }, o)), { W, H, m, Y } = f, n = o.months.length, uid = 'mb' + Math.random().toString(36).slice(2, 7);
  const band = (W - m.l - m.r) / n, gw = o.months[0] ? o.months[0].groups.length : 1, bw = Math.max(3, Math.min(12, (band * 0.7 - (gw - 1) * 2) / gw));
  let s = '';
  o.months.forEach((mo, k) => {
    const cx = m.l + band * (k + 0.5), x0 = cx - (gw * bw + (gw - 1) * 2) / 2;
    s += `<g class="mp-m" data-k="${k}">`;
    mo.groups.forEach((g, gi) => {
      let base = 0;
      const x = x0 + gi * (bw + 2), segs = g.filter(p => p.v >= 0.5);
      segs.forEach((p, si) => {
        const y0 = Y(base) - (si ? 2 : 0), y1 = Y(base + p.v), h = y0 - y1;
        base += p.v;
        if (h < 0.6) return;
        const r = si === segs.length - 1 ? Math.min(2, h / 2, bw / 2) : 0;
        const shape = `M${r1(x)} ${r1(y0)}V${r1(y1 + r)}${r ? `Q${r1(x)} ${r1(y1)} ${r1(x + r)} ${r1(y1)}` : ''}H${r1(x + bw - r)}${r ? `Q${r1(x + bw)} ${r1(y1)} ${r1(x + bw)} ${r1(y1 + r)}` : ''}V${r1(y0)}Z`;
        const ck = p.key ? ` data-ck="${esc(p.key)}"` : '';
        s += `<path d="${shape}" fill="${p.color}"${p.pale ? ' fill-opacity=".45"' : ''}${ck}/>`;
        if (p.pale) s += `<path d="${shape}" fill="url(#${uid}-hatch)" class="mp-pale"${ck}/>`;
      });
      if (!segs.length && o.stub) s += `<rect x="${r1(x)}" y="${r1(Y(0) - 1.5)}" width="${r1(bw)}" height="1.5" fill="${g.stub || 'var(--ink-4)'}"/>`;
    });
    s += `</g><text class="mp-ax${mo.hi ? ' hi' : ''}" x="${r1(cx)}" y="${H - 4}" text-anchor="middle">${esc(mo.label)}</text>`;
  });
  host.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.label)}"><defs><pattern id="${uid}-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" class="mp-hatch"/></pattern></defs>${f.yAxis(false)}<line class="mp-base" x1="${m.l}" x2="${W - m.r}" y1="${r1(Y(0))}" y2="${r1(Y(0))}"/>${s}${hitRect(m, W, H)}</svg>`;
  const groups = [...host.querySelectorAll('.mp-m')];
  if (o.tip) hover(host, { n, W, H, x: k => m.l + band * (k + 0.5), tip: o.tip, start: o.start, mark: k => groups.forEach(g => g.classList.toggle('dim', k != null && +g.dataset.k !== k)) });
  return f;
}

function stack(host, o) {
  const n = o.n, known = Math.max(0, Math.min(o.known == null ? n : o.known, n)), tops = [], base = new Array(n).fill(0);
  for (const L of o.layers) { const t = base.map((b, k) => (k < known ? b + Math.max(0, L.vals[k] || 0) : null)); tops.push(t); t.forEach((v, k) => { if (v != null) base[k] = v; }); }
  const total = base.slice(0, known), plan = o.plan || [];
  const f = frame(host, Object.assign({ x0: 0, x1: n - 1, y0: 0, y1: Math.max(1, ...plan, ...total), yN: 3 }, o)), { W, H, m, X, Y } = f, uid = 'ms' + Math.random().toString(36).slice(2, 7);
  const xTicks = (o.xTicks || []).map(t => `<text class="mp-ax${t.hi ? ' hi' : ''}" x="${r1(X(t.x))}" y="${H - 6}" text-anchor="${t.anchor || 'middle'}">${esc(t.label)}</text>`).join('');
  const bands = known < 2 ? '' : o.layers.map((L, i) => {
    const up = [], dn = [];
    for (let k = 0; k < known; k++) { up.push(`${r1(X(k))} ${r1(Y(tops[i][k]))}`); dn.push(`${r1(X(k))} ${r1(Y(i ? tops[i - 1][k] : 0))}`); }
    return `<g class="mp-band" data-ck="${esc(L.key)}"><path d="M${up.join('L')}L${dn.reverse().join('L')}Z" fill="${L.color}" fill-opacity=".5"/><path d="M${up.join('L')}" fill="none" stroke="${L.color}" stroke-width="1.25" stroke-linejoin="round"/></g>`;
  }).join('');
  const future = o.future != null && o.future < n - 1 ? `<rect class="mp-future" x="${r1(X(o.future))}" y="${m.t}" width="${r1(Math.max(0, W - m.r - X(o.future)))}" height="${H - m.t - m.b}" fill="url(#${uid}-hatch)"/><line class="mp-today" x1="${r1(X(o.future))}" x2="${r1(X(o.future))}" y1="${m.t}" y2="${H - m.b}"/>` : '';
  const planPath = plan.length > 1 ? `<path class="mp-plan" d="${path(plan.map((y, x) => ({ x, y })), X, Y)}" fill="none" stroke-dasharray="4 5"/>` : '';
  const end = known && o.layers.length ? `<circle cx="${r1(X(known - 1))}" cy="${r1(Y(total[known - 1]))}" r="9" class="mp-halo"/><circle cx="${r1(X(known - 1))}" cy="${r1(Y(total[known - 1]))}" r="4.5" fill="var(--ink-hi)"/>` : '';
  host.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.label)}"><defs><pattern id="${uid}-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" class="mp-hatch"/></pattern></defs>${f.yAxis(false)}${future}${bands}${planPath}${end}${xTicks}${guideMarks(m, H)}${hitRect(m, W, H)}</svg>`;
  const yAt = k => Y(k < known ? total[k] : plan[k] != null ? plan[k] : 0);
  if (o.tip) hover(host, { n, W, H, x: k => X(k), y: yAt, tip: k => o.tip(k, k < known ? tops.map((t, i) => t[k] - (i ? tops[i - 1][k] : 0)) : null), start: o.start != null ? o.start : Math.max(0, known - 1) });
  return Object.assign(f, { total });
}

function chips(items, o) {
  if (!items.length) return '';
  const all = items.length > 1 ? `<button type="button" class="chip" data-chip-all aria-pressed="${items.every(i => i.on)}">All</button>` : '';
  return `<div class="chips hscroll" role="group" aria-label="${esc(o.label)}"${o.id ? ` data-hscroll="${esc(o.id)}"` : ''}>${all}${items.map(i => `<button type="button" class="chip" data-chip="${esc(i.key)}" aria-pressed="${!!i.on}" style="--k:${i.color}"><i></i><span>${esc(i.label)}</span>${i.value ? `<b>${i.value}</b>` : ''}</button>`).join('')}</div>`;
}
function wireChips(box, o) {
  if (!box) return;
  const fade = k => { const svg = o.host && o.host.querySelector('svg'); if (svg) svg.querySelectorAll('[data-ck]').forEach(g => g.classList.toggle('faded', k != null && g.dataset.ck !== k)); };
  const sync = () => {
    box.querySelectorAll('[data-chip]').forEach(b => b.setAttribute('aria-pressed', String(!o.hidden.has(b.dataset.chip))));
    const all = box.querySelector('[data-chip-all]');
    if (all) all.setAttribute('aria-pressed', String(o.keys.every(k => !o.hidden.has(k))));
    o.change();
  };
  box.querySelectorAll('[data-chip]').forEach(b => {
    const k = b.dataset.chip;
    b.addEventListener('click', () => { if (o.hidden.has(k)) o.hidden.delete(k); else o.hidden.add(k); sync(); });
    for (const [on, ev] of [[true, 'pointerenter'], [false, 'pointerleave'], [true, 'focus'], [false, 'blur']]) b.addEventListener(ev, () => fade(on && !o.hidden.has(k) ? k : null));
  });
  const all = box.querySelector('[data-chip-all]');
  if (all) all.addEventListener('click', () => { if (o.keys.every(k => !o.hidden.has(k))) o.keys.forEach(k => o.hidden.add(k)); else o.hidden.clear(); sync(); });
}
const keptSet = (key, fallback) => {
  try { const v = localStorage.getItem(key); return new Set(v ? JSON.parse(v) : fallback || []); } catch (e) { return new Set(fallback || []); }
};
const keepSet = (key, set) => { try { if (set.size) localStorage.setItem(key, JSON.stringify([...set])); else localStorage.removeItem(key); } catch (e) { return; } };

const sheetState = { open: false, wired: false };
function sheet(ctx, title, summary, html) {
  const body = ctx.panel.show(title, summary, html), close = () => setTimeout(() => { if (sheetState.open && !ctx.panel.drawer) { sheetState.open = false; ctx.panel.hide(); } }, 0);
  ctx.panel.set(true);
  sheetState.open = true;
  if (!sheetState.wired) {
    sheetState.wired = true;
    document.addEventListener('click', e => { if (e.target.closest('#hub-insp-close, #hub-insp-scrim')) close(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
  }
  return body;
}

window.MoneyKit = { frame, series, bars, stack, chips, wireChips, keptSet, keepSet, hover, kFmt, monthLabel, path, phone, sheet };

const UIS = { range: '9m', year: null, show: 'both', hidden: { out: new Set(), in: new Set() } };
const SHOW = [['both', 'In and out'], ['out', 'Spending'], ['in', 'Income']];
const compact = v => (Math.abs(v) >= 1000 ? `${v < 0 ? U.MINUS : ''}$${(Math.abs(v) / 1000).toFixed(Math.abs(v) >= 10000 ? 0 : 1)}k` : U.money(v, 0));
const RANGES = [['3m', '3 months', 91], ['9m', '9 months', 274], ['2y', '2 years', 730]];
const KIND = { trip: ['Trip', 'plane'], project: ['Project', 'hammer'], envelope: ['Envelope', 'envelope'] };
const INCOME_LOOK = { pay: ['gym', 'bank'], signOn: ['nightlife', 'star'], bonus: ['wellness', 'star'], stock: ['rent', 'chart'], interest: ['events', 'coins'], refund: ['restaurants', 'tag'], other: ['other', 'arrow'] };
const cardShort = name => `${String(name || 'Card').split(' ')[0]} statement`;

function flowOf(ctx) {
  const S = ctx.S, d = (S.decisions || []).find(x => !ctx.PS.isArchived(x) && S.models[x.id] && S.models[x.id].flow) || null;
  const m = ctx.flowModel(d ? d.id : null);
  if (!m || !m.C) return null;
  const C = m.C, chosen = d && d.decided && C.paths[d.decided] && !C.paths[d.decided].blocked ? C.paths[d.decided] : null;
  const R = chosen && chosen.R.after ? chosen.R.after : C.none;
  return { d, C, R, chosen, T: ctx.PS.netWorthTimeline(S) };
}

function history(ctx, from, to) {
  const cash = new Set(((ctx.S.accounts || {}).accounts || []).filter(a => a.active !== false && a.bucket === 'cash').map(a => a.id));
  const rows = (ctx.S.balances || []).filter(r => cash.has(r.account) && r.date <= to).sort((a, b) => (a.date < b.date ? -1 : 1));
  if (!rows.length || rows[0].date > from) return [];
  const out = [], last = {};
  let k = 0;
  for (let d = from; d < to; d = U.addDays(d, 1)) {
    while (k < rows.length && rows[k].date <= d) { last[rows[k].account] = +rows[k].balance; k++; }
    out.push({ date: d, bank: Math.round(Object.values(last).reduce((a, v) => a + v, 0) * 100) / 100, past: true });
  }
  return out;
}

function shape(ctx, F) {
  const R = F.R, days = R.days, today = ctx.today, runDays = days.length;
  const ranges = RANGES.filter((r, k) => !k || RANGES[k - 1][2] < runDays);
  if (!ranges.some(r => r[0] === UIS.range)) UIS.range = ranges[ranges.length - 1][0];
  const span = ranges.find(r => r[0] === UIS.range)[2], end = days[Math.min(runDays, span) - 1].date;
  const start = `${ymOf(today)}-01`, past = history(ctx, start, today);
  const pts = past.concat(days.filter(d => d.date <= end));
  const base = F.T.branches.find(b => b.base) || null;
  const plans = (ctx.S.expenses || []).filter(x => !x.archived && x.start && (x.end || x.start) >= today && x.start <= end);
  const known = R.statements.filter(s => s.known && s.dueOn >= today && s.dueOn <= end), sum = R.sum, need = sum.need, cause = need && need.cause && need.cause.statement;
  return { R, pts, start: pts[0].date, end, today, ranges, base, plans, known, sum, need, cause, past };
}

function aheadChart(host, V, narrow) {
  const x = d => U.days(V.start, d), n = U.days(V.start, V.end);
  const lo = Math.min(0, ...V.pts.map(p => p.bank)), hi = Math.max(1, ...V.pts.map(p => p.bank));
  const m = narrow ? { l: 16, r: 44, t: 18, b: 22 } : { l: 56, r: 12, t: 28, b: 30 };
  const f = frame(host, { h: narrow ? 226 : 336, m, x0: 0, x1: n, y0: lo, y1: hi, yN: narrow ? 3 : 5, minW: 300, tight: true }), { W, H, X, Y } = f, y0 = Y(0);
  const pastPts = V.pts.filter(p => p.past).concat(V.pts.find(p => !p.past) || []).map(p => ({ x: x(p.date), y: p.bank }));
  const ahead = V.pts.filter(p => !p.past).map(p => ({ x: x(p.date), y: p.bank }));
  const uid = 'cf' + Math.random().toString(36).slice(2, 7), tx = X(x(V.today));
  const d = path(ahead, X, Y), area = ahead.length ? `${d}L${r1(X(ahead[ahead.length - 1].x))} ${r1(y0)}L${r1(X(ahead[0].x))} ${r1(y0)}Z` : '';
  const months = [];
  for (let ym = ymOf(V.start); `${ym}-01` <= V.end; ym = ymOf(U.addDays(`${ym}-28`, 7))) months.push(`${ym}-01`);
  const vgrid = months.filter(dd => dd >= V.start).map(dd => `<line class="mp-grid" x1="${r1(X(x(dd)))}" x2="${r1(X(x(dd)))}" y1="${m.t}" y2="${H - m.b}"/>`).join('');
  const xt = months.filter((dd, k) => dd >= V.start && (!narrow || k % 2 === 0)).map(dd => { const px = X(x(dd)), edge = px - m.l < 14; return `<text class="mp-ax" x="${r1(narrow && !edge ? px : px + (narrow ? 0 : 4))}" y="${H - 8}"${narrow && !edge ? ' text-anchor="middle"' : ''}>${monthLabel(dd, !narrow)}</text>`; }).join('');
  const short = V.plans.filter(p => U.days(p.start, p.end || p.start) <= 14);
  const bands = short.map(p => `<rect x="${r1(X(x(p.start)))}" y="${m.t}" width="${r1(Math.max(2, X(x(p.end || p.start) + 1) - X(x(p.start))))}" height="${H - m.t - m.b}" class="cf-band"/>`).join('');
  const job = V.base && V.base.start > V.today && V.base.start <= V.end ? V.base : null;
  const jobBand = job ? `<rect x="${r1(X(x(job.start)))}" y="${m.t}" width="${r1(W - m.r - X(x(job.start)))}" height="${H - m.t - m.b}" fill="url(#${uid}-job)"/><line class="cf-job" x1="${r1(X(x(job.start)))}" x2="${r1(X(x(job.start)))}" y1="${m.t}" y2="${H - m.b}"/>` : '';
  const at = dd => V.pts.find(p => p.date === dd) || null;
  const marks = [], labels = [];
  const top = [];
  const putTop = (px, text, cls) => { const w = text.length * 6.2; if (top.some(([a, b]) => px < b + 10 && a < px + w + 10) || px + w > W - 4) return; top.push([px, px + w]); labels.push(`<text class="cf-lb${cls ? ' ' + cls : ''}" x="${r1(px)}" y="14">${esc(text)}</text>`); };
  if (!narrow) {
    labels.push(`<text class="cf-lb" x="${r1(tx + 6)}" y="14"><tspan class="cf-strong">Today</tspan><tspan dx="6" class="cf-num">${U.money(V.R.start, 0)}</tspan></text>`);
    top.push([tx, tx + 110]);
    if (job) putTop(X(x(job.start)) + 6, `${job.name} starts · ${U.dateLabel(job.start)}`, 'good');
    short.forEach(p => putTop(X(x(p.start)) + 6, `${p.name} · ${U.span(p.start, p.end)}`, ''));
  }
  const line = V.pts.map(p => [X(x(p.date)), Y(p.bank)]), room = [];
  const onLine = (l, t, r, b) => line.some(([bx, by], k) => { const [ax, ay] = line[k - 1] || [bx, by]; return bx >= l && ax <= r && Math.max(ay, by) >= t && Math.min(ay, by) <= b; });
  const putLabel = (text, cls, spots) => {
    const w = text.length * 6.2, boxes = spots.map(([px, py, anchor]) => { const l = anchor === 'end' ? px - w : anchor === 'middle' ? px - w / 2 : px; return { px, py, anchor, l, t: py - 9, r: l + w, b: py + 2 }; });
    const free = boxes.filter(s => s.l >= m.l && s.r <= W - 4 && s.t >= 18 && s.b <= H - m.b + 5 && !room.some(o => s.l < o.r + 4 && o.l < s.r + 4 && s.t < o.b && o.t < s.b));
    const s = free.find(q => !onLine(q.l, q.t, q.r, q.b)) || free[0];
    if (!s) return;
    room.push(s);
    labels.push(`<text class="cf-lb${cls ? ' ' + cls : ''}" x="${r1(s.px)}" y="${r1(s.py)}"${s.anchor ? ` text-anchor="${s.anchor}"` : ''}>${esc(text)}</text>`);
  };
  const low = V.sum.low && V.sum.low.date <= V.end && V.sum.low.bank < 0 ? V.sum.low : null;
  if (low) {
    const cx = X(x(low.date)), cy = Y(low.bank);
    marks.push(`<circle cx="${r1(cx)}" cy="${r1(cy)}" r="10" class="cf-low-halo"/><circle cx="${r1(cx)}" cy="${r1(cy)}" r="5" class="cf-low"/>`);
    putLabel(`${U.dateLabel(low.date)} low`, 'bad cf-strong', [...(narrow ? [] : [[cx, cy + 26, 'middle']]), [cx - 14, cy + 4, 'end'], [cx + 14, cy + 4]]);
  }
  const red = V.sum.red;
  if (red && red.from <= V.end) {
    const px = X(x(red.from));
    if (at(red.from)) { marks.push(`<circle cx="${r1(px)}" cy="${r1(y0)}" r="3" class="cf-pin bad"/>`); if (!narrow) putLabel(`Below $0 · ${U.dateLabel(red.from)}`, 'bad', [[px + 8, y0 - 8], [px - 8, y0 - 8, 'end'], [px + 8, y0 - 24]]); }
    const bx = red.back && red.back <= V.end ? X(x(red.back)) : null;
    if (bx != null) { marks.push(`<circle cx="${r1(bx)}" cy="${r1(y0)}" r="3" class="cf-pin good"/>`); if (!narrow) putLabel(`Above $0 · ${U.dateLabel(red.back)}`, 'good', [[bx + 8, y0 + 20], [bx + 8, y0 - 8], [bx - 8, y0 - 8, 'end'], [W - 6, y0 + 20, 'end'], [W - 6, y0 + 34, 'end'], [W - 6, y0 - 34, 'end']]); }
  }
  const stmts = V.known.concat(V.cause && V.cause.dueOn <= V.end && !V.known.some(s => s.dueOn === V.cause.dueOn && s.card === V.cause.card) ? [V.cause] : []);
  stmts.forEach(s => {
    const p = at(s.dueOn); if (!p) return;
    const cx = X(x(s.dueOn)), cy = Y(p.bank), bad = s === V.cause;
    marks.push(`<circle cx="${r1(cx)}" cy="${r1(cy)}" r="3" class="cf-pin${bad ? ' bad' : ''}"/>`);
    if (!narrow) putLabel(`${cardShort(s.name)} · ${U.dateLabel(s.dueOn)}`, '', bad ? [[cx - 6, cy + 24, 'end'], [cx + 8, cy + 24], [cx - 6, cy - 8, 'end']] : [[cx + 8, cy - 8], [cx + 8, cy - 25], [cx + 8, cy - 42], [cx - 6, cy + 20, 'end']]);
  });
  if (job && narrow) labels.push(`<text class="cf-lb good" x="${r1(X(x(job.start)) - 4)}" y="${m.t + 2}" text-anchor="end">${esc(job.name)} starts</text>`);
  const startPt = ahead[0];
  host.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(ariaOf(V))}">
    <defs><pattern id="${uid}-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" class="mp-hatch"/></pattern><clipPath id="${uid}-a"><rect x="0" y="0" width="${W}" height="${r1(y0)}"/></clipPath><clipPath id="${uid}-b"><rect x="0" y="${r1(y0)}" width="${W}" height="${r1(H - y0)}"/></clipPath>
    <linearGradient id="${uid}-job" x1="0" x2="1"><stop offset="0" style="stop-color:var(--good);stop-opacity:0"/><stop offset=".2" style="stop-color:var(--good);stop-opacity:.09"/><stop offset="1" style="stop-color:var(--good);stop-opacity:.09"/></linearGradient></defs>
    ${f.yAxis(narrow, true)}${narrow ? '' : vgrid}${bands}${jobBand}
    <line class="cf-zero" x1="${m.l}" x2="${W - m.r}" y1="${r1(y0)}" y2="${r1(y0)}"/>
    ${area ? `<path clip-path="url(#${uid}-a)" class="cf-fill" d="${area}"/><path clip-path="url(#${uid}-b)" class="cf-fill bad" d="${area}"/><path d="${area}" fill="url(#${uid}-hatch)"/>` : ''}
    ${pastPts.length > 1 ? `<path class="cf-past" d="${path(pastPts, X, Y)}"/>` : ''}
    ${d ? `<path clip-path="url(#${uid}-a)" class="cf-line" d="${d}"/><path clip-path="url(#${uid}-b)" class="cf-line bad" d="${d}"/>` : ''}
    <line class="cf-today" x1="${r1(tx)}" x2="${r1(tx)}" y1="${narrow ? 6 : m.t}" y2="${H - m.b}"/>
    ${marks.join('')}${startPt ? `<circle cx="${r1(X(startPt.x))}" cy="${r1(Y(startPt.y))}" r="9" class="mp-halo"/><circle cx="${r1(X(startPt.x))}" cy="${r1(Y(startPt.y))}" r="4.5" fill="var(--ink-hi)"/>` : ''}
    ${labels.join('')}${xt}${guideMarks(m, H)}${hitRect(m, W, H)}</svg>`;
  hover(host, { n: V.pts.length, W, H, x: k => X(x(V.pts[k].date)), y: k => Y(V.pts[k].bank), start: V.past.length, tip: k => dayTip(V.pts[k]) });
  return { X: dd => X(x(dd)), W, m };
}
function dayTip(p) {
  const ev = (p.events || []).filter(e => Math.abs(e.amount) >= 1).sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
  return `<div class="t">${U.dateYear(p.date)}</div>${tipRow(p.bank < 0 ? 'var(--bad)' : 'var(--acc-ink)', 'Checking and savings', U.money(p.bank, 0))}`
    + ev.slice(0, 5).map(e => tipRow('', e.label, e.amount < 0 ? U.money(e.amount, 2) : U.signed(e.amount, 2))).join('');
}
const ariaOf = V => {
  const s = V.sum, bits = [`Checking and savings: ${U.money(V.R.start, 0)} today`];
  if (s.red) bits.push(`below zero from ${U.dateLabel(s.red.from)}`);
  if (s.low) bits.push(`lowest ${U.money(s.low.bank, 0)} on ${U.dateLabel(s.low.date)}`);
  if (s.red && s.red.back) bits.push(`back above zero on ${U.dateLabel(s.red.back)}`);
  return bits.join(', ');
};

function lanes(V, geo) {
  const { X, W, m } = geo, bills = window.Budget.billsIn(V.ctx.S.bills || [], V.today, V.end);
  const tick = (d, h, cls) => `<line class="cf-tick${cls ? ' ' + cls : ''}" x1="${r1(X(d))}" x2="${r1(X(d))}" y1="${32 - h}" y2="32"/>`;
  const seen = new Set(), billTicks = bills.filter(b => { const k = b.date; if (seen.has(k)) return false; seen.add(k); return true; }).map(b => tick(b.date, b.amount >= 300 ? 16 : 10, ''));
  const stTicks = V.R.statements.filter(s => s.dueOn >= V.today && s.dueOn <= V.end).map(s => tick(s.dueOn, s === V.cause || (V.cause && s.dueOn === V.cause.dueOn && s.card === V.cause.card) ? 23 : s.known ? 23 : 12, s.known ? 'hi' : (V.cause && s.dueOn === V.cause.dueOn && s.card === V.cause.card) ? 'bad' : ''));
  const plans = V.plans.map((p, k) => {
    const a = Math.max(X(p.start), m.l), b = Math.max(a + 14, X(U.addDays(p.end || p.start, 1))), y = k % 2 ? 68 : 51, hue = U.hue(p.kind), right = b + 6 + p.name.length * 6.5 < W;
    return `<rect x="${r1(a)}" y="${y}" width="${r1(b - a)}" height="14" rx="7" style="fill:${hue};fill-opacity:.26;stroke:${hue};stroke-opacity:.7"/><text class="cf-lane-t" x="${r1(right ? b + 6 : a - 6)}" y="${y + 11}"${right ? '' : ' text-anchor="end"'}>${esc(p.name)}</text>`;
  }).join('');
  const payFrom = V.base && V.base.start > V.today && V.base.start <= V.end ? V.base.start : (V.R.checks || []).map(c => c.date).find(dd => dd >= V.today && dd <= V.end);
  const pay = payFrom ? `<rect x="${r1(X(payFrom))}" y="98" width="${r1(W - m.r - X(payFrom))}" height="14" rx="7" class="cf-pay"/><text class="cf-pay-t" x="${r1(X(payFrom) + 8)}" y="109">${esc(V.base ? `${V.base.name} pay` : 'Pay')}</text>` : '';
  return `<svg viewBox="0 0 ${W} 124" role="img" aria-label="Bills, plans and pay on the same days"><g class="cf-lane-l"><text x="0" y="28">Bills</text><text x="0" y="70">Plans</text><text x="0" y="112">Pay</text></g>
    <line class="mp-grid" x1="0" x2="${W}" y1="44" y2="44"/><line class="mp-grid" x1="0" x2="${W}" y1="86" y2="86"/>${billTicks.join('')}${stTicks.join('')}${plans}${pay}</svg>`;
}

function lowCard(F, V) {
  const s = V.sum, d = F.d, link = d ? `<a class="btn pri" href="#sim/${encodeURIComponent(d.id)}">Open ${esc(d.title)}</a>` : '';
  if (!s.low) return '';
  if (F.chosen) {
    const P = F.chosen;
    return `<section class="card cf-low-card" aria-label="Low point"><p class="lbl">${U.dateLabel(s.low.date)} · low point</p><p class="figl">${U.money(s.low.bank, 0)}</p>
      <p class="sub">With ${esc(P.name)} · costs ${U.money(P.cost, 0)}</p>${link.replace('btn pri', 'btn out')}</section>`;
  }
  if (!s.need) {
    return `<section class="card cf-low-card" aria-label="Low point"><p class="lbl">${U.dateLabel(s.low.date)} · low point</p><p class="figl">${U.money(s.low.bank, 0)}</p>
      <p class="sub">Never under your ${U.money(V.R.settings.cushion, 0)} cushion</p>${link.replace('btn pri', 'btn out')}</section>`;
  }
  const paths = F.C.order.map(k => F.C.paths[k]).filter(p => !p.archived && !p.blocked && !(p.short > 0.5)).slice(0, 2);
  return `<section class="card lit rose cf-low-card" aria-label="Low point">
    <p class="lbl">${U.dateLabel(s.low.date)} · low point</p>
    <p class="figl bad">${U.money(s.low.bank, 0)}</p>
    <p class="sub">${s.red ? `${s.red.days} days in the red as things stand` : `Under your ${U.money(V.R.settings.cushion, 0)} cushion ${s.short.days} days`}</p>
    <p class="cf-say">Line up <b class="num">${U.money(s.need.ask, 0)}</b> in checking by ${U.dateLabel(s.need.by)}.</p>
    ${paths.length ? `<p class="cf-say2">${paths.map(p => `${esc(p.name)} <span class="num${p.cost < 0.5 ? ' good' : ''}">${U.money(p.cost, 0)}</span>`).join(' · ')}</p>` : ''}
    ${link}</section>`;
}

function movers(ctx, F, V) {
  const rows = [], labels = ctx.labels || {};
  const glyph = (name, tone) => `<span class="circ" style="--h:var(--${tone || 'ink-2'})">${U.icon(name)}</span>`;
  for (const s of V.known) rows.push({ date: s.dueOn, lead: glyph('card', 'ink'), name: `${esc(s.name)} statement`, sub: `${U.dateLabel(s.dueOn)} · closed ${U.dateLabel(s.closedOn)}`, amt: U.money(s.amount, 2) });
  for (const p of V.plans) {
    const K = KIND[p.kind] || KIND.project, firm = +p.firm || 0, exp = +p.expected || 0;
    rows.push({ date: p.start, lead: U.circ(p.kind, K[1]), name: esc(p.name), href: `#plans/${encodeURIComponent(p.id)}`, sub: `${K[0]} · ${U.span(p.start, p.end)}${firm >= 1 && firm < exp - 0.5 ? ` · ${U.money(firm, 0)} firm` : ''}`, amt: U.money(exp, 0) });
  }
  const next = ((ctx.S.periods.plan || {}).periods || []).find(p => p.start > ctx.today && p.start <= V.end && (p.plans || []).length);
  if (next) {
    const budgets = next.plans[next.plans.length - 1].budgets || {};
    Object.entries(budgets).sort((a, b) => b[1] - a[1]).slice(0, 2).forEach(([k, v]) => rows.push({ date: next.start, lead: U.circ(k), name: esc(labels[k] || k), sub: `Spending plan, ${esc(next.label)}`, amt: U.money(v, 2) }));
  }
  if (V.cause && !V.known.includes(V.cause)) {
    const before = (V.R.checks || []).find(c => c.date >= ctx.today), early = before && V.cause.dueOn < before.date;
    rows.push({ date: V.cause.dueOn, lead: glyph('card', 'bad'), name: `${esc(V.cause.name)} statement`, sub: `${U.dateLabel(V.cause.dueOn)}${early ? ' · before the first paycheck' : ' · the one that runs short'}`, amt: U.money(V.cause.amount, 0) });
  }
  if (V.base && V.base.start > ctx.today) {
    const T = F.T, picked = T.d && T.d.decided === V.base.key;
    rows.push({ date: V.base.start, lead: glyph('arrow', 'good'), name: `${esc(V.base.name)} pay`, sub: `Your ${V.base.start.slice(0, 4)} plan, ${picked ? `${esc(V.base.name)} picked` : `with ${esc(V.base.name)}`}`, amt: `Starts ${U.dateLabel(V.base.start)}`, tone: 'good' });
  }
  const tax = V.R.tax || {};
  if (tax.refund) {
    const yr = String(tax.refund.source || '').slice(6) || '';
    rows.push({ date: tax.counted ? tax.refundOn : '9', lead: glyph('tag', 'ink-2'), name: `${yr ? yr + ' ' : ''}tax refund`, sub: tax.counted ? `${U.dateLabel(tax.refundOn)} · ${tax.filed ? 'filed' : 'counted from your filing day'}` : 'Not on the line until you set a filing day · <a href="#taxes">Set one</a>', amt: U.signed(+tax.refund.amount, 0), tone: tax.counted ? 'good' : 'dim' });
  }
  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  if (!rows.length) return U.card({ title: 'What moves the line' }, U.empty('Nothing big ahead', 'Statements, plans and pay show here.'));
  return U.card({ title: 'What moves the line', meta: 'by date', more: ['Bills', '#bills'], cls: 'cf-movers' }, rows.map(r => r.href ? U.row({ href: r.href, lead: r.lead, name: r.name, sub: r.sub, amt: r.amt, tone: r.tone }) : U.row(r)).join(''));
}

function yearOf(FL, cur) {
  const years = [...new Set(FL.months.map(m => m.ym.slice(0, 4)))];
  if (!years.includes(UIS.year)) UIS.year = years.includes(cur) ? cur : years[0];
  return years;
}
function totals(list) {
  const inc = list.reduce((a, m) => a + m.income.total, 0), out = list.reduce((a, m) => a + m.burn.total, 0);
  return { inc, out, net: inc - out };
}
function flowBars(host, list, FL, h) {
  return bars(host, {
    h, m: { l: 40, r: 4, t: 10, b: 22 }, label: `Income and burn by month in ${list[0].ym.slice(0, 4)}`, stub: true, start: Math.max(0, list.findIndex(x => x.ym === FL.cur)),
    months: list.map(x => ({ label: (host.clientWidth || 600) < 420 ? MON[+x.ym.slice(5) - 1][0] : MON[+x.ym.slice(5) - 1], hi: x.ym === FL.cur,
      groups: [[{ v: x.income.actual, color: 'var(--good)' }, { v: x.income.plan, color: 'var(--good)', pale: true }], [{ v: x.burn.actual, color: 'var(--acc)' }, { v: x.burn.plan, color: 'var(--acc)', pale: true }]] })),
    tip: k => monthTip(list[k], FL),
  });
}
function monthTip(x, FL) {
  const mi = +x.ym.slice(5) - 1, what = x.kind === 'none' ? 'No data' : x.kind === 'plan' ? 'Projected' : x.kind === 'current' ? 'So far, then projected' : x.partial ? 'Missing some days' : 'Actual';
  const top = arr => { const by = {}; for (const l of arr) by[l.label] = (by[l.label] || 0) + l.amount; return Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([l, v]) => tipRow('', l, U.money(v, 0))).join(''); };
  if (x.kind === 'none') return `<div class="t">${U.monthName(x.ym + '-01')} ${x.ym.slice(0, 4)}</div><div>${what}</div>`;
  return `<div class="t">${U.monthName(x.ym + '-01')} ${x.ym.slice(0, 4)} · ${what}</div>${tipRow('var(--good)', 'Income', U.money(x.income.total, 0))}${top(x.inl)}${tipRow('var(--acc)', 'Burn', U.money(x.burn.total, 0))}${top(x.out)}${tipRow('', 'Net', U.signed(x.net, 0))}`;
}
const stats = t => `<div class="cf-stats"><div><p class="lbl"><span class="pdot" style="background:var(--good)"></span>Income</p><p class="figm">${U.money(t.inc, 0)}</p></div>
  <div><p class="lbl"><span class="pdot" style="background:var(--acc)"></span>Burn</p><p class="figm">${U.money(t.out, 0)}</p></div>
  <div><p class="lbl">Net</p><p class="figm${t.net < -0.5 ? ' bad' : ''}">${U.signed(t.net, 0)}</p></div></div>`;

function soFarCard(ctx, FL) {
  const y = ctx.today.slice(0, 4), list = FL.months.filter(m => m.ym.startsWith(y));
  if (!list.length) return '';
  const seg = `<div class="seg sm glass cf-show" role="tablist" aria-label="What the bars show">${SHOW.map(([k, l]) => `<button type="button" role="tab" data-cf-show="${k}" aria-selected="${UIS.show === k}">${l}</button>`).join('')}</div>`;
  return U.card({ title: `${y} so far`, more: ['Open Behind', '#cashflow/behind'], cls: 'cf-sofar' }, `${stats(totals(list))}${seg}<div class="chart cf-bars"></div><div class="cf-chips"></div>`);
}

function ahead(el, ctx) {
  const F = flowOf(ctx), T = ctx.PS.netWorthTimeline(ctx.S), FL = ctx.PS.cashFlow(ctx.S, T), narrow = phone();
  if (!F) {
    el.innerHTML = tabs('ahead') + U.empty('No cash flow to draw yet', 'It needs your balances: connect a bank first.') + `<p><a class="btn out" href="#setup">Get started</a></p>`
      + `<div class="grid g2e">${soFarCard(ctx, FL)}</div>`;
    drawSoFar(el, ctx, FL, ctx.today.slice(0, 4));
    return;
  }
  const V = Object.assign(shape(ctx, F), { ctx });
  const seg = `<div class="seg sm glass" role="tablist" aria-label="Range">${V.ranges.map(([k, l]) => `<button type="button" role="tab" data-cf-range="${k}" aria-selected="${UIS.range === k}">${l}</button>`).join('')}</div>`;
  const jan = V.R.days.find(dd => dd.date.slice(8) === '01') || null;
  const keys = narrow ? V.known.map(s => [U.dateLabel(s.dueOn), `${cardShort(s.name).replace(' statement', '')} · ${U.dateLabel(s.dueOn)}`, 'var(--ink)'])
    .concat(V.plans.filter(p => U.days(p.start, p.end || p.start) <= 14).map(p => [p.start, `${p.name} · ${U.span(p.start, p.end)}`, U.hue(p.kind)]))
    .concat(V.cause ? [[V.cause.dueOn, `${cardShort(V.cause.name).replace(' statement', '')} · ${U.dateLabel(V.cause.dueOn)}`, 'var(--bad-ink)']] : [])
    .concat(V.base && V.base.start > ctx.today && V.base.start <= V.end ? [[V.base.start, `${V.base.name} · ${U.dateLabel(V.base.start)}`, 'var(--good)']] : []) : [];
  el.innerHTML = `${tabs('ahead')}
    <section class="card cf-main" aria-label="Checking and savings ahead">
      <div class="cf-hero"><p class="lbl">Checking and savings today</p><p class="figl">${U.money(V.R.start, 0)}</p>
        <p class="sub">${jan ? `<span class="hi num">${U.money(jan.bank, 0)}</span> on ${U.dateLabel(jan.date)}` : ''}${V.sum.red ? ` · in the red ${U.span(V.sum.red.from, V.sum.red.to)}` : ''}</p></div>
      <div class="ch"><h2>Checking and savings</h2><span class="meta">today to ${monthLabel(V.end)} ${V.end.slice(0, 4)} · ${F.chosen ? `with ${esc(F.chosen.name)}` : F.d ? 'no bridge chosen yet' : 'as things stand'}</span><span class="cf-seg-d">${seg}</span></div>
      <div class="chart cf-chart"></div>
      <div class="cf-seg-p">${seg}</div>
      ${keys.length ? `<div class="cf-keys">${keys.map(([, t, c]) => `<span class="cf-key"><span class="pdot" style="background:${c}"></span>${esc(t)}</span>`).join('')}</div>` : ''}
      ${narrow ? '' : '<div class="cf-lanes"></div>'}
    </section>
    <div class="grid g2e cf-pair"><div class="col">${lowCard(F, V)}${narrow ? '' : soFarCard(ctx, FL)}</div>${movers(ctx, F, V)}</div>`;
  const geo = aheadChart(el.querySelector('.cf-chart'), V, narrow);
  const ln = el.querySelector('.cf-lanes');
  if (ln) ln.innerHTML = lanes(V, geo);
  el.querySelectorAll('[data-cf-range]').forEach(b => b.addEventListener('click', () => { UIS.range = b.dataset.cfRange; render(el, ctx); }));
  drawSoFar(el, ctx, FL, ctx.today.slice(0, 4));
}
function drawSoFar(el, ctx, FL, y) {
  const card = el.querySelector('.cf-sofar'), list = FL.months.filter(m => m.ym.startsWith(y));
  if (!card || !list.length) return;
  const host = card.querySelector('.cf-bars'), box = card.querySelector('.cf-chips'), labels = ctx.labels || {};
  const draw = () => {
    if (UIS.show === 'both') { box.innerHTML = ''; flowBars(host, list, FL, 146); return; }
    const dir = UIS.show, { keys, tot } = catKeys(list, dir), hidden = UIS.hidden[dir];
    box.innerHTML = chips(keys.map(k => ({ key: k, label: catLook(dir, k, labels).label, color: catLook(dir, k, labels).hue, on: !hidden.has(k), value: compact(tot(k)) })), { label: dir === 'out' ? 'Spending categories on the chart' : 'Kinds of income on the chart', id: `cf-${dir}` });
    const redraw = () => catBars(host, ctx, dir, list, keys, FL, 146);
    redraw();
    wireChips(box.firstElementChild, { host, keys, hidden, change: redraw });
  };
  draw();
  card.querySelectorAll('[data-cf-show]').forEach(b => b.addEventListener('click', () => {
    UIS.show = b.dataset.cfShow;
    card.querySelectorAll('[data-cf-show]').forEach(x => x.setAttribute('aria-selected', String(x === b)));
    draw();
  }));
}

const catLook = (dir, k, labels) => {
  if (dir === 'in') { const L = INCOME_LOOK[k] || INCOME_LOOK.other, n = window.Flows.INCOME.find(([x]) => x === k); return { label: n ? n[1] : k, hue: `var(--c-${L[0]})`, lead: `<span class="circ" style="--h:var(--c-${L[0]})">${U.icon(L[1])}</span>` }; }
  return { label: labels[k] || window.Budget.BUCKET_LABELS[k] || k, hue: U.hue(k), lead: U.circ(k) };
};
function catKeys(list, dir) {
  const tot = k => list.reduce((a, x) => a + (x.by[dir].actual[k] || 0) + (x.by[dir].plan[k] || 0), 0);
  const keys = [...new Set([].concat(...list.map(x => Object.keys(x.by[dir].actual).concat(Object.keys(x.by[dir].plan)))))].filter(k => Math.abs(tot(k)) >= 0.5).sort((a, b) => tot(b) - tot(a));
  return { keys, tot };
}
function catCard(ctx, dir, list) {
  const labels = ctx.labels || {}, hidden = UIS.hidden[dir], { keys, tot } = catKeys(list, dir);
  const all = keys.reduce((a, k) => a + Math.max(0, tot(k)), 0) || 1;
  const rows = keys.map(k => { const c = catLook(dir, k, labels), v = tot(k), off = hidden.has(k);
    return `<button type="button" class="row cf-cat${off ? ' off' : ''}" data-cat="${esc(k)}" data-dir="${dir}" aria-pressed="${!off}">${c.lead}<span class="grow"><span class="name">${esc(c.label)}</span></span><span class="cf-share">${U.meter(Math.max(0, v) / all)}<span class="sub num">${Math.round(Math.max(0, v) / all * 100)}%</span></span><span class="amt">${U.money(v, 0)}</span></button>`; }).join('');
  return { keys, html: U.card({ title: dir === 'out' ? 'Spending by category' : 'Income by category', meta: list[0].ym.slice(0, 4), cls: `cf-cats cf-cats-${dir}` },
    keys.length ? `<div class="chart cf-cbars"></div>${rows}` : U.empty(dir === 'out' ? 'Nothing spent' : 'No money in', 'Nothing this year.')) };
}
function catBars(host, ctx, dir, list, keys, FL, h) {
  const labels = ctx.labels || {}, shown = keys.filter(k => !UIS.hidden[dir].has(k)), wide = (host.clientWidth || 600) >= 420;
  bars(host, {
    h: h || 170, m: { l: 40, r: 4, t: 10, b: 22 }, label: `${dir === 'out' ? 'Spending' : 'Income'} by category, by month`, stub: true, start: Math.max(0, list.findIndex(x => x.ym === FL.cur)),
    months: list.map(x => ({ label: wide ? MON[+x.ym.slice(5) - 1] : MON[+x.ym.slice(5) - 1][0], hi: x.ym === FL.cur,
      groups: [['actual', 'plan'].flatMap(src => shown.map(k => ({ key: k, v: x.by[dir][src][k] || 0, color: catLook(dir, k, labels).hue, pale: src === 'plan' })))] })),
    tip: j => { const x = list[j], rows = shown.map(k => [k, (x.by[dir].actual[k] || 0) + (x.by[dir].plan[k] || 0)]).filter(([, v]) => Math.abs(v) >= 0.5).sort((a, b) => b[1] - a[1]);
      return `<div class="t">${U.monthName(x.ym + '-01')} ${x.ym.slice(0, 4)}</div>${rows.slice(0, 8).map(([k, v]) => tipRow(catLook(dir, k, labels).hue, catLook(dir, k, labels).label, U.money(v, 0))).join('') || '<div>Nothing</div>'}`; },
  });
}

function behind(el, ctx) {
  const T = ctx.PS.netWorthTimeline(ctx.S), FL = ctx.PS.cashFlow(ctx.S, T), cur = ctx.today.slice(0, 4), years = yearOf(FL, cur), y = UIS.year;
  const list = FL.months.filter(m => m.ym.startsWith(y)), yi = years.indexOf(y);
  const title = y === cur ? `${y} so far` : y < cur ? y : `${y}, projected`;
  const pager = `<div class="seg sm glass cf-pager" role="group" aria-label="Year"><button type="button" data-cf-year="${years[yi - 1] || ''}" aria-label="${years[yi - 1] ? `Show ${years[yi - 1]}` : 'No earlier year'}"${years[yi - 1] ? '' : ' disabled'}>‹</button><span class="cf-y num">${y}</span><button type="button" data-cf-year="${years[yi + 1] || ''}" aria-label="${years[yi + 1] ? `Show ${years[yi + 1]}` : 'No later year'}"${years[yi + 1] ? '' : ' disabled'}>›</button></div>`;
  const out = catCard(ctx, 'out', list), inn = catCard(ctx, 'in', list);
  const legend = `<span class="cf-legend sub"><span><i style="background:var(--good)"></i>Income</span><span><i style="background:var(--acc)"></i>Burn</span>${list.some(m => m.income.plan || m.burn.plan) ? '<span><i class="pale" style="background:var(--acc)"></i>Projected</span>' : ''}</span>`;
  el.innerHTML = `${tabs('behind')}
    ${U.card({ title, label: `${y} income and burn`, cls: 'cf-year', tools: `${legend}${pager}` }, `${stats(totals(list))}<div class="chart cf-bars-l"></div>`)}
    <div class="grid g2e">${out.html}${inn.html}</div>`;
  flowBars(el.querySelector('.cf-bars-l'), list, FL, 240);
  for (const [dir, C] of [['out', out], ['in', inn]]) { const h = el.querySelector(`.cf-cats-${dir} .cf-cbars`); if (h) catBars(h, ctx, dir, list, C.keys, FL); }
  el.querySelectorAll('[data-cf-year]').forEach(b => b.addEventListener('click', () => { if (b.dataset.cfYear) { UIS.year = b.dataset.cfYear; render(el, ctx); } }));
  el.querySelectorAll('[data-cat]').forEach(b => b.addEventListener('click', () => { const H = UIS.hidden[b.dataset.dir]; if (H.has(b.dataset.cat)) H.delete(b.dataset.cat); else H.add(b.dataset.cat); render(el, ctx); }));
}

const tabs = on => `<nav class="tabs" aria-label="Cash flow views"><a href="#cashflow"${on === 'ahead' ? ' aria-current="page"' : ''}>Ahead</a><a href="#cashflow/behind"${on === 'behind' ? ' aria-current="page"' : ''}>Behind</a></nav>`;

function render(el, ctx) {
  if (ctx.setSub) ctx.setSub('Checking and savings, day by day');
  if (ctx.arg === 'behind') behind(el, ctx); else ahead(el, ctx);
}

window.Pages.cashflow = { title: 'Cash flow', render };
})();
