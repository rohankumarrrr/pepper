'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const root = path.join(__dirname, '..');
const X = require(path.join(root, 'core', 'expenses.js'));
const CH = require(path.join(root, 'api', 'chores.js'));
const { problems, EXPENSE_SHAPE } = require(path.join(root, 'api', 'shapes.js'));

const TODAY = '2026-12-10', COLUMNS = Object.keys(X.COLUMNS);
const copy = v => JSON.parse(JSON.stringify(v));
const option = (id, price, more) => Object.assign({ id, title: `Option ${id}` }, price == null ? {} : { price }, more);
const bought = (amount, more) => ({ paid: Object.assign({ amount, date: '2026-12-01', by: 'you' }, more) });
const PARTS = {
  'an unpriced idea': [{}, 'idea', 0],
  'an idea with a price kept': [{ idea: true, guess: 90, options: [option('a', 80)] }, 'idea', 0],
  'a guess': [{ guess: 90 }, 'guess', 90],
  'a guess a day': [{ guess: 20, per: 'day' }, 'guess', 80],
  'a guess with one option': [{ guess: 90, options: [option('a', 80)] }, 'guess', 90],
  'a guess with an unpriced option': [{ guess: 90, options: [option('a', null)] }, 'guess', 90],
  'a guess with two options': [{ guess: 90, options: [option('a', 80), option('b', 100)] }, 'guess', 90],
  'a picked option': [{ guess: 90, options: [option('a', 80), option('b', 100)], pick: 'b' }, 'picked', 100],
  'a booked part': [Object.assign({ guess: 90, options: [option('a', 80)], pick: 'a' }, bought(75)), 'booked', 75],
  'a booked part with nothing else': [bought(75), 'booked', 75],
  'a part its charge paid': [Object.assign({ guess: 90, options: [option('a', 80)], pick: 'a' }, bought(75, { by: 'agent', tx: 't1', key: 'other' })), 'paid', 75],
  'a part paid by hand': [Object.assign({ guess: 90 }, bought(75, { settled: true })), 'paid', 75],
  'a part you already have': [{ guess: 90, have: true }, 'paid', 0],
};
const planWith = (facts, kind) => ({ name: 'Trip', kind: kind || 'trip', event: 'trip', start: '2027-02-04', end: '2027-02-07', match: ['events/Travel'], unplanned: { amount: 60 }, extras: { tax: 0, shipping: 0 },
  items: [{ id: 'first', name: 'First', guess: 10 }, Object.assign({ id: 'part', name: 'Part' }, copy(facts)), { id: 'last', name: 'Last', guess: 30 }] });
const partOf = P => P.items.find(it => it.id === 'part');
const answerFor = (P, ask) => (ask.ask === 'option' ? { option: partOf(P).options[1].id } : { amount: ask.amount == null ? 42 : ask.amount });

test('every kind of part lands in every column, asking only when its price or its option isn\'t known', () => {
  let drops = 0;
  for (const [what, [facts, from, amount]] of Object.entries(PARTS)) {
    assert.strictEqual(X.columnOf(facts), from, what);
    assert.strictEqual(X.amountOf(planWith(facts), facts), amount, `${what} counts $${amount}`);
    for (const to of COLUMNS) {
      const P = planWith(facts), was = copy(P), said = `${what} dropped on ${to}`;
      let ask = X.moveTo(P, 'part', to, { today: TODAY });
      if (ask) {
        assert.deepStrictEqual(P, was, `${said} asks before it changes anything`);
        ask = X.moveTo(P, 'part', to, Object.assign({ today: TODAY }, answerFor(P, ask)));
      }
      assert.strictEqual(ask, null, `${said} lands once you answer`);
      assert.strictEqual(X.columnOf(partOf(P)), to, said);
      assert.deepStrictEqual(problems(EXPENSE_SHAPE, P), [], `${said} saves a plan Pepper accepts`);
      const S = X.summary(P), it = S.items.find(z => z.id === 'part');
      assert.strictEqual(S.expected, Math.round((10 + 30 + 60 + it.amount) * 100) / 100, `${said}: the plan's total`);
      if (to === 'idea') assert.strictEqual(it.amount, 0, `${said} counts nothing`);
      if (from === to) assert.deepStrictEqual(P, was, `${said} changes nothing`);
      assert.deepStrictEqual(X.merge3(P.items, was.items, P.items), was.items, `${said}, undone`);
      drops++;
    }
  }
  assert.strictEqual(drops, Object.keys(PARTS).length * COLUMNS.length);
});

