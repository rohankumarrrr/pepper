(function (root) {
'use strict';

const r2 = v => Math.round(v * 100) / 100;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const dn = d => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 864e5;
const ds = n => new Date(n * 864e5).toISOString().slice(0, 10);
const addDays = (d, n) => ds(dn(d) + n);
const whole = x => Math.trunc(Math.round(x * 1e6) / 1e6);   // External: Chase rounds each transaction's points toward zero.

const KINDS = {
  dining: 'Restaurants', groceries: 'Supermarkets', flights: 'Flights', amexTravel: 'Amex Travel', chaseTravel: 'Chase Travel', drugstores: 'Drugstores',
  other: 'Everything else', fee: 'A fee', payment: 'A card payment', cashAdvance: 'A cash advance', redemption: 'Points spent',
};

const EARN = {
  'amex-gold': {
    label: 'Amex Gold', checked: '2026-12', source: 'American Express’s Gold Card page. Through Amex Travel, prepaid hotels earn 5 points and car rentals 2, where 3 is counted here',
    rates: { dining: 4, groceries: 4, flights: 3, amexTravel: 3, other: 1 }, yearlyCaps: { dining: 50000, groceries: 25000 },
    redeem: { travel: 1, credit: 0.6 },
  },
  'chase-freedom-unlimited': {
    label: 'Chase Freedom Unlimited', checked: '2026-12', source: 'Chase’s Freedom Unlimited page. Lyft rides earn 2% through September 2027, where 1.5% is counted here',
    rates: { dining: 3, drugstores: 3, chaseTravel: 5, other: 1.5 },
    redeem: { travel: 1, credit: 1 },
  },
  'chase-sapphire-preferred': {
    label: 'Chase Sapphire Preferred', checked: '2026-12', source: 'Chase’s Sapphire Preferred page. Gas, streaming, online groceries and vacation rentals earn more than the 1 point counted here',
    rates: { dining: 3, flights: 2, chaseTravel: 5, other: 1 },
    redeem: { travel: 1, credit: 1 },
  },
  skymiles: {
    label: 'Delta SkyMiles', checked: '2026-12', source: 'Delta’s page on earning miles: 5 miles per dollar on a Classic fare for members without status',
    airline: 'Delta', perDollar: 5, minTicket: 75,
    points: ['Miles count on the fare, not its taxes.', 'A Main Basic ticket earns nothing, and an Extra fare earns more than the 5 miles counted here.', 'Miles post once you’ve flown.'],
  },
  mileageplus: {
    label: 'United MileagePlus', checked: '2026-12', source: 'NerdWallet on United’s April 2026 changes: 3 miles per dollar of fare for members without a United card or status', 
    airline: 'United', perDollar: 3, minTicket: 75,
    points: ['Miles count on the fare, not its taxes.', 'A United charge under the minimum ticket is a bag or seat fee and earns nothing.', 'Miles post once you’ve flown.'],
  },
};
const CASH_LIKE = new Set(['ENTERTAINMENT_CASINOS_AND_GAMBLING', 'TRANSFER_OUT_WITHDRAWAL']);
const NOTHING = new Set(['fee', 'payment', 'cashAdvance']);

const AIRLINES = [['United', /\bunited( airlines)?\b|^UA\s?\d/i], ['American', /american airlines/i], ['Delta', /\bdelta\b/i], ['Alaska', /alaska air/i], ['JetBlue', /jetblue/i], ['Southwest', /southwest/i], ['Spirit', /spirit air/i], ['Frontier', /frontier air/i]];
const textOf = t => `${t.name || ''} ${t.merchant_name || ''}`;
function airlineOf(t) {
  const flight = ((t.pfc && t.pfc.detailed) || '') === 'TRAVEL_FLIGHTS' || ((t.category || [])[1] || '') === 'Airlines and Aviation Services';
  if (!flight) return null;
  const hit = AIRLINES.find(([, re]) => re.test(textOf(t)));
  return hit ? hit[0] : null;
}
const isRedemption = t => +t.amount < 0 && /PAY WITH POINTS|REWARDS? (REDEMPTION|CREDIT)|REDEMPTION CREDIT|CASH ?BACK (REDEMPTION|REWARD)|MEMBERSHIP REWARDS|POINTS (CREDIT|REDEMPTION)/i.test(textOf(t));
function classify(t) {
  const text = textOf(t), d = (t.pfc && t.pfc.detailed) || '', p = (t.pfc && t.pfc.primary) || '', L = t.category || [], L0 = L[0] || '', L1 = L[1] || '';
  if (isRedemption(t)) return 'redemption';
  if (p === 'LOAN_PAYMENTS' || L0 === 'Payment' || /PAYMENT THANK YOU|AUTOPAY PAYMENT|MOBILE PAYMENT/i.test(text)) return 'payment';
  if (p === 'BANK_FEES' || L0 === 'Bank Fees' || /^(TRANSACTION|LATE|ANNUAL|FOREIGN TRANSACTION|CASH ADVANCE|RETURNED PAYMENT) FEE|INTEREST CHARGE/i.test(t.name || '')) return 'fee';
  if (CASH_LIKE.has(d)) return 'cashAdvance';
  if (/AMEX ?TRAVEL|AMERICAN EXPRESS TRAVEL/i.test(text)) return 'amexTravel';
  if (/CHASE TRAVEL/i.test(text)) return 'chaseTravel';
  if (d === 'TRAVEL_FLIGHTS' || L1 === 'Airlines and Aviation Services') return 'flights';
  if (d === 'FOOD_AND_DRINK_GROCERIES') return 'groceries';
  if (['FOOD_AND_DRINK_RESTAURANT', 'FOOD_AND_DRINK_FAST_FOOD', 'FOOD_AND_DRINK_COFFEE'].includes(d)) return 'dining';
  if ((p === 'FOOD_AND_DRINK' || !p) && d !== 'FOOD_AND_DRINK_VENDING_MACHINES' && L0 === 'Food and Drink' && /^(Restaurants|Bar)$/.test(L1)) return 'dining';
  if (d === 'MEDICAL_PHARMACIES_AND_SUPPLEMENTS' || L1 === 'Pharmacies') return 'drugstores';
  return 'other';
}
const CASH_ADVANCE_FEE = { min: 10, rate: 0.05 }, FEE_LAG_DAYS = 2;
const cashAdvanceFee = amount => Math.max(CASH_ADVANCE_FEE.min, amount * CASH_ADVANCE_FEE.rate);
function markAdvances(rows) {
  const used = new Set(), near = (f, r) => r.card === f.card && r.amount > 0 && dn(f.date) - dn(r.date) >= 0 && dn(f.date) - dn(r.date) <= FEE_LAG_DAYS && !used.has(r.id);
  for (const f of rows.filter(r => r.cls === 'fee' && r.amount > 0 && /TRANSACTION FEE|CASH ADVANCE/i.test(r.name))) {
    const known = rows.find(r => near(f, r) && r.cls === 'cashAdvance' && Math.abs(cashAdvanceFee(r.amount) - f.amount) < 0.011);
    const hit = known || (f.amount > CASH_ADVANCE_FEE.min + 0.005 ? rows.find(r => near(f, r) && !NOTHING.has(r.cls) && r.cls !== 'redemption' && Math.abs(r.amount * CASH_ADVANCE_FEE.rate - f.amount) < 0.011) : null);
    if (hit) { used.add(hit.id); hit.cls = 'cashAdvance'; }
  }
  return rows;
}
const shownName = t => (+t.amount < 0 ? t.name || t.merchant_name : t.merchant_name || t.name) || '';
function rowsDoc({ rows, cardOf, from }) {
  const out = [];
  for (const t of rows || []) {
    if (!t || !DAY.test(t.date || '') || (from && t.date < from)) continue;
    const a = cardOf(t.account_id);
    if (!a) continue;
    const cls = classify(t), airline = airlineOf(t);
    if (!a.card && !(airline && cls === 'flights')) continue;
    out.push(Object.assign({ id: t.transaction_id, date: t.date, card: a.id, name: shownName(t), amount: r2(+t.amount), pending: !!t.pending, cls }, airline ? { airline } : {}));
  }
  markAdvances(out);
  out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.id < b.id ? -1 : 1));
  return { at: new Date().toISOString(), from: from || null, rows: out };
}
const sameRows = d => JSON.stringify(Object.assign({}, d || {}, { at: null }));
const KEEP_DAYS = 120;

