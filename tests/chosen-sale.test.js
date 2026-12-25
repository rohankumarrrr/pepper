'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const root = path.join(__dirname, '..');
const ST = require(path.join(root, 'core', 'state.js'));
const BU = require(path.join(root, 'core', 'budget.js'));
const { HELD, ROTH, TODAY, asBefore, ask, bankOf, between, buy, connectorAgrees, deposit, figures, history, home, isRight, reads, sale, stateOf, trueHistory, unknown } = require('./helpers/household.js');
const { run } = require('./helpers/hub.js');

const r2 = v => Math.round(v * 100) / 100;

test('the money landed and Fidelity still shows it: it counts once, in cash, and one line says so', async () => {
  const before = figures(stateOf(home({}))), H = home({}, sale()), X = isRight(H, {}, 'landed'), O = await connectorAgrees(H, 'landed');
  assert.strictEqual(X.netWorth, before.netWorth, 'net worth is what it was before the money moved');
  assert.strictEqual(X.toSpend, before.toSpend, 'a re-plan hands out none of it');
  assert.deepStrictEqual(BU.replan(X.A).budgets, BU.replan(before.A).budgets);
  assert.strictEqual(X.note, 'Fidelity still shows the $3,200 that landed in your bank on Jul 22. Pepper counts it once, in your cash, until Fidelity catches up.');
  assert.strictEqual(O.netWorth.asBalancesShow, r2(X.netWorth + HELD), 'the connector still gives the banks’ own figure');
  const row = d => X.S.netWorth.find(r => r.date === d).net_worth;
  assert.deepStrictEqual([row('2026-07-21'), row('2026-07-22'), row('2026-07-23')], [X.netWorth, X.netWorth, X.netWorth], 'its history from that day too, and no jump');
});

test('reading the state changes no stored document', () => {
  const H = home({}, sale()), docs = JSON.stringify(H.docs), series = JSON.stringify(H.series), parsed = Object.fromEntries(Object.entries(H.docs).map(([k, v]) => [k, JSON.parse(v)]));
  const P = ST.build({ docs: parsed, series: H.series, expenses: [] }, { today: H.today });
  P.budgetSummary(); P.timeline();
  assert.deepStrictEqual([JSON.stringify(H.series), JSON.stringify(H.docs)], [series, docs]);
  assert.deepStrictEqual(Object.fromEntries(Object.entries(parsed).map(([k, v]) => [k, JSON.stringify(v)])), H.docs);
});

test('before the money lands, a chosen sale changes nothing: planned, sold, or with the row still pending', () => {
  for (const [what, H] of Object.entries({ planned: home({}), sold: home({}, reads('2026-07-20', HELD - 10), reads('2026-07-21', HELD)), pending: home({}, sale({ posted: null })), 'pending, filed by Pepper': home({}, sale({ posted: null, filedBy: 'pepper' })),
    'pending beside another pending transfer': home({}, sale({ posted: null }), { kind: 'row', made: '2026-07-23', posted: null, amount: 35, name: 'HARBOR CARD CREDIT' }),
    'pending beside another of the same size that landed': home({}, sale({ posted: null }), sale({ made: '2026-07-15', posted: '2026-07-15', name: 'WIRE IN' })),
    'pending beside one the pull no longer lists': home({ today: '2026-08-03' }, { kind: 'row', made: '2026-07-30', posted: null, amount: 35, name: 'HARBOR CASHBACK' }, sale({ made: '2026-08-02', posted: null })),
    'pending beside one nobody filed and the pull no longer lists': home({ today: '2026-08-03' }, { kind: 'row', made: '2026-07-30', posted: null, amount: 35, name: 'HARBOR CASHBACK', filedBy: null }, sale({ made: '2026-08-02', posted: null })) })) asBefore(H, what);
  for (const [today, made, posted, other] of [[TODAY, '2026-07-22', '2026-07-22', '2026-07-23'], ['2026-08-03', '2026-08-02', '2026-08-03', '2026-07-30']]) {
    const beside = { kind: 'row', made: other, posted: null, amount: 35, name: 'HARBOR CASHBACK' }, was = figures(stateOf(home({ today }, beside))), X = figures(stateOf(home({ today }, beside, sale({ made, posted }))));
    assert.deepStrictEqual([X.netWorth, X.freedom, X.invested, X.toSpend, X.retake], [was.netWorth, was.freedom, ROTH, was.toSpend, was.retake], `landed ${posted}, beside another still pending`);
  }
});