const dropped = (facts, to, o) => { const P = planWith(facts), ask = X.moveTo(P, 'part', to, Object.assign({ today: TODAY }, o)); return { P, ask, it: partOf(P), counts: X.amountOf(P, partOf(P)) }; };

test('dropping a part on Idea keeps its price and options, and Guess brings them back', () => {
  const facts = { guess: 90, options: [option('a', 80), option('b', 100)] };
  const { P, it } = dropped(facts, 'idea');
  assert.deepStrictEqual([it.guess, it.options, it.idea], [90, facts.options, true]);
  assert.strictEqual(X.summary(P).items.find(z => z.id === 'part').maybe, 90, 'what it would cost still shows');
  assert.strictEqual(X.moveTo(P, 'part', 'guess', { today: TODAY }), null);
  assert.deepStrictEqual(partOf(P), Object.assign({ id: 'part', name: 'Part' }, facts));
});

test('no drop records a payment you didn\'t enter, unless the part has a picked price', () => {
  for (const to of ['booked', 'paid']) {
    for (const what of ['an unpriced idea', 'an idea with a price kept', 'a guess', 'a guess a day', 'a guess with one option', 'a guess with two options']) {
      const { ask, it } = dropped(PARTS[what][0], to);
      assert.strictEqual(ask && ask.ask, 'amount', `${what} dropped on ${to}`);
      assert.ok(!it.paid, `${what} has no payment before you save one`);
    }
    const { ask, it } = dropped(PARTS['a picked option'][0], to);
    assert.strictEqual(ask, null);
    assert.strictEqual(it.paid.amount, 100, 'the picked price, as the tick does');
    assert.strictEqual(it.paid.date, TODAY);
  }
  assert.strictEqual(dropped(PARTS['a guess'][0], 'paid').ask.amount, 90, 'your guess is filled in');
  assert.strictEqual(dropped(PARTS['a guess with one option'][0], 'booked').ask.amount, 80, 'or your only option');
  assert.strictEqual(dropped(PARTS['an unpriced idea'][0], 'booked').ask.amount, null, 'or nothing, when there\'s no price');
});

test('Picked takes your only option, asks which of several, and turns a guess into the pick', () => {
  assert.strictEqual(dropped(PARTS['a guess with one option'][0], 'picked').it.pick, 'a');
  assert.deepStrictEqual(dropped(PARTS['a guess with two options'][0], 'picked').ask, { ask: 'option' });
  assert.deepStrictEqual(dropped({}, 'picked').ask, { ask: 'price', amount: null });
  assert.strictEqual(dropped({ guess: 90, options: [option('a', null)] }, 'picked', { amount: 85 }).it.options[0].price, 85, 'your answer prices the option');
  const { P, it, counts } = dropped(PARTS['a guess a day'][0], 'picked');
  assert.strictEqual(counts, 80, 'a daily guess is picked at what it comes to');
  assert.strictEqual(it.options.length, 1);
  X.moveTo(P, 'part', 'guess', { today: TODAY });
  assert.deepStrictEqual(partOf(P), { id: 'part', name: 'Part', guess: 20, per: 'day', options: [] }, 'the option Pepper made goes with the pick');
});

