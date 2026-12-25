'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { d1 } = require('./helpers/d1-sqlite.js');
const { FakePlaid, household } = require('./helpers/fake-plaid.js');
const { D1Store } = require('../api/stores/d1.js');
const BR = require('../api/brain.js');
const CN = require('../api/connections.js');
const SF = require('../api/simplefin.js');
const SYNC = require('../importers/plaid/sync-core.js');

const TODAY = '2026-06-15', START = Date.parse(`${TODAY}T16:00:00Z`), HOUR = 36e5, ZONE = 'America/New_York';
const COASTAL = { conn_id: 'C1', name: 'Coastal Savings', org_url: 'https://coastal.example' }, HARBOR = { conn_id: 'C2', name: 'Harbor Credit Union', org_url: 'https://harbor.example' };
const SAVED = { coastal: 1713.4, harbor: 306.2 };
const answer = (status, body) => ({ ok: status < 300, status, json: async () => { if (body === undefined) throw new Error('not json'); return body; }, text: async () => String(body) });

async function person() {
  const web = new FakePlaid(household(TODAY)), store = new D1Store(d1()), plaid = { clientId: 'cid', secret: 'shh', base: 'https://sandbox.plaid.com' };
  await store.migrate();
  const at = { ms: START }, held = (id, conn, name, balance, ms) => ({ id, conn_id: conn.conn_id, name, balance: String(balance), 'balance-date': Math.floor((ms || at.ms) / 1000) - 3600, transactions: [] });
  const rainy = (balance, ms) => held('S1', COASTAL, 'Rainy Day Savings', balance || SAVED.coastal, ms), holiday = () => held('S2', HARBOR, 'Holiday Savings', SAVED.harbor);
  const sf = { reply: () => answer(200, { errlist: [], connections: [COASTAL, HARBOR], accounts: [rainy(), holiday()] }) };
  const claim = Buffer.from('https://beta-bridge.simplefin.org/simplefin/claim/abc').toString('base64'), fetchImpl = async (url, o) => (!/simplefin/.test(url) ? web.fetchImpl(url, o) : /claim/.test(url) ? answer(200, 'https://user:pass@beta-bridge.simplefin.org/simplefin') : sf.reply());
  const ctx = o => Object.assign({ store, plaid, timeZone: ZONE, now: new Date(at.ms), fetchImpl, source: 'timer' }, o);
  await CN.linked({ store, call: SYNC.plaidClient({ fetchImpl, ...plaid }), plaid, st: (await BR.loadPlaid(store)).st, now: new Date(at.ms) }, { publicToken: web.publicToken('bank'), institution: { institution_id: 'ins_1', name: 'First Bank' } });
  const connect = () => SF.connect(store, plaid.secret, claim, { now: new Date(at.ms), fetchImpl, timeZone: ZONE });
  await connect();
  let said = [];
  const worth = async () => (await store.series('netWorth')).slice(-1)[0].net_worth, balance = async id => (await store.series('balances')).filter(b => b.account === id).sort((a, b) => (a.date < b.date ? -1 : 1)).pop().balance;
  return { store, sf, connect, rainy, holiday, worth, balance, notes: () => said, pull: async (hours, o) => { at.ms = START + hours * HOUR; said = (await BR.pull(ctx(o))).summary.notes.filter(n => /^SimpleFIN/.test(n)); } };
}

const LIST = { errlist: [], connections: [COASTAL, HARBOR] };
const FAILURES = {
  'answers 500': () => answer(500, {}),
  'refuses the access': () => answer(403, {}),
  'wants paying': () => answer(402, {}),
  'can’t be reached': () => { throw new Error('socket hang up'); },
  'sends a page instead of a list': () => answer(200, undefined),
  'sends a list with no accounts in it at all': () => answer(200, {}),
  'leaves a bank out and names its connection': p => answer(200, Object.assign({}, LIST, { errlist: [{ code: 'con.auth', msg: 'Sign in again', conn_id: 'C1' }], accounts: [p.holiday()] })),
  'leaves an account out and names it': p => answer(200, Object.assign({}, LIST, { errlist: [{ code: 'act.failed', msg: 'Could not read it', account_id: 'S1' }], accounts: [p.holiday()] })),
  'leaves everything out with an error that names nothing': () => answer(200, { errlist: [{ code: 'gen.api', msg: 'Something went wrong' }], connections: [], accounts: [] }),
  'leaves everything out with an error in the old form': () => answer(200, { errors: ['Something went wrong'], accounts: [] }),
};
for (const [what, reply] of Object.entries(FAILURES)) {
  test(`when SimpleFIN ${what}, every savings account still counts at what it last sent, and Pepper says so`, async () => {
    const p = await person();
    await p.pull(0);
    const before = await p.worth();
    assert.deepStrictEqual(p.notes(), []);
    p.sf.reply = () => reply(p);
    await p.pull(26);
    assert.strictEqual(await p.worth(), before);
    assert.match(p.notes().join(' '), /SimpleFIN couldn't read Coastal Savings .*shows what it last sent, from Jun 15/);
    await p.pull(27, { source: 'relabel' });
    assert.strictEqual(await p.worth(), before, 'after a relabel too');
  });
}

test('a bank SimpleFIN no longer lists, with nothing wrong, stops counting, and Pepper says why', async () => {
  const p = await person();
  await p.pull(0);
  const before = await p.worth();
  p.sf.reply = () => answer(200, { errlist: [], connections: [HARBOR], accounts: [p.holiday()] });
  await p.pull(26);
  assert.strictEqual(await p.worth(), Math.round((before - SAVED.coastal) * 100) / 100);
  assert.deepStrictEqual(p.notes(), ['SimpleFIN no longer lists Rainy Day Savings at Coastal Savings, so Pepper stopped counting it.']);
});

test('an account SimpleFIN stopped listing stays out of your figures when a later read fails, its access can’t be opened or you connect again, and counts again once it’s listed', async () => {
  for (const [what, reply] of Object.entries(Object.assign({ 'has access that can’t be opened': null }, FAILURES))) {
    const p = await person(), everything = p.sf.reply;
    await p.pull(0);
    const before = await p.worth(), without = Math.round((before - SAVED.coastal) * 100) / 100, only = () => answer(200, { errlist: [], connections: [HARBOR], accounts: [p.holiday()] });
    p.sf.reply = only;
    await p.pull(26);
    if (reply) p.sf.reply = () => reply(p); else await p.store.putBlob('simplefin/access', 'damaged');
    for (const hours of [52, 78]) { await p.pull(hours); assert.strictEqual(await p.worth(), without, `SimpleFIN ${what}, ${hours} hours in`); }
    await p.connect();
    p.sf.reply = () => answer(500, {});
    await p.pull(104);
    assert.strictEqual(await p.worth(), without, `SimpleFIN ${what}, then connected again`);
    p.sf.reply = everything;
    await p.pull(130);
    assert.strictEqual(await p.worth(), before, `SimpleFIN ${what}, then lists it again`);
  }
});

test('an older balance never replaces a newer one', async () => {
  const p = await person();
  await p.pull(0);
  const before = await p.worth();
  p.sf.reply = () => answer(200, Object.assign({}, LIST, { accounts: [p.rainy(1502.75, START - 72 * HOUR), p.holiday()] }));
  await p.pull(26);
  assert.strictEqual(await p.worth(), before);
  assert.strictEqual(await p.balance('coastal-savings-rainy-day-savings'), SAVED.coastal);
});
