const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { run } = require('./helpers/hub.js');
const root = path.join(__dirname, '..');
const API = require(path.join(root, 'api', 'handlers.js'));
const Demo = require(path.join(root, 'api', 'demo.js'));
const Fidelity = require(path.join(root, 'core', 'fidelity.js'));

const DAY = '2026-11-19', NOW = Date.parse(`${DAY}T17:00:00Z`), OFFER = Demo.SIM_ID, FLOW = Demo.FLOW_ID;
const EARLIER = '2026-11-18T09:12:00.000Z', SAVED = 'All changes saved';

async function open(opts) {
  const B = Demo.build(DAY), docs = Object.assign({}, B.docs), held = [], puts = [], asking = new Map();
  if (opts.docs) opts.docs(docs);
  let store = null, ready;
  const started = new Promise(r => { ready = r; });
  const answer = async (key, method, o, resp) => {
    await started;
    const r = key === 'hub' ? await API.hub(store) : await API.data(store, { method, key, body: o.body, ifMatch: (o.headers || {})['if-match'] || (o.headers || {})['If-Match'] || null });
    if (method !== 'GET') puts.push({ key, status: r.status });
    return r.raw !== undefined ? resp(r.status, r.raw, 'application/json') : r.text !== undefined ? resp(r.status, r.text, r.type || 'text/plain') : resp(r.status, r.json, 'application/json');
  };
  const R = await run(root, Object.assign({ seed: { docs, series: B.series }, now: NOW, quiet: true, fetch: async (url, o, resp) => {
    const key = url === '/api/hub' ? 'hub' : (url.match(/^\/api\/data\/(.+)$/) || [])[1], method = o.method || 'GET';
    if (!key) return undefined;
    const name = `${method} ${key}`, gate = held.find(g => g.name === name && !g.open);
    asking.set(name, (asking.get(name) || 0) + 1);
    try {
      if (gate && gate.fail) return await gate.fail(resp);
      const got = await answer(key, method, o, resp);
      if (gate) { gate.asked = true; await gate.opened; }
      return got;
    } finally { asking.set(name, asking.get(name) - 1); }
  } }, opts.run));
  store = R.store;
  ready();
  const status = R.dom.getSel('#save-status'), untrue = [];
  let shown = status.textContent;
  const busy = () => [...asking].filter(([name, n]) => n && /^GET hub$|^PUT (plan|plans|budgets\/periods)/.test(name)).map(([name]) => name);
  Object.defineProperty(status, 'textContent', { configurable: true, get: () => shown, set(v) { shown = v; if (v === SAVED && busy().length) untrue.push(busy()); } });
  const sockets = [];
  R.ctx.WebSocket = class { constructor() { sockets.push(this); } };
  return Object.assign(R, {
    puts, untrue, said: () => shown, html: sel => String(R.dom.getSel(sel).innerHTML),
    hold(name) { const g = { name, open: false, asked: false }; g.opened = new Promise(r => { g.release = async () => { g.open = true; r(); await R.settle(); }; }); held.push(g); return g; },
    failNext(name, fail) { const g = { name, open: false, fail: resp => { g.open = true; return fail(resp); } }; held.push(g); return g; },
    async until(ok) { for (let i = 0; i < 400 && !ok(); i++) await new Promise(r => setTimeout(r, 2)); assert.ok(ok(), `never happened: ${ok}`); },
    live: keys => sockets[sockets.length - 1].onmessage({ data: JSON.stringify({ t: 'data', keys }) }),
    stored: async key => { const d = await store.getDoc(key); return d && JSON.parse(d.text); },
    async savedElsewhere(key, change) { const doc = await this.stored(key); change(doc.plan); doc.savedAt = '2026-11-19T11:00:00.000Z'; await store.putDoc(key, JSON.stringify(doc), {}); },
  });
}
const errors = R => R.log.filter(l => l.consoleError).map(l => l.consoleError);
const down = resp => resp(500, 'Pepper hit an error: D1_ERROR', 'text/plain');

