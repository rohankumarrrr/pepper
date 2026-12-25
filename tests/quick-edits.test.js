const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { run } = require('./helpers/hub.js');
const root = path.join(__dirname, '..');
const API = require(path.join(root, 'api', 'handlers.js'));
const Demo = require(path.join(root, 'api', 'demo.js'));

const DAY = '2026-11-19', NOW = Date.parse(`${DAY}T17:00:00Z`), FLOW = Demo.FLOW_ID;

async function open(opts) {
  const B = Demo.build(DAY), docs = JSON.parse(JSON.stringify(B.docs)), held = [], puts = [];
  docs['plans/events'].plan.events.push({ id: 'kayak', label: 'Kayak', date: '2027-08-18', amount: -420, applies: 'all' });
  for (const key of ['budgets/periods', 'plans/events', `plan/${FLOW}`, 'expenses/montreal']) docs[key].savedAt = '2026-11-18T09:12:00.000Z';
  let store = null, ready;
  const started = new Promise(r => { ready = r; });
  const R = await run(root, Object.assign({ seed: { docs, series: B.series }, now: NOW, quiet: true, fetch: async (url, o, resp) => {
    const key = (url.match(/^\/api\/data\/(.+)$/) || [])[1], method = o.method || 'GET', name = `${method} ${key}`;
    if (!key) return undefined;
    await started;
    const gate = held.find(g => g.name === name && !g.asked);
    const r = await API.data(store, { method, key, body: o.body, ifMatch: (o.headers || {})['if-match'] || null });
    if (method !== 'GET') puts.push({ key, status: r.status });
    if (gate) { gate.asked = true; await gate.opened; }
    return r.raw !== undefined ? resp(r.status, r.raw, 'application/json') : r.text !== undefined ? resp(r.status, r.text, r.type || 'text/plain') : resp(r.status, r.json, 'application/json');
  } }, opts || {}));
  store = R.store;
  ready();
  return Object.assign(R, {
    puts, said: () => R.dom.getSel('#save-status').textContent, html: sel => String(R.dom.getSel(sel).innerHTML),
    hold(name) { const g = { name, asked: false }; g.opened = new Promise(r => { g.release = async () => { r(); await R.settle(); }; }); held.push(g); return g; },
    async until(ok) { for (let i = 0; i < 400 && !ok(); i++) await new Promise(r => setTimeout(r, 2)); assert.ok(ok(), `never happened: ${ok}`); },
    stored: async key => JSON.parse((await store.getDoc(key)).text),
    async savedElsewhere(key, change) { const doc = await this.stored(key); change(doc.plan); doc.savedAt = '2026-11-19T11:00:00.000Z'; await store.putDoc(key, JSON.stringify(doc), {}); },
  });
}
async function hub(hash) {
  const R = await open();
  let ctx = null;
  for (const page of Object.values(R.ctx.Pages)) { const draw = page.render; if (draw) page.render = (el, c) => { ctx = c; return draw(el, c); }; }
  R.ctx.location.hash = hash;
  await R.boot();
  R.setNow(NOW + 60000);
  R.page = () => ctx;
  R.go = async to => { R.ctx.location.hash = to; R.H.route(); await R.settle(); };
  R.periodPanel = async () => {
    const button = { dataset: { b: 'period' }, addEventListener(t, f) { this.click = f; } }, actions = { innerHTML: '', querySelectorAll: sel => (sel === '[data-b]' ? [button] : []) };
    R.ctx.Pages.budget.render(R.dom.getSel('#view'), Object.create(R.page(), { actions: { value: actions } }));
    button.click();
    return R.html('#hub-insp-body');
  };
  R.puts.length = 0;
  return R;
}
const errors = R => R.log.filter(l => l.consoleError).map(l => l.consoleError);

const PLANNED = {
  'its name': { edit: (E, p) => E.field(p, 'label', 'Settling in'), of: p => p.label, value: 'Settling in' },
  'its end': { edit: (E, p) => E.field(p, 'end', '2027-08-25'), of: p => p.end, value: '2027-08-25' },
  'its cash goal': { edit: (E, p) => E.field(p, 'cashGoal', 6200), of: p => p.cashGoal, value: 6200 },
  'what was spent before it on a big expense in it': { edit: (E, p) => E.row(p, { id: 'kayak', event: true }, 'spentBefore', 35, -1), of: p => ((p.eventNotes || {}).kayak || {}).spentBefore, value: 35 },
};
for (const [what, { edit, of, value }] of Object.entries(PLANNED)) {
  test(`changing a planned period saves it as your own: ${what}`, async () => {
    const R = await hub('#budget'), p = R.H.S.periods.plan.periods.find(x => x.virtual && x.start <= '2027-08-18' && x.end >= '2027-08-18');
    await R.go(`#budget/${p.id}`);
    R.ctx.BudgetPage.edit(R.page().budgetCtx(), E => edit(E, p));
    await R.settle();
    const kept = (await R.stored('budgets/periods')).plan.periods.find(x => x.id === p.id);
    assert.ok(kept, 'it’s stored');
    const shown = R.H.S.periods.plan.periods.find(x => x.id === p.id);
    assert.deepStrictEqual([of(kept), of(shown), !!shown.virtual, R.said()], [value, value, false, 'All changes saved']);
    assert.deepStrictEqual(errors(R), []);
  });
}

