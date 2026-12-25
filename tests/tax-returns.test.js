'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { Demo, D, TODAY, root, lately, docOf, put, hubTab, sameAsFresh } = require('./helpers/live.js');
const AL = require('../core/alerts.js');
const B = require('../core/budget.js');
const FC = require('../core/forecast.js');
const MCP = require('../api/mcp.js');
const OV = require('../core/overview.js');
const T = require('../core/tax.js');

const SOURCE = 'taxes/2026', EXTRA = { applies: 'all', source: SOURCE };
const result = (federal, NY, more) => Object.assign({ year: 2026, net: {}, federal: { aotc: 0 }, chosenFederalRefund: federal, newYork: NY == null ? null : { refund: NY, tax: 210, withheld: 210 + NY }, newJersey: null, otherStates: [] }, more);
const combined = (r, own) => {
  const total = Math.round(r.chosenFederalRefund + r.newYork.refund);
  return Object.assign({ id: 'tr', label: `2026 federal + NY tax ${total < 0 ? 'due' : 'refund'} (estimate)`, date: total < 0 ? '2027-04' : '2027-03', amount: total, applies: 'all', source: SOURCE, note: 'From taxes/2026/estimate.json: federal + NY.' },
    total < 0 ? { from: '2027-02-15', to: '2027-04-15', claim: { name: 'irs|nys dtf' } } : {}, own);
};
const split = (r, own, o) => T.applyLedgerEvents({ events: [combined(r, own)] }, r, EXTRA, o).events;
const brief = list => list.map(e => [e.id, e.date, e.amount]);
const alertsOn = (today, r, filed, deposits, taxPayments) => AL.alerts({ today, tax: { year: 2026, inputs: { filed }, result: r, deposits: deposits || [], taxPayments: taxPayments || [] } }).filter(a => a.group === 'tax');
const landing = (name, amount, date) => ({ id: name + date, name, amount, date: date || '2027-03-03', kind: 'tax', account: 'chk' });

test('what one agency is owed is never hidden by what another sends back: each return has its own event and its own reminder', () => {
  const r = result(1800, -500);
  assert.deepStrictEqual(brief(T.ledgerEvents(r)), [['tr', '2027-03', 1800], ['tax-ny', '2027-04-15', -500]]);
  const [owed, ...rest] = alertsOn('2027-03-01', r, '2027-02-20');
  assert.deepStrictEqual([owed.id, owed.title, owed.due, rest.length], ['tax-ny-2026', 'Pay New York $500 for 2026 by Apr 15', '2027-04-15', 0]);
  assert.match(alertsOn('2027-03-01', r, null)[0].detail, /About \$1,800 comes back from the IRS\. You owe New York \$500 by Apr 15\./);
  assert.deepStrictEqual(alertsOn('2027-03-01', result(-1320, 40), '2027-02-20').map(a => a.title), ['Pay the IRS $1,320 for 2026 by Apr 15']);
  const three = result(-900, -120, { newJersey: { tax: 700, creditForNY: 0, withheld: 90, balanceDue: 610 }, otherStates: [{ state: 'PA', name: 'Pennsylvania', withheld: 0, refund: -75 }] });
  assert.deepStrictEqual(alertsOn('2027-04-20', three, '2027-02-20').map(a => a.id), ['tax-federal-2026', 'tax-ny-2026', 'tax-pa-2026', 'tax-nj-2026']);
  assert.match(alertsOn('2027-04-20', three, '2027-02-20')[0].detail, /was due 5 days ago/);
});

