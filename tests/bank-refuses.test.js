const test = require('node:test');
const assert = require('node:assert');
const { NOW, HOUR, MINUTE, TZ, KEYS, SETUP_TOKEN, OPENED, clock, realTimeout, pepper, openPage } = require('./helpers/live-pulls.js');
const AL = require('../core/alerts.js');
const API = require('../api/handlers.js');
const BR = require('../api/brain.js');
const CN = require('../api/connections.js');
const SF = require('../api/simplefin.js');
const SYNC = require('../importers/plaid/sync-core.js');

const FIRST = 'access-sandbox-1', SUMMIT = 'access-sandbox-2', CODE = 'ACCESS_NOT_GRANTED', iso = ms => new Date(ms).toISOString();
const refuse = (P, at, code = CODE, token = FIRST) => { P.refusals.length = 0; P.refusals.push({ token, at, code }); };
const aboutBanks = async P => (await P.tool('alerts')).alerts.filter(a => /^(figures-old|pull-error|connection-|bank-unread-|conn-stale-)/.test(a.id));
const ids = async P => (await aboutBanks(P)).map(a => a.id), titles = async P => (await aboutBanks(P)).map(a => a.title);
const freshness = async P => (await P.tool('overview')).freshness;
const ACCOUNTS = '#networth/accounts';
const lineOf = (T, bank) => (T.text().match(new RegExp(`${bank} ((?:Pepper|Needs|The bank’s data|No new data|Not updating|Connected).*?) (?:Sign in again|Refresh)`)) || [])[1];
async function changeStore(P, change) {
  const st = (await BR.loadPlaid(P.store)).st;
  change(st);
  for (const [k, v] of Object.entries(BR.splitStore(st))) await P.store.putBlob(k, v);
}

for (const [what, at] of Object.entries({ 'its accounts': '/accounts/get', 'its transactions': '/transactions/sync', 'every call': undefined })) test(`one bank that refuses ${what} for three days while another answers says so everywhere, and since when, until it’s read in full`, async t => {
  const P = await pepper(t), good = NOW - 72 * HOUR;
  await P.pull(good, 'answers');
  refuse(P, at);
  for (const m of [71 * 60, 48 * 60, 24 * 60, 121, 5]) await P.pull(NOW - m * MINUTE, 'answers');
  P.at(NOW);
  const T = await openPage(P, OPENED), here = clock(good);
  assert.deepStrictEqual(T.footer(), ['', 'Not up to date', `First Bank as of ${here}`]);
  assert.ok(T.text().includes(`First Bank’s figures are from ${here}`), 'Home');
  await T.go(ACCOUNTS);
  assert.strictEqual(lineOf(T, 'First Bank'), `Pepper last read it ${here} (${CODE})`);
  assert.match(lineOf(T, 'Summit'), /^The bank’s data is from/);
  assert.ok(T.text().includes('A bank needs you') && T.text().includes(`(${CODE}) Sign in again`), T.text().slice(0, 900));
  await T.go('#settings');
  assert.ok(T.text().includes(`, except First Bank: Pepper last read it ${here}`), 'Settings');
  const F = await freshness(P);
  assert.deepStrictEqual([F.old, F.bankFiguresFrom, F.connectionsNeedingAttention, F.banksNotRead], [false, iso(NOW - 5 * MINUTE), ['First Bank'], [{ bank: 'First Bank', figuresFrom: iso(good), reason: CODE }]]);
  assert.deepStrictEqual([await ids(P), await titles(P)], [['bank-unread-item-1'], [`First Bank’s figures are from ${clock(good, TZ)} EST`]]);

  P.refusals.length = 0;
  await P.pull(NOW + 10 * MINUTE, 'answers');
  T.R.setNow(NOW + 10 * MINUTE); await T.R.settle();
  assert.deepStrictEqual(T.footer(), ['', 'Up to date', 'Refreshed just now']);
  await T.go(ACCOUNTS);
  assert.doesNotMatch(T.text(), /Pepper last read it|A bank needs you/);
  const G = await freshness(P);
  assert.deepStrictEqual([G.connectionsNeedingAttention, G.banksNotRead, await ids(P)], [[], undefined, []]);
});

test('a bank Plaid doesn’t offer something for is never called unread, whatever that is and however long it lasts', async t => {
  for (const [at, code] of [['/transactions/sync', 'ADDITIONAL_CONSENT_REQUIRED'], ['/transactions/sync', 'PRODUCTS_NOT_SUPPORTED'], ['/transactions/sync', 'INVALID_PRODUCT'], ['/liabilities/get', 'NO_LIABILITY_ACCOUNTS'], ['/liabilities/get', 'INTERNAL_SERVER_ERROR']]) {
    const P = await pepper(t);
    refuse(P, at, code, at === '/liabilities/get' ? SUMMIT : FIRST);
    for (const h of [72, 48, 1]) await P.pull(NOW - h * HOUR, 'answers');
    P.at(NOW);
    const T = await openPage(P, OPENED);
    assert.deepStrictEqual([T.footer(), (await freshness(P)).banksNotRead, await ids(P)], [['', 'Up to date', 'Refreshed 1 hr ago'], undefined, []], `${at} ${code}`);
    await T.go(ACCOUNTS);
    assert.doesNotMatch(T.text(), /Pepper last read it|can’t say when|hasn’t read|A bank needs you/, `${at} ${code}`);
  }
});

