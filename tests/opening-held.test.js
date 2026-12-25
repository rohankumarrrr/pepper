const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { d1 } = require('./helpers/d1-sqlite.js');
const { FakePlaid, household } = require('./helpers/fake-plaid.js');
const { run } = require('./helpers/hub.js');
const { D1Store } = require('../api/stores/d1.js');
const API = require('../api/handlers.js');
const BR = require('../api/brain.js');
const CN = require('../api/connections.js');
const MCP = require('../api/mcp.js');
const SYNC = require('../importers/plaid/sync-core.js');

const PLAID = { clientId: 'cid', secret: 'shh', base: 'https://sandbox.plaid.com' }, STATE = 'plaid/store/state';
const EVENING = '2026-06-30', LAST_PULL = `${EVENING}T20:30`, FIRST_PULL = '2026-07-01T09:00', GROCERIES_AT = '2026-07-02T12:00', LATER = '2026-07-06T09:00';
const clock = local => Date.parse(`${local}:00-04:00`), round2 = v => Math.round(v * 100) / 100;
const OWED = 410.55, LIMIT = 6000, COAT = 60, WITH_TIP = 69, FOR_LESS = 45, GROCERIES = 20, WITHOUT_THE_COAT = round2(3200 + 8400 - OWED);
const period = (id, start, end) => ({ id, label: id, start, end, incoming: [], reserves: [], weights: { groceries: 300, restaurants: 200 } });

function atTheBank(coat, ms) {
  const by = local => !!local && ms >= clock(local), cost = coat.postsAs || COAT;
  if (!by(coat.shownAt) || by(coat.dropsAt)) return { waiting: 0, owed: 0, row: null };
  const held = coat.held || by(coat.heldFrom);
  return by(coat.postsAt) ? { waiting: 0, owed: cost, row: { id: 'coat-posted', amount: cost, pending: false } }
    : { waiting: held ? 0 : COAT, owed: held ? COAT : 0, row: { id: 'coat', amount: COAT, pending: true } };
}
function failing(db, fail) {
  const write = sql => { if (fail.at && /^\s*(insert|update|delete)/i.test(sql) && ++fail.seen === fail.at) throw new Error('D1_ERROR: the database stopped answering'); };
  const watched = st => Object.assign({}, st, { bind: (...a) => watched(st.bind(...a)), run: async () => { write(st.sql); return st.run(); } });
  return Object.assign({}, db, { prepare: sql => watched(db.prepare(sql)), batch: async list => { write(list[0].sql); return db.batch(list); } });
}

