const test = require('node:test');
const assert = require('node:assert');
const { at, D, SIM, DAY, IN_PLAN, DECIDING, SETTINGS, REBASED, OWN_ITEMS, leaves, moved, world, changeEverySetting, everythingSaid } = require('./helpers/simulation-edits.js');

for (const [where, id] of [['one you’re still deciding', DECIDING], ['the one your plan follows', IN_PLAN]]) {
  test(`Edit simulation, then Save with nothing touched, keeps every setting and every one-time item: ${where}`, async () => {
    const W = await world(), terms = (await W.doc(`decision/${id}`)).plan.global;
    await changeEverySetting(W, id);
    const R = await W.editor(id), before = await W.model(id), now = Object.fromEntries(leaves(before.global));
    const untouched = leaves(D.normalize({ global: terms }).global).filter(([p, v]) => JSON.stringify(v) === JSON.stringify(now[p])).map(([p]) => p);
    assert.deepStrictEqual(untouched.sort(), Object.keys(REBASED).filter(k => k !== 'q4Events').concat('q4Monthly', 'birthYear').sort(), 'every other setting holds a value of its own');
    const page = (await W.dashboard(id)).shown(), said = await everythingSaid(W, id);

    await R.press('save');
    assert.strictEqual(R.ctx.location.hash, `#sim/${id}`, 'it saved');

    const after = await W.model(id);
    assert.deepStrictEqual(moved(before.global, after.global), ['asOf', 'brokerage', 'cash', 'k401', 'roth'], 'an edit re-bases these and nothing else');
    assert.deepStrictEqual((await W.doc(`decision/${id}`)).plan.global.q4Events, []);
    assert.deepStrictEqual(OWN_ITEMS.map(x => after.events.filter(e => e.id === x.id)), OWN_ITEMS.map(x => [x]), 'each item is there once, as it was');
    for (const part of ['events', 'options', 'scorecard']) assert.deepStrictEqual(after[part], before[part], part);
    assert.deepStrictEqual((await W.dashboard(id)).shown(), page, 'the dashboard shows the same');
    assert.deepStrictEqual(await everythingSaid(W, id), said, 'and the connector says the same');
  });
}

const OFFICE = 'options.northwind.office.days', PROMOTION = 'options.northwind.pay.levels.1.after', RAISES = 'options.fieldstone.pay.raise';
const standard = (options, path) => { const { on, ...s } = SIM.sliderCatalog(options).find(x => x.path === path); return s; };
async function ownWording(W, id, more) {
  const doc = await W.doc(`decision/${id}`), O = doc.plan.options;
  doc.crumb = 'Northwind vs. Fieldstone';
  doc.levers = [standard(O, RAISES), { path: 'global.growth', type: 'seg', label: 'Growth', opts: [['assumed', 'On'], ['none', 'Off']] }, Object.assign(standard(O, PROMOTION), { opts: [[1.5, 'Early'], [2.5, 'As their recruiter wrote']], hint: 'What their recruiter wrote.' }), standard(O, OFFICE)];
  delete doc.sources;
  await W.put(`decision/${id}`, doc);
  await W.change(id, null, Object.assign({ controls: [{ path: OFFICE, hint: 'Most teams do three.' }] }, more), 'edit_simulation_wording');
  return W.doc(`decision/${id}`);
}
const leaveOutRebased = doc => { const { savedAt, ...rest } = JSON.parse(JSON.stringify(doc)); for (const k of Object.keys(REBASED).concat('birthYear')) delete rest.plan.global[k]; return rest; };

for (const [where, id] of [['one you’re still deciding', DECIDING], ['the one your plan follows', IN_PLAN]]) {
  test(`an untouched edit leaves the whole simulation as it was, its wording and sliders in their order included: ${where}`, async () => {
    const W = await world(), before = await ownWording(W, id, { crumb: 'Where to begin', controls: [{ path: OFFICE, label: 'Days at a desk', hint: 'Most teams do three.' }] });
    await (await W.editor(id)).press('save');
    const after = await W.doc(`decision/${id}`);
    assert.notStrictEqual(after.savedAt, before.savedAt, 'it saved');
    assert.deepStrictEqual(leaveOutRebased(after), leaveOutRebased(before));
  });
}

