'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { d1 } = require('./helpers/d1-sqlite.js');
const { FakePlaid, household } = require('./helpers/fake-plaid.js');
const { D1Store } = require('../api/stores/d1.js');
const API = require('../api/handlers.js');
const BR = require('../api/brain.js');
const CN = require('../api/connections.js');
const SF = require('../api/simplefin.js');
const SUM = require('../importers/bank/summary.js');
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

async function multiDay(setup) {
  const web = new FakePlaid(household(TODAY)), store = new D1Store(d1()), plaid = { clientId: 'cid', secret: 'shh', base: 'https://sandbox.plaid.com' };
  await store.migrate();
  const DAY0 = Date.parse('2026-06-10T16:00:00Z');
  const at = { ms: DAY0 };
  const held = (id, conn, name, balance, ms, txns) => ({ id, conn_id: conn.conn_id, name, balance: String(balance), 'balance-date': Math.floor((ms || at.ms) / 1000) - 3600, transactions: txns || [] });
  let reply = () => answer(200, { errlist: [], connections: [COASTAL, HARBOR], accounts: [] });
  const claim = Buffer.from('https://beta-bridge.simplefin.org/simplefin/claim/abc').toString('base64');
  const fetchImpl = async (url, o) => (!/simplefin/.test(url) ? web.fetchImpl(url, o) : /claim/.test(url) ? answer(200, 'https://user:pass@beta-bridge.simplefin.org/simplefin') : reply());
  await CN.linked({ store, call: SYNC.plaidClient({ fetchImpl, ...plaid }), plaid, st: (await BR.loadPlaid(store)).st, now: new Date(DAY0) }, { publicToken: web.publicToken('bank'), institution: { institution_id: 'ins_1', name: 'First Bank' } });
  await SF.connect(store, plaid.secret, claim, { now: new Date(DAY0), fetchImpl, timeZone: ZONE });
  let notes = [];
  const pull = async (dayOffset, makeReply) => {
    at.ms = DAY0 + dayOffset * 24 * HOUR;
    if (makeReply) reply = () => makeReply(at.ms, held);
    const r = await BR.pull({ store, plaid, timeZone: ZONE, now: new Date(at.ms), fetchImpl, source: 'timer' });
    notes = r.summary.notes.filter(n => /^SimpleFIN/.test(n));
    return r;
  };
  const nwMap = async () => Object.fromEntries((await store.series('netWorth')).map(r => [r.date, r.net_worth]));
  const accts = async () => JSON.parse((await store.getDoc('profile/accounts')).text).accounts;
  const bals = async () => (await store.series('balances')).sort((a, b) => (a.date + a.account < b.date + b.account ? -1 : 1));
  if (setup) await setup({ pull, held, DAY0 });
  return { store, pull, nwMap, accts, bals, notes: () => notes, DAY0, held };
}

const FIVE_DAYS = [1000, 1050, 1100, 1200, 1300];
const FIVE_DATES = ['2026-06-10', '2026-06-11', '2026-06-12', '2026-06-13', '2026-06-14'];

test('when SimpleFIN gives an account a new id and it is certain to be the same account, history and net worth stay intact with no false note', async () => {
  const m = await multiDay();
  for (const [k, bal] of FIVE_DAYS.entries()) await m.pull(k, (ms, held) => answer(200, { errlist: [], connections: [COASTAL, HARBOR], accounts: [held('S1', COASTAL, 'Rainy Day Savings', bal, ms), held('S2', HARBOR, 'Holiday Savings', SAVED.harbor, ms)] }));
  const before = await m.nwMap(), acctCount = (await m.accts()).length;
  const txn = { id: 'T1', posted: Math.floor((m.DAY0 + 5 * 24 * HOUR) / 1000) - 3600, amount: '-25.00', description: 'INTEREST EARNED', pending: false };
  await m.pull(5, (ms, held) => answer(200, { errlist: [], connections: [COASTAL, HARBOR], accounts: [held('S1_NEW', COASTAL, 'Rainy Day Savings', 2000, ms, [txn]), held('S2', HARBOR, 'Holiday Savings', SAVED.harbor, ms)] }));
  const after = await m.nwMap();
  for (const d of FIVE_DATES) assert.strictEqual(after[d], before[d], `past day ${d} unchanged`);
  assert.strictEqual(after['2026-06-15'], Math.round((before['2026-06-14'] + 700) * 100) / 100);
  assert.deepStrictEqual(m.notes(), []);
  assert.strictEqual((await m.accts()).length, acctCount);
  const rainyRows = (await m.bals()).filter(r => r.account === 'coastal-savings-rainy-day-savings');
  assert.deepStrictEqual(rainyRows.map(r => r.balance), [1000, 1050, 1100, 1200, 1300, 2000]);
});

test('an id that changes and changes back keeps one account and every past day of net worth', async () => {
  const m = await multiDay();
  const steps = [['S1', 1000], ['S1_NEW', 1200], ['S1', 1300], ['S1_THIRD', 1400]];
  const expected = {};
  for (const [k, [id, bal]] of steps.entries()) {
    await m.pull(k, (ms, held) => answer(200, { errlist: [], connections: [COASTAL], accounts: [held(id, COASTAL, 'Rainy Day Savings', bal, ms)] }));
    assert.deepStrictEqual(m.notes(), [], `step ${k} (${id})`);
    const nw = await m.nwMap(), d = `2026-06-${10 + k}`;
    expected[d] = nw[d];
    for (const [prev, val] of Object.entries(expected)) assert.strictEqual(nw[prev], val, `step ${k}: ${prev}`);
  }
  assert.strictEqual((await m.accts()).filter(a => /coastal/i.test(a.id)).length, 1);
  assert.deepStrictEqual((await m.bals()).filter(r => r.account === 'coastal-savings-rainy-day-savings').map(r => r.balance), [1000, 1200, 1300, 1400]);
});

