'use strict';
const LB = require('../core/labels.js');
const CN = require('./connections.js');
const { BLOB_KEYS: K, objectIn, unreadable } = require('./blobs.js');

const CAP_PER_DAY = 20, TIMED_EVERY_MS = 2 * 3600e3, PRESSED_EVERY_MS = 10 * 60e3, WINDOW_DAYS = 45, KEEP_DAYS = 400, TIMEOUT_MS = 30000, PAIR_DAYS = 5, UNLISTED_NOTE_DAYS = 14;
const DAY_MS = 864e5;
const parse = (t, dflt) => { try { return JSON.parse(t); } catch (e) { return dflt; } };
const dayIn = (tz, d) => new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const utcDay = ms => new Date(ms).toISOString().slice(0, 10);
const addDays = (day, n) => utcDay(Date.parse(day + 'T00:00:00Z') + n * DAY_MS);
const cents = v => Math.round((+v || 0) * 100);
const r2 = v => cents(v) / 100 || 0;
const masked = s => String(s == null ? '' : s).replace(/\d{4,}/g, '…');
const fail = (code, status, message) => Object.assign(new Error(message), { code, status });

const BAD_TOKEN = 'That isn\'t a SimpleFIN setup token. Copy the whole token from SimpleFIN Bridge and paste it again.';
const CLAIMED = 'SimpleFIN says that setup token was already used or doesn\'t exist. If you didn\'t use it yourself, someone else may have: disable it at SimpleFIN Bridge and make a new one.';
const REVOKED = 'SimpleFIN refused Pepper\'s access: it was disabled or revoked. Make a new setup token at SimpleFIN Bridge and connect it on Accounts.';
const LOCKED = 'Pepper can\'t open the SimpleFIN access it saved, so it stopped asking. Make a new setup token at SimpleFIN Bridge, then use Replace token under Connections. What SimpleFIN sent before stays.';
const NOT_A_LIST = 'SimpleFIN answered with something that isn\'t its account list.';
const UNPAID = 'SimpleFIN says the subscription needs paying before it sends more.';

function simplefinUrl(text) {
  let u;
  try { u = new URL(String(text || '').trim()); } catch (e) { return null; }
  return u.protocol === 'https:' && (u.hostname === 'simplefin.org' || u.hostname.endsWith('.simplefin.org')) ? u : null;
}
function accessOf(url) {
  const u = simplefinUrl(url);
  if (!u || !u.username || !u.password) return null;
  try {
    const auth = 'Basic ' + btoa(`${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}`);
    u.username = ''; u.password = '';
    return { base: u.href.replace(/\/+$/, ''), auth };
  } catch (e) { return null; }
}

async function claim(setupToken, fetchImpl) {
  let u = null;
  try { u = simplefinUrl(atob(String(setupToken || '').trim().replace(/-/g, '+').replace(/_/g, '/'))); } catch (e) {  }
  if (!u || u.username || !/\/claim\/./.test(u.pathname)) throw fail('bad_token', 400, BAD_TOKEN);
  let r;
  try { r = await fetchImpl(u.href, { method: 'POST', body: '', signal: AbortSignal.timeout(TIMEOUT_MS) }); }
  catch (e) { throw fail('unreachable', 502, `SimpleFIN couldn't be reached (${e.message}). Nothing changed; try again in a minute.`); }
  if (r.status === 403) throw fail('claimed', 403, CLAIMED);
  const url = r.ok ? String(await r.text()).trim() : '';
  if (!accessOf(url)) throw fail('unreachable', 502, r.ok ? 'SimpleFIN answered, but not with an access address Pepper can use. Nothing changed.' : `SimpleFIN answered ${r.status}. Nothing changed; try again in a minute.`);
  return url;
}

