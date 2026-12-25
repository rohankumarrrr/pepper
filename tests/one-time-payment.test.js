const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const T = require(path.join(root, 'core', 'tax.js'));
const D = require(path.join(root, 'core', 'decision.js'));
const Demo = require(path.join(root, 'api', 'demo.js'));
const MCP = require(path.join(root, 'api', 'mcp.js'));
const { run } = require('./helpers/hub.js');
const { answers: answersOf } = require('./helpers/answers.js');
const template = JSON.parse(fs.readFileSync(path.join(root, 'api', 'decision-template.json'), 'utf8'));

const DAY = '2026-12-10', TWIN = 'still-deciding', LABEL = 'Welcome payment', LANDS = 4000, PCT = 20, WAGES = LANDS / (1 - PCT / 100);
const near = (a, b, why, by = 0.01) => assert.ok(Math.abs(a - b) <= by, `${why}: ${a} and ${b}`);
const lands = (date, more) => Object.assign({ label: LABEL, kind: 'oneTime', amount: LANDS, date, withheldPct: PCT }, more);
const clone = x => JSON.parse(JSON.stringify(typeof x === 'string' ? JSON.parse(x) : x));

const B = Demo.build(DAY);
function demo(perks, id = TWIN, key = 'northwind') {
  const docs = Object.assign({}, B.docs), offers = clone(docs[`decision/${Demo.SIM_ID}`]);
  docs[`decision/${TWIN}`] = Object.assign(clone(offers), { title: 'Still deciding' });
  docs[`plan/${TWIN}`] = { savedAt: null, plan: {} };
  docs.decisions = clone(docs.decisions).concat({ id: TWIN, title: 'Still deciding', kind: 'Job offer', status: 'deciding', opened: DAY, options: Object.entries(offers.plan.options).map(([k, o]) => ({ key: k, name: o.name })) });
  const doc = clone(docs[`decision/${id}`]);
  doc.plan.options[key].perks = doc.plan.options[key].perks.concat(perks);
  docs[`decision/${id}`] = doc;
  const state = () => MCP.stateOf(Object.fromEntries(Object.entries(docs).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)])), B.series, DAY);
  return { docs, series: B.series, state };
}
const simOf = (P, key = 'northwind', id = TWIN) => P.S.models[id].sims[key];
const year = (sim, y) => sim.annual.find(a => a.year === y);
const called = list => list.filter(x => x.label === LABEL);

test('a payment before the start is in the cash the option starts with, on its day, and in no other option’s', async () => {
  const [none, P] = [await demo([]).state(), await demo([lands('2027-03-10')]).state()], H = P.S.models[TWIN].handoff.northwind, H0 = none.S.models[TWIN].handoff.northwind;
  const cash = (h, day) => h.forecast.days.find(x => x.date === day).cash;
  assert.strictEqual(cash(H, '2027-03-09'), cash(H0, '2027-03-09'));
  near(cash(H, '2027-03-10') - cash(H0, '2027-03-10'), LANDS, 'what lands, that day, with a day’s interest', 1);
  near(H.at.cash - H0.at.cash, LANDS, 'and it’s still there at the start, with a few months’ interest', 80);
  assert.ok(H.at.cash - H0.at.cash >= LANDS);
  assert.deepStrictEqual(called(year(simOf(P), 2027).events), [{ label: LABEL, amount: LANDS }], 'the year counts it once');
  assert.deepStrictEqual(simOf(P, 'fieldstone').annual, simOf(none, 'fieldstone').annual);
});

