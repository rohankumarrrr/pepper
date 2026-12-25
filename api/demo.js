'use strict';
const Ex = require('../core/expenses.js');
const Ev = require('../core/events.js');
const Tax = require('../core/tax.js');
const JR = require('./journal.js');
const { bound, stillAsRead, saveIfAsRead } = require('./stores/together.js');
const { queryRows } = require('./stores/query.js');

const DAY = 864e5, NUM = new Map(), STR = new Map(), DIM = new Map();
const dnum = s => { let v = NUM.get(s); if (v === undefined) NUM.set(s, (v = Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / DAY)); return v; };
const dstr = n => { let v = STR.get(n); if (v === undefined) STR.set(n, (v = new Date(n * DAY).toISOString().slice(0, 10))); return v; };
const addDays = (d, n) => dstr(dnum(d) + n);
const dim = ym => { let v = DIM.get(ym); if (v === undefined) DIM.set(ym, (v = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate())); return v; };
const addMonths = (ym, n) => { const m = +ym.slice(5, 7) - 1 + n, y = +ym.slice(0, 4) + Math.floor(m / 12); return `${y}-${String(((m % 12) + 12) % 12 + 1).padStart(2, '0')}`; };
const dayIn = (ym, d) => `${ym}-${String(Math.min(d, dim(ym))).padStart(2, '0')}`;
const wday = d => (((dnum(d) + 4) % 7) + 7) % 7;
const onOrAfter = (d, w) => addDays(d, (w - wday(d) + 7) % 7);
const r2 = v => Math.round(v * 100) / 100;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const md = d => `${MON[+d.slice(5, 7) - 1]} ${+d.slice(8, 10)}`;
const mdy = d => `${md(d)}, ${d.slice(0, 4)}`;
const iso = (d, h) => `${d}T${String(h || 12).padStart(2, '0')}:00:00.000Z`;