const OUTCOMES = { read: {}, 'no charges offered': { '/transactions/sync': 'ADDITIONAL_CONSENT_REQUIRED' }, 'charges refused': { '/transactions/sync': CODE }, 'accounts refused, and no charges offered': { '/accounts/get': CODE, '/transactions/sync': 'PRODUCTS_NOT_SUPPORTED' }, 'no key': null };
const FULL = new Set(['read', 'no charges offered']);
async function readsOf(order) {
  const st = SYNC.emptyStore(), start = Date.parse('2026-12-10T00:00:00Z'), item = { item_id: 'item-1', institution: 'First Bank', institution_id: 'ins_1' };
  for (const [k, how] of order.entries()) {
    const no = OUTCOMES[how], answers = { '/item/get': { item: { products: ['transactions'] }, status: {} }, '/accounts/get': { accounts: [{ account_id: 'a', name: 'Checking', type: 'depository', subtype: 'checking', balances: { current: 5 } }] }, '/transactions/sync': { added: [], modified: [], removed: [], next_cursor: `c${k}`, has_more: false } };
    const call = async path => { if (no[path]) throw Object.assign(new Error('refused'), { code: no[path] }); return answers[path]; };
    await SYNC.syncAll({ call, token: () => (no ? 'token' : null), items: () => [item], load: () => st, save: () => {}, logoCalls: { left: 0 } }, { now: new Date(start + k * HOUR), today: '2026-12-10' });
  }
  return { unread: st.items['item-1'].unread, at: k => iso(start + k * HOUR) };
}
test('the time a bank was last read never moves on a failed try, in any order of up to five reads', async () => {
  const names = Object.keys(OUTCOMES), orders = [[]];
  for (let k = 0, from = 0; k < 5; k++) { const to = orders.length; for (; from < to; from++) for (const n of names) orders.push(orders[from].concat(n)); }
  for (const order of orders.slice(1)) {
    const { unread, at } = await readsOf(order), said = order.join(', then '), last = order[order.length - 1], good = order.findLastIndex(n => FULL.has(n));
    if (FULL.has(last)) { assert.strictEqual(unread, undefined, said); continue; }
    assert.strictEqual(unread.since, good < 0 ? null : at(good), said);
    assert.strictEqual(unread.code, last === 'no key' ? 'no_token' : CODE, said);
    if (good < 0) assert.deepStrictEqual([unread.from, unread.never], [at(0), true], said);
  }
});

test('one refused try is only on that bank’s line; two hours of them is an alert', async t => {
  const P = await pepper(t), good = NOW - 40 * MINUTE;
  await P.pull(good, 'answers');
  refuse(P, '/transactions/sync');
  await P.pull(NOW - 10 * MINUTE, 'answers');
  P.at(NOW);
  const T = await openPage(P, OPENED), signIn = () => T.text().includes(`Pepper last read it ${clock(good)} (${CODE}) Sign in again`);
  await T.go(ACCOUNTS);
  assert.strictEqual(lineOf(T, 'First Bank'), `Pepper last read it ${clock(good)} (${CODE})`);
  assert.deepStrictEqual([signIn(), T.text().includes('A bank needs you'), await ids(P), (await freshness(P)).connectionsNeedingAttention, T.footer()], [false, false, [], [], ['', 'Up to date', 'Refreshed 10 min ago']]);
  for (const m of [20, 50, 81]) await P.pull(NOW + m * MINUTE, 'answers');
  P.at(NOW + 82 * MINUTE); T.R.setNow(NOW + 82 * MINUTE); await T.R.settle();
  await T.go(ACCOUNTS);
  assert.deepStrictEqual([signIn(), T.text().includes('A bank needs you'), await ids(P)], [true, true, ['bank-unread-item-1']]);
  T.minute();
  assert.deepStrictEqual(T.footer(), ['', 'Not up to date', 'First Bank as of 2 hr ago']);
});

test('two banks refused while a third answers: the sidebar counts them and each has its alert; when every bank refuses, the bar says it once', async t => {
  const P = await pepper(t, { banks: ['bank', 'card', 'invest'], names: { bank: 'First Bank', card: 'Summit', invest: 'Harbor' } }), good = NOW - 6 * HOUR;
  await P.pull(good, 'answers');
  P.refusals.push({ token: FIRST, code: CODE }, { token: SUMMIT, code: CODE });
  await P.pull(NOW - 5 * MINUTE, 'answers');
  P.at(NOW);
  const T = await openPage(P, OPENED);
  assert.deepStrictEqual([T.footer(), await ids(P)], [['', 'Not up to date', '2 banks not read'], ['bank-unread-item-1', 'bank-unread-item-2']]);
  P.refusals.push({ token: 'access-sandbox-3', code: CODE });
  const all = NOW + 3 * HOUR;
  await P.pull(all - 5 * MINUTE, 'answers');
  P.at(all);
  const U = await openPage(P, OPENED), F = await freshness(P);
  assert.ok(U.bar().startsWith(`Pepper’s figures are from ${clock(NOW - 5 * MINUTE)}.`), U.bar());
  assert.deepStrictEqual([await ids(P), F.banksNotRead.map(b => [b.bank, b.figuresFrom])], [['figures-old', 'bank-unread-item-1', 'bank-unread-item-2'], [['First Bank', iso(good)], ['Summit', iso(good)], ['Harbor', iso(NOW - 5 * MINUTE)]]], 'Harbor’s time is the bar’s');
});

test('a bank that refuses from its first read is called not read yet, never given a time', async t => {
  const P = await pepper(t, { banks: ['card'] });
  await P.pull(NOW - 5 * HOUR, 'answers');
  P.at(NOW - 4 * HOUR);
  P.refusals.push({ token: SUMMIT, at: '/transactions/sync', code: CODE });
  const said = await P.connect('bank', 'First Bank');
  assert.deepStrictEqual([said.ok, said.institution, said.unread], [true, 'First Bank', CODE]);
  for (const h of [3, 1]) await P.pull(NOW - h * HOUR, 'answers');
  P.at(NOW);
  const T = await openPage(P, OPENED);
  assert.ok(T.text().includes('Pepper hasn’t read all of First Bank yet') && T.text().includes('can be missing'), T.text().slice(0, 900));
  assert.deepStrictEqual(T.footer(), ['', 'Not up to date', 'First Bank not read']);
  await T.go(ACCOUNTS);
  assert.strictEqual(lineOf(T, 'First Bank'), `Pepper hasn’t read all of it yet (${CODE})`);
  assert.deepStrictEqual((await freshness(P)).banksNotRead, [{ bank: 'First Bank', figuresFrom: null, reason: CODE }]);
  await T.go('#setup/connect');
  assert.match(T.text(), /First Bank \d accounts · Pepper hasn’t read all of it yet/);
  assert.match(T.text(), /Summit 1 account (?!·)/);
});