test('its wages are in that year’s tax, with what was withheld counted as paid, whichever way tax is spread', async () => {
  for (const [taxTiming, date] of [['even', '2027-03-10'], ['month', '2027-03-10'], ['even', '2027-09-20'], ['month', '2027-09-20']]) {
    const why = `${taxTiming}, ${date}`, plan = (await demo([]).state()).S.models[TWIN].shared, paid = D.clone(plan);
    plan.global.taxTiming = paid.global.taxTiming = taxTiming;
    delete plan.handoff; delete paid.handoff;
    paid.options.northwind.perks.push(lands(date));
    const a0 = year(D.simulate(plan, 'northwind'), 2027), S = D.simulate(paid, 'northwind'), a = year(S, 2027);
    near(a.tax.wages - a0.tax.wages, WAGES, `${why}: grossed-up wages`);
    near(a.tax.agi - a0.tax.agi, WAGES, `${why}: income for the Roth limit`);
    const due = a.tax.total - a0.tax.total - (WAGES - LANDS);
    assert.ok(due > 100, `${why}: ${PCT}% withheld doesn’t cover it`);
    near(S.rows.filter(r => r.year === 2027).reduce((x, r) => x + r.tax, 0), a.tax.total - (WAGES - LANDS), `${why}: paychecks cover what the withholding didn’t`);
    near(a.takeHome - a0.takeHome, -due, `${why}: take-home pays the rest`);
    near(a.endNW - a0.endNW, LANDS - due, `${why}: what you keep, with the year’s interest`, 80);
    near(a.gross, a0.gross, `${why}: it isn’t pay`);
    assert.deepStrictEqual(called(a.events), [{ label: LABEL, amount: LANDS }], why);
  }
});

test('a payment that takes a year’s income past the Roth limit changes how that year’s IRA money goes in', () => {
  const plan = D.normalize(D.clone(template.plan)), before = year(D.simulate(plan, 'bigtech'), 2027), [lo] = T.iraRoute(2027, 0, 1, plan.global.bracketIndex).phaseout;
  assert.ok(before.tax.agi < lo && before.iraRoute.kind === 'direct');
  plan.options.bigtech.perks.push(lands('2027-02-10', { amount: (lo - before.tax.agi + 5000) * (1 - PCT / 100) }));
  const after = year(D.simulate(plan, 'bigtech'), 2027);
  near(after.iraRoute.magi, lo + 5000, 'income with the payment');
  assert.strictEqual(after.iraRoute.kind, 'split');
});

test('a perk with no day still comes with the first paycheck, untaxed', () => {
  const plan = D.normalize(D.clone(template.plan)), without = D.clone(plan);
  without.options.bigtech.perks = without.options.bigtech.perks.filter(p => p.kind !== 'oneTime');
  const [S, S0] = [plan, without].map(p => D.simulate(p, 'bigtech')), moved = S.rows.filter((r, i) => r.perkOneTime !== S0.rows[i].perkOneTime);
  assert.deepStrictEqual(moved.map(r => [r.label, r.perkOneTime]), [['Mar 2027', 500]]);
  assert.deepStrictEqual(S.rows.map(r => r.tax), S0.rows.map(r => r.tax));
});

test('while you’re deciding, a payment moves nothing but its own simulation', async () => {
  for (const date of ['2026-12-18', '2027-03-10', '2027-09-20']) {
    const answers = async perks => answersOf(await demo(perks).state());
    const [none, paid] = [await answers([]), await answers([lands(date)])], own = `simulation/${TWIN}`;
    for (const k of ['budget', 'forecast', 'upcoming', 'calendar', 'alerts', 'cash_flow', `simulation/${Demo.SIM_ID}`]) assert.ok(none[k] && !none[k].error, k);
    assert.notDeepStrictEqual(paid[own], none[own], `${date}: its own simulation counts it`);
    delete paid[own]; delete none[own];
    assert.deepStrictEqual(paid, none, date);
  }
});