async function dashboard(docs) {
  const R = await open({ docs, run: { page: 'app/decision.html', pathname: `/d/${OFFER}/` } });
  await R.settle();
  R.change = async value => { R.dom.fire('change', { type: 'number', value: String(value), dataset: { path: 'options.northwind.equity.priceGrowth', kind: 'num' }, closest: () => null }); };
  R.addItem = () => R.dom.fire('click', { closest: sel => (sel === '[data-act]' ? { dataset: { act: 'add-event' } } : null) });
  R.act = (act, idx) => R.dom.fire('click', { closest: sel => (sel === '[data-act]' ? { dataset: { act, idx } } : null) });
  R.shared = async () => (await R.stored('plans/events')).plan.events.map(e => (e.label === 'New item' ? Object.assign({}, e, { id: 'new' }) : e));
  R.items = () => (R.html('#panel-inputs').match(/>New item<\/textarea>/g) || []).length;
  R.storedItems = async () => (await R.stored('plans/events')).plan.events.filter(e => e.label === 'New item').length;
  R.growth = async () => ((((await R.stored(`plan/${OFFER}`)).plan.options || {}).northwind || {}).equity || {}).priceGrowth;
  return R;
}
for (const [when, first] of [['before', true], ['after', false]]) {
  test(`an item added while a live reload is under way stays when the reload lands ${when} its saves`, async () => {
    const R = await dashboard(), gate = R.hold('GET hub');
    R.live(['budgets/daily']);
    await R.until(() => gate.asked);
    assert.notStrictEqual(R.said(), SAVED, 'it’s still loading');
    R.addItem();
    if (!first) { await R.settle(); assert.notStrictEqual(R.said(), SAVED, 'saved, but still loading'); }
    await gate.release();
    assert.deepStrictEqual([R.items(), await R.storedItems()], [1, 1]);
    assert.deepStrictEqual([R.said(), R.untrue, R.puts.filter(p => p.status !== 200), errors(R)], [SAVED, [], [], []]);
    await R.change(9);
    await R.settle();
    assert.deepStrictEqual([await R.growth(), R.items(), await R.storedItems()], [9, 1, 1]);
  });
}

const EVENT_EDITS = {
  'adding an event': R => R.act('add-event'),
  'editing an event': R => R.dom.fire('change', { type: 'number', value: '-321', dataset: { path: 'events.0.amount', kind: 'num' }, closest: () => null }),
  'deleting an event': R => R.act('del-event', 0),
};
for (const [what, edit] of Object.entries(EVENT_EDITS)) {
  test(`Reset to defaults leaves Pepper’s own events alone, before and after ${what}`, async () => {
    const plain = await dashboard(), had = await plain.shared();
    await edit(plain); await plain.settle();
    const want = await plain.shared();
    assert.ok(had.length > 3 && want.length >= had.length - 1, 'the demo has events to lose');
    assert.notDeepStrictEqual(want, had);

    const after = await dashboard();
    after.act('reset-yes'); await after.settle();
    assert.deepStrictEqual(await after.shared(), had, 'Reset alone');
    await edit(after); await after.settle();
    assert.deepStrictEqual([await after.shared(), after.said()], [want, SAVED], 'then the edit');

    const waiting = await dashboard();
    await edit(waiting); waiting.act('reset-yes'); await waiting.settle();
    assert.deepStrictEqual([await waiting.shared(), waiting.said()], [want, SAVED], 'Reset while the edit waits to be saved');

    const sending = await dashboard(), gate = sending.hold('PUT plans/events');
    await edit(sending);
    await sending.until(() => gate.asked);
    sending.act('reset-yes');
    await gate.release();
    assert.deepStrictEqual([await sending.shared(), sending.said()], [want, SAVED], 'Reset while the edit is being saved');
    await edit(sending); await sending.settle();
    assert.strictEqual((await sending.shared()).length, 2 * want.length - had.length, 'and one more edit after that');
    for (const R of [plain, after, waiting, sending]) assert.deepStrictEqual([R.puts.filter(p => p.status !== 200), errors(R)], [[], []]);
  });
}

test('after Reset to defaults a simulation shows what a fresh load of it shows, Settings included', async () => {
  const docs = d => { const A = d['profile/assumptions']; d['profile/assumptions'] = Object.assign({}, A, { investReturn: A.investReturn + 3, inflation: A.inflation + 1 }); };
  const parts = R => ['#hero', '#panel-overview', '#panel-ledger', '#panel-inputs', '#levers'].map(R.html), fresh = parts(await dashboard(docs)), R = await dashboard(docs);
  await R.change(14); await R.settle();
  assert.notDeepStrictEqual(parts(R), fresh);
  R.act('reset-yes'); await R.settle();
  assert.deepStrictEqual(parts(R), fresh);
});

