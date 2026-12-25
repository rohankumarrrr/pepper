'use strict';
const { linkConfig, updateConfig } = require('../importers/plaid/link-core.js');
const { NOT_OFFERED } = require('../importers/plaid/sync-core.js');
const { BLOB_KEYS: K } = require('./blobs.js');

const parse = (t, dflt) => { try { return JSON.parse(t); } catch (e) { return dflt; } };
const enc = s => new TextEncoder().encode(s);
const b64 = buf => { let s = ''; for (const b of new Uint8Array(buf)) s += String.fromCharCode(b); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const fail = (code, status, message) => Object.assign(new Error(message), { code, status });

const keyOf = async secret => crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', enc('pepper-plaid-tokens|' + secret)), 'AES-GCM', false, ['encrypt', 'decrypt']);
async function seal(secret, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return JSON.stringify({ v: 1, iv: b64(iv), ct: b64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyOf(secret), enc(JSON.stringify(obj)))) });
}
async function unseal(secret, text) {
  const o = parse(text, null);
  if (!o || !o.iv || !o.ct) return null;
  try { return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(o.iv) }, await keyOf(secret), unb64(o.ct)))); } catch (e) { return null; }
}
const LOCKED = 'This Plaid secret can\'t open the bank access Pepper saved, most likely because another secret locked it. Put the old PLAID_SECRET back. If you don\'t have it, disconnect each bank on Accounts and connect it again.';
async function tokens(store, plaid) {
  const text = plaid && plaid.secret ? await store.getBlob(K.tokens) : null;
  if (text == null) return {};
  const mine = await unseal(plaid.secret, text);
  if (!mine) throw fail('locked', 409, LOCKED);
  return mine;
}
const readable = (store, plaid) => tokens(store, plaid).catch(e => { if (e.code !== 'locked') throw e; return null; });
async function keepToken(store, plaid, itemId, token) {
  const mine = await tokens(store, plaid);
  mine[itemId] = token;
  await store.putBlob(K.tokens, await seal(plaid.secret, mine));
}
async function dropToken(store, plaid, itemId, banksLeft) {
  if (!banksLeft) return store.deleteBlob(K.tokens);
  const mine = await readable(store, plaid);
  if (!mine) return;
  delete mine[itemId];
  await store.putBlob(K.tokens, await seal(plaid.secret, mine));
}
const UNREADABLE = 'Pepper can\'t read its list of connected banks, so it changed nothing. Put its database back to a time before the list broke (Cloudflare\'s D1 Time Travel does that), then try again.';
async function itemsOf(store) {
  const text = await store.getBlob(K.items), items = text == null ? [] : parse(text, null);
  if (!Array.isArray(items)) throw fail('unreadable', 409, UNREADABLE);
  return items;
}
const anyBank = store => itemsOf(store).then(items => items.length > 0, e => { if (e.code !== 'unreadable') throw e; return true; });

let changing = Promise.resolve();
function oneAtATime(change) {
  const mine = changing.then(change);
  changing = mine.catch(() => {});
  return mine;
}
const settled = () => changing;

async function linkToken(call, { kind, accessToken }) {
  const r = await call('/link/token/create', accessToken ? updateConfig(accessToken) : linkConfig(kind));
  return { token: r.link_token, expires: r.expiration || null };
}
async function linkNew({ store, call, plaid }, kind) {
  await tokens(store, plaid);
  await itemsOf(store);
  return linkToken(call, { kind });
}

const sameLogin = (st, bank, accounts) => {
  const there = Object.values(st.accounts || {}).filter(a => { const i = (st.items || {})[a.item_id] || {}; return !i.removed && (i.institution_id || i.institution) === bank; });
  return accounts.some(a => there.some(b => a.subtype === b.subtype && a.mask && a.mask === b.mask));
};
const linked = (ctx, { publicToken, institution }) => oneAtATime(async () => {
  await tokens(ctx.store, ctx.plaid);
  const items = await itemsOf(ctx.store);
  const ex = await ctx.call('/item/public_token/exchange', { public_token: publicToken });
  const name = (institution && institution.name) || 'Your bank', id = (institution && institution.institution_id) || null;
  const { accounts } = await ctx.call('/accounts/get', { access_token: ex.access_token }).catch(() => ({ accounts: [] }));
  if (sameLogin(ctx.st || {}, id || name, accounts || [])) {
    try { await ctx.call('/item/remove', { access_token: ex.access_token }); } catch (e) {  }
    throw fail('already_connected', 409, `${name} is already connected with those accounts. To add another account there, use Reconnect on it instead.`);
  }
  await keepToken(ctx.store, ctx.plaid, ex.item_id, ex.access_token);
  const item = { item_id: ex.item_id, institution: name, institution_id: id, added: (ctx.now || new Date()).toISOString() };
  items.push(item);
  await ctx.store.putBlob(K.items, JSON.stringify(items));
  return item;
});

