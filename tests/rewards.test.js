const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const root = path.join(__dirname, '..');
const RW = require(path.join(root, 'core', 'rewards.js'));
const X = require(path.join(root, 'core', 'expenses.js'));
const AL = require(path.join(root, 'core', 'alerts.js'));

const pfc = (primary, detailed) => ({ primary, detailed });
const row = (o) => Object.assign({ transaction_id: o.id || Math.random().toString(36).slice(2), account_id: o.acct || 'card1', date: '2026-11-12', pending: false }, o);
const ACCOUNTS = [{ id: 'gold', bucket: 'card', statement: { closes: 18 } }, { id: 'sapphire', bucket: 'card', statement: { closes: 12 } }];
const PROGRAMS = [
  { id: 'amex', name: 'Amex', unit: 'points', card: 'gold', earn: 'amex-gold', cents: 1, how: 'through Amex Travel', transfer: { cents: 2, source: 'a valuation' }, readings: [{ on: '2026-11-16', balance: 52000 }] },
  { id: 'chase', name: 'Chase', unit: 'points', card: 'sapphire', earn: 'chase-sapphire-preferred', cents: 1, how: 'as cash back', readings: [{ on: '2026-11-16', balance: 8000, pending: -200 }] },
  { id: 'delta', name: 'SkyMiles', unit: 'miles', earn: 'skymiles', cents: 1, how: 'toward a fare', readings: [{ on: '2026-11-16', balance: 4000 }] },
];
const CREDIT = { id: 'dl-1', name: 'Delta credit', airline: 'Delta', amount: 900, travelBy: '2027-09-15' };

