'use strict';
const A = require('./adapt.js');
const LB = require('../../core/labels.js');
const INV = require('../../core/investments.js');
const EV = require('../../core/events.js');
const RW = require('../../core/rewards.js');

const DAY = 86400000, BACKLOG_DAYS = 60, SHOWN_FILED_DAYS = 21;
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const round2 = v => Math.round((+v || 0) * 100) / 100;

const SHORT_HISTORY_DAYS = 60;
function feedSpan(st, today) {
  const first = {};
  let from = today;
  for (const t of Object.values(st.transactions || {})) {
    const item = ((st.accounts || {})[t.account_id] || {}).item_id;
    if (t.date < from) from = t.date;
    if (!first[item] || t.date < first[item]) first[item] = t.date;
  }
  const limits = Object.entries(first).filter(([id, d]) => { const s = (st.items || {})[id] || {}; return !s.removed && (!s.added || A.dnum(s.added.slice(0, 10)) - A.dnum(d) >= SHORT_HISTORY_DAYS); });
  return { from, wholeFrom: limits.map(([, d]) => d).sort().pop() || from };
}

const STEP = { weekly: { d: 7 }, biweekly: { d: 14 }, monthly: { m: 1 }, bimonthly: { m: 2 }, quarterly: { m: 3 }, semiannually: { m: 6 }, annually: { m: 12 }, yearly: { m: 12 } };
const iso = n => new Date(n * DAY).toISOString().slice(0, 10);
function roll(anchor, step, k) {
  if (step.d) return iso(A.dnum(anchor) + k * step.d);
  const y = +anchor.slice(0, 4), mo = +anchor.slice(5, 7) - 1 + k * step.m, d = +anchor.slice(8, 10);
  const first = new Date(Date.UTC(y, mo, 1)), dim = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return `${first.getUTCFullYear()}-${String(first.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(d, dim)).padStart(2, '0')}`;
}
function nativeBills(list, charges, today) {
  const out = [];
  for (const b of list || []) {
    if (!b.anchor || !/^\d{4}-\d{2}-\d{2}$/.test(b.anchor)) continue;
    const until = /^\d{4}-\d{2}-\d{2}$/.test(b.until || '') ? b.until : null;
    if (until && until < today) continue;
    const step = STEP[String(b.frequency || 'monthly').toLowerCase()] || STEP.monthly, slack = step.m >= 12 ? 20 : step.d ? 3 : 10;
    const words = norm(b.name), mine = charges.filter(c => (b.merchants || []).includes(c.key) || (words.length >= 4 && norm(c.name).includes(words))).sort((x, y) => (x.date < y.date ? -1 : 1));
    const paidFor = due => mine.find(c => Math.abs(A.dnum(c.date) - A.dnum(due)) <= slack) || null;
    let k = 0;
    while (roll(b.anchor, step, k + 1) <= today) k++;
    while (roll(b.anchor, step, k) > today && k > -1200) k--;
    let due = roll(b.anchor, step, k), paid = paidFor(due);
    const sameMonth = d => d.slice(0, 7) === today.slice(0, 7);
    if (paid && !sameMonth(due)) { due = roll(b.anchor, step, k + 1); paid = paidFor(due); }
    else if (!paid && A.dnum(today) - A.dnum(due) > slack && roll(b.anchor, step, k + 1) > today && !sameMonth(due) && step.m >= 12) { due = roll(b.anchor, step, k + 1); paid = paidFor(due); }
    if (b.anchor > today) { due = b.anchor; paid = paidFor(due); }
    const last = mine.length ? mine[mine.length - 1] : null;
    const listed = +b.amount || 0, recent = last && A.dnum(today) - A.dnum(last.date) <= (step.d ? step.d * 3 : step.m * 31 * 2);
    const seen = recent && !(b.amountSetOn && last.date <= b.amountSetOn) ? round2(last.amount) : null;
    const amount = seen || listed;
    if (!(amount > 0)) continue;
    if (until && due > until) continue;
    out.push(Object.assign({ id: b.id || null, name: b.name || 'Bill', category: b.category || null, key: b.key || null, amount, listedAmount: listed, amountFrom: seen ? 'charge' : 'you',
      frequency: b.frequency || null, date: due, paid: !!paid, when: paid || due >= today ? (sameMonth(due) ? 'this_month' : 'future') : 'overdue' }, until ? { until, untilOwn: until } : {}, b.untilMove ? { untilMove: true } : {}));
  }
  return out;
}

