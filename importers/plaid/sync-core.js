const { HELD_DAYS, chargesInBalance } = require('../bank/held.js');
const { rowId, rowsHere } = require('./adapt.js');
// External: Plaid serves only current balances and holdings, with no history.
function plaidClient({ clientId, secret, base = 'https://production.plaid.com', fetchImpl = fetch }) {
  return async function call(pathname, body) {
    const r = await fetchImpl(base + pathname, { method: 'POST', signal: AbortSignal.timeout(60000), headers: { 'content-type': 'application/json', 'PLAID-CLIENT-ID': clientId, 'PLAID-SECRET': secret }, body: JSON.stringify(body || {}) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error_message || `Plaid answered ${r.status}`), { code: j.error_code || String(r.status), type: j.error_type || null });
    return j;
  };
}
const emptyStore = () => ({ version: 1, syncedAt: null, items: {}, accounts: {}, transactions: {}, removed: {}, balances: {}, inBalance: {}, liabilities: {}, holdings: {}, holdingDays: {} });
const localDay = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function logoFields(t) {
  const m = (Array.isArray(t.counterparties) ? t.counterparties : []).find(c => c && c.type === 'merchant') || {}, out = {};
  const logo = t.logo_url || m.logo_url, site = t.website || m.website, eid = t.merchant_entity_id || m.entity_id;
  if (logo) out.logo = String(logo);
  if (site) out.site = String(site);
  if (eid) out.eid = String(eid);
  return out;
}
function slim(t, seenAt) {
  const c = t.personal_finance_category || {};
  return {
    transaction_id: t.transaction_id, account_id: t.account_id, date: t.date, authorized_date: t.authorized_date || null, amount: t.amount,
    name: t.name || null, merchant_name: t.merchant_name || null, original_description: t.original_description || null,
    pending: !!t.pending, pending_transaction_id: t.pending_transaction_id || null,
    pfc: c.primary ? { primary: c.primary, detailed: c.detailed || null, confidence: c.confidence_level || null } : null,
    category: Array.isArray(t.category) && t.category.length ? t.category : null,
    payment_channel: t.payment_channel || null, seenAt, ...logoFields(t),
  };
}
// External: Plaid's authorized_date on a posted row can be a day off the purchase day; pending_transaction_id names the pending row.
function madeOn(store, t) {
  const before = t.pending_transaction_id && (store.transactions[t.pending_transaction_id] || store.removed[t.pending_transaction_id]);
  return before ? before.madeOn || before.date : null;
}
function pendingUntil(store, t, seen, nowISO) {
  if (t.pending) return {};
  const had = store.transactions[t.transaction_id], waiting = had ? had.pending : store.transactions[t.pending_transaction_id];
  if (waiting) return seen ? { pendingAt: seen, postedBy: nowISO } : {};
  const before = had || store.removed[t.pending_transaction_id];
  return before && before.pendingAt ? { pendingAt: before.pendingAt, postedBy: before.postedBy || before.removedAt } : {};
}
function firstId(store, t) {
  const before = t.pending_transaction_id && (store.transactions[t.pending_transaction_id] || store.removed[t.pending_transaction_id]);
  return before ? before.first || before.transaction_id : t.pending_transaction_id || null;
}

async function syncTransactions(call, store, item, access_token, nowISO) {
  const S = store.items[item.item_id], seen = S.rowsAt || S.syncedAt || null;
  for (let attempt = 0; ; attempt++) {
    const arriving = !S.historyDone, added = new Map(), removed = [];
    let cursor = S.cursor || null, status = null;
    try {
      for (let page = 0; page < 400; page++) {
        const r = await call('/transactions/sync', Object.assign({ access_token, count: 500, options: { include_original_description: true } }, cursor ? { cursor } : {}));
        status = r.transactions_update_status || status;
        for (const t of (r.added || []).concat(r.modified || [])) added.set(t.transaction_id, t);
        for (const t of r.removed || []) removed.push(t.transaction_id);
        cursor = r.next_cursor || cursor;
        if (!r.has_more) break;
      }
    } catch (e) {
      if (e.code !== 'TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION' || attempt >= 2) throw e;
      continue;
    }
    for (const t of added.values()) {
      const had = store.transactions[t.transaction_id], made = (had && had.madeOn) || madeOn(store, t), was = (had && had.first) || firstId(store, t), waited = pendingUntil(store, t, seen, nowISO);
      store.transactions[t.transaction_id] = Object.assign(slim(t, had ? had.seenAt : arriving ? t.date : nowISO), made ? { madeOn: made } : {}, was ? { first: was } : {}, waited);
      delete store.removed[t.transaction_id];
    }
    for (const id of removed) {
      if (added.has(id)) continue;
      const had = store.transactions[id];
      if (had) { store.removed[id] = Object.assign(had, { removedAt: nowISO }, had.pending && seen ? { pendingAt: seen } : {}); delete store.transactions[id]; }
    }
    S.cursor = cursor; S.rowsAt = nowISO; S.transactionsStatus = status; S.historyDone = S.historyDone || status === 'HISTORICAL_UPDATE_COMPLETE';
    return { added: added.size, removed: removed.length };
  }
}

