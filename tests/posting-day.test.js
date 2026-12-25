'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { d1 } = require('./helpers/d1-sqlite.js');
const { FakePlaid, household, addDays } = require('./helpers/fake-plaid.js');
const { D1Store } = require('../api/stores/d1.js');
const API = require('../api/handlers.js');
const BR = require('../api/brain.js');
const CN = require('../api/connections.js');
const MCP = require('../api/mcp.js');
const SYNC = require('../importers/plaid/sync-core.js');
const HELD = require('../importers/bank/held.js');
const { clock, round2 } = require('./helpers/period-start.js');

const PLAID = { clientId: 'cid', secret: 'shh', base: 'https://sandbox.plaid.com' };
const ZONE = 'America/New_York';
const period = (id, start, end) => ({ id, label: id, start, end, incoming: [], reserves: [], weights: { groceries: 300, restaurants: 200 } });

function buildLedger({ start, days, events, mode = 'same', isCard = false }) {
  const balances = {}, rows = [];
  let bal = 5000, seq = 1;
  const byDay = {};
  for (const e of events) (byDay[e.posted || e.date] = byDay[e.posted || e.date] || []).push(e);
  for (let k = 0; k < days; k++) {
    const d = addDays(start, k), prev = addDays(start, k - 1), prev2 = addDays(start, k - 2);
    const apply = list => { for (const e of list || []) bal = round2(bal - e.amount); };
    if (mode === 'same') apply(byDay[d]);
    else if (mode === 'next') apply(byDay[prev]);
    else if (mode === 'lag2') apply(byDay[prev2]);
    else if (mode === 'mixed-card') {
      apply((byDay[d] || []).filter(e => e.amount > 0));
      apply((byDay[prev] || []).filter(e => e.amount < 0));
    }
    balances[d] = bal;
  }
  for (const e of events) {
    rows.push(Object.assign({ transaction_id: `t${seq++}`, date: e.date, posted: e.pending ? null : (e.posted || e.date), amount: e.amount, pending: !!e.pending, plaid_deleted: !!e.deleted }, e.pending_at ? { pending_at: e.pending_at } : {}, e.posted_by ? { posted_by: e.posted_by } : {}));
  }
  return { balances, rows, isCard, today: addDays(start, days) };
}

test('postingEvidence switches only at >= 8 agreeing days spanning >= 21 days with zero disagreements, and credit cards also require an agreeing credit/payment day', () => {
  const mkEvents = n => Array.from({ length: n }, (_, i) => ({ date: addDays('2026-06-02', i * 3), amount: 25 + i * 7 }));
  const seven = buildLedger({ start: '2026-06-01', days: 30, events: mkEvents(7), mode: 'same' });
  const r7 = HELD.postingEvidence(seven);
  assert.deepStrictEqual([r7.sameDay, r7.same, r7.disagree], [false, 7, 0], '7 agreeing days stays on default');

  const tight = buildLedger({ start: '2026-06-01', days: 20, events: Array.from({ length: 8 }, (_, i) => ({ date: addDays('2026-06-02', i * 2), amount: 25 + i * 7 })), mode: 'same' });
  const rTight = HELD.postingEvidence(tight);
  assert.deepStrictEqual([rTight.sameDay, rTight.same, rTight.spanDays < HELD.SAME_DAY_MIN_SPAN], [false, 8, true], '8 agreeing days spanning < 21 days stays on default');

  const eight = buildLedger({ start: '2026-06-01', days: 30, events: mkEvents(8), mode: 'same' });
  const r8 = HELD.postingEvidence(eight);
  assert.deepStrictEqual([r8.sameDay, r8.same, r8.disagree, r8.spanDays], [true, 8, 0, 21], '8 agreeing days spanning 21 days flips to same-day');

  const cardNoNeg = HELD.postingEvidence(Object.assign({}, eight, { isCard: true }));
  assert.deepStrictEqual([cardNoNeg.sameDay, cardNoNeg.same, cardNoNeg.sameNeg], [false, 8, 0], 'credit card with only positive charges stays on default');

  const cardEvents = mkEvents(8).concat([{ date: '2026-06-27', amount: -300 }]);
  const cardWithNeg = buildLedger({ start: '2026-06-01', days: 30, events: cardEvents, mode: 'same', isCard: true });
  const rCard = HELD.postingEvidence(cardWithNeg);
  assert.deepStrictEqual([rCard.sameDay, rCard.same, rCard.sameNeg, rCard.disagree], [true, 9, 1, 0], 'credit card with agreeing payment flips to same-day');

  const mixedCard = buildLedger({ start: '2026-06-01', days: 30, events: cardEvents, mode: 'mixed-card', isCard: true });
  const rMixed = HELD.postingEvidence(mixedCard);
  assert.strictEqual(rMixed.sameDay, false);
  assert.ok(rMixed.disagree >= 1, 'mixed card with next-day payment disagrees and stays on default');

  const nextDay = buildLedger({ start: '2026-06-01', days: 30, events: mkEvents(8), mode: 'next' });
  assert.strictEqual(HELD.postingEvidence(nextDay).sameDay, false);
  assert.ok(HELD.postingEvidence(nextDay).disagree >= 8);

  const lag2 = buildLedger({ start: '2026-06-01', days: 30, events: mkEvents(8), mode: 'lag2' });
  assert.strictEqual(HELD.postingEvidence(lag2).sameDay, false);
  assert.ok(HELD.postingEvidence(lag2).disagree >= 1);
});

