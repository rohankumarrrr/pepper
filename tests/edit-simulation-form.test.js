const test = require('node:test');
const assert = require('node:assert');
const { at, IN_PLAN, DECIDING, world, REFUSED } = require('./helpers/simulation-edits.js');
const API = require(at('api', 'handlers.js'));

const RETURN = 'global.investReturn', LEVER = 'options.northwind.equity.priceGrowth';
const changeBoth = async W => { const page = await W.dashboard(DECIDING); await page.set(RETURN, 7.5); await page.set(LEVER, 9); };
const bothNow = async W => { const M = await W.model(DECIDING); return [M.global.investReturn, M.options.northwind.equity.priceGrowth]; };

test('an edit never saves over what you changed on the dashboard after it opened', async () => {
  const W = await world(), stored = async () => [await W.doc(`decision/${DECIDING}`), await W.doc(`plan/${DECIDING}`)];
  const R = await W.editor(DECIDING);
  await changeBoth(W);
  const held = await stored();
  await R.press('save');
  assert.deepStrictEqual(await bothNow(W), [7.5, 9], 'those changes are still there');
  assert.match(R.said(), REFUSED);
  assert.deepStrictEqual(await stored(), held, 'nothing was saved');
});

test('Edit simulation, pressed right after a change on the dashboard, starts from that change', async () => {
  const W = await world(), page = await W.dashboard(DECIDING), change = (p, v) => page.dom.fire('change', { type: 'number', value: String(v), dataset: { path: p, kind: 'num' }, closest: () => null });
  change(LEVER, 9);
  page.dom.fire('click', { closest: sel => (sel === '[data-act]' ? { dataset: { act: 'add-event' } } : null) });
  assert.strictEqual(await page.pressEdit(), true, 'the editor opens');
  assert.strictEqual((await W.model(DECIDING)).options.northwind.equity.priceGrowth, 9, 'the change was saved first');
  const R = await W.editor(DECIDING);
  assert.match(R.said(), /data-se="options\.0\.option\.equity\.priceGrowth"[^>]* value="9"/);
  await R.press('save');
  const M = await W.model(DECIDING);
  assert.deepStrictEqual([M.options.northwind.equity.priceGrowth, (await W.doc('plans/events')).plan.events.filter(e => e.label === 'New item').length], [9, 1]);
});

for (const [what, status, said] of [['can’t be saved', 500, /^Couldn’t save/], ['was refused', 409, /^Changed elsewhere/]]) {
  test(`when a change made just before Edit simulation ${what}, the dashboard says so and stays, and a second press goes`, async () => {
    let refuse = true;
    const W = await world(), page = await W.dashboard(DECIDING, { fetch: (u, o, resp) => (refuse && o.method === 'PUT' && u === `/api/data/plan/${DECIDING}` ? resp(status, 'no', 'text/plain') : undefined) });
    page.dom.fire('change', { type: 'number', value: '9', dataset: { path: LEVER, kind: 'num' }, closest: () => null });
    assert.strictEqual(await page.pressEdit(), false);
    assert.match(page.dom.getSel('#save-status').textContent, said);
    refuse = false;
    assert.strictEqual(await page.pressEdit(), true);
    assert.strictEqual((await W.model(DECIDING)).options.northwind.equity.priceGrowth, status === 500 ? 9 : 0);
  });
}

for (const [how, leave] of [
  ['Cancel', R => R.cancel(DECIDING)],
  ['another page', R => R.go('#home')],
]) {
  test(`opened again after ${how}, an edit starts from what is stored now`, async () => {
    const W = await world(), R = await W.editor(DECIDING);
    await leave(R);
    await changeBoth(W);
    await R.edit(DECIDING);
    await R.press('save');
    assert.deepStrictEqual(await bothNow(W), [7.5, 9]);
    assert.strictEqual(R.ctx.location.hash, `#sim/${DECIDING}`, 'it saved');
  });
}

test('what you typed is still there after a look at another page, until you cancel', async () => {
  const W = await world(), R = await W.editor(DECIDING), horizon = () => R.said().match(/id="se-horizon"[^>]* value="(\d+)"/)[1], stored = horizon();
  await R.type('horizon', 2039);
  await R.go('#home');
  await R.edit(DECIDING);
  assert.strictEqual(horizon(), '2039');
  await R.cancel(DECIDING);
  await R.edit(DECIDING);
  assert.strictEqual(horizon(), stored);
});