const FIRST_YEARLY = 60;
function suggestBills(charges, list, today) {
  const bills = (list && list.bills) || [], taken = new Set(bills.flatMap(b => b.merchants || [])), words = bills.map(b => norm(b.name)).filter(w => w.length >= 4), no = new Set((list && list.dismissed) || []);
  const by = {};
  for (const c of charges) {
    if (c.transfer || !c.key || !/^[mn]:./.test(c.key) || taken.has(c.key) || no.has(c.key) || c.date > today || A.dnum(today) - A.dnum(c.date) > 800) continue;
    const n = norm(c.name);
    if (words.some(w => n.includes(w))) continue;
    (by[c.key] = by[c.key] || []).push(c);
  }
  const gaps = rows => rows.slice(1).map((c, i) => A.dnum(c.date) - A.dnum(rows[i].date)), age = c => A.dnum(today) - A.dnum(c.date);
  const dom = c => +c.date.slice(8, 10), onDay = r => r.every(c => { const d = Math.abs(dom(c) - dom(r[r.length - 1])); return Math.min(d, 31 - d) <= 3; });
  const near = rows => { const a = rows.map(c => c.amount); return Math.max(...a) <= Math.min(...a) * 1.25; };
  const monthly = (rows, loose) => { for (let n = Math.min(6, rows.length); n >= 3; n--) { const r = rows.slice(-n), g = gaps(r); if (g.every(d => d >= 26 && d <= 35) && onDay(r) && age(r[r.length - 1]) <= 40 && (!loose || near(r))) return r; } return null; };
  const yearly = rows => { const r = rows.slice(-2), g = gaps(r); return r.length === 2 && g[0] >= 355 && g[0] <= 375 && age(r[1]) <= 375 ? r : null; };
  const out = [];
  for (const [key, all] of Object.entries(by)) {
    all.sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0));
    const same = {};
    for (const c of all) (same[Math.round(c.amount * 100)] = same[Math.round(c.amount * 100)] || []).push(c);
    let hit = null, frequency = 'monthly';
    for (const rows of Object.values(same)) { const m = monthly(rows); if (m && (!hit || m[m.length - 1].date > hit[hit.length - 1].date)) hit = m; }
    if (!hit) hit = monthly(all, true);
    if (!hit) { for (const rows of Object.values(same).concat([all])) { const y = yearly(rows); if (y && near(y)) { hit = y; frequency = 'annually'; break; } } }
    if (!hit && all.length === 1 && all[0].line === 'subscriptions' && age(all[0]) <= 40) { hit = all; frequency = all[0].amount >= FIRST_YEARLY ? 'annually' : 'monthly'; }
    if (!hit) continue;
    const last = hit[hit.length - 1], lines = {};
    for (const c of hit) if (c.line) lines[c.line] = (lines[c.line] || 0) + 1;
    const line = Object.keys(lines).sort((a, b) => lines[b] - lines[a])[0] || null;
    out.push({ id: 'new:' + key + (hit === all ? '' : '/' + Math.round(last.amount * 100)), name: last.name || key.slice(2), key: line, amount: round2(last.amount), frequency, next: roll(last.date, STEP[frequency], 1), merchants: [key], seen: hit.length, last: last.date });
  }
  return out.sort((a, b) => (a.last < b.last ? 1 : a.last > b.last ? -1 : a.name < b.name ? -1 : 1)).slice(0, 12);
}

