'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { run } = require('./helpers/hub.js');
const { demoSeed } = require('./helpers/demo.js');
const root = path.join(__dirname, '..');
const Demo = require(path.join(root, 'api', 'demo.js'));
const MCP = require(path.join(root, 'api', 'mcp.js'));
const CF = require(path.join(root, 'core', 'cashflow.js'));
const { D1Store } = require(path.join(root, 'api', 'stores', 'd1.js'));
const { d1 } = require('./helpers/d1-sqlite.js');

const DAY = '2026-11-19', CREDIT = 38, OWES = 170;
const OVERPAID = { id: 'blue-cash', name: 'Amex Blue Cash Preferred' }, OWING = { id: 'sapphire', name: 'Chase Sapphire Preferred' };
const r2 = v => Math.round(v * 100) / 100;

function demoWith(balanceOf) {
  const { docs, series } = demoSeed(DAY), li = JSON.parse(docs['imports/banks']);
  li.coverage.pending = li.coverage.pending.filter(p => !(p.account in balanceOf));
  li.statements = li.statements.filter(s => !(s.account in balanceOf) || s.left === 0);
  docs['imports/banks'] = JSON.stringify(li);
  for (const [id, balance] of Object.entries(balanceOf)) series.balances.find(r => r.account === id && r.date === DAY).balance = balance;
  return { docs, series };
}
const text = html => String(html).replace(/<svg[\s\S]*?<\/svg>/g, ' ').replace(/<span class="c">([^<]*)<\/span>/g, '$1').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
async function hubWith(balanceOf) {
  const R = await run(root, { seed: demoWith(balanceOf), now: Date.parse(`${DAY}T15:00:00`), quiet: true });
  await R.boot();
  const html = async hash => { R.ctx.location.hash = hash; R.H.route(); await R.settle(); return String(R.shown('#view')); };
  const menu = q => { R.ctx.Kit.palette.open(q); return text(R.dom.getSel('.pal-list').innerHTML); };
  return { html, menu, page: async hash => text(await html(hash)) };
}
async function overviewWith(balanceOf) {
  const { docs, series } = demoWith(balanceOf), db = new D1Store(d1());
  await db.migrate();
  for (const [k, v] of Object.entries(docs)) await db.putDoc(k, v);
  for (const [name, rows] of Object.entries(series)) await db.upsertSeries(name, rows);
  const r = await MCP.handle(db, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'overview', arguments: {} } }, { today: DAY, timeZone: 'America/New_York' });
  return JSON.parse(r.json.result.content[0].text);
}
async function flowWith(balanceOf) {
  const { docs, series } = demoWith(balanceOf);
  return (await MCP.stateOf(docs, series, DAY)).flowModel(Demo.FLOW_ID).C.none;
}

test('the connector never counts a card in credit as owed, or lets it hide what another card owes', async () => {
  const { cards, cash, accounts } = await overviewWith({ [OVERPAID.id]: CREDIT, [OWING.id]: -OWES });
  const each = Object.fromEntries(cards.each.map(c => [c.id, c]));
  assert.deepStrictEqual([each[OVERPAID.id].owed, each[OVERPAID.id].credit, each[OVERPAID.id].util], [0, CREDIT, 0]);
  assert.deepStrictEqual([each[OWING.id].owed, 'credit' in each[OWING.id]], [OWES, false]);
  assert.deepStrictEqual([cards.owed, cards.utilization], [OWES, r2(OWES / cards.limit)], 'what’s owed is what the other card owes');
  assert.strictEqual(accounts.find(a => a.id === OVERPAID.id).balance, CREDIT);
  assert.strictEqual(cash.afterCards, r2(cards.checkingAndSavings - OWES + CREDIT), 'the credit is still money in hand');
});

