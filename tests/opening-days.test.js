const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { run } = require('./helpers/hub.js');
const { EVENING, LAST_PULL, FIRST_PULL, LATER, COAT, WITH_TIP, OWED, WITHOUT_THE_COAT, STATE, HELD, NOT_HELD, clock, round2, buyer } = require('./helpers/period-start.js');

const AFTER = '2026-07-05T05:00';
const NEXT_MORNING = '2026-07-01T03:00', THAT_EVENING = { shownAt: `${EVENING}T19:00`, postsAt: `${EVENING}T19:00`, countsFrom: NEXT_MORNING };
const REPAIR = Object.assign({ id: 'plumber', account: 'chk', amount: 180, made: EVENING, name: 'HARBOR PLUMBING', merchant: 'Harbor Plumbing', pfc: ['HOME_IMPROVEMENT', 'REPAIR_AND_MAINTENANCE'] }, THAT_EVENING);
const PAY = Object.assign({ id: 'pay', account: 'chk', amount: -1250, made: EVENING, name: 'NORTHWIND PAYROLL', merchant: null, pfc: ['INCOME', 'WAGES'] }, THAT_EVENING);
const REFUND = Object.assign({ id: 'refund', amount: -35.5, name: 'WINTER COATS REFUND' }, THAT_EVENING);
const LUNCH = { id: 'lunch', amount: 18.25, name: 'SWEET LEAF CAFE #12', merchant: 'Sweet Leaf Cafe', pfc: ['FOOD_AND_DRINK', 'RESTAURANT'], shownAt: `${EVENING}T18:00`, held: true };
const AT_DAY_END = {
  'a checking charge': { charges: [REPAIR], off: 180, said: 'less 1 charge from before the period that wasn’t in them yet' },
  'a deposit': { charges: [PAY], off: -1250, said: 'plus 1 deposit or refund from before the period that wasn’t in them yet' },
  'a refund on a card': { charges: [REFUND], off: -35.5, said: 'plus 1 deposit or refund from before the period that wasn’t in them yet' },
  'a checking charge and a deposit': { charges: [REPAIR, PAY], off: 180 - 1250, said: 'less 1 charge and plus 1 deposit or refund from before the period that weren’t in them yet' },
  'a card charge the balance holds already, beside a pending one it holds too': { charges: [Object.assign({}, THAT_EVENING, { countsFrom: null }), LUNCH], held: COAT + 18.25, off: 0 },
  'a card charge the balance doesn’t hold yet, beside a pending one it does': { charges: [THAT_EVENING, LUNCH], held: 18.25, off: COAT, said: 'less 1 charge from before the period that wasn’t in them yet' },
};
for (const [what, { charges, held = 0, off, said }] of Object.entries(AT_DAY_END)) {
  test(`money that posts on the last evening counts once, though a balance shows it only the day after: ${what}`, async () => {
    for (const first of [FIRST_PULL, '2026-07-04T09:00']) {
      const p = await buyer(charges);
      await p.pull(LAST_PULL); await p.pull(first);
      const taken = await p.opening();
      assert.deepStrictEqual([taken.pendingNet, taken.source], [off, `Bank balances as last read on ${EVENING}${said ? `, ${said}` : ''}`]);
      assert.strictEqual((await p.budget()).opening.cash, round2(WITHOUT_THE_COAT - held - off));
      await p.pull('2026-07-05T09:00'); await p.pull(LATER);
      assert.deepStrictEqual([await p.opening(), (await p.budget()).recon.diff], [taken, 0]);
    }
  });
}

test('an account read last a day before the others starts from that day, and only what posted before it is in its balance', async () => {
  const on = (id, day, amount) => Object.assign({}, REPAIR, { id, amount, made: day, shownAt: `${day}T19:00`, postsAt: `${day}T19:00`, countsFrom: `${day.slice(0, 8)}${String(+day.slice(8) + 1).padStart(2, '0')}T03:00` });
  const before = Object.assign(on('before', EVENING, 25), { made: '2026-06-29', postedOn: '2026-06-29', shownAt: `${EVENING}T18:00`, postsAt: `${EVENING}T18:00`, countsFrom: null });
  const lastRead = on('last-read', EVENING, 40), dayAfter = Object.assign(on('day-after', EVENING, 70), { made: '2026-07-01', shownAt: '2026-07-01T10:00', postsAt: '2026-07-01T10:00', countsFrom: '2026-07-02T03:00' });
  const p = await buyer([before, lastRead, dayAfter], { start: '2026-07-02', checkingUnread: '2026-07-01T00:00', checkingReadAgain: '2026-07-02T08:00' });
  await p.pull(LAST_PULL); await p.pull('2026-07-01T20:00'); await p.pull('2026-07-02T09:00');
  const o = await p.opening();
  assert.deepStrictEqual([o.pendingNet, (await p.budget()).opening.cash], [110, WITHOUT_THE_COAT - 135]);
  assert.match(o.source, /^Bank balances as last read on 2026-07-01 \(.*Checking’s is from 2026-06-30.*\), less 2 charges from before the period that weren’t in them yet$/);
  await p.pull(LATER);
  assert.deepStrictEqual([await p.opening(), (await p.budget()).recon.diff], [o, 0]);
});

