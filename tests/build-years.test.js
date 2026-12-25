const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const root = path.join(__dirname, '..');
const T = require(path.join(root, 'core', 'tax.js'));

const taxed = [], annualTax = T.annualTax;
T.annualTax = (year, ...rest) => { taxed.push(year); return annualTax(year, ...rest); };
const Demo = require(path.join(root, 'api', 'demo.js'));
const MCP = require(path.join(root, 'api', 'mcp.js'));
const D = require(path.join(root, 'core', 'decision.js'));

const DAY = '2026-11-19', TWIN = 'another-offer';
const textOf = docs => Object.fromEntries(Object.entries(docs).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
function demo(edit) {
  const B = Demo.build(DAY), docs = Object.assign({}, B.docs), doc = k => JSON.parse(textOf(docs)[k]);
  if (edit) edit(doc, (k, v) => { docs[k] = v; });
  return { docs, series: B.series, state: () => MCP.stateOf(textOf(docs), B.series, DAY) };
}
const secondOffer = (doc, put) => {
  const ds = doc('decisions'), d = ds.find(x => x.id === Demo.SIM_ID);
  put('decisions', ds.concat(Object.assign({}, d, { id: TWIN, base: undefined, status: 'open', decided: null })));
  put(`decision/${TWIN}`, doc(`decision/${Demo.SIM_ID}`));
};
const ended = (doc, put) => {
  const def = doc(`decision/${Demo.SIM_ID}`);
  def.plan.global.horizon = 2026;
  put(`decision/${Demo.SIM_ID}`, def);
};
const oneOption = (doc, put) => {
  const def = doc(`decision/${Demo.SIM_ID}`), key = Object.keys(def.plan.options)[0], ds = doc('decisions');
  def.plan.options = { [key]: def.plan.options[key] };
  put(`decision/${Demo.SIM_ID}`, def);
  put('decisions', ds.map(d => (d.id === Demo.SIM_ID ? Object.assign({}, d, { options: d.options.filter(o => o.key === key), decided: d.decided && key }) : d)));
};

test('building Pepper’s state simulates each job only through the years its simulation shows, never on to 70 for FIRE', async () => {
  for (const edit of [null, secondOffer, oneOption]) {
    taxed.length = 0;
    const P = await demo(edit).state(), jobs = P.S.decisions.map(d => P.S.models[d.id]).filter(M => M && M.sims), horizon = Math.max(...jobs.map(M => M.horizon));
    assert.ok(jobs.length > 0 && taxed.includes(horizon), 'the job simulations ran');
    const past = taxed.filter(y => y > horizon);
    assert.strictEqual(past.length, 0, `${past.length * 12} of ${taxed.length * 12} simulated months were past ${horizon}, the last year any simulation shows. FIRE is the one answer that needs them: leave it to the dashboard, which asks Decision.fireOf`);
  }
});

test('a simulation whose last year is over is marked as failed and plans no pay, with one option or several', async () => {
  for (const edit of [ended, (doc, put) => { oneOption(doc, put); ended(doc, put); }]) {
    const P = await demo(edit).state(), M = P.S.models[Demo.SIM_ID];
    assert.match(M.error || '', /ends in 2026, so it has no months left to run/);
    assert.ok(!P.periods().some(p => p.virtual), 'no budget month is planned on pay that was never worked out');
  }
});

test('a job’s dashboard still says when it reaches FIRE', async () => {
  const { run } = require('./helpers/hub.js'), { docs, series, state } = demo(oneOption), P = await state(), M = P.S.models[Demo.SIM_ID], [{ key }] = M.options;
  const F = D.fireOf(M.shared, key, M.sims[key]);
  assert.ok(F.i != null && !F.inWindow, 'the demo’s offer gets there after its window');
  const page = await run(root, { seed: { docs, series }, now: Date.parse(`${DAY}T17:00:00Z`), quiet: true, page: 'app/decision.html', pathname: `/d/${Demo.SIM_ID}/` });
  await page.settle();
  const hero = String(page.dom.getSel('#hero').innerHTML), { usdK } = page.ctx.Kit;
  assert.ok(hero.includes(`On pace for FIRE</p><b>by ${F.label}</b><small>at ${F.age} · ${usdK(F.target)}, ${F.multiple}× spending</small>`), hero);
});