test('each condition matters: with any one of them missing, every figure is what it was', () => {
  const chosen = o => Object.assign({ path: 'sell', decidedOn: '2026-07-08' }, o);
  for (const [what, H, note] of [
    ['no simulation decided', home({ chosen: null }, sale()), true],
    ['another path chosen', home({ chosen: chosen({ path: 'family' }) }, sale()), true],
    ['a path that sells nothing', home({ chosen: chosen({ bridge: { source: 'family' } }) }, sale()), true],
    ['the simulation archived', home({ chosen: chosen({ archived: '2026-07-23' }) }, sale()), true],
    ['the chosen path archived', home({ chosen: chosen({ pathArchived: '2026-07-23' }) }, sale()), true],
    ['the simulation deleted', home({ chosen: chosen({ deleted: true }) }, sale()), true],
    ['the sale chosen after the money landed', home({ chosen: chosen({ decidedOn: '2026-07-23' }) }, sale()), true],
    ['two brokerages at Fidelity', home({ accounts: [{ id: 'second', name: 'Fidelity joint brokerage', bucket: 'brokerage', institution: 'Fidelity' }] }, sale())],
    ['only retirement money at Fidelity', (H => { const v = JSON.parse(H.docs['profile/accounts']); v.accounts.find(a => a.id === 'brokerage').bucket = 'ira'; H.docs['profile/accounts'] = JSON.stringify(v); return H; })(home({}, sale()))],
    ['the brokerage closed', (H => { const v = JSON.parse(H.docs['profile/accounts']); v.accounts.find(a => a.id === 'brokerage').active = false; H.docs['profile/accounts'] = JSON.stringify(v); return H; })(home({}, sale()))],
    ['two rows that match', home({}, sale(), sale({ made: '2026-07-23', posted: '2026-07-23' })), true],
    ['two rows that match on one day', home({}, sale(), sale()), true],
    ['two rows that match on one day, in the next period', home({ today: '2026-08-04' }, sale(), sale()), true],
    ['two rows that match on one day, one of them in the balance a day later, in the next period', home({ today: '2026-08-06' }, sale(), sale({ held: '2026-07-23' })), true],
    ['two rows that match on one day, in the next period, weeks later', home({ today: '2026-08-31' }, sale(), sale(), buy('2026-08-15')), true],
    ['money that came into a card', home({}, sale({ to: 'card' }))],
    ['money going the other way', home({}, sale({ amount: -HELD }))],
    ['money that went the other way, no longer listed', home({ today: '2026-08-06' }, sale({ amount: -HELD }))],
    ['a row filed as spending', (H => { H.docs['budgets/txn-overrides'] = H.docs['budgets/txn-overrides'].replace('"ignore"', '"groceries"'); return H; })(home({}, sale()))],
    ['a row waiting on To file', home({}, sale({ filedBy: null }))],
    ['a bank wording that names nobody Pepper knows', home({}, sale({ name: 'ACH CREDIT NFS LLC' }))],
    ['$1.50 more than the reading', home({}, sale({ amount: HELD + 1.5 }))],
    ['$1.50 less than the reading', home({}, sale({ amount: HELD - 1.5 }))],
  ]) asBefore(H, what, note);
});

test('the amount matches the reading on the row’s own day, or the last one before it, within a dollar', () => {
  isRight(home({}, reads('2026-07-21', HELD + 37.5), reads('2026-07-22', HELD), sale()), {}, 'the row’s own day');
  isRight(home({}, sale(), reads('2026-07-22', 0)), {}, 'the day before, with Fidelity caught up on the row’s day');
  isRight(home({ unreadFrom: '2026-07-20' }, sale()), {}, 'the last reading, from before Fidelity stopped answering');
  for (const off of [-0.9, 0.9]) assert.ok(Math.abs(figures(stateOf(home({}, sale({ amount: HELD + off })))).netWorth - (bankOf(home({}, sale({ amount: HELD + off }))) + ROTH)) <= 1, `${off} off`);
  isRight(home({}, reads('2026-07-20', 2 * HELD), reads('2026-07-22', HELD), sale()), { brokerage: HELD }, 'half of it sold, and already gone from Fidelity on the row’s day');
});