test('a Plaid row\'s kind: dining, bars, groceries, flights, fees, payments, cash advances, redemptions', () => {
  const gold = (id, amount, name, p, more) => row(Object.assign({ id, acct: 'card1', amount, name, pfc: p }, more));
  const sapphire = (id, amount, name, p, more) => row(Object.assign({ id, acct: 'card2', amount, name, pfc: p }, more));
  const rows = [
    gold('a', 20, 'Taco Place', pfc('FOOD_AND_DRINK', 'FOOD_AND_DRINK_RESTAURANT')),
    gold('b', 9, 'Corner Bar', pfc('FOOD_AND_DRINK', 'FOOD_AND_DRINK_BEER_WINE_AND_LIQUOR'), { category: ['Food and Drink', 'Restaurants'] }),
    gold('c', 9, 'Liquor Mart', pfc('FOOD_AND_DRINK', 'FOOD_AND_DRINK_BEER_WINE_AND_LIQUOR'), { category: ['Shops', 'Food and Beverage Store'] }),
    gold('d', 30, 'Grocer', pfc('FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES'), { category: ['Community', 'Government Departments and Agencies'] }),
    gold('e', 2, 'Soda', pfc('FOOD_AND_DRINK', 'FOOD_AND_DRINK_VENDING_MACHINES'), { category: ['Food and Drink', 'Restaurants'] }),
    gold('f', 300, 'DELTA 0067001', pfc('TRAVEL', 'TRAVEL_FLIGHTS'), { merchant_name: 'Delta Air Lines' }),
    gold('g', 60, 'ATM CASH ADVANCE', pfc('TRANSFER_OUT', 'TRANSFER_OUT_WITHDRAWAL')),
    gold('h', 12, 'CASH ADVANCE FEE', undefined, { category: ['Bank Fees'] }),
    gold('i', -95, 'Payment Thank You-Mobile', pfc('LOAN_PAYMENTS', 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT')),
    gold('j', -35.2, 'AMEX TRAVEL PAY WITH POINTS CREDIT', pfc('TRANSFER_IN', 'TRANSFER_IN_OTHER_TRANSFER_IN')),
    sapphire('k', 12, 'Pharmacy', pfc('MEDICAL', 'MEDICAL_PHARMACIES_AND_SUPPLEMENTS')),
    sapphire('l', -6, 'FOREIGN TRANSACTION FEE', pfc('BANK_FEES', 'BANK_FEES_FOREIGN_TRANSACTION_FEES')),
  ];
  const doc = RW.rowsDoc({ rows, from: '2026-07-01', cardOf: id => ({ card1: { id: 'gold', card: true }, card2: { id: 'sapphire', card: true } })[id] || null });
  const programs = PROGRAMS.map(p => Object.assign({}, p, { readings: [{ on: '2026-11-01', balance: 10000, pending: 0 }] }));
  const E = RW.estimate({ doc: { programs }, rows: doc, accounts: ACCOUNTS, expenses: [], today: '2026-11-20' });
  const seen = p => Object.fromEntries(p.recent.map(r => [r.name, [r.kind, r.points]]));
  const [amex, chase, delta] = E.programs;
  assert.deepStrictEqual(seen(amex), {
    'Taco Place': ['Restaurants', 80], 'Corner Bar': ['Restaurants', 36], 'Liquor Mart': ['Everything else', 9], Grocer: ['Supermarkets', 120], Soda: ['Everything else', 2],
    'Delta Air Lines': ['Flights', 900], 'ATM CASH ADVANCE': ['A cash advance', 0], 'CASH ADVANCE FEE': ['A fee', 0], 'Payment Thank You-Mobile': ['A card payment', 0], 'AMEX TRAVEL PAY WITH POINTS CREDIT': ['Points spent', -3520],
  });
  assert.deepStrictEqual(seen(chase), { Pharmacy: ['Drugstores', 12], 'FOREIGN TRANSACTION FEE': ['A fee', 0] });
  assert.deepStrictEqual(seen(delta), { 'Delta Air Lines': ['Flights', 1500] }, 'the airline is read from the row');
  assert.deepStrictEqual(E.programs.map(p => p.estimate), [10000 + 1147 - 3520, 10012, 11500]);
});

test('the card rows: cards kept, an airline row on any account kept, the rest left out, a cash advance\'s fee leaves other charges alone', () => {
  const rows = [
    row({ id: 'a', acct: 'card1', amount: 60, name: 'ATM CASH ADVANCE', pfc: pfc('TRANSFER_OUT', 'TRANSFER_OUT_WITHDRAWAL'), date: '2026-10-14' }),
    row({ id: 'b', acct: 'card1', amount: 45, name: 'Salon', pfc: pfc('PERSONAL_CARE', 'PERSONAL_CARE_HAIR_AND_BEAUTY'), date: '2026-10-14' }),
    row({ id: 'c', acct: 'card1', amount: 10, name: 'CASH ADVANCE FEE', category: ['Bank Fees'], date: '2026-10-14' }),
    row({ id: 'd', acct: 'chk', amount: 300, name: 'DELTA 0067001', merchant_name: 'Delta Air Lines', pfc: pfc('TRAVEL', 'TRAVEL_FLIGHTS') }),
    row({ id: 'e', acct: 'chk', amount: 40, name: 'Zelle to a friend', pfc: pfc('TRANSFER_OUT', 'TRANSFER_OUT_ACCOUNT_TRANSFER') }),
    row({ id: 'f', acct: 'card1', amount: 5, name: 'Old', date: '2026-01-01' }),
    row({ id: 'g', acct: 'nope', amount: 5, name: 'Unknown account' }),
  ];
  const doc = RW.rowsDoc({ rows, from: '2026-07-01', cardOf: id => ({ card1: { id: 'sapphire', card: true }, chk: { id: 'checking', card: false } })[id] || null });
  assert.deepStrictEqual(doc.rows.map(r => r.id).sort(), ['a', 'b', 'c', 'd']);
  const cls = Object.fromEntries(doc.rows.map(r => [r.id, r.cls]));
  assert.strictEqual(cls.a, 'cashAdvance');
  assert.strictEqual(cls.b, 'other', 'a $10 fee fits any charge under $200, so only the withdrawal is a cash advance');
  assert.strictEqual(doc.rows.find(r => r.id === 'd').airline, 'Delta');
});

test('a reading with pending counts through its day; one without counts through the card\'s last statement close', () => {
  const accounts = [{ id: 'c31', bucket: 'card', statement: { closes: 31 } }, { id: 'c8', bucket: 'card', statement: { closes: 8 } }];
  const programs = [
    { id: 'feb', name: 'Feb', earn: 'chase-freedom-unlimited', card: 'c31', readings: [{ on: '2026-03-05', balance: 1000 }] },
    { id: 'jan', name: 'Jan', earn: 'amex-gold', card: 'c8', readings: [{ on: '2026-01-03', balance: 1000 }] },
    { id: 'pend', name: 'Pending', earn: 'chase-freedom-unlimited', card: 'c8', readings: [{ on: '2026-01-03', balance: 1000, pending: 0 }] },
  ];
  const r = (id, card, date) => ({ id, date, card, name: id, amount: 10.45, cls: 'other', pending: false });
  const rows = [r('feb27', 'c31', '2026-02-27'), r('mar1', 'c31', '2026-03-01'), r('dec8', 'c8', '2025-12-08'), r('dec10', 'c8', '2025-12-10'), r('jan4', 'c8', '2026-01-04')];
  const E = RW.estimate({ doc: { programs }, rows, accounts, expenses: [], today: '2026-03-06' });
  assert.deepStrictEqual(E.programs.map(p => [p.id, p.reading.through, p.estimate]), [
    ['feb', '2026-02-28', 1015], ['jan', '2025-12-08', 1020], ['pend', '2026-01-03', 1015]],
  'a close on the 31st is Feb 28 in February; January\'s last close is in December; a reading with pending counts through its own day');
});

test('each card\'s rates, whole points toward zero, a refund taking them back', () => {
  const programs = PROGRAMS.map(p => Object.assign({}, p, { readings: [{ on: '2026-11-01', balance: 10000, pending: 0 }] }));
  const r = (id, card, amount, cls, name, more) => Object.assign({ id, date: '2026-11-12', card, amount, cls, name: name || id, pending: false }, more);
  const at = rows => RW.estimate({ doc: { programs, merchants: { grocer: 'groceries' } }, rows, accounts: ACCOUNTS, expenses: [], today: '2026-11-20' }).programs;
  const chase = at([r('c1', 'sapphire', 4.45, 'other'), r('c2', 'sapphire', 27, 'other'), r('c3', 'sapphire', -150.3, 'other'), r('c4', 'sapphire', -5.01, 'fee'), r('c5', 'sapphire', -80, 'payment')])[1];
  assert.deepStrictEqual([chase.estimate - chase.start, chase.earned, chase.refunded], [-119, 31, -150]);
  const P = at([
    r('cd', 'sapphire', 20, 'dining'), r('cb', 'sapphire', 10, 'cashAdvance'),
    r('tacos', 'gold', 13.4, 'dining'), r('groc', 'gold', 30, 'groceries'), r('soft', 'gold', 200, 'other'), r('red', 'gold', -35.2, 'redemption', 'AMEX TRAVEL PAY WITH POINTS CREDIT'), r('mine', 'gold', 10, 'other', 'grocer'),
    r('dl', 'chk', 300, 'flights', 'Delta', { airline: 'Delta' }), r('bag', 'chk', 50, 'flights', 'Delta bag', { airline: 'Delta' }), r('ha', 'chk', 300, 'flights', 'JetBlue', { airline: 'JetBlue' }),
  ]);
  const pts = p => Object.fromEntries(p.recent.map(x => [x.id, x.points]));
  assert.deepStrictEqual(pts(P[0]), { tacos: 53, groc: 120, soft: 200, red: -3520, mine: 40 }, 'a merchant you re-file takes your kind');
  assert.deepStrictEqual(pts(P[1]), { cd: 60, cb: 0 });
  assert.deepStrictEqual(pts(P[2]), { dl: 1500, bag: 0 }, 'a bag fee earns no miles; another airline\'s flight isn\'t one of its rows');
  assert.deepStrictEqual(P.map(p => p.estimate - p.start), [53 + 120 + 200 - 3520 + 40, 60, 1500]);
});

const ROWS = { at: 't', from: '2026-07-20', rows: [
  { id: 'r1', date: '2026-10-16', card: 'gold', name: 'Before the close', amount: 100, cls: 'dining', pending: false },
  { id: 'r2', date: '2026-11-03', card: 'gold', name: 'Noodles', amount: 25, cls: 'dining', pending: false },
  { id: 'r3', date: '2026-11-18', card: 'gold', name: 'Software', amount: 200, cls: 'other', pending: true },
  { id: 'r4', date: '2026-11-14', card: 'sapphire', name: 'Counted already', amount: 33, cls: 'other', pending: false },
  { id: 'r5', date: '2026-11-19', card: 'sapphire', name: 'Dinner', amount: 40, cls: 'dining', pending: false },
  { id: 'r6', date: '2026-11-19', card: 'checking', name: 'Delta', amount: 400, cls: 'flights', airline: 'Delta', pending: false },
] };
const trip = () => ({ name: 'Lake', kind: 'trip', start: '2027-04-16', end: '2027-04-18', items: [
  { id: 'f1', name: 'Flight, Boston → Miami', guess: 280, options: [], cover: { from: 'credit:dl-1', amount: 280, on: '2026-11-16', by: 'you' } },
  { id: 'f2', name: 'Return flight', guess: 150, options: [] },
  { id: 'pk', name: 'Package: flights and 2 nights', guess: 1600, options: [] },
  { id: 'fd', name: 'Food', guess: 30, per: 'day', options: [] },
] });

test('a part paid with a credit counts only the cash, everywhere the plan reads it', () => {
  const x = trip(), S = X.summary(x), f1 = S.items.find(i => i.id === 'f1');
  assert.strictEqual(f1.amount, 0);
  assert.strictEqual(f1.covered, 280);
  assert.strictEqual(f1.gross, 280);
  assert.strictEqual(S.expected, 150 + 1600 + 90);
  assert.strictEqual(-X.toEvent(Object.assign({ id: 'lake' }, x)).amount, 1840);
  x.items[0].cover.amount = 500;
  assert.strictEqual(X.summary(x).items[0].covered, 280);
  x.items[0].paid = { amount: 0, date: '2026-12-01', by: 'you' }; x.items[0].cover.amount = 280;
  const b = X.summary(x).items[0];
  assert.deepStrictEqual([b.amount, b.covered, b.stage], [0, 280, 'bought']);
  assert.deepStrictEqual(X.coversOf(x), [{ item: 'f1', name: 'Flight, Boston → Miami', from: 'credit:dl-1', covered: 280, bought: true, date: '2026-12-01' }]);
  const y = trip(); y.items.push({ id: 'bus', name: 'Bus', guess: 40, flight: true, options: [] });
  assert.deepStrictEqual(X.flightsOf(y).map(f => f.item), ['f1', 'f2', 'bus'], 'a package isn\'t a flight; a part you mark as one is');
});

test('the estimate: each program from its reading plus the rows after it, credits with what\'s used and planned', () => {
  const x = trip(), exp = [{ id: 'lake', name: 'Lake', covers: X.coversOf(x), flights: X.flightsOf(x) }];
  const E = RW.estimate({ doc: { programs: PROGRAMS, credits: [CREDIT] }, rows: ROWS, accounts: ACCOUNTS, expenses: exp, today: '2026-11-20' });
  const [amex, chase, delta] = E.programs;
  assert.strictEqual(amex.reading.through, '2026-10-18');
  assert.strictEqual(amex.estimate, 52000 + 100 + 200, 'the October row before the close is already in the reading');
  assert.strictEqual(chase.start, 7800);
  assert.strictEqual(chase.estimate, 7800 + 120, 'Nov 15 is in the reading (pending covers it); Nov 19 adds 3x');
  assert.strictEqual(delta.estimate, 4000 + 2000);
  assert.strictEqual(amex.value, 523);
  const c = E.credits[0];
  assert.deepStrictEqual([c.used, c.planned, c.remaining, c.left, c.expired], [0, 280, 900, 620, false]);
  assert.deepStrictEqual(E.reconcile, { last: '2026-11-16', due: '2026-12-16' });
  const f2 = exp[0].flights.find(f => f.item === 'f2'), opts = RW.suggest(E, f2);
  assert.deepStrictEqual(opts.map(o => o.from), ['credit:dl-1', 'chase', 'delta', 'amex']);
  assert.ok(opts[0].best && opts[0].cash === 0 && opts[0].amount === 150);
  assert.strictEqual(opts.find(o => o.from === 'amex').points, 15000);
  const f1 = exp[0].flights.find(f => f.item === 'f1');
  assert.strictEqual(RW.suggest(E, f1)[0].amount, 280);
  assert.ok(!RW.suggest(E, Object.assign({}, f2, { date: '2027-12-01' })).some(o => o.from === 'credit:dl-1'));
});

test('a bought points cover comes off the balance unless the card shows the redemption itself', () => {
  const cover = d => [{ id: 'trip', name: 'Trip', covers: [{ item: 'f', name: 'Flight', from: 'amex', covered: 200, points: 20000, bought: true, date: d }] }];
  const base = { doc: { programs: [PROGRAMS[0]] }, accounts: ACCOUNTS, today: '2026-11-30' };
  assert.strictEqual(RW.estimate(Object.assign({ rows: [], expenses: cover('2026-11-25') }, base)).programs[0].estimate, 52000 - 20000);
  const seen = [{ id: 'p', date: '2026-11-26', card: 'gold', name: 'AMEX TRAVEL PAY WITH POINTS CREDIT', amount: -200, cls: 'redemption' }];
  assert.strictEqual(RW.estimate(Object.assign({ rows: seen, expenses: cover('2026-11-25') }, base)).programs[0].estimate, 52000 - 20000, 'counted once');
  assert.strictEqual(RW.estimate(Object.assign({ rows: [], expenses: cover('2026-10-01') }, base)).programs[0].estimate, 52000, 'before the reading: already in it');
});

test('reminders: check the apps a month on, a credit 60 days before it runs out; Done hides them', () => {
  const doc = { programs: PROGRAMS, credits: [Object.assign({}, CREDIT, { travelBy: '2027-02-10' })] };
  const at = today => RW.estimate({ doc, rows: ROWS, accounts: ACCOUNTS, expenses: [], today });
  assert.deepStrictEqual(RW.alerts(at('2026-12-01'), '2026-12-01').map(a => a.id), []);
  const ids = RW.alerts(at('2026-12-15'), '2026-12-15').map(a => a.id);
  assert.deepStrictEqual(ids, ['rewards-reconcile-2026-12-16', 'credit-dl-1-2027-02-10']);
  const late = RW.alerts(at('2027-01-30'), '2027-01-30');
  assert.deepStrictEqual(late.map(a => a.level), ['warn', 'warn']);
  const all = AL.alerts({ today: '2026-12-15', rewards: at('2026-12-15'), dismissed: { 'rewards-reconcile-2026-12-16': '2026-12-15' } });
  assert.deepStrictEqual(all.map(a => a.id).filter(id => /^(rewards|credit)-/.test(id)), ['credit-dl-1-2027-02-10']);
  const E = at('2026-12-15'), r = RW.reading(E, 'amex', { on: '2026-12-15', balance: 52350, by: 'you' });
  assert.deepStrictEqual(r, { on: '2026-12-15', balance: 52350, estimate: E.programs[0].estimate, by: 'you' });
});

const MCP = require(path.join(root, 'api', 'mcp.js'));
const { Writes } = require(path.join(root, 'api', 'writes.js'));
const { D1Store } = require(path.join(root, 'api', 'stores', 'd1.js'));
const API = require(path.join(root, 'api', 'handlers.js'));
const { d1 } = require('./helpers/d1-sqlite.js');

async function setup() {
  const raw = d1(), store = new D1Store(raw);
  await store.migrate();
  await store.putDoc('profile/accounts', JSON.stringify({ accounts: ACCOUNTS }), {});
  await store.putDoc('profile/rewards', JSON.stringify({ programs: PROGRAMS, credits: [CREDIT] }), {});
  await store.putDoc('imports/rewards', JSON.stringify(ROWS), {});
  await store.putDoc('plans/events', JSON.stringify({ savedAt: 's0', plan: { events: [] } }), { guard: true });
  const put = await API.data(store, { method: 'PUT', key: 'expenses/lake', body: JSON.stringify({ savedAt: 's1', plan: Object.assign(trip(), { items: trip().items.map(i => Object.assign({}, i, { cover: undefined })) }) }) });
  assert.strictEqual(put.status, 200);
  const ctx = { today: '2026-11-20', timeZone: 'America/New_York', write: true, who: { grant: 'g_test', app: 'Test agent' }, writes: new Writes(raw), tell: () => {}, queuePull: () => {} };
  const call = async (name, args) => {
    const r = (await MCP.handle(store, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args || {} } }, ctx)).json;
    if (r.error) return { error: r.error.message };
    const t = r.result.content[0].text;
    return r.result.isError ? { error: t } : JSON.parse(t);
  };
  const doc = async k => JSON.parse((await store.getDoc(k)).text);
  return { store, call, doc };
}

