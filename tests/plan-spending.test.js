'use strict';
const test = require('node:test');
const assert = require('node:assert');
const B = require('../core/budget.js');

const round2 = v => Math.round(v * 100) / 100;

test('a plan has spent every charge the budget draws on its line and no other, whatever its events\' categories, dates, paybacks, claims and hand-moved purchases', () => {
  let seed = 23, onPlans = 0, byHandCount = 0;
  const rnd = () => (seed = seed * 48271 % 2147483647) / 2147483647, pick = xs => xs[Math.floor(rnd() * xs.length)];
  const keys = ['restaurants', 'shopping', 'travel', 'events/Lake house', 'events/Birthday', 'events/Concert', 'events/Concert #2', 'ignore', 'income'];
  const day = () => `2026-${pick(['05', '06'])}-${String(1 + Math.floor(rnd() * 28)).padStart(2, '0')}`;
  for (let round = 0; round < 300; round++) {
    const transactions = Array.from({ length: 35 }, (_, k) => ({ id: `c${k}`, date: day(), key: pick(keys.concat(null)), amount: round2(rnd() * 80 - 15) }));
    const daily = transactions.map(({ date, key, amount }) => ({ date, key: key || 'uncategorized', amount }));
    const plans = Array.from({ length: 4 }, (_, k) => {
      const [start, end] = [day(), day()].sort();
      return { id: `plan-${k}`, kind: rnd() < 0.5 ? 'envelope' : 'trip', cap: 250, start, end, match: keys.filter(() => rnd() < 0.25) };
    });
    const events = plans.map(x => Object.assign({ id: `event-${x.id}`, expense: x.id, label: x.id, amount: -250, date: x.start, from: x.start, to: x.end, match: x.match },
      x.kind === 'envelope' ? { envelope: true } : {}, rnd() < 0.3 ? { payback: { amount: 35, into: pick(keys) } } : {}))
      .concat({ id: 'concert', label: 'Concert', amount: -70, date: '2026-06', claim: true }, { id: 'show', label: 'Show', amount: -55, date: day(), match: [pick(keys)] });
    const charge = pick(transactions.filter(t => t.key));
    pick(events.filter(e => !e.payback)).purchases = [{ tx: charge.id, date: charge.date, key: charge.key, amount: charge.amount }];
    const P = B.planLines(events), byHand = new Map(B.movedPurchases(P).map(m => [m.p.tx, m.r.expense || null]));
    byHandCount += byHand.size;
    for (const x of plans) {
      const own = transactions.filter(t => t.key && (byHand.has(t.id) ? byHand.get(t.id) : B.planOf(t, P)) === x.id), S = B.planSpending(x, { events, transactions, daily });
      assert.deepStrictEqual(S.buys.map(t => t.id), own.map(t => t.id), JSON.stringify({ x, events }));
      assert.strictEqual(S.spent, round2(own.reduce((s, t) => s + t.amount, 0)) + 0, JSON.stringify({ x, events }));
      onPlans += own.length;
    }
  }
  assert.ok(onPlans > 3000 && byHandCount > 150, `${onPlans} charges on a plan, ${byHandCount} moved by hand`);
});