test('what changed elsewhere while a change here was unsaved shows once it’s saved', async () => {
  const R = await dashboard();
  R.addItem();
  await R.savedElsewhere('budgets/periods', plan => { plan.periods = plan.periods.slice(0, 1); });
  const before = R.html('#hero');
  R.live(['budgets/periods', 'budgets/daily']);
  const read = R.hold('GET hub');
  await R.until(() => read.asked);
  await read.release();
  assert.notStrictEqual(R.html('#hero'), before);
  assert.deepStrictEqual([R.items(), R.said()], [1, SAVED]);
});

test('a big expense changed elsewhere first: this edit’s conflict stops the plan save and stays on screen', async () => {
  const R = await dashboard();
  await R.savedElsewhere('plans/events', plan => { plan.events[0].amount = -1130; });
  const theirs = await R.stored('plans/events'), was = await R.stored(`plan/${OFFER}`);
  R.addItem();
  await R.settle();
  assert.match(R.said(), /^Changed elsewhere/);
  assert.strictEqual(R.dom.getSel('#save-status').dataset.s, 'conflict');
  await R.change(9);
  await R.settle();
  assert.match(R.said(), /^Changed elsewhere/, 'and a later change doesn’t cover it');
  assert.deepStrictEqual(await R.stored('plans/events'), theirs);
  assert.deepStrictEqual(await R.stored(`plan/${OFFER}`), was, 'the plan wasn’t saved without the item');
  assert.strictEqual(R.items(), 1, 'the item is still on the page');
});

test('the plan save waits for a slow big-expense save, and a second item made meanwhile isn’t a conflict', async () => {
  const R = await dashboard(), gate = R.hold('PUT plans/events');
  R.addItem();
  await R.until(() => gate.asked);
  R.addItem();
  await R.settle();
  assert.strictEqual(R.said(), 'Saving…');
  assert.deepStrictEqual(R.puts.map(p => p.key), ['plans/events'], 'nothing else goes until it’s answered');
  await gate.release();
  await R.settle();
  assert.deepStrictEqual([R.items(), await R.storedItems(), R.said(), R.untrue, R.puts.filter(p => p.status !== 200)], [2, 2, SAVED, [], []]);
});

test('an item that couldn’t be saved is never “All changes saved”, and goes with the next change', async () => {
  const R = await dashboard();
  R.failNext('PUT plans/events', down);
  R.addItem();
  await R.settle();
  assert.strictEqual(await R.storedItems(), 0);
  assert.match(R.said(), /^Couldn’t save/);
  await R.change(9);
  await R.settle();
  assert.deepStrictEqual([await R.storedItems(), await R.growth(), R.said()], [1, 9, SAVED]);
});

test('a change made while the last one is still being sent isn’t “All changes saved” until it’s written too', async () => {
  const R = await dashboard(), gate = R.hold(`PUT plan/${OFFER}`), second = R.hold(`PUT plan/${OFFER}`);
  await R.change(9);
  await R.until(() => gate.asked);
  await R.change(11);
  gate.open = true;
  await gate.release();
  await R.until(() => second.asked);
  assert.strictEqual(R.said(), 'Saving…');
  await second.release();
  assert.deepStrictEqual([await R.growth(), R.said(), R.untrue], [11, SAVED, []]);
});

test('a dashboard whose live reload fails says it isn’t up to date, and keeps its numbers', async () => {
  const R = await dashboard(), before = R.html('#hero');
  R.failNext('GET hub', down);
  R.live(['budgets/daily']);
  await R.settle();
  assert.strictEqual(R.said(), 'Couldn’t load the latest');
  assert.strictEqual(R.html('#hero'), before);
  R.live(['budgets/daily']);
  await R.settle();
  assert.strictEqual(R.said(), SAVED);
});

