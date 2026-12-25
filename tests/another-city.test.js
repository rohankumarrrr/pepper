const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const T = require(path.join(root, 'core', 'tax.js'));
const D = require(path.join(root, 'core', 'decision.js'));
const SIM = require(path.join(root, 'core', 'simulation.js'));
const Demo = require(path.join(root, 'api', 'demo.js'));
const MCP = require(path.join(root, 'api', 'mcp.js'));
const template = JSON.parse(fs.readFileSync(path.join(root, 'api', 'decision-template.json'), 'utf8'));

const near = (a, b, why, by = 0.01) => assert.ok(Math.abs(a - b) <= by, `${why}: ${a} and ${b}`);
const living = { rent: 0, restaurants: 900, groceries: 300, nightlife: 300, wellness: 60, gas: 0, commute: 90, gym: 40, selfCare: 45, other: 80, clothes: 250, subscriptions: 60, software: 20 };
const harbor = (start, more) => Object.assign({
  name: 'Harbor', city: 'austin', start, signOn: 24000, pay: { raise: 3, levels: [{ name: 'One', base: 120000, refresh: 0 }, { name: 'Two', after: 2, base: 160000, grant: 60000, refresh: 40000 }] },
  equity: { kind: 'rsu', newHire: 80000, vestEveryMonths: 3, vestPcts: Array(16).fill(6.25), priceGrowth: 0, refresh: { month: 5, startYear: 2029 } },
  k401Annual: 9000, matchRate: 100, matchUpToPct: 3, afterTax: false, perks: [], office: null, moveOn: 'start',
  housing: { type: 'br3', roommates: 2, growth: 0, rentsYear: 2027, rents: { br3: 4500 }, utilities: { br3: 300 } }, moveIn: { furniture: 2000, depositAuto: true },
  expenses: { preStart: living, home: living, city: living },
}, more);
const withHarbor = (start, more) => { const plan = D.clone(template.plan); plan.options.harbor = harbor(start, more); return D.normalize(plan); };
const at = (S, label) => S.rows.find(r => r.label === label);

test('a job in Washington pays no state income tax: Paid Leave up to Social Security’s wage cap, and WA Cares on every dollar', () => {
  const wa = (year, wages, pretax = 0) => T.annualTax(year, wages, pretax, 0, 2.5, 0, 'WA'), ny = T.annualTax(2027, 150000, 0, 0, 2.5);
  const t = wa(2027, 150000);
  assert.deepStrictEqual([t.ny, t.nyc], [0, 0]);
  assert.deepStrictEqual([t.fed, t.ss, t.med], [ny.fed, ny.ss, ny.med], 'federal tax and FICA are the same anywhere');
  near(t.sdi, 150000 * (0.012 * 0.707 + 0.0058), '2027: 70.7% of Paid Leave’s 1.2%, and WA Cares’ 0.58%');
  near(wa(2026, 10000).sdi, 10000 * (0.0113 * 0.7143 + 0.0058), '2026: 71.43% of 1.13%');
  near(wa(2027, 300000).sdi - wa(2027, 200000).sdi, 100000 * 0.0058, 'past $192,300 only WA Cares keeps going');
  assert.strictEqual(wa(2027, 150000, 12000).sdi, t.sdi, 'a 401(k) contribution doesn’t lower either premium');
  const r = T.investRates(2027, 150000, 0, 0, 2.5, 0, 'WA'), here = T.investRates(2027, 150000, 0, 0, 2.5);
  near(r.ord, 0.24, 'interest is taxed federally alone', 1e-9);
  assert.ok(here.ord > r.ord + 0.05 && here.ltcg > r.ltcg, 'New York taxes it too');
});

test('an option in Seattle takes Seattle’s taxes and its own rent, and the options beside it don’t move by a cent', () => {
  const plan = withHarbor('2027-08-09', { city: 'seattle' }), alone = D.compare(D.normalize(template.plan)), c = D.compare(plan), S = c.sims.harbor;
  assert.deepStrictEqual(D.validate(plan), []);
  for (const k of alone.keys) assert.deepStrictEqual(c.sims[k].rows.map(r => [r.cash, r.nw, r.tax]), alone.sims[k].rows.map(r => [r.cash, r.nw, r.tax]), k);
  for (const a of S.annual) assert.deepStrictEqual([a.tax.ny, a.tax.nyc], [0, 0], String(a.year));
  assert.strictEqual(at(S, 'Aug 2027').moveIn, 2000 + 1500, 'furniture and one month’s rent, your third');
  assert.strictEqual(at(S, 'Jan 2028').rent, 1600, 'a third of $4,500 and $300 of utilities');
  assert.strictEqual(at(S, 'Jul 2027').inCity, false);
  assert.strictEqual(at(S, 'Aug 2027').inCity, true, 'and moves there the month the job starts');
  plan.options.harbor.start = '2027-04-05';
  assert.strictEqual(at(D.simulate(plan, 'harbor'), 'Apr 2027').inCity, true, 'an earlier start moves the move with it');
});