const freshRead = (conn, at, timeZone) => ({ conn, connectedAt: at, from: dayIn(timeZone, new Date(at)), last: null, lastOkAt: null, connections: {}, accounts: {} });
async function stored(store) {
  const text = await store.getBlob(K.sfRead), kept = text == null ? null : objectIn(text);
  if (text != null && !kept) throw unreadable('what SimpleFIN sent');
  return kept;
}
const about = (errors, id, conn) => errors.filter(e => e.account_id === id || (!!e.conn_id && e.conn_id === conn)), aboutNone = errors => errors.filter(e => !e.account_id && !e.conn_id);
function withDropped(kept) {
  const last = kept.last || { ok: false, errors: [] };
  const dropped = ([id, a]) => a.dropped || (last.ok && a.seen !== kept.lastOkAt && !about(last.errors, id, a.conn).length && !aboutNone(last.errors).length);
  return Object.assign({}, kept, { accounts: Object.fromEntries(Object.entries(kept.accounts || {}).map(([id, a]) => [id, dropped([id, a]) ? Object.assign({}, a, { dropped: true }) : a])) });
}
async function connect(store, secret, setupToken, o) {
  await stored(store);
  const now = (o && o.now) || new Date(), url = await claim(setupToken, (o && o.fetchImpl) || fetch), conn = crypto.randomUUID(), at = now.toISOString();
  const kept = await stored(store);
  await store.putBlob(K.sfAccess, await CN.seal(secret, { url, conn, at }));
  await store.putBlob(K.sfRead, JSON.stringify(kept ? Object.assign(withDropped(kept), { conn, last: null, gone: false }) : freshRead(conn, at, o && o.timeZone)));
}
async function disconnect(store) {
  await stored(store);
  await store.deleteBlob(K.sfAccess);
  const kept = await stored(store);
  if (kept) await store.putBlob(K.sfRead, JSON.stringify(Object.assign(kept, { gone: true })));
}
async function accessIn(store, secret) {
  const text = secret ? await store.getBlob(K.sfAccess) : null;
  if (text == null) return null;
  const o = await CN.unseal(secret, text), a = o && o.url ? accessOf(o.url) : null;
  return a ? Object.assign(a, { conn: o.conn, at: o.at }) : { locked: true };
}
const lockedOut = kept => Object.assign(withDropped(kept || {}), { gone: false, last: { at: ((kept || {}).last || {}).at || null, ok: false, errors: [{ code: 'gen.auth', msg: LOCKED }] } });

function due(asked, now, pressed, firstForAccess) {
  const t = now.getTime(), kept = (asked || []).map(Date.parse).filter(x => t - x < DAY_MS && x <= t).sort((a, b) => a - b);
  if (kept.length >= CAP_PER_DAY) return { ask: false, why: 'cap', next: new Date(kept[kept.length - CAP_PER_DAY] + DAY_MS).toISOString() };
  const gap = pressed ? PRESSED_EVERY_MS : TIMED_EVERY_MS, last = kept[kept.length - 1];
  if (!firstForAccess && last != null && t - last < gap) return { ask: false, why: 'recent', next: new Date(last + gap).toISOString() };
  return { ask: true, kept: kept.map(x => new Date(x).toISOString()) };
}

async function askedLately(store, now) {
  const text = await store.getBlob(K.sfAsked), asked = text == null ? [] : parse(text, null);
  if (Array.isArray(asked)) return asked;
  const asOftenAsAllowed = Array(CAP_PER_DAY).fill(now.toISOString());
  await store.putBlob(K.sfAsked, JSON.stringify(asOftenAsAllowed));
  return asOftenAsAllowed;
}