test('charges the bank sends again under new ids change no opening, whether they posted long before it or on its evening', async () => {
  const again = { sentAgainAt: '2026-07-05T05:00' }, OLD = { made: '2026-06-20', shownAt: '2026-06-30T09:15', postsAt: '2026-06-30T09:15', postedOn: '2026-06-20' };
  const cases = { 'an old card charge': [OLD, COAT], 'an old checking charge': [Object.assign({}, REPAIR, OLD, { countsFrom: null }), 180], 'an old deposit': [Object.assign({}, PAY, OLD, { countsFrom: null }), -1250], 'one its card’s balance held that evening': [Object.assign({}, THAT_EVENING, { countsFrom: null }), COAT], 'one its card’s balance didn’t hold': [THAT_EVENING, COAT], 'a checking charge from that evening': [REPAIR, 180] };
  for (const [what, [charge, costs]] of Object.entries(cases)) {
    const p = await buyer(Object.assign({}, charge, again));
    await p.pull(LAST_PULL); await p.pull(FIRST_PULL);
    const taken = (await p.budget()).opening.cash;
    await p.pull('2026-07-05T09:00'); await p.pull(LATER);
    const A = await p.budget();
    assert.deepStrictEqual([taken, A.opening.cash, A.recon.diff], [WITHOUT_THE_COAT - costs, WITHOUT_THE_COAT - costs, 0], what);
  }
});

test('a card disconnected during a period leaves its opening alone, and one connected again takes the same charge off once', async () => {
  const next = { 'stays pending': [{}, COAT], 'posts while it’s disconnected': [{ postsAt: '2026-07-03T05:00' }, COAT], 'posts with a tip while it’s disconnected': [{ postsAt: '2026-07-03T05:00', postsAs: WITH_TIP }, WITH_TIP], 'posts after it’s back': [{ postsAt: AFTER }, COAT], 'is dropped while it’s disconnected': [{ dropsAt: '2026-07-03T05:00' }, 0] };
  for (const [seen, coat] of Object.entries({ held: HELD, 'not held': NOT_HELD })) for (const [what, [then, costs]] of Object.entries(next)) for (const posted of ['the day it posted', 'the day it was made']) {
    const how = `${seen}, ${what}, dated ${posted}`, p = await buyer([Object.assign({}, coat, then, posted === 'the day it was made' ? { postedOn: EVENING } : {}), LUNCH], { rowsArrive: '2026-07-05T09:00' });
    await p.pull(LAST_PULL); await p.pull(FIRST_PULL);
    const taken = await p.opening();
    await p.pull('2026-07-02T09:00');
    await p.disconnect('item-2'); await p.pull('2026-07-02T13:00'); await p.pull('2026-07-03T09:00');
    assert.deepStrictEqual(await p.opening(), taken, how);
    await p.connect('card', 'Summit', '2026-07-04T09:00'); await p.pull('2026-07-04T09:30');
    assert.deepStrictEqual(await p.opening(), taken, `${how}: its transactions haven’t come yet`);
    await p.pull('2026-07-05T09:00'); await p.pull(LATER);
    assert.strictEqual((await p.budget()).opening.cash, round2(WITHOUT_THE_COAT - LUNCH.amount - costs), how);
  }
});

test('a charge last seen pending before the day the balance was read goes by its posting date, however late Pepper hears that it posted', async () => {
  const p = await buyer(Object.assign({}, NOT_HELD, { postsAt: '2026-07-01T05:00', postedOn: EVENING }), { start: '2026-07-02' });
  await p.pull(LAST_PULL);
  p.refuse.step = '/transactions/sync'; await p.pull('2026-07-01T20:00'); p.refuse.step = null;
  await p.pull('2026-07-02T09:00'); await p.pull(LATER);
  assert.deepStrictEqual([(await p.opening()).pendingNet, (await p.budget()).opening.cash], [0, WITHOUT_THE_COAT - COAT]);
});