test('MCP: the rewards tool, a balance recorded, a credit added, a flight paid with the credit (a proposal)', async () => {
  const T = await setup();
  const r = await T.call('rewards');
  assert.deepStrictEqual(r.programs.map(p => [p.id, p.estimate]), [['amex', 52300], ['chase', 7920], ['delta', 6000]]);
  assert.strictEqual(r.credits[0].left, 900);
  assert.deepStrictEqual(r.flights.map(f => f.item), ['f1', 'f2']);
  assert.strictEqual(r.flights[0].options[0].from, 'credit:dl-1');

  const rec = await T.call('record_points_balance', { program: 'amex', balance: 52400 });
  assert.ok(!rec.error, rec.error);
  const amex = (await T.doc('profile/rewards')).programs[0];
  assert.deepStrictEqual(amex.readings[1], { on: '2026-11-20', balance: 52400, estimate: 52300, by: 'Test agent' });
  assert.match((await T.call('record_points_balance', { program: 'jetblue', balance: 1 })).error, /No program jetblue/);

  const add = await T.call('add_travel_credit', { name: 'Delta eCredit', airline: 'Delta', amount: 120, travelBy: '2027-06-01', confirmation: 'ABC123' });
  assert.ok(!add.error, add.error);
  assert.strictEqual((await T.doc('profile/rewards')).credits[1].id, 'delta-abc123');
  assert.match((await T.call('add_travel_credit', { name: 'Again', airline: 'Delta', amount: 120, travelBy: '2027-06-01', confirmation: 'ABC123' })).error, /already in Pepper/);

  const pay = await T.call('pay_with_points', { expense: 'lake', item: 'f1', from: 'credit:dl-1' });
  assert.ok(!pay.error, pay.error);
  assert.ok(pay.proposal || pay.proposed || pay.id, 'it waits for you');
  assert.strictEqual((await T.doc('expenses/lake')).plan.items[0].cover, undefined, 'nothing changes until it\'s applied');
  assert.match((await T.call('pay_with_points', { expense: 'lake', item: 'f2', from: 'chase', points: 999999 })).error, /short of/);
  assert.match((await T.call('dismiss_reminder', { id: 'statement-x' })).error, /Only a renewal/);
});