function parseAccounts(body) {
  const list = v => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : []);
  const str = v => (typeof v === 'string' || typeof v === 'number' ? String(v) : null);
  const num = v => (v != null && v !== '' && isFinite(Number(v)) ? Number(v) : null);
  const errlist = list(body.errlist).map(e => Object.assign({ code: str(e.code) || 'gen', msg: masked(str(e.msg) || '') }, str(e.conn_id) ? { conn_id: str(e.conn_id) } : {}, str(e.account_id) ? { account_id: str(e.account_id) } : {}));
  const said = new Set(errlist.map(e => e.msg));
  const errors = errlist.concat((Array.isArray(body.errors) ? body.errors : []).filter(s => typeof s === 'string' && s).map(masked).filter(s => !said.has(s)).map(msg => ({ code: 'gen.api', msg })));
  const accounts = list(body.accounts).filter(a => str(a.id) && num(a.balance) != null).map(a => ({
    id: str(a.id), conn: str(a.conn_id) || '', name: masked(a.name), balance: r2(num(a.balance)), available: num(a['available-balance']) == null ? null : r2(num(a['available-balance'])),
    balanceDate: num(a['balance-date']) > 0 ? num(a['balance-date']) : null,
    transactions: list(a.transactions).filter(t => str(t.id) && num(t.amount) != null).map(t => ({
      id: str(t.id), posted: num(t.posted) > 0 ? num(t.posted) : 0, transacted: num(t.transacted_at) > 0 ? num(t.transacted_at) : 0, amount: -r2(num(t.amount)) || 0,
      description: masked(t.payee || t.description || t.memo || ''), pending: t.pending === true || !(num(t.posted) > 0) })),
  }));
  const host = u => { try { return new URL(String(u)).hostname; } catch (e) { return null; } };
  const connections = list(body.connections).filter(c => str(c.conn_id)).map(c => ({ id: str(c.conn_id), name: masked(c.name), org: host(c.org_url) }));
  return { errors, accounts, connections };
}
async function fetchAccounts(access, start, fetchImpl) {
  const none = (status, code, msg) => ({ status, errors: [{ code, msg }], accounts: [], connections: [] });
  let r;
  try { r = await fetchImpl(`${access.base}/accounts?version=2&pending=1&start-date=${Date.parse(start + 'T00:00:00Z') / 1000}`, { headers: { Authorization: access.auth }, signal: AbortSignal.timeout(TIMEOUT_MS) }); }
  catch (e) { return none(null, 'gen.network', `SimpleFIN couldn't be reached (${masked(e.message)}).`); }
  if (r.status === 403) return none(403, 'gen.auth', REVOKED);
  if (r.status === 402) return none(402, 'gen.payment', UNPAID);
  if (!r.ok) return none(r.status, 'gen.http', `SimpleFIN answered ${r.status}.`);
  let body;
  try { body = await r.json(); } catch (e) { return none(r.status, 'gen.parse', NOT_A_LIST); }
  if (!body || !Array.isArray(body.accounts)) return none(r.status, 'gen.parse', NOT_A_LIST);
  return Object.assign({ status: r.status }, parseAccounts(body));
}

const failing = errors => errors.some(e => /^gen\./.test(e.code) && e.code !== 'gen.api');
function merge(prev, got, o) {
  const failed = !(got.status >= 200 && got.status < 300) || failing(got.errors), cut = addDays(o.readDay, -KEEP_DAYS), accounts = {};
  Object.assign(accounts, withDropped(prev).accounts);
  for (const a of got.accounts) {
    const was = (prev.accounts || {})[a.id] || {}, clean = !failed && !about(got.errors, a.id, a.conn).length, rows = {};
    for (const [k, r] of Object.entries(was.rows || {})) if (r.date >= cut && !(clean && r.date >= o.start)) rows[k] = r;
    for (const t of a.transactions) rows[t.id] = { id: t.id, date: t.posted ? utcDay(t.posted * 1000) : t.transacted ? utcDay(t.transacted * 1000) : o.readDay, amount: t.amount, description: t.description, pending: t.pending };
    const days = Object.fromEntries(Object.entries(was.days || {}).filter(([d]) => d >= cut));
    if (a.balanceDate) { const d = dayIn(o.timeZone, new Date(a.balanceDate * 1000)); days[d < o.readDay ? d : o.readDay] = a.balance; }
    const on = a.balanceDate ? new Date(a.balanceDate * 1000).toISOString() : was.balanceAt || null, older = !!was.balanceAt && !!on && on < was.balanceAt, B = older ? was : a;
    accounts[a.id] = { conn: a.conn, name: a.name, seen: o.at, balance: B.balance, available: B.available, balanceAt: older ? was.balanceAt : on, days, rows };
  }
  return Object.assign({}, prev, {
    last: { at: o.at, ok: !failed, status: got.status, start: o.start, errors: got.errors }, lastOkAt: failed ? prev.lastOkAt || null : o.at,
    connections: Object.assign({}, prev.connections, Object.fromEntries(got.connections.map(c => [c.id, { name: c.name, org: c.org }]))), accounts,
  });
}

