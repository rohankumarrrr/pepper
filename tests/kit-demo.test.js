const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

test('switching demo mode keeps the page but drops what names your data: a plan’s id never shows in demo', async () => {
  const any = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'length' ? 0 : k === Symbol.iterator ? [][Symbol.iterator].bind([]) : any()), apply: () => any(), set: () => true });
  const doc = new Proxy({ querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, documentElement: any(), body: any(), cookie: '', readyState: 'complete', addEventListener() {} }, { get: (t, k) => (k in t ? t[k] : any()) });
  const loc = { pathname: '/', hash: '#plans/zz-private-getaway', search: '', hostname: 'localhost', origin: 'http://localhost', assign(h) { this.assigned = h; this.hash = String(h).replace(/^[^#]*/, ''); }, reload() { this.reloaded = true; } };
  const win = { HTMLScriptElement: class {}, document: doc, location: loc, setTimeout, clearTimeout, fetch: async () => ({ ok: true, status: 200 }), confirm: () => true, alert() {}, matchMedia: () => ({ matches: false, addEventListener() {} }), localStorage: { getItem: () => null, setItem() {} }, navigator: { platform: '' }, console, Math, JSON, Date, Intl };
  for (const k of ['addEventListener', 'requestAnimationFrame', 'getComputedStyle', 'MutationObserver', 'ResizeObserver', 'IntersectionObserver', 'CustomEvent', 'Event', 'HTMLElement', 'history', 'performance']) win[k] = any();
  const ctx = vm.createContext(win); ctx.window = ctx.self = ctx.parent = ctx;
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ui', 'kit.js'), 'utf8'), ctx, { filename: 'ui/kit.js' });
  await ctx.Kit.demo.set(true);
  assert.deepStrictEqual([loc.hash, !!loc.reloaded], ['#plans', true]);
});