test('postingEvidence ignores ambiguous multi-posting days and backdated/pending/held rows, and any single disagreement blocks switching', () => {
  const base = Array.from({ length: 8 }, (_, i) => ({ date: addDays('2026-06-02', i * 3), amount: 31 + i * 9 }));
  const ambigEvents = base.concat([
    { date: '2026-06-26', amount: 20 }, { date: '2026-06-26', amount: 30 },
    { date: '2026-06-27', amount: 20 },
  ]);
  const L = buildLedger({ start: '2026-06-01', days: 30, events: ambigEvents, mode: 'same' });
  const rAmbig = HELD.postingEvidence(L);
  assert.deepStrictEqual([rAmbig.sameDay, rAmbig.same, rAmbig.disagree], [true, 9, 0], '2026-06-26 agrees, ambiguous 2026-06-27 counts as no evidence');

  const L2 = buildLedger({ start: '2026-06-01', days: 30, events: ambigEvents, mode: 'same' });
  L2.balances['2026-06-26'] = round2(L2.balances['2026-06-25'] - 30);
  L2.balances['2026-06-27'] = round2(L2.balances['2026-06-26'] - 20);
  const rCutoff = HELD.postingEvidence(L2);
  assert.strictEqual(rCutoff.sameDay, false, 'partial intraday-cutoff day 2026-06-26 disagrees and blocks switching');
  assert.ok(rCutoff.disagree >= 1);

  const sameAmt = buildLedger({ start: '2026-06-01', days: 30, events: [
    { date: '2026-06-02', amount: 40 }, { date: '2026-06-03', amount: 40 },
    { date: '2026-06-04', amount: 40 }, { date: '2026-06-05', amount: 40 },
  ], mode: 'same' });
  assert.deepStrictEqual([HELD.postingEvidence(sameAmt).same, HELD.postingEvidence(sameAmt).disagree], [1, 0], 'consecutive identical-amount days after the first count as no evidence');

  const offset = buildLedger({ start: '2026-06-01', days: 12, events: [
    { date: '2026-06-04', amount: 15 }, { date: '2026-06-04', amount: -15 },
    { date: '2026-06-05', amount: 40 },
  ], mode: 'same' });
  assert.deepStrictEqual([HELD.postingEvidence(offset).same, HELD.postingEvidence(offset).disagree], [0, 0], 'offsetting pair on dPrev makes d ambiguous');

  const oneDisagree = buildLedger({ start: '2026-06-01', days: 30, events: base, mode: 'same' });
  oneDisagree.balances['2026-06-23'] = oneDisagree.balances['2026-06-22'];
  assert.deepStrictEqual([HELD.postingEvidence(oneDisagree).sameDay, HELD.postingEvidence(oneDisagree).disagree > 0], [false, true], 'single stale/next-day disagreement vetoes same-day');

  const backdated = buildLedger({ start: '2026-06-01', days: 30, events: base.concat([{ date: '2026-06-26', posted: '2026-06-26', amount: 75, pending_at: '2026-06-26T20:00:00Z', posted_by: '2026-06-28T09:00:00Z' }]), mode: 'same' });
  backdated.balances['2026-06-26'] = backdated.balances['2026-06-25'];
  backdated.balances['2026-06-27'] = backdated.balances['2026-06-25'];
  const rBack = HELD.postingEvidence(backdated);
  assert.deepStrictEqual([rBack.sameDay, rBack.same, rBack.disagree], [true, 8, 0], 'backdated pending->posted row is tainted without causing false disagreement');

  const onToday = buildLedger({ start: '2026-06-01', days: 24, events: base.slice(0, 7).concat([{ date: '2026-06-24', amount: 99 }]), mode: 'same' });
  onToday.today = '2026-06-24';
  assert.deepStrictEqual([HELD.postingEvidence(onToday).sameDay, HELD.postingEvidence(onToday).same], [false, 7], 'today is never counted as evidence');

  const sparseEvents = Array.from({ length: 8 }, (_, i) => ({ date: addDays('2026-06-03', i * 3), amount: 29 + i * 11 }));
  const sparseFull = buildLedger({ start: '2026-06-01', days: 30, events: sparseEvents, mode: 'same' });
  const sparseBal = Object.fromEntries(Object.entries(sparseFull.balances).filter(([d]) => d === '2026-06-01' || sparseEvents.some(e => e.date === d)));
  assert.deepStrictEqual([HELD.postingEvidence({ balances: sparseBal, rows: sparseFull.rows, today: sparseFull.today }).sameDay, HELD.postingEvidence({ balances: sparseBal, rows: sparseFull.rows, today: sparseFull.today }).same], [true, 8], 'sparse multi-day balance history (up to 7-day gaps) detects same-day');

  const cardPendHeld = buildLedger({ start: '2026-06-01', days: 35, events: base.concat([
    { date: '2026-06-25', amount: -200 },
    { date: '2026-06-28', posted: '2026-06-30', amount: 60, pending_at: '2026-06-29T20:00:00Z', posted_by: '2026-06-30T09:00:00Z' },
  ]), mode: 'same', isCard: true });
  cardPendHeld.balances['2026-06-28'] = round2(cardPendHeld.balances['2026-06-27'] - 60);
  cardPendHeld.balances['2026-06-29'] = cardPendHeld.balances['2026-06-28'];
  const rCardPend = HELD.postingEvidence(cardPendHeld);
  assert.deepStrictEqual([rCardPend.sameDay, rCardPend.disagree], [true, 0], 'no-limit card pending-held charge spanning Jun 28..30 is tainted cleanly from purchase date');

  const prePostPull = buildLedger({ start: '2026-06-01', days: 35, events: base.concat([
    { date: '2026-06-25', amount: -200 },
    { date: '2026-06-28', posted: '2026-06-30', amount: 60, pending_at: '2026-06-30T13:00:00Z', posted_by: '2026-06-30T19:00:00Z' },
  ]), mode: 'same', isCard: true });
  prePostPull.balances['2026-06-28'] = round2(prePostPull.balances['2026-06-27'] - 60);
  prePostPull.balances['2026-06-29'] = prePostPull.balances['2026-06-28'];
  assert.deepStrictEqual([HELD.postingEvidence(prePostPull).sameDay, HELD.postingEvidence(prePostPull).disagree], [true, 0], 'same-day pre-post pull (p0 === p) on pending-held card without inBalance stays clean');
  const pruned = HELD.postingEvidence(Object.assign({}, prePostPull, { today: '2026-09-05', inBalance: {} }));
  assert.deepStrictEqual([pruned.sameDay, pruned.disagree], [true, 0], '60-day inBalance pruning never turns an old pending-held charge into a disagreement');

  const midFailedPull = buildLedger({ start: '2026-06-01', days: 35, events: base.concat([
    { date: '2026-06-25', amount: -200 },
    { date: '2026-06-28', amount: 60 },
    { date: '2026-06-28', posted: '2026-07-01', amount: 60, pending_at: '2026-06-28T20:00:00Z', posted_by: '2026-07-01T09:00:00Z' },
  ]), mode: 'same', isCard: true });
  midFailedPull.balances['2026-06-29'] = round2(midFailedPull.balances['2026-06-28'] - 60);
  const rMidFail = HELD.postingEvidence(Object.assign({}, midFailedPull, { inBalance: { '2026-06-28': {}, '2026-06-29': null, '2026-06-30': {} } }));
  assert.deepStrictEqual([rMidFail.sameDay, rMidFail.disagree], [true, 0], 'multi-day pending span with an interior failed transaction pull (inBalance[d]=null) is tainted cleanly');

  const splitZero = buildLedger({ start: '2026-06-01', days: 35, events: base.concat([
    { date: '2026-06-25', amount: -200 },
    { date: '2026-06-28', amount: 60 }, { date: '2026-06-28', amount: -60 },
  ]), mode: 'same', isCard: true });
  splitZero.balances['2026-06-28'] = round2(splitZero.balances['2026-06-27'] - 60);
  assert.deepStrictEqual([HELD.postingEvidence(splitZero).sameDay, HELD.postingEvidence(splitZero).disagree >= 1], [false, true], 'net-zero day split across d and d+1 counts as disagreement');

  const activeDrop = buildLedger({ start: '2026-06-01', days: 35, events: base.concat([
    { date: '2026-06-27', amount: 45, deleted: true },
    { date: '2026-06-28', amount: 17 },
  ]), mode: 'same' });
  activeDrop.balances['2026-06-28'] = activeDrop.balances['2026-06-27'];
  assert.deepStrictEqual([HELD.postingEvidence(activeDrop).sameDay, HELD.postingEvidence(activeDrop).disagree], [true, 0], 'deleted row taints overlapping days cleanly');

  const activePend = buildLedger({ start: '2026-06-01', days: 35, events: base.concat([
    { date: '2026-07-04', amount: 30, pending: true },
    { date: '2026-07-04', amount: 21 },
  ]), mode: 'same' });
  activePend.balances['2026-07-04'] = activePend.balances['2026-07-03'];
  assert.deepStrictEqual([HELD.postingEvidence(activePend).sameDay, HELD.postingEvidence(activePend).disagree], [true, 0], 'pending row taints overlapping days cleanly');

  for (const blank of [null, '']) {
    const direct = HELD.postingEvidence({
      balances: { '2026-06-22': 94, '2026-06-23': blank, '2026-06-24': 0 },
      rows: [{ transaction_id: 'r1', date: '2026-06-23', posted: '2026-06-23', amount: 94 }],
      today: '2026-06-26',
    });
    assert.strictEqual(direct.same, 0, `postingEvidence ignores ${JSON.stringify(blank)} balance instead of coercing to 0`);
  }
  const sameLed = buildLedger({ start: '2026-06-01', days: 30, events: base, mode: 'same' });
  const withNullBal = HELD.sameDayAccounts({
    accounts: [{ account_id: 'a1', account_type: 'depository' }],
    history: Object.entries(sameLed.balances)
      .map(([date, current_balance]) => ({ account_id: 'a1', date, current_balance }))
      .concat([{ account_id: 'a1', date: '2026-06-23', current_balance: null }, { account_id: 'a1', date: '2026-06-20', current_balance: '' }]),
    rowsByAccount: { a1: sameLed.rows },
    today: '2026-07-01',
  });
  assert.strictEqual(withNullBal.has('a1'), true, 'null and empty-string current_balance entries on posting days are ignored rather than coerced to 0');
});