test('leaving Booked or Paid takes the payment off, and what a friend pays back with it', () => {
  for (const what of ['a booked part', 'a part its charge paid', 'a part paid by hand', 'a part you already have']) for (const to of ['idea', 'guess', 'picked']) {
    const { it } = dropped(Object.assign({}, PARTS[what][0], { payback: { amount: 20 } }), to);
    assert.deepStrictEqual([it.paid, it.payback, it.have], [undefined, undefined, undefined], `${what} dropped on ${to}`);
  }
  const back = dropped(PARTS['a part its charge paid'][0], 'booked').it.paid;
  assert.deepStrictEqual(back, { amount: 75, date: '2026-12-01', by: 'you' }, 'Paid to Booked keeps the amount and lets the charge go');
});

test('a drop lands above the card it was let go over, and the rest keep their order', () => {
  const P = planWith({ guess: 90 }), ids = () => P.items.map(it => it.id).join(' ');
  X.moveTo(P, 'part', 'guess', { before: 'first' });
  assert.strictEqual(ids(), 'part first last');
  X.moveTo(P, 'part', 'guess', { before: null });
  assert.strictEqual(ids(), 'first last part');
  X.moveTo(P, 'last', 'guess', { before: 'first' });
  assert.strictEqual(ids(), 'last first part');
  const was = copy(P);
  X.moveTo(P, 'last', 'guess', { before: 'first' });
  assert.deepStrictEqual(P, was, 'let go where it was, it changes nothing');
  X.moveTo(P, 'part', 'idea', { before: null });
  X.moveTo(P, 'first', 'idea', { before: 'part' });
  assert.deepStrictEqual(P.items.filter(it => X.columnOf(it) === 'idea').map(it => it.id), ['first', 'part']);
});

test('Undo takes back the move and nothing else: an edit made since stays, and so does an order changed elsewhere', () => {
  const was = planWith({ guess: 90 }), P = copy(was);
  X.moveTo(P, 'part', 'booked', { today: TODAY, amount: 85, before: null });
  X.moveTo(P, 'part', 'booked', { before: 'first' });
  const after = copy(P);
  partOf(P).name = 'Renamed since';
  P.items.find(it => it.id === 'last').guess = 35;
  const undone = X.merge3(after.items, was.items, P.items);
  assert.deepStrictEqual(undone.map(it => it.id), ['first', 'part', 'last']);
  assert.deepStrictEqual(undone[1], { id: 'part', name: 'Renamed since', guess: 90 });
  assert.strictEqual(undone[2].guess, 35);
  const elsewhere = [after.items[2], after.items[0], after.items[1]];
  assert.deepStrictEqual(X.merge3(after.items, was.items, elsewhere).map(it => it.id), elsewhere.map(it => it.id));
});

test('editing a payment keeps the charge it\'s linked to and the word that it\'s paid', () => {
  const linked = { amount: 75, date: '2026-12-01', by: 'you', tx: 't1', key: 'other' };
  assert.strictEqual(X.columnOf({ paid: X.paidWith(linked, { amount: 70, date: '2026-12-02', key: 'other' }) }), 'paid');
  assert.strictEqual(X.columnOf({ paid: X.paidWith({ amount: 75, date: '2026-12-01', by: 'you', settled: true }, { amount: 70, date: '2026-12-01' }) }), 'paid');
  assert.strictEqual(X.columnOf({ paid: X.paidWith({ amount: 75, date: '2026-12-01', by: 'you' }, { amount: 70, date: '2026-12-01' }) }), 'booked');
});

const CHARGE = { id: 't1', date: '2026-12-02', amount: 82.4, name: 'IKEA PORTLAND', key: 'events/Travel', pending: false };
const LATER = { id: 'later', date: '2026-12-05', amount: 9, name: 'CAFE', key: 'other', pending: false };
function pulls(facts) {
  const P = planWith(Object.assign({ guess: 80, options: [option('a', 80, { store: 'IKEA', addedAt: '2026-11-20' })] }, facts), 'project');
  let doc = { savedAt: 's0', plan: P }, state = null;
  const io = { log() {}, loadMatched: async () => state, saveMatched: async s => { state = copy(s); }, call: async (m, p, body) => { if (m === 'GET') return copy(doc); doc = copy(body); } };
  return { pull: (...list) => CH.matchPurchases(list.length ? list : [CHARGE, LATER], { 'expenses/trip': JSON.stringify(doc) }, io), plan: () => doc.plan, part: () => partOf(doc.plan),
    move: (to, o) => assert.strictEqual(X.moveTo(doc.plan, 'part', to, Object.assign({ today: '2026-12-03' }, o)), null), set: items => { doc.plan.items = items; } };
}
const linkedTo = B => (B.part().paid || {}).tx || null;

