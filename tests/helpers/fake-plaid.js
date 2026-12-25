'use strict';
const DAY = 864e5;
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
const refuse = (code, message) => Object.assign(new Error(message || code), { plaid: code });

class FakePlaid {
  constructor(banks) {
    this.banks = banks; this.items = new Map(); this.asked = []; this.next = 1;
    this.fetchImpl = this.fetchImpl.bind(this);
  }
  item(token) {
    const it = this.items.get(token);
    if (!it || it.removed) throw refuse('INVALID_ACCESS_TOKEN');
    if (it.login) throw refuse('ITEM_LOGIN_REQUIRED', 'the login details of this item have changed');
    return it;
  }
  updatedAt() { return '2026-06-15T10:00:00Z'; }
  publicToken(bank) { return `public-sandbox-${bank}`; }
  id(it, x) { return `${it.id}:${x}`; }
  rows(it) { return this.banks[it.bank].transactions || []; }
  answer(path, b) {
    if (path === '/link/token/create') return { link_token: 'link-sandbox-1', expiration: '2030-01-01T00:00:00Z' };
    if (path === '/item/public_token/exchange') {
      const bank = b.public_token.replace('public-sandbox-', ''), n = this.next++, token = `access-sandbox-${n}`;
      this.items.set(token, { id: `item-${n}`, bank, removed: false, login: false, ready: Infinity });
      return { access_token: token, item_id: `item-${n}` };
    }
    if (path === '/item/remove') { const it = this.items.get(b.access_token); it.removed = true; return {}; }
    if (path === '/item/get') {
      const it = this.items.get(b.access_token), B = this.banks[it.bank];
      if (it.removed) throw refuse('INVALID_ACCESS_TOKEN');
      return { item: { products: B.products || ['transactions', 'liabilities'], available_products: [], consented_products: [], error: it.login ? { error_code: 'ITEM_LOGIN_REQUIRED' } : null }, status: { transactions: { last_successful_update: this.updatedAt() } } };
    }
    const it = this.item(b.access_token), B = this.banks[it.bank];
    if (path === '/accounts/get') return { accounts: B.accounts.map(a => ({ account_id: this.id(it, a.id), name: a.name, official_name: a.official || null, mask: a.mask || null, type: a.type, subtype: a.subtype, balances: { current: a.balance, available: a.available == null ? null : a.available, limit: a.limit || null } })) };
    if (path === '/transactions/sync') {
      const all = this.rows(it).filter(t => !(t.arrives > it.ready)), from = +String(b.cursor || 'c0').slice(1), done = it.ready === Infinity;
      const page = all.slice(from, from + b.count);
      return { added: page.map(t => this.row(it, t)), modified: [], removed: [], next_cursor: `c${from + page.length}`, has_more: from + page.length < all.length,
        transactions_update_status: done ? 'HISTORICAL_UPDATE_COMPLETE' : all.length ? 'INITIAL_UPDATE_COMPLETE' : 'NOT_READY' };
    }
    if (path === '/liabilities/get') return { liabilities: { credit: B.accounts.filter(a => a.statement).map(a => ({ account_id: this.id(it, a.id), last_statement_balance: a.statement.balance, last_statement_issue_date: a.statement.closed, next_payment_due_date: a.statement.due })) } };
    if (path === '/investments/holdings/get') {
      const H = B.holdings || [];
      return { securities: H.map(h => ({ security_id: h.ticker, ticker_symbol: h.ticker, name: h.name, type: h.type || 'etf', is_cash_equivalent: !!h.cash })), holdings: H.map(h => ({ account_id: this.id(it, h.account), security_id: h.ticker, quantity: h.qty, institution_price: h.price, institution_value: h.qty * h.price, cost_basis: h.cost, institution_price_as_of: null })) };
    }
    if (path === '/transactions/refresh' || path === '/investments/refresh') return {};
    if (path === '/transactions/get') return { transactions: [], total_transactions: 0 };
    throw refuse('INVALID_PRODUCT', `no answer for ${path}`);
  }
  row(it, t) {
    const [primary, detailed, confidence] = t.pfc || ['GENERAL_MERCHANDISE', 'GENERAL_MERCHANDISE_OTHER_GENERAL_MERCHANDISE', 'LOW'];
    return { transaction_id: this.id(it, t.id), account_id: this.id(it, t.account), date: t.date, authorized_date: t.date, amount: t.amount, name: t.name, merchant_name: t.merchant || null, pending: !!t.pending,
      personal_finance_category: { primary, detailed: `${primary}_${detailed}`.startsWith(`${primary}_${primary}`) ? detailed : `${primary}_${detailed}`, confidence_level: confidence || 'VERY_HIGH' } };
  }
  async fetchImpl(url, o) {
    const path = new URL(url).pathname, body = JSON.parse(o.body);
    this.asked.push(path);
    try { const j = this.answer(path, body); return { ok: true, status: 200, json: async () => j }; }
    catch (e) { if (!e.plaid) throw e; return { ok: false, status: 400, json: async () => ({ error_code: e.plaid, error_message: e.message }) }; }
  }
}