test('one deposit or payment settles its own return alone, whichever comes first and however close the amounts', () => {
  const back = result(420, 403), events = T.ledgerEvents(back).map(e => Object.assign(e, EXTRA)), irs = landing('IRS TREAS 310 TAX REF', 420), ny = landing('NYSTTAXRFD PPD', 403);
  const period = { id: 'm', label: 'Mar', start: '2027-03-01', end: '2027-03-31', cashGoal: 0, opening: { asOf: '2027-02-28', accounts: { chk: 1000 } }, plans: [{ at: '2027-03-01', budgets: {} }] };
  const inBudget = deposits => { const P = B.resolvePeriod(period, events, null, '2027-03-05'); return B.analyze(P, { today: '2027-03-05', deposits, rows: [], events, categories: [], bills: [], accounts: [{ id: 'chk', bucket: 'cash' }] }).incoming.filter(x => x.received).map(x => x.id); };
  for (const [deposits, want] of [[[], []], [[irs], ['tr']], [[ny], ['tax-ny']], [[ny, irs], ['tr', 'tax-ny']]]) {
    assert.deepStrictEqual([...OV.taxMoved(events, deposits, [])], want);
    assert.deepStrictEqual(inBudget(deposits), want, `in the budget: ${want}`);
    const late = alertsOn('2027-04-02', back, '2027-02-20', deposits), waiting = ['tr', 'tax-ny'].filter(id => !want.includes(id)).map(id => ({ tr: 'the IRS', 'tax-ny': 'New York' })[id]);
    assert.deepStrictEqual(late.length ? ['the IRS', 'New York'].filter(n => late[0].detail.includes(`from ${n}`)) : [], waiting);
  }
  const owes = result(-1320, -180), dues = T.ledgerEvents(owes).map(e => Object.assign(e, EXTRA)), paidIRS = { name: 'IRS USATAXPYMT', amount: 1320, date: '2027-03-16' }, paidNY = { name: 'NYS DTF PIT TAX PAYMNT', amount: 180, date: '2027-03-17' };
  for (const [paid, want] of [[[paidIRS], ['tr']], [[paidNY], ['tax-ny']], [[paidNY, paidIRS], ['tr', 'tax-ny']], [[{ name: 'TAX PAYMENT', amount: 180, date: '2027-03-17' }], ['tax-ny']]]) {
    assert.deepStrictEqual([...OV.taxMoved(dues, [], paid)], want, paid.map(p => p.name).join());
    assert.strictEqual(alertsOn('2027-03-20', owes, '2027-02-20', [], paid).length, 2 - want.length);
  }
  assert.deepStrictEqual([...OV.taxMoved([combined(back)], [ny], [])], ['tr'], 'a combined refund not split yet lands with either, as it did');
});

test('a payment to another state is filed under that state’s tax, and an ordinary purchase never is', () => {
  const state = (key, name, refund) => ({ state: key, name, withheld: 0, refund }), takes = list => T.ledgerEvents(result(100, null, { otherStates: list })).filter(e => e.amount < 0).map(e => new RegExp(e.claim.name, 'i'));
  const [indiana, ohio] = takes([state('IN', 'Indiana', -90), state('OH', 'Ohio', -60)]);
  for (const [name, inIN, inOH] of [['IN DEPT OF REVENUE', true, false], ['INDIANA DOR TAX PMT', true, false], ['STATE TAX PAYMENT OHIO', false, true], ['TAXI IN QUEENS', false, false], ['DEPT OF REVENUE', false, false]]) assert.deepStrictEqual([indiana.test(name), ohio.test(name)], [inIN, inOH], name);
  assert.ok(takes([state('CA', 'California', -90)])[0].test('FRANCHISE TAX BO PAYMENTS'), 'with one state owed, a payment that names none is its');
});

test('whole-dollar refunds add up to what the one combined refund was, to the dollar', () => {
  for (let k = 0; k < 400; k++) {
    const cents = n => ((k * 7919 * n) % 90000) / 100, r = result(cents(1), cents(3), { otherStates: [{ state: 'PA', name: 'Pennsylvania', withheld: 0, refund: cents(7) }] });
    const total = T.returns(r).reduce((a, x) => a + x.amount, 0);
    assert.strictEqual(total, Math.round(r.chosenFederalRefund + r.newYork.refund + r.otherStates[0].refund));
    for (const x of T.returns(r)) assert.ok(Math.abs(x.amount - { federal: r.chosenFederalRefund, NY: r.newYork.refund, PA: r.otherStates[0].refund }[x.key]) < 1);
  }
});