function nativeHoldings(st, pairs) {
  const out = [], stamp = d => String((A.dnum(d) + 1) * DAY + 4 * 3600e3);
  for (const [id, rows] of Object.entries(st.holdings || {})) {
    const acct = (st.accounts || {})[id];
    if (pairs[id] !== id || !acct) continue;
    let funds = 0;
    for (const h of rows) {
      if (!h.ticker || h.cash || INV.CORE.test(h.ticker)) continue;
      funds += +h.value || 0;
      const snaps = {};
      for (const [d, v] of Object.entries((st.holdingDays || {})[`${id}/${h.ticker}`] || {})) snaps[stamp(d)] = { quantity: v[0], price: v[1] };
      out.push({ account_id: id, ticker_symbol: h.ticker, name: h.name || h.ticker, type: h.type || '', quantity: h.quantity, institution_price: h.price, institution_value: h.value, cost_basis: h.cost_basis, is_cash_equivalent: false, history: [{ snapshots: snaps }] });
    }
    const cash = round2((+acct.current || 0) - funds), core = rows.find(h => h.ticker && (h.cash || INV.CORE.test(h.ticker)));
    if (rows.length && cash > 0.004) out.push({ account_id: id, ticker_symbol: core ? core.ticker : 'CORE', name: 'Cash (money market)', type: 'cash', quantity: cash, institution_price: 1, institution_value: cash, cost_basis: cash, is_cash_equivalent: true, history: [] });
  }
  return out;
}

