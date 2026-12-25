'use strict';
const LB = require('../core/labels.js');
const CN = require('./connections.js');
const { BLOB_KEYS: K, objectIn, unreadable } = require('./blobs.js');

const CAP_PER_DAY = 20, TIMED_EVERY_MS = 2 * 3600e3, OLD_AFTER_MS = 4 * TIMED_EVERY_MS, PRESSED_EVERY_MS = 10 * 60e3, WINDOW_DAYS = 45, KEEP_DAYS = 400, TIMEOUT_MS = 30000, PAIR_DAYS = 5, UNLISTED_NOTE_DAYS = 14;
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
const failedFor = (rd, id) => {
  const last = rd && rd.last, a = ((rd && rd.accounts) || {})[id];
  if (!last || !a) return false;
  return !last.ok || a.seen !== rd.lastOkAt || about(last.errors || [], id, a.conn).length > 0;
};
const readInFullAt = (rd, id) => {
  const a = ((rd && rd.accounts) || {})[id];
  if (!a) return null;
  return 'readAt' in a ? a.readAt : failedFor(rd, id) ? null : a.seen || null;
};
function withDropped(kept, timeZone) {
  const last = kept.last || { ok: false, errors: [] };
  const dropDay = last.at ? dayIn(timeZone, new Date(last.at)) : null;
  const justDropped = ([id, a]) => !a.dropped && last.ok && a.seen !== kept.lastOkAt && !about(last.errors, id, a.conn).length && !aboutNone(last.errors).length;
  return Object.assign({}, kept, { accounts: Object.fromEntries(Object.entries(kept.accounts || {}).map(([id, a]) => [id, Object.assign({}, a, { readAt: readInFullAt(kept, id) },
    justDropped([id, a]) ? Object.assign({ dropped: true }, dropDay ? { droppedOn: dropDay } : {}) : {})])) });
}
async function connect(store, secret, setupToken, o) {
  await stored(store);
  const now = (o && o.now) || new Date(), url = await claim(setupToken, (o && o.fetchImpl) || fetch), conn = crypto.randomUUID(), at = now.toISOString();
  const kept = await stored(store);
  await store.putBlob(K.sfAccess, await CN.seal(secret, { url, conn, at }));
  await store.putBlob(K.sfRead, JSON.stringify(kept ? Object.assign(withDropped(kept, o && o.timeZone), { conn, last: null, errSince: {}, gone: false }) : freshRead(conn, at, o && o.timeZone)));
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
const lockedOut = (kept, now, timeZone) => Object.assign(withDropped(kept || {}, timeZone), { gone: false, last: { at: ((kept || {}).last || {}).at || (now ? now.toISOString() : null), ok: false, errors: [{ code: 'gen.auth', msg: LOCKED }] } });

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

const CARD = /\b(card|visa|mastercard|amex|discover)\b/i, CARD_PAYMENT = /\b(payment|autopay|thank you)\b/i, MOVED = /\btransfer\b/i, INTEREST = /\binterest\b/i;
const normName = s => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
const isCredit = a => !/check|saving/i.test(a.name || '') && (CARD.test(a.name || '') || [a.balance].concat(Object.values(a.days || {})).some(v => v < 0));
const accountKind = a => (isCredit(a) ? 'credit' : /check/i.test(a.name || '') ? 'checking' : 'savings');
const matchKey = a => (a.conn && normName(a.name) ? `${a.conn}\0${accountKind(a)}\0${normName(a.name)}` : null);
const errKey = e => (e.account_id ? `a:${e.account_id}` : e.conn_id ? `c:${e.conn_id}` : 'g');
const failing = errors => errors.some(e => /^gen\./.test(e.code) && e.code !== 'gen.api');
function merge(prev, got, o) {
  const failed = !(got.status >= 200 && got.status < 300) || failing(got.errors), cut = addDays(o.readDay, -KEEP_DAYS);
  const base = withDropped(prev, o.timeZone).accounts, accounts = Object.assign({}, base);
  const swaps = new Map();
  if (!failed && !aboutNone(got.errors).length) {
    const gotIds = new Set(got.accounts.map(a => a.id));
    const prevByKey = new Map(), gotByKey = new Map();
    for (const [id, a] of Object.entries(base)) {
      if (a.dropped) continue;
      const k = matchKey(a);
      if (k) (prevByKey.get(k) || prevByKey.set(k, []).get(k)).push(id);
    }
    for (const a of got.accounts) {
      const k = matchKey(a);
      if (k) (gotByKey.get(k) || gotByKey.set(k, []).get(k)).push(a);
    }
    for (const [k, incoming] of gotByKey) {
      const before = prevByKey.get(k);
      if (!before || before.length !== 1 || incoming.length !== 1) continue;
      const oldId = before[0], a = incoming[0];
      if (oldId === a.id || (a.id in base) || gotIds.has(oldId)) continue;
      if (about(got.errors, oldId, a.conn).length || about(got.errors, a.id, a.conn).length) continue;
      swaps.set(a.id, oldId);
    }
    const taken = new Set(swaps.values());
    for (const a of got.accounts) {
      if (swaps.has(a.id) || (a.id in base)) continue;
      const k = matchKey(a);
      const prevCanon = k && Object.entries(base).find(([id, x]) => x.canon === a.id && matchKey(x) === k && !gotIds.has(id) && !taken.has(id));
      if (prevCanon && !about(got.errors, prevCanon[0], a.conn).length && !about(got.errors, a.id, a.conn).length) { swaps.set(a.id, prevCanon[0]); taken.add(prevCanon[0]); }
    }
  }
  const usedCanon = new Set(Object.entries(base).map(([id, x]) => x.canon || id));
  const freeCanon = id => {
    let c = `${id}:new`;
    for (let n = 2; usedCanon.has(c); n++) c = `${id}:new${n}`;
    return c;
  };
  for (const a of got.accounts) {
    const oldId = swaps.get(a.id), had = oldId ? base[oldId] : base[a.id], was = had || {};
    if (oldId) delete accounts[oldId];
    const answered = !failed && !about(got.errors, a.id, a.conn).length, clean = answered, rows = {};
    for (const [k, r] of Object.entries(was.rows || {})) if (r.date >= cut && !(clean && r.date >= o.start)) rows[k] = r;
    for (const t of a.transactions) rows[t.id] = { id: t.id, date: t.posted ? utcDay(t.posted * 1000) : t.transacted ? utcDay(t.transacted * 1000) : o.readDay, amount: t.amount, description: t.description, pending: t.pending };
    const days = Object.fromEntries(Object.entries(was.days || {}).filter(([d]) => d >= cut));
    if (a.balanceDate) { const d = dayIn(o.timeZone, new Date(a.balanceDate * 1000)); days[d < o.readDay ? d : o.readDay] = a.balance; }
    const on = a.balanceDate ? new Date(a.balanceDate * 1000).toISOString() : was.balanceAt || null, older = !!was.balanceAt && !!on && on < was.balanceAt, B = older ? was : a;
    const canon = oldId ? (was.canon || oldId) : had ? (was.canon || null) : usedCanon.has(a.id) ? freeCanon(a.id) : null;
    usedCanon.add(canon || a.id);
    const readAt = answered ? o.at : (had ? was.readAt : null);
    const neverRead = answered ? false : had ? !!was.neverRead : true;
    accounts[a.id] = Object.assign({ conn: a.conn, name: a.name, seen: o.at, firstSeen: was.firstSeen || was.seen || o.at, readAt, balance: B.balance, available: B.available, balanceAt: older ? was.balanceAt : on, days, rows },
      canon ? { canon } : {}, neverRead ? { neverRead: true } : {});
  }
  const prevErr = prev.errSince || Object.fromEntries(((prev.last && prev.last.errors) || []).map(e => [errKey(e), prev.last.at || o.at]));
  const errSince = {};
  for (const e of got.errors) { const k = errKey(e); errSince[k] = prevErr[k] || o.at; }
  return Object.assign({}, prev, {
    last: { at: o.at, ok: !failed, status: got.status, start: o.start, errors: got.errors }, lastOkAt: failed ? prev.lastOkAt || null : o.at, errSince,
    connections: Object.assign({}, prev.connections, Object.fromEntries(got.connections.map(c => [c.id, { name: c.name, org: c.org }]))), accounts,
  });
}

async function read(store, secret, o) {
  const now = o.now || new Date(), kept = await stored(store), idle = { read: kept, asked: false, refused: null, next: null };
  const access = await accessIn(store, secret);
  if (access && access.locked) return Object.assign(idle, { read: lockedOut(kept, now, o.timeZone), refused: 'locked' });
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

const itemId = conn => 'simplefin:' + conn, accountId = id => 'simplefin:' + id;
function kindOf(r, credit, ownRe, oppositeLeg) {
  const inward = r.amount < 0;
  if (credit) return inward && CARD_PAYMENT.test(r.description) ? { primary: 'LOAN_PAYMENTS', detailed: 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT', confidence: 'HIGH' } : null;
  if (inward && INTEREST.test(r.description)) return { primary: 'INCOME', detailed: 'INCOME_INTEREST_EARNED', confidence: 'HIGH' };
  if (oppositeLeg || MOVED.test(r.description) || (ownRe && ownRe.test(r.description))) return inward ? { primary: 'TRANSFER_IN', detailed: 'TRANSFER_IN_ACCOUNT_TRANSFER', confidence: 'HIGH' } : { primary: 'TRANSFER_OUT', detailed: 'TRANSFER_OUT_ACCOUNT_TRANSFER', confidence: 'HIGH' };
  return null;
}
function joinUnread(cur, next) {
  if (!cur) return next;
  const pick = (cur.since || cur.from || '') <= (next.since || next.from || '') ? cur : next;
  const banks = cur.banks.concat(next.banks.filter(b => !cur.banks.includes(b)));
  const pids = cur.pids.concat(next.pids.filter(p => !cur.pids.includes(p)));
  return Object.assign({}, pick, { banks, pids });
}
function withSimplefin(st, rd, today, timeZone) {
  const out = Object.assign({}, st, { items: Object.assign({}, st.items), accounts: Object.assign({}, st.accounts), transactions: Object.assign({}, st.transactions), balances: Object.assign({}, st.balances) });
  const found = { st: out, banks: [], notes: [], unread: null, dropped: [] };
  if (!rd || !(rd.last || rd.gone)) return found;
  const last = rd.last || { ok: true, errors: [], at: rd.lastOkAt };
  const plaidBanks = Object.values(st.items || {}).filter(i => !i.removed).map(i => i.institution).filter(Boolean), plaidRe = LB.ownBanks(plaidBanks), plaidRows = Object.values(st.transactions || {});
  const already = new Set(), unnamed = aboutNone(last.errors), coveredErrs = new Set();
  const all = withDropped(Object.assign({}, rd, { last }), timeZone).accounts;
  const bankOf = conn => ((rd.connections || {})[conn] || {}).name || 'SimpleFIN';
  const maybeOtherId = (id, a) => {
    const b = bankOf(a.conn), bn = normName(b), an = normName(a.name), ac = a.canon || id;
    return Object.entries(all).some(([oid, o]) => {
      if (o.dropped || !o.seen || (o.canon || oid) === ac) return false;
      if ((o.firstSeen || o.seen) <= a.seen) return false;
      const ob = bankOf(o.conn);
      return (!!a.conn && o.conn === a.conn) || (bn && b !== 'SimpleFIN' && normName(ob) === bn) || (!!an && normName(o.name) === an && (b === 'SimpleFIN' || ob === 'SimpleFIN'));
    });
  };
  for (const [id, a] of Object.entries(all)) {
    const errs = about(last.errors, id, a.conn), unlisted = last.ok && a.seen !== rd.lastOkAt;
    if (!a.seen) continue;
    const C = (rd.connections || {})[a.conn] || {}, bank = C.name || 'SimpleFIN';
    if (a.dropped) {
      const credit = isCredit(a), seenDay = dayIn(timeZone, new Date(a.seen));
      const until = a.droppedOn ? addDays(a.droppedOn, -1) : seenDay;
      found.dropped.push({ account_id: accountId(a.canon || id), institution_name: bank, account_type: credit ? 'credit' : 'depository', subtype: credit ? 'credit card' : /check/i.test(a.name) ? 'checking' : 'savings', name: a.name || 'Account', until });
      if (Date.parse(last.at) - Date.parse(a.seen) < UNLISTED_NOTE_DAYS * DAY_MS) found.notes.push(
        maybeOtherId(id, a) ? `SimpleFIN no longer lists ${a.name || 'an account'} at ${bank}, so Pepper stopped counting it; it may have come back under another id.`
          : `SimpleFIN no longer lists ${a.name || 'an account'} at ${bank}, so Pepper stopped counting it.`);
      continue;
    }
    if (plaidRe && plaidRe.test(`${C.name || ''} ${C.org || ''}`)) { for (const e of errs) coveredErrs.add(e); already.add(bank); continue; }
    const fresh = rd.gone || (last.ok && !unlisted && !errs.length), said = fresh ? [] : errs.length ? errs : unnamed.length ? unnamed : last.errors;
    if (!fresh) found.notes.push(`SimpleFIN couldn't read ${bank}${said.some(e => e.msg) ? ` (${said.map(e => e.msg).filter(Boolean).join(' ')})` : ''}, so Pepper shows what it last sent, from ${label(Object.keys(a.days || {}).sort().pop())}.`);
    const credit = isCredit(a), pid = accountId(a.canon || id), iid = itemId(a.conn), ownRe = LB.ownBanks(plaidBanks), sign = credit ? -1 : 1;
    if (!fresh && rd.last) {
      for (const e of said) coveredErrs.add(e);
      const since = a.readAt;
      const eFrom = said.map(e => (rd.errSince || {})[errKey(e)]).filter(Boolean).sort()[0] || null;
      const from = since || (a.neverRead && a.firstSeen) || eFrom || a.firstSeen || a.seen || a.balanceAt || rd.connectedAt || last.at || null;
      found.unread = joinUnread(found.unread, { since, from, never: !since && !!a.neverRead, code: (said[0] || {}).code || 'not in its answer', oldAfter: OLD_AFTER_MS, banks: [bank], pids: [pid] });
    }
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
  if (!rd.gone && rd.last) {
    for (const e of last.errors || []) {
      if (coveredErrs.has(e)) continue;
      if (e.account_id && all[e.account_id] && all[e.account_id].dropped) continue;
      const C = e.conn_id ? (rd.connections || {})[e.conn_id] || {} : null;
      if (C && plaidRe && plaidRe.test(`${C.name || ''} ${C.org || ''}`)) continue;
      const bank = e.conn_id ? bankOf(e.conn_id) : 'SimpleFIN';
      const from = (rd.errSince || {})[errKey(e)] || last.at || rd.connectedAt || (today ? `${today}T00:00:00.000Z` : null);
      found.unread = joinUnread(found.unread, { since: null, from, never: true, code: e.code || 'error', oldAfter: OLD_AFTER_MS, banks: [bank], pids: [] });
    }
    if (!found.unread && !last.ok && !found.banks.length && !already.size) {
      const from = (rd.errSince || {}).g || last.at || rd.connectedAt || (today ? `${today}T00:00:00.000Z` : null);
      found.unread = { since: null, from, never: true, code: 'error', oldAfter: OLD_AFTER_MS, banks: ['SimpleFIN'], pids: [] };
    }
  }
  if (found.unread) found.unread.bank = found.unread.banks.join(', ');
  for (const bank of already) found.notes.push(`${bank} already comes through Plaid, so Pepper leaves SimpleFIN's copy of it out.`);
  if (!found.banks.length && !already.size && last.ok && !(last.errors || []).length && !rd.gone) found.notes.push('SimpleFIN\'s last read had no accounts. Connect your bank at SimpleFIN Bridge, then refresh.');
  return found;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const label = d => (d ? `${MONTHS[+d.slice(5, 7) - 1]} ${+d.slice(8, 10)}` : 'an unknown day');

module.exports = { stored, CAP_PER_DAY, TIMED_EVERY_MS, OLD_AFTER_MS, PRESSED_EVERY_MS, WINDOW_DAYS, claim, connect, disconnect, due, read, withSimplefin };