async function buyer(coat, o = {}) {
  const home = household(EVENING), web = new FakePlaid(home), fail = { at: 0, seen: 0 }, store = new D1Store(failing(d1(), fail)), card = home.card.accounts[0], at = { ms: 0 }, refuse = { step: null };
  await store.migrate();
  const answer = web.answer.bind(web);
  web.answer = (route, b) => {
    const it = web.items.get(b.access_token);
    if (it && it.bank === 'card' && refuse.step === route) throw Object.assign(new Error('try later'), { plaid: 'INTERNAL_SERVER_ERROR' });
    if (route !== '/transactions/sync' || it.bank !== 'card') return answer(route, b);
    const [cursor, had = '', fed = ''] = String(b.cursor || 'c0').split('/'), r = answer(route, Object.assign({}, b, { cursor })), now = atTheBank(coat, at.ms).row, groceries = at.ms >= clock(GROCERIES_AT) ? 'fed' : '';
    if (had !== (now ? now.id : '')) {
      if (had) r.removed.push({ transaction_id: web.id(it, had) });
      if (now) r.added.push(Object.assign(web.row(it, { id: now.id, account: 'crd', date: EVENING, amount: now.amount, name: 'WINTER COATS 12', merchant: 'Winter Coats', pending: now.pending, pfc: ['GENERAL_MERCHANDISE', 'CLOTHING_AND_ACCESSORIES'] }), had ? { pending_transaction_id: web.id(it, had) } : {}));
    }
    if (groceries && !fed) r.added.push(web.row(it, { id: 'groceries', account: 'crd', date: '2026-07-02', amount: GROCERIES, name: 'GREEN GROCER 0041', merchant: 'Green Grocer', pfc: ['FOOD_AND_DRINK', 'GROCERIES'] }));
    return Object.assign(r, { next_cursor: [r.next_cursor, now ? now.id : '', groceries].join('/') });
  };
  for (const [bank, name] of [['bank', 'First Bank'], ['card', 'Summit']]) await CN.linked({ store, call: SYNC.plaidClient({ fetchImpl: web.fetchImpl, ...PLAID }), plaid: PLAID, st: {}, now: new Date(clock(`${EVENING}T09:00`)) }, { publicToken: web.publicToken(bank), institution: { institution_id: `ins_${bank}`, name } });
  const doc = async key => JSON.parse((await store.getDoc(key)).text), pictured = async () => (await BR.picture(store, LATER.slice(0, 10))).P;
  const p = {
    store, refuse, fail,
    pull: async local => {
      at.ms = clock(local);
      const c = atTheBank(coat, at.ms), owed = OWED + c.owed + (at.ms >= clock(GROCERIES_AT) ? GROCERIES : 0);
      Object.assign(card, { balance: round2(owed), limit: o.noLimit ? null : LIMIT, available: round2(LIMIT - owed - c.waiting - (o.notInTheFeed || 0)) });
      return BR.pull({ store, plaid: PLAID, timeZone: 'America/New_York', now: new Date(at.ms), fetchImpl: web.fetchImpl, source: 'timer' });
    },
    budget: async () => { const P = await pictured(); return P.analyzePeriod(P.periods().find(x => x.id === 'july')); },
    told: async () => MCP.TOOLS.find(t => t.name === 'budget').view(await pictured(), { period: 'july' }).opening,
    edit: async change => {
      const d = await doc('budgets/periods');
      change(d);
      const r = await API.data(store, { method: 'PUT', key: 'budgets/periods', body: JSON.stringify(d), ifMatch: d.savedAt || null });
      assert.ok(r.status < 400, JSON.stringify(r));
    },
    opening: async () => (await doc('budgets/periods')).plan.periods.find(x => x.id === 'july').opening,
  };
  await p.pull(`${EVENING}T09:30`);
  await p.edit(d => { d.plan.periods = [period('june', '2026-06-16', EVENING), period('july', o.start || '2026-07-01', '2026-07-31')]; });
  return p;
}
const HELD = { shownAt: `${EVENING}T18:00`, held: true }, NOT_HELD = { shownAt: `${EVENING}T18:00`, held: false };

const SEEN = {
  'held by the card’s balance that evening': HELD,
  'pending that evening and not in the balance': NOT_HELD,
  'pending that evening, and in the balance only since': { shownAt: `${EVENING}T18:00`, heldFrom: '2026-07-01T03:00' },
  'posted at 7 pm that evening': { shownAt: `${EVENING}T19:00`, postsAt: `${EVENING}T19:00`, posted: true },
  'made after the evening’s last pull': { shownAt: `${EVENING}T23:00`, held: false },
  'made after the evening’s last pull, and held by the balance since': { shownAt: `${EVENING}T23:00`, held: true },
};
const BEFORE = '2026-07-01T05:00', AFTER = '2026-07-05T05:00';
const NEXT = {
  'is still pending': { costs: COAT },
  'posts before the opening is taken': { postsAt: BEFORE, costs: COAT },
  'posts with a tip before the opening is taken': { postsAt: BEFORE, postsAs: WITH_TIP, costs: WITH_TIP },
  'posts for less before the opening is taken': { postsAt: BEFORE, postsAs: FOR_LESS, costs: FOR_LESS },
  'is dropped before the opening is taken': { dropsAt: BEFORE, costs: 0 },
  'posts after the opening is taken': { postsAt: AFTER, costs: COAT },
  'is dropped after the opening is taken': { dropsAt: AFTER, costs: COAT, costsInTheEnd: 0 },
};
for (const [seen, coat] of Object.entries(SEEN)) {
  test(`a charge ${seen} comes off a new period’s opening cash once, whatever happens to it next and whenever the opening is taken`, async () => {
    for (const [what, next] of Object.entries(coat.posted ? { 'stays posted': { costs: COAT } } : NEXT)) for (const first of [FIRST_PULL, '2026-07-02T13:00', '2026-07-04T09:00']) {
      const how = `it ${what}, and the first pull is ${first}`, p = await buyer(Object.assign({}, coat, next)), costs = next.costsInTheEnd ?? next.costs;
      await p.pull(LAST_PULL); await p.pull(first);
      assert.strictEqual((await p.budget()).opening.cash, round2(WITHOUT_THE_COAT - next.costs), how);
      assert.ok(Object.values((await p.opening()).pendingByAccount).every(v => v >= 0), `${how}: nothing in the opening reads as money on its way in`);
      await p.pull('2026-07-05T09:00'); await p.pull(LATER);
      const A = await p.budget(), { corrections = [], source = '' } = A.opening;
      assert.deepStrictEqual([A.opening.cash, A.recon.diff, A.flags.filter(f => f.kind === 'recon')], [round2(WITHOUT_THE_COAT - costs), 0, []], `${how}: Budget finds nothing to explain`);
      assert.strictEqual(corrections.length, costs === next.costs ? 0 : 1, `${how}: ${corrections}`);
      assert.ok(!/couldn’t tell/.test(source), `${how}: ${source}`);
    }
  });
}

