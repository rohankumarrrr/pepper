import { Live } from './live.js';
import { Brain } from './brain.js';
import { identify } from './auth.js';
import { unfurl } from './unfurl.js';
import API from '../../api/handlers.js';
import BR from '../../api/brain.js';
import D1 from '../../api/stores/d1.js';
import MCP from '../../api/mcp.js';
import OAuthLib from '../../api/oauth.js';
import WritesLib from '../../api/writes.js';
import MCPWrite from '../../api/mcp-write.js';
import ICal from '../../api/ical.js';
import Demo from '../../api/demo.js';
import DemoRoutes from '../../api/demo-routes.js';
import Logos from '../../api/logos.js';

const { OAuth, consentPage, page, esc, SCOPE, WRITE } = OAuthLib;
const { Writes } = WritesLib;
const { Feeds } = ICal;

export { Live, Brain };

const MAX_BODY = 2 * 1024 * 1024;
const STALE_MS = 10 * 60 * 1000;
const json = (o, status = 200, extra) => new Response(JSON.stringify(o), { status, headers: Object.assign({ 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }, extra || {}) });
const plain = (t, status) => new Response(t, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
const live = (env, demo) => env.LIVE.get(env.LIVE.idFromName(demo ? 'pepper-demo' : 'pepper'));
const brain = env => env.BRAIN.get(env.BRAIN.idFromName('pepper'));
const tell = (env, ctx, msg, demo) => ctx.waitUntil(live(env, demo).broadcast(msg, !!demo).catch(() => {}));
const buildOf = env => (env.CF_VERSION_METADATA && env.CF_VERSION_METADATA.id) || null;
const ID = /^[a-z0-9][a-z0-9-]{0,80}$/;

function toResponse(r) {
  if (r.raw !== undefined) return new Response(r.raw, { status: r.status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  if (r.text !== undefined) return new Response(r.text, { status: r.status, headers: { 'content-type': r.type || 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
  return json(r.json, r.status);
}
async function body(request) {
  if (+(request.headers.get('content-length') || 0) > MAX_BODY) throw Object.assign(new Error('Too large'), { status: 413 });
  const t = await request.text();
  if (t.length > MAX_BODY) throw Object.assign(new Error('Too large'), { status: 413 });
  return t;
}
const sameOrigin = (request, url) => { const o = request.headers.get('Origin'); return !o || o === url.origin; };

const lastImport = async store => { const d = await store.getDoc('imports/banks'); if (!d) return null; const l = JSON.parse(d.text); return { importedAt: l.importedAt, asOf: l.asOf, through: l.coverage && l.coverage.transactionsThrough }; };
const headerSafe = o => JSON.stringify(o).replace(/[\u007f-\uffff]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

async function refresh(request, env, ctx, store) {
  const b = brain(env), st = await b.status(), pulls = await BR.pullsNow(store, st.needs);
  if (request.method === 'GET') return json({ ready: st.ready, needs: st.needs, running: st.running, last: await lastImport(store), pulls, failed: st.last && !st.last.ok ? st.last.message : null });
  if (request.method !== 'POST') return plain('Method not allowed', 405);
  if (!/application\/json/.test(request.headers.get('content-type') || '')) return plain('Forbidden', 403);
  let o = {};
  try { o = JSON.parse((await body(request)) || '{}') || {}; } catch (e) {  }
  if (!st.ready) return o.auto ? json({ skipped: true, needs: st.needs, pulls }) : json({ error: 'not_set_up', needs: st.needs, pulls, message: `Pepper still needs ${st.missing[0]}` }, 409);
  if (o.auto) {
    if (st.running) return json({ running: true, pulls }, 202);
    if (Date.now() - (Date.parse(pulls.triedAt) || 0) < STALE_MS) return json({ skipped: true, pulls });
    ctx.waitUntil(b.pull('focus'));
    return json({ started: true, pulls }, 202);
  }
  const r = await b.pull('manual');
  return r.ok ? json(Object.assign({ ok: true, last: await lastImport(store), pulls: r.pulls }, r.summary)) : json({ error: r.code || 'failed', message: r.message, pulls: r.pulls }, 500);
}
async function connections(request, env, url, what) {
  if (request.method !== 'POST') return plain('Method not allowed', 405);
  if (!/application\/json/.test(request.headers.get('content-type') || '') || !sameOrigin(request, url)) return plain('Forbidden', 403);
  const b = brain(env);
  let o = {};
  try { o = JSON.parse((await body(request)) || '{}') || {}; } catch (e) { return plain('Bad JSON', 400); }
  const str = (v, max) => (typeof v === 'string' && v.length <= max ? v : null);
  if (what === 'refresh') {
    const id = str(o.id, 200);
    if (!id) return plain('Which connection?', 400);
    if (id === 'simplefin') { const r = await b.refreshSimplefin(); return json(r, r.ok ? 200 : 500); }
    const r = await b.refreshOne(id);
    return json(r, r.ok ? 200 : 500);
  }
  if (what === 'simplefin') {
    const token = str(o.token, 2000);
    if (o.disconnect !== true && !token) return plain('Paste a SimpleFIN setup token.', 400);
    const r = await b.simplefin(o.disconnect === true ? { disconnect: true } : { token });
    return json(r, r.ok ? 200 : r.status || 500);
  }
  if (what === 'disconnect') return disconnect(o, b);
  if (what === 'link') {
    const r = await b.link({ kind: str(o.kind, 20), id: str(o.id, 200) });
    return json(r, r.ok ? 200 : 500);
  }
  if (what === 'linked') {
    const inst = o.institution && typeof o.institution === 'object' ? { institution_id: str(o.institution.institution_id, 80), name: str(o.institution.name, 120) } : null;
    const r = await b.linked({ publicToken: str(o.publicToken, 400), institution: inst, id: str(o.id, 200) });
    return json(r, r.ok ? 200 : r.code === 'already_connected' ? 409 : 500);
  }
  return plain('Not found', 404);
}
async function disconnect(o, b) {
  if (typeof o.id !== 'string' || !o.id || o.id.length > 200) return plain('Which connection?', 400);
  const r = await b.unlink(o.id);
  return json(r, r.ok ? 200 : r.status || 500);
}

async function readLink(request) {
  if (request.method !== 'POST') return plain('Method not allowed', 405);
  if (!/application\/json/.test(request.headers.get('content-type') || '')) return plain('Forbidden', 403);
  let o = {};
  try { o = JSON.parse((await body(request)) || '{}') || {}; } catch (e) { return plain('Bad JSON', 400); }
  try { return json({ option: await unfurl(null, o.url) }); } catch (e) { return json({ error: e.code || 'failed', message: e.message }, e.status || 500); }
}

// External: Cloudflare Access bypasses /mcp and /.well-known for everyone, so no Access login or service token arrives there.
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type, authorization, mcp-protocol-version', 'access-control-max-age': '86400' };
const oauthOf = (env, url) => new OAuth(env.DB, url.origin);
const unauthorized = url => new Response(JSON.stringify({ error: 'invalid_token', error_description: 'Connect with OAuth (or a personal token) to use Pepper.' }), { status: 401, headers: {
  'content-type': 'application/json', 'cache-control': 'no-store',
  'www-authenticate': `Bearer realm="Pepper", resource_metadata="${url.origin}/.well-known/oauth-protected-resource/mcp", scope="${SCOPE}"` } });
async function mcpRequest(request, env, url, who) {
  if (request.method !== 'POST') return new Response('Pepper\'s MCP server takes POST (no event stream).', { status: 405, headers: { allow: 'POST' } });
  const o = request.headers.get('Origin');
  if (o && o !== url.origin) return plain('Forbidden', 403);
  if (!who) {
    const m = (request.headers.get('Authorization') || '').match(/^Bearer\s+(\S+)$/i);
    who = m ? await oauthOf(env, url).verify(m[1]) : null;
    if (!who) return unauthorized(url);
  }
  const write = String(who.scope || '').split(/\s+/).includes(WRITE), whoIs = { grant: who.grant || who.email, app: who.app || who.email || 'An MCP client' };
  const r = await brain(env).mcp(await body(request), { write, who: whoIs });
  return r.json === null ? new Response(null, { status: 202 }) : json(r.json, r.status);
}
async function oauthPublic(request, env, url, path) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const A = oauthOf(env, url);
  if (path.startsWith('/.well-known/oauth-protected-resource')) return json(A.resourceMetadata(), 200, CORS);
  if (path === '/.well-known/oauth-authorization-server') return json(A.serverMetadata(), 200, CORS);
  if (request.method !== 'POST') return plain('Method not allowed', 405);
  const text = await body(request), type = request.headers.get('content-type') || '';
  let p = {};
  try { p = /application\/json/.test(type) ? JSON.parse(text || '{}') : Object.fromEntries(new URLSearchParams(text)); } catch (e) { return json({ error: 'invalid_request', error_description: 'Bad body' }, 400, CORS); }
  try {
    if (path === '/mcp/register') return json(await A.register(p), 201, CORS);
    return json(await A.token(p), 200, Object.assign({ pragma: 'no-cache' }, CORS));
  } catch (e) {
    if (e.oauth) return json(e.oauth, e.status, CORS);
    throw e;
  }
}
async function authorize(request, env, url, who) {
  const A = oauthOf(env, url), frame = { 'x-frame-options': 'DENY', 'content-security-policy': "frame-ancestors 'none'; default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https: http://localhost:* http://127.0.0.1:*" };
  const html = (h, status) => new Response(h, { status: status || 200, headers: Object.assign({ 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }, frame) });
  const params = request.method === 'POST' ? Object.fromEntries(new URLSearchParams(await body(request))) : Object.fromEntries(url.searchParams);
  const ok = await A.checkAuthorize(params);
  if (ok.page) return html(page('Can’t connect', `<h1>This app can’t connect to Pepper</h1><p>${esc(ok.page)}</p>`), 400);
  if (ok.bounce) return Response.redirect(ok.bounce, 302);
  if (request.method === 'GET') { const { decision, allow_write, ...rest } = params; return html(consentPage(ok, rest, who.email)); }
  return Response.redirect(params.decision === 'allow' ? await A.approve(ok, who.email, params.allow_write === '1') : A.deny(ok), 302);
}
async function apps(request, env, url, id) {
  const A = oauthOf(env, url);
  if (request.method === 'GET' && !id) return json({ apps: await A.grants() });
  if (request.method === 'POST' && !id) { const o = JSON.parse((await body(request)) || '{}'); return json(await A.personal(o.name, env.OWNER_EMAIL, !!o.write), 201); }
  if (request.method === 'DELETE' && id) return json({ revoked: await A.revoke(id) });
  return plain('Not found', 404);
}

async function calendarFeed(request, env, url, token) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return plain('Method not allowed', 405);
  if (!(await new Feeds(env.DB).verify(token))) return plain('Not found', 404);
  const v = await brain(env).calendar();
  const text = ICal.ics(v, { origin: url.origin, stamp: new Date().toISOString(), timeZone: env.TIME_ZONE });
  return new Response(request.method === 'HEAD' ? null : text, { headers: { 'content-type': 'text/calendar; charset=utf-8', 'content-disposition': 'inline; filename="pepper.ics"',
    'cache-control': 'private, max-age=300', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex', 'referrer-policy': 'no-referrer' } });
}
async function calFeeds(request, env, rest) {
  const F = new Feeds(env.DB);
  if (request.method === 'GET' && !rest) return json({ feeds: await F.list() });
  if (request.method === 'POST' && !rest) { const o = JSON.parse((await body(request)) || '{}'); return json(await F.mint(o.name, env.OWNER_EMAIL), 201); }
  if (request.method === 'DELETE' && rest) return json({ revoked: await F.revoke(rest) });
  return plain('Not found', 404);
}

async function agentWrites(request, env, ctx, url, store, rest) {
  const W = new Writes(env.DB);
  if (request.method === 'GET' && !rest) return json(await W.overview());
  if (request.method !== 'POST') return plain('Method not allowed', 405);
  const m = rest.match(/^(proposals|changes)\/([a-z0-9_]+)\/(apply|discard|undo)$/);
  if (!m) return plain('Not found', 404);
  const [, kind, id, act] = m, fail = e => json({ error: 'refused', message: e.message }, e.tool ? 409 : 500);
  try {
    if (kind === 'changes' && act === 'undo') {
      const r = await W.undo(id, { by: 'you' });
      tell(env, ctx, { t: 'data', keys: r.keys.concat('agent-writes') });
      return json({ ok: true, undone: r.title });
    }
    if (kind !== 'proposals' || act === 'undo') return plain('Not found', 404);
    if (act === 'discard') { const ok = await W.decide(id, 'discarded', { result: 'Discarded by you' }); tell(env, ctx, { t: 'data', keys: ['agent-writes'] }); return ok ? json({ ok: true }) : json({ error: 'refused', message: 'It was already decided.' }, 409); }
    const r = await MCPWrite.applyProposal(store, W, id, { today: MCP.todayIn(env.TIME_ZONE) });
    tell(env, ctx, { t: 'data', keys: (r.keys || []).concat('agent-writes') });
    if (r.applied && r.pull) ctx.waitUntil(brain(env).pull('manual'));
    return r.failed ? json({ error: 'failed', message: r.message }, 409) : json({ ok: true, change: r.change });
  } catch (e) { return fail(e); }
}

const DEMO_COOKIE = (url, on) => `pepper-demo=${on ? '1' : ''}; Path=/; SameSite=Lax${url.protocol === 'https:' ? '; Secure' : ''}; Max-Age=${on ? 60 * 60 * 24 * 30 : 0}`;
async function demoSwitch(request, env, url, what) {
  if (request.method !== 'POST' || !/application\/json/.test(request.headers.get('content-type') || '')) return plain('Method not allowed', 405);
  if (what === 'start') await Demo.storeOn(env.DB, MCP.todayIn(env.TIME_ZONE)).ready(true);
  else if (what !== 'stop') return plain('Not found', 404);
  return json({ ok: true, demo: what === 'start' }, 200, { 'set-cookie': DEMO_COOKIE(url, what === 'start') });
}
const DEV_CLIENT = `<script>
(() => {
  let lastEdit = 0, retry = 250, dropped = false, going = false;
  ['input', 'click', 'keydown'].forEach(t => addEventListener(t, () => { lastEdit = Date.now(); }, true));
  const reload = () => { if (going) return; going = true; (function go() { const wait = lastEdit + 3000 - Date.now(); wait > 0 ? setTimeout(go, wait) : location.reload(); })(); };
  (function connect() {
    const ws = new WebSocket('ws://' + location.host + '/__live');
    ws.onopen = () => { retry = 250; if (dropped) reload(); };
    ws.onmessage = e => { try { if (JSON.parse(e.data).t === 'dev-reload') reload(); } catch (err) {} };
    ws.onclose = () => { dropped = true; setTimeout(connect, retry = Math.min(retry * 2, 5000)); };
  })();
})();
</script>`;
const withDev = (env, r) => (env.DEV === '1' && r.status === 200 && /text\/html/.test(r.headers.get('content-type') || '')
  ? new HTMLRewriter().on('body', { element: e => e.append(DEV_CLIENT, { html: true }) }).transform(r) : r);
async function asset(env, request, path) {
  const tag = request.headers.get('If-None-Match'), url = new URL(path, request.url);
  const r = await env.ASSETS.fetch(new Request(url, { headers: tag ? { 'If-None-Match': tag } : {} }));
  const out = new Response(r.body, r);
  out.headers.set('cache-control', 'private, no-cache');
  out.headers.set('content-security-policy', "frame-ancestors 'self'");
  return withDev(env, out);
}
async function dashboard(env, request, store, id) {
  if (!(await store.decisionHas(id, 'file'))) return plain('Unknown simulation', 404);
  const file = await store.getDoc(`decision/${id}`);
  if (JSON.parse(file.text).type === 'cashflow') return Response.redirect(new URL(`/#sim/${id}`, request.url).href, 302);
  return asset(env, request, '/app/decision.html');
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    let path;
    try { path = decodeURIComponent(url.pathname); } catch (e) { return plain('Bad URL', 400); }
    if (path.includes('..') || path.includes('\0')) return plain('Bad path', 400);
    const who = await identify(request, env);
    try {
      if (path === '/mcp') return await mcpRequest(request, env, url, who);
      if (path.startsWith('/.well-known/oauth-') || path === '/mcp/register' || path === '/mcp/token') return await oauthPublic(request, env, url, path);
      const cal = path.match(/^\/cal\/(pf_[A-Za-z0-9_-]{40,64})\.ics$/);
      if (cal) return await calendarFeed(request, env, url, cal[1]);
    } catch (e) {
      return plain(e.status === 413 ? 'Too large' : `Pepper hit an error: ${e.message}`, e.status || 500);
    }
    if (!who) return plain('Sign in to Pepper first.', 403);
    const demo = Demo.isOn(request);
    const store = demo ? Demo.storeOn(env.DB, MCP.todayIn(env.TIME_ZONE)) : new D1.D1Store(env.DB);
    try {
      if (path.startsWith('/api/demo/')) { if (!sameOrigin(request, url)) return plain('Forbidden', 403); return demoSwitch(request, env, url, path.slice('/api/demo/'.length)); }
      if (demo && (path.startsWith('/api/') || path === '/__live' || /^\/d\//.test(path))) await store.ready();
      if (path === '/__live') {
        if (request.headers.get('Upgrade') !== 'websocket') return plain('Expected a WebSocket', 426);
        if (!sameOrigin(request, url)) return plain('Forbidden', 403);
        const st = demo ? { running: false, needs: null } : await brain(env).status();
        const hello = headerSafe({ t: 'hello', pulls: await BR.pullsNow(store, st.needs), running: st.running, version: buildOf(env) });
        return live(env, demo).fetch(new Request(request, { headers: Object.assign(Object.fromEntries(request.headers), { 'x-pepper-hello': hello, 'x-pepper-demo': demo ? '1' : '' }) }));
      }
      if (request.method !== 'GET' && request.method !== 'HEAD' && !sameOrigin(request, url)) return plain('Forbidden', 403);
      if (path === '/__dev/reload' && who.dev && request.method === 'POST') { await Promise.all([live(env).broadcast({ t: 'dev-reload' }), live(env, true).broadcast({ t: 'dev-reload' })]); return new Response(null, { status: 204 }); }
      if (path === '/api/whoami') return json({ email: who.email, dev: !!who.dev, aud: who.aud || null });
      if (demo && path.startsWith('/api/') && path !== '/api/unfurl') {
        if (request.method !== 'GET' && request.method !== 'DELETE' && !/^(application\/json|text\/markdown)/.test(request.headers.get('content-type') || '')) return plain('Forbidden', 403);
        const r = await DemoRoutes.serve(store, { path, build: buildOf(env), since: url.searchParams.get('since'), held: url.searchParams.get('build'), method: request.method, ifMatch: request.headers.get('If-Match'), body: request.method === 'GET' ? undefined : await body(request) }, msg => tell(env, ctx, msg, true));
        return r ? toResponse(r) : plain('Not found', 404);
      }
      if (path === '/api/hub' && request.method === 'GET') return toResponse(await API.hub(store, { build: buildOf(env), since: url.searchParams.get('since'), held: url.searchParams.get('build') }));
      { const m = path.match(/^\/logo\/([0-9a-f]{16})$/);
        if (m) { if (demo || request.method !== 'GET') return plain('No logo', 404); const r = await Logos.serveLogo(store, m[1], { site: request.headers.get('Sec-Fetch-Site'), logoDevKey: env.LOGO_DEV_KEY || null }); return new Response(r.body, { status: r.status, headers: r.headers }); } }
      if (path.startsWith('/api/data/') || /^\/d\/[a-z0-9-]+\/api\/plan$/.test(path)) {
        const key = path.startsWith('/api/data/') ? path.slice('/api/data/'.length) : `plan/${path.split('/')[2]}`;
        const r = await API.data(store, { method: request.method, key, body: request.method === 'PUT' ? await body(request) : undefined, ifMatch: request.headers.get('If-Match') });
        if (r.changed.length) tell(env, ctx, { t: 'data', keys: r.changed });
        if (r.changed.includes('budgets/txn-overrides')) ctx.waitUntil(brain(env).relabel());
        return toResponse(r);
      }
      { const m = path.match(/^\/api\/simulations(?:\/([a-z0-9][a-z0-9-]{0,80}))?$/);
        if (m) {
          if (!/application\/json/.test(request.headers.get('content-type') || '')) return plain('Forbidden', 403);
          const r = await API.simulations(store, { method: request.method, id: m[1], body: await body(request) });
          if (r.changed.length) tell(env, ctx, { t: 'data', keys: r.changed });
          return toResponse(r);
        } }
      if (path === '/api/refresh') return refresh(request, env, ctx, store);
      if (path.startsWith('/api/connections/')) return connections(request, env, url, path.slice('/api/connections/'.length));
      if (path === '/api/apps' || path.startsWith('/api/apps/')) return apps(request, env, url, path.slice('/api/apps/'.length) || null);
      if (path === '/api/feeds' || path.startsWith('/api/feeds/')) return calFeeds(request, env, path.slice('/api/feeds/'.length) || null);
      if (path === '/oauth/authorize') return authorize(request, env, url, who);
      if (path === '/api/writes' || path.startsWith('/api/writes/')) {
        const rest = path.slice('/api/writes/'.length) || '';
        return agentWrites(request, env, ctx, url, store, rest);
      }
      if (path === '/api/unfurl') return readLink(request);
      if (request.method !== 'GET' && request.method !== 'HEAD') return plain('Method not allowed', 405);
      if (path === '/' || path === '/index.html') return asset(env, request, '/app/index.html');
      const m = path.match(/^\/d\/([a-z0-9-]+)\/$/);
      if (m && ID.test(m[1])) return dashboard(env, request, store, m[1]);
      if (/^\/d\/[a-z0-9-]+$/.test(path)) return Response.redirect(new URL(path + '/' + url.search, url).toString(), 301);
      if (/^\/(app|ui|core)\/[a-z0-9._-]+\.(js|css|svg|html|png|webmanifest)$/i.test(path)) return asset(env, request, path);
      if (path === '/favicon.ico') return asset(env, request, '/app/favicon-32.png');
      // External: Safari asks the site root for /apple-touch-icon.png and -precomposed.png where it doesn't read the page's <link>.
      if (path === '/apple-touch-icon.png' || path === '/apple-touch-icon-precomposed.png') return asset(env, request, '/app/apple-touch-icon.png');
      return plain('Not found', 404);
    } catch (e) {
      return plain(e.status === 413 ? 'Too large' : `Pepper hit an error: ${e.message}`, e.status || 500);
    }
  },
};