test('once the pull no longer lists the row’s day, a row you filed still counts, and one Pepper filed says it may be counted twice', async () => {
  for (const today of ['2026-08-06', '2026-08-13', '2026-08-31']) for (const [what, o, extra] of [['unread', { unreadFrom: '2026-07-23' }, []], ['answering old figures', {}, []], ['caught up', {}, [reads('2026-08-02', 0)]]]) {
    const H = home(Object.assign({ today }, o), sale(), buy('2026-08-03'), ...extra), day = `${today}, Fidelity ${what}`;
    assert.deepStrictEqual(JSON.parse(H.docs['imports/banks']).coverage.moves, [], 'the list has moved on');
    const X = isRight(H, {}, day);
    assert.strictEqual(!!X.note, what !== 'caught up', day);
    await connectorAgrees(H, day);
  }
  const X = asBefore(home({ today: '2026-08-06' }, sale({ filedBy: 'pepper' })), 'filed by Pepper', true);
  assert.strictEqual(X.netWorth, r2(X.freedom + ROTH));
  isRight(home({ today: '2026-07-30' }, sale({ filedBy: 'pepper' })), {}, 'filed by Pepper, still listed');
  asBefore((H => { H.docs['budgets/txn-overrides'] = H.docs['budgets/txn-overrides'].replace('"by":"you"', '"by":"agent"'); return H; })(home({ today: '2026-08-06' }, sale())), 'filed by an agent, no longer listed', true);
});

test('the row counts from the day it posts, though it’s newer than the latest purchase', () => {
  const X = isRight(home({}, sale({ made: '2026-07-23', posted: '2026-07-24' })), {}, 'newer than the last purchase');
  assert.strictEqual(X.S.lastImport.coverage.transactionsThrough, '2026-07-03');
  assert.deepStrictEqual(X.A.recon.accounts, [], 'and no account is off');
});

test('money also marked received by hand counts once, whatever amount was typed', () => {
  const byHand = amount => [{ id: 'sale', label: 'Brokerage sale', amount, received: true, date: '2026-07-22' }], plain = isRight(home({}, sale()), {}, 'not marked');
  for (const amount of [HELD, HELD + 60, HELD - 100]) assert.strictEqual(isRight(home({ byHand: byHand(amount) }, sale()), {}, `typed ${amount}`).toSpend, plain.toSpend, `typed ${amount}: To spend`);
  isRight(home({ byHand: [{ id: 'gift', label: 'Gift', amount: HELD, received: true, date: '2026-07-15' }] }, sale(), sale({ made: '2026-07-15', posted: '2026-07-15', name: 'WIRE IN' })), {}, 'a gift of the same size, which came too');
});

test('an opening retaken on the day the money landed is never counted on top of itself', () => {
  for (const [what, day] of [['holds it', '2026-07-22'], ['is from the evening before', '2026-07-21']]) isRight(home({ opening: { period: 'july', asOf: '2026-07-22', day } }, sale()), {}, what);
  const X = isRight(home({ opening: { period: 'july', asOf: '2026-07-22', day: '2026-07-21' } }, sale({ made: '2026-07-21', posted: '2026-07-23' })), {}, 'is from after the row’s day and before it posted');
  assert.deepStrictEqual(X.A.recon.accounts, [], 'and no account is off');
});

test('money that lands over a month start counts once, in the period it reaches', () => {
  const at = (today, ...more) => home({ today }, sale({ made: '2026-07-31', posted: '2026-08-04' }), ...more);
  asBefore(at('2026-08-03', buy('2026-08-02')), 'still pending');
  isRight(at('2026-08-06', buy('2026-08-02')), {}, 'landed');
  isRight(at('2026-08-06', buy('2026-08-05'), reads('2026-08-05', 0)), {}, 'landed and caught up');
});

test('a sale that comes in a little short ends too, and nothing starts it again', () => {
  for (const [what, seen, brokerage] of [['$50 short', [50], 50], ['short, then two weeks of nothing', [50, 50, 50], 50], ['a cent left', [0.01], 0.01], ['new money, then some of it spent', [0, 2400, 1200], 1200], ['short, then a fall', [70, 5], 5]]) {
    const X = isRight(home({ today: '2026-07-30' }, sale(), ...seen.map((v, k) => reads(BU.addDays('2026-07-24', k), v))), { brokerage }, what);
    assert.strictEqual(X.note, null, what);
  }
  assert.strictEqual(isRight(home({ held: 39 }, sale({ amount: 40 }), reads('2026-07-23', 0)), {}, 'a small one').note, null, 'a small one');
});