test('a bank already being refused when Pepper starts keeping this never gets a time, which could be later than the truth', async t => {
  for (const [step, at] of [['accounts', '/accounts/get'], ['transactions', '/transactions/sync']]) {
    const P = await pepper(t);
    await P.pull(NOW - HOUR, 'answers');
    await changeStore(P, st => { st.items['item-1'].last.errors = [`${step}: ${CODE}`]; });
    refuse(P, at);
    await P.pull(NOW - 5 * MINUTE, 'answers');
    P.at(NOW);
    const T = await openPage(P, OPENED);
    await T.go(ACCOUNTS);
    assert.strictEqual(lineOf(T, 'First Bank'), `Pepper can’t say when it last read it (${CODE})`);
  }
});

test('a bank with no new data for ten days that Pepper then can’t read has one alert', async t => {
  const P = await pepper(t);
  await P.pull(NOW - 40 * MINUTE, 'answers');
  await changeStore(P, st => { st.items['item-1'].lastTransactionsUpdate = '2026-12-06T12:00:00.000Z'; });
  refuse(P);
  await P.pull(NOW - 10 * MINUTE, 'answers');
  P.at(NOW);
  assert.deepStrictEqual(await ids(P), ['conn-stale-item-1-2026-12-06']);
  P.at(NOW + 82 * MINUTE);
  assert.deepStrictEqual(await ids(P), ['bank-unread-item-1']);
});

test('disconnecting a bank Pepper couldn’t read takes its alert with it, even when it was the last one', async t => {
  for (const banks of [['bank'], ['bank', 'card']]) {
    const P = await pepper(t, { banks });
    await P.pull(NOW - 5 * HOUR, 'answers');
    refuse(P, '/transactions/sync');
    await P.pull(NOW - 5 * MINUTE, 'answers');
    P.at(NOW);
    assert.strictEqual((await freshness(P)).banksNotRead.length, 1);
    assert.strictEqual((await P.disconnect('item-1')).ok, true);
    P.at(NOW + 24 * HOUR);
    const T = await openPage(P, OPENED);
    assert.doesNotMatch(T.text(), /First Bank’s figures are from/, `${banks.length} connected`);
    await T.go(ACCOUNTS);
    assert.doesNotMatch(T.text(), /Pepper last read it/);
    assert.deepStrictEqual([(await freshness(P)).banksNotRead, (await ids(P)).filter(id => id !== 'figures-old')], [undefined, []]);
  }
});

test('Retry on Home says the bank still can’t be read, and a saved change says so while a bank is unread', async t => {
  const P = await pepper(t);
  await P.pull(NOW - 5 * HOUR, 'answers');
  refuse(P, '/transactions/sync');
  await P.pull(NOW - 5 * MINUTE, 'answers');
  P.at(NOW);
  const T = await openPage(P, OPENED), status = () => T.status().textContent;
  t.mock.method(globalThis, 'setTimeout', (f, ms, ...a) => realTimeout(f, Math.min(ms || 0, 5), ...a));
  const retry = () => P.during('answers', async () => { await T.ctx().alertAction('retry:item-1', 'bank-unread-item-1'); await T.R.settle(); });
  await retry();
  assert.match(status(), /^Pepper couldn’t read all of First Bank \(ACCESS_NOT_GRANTED\)/);
  assert.strictEqual(T.status().dataset.s, 'error');
  assert.match(T.note(), /^First Bank as of /);
  T.ctx().setStatus('saved');
  assert.deepStrictEqual([status(), T.status().dataset.sync, T.note()], ['All changes saved', 'behind', 'First Bank as of 5 hr ago']);
  P.refusals.length = 0;
  await retry();
  assert.match(status(), /^Asked First Bank for anything new/);
  assert.strictEqual(T.status().dataset.sync, undefined);
});

test('what a failed Retry said goes once a later pull reads the bank, and stays while it can’t', async t => {
  const P = await pepper(t);
  await P.pull(NOW - 5 * HOUR, 'answers');
  refuse(P, '/transactions/sync');
  await P.pull(NOW - 5 * MINUTE, 'answers');
  P.at(NOW);
  const T = await openPage(P, OPENED), footer = () => [T.status().dataset.s, T.status().textContent];
  t.mock.method(globalThis, 'setTimeout', (f, ms, ...a) => realTimeout(f, Math.min(ms || 0, 5), ...a));
  const later = async minutes => {
    await P.pull(NOW + minutes * MINUTE, 'answers');
    T.R.setNow(NOW + minutes * MINUTE); await T.ctx().reload(); await T.R.settle();
  };
  await P.during('answers', async () => { await T.ctx().alertAction('retry:item-1', 'bank-unread-item-1'); await T.R.settle(); });
  const refused = footer();
  assert.strictEqual(refused[0], 'error');
  await later(30);
  assert.deepStrictEqual(footer(), refused);
  P.refusals.length = 0;
  await later(60);
  assert.deepStrictEqual([...footer(), T.status().dataset.sync], ['ready', 'Up to date', undefined]);
});

