'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function makeStore(seed) {
  const docs = new Map(), series = {};
  for (const [k, v] of Object.entries(seed.docs)) docs.set(k, { text: typeof v === 'string' ? v : JSON.stringify(v, null, 2) + '\n', savedAt: v && v.savedAt ? v.savedAt : null });
  for (const [k, v] of Object.entries(seed.series)) series[k] = JSON.parse(JSON.stringify(v));
  return {
    docs, seriesData: series,
    async getDoc(key) { return docs.get(key) || null; },
    async putDoc(key, text, o) {
      o = o || {};
      let savedAt = null; try { savedAt = JSON.parse(text).savedAt || null; } catch (e) {}
      if (o.guard) { const cur = docs.get(key); if (cur && cur.savedAt && cur.savedAt !== o.ifMatch) return { conflict: cur.savedAt }; }
      docs.set(key, { text, savedAt });
      return { ok: true };
    },
    async deleteDoc(key) { docs.delete(key); },
    async series(name) { return series[name] || []; },
    async docKeys() { return [...docs.keys()].sort(); },
    async getDocs(keys, prefix) { return Object.fromEntries([...docs.entries()].filter(([k]) => (keys ? keys.includes(k) : !prefix || k.startsWith(prefix))).map(([k, d]) => [k, d.text])); },
    async taxYears() { return [...docs.keys()].map(k => (k.match(/^taxes\/(\d{4})\/inputs$/) || [])[1]).filter(Boolean).sort(); },
    async decisionExists(id) { return docs.has(`decision/${id}`) || docs.has(`plan/${id}`); },
    async decisionHas(id, what) { return what === 'file' ? docs.has(`decision/${id}`) : false; },
  };
}

