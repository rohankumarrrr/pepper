const test = require('node:test');
const assert = require('node:assert');
const { SIM, FLOW, DAY, DAY_BEFORE, EDITS, charge, stored, lately, everything, docOf, put, stampOf, decidedToSell, hubTab, until, plain, sameAsFresh } = require('./helpers/live.js');

const HUB = 'GET /api/hub';
const taxed = async (store, n) => Object.assign(await docOf(store, 'profile/assumptions'), { savedAt: stampOf(n), salesTax: n });

test('a save beside someone else’s brings theirs too', async () => {
  const store = await everything(), T = await hubTab({ store, hash: '#taxes' });
  const both = await T.since(async () => { T.net.mute = true; await put(store, 'profile/assumptions', await taxed(store, 10)); EDITS['a tax figure'].edit(T, 1450); });
  assert.ok(both.requests.filter(r => r === HUB).length <= 2, both.requests.join(', '));
  assert.strictEqual(T.S.assumptions.salesTax, 10);
  await sameAsFresh(T, store, 'after a save beside someone else’s');
});

test('a page opened while a save is still being read back edits what is on screen: no false “Changed elsewhere”, and the refund follows', async () => {
  for (const [page, value] of [['a budget line', 176], ['a tax figure', 6100]]) {
    const store = await lately(), T = await hubTab({ store, hash: '#plans/gifts' }), { on, key, edit } = EDITS[page];
    const refund = async () => (await docOf(store, 'plans/events')).plan.events.find(e => e.id === 'tr').amount, was = await refund();
    EDITS['a plan'].edit(T, 298);
    let answer;
    const waits = new Promise(yes => { answer = yes; });
    await new Promise(yes => { T.net.beforeHub = () => { yes(); return waits; }; });
    T.net.beforeHub = null;
    T.W.location.hash = on; T.R.H.route();
    answer();
    await T.quiet();
    for (const v of [value, value + 40]) { const read = edit(T, v); await T.quiet(); assert.strictEqual(read(await stored(store, key)), v, page); }
    assert.deepStrictEqual([T.net.refused, T.status().dataset.s], [[], 'saved'], page);
    if (page === 'a tax figure') assert.notStrictEqual(await refund(), was, 'the refund in the plan');
    await sameAsFresh(T, store, `after ${page}`);
  }
});

test('an edit made while an earlier save is being read back is kept', async () => {
  for (const what of ['a budget line', 'an expense on Budget', 'a cash-flow setting', 'a tax figure', 'a plan']) {
    const store = await lately(), { on, key, edit } = EDITS[what], T = await hubTab({ store, hash: on });
    const first = edit(T, 164);
    await until(`${what}: the first save`, () => T.net.requests.includes(`PUT /api/data/${key}`));
    const second = edit(T, 172);
    await T.quiet();
    assert.strictEqual(second(await stored(store, key)), 172, what);
    if (what === 'an expense on Budget') assert.strictEqual(first(await stored(store, key)), 164, what);
    assert.deepStrictEqual(T.net.refused, [], what);
    await sameAsFresh(T, store, `after two changes to ${what}`);
  }
});

test('an edit made while the page loads everything again, as it does after a bank is connected, is kept with the one after it', async () => {
  for (const what of ['an expense on Budget', 'a budget line']) {
    const store = await lately(), { on, key, edit } = EDITS[what], T = await hubTab({ store, hash: on });
    let answer;
    const waits = new Promise(yes => { answer = yes; });
    T.net.beforeHub = () => waits;
    const reload = T.drawnWith().ctx.reload(), first = edit(T, 164);
    answer();
    await reload;
    T.net.beforeHub = null;
    const second = edit(T, 172);
    await T.quiet();
    const saved = await stored(store, key);
    assert.strictEqual(second(saved), 172, what);
    if (what === 'an expense on Budget') assert.strictEqual(first(saved), 164, what);
    assert.deepStrictEqual(T.net.refused, [], what);
    await sameAsFresh(T, store, `after ${what} during a reload`);
  }
});

test('a charge filed before Pepper’s data has loaded is saved without an error, and shows once it has', async () => {
  const store = await lately(), T = await hubTab({ store, hash: '#transactions', whileLoading: W => W.ReviewCard.save(charge, 'groceries') });
  assert.strictEqual((await docOf(store, 'budgets/txn-overrides')).overrides[charge.id].key, 'groceries');
  assert.strictEqual(T.S.hubDocs['budgets/txn-overrides'].overrides[charge.id].key, 'groceries');
  await sameAsFresh(T, store, 'after a charge was filed while it loaded');
});

