const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const root = path.join(__dirname, '..');
const Demo = require(path.join(root, 'api', 'demo.js'));
const MCP = require(path.join(root, 'api', 'mcp.js'));
const API = require(path.join(root, 'api', 'handlers.js'));
const DE = require(path.join(root, 'core', 'decision.js'));
const CF = require(path.join(root, 'core', 'cashflow.js'));
const { D1Store } = require(path.join(root, 'api', 'stores', 'd1.js'));
const { d1 } = require('./helpers/d1-sqlite.js');

const DAYS = ['2026-10-27', '2026-11-01', '2026-12-01', '2026-12-31', '2027-01-01', '2027-01-15', '2027-02-28', '2027-03-20', '2027-04-14', '2027-06-20', '2027-08-09', '2027-09-30', '2029-06-01'];
const stateFor = async T => {
  const B = Demo.build(T), texts = {};
  for (const [k, v] of Object.entries(B.docs)) texts[k] = typeof v === 'string' ? v : JSON.stringify(v);
  return { B, P: await MCP.stateOf(texts, B.series, T) };
};

test('every model runs on the demo, all year round', async () => {
  for (const T of DAYS) {
    const { B, P } = await stateFor(T);
    assert.deepStrictEqual(Object.entries(P.S.models).filter(([, m]) => m.error).map(([k, m]) => `${k}: ${m.error}`), [], T);
    assert.ok(!P.S.invError, `${T}: ${P.S.invError}`);
    assert.deepStrictEqual(DE.validate(B.docs[`decision/${Demo.SIM_ID}`].plan), [], T);
    assert.deepStrictEqual(CF.check(B.docs[`decision/${Demo.FLOW_ID}`]), [], T);
    const A = P.analyzePeriod(P.currentPeriod(P.periods(), T));
    assert.deepStrictEqual(A.flags.filter(f => f.level === 'warn').map(f => f.text), [], T);
    const last = B.series.netWorth[B.series.netWorth.length - 1];
    assert.strictEqual(last.date, T);
    assert.ok(last.net_worth > 15000 && last.net_worth < 45000, `${T}: net worth ${last.net_worth}`);
  }
});

test('the same day builds the same demo, and the past stays put from one day to the next', () => {
  assert.deepStrictEqual(Demo.build('2026-10-27').series.transactions, Demo.build('2026-10-27').series.transactions);
  const a = Demo.build('2026-10-27').series.transactions.filter(t => t.date < '2026-10-20' && t.date >= '2026-09-01').map(t => [t.date, t.key, t.amount, t.name]);
  const b = Demo.build('2026-10-28').series.transactions.filter(t => t.date < '2026-10-20' && t.date >= '2026-09-01').map(t => [t.date, t.key, t.amount, t.name]);
  assert.deepStrictEqual(a, b);
});

test('DemoStore: its own table only, guarded saves, the Inbox', async () => {
  const db = d1(), real = new D1Store(db);
  await real.migrate();
  await real.putDoc('profile/me', JSON.stringify({ name: 'Someone Real' }), {});
  const store = Demo.storeOn(db, '2026-10-27');
  await store.ready(true);
  const me = await API.data(store, { method: 'GET', key: 'profile/me' });
  assert.strictEqual(JSON.parse(me.raw).name, 'Jordan Avery');
  assert.strictEqual((await API.data(store, { method: 'GET', key: 'budgets/transactions' })).json.length, Demo.build('2026-10-27').series.transactions.length);
  assert.deepStrictEqual(await store.taxYears(), ['2026']);
  assert.ok((await API.data(store, { method: 'GET', key: 'expenses' })).json.some(x => x.id === 'montreal'));
  const cur = JSON.parse((await API.data(store, { method: 'GET', key: 'plans/events' })).raw);
  const ok = await API.data(store, { method: 'PUT', key: 'plans/events', body: JSON.stringify({ savedAt: '2026-10-27T20:00:00.000Z', plan: { events: [] } }), ifMatch: cur.savedAt });
  assert.strictEqual(ok.status, 200);
  const stale = await API.data(store, { method: 'PUT', key: 'plans/events', body: JSON.stringify({ savedAt: '2026-10-27T21:00:00.000Z', plan: { events: [] } }), ifMatch: cur.savedAt });
  assert.strictEqual(stale.status, 409);
  assert.deepStrictEqual(await real.docKeys(), ['profile/me']);
  assert.strictEqual(JSON.parse((await real.getDoc('profile/me')).text).name, 'Someone Real');
  await store.ready();
  assert.deepStrictEqual(JSON.parse((await store.getDoc('plans/events')).text).plan.events, []);
  await store.ready(true);
  assert.ok(JSON.parse((await store.getDoc('plans/events')).text).plan.events.length > 3);
  const tomorrow = Demo.storeOn(db, '2026-10-28');
  await tomorrow.ready();
  assert.ok(await tomorrow.current());
  const W = await store.writes();
  assert.strictEqual(W.pending.length, 1);
  assert.ok(await store.decideWrite('proposals', W.pending[0].id, 'apply'));
  assert.strictEqual((await store.writes()).pending.length, 0);
  assert.ok(!(await store.decideWrite('proposals', W.pending[0].id, 'apply')));
});

test('the cookie', () => {
  const req = c => ({ headers: { get: k => (k === 'Cookie' ? c : null) } });
  assert.ok(Demo.isOn(req('a=1; pepper-demo=1')));
  assert.ok(Demo.isOn(req('pepper-demo=1')));
  assert.ok(!Demo.isOn(req('pepper-demo=')));
  assert.ok(!Demo.isOn(req('xpepper-demo=1')));
  assert.ok(!Demo.isOn(req(null)));
});

test('demo mode applies an answer on To file at once, to a charge it asked about and to one Pepper filed', () => {
  const B = Demo.build('2026-12-10'), R = B.docs['imports/review'], asked = R.ask[0], filed = R.filed[0];
  const after = Demo.build('2026-12-10', { [asked.id]: { key: 'groceries' }, [filed.id]: { key: 'restaurants' } }), tx = Object.fromEntries(after.series.transactions.map(t => [t.id, t]));
  assert.deepStrictEqual([tx[asked.id].key, tx[filed.id].key, after.docs['imports/review'].filed.find(r => r.id === filed.id).key], ['groceries', 'restaurants', 'restaurants']);
  assert.ok(!after.docs['imports/review'].ask.some(r => r.id === asked.id), 'the answered charge leaves To file');
});
