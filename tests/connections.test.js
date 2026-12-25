'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { d1 } = require('./helpers/d1-sqlite.js');
const { FakePlaid, household } = require('./helpers/fake-plaid.js');
const { D1Store } = require('../api/stores/d1.js');
const BR = require('../api/brain.js');
const CN = require('../api/connections.js');
const SYNC = require('../importers/plaid/sync-core.js');

const TODAY = '2026-06-15', NOW = new Date(`${TODAY}T16:00:00Z`), PLAID = { clientId: 'cid', secret: 'shh', base: 'https://sandbox.plaid.com' };
const BANKS = { bank: ['ins_1', 'First Bank'], card: ['ins_2', 'Summit'], invest: ['ins_3', 'Index Funds'] };

async function person(...connected) {
  const web = new FakePlaid(household(TODAY)), store = new D1Store(d1()), held = {};
  await store.migrate();
  const fetchImpl = async (url, o) => {
    await new Promise(setImmediate);
    const path = new URL(url).pathname;
    if (held[path]) { held[path].reached(); await held[path].released; }
    return web.fetchImpl(url, o);
  };
  const hold = path => {
    const h = held[path] = {};
    h.released = new Promise(r => { h.release = () => { delete held[path]; r(); }; });
    return { release: h.release, reached: new Promise(r => { h.reached = r; }) };
  };
  const ctx = (plaid = PLAID) => ({ store, plaid, call: SYNC.plaidClient({ fetchImpl, ...plaid }), st: {}, now: NOW, fetchImpl, timeZone: 'America/New_York', source: 'timer' });
  const connect = (bank, plaid) => CN.linked(ctx(plaid), { publicToken: web.publicToken(bank), institution: { institution_id: BANKS[bank][0], name: BANKS[bank][1] } });
  for (const b of connected) await connect(b);
  const saved = async () => [await store.getBlob('plaid/items'), await store.getBlob('plaid/tokens')];
  const banks = async () => (await CN.itemsOf(store)).map(i => i.institution).sort();
  const opens = async () => { const T = await CN.tokens(store, PLAID); return (await CN.itemsOf(store)).every(i => T[i.item_id]) && Object.keys(T).length; };
  web.asked.length = 0;
  return { web, store, ctx, connect, saved, banks, opens, hold };
}

for (const [what, text] of [['cut short', '[{"item_id":"item-1","instit'], ['an empty text', ''], ['null', 'null'], ['not a list', '{}']]) {
  test(`with a list of banks that is ${what}, nothing is connected, disconnected or pulled, and what's saved stays`, async () => {
    const p = await person('bank', 'card');
    await p.store.putBlob('plaid/items', text);
    const before = await p.saved(), refused = { code: 'unreadable', message: /can't read its list of connected banks, so it changed nothing/ };
    await assert.rejects(CN.linkNew(p.ctx(), 'transactions'), refused, 'before Plaid\'s sign-in opens');
    await assert.rejects(p.connect('invest'), refused);
    await assert.rejects(BR.disconnect(p.ctx(), 'item-1'), refused);
    assert.strictEqual((await BR.ready(p.store, PLAID)).needs, null, 'Pepper isn\'t new');
    await assert.rejects(BR.pull(p.ctx()), refused, 'a pull says what is wrong');
    assert.deepStrictEqual([await p.saved(), p.web.asked], [before, []]);
  });
}

for (const [what, secret, spoil] of [['locked by another secret', 'new', t => t], ['cut short', 'shh', t => t.slice(0, -9)], ['an empty text', 'shh', () => '']]) {
  test(`with saved bank access that is ${what}, no bank is connected, and what's saved stays`, async () => {
    const p = await person('bank', 'card'), plaid = Object.assign({}, PLAID, { secret });
    await p.store.putBlob('plaid/tokens', spoil(await p.store.getBlob('plaid/tokens')));
    const before = await p.saved(), refused = { code: 'locked', message: /Put the old PLAID_SECRET back/ };
    await assert.rejects(CN.linkNew(p.ctx(plaid), 'transactions'), refused, 'before Plaid\'s sign-in opens');
    await assert.rejects(p.connect('invest', plaid), refused);
    assert.deepStrictEqual([await p.saved(), p.web.asked], [before, []]);
  });
}

test('banks connected at the same moment are all kept, each with its access', async () => {
  const p = await person();
  await Promise.all([p.connect('bank'), p.connect('card'), p.connect('invest')]);
  assert.deepStrictEqual([await p.banks(), await p.opens()], [['First Bank', 'Index Funds', 'Summit'], 3]);
});

for (const [order, start] of [['disconnected first', p => [BR.disconnect(p.ctx(), 'item-1'), p.connect('card')]], ['connected first', p => [p.connect('card'), BR.disconnect(p.ctx(), 'item-1')]]]) {
  test(`a bank connected while the only other one is disconnected is kept with its access (${order})`, async () => {
    const p = await person('bank');
    await Promise.all(start(p));
    assert.deepStrictEqual([await p.banks(), await p.opens()], [['Summit'], 1]);
  });
}

test('a bank that fails to connect doesn\'t hold up the next one', async () => {
  const p = await person(), failed = CN.linked(Object.assign(p.ctx(), { call: async () => { throw new Error('INVALID_PUBLIC_TOKEN'); } }), { publicToken: 'expired' }), next = p.connect('card');
  await assert.rejects(failed, /INVALID_PUBLIC_TOKEN/);
  await next;
  assert.deepStrictEqual([await p.banks(), await p.opens()], [['Summit'], 1]);
});

test('a pull that starts while a bank is being disconnected doesn\'t bring it back', async () => {
  const p = await person('bank', 'card');
  await BR.pull(p.ctx());
  const removal = p.hold('/item/remove'), disconnecting = BR.disconnect(p.ctx(), 'item-1');
  await removal.reached;
  const reading = p.hold('/transactions/sync'), pulling = BR.pull(p.ctx());
  for (let i = 0; i < 50; i++) await new Promise(setImmediate);
  removal.release();
  await disconnecting;
  reading.release();
  await pulling;
  await BR.pull(Object.assign(p.ctx(), { source: 'relabel' }));
  const accounts = JSON.parse((await p.store.getDoc('profile/accounts')).text).accounts;
  assert.deepStrictEqual(accounts.map(a => [a.name, a.active]), [['First Bank Everyday Checking', false], ['First Bank High Yield Savings', false], ['Summit Rewards Card', true]]);
  assert.strictEqual((await BR.loadPlaid(p.store)).st.items['item-1'].removed, true);
});