test('a tax figure you save moves the version, and another open page shows it', async () => {
  const store = await lately(), T = await hubTab({ store, hash: '#taxes' }), other = await hubTab({ store, hash: '#taxes' }), before = await store.hubAt();
  const read = EDITS['a tax figure'].edit(T, 3075);
  await T.quiet();
  assert.strictEqual(read(await stored(store, 'taxes/2026/inputs')), 3075);
  assert.notStrictEqual(await store.hubAt(), before);
  const heard = await other.since(async () => other.tell(['taxes/2026/inputs']));
  assert.deepStrictEqual(heard.requests, [HUB]);
  assert.strictEqual(other.S.tax['2026'].inputs.w2[0].federalWithheld, 3075);
  await sameAsFresh(other, store, 'after a tax figure saved on another page');
});

test('marking the return filed moves the planned sale on every page', async () => {
  const store = await lately();
  await decidedToSell(store);
  const T = await hubTab({ store, hash: '#taxes' }), sale = JSON.stringify(T.S.sales);
  await T.R.dom.getSel('#view').onchange({ target: { dataset: { txSlide: '' }, value: '100', closest: () => null } });
  await T.quiet();
  assert.notStrictEqual(JSON.stringify(T.S.sales), sale);
  for (const hash of ['#taxes', '#home', '#networth', '#networth/cashflow']) { await T.go(hash); await sameAsFresh(T, store, 'after the return was filed'); }
});

test('a change made elsewhere shows on the pages that read their own document: Bills and a simulation’s Notes', async () => {
  const store = await lately(), T = await hubTab({ store, hash: '#bills' }), doc = await docOf(store, 'budgets/bill-list');
  for (const name of ['Pottery class', 'Chess club']) {
    doc.bills[0].name = name;
    await put(store, 'budgets/bill-list', doc);
    await T.tell(['budgets/bill-list']);
    await T.quiet();
    assert.match(T.view(), new RegExp(name));
  }
  await T.go(`#sim/${FLOW}/notes`);
  await store.putDoc(`notes/${FLOW}`, 'Compare moving trucks', {});
  await T.tell([`notes/${FLOW}`]);
  await T.quiet();
  assert.match(T.R.shown('#sims-journal'), /Compare moving trucks/);
});

const STARTS = '2027-07-05';
const planned = async (store, now) => plain((await hubTab({ store, readOnly: true, now })).S.periods.plan.periods.find(p => p.start === STARTS).plans[0].budgets);
test('a period that starts today is saved from what the page has caught up on, never from what it held before', async () => {
  for (const [how, hide] of [['a tab nobody is looking at', true], ['a page that never heard of the change', false]]) {
    const store = await lately(), T = await hubTab({ store, now: DAY_BEFORE }), old = (await docOf(store, 'budgets/periods')).plan.periods.length;
    if (hide) T.see(false);
    T.net.mute = true;
    const before = await planned(store, DAY_BEFORE);
    await put(store, `plan/${SIM}`, { savedAt: '2027-07-04T18:00:00.000Z', plan: { options: { northwind: { expenses: { home: { nightlife: 90 }, city: { nightlife: 90 } } } } } });
    const want = await planned(store, DAY_BEFORE);
    assert.notDeepStrictEqual(want, before, 'the change moves what is planned');
    const over = await T.since(async () => { T.R.setNow(DAY_BEFORE + DAY); T.minute(); });
    if (hide) assert.deepStrictEqual(over.requests, [], 'nothing is read or saved while nobody is looking');
    if (hide) await T.since(async () => T.see(true));
    const { periods } = (await docOf(store, 'budgets/periods')).plan;
    assert.ok(periods.length > old, `${how}: the period is saved`);
    assert.deepStrictEqual(periods.find(p => p.start === STARTS).plans[0].budgets, want, how);
    await sameAsFresh(T, store, `${how}, the day after`, DAY_BEFORE + DAY);
  }
});

test('a page that can’t catch up when the day changes saves nothing, and does once it can', async () => {
  const store = await lately(), T = await hubTab({ store, now: DAY_BEFORE }), was = (await docOf(store, 'budgets/periods')).plan.periods.length;
  T.net.up = false;
  T.R.setNow(DAY_BEFORE + DAY);
  await T.since(async () => T.minute());
  assert.strictEqual((await docOf(store, 'budgets/periods')).plan.periods.length, was);
  T.net.up = true;
  await until('the period is saved', () => T.S.behind === null && T.net.requests.includes('PUT /api/data/budgets/periods'));
  await T.quiet();
  await sameAsFresh(T, store, 'after the network came back on the new day', DAY_BEFORE + DAY);
});