test('once its option is the plan’s, the budget, forecast and calendar count it once, as the simulation does', async () => {
  for (const date of ['2026-12-18', '2027-03-10', '2027-09-20']) {
    const P = await demo([lands(date)], Demo.SIM_ID).state(), period = P.periods().find(p => p.start <= date && p.end >= date), F = P.timeline().F;
    assert.deepStrictEqual(called(P.analyzePeriod(period).incoming).map(x => [x.date, x.amount]), [[date, LANDS]], `${date}: the budget`);
    assert.deepStrictEqual(called(F.items).map(x => [x.date, x.amount]), date < F.until ? [[date, LANDS]] : [], `${date}: the forecast to the start`);
    assert.strictEqual(MCP.calendarOf(P).items.filter(x => x.title.includes(LABEL)).length, 1, `${date}: the calendar`);
    const twin = await demo([lands(date)]).state();
    assert.deepStrictEqual(simOf(P, 'northwind', Demo.SIM_ID).annual.map(a => a.endNW), simOf(twin).annual.map(a => a.endNW), `${date}: its simulation is the one you were deciding on`);
    assert.deepStrictEqual(simOf(P).rows, simOf(await demo([]).state()).rows, `${date}: and another simulation’s offer doesn’t get it`);
  }
});

test('the dashboard, its Model inputs and the connector say the same about it', async () => {
  const W = demo([lands('2027-03-10', { clawback: { months: 18, prorated: true }, note: 'Your guess until the letter says a day.' })]), P = await W.state();
  const page = await run(root, { seed: { docs: W.docs, series: W.series }, now: Date.parse(`${DAY}T17:00:00Z`), quiet: true, page: 'app/decision.html', pathname: `/d/${TWIN}/` });
  await page.settle();
  const html = id => String(page.dom.getSel(id).innerHTML), usd = page.ctx.Kit.usd, a = year(simOf(P), 2027), kept = WAGES - LANDS;
  assert.match(html('#panel-inputs'), /What lands on Mar 10, 2027\. Taxed as \$5,000 of wages, with \$1,000 withheld\. Repayable, prorated, if you leave within 18 months\./);
  assert.match(html('#panel-inputs'), /Welcome payment: paid on.*value="2027-03-10".*Your guess until the letter says a day\./);
  assert.match(html('#panel-inputs'), /Welcome payment: withheld for tax \(%\).*value="20"/);
  assert.ok(html('#panel-ledger').includes(`<span class="big">${usd(a.tax.total)}</span>`) && html('#panel-ledger').includes(`${usd(kept)} of it withheld from ${LABEL}`), 'the year’s tax, and what was withheld from it');
  assert.match(html('#panel-ledger'), /Welcome payment: \+\$4,000/);
  const [north, field] = MCP.TOOLS.find(t => t.name === 'simulation').view(P, { id: TWIN }).options;
  assert.deepStrictEqual(north.oneTimePayments, [{ label: LABEL, date: '2027-03-10', amount: LANDS, taxedAsWages: WAGES, withheld: kept }]);
  assert.deepStrictEqual(field.oneTimePayments, []);
  assert.match(html('#panel-inputs'), /Learning budget \(one-time\).*?Paid with the first paycheck\./, 'a perk with no day says what it did');
});

test('a simulation says what a dated payment is missing', () => {
  const errs = perk => { const plan = D.normalize(D.clone(template.plan)); plan.options.bigtech.perks = [Object.assign({ label: LABEL, kind: 'oneTime', amount: LANDS }, perk)]; return D.validate(plan).join(' '); };
  assert.strictEqual(errs({}), '');
  assert.strictEqual(errs({ date: '2027-03-10', withheldPct: PCT }), '');
  assert.strictEqual(errs({ date: '2027-03-10', withheldPct: null }), '');
  assert.match(errs({ withheldPct: PCT }), /options\.bigtech\.perks\.0\.date is missing: withheldPct needs the day/);
  assert.match(errs({ date: '2027-03' }), /perks\.0\.date must be the day/);
  assert.match(errs({ date: '2027-02-30' }), /perks\.0\.date must be the day/);
  for (const withheldPct of [100, -1, 'some']) assert.match(errs({ date: '2027-03-10', withheldPct }), /perks\.0\.withheldPct must be/);
  assert.match(errs({ date: '2027-03-10', amount: -5 }), /perks\.0\.amount must be/);
  assert.match(errs({ date: '2027-03-10', clawback: { prorated: true } }), /perks\.0\.clawback\.months/);
});
