'use strict';
const assert = require('node:assert');
const { d1 } = require('./d1-sqlite.js');
const { FakePlaid, household } = require('./fake-plaid.js');
const { D1Store } = require('../../api/stores/d1.js');
const API = require('../../api/handlers.js');
const BR = require('../../api/brain.js');
const CN = require('../../api/connections.js');
const MCP = require('../../api/mcp.js');
const SYNC = require('../../importers/plaid/sync-core.js');

const PLAID = { clientId: 'cid', secret: 'shh', base: 'https://sandbox.plaid.com' }, STATE = 'plaid/store/state';
const EVENING = '2026-06-30', LAST_PULL = `${EVENING}T20:30`, FIRST_PULL = '2026-07-01T09:00', GROCERIES_AT = '2026-07-02T12:00', LATER = '2026-07-06T09:00';
const clock = local => Date.parse(`${local}:00-04:00`), round2 = v => Math.round(v * 100) / 100;
const OWED = 410.55, LIMIT = 6000, COAT = 60, WITH_TIP = 69, FOR_LESS = 45, GROCERIES = 20, CHECKING = 3200, SAVINGS = 8400, WITHOUT_THE_COAT = round2(CHECKING + SAVINGS - OWED);
const period = (id, start, end) => ({ id, label: id, start, end, incoming: [], reserves: [], weights: { groceries: 300, restaurants: 200 } });

const COAT_ROW = { id: 'coat', account: 'crd', amount: COAT, made: EVENING, name: 'WINTER COATS 12', merchant: 'Winter Coats', pfc: ['GENERAL_MERCHANDISE', 'CLOTHING_AND_ACCESSORIES'] };
function atTheBank(given, ms) {
  const c = Object.assign({}, COAT_ROW, given), by = local => !!local && ms >= clock(local), posted = by(c.postsAt), cost = posted ? c.postsAs || c.amount : c.amount;
  if (!by(c.shownAt) || (by(c.dropsAt) && !by(c.backAt)) || by(c.goneAt)) return { waiting: 0, owed: 0, row: null, c };
  const held = posted ? !c.countsFrom || by(c.countsFrom) : c.held || by(c.heldFrom);
  const id = `${c.id}${posted ? '-posted' : ''}${by(c.backAt) ? '-back' : ''}${by(c.sentAgainAt) ? '-again' : ''}`;
  return { waiting: held || c.amount < 0 ? 0 : cost, owed: held ? cost : 0, row: { id, amount: cost, pending: !posted, date: posted ? c.postedOn || c.postsAt.slice(0, 10) : c.made, linked: posted && !c.unlinked && !by(c.sentAgainAt) }, c };
}
function failing(db, fail) {
  const write = sql => { if (fail.at && /^\s*(insert|update|delete)/i.test(sql) && ++fail.seen === fail.at) throw new Error('D1_ERROR: the database stopped answering'); };
  const watched = st => Object.assign({}, st, { bind: (...a) => watched(st.bind(...a)), run: async () => { write(st.sql); return st.run(); } });
  return Object.assign({}, db, { prepare: sql => watched(db.prepare(sql)), batch: async list => { write(list[0].sql); return db.batch(list); } });
}