const LOGO_DAYS = 31, LOGO_WAIT_MS = 6 * 3600e3;
const nextDay = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
async function fillLogos(call, store, item, access_token, today, budget, nowISO) {
  const S = store.items[item.item_id], E = S.logos = S.logos || {};
  if (E.done || (E.waitUntil && nowISO < E.waitUntil)) return;
  const mine = Object.values(store.transactions).filter(t => (store.accounts[t.account_id] || {}).item_id === item.item_id);
  if (!mine.length) return;
  E.from = E.from || mine.map(t => t.date).sort()[0];
  E.until = E.until || today;
  E.days = E.days || LOGO_DAYS;
  while (budget.left > 0 && !E.done) {
    const end = E.until, start = nextDay(end, 1 - E.days) > E.from ? nextDay(end, 1 - E.days) : E.from;
    budget.left--;
    let r;
    try { r = await call('/transactions/get', { access_token, start_date: start, end_date: end, options: { count: 500 } }); }
    catch (e) { E.error = e.code || 'failed'; E.waitUntil = new Date(Date.parse(nowISO) + LOGO_WAIT_MS).toISOString(); return; }
    const got = Array.isArray(r.transactions) ? r.transactions : [];
    if ((+r.total_transactions || 0) > got.length && E.days > 1) { E.days = Math.max(1, Math.floor(E.days / 2)); continue; }
    for (const t of got) { const had = t && store.transactions[t.transaction_id]; if (had) Object.assign(had, logoFields(t)); }
    delete E.error; delete E.waitUntil;
    E.until = nextDay(start, -1);
    if (E.until < E.from) E.done = true;
  }
}