test('a points credit goes to the one trip it paid for, quickly, on a card with thousands of other charges', () => {
  const cover = (key, date, covered, more) => Object.assign({ from: 'amex', bought: true, key, date, covered }, more);
  const credit = (id, date, amount, card) => ({ id, date, card: card || 'gold', name: 'POINTS CREDIT', amount: -amount, cls: 'redemption' });
  const charges = Array.from({ length: 10000 }, (_, i) => ({ id: `charge-${i}`, date: RW.addDays('2026-10-30', -(i % 650)), card: 'gold', name: 'Corner Shop', amount: 180, cls: 'other' }));
  const covers = [cover('events/Porto', '2026-02-10', 180), cover('events/Bergen', '2026-04-14', 265.2), cover('events/Naples', '2026-04-16', 265.4), cover('events/Osaka', '2026-06-08', 95), cover('events/Lima', '2026-08-03', 430, { bought: false }), cover('events/Tunis', '2026-09-07', 85)];
  const rows = charges.concat([credit('porto', '2026-02-12', 180.5), credit('bergen-or-naples', '2026-04-17', 265.3), credit('osaka-1', '2026-06-09', 95), credit('osaka-2', '2026-06-11', 95),
    credit('lima', '2026-08-04', 430), credit('tunis-late', '2026-09-27', 85), credit('tunis-other-card', '2026-09-08', 85, 'freedom')]);
  const start = performance.now(), keys = RW.tripKeysOfCredits({ programs: PROGRAMS, rows, expenses: [{ covers }] }), took = performance.now() - start;
  assert.deepStrictEqual(keys, { porto: 'events/Porto' }, 'two trips, two credits, a trip not bought, a late credit and another card each place nothing');
  assert.ok(took < 1000, `${Math.round(took)} ms: a charge that is no credit is compared with every other row on the card`);
});
