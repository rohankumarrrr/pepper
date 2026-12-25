const test = require('node:test');
const assert = require('node:assert');
const { EVENING, LAST_PULL, FIRST_PULL, LATER, COAT, WITH_TIP, FOR_LESS, WITHOUT_THE_COAT, HELD, NOT_HELD, round2, buyer } = require('./helpers/period-start.js');

const SEEN = {
  'held by the card’s balance that evening': HELD,
  'pending that evening and not in the balance': NOT_HELD,
  'pending that evening, and in the balance only since': { shownAt: `${EVENING}T18:00`, heldFrom: '2026-07-01T03:00' },
  'posted at 7 pm that evening': { shownAt: `${EVENING}T19:00`, postsAt: `${EVENING}T19:00`, posted: true },
  'made after the evening’s last pull': { shownAt: `${EVENING}T23:00`, held: false },
  'made after the evening’s last pull, and held by the balance since': { shownAt: `${EVENING}T23:00`, held: true },
  'made two days earlier, still pending that evening and held by the balance': { made: '2026-06-28', shownAt: `${EVENING}T18:00`, held: true },
  'made two days earlier, still pending that evening and not in the balance': { made: '2026-06-28', shownAt: `${EVENING}T18:00` },
};
const BEFORE = '2026-07-01T05:00', AFTER = '2026-07-05T05:00', BACK = '2026-07-06T05:00';
const NEXT = {
  'is still pending': { costs: COAT },
  'posts before the opening is taken': { postsAt: BEFORE, costs: COAT },
  'posts with a tip before the opening is taken': { postsAt: BEFORE, postsAs: WITH_TIP, costs: WITH_TIP },
  'posts for less before the opening is taken': { postsAt: BEFORE, postsAs: FOR_LESS, costs: FOR_LESS },
  'is dropped before the opening is taken': { dropsAt: BEFORE, costs: 0 },
  'posts after the opening is taken': { postsAt: AFTER, costs: COAT },
  'posts with a tip after the opening is taken': { postsAt: AFTER, postsAs: WITH_TIP, costs: COAT, costsInTheEnd: WITH_TIP },
  'posts for less after the opening is taken': { postsAt: AFTER, postsAs: FOR_LESS, costs: COAT, costsInTheEnd: FOR_LESS },
  'is dropped after the opening is taken': { dropsAt: AFTER, costs: COAT, costsInTheEnd: 0 },
  'is dropped before the opening is taken, and comes back posted under a new id': { dropsAt: BEFORE, backAt: BACK, postsAt: BACK, unlinked: true, costs: 0, costsInTheEnd: COAT },
  'is dropped after the opening is taken, and comes back posted under a new id': { dropsAt: AFTER, backAt: BACK, postsAt: BACK, unlinked: true, costs: COAT, costsInTheEnd: COAT },
};
for (const [seen, coat] of Object.entries(SEEN)) {
  test(`a charge ${seen} comes off a new period’s opening cash once, whatever happens to it next and whenever the opening is taken`, async () => {
    const ways = [FIRST_PULL, '2026-07-02T13:00', '2026-07-04T09:00'].map(first => ({ first, dated: 'the day it posted' })).concat({ first: FIRST_PULL, dated: 'the day it was made' });
    for (const [what, next] of Object.entries(coat.posted ? { 'stays posted': { costs: COAT } } : NEXT)) for (const { first, dated } of ways) {
      const made = coat.made || EVENING, purchaseDay = dated === 'the day it was made';
      if (next.unlinked && purchaseDay && made < EVENING) continue;
      const how = `it ${what}, the first pull is ${first} and the bank dates a posted charge ${dated}`, p = await buyer(Object.assign({}, coat, next, purchaseDay ? { postedOn: made } : {})), costs = next.costsInTheEnd ?? next.costs;
      await p.pull(LAST_PULL); await p.pull(first);
      assert.strictEqual((await p.budget()).opening.cash, round2(WITHOUT_THE_COAT - next.costs), how);
      await p.pull('2026-07-05T09:00'); await p.pull(LATER);
      const A = await p.budget(), { corrections, source } = A.opening;
      assert.deepStrictEqual([A.opening.cash, A.recon.diff, A.flags.filter(f => f.kind === 'recon'), corrections], [round2(WITHOUT_THE_COAT - costs), 0, [], []], `${how}: Budget finds nothing to explain`);
      assert.ok(!/couldn’t tell/.test(source), `${how}: ${source}`);
    }
  });
}