test('Delete is offered on a period you saved, and not on a planned one, which the plan would put back', async () => {
  const R = await hub('#budget'), P = R.H.S.periods.plan.periods, shown = {};
  for (const [kind, p] of [['saved', R.ctx.BudgetPage.current(P, DAY)], ['planned', P.find(x => x.virtual)]]) {
    await R.go(`#budget/${p.id}`);
    shown[kind] = await R.periodPanel();
  }
  assert.ok(Object.values(shown).every(html => html.includes('data-k="cashGoal"')), 'both open to edit');
  assert.deepStrictEqual([/Delete this period/.test(shown.saved), /Delete this period/.test(shown.planned)], [true, false]);
});

const SAVERS = {
  'a big expense on the Budget page': { hash: '#budget', key: 'plans/events', change: (R, v) => R.ctx.BudgetPage.edit(R.page().budgetCtx(), E => E.row({}, { id: 'kayak', event: true }, 'amount', v, -1)), stored: async R => -(await R.stored('plans/events')).plan.events.find(e => e.id === 'kayak').amount },
  'the budget': { hash: '#budget', key: 'budgets/periods', change: (R, v) => R.ctx.BudgetPage.edit(R.page().budgetCtx(), E => E.field(R.ctx.BudgetPage.current(R.H.S.periods.plan.periods, DAY), 'cashGoal', v)),
    stored: async R => { const id = R.ctx.BudgetPage.current(R.H.S.periods.plan.periods, DAY).id; return (await R.stored('budgets/periods')).plan.periods.find(p => p.id === id).cashGoal; } },
  'a cash-flow simulation': { hash: `#sim/${FLOW}`, key: `plan/${FLOW}`, change: (R, v) => R.ctx.FlowPage.change('settings.cushion', v), stored: async R => ((await R.stored(`plan/${FLOW}`)).plan.settings || {}).cushion },
  'a plan': { hash: '#plans/montreal', key: 'expenses/montreal', change: (R, v) => R.dom.getSel('#view').onchange({ target: { dataset: { plD: 'cap' }, value: String(v), closest: () => ({}) } }), stored: async R => (await R.stored('expenses/montreal')).plan.cap },
};
for (const [what, W] of Object.entries(SAVERS)) {
  test(`a second change to ${what} while the first is still being sent isn’t a conflict, and is saved`, async () => {
    const R = await hub(W.hash), gate = R.hold(`PUT ${W.key}`);
    W.change(R, 950);
    await R.until(() => gate.asked);
    R.setNow(NOW + 61000);
    W.change(R, 610);
    await new Promise(r => setTimeout(r, 60));
    assert.deepStrictEqual(R.puts.filter(p => p.key === W.key).map(p => p.status), [200], 'the second waits for the first');
    await gate.release();
    assert.deepStrictEqual([R.puts.filter(p => p.key === W.key).map(p => p.status), await W.stored(R), R.said()], [[200, 200], 610, 'All changes saved']);
    assert.deepStrictEqual(errors(R), []);
  });
}

async function twoEdits() {
  const R = await hub('#plans/montreal'), gate = R.hold('PUT expenses/montreal'), W = SAVERS['a plan'];
  W.change(R, 950);
  await R.until(() => gate.asked);
  const waiting = [], real = R.ctx.setTimeout;
  R.setNow(NOW + 61000);
  R.ctx.setTimeout = (f, ms) => { if (ms > 100) { waiting.push(f); return 0; } return real(f, ms); };
  W.change(R, 610);
  await gate.release();
  return Object.assign(R, { cap: () => W.stored(R), async fire() { while (waiting.length) { waiting.shift()(); await R.settle(); } } });
}
test('an edit made to a plan while its last save was being sent survives opening another part before it’s saved', async () => {
  const R = await twoEdits(), part = (await R.stored('expenses/montreal')).plan.items[0].id;
  await R.go(`#plans/montreal/${part}`);
  await R.fire();
  assert.deepStrictEqual([await R.cap(), R.said()], [610, 'All changes saved']);
  assert.deepStrictEqual(errors(R), []);
});
test('an edit made to a plan while its last save was being sent is kept beside a change made elsewhere', async () => {
  const R = await twoEdits();
  await R.savedElsewhere('expenses/montreal', plan => { plan.name = 'Montréal weekend'; });
  await R.fire();
  assert.deepStrictEqual([await R.cap(), (await R.stored('expenses/montreal')).plan.name, R.said()], [610, 'Montréal weekend', 'Saved, with a change made elsewhere']);
});