async function read(store, secret, o) {
  const now = o.now || new Date(), kept = await stored(store), idle = { read: kept, asked: false, refused: null, next: null };
  const access = await accessIn(store, secret);
  if (access && access.locked) return Object.assign(idle, { read: lockedOut(kept), refused: 'locked' });
  if (o.ask === false || !access) return idle;
  const d = due(await askedLately(store, now), now, !!o.pressed, !kept || kept.conn !== access.conn || !kept.last);
  if (!d.ask) return Object.assign(idle, { refused: d.why, next: d.next });
  await store.putBlob(K.sfAsked, JSON.stringify(d.kept.concat(now.toISOString())));
  const start = addDays(utcDay(now.getTime()), 1 - WINDOW_DAYS), got = await fetchAccounts(access, start, o.fetchImpl || fetch);
  const base = kept ? Object.assign({}, kept, { conn: access.conn, gone: false }) : freshRead(access.conn, access.at, o.timeZone);
  const next = merge(base, got, { at: now.toISOString(), start, readDay: dayIn(o.timeZone, now), timeZone: o.timeZone });
  const still = await accessIn(store, secret);
  if (!still || still.conn !== access.conn) return Object.assign(idle, { read: await stored(store), asked: true });
  await store.putBlob(K.sfRead, JSON.stringify(next));
  return Object.assign(idle, { read: next, asked: true });
}