test('a job in Austin pays federal tax and FICA alone, on Austin’s rents', () => {
  const plan = withHarbor('2027-08-09', { housing: D.clone(D.CITIES.austin.housing) }), S = D.simulate(plan, 'harbor');
  assert.deepStrictEqual(D.validate(plan), []);
  for (const a of S.annual) assert.deepStrictEqual([a.tax.ny, a.tax.nyc, a.tax.sdi], [0, 0, 0], String(a.year));
  assert.strictEqual(T.workState('TX').taxes, 'federal and FICA');
  assert.ok(at(S, 'Jan 2028').rent > 1600, 'rent and utilities, a year on');
});

test('a simulation says what a job in another city is missing', () => {
  const errs = more => D.validate(withHarbor('2027-08-09', more)).join(' ');
  assert.match(errs({ housing: undefined }), /options\.harbor\.housing is missing: global\.housing holds New York rents/);
  assert.match(errs({ moveOn: null }), /taxed as living there from the first day/);
  assert.match(errs({ moveOn: '2027-11' }), /taxed as living there from the first day/);
  assert.match(errs({ city: 'denver' }), /city must be one of nyc, seattle, austin/);
  assert.match(errs({ signOnYear2: 'lots' }), /signOnYear2 must be a number/);
  assert.deepStrictEqual(D.validate(withHarbor('2027-08-09')), []);
});

test('a second-year sign-on is paid over months 13 to 24, and a match on a percent of pay follows the pay of a partial year', () => {
  const S = D.simulate(withHarbor('2027-08-09', { signOnYear2: 9600 }), 'harbor'), paid = S.rows.filter(r => r.signOn > 0).map(r => [r.label, r.signOn]);
  assert.deepStrictEqual(paid[0], ['Aug 2027', 24000]);
  assert.deepStrictEqual([paid.length, paid[1], paid[12]], [13, ['Aug 2028', 800], ['Jul 2029', 800]]);
  for (const y of [2027, 2028]) { const a = S.annual.find(x => x.year === y); near(a.match, 0.03 * a.salary, `${y}: 3% of pay`); }
  const low = D.simulate(withHarbor('2027-08-09', { k401Annual: 1000 }), 'harbor').annual.find(a => a.year === 2028);
  near(low.match, 1000, 'all of what goes in, when that’s less than 3%');
});

test('money one employer pays back reaches only that employer’s option', () => {
  const plan = withHarbor('2027-08-09'), course = from => [{ id: 'course', label: 'Course', date: '2027-05-03', amount: -700, applies: 'all', reimbursed: Object.assign({ amount: 400 }, from && { from }) }];
  const back = (events, key) => D.simulate(Object.assign({}, plan, { events }), key).rows.reduce((a, r) => a + (r.perkBack || 0), 0);
  assert.deepStrictEqual(['bigtech', 'harbor'].map(k => back(course('Big Tech'), k)), [400, 0]);
  assert.deepStrictEqual(['bigtech', 'harbor'].map(k => back(course('Harbor'), k)), [0, 400]);
  assert.deepStrictEqual(['bigtech', 'harbor'].map(k => back(course(), k)), [400, 400], 'with no employer named, whichever job you take');
});

