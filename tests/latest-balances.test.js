'use strict';
const test = require('node:test');
const assert = require('node:assert');
const MCP = require('../api/mcp.js');
const Demo = require('../api/demo.js');
const { D1Store } = require('../api/stores/d1.js');
const { FileStore } = require('../api/stores/file.js');
const { memfs } = require('../api/memfs.js');
const { d1 } = require('./helpers/d1-sqlite.js');

const TODAY = '2026-08-20', BUCKETS = ['cash', 'card', 'brokerage'];
const daysAgo = n => new Date(Date.parse(TODAY + 'T00:00:00Z') - n * 864e5).toISOString().slice(0, 10);
const oldestFirst = (a, b) => (a.date + a.account < b.date + b.account ? -1 : 1);
const random = seed => () => (seed = seed * 48271 % 2147483647) / 2147483647;

function household(seed) {
  const rnd = random(seed), upTo = n => Math.floor(rnd() * n), days = 1 + upTo(35), rows = [], ledger = [];
  for (let i = 0, n = upTo(8); i < n; i++) {
    const id = `account-${i}`, bucket = BUCKETS[upTo(3)], closed = rnd() < 0.4 ? upTo(days + 1) : 0, opened = upTo(days + 1), missing = rnd() < 0.5 ? 0.5 : 0;
    if (rnd() < 0.8) ledger.push({ id, name: id, bucket, active: !closed || rnd() < 0.3 });
    for (let d = opened; d >= closed; d--) if (rnd() >= missing) rows.push({ date: daysAgo(d), account: id, bucket, balance: (upTo(90000) - 20000) / 100, active: rnd() < 0.7 });
  }
  if (rnd() < 0.5) ledger.push({ id: 'no-rows', name: 'No rows', bucket: 'cash' });
  return { rows: rows.sort(oldestFirst), ledger, day: () => daysAgo(upTo(days + 6) - 2) };
}

function expected(rows, q) {
  const newest = {};
  for (const r of rows) if (!q.to || r.date <= q.to) newest[r.account] = r;
  const kept = Object.values(newest).filter(r => (!q.from || r.date >= q.from) && Object.entries(q.eq || {}).every(([c, v]) => v == null || [].concat(v).includes(r[c]))).sort(oldestFirst);
  if (q.order !== 'asc') kept.reverse();
  const first = q.offset || 0;
  return { rows: kept.slice(first, first + (q.limit || 500)), total: kept.length, sum: Math.round(kept.reduce((a, r) => a + r.balance, 0) * 100) / 100 };
}

async function databaseWith(rows, ledger) {
  const store = new D1Store(d1());
  await store.migrate();
  await store.upsertSeries('balances', rows);
  if (ledger) await store.putDoc('profile/accounts', JSON.stringify({ accounts: ledger }), {});
  return store;
}
async function storesWith(rows) {
  const files = memfs(), db = d1(), demo = Demo.storeOn(db, TODAY);
  files.writeFileSync('/profile/balances.csv', 'date,account,bucket,balance,active\n' + rows.map(r => `${r.date},${r.account},${r.bucket},${r.balance},${r.active}\n`).join(''));
  await new D1Store(db).migrate();
  await demo.table.replace(null, [{ key: 'series/balances/000', body: JSON.stringify(rows), savedAt: null }]);
  return { database: await databaseWith(rows), files: new FileStore('/', files), demo };
}

test('every store gives the same latest balance for each account, with closed accounts, missing days, accounts the ledger doesn\'t know and ones with no rows', async () => {
  const seen = { empty: 0, unknown: 0, closed: 0 };
  for (let seed = 1; seed <= 100; seed++) {
    const H = household(seed * 7919), ids = H.ledger.map(a => a.id), stores = await storesWith(H.rows);
    const queries = [{}, { limit: 200 }, { to: H.day() }, { from: H.day() }, { from: H.day(), to: H.day() }, { order: 'asc' }, { limit: 2, offset: 1 }, { limit: 3, offset: 40 }, { order: 'asc', limit: 1, offset: 2 },
      { eq: { active: true } }, { eq: { active: false }, to: H.day() }, { eq: { bucket: 'cash' } }, { eq: { bucket: ['cash', 'card'], active: true } }, { eq: { account: null } },
      { eq: { account: ids }, limit: 200 }, { eq: { account: ids }, to: H.day() }, { eq: { account: ids.concat(ids), active: true } }, { eq: { account: [] } }, { eq: { account: 'account-1' } }, { eq: { account: ['account-0', 'nobody'] }, order: 'asc' }];
    for (const q of queries) for (const [name, store] of Object.entries(stores)) {
      assert.deepStrictEqual(await store.seriesQuery('balances', Object.assign({ latest: 'account' }, q)), expected(H.rows, q), `${name}, household ${seed}, ${JSON.stringify(q)}`);
    }
    const all = expected(H.rows, {}).rows;
    if (!H.rows.length) seen.empty++;
    if (all.some(r => !ids.includes(r.account))) seen.unknown++;
    if (new Set(all.map(r => r.date)).size > 1) seen.closed++;
  }
  assert.ok(Object.values(seen).every(n => n >= 5), `the households cover each case: ${JSON.stringify(seen)}`);
});