test('when the last reading came hours or a day before the period began, every charge made since comes off once, and the opening says how old the reading is', async () => {
  const MADE = { 'held when it was read': HELD, 'made after it, and held by the balance now': { shownAt: `${EVENING}T22:00`, held: true }, 'made after it, and posted by now': { shownAt: '2026-07-01T10:00', postsAt: '2026-07-01T10:00' } };
  for (const [how, coat] of Object.entries(MADE)) {
    const p = await buyer(coat, { start: '2026-07-02' });
    await p.pull(LAST_PULL); await p.pull('2026-07-02T09:00');
    assert.strictEqual((await p.budget()).opening.cash, WITHOUT_THE_COAT - COAT, how);
    await p.pull(LATER);
    const { recon, opening } = await p.budget();
    assert.deepStrictEqual([opening.cash, recon.diff], [WITHOUT_THE_COAT - COAT, 0], how);
    assert.match(opening.source, /^Bank balances as last read on 2026-06-30(, less 1 charge from before the period that wasn’t in them yet)?$/, how);
  }
  const p = await buyer({ shownAt: `${EVENING}T18:00`, held: true });
  await p.pull(FIRST_PULL);
  assert.strictEqual((await p.budget()).opening.cash, WITHOUT_THE_COAT - COAT, 'read last at 9:30 that morning, and held by the balance since');
  await p.pull(LATER);
  assert.strictEqual((await p.budget()).recon.diff, 0);
});

test('a dropped charge corrects what took it off, the card’s balance or the pending amount, and the opening says so with the amount', async () => {
  const after = {};
  for (const [name, coat] of Object.entries({ held: HELD, 'not held': NOT_HELD })) {
    const p = await buyer(Object.assign({ dropsAt: AFTER }, coat));
    await p.pull(LAST_PULL); await p.pull(FIRST_PULL); await p.pull(LATER);
    const o = await p.opening(), card = Object.keys(o.accounts).find(id => /card/.test(id));
    after[name] = { balance: o.accounts[card], pending: o.pendingNet, said: o.corrections.map(c => c.slice(12)) };
  }
  assert.deepStrictEqual(after, {
    held: { balance: -OWED, pending: 0, said: ['the bank dropped a charge of $60.00 that Summit Rewards Card’s balance held in the opening, so it was put back into that balance.'] },
    'not held': { balance: -OWED, pending: 0, said: ['the bank dropped 1 pending item ($60.00 out) counted in the opening, so it was taken back out.'] },
  });
});