test('a card connected again leaves an opening from an older version alone', async () => {
  const p = await buyer(Object.assign({}, NOT_HELD, { postsAt: '2026-07-05T05:00', postsAs: WITH_TIP }), { rowsArrive: '2026-07-05T09:00' });
  await p.pull(LAST_PULL); await p.pull(FIRST_PULL);
  const { pendingByAccount } = await p.opening(), [account] = Object.keys(pendingByAccount);
  await p.edit(d => { delete d.plan.periods[1].opening.settlesOn; });
  await p.store.putBlob('local/openings', JSON.stringify({ july: { pending: [{ id: 'plaid:item-2:coat', amount: COAT, account }] } }));
  const taken = await p.opening();
  await p.disconnect('item-2'); await p.pull('2026-07-02T13:00');
  await p.connect('card', 'Summit', '2026-07-04T09:00'); await p.pull('2026-07-04T09:30'); await p.pull('2026-07-05T09:00'); await p.pull(LATER);
  assert.deepStrictEqual(await p.opening(), taken);
});

test('a card connected on the last evening, whose transactions come the day after, says it couldn’t tell what its balance held', async () => {
  const p = await buyer(HELD);
  await p.disconnect('item-2'); await p.pull(`${EVENING}T17:00`);
  await p.connect('card', 'Summit', `${EVENING}T18:00`); await p.pull(`${EVENING}T18:30`);
  p.quiet('2026-07-01T08:00'); await p.pull(LAST_PULL); await p.pull(FIRST_PULL);
  assert.match((await p.opening()).source, /couldn’t tell whether Summit Rewards Card’s balance already held \$60\.00/);
});

test('a period whose start you move keeps its opening as of the day it was taken, and it still settles', async () => {
  const p = await buyer(Object.assign({}, NOT_HELD, { postsAt: AFTER, postsAs: WITH_TIP }));
  await p.pull(LAST_PULL); await p.pull(FIRST_PULL);
  await p.edit(d => { d.plan.periods[1].start = '2026-07-03'; });
  await p.pull('2026-07-05T09:00');
  const { asOf, pendingNet, settlesOn } = await p.opening();
  assert.deepStrictEqual([asOf, pendingNet, settlesOn], ['2026-07-01', WITH_TIP, '2026-08-15']);
});

test('a pull with nothing new from before the period saves no opening again', async () => {
  const p = await buyer([HELD, PAY, REPAIR, LUNCH]);
  await p.pull(LAST_PULL); await p.pull(FIRST_PULL); await p.pull('2026-07-01T09:30');
  const saved = (await p.store.getDoc('budgets/periods')).text;
  await p.pull('2026-07-01T10:00'); await p.pull('2026-07-01T10:30');
  assert.strictEqual((await p.store.getDoc('budgets/periods')).text, saved);
});

test('an opening settles 45 days into its period, and one stored before Pepper worked them out again never moves', async () => {
  const late = async (postsAt, older) => {
    const p = await buyer(Object.assign({ postsAs: WITH_TIP, postsAt }, NOT_HELD));
    await p.pull(LAST_PULL); await p.pull(FIRST_PULL);
    if (older) await p.edit(d => { delete d.plan.periods[1].opening.settlesOn; });
    const taken = await p.opening();
    await p.pull(`${postsAt.slice(0, 10)}T09:00`);
    return round2((await p.opening()).pendingNet - taken.pendingNet);
  };
  assert.deepStrictEqual([await late('2026-08-15T05:00'), await late('2026-08-16T05:00'), await late('2026-07-05T05:00', true)], [WITH_TIP - COAT, 0, 0]);
});

test('pay in two checks, one before the period and one in it, counts each once, before and after the second lands', async () => {
  const half = more => Object.assign({}, PAY, { amount: -625, countsFrom: null }, more), at = (made, posts) => ({ made, shownAt: posts, postsAt: posts, postedOn: made });
  const first = half(Object.assign({ id: 'first' }, at('2026-06-29', `${EVENING}T09:15`))), second = half(Object.assign({ id: 'second' }, at('2026-07-03', '2026-07-03T05:00')));
  const p = await buyer([first, second], { incoming: [{ id: 'pay', label: 'Pay', amount: 1250, date: '2026-07-03', kind: 'pay', matchName: 'NORTHWIND', matchAll: true, window: ['2026-06-25', '2026-07-31'] }], cashGoal: 9000 });
  await p.pull(LAST_PULL); await p.pull(FIRST_PULL);
  for (const at of ['2026-07-01T10:00', '2026-07-03T09:00', LATER]) {
    await p.pull(at);
    const A = await p.budget(), interest = A.incoming.filter(x => x.kind === 'interest').reduce((a, x) => a + x.amount, 0);
    assert.deepStrictEqual([A.opening.cash, A.pot], [WITHOUT_THE_COAT + 625, round2(WITHOUT_THE_COAT + 1250 + interest - 9000)], at);
    if (A.recon) assert.deepStrictEqual([A.recon.diff, A.recon.accounts], [0, []], at);
  }
  assert.ok((await p.budget()).recon);
});

