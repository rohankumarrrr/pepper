(function () {
'use strict';
const still = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
const EASE = 'cubic-bezier(.2,.8,.2,1)', SPRING = 'cubic-bezier(.34,1.32,.52,1)';
const SELECTED = '[aria-selected="true"], [aria-pressed="true"], [aria-current="page"]';
const RISE_MAX = 10, COUNT_MS = 700, DRAW_MS = 900, CHART_MIN_PX = 140, PATH_MIN_PX = 60, PATHS_MAX = 40;
const seen = new Set();
let lastKey = null;

const tabOrder = () => Array.from(document.querySelectorAll('.tbar a[data-tab], .side .nv[data-page]')).map(a => a.dataset.tab || a.dataset.page).filter((k, i, all) => all.indexOf(k) === i);

function rise(view, dx) {
  const items = view.children.length === 1 && view.firstElementChild ? view.firstElementChild.children : view.children;
  Array.from(items).slice(0, RISE_MAX).forEach((el, i) => {
    el.style.setProperty('--m-i', String(i));
    el.classList.add('m-rise');
  });
  view.style.setProperty('--m-x', `${dx * 18}px`);
  view.classList.add('m-in');
  clearTimeout(view._mIn);
  view._mIn = setTimeout(() => {
    view.classList.remove('m-in', 'm-first');
    Array.from(view.querySelectorAll('.m-rise')).forEach(el => el.classList.remove('m-rise'));
  }, 900);
}

function countUp(view) {
  const U = window.UI;
  if (!U || !U.fig) return;
  Array.from(view.querySelectorAll('.figx')).forEach(el => {
    const html = el.innerHTML, text = el.textContent.trim(), m = /^([−-]?)\$([\d,]+)(\.\d+)?$/.exec(text);
    if (!m) return;
    const sign = m[1] ? -1 : 1, target = +(m[2].replace(/,/g, '') + (m[3] || '')), digits = m[3] ? m[3].length - 1 : 0;
    if (target < 10) return;
    el.innerHTML = `<span class="vh">${U.esc(text)}</span><span aria-hidden="true"></span>`;
    const shown = el.lastChild, t0 = performance.now(), from = target * 0.6;
    const step = now => {
      if (!el.isConnected) return;
      const k = Math.min(1, (now - t0) / COUNT_MS), e = 1 - Math.pow(1 - k, 4);
      if (k >= 1) { el.innerHTML = html; return; }
      shown.innerHTML = U.fig(sign * (from + (target - from) * e), digits);
      requestAnimationFrame(step);
    };
    shown.innerHTML = U.fig(sign * from, digits);
    requestAnimationFrame(step);
  });
}

function drawCharts(view) {
  const charts = Array.from(view.querySelectorAll('svg')).filter(s => s.getBoundingClientRect && s.getBoundingClientRect().width >= CHART_MIN_PX);
  let n = 0;
  for (const svg of charts) {
    for (const p of Array.from(svg.querySelectorAll('path, polyline'))) {
      if (n >= PATHS_MAX) return;
      const cs = getComputedStyle(p), dashed = cs.strokeDasharray && cs.strokeDasharray !== 'none';
      if (cs.fill !== 'none' && cs.fill !== 'transparent' && !/^rgba\(.*,\s*0\)$/.test(cs.fill)) { p.animate([{ opacity: 0 }, { opacity: 1 }], { duration: DRAW_MS * 0.8, easing: EASE, delay: 120 }); n++; continue; }
      if (cs.stroke === 'none' || dashed || !p.getTotalLength) continue;
      const len = p.getTotalLength();
      if (!(len >= PATH_MIN_PX)) continue;
      p.animate([{ strokeDasharray: `${len} ${len}`, strokeDashoffset: len }, { strokeDasharray: `${len} ${len}`, strokeDashoffset: 0 }], { duration: DRAW_MS, easing: EASE });
      n++;
    }
  }
}

function enter(view, key) {
  const from = lastKey;
  lastKey = key;
  if (still() || !view) return;
  const order = tabOrder(), a = order.indexOf(from), b = order.indexOf(key);
  const narrow = window.matchMedia && window.matchMedia('(max-width: 900px)').matches;
  rise(view, narrow && a >= 0 && b >= 0 && a !== b ? Math.sign(b - a) : 0);
  if (seen.has(key)) return;
  seen.add(key);
  view.classList.add('m-first');
  countUp(view);
  drawCharts(view);
}

function leave(el, ms) {
  if (still() || !el || !el.animate) return Promise.resolve();
  const h = el.getBoundingClientRect ? el.getBoundingClientRect().height : 0;
  el.style.overflow = 'hidden';
  const a = el.animate([{ opacity: 1, transform: 'none', height: `${h}px` }, { opacity: 0, transform: 'translateX(32px)', height: `${h}px`, offset: 0.55 }, { opacity: 0, transform: 'translateX(32px)', height: '0px', paddingTop: '0px', paddingBottom: '0px', borderBottomWidth: '0px' }], { duration: ms || 320, easing: EASE, fill: 'forwards' });
  return a.finished.then(() => {}, () => {});
}

function lens(lensEl, cur) {
  if (!lensEl) return;
  if (!cur) { lensEl.style.opacity = '0'; return; }
  lensEl.style.opacity = '1';
  lensEl.style.width = `${cur.offsetWidth}px`;
  lensEl.style.height = `${cur.offsetHeight}px`;
  lensEl.style.transform = `translate(${cur.offsetLeft}px, ${cur.offsetTop}px)`;
  if (!lensEl.classList.contains('m-ready')) requestAnimationFrame(() => lensEl.classList.add('m-ready'));
}

let glideFrom = null;
const rel = (el, host) => { const a = el.getBoundingClientRect(), b = host.getBoundingClientRect(); return { x: a.left - b.left + host.scrollLeft, y: a.top - b.top, w: a.width, h: a.height }; };
const segOf = label => Array.from(document.querySelectorAll('.seg')).find(s => (s.getAttribute('aria-label') || '') === label);
function glide(p) {
  const seg = segOf(p.label), on = seg && seg.querySelector(SELECTED);
  if (!on || still()) return;
  const to = rel(on, seg);
  if (Math.abs(to.x - p.from.x) < 1 && Math.abs(to.w - p.from.w) < 1) return;
  const g = document.createElement('span');
  g.className = 'seg-glide lens';
  g.setAttribute('aria-hidden', 'true');
  Object.assign(g.style, { left: '0px', top: `${to.y}px`, width: `${to.w}px`, height: `${to.h}px` });
  seg.classList.add('m-gliding');
  seg.insertBefore(g, seg.firstChild);
  const run = g.animate([{ transform: `translateX(${p.from.x}px)`, width: `${p.from.w}px` }, { transform: `translateX(${to.x}px)`, width: `${to.w}px` }], { duration: 340, easing: SPRING, fill: 'forwards' });
  const done = () => { g.remove(); seg.classList.remove('m-gliding'); };
  run.finished.then(done, done);
}
document.addEventListener('pointerdown', e => {
  const b = e.target && e.target.closest && e.target.closest('.seg button, .seg a');
  const seg = b && b.closest('.seg'), on = seg && seg.querySelector(SELECTED);
  glideFrom = on && on !== b ? { label: seg.getAttribute('aria-label') || '', from: rel(on, seg) } : null;
}, true);
document.addEventListener('click', () => {
  const p = glideFrom;
  glideFrom = null;
  if (p) requestAnimationFrame(() => glide(p));
}, true);

const FIGS = '.figx, .figl, .figm';
function figures(view) {
  const out = new Map();
  if (!view) return out;
  Array.from(view.querySelectorAll(FIGS)).forEach((el, i) => {
    const sec = el.closest('[aria-label]');
    out.set(`${sec ? sec.getAttribute('aria-label') : ''}|${el.className}|${i}`, el.textContent);
  });
  return out;
}
function ticked(view, before) {
  if (still() || !view || !before || !before.size) return;
  Array.from(view.querySelectorAll(FIGS)).forEach((el, i) => {
    const sec = el.closest('[aria-label]'), was = before.get(`${sec ? sec.getAttribute('aria-label') : ''}|${el.className}|${i}`);
    if (was != null && was !== el.textContent) { el.classList.remove('m-tick'); void el.offsetWidth; el.classList.add('m-tick'); setTimeout(() => el.classList.remove('m-tick'), 1200); }
  });
}

window.Motion = { enter, leave, lens, still, figures, ticked };
})();
