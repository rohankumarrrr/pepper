'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const root = path.join(__dirname, '..');
const Demo = require(path.join(root, 'api', 'demo.js'));
const MCP = require(path.join(root, 'api', 'mcp.js'));
const B = require(path.join(root, 'core', 'budget.js'));
const { run } = require('./helpers/hub.js');

const EVE = '2026-12-31', SIM = Demo.SIM_ID, DAY_OF_SPENDING = 100;
const built = Demo.build(EVE), clone = x => JSON.parse(JSON.stringify(x)), stored = docs => Object.fromEntries(Object.entries(docs).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
const near = (a, b, why, by) => assert.ok(Math.abs(a - b) <= by, `${why}: ${a} and ${b}`);

function dataOn(day, { edit, later = [] } = {}) {
  const docs = Object.fromEntries(Object.entries(built.docs).map(([k, v]) => [k, typeof v === 'string' && /^[[{]/.test(v) ? JSON.parse(v) : clone(v)]));
  docs['budgets/periods'].plan.periods = docs['budgets/periods'].plan.periods.filter(p => p.start <= EVE);
  if (edit) edit(docs);
  const latest = Object.values(B.latestBalances(built.series.balances));
  const balances = built.series.balances.concat(...later.map(([date, checking]) => latest.map(r => Object.assign({}, r, { date }, r.account === latest.find(x => x.bucket === 'cash').account ? { balance: checking } : {}))));
  return { docs, series: Object.assign({}, built.series, { balances: balances.filter(r => r.date <= day) }) };
}
const stateOn = (day, how) => { const D = dataOn(day, how); return MCP.stateOf(stored(D.docs), D.series, day); };
async function whereYouStart(day, how) {
  const D = dataOn(day, how), page = await run(root, { seed: D, now: Date.parse(`${day}T17:00:00Z`), quiet: true, page: 'app/decision.html', pathname: `/d/${SIM}/` });
  await page.settle();
  const card = /<h2>Where you start<\/h2>[\s\S]*?<table/.exec(String(page.dom.getSel('#panel-inputs').innerHTML));
  assert.ok(card, 'the dashboard draws Where you start');
  return card[0].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
}
const model = (P, id = SIM) => P.S.models[id];
const cashOn = (P, day) => { const rows = B.latestBalances(P.S.balances, day), accounts = P.S.accounts.accounts; return B.cashOf(rows, accounts).total; };

test('a simulation says the same on New Year’s Day as the day before', async () => {
  const [eve, day, week] = await Promise.all([EVE, '2027-01-01', '2027-01-07'].map(d => stateOn(d)));
  for (const key of Object.keys(model(eve).sims)) for (const [P, days] of [[day, 1], [week, 7]]) {
    const a = model(eve).sims[key], b = model(P).sims[key], by = days * DAY_OF_SPENDING, why = `${key}, ${days} day${days > 1 ? 's' : ''} later`;
    assert.ok(model(P).handoff && model(P).handoff[key], `${why}: it still starts from the plan, not from the balances typed in`);
    near(b.minCash, a.minCash, `${why}: lowest cash`, by);
    assert.strictEqual(b.minCashWhen, a.minCashWhen, `${why}: when cash is lowest`);
    near(b.end.nw, a.end.nw, `${why}: net worth at the end`, by * 2);
    near(b.opening.nw, a.opening.nw, `${why}: net worth on Dec 31`, by);
    assert.deepStrictEqual(b.annual.map(x => x.year), a.annual.map(x => x.year), `${why}: the same years`);
    assert.deepStrictEqual(b.rows.slice(0, 12).map(r => [r.label, !!r.lead]), a.rows.slice(0, 12).map(r => [r.label, !!r.lead]), `${why}: the same months before the job`);
  }
  assert.deepStrictEqual(day.timeline().branches.map(b => [b.key, b.start]), eve.timeline().branches.map(b => [b.key, b.start]), 'Net worth still draws every option');
});

test('what was spent since New Year stays in the year’s living costs', async () => {
  const spend = [['2027-02-02', 'restaurants', 400], ['2027-02-03', 'events/Concerts', 250]].map(([date, key, amount]) => ({ date, key, amount, count: 1 }));
  const on = async rows => { const P = await MCP.stateOf(stored(built.docs), Object.assign({}, built.series, { daily: built.series.daily.concat(rows) }), '2027-02-10'); return Object.values(model(P).sims)[0]; };
  const [without, sim] = [await on([]), await on(spend)];
  near(sim.annual[0].living - without.annual[0].living, 400, 'the restaurants', 0.01);
  assert.deepStrictEqual(sim.annual[0].events.find(e => e.label === 'Concerts'), { label: 'Concerts', amount: -250 });
  assert.strictEqual(sim.rows[0].label, 'Jan 2027');
});

test('once a job has started, its simulation keeps the balances from the evening before', async () => {
  const start = model(await stateOn(EVE)).shared.options.northwind.start, before = B.addDays(start, -1);
  const later = [[before, 4321], [start, 4000], [B.addDays(start, 40), 9999]];
  const days = [start, B.addDays(start, 1), B.addDays(start, 60), '2028-01-01'], states = await Promise.all(days.map(d => stateOn(d, { later })));
  const first = model(states[0]).sims.northwind;
  near(model(states[0]).handoff.northwind.at.cash, cashOn(states[0], before), 'the evening before', 0.01);
  for (const [n, P] of states.entries()) {
    const sim = model(P).sims.northwind;
    assert.deepStrictEqual(sim.annual.map(a => [a.year, a.endNW]), first.annual.map(a => [a.year, a.endNW]), `${days[n]}: later balances don’t move it`);
    assert.strictEqual(sim.minCash, first.minCash, days[n]);
    assert.ok(!P.timeline().branches.some(b => b.key === 'northwind'), `${days[n]}: Net worth draws what’s ahead, not a job that has begun`);
    assert.ok(!P.timeline().F || P.timeline().F.until > days[n], `${days[n]}: and the plan’s line still runs ahead of today`);
  }
});

test('options that start in different years still line up year by year', async () => {
  const edit = docs => { docs[`decision/${SIM}`].plan.options.fieldstone.start = '2028-03-06'; };
  for (const day of [EVE, '2027-08-01', '2028-01-01', '2028-02-01']) {
    const sims = Object.values(model(await stateOn(day, { edit, later: [['2027-07-04', 3000], ['2027-12-31', 5000]] })).sims);
    assert.deepStrictEqual(sims[1].annual.map(a => a.year), sims[0].annual.map(a => a.year), day);
    assert.strictEqual(sims[0].annual[0].year, 2027, day);
    near(sims[0].opening.nw, sims[1].opening.nw, `${day}: they open together`, 0.01);
  }
});

test('an offer you haven’t taken keeps what it would have paid before it started; your own job’s is in your balances already', async () => {
  const TWIN = 'still-deciding', pay = { label: 'Relocation', kind: 'oneTime', amount: 3500, date: '2027-06-15', withheldPct: 25 };
  const edit = own => docs => {
    const offers = clone(docs[`decision/${SIM}`]);
    docs[`decision/${TWIN}`] = Object.assign(clone(offers), { title: 'Still deciding' });
    docs[`plan/${TWIN}`] = { savedAt: null, plan: {} };
    docs.decisions = docs.decisions.concat({ id: TWIN, title: 'Still deciding', kind: 'Job offer', status: 'deciding', opened: EVE, options: Object.entries(offers.plan.options).map(([key, o]) => ({ key, name: o.name })) });
    docs[`decision/${TWIN}`].plan.options.northwind.perks.push(pay);
    if (own) docs[`decision/${SIM}`].plan.options.northwind.perks.push(pay);
  };
  const [offer, mine] = await Promise.all([false, true].map(own => stateOn('2027-08-01', { edit: edit(own), later: [['2027-07-04', 5000]] })));
  const cash = cashOn(offer, '2027-07-04');
  near(model(offer, TWIN).handoff.northwind.at.cash, cash + 3500, 'the offer', 0.01);
  const [landing, after] = await Promise.all(['2027-06-14', '2027-06-16'].map(d => stateOn(d, { edit: edit(false) })));
  near(model(after, TWIN).handoff.northwind.at.cash, model(landing, TWIN).handoff.northwind.at.cash, 'the offer, once its day has passed and before it starts', 2 * DAY_OF_SPENDING);
  assert.deepStrictEqual(model(after, TWIN).sims.northwind.annual[0].events.filter(e => e.label === 'Relocation'), [{ label: 'Relocation', amount: 3500 }], 'and the year counts it once');
  near(model(mine, TWIN).handoff.northwind.at.cash, cash, 'your own job, in another simulation', 0.01);
  near(model(mine).handoff.northwind.at.cash, cash, 'your own job', 0.01);
});

test('Where you start says when an option keeps recorded balances, when one of them is old, and when it starts with pay from your job', async () => {
  const pay = docs => {
    docs['budgets/periods'].plan.periods.push({ id: 'summer', label: 'Summer', start: '2027-07-01', end: '2027-12-31', cashGoal: null, plans: [{ at: '2027-07-01', budgets: {} }], incoming: [{ id: 'pay-1', label: 'Northwind pay', date: '2027-07-15', amount: 3000 }] });
    docs[`decision/${SIM}`].plan.options.fieldstone.start = '2027-10-04';
  };
  const before = await whereYouStart('2027-06-20', { edit: pay }), after = await whereYouStart('2027-08-02', { edit: pay, later: [['2027-07-04', 5000]] });
  const old = await whereYouStart('2027-08-02', { edit: pay }), M = model(await stateOn(EVE)).shared.options;
  assert.doesNotMatch(before, /has started|your pay from/);
  assert.ok(after.includes(`${M.northwind.name} has started, so it keeps the balances from Jul 4, 2027.`), after);
  assert.ok(after.includes(`${M.fieldstone.name} starts with your pay from ${M.northwind.name} until Oct 4, 2027.`), after);
  assert.doesNotMatch(after, /last read on/);
  assert.match(old, /One of them was last read on Dec 31, 2026\./);
});

test('a simulation set to start from typed balances keeps them all year', async () => {
  const edit = docs => { docs[`decision/${SIM}`].plan.global.startFrom = 'typed'; };
  const [eve, day, after] = await Promise.all([EVE, '2027-01-01', '2027-09-01'].map(d => stateOn(d, { edit })));
  for (const P of [day, after]) {
    assert.strictEqual(model(P).handoff, null);
    assert.deepStrictEqual(model(P).sims.northwind.annual.map(a => a.endNW), model(eve).sims.northwind.annual.map(a => a.endNW));
  }
});

const EVENING = '2027-07-04', LATER = [[EVENING, 5000], ['2027-07-05', 5000], ['2027-07-20', 5000]];
const savingsIn = docs => docs['profile/accounts'].accounts.find(a => a.bucket === 'cash' && /saving/i.test(a.name));

test('closing an account after the job starts leaves the evening it keeps alone', async () => {
  const open = model(await stateOn('2027-07-20', { later: LATER }));
  const closed = model(await stateOn('2027-07-20', { later: LATER, edit: docs => { savingsIn(docs).active = false; } }));
  assert.ok(open.handoff.northwind.started);
  assert.deepStrictEqual([closed.handoff.northwind.at.cash, closed.sims.northwind.end.nw], [open.handoff.northwind.at.cash, open.sims.northwind.end.nw]);
  const before = model(await stateOn('2027-07-20', { later: [['2027-07-05', 5000]], edit: docs => { savingsIn(docs).active = false; } }));
  assert.ok(before.handoff.northwind.at.cash > 0, 'read as open the day after, so it was open that evening');
});

test('an account closed before the evening isn’t in it, and one first read after it is named', async () => {
  const id = savingsIn(built.docs).id, at = D => { D.series.balances = D.series.balances.filter(r => r.account !== id || r.date < '2027-01-02'); return D; };
  const D = at(dataOn('2027-07-20', { later: LATER, edit: docs => { const list = docs['profile/accounts'].accounts, old = savingsIn(docs); list.push(Object.assign({}, old, { id: 'new-bank', name: 'New Bank' })); old.active = false; } }));
  D.series.balances.push(Object.assign({}, D.series.balances.find(r => r.account === id), { account: 'new-bank', date: '2027-07-08', balance: 7000 }));
  const M = model(await MCP.stateOf(stored(D.docs), D.series, '2027-07-20')), checking = B.cashOf(B.latestBalances(D.series.balances, EVENING), D.docs['profile/accounts'].accounts).total;
  near(M.handoff.northwind.at.cash, checking, 'only what was open that evening', 0.01);
  const page = await run(root, { seed: D, now: Date.parse('2027-07-20T17:00:00Z'), quiet: true, page: 'app/decision.html', pathname: `/d/${SIM}/` });
  await page.settle();
  assert.ok(String(page.dom.getSel('#panel-inputs').innerHTML).includes('New Bank isn’t in them: Pepper first read it on Jul 8, 2027.'));
});

test('a job that starts before Pepper’s first balance keeps the first ones, and says so', async () => {
  const first = built.series.balances.map(r => r.date).sort()[0], edit = docs => { docs[`decision/${SIM}`].plan.options.northwind.start = first; };
  const [then, later] = await Promise.all([EVE, '2027-02-01'].map(d => stateOn(d, { edit, later: [['2027-01-20', 17000]] })));
  assert.strictEqual(model(later).handoff.northwind.at.cash, model(then).handoff.northwind.at.cash);
  assert.strictEqual(model(then).handoff.northwind.at.day, first);
  assert.match(await whereYouStart('2027-02-01', { edit }), /has started, so it keeps the first balances Pepper has, from /);
});

test('a simulation that has started doesn’t move as its bills’ next dates do, and a bill that hasn’t begun isn’t in the months before it', async () => {
  const on = (day, how) => stateOn(day, { later: LATER, edit: docs => {
    for (const b of docs['budgets/bills'].bills) if (b.frequency === 'monthly') { const d = `${day.slice(0, 7)}-${b.date.slice(8)}`; b.date = d > day ? d : B.addDays(`${day.slice(0, 7)}-01`, 32).slice(0, 7) + d.slice(7); }
    if (how) how(docs['budgets/bills'].bills);
  } });
  const start = model(await on('2027-07-20')).sims.northwind;
  for (const day of ['2027-08-30', '2027-10-12', '2027-12-31']) {
    const s = model(await on(day)).sims.northwind;
    assert.deepStrictEqual(s.annual.map(a => [a.year, a.living, a.endNW]), start.annual.map(a => [a.year, a.living, a.endNW]), day);
  }
  const base = built.docs['budgets/bills'].bills.find(b => b.frequency === 'monthly'), add = date => bills => { bills.push(Object.assign({}, base, { id: 'gymnastics', name: 'Gymnastics', amount: 100, date })); };
  const living = async (day, how) => model(await on(day, how)).sims.northwind.annual[0].living, none = await living('2027-08-02');
  near(await living('2027-08-02', add('2027-08-04')) - await living('2027-08-02', add('2027-11-04')), 100 * (27 / 31 + 3), 'July from the 5th, then August to October, once it runs', 0.01);
  assert.ok(await living('2027-08-02', add('2027-11-04')) < none + 200.01, 'two charges at most, in November and December');
});

test('money that landed since New Year stays in the year’s figures', async () => {
  const spring = got => docs => { docs['budgets/periods'].plan.periods.push({ id: 'spring', label: 'Spring', start: '2027-01-01', end: '2027-06-30', cashGoal: null, plans: [{ at: '2027-01-01', budgets: {} }],
    incoming: [Object.assign({ id: 'prize', label: 'Prize', date: '2027-03-05', amount: 650 }, got ? { received: true } : {})] }); };
  const year = async (day, got) => model(await stateOn(day, { edit: spring(got) })).sims.northwind.annual[0];
  near((await year('2027-03-06', true)).eventsNet, (await year('2027-03-04', false)).eventsNet, 'the prize, before it lands and after', 0.01);
});

test('your own job’s payment counts once, even where a comparison has another amount for it', async () => {
  const pay = amount => ({ label: 'Relocation', kind: 'oneTime', amount, date: '2027-06-15', withheldPct: 25 }), TWIN = 'still-deciding';
  const edit = docs => {
    const offers = clone(docs[`decision/${SIM}`]);
    docs[`decision/${TWIN}`] = Object.assign(clone(offers), { title: 'Still deciding' });
    docs[`plan/${TWIN}`] = { savedAt: null, plan: {} };
    docs.decisions = docs.decisions.concat({ id: TWIN, title: 'Still deciding', kind: 'Job offer', status: 'deciding', opened: EVE, options: Object.entries(offers.plan.options).map(([key, o]) => ({ key, name: o.name })) });
    docs[`decision/${SIM}`].plan.options.northwind.perks.push(pay(3500));
    docs[`decision/${TWIN}`].plan.options.northwind.perks.push(pay(3300));
  };
  const P = await stateOn('2027-08-01', { edit, later: [[EVENING, 5000]] });
  near(model(P, TWIN).handoff.northwind.at.cash, cashOn(P, EVENING), 'what was in the bank', 0.01);
});

test('an envelope that runs into the next month comes out of the forecast once, for what’s left in it', async () => {
  const taken = async (day, spent, budgeted) => {
    const D = dataOn(day);
    if (budgeted) D.docs['budgets/periods'] = clone(built.docs['budgets/periods']);
    if (spent) D.series.daily = D.series.daily.concat({ date: '2026-12-30', key: 'events/Gifts', amount: spent, count: 1 });
    const P = await MCP.stateOf(stored(D.docs), D.series, day);
    return model(P).handoff.northwind.forecast.items.filter(x => x.label === 'Gifts').map(x => x.amount);
  };
  const cap = clone(built.docs['plans/events']).plan.events.find(e => e.expense === 'gifts').amount;
  for (const budgeted of [true, false]) for (const spent of [0, 100])
    assert.deepStrictEqual(await taken(EVE, spent, budgeted), [cap + spent], `${budgeted ? 'January has a budget' : 'no budget covers January'}, ${spent} spent`);
  assert.deepStrictEqual(await taken('2027-01-01', 0, true), [cap], 'and still once on Jan 1');
});

test('a job’s dashboard and the connector agree on an ended envelope before and after New Year, even when stored events omit envelope', async () => {
  for (const day of [EVE, '2027-01-01']) {
    const D = dataOn(day, { edit: docs => {
      docs['budgets/periods'] = clone(built.docs['budgets/periods']);
      for (const e of docs['plans/events'].plan.events) if (e.expense === 'gifts') { delete e.envelope; e.to = '2026-12-31'; }
      docs['expenses/gifts'].to = '2026-12-31';
    } });
    const P = await MCP.stateOf(stored(D.docs), D.series, day);
    const page = await run(root, { seed: D, now: Date.parse(`${day}T17:00:00Z`), quiet: true, page: 'app/decision.html', pathname: `/d/${SIM}/` });
    await page.settle();
    const M = model(P), usd = page.ctx.Kit.usd, html = id => String(page.dom.getSel(id).innerHTML);
    for (const { key, name } of M.options) {
      for (const a of M.sims[key].annual) assert.ok(html('#nw-table').includes(`>${usd(a.endNW)}<`), `${day}, ${name}, end of ${a.year}: ${usd(a.endNW)}`);
      assert.ok(html('#offers').includes(usd(M.sims[key].minCash)), `${day}, ${name}’s lowest cash: ${usd(M.sims[key].minCash)}`);
    }
  }
});
