'use strict';
const assert = require('node:assert');
const path = require('path');
const { run } = require('./hub.js');
const { d1 } = require('./d1-sqlite.js');
const root = path.join(__dirname, '..', '..');
const at = (...p) => path.join(root, ...p);
const D = require(at('core', 'decision.js'));
const SIM = require(at('core', 'simulation.js'));
const Demo = require(at('api', 'demo.js'));
const MCP = require(at('api', 'mcp.js'));
const MW = require(at('api', 'mcp-write.js'));
const { Writes } = require(at('api', 'writes.js'));
const { D1Store } = require(at('api', 'stores', 'd1.js'));

const DAY = '2026-11-19', IN_PLAN = Demo.SIM_ID, DECIDING = 'another-look';
const SETTINGS = { investReturn: 6, cashApy: 2.75, divYield: 1.9, inflation: 3.25, retireTaxRate: 18, iraAnnual: 6800 };
const REBASED = { asOf: '2026-10-05', cash: 1300, roth: 2600, brokerage: 3900, k401: 520, q4Events: [{ label: 'Skis', amount: -75 }] };
const OWN_ITEMS = [
  { id: 'own-kayak', label: 'Kayak', date: '2028-05', amount: -2100, months: 4, applies: 'all', local: true },
  { id: 'own-prize', label: 'Hackathon prize', date: '2028-03', amount: 1250, applies: 'fieldstone', local: true },
];
const NOT_DRAWN = { housing: { rents: { studio: 7010, br1: 7120, br2: 7230, br3: 7340 }, utilities: { studio: 151, br1: 161, br2: 171, br3: 181 }, rentsYear: 2025 }, rsuHandling: 'hold', divYield: 2.3, retireTaxRate: 29, bracketIndex: 3.75 };
const leaves = (o, at = '') => (o && typeof o === 'object' && !Array.isArray(o) ? Object.entries(o).flatMap(([k, v]) => leaves(v, at ? `${at}.${k}` : k)) : [[at, o]]);
const moved = (a, b) => { const A = Object.fromEntries(leaves(a)), B = Object.fromEntries(leaves(b)); return [...new Set(Object.keys(A).concat(Object.keys(B)))].filter(k => JSON.stringify(A[k]) !== JSON.stringify(B[k])).sort(); };

