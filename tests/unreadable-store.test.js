const test = require('node:test');
const assert = require('node:assert');
const { d1 } = require('./helpers/d1-sqlite.js');
const { FakePlaid, household } = require('./helpers/fake-plaid.js');
const { D1Store } = require('../api/stores/d1.js');
const BR = require('../api/brain.js');
const CN = require('../api/connections.js');
const SF = require('../api/simplefin.js');
const SYNC = require('../importers/plaid/sync-core.js');

const TODAY = '2026-06-15', START = Date.parse(`${TODAY}T16:00:00Z`), MINUTE = 60e3, HOUR = 60 * MINUTE, PLAID = { clientId: 'cid', secret: 'shh', base: 'https://sandbox.plaid.com' };
const YEAR = 'plaid/store/txns/2025', STATE = 'plaid/store/state', REMOVED = 'plaid/store/removed', SENT = 'simplefin/read', ASKED = 'simplefin/asked';
const SETUP_TOKEN = Buffer.from('https://beta-bridge.simplefin.org/simplefin/claim/abc').toString('base64');
const DAMAGE = { 'cut off': text => text.slice(0, Math.ceil(text.length / 2)) || '{', empty: () => '', 'null': () => 'null', 'a list': () => '[]', 'a word': () => '"gone"' };
const answer = body => ({ ok: true, status: 200, json: async () => body, text: async () => body });

async function person() {
  const home = household(TODAY), web = new FakePlaid(home), store = new D1Store(d1()), sf = [], at = { ms: START };
  await store.migrate();
  const savings = () => ({ errlist: [], connections: [{ conn_id: 'C1', name: 'Coastal Savings', org_url: 'https://coastal.example' }], accounts: [{ id: 'S1', conn_id: 'C1', name: 'Rainy Day Savings', balance: '1713.40', 'balance-date': Math.floor(at.ms / 1000) - 3600, transactions: [] }] });
  const fetchImpl = async (url, o) => { if (!/simplefin/.test(url)) return web.fetchImpl(url, o); sf.push(url); return /claim/.test(url) ? answer('https://user:pass@beta-bridge.simplefin.org/simplefin') : answer(savings()); };
  const ctx = o => Object.assign({ store, plaid: PLAID, timeZone: 'America/New_York', now: new Date(at.ms), fetchImpl, source: 'timer' }, o);
  const connect = (bank, name) => CN.linked({ store, call: SYNC.plaidClient({ fetchImpl, ...PLAID }), plaid: PLAID, st: {}, now: new Date(at.ms) }, { publicToken: web.publicToken(bank), institution: { institution_id: `ins_${bank}`, name } });
  await connect('bank', 'First Bank');
  await connect('card', 'Summit');
  await SF.connect(store, PLAID.secret, SETUP_TOKEN, { now: new Date(at.ms), fetchImpl, timeZone: 'America/New_York' });
  const pull = (ms, o) => { at.ms = START + ms; return BR.pull(ctx(o)); };
  const everything = async () => JSON.stringify([(await store.db.prepare('SELECT key, body FROM blobs ORDER BY key').all()).results, await store.getDocs(), ...await Promise.all(['daily', 'actuals', 'balances', 'netWorth', 'transactions'].map(n => store.series(n)))]);
  await pull(0);
  return { home, web, store, sf, at, ctx, pull, everything, asks: () => [web.asked.length, sf.length] };
}
async function breaks(p, key, how) {
  const whole = await p.store.getBlob(key);
  await p.store.putBlob(key, DAMAGE[how](whole));
  return () => p.store.putBlob(key, whole);
}
async function refuses(p, what, work) {
  const before = await p.everything(), asks = p.asks();
  await assert.rejects(work, e => {
    assert.strictEqual(e.code, 'unreadable', `${what}: ${e.stack}`);
    assert.ok(e.message.length <= 300 && e.message.startsWith('Pepper can\'t read some of the bank data it saved: '), `${what}: ${e.message}`);
    return e.message.includes(what.split(' | ')[0]) && /changed nothing/.test(e.message);
  }, what);
  assert.deepStrictEqual(p.asks(), asks, `${what}: no bank is asked for anything`);
  assert.ok(await p.everything() === before, `${what}: nothing stored changes`);
}

const PIECES = { [YEAR]: 'your 2025 transactions', [STATE]: 'your accounts and balances', [REMOVED]: 'the charges your banks took back', [SENT]: 'what SimpleFIN sent' };
for (const [key, what] of Object.entries(PIECES)) test(`a pull stops before it asks a bank when ${what} can’t be read, changes nothing, and goes on once it can`, async () => {
  const p = await person(), never = await person(), news = { id: 'new', account: 'crd', date: TODAY, amount: 47, name: 'GREEN GROCER 0041', merchant: 'Green Grocer', pfc: ['FOOD_AND_DRINK', 'GROCERIES'] };
  for (const x of [p, never]) x.home.card.transactions.push(news);
  for (const how of Object.keys(DAMAGE)) {
    const mend = await breaks(p, key, how);
    for (const source of ['timer', 'manual', 'relabel']) await refuses(p, `${what} | ${how}, ${source}`, () => p.pull(3 * HOUR, { source }));
    await mend();
  }
  for (const x of [p, never]) await x.pull(3 * HOUR);
  const kept = async x => (await x.store.getBlobs('plaid/store/')), mine = await kept(p);
  assert.deepStrictEqual(Object.keys(mine), [REMOVED, STATE, YEAR, 'plaid/store/txns/2026']);
  assert.deepStrictEqual(mine, await kept(never), 'as if it had always been readable');
  assert.ok(Object.values(JSON.parse(mine['plaid/store/txns/2026'])).some(t => t.amount === 47), 'and the new charge is in');
});