const CARD = /\b(card|visa|mastercard|amex|discover)\b/i, CARD_PAYMENT = /\b(payment|autopay|thank you)\b/i, MOVED = /\btransfer\b/i, INTEREST = /\binterest\b/i;
const itemId = conn => 'simplefin:' + conn, accountId = id => 'simplefin:' + id;
function kindOf(r, credit, ownRe, oppositeLeg) {
  const inward = r.amount < 0;
  if (credit) return inward && CARD_PAYMENT.test(r.description) ? { primary: 'LOAN_PAYMENTS', detailed: 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT', confidence: 'HIGH' } : null;
  if (inward && INTEREST.test(r.description)) return { primary: 'INCOME', detailed: 'INCOME_INTEREST_EARNED', confidence: 'HIGH' };
  if (oppositeLeg || MOVED.test(r.description) || (ownRe && ownRe.test(r.description))) return inward ? { primary: 'TRANSFER_IN', detailed: 'TRANSFER_IN_ACCOUNT_TRANSFER', confidence: 'HIGH' } : { primary: 'TRANSFER_OUT', detailed: 'TRANSFER_OUT_ACCOUNT_TRANSFER', confidence: 'HIGH' };
  return null;
}
function withSimplefin(st, rd, today) {
  const out = Object.assign({}, st, { items: Object.assign({}, st.items), accounts: Object.assign({}, st.accounts), transactions: Object.assign({}, st.transactions), balances: Object.assign({}, st.balances) });
  const found = { st: out, banks: [], notes: [] };
  if (!rd || !(rd.last || rd.gone)) return found;
  const last = rd.last || { ok: true, errors: [], at: rd.lastOkAt };
  const plaidBanks = Object.values(st.items || {}).filter(i => !i.removed).map(i => i.institution).filter(Boolean), plaidRe = LB.ownBanks(plaidBanks), plaidRows = Object.values(st.transactions || {});
  const already = new Set(), unnamed = aboutNone(last.errors);
  for (const [id, a] of Object.entries(withDropped(Object.assign({}, rd, { last })).accounts)) {
    const errs = about(last.errors, id, a.conn), unlisted = last.ok && a.seen !== rd.lastOkAt;
    if (!a.seen) continue;
    const C = (rd.connections || {})[a.conn] || {}, bank = C.name || 'SimpleFIN';
    if (a.dropped) {
      if (Date.parse(last.at) - Date.parse(a.seen) < UNLISTED_NOTE_DAYS * DAY_MS) found.notes.push(`SimpleFIN no longer lists ${a.name || 'an account'} at ${bank}, so Pepper stopped counting it.`);
      continue;
    }
    if (plaidRe && plaidRe.test(`${C.name || ''} ${C.org || ''}`)) { already.add(bank); continue; }
    const fresh = rd.gone || (last.ok && !unlisted && !errs.length), said = fresh ? [] : errs.length ? errs : unnamed.length ? unnamed : last.errors;
    if (!fresh) found.notes.push(`SimpleFIN couldn't read ${bank}${said.some(e => e.msg) ? ` (${said.map(e => e.msg).filter(Boolean).join(' ')})` : ''}, so Pepper shows what it last sent, from ${label(Object.keys(a.days || {}).sort().pop())}.`);
    const credit = !/check|saving/i.test(a.name) && (CARD.test(a.name) || [a.balance].concat(Object.values(a.days || {})).some(v => v < 0)), pid = accountId(id), iid = itemId(a.conn), ownRe = LB.ownBanks(plaidBanks), sign = credit ? -1 : 1;
    out.items[iid] = { via: 'simplefin', institution: bank, institution_id: null, added: rd.connectedAt, syncedAt: last.at, historyDone: true, lastTransactionsUpdate: a.balanceAt, removed: !!rd.gone, error: !fresh && CN.signsIn(last, said) ? 'ITEM_LOGIN_REQUIRED' : null };
    out.accounts[pid] = { item_id: iid, name: a.name || 'Account', official_name: null, mask: null, type: credit ? 'credit' : 'depository', subtype: credit ? 'credit card' : /check/i.test(a.name) ? 'checking' : 'savings',
      current: r2(sign * a.balance), available: a.available, limit: null, at: a.balanceAt };
    out.balances[pid] = Object.fromEntries(Object.entries(a.days || {}).map(([d, v]) => [d, r2(sign * v)]));
    for (const r of Object.values(a.rows || {})) {
      const opposite = !credit && plaidRows.some(t => /^TRANSFER_(IN|OUT)$/.test((t.pfc || {}).primary || '') && cents(t.amount) === -cents(r.amount) && Math.abs(Date.parse(t.date) - Date.parse(r.date)) <= PAIR_DAYS * DAY_MS);
      const tid = accountId(r.id);
      out.transactions[tid] = { transaction_id: tid, account_id: pid, date: r.date, authorized_date: null, amount: r.amount, name: r.description, merchant_name: null, original_description: null, pending: !!r.pending, pending_transaction_id: null,
        pfc: kindOf(r, credit, ownRe, opposite), category: null, payment_channel: null, seenAt: r.date };
    }
    if (!found.banks.includes(bank)) found.banks.push(bank);
  }
  for (const bank of already) found.notes.push(`${bank} already comes through Plaid, so Pepper leaves SimpleFIN's copy of it out.`);
  if (!found.banks.length && !already.size && last.ok && !rd.gone) found.notes.push('SimpleFIN\'s last read had no accounts. Connect your bank at SimpleFIN Bridge, then refresh.');
  return found;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const label = d => (d ? `${MONTHS[+d.slice(5, 7) - 1]} ${+d.slice(8, 10)}` : 'an unknown day');

module.exports = { stored, CAP_PER_DAY, TIMED_EVERY_MS, PRESSED_EVERY_MS, WINDOW_DAYS, claim, connect, disconnect, due, read, withSimplefin };