function namesOf(cm) {
  const names = {};
  for (const [name, key] of Object.entries(cm.map || {})) if (key !== 'events' && key !== 'ignore' && !names[key]) names[key] = name;
  const known = new Set((cm.categories || []).map(c => c[0]));
  return key => (key === 'income:pay' ? 'Payroll' : key === 'income:interest' ? 'Interest' : key === 'income:tax' ? 'Tax refund' : /^events\//.test(key || '') ? key.slice(7) : names[key] || (known.has(key) ? key : null));
}

function build({ st, today, catMap, overrides, ledgerAccounts, billList, programs, expenses, matchAccounts }) {
  const pairs = A.livePairs(st), cm = catMap || { map: {} }, ov = overrides || {}, nameOf = namesOf(cm);
  const own = [...new Set((ledgerAccounts || []).map(a => (a.bank || {}).institution).filter(Boolean))], ownRe = LB.ownBanks(own);
  const known = new Set((cm.categories || []).map(c => c[0]).concat(['debt', 'business', 'ignore', 'income'])), usable = k => (!k || known.has(k) || /^events\//.test(k) ? k : 'other');
  const kinds = Object.fromEntries(Object.entries(Object.assign({}, LB.PLAID_KINDS, cm.plaidKinds)).map(([kind, k]) => [kind, usable(k)]));
  const rows = Object.values(st.transactions || {}).filter(t => pairs[t.account_id]);
  const idOf = A.rowId;
  const byId = Object.fromEntries(rows.map(t => [t.transaction_id, t]));
  const truth = id => {
    const o = byId[id] && ov[idOf(byId[id])];
    return !o || !o.key ? null : o.key === 'ignore' ? { transfer: true, key: 'ignore' } : { transfer: false, key: o.key === 'income' ? 'ignore' : o.key };
  };
  const types = Object.fromEntries(Object.entries(st.accounts || {}).map(([id, a]) => [id, { type: a.type }]));
  const results = LB.run(rows, { accounts: types, truth, rules: cm.merchantRules || [], own, kinds });

  const M = matchAccounts(A.accountsOf(st, pairs), ledgerAccounts || []);
  const cardOf = id => { const a = M.byAccount[pairs[id]]; return a ? { id: a.id, card: a.bucket === 'card' } : null; };
  const tripKeys = RW.tripKeysOfCredits({ programs, expenses, rows: RW.rowsDoc({ rows, cardOf }).rows }), tripCredits = {};

  const nameOfAccount = id => { const L = M.byAccount[pairs[id]], a = (st.accounts || {})[id]; return L ? L.name : a ? a.name : ''; };
  const dateOf = t => (t.pending ? t.date : t.madeOn || t.authorized_date || t.date);
  const shown = t => (+t.amount < 0 ? t.name || t.merchant_name : t.merchant_name || t.name) || '';
  const backlogBefore = A.dstr(A.dnum(today) - BACKLOG_DAYS), filedFrom = A.dstr(A.dnum(today) - SHOWN_FILED_DAYS);
  const shaped = [], ask = [], filed = [], charges = [], moves = [], postings = [], counts = { you: 0, pepper: 0, none: 0 };
  for (const t of rows) {
    const r = results.get(t.transaction_id), id = idOf(t), date = dateOf(t), o = ov[id], trip = tripKeys[t.transaction_id], account = pairs[t.account_id];
    const type = (types[t.account_id] || {}).type, spend = type === 'depository' || type === 'credit', moneyIn = type === 'depository' && +t.amount < 0, backlog = date < backlogBefore;
    let transfer = false, category = null, from = 'none', key = null;
    const file = k => { from = 'pepper'; key = k; if (k === 'ignore') transfer = true; else category = nameOf(k); };
    if (o && o.key) { from = 'you'; transfer = o.key === 'ignore'; }
    else if (trip) { from = 'pepper'; key = trip; tripCredits[id] = { key: trip }; }
    else if (r.kind === 'transfer') file('ignore');
    else if (r.kind === 'income') { from = 'pepper'; key = 'income'; category = nameOf('income:' + r.income); }
    else if (r.tier === 'sure' && (r.key === 'ignore' || nameOf(r.key))) file(r.key);
    else if (backlog && spend) {
      const guess = r.key || r.suggest;
      if (guess && guess !== 'income') file(guess); else if (!moneyIn) file('other');
    }
    if (+t.amount > 0) {
      const said = truth(t.transaction_id), line = said ? said.key : key || r.key || r.suggest;
      charges.push({ date, amount: t.amount, key: LB.merchantKey(t, ownRe).key, name: shown(t), transfer: transfer || !!(said && said.transfer), line: line && line !== 'ignore' && line !== 'income' ? line : null });
    }
    counts[from]++;
    const namesOwnBank = from !== 'you' && type === 'depository' && LB.merchantKey(t, ownRe).own;
    const otherL = r.other && pairs[r.other] ? M.byAccount[pairs[r.other]] : null;
    const bothSides = r.how === 'pair' && !!otherL && (otherL.bucket === 'cash' || otherL.bucket === 'card'), otherSideUnknown = !bothSides && (namesOwnBank || transfer);
    if (!otherSideUnknown) postings.push({ id, account_id: account, date: bothSides ? r.since : date, posted: t.pending ? null : t.date, pending_at: t.pendingAt || null, posted_by: t.postedBy || null, amount: +t.amount || 0 });
    const shape = A.shapeRow(t, { id, account, date, category, transfer });
    shaped.push(shape);
    if (transfer) moves.push(Object.assign({ other_side: byId[r.otherId] ? idOf(byId[r.otherId]) : null, card_payment: LB.cardPayment(t) }, shape));
    const row = { id, date, amount: round2(t.amount), name: shown(t), account: nameOfAccount(t.account_id), pending: !!t.pending };
    if (from === 'none' && spend && !backlog) ask.push(Object.assign(row, { suggest: r.key || r.suggest || null, tier: r.tier, why: r.from || null, seen: r.seen || 0 }));
    else if (from === 'pepper' && spend && date >= filedFrom) filed.push(Object.assign(row, { key, kind: r.kind, why: r.kind === 'spend' ? r.from : r.kind === 'transfer' ? r.how : r.income, seen: r.seen || 0 }));
  }
  const live = new Set(rows.flatMap(t => [t.first, t.pending_transaction_id].filter(Boolean)));
  const held = new Set(Object.values(st.inBalance || {}).flatMap(days => Object.values(days).flatMap(rows => Object.keys(rows || {}))));
  for (const t of Object.values(st.removed || {})) {
    if (!(t.pending || held.has(idOf(t))) || !pairs[t.account_id] || live.has(t.first || t.transaction_id) || live.has(t.transaction_id)) continue;
    const id = idOf(t), account = pairs[t.account_id];
    shaped.push(A.shapeRow(t, { id, account, date: t.date, category: null, transfer: false, dropped: true }));
    if (held.has(id)) postings.push({ id, account_id: account, date: t.date, posted: t.pending ? null : t.date, amount: 0, dropped: true });
  }
  const g = Object.assign(A.assemble({ st, pairs, today, shaped }), { holdingsRaw: nativeHoldings(st, pairs) });

  const statementFacts = {};
  for (const [id, s] of Object.entries(st.liabilities || {})) {
    const L = pairs[id] === id ? M.byAccount[id] : null;
    if (L && s.statementDate && s.statementBalance != null) statementFacts[L.id] = {
      closedOn: s.statementDate, balance: s.statementBalance, due: s.due || null,
      ...(s.lastPayment != null ? { lastPayment: s.lastPayment } : {}),
      ...(s.lastPaymentDate ? { lastPaymentDate: s.lastPaymentDate } : {}),
    };
  }

  const list = billList && Array.isArray(billList.bills) ? billList : { bills: [], dismissed: [] };
  const lines = (cm.categories || []).map(c => [c[0], c[1]]), trips = (expenses || []).filter(x => x.kind === 'trip' && !x.archived).map(x => EV.claimKey({ label: x.name }));
  const events = [...new Set(Object.entries(cm.map || {}).filter(([, k]) => k === 'events').map(([n]) => 'events/' + n).concat(trips))];
  const newest = (a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.id < b.id ? -1 : 1);
  return {
    g, bills: nativeBills(list.bills, charges, today), billSuggest: suggestBills(charges, list, today), moves, postings, statementFacts, results, truth, rows, cardOf, tripCredits, shaped, counts, span: feedSpan(st, today),
    review: { asOf: today, at: new Date().toISOString(), ask: ask.sort(newest).slice(0, 200), filed: filed.sort(newest).slice(0, 100), lines, events },
  };
}

function finishInput(input, b, ledgerAccounts, matchAccounts) {
  for (const [id, v] of Object.entries((input.catMap || {}).txnOverrides || {})) if (v && v.key === 'income') delete input.catMap.txnOverrides[id];
  input.catMap.txnOverrides = Object.assign({}, b.tripCredits, input.catMap.txnOverrides);
  const led = matchAccounts(b.g.accounts, ledgerAccounts).byAccount;
  const through = src => [...new Set(b.g.accounts.filter(a => a.source === src && !a.removed && led[a.account_id] && led[a.account_id].active !== false).map(a => a.institution_name))];
  const plaid = through('plaid'), simplefin = through('simplefin'), said = [plaid.length ? `Plaid for ${plaid.join(', ')}` : null, simplefin.length ? `SimpleFIN for ${simplefin.join(', ')}` : null].filter(Boolean);
  return Object.assign(input, { statementFacts: b.statementFacts, moves: b.moves, postings: b.postings, feedFrom: b.span.from, wholeFrom: b.span.wholeFrom,
    source: `Source: ${said.join(' and ') || 'no bank yet'}, read by Pepper. ${b.shaped.length} rows from ${b.span.from}; ${b.counts.you} filed by you, ${b.counts.pepper} by Pepper, ${b.counts.none} to file.` });
}

module.exports = { feedSpan, nativeBills, suggestBills, nativeHoldings, build, finishInput };