const NO_NAME = { weight: 2, scores: { northwind: 3, fieldstone: 4 } }, NO_SCORE = { name: 'Commute', weight: 4, scores: { northwind: 5 }, note: 'From the visit' };
async function byHand(W, id) {
  const doc = await W.doc(`decision/${id}`), P = doc.plan, { city } = P.options.fieldstone.expenses;
  Object.assign(P.global, { asOf: '2025-10-05', inflateCosts: true });
  P.options.fieldstone.expenses.city = { 2028: city, 2029: city };
  P.options.northwind.equity.refreshVestPcts = null;
  P.scorecard = { note: 'Filled in after lunch', factors: [NO_SCORE, NO_NAME, { name: 'Team', weight: '3', scores: { northwind: '4', fieldstone: '2' } }] };
  doc.levers = [{ path: RAISES, type: 'range', min: 0, max: 20, step: 1, format: 'pctYr', label: 'How quickly pay grows', hint: 'They wrote up to 12%.' }];
  for (const [o, k] of [[doc, 'kind'], [doc, 'summary'], [P, 'version'], [P, 'events']]) delete o[k];
  await W.put(`decision/${id}`, doc);
  await W.put(`plan/${id}`, { savedAt: '2026-11-18T08:00:00.000Z', plan: { options: { fieldstone: { pay: { raise: 11 } } } } });
  P.options.fieldstone.pay.raise = 11;
  return doc;
}

for (const [where, id] of [['one you’re still deciding', DECIDING], ['the one your plan follows', IN_PLAN]]) {
  test(`an untouched edit in a later year writes back what the form didn’t change exactly as it was, and moves no answer: ${where}`, async () => {
    const W = await world(), before = await byHand(W, id), R = await W.editor(id), said = await everythingSaid(W, id), costs = async () => { const M = await W.model(id); return Object.keys(M.options).map(k => [k, D.costsYear(M, k), D.costsFor(M, k, 'city', 2030).prof]); }, spent = await costs();
    assert.deepStrictEqual(spent.map(x => x[1]), [2026, 2028]);
    await R.press('save');
    const after = await W.doc(`decision/${id}`);
    assert.strictEqual(after.plan.global.asOf, DAY, 'it saved');
    assert.deepStrictEqual(await costs(), spent, 'living costs are still in the dollars they were entered in');
    assert.deepStrictEqual(await everythingSaid(W, id), said);
    before.plan.options.northwind.costsYear = 2026;
    assert.deepStrictEqual(leaveOutRebased(after), leaveOutRebased(before));
    await (await W.editor(id)).press('save');
    assert.deepStrictEqual(leaveOutRebased(await W.doc(`decision/${id}`)), leaveOutRebased(before), 'and again');
  });
}

test('a slider you widened on a standard path keeps its range, its words and the value inside it', async () => {
  const W = await world(), before = await byHand(W, DECIDING);
  await (await W.editor(DECIDING)).press('save');
  const after = await W.doc(`decision/${DECIDING}`);
  assert.deepStrictEqual([after.levers, after.plan.options.fieldstone.pay.raise], [before.levers, 11]);
});

test('a change to one factor leaves the others as they were, and only what you add is filled in', async () => {
  const W = await world(), { plan: { scorecard } } = await byHand(W, DECIDING), R = await W.editor(DECIDING);
  assert.match(R.said(), /data-se="factors\.0\.scores\.fieldstone"[^>]*><option value="" selected disabled>—</, 'a score never given isn’t shown as one');
  await R.type('factors.1.weight', 5);
  await R.press('add-factor');
  await R.press('add-factor');
  await R.type('factors.4.name', 'Growth');
  await R.press('add');
  await R.press('preset');
  await R.press('save');
  assert.strictEqual(R.ctx.location.hash, `#sim/${DECIDING}`, 'it saved');
  const P = (await W.doc(`decision/${DECIDING}`)).plan, added = Object.keys(P.options)[2], [commute, unnamed, team] = scorecard.factors, withNew = (f, more) => Object.assign({}, f, more, { scores: Object.assign({}, f.scores, { [added]: 3 }) });
  assert.deepStrictEqual(P.scorecard, { note: scorecard.note, factors: [withNew(commute), withNew(unnamed, { weight: 5 }), withNew(team), withNew({ name: 'Growth', weight: 3, scores: { northwind: 3, fieldstone: 3 } })] });
  assert.strictEqual(P.options[added].costsYear, undefined, 'a new option’s costs are in the dollars of the year it’s added');
});