test('changing the simulation after the money landed: a new amount or day moves nothing, and anything that un-chooses the sale says it may be counted twice', async () => {
  const at = chosen => home({ chosen }, sale()), was = figures(stateOf(at(undefined))), chosen = o => Object.assign({ path: 'sell', decidedOn: '2026-07-08' }, o);
  for (const [what, C] of [['a new amount', { bridge: { amount: 1200 } }], ['a new day', { bridge: { sellOn: '2026-07-29' } }], ['a day long past', { bridge: { sellOn: '2026-07-09' } }]]) {
    const X = isRight(at(chosen(C)), {}, what);
    for (const k of ['netWorth', 'cash', 'toSpend', 'note', 'F']) assert.deepStrictEqual(X[k], was[k], `${what}: ${k}`);
  }
  for (const [what, C] of [['reopened', null], ['another path', chosen({ path: 'family' })], ['archived', chosen({ archived: TODAY })], ['deleted', chosen({ deleted: true })], ['chosen again', chosen({ decidedOn: TODAY })]]) {
    const X = asBefore(at(C), what, true);
    assert.strictEqual(X.netWorth, r2(was.netWorth + HELD), `${what}: counted twice, as before`);
    await connectorAgrees(at(C), what);
    const Y = asBefore(home({ chosen: C }, sale(), reads('2026-07-24', 0)), `${what}, Fidelity caught up`);
    assert.strictEqual(Y.netWorth, was.netWorth, `${what}: Fidelity caught up`);
  }
});

test('every other transfer gives the figures it gave before, with the sale chosen or not', () => {
  const second = [{ id: 'wire', name: 'Schwab brokerage', bucket: 'brokerage', institution: 'Schwab' }], roth = { reserves: [{ id: 'invest-roth', label: 'Fidelity Roth IRA', date: '2026-07-31', total: 500, spentBefore: 0, match: [], invest: 'roth' }] };
  const cases = {
    'pending over a month start': [{ today: '2026-08-03' }, sale({ made: '2026-07-31', posted: null, amount: 900 }), buy('2026-08-02')],
    'dated Jul 31 and posted Aug 4': [{ today: '2026-08-06' }, sale({ made: '2026-07-31', posted: '2026-08-04', amount: 900 }), buy('2026-08-05')],
    'waiting on To file': [{}, sale({ filedBy: null })],
    'an ordinary transfer 22 days old': [{ today: '2026-07-30' }, sale({ made: '2026-07-08', posted: '2026-07-08', amount: 900, filedBy: 'pepper' })],
    'a second sale two weeks later': [{ today: '2026-07-30' }, sale({ made: '2026-07-12', posted: '2026-07-12', amount: 1500 }), reads('2026-07-13', HELD - 1500), sale({ made: '2026-07-26', posted: '2026-07-26', amount: 1200 })],
    'a price rise that hides a transfer': [{}, sale({ amount: 300 }), reads('2026-07-23', HELD + 5)],
    'an unrelated deposit of the same amount': [{}, deposit('2026-07-22', HELD)],
    'a planned Roth buy': [roth, sale({ amount: -500, made: '2026-07-16', posted: '2026-07-16' })],
    'part of the balance': [{}, sale({ amount: 1234.56 })],
    '$5 more than the brokerage showed': [{}, sale({ amount: HELD + 5 })],
    '$300 more': [{}, sale({ amount: HELD + 300 })],
    'an opening dated the landing day': [{ opening: { period: 'july', asOf: '2026-07-22', day: '2026-07-22' } }, sale({ amount: 1234.56 })],
    'shown leaving in three steps': [{ today: '2026-07-30' }, sale({ amount: 2400 }), reads('2026-07-24', 2400), reads('2026-07-26', 1600), reads('2026-07-28', 800)],
    'one transfer under two ids': [{}, sale({ amount: 1234.56 }), sale({ amount: 1234.56, filedBy: 'pepper', posted: null })],
    'two of the same size, one pending': [{}, sale({ amount: 700 }), sale({ amount: 700, made: '2026-07-23', posted: null }), reads('2026-07-23', HELD - 700)],
    'landed Jul 30 with some spent the same day': [{ today: '2026-08-02' }, sale({ made: '2026-07-30', posted: '2026-07-30', amount: 400 }), buy('2026-07-30', 90)],
    'neither the sale nor the transfer shown yet': [{}, reads('2026-07-01', HELD + 1200), sale()],
    '500 to Fidelity on payday': [{}, sale({ amount: -500, made: '2026-07-23', posted: '2026-07-23' }), deposit('2026-07-23', 1800)],
    'nine weekly moves': [{}, ...[...Array(9)].map((x, k) => sale({ amount: 100, made: BU.addDays('2026-07-23', -k), posted: BU.addDays('2026-07-23', -k) }))],
    'checking to savings': [{}, between('2026-07-22', 600)],
    'a transfer from another brokerage': [{ accounts: second }, sale({ name: 'SCHWAB BROKERAGE MONEYLINK' })],
  };
  for (const [what, [o, ...events]] of Object.entries(cases)) for (const chosen of [null, undefined]) asBefore(home(Object.assign({ chosen }, o), ...events), `${what}, ${chosen === null ? 'no sale chosen' : 'the sale chosen'}`);
});