test('the message names every part that can’t be read, and fits where Pepper shows it', async () => {
  const p = await person();
  for (const y of [2022, 2023, 2024]) await p.store.putBlob(`plaid/store/txns/${y}`, '');
  for (const key of [YEAR, STATE, REMOVED]) await p.store.putBlob(key, 'null');
  await refuses(p, 'your accounts and balances, your 2022, 2023, 2024 and 2025 transactions and the charges your banks took back', () => p.pull(HOUR));
});

test('disconnecting a bank with stored data that can’t be read is refused before Plaid removes it', async () => {
  for (const key of Object.keys(PIECES)) {
    const p = await person();
    await breaks(p, key, 'cut off');
    await refuses(p, PIECES[key], () => BR.disconnect(p.ctx(), 'item-1'));
  }
});

test('SimpleFIN is neither reconnected nor disconnected over a read that can’t be read, so a setup token isn’t used up', async () => {
  const p = await person();
  await breaks(p, SENT, 'cut off');
  await refuses(p, PIECES[SENT], () => SF.connect(p.store, PLAID.secret, SETUP_TOKEN, { now: new Date(START), fetchImpl: p.ctx().fetchImpl }));
  await refuses(p, PIECES[SENT], () => SF.disconnect(p.store));
});

test('a SimpleFIN reconnect that is cut short, or lands in the middle of a pull, keeps what SimpleFIN sent before', async () => {
  const days = async p => Object.keys(JSON.parse(await p.store.getBlob(SENT)).accounts.S1.days).sort();
  const old = async () => {
    const p = await person(), sent = JSON.parse(await p.store.getBlob(SENT));
    sent.accounts.S1.days['2025-09-01'] = 1500;
    await p.store.putBlob(SENT, JSON.stringify(sent));
    p.at.ms = START + 3 * HOUR;
    return p;
  };
  const again = (p, store) => SF.connect(store || p.store, PLAID.secret, SETUP_TOKEN, { now: new Date(p.at.ms), fetchImpl: p.ctx().fetchImpl });
  const short = await old(), putBlob = short.store.putBlob.bind(short.store);
  short.store.putBlob = async (key, body) => { if (key === SENT) throw new Error('D1_ERROR: the database stopped answering'); return putBlob(key, body); };
  await assert.rejects(again(short), /stopped answering/);
  short.store.putBlob = putBlob;
  await short.pull(6 * HOUR);
  assert.deepStrictEqual(await days(short), ['2025-09-01', TODAY], 'cut short');

  const mid = await old(), getBlob = mid.store.getBlob.bind(mid.store);
  let first = true;
  mid.store.getBlob = async key => { const text = await getBlob(key); if (key === SENT && first) { first = false; await again(mid); } return text; };
  await SF.read(mid.store, PLAID.secret, { now: new Date(mid.at.ms), fetchImpl: mid.ctx().fetchImpl, timeZone: 'America/New_York' });
  assert.deepStrictEqual(await days(mid), ['2025-09-01', TODAY], 'in the middle of a pull');
});

test('when Pepper can’t read how often it asked SimpleFIN, it waits a day, so it never asks more than SimpleFIN allows', async () => {
  for (const how of Object.keys(DAMAGE).filter(d => d !== 'a list')) {
    const p = await person(), asked = p.sf.length;
    await breaks(p, ASKED, how);
    for (const h of [3, 9, 15, 21, 26]) await p.pull(h * HOUR, { source: 'manual' });
    assert.strictEqual(p.sf.length, asked, how);
    await p.pull(27.5 * HOUR);
    assert.strictEqual(p.sf.length, asked + 1, `${how}: a day later it asks again`);
  }
});

test('a save drops a year only once its charges are gone, and never a part it doesn’t know', async () => {
  const p = await person(), LATER = 'plaid/store/notes';
  await p.store.putBlob(LATER, '{"from":"a newer Pepper"}');
  await p.pull(5 * MINUTE);
  assert.strictEqual(await p.store.getBlob(LATER), '{"from":"a newer Pepper"}');
  const { st, save } = await BR.loadPlaid(p.store);
  for (const [id, t] of Object.entries(st.transactions)) if (t.date < '2026') delete st.transactions[id];
  await save(st, TODAY);
  assert.deepStrictEqual(Object.keys(await p.store.getBlobs('plaid/store/')), [LATER, REMOVED, STATE, 'plaid/store/txns/2026']);
});