test('on Accounts, what a bank’s button said goes once a later pull reads the bank, and stays when the button itself read it', async t => {
  const P = await pepper(t);
  await P.pull(NOW - 5 * HOUR, 'answers');
  P.at(NOW);
  const T = await openPage(P, Object.assign({ pressable: true }, OPENED)), COULDNT = 'Pepper couldn’t read all of First Bank', ASKED = 'Asked First Bank for anything new';
  t.mock.method(globalThis, 'setTimeout', (f, ms, ...a) => realTimeout(f, Math.min(ms || 0, 5), ...a));
  await T.go(`${ACCOUNTS}/connections`);
  const sheet = T.R.dom.getSel('#hub-insp-body'), shows = () => [COULDNT, ASKED].filter(x => sheet.innerHTML.includes(x));
  const press = () => P.during('answers', async () => {
    sheet.querySelectorAll('[data-cn-refresh]').find(b => b.dataset.cnRefresh === 'item-1').emit('click');
    for (let i = 0; i < 20 && (i < 3 || sheet.innerHTML.includes('Working…')); i++) { await T.R.settle(); await new Promise(ok => realTimeout(ok, 5)); }
  });
  const later = async minutes => {
    await P.pull(NOW + minutes * MINUTE, 'answers');
    T.R.setNow(NOW + minutes * MINUTE); await T.ctx().reload(); await T.R.settle();
  };
  refuse(P, '/transactions/sync');
  await press();
  assert.deepStrictEqual(shows(), [COULDNT]);
  await later(30);
  assert.deepStrictEqual(shows(), [COULDNT]);
  P.refusals.length = 0;
  await press();
  assert.deepStrictEqual(shows(), [ASKED]);
  refuse(P, '/transactions/sync');
  await press();
  assert.deepStrictEqual(shows(), [COULDNT]);
  P.refusals.length = 0;
  await later(60);
  assert.deepStrictEqual(shows(), []);
});

test('when every bank stops answering, a page left open never keeps an alert for each beside the bar', async t => {
  const P = await pepper(t), o = Object.assign({}, OPENED);
  await P.pull(NOW - 40 * MINUTE, 'answers');
  P.at(NOW);
  const T = await openPage(P, o);
  P.refusals.push({ token: FIRST, code: CODE }, { token: SUMMIT, code: CODE });
  await P.pull(NOW + 78 * MINUTE, 'answers');
  let answer;
  o.onRefresh = async (resp, q, X) => { await new Promise(ok => { answer = ok; }); return resp(200, { ready: true, pulls: API.pullsOf(await X.store.lastPull()) }, 'application/json'); };
  P.sockets.length = 0;
  P.at(NOW + 85 * MINUTE); T.R.setNow(NOW + 85 * MINUTE); T.minute(); await T.R.settle();
  if (answer) answer();
  await T.R.settle(); for (let i = 0; i < 6; i++) await new Promise(ok => setTimeout(ok, 4));
  assert.ok(T.bar().startsWith('Pepper’s figures are from'), T.bar());
  assert.doesNotMatch(T.text(), /(First Bank|Summit)’s figures are from/);
});

test('taking out the bank that still answered leaves the refused bank’s alert, on Home and in the MCP server', async t => {
  const P = await pepper(t), good = NOW - 72 * HOUR;
  await P.pull(good, 'answers');
  refuse(P, '/transactions/sync');
  await P.pull(NOW - HOUR, 'answers');
  P.at(NOW - 50 * MINUTE);
  assert.strictEqual((await P.disconnect('item-2')).ok, true);
  for (const later of [0, 3]) {
    await P.pull(NOW + (later * 60 - 5) * MINUTE, 'answers');
    P.at(NOW + later * HOUR);
    const T = await openPage(P, OPENED);
    assert.strictEqual(T.bar().startsWith(`Pepper’s figures are from ${clock(NOW - HOUR)}.`), later === 3, 'the bar gives the other bank’s last read');
    assert.ok(T.text().includes(`First Bank’s figures are from ${clock(good)}`), `${later} h later: ${T.text().slice(0, 600)}`);
    assert.deepStrictEqual(await ids(P), [later ? 'figures-old' : 'pull-error', 'bank-unread-item-1']);
  }
});

const inField = { tagName: 'INPUT', type: 'text', matches: sel => sel.split(',').some(s => s.trim().startsWith('input') && !s.includes('[type="text"]')) };
for (const [page, typing, shows] of [['#home', false, [`First Bank’s figures are from ${clock(NOW - 40 * MINUTE)}`]], ['#home', true, [`First Bank’s figures are from ${clock(NOW - 40 * MINUTE)}`]], [ACCOUNTS, false, ['A bank needs you', 'Sign in again']]]) test(`${page} left open says a bank passed two hours by itself${typing ? ', once you’re out of the field you’re typing in' : ''}`, async t => {
  const P = await pepper(t);
  await P.pull(NOW - 40 * MINUTE, 'answers');
  refuse(P, '/transactions/sync');
  await P.pull(NOW - 10 * MINUTE, 'answers');
  P.at(NOW);
  const T = await openPage(P, OPENED), shown = () => shows.map(s => T.text().includes(s)), all = v => shows.map(() => v);
  const at = async m => { P.at(NOW + m * MINUTE); T.R.setNow(NOW + m * MINUTE); T.minute(); await T.R.settle(); for (let i = 0; i < 6; i++) await new Promise(ok => setTimeout(ok, 4)); };
  await T.go(page);
  for (const m of [20, 50, 77]) { await P.pull(NOW + m * MINUTE, 'answers'); await at(m + 1); }
  assert.deepStrictEqual(shown(), all(false), 'two minutes before');
  if (typing) { T.R.dom.document.activeElement = inField; P.at(NOW + 80 * MINUTE); T.R.setNow(NOW + 80 * MINUTE); T.R.fire('pointerdown'); }
  await at(80.5);
  assert.deepStrictEqual(shown(), all(!typing), 'past two hours');
  if (typing) { T.R.dom.document.activeElement = null; await at(80.6); }
  assert.deepStrictEqual(shown(), all(true), 'out of the field');
});

