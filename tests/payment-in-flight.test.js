'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { LAST_PULL, FIRST_PULL, LATER, GROCERIES, WITHOUT_THE_COAT: CASH, round2, buyer } = require('./helpers/period-start.js');
const { addDays } = require('./helpers/fake-plaid.js');
const Labels = require('../core/labels.js');

const PAID = 300, LINES = {
  'a card payment': [{ account: 'chk', name: 'PAYMENT TO CARD', pfc: ['LOAN_PAYMENTS', 'CREDIT_CARD_PAYMENT'] }, { account: 'crd', name: 'PAYMENT THANK YOU', pfc: ['LOAN_PAYMENTS', 'CREDIT_CARD_PAYMENT'] }],
  'a transfer to savings': [{ account: 'chk', name: 'TRANSFER TO SAV 2222', pfc: ['TRANSFER_OUT', 'ACCOUNT_TRANSFER'] }, { account: 'sav', name: 'TRANSFER FROM CHK 1111', pfc: ['TRANSFER_IN', 'ACCOUNT_TRANSFER'] }],
};
const on = day => ({ made: day, shownAt: `${day}T03:00`, postsAt: `${day}T03:00`, countsFrom: `${addDays(day, 1)}T03:00` });
const moved = (what, left, reached) => [left && Object.assign({ id: 'left', amount: PAID, merchant: null }, LINES[what][0], left), reached && Object.assign({ id: 'reached', amount: -PAID, merchant: null }, LINES[what][1], reached)].filter(Boolean);
const recon = A => A.flags.filter(f => f.kind === 'recon').map(f => f.text);
const DAYS = { 'a card payment': ['2026-06-27', '2026-06-29', '2026-06-30', '2026-07-01', '2026-07-02'], 'a transfer to savings': ['2026-06-29', '2026-06-30', '2026-07-01'] };

for (const what of Object.keys(LINES)) {
  test(`${what} on its way as a period begins is in its opening cash once, whichever account shows it first`, async () => {
    for (const left of DAYS[what]) for (const reached of DAYS[what]) {
      const how = `it left on ${left} and arrived on ${reached}`, p = await buyer(moved(what, on(left), on(reached)));
      for (const at of [LAST_PULL, FIRST_PULL, '2026-07-02T13:00', '2026-07-04T09:00', LATER]) await p.pull(at);
      const A = await p.budget(), before = left < '2026-06-30', arrived = reached < '2026-06-30';
      assert.deepStrictEqual([A.opening.cash, A.opening.betweenAccounts, A.recon.diff, recon(A)], [CASH, before === arrived ? 0 : before ? PAID : -PAID, 0, []], how);
      assert.strictEqual(/\$300\.00/.test(A.opening.source), before !== arrived, `${how}: ${A.opening.source}`);
      assert.deepStrictEqual(A.recon.accounts, [], `${how}: each account’s balance is explained by its own rows`);
    }
  });
}

test('a payment pending on one side as a period begins is in its opening cash once, whatever day the bank puts on it later', async () => {
  const waits = { made: '2026-06-29', shownAt: '2026-06-29T03:00', postsAt: '2026-07-02T03:00' };
  for (const postedOn of ['2026-06-29', '2026-07-02']) for (const [left, reached, between] of [[on('2026-06-29'), { ...waits, postedOn }, PAID], [{ ...waits, postedOn }, on('2026-06-29'), -PAID]]) {
    const p = await buyer(moved('a card payment', left, reached));
    for (const at of [LAST_PULL, FIRST_PULL]) await p.pull(at);
    const first = await p.budget();
    for (const at of ['2026-07-02T13:00', LATER]) await p.pull(at);
    const A = await p.budget();
    assert.deepStrictEqual([first.opening.cash, A.opening.cash, A.opening.betweenAccounts, A.recon.diff], [CASH, CASH, between, 0], `${between > 0 ? 'the card' : 'checking'} shows it as pending, then posted on ${postedOn}`);
  }
});