async function runBank({ sameDay = {}, historyStart = '2026-06-01', historyDays = 30, extra = [], noLimit = false, cardPaymentInHistory = true }) {
  const home = household('2026-06-30'), web = new FakePlaid(home), store = new D1Store(d1());
  await store.migrate();
  const [checking, savings] = home.bank.accounts, card = home.card.accounts[0];
  home.bank.transactions = [];
  home.card.transactions = [];
  const startChk = 4000, startSav = 8000, startCard = 500;
  const scheduled = [];
  let seq = 1;
  const addHist = (account, day, amount, name, pfc) => scheduled.push({
    id: `h${seq++}`, account, made: day, posted: day, amount, name, pfc,
    shownAt: `${day}T10:00`, postsAt: `${day}T10:00`,
    countsFrom: sameDay[account] ? `${day}T10:00` : `${addDays(day, 1)}T03:00`,
  });
  for (let i = 0; i < Math.floor((historyDays - 3) / 3); i++) {
    const day = addDays(historyStart, 1 + i * 3);
    if (day >= '2026-06-29') break;
    addHist('chk', day, 31 + i * 9, `VENDOR ${i + 1}`, ['GENERAL_MERCHANDISE', 'OTHER_GENERAL_MERCHANDISE']);
    addHist('sav', day, -(40 + i * 11), `SAVINGS DEPOSIT ${i + 1}`, ['INCOME', 'INTEREST_EARNED']);
    addHist('crd', day, 19 + i * 7, `CARD SHOP ${i + 1}`, ['FOOD_AND_DRINK', 'RESTAURANT']);
  }
  if (cardPaymentInHistory && historyDays >= 20) {
    const payDay = addDays(historyStart, 14);
    addHist('crd', payDay, -250, 'CARD REFUND', ['FOOD_AND_DRINK', 'RESTAURANT']);
  }
  const julyBuy = { id: 'july-groceries', account: 'crd', made: '2026-07-02', posted: '2026-07-02', amount: 20, name: 'GREEN GROCER 0041', merchant: 'Green Grocer', pfc: ['FOOD_AND_DRINK', 'GROCERIES'], shownAt: '2026-07-02T12:00', postsAt: '2026-07-02T12:00', countsFrom: sameDay.crd ? '2026-07-02T12:00' : '2026-07-03T03:00' };
  const all = scheduled.concat([julyBuy], extra.map((e, k) => Object.assign({ id: `x${k + 1}`, made: '2026-06-30', posted: '2026-06-30', name: 'EVENING ITEM', pfc: ['GENERAL_MERCHANDISE', 'OTHER_GENERAL_MERCHANDISE'] }, e)));
  const at = { ms: 0 };
  const stateOf = x => {
    const by = local => !!local && at.ms >= clock(local);
    if (!by(x.shownAt) || (by(x.dropsAt) && !by(x.backAt))) return null;
    const posted = by(x.postsAt);
    const held = posted ? !x.countsFrom || by(x.countsFrom) : !!x.held;
    const id = `${x.id}${posted ? '-p' : ''}${by(x.sentAgainAt) ? '-again' : ''}`;
    const amount = posted && x.postsAs != null ? x.postsAs : x.amount;
    return { x, id, posted, held, amount, date: posted ? (x.postedOn || x.postsAt.slice(0, 10)) : x.made, linked: posted && !x.unlinked && !by(x.sentAgainAt) };
  };
  const answer = web.answer.bind(web);
  web.answer = (route, b) => {
    const it = web.items.get(b.access_token);
    if (route !== '/transactions/sync') return answer(route, b);
    const [cursor, before = ''] = String(b.cursor || 'c0').split('/');
    const r = answer(route, Object.assign({}, b, { cursor }));
    const had = before.split(',').filter(Boolean);
    const now = all.map(stateOf).filter(s => s && (s.x.account === 'crd') === (it.bank === 'card'));
    for (const id of had) if (!now.some(s => s.id === id)) r.removed.push({ transaction_id: web.id(it, id) });
    for (const s of now.filter(s => !had.includes(s.id))) {
      const was = s.linked && had.find(id => id === s.x.id);
      const row = web.row(it, { id: s.id, account: s.x.account, date: s.date, amount: s.amount, name: s.x.name, merchant: s.x.merchant || null, pending: !s.posted, pfc: s.x.pfc });
      r.added.push(Object.assign(row, { authorized_date: s.x.made }, was ? { pending_transaction_id: web.id(it, was) } : {}));
    }
    return Object.assign(r, { next_cursor: [r.next_cursor, now.map(s => s.id).join(',')].join('/') });
  };
  const link = (which, name) => CN.linked({ store, call: SYNC.plaidClient({ fetchImpl: web.fetchImpl, ...PLAID }), plaid: PLAID, st: {}, now: new Date(clock(`${historyStart}T09:00`)) }, { publicToken: web.publicToken(which), institution: { institution_id: `ins_${which}`, name } });
  await link('bank', 'First Bank');
  await link('card', 'Summit');
  const pull = async local => {
    at.ms = clock(local);
    const now = all.map(stateOf).filter(Boolean);
    const sumHeld = acct => now.filter(s => s.x.account === acct && s.held).reduce((a, s) => a + s.amount, 0);
    const sumWait = acct => now.filter(s => s.x.account === acct && !s.held && s.amount > 0).reduce((a, s) => a + s.amount, 0);
    checking.balance = round2(startChk - sumHeld('chk'));
    checking.available = round2(checking.balance - sumWait('chk'));
    savings.balance = savings.available = round2(startSav - sumHeld('sav'));
    card.balance = round2(startCard + sumHeld('crd'));
    card.limit = noLimit ? null : 6000;
    card.available = noLimit ? null : round2(6000 - card.balance - sumWait('crd'));
    return BR.pull({ store, plaid: PLAID, timeZone: ZONE, now: new Date(at.ms), fetchImpl: web.fetchImpl, source: 'timer' });
  };
  await pull(`${historyStart}T20:30`);
  const doc = async key => JSON.parse((await store.getDoc(key)).text);
  const edit = async fn => {
    const d = await doc('budgets/periods');
    fn(d);
    const r = await API.data(store, { method: 'PUT', key: 'budgets/periods', body: JSON.stringify(d), ifMatch: d.savedAt || null });
    assert.ok(r.status < 400, JSON.stringify(r));
  };
  await edit(d => { d.plan.periods = [period('june', historyStart, '2026-06-30'), period('july', '2026-07-01', '2026-07-31')]; });
  for (let k = 1; k < historyDays; k++) {
    const day = addDays(historyStart, k);
    if (day > '2026-06-30') break;
    await pull(`${day}T20:30`);
  }
  const trueCashOn = cutoff => {
    const isMove = x => x.pfc && (x.pfc[0] === 'LOAN_PAYMENTS' || /^TRANSFER_/.test(x.pfc[0]));
    const done = all.filter(x => !isMove(x) && x.made <= cutoff && (!x.dropsAt || x.dropsAt > '2026-07-06T09:00'));
    const net = acct => done.filter(x => x.account === acct).reduce((a, x) => a + (x.postsAs != null ? x.postsAs : x.amount), 0);
    return round2((startChk - net('chk')) + (startSav - net('sav')) - (startCard + net('crd')));
  };
  const pictured = async (day = '2026-07-06') => (await BR.picture(store, day)).P;
  const budget = async (day = '2026-07-06') => { const P = await pictured(day); return P.analyzePeriod(P.periods().find(x => x.id === 'july')); };
  const opening = async () => (await doc('budgets/periods')).plan.periods.find(x => x.id === 'july').opening;
  const imp = async () => doc('imports/banks');
  return { store, web, pull, edit, budget, opening, imp, trueCashOn, told: async () => MCP.TOOLS.find(t => t.name === 'budget').view(await pictured(), { period: 'july' }).opening };
}