test('“Sign in again” and Retry say when the bank still can’t be read, and “up to date” only once it has been', async t => {
  const P = await pepper(t);
  await P.pull(NOW - 40 * MINUTE, 'answers');
  refuse(P, '/transactions/sync');
  await P.pull(NOW - 10 * MINUTE, 'answers');
  P.at(NOW);
  const T = await openPage(P, OPENED), C = T.R.ctx.ConnectionsCard;
  t.mock.method(globalThis, 'setTimeout', (f, ms, ...a) => realTimeout(f, Math.min(ms || 0, 5), ...a));
  const finish = (publicToken, meta) => { T.R.ctx.Plaid = { create: o => ({ open: () => o.onSuccess(publicToken, meta) }) }; };
  const signIn = how => P.during(how, () => C.link({ id: 'item-1' }));
  finish('public-1', null);
  const said = await signIn('answers');
  assert.match(said, /^Pepper couldn’t read all of First Bank \(ACCESS_NOT_GRANTED\), so some of its figures here can be old or missing/);
  assert.strictEqual(await P.during('answers', () => C.refresh('item-1', 'First Bank')), said);
  P.refusals.length = 0;
  assert.match(await signIn('crashes'), /^Signed in again, but the pull after it failed: .*the database stopped answering/);
  assert.strictEqual(await signIn('answers'), 'Signed in again. Its data is up to date.');
  P.refusals.push({ token: 'access-sandbox-3', at: '/transactions/sync', code: CODE });
  finish('public-sandbox-invest', { institution: { institution_id: 'ins_3', name: 'Harbor' } });
  assert.strictEqual(await P.during('answers', () => C.link({})), 'Harbor is connected.', 'an account with no transactions to read');
  P.refusals.push({ token: 'access-sandbox-4', at: '/accounts/get', code: CODE });
  finish('public-sandbox-invest', { institution: { institution_id: 'ins_4', name: 'Lakeside' } });
  assert.strictEqual(await P.during('answers', () => C.link({})), 'Lakeside is connected, but Pepper couldn’t read all of it yet (ACCESS_NOT_GRANTED).');
});

test('one alert a bank, and none where the figures’ own age or that bank’s own sign-in alert says it already', () => {
  const ago = h => iso(NOW - h * HOUR);
  const bank = (id, institution, hours, more) => Object.assign({ id, via: 'plaid', institution, state: 'partial', error: null, bankAt: ago(1), unread: hours == null ? null : { since: ago(hours), from: ago(hours - 0.5), code: CODE } }, more || {});
  const of = (list, more) => AL.alerts(Object.assign({ today: '2026-12-16', now: NOW, accounts: [], balances: [], connections: { connections: list } }, more || {})).filter(a => a.group === 'data').map(a => a.id);
  const first = (hours, more) => bank('item-1', 'First Bank', hours, more), summit = (hours, more) => bank('item-2', 'Summit', hours, more);
  const figures = (hours, old) => ({ figures: { since: ago(hours), old: old !== false } });
  assert.deepStrictEqual(of([first(1.9), summit(null)]), [], 'under two hours');
  assert.deepStrictEqual(of([first(2), summit(null)]), ['bank-unread-item-1']);
  assert.deepStrictEqual(of([first(5), summit(5)], figures(5)), [], 'the bar says it');
  assert.deepStrictEqual(of([first(30), summit(5)], figures(5)), ['bank-unread-item-1'], 'older than the bar says');
  assert.deepStrictEqual(of([first(30)], figures(1, false)), ['bank-unread-item-1'], 'no bar yet');
  assert.deepStrictEqual(of([first(240, { bankAt: ago(240) })], figures(240)), [], 'nor for a week without new data');
  assert.deepStrictEqual(of([first(240, { bankAt: ago(240) }), summit(null)]), ['bank-unread-item-1'], 'not a second time for a week without new data');
  const login = { state: 'login', error: 'ITEM_LOGIN_REQUIRED' }, coverage = { connections: [{ institution: 'First Bank', status: 'error', needsAttention: true, via: 'plaid' }] };
  assert.deepStrictEqual(of([first(5, login), summit(null)], { coverage }), ['connection-First Bank']);
  assert.deepStrictEqual(of([first(5, login), bank('item-2', 'First Bank', 5)], { coverage }), ['connection-First Bank', 'bank-unread-item-2'], 'two connections to one bank');
});

