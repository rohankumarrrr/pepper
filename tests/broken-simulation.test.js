const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { run } = require('./helpers/hub.js');
const root = path.join(__dirname, '..');
const Demo = require(path.join(root, 'api', 'demo.js'));
const MCP = require(path.join(root, 'api', 'mcp.js'));

const DAY = '2026-11-19', NOW = Date.parse(`${DAY}T17:00:00Z`), JOB = Demo.SIM_ID, FLOW = Demo.FLOW_ID, LATER = 'second-look';
const PAGES = ['home', 'transactions', 'budget', 'bills', 'plans', 'networth', 'taxes', 'activity', 'settings', 'capture'];
const copy = x => JSON.parse(JSON.stringify(x));
const plainly = said => said.replace(/ \(global\.\w+\)/, '');
const text = html => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

const B = Demo.build(DAY);
function demo(breakIt) {
  const docs = Object.fromEntries(Object.entries(B.docs).map(([k, v]) => [k, typeof v === 'string' ? v : copy(v)]));
  const { base, baseNote, ...open } = docs.decisions.find(d => d.id === JOB);
  docs.decisions = docs.decisions.concat(Object.assign(copy(open), { id: LATER, title: 'A second look' }));
  docs[`decision/${LATER}`] = Object.assign(copy(docs[`decision/${JOB}`]), { title: 'A second look' });
  docs[`plan/${LATER}`] = { savedAt: `${DAY}T12:00:00.000Z`, plan: {} };
  if (breakIt) breakIt(docs);
  return { docs: Object.fromEntries(Object.entries(docs).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)])), series: copy(B.series) };
}
const ended = id => docs => { docs[`decision/${id}`].plan.global.horizon = 2026; };
const BREAKS = {
  'its last year is over': [LATER, ended(LATER), /: the simulation ends in 2026, so it has no months left to run\. Set Compare through to a later year/],
  'an option has no start day': [LATER, docs => { delete docs[`decision/${LATER}`].plan.options.northwind.start; }, /options\.northwind\.start must be a date/],
  'an option is empty': [LATER, docs => { docs[`decision/${LATER}`].plan.options.northwind = null; }, /Part of it is missing or can’t be read/],
  'its terms are gone': [LATER, docs => { delete docs[`decision/${LATER}`]; }, /Its terms are missing/],
  'a cash-flow path is empty': [FLOW, docs => { docs[`decision/${FLOW}`].plan.paths.sell = null; }, /Part of it is missing or can’t be read/],
  'a cash-flow path was saved empty': [FLOW, docs => { docs[`plan/${FLOW}`].plan = { paths: { sell: null } }; }, /Part of it is missing or can’t be read/],
  'the cash-flow simulation’s terms are gone': [FLOW, docs => { delete docs[`decision/${FLOW}`].plan; }, /Its terms are missing/],
  'it’s the one your plan follows, and its last year is over': [JOB, ended(JOB), /no months left to run/],
};

async function hub(seed) {
  const R = await run(root, { seed, now: NOW, quiet: true });
  await R.boot();
  const on = async hash => { await R.go(hash); return R.shown(); };
  const drawn = {};
  for (const page of PAGES) drawn[page] = await on(`#${page}`);
  return { R, on, drawn };
}
const figures = html => text(html).match(/[−-]?\$[\d,.]+[kM]?/g) || [];
const flowOf = R => id => { try { return R.ctx.PepperState.flowModel(R.H.S, id); } catch (e) { return null; } };
const once = seed => { let kept = null; return () => (kept = kept || hub(seed())); };
const unbroken = once(() => demo()), withoutCashFlow = once(() => demo(docs => { docs.decisions.find(d => d.id === FLOW).archived = true; }));

const stateOf = breakIt => { const seed = demo(breakIt); return MCP.stateOf(seed.docs, seed.series, DAY); };
function answersOf(P) {
  const out = {};
  for (const t of MCP.TOOLS.filter(x => x.view)) for (const a of t.name === 'simulation' ? P.S.decisions.map(d => ({ id: d.id })) : [{}]) {
    const name = [t.name, ...Object.values(a)].join('/');
    try { out[name] = t.view(P, a); } catch (e) { out[name] = { error: e.message }; }
  }
  return out;
}