test('a read of the saved plan that fails, or lands late, is never followed by a save', async () => {
  const W = await world();
  let answer = resp => resp(500, 'D1_ERROR', 'text/plain');
  const R = await W.hub({ fetch: (u, o, resp) => (u === `/api/data/plan/${DECIDING}` && answer ? answer(resp) : undefined) }), stored = async () => [await W.doc(`decision/${DECIDING}`), await W.doc(`plan/${DECIDING}`)], first = await stored();
  const savesNothing = async when => { if (R.button('save')) await R.press('save'); assert.strictEqual(R.saves(), 0, when); assert.deepStrictEqual(await stored(), first, when); };
  await R.go(`#simulations/${DECIDING}/edit`);
  await savesNothing('the read failed');
  assert.match(R.said(), /Couldn’t open this simulation/);
  let land;
  answer = resp => new Promise(r => { land = () => r(resp(200, JSON.stringify(first[1]), 'application/json')); });
  await R.go('#home');
  await R.go(`#simulations/${DECIDING}/edit`);
  await savesNothing('the read is still out');
  answer = null;
  await R.go('#home');
  land(); await R.settle();
  await savesNothing('it landed after leaving');
  answer = resp => new Promise(r => { land = () => r(resp(200, JSON.stringify(first[1]), 'application/json')); });
  await R.go(`#simulations/${DECIDING}/edit`);
  answer = null;
  await R.go('#home');
  await changeBoth(W);
  await R.edit(DECIDING);
  land(); await R.settle();
  await R.press('save');
  assert.deepStrictEqual(await bothNow(W), [7.5, 9], 'a late answer never replaces the newer one');
  assert.strictEqual(R.ctx.location.hash, `#sim/${DECIDING}`, 'it saved');
});

test('a save refused after you cancelled leaves the page you went to alone', async () => {
  const W = await world(), R = await W.editor(DECIDING), save = R.button('save');
  await changeBoth(W);
  save.emit('click');
  await R.cancel(DECIDING);
  await R.go('#home');
  assert.deepStrictEqual([await bothNow(W), R.button('save')], [[7.5, 9], undefined]);
  await R.edit(DECIDING);
  assert.doesNotMatch(R.said(), REFUSED);
});

test('a dashboard save that lands while an edit is saving is kept, and the edit is refused whole', async () => {
  const W = await world(), R = await W.editor(DECIDING), terms = await W.doc(`decision/${DECIDING}`), save = W.store.saveDocsTogether.bind(W.store);
  const theirs = { savedAt: '2026-11-19T18:00:00.000Z', plan: { global: { investReturn: 7.5 } } };
  W.store.saveDocsTogether = async rows => { await W.put(`plan/${DECIDING}`, theirs); return save(rows); };
  await R.type('horizon', 2034);
  await R.press('save');
  assert.match(R.said(), REFUSED);
  assert.deepStrictEqual([await W.doc(`decision/${DECIDING}`), await W.doc(`plan/${DECIDING}`)], [terms, theirs]);
});

test('a save has to name the terms and the saved plan it read', async () => {
  const W = await world(), stored = async () => [await W.doc(`decision/${DECIDING}`), await W.doc(`plan/${DECIDING}`)];
  await W.put(`decision/${DECIDING}`, Object.assign(await W.doc(`decision/${DECIDING}`), { savedAt: '2026-11-18T07:00:00.000Z' }));
  const [doc, plan] = await stored(), send = named => API.simulations(W.store, { method: 'PUT', id: DECIDING, body: JSON.stringify(Object.assign({ doc }, named)) });
  for (const named of [{}, { savedAt: doc.savedAt }, { planSavedAt: plan.savedAt }, { savedAt: doc.savedAt, planSavedAt: '2026-11-01T00:00:00.000Z' }]) assert.strictEqual((await send(named)).status, 409, JSON.stringify(named));
  assert.deepStrictEqual(await stored(), [doc, plan]);
  assert.strictEqual((await send({ savedAt: doc.savedAt, planSavedAt: plan.savedAt })).status, 200);
});