const SF_COASTAL = { conn_id: 'C1', name: 'Coastal Savings', org_url: 'https://coastal.example' };
const SF_HARBOR = { conn_id: 'C2', name: 'Harbor Credit Union', org_url: 'https://harbor.example' };
const sfAcct = (id, conn, name, bal, ms) => ({ id, conn_id: conn.conn_id, name, balance: String(bal), 'balance-date': Math.floor(ms / 1000) - 3600, transactions: [] });
const sfServer = fn => async url => (/\/claim\//.test(url) ? { ok: true, status: 200, text: async () => 'https://user:pass@beta-bridge.simplefin.org/simplefin' } : fn(Date.now()));
const sfJson = (status, body) => ({ ok: status < 300, status, json: async () => body });

test('SimpleFIN waiting for its two-hour turn is never unread; failing shows last-read on Accounts, alerts after eight hours, suppresses duplicate stale alert after two days, and clears once read', async t => {
  const P = await pepper(t), good = NOW - 10 * HOUR;
  let reply = ms => sfJson(200, { errlist: [], connections: [SF_COASTAL, SF_HARBOR], accounts: [sfAcct('S1', SF_COASTAL, 'Rainy Day Savings', 1713.4, ms), sfAcct('S2', SF_HARBOR, 'Holiday Savings', 306.2, ms)] });
  const sf = sfServer(ms => reply(ms));
  P.at(good);
  await SF.connect(P.store, KEYS.secret, SETUP_TOKEN, { now: new Date(good), fetchImpl: sf, timeZone: TZ });
  await P.pull(good, 'answers', sf);

  await P.pull(good + 90 * MINUTE, 'answers', sf);
  P.at(good + 95 * MINUTE);
  assert.deepStrictEqual([(await freshness(P)).banksNotRead, await ids(P)], [undefined, []], 'waiting two-hour turn is never unread');

  reply = () => sfJson(500, {});
  for (const h of [2, 4, 6]) await P.pull(good + h * HOUR, 'answers', sf);
  await P.pull(good + 7 * HOUR - 5 * MINUTE, 'answers', sf);
  P.at(good + 7 * HOUR);
  const T = await openPage(P, OPENED), here = clock(good);
  await T.go(ACCOUNTS);
  assert.strictEqual(lineOf(T, 'Coastal Savings, Harbor Credit Union'), `Pepper last read it ${here} (gen.http) · through SimpleFIN`);
  assert.ok(!T.text().includes('A bank needs you'), 'under eight hours is not red on Accounts');
  assert.deepStrictEqual([T.footer(), await ids(P), (await freshness(P)).connectionsNeedingAttention], [['', 'Up to date', 'Refreshed 5 min ago'], [], []]);
  assert.deepStrictEqual((await freshness(P)).banksNotRead, [{ bank: 'Coastal Savings, Harbor Credit Union', figuresFrom: iso(good), reason: 'gen.http' }]);

  await T.go('#home');
  await P.pull(good + 7 * HOUR + 50 * MINUTE, 'answers', sf);
  P.at(good + 8 * HOUR + MINUTE); T.R.setNow(good + 8 * HOUR + MINUTE); T.minute(); await T.R.settle();
  for (let i = 0; i < 6; i++) await new Promise(ok => setTimeout(ok, 4));
  assert.deepStrictEqual(T.footer(), ['', 'Not up to date', '2 banks not read']);
  assert.ok(T.text().includes(`Coastal Savings, Harbor Credit Union’s figures are from ${here}`), 'open Home page alerts at eight hours');
  assert.ok(T.text().includes('Pepper asks again every two hours'), 'SimpleFIN alert uses SimpleFIN wording');
  const mcpAlerts = (await P.tool('alerts')).alerts;
  assert.deepStrictEqual(mcpAlerts.filter(a => /^(bank-unread-|stale-|connection-)/.test(a.id)).map(a => a.id), ['bank-unread-simplefin']);
  assert.deepStrictEqual((await freshness(P)).connectionsNeedingAttention, ['Coastal Savings', 'Harbor Credit Union']);
  await T.go(ACCOUNTS);
  assert.ok(T.text().includes('A bank needs you'), 'red on Accounts at eight hours');

  const acctsDoc = JSON.parse((await P.store.getDoc('profile/accounts')).text);
  for (const a of acctsDoc.accounts) if (!a.addedOn) a.active = false;
  await P.store.putDoc('profile/accounts', JSON.stringify(acctsDoc, null, 2) + '\n', {});
  for (const h of [26, 50, 74]) await P.pull(good + h * HOUR, 'answers', sf);
  P.at(good + 74 * HOUR + 15 * MINUTE);
  const after3Days = (await P.tool('alerts')).alerts.filter(a => /^(bank-unread-|stale-|connection-)/.test(a.id)).map(a => a.id);
  assert.deepStrictEqual(after3Days, ['bank-unread-simplefin'], 'no duplicate stale alert after two days');

  const U = await openPage(P, Object.assign({ pressable: true }, OPENED));
  t.mock.method(globalThis, 'setTimeout', (f, ms, ...a) => realTimeout(f, Math.min(ms || 0, 5), ...a));
  await U.go(`${ACCOUNTS}/connections`);
  const sheet = U.R.dom.getSel('#hub-insp-body');
  await P.during('answers', async () => {
    sheet.querySelectorAll('[data-cn-refresh]').find(b => b.dataset.cnRefresh === 'simplefin').emit('click');
    for (let i = 0; i < 20 && (i < 3 || sheet.innerHTML.includes('Working…')); i++) { await U.R.settle(); await new Promise(ok => realTimeout(ok, 5)); }
  }, sf);
  assert.ok(sheet.innerHTML.includes('SimpleFIN answered with a problem'));

  reply = ms => sfJson(200, { errlist: [], connections: [SF_COASTAL, SF_HARBOR], accounts: [sfAcct('S1', SF_COASTAL, 'Rainy Day Savings', 1720, ms), sfAcct('S2', SF_HARBOR, 'Holiday Savings', 310, ms)] });
  await P.pull(good + 77 * HOUR, 'answers', sf);
  P.at(good + 77 * HOUR + MINUTE); U.R.setNow(good + 77 * HOUR + MINUTE); await U.ctx().reload(); await U.R.settle();
  assert.ok(!sheet.innerHTML.includes('SimpleFIN answered with a problem'), 'old error message clears once read');
  assert.deepStrictEqual([await ids(P), (await freshness(P)).banksNotRead, (await freshness(P)).connectionsNeedingAttention], [[], undefined, []]);
});

test('when only one SimpleFIN bank fails, only that bank is named, and con.auth does not duplicate its sign-in alert', async t => {
  const P = await pepper(t), good = NOW - 10 * HOUR;
  let reply = ms => sfJson(200, { errlist: [], connections: [SF_COASTAL, SF_HARBOR], accounts: [sfAcct('S1', SF_COASTAL, 'Rainy Day Savings', 1713.4, ms), sfAcct('S2', SF_HARBOR, 'Holiday Savings', 306.2, ms)] });
  const sf = sfServer(ms => reply(ms));
  P.at(good);
  await SF.connect(P.store, KEYS.secret, SETUP_TOKEN, { now: new Date(good), fetchImpl: sf, timeZone: TZ });
  await P.pull(good, 'answers', sf);

  reply = ms => sfJson(200, { errlist: [{ code: 'act.failed', msg: 'Could not read it', account_id: 'S1' }], connections: [SF_COASTAL, SF_HARBOR], accounts: [sfAcct('S2', SF_HARBOR, 'Holiday Savings', 306.2, ms)] });
  await P.pull(good + 8 * HOUR, 'answers', sf);
  P.at(good + 8 * HOUR + 5 * MINUTE);
  const F = await freshness(P), A = await aboutBanks(P);
  assert.deepStrictEqual([F.connectionsNeedingAttention, F.banksNotRead], [['Coastal Savings'], [{ bank: 'Coastal Savings', figuresFrom: iso(good), reason: 'act.failed' }]]);
  assert.deepStrictEqual(A.map(a => [a.id, a.title]), [['bank-unread-simplefin', `Coastal Savings’s figures are from ${clock(good, TZ)} EST`]]);

  reply = ms => sfJson(200, { errlist: [{ code: 'con.auth', msg: 'Sign in again', conn_id: 'C1' }], connections: [SF_COASTAL, SF_HARBOR], accounts: [sfAcct('S2', SF_HARBOR, 'Holiday Savings', 306.2, ms)] });
  await P.pull(good + 10 * HOUR, 'answers', sf);
  P.at(good + 10 * HOUR + 5 * MINUTE);
  assert.deepStrictEqual(await ids(P), ['connection-Coastal Savings'], 'no duplicate bank-unread beside sign-in alert');
});

test('SimpleFIN failing from its first read says not read yet, and an older failing read with no readAt never invents a time', async t => {
  const P = await pepper(t), start = NOW - 10 * HOUR;
  const sf = sfServer(() => sfJson(500, {}));
  P.at(start);
  await SF.connect(P.store, KEYS.secret, SETUP_TOKEN, { now: new Date(start), fetchImpl: sf, timeZone: TZ });
  await P.pull(start, 'answers', sf);
  P.at(start + 8 * HOUR + MINUTE);
  const T = await openPage(P, OPENED);
  assert.ok(T.text().includes('Pepper hasn’t read all of SimpleFIN yet') && T.text().includes('can be missing'));
  assert.deepStrictEqual((await freshness(P)).banksNotRead, [{ bank: 'SimpleFIN', figuresFrom: null, reason: 'gen.http' }]);

  const Q = await pepper(t);
  let reply = ms => sfJson(200, { errlist: [], connections: [SF_COASTAL], accounts: [sfAcct('S1', SF_COASTAL, 'Rainy Day Savings', 1713.4, ms)] });
  const qsf = sfServer(ms => reply(ms));
  Q.at(start);
  await SF.connect(Q.store, KEYS.secret, SETUP_TOKEN, { now: new Date(start), fetchImpl: qsf, timeZone: TZ });
  await Q.pull(start, 'answers', qsf);
  const legacy = JSON.parse(await Q.store.getBlob('simplefin/read'));
  delete legacy.accounts.S1.readAt;
  legacy.last = { at: iso(start + 2 * HOUR), ok: false, status: 500, errors: [{ code: 'gen.http', msg: 'SimpleFIN answered 500.' }] };
  await Q.store.putBlob('simplefin/read', JSON.stringify(legacy));
  reply = () => sfJson(500, {});
  await Q.pull(start + 4 * HOUR, 'answers', qsf);
  Q.at(start + 9 * HOUR);
  const U = await openPage(Q, OPENED);
  await U.go(ACCOUNTS);
  assert.strictEqual(lineOf(U, 'Coastal Savings'), 'Pepper can’t say when it last read it (gen.http) · through SimpleFIN');
  assert.deepStrictEqual((await freshness(Q)).banksNotRead, [{ bank: 'Coastal Savings', figuresFrom: null, reason: 'gen.http' }]);
});

test('SimpleFIN first-read HTTP 200 errors (gen.api, old errors, con.auth) set unread without a false no-accounts note and alert after eight hours', async t => {
  const cases = [
    ['gen.api', { errlist: [{ code: 'gen.api', msg: 'Upstream down' }], connections: [], accounts: [] }, 'SimpleFIN', 'gen.api', 'partial'],
    ['old errors', { errors: ['Upstream down'], accounts: [] }, 'SimpleFIN', 'gen.api', 'partial'],
    ['con.auth', { errlist: [{ code: 'con.auth', msg: 'Sign in again', conn_id: 'C1' }], connections: [SF_COASTAL], accounts: [] }, 'Coastal Savings', 'con.auth', 'login'],
  ];
  for (const [label, body, bank, code, state] of cases) {
    const P = await pepper(t), start = NOW - 10 * HOUR;
    const sf = sfServer(() => sfJson(200, body));
    P.at(start);
    await SF.connect(P.store, KEYS.secret, SETUP_TOKEN, { now: new Date(start), fetchImpl: sf, timeZone: TZ });
    const r = await P.pull(start, 'answers', sf);
    assert.ok(!r.summary.notes.some(n => /had no accounts/.test(n)), `${label}: no false no-accounts note`);
    const conn = JSON.parse((await P.store.getDoc('imports/connections')).text).connections.find(c => c.id === 'simplefin');
    assert.strictEqual(conn.state, state, label);
    await P.pull(start + 7 * HOUR + 50 * MINUTE, 'answers', sf);
    P.at(start + 8 * HOUR + MINUTE);
    const F = await freshness(P);
    assert.deepStrictEqual(F.banksNotRead, [{ bank, figuresFrom: null, reason: code }], label);
    assert.deepStrictEqual(F.connectionsNeedingAttention, [bank], label);
    assert.deepStrictEqual(await ids(P), ['bank-unread-simplefin'], label);
  }
});

test('SimpleFIN first-read errors for a new bank still alert beside a healthy SimpleFIN bank or a Plaid-covered bank, and wait eight hours from the failure', async t => {
  const P = await pepper(t), start = NOW - 50 * HOUR;
  let reply = ms => sfJson(200, { errlist: [], connections: [SF_HARBOR], accounts: [sfAcct('S2', SF_HARBOR, 'Holiday Savings', 306.2, ms)] });
  const sf = sfServer(ms => reply(ms));
  P.at(start);
  await SF.connect(P.store, KEYS.secret, SETUP_TOKEN, { now: new Date(start), fetchImpl: sf, timeZone: TZ });
  await P.pull(start, 'answers', sf);

  const failAt = start + 40 * HOUR;
  reply = ms => sfJson(200, { errlist: [{ code: 'con.failed', msg: 'Bank unavailable', conn_id: 'C1' }], connections: [SF_HARBOR, SF_COASTAL], accounts: [sfAcct('S2', SF_HARBOR, 'Holiday Savings', 306.2, ms)] });
  await P.pull(failAt, 'answers', sf);
  P.at(failAt + 5 * MINUTE);
  assert.deepStrictEqual([await ids(P), (await freshness(P)).banksNotRead], [[], [{ bank: 'Coastal Savings', figuresFrom: null, reason: 'con.failed' }]], 'not old at minute 5 despite 40h-old connection');
  await P.pull(failAt + 7 * HOUR + 50 * MINUTE, 'answers', sf);
  P.at(failAt + 8 * HOUR + MINUTE);
  assert.deepStrictEqual([await ids(P), (await freshness(P)).connectionsNeedingAttention], [['bank-unread-simplefin'], ['Coastal Savings']]);

  const Q = await pepper(t), qStart = NOW - 50 * HOUR;
  const PLAID_DUP = { conn_id: 'C0', name: 'First Bank', org_url: 'https://firstbank.example' };
  let qReply = ms => sfJson(200, { errlist: [], connections: [PLAID_DUP], accounts: [sfAcct('S0', PLAID_DUP, 'Everyday Checking', 3200, ms)] });
  const qsf = sfServer(ms => qReply(ms));
  Q.at(qStart);
  await SF.connect(Q.store, KEYS.secret, SETUP_TOKEN, { now: new Date(qStart), fetchImpl: qsf, timeZone: TZ });
  await Q.pull(qStart, 'answers', qsf);
  const qFail = qStart + 40 * HOUR;
  qReply = ms => sfJson(200, { errlist: [{ code: 'act.failed', msg: 'Could not read', account_id: 'S1', conn_id: 'C1' }], connections: [PLAID_DUP, SF_COASTAL], accounts: [sfAcct('S0', PLAID_DUP, 'Everyday Checking', 3200, ms), sfAcct('S1', SF_COASTAL, 'Rainy Day Savings', 1713.4, qFail - 72 * HOUR)] });
  await Q.pull(qFail, 'answers', qsf);
  Q.at(qFail + 5 * MINUTE);
  assert.deepStrictEqual([await ids(Q), (await freshness(Q)).connectionsNeedingAttention], [[], []], '3-day-old balance-date does not alert at minute 5');
  await Q.pull(qFail + 7 * HOUR + 50 * MINUTE, 'answers', qsf);
  Q.at(qFail + 8 * HOUR + MINUTE);
  assert.deepStrictEqual([await ids(Q), (await freshness(Q)).connectionsNeedingAttention], [['bank-unread-simplefin'], ['Coastal Savings']]);

  const R = await pepper(t), rStart = NOW - 50 * HOUR;
  let rReply = () => sfJson(200, { errlist: [], connections: [], accounts: [] });
  const rsf = sfServer(() => rReply());
  R.at(rStart);
  await SF.connect(R.store, KEYS.secret, SETUP_TOKEN, { now: new Date(rStart), fetchImpl: rsf, timeZone: TZ });
  await R.pull(rStart, 'answers', rsf);
  const rFail = rStart + 40 * HOUR;
  rReply = () => sfJson(500, {});
  await R.pull(rFail, 'answers', rsf);
  R.at(rFail + 5 * MINUTE);
  assert.deepStrictEqual(await ids(R), [], 'first 500 on an older empty SimpleFIN connection does not alert at minute 5');
  await R.pull(rFail + 7 * HOUR + 50 * MINUTE, 'answers', rsf);
  R.at(rFail + 8 * HOUR + MINUTE);
  assert.deepStrictEqual(await ids(R), ['bank-unread-simplefin']);
});

test('SimpleFIN clears errSince across disconnect/reconnect and keeps the original clock when a never-read account switches error kind', async t => {
  const P = await pepper(t), start = NOW - 60 * HOUR;
  let reply = () => sfJson(500, {});
  const sf = sfServer(() => reply());
  P.at(start);
  await SF.connect(P.store, KEYS.secret, SETUP_TOKEN, { now: new Date(start), fetchImpl: sf, timeZone: TZ });
  await P.pull(start, 'answers', sf);
  await SF.disconnect(P.store);
  const back = start + 48 * HOUR;
  P.at(back);
  await SF.connect(P.store, KEYS.secret, SETUP_TOKEN, { now: new Date(back), fetchImpl: sf, timeZone: TZ });
  await P.pull(back, 'answers', sf);
  P.at(back + 5 * MINUTE);
  assert.deepStrictEqual(await ids(P), [], 'stale errSince from before disconnect does not alert at minute 5');
  await P.pull(back + 7 * HOUR + 50 * MINUTE, 'answers', sf);
  P.at(back + 8 * HOUR + MINUTE);
  assert.deepStrictEqual(await ids(P), ['bank-unread-simplefin']);

  const Q = await pepper(t), qStart = NOW - 12 * HOUR;
  let qReply = ms => sfJson(200, { errlist: [{ code: 'act.failed', msg: 'Could not read', account_id: 'S1', conn_id: 'C1' }], connections: [SF_COASTAL], accounts: [sfAcct('S1', SF_COASTAL, 'Rainy Day Savings', 1713.4, ms)] });
  const qsf = sfServer(ms => qReply(ms));
  Q.at(qStart);
  await SF.connect(Q.store, KEYS.secret, SETUP_TOKEN, { now: new Date(qStart), fetchImpl: qsf, timeZone: TZ });
  await Q.pull(qStart, 'answers', qsf);
  qReply = () => sfJson(500, {});
  await Q.pull(qStart + 6 * HOUR, 'answers', qsf);
  await Q.pull(qStart + 7 * HOUR + 50 * MINUTE, 'answers', qsf);
  Q.at(qStart + 8 * HOUR + 5 * MINUTE);
  assert.deepStrictEqual(await ids(Q), ['bank-unread-simplefin'], 'switching from act.failed to HTTP 500 does not reset the 8-hour clock');
});