test('paid once a month, the lowest cash counts the wait for the first payday', () => {
  const plan = withHarbor('2027-08-09');
  plan.options.harbor.pay.monthly = true;
  plan.events = [{ id: 'trip', label: 'Trip', payments: [{ date: '2027-08-12', amount: -700 }, { date: '2027-08-31', amount: -5000 }], date: '2027-08-12', amount: -5700, applies: 'all' }];
  Object.assign(plan.global, { cash: 9000, roth: 0, brokerage: 0, k401: 0, q4Monthly: 0, q4Events: [], cashApy: 0 });
  const S = D.simulate(plan, 'harbor'), jul = at(S, 'Jul 2027'), aug = at(S, 'Aug 2027');
  near(S.minCash, jul.cash - aug.living - aug.moveIn - 700, 'August’s costs, the move and the 12th’s payment, before anything is paid; the 31st is payday');
  assert.strictEqual(S.minCashWhen, 'Aug 2027, before payday');
  assert.ok(S.minCash < 0 && aug.cash > 0 && S.repaidI === aug.i, 'and the first paycheck and sign-on bring it back');
  plan.options.harbor.pay.monthly = false;
  assert.ok(D.simulate(plan, 'harbor').minCash > S.minCash, 'month-ends alone would hide it');
});

test('with growth off, every option keeps its letter’s pay: no promotion, raise or refresher, and the new-hire grant still vests', () => {
  const plan = withHarbor('2027-08-09');
  plan.global.growth = 'none';
  assert.deepStrictEqual(D.validate(plan), []);
  const c = D.compare(plan);
  for (const k of ['bigtech', 'harbor']) assert.deepStrictEqual([c.sims[k].levels.length, c.sims[k].grants.map(g => g.kind)], [1, ['newHire']], k);
  near(c.sims.harbor.annual.find(a => a.year === 2031).salary, 120000, '2031 is paid at the letter’s base', 1);
  assert.strictEqual(plan.options.harbor.pay.levels.length, 2, 'and the assumptions are kept for turning back on');
  plan.global.growth = 'some';
  assert.match(D.validate(plan).join(' '), /global\.growth/);
});

const DAY = '2026-12-10', ID = 'north-or-harbor';
function demoWith(day, option, edit) {
  const B = Demo.build(day), docs = Object.assign({}, B.docs), read = k => (typeof docs[k] === 'string' ? JSON.parse(docs[k]) : JSON.parse(JSON.stringify(docs[k])));
  const offers = read(`decision/${Demo.SIM_ID}`), decisions = read('decisions');
  const start = `${+offers.plan.options.northwind.start.slice(0, 4)}-${String(+offers.plan.options.northwind.start.slice(5, 7) + 4).padStart(2, '0')}-12`;
  offers.title = 'Northwind or Harbor'; offers.crumb = offers.summary = 'Two offers'; offers.levers = [];
  offers.plan.options = option === 'alone' ? { harbor: harbor(start) } : { northwind: offers.plan.options.northwind, harbor: harbor(start) };
  offers.plan.scorecard = { factors: [] };
  docs[`decision/${ID}`] = offers; docs[`plan/${ID}`] = { savedAt: null, plan: {} };
  docs.decisions = decisions.concat({ id: ID, title: offers.title, kind: 'Job offer', status: 'deciding', opened: day, summary: 'Two offers', options: Object.entries(offers.plan.options).map(([key, o]) => ({ key, name: o.name })) });
  if (edit) edit({ read, put: (k, v) => { docs[k] = v; } });
  const state = () => MCP.stateOf(Object.fromEntries(Object.entries(docs).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)])), B.series, day);
  return { docs, series: B.series, state, start };
}
const sellChosen = ({ read, put }) => {
  put('decisions', read('decisions').map(d => (d.id === Demo.FLOW_ID ? Object.assign(d, { status: 'decided', decided: 'sell', decidedOn: '2026-12-03' }) : d)));
  put(`plan/${Demo.FLOW_ID}`, { savedAt: '2026-12-03T12:00:00.000Z', plan: { paths: { sell: { bridge: { source: 'brokerage', sellOn: '2026-12-14', rest: 'loan' } } } } });
};
const payIn = F => F.items.filter(x => /^(pay|vest)-/.test(x.id || ''));

