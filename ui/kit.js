(function (root) {
'use strict';
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const usd = (n, d = 0) => (n < -0.5 * Math.pow(10, -d) ? '−$' : '$') + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const trim = (v, d) => v.toFixed(d).replace(/\.0$/, '');
const usdK = n => {
  const a = Math.abs(n), s = n < 0 ? '−$' : '$';
  if (a >= 1e9) return s + trim(a / 1e9, a >= 1e10 ? 0 : 1) + 'B';
  if (a >= 1e6) return s + trim(a / 1e6, a >= 1e7 ? 0 : 1) + 'M';
  if (a >= 1e3) return s + Math.round(a / 1e3) + 'k';
  return s + Math.round(a);
};
const sgn = n => (n >= 0 ? '+' : '−') + '$' + Math.abs(Math.round(n)).toLocaleString('en-US');
const pct = (v, d = 0) => (v * 100).toFixed(d) + '%';

function niceTicks(lo, hi, count) {
  if (hi <= lo) hi = lo + 1;
  const raw = (hi - lo) / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map(s => s * mag).find(s => raw <= s);
  const t = [];
  for (let v = Math.floor(lo / step) * step; v <= hi + step * 0.999; v += step) t.push(Math.round(v * 1e6) / 1e6);
  return t;
}
function fitTicks(ticks, X) {
  const n = ticks.length;
  if (n < 2) return ticks;
  const w = t => String(t.label).length * 7.5;
  const clear = (a, b) => X(b.x) - X(a.x) >= (w(a) + w(b)) / 2 + 6;
  const yr = Math.max(0, ticks.findIndex(t => /^\d{4}$/.test(t.label)));
  for (let step = 1; step < n; step++) {
    const keep = ticks.filter((t, k) => k === 0 || k === n - 1 || (k - yr) % step === 0);
    while (keep.length > 2 && !clear(keep[0], keep[1])) keep.splice(1, 1);
    while (keep.length > 2 && !clear(keep[keep.length - 2], keep[keep.length - 1])) keep.splice(keep.length - 2, 1);
    if (keep.every((t, k) => !k || clear(keep[k - 1], t))) return keep;
  }
  return [ticks[0]];
}
function drawChart(host, o) {
  if (!host.offsetWidth) return;
  const W = Math.max(300, Math.round(host.clientWidth));
  const H = o.height || Math.round(Math.min(340, Math.max(230, W * 0.4)));
  const narrow = W < 520, logos = o.series.some(se => se.logo && !se.noLabel) || (o.hlines || []).some(h => h.logo && h.label);
  const longestName = Math.max(0, ...o.series.filter(se => !se.noLabel).map(se => (se.label || '').length));
  const m = { l: 50, r: narrow ? (logos ? 30 : 14) : Math.max(118, 36 + longestName * 6), t: 20, b: 28 };
  const xs = o.xs, n = xs.length;
  const fx = o.log ? Math.log10 : (v => v);
  const x0 = fx(xs[0]), x1 = fx(xs[n - 1]);
  const X = v => m.l + (fx(v) - x0) / (x1 - x0) * (W - m.l - m.r);
  let lo = Infinity, hi = -Infinity;
  for (const s of o.series) for (const v of s.values) if (v != null) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  for (const h of o.hlines || []) { lo = Math.min(lo, h.y); hi = Math.max(hi, h.y); }
  lo = Math.min(lo, 0);
  const ticks = niceTicks(lo, hi, W < 520 ? 4 : 5);
  const y0 = ticks[0], y1 = ticks[ticks.length - 1];
  const Y = v => H - m.b - (v - y0) / (y1 - y0) * (H - m.t - m.b);
  const uid = 'c' + Math.random().toString(36).slice(2, 8);
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.aria)}"><defs><pattern id="${uid}-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" stroke="var(--faint)" stroke-width="1" opacity=".55"/></pattern>` +
    o.series.map((se, k) => se.area ? `<linearGradient id="${uid}-g${k}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:${se.color};stop-opacity:.32"/><stop offset="1" style="stop-color:${se.color};stop-opacity:0"/></linearGradient>` : '').join('') + '</defs>';
  if (o.hatchFrom != null && o.hatchFrom < n) s += `<rect x="${X(xs[o.hatchFrom]).toFixed(1)}" y="${m.t}" width="${(W - m.r - X(xs[o.hatchFrom])).toFixed(1)}" height="${H - m.t - m.b}" fill="url(#${uid}-hatch)"/>`;
  for (const t of ticks) s += `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(t).toFixed(1)}" y2="${Y(t).toFixed(1)}" stroke="var(--${t === 0 ? 'axis' : 'grid'})" stroke-width="1"${t === 0 ? '' : ' stroke-dasharray="3 4"'}/><text x="${m.l - 8}" y="${(Y(t) + 4).toFixed(1)}" text-anchor="end">${o.yFmt(t)}</text>`;
  const labelled = new Set(fitTicks(o.xTicks, X));
  for (const t of o.xTicks) s += `<line x1="${X(t.x).toFixed(1)}" x2="${X(t.x).toFixed(1)}" y1="${H - m.b}" y2="${H - m.b + 4}" stroke="var(--axis)"/>${labelled.has(t) ? `<text x="${X(t.x).toFixed(1)}" y="${H - m.b + 17}" text-anchor="middle">${esc(t.label)}</text>` : ''}`;
  for (const v of o.vlines || []) {
    const x = X(v.x).toFixed(1);
    s += `<line x1="${x}" x2="${x}" y1="${m.t}" y2="${H - m.b}" stroke="var(--faint)" stroke-width="1" stroke-dasharray="3 3"/><text x="${x}" y="${m.t - 5}" text-anchor="${v.anchor || 'middle'}" class="lbl2">${esc(v.label)}</text>`;
  }
  for (const h of o.hlines || []) s += `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(h.y).toFixed(1)}" y2="${Y(h.y).toFixed(1)}" stroke="${h.color}" stroke-width="2" stroke-dasharray="${h.dash || ''}"/>`;
  if (o.fillBetween) {
    const [a, b] = o.fillBetween;
    const top = xs.map((x, k) => `${X(x).toFixed(1)} ${Y(o.series[a].values[k]).toFixed(1)}`);
    const bot = xs.map((x, k) => `${X(x).toFixed(1)} ${Y(o.series[b].values[k]).toFixed(1)}`).reverse();
    s += `<path d="M${top.join('L')}L${bot.join('L')}Z" fill="var(--band)"/>`;
  }
  for (const se of o.series) {
    let d = '', pen = false;
    se.values.forEach((v, k) => {
      if (v == null) { pen = false; return; }
      d += (pen ? 'L' : 'M') + X(xs[k]).toFixed(1) + ' ' + Y(v).toFixed(1); pen = true;
    });
    if (se.area && d) {
      const segs = []; let cur = [];
      se.values.forEach((v, k) => { if (v == null) { if (cur.length) segs.push(cur); cur = []; return; } cur.push(k); });
      if (cur.length) segs.push(cur);
      for (const sg of segs) if (sg.length > 1) s += `<path d="M${X(xs[sg[0]]).toFixed(1)} ${Y(Math.max(0, y0)).toFixed(1)}L${sg.map(k => `${X(xs[k]).toFixed(1)} ${Y(se.values[k]).toFixed(1)}`).join('L')}L${X(xs[sg[sg.length - 1]]).toFixed(1)} ${Y(Math.max(0, y0)).toFixed(1)}Z" fill="url(#${uid}-g${o.series.indexOf(se)})"/>`;
    }
    if (!se.noLine) s += `<path data-s="${o.series.indexOf(se)}" d="${d}" fill="none" stroke="${se.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"${se.dash ? ` stroke-dasharray="${se.dash}"` : ''}/>`;
    if (se.markers) se.values.forEach((v, k) => { if (v != null) s += `<circle cx="${X(xs[k]).toFixed(1)}" cy="${Y(v).toFixed(1)}" r="3" fill="${se.color}" stroke="var(--surface)" stroke-width="1.5"/>`; });
  }
  for (const p of o.points || []) {
    const px = X(p.x), py = Y(p.y);
    s += `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="4.5" fill="${p.color}" stroke="var(--surface)" stroke-width="2"/>`;
    if (p.label) s += `<text x="${(px + (p.dx || 0)).toFixed(1)}" y="${(py + (p.dy || -10)).toFixed(1)}" text-anchor="${p.anchor || 'middle'}" class="lbl2">${esc(p.label)}</text>`;
  }
  const lastOf = vals => { for (let k = vals.length - 1; k >= 0; k--) if (vals[k] != null) return { v: vals[k], k }; return null; };
  const ends = o.series.filter(se => !se.noLabel).map(se => { const L = lastOf(se.values); return L ? { y: Y(L.v), v: L.v, show: se.endValue != null ? se.endValue : L.v, k: L.k, se } : null; }).filter(Boolean)
    .concat((o.hlines || []).filter(h => h.label).map(h => ({ y: Y(h.y), v: h.y, show: h.y, se: { label: h.label, color: h.color, logo: h.logo } })));
  for (const e of ends.filter(e => e.k != null && e.k < n - 1)) s += `<circle cx="${X(xs[e.k]).toFixed(1)}" cy="${Y(e.v).toFixed(1)}" r="4" fill="${e.se.color}" stroke="var(--surface)" stroke-width="2"/>`;
  for (let k = ends.length - 1; k >= 0; k--) if (ends[k].k != null && ends[k].k < n - 1) ends.splice(k, 1);
  ends.sort((a, b) => a.y - b.y);
  for (let k = 1; k < ends.length; k++) if (ends[k].y - ends[k - 1].y < 30) ends[k].y = ends[k - 1].y + 30;
  const maxY = H - m.b - 6;
  if (ends.length && ends[ends.length - 1].y > maxY) { const sh = ends[ends.length - 1].y - maxY; ends.forEach(e => e.y -= sh); }
  if (narrow) {
    const placed = [];
    for (const [rank, e] of ends.entries()) {
      const ex = e.k != null ? X(xs[e.k]) : W - m.r, ey = Y(e.v), vals = e.se.values || [], k = e.k != null ? e.k : n - 1;
      const back = vals.length ? vals[Math.max(0, k - Math.max(1, Math.round(n * 0.12)))] : null, rising = back == null || e.v >= back;
      const top = rank === 0;
      let ty = top && rising ? ey - 10 : ey + 18;
      if (ty < m.t + 10) ty = ey + 18; else if (ty > H - m.b - 4) ty = ey - 10;
      while (placed.some(p => Math.abs(p - ty) < 15)) ty += 15;
      placed.push(ty);
      const word = e.se.logo || ends.length > 1 ? '' : `${esc(e.se.label)} `;
      s += `<circle cx="${ex.toFixed(1)}" cy="${ey.toFixed(1)}" r="3.5" fill="${e.se.color}" stroke="var(--surface)" stroke-width="1.5"/>`
        + (e.se.logo ? `<use href="#logo-${e.se.logo}" x="${(ex + 7).toFixed(1)}" y="${(ey - 8).toFixed(1)}" width="16" height="16"/>` : '')
        + `<text x="${(top ? ex - 8 : W - 2).toFixed(1)}" y="${ty.toFixed(1)}" text-anchor="end" class="lbl2 lbl-in">${word}${(o.endFmt || usdK)(e.show)}</text>`;
    }
  }
  const textIn = ends.some(e => e.se.logo) ? 31 : 17;
  for (const e of narrow ? [] : ends) {
    s += `<circle cx="${(e.k != null ? X(xs[e.k]) : W - m.r).toFixed(1)}" cy="${Y(e.v).toFixed(1)}" r="3.5" fill="${e.se.color}" stroke="var(--surface)" stroke-width="1.5"/>${e.se.logo ? `<use href="#logo-${e.se.logo}" x="${W - m.r + 9}" y="${(e.y - 8).toFixed(1)}" width="16" height="16"/>` : `<rect x="${W - m.r + textIn - 8}" y="${(e.y - 11).toFixed(1)}" width="2" height="26" rx="1" fill="${e.se.color}"/>`}`;
    const tx = W - m.r + textIn;
    s += `<text x="${tx}" y="${(e.y - 1).toFixed(1)}" class="lbl">${esc(e.se.label)}</text><text x="${tx}" y="${(e.y + 13).toFixed(1)}" class="lbl2">${(o.endFmt || usdK)(e.show)}</text>`;
  }
  s += `<line class="hx" x1="0" x2="0" y1="${m.t}" y2="${H - m.b}" stroke="var(--faint)" stroke-width="1" visibility="hidden"/>`;
  o.series.forEach((se, k) => { s += `<circle class="hd" data-k="${k}" r="4" fill="${se.color}" stroke="var(--surface)" stroke-width="2" visibility="hidden"/>`; });
  s += `<rect class="hit" x="${m.l}" y="${m.t}" width="${W - m.l - m.r}" height="${H - m.t - m.b}" fill="transparent"/></svg>`;
  host.innerHTML = s;
  const svg = $('svg', host), hit = $('.hit', host), hx = $('.hx', host), dots = $$('.hd', host), tip = $('#tip');
  const show = (best, cx, cy) => {
    const x = X(xs[best]);
    hx.setAttribute('x1', x); hx.setAttribute('x2', x); hx.setAttribute('visibility', 'visible');
    dots.forEach((dt, k) => { const v = o.series[k].values[best]; dt.setAttribute('cx', x); if (v != null) dt.setAttribute('cy', Y(v)); dt.setAttribute('visibility', v == null ? 'hidden' : 'visible'); });
    if (!tip) return;
    tip.innerHTML = o.tip(best); tip.hidden = false;
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let left = cx + 16, top = cy + 16;
    if (left + tw > window.innerWidth - 8) left = cx - tw - 16;
    if (top + th > window.innerHeight - 8) top = cy - th - 16;
    tip.style.left = Math.max(8, left) + 'px'; tip.style.top = Math.max(8, top) + 'px';
  };
  const move = ev => {
    const rect = svg.getBoundingClientRect();
    const sx = (ev.clientX - rect.left) * (W / rect.width);
    let best = 0, bd = Infinity;
    for (let k = 0; k < n; k++) { const d = Math.abs(X(xs[k]) - sx); if (d < bd) { bd = d; best = k; } }
    show(best, ev.clientX, ev.clientY);
  };
  const hide = () => { hx.setAttribute('visibility', 'hidden'); dots.forEach(d => d.setAttribute('visibility', 'hidden')); if (tip) tip.hidden = true; };
  hit.addEventListener('pointermove', move);
  hit.addEventListener('pointerdown', move);
  hit.addEventListener('pointerleave', hide);
  const highest = k => Math.min(H - m.b, ...o.series.map(se => se.values[k]).filter(v => v != null).map(Y));
  scrub(svg, { n, at: k => ({ x: X(xs[k]), y: highest(k) }), show: (k, p) => show(k, p.clientX, p.clientY), hide });
}
function scrub(svg, o) {
  if (!svg || !o.n) return;
  const host = svg.parentNode;
  svg.setAttribute('tabindex', '0'); svg.classList.add('kb-scrub');
  const pt = k => {
    const r = svg.getBoundingClientRect(), vb = svg.viewBox && svg.viewBox.baseVal, p = o.at(k);
    return { clientX: r.left + p.x * (vb && vb.width ? r.width / vb.width : 1), clientY: r.top + p.y * (vb && vb.height ? r.height / vb.height : 1) };
  };
  const at = () => (host._kbK != null && host._kbK < o.n ? host._kbK : o.start != null ? o.start : o.n - 1);
  const set = k => { host._kbK = Math.max(0, Math.min(o.n - 1, k)); o.show(host._kbK, pt(host._kbK)); };
  const follow = () => { if (document.activeElement === svg) set(at()); };
  svg.addEventListener('focus', () => { set(at()); window.addEventListener('scroll', follow, { capture: true, passive: true }); });
  svg.addEventListener('blur', () => { o.hide(); window.removeEventListener('scroll', follow, { capture: true }); });
  svg.addEventListener('keydown', e => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const k = at(), page = Math.max(1, Math.round(o.n / 10));
    const to = { ArrowLeft: k - 1, ArrowRight: k + 1, Home: 0, End: o.n - 1, PageUp: k - page, PageDown: k + page }[e.key];
    if (to == null) return;
    e.preventDefault(); set(to);
  });
}
const tipRow = (color, label, value) => `<div class="r"><span>${color ? `<i style="background:${color}"></i>` : ''}${esc(label)}</span><b>${value}</b></div>`;