test('a card dragged out of Paid stays out: later pulls never match its charge again', async () => {
  for (const to of ['idea', 'guess', 'picked', 'booked']) {
    const B = pulls({ pick: 'a' });
    await B.pull();
    assert.strictEqual(X.columnOf(B.part()), 'paid', 'its charge posted');
    B.move(to);
    for (let k = 0; k < 3; k++) await B.pull();
    assert.strictEqual(X.columnOf(B.part()), to, `dragged to ${to}`);
    if (to === 'booked' || to === 'picked') continue;
    B.move('picked');
    await B.pull();
    assert.strictEqual(X.columnOf(B.part()), 'picked', `back from ${to}, the charge you took off isn't taken again`);
  }
});

test('a card dragged to Paid by hand takes its real charge when it posts, and keeps what you entered', async () => {
  const B = pulls({ pick: 'a' });
  B.move('paid', { amount: 80 });
  await B.pull(LATER);
  assert.deepStrictEqual(B.part().paid, { amount: 80, date: '2026-12-03', by: 'you', settled: true }, 'nothing has posted yet');
  await B.pull();
  assert.strictEqual(linkedTo(B), 't1');
  assert.strictEqual(B.part().paid.amount, 80);
  assert.strictEqual(X.columnOf(B.part()), 'paid');
  await B.pull();
  assert.strictEqual(B.plan().items.filter(it => (it.paid || {}).tx === 't1').length, 1);
});

test('dragged out of Paid and back in, a part takes its charge again instead of counting beside it', async () => {
  for (const via of ['idea', 'guess', 'picked', 'booked']) {
    const B = pulls({ pick: 'a' });
    await B.pull();
    B.move(via);
    await B.pull();
    B.move('paid', { amount: 82.4 });
    if (!X.pickOf(B.part())) partOf(B.plan()).pick = 'a';
    await B.pull();
    assert.strictEqual(linkedTo(B), 't1', `out through ${via}`);
  }
});

test('Undo of a drag out of Paid keeps its charge, even after a pull has run', async () => {
  const B = pulls({ pick: 'a' }), HELD = Object.assign({}, CHARGE, { pending: true });
  await B.pull(HELD, LATER);
  const was = copy(B.plan().items);
  B.move('guess');
  const after = copy(B.plan().items);
  await B.pull(HELD, LATER);
  B.set(X.merge3(after, was, B.plan().items));
  for (let k = 0; k < 2; k++) await B.pull(HELD, LATER);
  assert.deepStrictEqual(B.plan().items, was);
  await B.pull(LATER);
  assert.strictEqual(X.columnOf(B.part()), 'picked', 'and Pepper still notices when the bank drops it');
});

test('a charge read before the drag isn\'t written over it', async () => {
  const P = planWith({ guess: 80, options: [option('a', 80, { store: 'IKEA', addedAt: '2026-11-20' })], pick: 'a' }, 'project'), now = copy(P);
  X.moveTo(now, 'part', 'idea', { today: TODAY });
  let saved = null;
  await CH.matchPurchases([CHARGE, LATER], { 'expenses/trip': JSON.stringify({ plan: P }) }, { log() {}, loadMatched: async () => null, saveMatched: async () => {}, call: async (m, p, body) => { if (m === 'GET') return { savedAt: 's1', plan: copy(now) }; saved = body; } });
  assert.strictEqual(saved, null);
});