function household(today) {
  const checking = [], card = [], first = addDays(today, -200);
  let n = 0;
  const add = (list, account, date, amount, name, merchant, pfc) => list.push({ id: `t${n++}`, account, date, amount, name, merchant, pfc });
  for (let d = first; d <= today; d = addDays(d, 1)) {
    const day = +d.slice(8), k = Math.round((Date.parse(d) - Date.parse(first)) / DAY);
    if (k % 14 === 0) add(checking, 'chk', d, -2400, 'ACME CORP PAYROLL', null, ['INCOME', 'WAGES']);
    if (day === 1) add(checking, 'chk', d, 1450, 'MAPLE STREET APARTMENTS', 'Maple Street Apartments', ['RENT_AND_UTILITIES', 'RENT']);
    if (day === 3) { add(checking, 'chk', d, 900, 'PAYMENT TO CARD', null, ['LOAN_PAYMENTS', 'CREDIT_CARD_PAYMENT']); add(card, 'crd', d, -900, 'PAYMENT THANK YOU', null, ['LOAN_PAYMENTS', 'CREDIT_CARD_PAYMENT']); }
    if (day === 12) add(card, 'crd', d, 15.49, 'NETFLIX.COM', 'Netflix', ['ENTERTAINMENT', 'TV_AND_MOVIES']);
    if (k % 3 === 0) add(card, 'crd', d, 14.25, 'SWEET LEAF CAFE #12', 'Sweet Leaf Cafe', ['FOOD_AND_DRINK', 'RESTAURANT']);
    if (k % 7 === 2) add(card, 'crd', d, 82.1, 'GREEN GROCER 0041', 'Green Grocer', ['FOOD_AND_DRINK', 'GROCERIES']);
    if (k % 11 === 5) add(card, 'crd', d, 18.6, 'CITY CAB', 'City Cab', ['TRANSPORTATION', 'TAXIS_AND_RIDE_SHARES']);
    if (day === 28) add(checking, 'sav', d, -11.2, 'INTEREST PAID', null, ['INCOME', 'INTEREST_EARNED']);
  }
  const close = `${today.slice(0, 7)}-05`;
  return {
    first,
    bank: { accounts: [{ id: 'chk', name: 'EVERYDAY CHECKING', mask: '1111', type: 'depository', subtype: 'checking', balance: 3200, available: 3200 }, { id: 'sav', name: 'High Yield Savings', mask: '2222', type: 'depository', subtype: 'savings', balance: 8400, available: 8400 }], products: ['transactions'], transactions: checking },
    card: { accounts: [{ id: 'crd', name: 'CREDIT CARD', official: 'Rewards Card', mask: '3333', type: 'credit', subtype: 'credit card', balance: 410.55, available: 5589.45, limit: 6000, statement: { balance: 380, closed: close, due: addDays(close, 25) } }], transactions: card },
    invest: { products: ['investments'], accounts: [{ id: 'brk', name: 'Individual', mask: '4444', type: 'investment', subtype: 'brokerage', balance: 5000 }, { id: 'rth', name: 'ROTH IRA', mask: '5555', type: 'investment', subtype: 'roth', balance: 2500 }],
      holdings: [{ account: 'brk', ticker: 'VTI', name: 'Vanguard Total Stock Market ETF', qty: 20, price: 250, cost: 4100 }, { account: 'rth', ticker: 'VT', name: 'Vanguard Total World Stock ETF', qty: 25, price: 100, cost: 2000 }] },
  };
}

module.exports = { FakePlaid, household, addDays };