test('a smaller transfer from Fidelity later on doesn’t undo the sale', () => {
  const X = figures(stateOf(home({ today: '2026-07-30' }, sale(), reads('2026-07-24', 0), sale({ amount: 30, made: '2026-07-28', posted: '2026-07-28' }))));
  assert.deepStrictEqual([X.netWorth, X.invested, X.note], [X.freedom + ROTH, ROTH, null]);
  assert.strictEqual(r2(X.A.now.cash.fromBalances - X.cash), 30, 'only the smaller one is still missing from Budget, as before');
});

test('a brokerage is known by the name its bank connection gives it, and by the wording its transfers use', () => {
  for (const [broker, name] of [['Fidelity', undefined], ['Fidelity Investments', undefined], ['Charles Schwab', 'SCHWAB BROKERAGE MONEYLINK'], ['Vanguard', 'VANGUARD SELL INVESTMENT']]) {
    assert.match(isRight(home({ broker }, sale(name ? { name } : {})), {}, broker).note, new RegExp(`^${broker} still shows the \\$3,200`));
  }
  asBefore(home({ broker: 'Vanguard' }, sale({ name: 'SCHWAB BROKERAGE MONEYLINK' })), 'money from another brokerage');
});

test('a sale filed under two ids is one row', () => {
  const H = home({}, sale()), v = JSON.parse(H.docs['budgets/txn-overrides']), [[id, row]] = Object.entries(v.overrides);
  v.overrides[`${id}-again`] = row;
  H.docs['budgets/txn-overrides'] = JSON.stringify(v);
  isRight(H, {}, 'two ids');
});