const latest = p => ((p && p.readings) || []).filter(r => r && DAY.test(r.on || '') && isFinite(+r.balance)).slice().sort((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : 0)).pop() || null;
function lastClose(on, close) {
  const y = +on.slice(0, 4), m = +on.slice(5, 7);
  const at = (yy, mm) => { const len = new Date(Date.UTC(yy, mm, 0)).getUTCDate(); return `${yy}-${String(mm).padStart(2, '0')}-${String(Math.min(close, len)).padStart(2, '0')}`; };
  const here = at(y, m);
  return here <= on ? here : m === 1 ? at(y - 1, 12) : at(y, m - 1);
}
function throughOf(reading, p, accounts) {
  if (!reading) return null;
  if (DAY.test(reading.through || '')) return reading.through;
  if (reading.pending != null || !p.card) return reading.on;
  const acct = (accounts || []).find(a => a.id === p.card), close = acct && acct.statement && +acct.statement.closes;
  return close ? lastClose(reading.on, close) : reading.on;
}
function pointsOf(p, r, merchants) {
  const E = EARN[p.earn];
  if (!E || !r) return 0;
  const cls = (merchants && merchants[String(r.name || '').toLowerCase()]) || r.cls;
  if (E.airline) return r.airline === E.airline && cls === 'flights' && Math.abs(r.amount) >= E.minTicket ? whole(r.amount * E.perDollar) : 0;
  if (cls === 'redemption') return -Math.round(Math.abs(r.amount) * 100 / (/PAY WITH POINTS|TRAVEL/i.test(r.name || '') ? E.redeem.travel : E.redeem.credit));
  if (NOTHING.has(cls)) return 0;
  return whole(r.amount * (E.rates[cls] != null ? E.rates[cls] : E.rates.other));
}
const rowsOf = (p, rows) => { const E = EARN[p.earn] || {}; return (rows || []).filter(r => (p.card ? r.card === p.card : E.airline && r.airline === E.airline)); };