const FIGURE_STEPS = ['token', 'item', 'accounts', 'transactions'];
const NOT_OFFERED = /INVALID_PRODUCT|PRODUCTS_NOT_SUPPORTED|NO_LIABILITY_ACCOUNTS|NO_INVESTMENT_ACCOUNTS|ADDITIONAL_CONSENT_REQUIRED/;
const isRefusal = e => FIGURE_STEPS.includes(e.step) && !NOT_OFFERED.test(e.code);
const lastErrors = S => ((S.last && S.last.errors) || []).map(said => { const [step, code] = said.split(': '); return { step, code }; });
const lastReadInFull = S => (lastErrors(S).some(isRefusal) ? null : S.syncedAt || null);
function noteHeld(store, nowISO, today) {
  for (const [id, a] of Object.entries(store.accounts).filter(([, x]) => x.type === 'credit' && x.at === nowISO && x.current != null)) {
    const notSettled = Object.values(store.transactions).filter(t => t.account_id === id && (t.pending || t.date >= today) && +t.amount > 0), S = store.items[a.item_id], rowsRead = lastReadInFull(S) === nowISO && rowsHere(S);
    const held = rowsRead ? chargesInBalance(a, notSettled) : null, kept = Object.entries(store.inBalance[id] || {}).filter(([d]) => d >= nextDay(today, -HELD_DAYS));
    store.inBalance[id] = Object.assign(Object.fromEntries(kept), { [today]: held && Object.fromEntries(held.map(t => [rowId(t), t.amount])) });
  }
}
async function syncItem(ctx, store, item, now, day) {
  const S = store.items[item.item_id] = Object.assign(store.items[item.item_id] || {}, { institution: item.institution, institution_id: item.institution_id, added: item.added || null });
  const since = lastReadInFull(S), kept = since ? { since } : S.unread || { since, from: now.toISOString(), never: !S.syncedAt };
  const errors = await readItem(ctx, store, item, S, now, day), refused = errors.find(isRefusal);
  if (refused) S.unread = Object.assign({}, kept, { code: refused.code });
  else delete S.unread;
  return errors;
}
async function readItem(ctx, store, item, S, now, day) {
  const nowISO = now.toISOString(), today = day || localDay(now), errors = [];
  const access_token = await ctx.token(item.item_id);
  if (!access_token) return [{ item: item.item_id, bank: item.institution, step: 'token', code: 'no_token', message: 'Pepper has no access token for it.' }];
  const step = async (name, fn) => { try { await fn(); } catch (e) { errors.push({ item: item.item_id, bank: item.institution, step: name, code: e.code || 'failed', message: e.message }); } };
  let products = [], accounts = [];
  await step('item', async () => {
    const r = await ctx.call('/item/get', { access_token });
    products = [...new Set((r.item.products || []).concat(r.item.billed_products || [], r.item.consented_products || [], r.item.available_products || []))];
    Object.assign(S, { error: r.item.error ? r.item.error.error_code : null, consentEnds: r.item.consent_expiration_time || null,
      lastTransactionsUpdate: ((r.status || {}).transactions || {}).last_successful_update || null, lastInvestmentsUpdate: ((r.status || {}).investments || {}).last_successful_update || null });
  });
  await step('accounts', async () => {
    accounts = (await ctx.call('/accounts/get', { access_token })).accounts || [];
    for (const a of accounts) {
      store.accounts[a.account_id] = { item_id: item.item_id, name: a.name, official_name: a.official_name || null, mask: a.mask || null, type: a.type, subtype: a.subtype, current: a.balances.current, available: a.balances.available, limit: a.balances.limit, at: nowISO };
      if (a.balances.current != null) (store.balances[a.account_id] = store.balances[a.account_id] || {})[today] = a.balances.current;
    }
  });
  const has = p => products.includes(p), kind = t => accounts.some(a => a.type === t);
  let moved = { added: 0, removed: 0 };
  if (has('transactions') && (kind('depository') || kind('credit'))) await step('transactions', async () => { moved = await syncTransactions(ctx.call, store, item, access_token, nowISO); });
  if (has('transactions') && ctx.logoCalls && !errors.length) {
    try { await fillLogos(ctx.call, store, item, access_token, today, ctx.logoCalls, nowISO); }
    catch (e) { Object.assign(S.logos || (S.logos = {}), { error: e.code || 'failed', waitUntil: new Date(now.getTime() + LOGO_WAIT_MS).toISOString() }); }
  }
  if (has('liabilities') && kind('credit')) await step('statements', async () => {
    for (const c of ((await ctx.call('/liabilities/get', { access_token })).liabilities || {}).credit || []) store.liabilities[c.account_id] = {
      statementBalance: c.last_statement_balance, statementDate: c.last_statement_issue_date, due: c.next_payment_due_date, minimum: c.minimum_payment_amount, lastPayment: c.last_payment_amount, lastPaymentDate: c.last_payment_date, at: nowISO };
  });
  if (has('investments') && kind('investment')) await step('holdings', async () => {
    const r = await ctx.call('/investments/holdings/get', { access_token });
    const sec = Object.fromEntries((r.securities || []).map(s => [s.security_id, s]));
    for (const a of accounts.filter(x => x.type === 'investment')) store.holdings[a.account_id] = [];
    for (const h of r.holdings || []) {
      const s = sec[h.security_id] || {}, ticker = s.ticker_symbol ? String(s.ticker_symbol).toUpperCase() : null;
      (store.holdings[h.account_id] = store.holdings[h.account_id] || []).push({ ticker, name: s.name || null, type: s.type || null, cash: !!s.is_cash_equivalent, quantity: h.quantity, price: h.institution_price, value: h.institution_value, cost_basis: h.cost_basis, priceAsOf: h.institution_price_as_of || null });
      if (ticker) (store.holdingDays[`${h.account_id}/${ticker}`] = store.holdingDays[`${h.account_id}/${ticker}`] || {})[today] = [h.quantity, h.institution_price];
    }
    S.holdingsAt = nowISO;
  });
  S.syncedAt = nowISO;
  S.last = { added: moved.added, removed: moved.removed, errors: errors.map(e => `${e.step}: ${e.code}`) };
  return errors;
}

async function syncAll(io, opts) {
  const now = (opts && opts.now) || new Date(), store = Object.assign(emptyStore(), (await io.load()) || {}), errors = [];
  if (!io.logoCalls) io.logoCalls = { left: opts && opts.logoCalls != null ? opts.logoCalls : 2 };
  let added = 0, removed = 0;
  for (const item of await io.items()) {
    errors.push(...await syncItem(io, store, item, now, opts && opts.today));
    const last = (store.items[item.item_id] || {}).last || {};
    added += last.added || 0; removed += last.removed || 0;
  }
  store.syncedAt = now.toISOString();
  if (io.settle) io.settle(store, store.syncedAt);
  noteHeld(store, store.syncedAt, (opts && opts.today) || localDay(now));
  await io.save(store);
  return { store, errors, added, removed };
}

module.exports = { plaidClient, syncAll, syncItem, isRefusal, NOT_OFFERED, emptyStore, slim, logoFields, fillLogos, madeOn, firstId, localDay };
