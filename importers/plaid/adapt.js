'use strict';
const LB = require('../../core/labels.js');
const DAY = 86400000;
const dnum = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / DAY;
const dstr = n => new Date(n * DAY).toISOString().slice(0, 10);
const cents = v => Math.round((+v || 0) * 100);
const day = t => String(t.date).slice(0, 10);
const rowId = t => 'plaid:' + (t.first || t.transaction_id);

function legacyStrings(t) {
  if (Array.isArray(t.category) && t.category.length) return t.category;
  const p = (t.pfc && t.pfc.primary) || '', d = (t.pfc && t.pfc.detailed) || '';
  if (LB.isPay(d)) return ['Transfer', 'Payroll'];
  if (d === 'INCOME_INTEREST_EARNED' || d === 'INCOME_DIVIDENDS') return ['Interest', 'Interest Earned'];
  if (d === 'INCOME_TAX_REFUND') return ['Tax Refund'];
  if (d === 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT') return ['Payment', 'Credit Card'];
  if (p === 'LOAN_PAYMENTS') return ['Payment', 'Loan'];
  if (p === 'TRANSFER_IN' || p === 'TRANSFER_OUT') return ['Transfer', p === 'TRANSFER_IN' ? 'Credit' : 'Debit'];
  if (!p) return [];
  return [p.toLowerCase().split('_').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')];
}

const MATCH_WINDOW_DAYS = 5;
function matchRows(rows, otherRows) {
  const groups = new Map();
  const group = k => { if (!groups.has(k)) groups.set(k, { P: [], C: [] }); return groups.get(k); };
  for (const p of rows) group(cents(p.amount)).P.push(p);
  for (const c of otherRows) group(cents(c.amount)).C.push(c);
  const words = s => new Set(String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 2));
  const alike = (a, b) => { const A = words(a), B = words(b); let n = 0; for (const w of A) if (B.has(w)) n++; return n; };
  const matched = new Map(), used = new Set();
  for (const { P, C } of groups.values()) {
    const cand = [];
    for (const p of P) for (const c of C) {
      const dist = Math.min(Math.abs(dnum(p.date) - dnum(day(c))), p.authorized_date ? Math.abs(dnum(p.authorized_date) - dnum(day(c))) : Infinity);
      if (dist <= MATCH_WINDOW_DAYS) cand.push({ p, c, dist, alike: alike(`${p.name} ${p.merchant_name}`, `${c.name} ${c.merchant_name}`) });
    }
    cand.sort((a, b) => a.dist - b.dist || b.alike - a.alike || (a.p.transaction_id < b.p.transaction_id ? -1 : 1));
    for (const x of cand) { if (matched.has(x.p.transaction_id) || used.has(x.c.transaction_id)) continue; matched.set(x.p.transaction_id, x.c); used.add(x.c.transaction_id); }
  }
  return matched;
}

const itemOf = (st, a) => (st.items || {})[a.item_id] || {};
const sameAccount = (st, a, b) => {
  const A = itemOf(st, a), B = itemOf(st, b);
  if ((A.institution_id || A.institution) !== (B.institution_id || B.institution) || a.type !== b.type || a.subtype !== b.subtype) return false;
  return a.mask && b.mask ? a.mask === b.mask : a.name === b.name;
};
function livePairs(st) {
  const pairs = {}, all = Object.entries(st.accounts || {}), live = all.filter(([, a]) => !itemOf(st, a).removed);
  for (const [id, a] of all) {
    if (!itemOf(st, a).removed) { pairs[id] = id; continue; }
    const now = live.find(([, b]) => sameAccount(st, a, b));
    pairs[id] = now ? now[0] : id;
  }
  const last = {};
  for (const [id, a] of all) {
    if (pairs[id] !== id || !itemOf(st, a).removed) continue;
    const twin = Object.keys(last).find(other => sameAccount(st, a, st.accounts[other]));
    if (twin) pairs[id] = twin; else last[id] = true;
  }
  return pairs;
}
const rowsHere = item => !!item.rowsAt && item.transactionsStatus !== 'NOT_READY';
function rejoin(st, nowISO) {
  const pairs = livePairs(st), rows = Object.values(st.transactions || {});
  let joined = 0;
  for (const [old, now] of Object.entries(pairs)) {
    if (old === now || !rowsHere(itemOf(st, st.accounts[now]))) continue;
    const before = rows.filter(t => t.account_id === old), after = rows.filter(t => t.account_id === now);
    for (const [id, was] of matchRows(after.filter(t => !t.first), before)) {
      const row = st.transactions[id], { rowsAt } = itemOf(st, st.accounts[old]), until = was.pending ? { pendingAt: rowsAt, postedBy: nowISO } : was;
      Object.assign(row, { first: was.first || was.transaction_id, seenAt: was.seenAt }, was.madeOn ? { madeOn: was.madeOn } : {}, until.pendingAt && !row.pending ? { pendingAt: until.pendingAt, postedBy: until.postedBy } : {});
      delete st.transactions[was.transaction_id];
      joined++;
    }
    for (const t of before) if (t.pending && st.transactions[t.transaction_id]) { st.removed[t.transaction_id] = Object.assign(t, { removedAt: nowISO, unlisted: true }); delete st.transactions[t.transaction_id]; }
  }
  return joined;
}

const rowName = t => (+t.amount < 0 ? t.name || t.merchant_name || '' : t.merchant_name || t.name || '');
function shapeRow(t, o) {
  return {
    transaction_id: o.id, account_id: o.account, date: o.date, amount: t.amount,
    name: rowName(t), normalized_merchant: t.merchant_name || null, original_clean_name: t.name || t.original_description || null, pending: !!t.pending,
    category_name: o.category == null ? null : o.category, plaid_category_strings: legacyStrings(t), plaid_deleted: !!o.dropped, unlisted: !!t.unlisted,
    internal_transfer: !!o.transfer, created_timestamp: t.seenAt || null, posted: t.pending ? null : t.date || null, pending_at: t.pendingAt || null, posted_by: t.postedBy || null,
  };
}

function accountsOf(st, pairs) {
  return Object.entries(st.accounts || {}).filter(([id]) => pairs[id] === id).map(([id, a]) => {
    const item = itemOf(st, a);
    return {
      account_id: id, name: a.name, official_name: a.official_name, mask: a.mask || null, institution_name: item.institution, institution_id: item.institution_id,
      account_type: a.type, subtype: a.subtype, current_balance: a.current, available_balance: a.available, limit: a.limit, latest_balance_update: a.at, source: item.via || 'plaid', removed: !!item.removed,
    };
  });
}

function assemble({ st, pairs, today, shaped }) {
  const accounts = accountsOf(st, pairs), byAccount = {};
  for (const t of shaped) (byAccount[t.account_id] = byAccount[t.account_id] || []).push(t);
  const interestTransactions = {};
  for (const [id, rows] of Object.entries(byAccount)) interestTransactions[id] = { from: rows.map(day).sort()[0], transactions: rows };

  const byDay = kept => {
    const days = {};
    for (const [id, seen] of Object.entries(kept || {}).sort(([a], [b]) => (pairs[a] === a) - (pairs[b] === b))) {
      if (pairs[id]) Object.assign(days[pairs[id]] = days[pairs[id]] || {}, Object.fromEntries(Object.entries(seen).filter(([d]) => d <= today)));
    }
    return days;
  };
  const history = Object.entries(byDay(st.balances)).flatMap(([id, by]) => Object.entries(by).map(([date, v]) => ({ account_id: id, date, current_balance: v })));

  const connections = { connections: Object.entries(st.items || {}).filter(([, s]) => !s.removed).map(([id, s]) => ({
    item_id: id, via: s.via || 'plaid', institution_name: s.institution, institution_id: s.institution_id, status: s.error ? 'error' : 'connected', last_transactions_update: s.lastTransactionsUpdate || null,
    last_investments_update: s.lastInvestmentsUpdate || s.holdingsAt || null, login_required: s.error === 'ITEM_LOGIN_REQUIRED', disconnected: false, error_code: s.error || null,
  })) };

  const transactions = shaped.filter(t => !t.internal_transfer), dates = transactions.map(day).sort(), pendingFrom = dstr(dnum(today) - 45);
  return {
    cacheInfo: { oldest_transaction_date: dates[0] || null, newest_transaction_date: dates[dates.length - 1] || null }, connections, accounts, transactions, interestTransactions, history, inBalance: byDay(st.inBalance),
    pendingWithTransfers: shaped.filter(t => t.pending && !t.plaid_deleted && t.date >= pendingFrom),
  };
}

module.exports = { MATCH_WINDOW_DAYS, matchRows, livePairs, rowsHere, rejoin, shapeRow, rowId, rowName, accountsOf, assemble, dnum, dstr };