test('until Pepper sees the other side of a card payment, the opening stays at the balances and says it could be off by that much', async () => {
  for (const [sides, off] of [[[on('2026-06-29'), on('2026-07-02')], -PAID], [[on('2026-07-02'), on('2026-06-29')], PAID]]) {
    const p = await buyer(moved('a card payment', ...sides));
    await p.pull(LAST_PULL); await p.pull(FIRST_PULL);
    const { cash, source } = await p.told();
    assert.strictEqual(cash, CASH + off);
    assert.match(source, new RegExp(`Pepper couldn’t find the other side of .+’s \\$300\\.00 card payment from 2026-06-29, so this opening could be off by that much$`));
    await p.pull('2026-07-03T09:00');
    const then = await p.told();
    assert.strictEqual(then.cash, CASH);
    assert.ok(!/couldn’t find/.test(then.source), then.source);
  }
});

test('a payment to a card Pepper doesn’t have keeps its note, and one long before the period has none', async () => {
  for (const [day, noted] of [['2026-06-27', true], ['2026-06-25', true], ['2026-06-24', false], ['2026-07-01', false]]) {
    const p = await buyer(moved('a card payment', on(day), null));
    for (const at of [LAST_PULL, FIRST_PULL, LATER]) await p.pull(at);
    const { cash, source } = await p.told();
    assert.deepStrictEqual([cash, /couldn’t find the other side/.test(source)], [day < '2026-07-01' ? CASH - PAID : CASH, noted], `${day}: ${source}`);
  }
});

test('a payment made between the last readings of its two accounts is in the opening once', async () => {
  const p = await buyer(moved('a card payment', on('2026-07-01'), on('2026-07-01')), { start: '2026-07-03', checkingUnread: '2026-07-01T00:00', checkingReadAgain: '2026-07-04T00:00' });
  for (const at of [LAST_PULL, FIRST_PULL, '2026-07-02T20:30', '2026-07-03T09:00', '2026-07-04T09:00', LATER]) await p.pull(at);
  const A = await p.budget();
  assert.deepStrictEqual([A.opening.cash, A.opening.betweenAccounts, A.now.cash.total], [round2(CASH - GROCERIES), -PAID, round2(CASH - GROCERIES)], A.opening.source);
});

test('a side dated before the period that Pepper first saw after it began leaves the opening alone and says which way it could be off', async () => {
  const late = { made: '2026-06-29', shownAt: '2026-07-01T03:00', postsAt: '2026-07-01T03:00', postedOn: '2026-06-29' };
  const cases = [
    [[on('2026-06-28'), late], -PAID, 'didn’t', 'low'],
    [[late, on('2026-06-28')], PAID, 'didn’t', 'high'],
    [[late, on('2026-07-02')], 0, 'did', 'low'],
    [[on('2026-07-02'), late], 0, 'did', 'high'],
  ];
  for (const [sides, off, cond, way] of cases) {
    const p = await buyer(moved('a card payment', ...sides));
    for (const at of [LAST_PULL, FIRST_PULL, '2026-07-03T09:00', LATER]) await p.pull(at);
    const { cash, source } = await p.told();
    assert.strictEqual(cash, CASH + off, source);
    assert.match(source, new RegExp(`couldn’t tell whether .+ already showed the \\$300\\.00 moved on 2026-06-29\\. If it ${cond}, this opening is too ${way} by that much$`));
  }
  const bothLate = await buyer(moved('a card payment', late, late));
  for (const at of [LAST_PULL, FIRST_PULL, LATER]) await bothLate.pull(at);
  const b = await bothLate.told();
  assert.strictEqual(b.cash, CASH, b.source);
  assert.match(b.source, /couldn’t tell whether .+’s or .+’s balance already showed the \$300\.00 moved on 2026-06-29, so this opening could be off by that much$/);
});