function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function rng(seed) {
  let a = hash(String(seed));
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const between = (R, lo, hi) => lo + R() * (hi - lo);
const pickOf = (R, list) => list[Math.floor(R() * list.length)];

const ME = { first: 'Jordan', name: 'Jordan Avery', home: 'White Plains, NY', school: 'Hudson State University, Computer Science', birthYear: 2004 };
const INTERN = { employer: 'Brightline Systems, Inc.', short: 'Brightline', payName: 'BRIGHTLINE SYSTEMS PAYROLL', hourly: 52 };
const OFFERS = { a: { key: 'northwind', name: 'Northwind' }, b: { key: 'fieldstone', name: 'Fieldstone' } };
const SIM_ID = 'northwind-vs-fieldstone', FLOW_ID = 'first-paycheck';

function timeline(T) {
  const Y = +T.slice(0, 4), M = +T.slice(5, 7);
  const grad = [`${Y}-05-15`, `${Y}-12-15`, `${Y + 1}-05-15`].find(g => dnum(g) - dnum(T) >= 40);
  const taxYear = Math.min(M <= 4 ? Y - 1 : Y, Math.max(...Object.keys(Tax.RETURN_RULES).map(Number)));
  const internFrom = onOrAfter(`${taxYear}-06-01`, 1), internTo = onOrAfter(`${taxYear}-08-15`, 5);
  const paydays = []; for (let d = onOrAfter(addDays(internFrom, 11), 5); d <= addDays(internTo, 7); d = addDays(d, 14)) paydays.push(d);
  return {
    T, grad, taxYear, internFrom, internTo, paydays,
    north: onOrAfter(addDays(grad, 48), 1), field: onOrAfter(addDays(grad, 62), 1),
    from: [`${addMonths(T.slice(0, 7), -8)}-01`, `${Y}-01-01`].sort()[0],
  };
}

const ACC = {
  chk: { id: 'ally-checking', name: 'Ally Checking', bucket: 'cash', bank: { institution: 'Ally', subtype: 'checking' } },
  sav: { id: 'ally-savings', name: 'Ally Savings', bucket: 'cash', bank: { institution: 'Ally', subtype: 'savings' }, apy: 3.8, payDay: 28 },
  amex: { id: 'blue-cash', name: 'Amex Blue Cash Preferred', bucket: 'card', bank: { institution: 'American Express', name: 'Blue Cash' }, statement: { closes: 12, due: { daysAfter: 25 } }, limit: 7000 },
  csp: { id: 'sapphire', name: 'Chase Sapphire Preferred', bucket: 'card', bank: { institution: 'Chase', subtype: 'credit card' }, statement: { closes: 22, due: { dayOfNextMonth: 19 } }, limit: 10000 },
  brk: { id: 'brokerage', name: 'Fidelity brokerage', bucket: 'brokerage', bank: { institution: 'Fidelity', subtype: 'brokerage' } },
  roth: { id: 'roth-ira', name: 'Fidelity Roth IRA', bucket: 'roth', bank: { institution: 'Fidelity', subtype: 'roth' } },
};
const CARDS = [ACC.amex, ACC.csp];
const closeOf = (card, ym) => dayIn(ym, card.statement.closes);
const dueOf = (card, closedOn) => (card.statement.due.daysAfter ? addDays(closedOn, card.statement.due.daysAfter) : dayIn(addMonths(closedOn.slice(0, 7), 1), card.statement.due.dayOfNextMonth));

const CATS = [['rent', 'Rent & utilities', 'Rent'], ['restaurants', 'Restaurants', 'Restaurants'], ['groceries', 'Groceries', 'Groceries'], ['nightlife', 'Going out', 'Going Out'],
  ['wellness', 'Health', 'Health'], ['commute', 'Transit & rides', 'Transit'], ['gym', 'Gym', 'Gym'], ['selfCare', 'Haircuts & grooming', 'Personal Care'], ['other', 'Household', 'Household'],
  ['clothes', 'Shopping', 'Shopping'], ['subscriptions', 'Subscriptions', 'Subscriptions'], ['software', 'Software & AI', 'Software']];
const MONTHLY = { restaurants: 430, groceries: 235, nightlife: 150, wellness: 38, commute: 52, selfCare: 34, other: 68, clothes: 115 };
const SUMMER = { restaurants: 620, commute: 135, nightlife: 210 };
const MERCHANTS = {
  restaurants: [['SWEETGREEN', 12, 19, 'amex'], ['CHIPOTLE 2291', 11, 16, 'amex'], ['JOE & THE JUICE', 9, 14, 'amex'], ['HALAL GUYS', 10, 14, 'amex'], ['BLUE BOTTLE COFFEE', 5, 9, 'amex'],
    ['TST* STATION DINER', 18, 34, 'csp'], ['DOORDASH*THAI PALACE', 24, 41, 'csp'], ['CAVA', 13, 18, 'amex'], ['STARBUCKS STORE 1042', 5, 9, 'amex'], ['TST* CORNER SLICE', 7, 13, 'amex']],
  groceries: [['TRADER JOE S #612', 28, 71, 'amex'], ['WHOLEFDS MTC 10233', 22, 64, 'amex'], ['STOP & SHOP 0512', 31, 88, 'amex'], ['H MART HARTSDALE', 26, 52, 'amex']],
  nightlife: [['THE CROWN BAR', 18, 46, 'csp'], ['TST* ROOFTOP 93', 24, 62, 'csp'], ['VENUE TIX BOWERY', 35, 58, 'csp'], ['BOTTLE KING', 15, 34, 'amex']],
  wellness: [['CVS/PHARMACY #0812', 8, 27, 'csp'], ['ZOCDOC COPAY', 25, 40, 'csp']],
  commute: [['MTA*METRO-NORTH', 6, 15, 'csp'], ['UBER *TRIP', 11, 28, 'csp'], ['LYFT *RIDE', 10, 24, 'csp'], ['MTA*NYCT PAYGO', 3, 6, 'csp']],
  selfCare: [['FADE MASTERS BARBERSHOP', 32, 38, 'csp'], ['SEPHORA', 18, 36, 'amex']],
  other: [['TARGET 00021', 14, 46, 'amex'], ['AMAZON MKTPL*2B4', 9, 38, 'csp'], ['CVS/PHARMACY #0812', 6, 19, 'csp'], ['THE HOME DEPOT', 12, 31, 'csp']],
  clothes: [['UNIQLO SOHO', 29, 79, 'amex'], ['NIKE.COM', 48, 120, 'amex'], ['EVERLANE', 35, 88, 'amex'], ['ZARA USA', 26, 64, 'amex']],
};
const PER_MONTH = { restaurants: 24, groceries: 6, nightlife: 5, wellness: 1.4, commute: 6, selfCare: 1.2, other: 3, clothes: 1.6 };
const BILLS = [
  ['dm-rent', 'Parkside Apartments', 'Rent', 'rent', 985, 'monthly', 1, 'chk'],
  ['dm-coned', 'Con Edison', 'Rent', 'rent', 64.18, 'monthly', 8, 'chk'],
  ['dm-spotify', 'Spotify Premium Student', 'Subscriptions', 'subscriptions', 5.99, 'monthly', 4, 'amex'],
  ['dm-netflix', 'Netflix', 'Subscriptions', 'subscriptions', 17.99, 'monthly', 17, 'amex'],
  ['dm-icloud', 'iCloud+', 'Subscriptions', 'subscriptions', 2.99, 'monthly', 21, 'csp'],
  ['dm-mint', 'Mint Mobile', 'Subscriptions', 'subscriptions', 20, 'monthly', 11, 'csp'],
  ['dm-claude', 'Claude Pro', 'Software', 'software', 20, 'monthly', 9, 'csp'],
  ['dm-gym', 'Crunch Fitness', 'Gym', 'gym', 29.99, 'monthly', 5, 'csp'],
  ['dm-prime', 'Amazon Prime Student', 'Subscriptions', 'subscriptions', 69, 'annually', '02-14', 'csp'],
];
const billDay = (b, ym) => (b[5] === 'monthly' ? dayIn(ym, b[6]) : ym.slice(5) === b[6].slice(0, 2) ? `${ym}-${b[6].slice(3)}` : null);

const FUNDS = {
  VTI: { name: 'VANGUARD TOTAL STOCK MARKET ETF', type: 'etf', p0: 286, drift: 0.11, vol: 0.010, div: 0.0034 },
  VXUS: { name: 'VANGUARD TOTAL INTERNATIONAL STOCK ETF', type: 'etf', p0: 63.5, drift: 0.07, vol: 0.009, div: 0.0075 },
  FXAIX: { name: 'Fidelity 500 Index Fund', type: 'mutual fund', p0: 205, drift: 0.12, vol: 0.010, div: 0 },
  QQQ: { name: 'INVESCO QQQ TRUST SERIES 1', type: 'etf', p0: 505, drift: 0.15, vol: 0.013, div: 0 },
};
const PRICE_ORIGIN = '2025-01-01';
function priceBook(T) {
  const book = {}, n = dnum(T) - dnum(PRICE_ORIGIN);
  for (const [tk, F] of Object.entries(FUNDS)) {
    const R = rng('px:' + tk), p = new Array(n + 1);
    let v = F.p0;
    for (let i = 0, n0 = dnum(PRICE_ORIGIN); i <= n; i++) {
      const w = (((n0 + i + 4) % 7) + 7) % 7;
      if (i && w !== 0 && w !== 6) v *= Math.exp(F.drift / 252 - (F.vol * F.vol) / 2 + F.vol * (R() + R() + R() - 1.5) * 2);
      p[i] = r2(v);
    }
    book[tk] = p;
  }
  return { at: (tk, d) => book[tk][Math.max(0, Math.min(book[tk].length - 1, dnum(d) - dnum(PRICE_ORIGIN)))], book };
}

function ledger(L) {
  const { T, from } = L, px = priceBook(T);
  const tx = [];
  let seq = 0;
  const id = (d, s) => `dm${hash(d + ':' + s + ':' + seq++).toString(36)}`;
  const charge = (date, key, amount, name, card, pending) => tx.push({ id: id(date, name), date, key, amount: r2(amount), name, account: ACC[card].id, pending: !!pending });

  const summer = d => d >= L.internFrom && d <= L.internTo;
  for (let n = dnum(from); n <= dnum(T); n++) {
    const d = dstr(n), R = rng('day:' + d), ym = d.slice(0, 7), days = dim(ym), w = wday(d), weekend = w === 5 || w === 6;
    const pending = d >= addDays(T, -1);
    for (const [key, list] of Object.entries(MERCHANTS)) {
      const target = (summer(d) && SUMMER[key]) || MONTHLY[key];
      let chance = PER_MONTH[key] / days * (key === 'nightlife' ? (weekend ? 2.6 : 0.35) : key === 'restaurants' && weekend ? 1.25 : 1);
      if (summer(d) && SUMMER[key]) chance *= SUMMER[key] / MONTHLY[key];
      while (chance > 0) {
        if (R() < Math.min(1, chance)) {
          const m = pickOf(R, list), avg = target / PER_MONTH[key] / (summer(d) && SUMMER[key] ? SUMMER[key] / MONTHLY[key] : 1);
          const amt = Math.max(m[1], Math.min(m[2] * 1.6, avg * between(R, 0.55, 1.45)));
          charge(d, key, amt, m[0], m[3], pending && m[3] !== 'chk');
        }
        chance -= 1;
      }
    }
    if (R() < 0.035) { const amt = r2(between(R, 18, 46)); charge(d, 'restaurants', -amt, `VENMO CASHOUT ${pickOf(R, ['M PATEL', 'S OKAFOR', 'D NGUYEN', 'L ROSSI'])}`, 'chk'); }
    for (const b of BILLS) if (billDay(b, ym) === d) charge(d, b[3], b[4], b[1].toUpperCase(), b[7], pending && b[7] !== 'chk');
  }
  const past = [[-150, 'events/Travel', 'JETBLUE AIRWAYS', 186.4, 'csp'], [-148, 'events/Travel', 'AIRBNB * HMQ2', 312.5, 'csp'], [-96, 'events/Concerts', 'TICKETMASTER', 142.8, 'amex'],
    [-61, 'events/Gifts', 'ETSY.COM', 54.25, 'amex'], [-58, 'events/Gifts', 'BARNES & NOBLE', 38.9, 'amex'], [-20, 'events/Concerts', 'AXS.COM *TERMINAL 5', 96, 'csp']];
  for (const [ago, key, name, amt, card] of past) { const d = addDays(T, ago); if (d >= from && d < `${T.slice(0, 7)}-01`) charge(d, key, amt, name, card); }

  const net = L.paydays.map((d, i) => r2(INTERN.hourly * 80 * (i === 0 ? 0.9 : 1) * 0.772));
  const pay = L.paydays.map((d, i) => ({ date: d, amount: net[i], name: INTERN.payName, account: ACC.chk.id, kind: 'payroll' })).concat(L.refunds).filter(dp => dp.date >= from && dp.date <= T);
  L.netPay = net;

  const byDay = {}; for (const t of tx) (byDay[t.date] = byDay[t.date] || []).push(t);
  const keyOf = Object.fromEntries(Object.keys(ACC).map(k => [ACC[k].id, k]));
  const dailyRate = Math.pow(1 + ACC.sav.apy / 100, 1 / 365) - 1;
  const savPayDay = ym => { let d = dayIn(ym, ACC.sav.payDay); while (wday(d) === 0 || wday(d) === 6) d = addDays(d, -1); return d; };
  function walk(startSav) {
    const bal = { chk: 1600, sav: startSav, amex: 0, csp: 0 }, hist = { chk: {}, sav: {}, amex: {}, csp: {} };
    const owedAtClose = { amex: {}, csp: {} }, paid = { amex: {}, csp: {} }, interest = [], deposits = pay.slice();
    let cycleDays = 0, cycleFrom = from;
    for (let n = dnum(from); n <= dnum(T); n++) {
      const d = dstr(n);
      for (const t of byDay[d] || []) if (!t.pending) bal[keyOf[t.account]] -= t.amount;
      for (const dp of pay) if (dp.date === d) { bal.chk += dp.amount; const keep = r2(dp.amount * 0.7); bal.chk -= keep; bal.sav += keep; }
      cycleDays += bal.sav;
      if (d === savPayDay(d.slice(0, 7)) && d > from) {
        const amt = r2(Math.max(0, cycleDays) * dailyRate);
        interest.push({ date: d, amount: amt, from: cycleFrom, to: addDays(d, -1), balanceDays: r2(cycleDays) });
        bal.sav += amt; deposits.push({ date: d, amount: amt, name: 'INTEREST EARNED', account: ACC.sav.id, kind: 'interest' });
        cycleDays = 0; cycleFrom = addDays(d, 1);
      }
      for (const k of ['amex', 'csp']) {
        const c = ACC[k];
        if (d === closeOf(c, d.slice(0, 7))) owedAtClose[k][d] = r2(-bal[k]);
        for (const [closed, owed] of Object.entries(owedAtClose[k])) if (!paid[k][closed] && owed > 0 && d === addDays(dueOf(c, closed), -2)) { bal[k] += owed; bal.chk -= owed; paid[k][closed] = d; }
      }
      bal.chk -= investedOn(d, L);
      if (bal.chk < 650) { bal.chk += 1500; bal.sav -= 1500; }
      for (const k of Object.keys(hist)) hist[k][d] = r2(bal[k]);
    }
    return { hist, owedAtClose, paid, interest, deposits, cycle: { from: cycleFrom, balanceDays: r2(cycleDays) } };
  }
  const first = walk(0), sav = Object.values(first.hist.sav);
  const start = Math.max(9400 - first.hist.sav[T], 400 - Math.min(...sav));
  return Object.assign(walk(r2(start)), { tx, dailyRate, px });
}
function investedOn(d, L) {
  const m = +d.slice(5, 7), day = +d.slice(8);
  return (day === 15 ? 150 : 0) + ((m === 7 || m === 8) && day === 2 && d >= L.internFrom ? 1000 : 0) + (m === 1 && day === 6 ? 500 : 0);
}

function investments(L, G) {
  const { T, from } = L, px = G.px, qty = {}, add = (k, d, q) => { const pts = (qty[k] = qty[k] || []); const last = pts.length ? pts[pts.length - 1][1] : 0; if (pts.length && pts[pts.length - 1][0] === d) pts[pts.length - 1][1] = +(last + q).toFixed(3); else pts.push([d, +(last + q).toFixed(3)]); };
  const lots = [
    { ticker: 'VTI', acquired: addDays(from, -640), qty: 9, cost: 1893.42 },
    { ticker: 'VTI', acquired: addDays(from, -455), qty: 4.25, cost: 1012.6 },
    { ticker: 'VTI', acquired: addDays(from, -230), qty: 3.5, cost: 902.84 },
    { ticker: 'VXUS', acquired: addDays(from, -520), qty: 18, cost: 1062.36 },
    { ticker: 'VXUS', acquired: addDays(from, -160), qty: 9.4, cost: 587.12 },
  ];
  const B = ACC.brk.id, RO = ACC.roth.id;
  for (const tk of ['VTI', 'VXUS']) add(`${B}/${tk}`, from, lots.filter(l => l.ticker === tk).reduce((a, l) => a + l.qty, 0));
  add(`${B}/SPAXX`, from, 212.4);
  add(`${RO}/FXAIX`, from, 14.8); add(`${RO}/QQQ`, from, 2.4); add(`${RO}/SPAXX`, from, 38.15);
  for (let n = dnum(from) + 1; n <= dnum(T); n++) {
    const d = dstr(n), m = +d.slice(5, 7), day = +d.slice(8);
    if (day === 15) add(`${B}/VTI`, d, 150 / px.at('VTI', d));
    if (day === 26 && m % 3 === 0) for (const tk of ['VTI', 'VXUS']) { const q = qty[`${B}/${tk}`]; add(`${B}/SPAXX`, d, q[q.length - 1][1] * px.at(tk, d) * FUNDS[tk].div); }
    if ((m === 7 || m === 8) && day === 2 && d >= L.internFrom) add(`${RO}/FXAIX`, d, 1000 / px.at('FXAIX', d));
    if (m === 1 && day === 6) add(`${RO}/QQQ`, d, 500 / px.at('QQQ', d));
  }
  const last = k => { const q = qty[k]; return q[q.length - 1][1]; };
  const price = (tk, d) => (tk === 'SPAXX' ? 1 : px.at(tk, d));
  const holdings = Object.keys(qty).map(k => { const [account, ticker] = k.split('/'), q = last(k), p = price(ticker, T);
    return { account, ticker, name: ticker === 'SPAXX' ? 'FIDELITY GOVERNMENT MONEY MARKET' : FUNDS[ticker].name, type: ticker === 'SPAXX' ? 'money market' : FUNDS[ticker].type, cash: ticker === 'SPAXX', qty: q, price: p, value: r2(q * p) }; });
  const pFrom = addDays(from, -3), prices = {};
  for (const tk of Object.keys(FUNDS)) { const p = []; for (let n = dnum(pFrom); n <= dnum(T); n++) p.push(px.at(tk, dstr(n))); prices[tk] = { from: pFrom, p }; }
  const valueOn = (acct, d) => Object.keys(qty).filter(k => k.startsWith(acct + '/')).reduce((a, k) => {
    let q = 0; for (const [day, v] of qty[k]) { if (day > d) break; q = v; }
    return a + q * price(k.split('/')[1], d);
  }, 0);
  return { doc: { asOf: T, pulledAt: iso(T, 14), syncedAt: iso(T, 13), holdings, prices, qty }, lots, valueOn };
}

function taxes(L) {
  const T = L.T;
  const TY = L.taxYear, done = T > addDays(L.internTo, 7), gross = r2(INTERN.hourly * 80 * L.paydays.length * 0.97);
  const inputs = {
    year: TY, filingStatus: 'single', claimedAsDependent: false,
    residency: { resident: 'NY', note: `Lived in ${ME.home} all year.` },
    w2: [{ employer: INTERN.employer, workState: 'NY', source: done ? 'Final internship pay stub' : 'Offer letter: hourly rate times the weeks of the internship', status: done ? 'confirmed' : 'estimated',
      grossYTD: gross, pretaxCommuter: 0, federalWages: gross, ssWages: gross, federalWithheld: r2(gross * 0.118), stateWages: { NY: gross }, stateWithheld: { NY: r2(gross * 0.046) },
      note: 'A twelve-week summer internship in Manhattan.', finalPaycheck: done }],
    otherIncome: {
      taxableInterest: { amount: 0, status: 'feed', note: 'Ally Savings: what the bank shows so far, then the rest of the year at your plan’s pace. Replace with the 1099-INT.', months: {} },
      qualifiedDividends: { amount: 0, status: 'feed', note: 'Follows Net worth’s Investments. Replace with the 1099-DIV.' },
      rothConversion: { amount: 0, status: 'confirmed', note: 'No conversions.' },
      selfEmployment: { amount: 0, status: 'confirmed', note: 'None.' },
      longTermGains: { amount: 0, status: 'sales', note: 'Follows the brokerage: gains on shares held more than a year that were sold this year, plus a sale the plan counts on until it happens. Replace with the 1099-B.' },
      shortTermGains: { amount: 0, status: 'sales', note: 'Follows the brokerage: gains on shares held a year or less that were sold this year, plus a sale the plan counts on until it happens. Replace with the 1099-B.' },
    },
    adjustments: { studentLoanInterest: { amount: 0, status: 'confirmed', note: 'No student loans.' } },
    education: { qualifiedExpensesPaid: { amount: 9480, status: 'confirmed', note: `${ME.school.split(',')[0]} tuition and fees for the fall term. 1098-T in January.` },
      scholarshipsGrants: { amount: 2500, status: 'confirmed', note: 'A department scholarship.' }, aotcEligible: true,
      aotcChecks: ['At least half-time in the fall: yes', 'Claimed in fewer than four earlier years: yes', 'Still in the first four years of college: yes', 'No drug felony: yes'] },
    estimatedPayments: { federal: 0, NY: 0 },
    dependency: { canBeClaimed: false, status: 'confirmed', note: 'Self-supporting for the year.' },
  };
  let est = null;
  try { est = Tax.estimateReturn(inputs); } catch (e) { est = null; }
  return { TY, inputs, est };
}

const UNSURE = ['other', 'clothes'];
function toFile(tx, T, overrides) {
  const from = addDays(T, -4), unsure = new Set(tx.filter(t => t.date >= from && t.date <= T && UNSURE.includes(t.key)).sort((a, b) => (a.date > b.date ? -1 : a.date < b.date ? 1 : a.id < b.id ? -1 : 1)).slice(0, 3).map(t => t.id));
  const acct = id => (Object.values(ACC).find(a => a.id === id) || {}).name || id;
  const ask = tx.filter(t => unsure.has(t.id) && !overrides[t.id]).sort((a, b) => (a.date > b.date ? -1 : a.date < b.date ? 1 : a.id < b.id ? -1 : 1))
    .map(t => ({ id: t.id, name: t.name, date: t.date, amount: t.amount, account: acct(t.account), pending: !!t.pending, suggest: t.key, why: 'new' }));
  for (const [id, o] of Object.entries(overrides)) {
    const at = tx.findIndex(t => t.id === id);
    if (at < 0 || !o || !o.key) continue;
    if (o.key === 'ignore' || o.key === 'income') tx.splice(at, 1); else tx[at] = Object.assign({}, tx[at], { key: o.key });
  }
  const filed = tx.filter(t => t.date >= addDays(T, -21) && !/^events\//.test(t.key) && !unsure.has(t.id)).slice(-8).reverse().map(t => ({ id: t.id, name: t.name, date: t.date, amount: t.amount, account: acct(t.account), key: t.key }));
  return { asOf: T, at: iso(T, 13), ask, filed, lines: CATS.map(c => [c[0], c[1]]), events: [] };
}

function build(T, overrides) {
  const L = timeline(T), X = taxes(L);
  const REFUNDS = { federal: { day: '03-02', name: 'IRS TREAS 310 TAX REF', back: X.est && X.est.chosenFederalRefund }, NY: { day: '03-09', name: 'NYSTTAXRFD PPD', back: X.est && X.est.newYork && X.est.newYork.refund } };
  L.refunds = Object.values(REFUNDS).filter(r => r.back > 0).map(r => ({ date: onOrAfter(`${X.TY + 1}-${r.day}`, 3), amount: r2(r.back), name: r.name, account: ACC.chk.id, kind: 'other', refund: true })).filter(r => T >= addDays(r.date, 2));
  const G = ledger(L), I = investments(L, G), now = iso(T, 13), review = toFile(G.tx, T, overrides || {});
  const savedAt = iso(T, 12);
  const docs = {}, series = {};
  const ym = T.slice(0, 7);

  series.transactions = G.tx.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1));
  const daily = {};
  for (const t of G.tx) { const k = t.date + '|' + t.key; const x = (daily[k] = daily[k] || { date: t.date, key: t.key, amount: 0, count: 0 }); x.amount = r2(x.amount + t.amount); x.count++; }
  series.daily = Object.values(daily).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.key < b.key ? -1 : 1));
  const actualKeys = CATS.map(c => c[0]).concat(['business', 'debt', 'events']);
  series.actuals = [];
  for (let m = L.from.slice(0, 7); m <= ym; m = addMonths(m, 1)) {
    const rows = G.tx.filter(t => t.date.slice(0, 7) === m);
    for (const k of actualKeys) series.actuals.push({ month: m, cat: k, actual: r2(rows.filter(t => (k === 'events' ? /^events\//.test(t.key) : t.key === k)).reduce((a, t) => a + t.amount, 0)), txn_count: rows.length, complete: m < ym });
  }
  series.balances = []; series.netWorth = [];
  for (let n = dnum(L.from); n <= dnum(T); n++) {
    const d = dstr(n), brk = r2(I.valueOn(ACC.brk.id, d)), roth = r2(I.valueOn(ACC.roth.id, d));
    for (const k of ['chk', 'sav', 'amex', 'csp']) series.balances.push({ date: d, account: ACC[k].id, bucket: ACC[k].bucket, balance: G.hist[k][d], active: true });
    series.balances.push({ date: d, account: ACC.brk.id, bucket: 'brokerage', balance: brk, active: true }, { date: d, account: ACC.roth.id, bucket: 'roth', balance: roth, active: true });
    const cash = r2(G.hist.chk[d] + G.hist.sav[d] + G.hist.amex[d] + G.hist.csp[d]);
    series.netWorth.push({ date: d, net_worth: r2(cash + brk + roth), source: 'Banks', cash, brokerage: brk, retirement: roth, loans: 0 });
  }
  series.balances.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.account < b.account ? -1 : 1));
  const nwNow = series.netWorth[series.netWorth.length - 1];

  docs['profile/me'] = { name: ME.name, birthYear: ME.birthYear, home: ME.home, taxResidence: 'NY', filingStatus: 'single',
    school: `${ME.school}, graduating ${MON[+L.grad.slice(5, 7) - 1]} ${L.grad.slice(0, 4)}`, healthCoverage: 'A parent’s plan, until age 26',
    notes: ['A sample person for showing Pepper: every name and number here is made up.'] };
  docs['profile/accounts'] = {
    note: 'Accounts the ledger tracks and how each counts toward net worth.',
    buckets: { cash: 'Cash', card: 'Credit cards (owed)', roth: 'Roth IRA', brokerage: 'Taxable brokerage', k401: 'Pre-tax 401(k)', ira: 'Traditional IRA', loan: 'Loans' },
    accounts: Object.values(ACC).map(a => Object.assign({ id: a.id, name: a.name, bucket: a.bucket, active: true, bank: a.bank }, a.statement ? { statement: Object.assign({}, a.statement, {
      note: `${a.name}: the statement closes on the ${a.statement.closes}th and is due ${a.statement.due.daysAfter ? `${a.statement.due.daysAfter} days later` : `on the ${a.statement.due.dayOfNextMonth}th of the next month`}.` }) } : {})),
  };
  docs['profile/assumptions'] = { note: 'Assumptions every forecast shares. Percentages are per year, except salesTax and shippingAllowance.', investReturn: 5, cashApy: 3.5, divYield: 1.4, inflation: 2.5, retireTaxRate: 22, iraAnnual: 7500, salesTax: 8.375, shippingAllowance: 4 };
  docs['profile/alerts'] = { note: 'Reminders on Home you marked Done.', dismissed: {} };
  docs['budgets/category-map'] = {
    note: 'Your spending categories, and how a transaction reaches one.',
    categories: CATS.map(c => [c[0], c[1]]),
    buckets: { events: 'One-time items: trips, concerts, gifts, holidays.', business: 'Business spending, kept out of living costs.', debt: 'Loan payments.', ignore: 'Transfers, payroll, interest and credit-card payments.' },
    map: Object.assign(Object.fromEntries(CATS.map(c => [c[2], c[0]])), { Travel: 'events', Concerts: 'events', Gifts: 'events', Transfer: 'ignore', Payroll: 'ignore', Interest: 'ignore', 'Credit Card Payment': 'ignore' }),
    merchantRules: [], plaidKinds: {}, uncategorized: [], plaidFallback: {},
  };
  docs['budgets/history'] = { note: 'Months whose totals you typed in, over what the banks sent.', months: {} };
  docs['budgets/txn-overrides'] = { note: 'One transaction’s category, over the category map.', overrides: overrides || {} };
  docs['imports/review'] = review;

  docs['budgets/bills'] = { asOf: T, bills: BILLS.map(b => {
    let date, paidNow = false;
    if (b[5] === 'monthly') { date = dayIn(ym, b[6]); paidNow = date <= T; }
    else { date = `${T.slice(0, 4)}-${b[6]}`; if (date < T) date = `${+T.slice(0, 4) + 1}-${b[6]}`; }
    return { id: b[0], name: b[1], category: b[2], key: b[3], amount: b[4], listedAmount: b[4], amountFrom: 'charge', frequency: b[5], date, paid: paidNow,
      when: date.slice(0, 7) === ym ? 'this_month' : 'future' };
  }) };
  docs['budgets/bill-list'] = { note: 'Your bills: what Pepper expects to be charged, and when.', bills: docs['budgets/bills'].bills.map(b => ({ id: b.id, name: b.name, category: b.category, key: b.key, amount: b.amount, frequency: b.frequency, anchor: b.date, merchants: [] })), dismissed: [] };
  docs['budgets/deposits'] = { asOf: T, deposits: G.deposits.map(({ refund, ...dp }) => dp).concat(G.tx.filter(t => t.amount < 0 && /VENMO/.test(t.name)).map(t => ({ date: t.date, amount: -t.amount, name: t.name, account: t.account, kind: 'other' })))
    .map(dp => Object.assign({ id: 'dp' + hash(dp.date + dp.name + dp.amount).toString(36), pending: false }, dp)).sort((a, b) => (a.date < b.date ? 1 : -1)), taxPayments: [] };

  const months = []; for (let m = L.from.slice(0, 7); m <= ym; m = addMonths(m, 1)) months.push({ month: m, complete: m < ym });
  const incomeByMonth = {}, interestByMonth = {};
  for (const dp of G.deposits) {
    const m = dp.date.slice(0, 7), x = (incomeByMonth[m] = incomeByMonth[m] || { pay: 0, interest: 0, refund: 0, other: 0 });
    if (dp.kind === 'payroll') { x.pay = r2(x.pay + dp.amount); x.payFrom = [INTERN.short]; }
    else if (dp.kind === 'interest') { x.interest = r2(x.interest + dp.amount); interestByMonth[m] = r2((interestByMonth[m] || 0) + dp.amount); }
    else if (dp.refund) x.refund = r2(x.refund + dp.amount);
  }
  for (const t of G.tx) if (t.amount < 0 && /VENMO/.test(t.name)) { const m = t.date.slice(0, 7), x = (incomeByMonth[m] = incomeByMonth[m] || { pay: 0, interest: 0, refund: 0, other: 0 }); x.other = r2(x.other + -t.amount); }
  const ia = G.interest.slice(-3);
  const lastPay = G.interest[G.interest.length - 1];
  const statements = CARDS.map(c => {
    const k = c === ACC.amex ? 'amex' : 'csp', day = +T.slice(8);
    const cym = day > c.statement.closes ? ym : addMonths(ym, -1), closedOn = closeOf(c, cym), dueOn = dueOf(c, closedOn);
    const owed = r2(-G.hist[k][closedOn]), owedNow = r2(-G.hist[k][T]);
    const posted = r2(G.tx.filter(t => t.account === c.id && !t.pending && t.date > closedOn).reduce((a, t) => a + t.amount, 0));
    const paidAmt = r2(Math.min(Math.max(0, owed + posted - owedNow), Math.max(0, owed)));
    return { account: c.id, name: c.name, closedOn, dueOn, balance: owed, paid: paidAmt, left: r2(Math.max(0, owed - paidAmt)), owedNow, postedSince: posted, balanceFrom: closedOn };
  });
  const pend = CARDS.map(c => { const p = G.tx.filter(t => t.pending && t.account === c.id); return p.length ? { account: c.id, net: r2(p.reduce((a, t) => a + t.amount, 0)), count: p.length, inBalance: false } : null; }).filter(Boolean);
  docs['imports/banks'] = {
    importedAt: now, asOf: T, from: `${T}-app.json`, source: 'app', fingerprint: hash('demo:' + T).toString(16), netWorthLatest: nwNow.net_worth,
    previous: { importedAt: iso(T, 12), netWorth: nwNow.net_worth },
    limits: { [ACC.amex.id]: ACC.amex.limit, [ACC.csp.id]: ACC.csp.limit },
    months, balances: Object.keys(ACC).length, netWorthPoints: series.netWorth.length,
    coverage: { arriving: [], transactionsFrom: L.from, transactionsThrough: T, pulledAt: now, pendingCount: pend.reduce((a, p) => a + p.count, 0), uncategorized: { since: addDays(T, -6), count: 0, net: 0 }, pending: pend,
      connections: ['Ally', 'American Express', 'Chase', 'Fidelity'].map(institution => ({ institution, status: 'connected', needsAttention: false, via: 'plaid' })) },
    dailyRows: series.daily.length, interestByMonth, incomeByMonth,
    interestAccounts: lastPay ? [{ account: ACC.sav.id, lastPayment: { date: lastPay.date, amount: lastPay.amount }, payments: G.interest.slice(-4).map(x => ({ date: x.date, amount: x.amount })),
      payDay: ACC.sav.payDay, apy: ACC.sav.apy, dailyRate: G.dailyRate, monthlyRate: Math.pow(1 + G.dailyRate, 30.4) - 1, rateFrom: 'last cycle',
      cycles: ia.map((x, i) => ({ from: x.from, to: x.to, paid: x.amount, on: x.date, balanceDays: x.balanceDays, dailyRate: G.dailyRate, used: i === ia.length - 1 })),
      balance: G.hist.sav[T], cycle: { from: G.cycle.from, through: T, balanceDays: G.cycle.balanceDays } }] : [],
    statements,
    notes: ['Sample data for demo mode: a made-up person, built for today.'],
  };
  docs['imports/holdings'] = I.doc;
  docs['profile/lots'] = { savedAt, plan: { accounts: { [ACC.brk.id]: { asOf: L.from, source: `Fidelity, Positions: each fund’s lots, read ${mdy(L.from)}.`, lots: I.lots } } } };

  const horizon = +L.north.slice(0, 4) + 5;
  const living = {
    preStart: { rent: 1050, restaurants: 430, groceries: 235, nightlife: 150, wellness: 40, commute: 55, gym: 25, selfCare: 34, other: 68, clothes: 115, subscriptions: 48, software: 20 },
    home: { rent: 0, restaurants: 600, groceries: 180, nightlife: 300, wellness: 60, commute: 240, gym: 40, selfCare: 45, other: 80, clothes: 250, subscriptions: 60, software: 20 },
    city: { rent: 0, restaurants: 900, groceries: 320, nightlife: 380, wellness: 80, commute: 132, gym: 90, selfCare: 60, other: 150, clothes: 300, subscriptions: 60, software: 20 },
    denver: { rent: 0, restaurants: 640, groceries: 340, nightlife: 260, wellness: 80, commute: 88, gym: 55, selfCare: 50, other: 140, clothes: 260, subscriptions: 60, software: 20 },
  };
  const offerDoc = {
    title: 'Northwind vs. Fieldstone', kind: 'Job offer', crumb: 'New York vs. Denver',
    summary: 'Data engineer at Northwind in New York, or product engineer at Fieldstone in Denver.',
    plan: {
      version: 2,
      global: {
        asOf: T, horizon, birthYear: ME.birthYear, cash: r2(G.hist.chk[T] + G.hist.sav[T]), roth: r2(I.valueOn(ACC.roth.id, T)), brokerage: r2(I.valueOn(ACC.brk.id, T)), k401: 0,
        cashApy: 3.5, investReturn: 5, bracketIndex: 2.5, iraAnnual: 7500, rsuHandling: 'sell', divYield: 1.4, retireTaxRate: 22,
        strategy: { cashMode: 'months', cashMonths: 6, cashFixed: 30000, retire: 'pct', retirePct: 10, surplus: 'taxable', pauseNegative: 'off' },
        housing: { type: 'br1', roommates: 1, growth: 4, rentsYear: +T.slice(0, 4), rents: { studio: 3400, br1: 4300, br2: 5600, br3: 7200 }, utilities: { studio: 140, br1: 165, br2: 210, br3: 260 } },
      },
      options: {
        northwind: {
          name: 'Northwind', color: 'opt1', start: L.north, signOn: 12500, signOnClawback: { months: 18, prorated: true },
          pay: { raise: 3, bonus: { pct: 10, month: 3 }, levels: [{ name: 'Data Engineer', base: 141000, refresh: 0 }, { name: 'Data Engineer II', after: 2, base: 168000, grant: 72000, refresh: 42000 }, { name: 'Senior', after: 3, base: 204000, grant: 118000, refresh: 78000 }] },
          equity: { kind: 'rsu', newHire: 88000, vestEveryMonths: 3, vestPcts: [6.25, 6.25, 6.25, 6.25, 6.25, 6.25, 6.25, 6.25, 6.25, 6.25, 6.25, 6.25, 6.25, 6.25, 6.25, 6.25], priceGrowth: 0, grantDay: 15,
            refresh: { month: 2, startYear: +L.north.slice(0, 4) + 1, afterPromotion: true, delayMonths: 6 } },
          k401Annual: 10800, matchRate: 100, matchMax: 4200, afterTax: false,
          perks: [{ label: 'Commuter benefit', kind: 'commuter', monthly: 110 }, { label: 'Phone and internet', kind: 'wage', monthly: 75 }],
          office: { days: 3, freeLunch: true, homeRoundTrip: 0 }, moveOn: L.north.slice(0, 7),
          moveIn: { furniture: 2400, depositAuto: true, moving: 450, misc: 600, contingency: 800 },
          expenses: { preStart: living.preStart, home: living.home, city: living.city },
        },
        fieldstone: {
          name: 'Fieldstone', color: 'opt2', city: 'other', place: 'Denver', stateTaxPct: 4.4, start: L.field, signOn: 6000, signOnClawback: { months: 6, prorated: false },
          pay: { raise: 3, levels: [{ name: 'Product Engineer', base: 152000 }, { name: 'Senior', after: 2, base: 174000 }] },
          equity: { kind: 'options', options: 24000, strike: 3.1, pref: 3.1, fdShares: 12000000, dilution: 25, taxRate: 38, cliffMonths: 12, vestMonths: 48,
            outcomes: [{ name: 'Closes', valuation: 0, prob: 55 }, { name: 'Sold for what it raised', valuation: 40000000, prob: 22 }, { name: 'Sold well', valuation: 300000000, prob: 16 }, { name: 'Goes public', valuation: 1200000000, prob: 7 }] },
          k401Annual: 9000, matchRate: 0, matchMax: 0, afterTax: false, perks: [{ label: 'Learning budget', kind: 'oneTime', amount: 750 }],
          office: null, moveOn: L.field.slice(0, 7),
          housing: { type: 'br1', roommates: 0, growth: 3, rentsYear: +T.slice(0, 4), rents: { studio: 1450, br1: 1750, br2: 2350, br3: 3100 }, utilities: { studio: 115, br1: 140, br2: 185, br3: 235 } },
          moveIn: { furniture: 2400, depositAuto: true, moving: 2600, misc: 600, contingency: 800 },
          expenses: { preStart: living.preStart, home: living.home, city: living.denver },
        },
      },
      events: [],
      scorecard: { factors: [
        { name: 'What you’d learn', weight: 5, scores: { northwind: 3, fieldstone: 5 } },
        { name: 'Good mentors', weight: 3, scores: { northwind: 5, fieldstone: 2 } },
        { name: 'Your own projects', weight: 3, scores: { northwind: 2, fieldstone: 5 } },
        { name: 'Work-life balance', weight: 3, scores: { northwind: 4, fieldstone: 2 } },
        { name: 'If it goes wrong', weight: 4, scores: { northwind: 5, fieldstone: 1 } },
      ] },
    },
    levers: [
      { path: 'options.northwind.pay.levels.1.after', type: 'seg', label: 'Promotion to Data Engineer II', opts: [[null, 'Never'], [1.5, '1.5 yrs'], [2, '2 yrs'], [3, '3 yrs']], hint: 'Years after you start.' },
      { path: 'options.northwind.equity.priceGrowth', type: 'range', min: -30, max: 30, step: 1, format: 'pctYr', label: 'Stock price change', hint: 'Grants are made in dollars; this changes what each vest is worth.' },
      { path: 'options.fieldstone.pay.raise', type: 'range', min: 0, max: 10, step: 0.5, format: 'pctYr', label: 'Yearly raise', hint: 'The letter doesn’t promise one, so this is your guess.' },
    ],
    locked: { 'options.northwind.start': 'Offer letter', 'options.northwind.signOn': 'Offer letter', 'options.fieldstone.equity.options': 'Offer letter' },
    sources: [],
    savedAt,
  };
  docs[`decision/${SIM_ID}`] = offerDoc;
  docs[`plan/${SIM_ID}`] = { savedAt, plan: {} };
  docs[`notes/${SIM_ID}`] = `## What matters\n\n- Northwind’s mentorship and a steady first two years.\n- Fieldstone moves faster and the work is broader, but the equity is a lottery ticket.\n\n## Still to ask\n\n- Northwind: which team, and who would be the manager?\n- Fieldstone: the last round’s valuation and how much runway it bought.\n`;
  const flowDoc = {
    type: 'cashflow', title: 'Bridging to the first paycheck', kind: 'Cash flow', summary: 'Paying for the move before Northwind’s pay starts',
    plan: {
      settings: {
        cushion: 750,
        taxes: { formsBy: `${+L.taxYear + 1}-03-01`, formsNote: 'Brokerage forms usually arrive by early March.' },
        loan: { apr: 13.9, offerMax: null, note: 'The rate on a quote Jordan typed in.' },
        credit: { fico: 712, vantage: null, asOf: addDays(T, -9), note: 'From a card app.' },
        cards: {},
      },
      paths: {
        sell: { name: 'Sell index funds first', color: 'opt1', summary: 'Cash in VTI and VXUS about a month before the lease starts. An aunt has offered to lend whatever that leaves.', bridge: { source: 'brokerage', rest: 'family' }, short: 'Sell' },
        aunt: { name: 'Take up an aunt’s offer', color: 'opt2', summary: 'She would lend the move-in money until the fall, with one payment back and no interest.', bridge: { source: 'family' }, short: 'Aunt' },
        loan: { name: 'Get a bank loan', color: 'opt3', summary: 'A personal loan through move-in month, cleared once pay settles. The move-in costs go on the Sapphire.',
          cards: { 'deposit': ACC.csp.id, 'first-apartment': ACC.csp.id }, bridge: { source: 'loan' }, short: 'Loan' },
      },
    },
    savedAt,
  };
  docs[`decision/${FLOW_ID}`] = flowDoc;
  docs[`plan/${FLOW_ID}`] = { savedAt, plan: {} };
  docs[`notes/${FLOW_ID}`] = '';
  docs.decisions = [
    { id: SIM_ID, title: offerDoc.title, kind: 'Job offer', status: 'deciding', opened: addDays(T, -12), summary: offerDoc.summary,
      options: [{ key: 'northwind', name: 'Northwind', detail: `Offer ${md(addDays(T, -12))} · starts ${mdy(L.north)}` }, { key: 'fieldstone', name: 'Fieldstone', detail: `Offer ${md(addDays(T, -8))} · would start ${mdy(L.field)}` }],
      base: 'northwind', baseNote: 'Your plan follows Northwind until you decide.' },
    { id: FLOW_ID, status: 'deciding', opened: addDays(T, -3), type: 'cashflow', title: flowDoc.title, kind: 'Cash flow', summary: flowDoc.summary,
      options: Object.entries(flowDoc.plan.paths).map(([key, p]) => ({ key, name: p.name })) },
  ];
  docs['decision-template'] = Object.assign(JSON.parse(JSON.stringify(offerDoc)), { title: 'Two offers (example)', summary: 'Every part of the decision format in one file.' });
  delete docs['decision-template'].savedAt;

  const trip = (() => {
    const start = onOrAfter(addDays(T, 36), 4), end = addDays(start, 3);
    const flight = { id: 'o' + hash('fl' + start).toString(36).slice(0, 6), title: 'LaGuardia to Montreal, round trip', price: 286.4, store: 'Air Canada', url: '', note: 'Nonstop both ways', source: 'you', addedAt: addDays(T, -6), checkedAt: addDays(T, -6) };
    return { id: 'montreal', plan: { name: 'Montreal', kind: 'trip', event: 'montreal', start, end, cap: null, match: ['events/Travel'], unplanned: { amount: 60 },
      items: [
        { id: 'flights', name: 'Flight', guess: 300, options: [flight], pick: flight.id },
        { id: 'stay', name: 'Airbnb in the Plateau (3 nights, split two ways)', guess: 265, options: [], icon: 'bed' },
        { id: 'food', name: 'Food', guess: 45, per: 'day', options: [] },
        { id: 'around', name: 'Metro & rides', guess: 14, per: 'day', options: [] },
        { id: 'todo', name: 'Things to do', guess: 120, options: [] },
      ], notes: 'Long weekend with Sam. Passport is current.', matchFrom: start } };
  })();
  const gifts = (() => {
    const end = addDays(`${addMonths(ym, 1)}-01`, 24);
    return { id: 'gifts', plan: { name: 'Gifts', kind: 'envelope', event: 'gifts', start: addDays(T, -4), end, cap: 250, match: ['events/Gifts'], items: [], notes: 'Family and two birthdays.' } };
  })();
  const apartment = (() => {
    const start = addDays(L.north, -21), end = addDays(L.north, 10);
    const opt = (o, n) => Object.assign({ id: 'o' + hash(n + start).toString(36).slice(0, 6), url: '', note: '', source: 'capture', addedAt: addDays(T, -10), checkedAt: addDays(T, -10) }, o);
    const bed = opt({ title: 'Platform bed frame, Queen', price: 249, store: 'Thuma' }, 'bed'), mattress = opt({ title: 'The Original Mattress, Queen', price: 699, store: 'Casper' }, 'mattress'),
      couch = opt({ title: 'Burrow Range 3-seat sofa', price: 1195, store: 'Burrow' }, 'couch'), couch2 = opt({ title: 'Kivik sofa, Tibbleby beige', price: 799, store: 'IKEA' }, 'couch2'),
      table = opt({ title: 'Round dining table, 42 in', price: 329.99, store: 'Article' }, 'table');
    return { id: 'first-apartment', plan: { name: 'First apartment', kind: 'project', event: 'first-apartment', start, end, cap: 3200, unplanned: { amount: 150 }, areas: ['Bedroom', 'Living room', 'Kitchen'],
      items: [
        { id: 'bed', name: 'Bed frame', guess: 250, options: [bed], pick: bed.id, area: 'Bedroom' },
        { id: 'mattress', name: 'Mattress', guess: 650, options: [mattress], area: 'Bedroom' },
        { id: 'bedding', name: 'Sheets, duvet & pillows', guess: 180, options: [], area: 'Bedroom' },
        { id: 'couch', name: 'Couch', guess: 900, options: [couch, couch2], area: 'Living room' },
        { id: 'rug', name: 'Rug', guess: 160, options: [], area: 'Living room' },
        { id: 'table', name: 'Dining table', guess: 330, options: [table], pick: table.id, area: 'Kitchen' },
        { id: 'pans', name: 'Pots and pans', guess: 120, options: [], area: 'Kitchen', have: true, note: 'Bringing the set from school.' },
      ], notes: 'Furnishing the new place before starting at Northwind.', extras: { tax: 8.875, shipping: 5 },
      applies: { [SIM_ID]: ['northwind'] } } };
  })();
  const grad = { id: 'graduation', plan: { name: 'Graduation', kind: 'envelope', event: 'graduation', start: addDays(L.grad, -2), end: addDays(L.grad, 5), cap: 400, match: [], items: [], notes: 'Cap and gown, photos and a dinner.' } };
  const EXP = [trip, gifts, apartment, grad];
  for (const x of EXP) docs[`expenses/${x.id}`] = { savedAt, plan: x.plan };

  const events = EXP.map(x => Ex.toEvent(Object.assign({ id: x.id }, x.plan), null)).filter(Boolean);
  events.push(
    { id: 'deposit', label: 'Security deposit and first month’s rent', date: addDays(L.north, -24), amount: -6200, applies: { [SIM_ID]: ['northwind'] }, note: 'A one-bedroom shared with a roommate: Jordan’s half of the deposit and the first month.' },
    { id: 'deposit-f', label: 'Security deposit and first month’s rent', date: addDays(L.field, -18), amount: -6200, applies: { [SIM_ID]: ['fieldstone'] }, note: 'The same apartment, two weeks later.' },
  );
  const left = L.paydays.map((d, i) => ({ date: d, amount: L.netPay[i] })).filter(p => p.date > T);
  if (left.length) events.push({ id: 'intern-pay', label: `${INTERN.short} internship pay`, date: left[0].date, amount: r2(left.reduce((a, p) => a + p.amount, 0)), applies: 'all', kind: 'in',
    payments: left.map(p => ({ date: p.date, amount: p.amount, paid: false })), note: `Biweekly paychecks for the summer internship at ${INTERN.short}.` });

  const { TY, inputs, est } = X;
  docs[`taxes/${TY}/inputs`] = inputs;
  docs[`taxes/${TY}/estimate`] = Object.assign({ year: TY, computedAt: now, basis: 'core/tax.js estimateReturn() from inputs.json' }, est || {});
  if (est && Tax.ledgerEvents) {
    try { for (const e of Tax.ledgerEvents(est, TY)) events.push(Object.assign({}, e, { applies: 'all', source: `taxes/${TY}` })); } catch (e) {  }
  }
  docs['plans/events'] = { savedAt, plan: { note: 'Every dated money event, in one place. Negative amounts are money out.', events } };

  const pStart = `${ym}-01`, pEnd = dayIn(ym, 31), before = addDays(pStart, -1);
  const inSummer = ym >= L.internFrom.slice(0, 7) && ym <= L.internTo.slice(0, 7);
  const lines = Object.assign({}, MONTHLY, inSummer ? SUMMER : {}, { rent: 0, gym: 0, subscriptions: 0, software: 0 });
  for (const b of BILLS) if (billDay(b, ym)) lines[b[3]] = r2((lines[b[3]] || 0) + b[4]);
  const opening = {}; for (const k of ['chk', 'sav', 'amex', 'csp']) opening[ACC[k].id] = G.hist[k][before] != null ? G.hist[k][before] : G.hist[k][L.from];
  const openPending = {};
  for (const t of G.tx.filter(t => t.pending && t.date <= before)) openPending[t.account] = r2((openPending[t.account] || 0) + t.amount);
  const pendingNet = r2(Object.values(openPending).reduce((a, v) => a + v, 0)), openCash = r2(Object.values(opening).reduce((a, v) => a + v, 0) - pendingNet);
  const inMonth = d => String(d).slice(0, 7) === ym;
  const reserved = r2(Ev.forPeriod({ start: pStart, end: pEnd }, events, null, T).reserves.reduce((a, r) => a + r.total, 0));
  const invest = []; for (let d = pStart; d <= pEnd; d = addDays(d, 1)) { const v = investedOn(d, L); if (v) invest.push({ id: `invest-${d}`, label: v === 150 ? 'Fidelity brokerage: VTI' : 'Fidelity Roth IRA', date: d, total: v, spentBefore: 0, match: [], invest: v === 150 ? 'brokerage' : 'roth' }); }
  const incoming = L.paydays.map((d, i) => ({ id: `pay-${d}`, label: `${INTERN.short} pay`, date: d, amount: L.netPay[i] })).filter(x => inMonth(x.date) && x.date <= T);
  const expected = r2(events.filter(e => e.amount > 0).reduce((a, e) => a + (e.payments || [{ date: e.date, amount: e.amount }]).filter(p => inMonth(p.date || e.date)).reduce((s, p) => s + p.amount, 0), 0));
  const budgets = Object.fromEntries(Object.entries(lines).map(([k, v]) => [k, Math.round(v * (v < 80 ? 1.3 : 1.06))]));
  const onTheWay = r2(incoming.reduce((a, x) => a + x.amount, 0) + expected), investTotal = invest.reduce((a, r) => a + r.total, 0);
  const goal = Math.max(0, Math.floor((openCash + onTheWay - Object.values(budgets).reduce((a, v) => a + v, 0) - reserved - investTotal - 150) / 50) * 50);
  const weights = Object.fromEntries(Object.entries(lines).map(([k, v]) => [k, Math.round(v)]));
  const periods = [{
    id: `${ym}-month`, label: `${MON[+ym.slice(5) - 1]} ${ym.slice(0, 4)}`, start: pStart, end: pEnd, cashGoal: goal,
    opening: { asOf: pStart, source: `Bank balances, ${md(before)}`, accounts: opening, pendingNet, pendingByAccount: openPending },
    incoming, reserves: invest, weights,
    plans: [{ at: pStart, note: 'Starting split: each line at what a usual month costs, the rest kept as savings.', basis: { cash: openCash, onTheWay, goal, reserves: r2(reserved + investTotal), pot: r2(openCash + onTheWay - goal - reserved - investTotal) }, budgets }],
  }];
  const nextStart = `${addMonths(ym, 1)}-01`, pre = addDays(L.north, -1);
  if (nextStart <= pre) periods.push({
    id: `${nextStart.slice(0, 7)}-before-northwind`, label: `${md(nextStart)} – ${md(pre)}`, start: nextStart, end: pre, cashGoal: null,
    note: `A spending plan until Northwind starts on ${mdy(L.north)}: its budgets follow the offer’s living costs before work starts.`,
    opening: null, incoming: [], weights: Object.fromEntries(Object.entries(living.preStart).filter(([, v]) => v > 0)),
    plans: [{ at: nextStart, budgets: {} }], follow: { decision: SIM_ID, option: 'northwind' }, edited: [],
  });
  docs['budgets/periods'] = { savedAt, plan: { note: 'Budget periods. Edit on the Budget page.', periods } };

  const readOn = addDays(T, -35), KIND = { restaurants: 'dining', groceries: 'groceries', travel: 'flights' };
  docs['profile/rewards'] = { note: 'Points balances read off the apps, and travel credits.', programs: [
    { id: 'chase', name: 'Chase Ultimate Rewards', unit: 'points', card: ACC.csp.id, earn: 'chase-sapphire-preferred', cents: 1.25, how: 'through Chase Travel', transfer: { cents: 2, source: 'an outside valuation' },
      readings: [{ on: readOn, balance: 48210, pending: 0, by: 'you' }] }],
    credits: [{ id: 'delta-demo', name: 'Delta eCredit', airline: 'Delta', amount: 312.4, travelBy: addDays(T, 50), traveler: 'Jordan Avery', note: 'From a flight Jordan changed.' }] };
  docs['imports/rewards'] = { at: now, from: addDays(T, -120), rows: G.tx.filter(t => t.account === ACC.csp.id && t.date >= addDays(T, -120))
    .map(t => ({ id: t.id, date: t.date, card: t.account, name: t.name, amount: t.amount, pending: !!t.pending, cls: KIND[t.key] || 'other' })).sort((a, b) => (a.date < b.date ? 1 : -1)) };

  const hoursBack = h => new Date(Date.parse(now) - h * 3600e3).toISOString(), conn = (id, institution, list, h) => ({ id, via: 'plaid', institution, accounts: list.map(x => ({ id: x.id, name: x.name })), bankAt: hoursBack(h), checkedAt: hoursBack(0.1), arriving: false, state: 'ok', error: null, problems: [], consentEnds: null });
  docs['imports/connections'] = { at: now, connections: [conn('demo-ally', 'Ally', [ACC.chk, ACC.sav], 3), conn('demo-amex', 'American Express', [ACC.amex], 5), conn('demo-chase', 'Chase', [ACC.csp], 4), conn('demo-fidelity', 'Fidelity', [ACC.brk, ACC.roth], 20)] };

  return { docs, series, day: T };
}

function writes(T) {
  const at = h => new Date(Date.now() - h * 3600e3).toISOString();
  return {
    pending: [{ id: 'dmp1', at: at(2), app: 'Claude', tool: 'set_bill_price', title: 'Spotify Premium Student is $6.99 a month now', status: 'pending', args: { bill: 'dm-spotify', amount: 6.99, why: 'The last charge was a dollar more than the bills list says.' }, detail: ['Was $5.99 on the bills list; the last charge was $6.99.', 'Applies from the next bill.'] }],
    decided: [],
    changes: [
      { id: 'dmc1', at: at(5), app: 'Claude', tool: 'add_event', title: 'Added “Montreal” to planned expenses', proposal: null, undone_at: null },
      { id: 'dmc2', at: at(30), app: 'Claude', tool: 'add_note', title: 'Noted the Fieldstone recruiter call on Northwind vs. Fieldstone', proposal: null, undone_at: null },
    ],
  };
}

const META = '_demo', VERSION = '_version', WRITES = '_writes', BUILDING = '_building', SERIES_PART_ROWS = 400;
const isDoc = key => !/^_|^series\//.test(key);
const parse = (t, dflt) => { try { return JSON.parse(t); } catch (e) { return dflt; } };
const put = (key, body, savedAt) => ({ key, body, savedAt: savedAt || null });
const jsonOf = v => JSON.stringify(v, null, 2) + '\n';
const seriesParts = (name, rows) => { const out = []; for (let i = 0, n = 0; i < Math.max(1, rows.length); i += SERIES_PART_ROWS, n++) out.push(put(`series/${name}/${String(n).padStart(3, '0')}`, JSON.stringify(rows.slice(i, i + SERIES_PART_ROWS)))); return out; };

class D1Table {
  constructor(db) { this.db = db; }
  async get(key) { const r = await this.db.prepare('SELECT body, saved_at FROM demo_docs WHERE key = ?1').bind(key).first(); return r ? { body: r.body, savedAt: r.saved_at || null } : null; }
  async all() { return ((await this.db.prepare('SELECT key, body FROM demo_docs ORDER BY key').all()).results) || []; }
  async write(stmts, when) {
    const up = bound(this.db, bind => `INSERT INTO demo_docs (key, body, saved_at, updated_at) SELECT ${bind(VERSION)}, json_object('id', ${bind(JR.newId())}, 'n', 1), NULL, ${bind(new Date().toISOString())} WHERE ${when ? when(bind) : 'true'} ON CONFLICT(key) DO UPDATE SET body = json_set(demo_docs.body, '$.n', json_extract(demo_docs.body, '$.n') + 1)`);
    const r = await this.db.batch([up, ...stmts, this.db.prepare('SELECT body FROM demo_docs WHERE key = ?1').bind(VERSION)]);
    const [now] = r[r.length - 1].results;
    return { results: r.slice(1, -1), at: JR.versionOf(now && parse(now.body, null)) };
  }
  async replace(prefix, rows) {
    const now = new Date().toISOString(), drop = prefix === '' ? [this.db.prepare('DELETE FROM demo_docs')] : prefix ? [this.db.prepare("DELETE FROM demo_docs WHERE key LIKE ?1 ESCAPE '\\'").bind(prefix + '%')] : [];
    return (await this.write(drop.concat(rows.map(r => this.db.prepare('INSERT INTO demo_docs (key, body, saved_at, updated_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(key) DO UPDATE SET body = excluded.body, saved_at = excluded.saved_at, updated_at = excluded.updated_at').bind(r.key, r.body, r.savedAt, now))))).at;
  }
  async swap(row, ifMatch) {
    const { results: [put], at } = await this.write([this.db.prepare('INSERT INTO demo_docs (key, body, saved_at, updated_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(key) DO UPDATE SET body = excluded.body, saved_at = excluded.saved_at, updated_at = excluded.updated_at WHERE demo_docs.saved_at = ?5 OR demo_docs.saved_at IS NULL').bind(row.key, row.body, row.savedAt, new Date().toISOString(), ifMatch || null)], JR.namesVersion('demo_docs', row.key, ifMatch || null));
    return { ok: !!(put.meta && put.meta.changes), at };
  }
  async swapTogether(rows) {
    const { results: [saved] } = await this.write([saveIfAsRead(this.db, 'demo_docs', rows, new Date().toISOString())], bind => stillAsRead('demo_docs', rows, bind));
    return !!(saved.meta && saved.meta.changes);
  }
  async remove(key) { await this.write([this.db.prepare('DELETE FROM demo_docs WHERE key = ?1').bind(key)]); }
  async claim(day) {
    const r = await this.db.prepare("INSERT INTO demo_docs (key, body, saved_at, updated_at) VALUES (?1, ?2, NULL, ?3) ON CONFLICT(key) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at WHERE demo_docs.updated_at < ?4")
      .bind(BUILDING, day, new Date().toISOString(), new Date(Date.now() - 20e3).toISOString()).run();
    return !!(r.meta && r.meta.changes);
  }
}

class DemoStore {
  constructor(table, today) { this.table = table; this.today = today; }
  get demo() { return true; }
  async journal() { const r = await this.table.get(VERSION), J = r && parse(r.body, null); return J ? Object.assign(J, { at: null }) : null; }
  async hubAt() { return JR.versionOf(await this.journal()); }
  async current() { const m = await this.table.get(META); return !!m && (parse(m.body, {}) || {}).day === this.today; }
  async ready(fresh) {
    if (!fresh && (await this.current())) return;
    if (!fresh && !(await this.table.claim(this.today))) {
      for (let k = 0; k < 12 && !(await this.current()); k++) await new Promise(r => setTimeout(r, 400));
      return;
    }
    await this.table.replace('', rowsOf(this.today));
  }
  async getDoc(key) { if (!isDoc(key)) return null; const r = await this.table.get(key); return r ? { text: r.body, savedAt: r.savedAt } : null; }
  async putDoc(key, text, o) {
    o = o || {};
    const row = put(key, text, (parse(text, {}) || {}).savedAt);
    if (o.guard) {
      const saved = await this.table.swap(row, o.ifMatch);
      return saved.ok ? { ok: true, at: saved.at } : { conflict: ((await this.getDoc(key)) || { savedAt: null }).savedAt };
    }
    const at = await this.table.replace(null, [row]);
    if (key === 'budgets/txn-overrides') await this.relabel(text);
    return { ok: true, at };
  }
  async saveDocsTogether(rows) {
    return (await this.table.swapTogether(rows)) ? { ok: true } : { conflict: true };
  }
  async relabel(text) {
    const D = build(this.today, (parse(text, {}) || {}).overrides || {});
    await this.table.replace(null, [put('imports/review', jsonOf(D.docs['imports/review']))]);
    for (const name of ['transactions', 'daily', 'actuals']) await this.table.replace(`series/${name}/`, seriesParts(name, D.series[name]));
  }
  async deleteDoc(key) { await this.table.remove(key); }
  async series(name) { return [].concat(...(await this.table.all()).filter(r => r.key.startsWith(`series/${name}/`)).map(r => parse(r.body, []))); }
  async seriesQuery(name, q) { return queryRows(name, await this.series(name), q); }
  async docKeys() { return (await this.table.all()).map(r => r.key).filter(isDoc); }
  async getDocs(keys, prefix) {
    return Object.fromEntries((await this.table.all()).filter(r => isDoc(r.key) && (keys ? keys.includes(r.key) : prefix ? r.key.startsWith(prefix) : true)).map(r => [r.key, r.body]));
  }
  async taxYears() { return (await this.docKeys()).map(k => (k.match(/^taxes\/(\d{4})\/inputs$/) || [])[1]).filter(Boolean).sort(); }
  async decisionExists(id) { const k = await this.docKeys(); return k.includes(`decision/${id}`) || k.includes(`plan/${id}`); }
  async decisionHas(id, what) { return what === 'file' ? !!(await this.getDoc(`decision/${id}`)) : false; }
  async takenIds() { return [...new Set((await this.docKeys()).filter(k => /^(decision|plan)\//.test(k)).map(k => k.split('/')[1]))]; }
  async revisions() { return []; }
  async lastPull() { return { state: 'done', result: null, checked_at: new Date(Date.now() - 4 * 60e3).toISOString() }; }
  async writes() { const r = await this.table.get(WRITES); return (r && parse(r.body, null)) || { pending: [], decided: [], changes: [] }; }
  async decideWrite(kind, id, act) {
    const W = await this.writes(), now = new Date().toISOString();
    if (kind === 'proposals') {
      const i = W.pending.findIndex(p => p.id === id);
      if (i < 0) return false;
      const [p] = W.pending.splice(i, 1);
      W.decided.unshift(Object.assign(p, { status: act === 'apply' ? 'applied' : 'discarded', decided_at: now }));
      if (act === 'apply') W.changes.unshift({ id: id + 'c', at: now, app: p.app, tool: p.tool, title: p.title, proposal: id, undone_at: null });
    } else {
      const c = W.changes.find(x => x.id === id);
      if (!c || c.undone_at) return false;
      c.undone_at = now;
    }
    await this.table.replace(null, [put(WRITES, JSON.stringify(W))]);
    return true;
  }
}
function rowsOf(today) {
  const D = build(today);
  return Object.entries(D.docs).map(([k, v]) => put(k, typeof v === 'string' ? v : jsonOf(v), v && v.savedAt))
    .concat(...Object.entries(D.series).map(([k, v]) => seriesParts(k, v)))
    .concat([put(WRITES, JSON.stringify(writes(today))), put(VERSION, JSON.stringify({ id: JR.newId(), n: 0 })), put(META, JSON.stringify({ day: today, builtAt: new Date().toISOString() }))]);
}
const storeOn = (db, today) => new DemoStore(new D1Table(db), today);

class TabTable {
  constructor(storage) { this.storage = storage; this.rows = new Map(); for (const k of this.saved()) this.rows.set(k.slice(TAB.length), parse(storage.getItem(k), null)); }
  saved() { const out = []; for (let i = 0; i < this.storage.length; i++) { const k = this.storage.key(i); if (k.startsWith(TAB)) out.push(k); } return out; }
  keep(key) {
    try { if (this.rows.has(key)) this.storage.setItem(TAB + key, JSON.stringify(this.rows.get(key))); else this.storage.removeItem(TAB + key); } catch (e) { this.full = true; }
  }
  async get(key) { return this.rows.get(key) || null; }
  async all() { return [...this.rows].map(([key, r]) => ({ key, body: r.body })).sort((a, b) => (a.key < b.key ? -1 : 1)); }
  bump() {
    const r = this.rows.get(VERSION), J = (r && parse(r.body, null)) || { id: JR.newId(), n: 0 };
    this.rows.set(VERSION, { body: JSON.stringify({ id: J.id, n: J.n + 1 }), savedAt: null });
    this.keep(VERSION);
  }
  at() { return JR.versionOf(parse(this.rows.get(VERSION).body, null)); }
  async replace(prefix, rows) {
    this.bump();
    if (prefix != null) for (const k of [...this.rows.keys()]) if (k.startsWith(prefix)) { this.rows.delete(k); this.keep(k); }
    for (const r of rows) { this.rows.set(r.key, { body: r.body, savedAt: r.savedAt }); this.keep(r.key); }
    return this.at();
  }
  async swap(row, ifMatch) {
    const cur = this.rows.get(row.key);
    if (cur && cur.savedAt && cur.savedAt !== ifMatch) return { ok: false };
    return { ok: true, at: await this.replace(null, [row]) };
  }
  async swapTogether(rows) {
    if (rows.some(r => (this.rows.has(r.key) ? this.rows.get(r.key).body : null) !== r.was)) return false;
    await this.replace(null, rows.map(r => put(r.key, r.text, (parse(r.text, {}) || {}).savedAt)));
    return true;
  }
  async remove(key) { this.bump(); this.rows.delete(key); this.keep(key); }
  async claim() { return true; }
}
const TAB = 'pepper-demo:';
const storeInTab = (storage, today) => new DemoStore(new TabTable(storage), today);

const isOn = request => /(?:^|;\s*)pepper-demo=1(?:;|$)/.test(request.headers.get('Cookie') || '');

module.exports = { build, timeline, writes, DemoStore, storeOn, storeInTab, isOn, SIM_ID, FLOW_ID };