async function hub(hash, docs) {
  const R = await open({ docs });
  R.ctx.location.hash = hash;
  let ctx = null;
  for (const page of Object.values(R.ctx.Pages)) { const draw = page.render; if (draw) page.render = (el, c) => { ctx = c; return draw(el, c); }; }
  await R.boot();
  R.page = () => ctx;
  R.puts.length = 0;
  return R;
}
const cushionOf = async R => ((await R.stored(`plan/${FLOW}`)).plan.settings || {}).cushion;
const period = R => R.ctx.BudgetPage.current(R.H.S.periods.plan.periods, DAY);
const EDITS = {
  'a cash-flow simulation': { hash: `#sim/${FLOW}`, key: `plan/${FLOW}`, change: (R, v) => R.ctx.FlowPage.change('settings.cushion', v), stored: cushionOf, shown: R => R.page().flowCtx(FLOW).plan.settings.cushion },
  'the budget': { hash: '#budget', key: 'budgets/periods', change: (R, v) => R.ctx.BudgetPage.edit(R.page().budgetCtx(), E => E.field(period(R), 'cashGoal', v)),
    stored: async R => (await R.stored('budgets/periods')).plan.periods.find(p => p.id === period(R).id).cashGoal, shown: R => period(R).cashGoal },
};
for (const [what, E] of Object.entries(EDITS)) {
  for (const [when, first] of [['before', true], ['after', false]]) {
    test(`a change to ${what} made while a live reload is under way is saved and stays on the page when the reload lands ${when} its save`, async () => {
      const R = await hub(E.hash), gate = R.hold('GET hub');
      R.live(['budgets/daily']);
      await R.until(() => gate.asked);
      assert.strictEqual(R.said(), 'Loading…');
      E.change(R, 950);
      assert.strictEqual(R.said(), 'Saving…');
      if (!first) { await R.settle(); assert.strictEqual(await E.stored(R), 950); assert.strictEqual(R.said(), 'Loading…', 'saved, but still loading'); }
      await gate.release();
      assert.deepStrictEqual([await E.stored(R), E.shown(R), R.said()], [950, 950, SAVED]);
      E.change(R, 610);
      await R.settle();
      assert.deepStrictEqual([await E.stored(R), E.shown(R), R.said()], [610, 610, SAVED], 'and the next change isn’t a conflict');
      assert.deepStrictEqual([R.untrue, R.puts.filter(p => p.status !== 200), errors(R)], [[], [], []]);
    });
  }

  test(`the hub isn’t “All changes saved” while a second change to ${what} waits, or once one couldn’t be saved`, async () => {
    const R = await hub(E.hash), gate = R.hold(`PUT ${E.key}`);
    E.change(R, 950);
    await R.until(() => gate.asked);
    const second = R.hold(`PUT ${E.key}`), says = [], wait = R.ctx.setTimeout, SAVE_WAITS = [600, 700];
    R.ctx.setTimeout = (f, ms) => (SAVE_WAITS.includes(ms) ? says.push(f) : wait(f, ms));
    E.change(R, 610);
    await gate.release();
    assert.strictEqual(await E.stored(R), 950);
    assert.strictEqual(R.said(), 'Saving…', 'the first is written, the second isn’t');
    says.pop()();
    await R.until(() => second.asked);
    await second.release();
    assert.deepStrictEqual([await E.stored(R), R.said(), R.untrue], [610, SAVED, []]);
    R.failNext(`PUT ${E.key}`, down);
    E.change(R, 480);
    says.pop()();
    await R.settle();
    assert.match(R.said(), /^Couldn’t save/);
    await R.page().put('profile/assumptions', await R.stored('profile/assumptions'));
    R.page().setStatus('saved');
    assert.match(R.said(), /^Couldn’t save/, 'another save doesn’t cover it');
    E.change(R, 390);
    says.pop()();
    await R.settle();
    assert.deepStrictEqual([await E.stored(R), R.said()], [390, SAVED]);
  });
}

const csv = name => fs.readFileSync(path.join(root, 'tests', 'fixtures', 'fidelity', name), 'utf8');
for (const [how, tell] of [['and the page has it', true], ['and the page hasn’t heard', false]]) {
  test(`a Fidelity import keeps one saved from another device while its preview was open, ${how}`, async () => {
    let ledger;
    const onto = (plan, name) => Fidelity.merge(plan, [Fidelity.parse(csv(name))], ledger, `${DAY}T12:00:00Z`).plan;
    const R = await hub('#investments', docs => { ledger = docs['profile/accounts'].accounts; docs['profile/fidelity'] = { savedAt: EARLIER, plan: onto(null, 'q1.csv') }; });
    const button = { dataset: {}, addEventListener(t, f) { this.click = f; } }, actions = { innerHTML: '', querySelectorAll: sel => (sel === '[data-iv-import]' ? [button] : []) };
    R.ctx.Pages.investments.render(R.dom.getSel('#view'), Object.create(R.page(), { actions: { value: actions } }));
    button.click();
    const input = R.dom.getSel('#iv-file');
    input.files = [{ name: 'positions.csv', text: async () => csv('positions.csv') }];
    input.emit('change');
    await R.settle();
    await R.savedElsewhere('profile/fidelity', plan => Object.assign(plan, onto(plan, 'april.csv')));
    const theirs = await R.stored('profile/fidelity');
    if (tell) { R.live(['profile/fidelity']); await R.settle(); assert.strictEqual(R.H.S.fidelityDoc.savedAt, theirs.savedAt); }
    const save = R.dom.getSel('[data-iv-save]');
    save.emit('click', { currentTarget: save });
    await R.settle();
    const now = (await R.stored('profile/fidelity')).plan;
    assert.deepStrictEqual(now.files.map(f => f.kind), ['activity', 'activity', 'positions'], 'both imports are there');
    assert.deepStrictEqual([now.activity.rows.length, now.activity.through], [theirs.plan.activity.rows.length, theirs.plan.activity.through]);
    assert.ok(now.positions.rows.length);
    assert.strictEqual(R.said(), SAVED);
  });
}