test('what was saved on the combined refund still holds after the split', () => {
  const r = result(1500, 500), notes = { mar: { received: true } };
  assert.deepStrictEqual(brief(split(r)), [['tr', '2027-03', 1500], ['tax-ny', '2027-03', 500]]);
  assert.deepStrictEqual(brief(split(r, { date: '2027-03-20' })), [['tr', '2027-03-20', 1500], ['tax-ny', '2027-03-20', 500]], 'a day picked by hand');
  assert.deepStrictEqual(brief(split(r, { date: '2027-05' })), [['tr', '2027-05', 1500], ['tax-ny', '2027-05', 500]], 'another month');
  assert.deepStrictEqual(brief(split(r, { amount: 3000.01, kind: 'in' })).map(e => e[2]), [2250.01, 750], 'an amount typed over the estimate is shared out, to the cent');
  assert.deepStrictEqual(brief(split(result(1800, -500), { amount: 1000, kind: 'in' })).map(e => e[2]), [1500, -500], 'and with money owed inside it, the total is still what was typed');
  assert.deepStrictEqual(split(r, { archived: '2026-12-01' }).map(e => e.archived), ['2026-12-01', '2026-12-01'], 'hidden');
  assert.deepStrictEqual(split(r, { applies: { offer: ['a'] } }).map(e => e.applies), [{ offer: ['a'] }, { offer: ['a'] }], 'a simulation it’s left out of');
  assert.deepStrictEqual(split(r, { label: 'Tax money', note: 'Goes to savings' }).map(e => [e.label, e.note]), [['Tax money', 'Goes to savings'], ['2026 NY tax refund (estimate)', 'NY tax $210, with $710 withheld for NY.']]);
  const received = split(r, {}, { periodNotes: notes }), march = { id: 'mar', start: '2027-03-01', end: '2027-03-31', eventNotes: { tr: { received: true } } };
  const Ev = require('../core/events.js'), got = p => Ev.forPeriod(p, received, null, TODAY).incoming.map(x => x.received);
  assert.deepStrictEqual(got(march), [true, true], 'received by hand, in the period it was marked in');
  assert.deepStrictEqual(got(Object.assign({}, march, { eventNotes: { tr: { received: true }, 'tax-ny': { received: false } } })), [true, false], 'and a later answer for one return wins');
  assert.deepStrictEqual(got(Object.assign({}, march, { id: 'other', eventNotes: {} })), [false, false]);
});

test('settings on a combined refund go to the refunds in it, and never hide money owed', () => {
  const owesNY = split(result(1800, -500), { archived: '2026-12-01', date: '2027-03-20' });
  assert.deepStrictEqual(owesNY.map(e => [e.id, e.date, e.archived]), [['tr', '2027-03-20', '2026-12-01'], ['tax-ny', '2027-04-15', undefined]]);
  const owesIRS = split(result(-300, 700), { archived: '2026-12-01', date: '2027-03-20' }, { periodNotes: { mar: { received: true } } });
  assert.deepStrictEqual(owesIRS.map(e => [e.id, e.date, e.archived, !!e.carried]), [['tr', '2027-04-15', undefined, false], ['tax-ny', '2027-03-20', '2026-12-01', true]]);
});

test('a combined payment keeps what was filed under it and what was paid before a period', () => {
  const r = result(-1320, -180), [irs, ny] = split(r, {}, { periodNotes: { apr: { spentBefore: 1400 } } });
  assert.deepStrictEqual(irs.match, ['events/2026 federal + NY tax due (estimate)']);
  assert.deepStrictEqual([irs.amount, ny.amount, ny.carried.apr.spentBefore], [-1320, -180, 80]);
});

test('after the split an estimate that moves is followed, an edit isn’t undone, and Update plan goes back to the estimate', () => {
  const plan = { events: split(result(1500, 500)) };
  T.applyLedgerEvents(plan, result(1700, 400), EXTRA);
  assert.deepStrictEqual(plan.events.map(e => e.amount), [1700, 400]);
  Object.assign(plan.events[1], { amount: 450, kind: 'in', date: '2027-03-28' });
  const edited = JSON.stringify(plan);
  T.applyLedgerEvents(plan, result(1700, 400), EXTRA);
  assert.strictEqual(JSON.stringify(plan), edited);
  T.applyLedgerEvents(plan, result(1700, 400), EXTRA, { reset: true });
  assert.deepStrictEqual(brief(plan.events), [['tr', '2027-03', 1700], ['tax-ny', '2027-03', 400]]);
  T.applyLedgerEvents(plan, Object.assign(result(900, 80), { year: 2027 }), { applies: 'all', source: 'taxes/2027' });
  assert.deepStrictEqual(brief(plan.events), [['tr', '2028-03', 900], ['tax-ny', '2028-03', 80]], 'another tax year starts fresh');
});