test('a payment to a card Pepper doesn’t have never pairs with a same-amount deposit into savings, and a loan payment never pairs with a card credit', async () => {
  const pay = Object.assign({ id: 'left', amount: PAID, merchant: null }, LINES['a card payment'][0], on('2026-06-29'));
  const dep = Object.assign({ id: 'dep', account: 'sav', amount: -PAID, name: 'MOBILE CHECK DEPOSIT', merchant: null, pfc: ['TRANSFER_IN', 'DEPOSIT'] }, on('2026-07-01'));
  const p = await buyer([pay, dep]);
  for (const at of [LAST_PULL, FIRST_PULL, '2026-07-02T13:00', LATER]) await p.pull(at);
  const A = await p.budget();
  assert.deepStrictEqual([A.opening.cash, A.opening.betweenAccounts || 0], [CASH - PAID, 0], A.opening.source);
  assert.match(A.opening.source, /couldn’t find the other side of .+’s \$300\.00 card payment from 2026-06-29/);

  const loan = Object.assign({ id: 'loan', account: 'chk', amount: PAID, name: 'STUDENT LOAN PAYMENT', merchant: null, pfc: ['LOAN_PAYMENTS', 'STUDENT_LOAN_PAYMENT'] }, on('2026-06-29'));
  const adj = Object.assign({ id: 'adj', account: 'crd', amount: -PAID, name: 'ACCOUNT CREDIT', merchant: null, pfc: ['TRANSFER_IN', 'OTHER_TRANSFER_IN'] }, on('2026-07-01'));
  const p2 = await buyer([loan, adj]);
  for (const at of [LAST_PULL, FIRST_PULL, '2026-07-02T13:00', LATER]) await p2.pull(at);
  const A2 = await p2.budget();
  assert.deepStrictEqual([A2.opening.cash, A2.opening.betweenAccounts || 0], [CASH - PAID, 0], A2.opening.source);
  assert.ok(!/\$300\.00/.test(A2.opening.source), A2.opening.source);
});

test('an old card payment re-sent under a new id after the period begins adds no note to the opening', async () => {
  const resent = Object.assign({}, on('2026-06-10'), { sentAgainAt: '2026-07-02T06:00' });
  const p = await buyer(moved('a card payment', resent, on('2026-06-10')));
  for (const at of [LAST_PULL, FIRST_PULL, '2026-07-03T09:00', LATER]) await p.pull(at);
  const A = await p.budget();
  assert.deepStrictEqual([A.opening.cash, A.opening.betweenAccounts || 0], [CASH, 0], A.opening.source);
  assert.ok(!/couldn’t tell/.test(A.opening.source), A.opening.source);
});

test('a same-amount savings transfer never steals a card or loan payment’s leg, even when its dates are closer', async () => {
  const cardPay = moved('a card payment', on('2026-06-29'), on('2026-07-02'));
  const toSav = [
    Object.assign({ id: 'sav-out', amount: PAID, merchant: null }, LINES['a transfer to savings'][0], on('2026-07-02')),
    Object.assign({ id: 'sav-in', amount: -PAID, merchant: null }, LINES['a transfer to savings'][1], on('2026-07-03')),
  ];
  const p = await buyer(cardPay.concat(toSav));
  for (const at of [LAST_PULL, FIRST_PULL, '2026-07-03T09:00', '2026-07-04T09:00', LATER]) await p.pull(at);
  const A = await p.budget();
  assert.deepStrictEqual([A.opening.cash, A.opening.betweenAccounts, A.recon.diff, recon(A)], [CASH, PAID, 0, []], A.opening.source);
  assert.deepStrictEqual(A.incomeIn, [], 'the savings transfer leg stays a transfer, not income');
  assert.ok(!/couldn’t find/.test(A.opening.source), A.opening.source);

  const accts = { chk: { type: 'depository' }, sav: { type: 'depository' }, loan: { type: 'loan' } };
  const rows = [
    { transaction_id: 'l1', account_id: 'chk', date: '2026-07-01', amount: PAID, name: 'STUDENT LOAN', pfc: { primary: 'LOAN_PAYMENTS', detailed: 'LOAN_PAYMENTS_STUDENT_LOAN_PAYMENT' } },
    { transaction_id: 'r1', account_id: 'loan', date: '2026-07-03', amount: -PAID, name: 'PAYMENT RECEIVED', pfc: { primary: 'LOAN_PAYMENTS', detailed: 'LOAN_PAYMENTS_STUDENT_LOAN_PAYMENT' } },
    { transaction_id: 'l2', account_id: 'chk', date: '2026-07-03', amount: PAID, name: 'TRANSFER TO SAV 2222', pfc: { primary: 'TRANSFER_OUT', detailed: 'TRANSFER_OUT_ACCOUNT_TRANSFER' } },
    { transaction_id: 'r2', account_id: 'sav', date: '2026-07-04', amount: -PAID, name: 'TRANSFER FROM CHK 1111', pfc: { primary: 'TRANSFER_IN', detailed: 'TRANSFER_IN_ACCOUNT_TRANSFER' } },
  ];
  const pairs = Labels.transfers(rows, accts);
  assert.deepStrictEqual([pairs.get('l1').otherId, pairs.get('l2').otherId], ['r1', 'r2']);
});