test('an outage during an id change still follows the account once SimpleFIN answers again', async () => {
  const m = await multiDay();
  for (const [k, bal] of [1000, 1100, 1200].entries()) await m.pull(k, (ms, held) => answer(200, { errlist: [], connections: [COASTAL], accounts: [held('S1', COASTAL, 'Rainy Day Savings', bal, ms)] }));
  const before = await m.nwMap();
  await m.pull(3, () => answer(500, {}));
  await m.pull(4, (ms, held) => answer(200, { errlist: [], connections: [COASTAL], accounts: [held('S1_NEW', COASTAL, 'Rainy Day Savings', 1500, ms)] }));
  const after = await m.nwMap();
  for (const d of ['2026-06-10', '2026-06-11', '2026-06-12']) assert.strictEqual(after[d], before[d], d);
  assert.strictEqual(after['2026-06-14'], Math.round((before['2026-06-12'] + 300) * 100) / 100);
  assert.deepStrictEqual(m.notes(), []);
  assert.strictEqual((await m.accts()).filter(a => /coastal/i.test(a.id)).length, 1);
});

for (const sameLedger of [true, false]) test(`an already-redrawn net-worth history repairs itself on the next pull without changing stored balances (${sameLedger ? 'same ledger account' : 'separate ledger account'})`, async () => {
  const m = await multiDay();
  for (const [k, bal] of FIVE_DAYS.entries()) await m.pull(k, (ms, held) => answer(200, { errlist: [], connections: [COASTAL], accounts: [held('S1', COASTAL, 'Rainy Day Savings', bal, ms)] }));
  const trueBefore = await m.nwMap();
  if (sameLedger) {
    const rd = JSON.parse(await m.store.getBlob('simplefin/read'));
    rd.accounts.S1.dropped = true;
    rd.accounts.S1_NEW = { conn: 'C1', name: 'Rainy Day Savings', seen: '2026-06-15T16:00:00.000Z', firstSeen: '2026-06-15T16:00:00.000Z', readAt: '2026-06-15T16:00:00.000Z', balance: 2000, available: null, balanceAt: '2026-06-15T15:00:00.000Z', days: { '2026-06-15': 2000 }, rows: {} };
    await m.store.putBlob('simplefin/read', JSON.stringify(rd));
    const acctDoc = JSON.parse((await m.store.getDoc('profile/accounts')).text);
    delete acctDoc.accounts.find(a => a.id === 'coastal-savings-rainy-day-savings').bank.id;
    await m.store.putDoc('profile/accounts', JSON.stringify(acctDoc, null, 2) + '\n', {});
    await API.importPush(m.store, { series: { balances: { upsert: [{ date: '2026-06-15', account: 'coastal-savings-rainy-day-savings', bucket: 'cash', balance: 2000, active: true }], delete: [] } }, docs: {}, openings: {} });
  } else {
    await m.pull(5, (ms, held) => answer(200, { errlist: [], connections: [COASTAL], accounts: [held('S1_NEW', COASTAL, 'High Yield Savings', 2000, ms)] }));
  }
  const day5nw = Math.round((trueBefore['2026-06-14'] + 700) * 100) / 100;
  const corrupt = FIVE_DATES.concat(['2026-06-15']).map(date => ({ date, net_worth: day5nw, source: 'Banks', cash: day5nw, brokerage: 0, retirement: 0, loans: 0 }));
  await API.importPush(m.store, { series: { netWorth: { upsert: corrupt, delete: [] } }, docs: {}, openings: {} });
  const storedBefore = (await m.bals()).filter(r => r.date <= '2026-06-15');

  const r = await m.pull(6, (ms, held) => answer(200, { errlist: [], connections: [COASTAL], accounts: [held('S1_NEW', COASTAL, sameLedger ? 'Rainy Day Savings' : 'High Yield Savings', 2050, ms)] }));
  assert.strictEqual(r.unchanged, false);
  const repaired = await m.nwMap();
  for (const d of FIVE_DATES) assert.strictEqual(repaired[d], trueBefore[d], `${d} repaired`);
  assert.strictEqual(repaired['2026-06-15'], day5nw);
  assert.strictEqual(repaired['2026-06-16'], Math.round((day5nw + 50) * 100) / 100);
  assert.deepStrictEqual((await m.bals()).filter(r => r.date <= '2026-06-15'), storedBefore, 'stored balances never rewritten');
});