test('a same-day checking account is detected per account with no extra bank calls, counts evening postings once, updates notInBalances, and says so in source', async () => {
  const charge = { account: 'chk', amount: 180, name: 'HARBOR PLUMBING', shownAt: '2026-06-30T18:00', postsAt: '2026-06-30T18:00', countsFrom: '2026-06-30T18:00' };
  const deposit = { account: 'chk', amount: -1250, name: 'NORTHWIND PAYROLL', pfc: ['INCOME', 'WAGES'], shownAt: '2026-06-30T18:00', postsAt: '2026-06-30T18:00', countsFrom: '2026-06-30T18:00' };
  const savNext = { account: 'sav', amount: -55, name: 'INTEREST PAID', pfc: ['INCOME', 'INTEREST_EARNED'], shownAt: '2026-06-30T18:00', postsAt: '2026-06-30T18:00', countsFrom: '2026-07-01T03:00' };

  const p = await runBank({ sameDay: { chk: true, sav: false, crd: false }, historyStart: '2026-06-01', historyDays: 30, extra: [charge, deposit, savNext] });
  const askedBefore = p.web.asked.length;
  await p.pull('2026-07-01T09:00');
  const askedDelta = p.web.asked.slice(askedBefore);
  assert.ok(!askedDelta.includes('/transactions/get'), 'no extra bank calls for posting-day detection');
  await p.pull('2026-07-06T09:00');
  const A = await p.budget(), o = await p.opening(), imp = await p.imp();
  assert.strictEqual(A.opening.cash, p.trueCashOn('2026-06-30'), 'same-day checking charge + deposit and next-day savings deposit all counted once');
  assert.strictEqual(A.recon.diff, 0);
  assert.strictEqual(o.pendingNet, -55, 'only next-day savings deposit is pendingNet');
  assert.match(o.source, /First Bank Everyday Checking was counted as showing postings the same day/);
  assert.ok(!/High Yield Savings.*same day/i.test(o.source), 'next-day savings at the same bank stays on default and is not named');
  assert.strictEqual((imp.coverage.notInBalances || {})['2026-06-30'] || 0, -55, 'notInBalances excludes same-day checking postings and keeps next-day savings');

  const short = await runBank({ sameDay: { chk: true, sav: false, crd: false }, historyStart: '2026-06-15', historyDays: 16, extra: [charge] });
  await short.pull('2026-07-01T09:00');
  const os = await short.opening();
  assert.strictEqual(os.pendingNet, 180, 'before threshold is met, checking stays on the default next-day rule');
  assert.ok(!/showing postings the same day/.test(os.source), 'default rule adds nothing to source');
});