for (const [why, [id, breakIt, says]] of Object.entries(BREAKS)) {
  test(`one simulation that can’t be worked out breaks its own page alone: ${why}`, async () => {
    const whole = await unbroken(), { R, on, drawn } = await hub(demo(breakIt)), title = R.H.S.decisions.find(d => d.id === id).title;
    for (const page of PAGES) assert.ok(drawn[page].length > 200 && !/Something went wrong/.test(drawn[page]), `#${page} is drawn`);
    assert.strictEqual(new Set(PAGES.map(page => drawn[page])).size, PAGES.length, 'each page is itself');
    const alert = R.ctx.PepperState.alerts(R.H.S, { A: null, taxResult: () => null, flowModel: flowOf(R), rewards: () => null }).find(a => a.id === `simulation-${id}`);
    assert.ok(alert && says.test(alert.detail), JSON.stringify(alert));
    assert.ok(!/global\./.test(alert.detail), `Home names a setting by its key: ${alert.detail}`);
    assert.ok(text(drawn.home).includes(`“${title}” can’t be worked out`), 'Home says which one');
    assert.strictEqual(/Your plan follows it/.test(alert.detail), id === JOB);
    if (id === LATER) {
      for (const page of ['budget', 'bills', 'networth', 'taxes']) assert.strictEqual(drawn[page], whole.drawn[page], `#${page} reads as it did`);
      const left = figures(drawn.home);
      for (const x of figures(whole.drawn.home)) assert.ok(left.includes(x), `Home still says ${x}`);
    }
    if (id === FLOW) {
      assert.strictEqual(drawn.networth, (await withoutCashFlow()).drawn.networth, 'Net worth falls back to the plain cash flow, as if the simulation were archived');
      assert.match(text(drawn.home), /Checking and savings drop to/, 'and Home still warns that cash runs short');
    }
    const saved = X => X.R.log.filter(l => l.method === 'PUT').map(l => l.key);
    assert.deepStrictEqual(saved({ R }).filter(k => !saved(whole).includes(k)), [], 'opening Pepper saves nothing it wouldn’t have');

    const menu = String(R.ctx.Pages.simulations.menu({ S: R.H.S, arg: null, sub: null, flowModel: flowOf(R) }));
    assert.match(text(menu), new RegExp(`${title}[^·]*· can’t be worked out`));
    assert.strictEqual((menu.match(/can’t be worked out/g) || []).length, 1, 'the others are listed as usual');
    for (const d of R.H.S.decisions) assert.ok((await on(`#sim/${d.id}`)).length > 60, `#sim/${d.id} opens`);
    if (id !== FLOW) assert.match(await on(`#simulations/${id}/edit`), /sims-editor/, 'and it can be edited');
    else assert.match(text(await on(`#sim/${id}`)), /This simulation can’t be worked out/);
  });

  test(`the MCP server still answers everything else: ${why}`, async () => {
    const whole = answersOf(await stateOf()), P = await stateOf(breakIt), left = answersOf(P), own = `simulation/${id}`;
    assert.match(plainly(left[own].error || ''), says, 'its own answer says what’s wrong');
    for (const k of Object.keys(whole).filter(k => k !== own)) assert.ok(left[k] && !left[k].error, `${k}: ${left[k] && left[k].error}`);
    const listed = MCP.TOOLS.find(t => t.name === 'simulation').view(P, {}).simulations;
    assert.deepStrictEqual(listed.filter(x => !x.run).map(x => x.id), [id]);
    assert.match(plainly(listed.find(x => x.id === id).problem), says);
    if (id === LATER) assert.deepStrictEqual(Object.keys(whole).filter(k => k !== own && k !== 'alerts' && JSON.stringify(whole[k]) !== JSON.stringify(left[k])), [], 'no other answer moved');
  });
}

async function dashboard(id, breakIt) {
  const R = await run(root, { seed: demo(breakIt), now: NOW, quiet: true, page: 'app/decision.html', pathname: `/d/${id}/` });
  await R.settle();
  return Object.assign(R, { html: sel => String(R.dom.getSel(sel).innerHTML) });
}

test('its own dashboard says what’s wrong and how to fix it, and draws once it’s fixed there', async () => {
  const R = await dashboard(LATER, ended(LATER));
  assert.strictEqual(R.dom.getSel('#problems').hidden, false);
  assert.match(text(R.html('#problems')), /can’t be calculated yet Fix these with Edit simulation.*the simulation ends in 2026, so it has no months left to run\. Set Compare through \(global\.horizon\) to a later year/);
  assert.match(R.html('#page-actions'), new RegExp(`#simulations/${LATER}/edit`));
  assert.match(R.html('#levers'), /data-path="global\.horizon"/, 'the setting itself is there to change');
  R.dom.fire('change', { type: 'range', value: '2031', dataset: { path: 'global.horizon', kind: 'num' }, closest: () => null });
  await R.settle();
  assert.strictEqual(R.dom.getSel('#problems').hidden, true);
  assert.match(R.html('#hero'), /December 2031|Dec 2031/);
});

test('another simulation’s dashboard reads the same while one can’t be worked out', async () => {
  const [whole, left] = [await dashboard(JOB), await dashboard(JOB, ended(LATER))];
  for (const sel of ['#hero', '#panel-overview', '#panel-ledger']) {
    assert.ok(whole.html(sel).length > 200);
    assert.strictEqual(left.html(sel), whole.html(sel), sel);
  }
});