test('an offer that starts after the plan’s job never counts that job’s paychecks, unless you’re already working there', async () => {
  for (const edit of [null, sellChosen]) {
    const P = await demoWith(DAY, 'both', edit).state(), M = P.S.models[ID], plan = P.S.models[Demo.SIM_ID];
    assert.ok(P.periods().some(p => (p.incoming || []).some(x => /^pay-/.test(x.id))), 'the budget has periods with the plan’s pay in them');
    assert.deepStrictEqual(payIn(M.handoff.harbor.forecast), [], 'none of it reaches the later offer');
    assert.deepStrictEqual(M.sims.northwind.annual.map(a => a.endNW), plan.sims.northwind.annual.map(a => a.endNW), 'and the plan’s job is the same in both simulations');
  }
  const working = demoWith(DAY, 'both'), P = await working.state(), first = P.periods().find(p => (p.incoming || []).some(x => /^pay-/.test(x.id)));
  const ctx = P.forecastCtx(), F = require(path.join(root, 'core', 'forecast.js')), later = Object.assign({}, ctx, { today: first.incoming[0].window[0] });
  assert.ok(payIn(F.forDecision(later, ID, [{ key: 'harbor', start: `${+working.start.slice(0, 4) + 1}-02-08` }], { assumptions: {} }).harbor.forecast).length > 0, 'once you work there, its pay lasts until the new job starts');
});

test('an Austin offer’s dashboard names Austin and never New York or New Jersey, and shows the lowest cash the connector gives', async () => {
  const { run } = require('./helpers/hub.js'), W = demoWith(DAY, 'alone'), P = await W.state();
  const page = await run(root, { seed: { docs: W.docs, series: W.series }, now: Date.parse(`${DAY}T17:00:00Z`), quiet: true, page: 'app/decision.html', pathname: `/d/${ID}/` });
  await page.settle();
  const said = ['hero', 'cash-chips', 'offers', 'drv-info', 'drivers', 'nw-table', 'panel-ledger', 'rsu-harbor', 'panel-inputs', 'costs-host', 'levers'].map(id => String(page.dom.getSel('#' + id).innerHTML)).join(' ');
  assert.match(said, /Moves to Austin/);
  assert.match(said, /6 months of Austin costs/);
  assert.match(said, /Texas has no income tax/);
  assert.doesNotMatch(said.replace(/data-path="[^"]*"|id="[^"]*"|for="[^"]*"/g, ''), /NYC|New York|New Jersey/);
  const low = P.S.models[ID].sims.harbor, tool = MCP.TOOLS.find(t => t.name === 'simulation').view(P, { id: ID });
  assert.deepStrictEqual(tool.options[0].lowestCash, { amount: Math.round(low.minCash * 100) / 100, when: low.minCashWhen });
  assert.ok(said.includes(`${page.ctx.Kit.usd(low.minCash)}<small>${low.minCashWhen}</small>`), 'the page and the connector agree');
});

test('a New York job pays the city’s tax only from the move, and a year at home says what it leaves out', () => {
  const stay = D.clone(template.plan), now = D.clone(template.plan);
  stay.options.bigtech.moveOn = null; now.options.bigtech.moveOn = 'start';
  const taxes = plan => D.simulate(D.normalize(plan), 'bigtech').annual.map(a => a.tax), [home, part, city] = [stay, template.plan, now].map(taxes);
  assert.deepStrictEqual(home.map(t => t.nyc), home.map(() => 0), 'never in the city');
  assert.ok(part[0].nyc > 0 && part[0].nyc < city[0].nyc, 'a move part-way through the year pays for the months after it');
  assert.deepStrictEqual(part.map(t => t.ny), city.map(t => t.ny), 'New York State taxes the job the same either way');
  for (const t of part) near(t.total, t.fed + t.ss + t.med + t.ny + t.nyc + t.sdi, 'nothing else is in the total');
  assert.match(T.workState(D.workStateOf(template.plan.options.bigtech)).homeNote, /its own tax isn’t counted/);
});

test('editing a simulation keeps the controls written for it, and drops one whose option is gone', () => {
  const doc = { title: 'Two offers', plan: D.clone(template.plan), levers: [{ path: 'global.growth', type: 'seg', label: 'Growth', opts: [['assumed', 'On'], ['none', 'Off']] }, { path: 'options.remote.start', type: 'date', label: 'Start' }, { path: 'options.bigtech.pay.levels.1.after', type: 'seg', label: 'Promotion', opts: [] }] };
  const form = SIM.toForm(doc), ctx = { today: '2026-11-02', birthYear: 2000, start: {}, template };
  assert.deepStrictEqual(SIM.buildDecision(form, ctx, doc).levers.map(l => l.path), ['global.growth', 'options.remote.start', 'options.bigtech.pay.levels.1.after']);
  form.options = form.options.filter(o => o.key !== 'remote');
  assert.deepStrictEqual(SIM.buildDecision(form, ctx, doc).levers.map(l => l.path), ['global.growth', 'options.bigtech.pay.levels.1.after']);
});