test('pay due as a period begins that lands on the last evening, or days early, is in the opening cash and isn’t still on its way', async () => {
  const early = Object.assign({}, PAY, { made: '2026-06-30', shownAt: `${EVENING}T09:15`, postsAt: `${EVENING}T09:15`, postedOn: '2026-06-29', countsFrom: null });
  for (const pay of [PAY, early, Object.assign({}, PAY, { made: '2026-07-01', shownAt: '2026-07-01T05:00', postsAt: '2026-07-01T05:00', countsFrom: '2026-07-01T05:00' })]) {
    const p = await buyer(pay, { incoming: [{ id: 'pay', label: 'Pay', amount: 1250, date: '2026-07-01', kind: 'pay', matchName: 'NORTHWIND' }], cashGoal: 9000 });
    await p.pull(LAST_PULL); await p.pull(FIRST_PULL);
    const A = await p.budget(), interest = A.incoming.filter(x => x.kind === 'interest').reduce((a, x) => a + x.amount, 0);
    assert.strictEqual(A.pot, round2(WITHOUT_THE_COAT + 1250 + interest - 9000), pay.postsAt);
    assert.strictEqual(round2(A.now.replanPot - A.pot), 0, pay.postsAt);
  }
});

test('when the last reading came hours or a day before the period began, every charge made since comes off once, and the opening says how old the reading is', async () => {
  const MADE = { 'held when it was read': HELD, 'made after it, and held by the balance now': { shownAt: `${EVENING}T22:00`, held: true }, 'made after it, and posted by now': { shownAt: '2026-07-01T10:00', postsAt: '2026-07-01T10:00' } };
  for (const [how, coat] of Object.entries(MADE)) {
    const p = await buyer(coat, { start: '2026-07-02' });
    await p.pull(LAST_PULL); await p.pull('2026-07-02T09:00');
    assert.strictEqual((await p.budget()).opening.cash, WITHOUT_THE_COAT - COAT, how);
    await p.pull(LATER);
    const { recon, opening } = await p.budget();
    assert.deepStrictEqual([opening.cash, recon.diff], [WITHOUT_THE_COAT - COAT, 0], how);
    assert.match(opening.source, /^Bank balances as last read on 2026-06-30(, less 1 charge from before the period that wasn’t in them yet)?$/, how);
  }
  const p = await buyer({ shownAt: `${EVENING}T18:00`, held: true });
  await p.pull(FIRST_PULL);
  assert.strictEqual((await p.budget()).opening.cash, WITHOUT_THE_COAT - COAT, 'read last at 9:30 that morning, and held by the balance since');
  await p.pull(LATER);
  assert.strictEqual((await p.budget()).recon.diff, 0);
});

test('a dropped charge goes back where it came off, the card’s balance or the pending amount, and the opening says how it was worked out', async () => {
  const after = {};
  for (const [name, coat] of Object.entries({ held: HELD, 'not held': NOT_HELD })) {
    const p = await buyer(Object.assign({ dropsAt: AFTER }, coat));
    await p.pull(LAST_PULL); await p.pull(FIRST_PULL); await p.pull(LATER);
    const o = await p.opening(), card = Object.keys(o.accounts).find(id => /card/.test(id));
    after[name] = { balance: o.accounts[card], pending: o.pendingNet, said: o.source.replace(`Bank balances as last read on ${EVENING}`, '') };
  }
  assert.deepStrictEqual(after, {
    held: { balance: -OWED, pending: 0, said: '. Summit Rewards Card’s balance held $60.00 of charges the bank has since dropped or lowered, so that was put back' },
    'not held': { balance: -OWED, pending: 0, said: '' },
  });
});