const text = v => (typeof v === 'string' ? v : JSON.stringify(v));
const demoDocs = change => {
  const docs = Object.fromEntries(Object.entries(D.docs).map(([k, v]) => [k, text(v)])), read = Object.fromEntries(['plans/events', 'taxes/2026/estimate', 'taxes/2026/inputs'].map(k => [k, JSON.parse(docs[k])]));
  change(read);
  return Object.assign(docs, Object.fromEntries(Object.entries(read).map(([k, v]) => [k, JSON.stringify(v)])));
};
const asItWas = docs => {
  const events = docs['plans/events'].plan.events, est = docs['taxes/2026/estimate'];
  docs['plans/events'].plan.events = events.filter(e => e.source !== SOURCE).concat({ id: 'tr', label: '2026 federal + NY tax refund (estimate with the AOTC)', date: '2027-03', amount: Math.round(est.chosenFederalRefund + est.newYork.refund), applies: 'all', source: SOURCE, note: 'From taxes/2026/estimate.json: federal + NY.' });
};

for (const filed of [null, '2027-02-09']) test(`with every return a refund, every day of the forecast, each period’s budget and each simulation is what the combined refund gave${filed ? ', once filed too' : ''}`, async () => {
  const docsWith = change => demoDocs(docs => { change(docs); docs['taxes/2026/inputs'].filed = filed; });
  const old = await MCP.stateOf(docsWith(asItWas), D.series, TODAY), now = await MCP.stateOf(docsWith(() => {}), D.series, TODAY);
  assert.deepStrictEqual([old, now].map(P => P.S.events.filter(e => e.source === SOURCE).length), [1, 2]);
  const { F } = old.timeline(), G = now.timeline().F;
  assert.strictEqual(F.until, G.until);
  assert.ok(F.items.some(x => /tax refund/.test(x.label) && x.amount > 0), 'the refund is in the forecast');
  for (let d = B.addDays(TODAY, 1); d <= F.until; d = B.addDays(d, 1)) assert.deepStrictEqual(FC.on(G, d), FC.on(F, d), d);
  const budgets = P => P.periods().map(p => { const A = P.analyzePeriod(p); return [p.id, A.endCash, A.totals, A.incoming.reduce((a, x) => a + B.stillToCome(x), 0)]; });
  assert.deepStrictEqual(budgets(now), budgets(old));
  const lows = P => { const C = P.flowModel(Demo.FLOW_ID).C; return [C.none.sum.low, C.none.tax.refund, C.none.tax.refundOn, ...C.order.map(k => C.paths[k].after.low)]; };
  assert.deepStrictEqual(lows(now).map(x => (x && x.source ? x.amount : x)), lows(old).map(x => (x && x.source ? x.amount : x)));
  assert.strictEqual(!!lows(now)[2], !!filed);
  const years = P => Object.values(P.S.models[Demo.SIM_ID].sims).map(s => s.annual.map(y => y.endNW));
  assert.ok(years(now).flat().length > 5);
  assert.deepStrictEqual(years(now), years(old));
});

