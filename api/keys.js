'use strict';

const ID = /^[a-z0-9][a-z0-9-]{0,80}$/;
const SERIES = {
  'budgets/daily': 'daily',
  'budgets/actuals': 'actuals',
  'profile/balances': 'balances',
  'profile/net-worth': 'netWorth',
  'budgets/transactions': 'transactions',
};
const FIXED = {
  decisions: { kind: 'doc' },
  'budgets/periods': { kind: 'doc', write: true, guard: true },
  'plans/events': { kind: 'doc', write: true, guard: true },
  'budgets/bills': { kind: 'doc' },
  'imports/connections': { kind: 'doc' },
  'imports/rewards': { kind: 'doc' },
  'imports/logos': { kind: 'doc' },
  'budgets/deposits': { kind: 'doc' },
  'budgets/category-map': { kind: 'doc', write: true },
  'budgets/history': { kind: 'doc', write: true },
  'budgets/bill-list': { kind: 'doc', write: true },
  'budgets/txn-overrides': { kind: 'doc', write: true },
  'profile/accounts': { kind: 'doc', write: true },
  'profile/me': { kind: 'doc', write: true },
  'profile/assumptions': { kind: 'doc', write: true },
  'profile/alerts': { kind: 'doc', write: true },
  'profile/rewards': { kind: 'doc', write: true },
  'imports/banks': { kind: 'doc' },
  'imports/holdings': { kind: 'doc' },
  'imports/review': { kind: 'doc' },
  'profile/lots': { kind: 'doc', write: true, guard: true },
  'profile/fidelity': { kind: 'doc', write: true, guard: true },
  'decision-template': { kind: 'doc' },
  'taxes/years': { kind: 'years' },
  expenses: { kind: 'list' },
};

function spec(key) {
  let m;
  if (FIXED[key]) return Object.assign({ key }, FIXED[key]);
  if (SERIES[key]) return { key, kind: 'series', series: SERIES[key] };
  if ((m = key.match(/^plan\/([a-z0-9-]+)$/)) && ID.test(m[1])) return { key, kind: 'doc', write: true, guard: true, decision: m[1] };
  if ((m = key.match(/^notes\/([a-z0-9-]+)$/)) && ID.test(m[1])) return { key, kind: 'text', write: true, decision: m[1] };
  if ((m = key.match(/^decision\/([a-z0-9-]+)$/)) && ID.test(m[1])) return { key, kind: 'doc', decision: m[1] };
  if ((m = key.match(/^taxes\/(\d{4})\/(inputs|estimate)$/))) return Object.assign({ key, kind: 'doc', write: true, year: m[1] }, m[2] === 'inputs' ? { guard: true, flat: true } : {});
  if ((m = key.match(/^expenses\/([a-z0-9-]+)$/)) && ID.test(m[1])) return { key, kind: 'doc', write: true, guard: true, expense: m[1] };
  return null;
}

const FIXED_KEYS = Object.keys(FIXED).filter(k => FIXED[k].kind === 'doc').concat(Object.keys(SERIES));

module.exports = { ID, SERIES, FIXED, FIXED_KEYS, spec };