async function world(change) {
  const raw = d1(), store = new D1Store(raw), demo = Demo.build(DAY);
  await store.migrate();
  for (const [k, v] of Object.entries(demo.docs)) await store.putDoc(k, typeof v === 'string' ? v : JSON.stringify(v), {});
  for (const [name, rows] of Object.entries(demo.series)) await store.upsertSeries(name, rows);
  const doc = async k => { const d = await store.getDoc(k); return d && JSON.parse(d.text); }, put = (k, v) => store.putDoc(k, JSON.stringify(v), {});
  const W = { store, raw, doc, put, clock: Date.parse(`${DAY}T17:00:00Z`) };
  const terms = await doc(`decision/${IN_PLAN}`);
  Object.assign(terms.plan.global, REBASED);
  await put(`decision/${IN_PLAN}`, terms);
  await put(`decision/${DECIDING}`, Object.assign({}, terms, { title: 'Another look' }));
  await put(`plan/${DECIDING}`, { savedAt: '2026-11-18T08:00:00.000Z', plan: {} });
  const reg = await doc('decisions'), { base, baseNote, ...same } = reg.find(d => d.id === IN_PLAN);
  await put('decisions', reg.concat(Object.assign(same, { id: DECIDING, title: 'Another look' })));
  await put('profile/assumptions', Object.assign(await doc('profile/assumptions'), SETTINGS));
  if (change) await change(W);
  const ctx = { today: DAY, timeZone: 'America/New_York', write: true, who: { grant: 'g_test', app: 'Test agent' }, writes: new Writes(raw), tell() {}, queuePull() {} };
  W.ask = async (name, args, on) => {
    const r = (await MCP.handle(on || store, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args || {} } }, ctx)).json.result, out = r.isError ? { error: r.content[0].text } : JSON.parse(r.content[0].text);
    delete out.freshness;
    return out;
  };
  W.change = async (id, changes, more, tool) => {
    const r = await W.ask(tool || 'edit_simulation', Object.assign({ id }, changes && { changes }, more)), done = r.proposed ? await MW.applyProposal(store, ctx.writes, r.proposal, ctx) : r;
    assert.ok(done.done || done.applied, JSON.stringify(done));
  };
  W.model = async id => { const P = await MCP.stateOf(await store.getDocs(), Object.fromEntries(await Promise.all(['daily', 'actuals', 'balances', 'netWorth', 'transactions'].map(async n => [n, await store.series(n)]))), DAY); return P.S.models[id].shared; };
  const open = async opts => { const R = await run(root, Object.assign({ store, now: W.clock += 60000, quiet: true, pressable: true }, opts)); return R; };
  W.dashboard = async (id, opts) => {
    const R = await open(Object.assign({ page: 'app/decision.html', pathname: `/d/${id}/` }, opts)), later = R.ctx.setTimeout;
    R.gone = false;
    R.ctx.setTimeout = (f, ms) => later(() => { if (!R.gone) f(); }, ms);
    await R.settle();
    R.pressEdit = async () => {
      const link = { click() { const e = { target: { closest: () => link }, preventDefault() { e.defaultPrevented = true; } }, hears = R.dom.getSel('#page-actions').onclick; if (hears) hears(e); if (!e.defaultPrevented) R.gone = true; } };
      link.click(); await R.settle();
      return R.gone;
    };
    const html = sel => String(R.dom.getSel(sel).innerHTML);
    R.controls = () => [...(html('#levers') + html('#panel-inputs')).matchAll(/<(input|button)[^>]*data-(?:seg-)?path="(global\.[^"]+)"[^>]*>/g)];
    R.set = async (p, value) => { R.dom.fire('change', { type: 'number', value: String(value), dataset: { path: p, kind: 'num' }, closest: () => null }); await R.settle(); };
    R.pick = async (p, value) => { R.dom.fire('click', { closest: sel => (sel === '[data-seg-path]' ? { dataset: { segPath: p, value: JSON.stringify(value) } } : null) }); await R.settle(); };
    R.press = async (act, idx) => { R.dom.fire('click', { closest: sel => (sel === '[data-act]' ? { dataset: { act, idx } } : null) }); await R.settle(); };
    R.shown = () => ({ text: ['#hero', '#offers', '#nw-table', '#panel-ledger', '#panel-inputs', '#cash-chips'].map(html).concat(R.dom.getSel('#page-sub').textContent).join('\n'), levers: [...R.dom.bySel].filter(([sel]) => sel.startsWith('#lv-')).map(([sel, e]) => [sel, e.value, e.textContent]).sort() });
    return R;
  };
  W.hub = async opts => {
    const R = await open(opts), host = R.dom.getSel('#sims-editor'), head = R.dom.getSel('#page-actions');
    await R.boot();
    R.said = () => String(host.innerHTML);
    R.type = async (field, value) => { const el = host.querySelectorAll('[data-se]').find(x => x.dataset.se === field); el.value = String(value); el.emit(el.type === 'checkbox' || el.type === 'select' ? 'change' : 'input'); await R.settle(); };
    R.choose = async (field, value) => { host.querySelectorAll('[data-seg]').find(x => x.dataset.seg === field && x.dataset.val === value).emit('click'); await R.settle(); };
    R.button = (act, k) => host.querySelectorAll('[data-se-act]').concat(head.querySelectorAll('[data-se-act]')).filter(x => x.dataset.seAct === act)[k || 0];
    R.press = async (act, k) => { R.button(act, k).emit('click'); await R.settle(); await R.settle(); };
    R.edit = async id => { await R.go(`#simulations/${id}/edit`); assert.match(R.said(), /se-option/, 'the editor is open'); };
    R.cancel = async id => { const link = R.button('cancel'); if (link) link.emit('click'); await R.go(`#sim/${id}`); };
    R.box = () => [...R.said().match(/<select id="se-base"[\s\S]*?<\/select>/)[0].matchAll(/<option value="([^"]*)" (selected)?>([^<]*)</g)].map(m => ({ value: m[1], shown: !!m[2], name: m[3] }));
    R.follow = async name => { const el = R.dom.getSel('[data-se-base]'); el.value = R.box().find(o => o.name === name).value; el.emit('change'); await R.settle(); };
    R.start = async (i, preset, name) => {
      host.querySelectorAll('[data-se-act]').find(x => x.dataset.seAct === 'preset' && x.dataset.i === String(i) && x.dataset.preset === preset).emit('click');
      if (name) await R.type(`options.${i}.option.name`, name);
    };
    R.scores = () => host.querySelectorAll('[data-se]').filter(x => /\.scores\./.test(x.dataset.se));
    R.give = async (k, value) => { const el = R.scores()[k]; el.value = String(value); el.emit('change'); await R.settle(); };
    R.tick = async (label, on) => { const at = [...R.said().matchAll(/data-se-slider="([^"]*)"[^>]*><span>([^<]*)</g)].find(m => m[2] === label)[1], el = host.querySelectorAll('[data-se-slider]').find(x => x.dataset.seSlider === at); el.checked = on; el.emit('change'); await R.settle(); };
    R.saves = () => R.log.filter(x => x.method === 'PUT' && /^(simulations|plan)\//.test(x.key)).length;
    return R;
  };
  W.editor = async id => { const R = await W.hub(); await R.edit(id); return R; };
  return W;
}

async function changeEverySetting(W, id) {
  const R = await W.dashboard(id), drawn = [...new Set(R.controls().map(m => m[2]))];
  const pick = { 'global.housing.type': 'br2', 'global.housing.roommates': 3, 'global.strategy.cashMode': 'fixed', 'global.strategy.retire': 'max', 'global.strategy.surplus': 'cash', 'global.strategy.pauseNegative': 'on' };
  const set = { 'global.horizon': 2030, 'global.fire.multiple': 28, 'global.housing.growth': 6, 'global.strategy.cashMonths': 8, 'global.strategy.cashFixed': 42000, 'global.strategy.retirePct': 17, 'global.investReturn': 7.5, 'global.cashApy': 1.5, 'global.iraAnnual': 5900 };
  assert.deepStrictEqual(drawn.slice().sort(), Object.keys(pick).concat(Object.keys(set)).sort(), 'the test changes every shared setting the dashboard draws');
  for (const [p, v] of Object.entries(pick)) await R.pick(p, v);
  for (const [p, v] of Object.entries(set)) await R.set(p, v);
  await W.change(id, Object.fromEntries(leaves({ global: NOT_DRAWN }).concat([['global.inflateCosts', true], ['global.taxTiming', 'month'], ['global.horizonMax', 2045]])));
  const plan = await W.doc(`plan/${id}`);
  await W.put(`plan/${id}`, Object.assign(plan, { plan: Object.assign({}, plan.plan, { events: OWN_ITEMS }) }));
}

const TOOLS = ['budget', 'forecast', 'upcoming', 'overview', 'cash_flow', 'alerts'];
const REFUSED = /This simulation changed somewhere else since you opened it\. Reload the page/;
async function everythingSaid(W, id) {
  const out = { simulation: await W.ask('simulation', { id }), list: await W.ask('simulation') };
  for (const t of TOOLS) out[t] = await W.ask(t);
  return out;
}

module.exports = { at, D, SIM, DAY, IN_PLAN, DECIDING, SETTINGS, REBASED, OWN_ITEMS, leaves, moved, world, changeEverySetting, REFUSED, everythingSaid };