test('the note stands beside every figure it is about: Home, Accounts, the forecast, and the connector’s overview and forecast', async () => {
  const words = html => String(html).replace(/<[^>]+>/g, ' ').replace(/&#39;/g, '’').replace(/\s+/g, ' ');
  const twice = 'The $3,200 from Fidelity that landed in your bank on Jul 22 may be counted twice, because Fidelity still shows it. This clears up by itself when Fidelity catches up.', once = 'Fidelity still shows the $3,200 that landed in your bank on Jul 22. Pepper counts it once, in your cash, until Fidelity catches up.';
  for (const [what, H, note] of [['the sale chosen', home({}, sale()), once], ['the simulation archived', home({ chosen: { path: 'sell', decidedOn: '2026-07-08', archived: '2026-07-23' } }, sale()), twice], ['caught up', home({}, sale(), reads('2026-07-24', 0)), null], ['no transfer', home({}), null]]) {
    const R = await run(root, { seed: { docs: H.docs, series: H.series }, now: Date.parse(`${TODAY}T15:00:00`), quiet: true });
    await R.boot();
    const on = async (hash, cls) => { R.ctx.location.hash = hash; R.H.route(); await R.settle(); const html = String(R.shown('#view')); return words(cls ? html.split('<section').find(c => c.includes(cls)) : html); };
    const places = { Home: await on('#home', 'home-nw'), 'Accounts’ net worth': await on('#accounts', 'ac-hero'), 'Accounts’ Where it heads': await on('#accounts', 'ac-heads'), 'the connector’s overview': JSON.stringify((await ask(H, 'overview')).netWorth), 'the connector’s forecast': JSON.stringify((await ask(H, 'forecast')).start) };
    for (const [where, text] of Object.entries(places)) {
      if (note) assert.ok(text.includes(note), `${what}: ${where} doesn’t say it: ${text.slice(0, 300)}`);
      else assert.doesNotMatch(text, /still shows/, `${what}: ${where}`);
    }
  }
});

test('Budget’s working adds up to To spend, with the sale’s money named as kept out of it', async () => {
  const H = home({}, sale()), X = figures(stateOf(H)), R = await run(root, { seed: { docs: H.docs, series: H.series }, now: Date.parse(`${TODAY}T15:00:00`), quiet: true });
  await R.boot();
  const on = async hash => { R.ctx.location.hash = hash; R.H.route(); await R.settle(); return String(R.shown('#view')).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '); };
  assert.match(await on('#budget'), /From your brokerage sale, kept out of To spend −\$3,200\.00/);
  assert.match(await on('#home'), /From your brokerage sale Kept out of what you have to spend \$3,200\.00/);
  assert.strictEqual(r2(X.cash + X.A.onTheWayNow - X.A.goal - X.A.reservesLeft - X.A.now.kept), X.toSpend);
});

test('what’s taxable stays what Fidelity reported: a dividend reinvested the day after isn’t taken for something the sale’s money bought', () => {
  const withDividend = H => {
    const v = JSON.parse(H.docs['imports/holdings']);
    v.holdings.push({ account: 'brokerage', ticker: 'FXAIX', name: 'Fidelity 500 Index Fund', type: 'mutual fund', qty: 10.1, price: 100, value: 1010, cost: 900 });
    v.prices = { FXAIX: { from: '2026-06-20', p: Array(35).fill(100) } }; v.qty['brokerage/FXAIX'] = [['2026-06-20', 10], ['2026-07-22', 10], ['2026-07-23', 10.1]];
    return Object.assign({}, H, { docs: Object.assign({}, H.docs, { 'imports/holdings': JSON.stringify(v) }) });
  };
  const dividends = o => stateOf(withDividend(home(o, sale()))).S.inv.dividends.map(d => [d.date, d.ticker, d.amount]), asRead = dividends({ chosen: { path: 'sell', decidedOn: TODAY } });
  assert.deepStrictEqual(asRead, [['2026-07-23', 'FXAIX', 10]]);
  assert.deepStrictEqual(dividends({}), asRead);
});

test('a day counts the sale only once the bank’s balance holds the money, in the past and today', async () => {
  const card = between('2026-07-22', 900, 'card');
  for (const [what, landed, ...events] of [
    ['a day after its date', '2026-07-23', sale({ held: '2026-07-23' })],
    ['two days after', '2026-07-24', sale({ held: '2026-07-24' })],
    ['pending in between', '2026-07-23', sale({ posted: '2026-07-23' })],
    ['on a day card payments go out', '2026-07-23', sale({ held: '2026-07-23' }), Object.assign({}, card, { on: '2026-07-23' }), buy('2026-07-23', 61.17, 'card')],
    ['on a day pay of nearly the same size comes in', '2026-07-23', sale({ held: '2026-07-23' }), deposit('2026-07-23', HELD - 10)],
    ['a day after pay of the same size', '2026-07-23', sale({ held: '2026-07-23' }), deposit('2026-07-22', HELD)],
  ]) for (const today of ['2026-07-24', '2026-07-30', '2026-08-06', '2026-08-31']) {
    const H = home({ today }, ...events), where = `${what}, on ${today}`;
    isRight(H, {}, where);
    assert.deepStrictEqual(history(H), trueHistory(H, landed), `${where}: every day`);
    await connectorAgrees(H, where);
  }
  for (const today of ['2026-07-22', '2026-07-24', '2026-07-30']) for (const buys of [[], [buy(today, 85)]]) {
    const X = asBefore(home({ today }, sale({ held: '2026-08-05' }), ...buys), `posted, and not in the balance on ${today}`);
    assert.strictEqual(X.retake, false, `${today}: and nothing asks to retake the opening`);
  }
});

test('when the bank’s pending total can’t say whether the row is pending, every figure is what it was, and the note says it may be counted twice only once the money may be there', () => {
  const waiting = (H, account, more) => { const v = JSON.parse(H.docs['imports/banks']), at = v.coverage.pending.find(p => p.account === account); if (at) at.transit = r2(at.transit + more); else v.coverage.pending.push({ account, net: 0, count: 0, inBalance: false, transit: more }); H.docs['imports/banks'] = JSON.stringify(v); return H; };
  asBefore(waiting(home({}, sale()), 'checking', -333.33), 'posted, beside a pending total no row explains', true);
  asBefore(waiting(home({}, sale({ posted: null })), 'checking', -333.33), 'pending, beside a pending total no row explains');
  asBefore(home({}, sale(), between('2026-07-23', HELD), sale({ made: '2026-07-23', posted: null, amount: 5500 })), 'the total is another row’s, or this one’s and a transfer’s', true);
  assert.match(figures(stateOf(waiting(home({}, sale()), 'savings', -333.33))).note, /^Fidelity still shows the \$3,200 .* Pepper counts it once/, 'a pending total on another account says nothing about this row');
});

test('a day the balances can’t show either way keeps the figure it had, and today’s says it may be counted twice', () => {
  const odd = [sale(), unknown('2026-07-22', -333.33)];
  asBefore(home({}, ...odd), 'money nobody can explain left on the same day', true);
  const H = home({}, sale({ held: '2026-07-23' }), unknown('2026-07-22', -333.33));
  assert.deepStrictEqual(history(H), trueHistory(H, '2026-07-23'), 'the day before it landed');
  asBefore(home({}, sale({ held: '2026-08-05' }), unknown('2026-07-21', -HELD), unknown('2026-07-22', HELD)), 'a transfer of the same amount left the day before, and came back', true);
  asBefore(home({ today: '2026-08-31' }, sale({ held: '2026-09-20' })), 'two weeks on, and the balance still doesn’t hold it', true);
});

test('what else moved that day is told apart from the sale: a transfer to an account of yours that isn’t a bank’s, and a purchase the bank took days to post', () => {
  for (const [what, landed, ...events] of [
    ['a transfer out', '2026-07-22', sale(), between('2026-07-22', 500, 'roth')],
    ['a transfer out, and the balance a day behind', '2026-07-23', sale({ held: '2026-07-23' }), between('2026-07-23', 500, 'roth')],
    ['a purchase from three days before', '2026-07-22', sale(), buy('2026-07-19', 85), unknown('2026-07-19', 85), unknown('2026-07-22', -85)],
  ]) for (const today of ['2026-07-24', '2026-07-30']) {
    const H = home({ today }, ...events), X = figures(stateOf(H));
    assert.deepStrictEqual([X.netWorth, history(H)], [r2(bankOf(H) + ROTH), trueHistory(H, landed)], `${what}, on ${today}`);
  }
});

test('an opening that already holds the sale never counts it again, whatever else lands', () => {
  for (const amount of [2500, HELD - 100, 6000]) {
    const H = home({ today: '2026-07-30', opening: { period: 'july', asOf: '2026-07-24', day: '2026-07-24' } }, sale(), reads('2026-07-24', 0), buy('2026-07-27'), unknown('2026-07-28', amount)), X = figures(stateOf(H));
    assert.strictEqual(X.cash, r2(bankOf(H) - amount), `an unfiled $${amount} on top`);
  }
  const onTheDay = home({ today: '2026-07-30', opening: { period: 'july', asOf: '2026-07-22', day: '2026-07-22' } }, sale(), buy('2026-07-27'), unknown('2026-07-28', 2500));
  assert.strictEqual(figures(stateOf(onTheDay)).cash, r2(bankOf(onTheDay) - 2500), 'retaken on the landing day');
  const gift = { id: 'gift', label: 'Gift', amount: HELD, date: '2026-07-10', received: true, receivedOn: '2026-07-10' };
  const since = home({ today: '2026-07-30', opening: { period: 'july', asOf: '2026-07-15', day: '2026-07-15' }, byHand: [gift] }, sale(), buy('2026-07-27'), unknown('2026-07-28', 60));
  assert.strictEqual(figures(stateOf(since)).cash, r2(bankOf(since) - 60), 'a gift as large, in the opening already, isn’t taken for the sale');
  const small = [unknown('2026-08-03', 20), buy('2026-08-05')], [without, withIt] = [[], [sale({ made: '2026-08-04', posted: '2026-08-04' })]].map(more => figures(stateOf(home({ today: '2026-08-06', pendingAtStart: 20 }, ...small, ...more))));
  assert.deepStrictEqual([withIt.cash, withIt.toSpend], [without.cash + HELD, without.toSpend], 'a period that opened with a $20 refund pending: the sale is in cash, and kept out of To spend');
  isRight(home({ today: '2026-08-06', pendingAtStart: HELD }, sale({ made: '2026-07-31', posted: '2026-08-04' }), buy('2026-08-05')), {}, 'a new period that opened with it pending');
  const pay = home({ today: '2026-08-06', pendingAtStart: 2000, settlesOn: '2026-09-15' }, unknown('2026-08-03', 2000), sale({ made: '2026-07-31', posted: '2026-08-04' }), buy('2026-08-05'), unknown('2026-08-05', 60));
  assert.strictEqual(figures(stateOf(pay)).cash, r2(bankOf(pay) - 60), 'a new period that opened with pay the balance didn’t show yet, which isn’t the sale');
  const H = home({ today: '2026-08-06' }, sale({ made: '2026-07-31', posted: '2026-08-01' }), buy('2026-08-05'), unknown('2026-08-05', 60));
  assert.strictEqual(figures(stateOf(H)).cash, r2(bankOf(H) - 60), 'a new period that starts the day it lands, with $60 nobody can explain');
});

test('when Fidelity shows the old figure again after catching up, the note is back beside every doubled figure', async () => {
  for (const today of ['2026-07-30', '2026-08-06', '2026-08-20']) for (const chosen of [undefined, null]) {
    const H = home({ today, chosen }, sale(), reads('2026-07-23', 0), reads('2026-07-26', HELD + 12)), X = figures(stateOf(H)), O = await connectorAgrees(H, `shown again, ${today}`);
    assert.strictEqual(X.note, 'The $3,200 from Fidelity that landed in your bank on Jul 22 may be counted twice, because Fidelity shows it again. This clears up by itself when Fidelity catches up.');
    assert.deepStrictEqual([X.F.note, O.netWorth.note, (await ask(H, 'forecast')).start.note], [X.note, X.note, X.note]);
    assert.strictEqual(figures(stateOf(home({ today, chosen }, sale(), reads('2026-07-23', 0), reads('2026-07-26', HELD + 12), reads('2026-07-28', 0)))).note, null, 'and it goes once Fidelity drops it');
  }
  assert.strictEqual(figures(stateOf(home({ today: '2026-08-31' }, sale(), reads('2026-07-23', 0), reads('2026-08-15', HELD)))).note, null, 'three weeks later it’s money moved back');
  isRight(home({ today: '2026-07-30' }, sale(), reads('2026-07-23', 2 * HELD), reads('2026-07-26', HELD)), { brokerage: HELD }, 'new money of the same size came first');
  assert.strictEqual(figures(stateOf(home({ today: '2026-07-30' }, sale(), reads('2026-07-23', 2 * HELD), reads('2026-07-26', HELD)))).note, null, 'and it isn’t the old figure');
});

test('a later deposit of the same amount from Fidelity is never guessed: every figure is what it was, then and in every later period, and the note names the one Fidelity still shows', async () => {
  const later = sale({ made: '2026-07-29', posted: '2026-07-29' }), says = (day, how) => `The $3,200 from Fidelity that landed in your bank on ${day} may be counted twice, because Fidelity ${how}. This clears up by itself when Fidelity catches up.`;
  for (const [what, note, ...seen] of [
    ['Fidelity shows the first one all along', says('Jul 22', 'still shows it')],
    ['Fidelity let go of the first, and shows as much again', says('Jul 29', 'still shows it'), reads('2026-07-23', 0), reads('2026-07-27', HELD)],
    ['Fidelity let go of both', null, reads('2026-07-23', 0), reads('2026-07-27', HELD), reads('2026-07-30', 0)],
  ]) for (const today of ['2026-07-30', '2026-08-06', '2026-08-31']) {
    const X = asBefore(home({ today }, sale(), ...seen, later), `${what}, on ${today}`, !!note);
    assert.strictEqual(X.note, note, `${what}, on ${today}`);
    await connectorAgrees(home({ today }, sale(), ...seen, later), `${what}, on ${today}`);
  }
  for (const today of ['2026-07-30', '2026-08-06', '2026-08-31']) isRight(home({ today }, sale(), deposit('2026-07-29', HELD)), {}, `pay of the same amount, on ${today}`);
});
