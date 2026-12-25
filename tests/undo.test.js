const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const root = path.join(__dirname, '..');
const { d1 } = require('./helpers/d1-sqlite.js');

const START = Date.parse('2026-09-14T12:00:00.000Z');
const EXPENSE = { savedAt: '2026-09-14T00:00:00.000Z', plan: { name: 'Garden', kind: 'project', start: '2026-09-08', end: '2026-12-19', items: [{ id: 'bench', name: 'Bench', guess: 140, options: [] }] } };
const CHANGES = {
  'add an option': n => ['add_expense_option', { expense: 'garden', item: 'bench', title: `Bench ${n}`, price: 100 + n }],
  'pick the first option': (n, doc) => doc.plan.items[0].options.length && ['pick_expense_option', { expense: 'garden', item: 'bench', option: doc.plan.items[0].options[0].id }],
};

function withClock(run) {
  const Real = Date;
  let t = START;
  class Clock extends Real { constructor(...a) { super(...(a.length ? a : [t])); } static now() { return t; } }
  global.Date = Clock;
  return run({ tick: () => { t += 1; } }).finally(() => { global.Date = Real; });
}

function fresh(stamp) {
  for (const m of ['api/clock.js', 'api/stores/d1.js', 'api/writes.js']) delete require.cache[require.resolve(path.join(root, m))];
  if (stamp) require(path.join(root, 'api/clock.js')).stamp = stamp;
  return { D1Store: require(path.join(root, 'api/stores/d1.js')).D1Store, Writes: require(path.join(root, 'api/writes.js')).Writes };
}

async function replay(plan, clock, mods) {
  const MCP = require(path.join(root, 'api/mcp.js'));
  const raw = d1(), store = new mods.D1Store(raw);
  await store.migrate();
  await store.putDoc('expenses/garden', JSON.stringify(EXPENSE));
  const ctx = { today: '2026-09-14', timeZone: 'America/New_York', write: true, who: { grant: 'g_model', app: 'Model' }, writes: new mods.Writes(raw), tell() {}, queuePull() {} };
  const call = async (name, args) => { const r = (await MCP.handle(store, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, ctx)).json.result; return r.isError ? { error: r.content[0].text } : JSON.parse(r.content[0].text); };
  const body = async () => { const d = JSON.parse((await store.getDoc('expenses/garden')).text); delete d.savedAt; return d; };
  const start = await body(), made = [], log = [];
  let k = 0;
  for (const [i, step] of plan.changes.entries()) {
    if (plan.ticks[k++]) clock.tick();
    const doc = JSON.parse((await store.getDoc('expenses/garden')).text), c = CHANGES[step](i + 1, doc);
    if (!c) return null;
    const r = await call(c[0], c[1]);
    log.push(`${plan.ticks[k - 1] ? 'a millisecond later, ' : 'in the same millisecond, '}${step}`);
    if (r.error) return { log, broke: `${step} failed: ${r.error}` };
    made.push(r.change || r.id);
  }
  for (const id of made.reverse()) {
    if (plan.ticks[k++]) clock.tick();
    const r = await call('undo', { change: id });
    log.push(`${plan.ticks[k - 1] ? 'a millisecond later, ' : 'in the same millisecond, '}undo the newest change`);
    if (r.error) return { log, broke: `undo refused: ${r.error}` };
  }
  return { log, broke: JSON.stringify(await body()) === JSON.stringify(start) ? null : 'undoing every change didn\'t put the expense back' };
}

function plans(maxChanges) {
  const out = [];
  const seqs = [[]];
  for (let n = 0; n < maxChanges; n++) for (const s of seqs.splice(0)) for (const c of Object.keys(CHANGES)) seqs.push(s.concat(c)), out.push(s.concat(c));
  return out.flatMap(changes => { const slots = changes.length * 2, all = []; for (let m = 0; m < 1 << slots; m++) all.push({ changes, ticks: Array.from({ length: slots }, (_, i) => !!(m >> i & 1)) }); return all; });
}

async function check(stamp, maxChanges) {
  let runs = 0;
  for (const plan of plans(maxChanges)) {
    const r = await withClock(clock => replay(plan, clock, fresh(stamp)));
    if (!r) continue;
    runs++;
    if (r.broke) return { runs, broke: r.broke, log: r.log };
  }
  return { runs };
}

test('changes undone newest first always put a document back, whether or not the clock moved between saves', async () => {
  const r = await check(null, 3);
  fresh();
  assert.ok(!r.broke, `${r.broke}:\n  ${(r.log || []).join('\n  ')}`);
  assert.ok(r.runs > 100, `${r.runs} orders`);
});

test('the model fails on a clock that gives a save in the same millisecond the update time it replaced', async () => {
  const r = await check(() => new Date().toISOString(), 2);
  fresh();
  assert.ok(r.broke, 'the model should break on the old clock');
  assert.match(r.broke, /undo refused|didn't put the expense back/);
  assert.ok(r.log.some(l => l.startsWith('in the same millisecond')), r.log.join(' | '));
});