const overview = async store => {
  const r = await MCP.handle(store, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'overview', arguments: {} } }, { today: TODAY, timeZone: 'America/New_York' });
  assert.ok(!r.json.result.isError, r.json.result.content[0].text);
  return JSON.parse(r.json.result.content[0].text);
};

test('the connector\'s overview gives each account in the ledger its last balance, however old, and no other account moves a figure', async () => {
  for (let seed = 1; seed <= 30; seed++) {
    const H = household(seed * 104729), ids = H.ledger.map(a => a.id), last = Object.fromEntries(expected(H.rows, {}).rows.map(r => [r.account, r]));
    const whole = await overview(await databaseWith(H.rows, H.ledger)), known = await overview(await databaseWith(H.rows.filter(r => ids.includes(r.account)), H.ledger));
    assert.deepStrictEqual(whole, known, `household ${seed}`);
    for (const a of whole.accounts) assert.deepStrictEqual([a.balance, a.date], last[a.id] ? [last[a.id].balance, last[a.id].date] : [null, undefined], `household ${seed}, ${a.id}`);
  }
});

function countingReads(db) {
  const counts = { balances: 0 };
  const statement = (sql, args) => {
    const all = async () => { const r = await (args.length ? db.prepare(sql).bind(...args) : db.prepare(sql)).all(); if (/\bbalances\b/.test(sql)) counts.balances += r.meta.rows_read; return r; };
    return { bind: (...a) => statement(sql, a), all, run: all, first: async () => (await all()).results[0] || null };
  };
  return { counts, db: { prepare: sql => statement(sql, []), batch: async list => { const out = []; for (const s of list) out.push(await s.all()); return out; } } };
}

test('in Cloudflare’s own D1, overview reads a few balance rows an account, however long the history', async () => {
  const { Miniflare, convertV4MiniflareOptions } = await import('miniflare');
  const mf = new Miniflare(convertV4MiniflareOptions({ modules: true, script: 'export default { fetch() { return new Response("ok"); } }', compatibilityDate: '2026-09-01', d1Databases: { DB: 'latest-balances' } }));
  try {
    const { db, counts } = countingReads(await mf.getD1Database('DB')), store = new D1Store(db), ACCOUNTS = 8, CLOSED_FOR = 120;
    await store.migrate();
    const numbers = n => `(WITH RECURSIVE c(v) AS (SELECT 0 UNION ALL SELECT v + 1 FROM c WHERE v < ${n - 1}) SELECT v FROM c)`;
    const ledger = Array.from({ length: ACCOUNTS }, (x, i) => ({ id: `account-${i}`, name: `Account ${i}`, bucket: 'cash' }));
    const reads = async (days, accounts) => {
      await db.prepare(`INSERT OR REPLACE INTO balances SELECT date('${TODAY}', '-' || d.v || ' days'), 'account-' || a.v, 'cash', 25, 1 FROM ${numbers(days)} d, ${numbers(ACCOUNTS)} a`).run();
      await store.putDoc('profile/accounts', JSON.stringify({ accounts }), {});
      const count = async () => { counts.balances = 0; const { accounts: got } = await overview(store); assert.strictEqual(got.filter(a => a.balance === 25).length, ACCOUNTS, 'every account has its balance'); return counts.balances; };
      const open = await count();
      await db.prepare(`DELETE FROM balances WHERE account IN ('account-0', 'account-1') AND date > '${daysAgo(CLOSED_FOR)}'`).run();
      return { open, closed: await count() };
    };
    const short = await reads(150, ledger), long = await reads(900, ledger), never = await reads(900, ledger.concat({ id: 'no-rows', name: 'No rows', bucket: 'cash' }));
    const said = `rows read: ${JSON.stringify({ short, long, never })}`;
    assert.deepStrictEqual(long, short, `six times the history costs nothing more; ${said}`);
    assert.ok(long.open <= 6 * ACCOUNTS, `a few rows an open account; ${said}`);
    assert.ok(long.closed <= 6 * ACCOUNTS + 2 * 3 * CLOSED_FOR, `a closed account costs a few rows for each day since; ${said}`);
    assert.ok(never.open <= 6 * ACCOUNTS + 3 * 900, `an account with no rows costs a few rows for each day there is; ${said}`);
  } finally { await mf.dispose(); }
});