const COASTAL_NEW = { conn_id: 'C1_NEW', name: 'Coastal Savings', org_url: 'https://coastal.example' };
const UNCERTAIN = {
  'different connection': {
    init: (ms, held, bal) => ({ connections: [COASTAL], accounts: [held('S1', COASTAL, 'Rainy Day Savings', bal, ms)] }),
    next: (ms, held) => ({ connections: [COASTAL_NEW], accounts: [held('S1_NEW', COASTAL_NEW, 'Rainy Day Savings', 2000, ms)] }),
    day5Delta: 700, dropped: true, extraAccounts: 1,
  },
  'different name': {
    init: (ms, held, bal) => ({ connections: [COASTAL], accounts: [held('S1', COASTAL, 'Rainy Day Savings', bal, ms)] }),
    next: (ms, held) => ({ connections: [COASTAL], accounts: [held('S1_NEW', COASTAL, 'High Yield Savings', 2000, ms)] }),
    day5Delta: 700, dropped: true, extraAccounts: 1,
  },
  'different kind': {
    init: (ms, held, bal) => ({ connections: [COASTAL], accounts: [held('S1', COASTAL, 'Coastal Reserve', bal, ms)] }),
    next: (ms, held) => ({ connections: [COASTAL], accounts: [held('S1_NEW', COASTAL, 'Coastal Reserve', -500, ms)] }),
    day5Delta: -1800, dropped: true, extraAccounts: 1,
  },
  'old id still present': {
    init: (ms, held, bal) => ({ connections: [COASTAL], accounts: [held('S1', COASTAL, 'Rainy Day Savings', bal, ms)] }),
    next: (ms, held) => ({ connections: [COASTAL], accounts: [held('S1', COASTAL, 'Rainy Day Savings', 1300, ms), held('S1_NEW', COASTAL, 'Rainy Day Savings', 2000, ms)] }),
    day5Delta: 2000, dropped: false, extraAccounts: 1,
  },
  'two same-name accounts, both rotating': {
    init: (ms, held, bal) => ({ connections: [COASTAL], accounts: [held('S1', COASTAL, 'Savings', bal, ms), held('S2', COASTAL, 'Savings', 500, ms)] }),
    next: (ms, held) => ({ connections: [COASTAL], accounts: [held('S3', COASTAL, 'Savings', 1600, ms), held('S4', COASTAL, 'Savings', 600, ms)] }),
    day5Delta: 400, dropped: true, extraAccounts: 2,
  },
  'two same-name accounts, one staying and one rotating': {
    init: (ms, held, bal) => ({ connections: [COASTAL], accounts: [held('S1', COASTAL, 'Savings', bal, ms), held('S2', COASTAL, 'Savings', 500, ms)] }),
    next: (ms, held) => ({ connections: [COASTAL], accounts: [held('S1', COASTAL, 'Savings', 1300, ms), held('S3', COASTAL, 'Savings', 600, ms)] }),
    day5Delta: 100, dropped: true, extraAccounts: 1,
  },
  'different name on a quiet savings account whose balance date stayed days behind': {
    init: (ms, held, bal, k, DAY0) => ({ connections: [COASTAL], accounts: [held('S1', COASTAL, 'Rainy Day Savings', 1000, DAY0 + 24 * HOUR)] }),
    next: (ms, held) => ({ connections: [COASTAL], accounts: [held('S1_NEW', COASTAL, 'High Yield Savings', 2000, ms)] }),
    day5Delta: 1000, dropped: true, extraAccounts: 1,
  },
};
for (const [why, c] of Object.entries(UNCERTAIN)) {
  test(`when an id change is uncertain (${why}), accounts stay apart, past net worth never changes, and any dropped note says it may be a new id`, async () => {
    const m = await multiDay();
    for (const [k, bal] of FIVE_DAYS.entries()) await m.pull(k, (ms, held) => answer(200, Object.assign({ errlist: [] }, c.init(ms, held, bal, k, m.DAY0))));
    const before = await m.nwMap(), acctCount = (await m.accts()).length;
    await m.pull(5, (ms, held) => answer(200, Object.assign({ errlist: [] }, c.next(ms, held))));
    const after = await m.nwMap();
    for (const d of FIVE_DATES) assert.strictEqual(after[d], before[d], `${why}: past day ${d} unchanged`);
    assert.strictEqual(after['2026-06-15'], Math.round((before['2026-06-14'] + c.day5Delta) * 100) / 100);
    assert.strictEqual((await m.accts()).length, acctCount + c.extraAccounts);
    const noteText = m.notes().join(' ');
    if (c.dropped) {
      assert.match(noteText, /may have come back under another id/);
      assert.doesNotMatch(noteText, /close/i);
    } else assert.strictEqual(noteText, '');
    await m.pull(6, (ms, held) => answer(200, Object.assign({ errlist: [] }, c.next(ms, held))));
    const nextDay = await m.nwMap();
    for (const d of FIVE_DATES) assert.strictEqual(nextDay[d], before[d], `${why}: past day ${d} still unchanged a day later`);
  });
}