async function newSimulation(W, title) {
  await W.put('decision-template', require(at('api', 'decision-template.json')));
  const R = await W.hub();
  await R.go('#simulations/new');
  await R.type('title', title);
  await R.start(0, 'bigtech');
  await R.press('add');
  await R.start(1, 'startup');
  return R;
}
const savedAs = async (W, R) => { assert.match(R.ctx.location.hash, /^#sim\//, `it saved: ${(R.said().match(/<li>[^<]*<\/li>/g) || []).join(' ')}`); return W.doc(`decision/${R.ctx.location.hash.replace('#sim/', '')}`); };
const followed = async W => (await W.doc('decisions')).filter(d => d.base).map(d => [d.title, d.options.find(o => o.key === d.base).name]);

test('the option you pick under “Your plan follows” is the one your plan follows: a new option in a new simulation', async () => {
  const W = await world(), R = await newSimulation(W, 'A pair of offers'), untouched = R.box().filter(o => o.shown).map(o => o.name);
  await R.follow('Startup');
  await R.type('options.1.option.name', 'Small Startup');
  await R.press('add-factor');
  const picked = R.box().filter(o => o.shown).map(o => o.name);
  await R.press('save');
  await savedAs(W, R);
  assert.deepStrictEqual([await followed(W), picked, untouched], [[['A pair of offers', 'Small Startup']], ['Small Startup'], ['Not this simulation']]);
});

test('the option you pick under “Your plan follows” is the one your plan follows: a new option in an edit, and none once you remove it', async () => {
  const W = await world(), R = await W.editor(IN_PLAN), [[title]] = await followed(W);
  await R.press('add');
  await R.start(2, 'blank');
  await R.follow('Option 3');
  await R.type('options.2.option.name', 'One More');
  await R.press('save');
  await savedAs(W, R);
  assert.deepStrictEqual(await followed(W), [[title, 'One More']]);
  await R.edit(IN_PLAN);
  await R.press('add');
  await R.start(3, 'blank');
  await R.follow('Option 4');
  await R.press('remove', 3);
  assert.deepStrictEqual(R.box().filter(o => o.shown).map(o => o.name), ['Not this simulation']);
});

test('each new option keeps the scores you give it, and a box you leave alone saves the score it shows', async () => {
  const W = await world(), R = await newSimulation(W, 'Two scored offers');
  await R.press('add-factor');
  await R.type('factors.0.name', 'Team');
  await R.give(0, 5);
  await R.give(1, 2);
  await R.press('add-factor');
  await R.type('factors.1.name', 'Commute');
  await R.press('add');
  await R.start(2, 'blank', 'Startup');
  const shown = R.scores().map(x => +x.value);
  assert.deepStrictEqual(shown, [5, 2, 3, 3, 3, 3]);
  await R.press('save');
  const { plan } = await savedAs(W, R), keys = Object.keys(plan.options);
  assert.deepStrictEqual(keys.map(k => plan.options[k].name), ['Big tech', 'Startup', 'Startup']);
  assert.deepStrictEqual(plan.scorecard.factors.map(x => x.scores), [0, 3].map(at => Object.fromEntries(keys.map((k, i) => [k, shown[at + i]]))));
});

test('scores go with the option you remove, and one you add under the same name starts with its own', async () => {
  const W = await world(), R = await W.editor(DECIDING), stored = (await W.doc(`decision/${DECIDING}`)).plan.scorecard.factors;
  await R.press('add');
  await R.start(2, 'blank', 'Never mind');
  await R.give(2, 5);
  await R.press('remove', 2);
  await R.press('remove', 0);
  await R.press('add');
  await R.start(1, 'blank', 'Northwind');
  assert.deepStrictEqual(R.scores().map(x => +x.value), stored.flatMap(x => [x.scores.fieldstone, 3]));
  await R.press('save');
  const { plan } = await savedAs(W, R);
  assert.deepStrictEqual(plan.scorecard.factors, stored.map(x => Object.assign({}, x, { scores: { fieldstone: x.scores.fieldstone, northwind: 3 } })));
});

test('sliders you pick for a new option stay picked when you rename it, after a refused save too', async () => {
  const W = await world(), R = await newSimulation(W, '');
  await R.press('remove', 1);
  await R.tick('Big tech: raises', true);
  await R.tick('Big tech: office days per week', false);
  await R.type('options.0.option.name', 'Quarry');
  await R.press('save');
  assert.match(R.said(), /Give the simulation a title/);
  await R.type('title', 'Renamed twice');
  await R.type('options.0.option.name', 'Ridge');
  await R.press('save');
  const doc = await savedAs(W, R), [name] = Object.keys(doc.plan.options);
  assert.deepStrictEqual(doc.levers.map(l => l.label).sort(), ['Ridge: promotion to Engineer II', 'Ridge: raises', 'Ridge: stock price change']);
  assert.ok(doc.levers.every(l => l.path.startsWith(`options.${name}.`)));
});
