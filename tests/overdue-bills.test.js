'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { run } = require('./helpers/hub.js');
const { answers } = require('./helpers/answers.js');
const root = path.join(__dirname, '..');
const Demo = require(path.join(root, 'api', 'demo.js'));
const MCP = require(path.join(root, 'api', 'mcp.js'));
const { nativeBills } = require(path.join(root, 'importers', 'plaid', 'build.js'));

const TODAY = '2026-11-19';
const LIST = [
  { id: 'veg', name: 'Veg Box', key: 'subscriptions', amount: 19, frequency: 'weekly', anchor: '2026-11-17', merchants: ['m:veg box'] },
  { id: 'line', name: 'Mobile Line', key: 'subscriptions', amount: 23, frequency: 'monthly', anchor: '2026-11-16', merchants: ['m:mobile line'] },
  { id: 'razor', name: 'Razor Refill', key: 'subscriptions', amount: 31, frequency: 'quarterly', anchor: '2026-11-11', merchants: ['m:razor refill'] },
  { id: 'atlas', name: 'Atlas Membership', key: 'subscriptions', amount: 44, frequency: 'annually', anchor: '2026-11-04', merchants: ['m:atlas membership'] },
];
const NAMES = LIST.map(b => b.name);

function demoOn(today, bills) {
  const B = Demo.build(today), put = (key, list) => { const d = typeof B.docs[key] === 'string' ? JSON.parse(B.docs[key]) : B.docs[key]; d.bills = list; B.docs[key] = d; };
  put('budgets/bills', bills);
  put('budgets/bill-list', LIST);
  return { docs: Object.fromEntries(Object.entries(B.docs).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)])), series: B.series };
}
async function answersOn(today, bills) {
  const { docs, series } = demoOn(today, bills), said = answers(await MCP.stateOf(docs, series, today));
  const upcoming = name => said.upcoming.items.filter(x => x.kind === 'bill' && x.label === name).map(x => (x.overdue ? `${x.date} overdue` : x.date));
  const calendar = name => said.calendar.items.filter(x => x.kind === 'bill' && x.title.startsWith(name)).map(x => (x.title === name ? x.start : `${x.start} ${x.title.slice(name.length + 1)}`));
  return { said, upcoming, calendar };
}
const unpaid = today => nativeBills(LIST, [], today);
const lastPaid = (id, date) => unpaid(TODAY).map(b => (b.id === id ? Object.assign(b, { date }) : b));

test('a bill that is overdue keeps its later dates in the connector’s upcoming: weekly, monthly, quarterly and yearly', async () => {
  const { said, upcoming } = await answersOn(TODAY, unpaid(TODAY)), to = said.upcoming.to;
  const until = (first, step) => { const out = []; for (let d = first; d <= to; d = step(d)) out.push(d); return out; };
  const days = n => d => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10), months = n => d => new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1 + n, +d.slice(8))).toISOString().slice(0, 10);
  assert.deepStrictEqual(upcoming('Mobile Line'), ['2026-11-16 overdue', ...until('2026-12-16', months(1))]);
  assert.deepStrictEqual(upcoming('Razor Refill'), ['2026-11-11 overdue', ...until('2027-02-11', months(3))]);
  assert.deepStrictEqual(upcoming('Atlas Membership'), ['2026-11-04 overdue', ...until('2027-11-04', months(12))]);
  assert.deepStrictEqual(upcoming('Veg Box'), ['2026-11-17 overdue', ...until('2026-11-24', days(7))]);
  assert.ok(upcoming('Mobile Line').length > 1 && upcoming('Veg Box').length > 4);
});

test('a bill that is overdue keeps its later dates on the calendar feed for the year ahead', async () => {
  const { calendar } = await answersOn(TODAY, unpaid(TODAY));
  assert.deepStrictEqual(calendar('Atlas Membership'), ['2026-11-19 (overdue since Nov 4)', '2027-11-04']);
  assert.deepStrictEqual(calendar('Razor Refill'), ['2026-11-19 (overdue since Nov 11)', '2027-02-11', '2027-05-11', '2027-08-11', '2027-11-11']);
  assert.strictEqual(calendar('Mobile Line').length, 13);
  assert.strictEqual(calendar('Veg Box').length, 53);
});

test('an overdue bill’s next date is in Home’s Coming up', async () => {
  const R = await run(root, { seed: demoOn(TODAY, unpaid(TODAY).filter(b => b.id === 'veg')), now: Date.parse(`${TODAY}T15:00:00`), quiet: true });
  await R.boot();
  R.ctx.location.hash = '#home'; R.H.route(); await R.settle();
  const html = String(R.shown('#view')), card = html.slice(html.indexOf('<h2>Coming up</h2>')).split('</section>')[0];
  const days = [...card.matchAll(/when-col">([^<]+)<\/span><span class="grow name-col"><span class="name">Veg Box</g)].map(m => m[1]);
  assert.deepStrictEqual(days, ['Tue 24', 'Tue 1', 'Tue 8']);
});

test('no date of a bill is listed twice, and what the list adds up to is what the forecast takes out for bills', async () => {
  for (const [what, bills] of [['one late date', unpaid(TODAY)], ['several of its own weeks late', lastPaid('veg', '2026-11-03')]]) {
    const { said } = await answersOn(TODAY, bills), horizon = '2026-11-30';
    const listed = said.upcoming.items.filter(x => x.kind === 'bill');
    assert.strictEqual(new Set(listed.map(x => `${x.label} ${x.date}`)).size, listed.length, what);
    const charges = list => list.map(x => `${x.label} ${Math.abs(x.amount)}`).sort();
    const counted = said.forecast.months.flatMap(m => m.items).filter(x => NAMES.includes(x.label) && x.date <= horizon);
    assert.ok(counted.length);
    assert.deepStrictEqual(charges(listed.filter(x => x.date <= horizon)), charges(counted), what);
  }
});

test('a weekly bill last heard of two weeks ago is overdue since that day and due again from today on, with no date of its own in between', async () => {
  const { upcoming } = await answersOn(TODAY, lastPaid('veg', '2026-11-05'));
  assert.deepStrictEqual(upcoming('Veg Box').slice(0, 3), ['2026-11-05 overdue', '2026-11-19', '2026-11-26']);
});

test('a charge that posts late clears the overdue date and leaves the later ones as they were', async () => {
  const day = '2026-11-20', charge = { date: day, amount: 23, key: 'm:mobile line', name: 'Mobile Line' };
  const late = (await answersOn(day, unpaid(day))).upcoming('Mobile Line'), paid = (await answersOn(day, nativeBills(LIST, [charge], day))).upcoming('Mobile Line');
  assert.strictEqual(late[0], '2026-11-16 overdue');
  assert.ok(paid.length && !paid.some(d => /overdue/.test(d)));
  assert.deepStrictEqual(late.slice(1), paid);
});

test('asked about the day a bill was due, after it went overdue, the list names that day once', async () => {
  const { upcoming } = await answersOn('2026-11-16', unpaid(TODAY));
  assert.deepStrictEqual(upcoming('Mobile Line').slice(0, 2), ['2026-11-16 overdue', '2026-12-16']);
});