test('an answer that omits an account and lists it again later keeps past days intact and resumes the same account', async () => {
  const m = await multiDay();
  for (const [k, bal] of [1000, 1100, 1200].entries()) await m.pull(k, (ms, held) => answer(200, { errlist: [], connections: [COASTAL, HARBOR], accounts: [held('S1', COASTAL, 'Rainy Day Savings', bal, ms), held('S2', HARBOR, 'Holiday Savings', SAVED.harbor, ms)] }));
  const before = await m.nwMap();
  await m.pull(3, (ms, held) => answer(200, { errlist: [], connections: [HARBOR], accounts: [held('S2', HARBOR, 'Holiday Savings', SAVED.harbor, ms)] }));
  const omitted = await m.nwMap();
  for (const d of ['2026-06-10', '2026-06-11', '2026-06-12']) assert.strictEqual(omitted[d], before[d], `omitted: ${d}`);
  assert.strictEqual(omitted['2026-06-13'], Math.round((before['2026-06-12'] - 1200) * 100) / 100);
  assert.deepStrictEqual(m.notes(), ['SimpleFIN no longer lists Rainy Day Savings at Coastal Savings, so Pepper stopped counting it.']);
  await m.pull(4, (ms, held) => answer(200, { errlist: [], connections: [COASTAL, HARBOR], accounts: [held('S1', COASTAL, 'Rainy Day Savings', 1250, ms), held('S2', HARBOR, 'Holiday Savings', SAVED.harbor, ms)] }));
  const back = await m.nwMap();
  for (const d of ['2026-06-10', '2026-06-11', '2026-06-12']) assert.strictEqual(back[d], before[d], `back: ${d}`);
  assert.strictEqual(back['2026-06-14'], Math.round((before['2026-06-12'] + 50) * 100) / 100);
  assert.deepStrictEqual(m.notes(), []);
  assert.strictEqual((await m.accts()).filter(a => /coastal/i.test(a.id)).length, 1);
});

test('historical non-Banks net-worth rows stay untouched when earlier stored balances exist on one or all accounts', () => {
  const catMap = { categories: [['groceries', 'Groceries']], map: {} };
  const ledgerAccounts = [
    { id: 'checking', name: 'Checking', bucket: 'cash', active: true, bank: { institution: 'First Bank', subtype: 'checking' } },
    { id: 'brokerage', name: 'Brokerage', bucket: 'brokerage', active: true, bank: { institution: 'Index Funds', subtype: 'brokerage' } },
  ];
  const accounts = [
    { account_id: 'a1', name: 'Checking', institution_name: 'First Bank', account_type: 'depository', subtype: 'checking', current_balance: 5000, latest_balance_update: '2026-06-15' },
    { account_id: 'a2', name: 'Brokerage', institution_name: 'Index Funds', account_type: 'investment', subtype: 'brokerage', current_balance: 20000, latest_balance_update: '2026-06-15' },
  ];
  const history = [
    { account_id: 'a1', date: '2026-06-10', current_balance: 5000 }, { account_id: 'a1', date: '2026-06-15', current_balance: 5000 },
    { account_id: 'a2', date: '2026-06-10', current_balance: 20000 }, { account_id: 'a2', date: '2026-06-15', current_balance: 20000 },
  ];
  const base = { today: '2026-06-15', pulledAt: '2026-06-15T16:00:00Z', cacheInfo: {}, connections: { connections: [] }, accounts, history, transactions: [], catMap, ledgerAccounts, periods: [] };
  const bothStored = [
    { date: '2026-01-01', account: 'checking', bucket: 'cash', balance: 4000, active: true },
    { date: '2026-01-01', account: 'brokerage', bucket: 'brokerage', balance: 15000, active: true },
  ];
  for (const [label, storedBalances, storedNetWorth] of [
    ['one account, with Banks row', bothStored.slice(1), [{ date: '2026-01-01', net_worth: 30000, source: 'Imported' }, { date: '2026-06-10', net_worth: 25000, source: 'Banks' }]],
    ['all accounts, with Banks row', bothStored, [{ date: '2026-01-01', net_worth: 30000, source: 'Imported' }, { date: '2026-06-10', net_worth: 25000, source: 'Banks' }]],
    ['all accounts, first Banks pull', bothStored, [{ date: '2026-01-01', net_worth: 30000, source: 'Imported' }, { date: '2026-06-09', net_worth: 24500, source: 'Imported' }]],
  ]) {
    const out = SUM.summarize(Object.assign({}, base, { storedBalances, storedNetWorth }));
    assert.strictEqual(out.netWorth[0].date, '2026-06-10', label);
    assert.strictEqual(out.netWorth.length, 6, label);
    assert.strictEqual(out.netWorth[0].netWorth, 25000, label);
  }
});

test('when a swapped-away id reappears beside the new id and the new id later drops, each keeps its own ledger account and past net worth stays intact', async () => {
  const m = await multiDay();
  await m.pull(0, (ms, held) => answer(200, { errlist: [], connections: [COASTAL], accounts: [held('S1', COASTAL, 'Rainy Day Savings', 1000, ms)] }));
  await m.pull(1, (ms, held) => answer(200, { errlist: [], connections: [COASTAL], accounts: [held('S1_NEW', COASTAL, 'Rainy Day Savings', 1100, ms)] }));
  await m.pull(2, (ms, held) => answer(200, { errlist: [], connections: [COASTAL], accounts: [held('S1_NEW', COASTAL, 'Rainy Day Savings', 1100, ms), held('S1', COASTAL, 'Rainy Day Savings', 500, ms)] }));
  const day2 = await m.nwMap();
  const r3 = await m.pull(3, (ms, held) => answer(200, { errlist: [], connections: [COASTAL], accounts: [held('S1', COASTAL, 'Rainy Day Savings', 500, ms)] }));
  const day3 = await m.nwMap();
  assert.deepStrictEqual([day3['2026-06-10'], day3['2026-06-11'], day3['2026-06-12']], [day2['2026-06-10'], day2['2026-06-11'], day2['2026-06-12']]);
  assert.strictEqual(day3['2026-06-13'], Math.round((day2['2026-06-12'] - 1100) * 100) / 100);
  assert.ok(!r3.summary.notes.some(n => /coastal-savings-rainy-day-savings-2/.test(n)), 'second ledger account stays matched');
});

