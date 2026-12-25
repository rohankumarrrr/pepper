'use strict';
const OV = require('../../core/overview.js');
const { rowName } = require('./adapt.js');

const PLAID_LOGOS = /^(?:plaid-merchant-logos|plaid-counterparty-logos)\.plaid\.com$/;
const GSTATIC = /^t[0-3]\.gstatic\.com$/;
const FAVICONS = 'https://www.google.com/s2/favicons';
const LOGO_DEV = 'https://api.logo.dev/v2/brands/logo', LOGO_DEV_SEARCH = 'https://api.logo.dev/v2/search';
const HOST = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const SEARCHES_PER_PULL = 20, SEARCH_AGAIN_MS = 30 * 864e5, STOP_SEARCHING = new Set([401, 402, 403, 429]);

function siteHost(site) {
  try {
    const h = new URL(/^https?:\/\//i.test(site) ? site : `https://${site}`).hostname.toLowerCase().replace(/^www\./, '');
    return HOST.test(h) ? h : null;
  } catch (e) { return null; }
}
function plaidLogo(url) {
  try { const u = new URL(url); return u.protocol === 'https:' && PLAID_LOGOS.test(u.hostname) && !u.username && !u.password && !u.port ? u.href : null; } catch (e) { return null; }
}
const logoDevUrl = host => `${LOGO_DEV}?domain=${host}`, faviconUrl = host => `${FAVICONS}?domain=${host}&sz=128`;
function logoUrl(t, viaLogoDev) {
  const plaid = t.logo ? plaidLogo(t.logo) : null;
  if (plaid) return plaid;
  const host = t.site ? siteHost(t.site) : null;
  return !host ? null : viaLogoDev ? logoDevUrl(host) : faviconUrl(host);
}
function logoDevHost(url) {
  const m = /^https:\/\/api\.logo\.dev\/v2\/brands\/logo\?domain=([a-z0-9.-]+)$/.exec(String(url));
  return m && siteHost(m[1]) === m[1] ? m[1] : null;
}
function fetchable(url) {
  if (plaidLogo(url) === url || logoDevHost(url)) return true;
  const m = /^https:\/\/www\.google\.com\/s2\/favicons\?domain=([a-z0-9.-]+)&sz=128$/.exec(String(url));
  return !!m && siteHost(m[1]) === m[1];
}
function logoDevDownload(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || u.hostname !== 'img.logo.dev' || u.username || u.password || u.port || !u.pathname.startsWith('/assets/')) return null;
    u.searchParams.set('size', '128');
    u.searchParams.set('format', 'png');
    return u.href;
  } catch (e) { return null; }
}
function hopAllowed(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
    return PLAID_LOGOS.test(u.hostname) || (GSTATIC.test(u.hostname) && u.pathname === '/faviconV2');
  } catch (e) { return false; }
}
function logoKey(url) {
  let h = 0xcbf29ce484222325n;
  for (const c of new TextEncoder().encode(url)) { h ^= BigInt(c); h = (h * 0x100000001b3n) & 0xffffffffffffffffn; }
  return h.toString(16).padStart(16, '0');
}

const nameOf = t => { const n = OV.logoName(rowName(t)); return n && n !== 'purchase' ? n : ''; };
function logosDoc(store, at, o) {
  const viaLogoDev = !!(o && o.logoDev), found = (o && o.found) || {}, seen = new Map();
  for (const t of Object.values((store && store.transactions) || {})) {
    const name = nameOf(t), hit = viaLogoDev && name && found[name] && siteHost(found[name].domain || '');
    const url = logoUrl(t, viaLogoDev) || (hit ? logoDevUrl(hit) : null);
    if (!url || !name) continue;
    const byUrl = seen.get(name) || new Map(), v = byUrl.get(url) || { url, plaid: plaidLogo(url) === url, rows: 0, date: '' };
    v.rows++;
    if (t.date > v.date) v.date = t.date;
    byUrl.set(url, v);
    seen.set(name, byUrl);
  }
  const better = (a, b) => (a.plaid !== b.plaid ? a.plaid : a.rows !== b.rows ? a.rows > b.rows : a.date !== b.date ? a.date > b.date : a.url < b.url);
  const names = {}, urls = {};
  for (const [name, byUrl] of [...seen].sort((a, b) => a[0].localeCompare(b[0]))) {
    const v = [...byUrl.values()].reduce((a, b) => (better(a, b) ? a : b));
    const k = logoKey(v.url);
    names[name] = k;
    urls[k] = v.url;
  }
  return { at, names, urls };
}
const sameLogos = d => JSON.stringify({ names: (d && d.names) || {}, urls: (d && d.urls) || {} });

function toSearch(store, doc, found, now) {
  const byName = new Map();
  for (const t of Object.values((store && store.transactions) || {})) {
    if (typeof t.merchant_name !== 'string' || !t.merchant_name.trim() || +t.amount < 0) continue;
    const name = nameOf(t);
    if (!name || Object.hasOwn(doc.names, name)) continue;
    const f = found[name];
    if (f && (f.domain || Date.parse(now) - Date.parse(f.at) < SEARCH_AGAIN_MS)) continue;
    const v = byName.get(name) || { name, query: t.merchant_name.trim(), rows: 0 };
    v.rows++;
    byName.set(name, v);
  }
  return [...byName.values()].sort((a, b) => b.rows - a.rows || a.name.localeCompare(b.name)).slice(0, SEARCHES_PER_PULL);
}
const squashed = name => OV.logoName(String(name || '').normalize('NFKD').replace(/\p{M}/gu, '')).replace(/^the /, '').replace(/ /g, '');
function confidentDomain(query, results) {
  const want = squashed(query), list = Array.isArray(results) ? results : [], top = list[0];
  const named = r => !!r && typeof r.name === 'string' && squashed(r.name) === want;
  const host = top && typeof top.domain === 'string' ? siteHost(top.domain) : null;
  if (!want || !named(top) || ![`${want}.com`, `the${want}.com`].includes(host)) return null;
  return list.slice(1).some(named) ? null : host;
}
async function findDomains(list, o) {
  const out = {}, fetchImpl = o.fetchImpl;
  for (const w of list) {
    let body = null;
    try {
      const r = await fetchImpl(`${LOGO_DEV_SEARCH}?q=${encodeURIComponent(w.query)}&method=match&limit=5`, { redirect: 'manual', headers: { authorization: `Bearer ${o.key}`, accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
      if (STOP_SEARCHING.has(r.status)) break;
      if (r.status !== 200) continue;
      body = await r.json();
    } catch (e) { break; }
    out[w.name] = { domain: confidentDomain(w.query, body && body.data), at: o.at };
  }
  return out;
}

module.exports = { logosDoc, sameLogos, logoUrl, logoKey, fetchable, hopAllowed, siteHost, logoDevHost, logoDevDownload, faviconUrl, toSearch, confidentDomain, findDomains, SEARCHES_PER_PULL, SEARCH_AGAIN_MS };