function placeTip(ev, html) {
  const tip = $('#tip');
  if (!tip) return;
  tip.innerHTML = html; tip.hidden = false;
  const tw = tip.offsetWidth, th = tip.offsetHeight;
  let left = ev.clientX + 14, top = ev.clientY + 14;
  if (left + tw > window.innerWidth - 8) left = ev.clientX - tw - 14;
  if (top + th > window.innerHeight - 8) top = ev.clientY - th - 14;
  tip.style.left = Math.max(8, left) + 'px'; tip.style.top = Math.max(8, top) + 'px';
}
const hideTip = () => { const tip = $('#tip'); if (tip) tip.hidden = true; };

const cssColor = c => (/^#|^var\(/.test(c) ? c : `var(--${c})`);
function oklab(color) {
  const token = color.match(/^var\((--[\w-]+)/), hex = (token ? getComputedStyle(document.documentElement).getPropertyValue(token[1]).trim() : color).match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!hex) return null;
  const [r, g, b] = hex.slice(1).map(x => parseInt(x, 16) / 255).map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const l = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0514 * b), m = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * b), s = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * b);
  return [0.2105 * l + 0.7936 * m - 0.0041 * s, 1.978 * l - 2.4286 * m + 0.4506 * s, 0.0259 * l + 0.7828 * m - 0.8087 * s];
}
const SHADES_APART = 0.13, HUES_APART = 45, GREY = 0.04;
function looksLike(a, b) {
  const A = oklab(cssColor(a)), B = oklab(cssColor(b));
  if (!A || !B) return a === b;
  const turn = Math.abs(Math.atan2(A[2], A[1]) - Math.atan2(B[2], B[1])) * 180 / Math.PI, grey = Math.min(Math.hypot(A[1], A[2]), Math.hypot(B[1], B[2])) < GREY;
  return Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]) < SHADES_APART || (!grey && Math.min(turn, 360 - turn) < HUES_APART);
}
const OPTION_COLORS = ['opt1', 'opt2', 'opt3', 'opt4', 'opt5', 'opt6'];
function optionColors(options) {
  const first = o => (o.logo ? 0 : o.color ? 1 : 2), taken = [], out = {};
  for (const o of [...options].sort((a, b) => first(a) - first(b))) {
    const choices = [o.color, ...OPTION_COLORS].filter(c => c && !taken.includes(c));
    out[o.key] = choices.find(c => !taken.some(t => looksLike(c, t))) || choices[0] || 'ink-2';
    taken.push(out[o.key]);
  }
  return out;
}
function optionStyles(options) {
  const colors = optionColors(options), out = {};
  for (const o of options) {
    const c = colors[o.key], color = cssColor(c);
    out[o.key] = {
      token: c, color, ink: 'var(--ink)', logo: o.logo || null,
      mark: o.logo ? `<svg class="logo" aria-hidden="true"><use href="#logo-${o.logo}"/></svg>` : `<i class="opt-dot" style="background:${color}" aria-hidden="true"></i>`,
    };
  }
  return out;
}

