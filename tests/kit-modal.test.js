const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

test('closing a side panel twice still hides its scrim: the second close leaves the first one’s fade to finish', async () => {
  const any = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'length' ? 0 : k === Symbol.iterator ? [][Symbol.iterator].bind([]) : any()), apply: () => any(), set: () => true });
  const doc = new Proxy({ querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, documentElement: any(), body: any(), cookie: '' }, { get: (t, k) => (k in t ? t[k] : any()) });
  const win = { document: doc, setTimeout, clearTimeout, matchMedia: () => ({ matches: false, addEventListener() {} }), localStorage: { getItem: () => null, setItem() {} }, location: { hash: '', pathname: '/', search: '' }, navigator: { platform: '' }, console, Math, JSON, Date, Intl };
  for (const k of ['addEventListener', 'requestAnimationFrame', 'getComputedStyle', 'MutationObserver', 'ResizeObserver', 'IntersectionObserver', 'CustomEvent', 'Event', 'HTMLElement', 'history', 'performance']) win[k] = any();
  const ctx = vm.createContext(win); ctx.window = ctx.self = ctx;
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ui', 'kit.js'), 'utf8'), ctx, { filename: 'ui/kit.js' });
  const classes = new Set(), scrim = { hidden: true, closest: () => null, classList: { add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c) } };
  ctx.Kit.modal(scrim, true, []);
  assert.strictEqual(scrim.hidden, false);
  ctx.Kit.modal(scrim, false, []);
  ctx.Kit.modal(scrim, false, []);
  await new Promise(r => setTimeout(r, 300));
  assert.strictEqual(scrim.hidden, true, 'the scrim stayed over the page');
});