test('a multi-day SimpleFIN outage followed by a drop or uncertain swap never redraws the outage days', async () => {
  const m = await multiDay();
  for (const k of [0, 1, 2]) await m.pull(k, (ms, held) => answer(200, { errlist: [], connections: [COASTAL], accounts: [held('S1', COASTAL, 'Rainy Day Savings', 1000, ms)] }));
  for (const k of [3, 4]) await m.pull(k, () => answer(500, {}));
  const before = await m.nwMap();
  await m.pull(5, (ms, held) => answer(200, { errlist: [], connections: [COASTAL], accounts: [held('S1_NEW', COASTAL, 'High Yield Savings', 2000, ms)] }));
  const after = await m.nwMap();
  for (const d of FIVE_DATES) assert.strictEqual(after[d], before[d], `${d} unchanged after outage + uncertain swap`);
  assert.strictEqual(after['2026-06-15'], Math.round((before['2026-06-14'] + 1000) * 100) / 100);
  await m.pull(6, () => answer(500, {}));
  const next = await m.nwMap();
  for (const d of FIVE_DATES) assert.strictEqual(next[d], before[d], `${d} still unchanged if next day also fails`);
});

test('disconnecting a Plaid bank leaves its last active balance day and past net worth intact on later pulls', async () => {
  const web = new FakePlaid(household(TODAY)), store = new D1Store(d1()), plaid = { clientId: 'cid', secret: 'shh', base: 'https://sandbox.plaid.com' };
  await store.migrate();
  const DAY0 = Date.parse('2026-06-10T16:00:00Z');
  const ctx = (dayOffset, more) => Object.assign({ store, plaid, timeZone: ZONE, now: new Date(DAY0 + dayOffset * 24 * HOUR), fetchImpl: web.fetchImpl, source: 'timer' }, more);
  const link = (which, id, name) => CN.linked({ store, call: SYNC.plaidClient({ fetchImpl: web.fetchImpl, ...plaid }), plaid, st: {}, now: new Date(DAY0) }, { publicToken: web.publicToken(which), institution: { institution_id: id, name } });
  await link('bank', 'ins_1', 'First Bank');
  const card = await link('card', 'ins_2', 'Summit');
  for (const k of [0, 1, 2, 3]) await BR.pull(ctx(k));
  const before = Object.fromEntries((await store.series('netWorth')).map(r => [r.date, r.net_worth]));
  await BR.disconnect(ctx(4), card.item_id);
  await BR.pull(ctx(4, { source: 'relabel' }));
  await BR.pull(ctx(5));
  const after = Object.fromEntries((await store.series('netWorth')).map(r => [r.date, r.net_worth]));
  for (const d of ['2026-06-10', '2026-06-11', '2026-06-12', '2026-06-13']) assert.strictEqual(after[d], before[d], `${d} unchanged after disconnect`);
  assert.strictEqual(after['2026-06-14'], 11600);
  assert.strictEqual(after['2026-06-15'], 11600);
});

test('a no-history account whose UTC balance date is ahead of today never empties Day 1 net worth', () => {
  const catMap = { categories: [['groceries', 'Groceries']], map: {} };
  const ledgerAccounts = [
    { id: 'checking', name: 'Checking', bucket: 'cash', active: true, bank: { institution: 'First Bank', subtype: 'checking' } },
    { id: 'savings', name: 'Savings', bucket: 'cash', active: true, bank: { institution: 'Coastal Savings', subtype: 'savings' } },
  ];
  const accounts = [
    { account_id: 'a1', name: 'Checking', institution_name: 'First Bank', account_type: 'depository', subtype: 'checking', current_balance: 3200, latest_balance_update: '2026-06-15T16:00:00Z' },
    { account_id: 'a2', name: 'Savings', institution_name: 'Coastal Savings', account_type: 'depository', subtype: 'savings', current_balance: 1000, latest_balance_update: '2026-06-16T01:00:00Z' },
  ];
  const history = [{ account_id: 'a1', date: '2026-06-15', current_balance: 3200 }];
  const out = SUM.summarize({ today: '2026-06-15', pulledAt: '2026-06-15T23:00:00Z', cacheInfo: {}, connections: { connections: [] }, accounts, history, transactions: [], catMap, ledgerAccounts, periods: [] });
  assert.deepStrictEqual(out.netWorth.map(r => [r.date, r.netWorth]), [['2026-06-15', 3200]]);
});

