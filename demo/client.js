'use strict';
const Demo = require('../api/demo.js');
const Routes = require('../api/demo-routes.js');
const API = require('../api/handlers.js');

const pad = n => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const NO_LINKS = { error: 'demo', message: 'The demo can’t read other sites. Type the name and price instead.' };

function makeServer(storage) {
  const store = Demo.storeInTab(storage, today()), sockets = new Set();
  const versioned = async msg => Object.assign({}, msg, { at: await store.hubAt() });
  const tell = async msg => { const heard = msg.t === 'data' || (msg.t === 'pull' && msg.state !== 'running') ? await versioned(msg) : msg; for (const s of sockets) s.hear(heard); };
  const hello = async () => { await ready; return versioned({ t: 'hello', pulls: API.pullsOf(await store.lastPull()), version: null }); };
  let ready = store.ready();
  async function answer(req) {
    if (req.path === '/api/demo/start') { ready = store.ready(true); await ready; return { status: 200, json: { ok: true, demo: true } }; }
    await ready;
    if (req.path === '/api/whoami') return { status: 200, json: { email: 'demo', dev: false, aud: null } };
    if (req.path === '/api/unfurl') return { status: 422, json: NO_LINKS };
    return (await Routes.serve(store, req, tell)) || { status: 404, text: 'Not found' };
  }
  return { answer, hello, sockets };
}

function install(win) {
  const inside = (() => { try { return win.parent !== win && win.parent.PepperDemo ? win.parent.PepperDemo : null; } catch (e) { return null; } })();
  const server = inside || makeServer(win.sessionStorage);
  win.PepperDemo = server;
  const realFetch = win.fetch.bind(win), RealSocket = win.WebSocket;

  win.fetch = async (input, init) => {
    const o = init || {}, url = new URL(typeof input === 'string' ? input : input.url || String(input), win.location.href);
    if (url.origin !== win.location.origin || !(url.pathname.startsWith('/api/') || url.pathname === '/ui/logos.svg')) return realFetch(input, init);
    if (url.pathname === '/ui/logos.svg') return new win.Response('', { status: 200, headers: { 'content-type': 'image/svg+xml' } });
    const headers = new win.Headers(o.headers || {}), r = await server.answer({ path: decodeURIComponent(url.pathname), since: url.searchParams.get('since'), held: url.searchParams.get('build'), method: (o.method || 'GET').toUpperCase(), ifMatch: headers.get('if-match'), body: o.body });
    const body = r.raw !== undefined ? r.raw : r.text !== undefined ? r.text : JSON.stringify(r.json);
    return new win.Response(body, { status: r.status, headers: { 'content-type': r.text !== undefined ? r.type || 'text/plain; charset=utf-8' : 'application/json' } });
  };

  class DemoSocket {
    constructor(address) {
      if (!String(address).endsWith('/__live')) return new RealSocket(address);
      setTimeout(async () => { server.sockets.add(this); if (this.onopen) this.onopen({}); this.hear(await server.hello()); }, 0);
    }
    hear(msg) { this.say(JSON.stringify(msg)); }
    say(data) { setTimeout(() => { try { if (this.onmessage) this.onmessage({ data }); } catch (e) { server.sockets.delete(this); } }, 0); }
    send(data) { if (data === 'ping') this.say('pong'); }
    close() { server.sockets.delete(this); }
  }
  win.WebSocket = DemoSocket;
  win.addEventListener('pagehide', () => { for (const s of [...server.sockets]) if (s instanceof DemoSocket) server.sockets.delete(s); });

  if (!inside) win.document.addEventListener('click', e => {
    const a = e.target.closest && e.target.closest('a[href]'), href = a && a.getAttribute('href');
    if (!href || e.defaultPrevented) return;
    const sim = href.match(/^\/d\/([a-z0-9-]+)\/?/), to = href.startsWith('/#') ? win.PepperSite.home + href.slice(1) : sim ? win.PepperSite.dashboard(sim[1]) : null;
    if (to) { e.preventDefault(); win.location.href = to; }
  });
}

module.exports = { install, makeServer };
if (typeof window !== 'undefined' && window.PepperSite) install(window);
