(function () {
'use strict';
const LIFT_PX = 5, HOLD_MS = 280, HOLD_SLOP_PX = 9;
const EDGE_PX = 44, EDGE_HOLD_MS = 350, EDGE_REPEAT_MS = 800, SLIDE_MS = 280;
const SCROLL_ZONE_PX = 110, SCROLL_STEP_PX = 14, OUTSIDE_PX = 48;
const SETTLE_MS = 200, SHIFT_MS = 180, CLICK_AFTER_MS = 50, EASE = 'cubic-bezier(.2,.8,.2,1)';
const still = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
const shifts = new WeakMap();
let D = null;

const partsIn = list => Array.from(list.querySelectorAll('[data-part-card]'));
const columnsOf = board => Array.from(board.querySelectorAll('[data-col]')).map(el => ({ el, key: el.dataset.col, list: el.querySelector('[data-col-list]'), rect: el.getBoundingClientRect() }));
const padOf = board => parseFloat(getComputedStyle(board).paddingLeft) || 0;
const overflows = board => board.scrollWidth > board.clientWidth + 1;
const nextPart = card => { for (let n = card.nextElementSibling; n; n = n.nextElementSibling) if (n.dataset.partCard) return n; return null; };
const put = (list, card, next) => { const last = partsIn(list).filter(c => c !== card).pop(); list.insertBefore(card, next || (last ? last.nextElementSibling : list.firstElementChild)); };

function shift(mutate) {
  if (still()) { mutate(); return; }
  const others = partsIn(D.board).filter(c => c !== D.card), was = new Map(others.map(c => [c, c.getBoundingClientRect().top]));
  others.forEach(c => { const a = shifts.get(c); if (a) a.cancel(); });
  mutate();
  others.forEach(c => {
    const dy = was.get(c) - c.getBoundingClientRect().top;
    if (Math.abs(dy) > 1) shifts.set(c, c.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: SHIFT_MS, easing: EASE }));
  });
}
function follow() { D.ghost.style.transform = `translate3d(${D.x - D.gripX}px, ${D.y - D.gripY}px, 0)`; }

function columnUnder(cols) {
  const box = D.board.getBoundingClientRect();
  if (D.y < box.top - OUTSIDE_PX || D.x < box.left - OUTSIDE_PX || D.x > box.right + OUTSIDE_PX) return null;
  if (D.stepped) return cols[D.at];
  const away = c => Math.max(c.rect.left - D.x, D.x - c.rect.right, 0);
  return cols.reduce((a, b) => (away(b) < away(a) ? b : a));
}
function aim() {
  const cols = columnsOf(D.board), col = columnUnder(cols), list = col ? col.list : D.home.list;
  let next = D.home.next;
  if (col) {
    const top = list.getBoundingClientRect().top, ghostTop = D.y - D.gripY, cards = partsIn(list), held = cards.indexOf(D.card);
    const leadingEdge = k => ghostTop + (held < 0 ? D.height / 2 : k < held ? 0 : D.height);
    next = cards.find((c, k) => k !== held && leadingEdge(k) < top + c.offsetTop + c.offsetHeight / 2) || null;
  }
  if (D.card.parentElement !== list || nextPart(D.card) !== next) shift(() => put(list, D.card, next));
  cols.forEach(c => c.el.toggleAttribute('data-over', c === col));
  D.over = !!col;
}

function slideTo(cols, k) {
  const from = D.board.scrollLeft, to = from + cols[k].rect.left - D.board.getBoundingClientRect().left - padOf(D.board);
  Object.assign(D, { at: k, stepped: true, slide: still() ? null : { from, to, since: null } });
  if (!D.slide) D.board.scrollLeft = to;
}
function edges(now) {
  if (D.slide) {
    const s = D.slide; if (s.since == null) s.since = now;
    const k = Math.min(1, (now - s.since) / SLIDE_MS);
    D.board.scrollLeft = s.from + (s.to - s.from) * (1 - Math.pow(1 - k, 3));
    if (k >= 1) D.slide = null;
    return;
  }
  const box = D.board.getBoundingClientRect(), side = !overflows(D.board) ? 0 : D.x < box.left + EDGE_PX ? -1 : D.x > box.right - EDGE_PX ? 1 : 0;
  if (side !== D.side) { Object.assign(D, { side, since: now, stepped: false }); return; }
  if (!side || now - D.since < (D.stepped ? EDGE_REPEAT_MS : EDGE_HOLD_MS)) return;
  const cols = columnsOf(D.board), k = D.at + side;
  D.since = now;
  if (cols[k]) slideTo(cols, k);
}
function scrollPage() {
  const U = window.UI, port = U.scroller(), box = port === document.getElementById('main') ? port.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
  const board = D.board.getBoundingClientRect(), up = board.top < box.top ? box.top + SCROLL_ZONE_PX - D.y : 0, down = board.bottom > box.bottom - SCROLL_ZONE_PX ? D.y - box.bottom + SCROLL_ZONE_PX : 0, pull = up > 0 ? -up : down > 0 ? down : 0;
  if (pull) U.scrollTo(U.scrollTop() + Math.max(-1, Math.min(1, pull / SCROLL_ZONE_PX)) * SCROLL_STEP_PX);
}
function frame(now) {
  if (!D || D.phase !== 'held') return;
  if (!D.board.isConnected) { end(); return; }
  if (D.moved) { edges(now); scrollPage(); aim(); }
  requestAnimationFrame(frame);
}