function coversFrom(expenses) {
  const out = [];
  for (const x of expenses || []) if (!x.archived) for (const c of x.covers || []) out.push(Object.assign({ expense: x.id, expenseName: x.name }, c));
  return out;
}
const paidFor = (r, c) => r.cls === 'redemption' && Math.abs(Math.abs(r.amount) - c.covered) <= 1 && dn(r.date) - dn(c.date) >= -3 && dn(r.date) - dn(c.date) <= 10;
const seenOnCard = (c, rows) => rows.some(r => paidFor(r, c));
function tripKeysOfCredits({ programs, rows, expenses }) {
  const out = {}, bought = (expenses || []).flatMap(x => x.covers || []).filter(c => c.bought);
  for (const p of programs || []) {
    const mine = rowsOf(p, rows), covers = bought.filter(c => c.from === p.id);
    for (const r of mine) {
      const hits = covers.filter(c => paidFor(r, c));
      if (!hits.length) continue;
      const keys = new Set(hits.map(c => c.key)), rivals = mine.filter(z => hits.some(c => paidFor(z, c)));
      if (keys.size === 1 && hits[0].key && rivals.length <= hits.length) out[r.id] = hits[0].key;
    }
  }
  return out;
}

function programNow(p, o, covers) {
  const R = latest(p), E = EARN[p.earn] || {};
  const base = { id: p.id, name: p.name, unit: p.unit || 'points', card: p.card || null, cents: +p.cents || 0, how: p.how || '', transfer: p.transfer || null, earns: E.label || null };
  if (!R) return Object.assign(base, { estimate: null, reading: null });
  const through = throughOf(R, p, o.accounts), mine = rowsOf(p, o.rows);
  const after = mine.filter(r => r.date > through).map(r => Object.assign({}, r, { points: pointsOf(p, r, o.merchants), kind: KINDS[(o.merchants && o.merchants[String(r.name || '').toLowerCase()]) || r.cls] || r.cls }));
  const sum = f => after.filter(f).reduce((a, r) => a + r.points, 0);
  const earned = sum(r => r.cls !== 'redemption' && r.points > 0), back = sum(r => r.cls !== 'redemption' && r.points < 0), spent = sum(r => r.cls === 'redemption');
  const mineCovers = covers.filter(c => c.from === p.id);
  const used = mineCovers.filter(c => c.bought && c.date > through && !seenOnCard(c, mine)).reduce((a, c) => a + (+c.points || 0), 0);
  const planned = mineCovers.filter(c => !c.bought).reduce((a, c) => a + (+c.points || 0), 0);
  const start = +R.balance + (+R.pending || 0), estimate = Math.round(start + earned + back + spent - used);
  const checks = (p.readings || []).filter(x => x && x.estimate != null).map(x => ({ on: x.on, app: +x.balance + (+x.pending || 0), estimate: +x.estimate, off: +x.balance + (+x.pending || 0) - +x.estimate }));
  const oldest = (o.rowsFrom && through < o.rowsFrom) ? o.rowsFrom : null;
  return Object.assign(base, {
    reading: { on: R.on, balance: +R.balance, pending: R.pending != null ? +R.pending : null, through }, start,
    earned, refunded: back, spent, used, estimate, planned, afterPlans: estimate - planned, value: r2(estimate * base.cents / 100),
    rows: after.length, recent: after.slice(0, 25).map(r => ({ id: r.id, date: r.date, name: r.name, amount: r.amount, pending: r.pending, kind: r.kind, points: r.points })),
    checks: checks.slice(-6), partial: oldest ? `Pepper keeps transactions from ${oldest}; the reading counts through ${through}, so earlier points are missing until you read the balance again.` : null,
  });
}
function creditNow(c, covers, today) {
  const mine = covers.filter(x => x.from === 'credit:' + c.id);
  const used = r2(mine.filter(x => x.bought).reduce((a, x) => a + (+x.covered || 0), 0)), planned = r2(mine.filter(x => !x.bought).reduce((a, x) => a + (+x.covered || 0), 0));
  const remaining = r2(Math.max(0, +c.amount - used)), expired = !!(c.travelBy && today > c.travelBy);
  return Object.assign({}, c, { amount: +c.amount, used, planned, remaining, left: r2(remaining - planned), expired, value: expired ? 0 : remaining,
    daysLeft: c.travelBy ? dn(c.travelBy) - dn(today) : null, uses: mine.map(x => ({ expense: x.expense, expenseName: x.expenseName, item: x.item, name: x.name, covered: x.covered, bought: !!x.bought, date: x.date })) });
}

