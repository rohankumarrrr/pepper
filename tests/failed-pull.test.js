const test = require('node:test');
const assert = require('node:assert');
const { d1 } = require('./helpers/d1-sqlite.js');
const { FakePlaid, household, addDays } = require('./helpers/fake-plaid.js');
const { D1Store } = require('../api/stores/d1.js');
const BR = require('../api/brain.js');
const CN = require('../api/connections.js');
const SYNC = require('../importers/plaid/sync-core.js');

const TODAY = '2026-06-15', PLAID = { clientId: 'cid', secret: 'shh', base: 'https://sandbox.plaid.com' }, SERIES = ['daily', 'actuals', 'balances', 'netWorth', 'transactions'];

function losesWrite(db, nth) {
  const seen = { writes: 0 };
  const count = sql => { if (/^\s*(insert|update|delete)/i.test(sql) && ++seen.writes === nth) throw new Error('D1_ERROR: the database stopped answering'); };
  const wrap = (sql, s) => ({ bind: (...a) => wrap(sql, s.bind(...a)), first: col => s.first(col), all: () => s.all(), run: async () => { count(sql); return s.run(); }, _run: () => { count(sql); return s._run(); } });
  return { seen, db: Object.assign({}, db, { prepare: sql => wrap(sql, db.prepare(sql)) }) };
}
async function newChargesWith(nth) {
  const home = household(TODAY), web = new FakePlaid(home), store = new D1Store(d1()), healthy = store.db;
  await store.migrate();
  await CN.linked({ store, call: SYNC.plaidClient({ fetchImpl: web.fetchImpl, ...PLAID }), plaid: PLAID, st: {}, now: new Date(`${TODAY}T16:00:00Z`) }, { publicToken: web.publicToken('card'), institution: { institution_id: 'ins_2', name: 'Summit' } });
  const pull = minutes => BR.pull({ store, plaid: PLAID, timeZone: 'America/New_York', now: new Date(Date.parse(`${TODAY}T16:00:00Z`) + minutes * 60e3), fetchImpl: web.fetchImpl, source: 'timer' });
  await pull(0);
  for (const [id, date, amount] of [['late', addDays(home.first, 1), 31], ['new', TODAY, 47]]) home.card.transactions.push({ id, account: 'crd', date, amount, name: 'GREEN GROCER 0041', merchant: 'Green Grocer', pfc: ['FOOD_AND_DRINK', 'GROCERIES'] });
  const failing = losesWrite(healthy, nth);
  store.db = failing.db;
  const failed = await pull(5).then(() => false, () => true);
  store.db = healthy;
  await pull(10);
  const { st } = await BR.loadPlaid(store), series = {};
  for (const n of SERIES) series[n] = await store.series(n);
  return { failed, writes: failing.seen.writes, left: { place: st.items['item-1'].cursor, charges: Object.values(st.transactions).map(t => [t.transaction_id, t.date, t.amount]), series } };
}

test('a pull that fails at any one of its writes loses no charge: the next one leaves everything a pull that never failed does', async () => {
  const whole = await newChargesWith(0), ids = whole.left.charges.map(c => c[0]);
  assert.ok(!whole.failed && ids.includes('item-1:late') && ids.includes('item-1:new'), 'both new charges, one of them from last year');
  let failures = 0;
  for (let nth = 1; nth <= whole.writes; nth++) {
    const r = await newChargesWith(nth);
    failures += r.failed;
    assert.deepStrictEqual(r.left, whole.left, `write ${nth} of ${whole.writes} failed`);
  }
  assert.ok(failures >= 3, `${failures} pulls failed`);
});