test('closing a quiet SimpleFIN account before it is later dropped keeps the closed days excluded, and reopening restores it from that day', async () => {
  const m = await multiDay();
  const quiet = () => answer(200, { errlist: [], connections: [COASTAL], accounts: [m.held('S1', COASTAL, 'Rainy Day Savings', 1000, m.DAY0 + 24 * HOUR)] });
  await m.pull(0, quiet);
  await m.pull(1, quiet);
  const openNW = await m.nwMap();
  const setActive = async active => {
    const doc = JSON.parse((await m.store.getDoc('profile/accounts')).text);
    doc.accounts.find(a => a.id === 'coastal-savings-rainy-day-savings').active = active;
    await m.store.putDoc('profile/accounts', JSON.stringify(doc, null, 2) + '\n', {});
  };
  await setActive(false);
  for (const k of [2, 3, 4]) await m.pull(k, quiet);
  const closedNW = await m.nwMap();
  assert.deepStrictEqual([closedNW['2026-06-10'], closedNW['2026-06-11'], closedNW['2026-06-12'], closedNW['2026-06-13'], closedNW['2026-06-14']], [openNW['2026-06-10'], openNW['2026-06-11'], 11600, 11600, 11600]);
  await m.pull(5, () => answer(200, { errlist: [], connections: [], accounts: [] }));
  const droppedNW = await m.nwMap();
  assert.deepStrictEqual([droppedNW['2026-06-10'], droppedNW['2026-06-11'], droppedNW['2026-06-12'], droppedNW['2026-06-13'], droppedNW['2026-06-14'], droppedNW['2026-06-15']], [openNW['2026-06-10'], openNW['2026-06-11'], 11600, 11600, 11600, 11600]);

  await setActive(true);
  await m.pull(6, quiet);
  const reopenedNW = await m.nwMap();
  assert.deepStrictEqual([reopenedNW['2026-06-11'], reopenedNW['2026-06-12'], reopenedNW['2026-06-15'], reopenedNW['2026-06-16']], [12600, 11600, 11600, 12600]);
});

test('closing a quiet account after quiet open days, disconnecting Plaid after a multi-day outage, and reopening a non-quiet closed account never redraw past days', async () => {
  const m = await multiDay();
  const quiet = () => answer(200, { errlist: [], connections: [COASTAL], accounts: [m.held('S1', COASTAL, 'Rainy Day Savings', 1000, m.DAY0)] });
  for (const k of [0, 1, 2]) await m.pull(k, quiet);
  const setActive = async active => {
    const doc = JSON.parse((await m.store.getDoc('profile/accounts')).text);
    doc.accounts.find(a => a.id === 'coastal-savings-rainy-day-savings').active = active;
    await m.store.putDoc('profile/accounts', JSON.stringify(doc, null, 2) + '\n', {});
  };
  await setActive(false);
  await m.pull(3, quiet);
  await m.pull(4, quiet);
  const closed = await m.nwMap();
  assert.deepStrictEqual(['2026-06-10', '2026-06-11', '2026-06-12', '2026-06-13', '2026-06-14'].map(d => closed[d]), [12600, 12600, 12600, 11600, 11600], 'quiet open days stay counted when closed');

  const n = await multiDay();
  const live = (ms, held) => answer(200, { errlist: [], connections: [COASTAL], accounts: [held('S1', COASTAL, 'Rainy Day Savings', 1000, ms)] });
  for (const k of [0, 1]) await n.pull(k, live);
  const setN = async active => {
    const doc = JSON.parse((await n.store.getDoc('profile/accounts')).text);
    doc.accounts.find(a => a.id === 'coastal-savings-rainy-day-savings').active = active;
    await n.store.putDoc('profile/accounts', JSON.stringify(doc, null, 2) + '\n', {});
  };
  await setN(false);
  for (const k of [2, 3]) await n.pull(k, live);
  await setN(true);
  await n.pull(4, live);
  const reopened = await n.nwMap();
  assert.deepStrictEqual(['2026-06-10', '2026-06-11', '2026-06-12', '2026-06-13', '2026-06-14'].map(d => reopened[d]), [12600, 12600, 11600, 11600, 12600], 'closed past days stay excluded on reopen');

  const web = new FakePlaid(household(TODAY)), store = new D1Store(d1()), plaid = { clientId: 'cid', secret: 'shh', base: 'https://sandbox.plaid.com' };
  await store.migrate();
  const DAY0 = Date.parse('2026-06-10T16:00:00Z');
  const ctx = (dayOffset, more) => Object.assign({ store, plaid, timeZone: ZONE, now: new Date(DAY0 + dayOffset * 24 * HOUR), fetchImpl: web.fetchImpl, source: 'timer' }, more);
  const link = (which, id, name) => CN.linked({ store, call: SYNC.plaidClient({ fetchImpl: web.fetchImpl, ...plaid }), plaid, st: {}, now: new Date(DAY0) }, { publicToken: web.publicToken(which), institution: { institution_id: id, name } });
  await link('bank', 'ins_1', 'First Bank');
  const card = await link('card', 'ins_2', 'Summit');
  for (const k of [0, 1]) await BR.pull(ctx(k));
  for (const it of web.items.values()) if (it.id === card.item_id) it.login = true;
  for (const k of [2, 3]) await BR.pull(ctx(k));
  const beforeOutageDisc = Object.fromEntries((await store.series('netWorth')).map(r => [r.date, r.net_worth]));
  await BR.disconnect(ctx(4), card.item_id);
  await BR.pull(ctx(4, { source: 'relabel' }));
  await BR.pull(ctx(5));
  const afterOutageDisc = Object.fromEntries((await store.series('netWorth')).map(r => [r.date, r.net_worth]));
  for (const d of ['2026-06-10', '2026-06-11', '2026-06-12', '2026-06-13']) assert.strictEqual(afterOutageDisc[d], beforeOutageDisc[d], `Plaid outage day ${d} unchanged after disconnect`);
  assert.deepStrictEqual([afterOutageDisc['2026-06-14'], afterOutageDisc['2026-06-15']], [11600, 11600]);
});