test('a pull that stops at any of its writes leaves the same opening once the next one runs, with a dropped charge put back once', async () => {
  for (const coat of [HELD, NOT_HELD]) for (const [when, stops] of Object.entries({ 'as the opening is taken': FIRST_PULL, 'as the bank drops the charge': '2026-07-05T09:00' })) {
    let stopped = true;
    for (let n = 1; stopped; n++) {
      const p = await buyer(Object.assign({ dropsAt: AFTER }, coat)), how = `${coat.held ? 'held' : 'not held'}, write ${n} ${when}`;
      await p.pull(LAST_PULL);
      if (stops !== FIRST_PULL) await p.pull(FIRST_PULL);
      Object.assign(p.fail, { at: n, seen: 0 });
      await p.pull(stops).catch(e => assert.match(e.message, /stopped answering/, how));
      stopped = p.fail.seen >= n;
      p.fail.at = 0;
      if (stops === FIRST_PULL) { await p.pull('2026-07-01T09:30'); assert.strictEqual((await p.budget()).opening.cash, WITHOUT_THE_COAT - COAT, how); }
      await p.pull('2026-07-05T09:30'); await p.pull(LATER);
      const o = (await p.budget()).opening;
      assert.strictEqual(o.cash, WITHOUT_THE_COAT, how);
    }
  }
});

test('an opening you set yourself stays as it is when the bank drops a charge or posts it with a tip', async () => {
  for (const coat of [HELD, NOT_HELD]) for (const next of [{ dropsAt: AFTER }, { postsAt: AFTER, postsAs: WITH_TIP }]) {
    const p = await buyer(Object.assign({}, next, coat));
    await p.pull(LAST_PULL); await p.pull(FIRST_PULL);
    await p.edit(d => { delete d.plan.periods[1].opening.auto; });
    const mine = await p.opening();
    await p.pull('2026-07-05T09:00'); await p.pull(LATER);
    assert.deepStrictEqual(await p.opening(), mine);
  }
});

const CANT_TELL = {
  'a card with no limit': { o: { noLimit: true } },
  'a bank with more pending than it has sent': { o: { notInTheFeed: 80 } },
  'an evening the bank gave its balance and not its transactions': { before: async p => { await p.pull(`${EVENING}T18:30`); p.refuse.step = '/transactions/sync'; }, after: async p => { p.refuse.step = null; } },
  'an evening the bank gave its balance and nothing else': { before: async p => { await p.pull(`${EVENING}T18:30`); p.refuse.step = '/item/get'; }, after: async p => { p.refuse.step = null; } },
  'a balance read before Pepper kept what it held': { after: async p => { const st = JSON.parse(await p.store.getBlob(STATE)); delete st.inBalance; await p.store.putBlob(STATE, JSON.stringify(st)); } },
};
async function untold({ o, before, after }) {
  const p = await buyer(HELD, o);
  if (before) await before(p);
  await p.pull(LAST_PULL);
  if (after) await after(p);
  await p.pull(FIRST_PULL); await p.pull(LATER);
  return p;
}
for (const [how, what] of Object.entries(CANT_TELL)) {
  test(`when Pepper can’t know whether the balance held a charge, it takes it off and the opening says it may be too low: ${how}`, async () => {
    const said = await (await untold(what)).told();
    assert.strictEqual(said.cash, WITHOUT_THE_COAT - 2 * COAT);
    assert.match(said.source, /Pepper couldn’t tell whether Summit Rewards Card’s balance already held \$60\.00 of that\. If it did, this opening is too low by that much$/);
  });
}

test('Edit period on the Budget page says how the opening was worked out', async () => {
  const { store } = await untold(CANT_TELL['a card with no limit']), series = {};
  for (const name of ['daily', 'actuals', 'balances', 'netWorth', 'transactions']) series[name] = await store.series(name);
  const R = await run(path.join(__dirname, '..'), { seed: { docs: await store.getDocs(), series }, now: clock(LATER), quiet: true }), page = R.ctx.Pages.budget, draw = page.render;
  let ctx = null;
  page.render = (el, c) => { ctx = c; return draw(el, c); };
  R.ctx.location.hash = '#budget/july';
  await R.boot();
  const button = { dataset: { b: 'period' }, addEventListener(t, f) { this.click = f; } }, actions = { innerHTML: '', querySelectorAll: sel => (sel === '[data-b]' ? [button] : []) };
  draw(R.dom.getSel('#view'), Object.create(ctx, { actions: { value: actions } }));
  button.click();
  const shown = String(R.dom.getSel('#hub-insp-body').innerHTML).replace(/<[^>]+>/g, ' ');
  assert.match(shown, /Bank balances as last read on Jun 30[^.]*, less 1 charge from before the period that wasn’t in them yet\. Pepper couldn’t tell whether Summit Rewards Card’s balance already held \$60\.00 of that\. If it did, this opening is too low by that much\./);
});
