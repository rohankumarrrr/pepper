const test = require('node:test');
const assert = require('node:assert');
const { at, DECIDING, world } = require('./helpers/simulation-edits.js');
const API = require(at('api', 'handlers.js'));

async function overlap(store, jobs, first, steps) {
  const waiting = [[], []], over = [false, false], idle = () => new Promise(r => setImmediate(r));
  const gated = k => new Proxy(store, { get: (t, name) => (typeof t[name] === 'function' ? (...a) => new Promise(go => waiting[k].push(go)).then(() => t[name](...a)) : t[name]) });
  const answers = Promise.all(jobs.map((job, k) => job(gated(k)).finally(() => { over[k] = true; })));
  const ready = async k => { while (!over[k] && !waiting[k].length) await idle(); return !over[k]; };
  const step = k => waiting[k].shift()();
  let taken = 0;
  while (taken < steps && await ready(first)) { step(first); taken++; }
  await ready(first);
  for (const k of [1 - first, first]) while (await ready(k)) step(k);
  return { answers: await answers, whole: taken < steps };
}
async function inEveryOrder(W, start, jobs, check) {
  const keys = Object.keys(start), problems = [];
  let orders = 0;
  for (const first of [0, 1]) for (let steps = 0, whole = false; !whole; steps++) {
    await W.raw.prepare('DELETE FROM mcp_changes').run();
    for (const k of keys) { if (start[k] === null) await W.store.deleteDoc(k); else await W.put(k, start[k]); }
    const r = await overlap(W.store, jobs, first, steps), left = Object.fromEntries(await Promise.all(keys.map(async k => [k.split('/')[0], await W.doc(k)])));
    whole = r.whole; orders++;
    const wrong = check(r.answers, left);
    if (wrong) problems.push(`job ${first} let ${steps} calls in, then the other: ${wrong}`);
  }
  assert.ok(orders > 8, `${orders} orders`);
  assert.deepStrictEqual(problems, []);
}
const named = o => ({ savedAt: (o.terms || {}).savedAt, planSavedAt: (o.saved || {}).savedAt });
const editTo = (terms, saved, change) => { const doc = JSON.parse(JSON.stringify(terms)); change(doc); return store => API.simulations(store, { method: 'PUT', id: DECIDING, body: JSON.stringify(Object.assign({ doc }, named({ terms, saved }))) }); };
async function starting(W, how) {
  const terms = Object.assign(await W.doc(`decision/${DECIDING}`), { savedAt: '2026-11-18T07:00:00.000Z' });
  const saved = { savedAt: '2026-11-18T08:00:00.000Z', plan: { global: { horizonMax: 2045 } } };
  if (how === 'with no versions') { delete terms.savedAt; delete saved.savedAt; }
  return { terms, saved: how === 'with no saved plan' ? null : saved, docs: { [`decision/${DECIDING}`]: terms, [`plan/${DECIDING}`]: how === 'with no saved plan' ? null : saved, decisions: await W.doc('decisions') } };
}

test('two edits saved at once, in every order: one is saved whole and the other is refused', async () => {
  const W = await world(), { terms, saved, docs } = await starting(W);
  const to = year => editTo(terms, saved, d => { d.title = `Until ${year}`; d.plan.global.horizon = year; });
  await inEveryOrder(W, docs, [to(2033), to(2034)], (r, left) => {
    const won = r[0].status === 200 ? 2033 : 2034;
    if (r.map(x => x.status).sort().join() !== '200,409') return `answers ${r.map(x => x.status)}`;
    if (left.decision.plan.global.horizon !== won || left.decision.title !== `Until ${won}`) return `${won} was accepted, and ${left.decision.title} is stored`;
    return left.plan.savedAt !== left.decision.savedAt && 'the saved plan isn’t the accepted save’s';
  });
});

for (const how of ['as usual', 'with no versions', 'with no saved plan']) {
  test(`an edit overlapping a change through the connector or the dashboard, in every order: whatever is accepted stays (${how})`, async () => {
    const W = await world(), { terms, saved, docs } = await starting(W, how);
    const BASE = 'options.northwind.pay.levels.0.base', RAISE = 'options.northwind.pay.raise', get = (o, p) => p.split('.').reduce((a, k) => (a == null ? undefined : a[k]), o);
    const edit = editTo(terms, saved, d => { d.plan.options.northwind.pay.levels[0].base = 840077; });
    const lost = (r, left, theirs) => (r[0].status === 200 && left.decision.plan.options.northwind.pay.levels[0].base !== 840077 && 'the edit was accepted and is gone') || (theirs && 'the other change was accepted and is gone');
    await inEveryOrder(W, docs, [edit, on => W.ask('edit_simulation_wording', { id: DECIDING, crumb: 'Their own words' }, on)], (r, left) => lost(r, left, !r[1].done || left.decision.crumb !== 'Their own words'));
    await inEveryOrder(W, docs, [edit, on => W.ask('edit_simulation', { id: DECIDING, changes: { [RAISE]: 4 }, saveAsDefaults: true }, on)], (r, left) => lost(r, left, !r[1].done || get(left.decision.plan, RAISE) !== 4));
    await inEveryOrder(W, docs, [edit, on => W.ask('edit_simulation', { id: DECIDING, changes: { 'options.northwind.pay.levels.1.base': 187500 } }, on)], (r, left) => {
      const levels = (get(left.plan.plan, 'options.northwind.pay.levels') || left.decision.plan.options.northwind.pay.levels).map(l => l.base);
      return (r[0].status === 200 && levels[0] !== 840077 && `the edit's 840077 reads ${levels[0]}`) || ((!r[1].done || levels[1] !== 187500) && 'the other change was accepted and is gone');
    });
    const dashboard = on => API.data(on, { method: 'PUT', key: `plan/${DECIDING}`, body: JSON.stringify({ savedAt: '2026-11-19T18:00:00.000Z', plan: { global: { investReturn: 7.5 } } }), ifMatch: (saved || {}).savedAt || null });
    await inEveryOrder(W, docs, [edit, dashboard], (r, left) => lost(r, left, r[1].status === 200 && get(left.plan.plan, 'global.investReturn') !== 7.5));
  });
}

test('an edit whose save breaks half-way changes nothing, and goes through on another try', async () => {
  const W = await world(), { terms, saved, docs } = await starting(W), edit = editTo(terms, saved, d => { d.plan.global.horizon = 2033; }), stored = async () => [await W.doc(`decision/${DECIDING}`), await W.doc(`plan/${DECIDING}`)];
  for (const [k, v] of Object.entries(docs)) await W.put(k, v);
  for (const when of ['INSERT', 'UPDATE']) await W.raw.exec(`CREATE TRIGGER full_${when} BEFORE ${when} ON docs WHEN NEW.key = 'plan/${DECIDING}' BEGIN SELECT RAISE(ABORT, 'disk full'); END`);
  await assert.rejects(edit(W.store), /disk full/);
  assert.deepStrictEqual(await stored(), [terms, saved]);
  for (const when of ['INSERT', 'UPDATE']) await W.raw.exec(`DROP TRIGGER full_${when}`);
  assert.strictEqual((await edit(W.store)).status, 200);
});