test('reopening a closed account whose bank balance updated while closed or synced without a history row for today includes today without overwriting closed past days', () => {
  const catMap = { categories: [['groceries', 'Groceries']], map: {} };
  const ledgerAccounts = [
    { id: 'checking', name: 'Checking', bucket: 'cash', active: true, bank: { institution: 'First Bank', subtype: 'checking' } },
    { id: 'savings', name: 'Savings', bucket: 'cash', active: true, bank: { institution: 'Coastal', subtype: 'savings' } },
  ];
  const mergeBal = (stored, next) => {
    const map = new Map(stored.map(r => [`${r.date}|${r.account}`, r]));
    for (const b of next) map.set(`${b.asOf}|${b.account}`, { date: b.asOf, account: b.account, bucket: b.bucket, balance: b.balance, active: b.active });
    return [...map.values()];
  };
  const mergeNW = (stored, next) => {
    const map = new Map(stored.map(r => [r.date, r]));
    for (const p of next) map.set(p.date, { date: p.date, net_worth: p.netWorth, source: 'Banks' });
    return [...map.values()];
  };

  let storedBalances = [
    { date: '2026-06-10', account: 'checking', bucket: 'cash', balance: 5000, active: true },
    { date: '2026-06-10', account: 'savings', bucket: 'cash', balance: 1000, active: true },
    { date: '2026-06-12', account: 'savings', bucket: 'cash', balance: 1000, active: false },
  ];
  let storedNetWorth = [
    { date: '2026-06-10', net_worth: 6000, source: 'Banks' },
    { date: '2026-06-11', net_worth: 6000, source: 'Banks' },
    { date: '2026-06-12', net_worth: 5000, source: 'Banks' },
    { date: '2026-06-13', net_worth: 5000, source: 'Banks' },
  ];
  const accountsA = [
    { account_id: 'a1', name: 'Checking', institution_name: 'First Bank', account_type: 'depository', subtype: 'checking', current_balance: 5000, latest_balance_update: '2026-06-14' },
    { account_id: 'a2', name: 'Savings', institution_name: 'Coastal', account_type: 'depository', subtype: 'savings', current_balance: 1005, latest_balance_update: '2026-06-13' },
  ];
  const historyA = [
    { account_id: 'a1', date: '2026-06-10', current_balance: 5000 }, { account_id: 'a1', date: '2026-06-14', current_balance: 5000 },
    { account_id: 'a2', date: '2026-06-10', current_balance: 1000 }, { account_id: 'a2', date: '2026-06-13', current_balance: 1005 },
  ];
  const d4A = SUM.summarize({ today: '2026-06-14', pulledAt: '2026-06-14T16:00:00Z', cacheInfo: {}, connections: { connections: [] }, accounts: accountsA, history: historyA, transactions: [], catMap, ledgerAccounts, periods: [], storedBalances, storedNetWorth });
  assert.deepStrictEqual(d4A.netWorth.map(r => [r.date, r.netWorth]), [['2026-06-10', 6000], ['2026-06-11', 6000], ['2026-06-12', 5000], ['2026-06-13', 5000], ['2026-06-14', 6005]], 'prev.date < asOf < today includes today and keeps closed days excluded');
  storedBalances = mergeBal(storedBalances, d4A.balances);
  storedNetWorth = mergeNW(storedNetWorth, d4A.netWorth);
  const d5A = SUM.summarize({ today: '2026-06-15', pulledAt: '2026-06-15T16:00:00Z', cacheInfo: {}, connections: { connections: [] }, accounts: accountsA, history: historyA.concat({ account_id: 'a1', date: '2026-06-15', current_balance: 5000 }), transactions: [], catMap, ledgerAccounts, periods: [], storedBalances, storedNetWorth });
  assert.deepStrictEqual(d5A.netWorth.map(r => [r.date, r.netWorth]), [['2026-06-10', 6000], ['2026-06-11', 6000], ['2026-06-12', 5000], ['2026-06-13', 5000], ['2026-06-14', 6005], ['2026-06-15', 6005]], 'quiet reopened account never overwrites closed past day on Day 5');
  assert.ok(!d5A.balances.some(b => b.account === 'savings' && b.asOf === '2026-06-13'), 'Day 5 does not write an active row onto closed 2026-06-13');

  let sbB = [
    { date: '2026-06-10', account: 'checking', bucket: 'cash', balance: 5000, active: true },
    { date: '2026-06-10', account: 'savings', bucket: 'cash', balance: 1000, active: true },
    { date: '2026-06-12', account: 'savings', bucket: 'cash', balance: 1000, active: false },
  ];
  let nwB = [
    { date: '2026-06-10', net_worth: 6000, source: 'Banks' },
    { date: '2026-06-11', net_worth: 6000, source: 'Banks' },
    { date: '2026-06-12', net_worth: 5000, source: 'Banks' },
    { date: '2026-06-13', net_worth: 5000, source: 'Banks' },
  ];
  const accountsB = [
    { account_id: 'a1', name: 'Checking', institution_name: 'First Bank', account_type: 'depository', subtype: 'checking', current_balance: 5000, latest_balance_update: '2026-06-14' },
    { account_id: 'a2', name: 'Savings', institution_name: 'Coastal', account_type: 'depository', subtype: 'savings', current_balance: 1000, latest_balance_update: '2026-06-11' },
  ];
  const historyB = [
    { account_id: 'a1', date: '2026-06-10', current_balance: 5000 }, { account_id: 'a1', date: '2026-06-14', current_balance: 5000 },
    { account_id: 'a2', date: '2026-06-10', current_balance: 1000 }, { account_id: 'a2', date: '2026-06-11', current_balance: 1000 },
  ];
  const connectionsB = { connections: [{ institution_name: 'Coastal', last_transactions_update: '2026-06-14T15:00:00Z' }] };
  const d4B = SUM.summarize({ today: '2026-06-14', pulledAt: '2026-06-14T16:00:00Z', cacheInfo: {}, connections: connectionsB, accounts: accountsB, history: historyB, transactions: [], catMap, ledgerAccounts, periods: [], storedBalances: sbB, storedNetWorth: nwB });
  assert.deepStrictEqual(d4B.netWorth.map(r => [r.date, r.netWorth]), [['2026-06-10', 6000], ['2026-06-11', 6000], ['2026-06-12', 5000], ['2026-06-13', 5000], ['2026-06-14', 6000]], 'asOf === today via syncedOn without today history row includes today');
  sbB = mergeBal(sbB, d4B.balances);
  nwB = mergeNW(nwB, d4B.netWorth);
  const d5B = SUM.summarize({ today: '2026-06-15', pulledAt: '2026-06-15T16:00:00Z', cacheInfo: {}, connections: connectionsB, accounts: accountsB, history: historyB.concat({ account_id: 'a1', date: '2026-06-15', current_balance: 5000 }), transactions: [], catMap, ledgerAccounts, periods: [], storedBalances: sbB, storedNetWorth: nwB });
  assert.deepStrictEqual(d5B.netWorth.map(r => [r.date, r.netWorth]), [['2026-06-10', 6000], ['2026-06-11', 6000], ['2026-06-12', 5000], ['2026-06-13', 5000], ['2026-06-14', 6000], ['2026-06-15', 6000]], 'Day 5 keeps Day 4 intact');

  for (const [label, conns] of [['delayed closed-day reading after reopen', { connections: [] }], ['syncedOn today with closed-day reading after reopen', { connections: [{ institution_name: 'Coastal', last_transactions_update: '2026-06-15T15:00:00Z' }] }]]) {
    let sbC = [
      { date: '2026-06-10', account: 'checking', bucket: 'cash', balance: 5000, active: true },
      { date: '2026-06-10', account: 'savings', bucket: 'cash', balance: 1000, active: true },
      { date: '2026-06-12', account: 'savings', bucket: 'cash', balance: 1000, active: false },
      { date: '2026-06-14', account: 'savings', bucket: 'cash', balance: 1000, active: true },
    ];
    let nwC = [
      { date: '2026-06-10', net_worth: 6000, source: 'Banks' },
      { date: '2026-06-11', net_worth: 6000, source: 'Banks' },
      { date: '2026-06-12', net_worth: 5000, source: 'Banks' },
      { date: '2026-06-13', net_worth: 5000, source: 'Banks' },
      { date: '2026-06-14', net_worth: 6000, source: 'Banks' },
    ];
    const accountsC = [
      { account_id: 'a1', name: 'Checking', institution_name: 'First Bank', account_type: 'depository', subtype: 'checking', current_balance: 5000, latest_balance_update: '2026-06-15' },
      { account_id: 'a2', name: 'Savings', institution_name: 'Coastal', account_type: 'depository', subtype: 'savings', current_balance: 1005, latest_balance_update: '2026-06-13' },
    ];
    const historyC = [
      { account_id: 'a1', date: '2026-06-10', current_balance: 5000 }, { account_id: 'a1', date: '2026-06-15', current_balance: 5000 },
      { account_id: 'a2', date: '2026-06-10', current_balance: 1000 }, { account_id: 'a2', date: '2026-06-13', current_balance: 1005 },
    ];
    const d5C = SUM.summarize({ today: '2026-06-15', pulledAt: '2026-06-15T16:00:00Z', cacheInfo: {}, connections: conns, accounts: accountsC, history: historyC, transactions: [], catMap, ledgerAccounts, periods: [], storedBalances: sbC, storedNetWorth: nwC });
    assert.deepStrictEqual(d5C.netWorth.map(r => [r.date, r.netWorth]), [['2026-06-10', 6000], ['2026-06-11', 6000], ['2026-06-12', 5000], ['2026-06-13', 5000], ['2026-06-14', 6000], ['2026-06-15', 6005]], `${label}: Day 5 agrees with balances`);
    sbC = mergeBal(sbC, d5C.balances);
    nwC = mergeNW(nwC, d5C.netWorth);
    const d6C = SUM.summarize({ today: '2026-06-16', pulledAt: '2026-06-16T16:00:00Z', cacheInfo: {}, connections: conns, accounts: accountsC, history: historyC.concat({ account_id: 'a1', date: '2026-06-16', current_balance: 5000 }), transactions: [], catMap, ledgerAccounts, periods: [], storedBalances: sbC, storedNetWorth: nwC });
    assert.deepStrictEqual(d6C.netWorth.map(r => [r.date, r.netWorth]), [['2026-06-10', 6000], ['2026-06-11', 6000], ['2026-06-12', 5000], ['2026-06-13', 5000], ['2026-06-14', 6000], ['2026-06-15', 6005], ['2026-06-16', 6005]], `${label}: Day 6 never redraws Day 5`);
  }
});
