'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const root = path.join(__dirname, '..');
const Demo = require(path.join(root, 'api', 'demo.js'));
const MCP = require(path.join(root, 'api', 'mcp.js'));
const B = require(path.join(root, 'core', 'budget.js'));
const { run } = require('./helpers/hub.js');
const { buyer, LAST_PULL, FIRST_PULL, LATER } = require('./helpers/period-start.js');
const { addDays } = require('./helpers/fake-plaid.js');

const EVE = '2026-12-31', SIM = Demo.SIM_ID, EVENING = '2027-07-04', DAYS = ['2027-07-05', '2027-07-12', '2027-07-19', '2027-08-16'];
const RENT = 2200, SHARE = 1100, BASE_BAL = 5000;
const built = Demo.build(EVE), clone = x => JSON.parse(JSON.stringify(x));
const stored = docs => Object.fromEntries(Object.entries(docs).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
const r2 = v => Math.round(v * 100) / 100;

const RENT_EVENT = {
  id: 'july-rent', label: 'July rent', date: '2027-07-03', amount: -(RENT - SHARE), applies: 'all', match: ['rent'],
  payback: { from: 'Alex', amount: SHARE, by: '2027-07-03' },
};

function scenario(day, { checkingOnEve, txns = [], deposits = [], edit = null }) {
  const docs = Object.fromEntries(Object.entries(built.docs).map(([k, v]) => [k, typeof v === 'string' && /^[[{]/.test(v) ? JSON.parse(v) : clone(v)]));
  docs['budgets/periods'].plan.periods = docs['budgets/periods'].plan.periods.filter(p => p.start <= EVE);
  docs['plans/events'].plan.events.push(clone(RENT_EVENT));
  if (edit) edit(docs);
  const latest = Object.values(B.latestBalances(built.series.balances));
  const chkId = latest.find(x => x.bucket === 'cash').account;
  const balOn = (date, bal) => latest.map(r => Object.assign({}, r, { date }, r.account === chkId ? { balance: bal } : {}));
  const balances = built.series.balances.concat(balOn(EVENING, checkingOnEve), balOn(day, checkingOnEve)).filter(r => r.date <= day);
  const seenTx = txns.filter(t => t.date <= day && (!t.filedOn || t.filedOn <= day)).map((t, k) => Object.assign({ id: `t${k}`, account: chkId, key: 'rent', name: 'Rent' }, t));
  const seenDep = deposits.filter(d => d.date <= day).map((d, k) => Object.assign({ id: `d${k}`, account: chkId, kind: 'other', name: 'Alex transfer', income: false }, d));
  docs['budgets/deposits'].deposits = (docs['budgets/deposits'].deposits || []).concat(seenDep);
  const daily = built.series.daily.concat(seenTx.map(t => ({ date: t.date, key: t.key, amount: t.amount, count: 1 })));
  const transactions = (built.series.transactions || []).concat(seenTx);
  return { docs, series: Object.assign({}, built.series, { balances, daily, transactions }) };
}

async function startCash(day, opts) {
  const D = scenario(day, opts);
  const P = await MCP.stateOf(stored(D.docs), D.series, day);
  return P.S.models[SIM].handoff.northwind.at;
}

const UTILITIES = [
  { date: '2027-07-07', key: 'rent', amount: 145, name: 'Electric bill' },
  { date: '2027-07-08', key: 'rent', amount: -145, name: 'Alex utilities' },
];
const AUG_RENT = [
  { date: '2027-08-01', key: 'rent', amount: RENT, name: 'Rent' },
  { date: '2027-08-03', key: 'rent', amount: -SHARE, name: 'Alex rent' },
];
const AUG_EVENT = {
  id: 'aug-rent', label: 'August rent', date: '2027-08-03', amount: -(RENT - SHARE), applies: 'all', match: ['rent'],
  payback: { from: 'Alex', amount: SHARE, by: '2027-08-03' },
};

test('rent and payback around a job start count once on evidence across every case, with utilities and next month’s rent beside it', async () => {
  const baseAt = await startCash('2027-07-05', { checkingOnEve: BASE_BAL, edit: docs => { docs['plans/events'].plan.events = docs['plans/events'].plan.events.filter(e => e.id !== 'july-rent'); } });
  const BASE = baseAt.cash;
  const cases = [
    {
      name: '1. both land before the start',
      checkingOnEve: BASE_BAL - RENT + SHARE,
      txns: [{ date: '2027-07-03', amount: RENT }, { date: '2027-07-03', amount: -SHARE }],
      want: [BASE - SHARE, BASE - SHARE, BASE - SHARE, BASE - SHARE],
    },
    {
      name: '2a. Saturday rent posts Monday, payback before start',
      checkingOnEve: BASE_BAL + SHARE,
      txns: [{ date: '2027-07-03', amount: -SHARE }, { date: '2027-07-05', amount: RENT }],
      want: [BASE - SHARE, BASE - SHARE, BASE - SHARE, BASE - SHARE],
    },
    {
      name: '2b. Saturday rent posts Tuesday, payback before start',
      checkingOnEve: BASE_BAL + SHARE,
      txns: [{ date: '2027-07-03', amount: -SHARE }, { date: '2027-07-06', amount: RENT }],
      want: [BASE - SHARE, BASE - SHARE, BASE - SHARE, BASE - SHARE],
    },
    {
      name: '3a. payback lands on the first day, filed immediately',
      checkingOnEve: BASE_BAL - RENT,
      txns: [{ date: '2027-07-03', amount: RENT }, { date: '2027-07-05', amount: -SHARE }],
      want: [BASE - SHARE, BASE - SHARE, BASE - SHARE, BASE - SHARE],
    },
    {
      name: '3b. payback lands on the first day, filed a week later',
      checkingOnEve: BASE_BAL - RENT,
      txns: [{ date: '2027-07-03', amount: RENT }, { date: '2027-07-05', filedOn: '2027-07-12', amount: -SHARE }],
      deposits: [{ date: '2027-07-05', amount: SHARE }],
      want: [BASE - SHARE, BASE - SHARE, BASE - SHARE, BASE - SHARE],
    },
    {
      name: '4. both are late',
      checkingOnEve: BASE_BAL,
      txns: [{ date: '2027-07-06', amount: RENT }, { date: '2027-07-07', amount: -SHARE }],
      want: [BASE - SHARE, BASE - SHARE, BASE - SHARE, BASE - SHARE],
    },
    {
      name: '5a. payback comes short (still at least half)',
      checkingOnEve: BASE_BAL - RENT,
      txns: [{ date: '2027-07-03', amount: RENT }, { date: '2027-07-06', amount: -700 }],
      want: [BASE - SHARE, BASE - RENT + 700, BASE - RENT + 700, BASE - RENT + 700],
    },
    {
      name: '5b. payback never comes',
      checkingOnEve: BASE_BAL - RENT,
      txns: [{ date: '2027-07-03', amount: RENT }],
      want: [BASE - SHARE, BASE - RENT, BASE - RENT, BASE - RENT],
    },
    {
      name: '6. rent posts for more than planned',
      checkingOnEve: BASE_BAL + SHARE,
      txns: [{ date: '2027-07-03', amount: -SHARE }, { date: '2027-07-06', amount: RENT + 35 }],
      want: [BASE - SHARE, BASE - SHARE - 35, BASE - SHARE - 35, BASE - SHARE - 35],
    },
    {
      name: '7. payback covers the whole rent instead of the share',
      checkingOnEve: BASE_BAL - RENT,
      txns: [{ date: '2027-07-03', amount: RENT }, { date: '2027-07-06', amount: -RENT }],
      want: [BASE - SHARE, BASE, BASE, BASE],
    },
    {
      name: '8. late payback arrives in two parts',
      checkingOnEve: BASE_BAL - RENT,
      txns: [{ date: '2027-07-03', amount: RENT }, { date: '2027-07-06', amount: -600 }, { date: '2027-07-08', amount: -500 }],
      want: [BASE - SHARE, BASE - SHARE, BASE - SHARE, BASE - SHARE],
    },
  ];
  for (const c of cases) {
    for (const [k, day] of DAYS.entries()) {
      const plain = await startCash(day, c);
      assert.strictEqual(plain.cash, r2(c.want[k]), `${c.name} on ${day}`);
      const withUtil = await startCash(day, Object.assign({}, c, { txns: c.txns.concat(UTILITIES) }));
      assert.strictEqual(withUtil.cash, plain.cash, `${c.name} + utilities on ${day}`);
      const withAug = await startCash(day, Object.assign({}, c, { txns: c.txns.concat(AUG_RENT) }));
      assert.strictEqual(withAug.cash, plain.cash, `${c.name} + August rent on ${day}`);
      const withAugEvent = await startCash(day, Object.assign({}, c, { txns: c.txns.concat(AUG_RENT), edit: docs => { docs['plans/events'].plan.events.push(clone(AUG_EVENT)); } }));
      assert.strictEqual(withAugEvent.cash, plain.cash, `${c.name} + August rent event on ${day}`);
    }
  }
});

test('rent and its payback are held back together when something in the bank could already be one of them, and Where you start reports money on the way', async () => {
  const baseAt = await startCash('2027-07-05', { checkingOnEve: BASE_BAL, edit: docs => { docs['plans/events'].plan.events = docs['plans/events'].plan.events.filter(e => e.id !== 'july-rent'); } });
  const BASE = baseAt.cash;
  const held = await startCash('2027-07-05', { checkingOnEve: BASE_BAL, deposits: [{ date: '2027-07-02', amount: SHARE }] });
  assert.strictEqual(held.cash, BASE, 'an unfiled deposit before the start that could be the payback holds back both');

  const D = scenario('2027-07-12', { checkingOnEve: BASE_BAL + SHARE, txns: [{ date: '2027-07-03', amount: -SHARE }, { date: '2027-07-06', amount: RENT }] });
  const page = await run(root, { seed: D, now: Date.parse('2027-07-12T17:00:00Z'), quiet: true, page: 'app/decision.html', pathname: `/d/${SIM}/` });
  await page.settle();
  const card = /<h2>Where you start<\/h2>[\s\S]*?<table/.exec(String(page.dom.getSel('#panel-inputs').innerHTML))[0].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  assert.ok(card.includes('Money still to come or go that evening is counted too:'), card);
});

test('partial pre-start paybacks and early-paid or unfiled tax events are never double-counted', async () => {
  const baseAt = await startCash('2027-07-05', { checkingOnEve: BASE_BAL, edit: docs => { docs['plans/events'].plan.events = docs['plans/events'].plan.events.filter(e => e.id !== 'july-rent'); } });
  const BASE = baseAt.cash;
  const partPayback = {
    checkingOnEve: BASE_BAL - RENT + 300,
    txns: [{ date: '2027-07-03', amount: RENT }, { date: '2027-07-03', amount: -300 }, { date: '2027-07-06', amount: -800 }],
  };
  for (const day of DAYS) assert.strictEqual((await startCash(day, partPayback)).cash, r2(BASE - SHARE), `partial pre-start payback on ${day}`);

  const claimedEarly = {
    checkingOnEve: BASE_BAL - 1500,
    txns: [{ date: '2027-06-15', key: 'events/State tax', amount: 1500, name: 'State tax' }],
    edit: docs => {
      docs['plans/events'].plan.events = docs['plans/events'].plan.events.filter(e => e.id !== 'july-rent')
        .concat({ id: 'st-tax', label: 'State tax', date: '2027-07-03', amount: -1500, applies: 'all', claim: { name: 'State tax' } });
    },
  };
  assert.strictEqual((await startCash('2027-07-05', claimedEarly)).cash, r2(BASE - 1500), 'claimed event paid 18 days early is already settled');

  const unfiledTax = {
    checkingOnEve: BASE_BAL - 1500,
    edit: docs => {
      docs['plans/events'].plan.events = docs['plans/events'].plan.events.filter(e => e.id !== 'july-rent')
        .concat({ id: 'tr', label: 'Federal tax', source: 'taxes/2026', date: '2027-07-03', amount: -1500, applies: 'all', claim: { name: 'IRS' } });
      docs['budgets/deposits'].taxPayments = (docs['budgets/deposits'].taxPayments || []).concat({ id: 'tp1', date: '2027-06-25', amount: 1500, name: 'IRS TREAS' });
    },
  };
  assert.strictEqual((await startCash('2027-07-05', unfiledTax)).cash, r2(BASE - 1500), 'unfiled tax payment before start is already settled');

  const earlyRefunded = {
    checkingOnEve: BASE_BAL,
    txns: [
      { date: '2027-06-25', key: 'events/State tax', amount: 1500, name: 'State tax' },
      { date: '2027-06-27', key: 'events/State tax', amount: -1500, name: 'State tax refund' },
      { date: '2027-07-06', key: 'events/State tax', amount: 1500, name: 'State tax' },
    ],
    edit: docs => {
      docs['plans/events'].plan.events = docs['plans/events'].plan.events.filter(e => e.id !== 'july-rent')
        .concat({ id: 'st-tax', label: 'State tax', date: '2027-07-03', amount: -1500, applies: 'all', claim: { name: 'State tax' } });
    },
  };
  assert.strictEqual((await startCash('2027-07-05', earlyRefunded)).cash, r2(BASE - 1500), 'refunded early payment still counts open on start day');
  assert.strictEqual((await startCash('2027-07-12', earlyRefunded)).cash, r2(BASE - 1500), 'refunded early payment counts the replacement row');

  const refundedOnDue = {
    checkingOnEve: BASE_BAL,
    txns: [
      { date: '2027-06-25', key: 'events/State tax', amount: 1500, name: 'State tax' },
      { date: '2027-07-03', key: 'events/State tax', amount: -1500, name: 'State tax refund' },
      { date: '2027-07-06', key: 'events/State tax', amount: 1500, name: 'State tax' },
    ],
    edit: docs => {
      docs['plans/events'].plan.events = docs['plans/events'].plan.events.filter(e => e.id !== 'july-rent')
        .concat({ id: 'st-tax', label: 'State tax', date: '2027-07-03', amount: -1500, applies: 'all', claim: { name: 'State tax' } });
    },
  };
  assert.strictEqual((await startCash('2027-07-05', refundedOnDue)).cash, r2(BASE - 1500), 'early payment refunded on due date still counts open on start day');
  assert.strictEqual((await startCash('2027-07-12', refundedOnDue)).cash, r2(BASE - 1500), 'early payment refunded on due date counts replacement row');

  const pbAfterDue = {
    checkingOnEve: BASE_BAL - 1000,
    txns: [
      { date: '2027-06-28', key: 'events/Group trip', amount: 2000, name: 'Group trip' },
      { date: '2027-07-03', key: 'events/Group trip', amount: -1000, name: 'Alex payback' },
    ],
    edit: docs => {
      docs['plans/events'].plan.events = docs['plans/events'].plan.events.filter(e => e.id !== 'july-rent')
        .concat({ id: 'grp', label: 'Group trip', date: '2027-07-03', amount: -1000, applies: 'all', claim: { name: 'Group trip' }, payback: { from: 'Alex', amount: 1000, by: '2027-07-04' } });
    },
  };
  assert.strictEqual((await startCash('2027-07-05', pbAfterDue)).cash, r2(BASE - 1000), 'early cost with payback received on due date (before pb.by) is not double-counted');

  const pbBeforeDue = {
    checkingOnEve: BASE_BAL - 1500,
    txns: [
      { date: '2027-06-28', key: 'events/Group trip', amount: 2000, name: 'Group trip' },
      { date: '2027-07-02', key: 'events/Group trip', amount: -500, name: 'Alex part 1' },
      { date: '2027-07-06', key: 'events/Group trip', amount: -500, name: 'Alex part 2' },
    ],
    edit: docs => {
      docs['plans/events'].plan.events = docs['plans/events'].plan.events.filter(e => e.id !== 'july-rent')
        .concat({ id: 'grp', label: 'Group trip', date: '2027-07-03', amount: -1000, applies: 'all', claim: { name: 'Group trip' }, payback: { from: 'Alex', amount: 1000, by: '2027-07-01' } });
    },
  };
  assert.strictEqual((await startCash('2027-07-12', pbBeforeDue)).cash, r2(BASE - 1000), 'early cost with partial payback after pb.by still counts late remainder');

  const pbBeforeLaterDue = {
    checkingOnEve: BASE_BAL - 2000,
    txns: [
      { date: '2027-06-28', key: 'events/Group trip', amount: 2000, name: 'Group trip' },
      { date: '2027-07-06', key: 'events/Group trip', amount: -1000, name: 'Alex late' },
    ],
    edit: docs => {
      docs['plans/events'].plan.events = docs['plans/events'].plan.events.filter(e => e.id !== 'july-rent')
        .concat({ id: 'grp', label: 'Group trip', date: '2027-07-10', amount: -1000, applies: 'all', claim: { name: 'Group trip' }, payback: { from: 'Alex', amount: 1000, by: '2027-07-03' } });
    },
  };
  assert.strictEqual((await startCash('2027-07-12', pbBeforeLaterDue)).cash, r2(BASE - 1000), 'payback arriving after evening but before cost due date is not absorbed into earlyBefore');

  const biweekly = {
    checkingOnEve: BASE_BAL - 1000,
    txns: [
      { date: '2027-07-03', key: 'rent', amount: 1000, name: 'Cleaning' },
      { date: '2027-07-17', key: 'rent', amount: 1000, name: 'Cleaning' },
      { date: '2027-07-18', key: 'rent', amount: -500, name: 'Alex cleaning' },
    ],
    edit: docs => {
      docs['plans/events'].plan.events = docs['plans/events'].plan.events.filter(e => e.id !== 'july-rent')
        .concat({ id: 'clean', label: 'Cleaning', date: '2027-07-03', amount: -500, applies: 'all', match: ['rent'], payback: { from: 'Alex', amount: 500, by: '2027-07-03' } });
    },
  };
  assert.strictEqual((await startCash('2027-08-16', biweekly)).cash, r2(BASE - 1000), 'missing biweekly payback never steals the next cycle’s payback');

  const earlyAug = {
    checkingOnEve: BASE_BAL - RENT,
    txns: [{ date: '2027-07-03', amount: RENT }, { date: '2027-07-24', amount: RENT }, { date: '2027-07-24', amount: -SHARE }],
  };
  assert.strictEqual((await startCash('2027-08-16', earlyAug)).cash, r2(BASE - RENT), 'missing July payback never steals August rent paid early on Jul 24');

  const monthDated = {
    checkingOnEve: BASE_BAL - RENT,
    txns: [{ date: '2027-07-03', amount: RENT }, { date: '2027-08-01', amount: RENT }, { date: '2027-08-03', amount: -SHARE }],
    edit: docs => { docs['plans/events'].plan.events.find(e => e.id === 'july-rent').date = '2027-07'; },
  };
  assert.strictEqual((await startCash('2027-08-16', monthDated)).cash, r2(BASE - RENT), 'month-dated July rent never steals August payback');

  const twoShared = {
    checkingOnEve: BASE_BAL - 2 * RENT,
    txns: [{ date: '2027-07-03', key: 'rent', amount: RENT }, { date: '2027-07-03', key: 'utilities', amount: RENT }],
    deposits: [{ date: '2027-07-06', amount: SHARE, name: 'ALEX TRANSFER' }],
    edit: docs => {
      docs['plans/events'].plan.events.push({ id: 'july-util', label: 'July share', date: '2027-07-03', amount: -(RENT - SHARE), applies: 'all', match: ['utilities'], payback: { from: 'Alex', amount: SHARE, by: '2027-07-03' } });
    },
  };
  assert.strictEqual((await startCash('2027-07-12', twoShared)).cash, r2(BASE - 2 * RENT + SHARE), 'one unfiled deposit is claimed by at most one missing payback');
});

test('expected money marked received by hand, mid-month paychecks, positive installments, and starts before the first balance', async () => {
  const item = { id: 'bonus', label: 'Refund', date: '2027-07-03', amount: 400 };
  B.markReceived(item, true, '2027-07-06');
  assert.deepStrictEqual([item.received, item.markedOn], [true, '2027-07-06']);
  B.markReceived(item, true, '2027-07-09');
  assert.strictEqual(item.markedOn, '2027-07-06', 'keeps the first day it was marked');
  B.markReceived(item, false, '2027-07-09');
  assert.deepStrictEqual([item.received, item.markedOn], [false, undefined]);

  const withPeriod = (markedOn, depDate) => ({
    checkingOnEve: BASE_BAL,
    deposits: depDate ? [{ date: depDate, amount: 400, name: 'MISC DEPOSIT' }] : [],
    edit: docs => {
      docs['plans/events'].plan.events = docs['plans/events'].plan.events.filter(e => e.id !== 'july-rent');
      const inc = { id: 'rebate', label: 'Rebate', date: '2027-07-03', amount: 400 };
      if (markedOn) B.markReceived(inc, true, markedOn);
      docs['budgets/periods'].plan.periods.push({ id: 'jul', label: 'July', start: '2027-07-01', end: '2027-07-31', cashGoal: null, plans: [{ at: '2027-07-01', budgets: {} }], incoming: [inc] });
    },
  });
  const base = (await startCash('2027-07-15', withPeriod(null, null))).cash;
  const nearMark = await startCash('2027-07-15', withPeriod('2027-07-06', '2027-07-08'));
  assert.strictEqual(nearMark.cash, r2(base + 400), 'deposit within 5 days of mark after evening counts');
  const otherWay = await startCash('2027-07-15', withPeriod('2027-07-03', '2027-07-12'));
  assert.strictEqual(otherWay.cash, base, 'deposit over 5 days after a pre-start mark came some other way');

  const posInst = (markedOn, depDate) => ({
    checkingOnEve: BASE_BAL,
    deposits: [{ date: depDate, amount: 400, name: 'INSTALLMENT IN' }],
    edit: docs => {
      docs['plans/events'].plan.events = docs['plans/events'].plan.events.filter(e => e.id !== 'july-rent')
        .concat({ id: 'stipend', label: 'Stipend', date: '2027-07-03', amount: 400, applies: 'all', payments: [{ date: '2027-07-03', amount: 400, paid: true, markedOn }] });
      docs['budgets/periods'].plan.periods.push({ id: 'jul', label: 'July', start: '2027-07-01', end: '2027-07-31', cashGoal: null, plans: [{ at: '2027-07-01', budgets: {} }] });
    },
  });
  assert.strictEqual((await startCash('2027-08-16', posInst('2027-07-06', '2027-07-08'))).cash, r2(base + 400), 'past positive installment keeps its period when marked received');
  assert.strictEqual((await startCash('2027-08-16', posInst('2027-07-03', '2027-07-12'))).cash, base, 'past positive installment ignores a deposit over 5 days after a pre-start mark');

  const midPay = (deposits, startDay = '2027-07-19') => {
    const eve = B.addDays(startDay, -1);
    const D = scenario('2027-08-16', {
      checkingOnEve: BASE_BAL,
      deposits,
      edit: docs => {
        docs['plans/events'].plan.events = docs['plans/events'].plan.events.filter(e => e.id !== 'july-rent');
        docs[`decision/${SIM}`].plan.options.northwind.start = startDay;
        docs['budgets/periods'].plan.periods.push({
          id: 'jul', label: 'July', start: '2027-07-01', end: '2027-07-31', cashGoal: null, plans: [{ at: '2027-07-01', budgets: {} }],
          incoming: [{ id: 'pay-2027-07', label: 'Prior job pay, Jul', amount: 6000, matchName: 'PRIOR PAYROLL', matchAll: true, window: ['2027-07-01', '2027-08-05'], date: '2027-07-31',
            checks: [{ date: '2027-07-15', regular: 3000 }, { date: '2027-07-31', regular: 3000 }] }],
        });
      },
    });
    const latest = Object.values(B.latestBalances(built.series.balances)), chkId = latest.find(x => x.bucket === 'cash').account;
    const balOn = date => latest.map(r => Object.assign({}, r, { date }, r.account === chkId ? { balance: BASE_BAL } : {}));
    D.series.balances = built.series.balances.concat(balOn(eve), balOn('2027-08-16'));
    return D;
  };
  const midCash = async (day, deposits, startDay = '2027-07-19') => {
    const D = midPay(deposits.filter(d => d.date <= day), startDay);
    D.series.balances = D.series.balances.filter(r => r.date <= day);
    return (await MCP.stateOf(stored(D.docs), D.series, day)).S.models[SIM].handoff.northwind.at.cash;
  };
  const midBase = await midCash('2027-08-16', [{ date: '2027-07-15', amount: 3000, name: 'PRIOR PAYROLL' }, { date: '2027-07-31', amount: 3000, name: 'PRIOR PAYROLL' }]);
  const lateCheckDeps = [{ date: '2027-07-19', amount: 3050, name: 'PRIOR PAYROLL' }, { date: '2027-07-31', amount: 3050, name: 'PRIOR PAYROLL' }];
  assert.strictEqual(await midCash('2027-07-19', []), r2(midBase + 3000), 'mid-month check open before it posts (not the month-end check)');
  assert.strictEqual(await midCash('2027-07-20', lateCheckDeps), r2(midBase + 3050), 'late mid-month check counts at its real amount');
  assert.strictEqual(await midCash('2027-08-16', lateCheckDeps), r2(midBase + 3050), 'month-end check due after evening is never added to the mid-month start');
  const fullChecks = [{ date: '2027-07-15', amount: 3000, name: 'PRIOR PAYROLL' }, { date: '2027-07-31', amount: 3000, name: 'PRIOR PAYROLL' }];
  assert.strictEqual(await midCash('2027-08-16', fullChecks.concat({ date: '2027-08-02', amount: 500, name: 'PRIOR PAYROLL' }), '2027-08-02'),
    await midCash('2027-08-16', fullChecks, '2027-08-02'), 'extra deposit in the 5-day tail after all checks landed before evening is ignored');

  const beforeFirst = scenario('2027-07-12', {
    checkingOnEve: BASE_BAL - RENT + SHARE,
    txns: [{ date: '2027-07-06', amount: RENT }, { date: '2027-07-06', amount: -SHARE }],
  });
  const latest = Object.values(B.latestBalances(built.series.balances)), chkId = latest.find(x => x.bucket === 'cash').account;
  beforeFirst.series.balances = latest.map(r => Object.assign({}, r, { date: '2027-07-10' }, r.account === chkId ? { balance: BASE_BAL - RENT + SHARE } : {}));
  const clamped = (await MCP.stateOf(stored(beforeFirst.docs), beforeFirst.series, '2027-07-12')).S.models[SIM].handoff.northwind.at;
  assert.strictEqual(clamped.cash, r2(base - RENT + SHARE), 'event posted before the first recorded balance is not double-counted');
});

test('a pull records coverage.notInBalances from posting and pending-until dates, stays settled past 60 days, and uncategorized pending rent counts once', async () => {
  const on = (day, posts) => ({ made: day, shownAt: `${day}T03:00`, postsAt: `${posts}T03:00`, countsFrom: `${addDays(posts, 1)}T03:00` });
  const rows = [
    Object.assign({ id: 'shop', account: 'chk', amount: 120, name: 'CORNER MARKET', merchant: 'Corner Market', pfc: ['FOOD_AND_DRINK', 'GROCERIES'] }, on('2026-06-29', '2026-07-02')),
    Object.assign({ id: 'held', account: 'crd', amount: 60, name: 'WINTER COATS', merchant: 'Winter Coats', held: true, pfc: ['GENERAL_MERCHANDISE', 'CLOTHING_AND_ACCESSORIES'] }, on('2026-06-30', '2026-07-02')),
    Object.assign({ id: 'drop', account: 'crd', amount: 45, name: 'BOOKSTORE', merchant: 'Bookstore', held: true, dropsAt: '2026-07-02T03:00', pfc: ['GENERAL_MERCHANDISE', 'BOOKSTORES_AND_NEWSSTANDS'] }, on('2026-06-30', '2026-07-02')),
    Object.assign({ id: 'pay-out', account: 'chk', amount: 300, name: 'PAYMENT TO CARD', merchant: null, pfc: ['LOAN_PAYMENTS', 'CREDIT_CARD_PAYMENT'] }, on('2026-06-29', '2026-06-29')),
    Object.assign({ id: 'pay-in', account: 'crd', amount: -300, name: 'PAYMENT THANK YOU', merchant: null, pfc: ['LOAN_PAYMENTS', 'CREDIT_CARD_PAYMENT'] }, on('2026-07-02', '2026-07-02')),
    Object.assign({ id: 'ext', account: 'chk', amount: -500, name: 'FIDELITY TRANSFER', merchant: null, pfc: ['TRANSFER_IN', 'ACCOUNT_TRANSFER'] }, on('2026-06-29', '2026-07-02')),
  ];
  const p = await buyer(rows);
  for (const at of [LAST_PULL, FIRST_PULL, '2026-07-02T09:00', '2026-07-03T09:00', LATER]) await p.pull(at);
  const nibAt = async () => JSON.parse((await p.store.getDoc('imports/banks')).text).coverage.notInBalances;
  assert.strictEqual((await nibAt())['2026-06-30'], -225, 'shop (+120) + in-flight card payment (-300) - dropped held charge (-45), excluding posted held (+60) and untracked brokerage transfer (-500)');
  await p.pull('2026-09-01T09:00');
  assert.strictEqual((await nibAt())['2026-06-30'], -225, 'settled evening stays at -225 after 60-day inBalance pruning');
  await p.pull('2026-12-20T09:00');
  assert.strictEqual((await nibAt())['2026-06-30'], -225, 'settled evening stays at -225 past 150-day removed pruning');

  const pGap = await buyer([
    Object.assign({ id: 'drop-g', account: 'crd', amount: 45, name: 'BOOKSTORE', merchant: 'Bookstore', held: true, dropsAt: '2026-07-02T03:00', pfc: ['GENERAL_MERCHANDISE', 'BOOKSTORES_AND_NEWSSTANDS'] }, on('2026-06-30', '2026-07-02')),
    Object.assign({ id: 'tip-g', account: 'crd', amount: 60, postsAs: 69, name: 'DINER', merchant: 'Diner', held: true, pfc: ['FOOD_AND_DRINK', 'RESTAURANTS'] }, on('2026-06-30', '2026-07-02')),
  ]);
  for (const at of [LAST_PULL, FIRST_PULL, '2026-08-20T09:00']) await pGap.pull(at);
  assert.strictEqual(JSON.parse((await pGap.store.getDoc('imports/banks')).text).coverage.notInBalances['2026-06-30'], -36, 'unsettled evening is still recomputed after a 50-day pull gap while inBalance is intact');

  const pBack = await buyer([
    Object.assign({ id: 'unheld-b', account: 'crd', amount: 60, name: 'CAFE', merchant: 'Cafe', held: false, postedOn: '2026-06-28', pfc: ['FOOD_AND_DRINK', 'RESTAURANTS'] }, on('2026-06-28', '2026-07-02')),
    Object.assign({ id: 'tip-b', account: 'crd', amount: 60, postsAs: 69, name: 'DINER', merchant: 'Diner', held: true, postedOn: '2026-06-28', pfc: ['FOOD_AND_DRINK', 'RESTAURANTS'] }, on('2026-06-28', '2026-07-02')),
    Object.assign({ id: 'low-b', account: 'crd', amount: 60, postsAs: 45, name: 'HOTEL', merchant: 'Hotel', held: true, postedOn: '2026-06-28', pfc: ['TRAVEL', 'LODGING'] }, on('2026-06-28', '2026-07-02')),
  ]);
  for (const at of [LAST_PULL, FIRST_PULL, '2026-07-02T02:00', '2026-07-02T09:00', LATER]) await pBack.pull(at);
  const nibBack = JSON.parse((await pBack.store.getDoc('imports/banks')).text).coverage.notInBalances;
  assert.strictEqual(nibBack['2026-06-30'], 54, 'backdated posted card charges keep unheld (+60), tip (+9) and lowered (-15) even with a same-day pre-post pull');

  const pOwn = await buyer([Object.assign({ id: 'own-rent', account: 'chk', amount: 900, name: 'FIRST BANK QUICKPAY', merchant: null, pfc: ['TRANSFER_OUT', 'ACCOUNT_TRANSFER'] }, on('2026-06-29', '2026-07-02'))]);
  await pOwn.pull(LAST_PULL);
  const revOwn = JSON.parse((await pOwn.store.getDoc('imports/review')).text);
  const ownId = (revOwn.ask.concat(revOwn.filed)).find(r => r.amount === 900).id;
  await pOwn.store.putDoc('budgets/txn-overrides', JSON.stringify({ overrides: { [ownId]: { key: 'rent' } } }), {});
  for (const at of [FIRST_PULL, LATER]) await pOwn.pull(at);
  assert.strictEqual(JSON.parse((await pOwn.store.getDoc('imports/banks')).text).coverage.notInBalances['2026-06-30'], 900, 'user-filed non-transfer outflow naming own bank still enters notInBalances');

  const pSame = await buyer([Object.assign({ id: 'same', account: 'crd', amount: 30, name: 'COFFEE BAR', merchant: 'Coffee Bar', held: true, pfc: ['FOOD_AND_DRINK', 'COFFEE'] }, on('2026-07-02', '2026-07-02'), { countsFrom: '2026-07-02T03:00' })]);
  for (const at of [LAST_PULL, FIRST_PULL, '2026-07-02T09:00']) await pSame.pull(at);
  const nibSame = JSON.parse((await pSame.store.getDoc('imports/banks')).text).coverage.notInBalances;
  assert.strictEqual(nibSame['2026-07-02'], undefined, 'same-day posted held card charge is already in today’s balance');

  for (const posts of ['2026-07-02', '2026-06-29']) {
    const pRent = await buyer([Object.assign({ id: 'rent-u', account: 'chk', amount: RENT, name: 'ZELLE LANDLORD 9912', merchant: null, pfc: ['TRANSFER_OUT', 'ACCOUNT_TRANSFER'] }, on('2026-06-29', posts))]);
    for (const at of [LAST_PULL, FIRST_PULL, '2026-07-03T09:00']) {
      await pRent.pull(at);
      if (at === LAST_PULL) continue;
      const day = at.slice(0, 10), docs = Object.assign({}, await pRent.store.getDocs());
      const review = JSON.parse(docs['imports/review'] || '{}');
      assert.ok((review.ask || []).some(r => r.amount === RENT), `rent row stays uncategorized in review.ask on ${day}`);
      docs.decisions = JSON.stringify(clone(built.docs.decisions));
      const def = clone(built.docs[`decision/${SIM}`]);
      def.plan.options.northwind.start = '2026-07-01';
      docs[`decision/${SIM}`] = JSON.stringify(def);
      docs[`plan/${SIM}`] = JSON.stringify({});
      const ev = { plan: { events: [{ id: 'jun-rent', label: 'June rent', date: '2026-06-29', amount: -RENT, applies: 'all', match: ['rent'] }] } };
      const series = { balances: await pRent.store.series('balances'), daily: await pRent.store.series('daily'), transactions: await pRent.store.series('transactions'), actuals: await pRent.store.series('actuals'), netWorth: await pRent.store.series('netWorth') };
      const withoutEv = (await MCP.stateOf(Object.assign({}, docs, { 'plans/events': JSON.stringify({ plan: { events: [] } }) }), series, day)).S.models[SIM].handoff.northwind.at.cash;
      const withEv = (await MCP.stateOf(Object.assign({}, docs, { 'plans/events': JSON.stringify(ev) }), series, day)).S.models[SIM].handoff.northwind.at.cash;
      assert.strictEqual(withEv, withoutEv, `uncategorized rent (posts ${posts}) on ${day} counts once`);
    }
  }
});
