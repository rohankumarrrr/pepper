const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { run } = require('./helpers/hub.js');
const { demoSeed } = require('./helpers/demo.js');
const Demo = require('../api/demo.js');

const root = path.join(__dirname, '..');

test('a reload after which one simulation can’t be worked out still brings every page up to date', async () => {
  const seed = demoSeed('2026-11-25'), id = 'second-look', twin = JSON.parse(seed.docs[`decision/${Demo.SIM_ID}`]);
  seed.docs[`decision/${id}`] = JSON.stringify(twin);
  seed.docs.decisions = JSON.stringify(JSON.parse(seed.docs.decisions).concat({ id, title: 'Second look', kind: 'Job offer', status: 'deciding', opened: '2026-11-25', options: Object.entries(twin.plan.options).map(([key, o]) => ({ key, name: o.name })) }));
  const R = await run(root, { seed, now: Date.parse('2026-11-25T15:00:00'), quiet: true });
  await R.boot();
  twin.plan.options = { northwind: 7 };
  R.store.docs.set(`decision/${id}`, { text: JSON.stringify(twin), savedAt: null });
  await R.H.loadAll();
  await R.settle();
  assert.deepStrictEqual(R.H.S.decisions.filter(d => R.H.S.models[d.id].error).map(d => d.id), [id]);
  for (const view of ['home', 'accounts', 'budget', 'taxes']) {
    R.ctx.location.hash = '#' + view;
    assert.doesNotThrow(() => R.H.route(), view);
    await R.settle();
    assert.ok(String(R.dom.getSel('#view').innerHTML).length > 1000, `${view} draws`);
  }
});

test('after a pull lands, an in-page reload projects taxable interest from the new data, as a first load and the connector do', async () => {
  const now = Date.parse('2026-11-25T15:00:00'), today = '2026-11-25', seed = demoSeed(today);
  const pulled = s => { const li = JSON.parse(s.docs['imports/banks']); li.interestAccounts[0].balance += 2000; return Object.assign({}, s, { docs: Object.assign({}, s.docs, { 'imports/banks': JSON.stringify(li) }) }); };
  const interest = S => S.tax['2026'].inputs.otherIncome.taxableInterest.amount;
  const open = await run(root, { seed, now, quiet: true });
  await open.boot();
  const before = interest(open.H.S);
  open.store.docs.set('imports/banks', { text: pulled(seed).docs['imports/banks'], savedAt: null });
  await open.H.loadAll(); await open.settle();
  const fresh = await run(root, { seed: pulled(seed), now, quiet: true });
  await fresh.boot();
  assert.notStrictEqual(interest(fresh.H.S), before, 'the pull moves the projection');
  assert.strictEqual(interest(open.H.S), interest(fresh.H.S));
  const MCP = require(path.join(root, 'api', 'mcp.js')), P = pulled(seed);
  assert.strictEqual(interest((await MCP.stateOf(P.docs, P.series, today)).S), interest(fresh.H.S), 'the connector agrees');
});

test('with the live connection down, filing a charge still reads Pepper back once the relabel has had time', async () => {
  let reads = 0;
  const R = await run(root, { seed: demoSeed('2026-12-10'), now: Date.parse('2026-12-10T15:00:00'), quiet: true, fetch: url => { if (url === '/api/hub') reads++; return undefined; } });
  await R.boot();
  const before = reads;
  await R.ctx.ReviewCard.save({ id: 'plaid:x', name: 'TARGET', date: '2026-12-09', amount: 28.86 }, 'other');
  for (let i = 0; i < 4; i++) await R.settle();
  assert.ok(reads > before, `${reads - before} reads after the save`);
});
