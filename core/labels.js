(function (root) {
'use strict';
const RW = typeof module !== 'undefined' && module.exports ? require('./rewards.js') : root.Rewards;
const DAY = 86400000;
const dnum = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / DAY;
const cents = v => Math.round((+v || 0) * 100);
const pfc = t => t.pfc || {};
const PAY = new Set(['INCOME_WAGES', 'INCOME_SALARY', 'INCOME_MILITARY', 'INCOME_GIG_ECONOMY', 'INCOME_CONTRACTOR', 'INCOME_RETIREMENT_PENSION']);
const isPay = detailed => PAY.has(detailed);

const PLAID_KINDS = {
  BANK_FEES: 'other', ENTERTAINMENT: 'nightlife', FOOD_AND_DRINK: 'restaurants', GENERAL_MERCHANDISE: 'other', GENERAL_SERVICES: 'other', GOVERNMENT_AND_NON_PROFIT: 'other', HOME_IMPROVEMENT: 'other',
  INCOME: 'income', LOAN_DISBURSEMENTS: 'ignore', LOAN_PAYMENTS: 'debt', MEDICAL: 'wellness', PERSONAL_CARE: 'selfCare', RENT_AND_UTILITIES: 'rent', TRANSFER_IN: 'ignore', TRANSFER_OUT: 'ignore',
  TRANSPORTATION: 'commute', TRAVEL: 'events/Travel',
  ENTERTAINMENT_MUSIC_AND_AUDIO: 'subscriptions', ENTERTAINMENT_TV_AND_MOVIES: 'subscriptions', FOOD_AND_DRINK_BEER_WINE_AND_LIQUOR: 'nightlife', FOOD_AND_DRINK_GROCERIES: 'groceries',
  GENERAL_MERCHANDISE_CLOTHING_AND_ACCESSORIES: 'clothes', GENERAL_MERCHANDISE_DEPARTMENT_STORES: 'clothes', GENERAL_MERCHANDISE_SPORTING_GOODS: 'clothes', GOVERNMENT_AND_NON_PROFIT_TAX_PAYMENT: null,
  LOAN_PAYMENTS_CREDIT_CARD_PAYMENT: 'ignore', LOAN_PAYMENTS_MORTGAGE_PAYMENT: 'rent', PERSONAL_CARE_GYMS_AND_FITNESS_CENTERS: 'gym', TRANSFER_OUT_WITHDRAWAL: 'other', TRANSPORTATION_GAS: 'gas',
};
const CONFIDENT = new Set(['VERY_HIGH', 'HIGH']);
function kindKey(t, kinds) {
  const K = Object.assign({}, PLAID_KINDS, kinds), { primary, detailed } = pfc(t);
  return detailed in K ? K[detailed] : K[primary] || null;
}

const P2P = /\b(zelle|venmo|cash app|cashapp|paypal|apple cash)\b/i;

function ownBanks(names) {
  const words = [...new Set((names || []).map(n => String(n).toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\b(bank|financial|investments|na)\b/g, ' ').replace(/\s+/g, ' ').trim()).filter(w => w.length >= 4))];
  if (words.includes('american express')) words.push('amex');
  return words.length ? new RegExp('\\b(' + words.join('|') + ')\\b', 'i') : null;
}
const nameKey = name => 'n:' + name.toLowerCase().replace(/transaction#?:?\s*\S+/g, ' ').replace(/\b(ppd|web|ccd|tel) id:?\s*\S+/g, ' ').replace(/\b\d{1,2}\/\d{1,2}\b/g, ' ')
  .replace(/^(aplpay|tst\*|sq \*|sp |py \*|pp\*)\s*/, '').replace(/[^a-z0-9]+/g, ' ').trim()
  .split(' ').filter(w => !(/\d/.test(w) && w.length >= 5)).slice(0, 6).join(' ');
function merchantKey(t, own) {
  const name = String(t.name || '').toLowerCase();
  if (own && own.test(t.merchant_name || name)) return { key: 'own:' + (t.merchant_name || name).toLowerCase().match(own)[0], p2p: false, own: true };
  const z = name.match(/zelle (?:payment )?(?:to|from) ([a-z]+)/);
  if (z) return { key: 'p2p:' + z[1], p2p: true };
  const acct = name.match(/transfer (?:to|from) (chk|sav)\D*(\d{4})/);
  if (acct) return { key: `p2p:${acct[1]} ${acct[2]}`, p2p: true, account: true };
  if (P2P.test(name) || /_FROM_APPS$/.test(pfc(t).detailed || '')) return { key: 'p2p:' + (name.match(P2P) || ['app'])[0].replace(/\s+/g, ''), p2p: true };
  if (t.merchant_name) return { key: 'm:' + String(t.merchant_name).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(), p2p: false };
  return { key: nameKey(name), p2p: false };
}

const movement = t => { const p = pfc(t).primary; return p === 'TRANSFER_IN' || p === 'TRANSFER_OUT' || p === 'LOAN_PAYMENTS'; };
const cardPayment = t => pfc(t).detailed === 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT';
function half(t, accounts, own) {
  if (!movement(t)) return false;
  if ((accounts[t.account_id] || {}).type === 'credit' && !(+t.amount < 0)) return false;
  const mk = merchantKey(t, own);
  return mk.own || mk.account || (!t.merchant_name && !mk.p2p);
}
function transfers(all, accounts, extra, own) {
  const out = new Map(), rows = all.filter(t => !((accounts[t.account_id] || {}).type === 'credit' && RW.isRedemption(t)));
  const legs = rows.filter(t => half(t, accounts, own)).map(t => ({ id: t.transaction_id, account: t.account_id, date: t.date, c: cents(t.amount), own: true }))
    .concat((extra || []).map(t => ({ id: t.id, account: t.account_id, date: String(t.date).slice(0, 10), c: cents(t.amount), own: false })));
  const by = new Map();
  for (const l of legs) { const k = Math.abs(l.c); if (!k) continue; if (!by.has(k)) by.set(k, []); by.get(k).push(l); }
  for (const group of by.values()) {
    const cand = [];
    for (const a of group) for (const b of group) if (a.c > 0 && b.c < 0 && a.account !== b.account) { const d = Math.abs(dnum(a.date) - dnum(b.date)); if (d <= 5) cand.push({ a, b, d }); }
    cand.sort((x, y) => x.d - y.d || (x.a.id < y.a.id ? -1 : 1));
    const used = new Set();
    for (const { a, b } of cand) {
      if (used.has(a.id) || used.has(b.id)) continue;
      used.add(a.id); used.add(b.id);
      if (a.own) out.set(a.id, { how: 'pair', other: b.account });
      if (b.own) out.set(b.id, { how: 'pair', other: a.account });
    }
  }
  for (const t of rows) {
    if (out.has(t.transaction_id)) continue;
    const type = (accounts[t.account_id] || {}).type;
    if (cardPayment(t) && ((type === 'credit' && +t.amount < 0) || (type === 'depository' && +t.amount > 0))) out.set(t.transaction_id, { how: 'named', other: null });
    else if (type === 'depository' && movement(t) && merchantKey(t, own).own) out.set(t.transaction_id, { how: 'named', other: null });
  }
  return out;
}

function incomeKind(t, account) {
  if (!(+t.amount < 0) || (account || {}).type !== 'depository') return null;
  const d = pfc(t).detailed || '';
  return isPay(d) ? 'pay' : d === 'INCOME_INTEREST_EARNED' || d === 'INCOME_DIVIDENDS' ? 'interest' : d === 'INCOME_TAX_REFUND' ? 'tax' : null;
}

const historyKey = (t, mk) => (mk.own ? nameKey(String(t.name || t.merchant_name || '')) : mk.key);
const emptyIndex = () => ({ merchant: new Map(), kind: new Map() });
const TIERS = { last: 8, majority: 0.5, merchantSure: { seen: 2, share: 0.8 }, kindLikely: { seen: 5, share: 0.85 } };
const clears = (c, bar) => c.seen >= bar.seen && c.share >= bar.share;
function learn(index, t, key, own) {
  if (!key || /^events\//.test(key) || key === 'ignore' || key === 'uncategorized') return;
  const mk = merchantKey(t, own), kind = pfc(t).detailed, h = historyKey(t, mk);
  if (!index.merchant.has(h)) index.merchant.set(h, []);
  index.merchant.get(h).push(key);
  if (kind && !mk.p2p) { if (!index.kind.has(kind)) index.kind.set(kind, []); index.kind.get(kind).push(key); }
}
const top = labels => { const n = {}; let best = null; for (const k of labels) { n[k] = (n[k] || 0) + 1; if (!best || n[k] > n[best]) best = k; } return best ? { key: best, share: n[best] / labels.length, seen: labels.length } : null; };
function predict(t, index, rules, own, kinds) {
  const text = `${t.merchant_name || ''} ${t.name || ''}`;
  for (const r of rules || []) { let hit = false; try { hit = new RegExp(r.pattern, 'i').test(text); } catch (e) { hit = text.toLowerCase().includes(String(r.pattern).toLowerCase()); } if (hit) return { key: r.key, tier: 'sure', from: 'your rule' }; }
  if (RW.isRedemption(t)) return { key: null, tier: 'review', from: 'points', suggest: null };
  const mk = merchantKey(t, own), m = top((index.merchant.get(historyKey(t, mk)) || []).slice(-TIERS.last));
  if (m && !mk.p2p) {
    if (clears(m, TIERS.merchantSure)) return { key: m.key, tier: 'sure', from: 'merchant', seen: m.seen, share: m.share };
    if (m.share > TIERS.majority) return { key: m.key, tier: 'likely', from: 'merchant', seen: m.seen, share: m.share };
  }
  const k = mk.p2p ? null : top(index.kind.get(pfc(t).detailed) || []), usual = mk.p2p ? null : kindKey(t, kinds);
  if (k && clears(k, TIERS.kindLikely) && k.key !== usual) return { key: k.key, tier: 'likely', from: 'kind', seen: k.seen, share: k.share };
  if (usual && usual !== 'income' && CONFIDENT.has(pfc(t).confidence)) return { key: usual, tier: 'sure', from: 'plaid' };
  const hint = m || (k && k.share > TIERS.majority ? k : null);
  return { key: null, tier: 'review', from: mk.p2p ? 'person' : 'new', suggest: hint ? hint.key : usual };
}

function run(rows, o) {
  const accounts = o.accounts || {}, own = ownBanks(o.own), T = transfers(rows, accounts, o.extra, own), index = emptyIndex(), out = new Map();
  const sorted = rows.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.transaction_id < b.transaction_id ? -1 : 1));
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j < sorted.length && sorted[j].date === sorted[i].date) j++;
    for (let k = i; k < j; k++) {
      const t = sorted[k], tr = T.get(t.transaction_id), inc = tr ? null : incomeKind(t, accounts[t.account_id]);
      out.set(t.transaction_id, tr ? { kind: 'transfer', how: tr.how, other: tr.other, tier: 'sure' } : inc ? { kind: 'income', income: inc, tier: 'sure' } : Object.assign({ kind: 'spend' }, predict(t, index, o.rules, own, o.kinds)));
    }
    for (let k = i; k < j; k++) { const truth = o.truth && o.truth(sorted[k].transaction_id); if (truth && !truth.transfer) learn(index, sorted[k], truth.key, own); }
    i = j;
  }
  return out;
}

const api = { TIERS, PLAID_KINDS, isPay, ownBanks, merchantKey, transfers, incomeKind, kindKey, emptyIndex, learn, predict, run };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Labels = api;
})(typeof window !== 'undefined' ? window : globalThis);
