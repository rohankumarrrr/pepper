const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { run } = require('./helpers/hub.js');
const root = path.join(__dirname, '..');
const Demo = require(path.join(root, 'api', 'demo.js'));
const BU = require(path.join(root, 'core', 'budget.js'));
const OV = require(path.join(root, 'core', 'overview.js'));

const DAY = '2026-12-10';
async function nextOn(day, tweak) {
  const B = Demo.build(day), docs = {};
  if (tweak) tweak(B);
  for (const [k, v] of Object.entries(B.docs)) docs[k] = typeof v === 'string' ? v : JSON.stringify(v);
  const R = await run(root, { seed: { docs, series: B.series }, now: Date.parse(`${day}T15:00:00`), quiet: true });
  await R.boot();
  const on = async hash => { R.ctx.location.hash = hash; R.H.route(); await R.settle(); return String(R.dom.getSel('#view').innerHTML); };
  return { R, B, on };
}
const text = html => html.replace(/<span class="c">([^<]*)<\/span>/g, '$1').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');

test('Bills totals the month from core’s bill maths and splits it into still due and paid', async () => {
  const { R, B, on } = await nextOn(DAY);
  const page = text(await on('#bills')), U = R.ctx.UI, bills = B.docs['budgets/bills'].bills;
  const total = bills.reduce((s, b) => s + BU.billMonthly(b), 0);
  assert.ok(page.includes(`Bills ${bills.length} bills ${U.money(total, 2)} a month`), page.slice(0, 200));
  const from = '2026-12-01', to = '2026-12-31';
  const due = bills.reduce((s, b) => s + BU.billDates(b, from, to).filter(d => !(b.paid && d === b.date) && d >= DAY).length * b.amount, 0);
  const paid = bills.filter(b => b.paid && b.date >= from && b.date <= to).reduce((s, b) => s + b.amount, 0);
  assert.ok(page.includes(`Still due ${U.money(due, 2)}`), `still due ${U.money(due, 2)}`);
  assert.ok(page.includes(`Paid ${U.money(paid, 2)}`), `paid ${U.money(paid, 2)}`);
  for (const b of bills.filter(x => x.paid)) assert.ok(page.includes(`Paid ${U.dateLabel(b.date)}`), `${b.name} is marked paid`);
  assert.ok(page.includes('Due tomorrow'), 'a bill due tomorrow is flagged');
  assert.deepStrictEqual(R.log.filter(l => l.consoleError).map(l => l.consoleError), []);
});

test('the calendar and Card statements show what Overview.statementsDue says is due, with each card against its limit', async () => {
  const { R, B, on } = await nextOn(DAY);
  const page = text(await on('#bills')), U = R.ctx.UI, li = B.docs['imports/banks'];
  const due = OV.statementsDue(li.statements, DAY);
  assert.ok(due.length, 'the demo has a statement due');
  for (const s of due) {
    assert.ok(page.includes(`${s.name} Statement closed ${U.dateLabel(s.closedOn)}`), `${s.name} closed`);
    assert.ok(page.includes(`${U.money(s.left, 2)}`) && page.includes(`Due in ${s.daysLeft} days`), `${s.name} due in ${s.daysLeft} days`);
  }
  const C = OV.cardsView({ balances: B.series.balances, accounts: B.docs['profile/accounts'].accounts, limits: li.limits, pending: li.coverage.pending });
  for (const c of C.cards) assert.ok(page.includes(`${Math.round(c.util * 100)}% of ${U.money(c.limit, 0)} used`), `${c.name} against its limit`);
  assert.ok(page.includes(`cover the ${U.money(C.owed, 0)} owed`), 'cash against what the cards owe');
});