test('a new name in the form reaches the standard wording, and your own stays', async () => {
  const W = await world();
  await ownWording(W, DECIDING);
  const rename = async name => { const R = await W.editor(DECIDING); await R.type('options.0.option.name', name); return R; }, now = async () => { const d = await W.doc(`decision/${DECIDING}`); return [d.crumb, d.levers.map(l => [l.label, l.hint])]; };
  await (await rename('Quarry')).press('save');
  const raises = ['Fieldstone: raises', 'Each year on the anniversary of reaching a level.'], growth = ['Growth', undefined], promotion = ['Quarry: promotion to Data Engineer II', 'What their recruiter wrote.'], office = ['Quarry: office days per week', 'Most teams do three.'];
  assert.deepStrictEqual(await now(), ['Quarry vs. Fieldstone', [raises, growth, promotion, office]]);
  assert.deepStrictEqual((await W.doc(`decision/${DECIDING}`)).levers[2].opts, [[1.5, 'Early'], [2.5, 'As their recruiter wrote']]);
  await W.change(DECIDING, null, { crumb: 'Where to begin', controls: [{ path: OFFICE, label: 'Days in' }] }, 'edit_simulation_wording');
  const R = await rename('Ridge');
  await R.tick('Fieldstone: raises', false);
  await R.tick('Quarry: stock price change', true);
  await R.press('save');
  assert.deepStrictEqual((await now())[0], 'Where to begin');
  assert.deepStrictEqual((await now())[1].map(x => x[0]), ['Growth', 'Ridge: promotion to Data Engineer II', 'Days in', 'Ridge: stock price change'], 'one switched off goes, and a new one comes last');
});

test('a setting that follows Settings still does after an edit, and one of its own still doesn’t', async () => {
  const W = await world(), follows = async () => { const G = (await W.model(DECIDING)).global; return Object.fromEntries(Object.entries(D.ASSUMPTION_KEYS).map(([k, a]) => [a, G[k]])); };
  await (await W.dashboard(DECIDING)).set('global.investReturn', 7.5);
  assert.deepStrictEqual(await follows(), Object.assign({}, SETTINGS, { investReturn: 7.5 }));
  await (await W.editor(DECIDING)).press('save');
  assert.deepStrictEqual(await follows(), Object.assign({}, SETTINGS, { investReturn: 7.5 }));
  const later = { investReturn: 4.25, cashApy: 1.75, divYield: 1.2, inflation: 2.25, retireTaxRate: 16, iraAnnual: 6300 };
  await W.put('profile/assumptions', Object.assign(await W.doc('profile/assumptions'), later));
  assert.deepStrictEqual(await follows(), Object.assign({}, later, { investReturn: 7.5 }));
});

test('what you change in the form wins, and an item for an option you remove goes with it', async () => {
  const W = await world();
  await W.put(`plan/${DECIDING}`, { savedAt: '2026-11-18T08:00:00.000Z', plan: { global: { horizon: 2030, fire: { multiple: 28 } }, events: OWN_ITEMS } });
  const terms = await W.doc(`decision/${DECIDING}`);
  terms.plan.global.birthYear = 1998;
  await W.put(`decision/${DECIDING}`, terms);
  const R = await W.editor(DECIDING);
  await R.type('horizon', 2034);
  await R.type('options.0.option.k401Annual', 8400);
  await R.press('remove', 1);
  await R.press('save');
  const M = await W.model(DECIDING);
  assert.deepStrictEqual([M.global.horizon, M.global.fire.multiple, Object.keys(M.options), M.options.northwind.k401Annual], [2034, 28, ['northwind'], 8400]);
  assert.deepStrictEqual(M.events.filter(e => e.local).map(e => e.id), ['own-kayak']);
  assert.strictEqual(M.global.birthYear, (await W.doc('profile/me')).birthYear, 'the birth year comes from the profile');
});