const ikea = (id, price) => ({ id, title: `Option ${id}`, price, store: 'IKEA', addedAt: '2026-11-20' });
const charge = (id, amount, more) => Object.assign({ id, date: '2026-12-02', amount, name: 'IKEA PORTLAND', key: 'other', pending: false }, more);
function lounge(items, others) {
  const docs = new Map([['lounge', items]].concat(Object.entries(others || {})).map(([id, list]) => [id, { savedAt: 's0', plan: { name: id, kind: 'project', start: '2026-11-15', end: '2026-12-31', items: copy(list) } }]));
  let state = null, during = null;
  const io = { log() {}, loadMatched: async () => state, saveMatched: async s => { state = copy(s); }, call: async (m, p, body) => {
    const id = p.split('/').pop();
    if (during) { const f = during; during = null; f(); }
    if (m === 'GET') return copy(docs.get(id));
    docs.set(id, copy(body));
  } };
  const O = {
    pull: (...list) => CH.matchPurchases(list.concat(LATER), Object.fromEntries([...docs].map(([id, d]) => [`expenses/${id}`, JSON.stringify(d)])), io),
    pulls: async (...list) => { for (let k = 0; k < 3; k++) await O.pull(...list); },
    plan: () => docs.get('lounge').plan, part: (id, plan) => docs.get(plan || 'lounge').plan.items.find(it => it.id === id),
    move: (id, to, o) => assert.strictEqual(X.moveTo(O.plan(), id, to, Object.assign({ today: '2026-12-03' }, o)), null), during: f => { during = f; },
    tx: (id, plan) => (O.part(id, plan).paid || {}).tx || null, column: id => X.columnOf(O.part(id)),
  };
  return O;
}
const sofa = more => Object.assign({ id: 'sofa', name: 'Sofa', guess: 90, options: [ikea('a', 80)], pick: 'a' }, more);

test('a payment corrected before parts remembered their charge still keeps that charge from every other plan', () => {
  const plan = (id, item) => ({ id, plan: { name: id, kind: 'project', start: '2026-11-15', end: '2026-12-31', items: [item] } });
  const corrected = plan('lounge', sofa({ paid: { amount: 75, date: '2026-12-02', by: 'you', key: 'other' } })), table = plan('flat', { id: 'table', name: 'Table', options: [ikea('t', 80)], pick: 't' });
  assert.deepStrictEqual(CH.findMatches([charge('t1', 80)], [corrected, table], { 'lounge/sofa': { rejected: [], tx: 't1' } }).matches, []);
});

test('paid by hand at its picked price, a part takes the charge that posts with tax on top, as it would have if left alone', async () => {
  for (const to of ['picked', 'booked', 'paid']) {
    const B = lounge([sofa()]);
    if (to !== 'picked') B.move('sofa', to);
    await B.pull(charge('t1', 86.4));
    assert.strictEqual(B.tx('sofa'), 't1', to);
  }
});

test('in and out of Paid any number of times, a part has its charge in Paid and none outside it', async () => {
  const B = lounge([sofa()]);
  await B.pull(charge('t1', 86.4));
  for (const to of ['picked', 'paid', 'picked', 'paid', 'booked', 'paid', 'picked']) {
    B.move('sofa', to);
    await B.pulls(charge('t1', 86.4));
    assert.deepStrictEqual([B.column('sofa'), B.tx('sofa')], [to, to === 'paid' ? 't1' : null], `dragged to ${to}`);
  }
});

test('taken out through Guess, a part with two options takes its charge back when you say it\'s paid', async () => {
  const B = lounge([sofa({ options: [ikea('a', 80), ikea('b', 120)] })]);
  await B.pull(charge('t1', 80));
  B.move('sofa', 'guess');
  await B.pull(charge('t1', 80));
  B.move('sofa', 'paid', { amount: 80 });
  await B.pull(charge('t1', 80));
  assert.strictEqual(B.tx('sofa'), 't1');
});