test('the editor opens on a bill, and its save path sets the price without moving the schedule', async () => {
  const { R, on } = await nextOn(DAY);
  await on('#bills');
  const BC = R.ctx.BillsCard, f = BC.clean({ name: 'Netflix', amount: '18.99', key: 'subscriptions', frequency: 'monthly', date: '2026-12-17' });
  assert.strictEqual(typeof f, 'object');
  await BC.change(doc => BC.edit.update(doc, 'dm-netflix', f, { amount: 17.99, date: '2026-12-17' }, k => k, DAY));
  const saved = JSON.parse(R.store.docs.get('budgets/bill-list').text).bills.find(b => b.id === 'dm-netflix');
  assert.deepStrictEqual([saved.amount, saved.amountSetOn, saved.anchor], [18.99, DAY, '2026-12-17'], 'price set, schedule untouched');
  assert.strictEqual(BC.clean({ name: 'X', amount: '', key: 'gym', date: '2026-12-20' }), 'Give it a price.');
  await on('#bills/dm-netflix');
  const panel = String(R.dom.getSel('#hub-insp-body').innerHTML);
  assert.match(panel, /id="be-name"[^>]*value="Netflix"/);
  assert.match(panel, /Remove/);
});

test('Looks like a bill offers the charges that repeat, but not one already on a bill or one you said isn’t a bill', async () => {
  const { R, on } = await nextOn(DAY, B => {
    B.docs['budgets/bill-list'].bills[1].merchants = ['m:glide'];
    B.docs['budgets/bill-list'].dismissed = ['m:skipped'];
    B.docs['budgets/bills'].suggest = [
      { id: 'new:m:streamly', name: 'Streamly', key: 'subscriptions', amount: 11.99, frequency: 'monthly', next: '2026-12-14', merchants: ['m:streamly'], seen: 4, last: '2026-11-14' },
      { id: 'new:m:glide', name: 'Glide Notes', key: 'software', amount: 12, frequency: 'monthly', next: '2026-12-09', merchants: ['m:glide'], seen: 3, last: '2026-11-09' },
      { id: 'new:m:skipped', name: 'Skipped Co', key: null, amount: 5, frequency: 'monthly', next: '2026-12-03', merchants: ['m:skipped'], seen: 3, last: '2026-11-03' }];
  });
  await on('#bills'); await R.settle();
  const html = await on('#bills'), t = text(html);
  assert.ok(t.includes('Looks like a bill Streamly $11.99 · charged 4 times, last Nov 14 Add Not a bill'), t.slice(t.indexOf('Looks like'), t.indexOf('Looks like') + 120));
  assert.ok(!/Glide Notes|Skipped Co/.test(t), 'not one already on a bill, nor one dismissed');
  assert.ok(html.includes('data-offer="new:m:streamly"'));
});

test('before Pepper has a bills list it shows the bills as the pull worked them out, with nothing to change; with no bills it says so', async () => {
  const { R, on } = await nextOn(DAY, B => { delete B.docs['budgets/bill-list']; B.docs['budgets/bills'].suggest = [{ id: 'new:m:x', name: 'Streamly', key: 'subscriptions', amount: 11.99, frequency: 'monthly', merchants: ['m:x'], seen: 4, last: '2026-11-14' }]; });
  await on('#bills'); await R.settle();
  const html = await on('#bills'), worked = R.H.S.bills;
  for (const b of worked) assert.ok(text(html).includes(b.name.replace(/&/g, '&')), `${b.name} is shown as worked out`);
  assert.ok(!html.includes('data-bill=') && !/Looks like a bill/.test(html), 'nothing to press, no offers');
  assert.strictEqual(String(R.dom.getSel('#page-actions').innerHTML), '', 'no Add a bill');
  const empty = await nextOn(DAY, B => { B.docs['budgets/bill-list'] = { bills: [], dismissed: [] }; B.docs['budgets/bills'].bills = []; });
  await empty.on('#bills'); await empty.R.settle();
  assert.ok(text(await empty.on('#bills')).includes('No bills yet Add one, and Pepper sets its money aside on the day it’s due.'));
});