test('a simulation’s dashboard keeps hidden events through edits, re-adding the option, Reset, and a failed save retry', async () => {
  const removedOnly = { id: 'fieldstone-move', label: 'Fieldstone move', date: '2027-07', amount: -1400, applies: { [OFFER]: ['fieldstone'] } };
  const bothOpts = { id: 'shared-gear', label: 'Shared gear', date: '2027-08', amount: -600, applies: { [OFFER]: ['northwind', 'fieldstone'] } };
  const otherBranch = { id: 'other-branch', label: 'Other path fee', date: '2027-09', amount: -350, applies: { [FLOW]: ['sell'] } };
  const withHidden = removeFieldstone => docs => {
    docs['plans/events'].plan.events.push(JSON.parse(JSON.stringify(removedOnly)), JSON.parse(JSON.stringify(bothOpts)), JSON.parse(JSON.stringify(otherBranch)));
    docs.decisions = docs.decisions.map(d => (d.id === FLOW ? Object.assign({}, d, { status: 'decided', decided: 'wait' }) : d));
    if (removeFieldstone) {
      delete docs[`decision/${OFFER}`].plan.options.fieldstone;
      docs.decisions = docs.decisions.map(d => (d.id === OFFER ? Object.assign({}, d, { options: d.options.filter(o => o.key !== 'fieldstone') }) : d));
    }
  };
  const R = await dashboard(withHidden(true));
  assert.ok(!R.html('#panel-inputs').includes('Fieldstone move'), 'removed option’s event is hidden');
  assert.ok(!R.html('#panel-inputs').includes('Other path fee'), 'unchosen branch’s event is hidden');
  assert.ok(R.html('#panel-inputs').includes('Shared gear'), 'event still matching a kept option is shown');

  R.addItem();
  await R.settle();
  R.dom.fire('change', { type: 'number', value: '-410', dataset: { path: 'events.0.amount', kind: 'num' }, closest: () => null });
  await R.settle();
  let saved = (await R.stored('plans/events')).plan.events;
  assert.deepStrictEqual(saved.find(e => e.id === removedOnly.id), removedOnly, 'two edits in a row keep the removed option’s event');
  assert.deepStrictEqual(saved.find(e => e.id === otherBranch.id), otherBranch, 'and the other simulation’s hidden event');
  assert.deepStrictEqual(saved.find(e => e.id === bothOpts.id).applies, bothOpts.applies, 'and the removed option stays on an untouched event');
  assert.strictEqual(R.said(), SAVED);

  R.act('reset-yes');
  await R.settle();
  saved = (await R.stored('plans/events')).plan.events;
  assert.deepStrictEqual(saved.find(e => e.id === removedOnly.id), removedOnly, 'Reset leaves hidden events alone');
  assert.deepStrictEqual(saved.find(e => e.id === otherBranch.id), otherBranch);

  R.failNext('PUT plans/events', down);
  R.addItem();
  await R.settle();
  assert.match(R.said(), /^Couldn’t save/);
  await R.change(8);
  await R.settle();
  saved = (await R.stored('plans/events')).plan.events;
  assert.deepStrictEqual(saved.find(e => e.id === removedOnly.id), removedOnly, 'failed save + retry keeps hidden events');
  assert.deepStrictEqual(saved.find(e => e.id === otherBranch.id), otherBranch);
  assert.strictEqual(saved.filter(e => e.label === 'New item').length, 2, 'and the retried addition landed');
  assert.strictEqual(R.said(), SAVED);

  const restored = await dashboard(docs => {
    withHidden(false)(docs);
    docs['plans/events'].plan.events = saved;
  });
  assert.ok(restored.html('#panel-inputs').includes('Fieldstone move'), 'adding the option back brings its event back on screen');
  assert.deepStrictEqual([errors(R), errors(restored)], [[], []]);
});
