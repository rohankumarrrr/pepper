const test = require('node:test');
const assert = require('node:assert');
const { d1 } = require('./helpers/d1-sqlite.js');
const { FakePlaid, household } = require('./helpers/fake-plaid.js');
const { NOW, HOUR, OPENED, SETUP_TOKEN, pepper, openPage } = require('./helpers/live-pulls.js');
const { D1Store } = require('../api/stores/d1.js');
const API = require('../api/handlers.js');
const BR = require('../api/brain.js');
const CN = require('../api/connections.js');
const MCP = require('../api/mcp.js');
const SF = require('../api/simplefin.js');
const SYNC = require('../importers/plaid/sync-core.js');

const TODAY = '2026-06-15', START = Date.parse(`${TODAY}T16:00:00Z`), DAY = 24, PLAID = { clientId: 'cid', secret: 'shh', base: 'https://sandbox.plaid.com' };
const MATCHED = 'local/matched', OPENINGS = 'local/openings', ACCESS = 'simplefin/access', STATE = 'plaid/store/state';
const DAMAGE = { 'cut off': text => text.slice(0, Math.ceil(text.length / 2)), empty: () => '', 'null': () => 'null', 'a list': () => '[]' };
const LAMP = { id: 'lamp', account: 'crd', date: '2026-06-17', amount: 120, name: 'BRIGHT LAMPS 77', merchant: 'Bright Lamps', pfc: ['GENERAL_MERCHANDISE', 'OTHER_GENERAL_MERCHANDISE'] };
const HOLD = { id: 'hold', account: 'crd', date: TODAY, amount: 60, name: 'HOTEL HOLD', merchant: 'Hotel Hold', pending: true, pfc: ['TRAVEL', 'LODGING'] };
const period = (id, start, end) => ({ id, label: id, start, end, cashGoal: 500, incoming: [], reserves: [], weights: { groceries: 300, restaurants: 200 } });

async function person() {
  const home = household(TODAY), web = new FakePlaid(home), store = new D1Store(d1()), at = { ms: START }, gone = [];
  await store.migrate();
  const answer = web.answer.bind(web);
  web.answer = (path, b) => Object.assign(answer(path, b), path === '/transactions/sync' && web.items.get(b.access_token).bank === 'card' ? { removed: gone.splice(0).map(id => ({ transaction_id: id })) } : {});
  home.card.accounts[0].available -= HOLD.amount;
  home.card.transactions.push(Object.assign({}, HOLD));
  for (const [bank, name] of [['bank', 'First Bank'], ['card', 'Summit']]) await CN.linked({ store, call: SYNC.plaidClient({ fetchImpl: web.fetchImpl, ...PLAID }), plaid: PLAID, st: {}, now: new Date(START) }, { publicToken: web.publicToken(bank), institution: { institution_id: `ins_${bank}`, name } });
  const doc = async k => JSON.parse((await store.getDoc(k)).text), today = () => new Date(at.ms).toISOString().slice(0, 10);
  const put = async (key, body) => { const r = await API.data(store, { method: 'PUT', key, body: JSON.stringify(body), ifMatch: body.savedAt || null }); assert.ok(r.status < 400, `${key}: ${JSON.stringify(r)}`); };
  const p = {
    home, web, store, put, doc, gone, part: async () => (await doc('expenses/desk')).plan.items[0], periods: async () => (await doc('budgets/periods')).plan.periods,
    pull: async (hours, o) => { at.ms = START + hours * 36e5; return (await BR.pull(Object.assign({ store, plaid: PLAID, timeZone: 'America/New_York', now: new Date(at.ms), fetchImpl: web.fetchImpl, source: 'timer' }, o))).summary; },
    alerts: async () => (await MCP.stateOf(await store.getDocs(), Object.fromEntries(await Promise.all(['daily', 'actuals', 'balances', 'netWorth', 'transactions'].map(async n => [n, await store.series(n)]))), today())).alerts().filter(a => /^unread-record/.test(a.id)),
  };
  await p.pull(0);
  await put('budgets/periods', { plan: { periods: [period('mid', '2026-06-16', '2026-06-18'), period('late', '2026-06-19', '2026-06-30')] } });
  await put('expenses/desk', { plan: { name: 'Desk', kind: 'project', start: '2026-06-01', end: '2026-06-30', items: [{ id: 'lamp', name: 'Lamp', options: [{ id: 'a', store: 'Bright Lamps', price: 120, addedAt: '2026-06-01' }], pick: 'a' }] } });
  await p.pull(DAY);
  return p;
}
const flagged = async (p, id) => { const { P } = await BR.picture(p.store, '2026-06-19'); return P.analyzePeriod(P.periods().find(x => x.id === (id || 'late'))).flags.filter(f => f.kind === 'projected').map(f => f.text); };
const lastPlan = p => { const { at, basis } = p.plans[p.plans.length - 1]; return { at, pot: basis.pot }; };
const openingOf = p => p.opening && Object.assign({}, p.opening, { corrections: (p.opening.corrections || []).length });