async function askBank(call, token, st, itemId) {
  const kinds = new Set(Object.values((st && st.accounts) || {}).filter(a => a.item_id === itemId).map(a => a.type)), out = { asked: [], refused: [] };
  const ask = async (what, path) => { try { await call(path, { access_token: token }); out.asked.push(what); } catch (e) { out.refused.push({ what, code: e.code || 'failed', message: e.message }); } };
  if (kinds.has('depository') || kinds.has('credit') || !kinds.size) await ask('transactions', '/transactions/refresh');
  if (kinds.has('investment')) await ask('investments', '/investments/refresh');
  return out;
}

const LOGIN = new Set(['ITEM_LOGIN_REQUIRED', 'PENDING_EXPIRATION', 'PENDING_DISCONNECT']);
const signsIn = (last, errs) => !!last && (last.status === 403 || errs.some(e => e.code === 'gen.auth' || e.code === 'con.auth'));
function connectionsDoc({ st, items, led, now, simplefin }) {
  const acct = id => { const L = (led || {})[id]; return L && L.active !== false ? { id: L.id, name: L.name } : null; };
  const latest = (...a) => a.filter(Boolean).sort().pop() || null;
  const mine = id => Object.entries(st.accounts || {}).filter(([, a]) => a.item_id === id).map(([pid]) => acct(pid)).filter(Boolean);
  const plaid = (items || []).map(i => {
    const S = (st.items || {})[i.item_id] || {}, problems = ((S.last && S.last.errors) || []).filter(e => !NOT_OFFERED.test(e));
    return { id: i.item_id, via: 'plaid', institution: i.institution || S.institution || null, accounts: mine(i.item_id),
      bankAt: latest(S.lastTransactionsUpdate, S.lastInvestmentsUpdate, S.holdingsAt), checkedAt: S.syncedAt || null, unread: S.unread || null, arriving: waiting(S, now),
      state: LOGIN.has(S.error) ? 'login' : S.error ? 'error' : !S.syncedAt ? 'new' : problems.length ? 'partial' : 'ok',
      error: S.error || null, problems, consentEnds: S.consentEnds || null };
  });
  const sf = [];
  if (simplefin) {
    const R = simplefin.read, last = R.last || null, errs = (last && last.errors) || [], banks = simplefin.banks;
    const state = !last ? 'new' : signsIn(last, errs) ? 'login' : !last.ok ? 'error' : errs.length ? 'partial' : 'ok';
    const accounts = Object.entries(st.items || {}).filter(([, s]) => s.via === 'simplefin').flatMap(([id]) => mine(id));
    let unread = null;
    if (simplefin.unread) {
      const { pids, ...rest } = simplefin.unread;
      unread = Object.assign({}, rest, { accounts: (pids || []).map(pid => acct(pid)).filter(Boolean).map(a => a.id) });
    }
    sf.push({ id: 'simplefin', via: 'simplefin', institution: banks.length ? banks.join(', ') : 'SimpleFIN', accounts,
      bankAt: Object.values(R.accounts || {}).map(a => a.balanceAt).filter(Boolean).sort().pop() || null, checkedAt: last ? last.at : null, unread, state,
      error: state === 'login' || state === 'error' ? (errs[0] || {}).code || 'error' : null, problems: errs.map(e => e.msg).concat(simplefin.notes) });
  }
  return { at: (now || new Date()).toISOString(), connections: plaid.concat(sf) };
}
const ARRIVES_WITHIN_MS = 24 * 3600e3;
const hasTransactions = S => S.cursor !== undefined || S.transactionsStatus != null;
function waiting(S, now) {
  return !!S && !S.removed && !S.error && hasTransactions(S) && !S.historyDone && (!S.added || (now ? now.getTime() : Date.now()) - Date.parse(S.added) < ARRIVES_WITHIN_MS);
}
const sameConnections = d => JSON.stringify(Object.assign({}, d, { at: null, connections: ((d && d.connections) || []).map(c => Object.assign({}, c, { checkedAt: null })) }));

module.exports = { seal, unseal, tokens, readable, dropToken, itemsOf, anyBank, oneAtATime, settled, linkToken, linkNew, linked, askBank, connectionsDoc, sameConnections, signsIn, waiting };