test('a same-day checking account paying a next-day or same-day card around period start counts the payment once, including cross-day payments', async () => {
  for (const [label, sameDay, leftDay, rightDay, expectBetween] of [
    ['same-day chk -> next-day card (Jun 30 -> Jul 2)', { chk: true, crd: false }, '2026-06-30', '2026-07-02', 300],
    ['same-day chk -> next-day card (Jun 30 -> Jun 29)', { chk: true, crd: false }, '2026-06-30', '2026-06-29', 0],
    ['same-day chk -> next-day card (Jun 30 -> Jun 30)', { chk: true, crd: false }, '2026-06-30', '2026-06-30', 300],
    ['same-day chk -> same-day card (Jun 30 -> Jun 30)', { chk: true, crd: true }, '2026-06-30', '2026-06-30', 0],
  ]) {
    const left = { account: 'chk', amount: 300, made: leftDay, posted: leftDay, name: 'PAYMENT TO CARD', pfc: ['LOAN_PAYMENTS', 'CREDIT_CARD_PAYMENT'], shownAt: `${leftDay}T12:00`, postsAt: `${leftDay}T12:00`, countsFrom: sameDay.chk ? `${leftDay}T12:00` : `${addDays(leftDay, 1)}T03:00` };
    const right = { account: 'crd', amount: -300, made: rightDay, posted: rightDay, name: 'PAYMENT THANK YOU', pfc: ['LOAN_PAYMENTS', 'CREDIT_CARD_PAYMENT'], shownAt: `${rightDay}T12:00`, postsAt: `${rightDay}T12:00`, countsFrom: sameDay.crd ? `${rightDay}T12:00` : `${addDays(rightDay, 1)}T03:00` };
    const p = await runBank({ sameDay, historyStart: '2026-06-01', historyDays: 30, extra: [left, right] });
    for (const at of ['2026-07-01T09:00', '2026-07-02T15:00', '2026-07-03T09:00', '2026-07-06T09:00']) await p.pull(at);
    const A = await p.budget(), o = await p.opening();
    assert.deepStrictEqual([A.opening.cash, A.opening.betweenAccounts || 0, A.recon.diff], [p.trueCashOn('2026-06-30'), expectBetween, 0], `${label}: ${o.source}`);
    if (sameDay.chk && sameDay.crd) assert.match(o.source, /First Bank Everyday Checking and Summit Rewards Card were counted as showing postings the same day/);
    else assert.match(o.source, /First Bank Everyday Checking was counted as showing postings the same day/);
  }
});