test('when the record of which charges paid for your plans can’t be read, a pull leaves it alone, says so, and matches again once it can', async () => {
  const start = async () => {
    const p = await person();
    p.home.card.transactions.push(Object.assign({}, LAMP));
    p.home.card.accounts[0].balance += LAMP.amount;
    await p.pull(2 * DAY);
    assert.strictEqual((await p.part()).paid.tx, 'plaid:item-2:lamp');
    const desk = await p.doc('expenses/desk');
    delete desk.plan.items[0].paid;
    await p.put('expenses/desk', desk);
    await p.pull(2 * DAY + 1);
    assert.deepStrictEqual(JSON.parse(await p.store.getBlob(MATCHED)), { 'desk/lamp': { rejected: ['plaid:item-2:lamp'] } }, 'you said that charge isn’t the lamp');
    return p;
  };
  const never = await start();
  await never.pull(3 * DAY); await never.pull(3 * DAY + 2);
  for (const [how, damage] of Object.entries(DAMAGE)) {
    const p = await start(), whole = await p.store.getBlob(MATCHED), broken = damage(whole);
    await p.store.putBlob(MATCHED, broken);
    const said = await p.pull(3 * DAY);
    assert.strictEqual(await p.store.getBlob(MATCHED), broken, `${how}: the record is as it was`);
    assert.strictEqual((await p.part()).paid, undefined, `${how}: a charge you refused isn’t matched again`);
    assert.ok(said.notes.some(n => n.startsWith('Pepper can\'t read its record of which charges paid for your plans')), how);
    assert.deepStrictEqual((await p.alerts()).map(a => a.id), ['unread-record-matches'], how);
    assert.deepStrictEqual([said.replan, lastPlan((await p.periods())[0]).at], [undefined, '2026-06-17'], `${how}: no re-plan counts the lamp as both bought and still to buy`);
    assert.strictEqual(said.plaid.errors.length, 0, `${how}: the banks are read as usual`);
    await p.store.putBlob(MATCHED, whole);
    await p.pull(3 * DAY + 2);
    assert.deepStrictEqual([await p.store.getBlob(MATCHED), await p.part(), lastPlan((await p.periods())[0]), await p.alerts()], [await never.store.getBlob(MATCHED), await never.part(), lastPlan((await never.periods())[0]), []], `${how}: as if it had always been readable`);
  }
});

test('a part paid by a pending charge is no longer paid once the bank drops that charge, even when the record couldn’t be read as it did', async () => {
  const p = await person();
  p.home.card.transactions.push(Object.assign({}, LAMP, { pending: true }), Object.assign({}, LAMP, { id: 'later', date: '2026-06-18', amount: 9, name: 'GREEN GROCER 0041', merchant: 'Green Grocer' }));
  await p.pull(2 * DAY);
  assert.strictEqual((await p.part()).paid.tx, 'plaid:item-2:lamp');
  const whole = await p.store.getBlob(MATCHED), broken = '{"desk';
  await p.store.putBlob(MATCHED, broken);
  p.gone.push('item-2:lamp');
  await p.pull(3 * DAY); await p.pull(4 * DAY);
  if (await p.store.getBlob(MATCHED) === broken) await p.store.putBlob(MATCHED, whole);
  await p.pull(4 * DAY + 2);
  assert.strictEqual((await p.part()).paid, undefined);
});