test('a guess paid by hand with no store takes the one charge of exactly that amount, near that day, that no other part\'s store claims', async () => {
  const guess = { id: 'rug', name: 'Rug', guess: 80 }, linked = async (c, more) => { const B = lounge([guess].concat(more || [])); B.move('rug', 'paid', { amount: 80 }); await B.pull(c); return B; };
  assert.strictEqual((await linked(charge('t1', 80))).tx('rug'), 't1');
  assert.strictEqual((await linked(charge('t1', 80.01))).tx('rug'), null, 'a cent off is another purchase');
  assert.strictEqual((await linked(charge('t1', 80, { date: '2026-11-16' }))).tx('rug'), null, 'more than two weeks before');
  const B = await linked(charge('t1', 80), [sofa()]);
  assert.deepStrictEqual([B.tx('rug'), B.tx('sofa')], [null, 't1'], 'the part picked at that store comes first');
});

test('one order that paid two parts pays the one dragged out and back again, and never more than it was for', async () => {
  const parts = () => [{ id: 'lamp', name: 'Lamp', options: [ikea('a', 30)], pick: 'a' }, { id: 'shelf', name: 'Shelf', options: [ikea('b', 50)], pick: 'b' }], order = charge('t1', 80);
  const B = lounge(parts());
  await B.pull(order);
  assert.deepStrictEqual([B.tx('lamp'), B.tx('shelf')], ['t1', 't1']);
  B.move('lamp', 'picked');
  await B.pull(order);
  B.move('lamp', 'paid');
  await B.pull(order);
  assert.deepStrictEqual([B.tx('lamp'), B.tx('shelf')], ['t1', 't1']);
  B.move('lamp', 'picked');
  B.part('shelf').paid.amount = 80;
  B.move('lamp', 'paid');
  await B.pull(order);
  assert.strictEqual(B.tx('lamp'), null, 'the shelf has all of it now');
});

test('a charge matched to the wrong part goes to the right one: drag the wrong one out and the right one to Paid', async () => {
  const B = lounge([sofa(), { id: 'chair', name: 'Chair', guess: 84, options: [ikea('c', 84)] }]);
  await B.pull(charge('t1', 84));
  assert.strictEqual(B.tx('sofa'), 't1');
  B.move('sofa', 'picked');
  B.move('chair', 'paid', { amount: 84 });
  await B.pulls(charge('t1', 84));
  assert.deepStrictEqual([B.tx('sofa'), B.tx('chair')], [null, 't1']);
});

test('two parts at one price, both dragged to Paid, take a charge each when both post at once', async () => {
  const B = lounge([sofa(), sofa({ id: 'other', name: 'Other sofa' })]);
  B.move('sofa', 'paid');
  B.move('other', 'paid');
  await B.pull(charge('t1', 80), charge('t2', 80));
  assert.deepStrictEqual([B.tx('sofa'), B.tx('other')].sort(), ['t1', 't2']);
});

test('Undo of a drag to Paid refuses nothing, even after its charge was linked', async () => {
  const B = lounge([sofa()]), was = copy(B.plan().items);
  B.move('sofa', 'paid');
  const after = copy(B.plan().items);
  await B.pull(charge('t1', 80));
  assert.strictEqual(B.tx('sofa'), 't1');
  B.plan().items = X.merge3(after, was, B.plan().items);
  assert.deepStrictEqual(B.plan().items, was);
  await B.pull(charge('t1', 80));
  assert.deepStrictEqual(B.part('sofa').paid, { amount: 80, date: '2026-12-02', by: 'agent', tx: 't1', key: 'other' }, 'the next pull matches it like any other picked part');
});

test('a drop that lands while a pull is matching the same part costs it nothing', async () => {
  for (const [first, then] of [['booked', null], ['paid', null], ['idea', 'picked']]) {
    const B = lounge([sofa()]);
    B.during(() => B.move('sofa', first));
    await B.pull(charge('t1', 80));
    assert.deepStrictEqual([B.column('sofa'), B.tx('sofa')], [first, null], 'the drop stands');
    if (then) B.move('sofa', then);
    await B.pull(charge('t1', 80));
    assert.strictEqual(B.tx('sofa'), 't1', `dropped on ${first}${then ? `, then ${then}` : ''}`);
  }
});