test('an edit adds no shared setting the simulation didn’t have, but gives a move to New York its rents', async () => {
  const W = await world(), terms = await W.doc(`decision/${DECIDING}`);
  delete terms.plan.global.housing;
  for (const O of Object.values(terms.plan.options)) O.moveOn = null;
  await W.put(`decision/${DECIDING}`, terms);
  await W.change(IN_PLAN, { 'global.inflateCosts': true, 'global.horizonMax': 2045 });
  await (await W.editor(DECIDING)).press('save');
  const G = (await W.model(DECIDING)).global;
  assert.deepStrictEqual([G.housing, G.inflateCosts, G.horizonMax], [null, undefined, undefined]);
  const R = await W.editor(DECIDING);
  await R.choose('options.0.option.moveOn', 'nyc');
  await R.press('save');
  assert.deepStrictEqual((await W.model(DECIDING)).global.housing, (await W.model(IN_PLAN)).global.housing);
});

test('after an edit, the last item of your own you remove on the dashboard stays removed', async () => {
  const W = await world();
  await W.put(`plan/${DECIDING}`, { savedAt: '2026-11-18T08:00:00.000Z', plan: { events: [OWN_ITEMS[0]] } });
  await (await W.editor(DECIDING)).press('save');
  const mine = async () => (await W.model(DECIDING)).events.filter(e => e.local).map(e => e.label), page = await W.dashboard(DECIDING);
  await page.set('global.horizon', 2031);
  assert.deepStrictEqual(await mine(), ['Kayak'], 'a later change on the dashboard doesn’t count it again');
  await page.press('del-event', 0);
  assert.deepStrictEqual(await mine(), []);
});

test('saving defaults again with nothing new is refused, and moves no version', async () => {
  const W = await world(), stored = async () => [await W.doc(`decision/${DECIDING}`), await W.doc(`plan/${DECIDING}`)];
  await W.change(DECIDING, { 'global.investReturn': 7.5, 'global.fire.multiple': 28 }, { saveAsDefaults: true });
  const before = await stored();
  assert.match((await W.ask('edit_simulation', { id: DECIDING, saveAsDefaults: true })).error || 'it went through', /Nothing to change/);
  assert.deepStrictEqual(await stored(), before);
  await W.change(DECIDING, { 'global.fire.multiple': 31 });
  await W.change(DECIDING, undefined, { saveAsDefaults: true });
  assert.strictEqual((await W.doc(`decision/${DECIDING}`)).plan.global.fire.multiple, 31);
});

for (const [where, id] of [['one you’re deciding', DECIDING], ['the one your plan follows', IN_PLAN]]) {
  test(`the connector’s edit_simulation keeps every setting and item, as a change and as new defaults: ${where}`, async () => {
    const W = await world();
    await changeEverySetting(W, id);
    const terms = await W.doc(`decision/${id}`), before = await W.model(id);
    await W.change(id, { 'global.housing.growth': 8 });
    const changed = await W.model(id), said = await everythingSaid(W, id);
    assert.deepStrictEqual(moved(before.global, changed.global), ['housing.growth']);
    assert.deepStrictEqual(await W.doc(`decision/${id}`), terms, 'a change is saved over the terms, never through them');
    await W.change(id, {}, { saveAsDefaults: true });
    { const M = await W.model(id); for (const part of ['global', 'events', 'options', 'scorecard']) assert.deepStrictEqual(M[part], changed[part], part); }
    assert.deepStrictEqual(await everythingSaid(W, id), said);
    assert.strictEqual((await W.doc(`decision/${id}`)).plan.global.housing.growth, 8);
    await W.change(id, { 'global.investReturn': 8.5 }, { saveAsDefaults: true });
    assert.deepStrictEqual(moved(changed.global, (await W.model(id)).global), ['investReturn'], 'a return given with the new defaults is the one it uses');
  });
}