async function takenBefore() {
  const p = await person(), budget = await p.doc('budgets/periods'), [mid] = budget.plan.periods, [account] = Object.keys(mid.opening.pendingByAccount);
  assert.strictEqual(await p.store.getBlob(OPENINGS), null, 'an opening worked out at each pull needs no such record');
  delete mid.opening.settlesOn;
  await p.put('budgets/periods', budget);
  await p.store.putBlob(OPENINGS, JSON.stringify({ mid: { pending: [{ id: 'plaid:item-2:hold', amount: HOLD.amount, account }] } }));
  return p;
}
test('when the record of what was pending as a period began can’t be read, a pull leaves it alone, says so, and sets the opening cash right once it can', async () => {
  const later = async p => { p.gone.push('item-2:hold'); p.home.card.accounts[0].available += HOLD.amount; };
  const never = await takenBefore();
  await later(never);
  await never.pull(3 * DAY); await never.pull(4 * DAY); await never.pull(4 * DAY + 2);
  assert.deepStrictEqual((await never.periods()).map(x => openingOf(x).corrections), [1, 0], 'the hold the bank dropped was put back into the first opening');
  for (const [how, damage] of Object.entries(DAMAGE)) {
    const p = await takenBefore(), whole = await p.store.getBlob(OPENINGS), broken = damage(whole), before = await p.periods();
    await later(p);
    await p.store.putBlob(OPENINGS, broken);
    await p.pull(3 * DAY);
    const said = await p.pull(4 * DAY);
    assert.strictEqual(await p.store.getBlob(OPENINGS), broken, `${how}: the record is as it was`);
    assert.deepStrictEqual(await p.periods(), before, `${how}: no opening and no re-plan`);
    assert.ok(said.notes.some(n => n.startsWith('Pepper can\'t read its record of what was pending')), how);
    assert.deepStrictEqual((await p.alerts()).map(a => a.id), ['unread-record-openings'], how);
    const why = await flagged(p);
    assert.ok(why.length === 1 && /can’t read its record of what was pending/.test(why[0]) && !/Start with today/.test(why[0]), `${how}: ${why}`);
    await p.store.putBlob(OPENINGS, whole);
    await p.pull(4 * DAY + 2);
    assert.deepStrictEqual(await flagged(p), [], how);
    const [a, b] = [await p.periods(), await never.periods()];
    assert.deepStrictEqual([a.map(openingOf), lastPlan(a[1]), JSON.parse(await p.store.getBlob(OPENINGS)), await p.alerts()], [b.map(openingOf), lastPlan(b[1]), JSON.parse(await never.store.getBlob(OPENINGS)), []], `${how}: as if it had always been readable`);
  }
});

test('a period from before your balances begin still says to set its opening cash by hand while that record can’t be read', async () => {
  const p = await person(), budget = await p.doc('budgets/periods');
  budget.plan.periods.unshift(period('early', '2026-06-10', '2026-06-15'));
  await p.put('budgets/periods', budget);
  await p.store.putBlob(OPENINGS, '{"mid');
  await p.pull(4 * DAY);
  assert.match((await flagged(p, 'early')).join(' '), /the balance history doesn’t cover .*Start with today’s balances/);
  assert.match((await flagged(p)).join(' '), /can’t read its record of what was pending/);
});

test('stored charges with no accounts and balances beside them stop a pull, as ones that can’t be read do, and a new database starts', async () => {
  const p = await person(), whole = await p.store.getBlob(STATE);
  await p.store.deleteBlob(STATE);
  const everything = async () => JSON.stringify([await p.store.getBlobs(''), await p.store.getDocs()]), before = await everything(), asked = p.web.asked.length;
  const refused = e => e.code === 'unreadable' && /your accounts and balances/.test(e.message);
  for (const source of ['timer', 'manual', 'relabel']) await assert.rejects(p.pull(2 * DAY, { source }), refused, source);
  await assert.rejects(BR.disconnect({ store: p.store, plaid: PLAID, timeZone: 'America/New_York', now: new Date(START), fetchImpl: p.web.fetchImpl }, 'item-1'), refused);
  assert.strictEqual(p.web.asked.length, asked, 'no bank is asked');
  assert.strictEqual(await everything(), before, 'nothing stored changes');
  await p.store.putBlob(STATE, whole);
  await p.pull(2 * DAY);
  const empty = new D1Store(d1());
  await empty.migrate();
  assert.deepStrictEqual((await BR.loadPlaid(empty)).st, SYNC.emptyStore());
});