test('opening Pepper splits a saved combined refund once, on every page, and leaves every other document as it was', async () => {
  const store = await lately(), legacy = {};
  for (const k of ['plans/events', 'taxes/2026/estimate', 'budgets/periods']) legacy[k] = await docOf(store, k);
  asItWas(legacy);
  Object.assign(legacy['plans/events'].plan.events.find(e => e.id === 'tr'), { date: '2027-03-22' });
  const period = legacy['budgets/periods'].plan.periods[0];
  period.eventNotes = { tr: { received: true } };
  await put(store, 'plans/events', legacy['plans/events']);
  await put(store, 'budgets/periods', legacy['budgets/periods']);
  const all = async () => Object.fromEntries(Object.entries(await store.getDocs()).filter(([k]) => !/^(plans\/events|budgets\/periods)$/.test(k)));
  const before = await all(), T1 = await hubTab({ store, hash: '#budget' });
  await T1.quiet();
  const tax = (await docOf(store, 'plans/events')).plan.events.filter(e => e.source === SOURCE);
  assert.deepStrictEqual(tax.map(e => [e.id, e.date]), [['tr', '2027-03-22'], ['tax-ny', '2027-03-22']]);
  assert.deepStrictEqual(tax[1].carried, { [period.id]: { received: true } });
  assert.deepStrictEqual((await docOf(store, 'budgets/periods')).plan.periods[0], period, 'the mark stays where it was made');
  assert.deepStrictEqual(await all(), before);
  assert.strictEqual(T1.net.requests.filter(q => q === 'PUT /api/data/plans/events').length, 1);
  await sameAsFresh(T1, store, 'after the split');
  const again = await hubTab({ store, hash: '#taxes' });
  assert.ok(!again.net.requests.some(q => /^PUT .*plans\/events/.test(q)), 'and opening it again saves nothing');
  assert.ok(!again.view().includes('older estimate'));
  const mine = await docOf(store, 'plans/events');
  Object.assign(mine.plan.events.find(e => e.id === 'tax-ny'), { amount: 350, kind: 'in' });
  await put(store, 'plans/events', mine);
  const typed = await hubTab({ store, hash: '#taxes' }), ny = async () => (await docOf(store, 'plans/events')).plan.events.find(e => e.id === 'tax-ny').amount;
  assert.ok(typed.view().includes('Plan has a figure you typed') && typed.view().includes('Use the estimate'));
  assert.strictEqual(await ny(), 350, 'opening Pepper leaves a typed amount alone');
  await typed.since(() => typed.drawnWith().ctx.applyTaxToPlan(typed.drawnWith().ctx.taxResult(2026)));
  assert.notStrictEqual(await ny(), 350);
  assert.ok(!typed.view().includes('figure you typed'));
});

const README_READS_BACK = /--command "(SELECT body FROM revisions [^\n]+)"\n/;
const onCombined = async versioned => {
  const store = await lately(), legacy = { 'plans/events': await docOf(store, 'plans/events'), 'taxes/2026/estimate': await docOf(store, 'taxes/2026/estimate') };
  asItWas(legacy);
  if (!versioned) delete legacy['plans/events'].savedAt;
  await store.putDoc('plans/events', JSON.stringify(legacy['plans/events']), {});
  return { store, was: legacy['plans/events'].plan.events, stored: async () => (await docOf(store, 'plans/events')).plan.events };
};
for (const versioned of [true, false]) test(`two pages opened at the same moment split a combined refund once, as one page alone does${versioned ? '' : ', on a plan saved before plans had versions'}`, async () => {
  const alone = await onCombined(versioned), { store, was, stored } = await onCombined(versioned);
  await hubTab({ store: alone.store, hash: '#budget' });
  let arrived = 0, letGo;
  const both = new Promise(yes => { letGo = yes; }), held = async (method, key) => { if (method !== 'PUT' || key !== 'plans/events') return; if (++arrived === 2) letGo(); await both; };
  const pages = await Promise.all(['#budget', '#taxes'].map(hash => hubTab({ store, hash, before: held })));
  for (const T of pages) await T.quiet();
  const turnedDown = T => T.net.refused.filter(k => k === 'plans/events').length;
  assert.strictEqual(arrived, 2, 'both pages tried to save the split, once each');
  assert.deepStrictEqual(pages.map(turnedDown).sort(), [0, 1], 'and one of them was refused');
  const now = await stored(), others = events => events.filter(e => e.source !== SOURCE);
  assert.deepStrictEqual(now, await alone.stored());
  assert.deepStrictEqual(now.filter(e => e.source === SOURCE).map(e => e.id), ['tr', 'tax-ny']);
  assert.deepStrictEqual(others(now), others(was));
  for (const T of pages) { T.net.before = null; await sameAsFresh(T, store, 'after both opened'); }
  const refused = pages.find(turnedDown);
  await refused.go('#budget');
  await refused.since(() => refused.W.BudgetPage.edit(refused.drawnWith().budget, E => E.add(refused.drawnWith().ctx.summary().period, true, { label: 'Bike repair', amount: 45, date: TODAY })));
  const later = await stored();
  assert.deepStrictEqual(later.filter(e => e.label !== 'Bike repair'), now);
  assert.strictEqual(later.length, now.length + 1, 'the refused page still saves what you change next');
  const [, sql] = README_READS_BACK.exec(fs.readFileSync(path.join(root, 'README.md'), 'utf8'));
  const { results } = await store.db.prepare(sql.replaceAll('\\"', '"')).all();
  assert.deepStrictEqual(results.map(r => JSON.parse(r.body).plan.events), [was], 'the README’s command reads back the plan as it was before the split');
});