const unescaped = t => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const camel = k => k.replace(/-(\w)/g, (m, c) => c.toUpperCase());
function controlsIn(html, el) {
  return [...html.matchAll(/<(input|textarea|select|button|a|details)\b((?:\s+[\w-]+(?:="[^"]*")?)*)\s*>/g)].map(m => {
    const attrs = Object.fromEntries([...m[2].matchAll(/([\w-]+)(?:="([^"]*)")?/g)].map(a => [a[1], unescaped(a[2] || '')])), node = el(m[1], true);
    const inside = html.slice(m.index + m[0].length).split(`</${m[1]}>`)[0];
    for (const [k, v] of Object.entries(attrs)) if (k.startsWith('data-')) node.dataset[camel(k.slice(5))] = v;
    node.type = attrs.type || m[1]; node.checked = 'checked' in attrs; node.disabled = 'disabled' in attrs;
    node.value = m[1] === 'textarea' ? unescaped(inside) : m[1] === 'select' ? unescaped((inside.match(/<option value="([^"]*)" selected/) || inside.match(/<option value="([^"]*)"/) || [])[1] || '') : attrs.value || '';
    return node;
  });
}

function makeDom(onScript, absent, cookie, pressable) {
  const bySel = new Map(), added = new Map(), missing = new Set(absent || []);
  const place = c => { if (c && c.id) added.set('#' + c.id, c); return c; };
  function el(tag, drawnInPage) {
    const store = { tagName: String(tag || 'div').toUpperCase(), dataset: {}, style: { setProperty() {}, removeProperty() {}, getPropertyValue: () => '' }, children: [], childNodes: [], innerHTML: '', textContent: '', value: '', hidden: false, attributes: {}, options: [] };
    const lastHeard = {}, drawn = { html: null, controls: [] };
    const held = c => { if (c && typeof c === 'object') c.leave = () => { store.children = store.children.filter(x => x !== c); if (c.id) added.delete('#' + c.id); }; return place(c); };
    const controls = sel => {
      const by = pressable && /^(\w*)\[data-([\w-]+)(?:="([^"]*)")?\]$/.exec(sel);
      if (!by) return [];
      if (drawn.html !== store.innerHTML) Object.assign(drawn, { html: store.innerHTML, controls: controlsIn(String(store.innerHTML), el) });
      return drawn.controls.filter(c => camel(by[2]) in c.dataset && (!by[1] || c.tagName === by[1].toUpperCase()) && (by[3] == null || c.dataset[camel(by[2])] === by[3]));
    };
    const classList = { add() {}, remove() {}, toggle() {}, contains() { return false; }, replace() {} };
    const fns = {
      querySelector: sel => getSel(sel), querySelectorAll: controls, getElementsByTagName: () => [], getElementsByClassName: () => [],
      closest: () => (drawnInPage ? el('div') : null), matches: () => false, contains: () => false,
      addEventListener(t, f) { lastHeard[t] = f; }, emit: (t, e) => lastHeard[t](e), removeEventListener() {}, dispatchEvent() { return true; },
      appendChild: c => { if (c && c.tagName === 'SCRIPT') onScript(c); return place(c); }, prepend: (...cs) => { store.children.unshift(...cs.map(held)); }, append: (...cs) => { store.children.push(...cs.map(held)); }, remove() { if (store.leave) store.leave(); }, insertBefore: c => c, removeChild: c => c, replaceWith() {}, replaceChildren() {}, insertAdjacentHTML() {}, insertAdjacentElement() {}, after() {}, before() {},
      setAttribute(k, v) { store.attributes[k] = String(v); }, getAttribute: k => (k in store.attributes ? store.attributes[k] : null), removeAttribute(k) { delete store.attributes[k]; }, hasAttribute: k => k in store.attributes, toggleAttribute() {},
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 800, bottom: 400, width: 800, height: 400, x: 0, y: 0 }),
      focus() {}, blur() {}, click() {}, scrollIntoView() {}, scrollTo() {}, scrollBy() {}, animate: () => ({ finished: Promise.resolve(), cancel() {} }),
      getContext: () => new Proxy({}, { get: () => () => ({}) }), cloneNode: () => el(tag), showModal() {}, close() {}, setPointerCapture() {}, releasePointerCapture() {},
      getTotalLength: () => 100, getPointAtLength: () => ({ x: 0, y: 0 }), getBBox: () => ({ x: 0, y: 0, width: 100, height: 20 }), getComputedTextLength: () => 50,
    };
    return new Proxy(store, {
      get(t, k) {
        if (k === 'classList') return classList;
        if (k in fns) return fns[k];
        if (k in t) return t[k];
        if (typeof k === 'string' && /^(client|offset|scroll)(Width|Height)$/.test(k)) return 800;
        if (typeof k === 'string' && /^(client|offset|scroll)(Top|Left)$/.test(k)) return 0;
        return undefined;
      },
      set(t, k, v) { t[k] = v; return true; },
    });
  }
  function getSel(sel) { if (added.has(sel)) return added.get(sel); if (missing.has(sel)) return null; if (!bySel.has(sel)) bySel.set(sel, el('div')); return bySel.get(sel); }
  const documentElement = el('html'), head = el('head'), body = el('body'), listeners = {};
  const document = {
    documentElement, head, body, cookie: cookie || '', readyState: 'complete', visibilityState: 'visible',
    querySelector: getSel, querySelectorAll: () => [], getElementById: id => getSel('#' + id), createElement: t => el(t), createElementNS: (ns, t) => el(t), createTextNode: () => el('text'),
    createDocumentFragment: () => el("frag"), addEventListener(type, f) { (listeners[type] = listeners[type] || []).push(f); }, removeEventListener() {}, dispatchEvent() { return true; }, activeElement: null, hasFocus: () => false, execCommand() {},
  };
  return { document, getSel, bySel, fire: (type, target) => (listeners[type] || []).forEach(f => f({ type, target, preventDefault() {} })) };
}

async function run(root, opts) {
  const seed = opts.seed, store = opts.store || Object.assign(makeStore(seed), { demo: /pepper-demo=1/.test(opts.cookie || '') }), API = require(path.join(root, 'api', 'handlers.js'));
  const log = [];
  let nowMs = opts.now;
  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(nowMs); else super(...a); }
    static now() { return nowMs; }
  }
  const intervals = [], waits = [], heard = {}, listen = (type, f) => { (heard[type] = heard[type] || []).push(f); };
  const ctx = {};
  const dom = makeDom(scriptEl => {
    const rel = String(scriptEl.src).replace(/^\//, '');
    try { vm.runInContext(fs.readFileSync(path.join(root, rel), 'utf8'), ctx, { filename: rel }); setTimeout(() => scriptEl.onload && scriptEl.onload(), 0); }
    catch (e) { setTimeout(() => scriptEl.onerror && scriptEl.onerror(e), 0); }
  }, opts.absent, opts.cookie, opts.pressable);
  const resp = (status, body, type) => ({ ok: status >= 200 && status < 300, status, type: 'basic', headers: { get: () => type }, json: async () => (typeof body === 'string' ? JSON.parse(body) : body), text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
  async function fetch(url, o) {
    o = o || {};
    url = String(url);
    if (opts.fetch) { const r = await opts.fetch(url, o, resp); if (r !== undefined) return r; }
    const m = url.match(/^\/api\/data\/(.+)$/);
    if (m) {
      const method = o.method || 'GET', key = m[1];
      const headers = o.headers || {};
      if (method !== 'GET') log.push({ method, key, ifMatch: headers['if-match'] || null, body: o.body });
      const r = await API.data(store, { method, key, body: o.body, ifMatch: headers['if-match'] || null });
      if (r.raw !== undefined) return resp(r.status, r.raw, 'application/json');
      if (r.text !== undefined) return resp(r.status, r.text, r.type || 'text/plain');
      return resp(r.status, r.json, 'application/json');
    }
    const sim = url.match(/^\/api\/simulations(?:\/([a-z0-9-]+))?$/);
    if (sim) {
      log.push({ method: o.method, key: `simulations/${sim[1] || ''}`, body: o.body });
      const r = await API.simulations(store, { method: o.method, id: sim[1], body: o.body });
      return resp(r.status, r.text !== undefined ? r.text : r.json, 'application/json');
    }
    if (url === '/api/hub') { const r = await API.hub(store); return resp(r.status, r.raw, 'application/json'); }
    if (url.startsWith('/api/refresh')) return resp(200, { skipped: true, needs: opts.needs || null }, 'application/json');
    return resp(200, '', 'text/plain');
  }
  const storage = new Map();
  const html = fs.readFileSync(path.join(root, opts.page || 'app/index.html'), 'utf8');
  const sheets = [...html.matchAll(/<link rel="stylesheet" href="\/([^"]+\.css)">/g)].map(m => fs.readFileSync(path.join(root, m[1]), 'utf8')).join('\n');
  const tokens = new Map([...sheets.matchAll(/(--[\w-]+):\s*([^;}]+)/g)].reverse().map(m => [m[1], m[2]]));
  Object.assign(ctx, {
    console: opts.quiet ? { log() {}, warn() {}, error: (...a) => log.push({ consoleError: a.map(String).join(' ') }), info() {} } : console,
    Date: FakeDate, Math, JSON, Intl, Promise, URLSearchParams, URL, Map, Set, WeakMap, Symbol, Error, TypeError, Array, Object, Number, String, Boolean, RegExp, Proxy, Reflect,
    setTimeout: (f, ms) => { waits.push(ms || 0); const long = ms >= 1000, t = setTimeout(f, long ? ms / 100 : Math.min(ms || 0, 5)); if (long) t.unref(); return t; }, clearTimeout, setInterval: (f, ms) => { intervals.push({ f, ms }); return intervals.length; }, clearInterval() {},
    requestAnimationFrame: () => 0, cancelAnimationFrame() {}, queueMicrotask,
    fetch, document: dom.document, localStorage: { getItem: k => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => storage.set(k, String(v)), removeItem: k => storage.delete(k) },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    location: { pathname: opts.pathname || '/', ...(opts.pathname ? { hostname: '127.0.0.1' } : {}), search: '', hash: '', origin: 'http://127.0.0.1:8787', protocol: 'http:', host: '127.0.0.1:8787', href: 'http://127.0.0.1:8787/', reload() {}, replace(h) { this.hash = String(h).replace(/^[^#]*/, ''); } },
    history: { replaceState() {}, pushState() {} }, navigator: { userAgent: 'node', clipboard: {}, vibrate() {} },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {} }),
    getComputedStyle: () => new Proxy({}, { get: (t, k) => (k === 'getPropertyValue' ? name => tokens.get(name) || '' : '') }),
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} }, IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} }, MutationObserver: class { observe() {} disconnect() {} },
    WebSocket: opts.WebSocket || class { constructor() { this.readyState = 0; } send() {} close() {} }, Event: class { constructor(t) { this.type = t; } }, CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } },
    HTMLElement: class {}, HTMLScriptElement: class {}, Element: class {}, Node: class {}, CSS: { escape: s => s, supports: () => false }, innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1, scrollY: 0,
    addEventListener: listen, removeEventListener() {}, scrollTo() {}, getSelection: () => ({ removeAllRanges() {} }), performance: { now: () => 0 }, structuredClone,
    TextEncoder, TextDecoder, atob, btoa, crypto: globalThis.crypto, AbortController, Blob: class {},
  });
  ctx.window = ctx; ctx.self = ctx; ctx.globalThis = ctx;
  vm.createContext(ctx);
  const srcs = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1].replace(/^\//, ''));
  for (const rel of srcs) {
    let code = fs.readFileSync(path.join(root, rel), 'utf8');
    if (rel === 'app/hub.js') {
      const tail = "boot().catch(err => {";
      if (!code.includes(tail)) throw new Error('hub tail not found');
      code = code.replace(tail, `window.__hub = { S, loadAll, route, put, plannedCtx, setStatus };
window.__boot = () => boot();
(() => {}) (err => {`);
    }
    vm.runInContext(code, ctx, { filename: rel });
  }
  const settle = async () => { for (let i = 0; i < 40; i++) await new Promise(r => setTimeout(r, 2)); };
  return {
    ctx, H: ctx.__hub, store, log, dom, intervals, waits, settle,
    fire(type, e) { for (const f of heard[type] || []) f(e || {}); dom.fire(type); },
    shown(sel) {
      const fill = (html, depth) => depth > 4 ? html : String(html).replace(/<(\w+)([^>]*?) id="([^"]+)"([^>]*)><\/\1>/g, (all, tag, a, id, b) => { const inner = dom.bySel.get('#' + id); return inner && inner.innerHTML ? `<${tag}${a} id="${id}"${b}>${fill(inner.innerHTML, depth + 1)}</${tag}>` : all; });
      return fill(dom.getSel(sel || '#view').innerHTML, 0);
    },
    setNow(ms) { nowMs = ms; },
    type(sel, text) { const e = dom.getSel(sel); e.value = text; e.emit('input', { target: e }); },
    async go(hash) { ctx.location.hash = hash; (heard.hashchange || []).forEach(f => f({ type: 'hashchange' })); await settle(); },
    async boot() { await ctx.__boot(); await settle(); },
    tick: async () => { for (const i of intervals.filter(x => x.ms === 60000)) i.f(); await settle(); },
  };
}

module.exports = { run, makeStore };