const savings = ms => ({ errlist: [], connections: [{ conn_id: 'C1', name: 'Coastal Savings', org_url: 'https://coastal.example' }], accounts: [{ id: 'S1', conn_id: 'C1', name: 'Rainy Day Savings', balance: '1713.40', 'balance-date': Math.floor(ms / 1000) - 3600, transactions: [] }] });
test('when SimpleFIN’s access can’t be opened, Pepper says so everywhere and keeps what SimpleFIN sent, and connecting again goes on from there', async t => {
  const asked = [], sf = async url => { asked.push(url); return /\/claim\//.test(url) ? { ok: true, status: 200, text: async () => 'https://user:pass@beta-bridge.simplefin.org/simplefin' } : { ok: true, status: 200, json: async () => savings(Date.now()) }; };
  const OTHER_SECRET = await CN.seal('another secret', { url: 'https://user:pass@beta-bridge.simplefin.org/simplefin', conn: 'x', at: '2026-01-01' });
  let neverBroke = null;
  for (const [how, damage] of Object.entries(Object.assign({ 'never broken': text => text }, DAMAGE, { 'sealed with another secret': () => OTHER_SECRET }))) {
    const P = await pepper(t), sent = async () => JSON.parse(await P.store.getBlob('simplefin/read')), worth = async () => (await P.store.series('netWorth')).slice(-1)[0].net_worth;
    const conn = async () => (JSON.parse((await P.store.getDoc('imports/connections')).text).connections || []).find(c => c.id === 'simplefin');
    P.at(NOW - 50 * HOUR);
    await SF.connect(P.store, 'shh', SETUP_TOKEN, { now: new Date(), fetchImpl: sf, timeZone: 'America/New_York' });
    await P.pull(NOW - 50 * HOUR, 'answers', sf);
    const had = await sent(), broken = damage(await P.store.getBlob(ACCESS)), asks = asked.length;
    await P.store.putBlob(ACCESS, broken);
    for (const source of ['timer', 'relabel']) {
      P.at(NOW - 10 * 60e3);
      const r = await P.during('answers', () => (source === 'timer' ? P.brain.pull('timer') : P.brain.relabel()), sf);
      assert.ok(r.ok, `${how}: ${r.message}`);
      if (how === 'never broken') continue;
      const c = await conn();
      assert.deepStrictEqual([c.state, c.institution, c.checkedAt, /can't open the SimpleFIN access it saved/.test(c.problems.join(' '))], ['login', 'Coastal Savings', had.last.at, true], `${how}, ${source}`);
    }
    if (how === 'never broken') { neverBroke = await worth(); continue; }
    assert.deepStrictEqual([asked.length, await P.store.getBlob(ACCESS), await sent(), await worth()], [asks, broken, had, neverBroke], `${how}: SimpleFIN isn’t asked, and nothing it sent is lost`);
    P.at(NOW);
    assert.deepStrictEqual((await P.tool('alerts')).alerts.filter(a => /Coastal|SimpleFIN/.test(a.title + a.detail)).map(a => a.id), ['connection-Coastal Savings'], how);
    assert.deepStrictEqual((await P.tool('overview')).freshness.connectionsNeedingAttention, ['Coastal Savings'], how);
    const T = await openPage(P, OPENED);
    await T.go('#networth/accounts');
    assert.match(T.text(), /Coastal Savings Needs you to sign in again\. Pepper last read it .+ · through SimpleFIN/, how);
    assert.match(await P.during('answers', () => T.R.ctx.ConnectionsCard.refresh('simplefin', 'Coastal Savings'), sf), /^Pepper can't open the SimpleFIN access it saved, so it stopped asking\./, how);
    const again = await P.during('answers', () => P.brain.simplefin({ token: SETUP_TOKEN }), sf);
    assert.strictEqual(again.message, 'SimpleFIN is connected. Pepper reads Coastal Savings through it now.', how);
    assert.deepStrictEqual([(await conn()).state, Object.keys((await sent()).accounts.S1.days).length], ['ok', 2], `${how}: the days SimpleFIN sent before are still there`);
  }
});
