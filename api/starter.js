'use strict';
const TEMPLATE = require('./decision-template.json');

const CATEGORIES = [['rent', 'Rent & utilities'], ['restaurants', 'Restaurants'], ['groceries', 'Groceries'], ['nightlife', 'Going out'], ['wellness', 'Health'], ['gas', 'Gas'], ['commute', 'Transit & rides'],
  ['gym', 'Gym'], ['selfCare', 'Haircuts & grooming'], ['other', 'Household'], ['clothes', 'Shopping'], ['subscriptions', 'Subscriptions'], ['software', 'Software & AI']];
const MAP = Object.assign(Object.fromEntries(CATEGORIES.map(([key, label]) => [label, key])), {
  Travel: 'events', Concerts: 'events', Gifts: 'events', Loans: 'debt', Business: 'business', Transfer: 'ignore', Payroll: 'ignore', Interest: 'ignore', 'Tax refund': 'ignore', 'Credit card payment': 'ignore',
});

const json = o => JSON.stringify(o, null, 2) + '\n';
const starters = () => ({
  decisions: [],
  'decision-template': TEMPLATE,
  'profile/me': { name: '' },
  'profile/accounts': { note: 'The accounts Pepper counts, and how each counts toward net worth. A pull adds a new one when its bank first sends it.',
    buckets: { cash: 'Cash', card: 'Credit cards (owed)', roth: 'Roth IRA', brokerage: 'Taxable brokerage', k401: 'Pre-tax 401(k)', ira: 'Traditional IRA and money set aside', loan: 'Loans' }, accounts: [] },
  'profile/assumptions': { note: 'Assumptions every forecast shares. Percentages are per year, except salesTax and shippingAllowance.', investReturn: 5, cashApy: 3, divYield: 1.4, inflation: 2.5, retireTaxRate: 22, iraAnnual: 0, salesTax: 0, shippingAllowance: 0 },
  'profile/alerts': { note: 'Reminders on Home you marked Done.', dismissed: {} },
  'budgets/category-map': {
    note: 'Your spending categories, and how a transaction reaches one: your own answers first, then merchantRules, then what you filed that merchant under before, then plaidKinds over Pepper\'s defaults (core/labels.js).',
    categories: CATEGORIES, map: MAP, merchantRules: [], plaidKinds: {}, uncategorized: [], plaidFallback: { 'Tax Refund': 'Tax refund' },
  },
  'budgets/history': { note: 'Months whose totals you typed in, over what the banks sent.', months: {} },
  'budgets/txn-overrides': { note: 'One transaction\'s category, as you filed it.', overrides: {} },
  'budgets/bill-list': { note: 'Your bills: what Pepper expects to be charged, and when.', bills: [], dismissed: [] },
  'budgets/periods': { plan: { note: 'Budget periods. Edit on the Budget page.', periods: [] } },
  'plans/events': { plan: { note: 'Every dated money event, in one place. Negative amounts are money out.', events: [] } },
});

async function start(store) {
  const all = starters(), have = await store.getDocs(Object.keys(all)), added = [];
  for (const [key, doc] of Object.entries(all)) {
    if (key in have) continue;
    await store.putDoc(key, json(doc), {});
    added.push(key);
  }
  return added;
}

module.exports = { start, starters, CATEGORIES };