function lift() {
  if (!D || D.phase !== 'pressed') return;
  if (!D.card.isConnected) { end(); return; }
  const r = D.card.getBoundingClientRect(), g = D.card.cloneNode(true);
  g.removeAttribute('data-part-card'); g.setAttribute('data-ghost', ''); g.setAttribute('aria-hidden', 'true'); g.setAttribute('inert', '');
  Object.assign(g.style, { width: `${r.width}px`, height: `${r.height}px` });
  document.body.appendChild(g);
  const pad = padOf(D.board), left = D.board.getBoundingClientRect().left, gaps = columnsOf(D.board).map(c => Math.abs(c.rect.left - left - pad));
  Object.assign(D, { phase: 'held', ghost: g, gripX: D.x0 - r.left, gripY: D.y0 - r.top, height: r.height, home: { list: D.card.parentElement, next: nextPart(D.card) }, at: gaps.indexOf(Math.min(...gaps)), side: 0, since: 0, stepped: false });
  D.card.setAttribute('data-held', '');
  D.board.setAttribute('data-dragging', '');
  if (D.pointer != null && D.board.setPointerCapture) D.board.setPointerCapture(D.pointer);
  const picked = window.getSelection && window.getSelection();
  if (picked && picked.removeAllRanges) picked.removeAllRanges();
  follow();
  requestAnimationFrame(frame);
}
function move(x, y) {
  D.x = x; D.y = y;
  const far = Math.hypot(x - D.x0, y - D.y0);
  if (D.phase === 'pressed') {
    if (D.touch && far > HOLD_SLOP_PX) letGo();
    else if (!D.touch && far > LIFT_PX) lift();
  }
  if (!D || D.phase !== 'held') return;
  if (far > LIFT_PX) D.moved = true;
  follow();
}
function letGo() { const { o } = D; end(); setTimeout(o.back, CLICK_AFTER_MS); }
function release(stay) {
  if (!D) return;
  if (D.phase === 'pressed') { letGo(); return; }
  if (D.phase !== 'held') return;
  if (stay && D.moved && D.board.isConnected) aim();
  const landed = stay && D.moved && D.over && D.board.isConnected;
  if (!landed && D.board.isConnected) shift(() => put(D.home.list, D.card, D.home.next));
  const to = landed ? { col: D.card.closest('[data-col]').dataset.col, before: (n => (n ? n.dataset.partCard : null))(nextPart(D.card)) } : null;
  D.phase = 'landing';
  const me = D, { o, id, card, ghost } = me, finish = () => { if (D === me) end(); if (to) o.drop(id, to.col, to.before); else o.back(); };
  if (still() || !card.isConnected || !ghost.animate) { finish(); return; }
  const r = card.getBoundingClientRect(), a = ghost.animate([{ transform: ghost.style.transform }, { transform: `translate3d(${r.left}px, ${r.top}px, 0)`, scale: '1' }], { duration: SETTLE_MS, easing: EASE, fill: 'forwards' });
  a.finished.then(finish, finish);
}
function end() {
  const was = D;
  if (!was) return;
  D = null;
  clearTimeout(was.timer);
  for (const [type, f] of WINDOW) window.removeEventListener(type, f, true);
  if (was.ghost) was.ghost.remove();
  was.card.removeAttribute('data-held');
  was.board.removeAttribute('data-dragging');
  columnsOf(was.board).forEach(c => c.el.removeAttribute('data-over'));
}
function press(board, o, e, at, touch) {
  if (D || e.target.closest('button, input, select, textarea, [data-no-drag]')) return;
  const card = e.target.closest('[data-part-card]');
  if (!card) return;
  D = { board, o, card, id: card.dataset.partCard, x0: at.clientX, y0: at.clientY, x: at.clientX, y: at.clientY, touch, pointer: touch ? null : e.pointerId, phase: 'pressed' };
  if (touch) D.timer = setTimeout(lift, HOLD_MS);
  for (const [type, f] of WINDOW) window.addEventListener(type, f, true);
}
const swallow = e => { e.preventDefault(); e.stopPropagation(); };
function dropped(e) {
  if (!D || D.touch || e.pointerId !== D.pointer) return;
  if (D.phase === 'held') { window.addEventListener('click', swallow, true); setTimeout(() => window.removeEventListener('click', swallow, true), CLICK_AFTER_MS); }
  release(e.type === 'pointerup');
}
const WINDOW = [
  ['pointermove', e => { if (D && !D.touch && e.pointerId === D.pointer) move(e.clientX, e.clientY); }],
  ['pointerup', dropped],
  ['pointercancel', dropped],
  ['keydown', e => { if (D && D.phase === 'held' && e.key === 'Escape') { swallow(e); release(false); } }],
  ['blur', e => { if (e.target === window) release(false); }],
];
function attach(board, o) {
  board.addEventListener('pointerdown', e => { if (e.pointerType !== 'touch' && e.button === 0 && !e.ctrlKey) press(board, o, e, e, false); });
  board.addEventListener('touchstart', e => { if (e.touches.length > 1) release(false); else press(board, o, e, e.touches[0], true); }, { passive: true });
  board.addEventListener('touchmove', e => {
    if (!D || !D.touch) return;
    if (D.phase !== 'pressed') { e.preventDefault(); e.stopPropagation(); }
    if (D.phase === 'pressed' || D.phase === 'held') move(e.touches[0].clientX, e.touches[0].clientY);
  }, { passive: false });
  board.addEventListener('touchend', e => { if (!D || !D.touch) return; if (D.phase !== 'pressed') e.preventDefault(); release(true); }, { passive: false });
  board.addEventListener('touchcancel', () => { if (D && D.touch) release(false); });
  board.addEventListener('contextmenu', e => { if (D && D.touch) e.preventDefault(); });
  board.addEventListener('dragstart', e => e.preventDefault());
}

window.CardDrag = { attach, active: () => !!D, cancel: end };
})();