async function buyer(charged, o = {}) {
  const bought = [].concat(charged), home = household(EVENING), web = new FakePlaid(home), fail = { at: 0, seen: 0 }, store = new D1Store(failing(d1(), fail)), card = home.card.accounts[0], [checking, savings] = home.bank.accounts, at = { ms: 0 }, refuse = { step: null };
  await store.migrate();
  const answer = web.answer.bind(web);
  web.answer = (route, b) => {
    const it = web.items.get(b.access_token);
    if (it && ((it.bank === 'card' && refuse.step === route) || (it.bank === 'bank' && refuse.bank))) throw Object.assign(new Error('try later'), { plaid: 'INTERNAL_SERVER_ERROR' });
    if (route !== '/transactions/sync') return answer(route, b);
    if (it.id === 'item-3' && at.ms < clock(o.rowsArrive || LAST_PULL)) return { added: [], modified: [], removed: [], next_cursor: 'c0', has_more: false, transactions_update_status: 'NOT_READY' };
    const [cursor, before = '', fed = ''] = String(b.cursor || 'c0').split('/'), r = answer(route, Object.assign({}, b, { cursor })), groceries = it.bank === 'card' && at.ms >= clock(GROCERIES_AT) ? 'fed' : '';
    const had = before.split(',').filter(Boolean), now = bought.map(x => atTheBank(x, at.ms)).filter(x => x.row && (x.c.account === 'crd') === (it.bank === 'card'));
    for (const id of had) if (!now.some(x => x.row.id === id)) r.removed.push({ transaction_id: web.id(it, id) });
    for (const { row, c } of now.filter(x => !had.includes(x.row.id))) {
      const was = row.linked && had.find(id => id === c.id), sent = web.row(it, { id: row.id, account: c.account, date: row.date, amount: row.amount, name: c.name, merchant: c.merchant, pending: row.pending, pfc: c.pfc });
      r.added.push(Object.assign(sent, { authorized_date: c.made }, was ? { pending_transaction_id: web.id(it, was) } : {}));
    }
    if (groceries && !fed) r.added.push(web.row(it, { id: 'groceries', account: 'crd', date: '2026-07-02', amount: GROCERIES, name: 'GREEN GROCER 0041', merchant: 'Green Grocer', pfc: ['FOOD_AND_DRINK', 'GROCERIES'] }));
    return Object.assign(r, { next_cursor: [r.next_cursor, now.map(x => x.row.id).join(','), groceries].join('/') });
  };
  const connect = (bank, name, local) => CN.linked({ store, call: SYNC.plaidClient({ fetchImpl: web.fetchImpl, ...PLAID }), plaid: PLAID, st: {}, now: new Date(clock(local)) }, { publicToken: web.publicToken(bank), institution: { institution_id: `ins_${bank}`, name } });
  await connect('bank', 'First Bank', `${EVENING}T09:00`); await connect('card', 'Summit', `${EVENING}T09:00`);
  const doc = async key => JSON.parse((await store.getDoc(key)).text), pictured = async () => (await BR.picture(store, LATER.slice(0, 10))).P;
  const p = {
    store, refuse, fail, connect, quiet: until => { o.rowsArrive = until; },
    disconnect: item => BR.disconnect({ store, plaid: PLAID, timeZone: 'America/New_York', now: new Date(at.ms), fetchImpl: web.fetchImpl }, item),
    pull: async local => {
      at.ms = clock(local);
      const now = bought.map(x => atTheBank(x, at.ms)), total = (account, what) => now.filter(x => x.c.account === account).reduce((a, x) => a + x[what], 0);
      const owed = OWED + total('crd', 'owed') + (at.ms >= clock(GROCERIES_AT) ? GROCERIES : 0), cash = round2(CHECKING - total('chk', 'owed'));
      if (o.checkingUnread && at.ms >= clock(o.checkingUnread) && at.ms < clock(o.checkingReadAgain)) refuse.bank = true; else refuse.bank = false;
      Object.assign(checking, { balance: cash, available: round2(cash - total('chk', 'waiting')) });
      savings.balance = savings.available = round2(SAVINGS - total('sav', 'owed'));
      Object.assign(card, { balance: round2(owed), limit: o.noLimit ? null : LIMIT, available: round2(LIMIT - owed - total('crd', 'waiting') - (o.notInTheFeed || 0)) });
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
  await p.edit(d => { d.plan.periods = [period('june', '2026-06-16', EVENING), Object.assign(period('july', o.start || '2026-07-01', '2026-07-31'), o.incoming ? { incoming: o.incoming, cashGoal: o.cashGoal } : {})]; });
  return p;
}
const HELD = { shownAt: `${EVENING}T18:00`, held: true }, NOT_HELD = { shownAt: `${EVENING}T18:00`, held: false };

module.exports = { EVENING, LAST_PULL, FIRST_PULL, LATER, GROCERIES, COAT, WITH_TIP, FOR_LESS, OWED, WITHOUT_THE_COAT, STATE, HELD, NOT_HELD, clock, round2, buyer };
