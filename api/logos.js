'use strict';
const LG = require('../importers/plaid/logos.js');
const { BLOB_KEYS } = require('./blobs.js');

const TYPES = /^image\/(?:png|jpeg|gif|webp|x-icon|vnd\.microsoft\.icon)$/;
const MAX_BYTES = 64 * 1024, MISS_MS = 7 * 864e5, STAND_IN_MS = 864e5, MAX_HOPS = 3, KEY = /^[0-9a-f]{16}$/;
const HEADERS = { 'cache-control': 'private, max-age=2592000, immutable', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'", 'cross-origin-resource-policy': 'same-origin' };
const STAND_IN_CACHE = `private, max-age=${STAND_IN_MS / 1000}`;

const toB64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); };
const fromB64 = b64 => { const s = atob(b64), out = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i); return out; };
const parse = text => { try { return JSON.parse(text); } catch (e) { return null; } };
const missing = () => ({ status: 404, headers: { 'cache-control': 'private, no-store', 'cross-origin-resource-policy': 'same-origin' }, body: null });
const image = (type, b64, standIn) => ({ status: 200, headers: Object.assign({ 'content-type': type }, HEADERS, standIn ? { 'cache-control': STAND_IN_CACHE } : {}), body: fromB64(b64) });
const kept = had => !!had && !!had.b64 && TYPES.test(had.type);
const attempt = async f => { try { return await f(); } catch (e) { return null; } };
async function bytesOf(r) {
  if (!r || typeof r !== 'object' || !r.headers) return null;
  const type = (r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase(), size = +(r.headers.get('content-length') || 0);
  if (!r.ok || !TYPES.test(type) || size > MAX_BYTES) return null;
  const bytes = await attempt(() => capped(r, MAX_BYTES));
  return bytes && bytes.length ? { type, b64: toB64(bytes) } : null;
}

async function capped(r, max) {
  if (!r.body || !r.body.getReader) { const all = new Uint8Array(await r.arrayBuffer()); return all.length <= max ? all : null; }
  const reader = r.body.getReader(), parts = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > max) { await reader.cancel().catch(() => {}); return null; }
    parts.push(value);
  }
  const out = new Uint8Array(n);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
async function fetchLogo(url, fetchImpl) {
  let at = url;
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    const r = await fetchImpl(at, { redirect: 'manual', signal: AbortSignal.timeout(8000), headers: { accept: 'image/png,image/jpeg,image/webp,image/gif,image/x-icon' } });
    if (r.status < 300 || r.status >= 400) return r;
    const next = r.headers.get('location');
    if (!next) return null;
    const to = new URL(next, at).href;
    if (!LG.hopAllowed(to)) return null;
    at = to;
  }
  return null;
}
const INDEXING = Symbol('logo.dev is still indexing this brand');
async function viaLogoDev(url, key, fetchImpl) {
  const r = await fetchImpl(url, { redirect: 'manual', signal: AbortSignal.timeout(15000), headers: { authorization: `Bearer ${key}`, accept: 'application/json' } });
  if (r.status === 202) return INDEXING;
  if (r.status !== 200) return null;
  const bytes = await capped(r, 16 * 1024), body = bytes ? parse(new TextDecoder().decode(bytes)) : null;
  const download = LG.logoDevDownload(body && body.data && body.data.url);
  return download ? fetchLogo(download, fetchImpl) : null;
}
async function serveLogo(store, key, o) {
  o = o || {};
  if (!KEY.test(key || '') || (o.site && o.site !== 'same-origin' && o.site !== 'none')) return missing();
  const doc = await store.getDoc('imports/logos'), urls = ((doc && parse(doc.text)) || {}).urls || {}, url = Object.hasOwn(urls, key) ? urls[key] : null;
  if (!url || !LG.fetchable(url)) return missing();
  const fromLogoDev = LG.logoDevHost(url);
  await store.ensureBlobs();
  const blob = BLOB_KEYS.logo + key, now = o.now || Date.now(), found = parse(await store.getBlob(blob)), had = found && found.url === url ? found : null;
  if (kept(had) && !(had.standIn && now - Date.parse(had.at) >= STAND_IN_MS)) return image(had.type, had.b64, had.standIn);
  if (had && had.miss && now - Date.parse(had.at) < MISS_MS) return missing();
  if (fromLogoDev && !o.logoDevKey) return kept(had) ? image(had.type, had.b64, true) : missing();
  const fetchImpl = o.fetchImpl || fetch;
  let got = null, standIn = false, indexing = false;
  if (fromLogoDev) {
    const r = await attempt(() => viaLogoDev(url, o.logoDevKey, fetchImpl));
    indexing = r === INDEXING;
    got = indexing ? null : await bytesOf(r);
    if (!got) { got = await bytesOf(await attempt(() => fetchLogo(LG.faviconUrl(fromLogoDev), fetchImpl))); standIn = !!got; }
  } else got = await bytesOf(await attempt(() => fetchLogo(url, fetchImpl)));
  const at = new Date(now).toISOString();
  if (!got && kept(had)) { await store.putBlob(blob, JSON.stringify(Object.assign({}, had, { at }))); return image(had.type, had.b64, had.standIn); }
  if (!got && indexing) return missing();
  await store.putBlob(blob, JSON.stringify(got ? Object.assign({ url, type: got.type, b64: got.b64, at }, standIn ? { standIn: true } : {}) : { url, miss: true, at }));
  return got ? image(got.type, got.b64, standIn) : missing();
}

module.exports = { serveLogo, fetchLogo, MAX_BYTES, MISS_MS, STAND_IN_MS };