function estimate(o) {
  const doc = o.doc || {}, rowsDoc = o.rows && !Array.isArray(o.rows) ? o.rows : null, rows = rowsDoc ? rowsDoc.rows || [] : o.rows || [];
  const covers = coversFrom(o.expenses), ctx = { rows, accounts: o.accounts || [], merchants: doc.merchants || {}, rowsFrom: rowsDoc ? rowsDoc.from : null };
  const programs = (doc.programs || []).map(p => programNow(p, ctx, covers)), credits = (doc.credits || []).map(c => creditNow(c, covers, o.today));
  const read = programs.filter(p => p.reading).map(p => p.reading.on).sort();
  return {
    today: o.today, programs, credits, rowsAt: rowsDoc ? rowsDoc.at || null : null,
    value: r2(programs.reduce((a, p) => a + (p.value || 0), 0) + credits.reduce((a, c) => a + c.value, 0)),
    reconcile: read.length ? { last: read[0], due: addDays(read[0], 30) } : null,
    any: programs.length + credits.length > 0,
  };
}

function suggest(E, f) {
  if (!E || !f || !(f.full > 0)) return [];
  const opts = [], own = from => (f.cover && f.cover.from === from ? f : null);
  for (const c of E.credits || []) {
    if (c.expired || (c.travelBy && f.date && f.date > c.travelBy)) continue;
    const mine = own('credit:' + c.id), avail = r2(c.left + (mine ? +f.covered || 0 : 0));
    if (avail < 1) continue;
    const amount = r2(Math.min(f.full, avail));
    opts.push({ from: 'credit:' + c.id, label: c.name, amount, cash: r2(f.full - amount), rank: 0,
      why: `For ${c.airline || 'its airline'}'s flights only${c.traveler ? `, for ${c.traveler}` : ''}; travel must begin by ${c.travelBy}. Unused, it's lost.` });
  }
  for (const p of E.programs || []) {
    if (p.estimate == null || !(p.cents > 0)) continue;
    const mine = own(p.id), avail = Math.max(0, p.afterPlans + (mine ? +f.coverPoints || 0 : 0)), need = Math.ceil(f.full * 100 / p.cents), points = Math.min(avail, need);
    const amount = r2(Math.min(f.full, points * p.cents / 100));
    if (points <= 0 || (points < need && amount < 25)) continue;
    const miles = p.unit === 'miles';
    opts.push({ from: p.id, label: p.name, points, amount, cash: r2(f.full - amount), rank: p.transfer ? 2 : 1,
      why: miles ? `About ${p.cents}¢ a mile toward a ${EARN[p.earn] && EARN[p.earn].airline ? EARN[p.earn].airline + ' ' : ''}fare (${p.how}).`
        : p.transfer ? `${p.cents}¢ each ${p.how}. Moved to an airline they're worth about ${p.transfer.cents}¢ (${p.transfer.source}), so this saves cash at a cost.`
        : `${p.cents}¢ each ${p.how}, the same as cashing them out.` });
  }
  opts.sort((a, b) => a.rank - b.rank || a.cash - b.cash);
  if (opts[0]) opts[0].best = true;
  return opts;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayLabel = d => `${MONTHS[+d.slice(5, 7) - 1]} ${+d.slice(8, 10)}, ${d.slice(0, 4)}`;
const fmtN = n => Math.round(n).toLocaleString('en-US');
const usd = v => '$' + (+v).toLocaleString('en-US', { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 });
function alerts(E, today) {
  const out = [];
  if (!E || !E.any) return out;
  const R = E.reconcile;
  if (R && today >= addDays(R.due, -3)) {
    const list = E.programs.filter(p => p.estimate != null).map(p => `${p.name} ${fmtN(p.estimate)}`).join(' · ');
    out.push({ id: `rewards-reconcile-${R.due}`, group: 'deadline', level: today > addDays(R.due, 14) ? 'warn' : 'notice', due: R.due,
      title: 'Check your points against your apps', detail: `Pepper’s estimates from your transactions since ${dayLabel(R.last)}: ${list}. Enter what each app shows under Points and credits on Accounts, so they start fresh from there.`,
      actions: [{ label: 'Update', act: 'go:accounts/readings' }, { label: 'Done', act: 'dismiss' }] });
  }
  for (const c of E.credits || []) {
    if (c.expired || !(c.remaining >= 1) || c.daysLeft == null || c.daysLeft > 60) continue;
    out.push({ id: `credit-${c.id}-${c.travelBy}`, group: 'deadline', level: c.daysLeft <= 14 ? 'warn' : 'notice', due: c.travelBy,
      title: `Use your ${c.name} by ${dayLabel(c.travelBy)}: ${usd(c.remaining)} left`,
      detail: `Travel must begin by then${c.airline ? `, on ${c.airline}` : ''}${c.confirmation ? ` (book with confirmation ${c.confirmation})` : ''}. ${c.planned >= 1 ? `${usd(c.planned)} of it is planned for flights you haven’t bought yet.` : 'None of it is planned yet.'}`,
      actions: [{ label: 'Done', act: 'dismiss' }] });
  }
  return out;
}

function reading(E, programId, r) {
  const p = E && (E.programs || []).find(x => x.id === programId);
  return Object.assign({ on: r.on, balance: Math.round(+r.balance) }, r.pending != null && r.pending !== '' ? { pending: Math.round(+r.pending) } : {},
    DAY.test(r.through || '') ? { through: r.through } : {}, p && p.estimate != null ? { estimate: p.estimate } : {}, r.by ? { by: r.by } : {});
}

const api = { KINDS, EARN, KEEP_DAYS, isRedemption, tripKeysOfCredits, markAdvances, rowsDoc, sameRows, coversFrom, estimate, suggest, alerts, reading, addDays };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Rewards = api;
})(typeof window !== 'undefined' ? window : globalThis);
