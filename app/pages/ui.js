(function () {
'use strict';
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], WEEKDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MINUS = '−';

const parts = (v, digits) => {
  const n = Math.abs(+v || 0), d = digits == null ? (Math.round(n * 100) % 100 ? 2 : 0) : digits;
  const [whole, cents] = n.toFixed(d).split('.');
  return { neg: (+v || 0) < -0.004 && +n.toFixed(d) !== 0, whole: whole.replace(/\B(?=(\d{3})+(?!\d))/g, ','), cents: cents || '' };
};
function money(v, digits) { const p = parts(v, digits); return `${p.neg ? MINUS : ''}$${p.whole}${p.cents ? '.' + p.cents : ''}`; }
function signed(v, digits) { const p = parts(v, digits); return `${p.neg ? MINUS : '+'}$${p.whole}${p.cents ? '.' + p.cents : ''}`; }
function fig(v, digits) { const p = parts(v, digits == null ? 2 : digits); return `${p.neg ? MINUS : ''}$${p.whole}${p.cents ? `<span class="c">.${p.cents}</span>` : ''}`; }
const whole = v => money(Math.round(+v || 0), 0);

const day = iso => new Date(String(iso).slice(0, 10) + 'T12:00:00');
const dateLabel = iso => { const d = day(iso); return `${MON[d.getMonth()]} ${d.getDate()}`; };
const dateYear = iso => { const d = day(iso); return `${MON[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`; };
const dowLabel = iso => { const d = day(iso); return `${DOW[d.getDay()]} ${d.getDate()}`; };
const longDate = iso => { const d = day(iso); return `${WEEKDAY[d.getDay()]}, ${MONTH[d.getMonth()]} ${d.getDate()}`; };
const monthName = iso => MONTH[day(iso).getMonth()];
const span = (a, b) => {
  if (!a) return '';
  if (!b || a === b) return dateLabel(a);
  const x = day(a), y = day(b);
  return x.getMonth() === y.getMonth() && x.getFullYear() === y.getFullYear() ? `${MON[x.getMonth()]} ${x.getDate()}–${y.getDate()}` : `${dateLabel(a)} – ${dateLabel(b)}`;
};
const days = (a, b) => Math.round((day(b) - day(a)) / 864e5);
const addDays = (iso, n) => { const d = day(iso); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const timeLabel = iso => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

const GLYPH = {
  home: '<path d="M2.5 7.5 8 3l5.5 4.5V13a.5.5 0 0 1-.5.5H3a.5.5 0 0 1-.5-.5Z"/><path d="M6.5 13.5v-4h3v4"/>',
  fork: '<path d="M5 2v4.5a1.5 1.5 0 0 0 3 0V2M6.5 7.5V14M11 2c-1.2 1-1.5 2.5-1.5 4s.5 2 1.5 2.5V14"/>',
  cart: '<path d="M2 3h2l1.5 7.5h7L14 5H5"/><circle cx="6.5" cy="13" r="1"/><circle cx="11.5" cy="13" r="1"/>',
  glass: '<path d="M4 2.5h8L8 8Z"/><path d="M8 8v5.5M5.5 13.5h5"/>',
  heart: '<path d="M8 13.5S2.5 10.2 2.5 6.2A2.7 2.7 0 0 1 8 4.8a2.7 2.7 0 0 1 5.5 1.4C13.5 10.2 8 13.5 8 13.5Z"/>',
  train: '<rect x="3.5" y="2.5" width="9" height="9" rx="2"/><path d="M3.5 8h9M5.5 14l1-2.5M10.5 14l-1-2.5"/>',
  fuel: '<path d="M3.5 13.5V3.5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v10M2.5 13.5h8M9.5 6.5h1.5l1.5 1.5v4a1 1 0 0 0 2 0V6L12 3.5"/>',
  dumbbell: '<path d="M2 8h12M4 5.5v5M12 5.5v5M2.5 6.5v3M13.5 6.5v3"/>',
  scissors: '<circle cx="4.5" cy="11.5" r="2"/><circle cx="11.5" cy="11.5" r="2"/><path d="m6 10 6-7.5M10 10 4 2.5"/>',
  box: '<path d="M2.5 5 8 2.5 13.5 5v6L8 13.5 2.5 11Z"/><path d="M2.5 5 8 7.5 13.5 5M8 7.5v6"/>',
  shirt: '<path d="M5.5 2.5 2.5 4.5l1.5 2.5 1.5-.8V13.5h5V6.2l1.5.8 1.5-2.5-3-2c-.5 1-1.4 1.5-2.5 1.5s-2-.5-2.5-1.5Z"/>',
  repeat: '<path d="M3 6.5V6a2 2 0 0 1 2-2h7.5M10.5 2l2 2-2 2M13 9.5v.5a2 2 0 0 1-2 2H3.5M5.5 14l-2-2 2-2"/>',
  spark: '<path d="M8 2v3M8 11v3M2 8h3M11 8h3M4 4l2 2M10 10l2 2M4 12l2-2M10 6l2-2"/>',
  plane: '<path d="M2 9.5 14 5l-1-1.5-5 1.5L4.5 2.5 3.5 3l2 3.2-3 1Z"/><path d="M2.5 13.5h11"/>',
  hammer: '<path d="m9 4 3 3-6.5 6.5-3-3Z"/><path d="m9 4 1.5-1.5L14 6l-2 1"/>',
  envelope: '<rect x="2.5" y="4" width="11" height="8.5" rx="1"/><path d="m2.5 5 5.5 4 5.5-4"/>',
  calendar: '<rect x="2.5" y="3.5" width="11" height="10" rx="1.5"/><path d="M2.5 6.5h11M5.5 2v3M10.5 2v3"/>',
  card: '<rect x="2" y="4" width="12" height="8.5" rx="1.5"/><path d="M2 7h12M4.5 10.5h2.5"/>',
  bank: '<path d="M2.5 6 8 3l5.5 3"/><path d="M3.5 6.5v5M6.5 6.5v5M9.5 6.5v5M12.5 6.5v5M2.5 13.5h11"/>',
  coins: '<ellipse cx="8" cy="4.5" rx="4.5" ry="2"/><path d="M3.5 4.5v3.5c0 1.1 2 2 4.5 2s4.5-.9 4.5-2V4.5M3.5 8v3.5c0 1.1 2 2 4.5 2s4.5-.9 4.5-2V8"/>',
  chart: '<path d="M2.5 12 6 8l3 2 4.5-5.5"/><path d="M10.5 4.5h3v3"/>',
  alert: '<path d="M8 2 14.5 13.5h-13Z"/><path d="M8 6.5v3.2M8 11.6v.1"/>',
  info: '<circle cx="8" cy="8" r="6"/><path d="M8 7.3v4M8 4.9v.1"/>',
  agent: '<rect x="3" y="5" width="10" height="8" rx="2"/><path d="M8 5V2.5M6 9h.01M10 9h.01"/>',
  star: '<path d="m8 2 1.8 3.8 4.2.5-3.1 2.9.8 4.1L8 11.3l-3.7 2 .8-4.1L2 6.3l4.2-.5Z"/>',
  check: '<path d="M3 8.5 6.5 12 13 4.5"/>',
  chev: '<path d="m6 3.5 4.5 4.5L6 12.5"/>',
  plus: '<path d="M8 3v10M3 8h10"/>',
  tag: '<path d="M2.5 8.2V3a.5.5 0 0 1 .5-.5h5.2l5.3 5.3-5.5 5.5Z"/><circle cx="5.5" cy="5.5" r=".8"/>',
  arrow: '<path d="M3 8h10M9 4l4 4-4 4"/>',
  refresh: '<path d="M13.5 8a5.5 5.5 0 1 1-1.61-3.89"/><path d="M13.5 2.5v3h-3"/>',
};
const CATEGORY_GLYPH = { rent: 'home', restaurants: 'fork', groceries: 'cart', nightlife: 'glass', wellness: 'heart', commute: 'train', gas: 'fuel', gym: 'dumbbell', selfcare: 'scissors', other: 'box', clothes: 'shirt', subscriptions: 'repeat', software: 'spark', business: 'bank', debt: 'card', events: 'calendar', trip: 'plane', project: 'hammer', envelope: 'envelope', tax: 'tag', ignore: 'arrow', income: 'coins' };
const icon = (name, size) => `<svg class="i${size || 16}" viewBox="0 0 16 16" aria-hidden="true">${GLYPH[name] || GLYPH.tag}</svg>`;
const hueKey = key => String(key || 'other').replace(/^events\/.*/, 'events').toLowerCase();
const hue = key => `var(--c-${hueKey(key)}, var(--c-other))`;
const glyphOf = key => CATEGORY_GLYPH[hueKey(key)] || 'tag';
const circ = (key, glyph, square, logo) => `<span class="circ${logo ? ' has-logo' : ''}"${square ? ' data-sq' : ''} style="--h:${hue(key)}">${logo ? `<img src="${esc(logo)}" alt="" loading="lazy" decoding="async" onload="UI.logoIn(this)" onerror="this.parentNode.classList.remove('has-logo');this.remove()">` : ''}${icon(glyph || glyphOf(key))}</span>`;
const MARK_BELOW_SOLID = 0.4, markBySrc = new Map();
function solidShare(img) {
  const n = 16, canvas = document.createElement('canvas');
  canvas.width = canvas.height = n;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, n, n);
  const px = g.getImageData(0, 0, n, n).data;
  let solid = 0;
  for (let i = 3; i < px.length; i += 4) if (px[i] > 240) solid++;
  return solid / (n * n);
}
function isMark(img) {
  if (!markBySrc.has(img.src)) {
    let mark;
    try { mark = solidShare(img) < MARK_BELOW_SOLID; } catch (e) { mark = true; }
    markBySrc.set(img.src, mark);
  }
  return markBySrc.get(img.src);
}
function logoIn(img) {
  img.classList.toggle('plate', isMark(img));
  img.classList.add('in');
}
const pill = (key, label, suggest) => `<span class="pill${suggest ? ' sug' : ''}"><span class="pdot" style="background:${hue(key)}"></span>${esc(label)}${suggest ? '?' : ''}</span>`;
const badge = (text, tone) => `<span class="badge${tone ? ' ' + tone : ''}">${esc(text)}</span>`;
const count = (n, violet) => (n ? `<span class="count${violet ? ' v' : ''}">${n}</span>` : '');
const clamp01 = x => Math.max(0, Math.min(1, +x || 0));
const meter = (frac, o) => {
  o = o || {};
  const f = +frac || 0, cls = o.tone || (f > 1.0005 ? 'over' : '');
  return `<div class="meter"${o.label ? ` role="meter" aria-label="${esc(o.label)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(clamp01(f) * 100)}"` : ''}><i class="${cls}" style="width:${(clamp01(f) * 100).toFixed(1)}%"></i>${o.tick != null ? `<b style="left:calc(${(clamp01(o.tick) * 100).toFixed(1)}% - 1px)"></b>` : ''}</div>`;
};
const card = (o, body) => `<section class="card${o.lit ? ' lit' : ''}${o.cls ? ' ' + o.cls : ''}"${o.id ? ` id="${o.id}"` : ''} aria-label="${esc(o.label || o.title || '')}">${o.title ? `<div class="ch"><h2>${esc(o.title)}</h2>${o.meta ? `<span class="meta">${o.meta}</span>` : ''}${o.count || ''}${o.more ? `<a class="more" href="${o.more[1]}">${esc(o.more[0])}</a>` : ''}${o.tools || ''}</div>` : ''}${body}</section>`;
const row = o => {
  const tag = o.href ? 'a' : o.button ? 'button' : 'div';
  const attrs = `${o.href ? ` href="${o.href}"` : ''}${o.button ? ` type="button" ${o.button}` : ''}${o.attrs ? ' ' + o.attrs : ''}`;
  return `<${tag} class="row${o.cls ? ' ' + o.cls : ''}"${attrs}>${o.lead || ''}<div class="grow"><div class="name">${o.name}</div>${o.sub ? `<div class="sub">${o.sub}</div>` : ''}</div>${o.amt != null ? `<div class="amt${o.tone ? ' ' + o.tone : ''}">${o.amt}</div>` : ''}${o.tail || ''}${o.href ? `<span class="chev">${icon('chev')}</span>` : ''}</${tag}>`;
};
const empty = (title, line) => `<div class="empty"><b>${esc(title)}</b>${line ? `<span>${esc(line)}</span>` : ''}</div>`;

function line(points, o) {
  o = o || {};
  const W = o.w || 640, H = o.h || 120, pad = o.pad || 4;
  const xs = points.map(p => p.x), ys = points.map(p => p.y).concat(o.yAlso || []);
  const x0 = o.x0 != null ? o.x0 : Math.min(...xs), x1 = o.x1 != null ? o.x1 : Math.max(...xs);
  const y0 = Math.min(o.yMin != null ? o.yMin : Infinity, ...ys), y1 = Math.max(...ys);
  const X = x => pad + ((x - x0) / ((x1 - x0) || 1)) * (W - 2 * pad), Y = y => H - pad - ((y - y0) / ((y1 - y0) || 1)) * (H - 2 * pad);
  const path = pts => pts.map((p, k) => `${k ? 'L' : 'M'}${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join('');
  return { X, Y, W, H, path };
}
const scroller = () => {
  const m = typeof document !== 'undefined' && document.getElementById('main'), cs = m && typeof getComputedStyle === 'function' ? getComputedStyle(m) : null;
  return cs && /auto|scroll/.test(cs.overflowY) ? m : (document.scrollingElement || document.documentElement);
};
const scrollTop = () => { const s = scroller(); return s ? s.scrollTop || 0 : 0; };
const scrollTo = (y, smooth) => { const s = scroller(); if (!s) return; if (s.scrollTo) s.scrollTo({ top: y, behavior: smooth ? 'smooth' : 'auto' }); else s.scrollTop = y; };
const chart = (W, H, inner, label) => `<div class="chart"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(label || '')}">${inner}</svg></div>`;

window.UI = { esc, money, signed, fig, whole, dateLabel, dateYear, dowLabel, longDate, monthName, span, days, addDays, timeLabel, icon, hue, glyphOf, circ, logoIn, pill, badge, count, meter, card, row, empty, line, chart, scroller, scrollTop, scrollTo, MINUS };
window.Pages = window.Pages || {};
})();