const cues = new WeakMap();
function scrollCue(el) {
  if (!el) return;
  if (cues.has(el)) return cues.get(el)();
  const update = () => {
    el.toggleAttribute('data-more-start', el.scrollLeft > 2);
    el.toggleAttribute('data-more-end', el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
  };
  const sync = () => {
    const a = $('[aria-current="page"], [aria-selected="true"]', el);
    if (a && el.scrollWidth > el.clientWidth + 2) {
      const r = a.getBoundingClientRect(), b = el.getBoundingClientRect();
      if (r.left < b.left + 32) el.scrollLeft -= b.left + 32 - r.left;
      else if (r.right > b.right - 32) el.scrollLeft += r.right - (b.right - 32);
    }
    update();
  };
  cues.set(el, sync);
  el.addEventListener('scroll', update, { passive: true });
  window.addEventListener('resize', sync);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(sync).catch(() => {});
  sync();
}

const detOpen = new Set();
const detLabel = (btn, open) => { btn.textContent = open ? 'Hide breakdown' : 'Show breakdown'; btn.setAttribute('aria-expanded', String(open)); };
document.addEventListener('click', e => {
  const btn = e.target.closest('[data-toggle-det]');
  if (!btn) return;
  const card = btn.closest('.card'), open = card.classList.toggle('det-off') === false;
  const id = btn.dataset.toggleDet || '';
  if (open) detOpen.add(id); else detOpen.delete(id);
  detLabel(btn, open);
});
const detToggle = id => `<button type="button" class="linkish det-toggle" data-toggle-det="${esc(id)}" aria-expanded="${detOpen.has(id)}">${detOpen.has(id) ? 'Hide breakdown' : 'Show breakdown'}</button>`;
const detClass = id => (detOpen.has(id) ? 'card' : 'card det-off');

const SITE = Object.assign({
  home: '/', dashboard: id => `/d/${id}/`, shown: () => (location.pathname.match(/^\/d\/([a-z0-9-]+)\/?/) || [])[1] || null, base: location.origin, repo: null,
}, window.PepperSite);
const EMBED = (() => { try { return window.parent !== window && /[?&]embed=1/.test(location.search) && parent.location.origin === location.origin; } catch (e) { return false; } })();
const DEMO = !!SITE.repo || /(?:^|;\s*)pepper-demo=1(?:;|$)/.test(document.cookie);
const cacheKey = k => (DEMO ? k + ':demo' : k);
if (EMBED) {
  document.documentElement.setAttribute('data-embed', '1');
  const toParent = hash => { parent.location.hash = hash; };
  document.addEventListener('click', e => {
    const a = e.target.closest('a[href]'); if (!a || e.defaultPrevented || e.metaKey || e.ctrlKey || a.target === '_blank') return;
    const href = a.getAttribute('href'); let m;
    if ((m = href.match(/^\/#(.*)$/))) { e.preventDefault(); toParent('#' + m[1]); }
    else if ((m = href.match(/^\/d\/([a-z0-9-]+)\/?(?:#(.*))?$/))) { e.preventDefault(); toParent('#sim/' + m[1] + (m[2] ? '/' + m[2] : '')); }
  });
  document.addEventListener('click', e => { const t = e.target.closest('[role="tab"]'); if (t) setTimeout(() => parent.postMessage({ pepper: 'tab', tab: t.dataset.tab }, location.origin), 0); });
  window.addEventListener('message', e => {
    if (e.origin !== location.origin || !e.data || e.data.pepper !== 'select') return;
    const b = document.querySelector(`[role="tab"][data-tab="${e.data.tab}"]`); if (b && b.getAttribute('aria-selected') !== 'true') b.click();
  });
  window.addEventListener('load', () => parent.postMessage({ pepper: 'ready', tab: (location.hash || '#overview').slice(1) }, location.origin));
}
const tabs = (() => {
  const ch = !EMBED && typeof BroadcastChannel === 'function' ? new BroadcastChannel('pepper-tabs') : null;
  let heard = null;
  if (ch) ch.onmessage = e => { if (e.data === 'who') ch.postMessage('here'); else if (e.data === 'here' && heard) heard(); };
  const others = (ms = 300) => (ch ? new Promise(res => {
    const t = setTimeout(() => { heard = null; res(false); }, ms);
    heard = () => { clearTimeout(t); heard = null; res(true); };
    ch.postMessage('who');
  }) : Promise.resolve(false));
  return { others };
})();

const MOTION = () => !(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
const EASE = 'cubic-bezier(.2, .7, .2, 1)';
function fold(el, open, ms = 180) {
  if (!el) return;
  if (el._fold) { if (el._foldClosing === open) { el._foldClosing = !open; el._fold.reverse(); } return; }
  if (el.hidden === !open) return;
  if (!MOTION() || !el.animate || getComputedStyle(el).display === 'contents') { el.hidden = !open; return; }
  el.hidden = false;
  const cs = getComputedStyle(el), h = el.getBoundingClientRect().height, BOX = ['paddingTop', 'paddingBottom', 'marginTop', 'marginBottom'];
  const frames = [Object.assign({ height: '0px', opacity: 0 }, ...BOX.map(k => ({ [k]: '0px' }))), Object.assign({ height: h + 'px', opacity: 1 }, ...BOX.map(k => ({ [k]: cs[k] })))];
  el.style.overflow = 'hidden'; el.style.boxSizing = 'border-box';
  const a = el.animate(open ? frames : frames.slice().reverse(), { duration: ms, easing: EASE });
  el._fold = a; el._foldClosing = !open;
  const done = () => { el.style.overflow = ''; el.style.boxSizing = ''; el._fold = null; el._foldClosing = false; };
  a.onfinish = () => { const closed = el._foldClosing; done(); if (closed) el.hidden = true; };
  a.oncancel = done;
}
function reflow(el, mutate, ms = 180) {
  if (!el || !MOTION() || !el.animate) { if (mutate) mutate(); return; }
  const h0 = el.getBoundingClientRect().height;
  if (mutate) mutate();
  const h1 = el.getBoundingClientRect().height;
  if (Math.abs(h1 - h0) < 1 || getComputedStyle(el).display === 'contents') return;
  if (el._fold) el._fold.cancel();
  el.style.overflow = 'hidden'; el.style.boxSizing = 'border-box';
  const a = el.animate([{ height: h0 + 'px' }, { height: h1 + 'px' }], { duration: ms, easing: EASE });
  el._fold = a;
  a.onfinish = a.oncancel = () => { el.style.overflow = ''; el.style.boxSizing = ''; el._fold = null; };
}

const demo = (() => {
  const on = DEMO;
  const paint = () => {
    document.documentElement.toggleAttribute('data-demo', on);
    $$('[data-demo-toggle]').forEach(b => {
      b.setAttribute('aria-pressed', String(on));
      b.setAttribute('aria-label', on ? 'Demo mode is on, showing sample data. Leave demo mode' : 'Demo mode: show sample data instead of yours');
      b.title = on ? 'Demo mode is on: sample data' : 'Demo mode: sample data';
      const l = $('[data-demo-label]', b); if (l) l.textContent = on ? 'Demo on' : 'Demo';
    });
    const sub = $('#brand-sub'); if (sub && on) sub.textContent = 'Demo · sample data';
  };
  let busy = false;
  const set = async next => {
    if (EMBED) { try { if (parent.Kit && parent.Kit.demo) return parent.Kit.demo.set(next); } catch (e) {  } }
    if (busy || next === on) return;
    if (!next && !window.confirm('Leave demo mode? Your own numbers come back on screen.')) return;
    busy = true;
    try {
      const r = await fetch(next ? '/api/demo/start' : '/api/demo/stop', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
      if (!r.ok) throw new Error(`${r.status}`);
    } catch (e) { busy = false; window.alert(`Pepper couldn’t ${next ? 'start' : 'leave'} demo mode (${e.message}). Try again.`); return; }
    location.assign(SITE.home + location.hash.split('/')[0]);
    location.reload();
  };
  document.addEventListener('click', e => { if (e.target.closest('[data-demo-toggle]')) set(!on); });
  const check = () => { if (!busy && !SITE.repo && /(?:^|;\s*)pepper-demo=1(?:;|$)/.test(document.cookie) !== on && !EMBED) location.reload(); };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
  window.addEventListener('focus', check);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', paint); else paint();
  return { on, set, paint };
})();

const GROW = 'textarea.cell-text, textarea.wrap-text';
function growOne(t) { t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px'; }
function growText(scope) { $$(GROW, scope || document).forEach(growOne); }
if (!(window.CSS && CSS.supports && CSS.supports('field-sizing', 'content'))) {
  document.addEventListener('input', e => { if (e.target.matches && e.target.matches(GROW)) growOne(e.target); });
  const sizeAll = () => growText();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', sizeAll); else sizeAll();
}
document.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && e.target.matches && e.target.matches(GROW)) { e.preventDefault(); e.target.blur(); } });

(function navFolds() {
  const KEY = 'pepper-nav-folds';
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { return {}; } };
  const apply = animate => { const closed = load(); $$('[data-fold]').forEach(b => { const g = b.dataset.fold, open = !closed[g]; b.setAttribute('aria-expanded', String(open)); $$(`[data-group="${g}"]`).forEach(el => { if (animate) fold(el, open); else el.hidden = !open; }); }); };
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-fold]'); if (!b) return;
    const closed = load(); closed[b.dataset.fold] = b.getAttribute('aria-expanded') === 'true';
    if (!closed[b.dataset.fold]) delete closed[b.dataset.fold];
    try { localStorage.setItem(KEY, JSON.stringify(closed)); } catch (err) {  }
    apply(true);
  });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', apply); else apply();
})();

function mdToHtml(md) {
  const inline = t => esc(t).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  const out = []; let list = null;
  for (const raw of String(md || '').split('\n')) {
    const line = raw.trimEnd();
    const li = line.match(/^- (.*)/);
    if (li) { if (!list) list = []; list.push(`<li>${inline(li[1])}</li>`); continue; }
    if (list) { out.push(`<ul>${list.join('')}</ul>`); list = null; }
    if (!line.trim()) continue;
    const h = line.match(/^(#{1,3}) (.*)/);
    if (h) { if (h[1].length > 1) out.push(`<h${h[1].length + 1}>${inline(h[2])}</h${h[1].length + 1}>`); continue; }
    out.push(`<p>${inline(line)}</p>`);
  }
  if (list) out.push(`<ul>${list.join('')}</ul>`);
  return out.join('');
}

function journal(host, id, opts) {
  const o = opts || {};
  const card = (body, action) => `<div class="card journal-card"><div class="card-head"><div><h2>Journal</h2><p>Your notes on this decision, in Markdown</p></div>${action || ''}</div>${body}</div>`;
  let text = '';
  const view = () => { host.innerHTML = card(`<div class="md">${mdToHtml(text || 'No notes yet.')}</div>`, '<button type="button" class="btn sm" data-j-edit>Edit</button>'); host.querySelector('[data-j-edit]').addEventListener('click', edit); };
  const edit = () => {
    host.innerHTML = card(`<textarea class="md-edit" aria-label="Decision journal (Markdown)">${esc(text)}</textarea><p class="note-p">Markdown: ## for headings, - for list items, **bold**.</p>`,
      '<span class="head-actions"><button type="button" class="btn sm" data-j-cancel>Cancel</button><button type="button" class="btn sm primary" data-j-save>Save</button></span>');
    const ta = host.querySelector('textarea'); ta.focus();
    host.querySelector('[data-j-cancel]').addEventListener('click', view);
    host.querySelector('[data-j-save]').addEventListener('click', async () => {
      if (o.setStatus) o.setStatus('saving');
      try {
        const r = await fetch(`/api/data/notes/${id}`, { method: 'PUT', headers: { 'content-type': 'text/markdown' }, body: ta.value });
        if (!r.ok) throw new Error('Save failed: ' + r.status);
        text = ta.value; if (o.setStatus) o.setStatus('saved'); view();
      } catch (e) { if (o.setStatus) o.setStatus('error'); }
    });
  };
  const load = async () => {
    host.innerHTML = card('<p class="note-p">Loading…</p>');
    try {
      const r = await fetch(`/api/data/notes/${id}`, { cache: 'no-store' });
      if (!r.ok || !/markdown/.test(r.headers.get('content-type') || '')) throw new Error(`notes/${id}: ${r.status}`);
      text = await r.text(); view();
    } catch (e) {
      host.innerHTML = card('<p class="note-p" role="alert">Your notes couldn’t be loaded, so they can’t be edited yet.</p>', '<button type="button" class="btn sm" data-j-retry>Try again</button>');
      host.querySelector('[data-j-retry]').addEventListener('click', load);
    }
  };
  load();
}

if (!EMBED && !SITE.repo && window.HTMLScriptElement && HTMLScriptElement.supports && HTMLScriptElement.supports('speculationrules')) {
  const sr = document.createElement('script'); sr.type = 'speculationrules';
  sr.textContent = JSON.stringify({ prefetch: [{ where: { or: [{ href_matches: '/d/*' }, { href_matches: '/' }] }, eagerness: 'moderate' }] });
  document.head.appendChild(sr);
}

const keys = (() => {
  const cmds = [];
  const apple = /Mac|iPhone|iPad/.test(navigator.platform || '');
  const EDITABLE = 'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="range"]):not([type="file"]):not([type="color"]), textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="searchbox"], [role="combobox"], [role="spinbutton"]';
  const editable = t => t instanceof Element && (t.matches(EDITABLE) || !!t.closest('[contenteditable]:not([contenteditable="false"])'));
  const chordsOf = e => {
    if (e.isComposing) return [];
    const mods = []; if (e.metaKey || e.ctrlKey) mods.push('mod'); if (e.altKey) mods.push('alt'); if (e.shiftKey) mods.push('shift');
    const code = String(e.code || '').replace(/^(Key|Digit|Arrow)/, '').toLowerCase();
    if (!code || /^(shift|control|meta|alt|os)(left|right)?$/.test(code)) return [];
    const out = [mods.concat(code).join('+')];
    const k = (e.key || '').length === 1 && e.key !== ' ' ? e.key.toLowerCase() : '';
    if (k && k !== code) out.push(mods.filter(m => m !== 'shift').concat(k).join('+'));
    return out;
  };
  const bind = (chords, run, opts) => { const c = Object.assign({ chords: [].concat(chords), run }, opts || {}); cmds.push(c); return () => { const i = cmds.indexOf(c); if (i >= 0) cmds.splice(i, 1); }; };
  const dispatch = e => {
    if (e.defaultPrevented) return false;
    const chords = chordsOf(e); if (!chords.length) return false;
    const typing = editable(e.target), modified = chords.some(c => /(^|\+)(mod|alt)(\+|$)/.test(c));
    for (let i = cmds.length - 1; i >= 0; i--) {
      const c = cmds[i];
      if (c.enabled && !c.enabled()) continue;
      if (!modified && typing && !c.allowInInput) continue;
      if (e.repeat && !c.repeatable) continue;
      const chord = c.chords.find(x => chords.includes(x)); if (!chord) continue;
      if (c.run({ event: e, chord }) === false) continue;
      e.preventDefault(); return true;
    }
    return false;
  };
  const relayable = e => ({ code: e.code, key: e.key, metaKey: e.metaKey, ctrlKey: e.ctrlKey, altKey: e.altKey, shiftKey: e.shiftKey, repeat: e.repeat });
  const MOVES = /^(Arrow(Up|Down|Left|Right)|Home|End|PageUp|PageDown|Enter|Escape|Tab| )$/;
  window.addEventListener('keydown', e => {
    if (e.kbEcho) return;
    if (dispatch(e)) return;
    if (EMBED && MOVES.test(e.key || '') && pageKeys.owns()) return;
    if (EMBED && !editable(e.target) && !e.metaKey && !e.ctrlKey && !/^F\d/.test(e.key || '')) parent.postMessage({ pepper: 'key', e: relayable(e) }, location.origin);
    else if (EMBED && !editable(e.target) && (e.metaKey || e.ctrlKey) && /^Key[KBT]$/.test(e.code || '')) { e.preventDefault(); parent.postMessage({ pepper: 'key', e: relayable(e) }, location.origin); }
  });
  window.addEventListener('message', ev => {
    if (ev.origin !== location.origin || !ev.data || ev.data.pepper !== 'key') return;
    dispatch(Object.assign({ target: document.body, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, relayed: true }, ev.data.e));
  });
  const send = (frame, e) => { try { frame.contentWindow.postMessage({ pepper: 'key', e: relayable(e) }, location.origin); } catch (err) {  } };
  const NAMES = { mod: apple ? '⌘' : 'Ctrl', shift: '⇧', alt: apple ? '⌥' : 'Alt', up: '↑', down: '↓', left: '←', right: '→', enter: '↵', escape: 'esc', slash: '/' };
  const label = chord => chord.split('+').map(p => NAMES[p] || p.toUpperCase()).join(apple ? '' : '+');
  const cap = (chord, code) => `<kbd class="cap" data-code="${esc(code || chord.split('+').pop())}">${esc(label(chord))}</kbd>`;
  return { bind, dispatch, send, apple, label, cap, editable };
})();

const navCursor = (function navKeys() {
  if (EMBED || !$('.nav')) return null;
  const nav = $('.nav');
  const ring = document.createElement('span'); ring.className = 'nav-cursor'; ring.setAttribute('aria-hidden', 'true');
  const closing = g => !!(g && g._fold && g._fold.playState === 'running' && g._foldClosing);
  const rows = () => $$('.nav :is(a, button)').filter(el => el.offsetParent !== null && !el.closest('[hidden]') && !closing(el.closest('[data-group]')));
  let cur = null, lastKey = null, lastIndex = -1, shown = false;
  const keyOf = el => el.dataset.sim || el.dataset.period || el.dataset.planned || el.dataset.fold || el.dataset.view || el.dataset.tab || el.getAttribute('href') + '|' + el.textContent.trim();
  const draw = () => {
    if (!cur || !cur.isConnected || getComputedStyle(nav).display !== 'grid') { ring.removeAttribute('data-on'); shown = false; return; }
    if (!ring.isConnected) nav.appendChild(ring);
    const r = cur.getBoundingClientRect(), n = nav.getBoundingClientRect(), y = r.top - n.top + nav.scrollTop - nav.clientTop;
    if (!shown) ring.style.transition = 'none';
    ring.style.transform = `translateY(${y}px)`; ring.style.height = r.height + 'px';
    const hue = getComputedStyle(cur).getPropertyValue('--sh').trim(); if (hue) ring.style.setProperty('--k', hue); else ring.style.removeProperty('--k');
    ring.setAttribute('data-on', '');
    if (!shown) { void ring.offsetHeight; ring.style.transition = ''; shown = true; }
    if (y < nav.scrollTop + 4 || y + r.height > nav.scrollTop + nav.clientHeight - 4) nav.scrollTo({ top: y < nav.scrollTop ? Math.max(0, y - 12) : y + r.height - nav.clientHeight + 12, behavior: MOTION() ? 'smooth' : 'auto' });
  };
  let until = 0, raf = 0;
  const tick = () => { draw(); raf = performance.now() < until ? requestAnimationFrame(tick) : 0; };
  const follow = () => { draw(); until = performance.now() + 450; if (!raf) raf = requestAnimationFrame(tick); };
  const put = el => {
    $$('.nav [data-kb-cursor]').forEach(r => { if (r !== el) r.removeAttribute('data-kb-cursor'); });
    cur = el || null;
    if (!cur) { lastKey = null; draw(); return; }
    cur.setAttribute('data-kb-cursor', ''); lastKey = keyOf(cur); lastIndex = rows().indexOf(cur);
    cur.focus({ preventScroll: true });
    follow();
  };
  const drop = () => { if (cur && document.activeElement === cur) cur.blur(); put(null); };
  new MutationObserver(() => {
    if (cur && cur.isConnected) { follow(); return; }
    if (lastKey === null) return;
    const list = rows(), again = list.find(r => keyOf(r) === lastKey) || list[Math.min(lastIndex, list.length - 1)];
    if (again) put(again); else put(null);
  }).observe(nav, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'aria-expanded'] });
  window.addEventListener('resize', () => { if (cur) follow(); });
  const start = () => (cur && cur.isConnected ? cur : null) || rows().find(r => r.getAttribute('aria-current') === 'page' || r.getAttribute('aria-selected') === 'true')
    || $$('.nav .nav-toggle').find(t => t.matches('.nav-row:has(+ [data-group][hidden] [aria-current="page"]) > .nav-toggle')) || null;
  const owns = () => { if (nav.closest('[inert]')) return false; const a = document.activeElement; return !a || a === document.body || a.matches('iframe.sim-frame') || nav.contains(a); };
  const move = d => () => { if (!owns()) return false; const list = rows(); if (!list.length) return false; let i = list.indexOf(start()); i = i < 0 ? (d > 0 ? 0 : list.length - 1) : Math.min(list.length - 1, Math.max(0, i + d)); put(list[i]); return true; };
  const toggleOf = el => (el.matches('.nav-toggle') ? el : el.closest('[data-group]') ? $(`.nav .nav-toggle[data-fold="${el.closest('[data-group]').dataset.group}"]`) : null);
  keys.bind(['w', 'up'], move(-1), { repeatable: true });
  keys.bind(['s', 'down'], move(1), { repeatable: true });
  keys.bind(['shift+w', 'home'], () => (owns() && rows().length ? (put(rows()[0]), true) : false));
  keys.bind(['shift+s', 'end'], () => (owns() && rows().length ? (put(rows()[rows().length - 1]), true) : false));
  keys.bind(['a', 'left'], () => { if (!owns() || !cur) return false; const t = toggleOf(cur); if (!t) return false; if (t.getAttribute('aria-expanded') === 'true') t.click(); put(t); return true; });
  const pageRow = el => el.matches('a[href]:not([role="button"]):not(.nav-more):not([data-archived-toggle])');
  keys.bind(['d', 'right'], ({ event }) => {
    if (!owns()) return false;
    if (!cur) return event.repeat ? true : pageKeys.enter();
    if (cur.matches('.nav-toggle')) {
      if (cur.getAttribute('aria-expanded') !== 'true') { cur.click(); return true; }
      const g = $(`.nav [data-group="${cur.dataset.fold}"]`), first = g && rows().find(r => g.contains(r));
      if (first) put(first);
      return true;
    }
    if (!pageRow(cur) || event.repeat) return true;
    const row = cur, open = row.getAttribute('aria-current') === 'page';
    drop();
    if (open) pageKeys.enter(); else { row.click(); pageKeys.enterSoon(); }
    return true;
  }, { repeatable: true });
  keys.bind('enter', () => {
    if (!cur || !cur.isConnected || document.activeElement !== cur) return false;
    const opens = cur.matches('a[href]:not([role="button"]):not(.nav-more)');
    cur.click();
    if (opens) drop();
    return true;
  });
  keys.bind('escape', () => { if (cur) { drop(); return true; } return false; });
  nav.addEventListener('pointermove', e => { if (!cur || e.pointerType !== 'mouse') return; const r = e.target.closest && e.target.closest('.nav :is(a, button)'); if (r && r !== cur && rows().includes(r)) put(r); });
  document.addEventListener('pointerdown', e => { if (cur && !(e.target.closest && e.target.closest('.nav-cursor'))) put(null); }, true);
  document.addEventListener('focusin', e => { const r = e.target.closest && e.target.closest('.nav :is(a, button)'); if (r && r !== cur && e.target.matches(':focus-visible')) put(r); });
  document.addEventListener('focusout', e => {
    if (e.target !== cur) return;
    setTimeout(() => { if (cur && cur.isConnected && !nav.contains(document.activeElement)) put(null); }, 0);
  });
  return {
    take() { const r = start(); if (!r) return false; put(r); return true; },
    drop() { if (cur) drop(); },
    toward(dir) {
      const n = nav.getBoundingClientRect(); if (n.width < 1 || !rows().length) return false;
      if (!dir) return true;
      const p = ($('.sim-frame:not([hidden])') || $('#main') || document.body).getBoundingClientRect();
      return dir === 'left' ? n.right <= p.left + 8 : dir === 'up' ? n.bottom <= p.top + 8 : false;
    },
  };
})();

const pageKeys = (() => {
  const FOCUSABLE = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [tabindex], [contenteditable]:not([contenteditable="false"])';
  const ROWS = '.tbl-wrap, .ms, .hscroll';
  const HINT_BTN = '.lever .info-btn[data-hint]';
  const TEXT = 'input:not([type]), input[type="text"], input[type="search"], input[type="url"], input[type="tel"], input[type="password"], input[type="email"], input[type="number"], textarea, [contenteditable]:not([contenteditable="false"])';
  const ONE_LINE = 'input, textarea.cell-text, textarea.wrap-text';
  const BACK = { up: 'down', down: 'up', left: 'right', right: 'left' };
  const ARROW = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' };
  const roots = () => {
    const sh = $('.k-sheet:not(.out)'); if (sh) return [sh];
    const dr = $('.app > .insp.open'); if (dr) return [dr];
    return $$('.app > :is(.main, .sim-frame)').filter(el => !el.hidden && el.getClientRects().length);
  };
  const inPage = el => !!el && el.nodeType === 1 && roots().some(r => r !== el && r.contains(el));
  const seen = el => {
    if (el.closest('[hidden], [inert]')) return false;
    for (let d = el.closest('details:not([open])'); d; d = d.parentElement && d.parentElement.closest('details:not([open])')) { const s = d.querySelector(':scope > summary'); if (!s || !s.contains(el)) return false; }
    const r = el.getBoundingClientRect(); if (r.width < 1 || r.height < 1) return false;
    return el.checkVisibility ? el.checkVisibility({ visibilityProperty: true }) : getComputedStyle(el).visibility !== 'hidden';
  };
  const zoneOf = el => (el.closest('.insp') ? 'insp' : 'main');
  const stops = () => {
    const out = [];
    for (const root of roots()) {
      $$(ROWS, root).forEach(s => {
        const over = s.scrollWidth > s.clientWidth + 2 && !$(FOCUSABLE, s);
        if (over && !s.hasAttribute('tabindex')) { s.tabIndex = 0; s.setAttribute('data-kb-row', ''); }
        else if (!over && s.hasAttribute('data-kb-row')) { s.removeAttribute('tabindex'); s.removeAttribute('data-kb-row'); }
      });
      for (const el of $$(FOCUSABLE, root)) {
        const tab = el.isContentEditable && !el.hasAttribute('tabindex') ? 0 : el.tabIndex;
        if (tab < 0 || el.matches(':disabled, iframe') || el.matches(HINT_BTN) || !seen(el)) continue;
        out.push({ el, r: el.getBoundingClientRect(), zone: zoneOf(el) });
      }
    }
    return out;
  };

  const portOf = el => {
    for (let p = el && el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
      const o = getComputedStyle(p).overflowY;
      if ((o === 'auto' || o === 'scroll') && p.scrollHeight > p.clientHeight + 1) return p;
    }
    return null;
  };
  const stuck = () => { const t = $$('.tabs').find(x => inPage(x) && seen(x)); if (!t) return null; const se = document.scrollingElement || document.documentElement; return t.getBoundingClientRect().top <= 1 && se.scrollTop > 0 ? t : null; };
  const view = (port, el) => {
    let top = 0, bottom = innerHeight;
    if (port) { const q = port.getBoundingClientRect(); top = Math.max(top, q.top); bottom = Math.min(bottom, q.bottom); }
    const bar = !port && stuck(); if (bar && !(el && bar.contains(el))) top = Math.max(top, bar.getBoundingClientRect().bottom);
    return { top, bottom, h: Math.max(1, bottom - top) };
  };
  const canScroll = (port, s) => { const e = port || document.scrollingElement || document.documentElement; return s > 0 ? e.scrollTop + e.clientHeight < e.scrollHeight - 1 : e.scrollTop > 0; };
  const scrollStep = (port, dy) => (port || window).scrollBy({ top: dy, behavior: MOTION() ? 'smooth' : 'auto' });
  const mid = r => [(r.left + r.right) / 2, (r.top + r.bottom) / 2];
  const apart = (a, b) => { const [ax, ay] = mid(a), [bx, by] = mid(b); return Math.hypot(ax - bx, ay - by); };

  let goal = null, goalAxis = null, last = null;
  function pick(R, dir, list, row) {
    const v = dir === 'up' || dir === 'down', s = dir === 'down' || dir === 'right' ? 1 : -1;
    let best = null, low = Infinity;
    for (const c of list) {
      const r = c.r;
      const lead = v ? (s > 0 ? r.top - R.bottom : R.top - r.bottom) : (s > 0 ? r.left - R.right : R.left - r.right);
      let late = 0;
      if (lead < -2) {
        const m = (v ? r.top + r.bottom - R.top - R.bottom : r.left + r.right - R.left - R.right) / 2 * s;
        const far = v ? (s > 0 ? r.bottom - R.bottom : R.top - r.top) : (s > 0 ? r.right - R.right : R.left - r.left);
        if (m <= 4 || far <= 4) continue;
        late = 24;
      }
      const a0 = v ? Math.max(R.left, r.left) : Math.max(R.top, r.top), a1 = v ? Math.min(R.right, r.right) : Math.min(R.bottom, r.bottom);
      if (row && a1 - a0 < 2) continue;
      const lo = v ? r.left : r.top, hi = v ? r.right : r.bottom;
      const drift = goal == null ? 0 : goal < lo ? lo - goal : goal > hi ? goal - hi : 0;
      const score = Math.max(0, lead) + Math.max(0, a0 - a1) * (v ? 2.5 : 6) + drift * 0.3 + late;
      if (score < low) { low = score; best = c; }
    }
    return best;
  }
  function move(dir, e) {
    const from = here(); if (!from) return false;
    const v = dir === 'up' || dir === 'down', s = dir === 'down' || dir === 'right' ? 1 : -1;
    let list = stops().filter(c => c.el !== from && !c.el.contains(from) && !from.contains(c.el));
    const fport = portOf(from), fv = view(fport, from);
    let R = from.getBoundingClientRect();
    if (R.bottom < fv.top || R.top > fv.bottom) { const y = !v ? (fv.top + fv.bottom) / 2 : s > 0 ? fv.top : fv.bottom; R = { left: R.left, right: R.right, top: y, bottom: y }; }
    if (goalAxis !== (v ? 'x' : 'y')) { goalAxis = v ? 'x' : 'y'; goal = mid(R)[v ? 0 : 1]; }
    const choose = () => {
      const z = zoneOf(from), mine = list.filter(c => c.zone === z), other = list.filter(c => c.zone !== z), bar = dir === 'up' && stuck();
      if (v) return pick(R, dir, bar ? mine.filter(c => !bar.contains(c.el)) : mine) || (bar && pick(R, dir, mine)) || pick(R, dir, other);
      return pick(R, dir, mine, true) || pick(R, dir, other);
    };
    let to = (last && last.to === from && last.dir === BACK[dir] && list.find(c => c.el === last.from)) || choose();
    if (v) {
      const port = to ? portOf(to.el) : fport, pv = to ? view(port, to.el) : fv;
      const room = to ? (s > 0 ? to.r.top - pv.bottom : pv.top - to.r.bottom) : Infinity;
      if (room > pv.h * 0.6 && canScroll(port, s)) { scrollStep(port, s * pv.h * 0.6); return true; }
    }
    for (let n = 0; to && n < 6; n++) {
      if (go(to.el, dir)) { last = { from, to: to.el, dir }; return true; }
      list = list.filter(c => c !== to); to = choose();
    }
    if (!to && !e.repeat) leave(dir);
    return true;
  }

  let moving = false;
  const focusQuiet = el => { moving = true; try { el.focus({ preventScroll: true }); } finally { moving = false; } };
  const reveal = el => {
    const keep = el.style.scrollMargin;
    el.style.scrollMargin = '64px 24px 32px';
    try { el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: MOTION() ? 'smooth' : 'auto' }); } catch (err) {  }
    el.style.scrollMargin = keep;
  };
  const caret = (el, dir) => {
    try {
      if (el.isContentEditable) { const r = document.createRange(); r.selectNodeContents(el); r.collapse(dir === 'right'); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
      else if (el.selectionStart != null) { const n = dir === 'right' ? 0 : el.value.length; el.setSelectionRange(n, n); }
    } catch (err) {  }
  };
  function go(el, dir) {
    focusQuiet(el);
    if (document.activeElement !== el) return false;
    if (dir && el.matches(TEXT)) caret(el, dir);
    reveal(el);
    set(el, true);
    return true;
  }
  const atEnd = (el, dir) => {
    const v = dir === 'up' || dir === 'down', back = dir === 'up' || dir === 'left';
    if (el.isContentEditable) {
      const s = getSelection(); if (!s.rangeCount || !s.isCollapsed) return false;
      const r = s.getRangeAt(0), probe = document.createRange(); probe.selectNodeContents(el);
      if (back) probe.setEnd(r.startContainer, r.startOffset); else probe.setStart(r.endContainer, r.endOffset);
      return probe.toString().length === 0;
    }
    if (v && el.matches(ONE_LINE)) return true;
    if (el.selectionStart == null) return v;
    if (el.selectionStart !== el.selectionEnd) return false;
    return back ? el.selectionStart === 0 : el.selectionEnd === el.value.length;
  };
  const fire = el => { el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
  const stepSelect = (el, dir) => {
    let j = el.selectedIndex;
    do j += dir === 'right' ? 1 : -1; while (j >= 0 && j < el.options.length && el.options[j].disabled);
    if (j >= 0 && j < el.options.length) { el.selectedIndex = j; fire(el); }
  };
  const stepRange = (el, dir) => { const was = el.value; if (dir === 'right') el.stepUp(); else el.stepDown(); if (el.value !== was) fire(el); };
  const tabStep = (el, to, e) => {
    const tabs = $$('[role="tab"]', el.closest('[role="tablist"]')).filter(t => !t.matches(':disabled') && seen(t));
    const i = tabs.indexOf(el), j = to === 'home' ? 0 : to === 'end' ? tabs.length - 1 : i + (to === 'right' ? 1 : -1);
    if (j < 0 || j >= tabs.length) return !!e.repeat;
    last = null;
    if (j !== i) { tabs[j].click(); if (tabs[j].isConnected) go(tabs[j], null); }
    return true;
  };
  const rowStep = (el, dir) => {
    const s = dir === 'right' ? 1 : -1, max = el.scrollWidth - el.clientWidth;
    if (s > 0 ? el.scrollLeft >= max - 1 : el.scrollLeft <= 1) return false;
    el.scrollBy({ left: s * el.clientWidth * 0.6, behavior: MOTION() ? 'smooth' : 'auto' });
    return true;
  };

  let cur = null, curKey = '', curRect = null, curRoute = '', live = false;
  const memo = new Map();
  const route = () => location.pathname + location.hash;
  const keyOf = el => {
    if (el.id) return '#' + el.id;
    const near = el.parentElement && el.parentElement.closest('[id]');
    const data = Object.keys(el.dataset).filter(k => !/^(kb|pressed)/.test(k)).sort().map(k => `${k}=${el.dataset[k]}`).join('&');
    return `${near ? near.id : ''}>${el.tagName}|${el.getAttribute('role') || ''}|${el.getAttribute('name') || ''}|${data}|${data ? '' : (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 40)}`;
  };
  const find = (key, rect, list) => { const same = list.filter(c => keyOf(c.el) === key); if (rect) same.sort((a, b) => apart(a.r, rect) - apart(b.r, rect)); return same.length ? same[0].el : null; };
  const nearest = (rect, list) => { let best = null, d0 = 200; for (const c of list) { const d = apart(c.r, rect); if (d < d0) { d0 = d; best = c.el; } } return best; };
  const landing = (list = stops()) => {
    if (!list.length) return null;
    const m = memo.get(route()), back = m && find(m.key, m.rect, list); if (back) return back;
    const tab = list.find(c => c.el.matches('.nav-tabs [role="tab"][aria-selected="true"]')); if (tab) return tab.el;
    const body = list.filter(c => c.zone === 'main' && !c.el.closest('.page-head')), pool0 = body.length ? body : list;
    const inView = pool0.filter(c => c.r.bottom > 0 && c.r.top < innerHeight), pool = inView.length ? inView : pool0;
    const top = Math.min(...pool.map(c => c.r.top));
    return pool.filter(c => c.r.top < top + 8).sort((a, b) => a.r.left - b.r.left)[0].el;
  };
  const set = (el, slide) => {
    if (cur && cur !== el) cur.removeAttribute('data-kb-cur');
    cur = el; curKey = keyOf(el); curRect = el.getBoundingClientRect(); curRoute = route(); live = true;
    el.setAttribute('data-kb-cur', '');
    tint(); kick(slide); hint(el);
  };
  const off = () => {
    if (live && cur && cur.isConnected) memo.set(route(), { key: curKey, rect: curRect });
    if (cur) cur.removeAttribute('data-kb-cur');
    live = false; kick(false); hideHint();
  };
  const here = () => {
    if (live && cur && !cur.isConnected) { clearTimeout(checking); check(); }
    const a = document.activeElement;
    if (a && a !== document.body && inPage(a)) return a;
    return live && cur && cur.isConnected && (!a || a === document.body) && seen(cur) ? cur : null;
  };

  const ring = document.createElement('span'); ring.className = 'kb-ring'; ring.setAttribute('aria-hidden', 'true');
  let pos = null, slideTill = 0, raf = 0, t0 = 0;
  const box = () => {
    if (!live || !cur || !cur.isConnected) return null;
    const r = cur.getBoundingClientRect(), pad = 3; if (r.width < 1 || r.height < 1) return null;
    let x0 = r.left - pad, y0 = r.top - pad, x1 = r.right + pad, y1 = r.bottom + pad;
    for (let p = cur.parentElement; p && p !== document.body; p = p.parentElement) {
      const cs = getComputedStyle(p); if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
      const q = p.getBoundingClientRect();
      if (cs.overflowX !== 'visible') { x0 = Math.max(x0, q.left - pad); x1 = Math.min(x1, q.right + pad); }
      if (cs.overflowY !== 'visible') { y0 = Math.max(y0, q.top - pad); y1 = Math.min(y1, q.bottom + pad); }
    }
    const bar = stuck(); if (bar && !bar.contains(cur)) y0 = Math.max(y0, bar.getBoundingClientRect().bottom);
    x0 = Math.max(x0, 0); y0 = Math.max(y0, 0); x1 = Math.min(x1, innerWidth); y1 = Math.min(y1, innerHeight);
    if (x1 - x0 < 4 || y1 - y0 < 4) return null;
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0, rad: Math.min((y1 - y0) / 2, (parseFloat(getComputedStyle(cur).borderTopLeftRadius) || 0) + pad) };
  };
  const paint = () => {
    raf = 0;
    const T = box();
    if (!T) {
      if (live && cur && !cur.isConnected) { clearTimeout(checking); check(); if (live && cur && cur.isConnected) return; }
      ring.removeAttribute('data-on'); pos = null;
      if (live && cur && performance.now() < slideTill + 400) raf = requestAnimationFrame(paint);
      return;
    }
    if (!ring.isConnected) document.body.appendChild(ring);
    const now = performance.now(), P = ['x', 'y', 'w', 'h'];
    if (!pos || !MOTION() || now > slideTill) pos = Object.assign({}, T);
    else { const f = 1 - Math.exp(-Math.max(8, now - t0) / 60); P.forEach(p => { pos[p] += (T[p] - pos[p]) * f; }); }
    t0 = now;
    ring.style.transform = `translate(${pos.x.toFixed(1)}px, ${pos.y.toFixed(1)}px)`;
    ring.style.width = pos.w.toFixed(1) + 'px'; ring.style.height = pos.h.toFixed(1) + 'px'; ring.style.borderRadius = T.rad.toFixed(1) + 'px';
    ring.toggleAttribute('data-wide', T.w * T.h > 60000);
    if (!ring.hasAttribute('data-on')) ring.setAttribute('data-on', '');
    if (hintLv) placeHint();
    if (now < slideTill || P.some(p => Math.abs(T[p] - pos[p]) > 0.4)) raf = requestAnimationFrame(paint);
  };
  function kick(slide) { if (slide) { slideTill = performance.now() + 480; t0 = performance.now(); } if (!raf) raf = requestAnimationFrame(paint); }
  let hintLv = null, hintT = 0;
  const tipEl = () => document.getElementById('tip');
  const ours = tip => !!tip && !tip.hidden && !!$('[data-kb-hint]', tip);
  const hintOf = el => {
    const lv = el && el.closest('.lever'), b = lv && lv.querySelector('.info-btn[data-hint]'), p = b && document.getElementById(b.dataset.hint);
    return p && p.hidden && p.textContent.trim() ? { lv, text: p.textContent.trim() } : null;
  };
  function placeHint() {
    const tip = tipEl(); if (!ours(tip) || !hintLv) return;
    if (!hintLv.isConnected) { hideHint(); return; }
    const r = hintLv.getBoundingClientRect(), tw = tip.offsetWidth, th = tip.offsetHeight, panel = hintLv.closest('.insp'), pl = panel ? panel.getBoundingClientRect().left : 0;
    let left = r.left, top = r.bottom + 8;
    if (panel && pl - tw - 12 >= 8) { left = pl - tw - 12; top = r.top; }
    else if (top + th > innerHeight - 8) top = r.top - th - 8;
    tip.style.left = Math.max(8, Math.min(left, innerWidth - tw - 8)) + 'px';
    tip.style.top = Math.max(8, Math.min(top, innerHeight - th - 8)) + 'px';
  }
  const showHint = h => {
    const tip = tipEl(); if (!tip) return;
    hintLv = h.lv;
    tip.innerHTML = `<div class="tip-p" data-kb-hint>${esc(h.text)}</div>`; tip.hidden = false;
    tip.style.zIndex = '56';
    placeHint();
  };
  function hideHint() {
    clearTimeout(hintT); hintLv = null;
    const tip = tipEl(); if (ours(tip)) { tip.hidden = true; tip.style.zIndex = ''; }
  }
  function hint(el) {
    clearTimeout(hintT);
    const h = hintOf(el), tip = tipEl();
    if (!h) { hideHint(); return; }
    if (ours(tip)) { if (h.lv !== hintLv) showHint(h); else placeHint(); return; }
    hintLv = null;
    hintT = setTimeout(() => { const now = live && cur && hintOf(cur); if (now && now.lv === h.lv) showHint(now); }, 160);
  }
  function tint() {
    let hue = '';
    try { const doc = EMBED ? parent.document : document, row = doc.querySelector('.nav [aria-current="page"]'); if (row) hue = getComputedStyle(row).getPropertyValue('--sh').trim(); } catch (err) {  }
    if (hue) ring.style.setProperty('--k', hue); else ring.style.removeProperty('--k');
  }

  let checking = 0;
  const check = () => {
    checking = 0;
    if (!live || !cur) return;
    if (cur.isConnected && seen(cur)) { kick(false); return; }
    const a = document.activeElement;
    if (a && a !== document.body && a !== cur) { if (inPage(a)) set(a, true); else off(); return; }
    const list = stops(), again = find(curKey, curRect, list) || (route() === curRoute ? nearest(curRect, list) : null) || landing(list);
    if (!again) { off(); return; }
    goalAxis = null; last = null;
    focusQuiet(again); set(again, true);
  };
  new MutationObserver(() => { if (live && !checking) checking = setTimeout(check, 0); })
    .observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'class', 'inert'] });
  document.addEventListener('scroll', () => { if (live) kick(false); }, { capture: true, passive: true });
  window.addEventListener('resize', () => { if (live) kick(false); });
  document.addEventListener('focusin', e => {
    if (moving) return;
    const t = e.target;
    if (inPage(t)) { if (t !== cur && t.matches(':focus-visible')) { goalAxis = null; last = null; set(t, live); } }
    else if (live) off();
  });
  document.addEventListener('pointerdown', () => { if (live) off(); }, true);
  window.addEventListener('blur', () => setTimeout(() => { if (live && !document.hasFocus()) off(); }, 0));

  const enter = () => {
    const f = !EMBED && $('.sim-frame:not([hidden])');
    if (f) { try { f.focus(); f.contentWindow.postMessage({ pepper: 'nav', act: 'enter' }, location.origin); return true; } catch (err) { return false; } }
    const el = landing(); if (!el) return false;
    if (navCursor) navCursor.drop();
    goalAxis = null; last = null;
    go(el, null);
    return true;
  };
  let hashes = 0, soon = 0;
  window.addEventListener('hashchange', () => { hashes++; });
  const enterSoon = () => {
    const id = ++soon, h0 = hashes, t0 = performance.now();
    const ready = () => {
      if (hashes === h0) return false;
      const m = location.hash.match(/^#sim\/([^/]+)/), f = m && $$('.sim-frame').find(x => (x.getAttribute('src') || '').indexOf(SITE.dashboard(m[1])) === 0);
      if (f) { try { return !f.hidden && f.contentDocument.readyState === 'complete' && !!(f.contentWindow.Kit && f.contentWindow.Kit.pageKeys); } catch (err) { return false; } }
      return !!landing();
    };
    const tick = () => { if (id !== soon || performance.now() - t0 > 5000) return; if (ready()) enter(); else requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  };
  const leave = dir => {
    if ($('.app > .insp.open') || $('.k-sheet:not(.out)')) return false;
    if (EMBED) { parent.postMessage({ pepper: 'nav', act: 'exit', dir: dir || null }, location.origin); return true; }
    if (!navCursor || !navCursor.toward(dir)) return false;
    off(); navCursor.take();
    return true;
  };
  window.addEventListener('message', ev => {
    if (ev.origin !== location.origin || !ev.data || ev.data.pepper !== 'nav') return;
    if (EMBED && ev.source === parent && ev.data.act === 'enter') enter();
    else if (!EMBED && ev.data.act === 'exit' && navCursor && $$('.sim-frame').some(f => f.contentWindow === ev.source) && navCursor.toward(ev.data.dir)) navCursor.take();
  });
  const onTab = t => { if (live && cur && cur.matches('[role="tab"]') && t.isConnected) go(t, null); };

  const arrow = dir => ({ event: e }) => {
    if (e.relayed) return false;
    const el = here(); if (!el) return false;
    const focused = document.activeElement === el, letter = !/^Arrow/.test(e.code || ''), side = dir === 'left' || dir === 'right';
    if (letter && focused && keys.editable(el)) return false;
    if (letter && focused) {
      const echo = new KeyboardEvent('keydown', { key: ARROW[dir], code: ARROW[dir], bubbles: true, cancelable: true });
      echo.kbEcho = true; el.dispatchEvent(echo);
      if (echo.defaultPrevented) return true;
    }
    if (focused) {
      if (el.matches(TEXT)) { if (!atEnd(el, dir)) return false; }
      else if (el.type === 'range') { if (side) { if (letter) stepRange(el, dir); return letter; } }
      else if (el.tagName === 'SELECT') { if (side) { stepSelect(el, dir); return true; } }
      else if (/^(date|time|datetime-local|month|week)$/.test(el.type)) { if (side) return false; }
      else if (side && el.matches('[role="tab"]') && el.closest('[role="tablist"]')) { if (tabStep(el, dir, e)) return true; }
      else if (side && el.hasAttribute('data-kb-row')) { if (rowStep(el, dir) || e.repeat) return true; }
      else if (side && el.classList.contains('kb-scrub')) return true;
    }
    return move(dir, e);
  };
  [['w', 'up'], ['s', 'down'], ['a', 'left'], ['d', 'right']].forEach(([k, dir]) => keys.bind([k, dir], arrow(dir), { allowInInput: true, repeatable: true }));
  keys.bind(['home', 'end'], ({ event: e, chord }) => { const el = here(); return !!el && document.activeElement === el && el.matches('[role="tab"]') && !!el.closest('[role="tablist"]') && tabStep(el, chord, e); });
  keys.bind('enter', () => {
    const el = here(); if (!el) return false;
    if (document.activeElement !== el) { go(el, null); return true; }
    if (el.tagName === 'SELECT') { try { el.showPicker(); return true; } catch (err) { return false; } }
    if (el.matches('input[type="checkbox"], input[type="radio"]')) { el.click(); return true; }
    return false;
  }, { allowInInput: true });
  keys.bind('escape', () => {
    const el = here(); if (!el) return false;
    if (document.activeElement === el && keys.editable(el)) { el.blur(); if (!live) set(el, false); return true; }
    off();
    if (document.activeElement && document.activeElement !== document.body && inPage(document.activeElement)) document.activeElement.blur();
    leave(null);
    return true;
  }, { allowInInput: true });

  return { enter, enterSoon, onTab, owns: () => !!here() };
})();

(function tabKeys() {
  const step = d => {
    const all = $$('[role="tab"]').filter(t => t.offsetParent !== null), row = all.filter(t => t.closest('.nav-tabs')), tabs = row.length ? row : all;
    if (!tabs.length) return false;
    const i = tabs.findIndex(t => t.getAttribute('aria-selected') === 'true'), t = tabs[(i + d + tabs.length) % tabs.length];
    t.click(); pageKeys.onTab(t);
    return true;
  };
  const run = d => ({ event }) => { const f = !EMBED && $('.sim-frame:not([hidden])'); if (f && !event.relayed) { keys.send(f, event); return true; } return step(d); };
  keys.bind('q', run(-1)); keys.bind('e', run(1));
})();

const modal = (scrim, open, keep) => {
  const app = scrim.closest('.app') || $('.app'), live = new Set([scrim].concat(keep || []));
  [...(app ? app.children : []), ...$$('body > :is(.pn-bar, .pn-shade, .pn-peek)')].forEach(el => { if (!live.has(el)) el.inert = open; });
  if (open) { clearTimeout(scrim._out); scrim.classList.remove('out'); scrim.hidden = false; return; }
  if (scrim.hidden || scrim.classList.contains('out')) return;
  if (!MOTION()) { scrim.hidden = true; return; }
  scrim.classList.add('out');
  scrim._out = setTimeout(() => { scrim.hidden = true; scrim.classList.remove('out'); }, 240);
};

const inspPanel = (() => {
  const el = id => document.getElementById(id);
  let drawer = false;
  const sync = () => {
    const insp = el('insp'), scrim = el('insp-scrim'); if (!insp || !scrim) return;
    const was = insp.classList.contains('open');
    insp.classList.toggle('open', drawer);
    el('insp-toggle').setAttribute('aria-expanded', String(drawer));
    modal(scrim, drawer, [insp]);
    if (EMBED && was !== drawer) parent.postMessage({ pepper: 'drawer', open: drawer }, location.origin);
  };
  const set = (open, focus = true) => {
    drawer = !!open;
    sync();
    if (open && EMBED) {
      try { const f = window.frameElement; if (f && f.getBoundingClientRect().bottom > parent.innerHeight + 1) f.scrollIntoView({ block: 'end', behavior: MOTION() ? 'smooth' : 'auto' }); } catch (e) {  }
    }
    if (!focus) return;
    if (open) el('insp-close').focus({ preventScroll: true });
    else el('insp-toggle').focus({ preventScroll: true });
  };
  const init = () => {
    if (!el('insp')) return;
    sync();
    document.addEventListener('click', e => {
      if (e.target.closest('#insp-toggle')) set(el('insp-toggle').getAttribute('aria-expanded') !== 'true');
      else if (e.target.closest('#insp-close, #insp-scrim')) set(false);
    });
    keys.bind('escape', () => { set(false); return true; }, { allowInInput: true, enabled: () => drawer });
    if (EMBED) {
      window.addEventListener('blur', () => { try { if (drawer && parent.document.hasFocus()) set(false, false); } catch (e) {  } });   
      window.addEventListener('message', ev => { if (ev.origin === location.origin && ev.data && ev.data.pepper === 'drawer' && ev.data.act === 'close' && drawer) set(false, !!ev.data.focus); });
    }
  };
  if (el('insp') || document.readyState !== 'loading') init(); else document.addEventListener('DOMContentLoaded', init);
  return { set, isOpen: () => drawer };
})();

(function sideToggle() {
  if (EMBED || !$('.nav')) return;
  const KEY = 'pepper-side';
  const apply = rail => { if (rail) document.documentElement.setAttribute('data-side', 'rail'); else document.documentElement.removeAttribute('data-side'); };
  const read = () => { try { return localStorage.getItem(KEY) === 'rail'; } catch (e) { return false; } };
  const set = rail => { try { localStorage.setItem(KEY, rail ? 'rail' : 'full'); } catch (e) {  } apply(rail); };
  const label = () => $$('.nav > a, .nav .nav-toggle').forEach(el => { if (!el.title) el.title = el.textContent.trim(); });
  apply(read());
  keys.bind('mod+b', () => { set(!read()); return true; });
  document.addEventListener('click', e => {
    if (!read()) return;
    const t = e.target.closest('.nav .nav-toggle, .side .brand'); if (!t) return;
    e.preventDefault(); e.stopImmediatePropagation(); set(false);
  }, true);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', label); else label();
})();

const help = (() => {
  let el = null;
  const side = !!$('.nav'), ROWS = [
    ...(side ? [[['w', 'up'], ['s', 'down'], 'Up and down the sidebar or a page'], [['d', 'right'], null, 'Into a section or page, then across it'],
      [['a', 'left'], null, 'Back across, out of a page; folds a section'], [['enter'], null, 'Open or press what’s highlighted']] : []),
    [['q'], ['e'], 'Previous or next tab'], [['mod+k'], null, 'Search your money, ask how much, or go anywhere'],
    ...(side ? [[['mod+b'], null, 'Collapse or expand the sidebar']] : []),
    [['shift+slash'], null, 'This sheet'], [['escape'], null, 'Close, or step out of a field or page'],
  ];
  const caps = (list, codes) => list.map((c, i) => keys.cap(c === 'shift+slash' ? '?' : c, codes ? codes[i] : null)).join('<span class="or">or</span>');
  const build = () => {
    el = document.createElement('div'); el.className = 'help-scrim'; el.hidden = true;
    el.innerHTML = `<div class="help" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts"><h2>Keyboard</h2><p>Keys are positions, so they stay put on any layout. They never fire while you type.</p><div class="help-grid">${ROWS.map(([a, b, text]) => `<div class="help-row"><span class="keys">${caps(a, a[0] === 'shift+slash' ? ['slash'] : null)}${b ? `<span class="or">·</span>${caps(b)}` : ''}</span><span>${esc(text)}</span></div>`).join('')}</div><p class="help-note">In a page, ← → go to what you’re on first: they move a tab row, set a slider, step a list’s choices, move a field’s caret to its end, and read a chart point by point. ↑ ↓ always move on. An input’s ⓘ shows as you land on the input.</p></div>`;
    el.addEventListener('click', e => { if (e.target === el) close(); });
    document.body.appendChild(el);
  };
  const open = () => { if (!el) build(); el.hidden = false; $('.help', el).focus && ($('.help', el).tabIndex = -1, $('.help', el).focus()); };
  const close = () => { if (el) el.hidden = true; };
  const isOpen = () => !!el && !el.hidden;
  if (!EMBED) {
    keys.bind(['shift+slash', '?'], () => { if (isOpen()) close(); else open(); return true; });
    keys.bind('escape', () => { if (!isOpen()) return false; close(); return true; });
  }
  const press = (e, on) => { if (!isOpen()) return; const code = String(e.code || '').replace(/^(Key|Digit|Arrow)/, '').toLowerCase(); $$(`[data-code="${code}"]`, el).forEach(k => k.toggleAttribute('data-pressed', on)); };
  window.addEventListener('keydown', e => press(e, true), true); window.addEventListener('keyup', e => press(e, false), true);
  return { open, close, isOpen };
})();

const palette = (() => {
  let el = null, input = null, list = null, items = [], shown = [], sel = 0, source = null, search = null;
  const groupOf = a => { const g = a.closest('[data-group]'); return !g ? 'Pages' : g.dataset.group === 'simulations' ? 'Simulations' : g.dataset.group === 'budget' ? 'Budget' : g.dataset.group === 'planned' ? 'Planned' : 'Pages'; };
  const gather = () => {
    const out = [];
    $$('.side a.nv[href]').forEach(a => { const text = [...a.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim(); if (text) out.push({ group: 'Pages', text, hint: a.getAttribute('aria-current') === 'page' ? 'open' : '', run: () => a.click() }); });
    const nav = $('.nav');
    if (nav) $$('a[href]', nav).forEach(a => { if (a.getAttribute('href') === '#' || a.matches('.nav-more')) return; const t = $('span:last-of-type', a); const text = (t ? t.textContent : a.textContent).trim(); if (!text) return; const hint = a.classList.contains('archived') ? 'archived' : a.classList.contains('planned') ? 'planned' : a.classList.contains('nav-add') ? '' : ''; out.push({ group: groupOf(a), text, hint, run: () => a.click() }); });
    const frame = !EMBED && $('iframe.sims-frame'), tabDoc = frame ? frame.contentDocument : document;
    if (tabDoc) $$('[role="tab"]', tabDoc).forEach(t => { if (t.offsetParent === null) return; out.push({ group: 'Tabs', text: t.textContent.trim(), hint: t.getAttribute('aria-selected') === 'true' ? 'open' : '', run: () => t.click() }); });
    const refresh = $('[data-refresh]'); if (refresh) out.push({ group: 'Actions', text: 'Refresh', hint: '', run: () => refresh.click() });
    out.push({ group: 'Actions', text: demo.on ? 'Leave demo mode' : 'Demo mode: show sample data', hint: demo.on ? 'on' : '', run: () => demo.set(!demo.on) });
    out.push({ group: 'Actions', text: 'Keyboard shortcuts', hint: '?', run: () => help.open() });
    const ORDER = ['Pages', 'Simulations', 'Budget', 'Planned', 'Tabs', 'Actions'];
    return out.map((it, i) => [ORDER.indexOf(it.group), i, it]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(x => x[2]);
  };
  const build = () => {
    el = document.createElement('div'); el.className = 'pal-scrim'; el.hidden = true;
    el.innerHTML = `<div class="pal" role="dialog" aria-modal="true" aria-label="Commands"><div class="pal-in"><span class="pal-prompt" aria-hidden="true">&gt;</span><input class="pal-q" type="text" aria-label="Search Pepper" autocomplete="off" spellcheck="false"><kbd class="cap">esc</kbd></div><div class="pal-list" role="listbox"></div><div class="pal-foot"><span>↑↓ move</span><span>↵ open</span><span>1–9 jump</span><span>? keys</span></div></div>`;
    input = $('.pal-q', el); list = $('.pal-list', el);
    el.addEventListener('click', e => { if (e.target === el) close(); });
    input.addEventListener('input', () => { sel = 0; render(); });
    list.addEventListener('click', e => { const r = e.target.closest('.pal-row'); if (r) pick(+r.dataset.i); });
    list.addEventListener('mousemove', e => { const r = e.target.closest('.pal-row'); if (r && +r.dataset.i !== sel) { sel = +r.dataset.i; mark(); } });
    document.body.appendChild(el);
  };
  const filter = q => { q = q.toLowerCase(); if (!q) return items.map(it => Object.assign({ rank: 0 }, it)); const score = it => { const t = it.text.toLowerCase(); return t.startsWith(q) ? 0 : t.includes(q) ? 1 : (it.group + ' ' + it.hint).toLowerCase().includes(q) ? 2 : -1; }; return items.map(it => Object.assign({ rank: score(it) }, it)).filter(it => it.rank >= 0); };
  const RECENT = 'pepper-pal-recent';
  const recent = () => { try { return JSON.parse(localStorage.getItem(cacheKey(RECENT))) || []; } catch (e) { return []; } };
  const remember = q => { try { localStorage.setItem(cacheKey(RECENT), JSON.stringify([q].concat(recent().filter(x => x !== q)).slice(0, 5))); } catch (e) {  } };
  const again = q => ({ group: 'Recent', rank: -2, text: q, stay: true, run: () => { input.value = q; sel = 0; render(); } });
  const results = q => {
    const found = search ? search(q).map(it => Object.assign({ found: true }, it)) : [];
    const all = (search && !q ? recent().map(again) : []).concat(filter(q), found), best = new Map(), first = new Map();
    all.forEach((it, i) => { best.set(it.group, Math.min(it.rank, best.has(it.group) ? best.get(it.group) : Infinity)); if (!first.has(it.group)) first.set(it.group, i); });
    return all.map((it, i) => [it, i]).sort((a, b) => best.get(a[0].group) - best.get(b[0].group) || first.get(a[0].group) - first.get(b[0].group) || a[0].rank - b[0].rank || a[1] - b[1]).map(x => x[0]);
  };
  const icon = it => (it.icon && root.UI ? root.UI.circ(it.icon.key, it.icon.glyph, false, it.icon.logo) : '');
  const row = (it, i, keyed) => `<button type="button" class="pal-row${it.sub ? ' two' : ''}" role="option" data-i="${i}" aria-selected="${i === sel}"><span class="pal-k">${keyed && i < 9 ? i + 1 : ''}</span>${icon(it)}<span class="pal-t"><span class="pal-n">${esc(it.text)}</span>${it.sub ? `<span class="pal-s">${esc(it.sub)}</span>` : ''}</span>${it.hint ? `<small>${esc(it.hint)}</small>` : ''}${it.amt ? `<span class="pal-a${it.tone === 'good' || it.tone === 'bad' ? ' ' + it.tone : ''}">${esc(it.amt)}</span>` : ''}<span class="pal-enter">↵</span></button>`;
  const render = () => {
    const q = input.value.trim();
    shown = results(q); sel = Math.min(sel, Math.max(0, shown.length - 1));
    if (!shown.length) { list.innerHTML = '<div class="pal-empty">Nothing matches.</div>'; return; }
    let g = null, html = '';
    shown.forEach((it, i) => { if (it.group !== g) { g = it.group; html += `<div class="pal-h">${esc(g)}</div>`; } html += row(it, i, !q); });
    list.innerHTML = html; scrollSel();
  };
  const mark = () => { $$('.pal-row', list).forEach(r => r.setAttribute('aria-selected', String(+r.dataset.i === sel))); scrollSel(); };
  const scrollSel = () => { const r = $(`.pal-row[data-i="${sel}"]`, list); if (r && r.scrollIntoView) r.scrollIntoView({ block: 'nearest' }); };
  const pick = i => {
    const it = shown[i], q = input.value.trim();
    if (!it) return;
    if (it.stay) { it.run(); return; }
    if (q && it.found) remember(q);
    close(); it.run();
  };
  const open = q => { if (!el) build(); items = gather(); search = source ? source() : null; input.placeholder = search ? 'Search, or go to a page' : 'Where to, or what to do'; input.value = q || ''; sel = 0; render(); el.hidden = false; input.focus(); };
  const close = () => { if (el) el.hidden = true; search = null; shown = []; if (input && document.activeElement === input) input.blur(); };
  const isOpen = () => !!el && !el.hidden;
  if (!EMBED) keys.bind('mod+k', () => { if (isOpen()) close(); else open(); return true; });
  const when = { enabled: isOpen, allowInInput: true };
  keys.bind('escape', () => { close(); return true; }, when);
  keys.bind(['down', 'mod+j'], () => { if (shown.length) { sel = (sel + 1) % shown.length; mark(); } return true; }, Object.assign({ repeatable: true }, when));
  keys.bind(['up', 'mod+k'], () => { if (shown.length) { sel = (sel - 1 + shown.length) % shown.length; mark(); } return true; }, Object.assign({ repeatable: true }, when));
  keys.bind('enter', () => { pick(sel); return true; }, when);
  keys.bind(['1', '2', '3', '4', '5', '6', '7', '8', '9'], ({ chord }) => { if (input.value.trim()) return false; pick(+chord - 1); return true; }, when);
  return { open, close, isOpen, pick, source: f => { source = f; } };
})();

(function navRail() {
  const nav = $('.nav'); if (!nav || EMBED) return;
  const rail = document.createElement('span'); rail.className = 'nav-rail'; rail.setAttribute('aria-hidden', 'true'); nav.appendChild(rail); nav.classList.add('railed');
  const target = () => $$('.nav [aria-current="page"]').find(x => x.offsetParent !== null && !x.closest('[hidden]')) || $$('.nav .nav-toggle').find(t => t.matches('.nav-row:has(+ [data-group][hidden] [aria-current="page"]) > .nav-toggle')) || null;
  const fades = () => { const more = nav.scrollHeight > nav.clientHeight + 1; nav.toggleAttribute('data-fade-top', more && nav.scrollTop > 2); nav.toggleAttribute('data-fade-bottom', more && nav.scrollTop + nav.clientHeight < nav.scrollHeight - 2); };
  let shown = false, last = null;
  const born = performance.now();
  const place = () => {
    const t = target();
    if (!t || getComputedStyle(nav).display !== 'grid') { rail.style.opacity = '0'; shown = false; last = null; return; }
    const r = t.getBoundingClientRect(), n = nav.getBoundingClientRect(), y = r.top - n.top + nav.scrollTop - nav.clientTop;
    const settle = !shown || performance.now() - born < 1200;
    if (settle) rail.style.transition = 'none';
    rail.style.transform = `translateY(${y}px)`; rail.style.height = r.height + 'px'; rail.style.opacity = '1';
    if (settle) { void rail.offsetHeight; rail.style.transition = ''; shown = true; }
    fades();
    if (t !== last) {
      const first = last === null; last = t;
      if (nav.scrollHeight > nav.clientHeight + 1 && (y < nav.scrollTop + 8 || y + r.height > nav.scrollTop + nav.clientHeight - 8)) nav.scrollTo({ top: Math.max(0, y - (nav.clientHeight - r.height) / 2), behavior: first || !MOTION() ? 'auto' : 'smooth' });
    }
  };
  let until = 0, raf = 0;
  const tick = () => { place(); raf = performance.now() < until ? requestAnimationFrame(tick) : 0; };
  const kick = () => { place(); until = performance.now() + 450; if (!raf) raf = requestAnimationFrame(tick); };
  new MutationObserver(kick).observe(nav, { attributes: true, attributeFilter: ['aria-current', 'hidden', 'class', 'aria-expanded'], childList: true, subtree: true });
  if (window.ResizeObserver) new ResizeObserver(kick).observe(nav);
  window.addEventListener('resize', kick);
  nav.addEventListener('scroll', fades, { passive: true });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(kick);
  place();
})();

(function headHeight() {
  const head = $('.page-head'), main = $('#main');
  if (!head || !main || !window.ResizeObserver) return;
  new ResizeObserver(() => main.style.setProperty('--head-h', head.offsetHeight + 'px')).observe(head);
})();

const PHONE = window.matchMedia ? matchMedia('(max-width: 600px)') : { matches: false, addEventListener() {} };

const HS = new Map();
function hsMark(el) {
  el.toggleAttribute('data-more-start', el.scrollLeft > 2);
  el.toggleAttribute('data-more-end', el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
}
function hsInit(el) {
  if (el._hs) return hsMark(el);
  el._hs = true;
  const k = el.getAttribute('data-hscroll');
  if (k && HS.has(k)) el.scrollLeft = HS.get(k);
  else if (el.scrollWidth > el.clientWidth + 2) {
    const items = Array.from(el.children), on = items.filter(c => c.matches('[aria-current="page"], [aria-selected="true"], [aria-pressed="true"]'));
    if (on.length && on.length < items.length) {
      const r = on[0].getBoundingClientRect(), b = el.getBoundingClientRect();
      if (r.right > b.right - 32) el.scrollLeft += r.right - (b.right - 32);
    }
  }
  hsMark(el);
}
const hsAll = () => $$('.hscroll').forEach(hsInit);
document.addEventListener('scroll', e => {
  const t = e.target;
  if (!t || !t.classList || !t.classList.contains('hscroll')) return;
  hsMark(t);
  const k = t.getAttribute('data-hscroll'); if (k) HS.set(k, t.scrollLeft);
}, true);
new MutationObserver(muts => {
  for (const m of muts) for (const n of m.addedNodes) {
    if (n.nodeType !== 1 || n.namespaceURI !== 'http://www.w3.org/1999/xhtml') continue;
    if (n.classList.contains('hscroll')) hsInit(n);
    if (n.firstElementChild) $$('.hscroll', n).forEach(hsInit);
  }
}).observe(document.documentElement, { childList: true, subtree: true });
window.addEventListener('resize', hsAll);
if (document.fonts && document.fonts.ready) document.fonts.ready.then(hsAll).catch(() => {});

let SH = null;
function sheet(o) {
  if (SH) SH.close(true);
  const scrim = document.createElement('div'); scrim.className = 'k-scrim';
  const el = document.createElement('div'); el.className = 'k-sheet' + (o.cls ? ' ' + o.cls : '');
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', o.title || '');
  if (o.hue) el.style.setProperty('--h', o.hue);
  el.innerHTML = `<div class="k-grab" aria-hidden="true"></div><header class="k-sh-h"><div class="k-sh-t"><b>${esc(o.title || '')}</b>${o.sub ? `<small>${esc(o.sub)}</small>` : ''}</div><button type="button" class="k-x" aria-label="Close">×</button></header><div class="k-sh-b"></div>`;
  const body = $('.k-sh-b', el);
  if (o.body && o.body.nodeType) body.append(o.body); else if (o.body) body.innerHTML = o.body;
  const back = document.activeElement;
  document.body.append(scrim, el);
  document.documentElement.setAttribute('data-k-sheet', '');
  let shut = false;
  const close = now => {
    if (shut) return;
    shut = true;
    if (SH && SH.el === el) SH = null;
    if (!SH) document.documentElement.removeAttribute('data-k-sheet');
    if (o.onClose) o.onClose();
    const gone = () => { el.remove(); scrim.remove(); };
    if (now === true || !MOTION()) gone();
    else { el.classList.add('out'); scrim.classList.add('out'); setTimeout(gone, 240); }
    if (back && back.isConnected && back.focus && now !== true) back.focus({ preventScroll: true });
  };
  scrim.addEventListener('click', () => close());
  $('.k-x', el).addEventListener('click', () => close());
  let y0 = null, dy = 0;
  [$('.k-grab', el), $('.k-sh-h', el)].forEach(h => {
    h.addEventListener('touchstart', e => { y0 = e.touches[0].clientY; dy = 0; el.style.transition = 'none'; }, { passive: true });
    h.addEventListener('touchmove', e => { if (y0 == null) return; dy = Math.max(0, e.touches[0].clientY - y0); el.style.transform = `translateY(${dy}px)`; }, { passive: true });
    h.addEventListener('touchend', () => { if (y0 == null) return; y0 = null; el.style.transition = ''; if (dy > 90) close(); else el.style.transform = ''; });
  });
  setTimeout(() => { const f = (o.focus && $(o.focus, el)) || $('.k-x', el); if (f && f.isConnected) f.focus({ preventScroll: true }); }, 60);
  SH = { el, body, close, title: t => { const b = $('.k-sh-t b', el); if (b) b.textContent = t; } };
  return SH;
}
document.addEventListener('keydown', e => { if (e.key === 'Escape' && SH) { e.stopPropagation(); e.preventDefault(); SH.close(); } }, true);
window.addEventListener('hashchange', () => { if (SH) SH.close(true); });
PHONE.addEventListener('change', () => { if (SH && SH.row) SH.close(true); });

let IP = null;
function iconPicker(anchor, o) {
  const B = root.Blocks; if (!B || !B.PICK) return;
  if (IP) { const same = IP.anchor === anchor; IP.close(same ? undefined : true); if (same) return; }
  const box = document.createElement('div'); box.className = 'k-ip';
  const cell = (n, hue, name, words) => `<button type="button" class="k-ip-i" data-ip="${esc(n)}" data-w="${esc(`${n} ${name} ${words}`.toLowerCase())}" aria-pressed="${o.current === n}" aria-label="${esc(name)}" title="${esc(name)}">${B.glyph(n, o.hue || `var(--c-${hue})`, 'sm')}</button>`;
  box.innerHTML = `<input type="search" class="k-ip-q" placeholder="Search icons" aria-label="Search icons" autocomplete="off" spellcheck="false">
    <div class="k-ip-list" role="group" aria-label="Icons">
      <button type="button" class="k-ip-i k-ip-auto" data-ip="" data-w="auto" aria-pressed="${!o.current}">${B.glyph(o.auto.icon, o.auto.hue, 'sm')}<span>Auto<small>from its name</small></span></button>
      ${B.PICK.map(([g, list]) => `<p class="k-ip-g" aria-hidden="true">${esc(g)}</p>${list.map(([n, h, name, words]) => cell(n, h, name, words)).join('')}`).join('')}
      <p class="k-ip-none" hidden>No icon matches.</p>
    </div>`;
  const q = $('.k-ip-q', box), list = $('.k-ip-list', box), shown = () => $$('.k-ip-i', list).filter(b => !b.hidden);
  q.addEventListener('input', () => {
    const words = q.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
    $$('.k-ip-i', list).forEach(b => { b.hidden = words.length > 0 && !words.every(w => b.dataset.w.split(' ').some(x => x.startsWith(w))); });
    $$('.k-ip-g', list).forEach(g => { let n = g.nextElementSibling, any = false; while (n && n.matches('.k-ip-i')) { if (!n.hidden) any = true; n = n.nextElementSibling; } g.hidden = !any; });
    $('.k-ip-none', list).hidden = shown().length > 0;
  });
  const step = (from, key) => {
    const all = shown(), i = all.indexOf(from);
    if (key === 'ArrowRight') return all[i + 1]; if (key === 'ArrowLeft') return all[i - 1];
    if (from.matches('.k-ip-auto')) return key === 'ArrowDown' ? all[i + 1] : q;
    const r = from.getBoundingClientRect(), down = key === 'ArrowDown';
    const rows = all.filter(b => { const t = b.getBoundingClientRect().top; return down ? t > r.top + 4 : t < r.top - 4; });
    if (!rows.length) return down ? null : q;
    const top = down ? Math.min(...rows.map(b => b.getBoundingClientRect().top)) : Math.max(...rows.map(b => b.getBoundingClientRect().top));
    const row = rows.filter(b => Math.abs(b.getBoundingClientRect().top - top) < 4), cx = r.left + r.width / 2;
    return row.reduce((a, b) => (Math.abs(b.getBoundingClientRect().left + b.getBoundingClientRect().width / 2 - cx) < Math.abs(a.getBoundingClientRect().left + a.getBoundingClientRect().width / 2 - cx) ? b : a));
  };
  box.addEventListener('keydown', e => {
    if (e.key === 'Tab') return;
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.target !== q && e.key.length === 1 && e.key !== ' ' && !e.metaKey && !e.ctrlKey && !e.altKey) { q.focus(); return; }
    if (e.target === q) {
      if (e.key === 'ArrowDown') { e.preventDefault(); const f = shown()[0]; if (f) f.focus(); }
      if (e.key === 'Enter') { e.preventDefault(); const f = shown().filter(b => b.dataset.ip)[0] || shown()[0]; if (f) pick(f.dataset.ip); }
      return;
    }
    if (!/^Arrow/.test(e.key) || !e.target.matches('.k-ip-i')) return;
    e.preventDefault();
    const n = step(e.target, e.key); if (n) { n.focus(); if (n !== q) n.scrollIntoView({ block: 'nearest' }); }
  });
  list.addEventListener('click', e => { const b = e.target.closest('.k-ip-i'); if (b) pick(b.dataset.ip); });
  let shut = false, sh = null, pop = null;
  const onDown = e => { if (pop && !pop.contains(e.target) && !anchor.contains(e.target)) close(); };
  const place = () => {
    if (!pop || !anchor.isConnected) return;
    const a = anchor.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
    const top = a.bottom + 8 + h <= innerHeight - 8 || a.top - 8 - h < 8 ? a.bottom + 8 : a.top - 8 - h;
    pop.style.top = `${Math.max(8, Math.min(top, innerHeight - h - 8))}px`;
    pop.style.left = `${Math.max(8, Math.min(a.left - 6, innerWidth - w - 8))}px`;
  };
  function close(now) {
    if (shut) return; shut = true;
    if (IP && IP.box === box) IP = null;
    document.removeEventListener('pointerdown', onDown, true);
    window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place);
    if (sh) sh.close(now);
    if (pop) { pop.remove(); if (now !== true && anchor.isConnected) anchor.focus({ preventScroll: true }); }
  }
  function pick(name) { close(true); if (name !== (o.current || '')) o.onPick(name || null); else if (anchor.isConnected) anchor.focus({ preventScroll: true }); }
  if (PHONE.matches) {
    sh = sheet({ title: 'Icon', sub: o.label || '', body: box, cls: 'k-ip-sheet', onClose: () => { shut = true; if (IP && IP.box === box) IP = null; } });
  } else {
    pop = document.createElement('div'); pop.className = 'k-ip-pop'; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', `Icon${o.label ? ` for ${o.label}` : ''}`);
    pop.append(box); document.body.append(pop); place();
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('scroll', place, true); window.addEventListener('resize', place);
    const on = $('.k-ip-i[aria-pressed="true"]', list);
    if (on) on.scrollIntoView({ block: 'nearest' });
    q.focus({ preventScroll: true });
  }
  IP = { box, close, anchor };
  return IP;
}

function rowSheet(row) {
  const key = row.getAttribute('data-sheet');
  let home = row, moved = [];
  const take = r => $$('.ph-sheet', r).filter(b => !b.parentElement.closest('.ph-sheet')).map(b => {
    const mark = document.createComment('ph-sheet'); b.replaceWith(mark); s.body.append(b); return { b, mark };
  });
  const putBack = () => { moved.forEach(({ b, mark }) => { if (mark.isConnected) mark.replaceWith(b); else b.remove(); }); moved = []; };
  let obs = null;
  const s = sheet({ title: row.getAttribute('data-sheet-title') || '', sub: row.getAttribute('data-sheet-sub') || '', hue: row.style.getPropertyValue('--h') || null, cls: 'k-row-sheet',
    onClose: () => { if (obs) obs.disconnect(); putBack(); } });
  s.row = true;
  moved = take(row);
  const swap = () => {
    if (home.isConnected) return;
    const a = document.activeElement;
    if (a && s.el.contains(a) && a.matches('input, textarea, select')) return;
    const next = document.querySelector(`[data-sheet="${CSS.escape(key)}"]`);
    if (!next) { s.close(); return; }
    moved.forEach(({ b }) => b.remove());
    home = next;
    s.title(next.getAttribute('data-sheet-title') || '');
    moved = take(next);
  };
  obs = new MutationObserver(swap); obs.observe(document.body, { childList: true, subtree: true });
  s.el.addEventListener('focusout', () => setTimeout(swap, 0));
  return s;
}
document.addEventListener('click', e => {
  if (!PHONE.matches || !e.target.closest) return;
  const opener = e.target.closest('.ph-open'), row = (opener || e.target).closest('[data-sheet]');
  if (!row || row.closest('.k-sheet')) return;
  if (!opener && e.target.closest('a[href], button, input, select, textarea, label, summary, [role="button"]')) return;
  if (!$('.ph-sheet', row)) return;
  e.preventDefault();
  rowSheet(row);
});

const PHF = new Set();
const phOpen = name => (PHF.has(name) ? ' data-open' : '');
document.addEventListener('click', e => {
  const t = e.target.closest && e.target.closest('.ph-fold-t'); if (!t) return;
  const card = t.closest('.ph-fold'); if (!card) return;
  const name = card.getAttribute('data-ph-fold'), open = !card.hasAttribute('data-open');
  if (open) PHF.add(name); else PHF.delete(name);
  reflow(card, () => { card.toggleAttribute('data-open', open); t.setAttribute('aria-expanded', String(open)); }, 220);
});

const SPRING = 'cubic-bezier(.2, .9, .25, 1)';
const SWIPE = {
  page: { edge: 16, slop: 7, commit: 0.4, flick: 0.35, flickMin: 24 },
  pick: { edge: 20, slop: 7, commit: 0.3, flick: 0.35, flickMin: 24 },
  week: { slop: 8, commit: 0.2, flick: 0.3, flickMin: 16 },
};
function swipe(host, o) {
  const G = SWIPE.pick;
  const W = () => host.clientWidth || 320, motion = () => MOTION() && !!Element.prototype.animate;
  const settle = el => { el.style.transform = ''; el.style.opacity = ''; };
  const slide = (d, apply, from) => {
    const el = o.target();
    if (!el || !motion()) { if (el) settle(el); apply(); return; }
    let done = false, a = null;
    const swap = () => {
      if (done) return; done = true;
      apply(); if (a) a.cancel(); settle(el);
      const n = o.target();
      if (n) n.animate([{ transform: `translate3d(${d * W() * 0.3}px,0,0)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 260, easing: SPRING });
    };
    a = el.animate([{ transform: `translate3d(${from || 0}px,0,0)`, opacity: from ? 1 - Math.min(0.4, Math.abs(from) / W() * 0.5) : 1 }, { transform: `translate3d(${-d * W() * 0.4}px,0,0)`, opacity: 0 }], { duration: 150, easing: 'cubic-bezier(.4, 0, 1, 1)', fill: 'forwards' });
    a.onfinish = swap; setTimeout(swap, 230);
  };
  let s = null;
  host.addEventListener('touchstart', e => {
    s = null;
    if (!PHONE.matches || e.touches.length !== 1 || e.target.closest('.hscroll')) return;
    const fld = e.target.closest('input, textarea, select'); if (fld && fld === document.activeElement) return;
    const t = e.touches[0], el = o.target();
    if (!el || !el.contains(e.target) || t.clientX < G.edge || t.clientX > window.innerWidth - G.edge) return;
    s = { x: t.clientX, y: t.clientY, lx: t.clientX, lt: performance.now(), vx: 0, dx: 0, lock: null, el };
  }, { passive: true });
  host.addEventListener('touchmove', e => {
    if (!s) return;
    const t = e.touches[0], dx = t.clientX - s.x, dy = t.clientY - s.y;
    if (!s.lock) { if (Math.abs(dx) < G.slop && Math.abs(dy) < G.slop) return; s.lock = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'; }
    if (s.lock !== 'x') { s = null; return; }
    e.preventDefault();
    const now = performance.now(); s.vx = (t.clientX - s.lx) / Math.max(1, now - s.lt); s.lx = t.clientX; s.lt = now;
    const w = W(), d = dx < 0 ? 1 : -1;
    s.dx = o.can(d) ? dx : Math.sign(dx) * (1 - 1 / (Math.abs(dx) * 0.55 / w + 1)) * w;
    s.el.style.transform = `translate3d(${s.dx}px,0,0)`;
    s.el.style.opacity = String(1 - Math.min(0.4, Math.abs(s.dx) / w * 0.5));
  }, { passive: false });
  const end = () => {
    const x = s; s = null;
    if (!x || x.lock !== 'x') return;
    const w = W(), d = x.dx < 0 ? 1 : -1, from = x.dx, op = x.el.style.opacity;
    const go = o.can(d) && (Math.abs(from) > w * G.commit || (Math.abs(from) > G.flickMin && Math.abs(x.vx) > G.flick && Math.sign(x.vx) === -d));
    settle(x.el);
    if (go) slide(d, () => o.go(d), from);
    else if (motion() && Math.abs(from) > 1) x.el.animate([{ transform: `translate3d(${from}px,0,0)`, opacity: op || 1 }, { transform: 'none', opacity: 1 }], { duration: 300, easing: SPRING });
  };
  host.addEventListener('touchend', end);
  host.addEventListener('touchcancel', end);
  return slide;
}

const PICK = new Map();
function pickBuild(t) {
  if (!PHONE.matches || !t.isConnected) return;
  const mode = t.getAttribute('data-ph-pick') || 'row', key = t.getAttribute('data-ph-key') || mode;
  const hr = t.tHead && t.tHead.rows[t.tHead.rows.length - 1], head = hr ? Array.from(hr.cells) : [];
  const body = Array.from(t.tBodies).flatMap(b => Array.from(b.rows)).filter(r => r.cells.length === head.length && !r.hidden);
  if (head.length < 3 || !body.length) return;
  const host = t.closest('.tbl-wrap') || t;
  let v = host.previousElementSibling && host.previousElementSibling.classList.contains('ph-pick-v') ? host.previousElementSibling : null;
  if (!v) {
    v = document.createElement('div'); v.className = 'ph-pick-v ph-only'; host.before(v);
    const to = j => () => { PICK.set(v._key, j); pickBuild(v._t); };
    v._slide = swipe(v, { target: () => $('.ph-pick-l', v), can: d => v._cur + d >= 0 && v._cur + d < v._n, go: d => to(v._cur + d)() });
    v.addEventListener('click', e => {
      const b = e.target.closest('[data-pick]'); if (!b) return;
      const j = +b.dataset.pick; if (j !== v._cur) v._slide(j > v._cur ? 1 : -1, to(j));
    });
    v.addEventListener('focusout', () => setTimeout(() => { if (v._dirty && !v.contains(document.activeElement)) { v._dirty = false; pickBuild(v._t); } }, 0));
  }
  if (v._t !== t) {
    if (v._obs) v._obs.disconnect();
    v._t = t;
    v._obs = new MutationObserver(() => { if (v.contains(document.activeElement)) v._dirty = true; else pickBuild(t); });
    v._obs.observe(t, { childList: true, subtree: true, characterData: true });
  }
  v._key = key;
  host.classList.add('ph-hide');
  const lab = c => {
    const f = $('input, textarea', c); if (f) return f.value.trim();
    if (c.firstElementChild && !c.firstElementChild.matches('.det') && c.firstElementChild === c.firstChild) return c.firstElementChild.textContent.trim();
    return Array.from(c.childNodes).filter(n => !(n.nodeType === 1 && n.matches('.det'))).map(n => n.textContent).join(' ').replace(/\s+/g, ' ').trim();
  };
  const opts = mode === 'col' ? head.slice(1).map((c, i) => ({ label: lab(c), i: i + 1 })) : body.map((r, i) => ({ label: lab(r.cells[0]), i }));
  const cur = Math.max(0, Math.min(opts.length - 1, PICK.has(key) ? PICK.get(key) : 0));
  v._cur = cur; v._n = opts.length;
  const copy = (cell, dd) => {
    dd.innerHTML = cell.innerHTML;
    $$('[id]', dd).forEach(x => x.removeAttribute('id'));
    const from = $$('input, select, textarea', cell), to = $$('input, select, textarea', dd);
    to.forEach((x, i) => { if (!from[i]) return; if (x.type === 'checkbox') x.checked = from[i].checked; else x.value = from[i].value; });
    if (cell.classList.contains('r')) dd.classList.add('r');
  };
  const from = mode === 'row' && $('input, textarea', body[cur].cells[0]) ? 0 : 1;
  const pairs = mode === 'col' ? body.map(r => [r.cells[0], r.cells[opts[cur].i], r.className]) : head.slice(from).map((h, c) => [h, body[cur].cells[c + from], '']);
  v.innerHTML = `<div class="seg hscroll ph-pick-c" role="group" aria-label="Show" data-hscroll="pick-${esc(key)}">${opts.map((o, j) => `<button type="button" data-pick="${j}" aria-pressed="${j === cur}">${esc(o.label)}</button>`).join('')}</div><dl class="ph-pick-l"></dl>`;
  const dl = $('.ph-pick-l', v);
  pairs.forEach(([a, b, cls]) => {
    if (!b) return;
    const row = document.createElement('div'); if (cls) row.className = cls;
    const dt = document.createElement('dt'), dd = document.createElement('dd');
    dt.innerHTML = a.innerHTML; $$('[id], input, select, textarea, button:not(.info-dot)', dt).forEach(x => (x.matches('[id]') && !x.matches('input, select, textarea, button') ? x.removeAttribute('id') : x.remove()));
    if (!dt.textContent.trim()) { const btn = $('button[aria-label]', b); if (btn) dt.textContent = btn.getAttribute('aria-label'); }
    copy(b, dd); row.append(dt, dd); dl.append(row);
  });
  const chips = $('.ph-pick-c', v), on = $('[aria-pressed="true"]', chips);
  hsInit(chips);
  if (on && chips.scrollWidth > chips.clientWidth + 2) {
    const r = on.getBoundingClientRect(), b = chips.getBoundingClientRect();
    if (r.left < b.left + 28) chips.scrollLeft -= b.left + 28 - r.left;
    else if (r.right > b.right - 28) chips.scrollLeft += r.right - (b.right - 28);
    HS.set('pick-' + key, chips.scrollLeft); hsMark(chips);
  }
}
const DESC = '.card-head > div:first-child > p, .card-head > p';
function descInfo(p) {
  if (p._di || !PHONE.matches || !root.Blocks || p.querySelector('a, button, input, select, textarea')) return;
  const text = p.textContent.trim().replace(/\s+/g, ' '), h = p.parentElement.querySelector('h2');
  if (!h || text.split(' ').length <= 14) return;
  p._di = true; p.classList.add('ph-hide');
  h.insertAdjacentHTML('beforeend', root.Blocks.info(text).replace('class="info-dot"', 'class="info-dot ph-only"'));
}
const pickAll = () => { $$('table[data-ph-pick]').forEach(pickBuild); $$(DESC).forEach(descInfo); };
new MutationObserver(muts => {
  if (!PHONE.matches) return;
  for (const m of muts) for (const n of m.addedNodes) {
    if (n.nodeType !== 1 || n.namespaceURI !== 'http://www.w3.org/1999/xhtml') continue;
    if (n.matches('table[data-ph-pick]')) pickBuild(n);
    else if (n.firstElementChild) { $$('table[data-ph-pick]', n).forEach(pickBuild); $$(DESC, n).forEach(descInfo); }
    if (n.matches(DESC)) descInfo(n);
  }
}).observe(document.documentElement, { childList: true, subtree: true });
PHONE.addEventListener('change', () => { if (PHONE.matches) pickAll(); });
if (document.readyState !== 'loading') setTimeout(pickAll, 0); else document.addEventListener('DOMContentLoaded', pickAll);

function phFoldCard(card, name, label) {
  if (!card || card.classList.contains('ph-fold')) return;
  const head = $(':scope > .card-head', card), title = head ? ($('h2', head) || head).textContent.trim() : '';
  name = name || 'card:' + title;
  const n = $$('input:not([type="hidden"]), select, textarea', card).length, items = $$('li', card).length;
  label = label || (n ? `${n} setting${n === 1 ? '' : 's'}` : items ? `${items} note${items === 1 ? '' : 's'}` : 'Show it');
  const body = document.createElement('div'); body.className = 'ph-fold-b';
  Array.from(card.children).filter(c => c !== head).forEach(c => body.append(c));
  const t = document.createElement('button'); t.type = 'button'; t.className = 'ph-fold-t'; t.setAttribute('aria-expanded', String(PHF.has(name)));
  t.innerHTML = `<span><small>${esc(label)}</small></span>`;
  card.classList.add('ph-fold'); card.setAttribute('data-ph-fold', name); card.toggleAttribute('data-open', PHF.has(name));
  card.append(t, body);
}

const short = (long, s) => (s == null || s === long ? long : `<span class="t-l">${long}</span><span class="t-s">${s}</span>`);

function saver(waitMs) {
  let timer = null, sending = false, next = null;
  const send = async work => {
    if (sending) { next = work; return; }
    sending = true;
    try { await work(); } finally {
      const waiting = next;
      sending = false; next = null;
      if (waiting) send(waiting);
    }
  };
  return work => { clearTimeout(timer); timer = setTimeout(() => send(work), waitMs); };
}

root.Kit = { site: SITE, demo, cacheKey, saver, $, $$, esc, usd, usdK, sgn, pct, trim, niceTicks, drawChart, scrub, pageKeys, tipRow, placeTip, hideTip, optionStyles, scrollCue, detToggle, detClass, mdToHtml, journal, fold, reflow, growText, keys, palette, help, modal, inspPanel, sheet, rowSheet, iconPicker, phOpen, phFoldCard, swipe, SWIPE, short, hscroll: hsInit, phone: PHONE, tabs };
})(window);