test('a same-day account still counts a pending-then-backdated evening charge as not in the balance, ignores re-sent evening rows on checking and cards with a limit, and still puts back dropped pending held charges', async () => {
  const pendBack = { account: 'chk', amount: 140, made: '2026-06-30', name: 'LATE POSTING', shownAt: '2026-06-30T18:00', postsAt: '2026-07-01T05:00', postedOn: '2026-06-30', countsFrom: '2026-07-01T05:00' };
  const resentChk = { account: 'chk', amount: 85, made: '2026-06-30', name: 'EVENING SHOP', shownAt: '2026-06-30T18:00', postsAt: '2026-06-30T18:00', countsFrom: '2026-06-30T18:00', sentAgainAt: '2026-07-05T05:00' };
  const resentCard = { account: 'crd', amount: 85, made: '2026-06-30', name: 'CARD EVENING SHOP', shownAt: '2026-06-30T18:00', postsAt: '2026-06-30T18:00', countsFrom: '2026-06-30T18:00', sentAgainAt: '2026-07-05T05:00' };
  const p = await runBank({ sameDay: { chk: true, crd: true }, historyStart: '2026-06-01', historyDays: 30, extra: [pendBack, resentChk, resentCard] });
  await p.pull('2026-07-01T09:00');
  const firstCash = (await p.budget()).opening.cash;
  assert.strictEqual(firstCash, p.trueCashOn('2026-06-30'), 'pending->backdated charge subtracted once, posted same-day charges not subtracted');
  await p.pull('2026-07-05T09:00');
  await p.pull('2026-07-06T09:00');
  const A = await p.budget(), imp = await p.imp();
  assert.deepStrictEqual([A.opening.cash, A.recon.diff], [firstCash, 0], 're-sent evening rows on checking and card with limit never change the opening');
  assert.ok(!/dropped or lowered/.test(A.opening.source), A.opening.source);
  assert.strictEqual((imp.coverage.notInBalances || {})['2026-06-30'] || 0, 140, 'notInBalances holds only the pending->backdated charge, with no phantom negative from re-sent card row');

  const droppedHeld = { account: 'crd', amount: 60, made: '2026-06-30', name: 'HELD PENDING', shownAt: '2026-06-30T18:00', held: true, dropsAt: '2026-07-05T05:00' };
  const pDrop = await runBank({ sameDay: { crd: true }, historyStart: '2026-06-01', historyDays: 30, extra: [droppedHeld] });
  await pDrop.pull('2026-07-01T09:00');
  await pDrop.pull('2026-07-05T09:00');
  await pDrop.pull('2026-07-06T09:00');
  const AD = await pDrop.budget();
  assert.deepStrictEqual([AD.opening.cash, AD.recon.diff], [pDrop.trueCashOn('2026-06-30'), 0], 'truly dropped pending held charge on a same-day card is still put back');
  assert.match(AD.opening.source, /dropped or lowered/);
});