test('a question about price asks in the part\'s own unit, before tax, and answering it as filled in changes no total', () => {
  const at = (facts, to, extras) => { const P = planWith(facts, extras ? 'project' : 'trip'); if (extras) P.extras = extras; const ask = X.moveTo(P, 'part', to, { today: TODAY }); return { ask, counts: a => { X.moveTo(P, 'part', to, Object.assign({ today: TODAY }, a, { amount: ask.amount })); return X.amountOf(P, partOf(P)); } }; };
  const transit = at({ guess: 20, per: 'day', options: [option('a', null)] }, 'picked');
  assert.deepStrictEqual(transit.ask, { ask: 'price', amount: 80 }, 'an option is priced whole, not by the day');
  assert.strictEqual(transit.counts(), 80);
  const tickets = at(Object.assign({ qty: 3 }, bought(90)), 'guess');
  assert.deepStrictEqual(tickets.ask, { ask: 'price', amount: 30, unit: 'each' });
  assert.strictEqual(tickets.counts(), 90);
  const food = at(Object.assign({ per: 'day' }, bought(80)), 'guess');
  assert.deepStrictEqual(food.ask, { ask: 'price', amount: 20, unit: 'day' });
  assert.strictEqual(food.counts(), 80);
  const taxed = at(bought(90), 'guess', { tax: 10, shipping: 0 });
  assert.strictEqual(taxed.ask.amount, 81.82);
  assert.strictEqual(taxed.counts(), 90);
});

test('choosing an option with no price asks for it instead of picking the part at $0', () => {
  const facts = { guess: 90, options: [option('a', null), option('b', null)] };
  assert.deepStrictEqual(dropped(facts, 'picked', { option: 'b' }).ask, { ask: 'price', amount: 90 });
  const { it, counts } = dropped(facts, 'picked', { option: 'b', amount: 85 });
  assert.deepStrictEqual([it.pick, it.options[1].price, counts], ['b', 85, 85]);
});

test('one charge for two parts pays both, whichever of them you had already put in Paid or Booked', async () => {
  const parts = () => [sofa(), { id: 'lamp', name: 'Lamp', options: [ikea('l', 30)], pick: 'l' }];
  for (const to of [['picked', 'picked'], ['paid', 'paid'], ['paid', 'picked'], ['booked', 'paid'], ['booked', 'booked']]) {
    const B = lounge(parts());
    ['sofa', 'lamp'].forEach((id, k) => { if (to[k] !== 'picked') B.move(id, to[k]); });
    await B.pull(charge('t1', 110));
    assert.deepStrictEqual([B.tx('sofa'), B.tx('lamp'), B.part('sofa').paid.amount, B.part('lamp').paid.amount], ['t1', 't1', 80, 30], to.join(' and '));
  }
});

test('a part you marked yourself never blurs a match Pepper would have made without it', async () => {
  const lamp = { id: 'lamp', name: 'Lamp', options: [ikea('l', 30)], pick: 'l' }, spare = sofa({ id: 'spare', name: 'Spare sofa', paid: { amount: 80, date: '2026-12-02', by: 'you' } });
  const B = lounge([sofa(), lamp, spare]);
  await B.pull(charge('t1', 110));
  assert.deepStrictEqual([B.tx('sofa'), B.tx('lamp'), B.tx('spare')], ['t1', 't1', null], 'the parts still to pay take the order first');
  const C = lounge([sofa()]);
  C.move('sofa', 'booked');
  await C.pull(charge('t1', 80.4), charge('t2', 87));
  assert.strictEqual(C.tx('sofa'), 't1', 'a charge for what you booked beats one that needs tax to fit');
});