test('a pull that stops at any of its writes leaves the same opening once the next one runs, with a dropped charge put back once', async () => {
  for (const coat of [HELD, NOT_HELD]) for (const [when, stops] of Object.entries({ 'as the opening is taken': FIRST_PULL, 'as the bank drops the charge': '2026-07-05T09:00' })) {
    let stopped = true;
    for (let n = 1; stopped; n++) {
      const p = await buyer(Object.assign({ dropsAt: AFTER }, coat)), how = `${coat.held ? 'held' : 'not held'}, write ${n} ${when}`;
      await p.pull(LAST_PULL);
      if (stops !== FIRST_PULL) await p.pull(FIRST_PULL);
      Object.assign(p.fail, { at: n, seen: 0 });
      await p.pull(stops).catch(e => assert.match(e.message, /stopped answering/, how));
      stopped = p.fail.seen >= n;
      p.fail.at = 0;
      if (stops === FIRST_PULL) { await p.pull('2026-07-01T09:30'); assert.strictEqual((await p.budget()).opening.cash, WITHOUT_THE_COAT - COAT, how); }
      await p.pull('2026-07-05T09:30'); await p.pull(LATER);
      const o = (await p.budget()).opening;
      assert.deepStrictEqual([o.cash, o.corrections.length], [WITHOUT_THE_COAT, 1], how);
    }
  }
});

test('an opening you set yourself stays as it is when the bank drops a charge', async () => {
  for (const coat of [HELD, NOT_HELD]) {
    const p = await buyer(Object.assign({ dropsAt: AFTER }, coat));
    await p.pull(LAST_PULL); await p.pull(FIRST_PULL);
    await p.edit(d => { delete d.plan.periods[1].opening.auto; });
    const mine = await p.opening();
    await p.pull('2026-07-05T09:00'); await p.pull(LATER);
    assert.deepStrictEqual(await p.opening(), mine);
  }
});

const CANT_TELL = {
  'a card with no limit': { o: { noLimit: true } },
  'a bank with more pending than it has sent': { o: { notInTheFeed: 80 } },
  'an evening the bank gave its balance and not its transactions': { before: async p => { await p.pull(`${EVENING}T18:30`); p.refuse.step = '/transactions/sync'; }, after: async p => { p.refuse.step = null; } },
  'an evening the bank gave its balance and nothing else': { before: async p => { await p.pull(`${EVENING}T18:30`); p.refuse.step = '/item/get'; }, after: async p => { p.refuse.step = null; } },
  'a balance read before Pepper kept what it held': { after: async p => { const st = JSON.parse(await p.store.getBlob(STATE)); delete st.inBalance; await p.store.putBlob(STATE, JSON.stringify(st)); } },
};
async function untold({ o, before, after }) {
  const p = await buyer(HELD, o);
  if (before) await before(p);
  await p.pull(LAST_PULL);
  if (after) await after(p);
  await p.pull(FIRST_PULL); await p.pull(LATER);
  return p;
}
for (const [how, what] of Object.entries(CANT_TELL)) {
  test(`when Pepper can’t know whether the balance held a charge, it takes it off and the opening says it may be too low: ${how}`, async () => {
    const said = await (await untold(what)).told();
    assert.strictEqual(said.cash, WITHOUT_THE_COAT - 2 * COAT);
    assert.match(said.source, /Pepper couldn’t tell whether Summit Rewards Card’s balance already held \$60\.00 of that\. If it did, this opening is too low by that much$/);
  });
}

test('Edit period on the Budget page says how the opening was worked out', async () => {
  const { store } = await untold(CANT_TELL['a card with no limit']), series = {};
  for (const name of ['daily', 'actuals', 'balances', 'netWorth', 'transactions']) series[name] = await store.series(name);
  const R = await run(path.join(__dirname, '..'), { seed: { docs: await store.getDocs(), series }, now: clock(LATER), quiet: true }), page = R.ctx.Pages.budget, draw = page.render;
  let ctx = null;
  page.render = (el, c) => { ctx = c; return draw(el, c); };
  R.ctx.location.hash = '#budget/july';
  await R.boot();
  const button = { dataset: { b: 'period' }, addEventListener(t, f) { this.click = f; } }, actions = { innerHTML: '', querySelectorAll: sel => (sel === '[data-b]' ? [button] : []) };
  draw(R.dom.getSel('#view'), Object.create(ctx, { actions: { value: actions } }));
  button.click();
  const shown = String(R.dom.getSel('#hub-insp-body').innerHTML).replace(/<[^>]+>/g, ' ');
  assert.match(shown, /Bank balances as last read on Jun 30[^.]*, less 1 charge from before the period that wasn’t in them yet\. Pepper couldn’t tell whether Summit Rewards Card’s balance already held \$60\.00 of that\. If it did, this opening is too low by that much\./);
});