test('a same-day credit card with no limit counts evening charges and refunds once without a couldn’t-tell warning', async () => {
  const charge = { account: 'crd', amount: 60, name: 'WINTER COATS', shownAt: '2026-06-30T18:00', postsAt: '2026-06-30T18:00', countsFrom: '2026-06-30T18:00' };
  const refund = { account: 'crd', amount: -25, name: 'COAT REFUND', shownAt: '2026-06-30T18:00', postsAt: '2026-06-30T18:00', countsFrom: '2026-06-30T18:00' };
  const p = await runBank({ sameDay: { crd: true }, historyStart: '2026-06-01', historyDays: 30, extra: [charge, refund], noLimit: true });
  await p.pull('2026-07-01T09:00');
  await p.pull('2026-07-06T09:00');
  const A = await p.budget(), o = await p.opening();
  assert.deepStrictEqual([A.opening.cash, o.pendingNet, A.recon.diff], [p.trueCashOn('2026-06-30'), 0, 0]);
  assert.ok(!/couldn’t tell/.test(o.source), o.source);
  assert.match(o.source, /Summit Rewards Card was counted as showing postings the same day/);
});

test('an opening that is still settling updates once same-day posting is confirmed, while a manual or settled opening never changes', async () => {
  const charge = { account: 'chk', amount: 180, name: 'HARBOR PLUMBING', shownAt: '2026-06-30T18:00', postsAt: '2026-06-30T18:00', countsFrom: '2026-06-30T18:00' };
  const extraLater = Array.from({ length: 6 }, (_, i) => ({
    account: 'chk', amount: 42 + i * 13, made: addDays('2026-07-02', i * 3), posted: addDays('2026-07-02', i * 3),
    name: `JULY VENDOR ${i + 1}`, shownAt: `${addDays('2026-07-02', i * 3)}T12:00`, postsAt: `${addDays('2026-07-02', i * 3)}T12:00`, countsFrom: `${addDays('2026-07-02', i * 3)}T12:00`,
  }));

  const settling = await runBank({ sameDay: { chk: true }, historyStart: '2026-06-15', historyDays: 16, extra: [charge].concat(extraLater) });
  await settling.pull('2026-07-01T09:00');
  const before = await settling.opening();
  assert.strictEqual(before.pendingNet, 180, 'starts on default next-day rule');
  for (let d = 2; d <= 20; d++) await settling.pull(`${addDays('2026-07-01', d)}T20:30`);
  const after = await settling.opening();
  assert.strictEqual(after.pendingNet, 0, 'still-settling opening updates once 8 agreeing days span 21+ days');
  assert.match(after.source, /First Bank Everyday Checking was counted as showing postings the same day/);

  const manual = await runBank({ sameDay: { chk: true }, historyStart: '2026-06-15', historyDays: 16, extra: [charge].concat(extraLater) });
  await manual.pull('2026-07-01T09:00');
  await manual.edit(d => { delete d.plan.periods[1].opening.auto; });
  const manualKept = await manual.opening();
  for (let d = 2; d <= 20; d++) await manual.pull(`${addDays('2026-07-01', d)}T20:30`);
  assert.deepStrictEqual(await manual.opening(), manualKept, 'manual opening never changes');

  const settled = await runBank({ sameDay: { chk: true }, historyStart: '2026-06-15', historyDays: 16, extra: [charge].concat(extraLater) });
  await settled.pull('2026-07-01T09:00');
  await settled.edit(d => { d.plan.periods[1].opening.settlesOn = '2026-07-05'; });
  const settledKept = await settled.opening();
  for (let d = 2; d <= 20; d++) await settled.pull(`${addDays('2026-07-01', d)}T20:30`);
  assert.deepStrictEqual(await settled.opening(), settledKept, 'settled opening never changes even after threshold is reached');
});