test('Accounts shows a card in credit as money in hand: its row, the group’s total and shares, and the menu', async () => {
  const { page, html, menu } = await hubWith({ [OVERPAID.id]: CREDIT, [OWING.id]: -OWES });
  const shown = await page('#accounts');
  assert.match(shown, /Amex Blue Cash Preferred Credit card · in credit (?:0% )?\$38 /);
  assert.match(shown, /Chase Sapphire Preferred Credit card · 2% of \$10k used (?:100% )?−\$170 /);
  assert.ok(shown.includes('Owed 2 cards −$132 '), 'the rows add up to the group');
  assert.ok((await html('#accounts')).includes('aria-label="Amex Blue Cash Preferred 0 percent, Chase Sapphire Preferred 100 percent"'));
  assert.ok(menu('blue cash').includes('Amex Blue Cash Preferred Credit card · in credit $38'), menu('blue cash').slice(0, 160));
});

test('the line beside a card goes up when a credit lands, not down', async () => {
  const lastY = async balance => {
    const row = (await (await hubWith({ [OVERPAID.id]: balance })).html('#accounts')).split(`<div class="name">${OVERPAID.name}</div>`)[1];
    return row.split('class="ac-spark"')[1].split(' d="')[1].split('"')[0].split('L').slice(-2).map(p => +p.trim().split(' ')[1]);
  };
  const [before, after] = await lastY(1400);
  assert.ok(after < before, `drawn from ${before} to ${after}, and a smaller number is higher up`);
});

test('Bills says a card is in credit, and what checking has to cover is what the other card owes', async () => {
  const shown = await (await hubWith({ [OVERPAID.id]: CREDIT, [OWING.id]: -OWES })).page('#bills');
  assert.match(shown, /Amex Blue Cash Preferred [^$]*\$38\.00 credit 0% of \$7,000 used/);
  assert.ok(shown.includes('the $170 owed.'), shown.slice(shown.indexOf('Checking and savings'), shown.indexOf('Checking and savings') + 90));
});

test('with nothing owed and a card in credit, Home and Accounts don’t call the credit owed', async () => {
  const { page } = await hubWith({ [OVERPAID.id]: CREDIT, [OWING.id]: 0 });
  const home = await page('#home'), accounts = await page('#accounts');
  assert.ok(home.includes('Card credit $38') && !home.includes('Owed'), 'Home');
  assert.ok(accounts.includes('Card credit 2 cards $38') && !accounts.includes('Owed'), 'Accounts');
});

test('a cash-flow simulation takes a card’s credit off its next statement, and starts from what cash after cards counts', async () => {
  const zero = await flowWith({ [OVERPAID.id]: 0 }), credit = await flowWith({ [OVERPAID.id]: CREDIT });
  const next = R => R.statements.find(s => s.card === OVERPAID.id), first = R => R.days[0].bank - R.days[0].cards;
  assert.strictEqual(next(credit).closedOn, next(zero).closedOn);
  assert.strictEqual(r2(next(zero).amount - next(credit).amount), CREDIT);
  const counted = async balance => (await overviewWith({ [OVERPAID.id]: balance })).cash.afterCards;
  assert.strictEqual(r2(first(credit) - first(zero)), r2((await counted(CREDIT)) - (await counted(0))));
});

test('a credit bigger than one statement carries to the next, and is used once', () => {
  const day = k => new Date(Date.UTC(2027, 0, 4 + k)).toISOString().slice(0, 10), until = '2027-05-04', spend = {};
  for (let k = 0; day(k) < until; k++) spend[day(k)] = 8;
  const paid = balance => CF.run({
    today: '2027-01-04', until, forecast: { until, spend, months: [], items: [] }, periods: [], events: [], statements: [], settings: {},
    accounts: [{ id: 'checking', bucket: 'cash', name: 'Checking' }, { id: 'river', bucket: 'card', name: 'River Card', statement: { closes: 18, due: { daysAfter: 25 } } }],
    balances: [{ date: '2027-01-04', account: 'checking', balance: 2600 }, { date: '2027-01-04', account: 'river', balance }],
    transactions: [{ date: '2026-12-14', account: 'river', key: 'restaurants', amount: 61 }],
  }).statements.map(s => [s.closedOn, s.amount]);
  assert.deepStrictEqual(paid(0), [['2027-01-18', 120], ['2027-02-18', 248], ['2027-03-18', 224], ['2027-04-18', 248]]);
  assert.deepStrictEqual(paid(200), [['2027-02-18', 168], ['2027-03-18', 224], ['2027-04-18', 248]]);
});
