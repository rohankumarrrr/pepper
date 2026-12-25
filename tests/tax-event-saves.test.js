'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { REFUND, OWED, owingNewYork, event, estimateMoves, dashboard } = require('./helpers/tax-events.js');

const answers = (...list) => ({ fetch: async (url, o, resp) => (url === '/api/data/plans/events' && o.method === 'PUT' && list.length ? list.shift()(resp) : undefined) });
const refused = resp => resp(500, 'Pepper hit an error', 'text/plain'), cut = () => { throw new TypeError('Failed to fetch'); };
const AFTER = {
  'another item is changed once it’s saved': { then: R => R.edit('deposit', 'amount', -6150) },
  'an item is added once it’s saved': { then: R => R.press('add-event') },
  'its own month is changed once it’s saved': { then: R => R.edit(REFUND, 'date', '2027-05') },
  'its save fails and another item is changed': { first: [refused], then: R => R.edit('deposit', 'amount', -6150) },
  'its save fails and a slider is moved': { first: [refused], then: R => R.set('options.northwind.equity.priceGrowth', 9) },
  'the connection drops twice': { first: [cut, cut], then: async R => { await R.set('options.northwind.equity.priceGrowth', 9); await R.set('options.northwind.equity.priceGrowth', 8); } },
};
for (const [when, { first, then }] of Object.entries(AFTER)) {
  test(`an amount typed on a job offer’s dashboard stays when ${when}`, async () => {
    const W = await owingNewYork(), R = await dashboard(W, answers(...(first || []))), estimate = (await event(W, REFUND)).amount;
    await R.edit(REFUND, 'amount', 1310);
    assert.strictEqual((await event(W, REFUND)).amount, first ? estimate : 1310);
    await then(R);
    assert.strictEqual(R.dom.getSel('#save-status').textContent, 'All changes saved');
    assert.strictEqual((await event(W, REFUND)).amount, 1310);
    const { amount: owed } = await event(W, OWED);
    await estimateMoves(W);
    assert.strictEqual((await event(W, REFUND)).amount, 1310);
    assert.notStrictEqual((await event(W, OWED)).amount, owed, 'and the one not typed follows the estimate');
  });
}
