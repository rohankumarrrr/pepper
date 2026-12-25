'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const source = fs.readFileSync(path.join(__dirname, '..', 'app', 'drag.js'), 'utf8');

const COLUMNS = ['idea', 'guess', 'picked', 'booked', 'paid'];
const TOP = 100, HEAD = 40, CARD = 90, GAP = 8, PAD = 10, FRAME_MS = 16;
const attr = k => 'data-' + k.replace(/[A-Z]/g, c => '-' + c.toLowerCase());

class El {
  constructor(tag, attrs, kids) {
    Object.assign(this, { tag, attrs: Object.assign({}, attrs), children: [], parentElement: null, style: {}, on: {}, animations: [], scrollLeft: 0 });
    for (const k of kids || []) this.insertBefore(k, null);
    this.dataset = new Proxy({}, { get: (t, k) => this.attrs[attr(k)] });
  }
  setAttribute(k, v) { this.attrs[k] = v; }
  removeAttribute(k) { delete this.attrs[k]; }
  toggleAttribute(k, on) { if (on) this.attrs[k] = ''; else delete this.attrs[k]; }
  matches(sel) { return sel.split(', ').some(s => (s[0] === '[' ? s.slice(1, -1) in this.attrs : s === this.tag)); }
  closest(sel) { for (let n = this; n; n = n.parentElement) if (n.matches(sel)) return n; return null; }
  querySelectorAll(sel) { return this.children.flatMap(c => (c.matches(sel) ? [c] : []).concat(c.querySelectorAll(sel))); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  remove() { if (this.parentElement) { this.parentElement.children = this.parentElement.children.filter(c => c !== this); this.parentElement = null; } }
  insertBefore(c, next) { c.remove(); const at = next ? this.children.indexOf(next) : -1; this.children.splice(at < 0 ? this.children.length : at, 0, c); c.parentElement = this; }
  appendChild(c) { this.insertBefore(c, null); }
  cloneNode() { return new El(this.tag, this.attrs); }
  get firstElementChild() { return this.children[0] || null; }
  get nextElementSibling() { return this.parentElement.children[this.parentElement.children.indexOf(this) + 1] || null; }
  get isConnected() { return !!this.closest('body'); }
  get offsetTop() { return this.parentElement.children.indexOf(this) * (CARD + GAP); }
  get offsetHeight() { return CARD; }
  addEventListener(type, f) { (this.on[type] = this.on[type] || []).push(f); }
  animate(frames) { const a = { frames, cancel() {}, finished: Promise.resolve() }; this.animations.push(a); return a; }
}

function setUp({ phone, still, cards } = {}) {
  const width = phone ? 320 : 180, W = phone ? 390 : 1000, step = width + (phone ? 16 : 12);
  const has = Object.assign({ idea: [], guess: ['stay', 'food', 'metro', 'todo'], picked: ['flight'], booked: [], paid: [] }, cards);
  const parts = {}, lists = {};
  const board = new El('div', {}, COLUMNS.map(k => new El('section', { 'data-col': k }, [lists[k] = new El('div', { 'data-col-list': '' }, has[k].length ? has[k].map(id => (parts[id] = new El('div', { 'data-part-card': id }, [new El('a'), new El('button')]))) : [new El('p')])])));
  const rect = (left, top, w, h) => ({ left, top, width: w, height: h, right: left + w, bottom: top + h });
  const page = { scroll: 0 }, topOf = () => TOP - page.scroll;
  board.clientWidth = W; board.scrollWidth = phone ? PAD * 2 + step * COLUMNS.length : W;
  board.getBoundingClientRect = () => rect(0, topOf(), W, 600);
  board.children.forEach((col, k) => { col.getBoundingClientRect = () => rect(PAD + k * step - board.scrollLeft, topOf(), width, 600); lists[COLUMNS[k]].getBoundingClientRect = () => rect(PAD + k * step - board.scrollLeft, topOf() + HEAD, width, 500); });
  for (const c of Object.values(parts)) c.getBoundingClientRect = () => { const l = c.parentElement.getBoundingClientRect(); return rect(l.left, l.top + c.offsetTop, width, CARD); };
  const body = new El('body', {}, [board]), on = {}, clock = { now: 0, timers: [], frames: [] }, calls = [];
  const ctx = {
    document: { body, getElementById: () => null }, WeakMap, Map, Math, Object, Array, parseFloat, getComputedStyle: () => ({ paddingLeft: `${PAD}px` }), matchMedia: () => ({ matches: !!still }), innerHeight: 900,
    addEventListener: (t, f) => { (on[t] = on[t] || new Set()).add(f); }, removeEventListener: (t, f) => { if (on[t]) on[t].delete(f); },
    setTimeout: (f, ms) => { const t = { f, at: clock.now + ms }; clock.timers.push(t); return t; }, clearTimeout: t => { clock.timers = clock.timers.filter(z => z !== t); },
    requestAnimationFrame: f => { clock.frames.push(f); }, UI: { scroller: () => ({}), scrollTop: () => page.scroll, scrollTo: y => { page.scroll = Math.max(0, y); } },
  };
  ctx.window = ctx; vm.createContext(ctx); vm.runInContext(source, ctx);
  ctx.CardDrag.attach(board, { drop: (...a) => calls.push(['drop', ...a]), back: () => calls.push(['back']) });
  const wait = ms => { for (const end = clock.now + ms; clock.now < end;) { clock.now += FRAME_MS; clock.timers.filter(t => t.at <= clock.now).forEach(t => { ctx.clearTimeout(t); t.f(); }); clock.frames.splice(0).forEach(f => f(clock.now)); } };
  const fire = (type, target, more) => {
    const e = Object.assign({ type, target, button: 0, pointerId: 1, prevented: false, stopped: false, preventDefault() { e.prevented = true; }, stopPropagation() { e.stopped = true; } }, more);
    for (const f of [...(on[type] || [])]) f(e);
    for (let n = target; n && n.on && !e.stopped; n = n.parentElement) for (const f of n.on[type] || []) f(e);
    return e;
  };
  const middle = el => { const r = el.getBoundingClientRect(); return { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }; };
  const D = { board, parts, lists, calls, ctx, win: vm.runInContext('window', ctx), body, clock, page, wait, fire, middle, columnMiddle: k => middle(board.children[COLUMNS.indexOf(k)]),
    order: k => lists[k].querySelectorAll('[data-part-card]').map(c => c.attrs['data-part-card']), over: () => board.children.filter(c => 'data-over' in c.attrs).map(c => c.attrs['data-col']), ghost: () => body.querySelector('[data-ghost]'),
    settle: async () => { for (let k = 0; k < 5; k++) await null; },
    mouse: { down: (el, at) => fire('pointerdown', el, Object.assign({ pointerType: 'mouse' }, at || middle(el))), move: at => { fire('pointermove', board, at); wait(FRAME_MS * 2); }, up: async at => { fire('pointerup', board, at); await D.settle(); } },
    touch: { down: (el, at) => fire('touchstart', el, { touches: [at || middle(el)] }), move: (el, at) => { const e = fire('touchmove', el, { touches: [at] }); wait(FRAME_MS * 2); return e; }, up: async el => { const e = fire('touchend', el, { touches: [] }); await D.settle(); return e; } } };
  return D;
}

test('with a mouse, a card can be dropped on any of the five columns, empty ones too, and the one under it lights up', async () => {
  for (const to of COLUMNS) {
    const D = setUp(), at = D.columnMiddle(to);
    D.mouse.down(D.parts.food);
    D.mouse.move(at);
    assert.deepStrictEqual(D.over(), [to]);
    assert.ok(D.ghost(), 'the lifted card follows the pointer');
    assert.ok('data-held' in D.parts.food.attrs, 'and leaves a gap where it would land');
    assert.ok(D.order(to).includes('food'));
    await D.mouse.up(at);
    assert.deepStrictEqual(D.calls.map(c => c.slice(0, 3)), [['drop', 'food', to]]);
    assert.deepStrictEqual([D.ghost(), D.over(), 'data-held' in D.parts.food.attrs, 'data-dragging' in D.board.attrs], [null, [], false, false], 'nothing of the drag is left behind');
  }
});

test('held over a card, it takes that card\'s place, going up or down', async () => {
  for (const [id, over, before] of [['todo', 'stay', 'stay'], ['stay', 'todo', null], ['metro', 'food', 'food'], ['food', 'metro', 'todo'], ['flight', 'food', 'food']]) {
    const D = setUp(), at = D.middle(D.parts[over]);
    D.mouse.down(D.parts[id]);
    D.mouse.move(at);
    await D.mouse.up(at);
    assert.deepStrictEqual(D.calls, [['drop', id, 'guess', before]], `${id} held over ${over}`);
  }
});

test('a click stays a click: nothing lifts under five pixels, and only a drag swallows the click that follows it', async () => {
  const D = setUp(), at = D.middle(D.parts.food), link = D.parts.food.children[0];
  D.mouse.down(link, at);
  D.mouse.move({ clientX: at.clientX + 3, clientY: at.clientY });
  await D.mouse.up(at);
  assert.strictEqual(D.fire('click', link).prevented, false, 'the name opens the part');
  assert.deepStrictEqual(D.calls, []);
  D.mouse.down(link, at);
  D.mouse.move(D.columnMiddle('paid'));
  await D.mouse.up(D.columnMiddle('paid'));
  assert.strictEqual(D.fire('click', link).prevented, true, 'letting go of a drag opens nothing');
  D.wait(100);
  assert.strictEqual(D.fire('click', link).prevented, false, 'the next click works');
  assert.strictEqual(D.fire('dragstart', link).prevented, true, 'the browser never drags the link itself');
  D.mouse.down(D.parts.stay.children[1], D.middle(D.parts.stay));
  D.mouse.move(D.columnMiddle('paid'));
  assert.strictEqual(D.ghost(), null, 'pressing the tick doesn\'t lift the card');
});

test('Escape, leaving the window, a second finger or letting go outside the board puts the card back', async () => {
  const outside = { clientX: 500, clientY: 10 };
  for (const [what, stop] of [['Escape', D => D.fire('keydown', D.body, { key: 'Escape' })], ['leaving the window', D => D.fire('blur', D.win)], ['letting go above the board', D => { D.mouse.move(outside); return D.mouse.up(outside); }]]) {
    const D = setUp();
    D.mouse.down(D.parts.food);
    D.mouse.move(D.columnMiddle('paid'));
    await stop(D);
    await D.settle();
    assert.deepStrictEqual([D.calls, D.order('guess'), D.ghost()], [[['back']], ['stay', 'food', 'metro', 'todo'], null], what);
  }
  const D = setUp({ phone: true });
  D.touch.down(D.parts.food);
  D.wait(400);
  D.fire('touchstart', D.board, { touches: [{}, {}] });
  await D.settle();
  assert.deepStrictEqual(D.calls, [['back']], 'a second finger');
});

test('on a phone a swipe scrolls and a hold lifts', async () => {
  const D = setUp({ phone: true, cards: { idea: ['stay', 'food'], guess: [] } }), card = D.parts.food, at = D.middle(card);
  D.touch.down(card, at);
  assert.strictEqual(D.touch.move(card, { clientX: at.clientX - 40, clientY: at.clientY }).prevented, false, 'the browser scrolls');
  D.wait(600);
  assert.strictEqual(D.ghost(), null, 'a swipe never lifts, however long it goes on');
  assert.strictEqual((await D.touch.up(card)).prevented, false);
  D.touch.down(card, at);
  assert.strictEqual((await D.touch.up(card)).prevented, false, 'a tap is a tap');
  D.touch.down(card, at);
  D.wait(400);
  assert.ok(D.ghost(), 'a hold lifts it');
  const up = { clientX: at.clientX, clientY: D.middle(D.parts.stay).clientY };
  assert.strictEqual(D.touch.move(card, up).prevented, true, 'and the page stays put under it');
  assert.strictEqual((await D.touch.up(card)).prevented, true, 'letting go isn\'t a tap');
  assert.deepStrictEqual(D.calls.filter(c => c[0] === 'drop'), [['drop', 'food', 'idea', 'stay']]);
});

test('on a phone, holding a card at an edge steps through every column and back', async () => {
  const D = setUp({ phone: true, cards: { idea: ['stay', 'food'], guess: [] } }), right = { clientX: 380, clientY: 200 }, left = { clientX: 8, clientY: 200 };
  D.touch.down(D.parts.food);
  D.wait(400);
  D.touch.move(D.parts.food, right);
  const seen = [];
  for (let k = 0; k < 400; k++) { D.wait(FRAME_MS); const o = D.over()[0]; if (seen[seen.length - 1] !== o) seen.push(o); }
  assert.deepStrictEqual(seen.filter(k => COLUMNS.indexOf(k) > 1), ['picked', 'booked', 'paid'], 'each column in turn, and it stops at the last');
  D.touch.move(D.parts.food, left);
  D.wait(500);
  assert.deepStrictEqual(D.over(), ['booked'], 'the other edge goes back');
  await D.touch.up(D.parts.food);
  assert.deepStrictEqual(D.calls.map(c => c.slice(0, 3)), [['drop', 'food', 'booked']]);
});

test('the page scrolls to reach the rest of the board, and stops at its edge, so the board never slides out from under the card', async () => {
  const D = setUp({ phone: true }), at = { clientX: 60, clientY: 20 };
  D.page.scroll = 160;
  D.touch.down(D.parts.metro);
  D.wait(400);
  D.touch.move(D.parts.metro, at);
  D.wait(3000);
  assert.ok(D.board.getBoundingClientRect().top <= 14, `the board stops at the top of the screen, not at ${D.board.getBoundingClientRect().top}`);
  assert.deepStrictEqual(D.over().length, 1, 'still over a column');
  await D.touch.up(D.parts.metro);
  assert.strictEqual(D.calls[0][0], 'drop');
});

test('a board that goes away mid-drag takes the drag with it, and reduced motion moves nothing by animation', async () => {
  const D = setUp();
  D.mouse.down(D.parts.food);
  D.mouse.move(D.columnMiddle('paid'));
  D.board.remove();
  D.wait(FRAME_MS * 2);
  assert.deepStrictEqual([D.ghost(), D.ctx.CardDrag.active(), D.calls], [null, false, []]);
  const S = setUp({ still: true }), at = S.columnMiddle('paid');
  S.mouse.down(S.parts.food);
  S.mouse.move(at);
  const ghost = S.ghost();
  await S.mouse.up(at);
  assert.strictEqual(ghost.animations.length + Object.values(S.parts).reduce((a, c) => a + c.animations.length, 0), 0);
  assert.deepStrictEqual(S.calls.map(c => c.slice(0, 3)), [['drop', 'food', 'paid']]);
});

test('the page holds its redraws from the moment you press a card, and hears when you let go, after any click', async () => {
  for (const [what, letGo] of [['a tap', D => D.touch.up(D.parts.food)], ['a swipe', D => D.touch.move(D.parts.food, { clientX: 20, clientY: 500 })], ['a scroll the browser takes over', D => D.fire('touchcancel', D.parts.food)]]) {
    const D = setUp({ phone: true });
    assert.strictEqual(D.ctx.CardDrag.active(), false);
    D.touch.down(D.parts.food);
    assert.strictEqual(D.ctx.CardDrag.active(), true, 'a redraw now would take the card from under your finger');
    letGo(D);
    assert.deepStrictEqual([D.ctx.CardDrag.active(), D.calls.length], [false, 0], `${what}: its click comes before a redraw`);
    D.wait(100);
    assert.deepStrictEqual(D.calls, [['back']], what);
  }
});
