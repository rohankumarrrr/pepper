(function (root) {
'use strict';

const Tax = typeof module !== 'undefined' && module.exports && typeof require === 'function' ? require('./tax.js') : root.Tax;
const Ev = typeof module !== 'undefined' && module.exports && typeof require === 'function' ? require('./events.js') : root.Events;
const { TAX, progressive, nyTax, k401Limit, limit415, hsaLimit, annualTax, investRates, iraRoute, ownRate } = Tax;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ym = (y, m) => y * 12 + (m - 1);
const ymOf = s => { const p = String(s).split('-').map(Number); return ym(p[0], p[1]); };
const yOf = i => Math.floor(i / 12);
const mOf = i => (i % 12) + 1;
const monthLabel = i => MONTHS[i % 12] + ' ' + yOf(i);
const ymStr = i => yOf(i) + '-' + String(mOf(i)).padStart(2, '0');
const daysIn = i => new Date(Date.UTC(yOf(i), mOf(i), 0)).getUTCDate();
const dayNum = (y, m, d) => Date.UTC(y, m - 1, d) / 86400000;
function parseD(s) { const p = String(s).split('-').map(Number); return { y: p[0], m: p[1], d: p[2] || 1, i: ym(p[0], p[1]), dn: dayNum(p[0], p[1], p[2] || 1) }; }
const pad2 = n => String(n).padStart(2, '0');
const addMonths = (dateStr, months) => { const d = parseD(dateStr); const i = d.i + months; return yOf(i) + '-' + pad2(mOf(i)) + '-' + pad2(d.d); };
const clone = o => JSON.parse(JSON.stringify(o));
const round10 = v => Math.round(v / 10) * 10;

const CATS = [
  ['rent', 'Rent & utilities'], ['restaurants', 'Restaurants'], ['groceries', 'Groceries'],
  ['nightlife', 'Night life'], ['wellness', 'Wellness'], ['gas', 'Gas'], ['commute', 'Transit & rides'],
  ['gym', 'Gym'], ['selfCare', 'Haircuts & grooming'], ['other', 'Other necessities'], ['clothes', 'Shopping'],
  ['subscriptions', 'Subscriptions'], ['software', 'Software & AI'],
];
const sumCats = o => CATS.reduce((a, [k]) => a + (+o[k] || 0), 0);

const GLOBAL_DEFAULTS = {
  q4Monthly: 0, q4Events: [], cashApy: 3, investReturn: 5, bracketIndex: 2.5, iraAnnual: 7500,
  rsuHandling: 'sell', divYield: 1.3, retireTaxRate: 22, housing: null, fire: { multiple: 25 },
  strategy: { cashMode: 'months', cashMonths: 6, cashFixed: 30000, retire: 'pct', retirePct: 10, surplus: 'taxable', pauseNegative: 'off' },
};
const CITY = { lunches: 21, lunchPrice: 18, dinners: 20, dinnerPrice: 32, socialRidesPerWeek: 4, fare: 3, weeklyCapRides: 12, rideshare: 90 };
const CITIES = {
  nyc: { name: 'NYC', full: 'New York', workState: 'NY', officeCosts: true },
  seattle: { name: 'Seattle', full: 'Seattle', workState: 'WA', officeCosts: false,
    housing: { type: 'br1', roommates: 0, growth: 5, rentsYear: 2026, rents: { studio: 1600, br1: 2050, br2: 2800, br3: 3600 }, utilities: { studio: 140, br1: 170, br2: 220, br3: 280 } } },
  austin: { name: 'Austin', full: 'Austin', workState: 'TX', officeCosts: false,
    housing: { type: 'br1', roommates: 0, growth: 3, rentsYear: 2026, rents: { studio: 1300, br1: 1600, br2: 2100, br3: 2700 }, utilities: { studio: 130, br1: 160, br2: 210, br3: 260 } } },
  other: { name: 'Another city', full: 'another city', workState: null, officeCosts: false },
};
const cityOf = O => (O.city === 'other' && O.place ? Object.assign({}, CITIES.other, { name: O.place, full: O.place }) : CITIES[O.city || 'nyc']);
const typedRate = O => O.stateTaxPct != null && O.stateTaxPct !== '';
const workStateOf = O => (typedRate(O) || O.city === 'other' ? ownRate(O.stateTaxPct) : cityOf(O).workState);
const moveMonth = O => (O.moveOn === 'start' ? String(O.start).slice(0, 7) : O.moveOn || null);
const livesAtHome = O => !moveMonth(O) || moveMonth(O) > String(O.start).slice(0, 7);
const NO_HOUSING = { housing: null };
const homeOf = (plan, key) => (plan.options[key].housing ? plan.options[key] : plan.options[key].city === 'other' ? NO_HOUSING : plan.global);
const APT_TYPES = [['studio', 'Studio'], ['br1', '1BR'], ['br2', '2BR'], ['br3', '3BR']];
const DEFAULT_ROOMMATES = { studio: 0, br1: 0, br2: 1, br3: 2 };
const EQUAL_QUARTERLY = Array(16).fill(6.25);

const isNamed = (O, employer) => String(O.name || '').toLowerCase().includes(String(employer).toLowerCase());
const paysBack = (plan, key, employer) => !employer || isNamed(plan.options[key], employer) || !Object.values(plan.options).some(O => isNamed(O, employer));
const appliesTo = (e, key) => e.applies === 'all' || e.applies === 'both' || e.applies === key || (Array.isArray(e.applies) && e.applies.includes(key));

const isTaxed = p => p.withheldPct != null && p.withheldPct !== '';
const CHARGED_EARLY_DAYS = 5;
const oneTimePayments = O => (O.perks || []).map((p, k) => ({ p, k })).filter(({ p }) => p.kind === 'oneTime' && p.date).map(({ p, k }) => {
  const amount = +p.amount || 0, wages = isTaxed(p) ? amount / (1 - p.withheldPct / 100) : 0;
  return { id: `perk-${k}`, label: p.label, date: p.date, amount, kind: 'in', applies: 'all', wages, withheld: isTaxed(p) ? wages - amount : 0 };
});

const budget = () => (typeof module !== 'undefined' && module.exports && typeof require === 'function' ? require('./budget.js') : root.Budget);
const billStep = f => {
  const e = budget().BILL_EVERY[String(f || '').toLowerCase()];
  return e ? (e[1] === 'd' ? { d: e[0] } : { m: e[0] }) : null;
};

function shareTaxByMonth(Y, yr, t, pretax, idx, s125, workState, withheld) {
  const reg = r => r.salary + (r.perkWages || 0), lump = r => Math.max(0, r.wages - reg(r)), sum = (rows, f) => rows.reduce((a, r) => a + f(r), 0);
  const regW = sum(yr, reg), inCity = yr.filter(r => r.inCity);
  const base = annualTax(Y, regW, Math.min(pretax, regW), regW > 0 ? sum(inCity, reg) / regW : 0, idx, s125, workState);
  for (const r of yr) { r.taxReg = 0; r.taxLump = 0; }
  const put = (amount, tries) => {
    if (Math.abs(amount) < 1e-9) return;
    for (const [rows, w, field] of tries) { const W = sum(rows, w); if (W > 0) { for (const r of rows) r[field] += amount * w(r) / W; return; } }
  };
  for (const c of ['fed', 'ss', 'med', 'ny', 'sdi']) { put(base[c], [[yr, reg, 'taxReg']]); put(t[c] - base[c], [[yr, lump, 'taxLump'], [yr, reg, 'taxReg']]); }
  put(base.nyc, [[inCity, reg, 'taxReg'], [yr, reg, 'taxReg']]); put(t.nyc - base.nyc, [[inCity, lump, 'taxLump'], [inCity, reg, 'taxReg'], [yr, lump, 'taxLump'], [yr, reg, 'taxReg']]);
  put(-withheld, [[yr, lump, 'taxLump'], [yr, reg, 'taxReg']]);
  for (const r of yr) r.tax = r.taxReg + r.taxLump;
}

const withoutGrowth = O => Object.assign({}, O, {
  pay: Object.assign({}, O.pay, { raise: 0, levels: payLevels(O).slice(0, 1).map(L => ({ name: L.name, base: L.base, raise: 0, refresh: 0 })) }),
  equity: O.equity ? Object.assign({}, O.equity, { refresh: null }) : null,
});
function payLevels(O) {
  const P = O.pay || {};
  const src = Array.isArray(P.levels) && P.levels.length ? P.levels : [{ name: P.title || 'Base pay', base: P.base }];
  const out = [];
  let prev = O.start;
  for (let k = 0; k < src.length; k++) {
    const L = src[k];
    let date;
    if (k === 0) date = O.start;
    else if (L.enabled === false) break;
    else if (L.date) date = L.date;
    else if (L.after != null && L.after !== '' && L.after !== 'off' && isFinite(+L.after)) date = addMonths(prev, Math.round(+L.after * 12));
    else break;
    out.push({ name: L.name || 'Level ' + (k + 1), base: +L.base, date, raise: L.raise != null ? +L.raise || 0 : +P.raise || 0, grant: +L.grant || 0, refresh: +L.refresh || 0 });
    prev = date;
  }
  return out;
}
function payRate(levels) {
  const L = levels.map(l => ({ base: l.base, dn: parseD(l.date).dn, g: 1 + l.raise / 100 }));
  return dn => {
    let k = L.length - 1;
    while (k > 0 && dn < L[k].dn) k--;
    const years = Math.max(0, Math.floor((dn - L[k].dn) / 365.25));
    return L[k].base * Math.pow(L[k].g, years);
  };
}
function salaryForMonth(i, startDn, rate) {
  let sum = 0;
  const y = yOf(i), m = mOf(i), n = daysIn(i);
  for (let d = 1; d <= n; d++) {
    const dn = dayNum(y, m, d);
    if (dn >= startDn) sum += rate(dn) / 365;
  }
  return sum;
}

const grantMonth = (d, day) => (day ? (d.d < day ? ym(d.y, d.m) : ym(d.y, d.m) + 1) : ym(d.y, d.m));
function vestScheduleLabel(pcts, every) {
  const byYear = [];
  pcts.forEach((pct, k) => {
    const y = Math.floor(((k + 1) * every - 1) / 12);
    byYear[y] = (byYear[y] || 0) + (+pct || 0);
  });
  return byYear.map(v => Math.round(v || 0)).join('/');
}
function rsuGrants(O, horizon) {
  const E = O.equity, levels = payLevels(O), day = +E.grantDay || 0;
  const gm = s => grantMonth(parseD(s), day);
  const grants = [{ label: 'New-hire grant', kind: 'newHire', gcd: gm(O.start), value: +E.newHire || 0, level: levels[0].name }];
  const R = E.refresh;
  if (R) {
    const post = R.afterPromotion !== false, delay = R.delayMonths != null ? +R.delayMonths : 12;
    const lv = levels.map((L, k) => ({ name: L.name, i: k ? ymOf(L.date) : -Infinity, gi: k ? gm(L.date) : null, refresh: L.refresh }));
    for (let Y = +R.startYear; Y <= horizon; Y++) {
      const gcd = ym(Y, +R.month);
      if (gcd <= grants[0].gcd) continue;
      let k = lv.length - 1;
      while (k > 0 && gcd < lv[k].i) k--;
      const value = k === 0 ? lv[0].refresh : (post && gcd >= lv[k].gi + delay ? lv[k].refresh : 0);
      if (value > 0) grants.push({ label: 'Refresh ' + Y + ' (' + lv[k].name + ')', kind: 'refresh', gcd, value, level: lv[k].name });
    }
  }
  levels.forEach((L, k) => { if (k && L.grant > 0) grants.push({ label: L.name + ' promotion grant', kind: 'promo', gcd: gm(L.date), value: L.grant, level: L.name }); });
  return grants.filter(g => g.gcd <= ym(horizon, 12));
}
function rsuVests(O, horizon) {
  const E = O.equity, g = (+E.priceGrowth || 0) / 100, every = +E.vestEveryMonths || 3, endI = ym(horizon, 12);
  const pcts = Array.isArray(E.vestPcts) && E.vestPcts.length ? E.vestPcts : EQUAL_QUARTERLY;
  const refPcts = Array.isArray(E.refreshVestPcts) && E.refreshVestPcts.length ? E.refreshVestPcts : pcts;
  const refEvery = +E.refreshVestEveryMonths || every;
  const map = new Map(), grants = rsuGrants(O, horizon).map(gr => {
    const useRefresh = gr.kind !== 'newHire';
    const gPcts = useRefresh ? refPcts : pcts, gEvery = useRefresh ? refEvery : every;
    const byYear = {};
    let vested = 0, unvested = 0;
    gPcts.forEach((pct, k) => {
      const i = gr.gcd + gEvery * (k + 1);
      const v = gr.value * pct / 100 * Math.pow(1 + g, gEvery * (k + 1) / 12);
      map.set(i, (map.get(i) || 0) + v);
      if (i <= endI) { vested += v; byYear[yOf(i)] = (byYear[yOf(i)] || 0) + v; }
      else unvested += v;
    });
    return Object.assign({}, gr, { vestPcts: gPcts.slice(), vestEveryMonths: gEvery, schedule: vestScheduleLabel(gPcts, gEvery), vested, unvested, byYear });
  });
  return { map, grants };
}

function housingRent(G, y, rentOnly) {
  const H = G.housing;
  if (!H || !H.rents) return null;
  const type = H.type in H.rents ? H.type : Object.keys(H.rents)[0];
  const people = 1 + Math.max(0, Math.min(3, Math.round(+H.roommates || 0)));
  const unit = +H.rents[type] * Math.pow(1 + (+H.growth || 0) / 100, y - (+H.rentsYear || 2026)) + (rentOnly ? 0 : +(H.utilities || {})[type] || 0);
  return round10(unit / people);
}
function officeDerived(office, city) {
  const C = Object.assign({}, CITY, city || {});
  const days = Math.max(0, Math.min(5, +office.days || 0)), perMonth = days * 52 / 12;
  return {
    days, perMonth,
    homeCommute: round10(perMonth * (+office.homeRoundTrip || 0)),
    cityRestaurants: round10(Math.max(0, C.lunches - (office.freeLunch === false ? 0 : perMonth)) * C.lunchPrice + C.dinners * C.dinnerPrice),
    cityCommute: round10(Math.min(C.weeklyCapRides, C.socialRidesPerWeek + 2 * days) * C.fare * 52 / 12 + C.rideshare),
  };
}
function cityProfile(O, y) {
  const N = (O.expenses || {}).city || {}, keys = Object.keys(N);
  if (!keys.length || !keys.every(k => /^\d{4}$/.test(k))) return N;
  const ys = keys.map(Number).sort((a, b) => a - b);
  return N[Math.min(Math.max(y, ys[0]), ys[ys.length - 1])];
}
function profileFor(plan, key, kind, y) {
  const O = plan.options[key], G = plan.global, X = O.expenses || {};
  let prof;
  const derived = {};
  if (kind === 'city') {
    prof = Object.assign({}, cityProfile(O, y));
    const r = housingRent(homeOf(plan, key), y);
    if (r != null) { prof.rent = r; derived.rent = 'Set by Housing'; }
  } else prof = Object.assign({}, X[kind] || X.home || {});
  if (O.office) {
    const d = officeDerived(O.office, G.city);
    if (kind === 'home' && O.office.homeRoundTrip != null) { prof.commute = d.homeCommute; derived.commute = 'Set by office days'; }
    if (kind === 'city' && cityOf(O).officeCosts) {
      prof.commute = d.cityCommute; derived.commute = 'Set by office days';
      if (O.office.freeLunch !== false) { prof.restaurants = d.cityRestaurants; derived.restaurants = 'Set by office days'; }
    }
  }
  return { prof, derived };
}

function costsYear(plan, key) {
  const G = plan.global, O = plan.options[key] || {}, N = (O.expenses || {}).city || {};
  const ys = Object.keys(N).filter(k => /^\d{4}$/.test(k)).map(Number);
  return +G.costsYear || (ys.length ? Math.min(...ys) : +O.costsYear || parseD(G.asOf).y + 1);
}
function costsFor(plan, key, kind, y) {
  const r = profileFor(plan, key, kind, y), G = plan.global;
  const n = y - costsYear(plan, key), infl = G.inflateCosts ? (+G.bracketIndex || 0) / 100 : 0;
  if (n <= 0 || !infl) return Object.assign({ factor: 1 }, r);
  const f = Math.pow(1 + infl, n), prof = {};
  for (const [k, v] of Object.entries(r.prof)) prof[k] = k === 'rent' ? v : Math.round(+v * f * 100) / 100;
  return { prof, derived: r.derived, factor: f };
}

function cashTarget(plan, key, y) {
  const st = plan.global.strategy || {}, O = plan.options[key];
  if (st.cashMode === 'fixed') return +st.cashFixed || 0;
  return (+st.cashMonths || 0) * sumCats(costsFor(plan, key, moveMonth(O) ? 'city' : 'home', y).prof);
}
function megaBudget(plan, key, Y, tc, k401, match, ira, hsa) {
  const st = plan.global.strategy || {}, O = plan.options[key];
  if (!O.afterTax || st.retire === 'base') return 0;
  const room = Math.max(0, limit415(Y, +plan.global.bracketIndex || 0) - k401 - match);
  if (st.retire === 'max') return room;
  const want = (+st.retirePct || 0) / 100 * tc - k401 - match - ira - (hsa || 0);
  return Math.max(0, Math.min(room, want));
}

const premiumsPerMonth = H => (H.premiums || []).reduce((a, p) => a + (+p.perPaycheck || 0), 0) * (+H.paychecks || 24) / 12;
function hsaYear(H, Y, months, idx) {
  if (!H || !H.hsa || months <= 0) return { own: 0, employer: 0, limit: 0 };
  const limit = hsaLimit(Y, idx) * months / 12, employer = Math.min(limit, (+H.hsa.employer || 0) * months / 12);
  const own = H.hsa.max ? limit - employer : Math.min(Math.max(0, limit - employer), +H.hsa.annual || 0);
  return { own, employer, limit };
}
const STRATEGY_PRESETS = [
  { key: 'allcash', label: 'Keep everything in cash', s: { cashMode: 'months', cashMonths: 0, retire: 'base', surplus: 'cash' } },
  { key: 'fixed30max', label: '$30K cash, then max the mega backdoor', s: { cashMode: 'fixed', cashFixed: 30000, retire: 'max', surplus: 'taxable' } },
  { key: 'm6p10', label: '6 months of costs, then 10% of pay', s: { cashMode: 'months', cashMonths: 6, retire: 'pct', retirePct: 10, surplus: 'taxable' } },
  { key: 'm12max', label: '12 months of costs, then max the mega backdoor', s: { cashMode: 'months', cashMonths: 12, retire: 'max', surplus: 'taxable' } },
  { key: 'm6max', label: '6 months of costs, then max the mega backdoor', s: { cashMode: 'months', cashMonths: 6, retire: 'max', surplus: 'taxable' } },
];
const strategyKey = st => [st.cashMode, st.cashMode === 'fixed' ? +st.cashFixed : +st.cashMonths, st.retire, st.retire === 'pct' ? +st.retirePct : '', st.surplus, st.pauseNegative || 'off'].join('|');

const ASSUMPTION_KEYS = { investReturn: 'investReturn', cashApy: 'cashApy', divYield: 'divYield', bracketIndex: 'inflation', retireTaxRate: 'retireTaxRate', iraAnnual: 'iraAnnual' };
function applyAssumptions(global, defaults, assumptions) {
  const g = Object.assign({}, global), d = defaults || {};
  if (!assumptions) return g;
  for (const [k, a] of Object.entries(ASSUMPTION_KEYS)) {
    if (assumptions[a] == null) continue;
    if (g[k] == null || +g[k] === +d[k]) g[k] = +assumptions[a];
  }
  return g;
}

function effectiveHorizon(plan) {
  const G = plan.global;
  return +(G.horizonFixed || G.horizon);
}

function normalize(plan) {
  const p = clone(plan);
  p.global = Object.assign(clone(GLOBAL_DEFAULTS), p.global || {});
  p.global.strategy = Object.assign(clone(GLOBAL_DEFAULTS.strategy), p.global.strategy || {});
  p.events = p.events || [];
  for (const O of Object.values(p.options || {})) {
    O.perks = O.perks || [];
    O.moveIn = O.moveIn || {};
    O.expenses = O.expenses || {};
    if (O.equity && O.equity.kind === 'rsu') {
      if (O.equity.refreshVestPcts == null) { delete O.equity.refreshVestPcts; delete O.equity.refreshVestEveryMonths; }
      else if (Array.isArray(O.equity.refreshVestPcts) && O.equity.refreshVestPcts.every(v => v !== '' && v != null && isFinite(+v))) O.equity.refreshVestPcts = O.equity.refreshVestPcts.map(Number);
      if (O.equity.refreshVestEveryMonths == null || O.equity.refreshVestEveryMonths === '') delete O.equity.refreshVestEveryMonths;
      else if (isFinite(+O.equity.refreshVestEveryMonths)) O.equity.refreshVestEveryMonths = +O.equity.refreshVestEveryMonths;
    }
  }
  return p;
}
function validate(plan) {
  const errs = [], isDate = s => /^\d{4}-\d{2}(-\d{2})?$/.test(String(s || '')), num = v => v !== '' && v != null && isFinite(+v);
  const isDay = s => { const t = Date.parse(`${s}T00:00:00Z`); return isFinite(t) && new Date(t).toISOString().slice(0, 10) === s; };
  const G = plan.global || {}, keys = Object.keys(plan.options || {});
  if (!isDate(G.asOf)) errs.push('global.asOf must be a date (YYYY-MM-DD): the day your balances are from.');
  if (!num(G.horizon)) errs.push('global.horizon must be a year: the end of the comparison window.');
  if (!num(G.birthYear)) errs.push('global.birthYear is needed for ages and the worth-at-59 projection.');
  for (const k of ['cash', 'roth', 'brokerage', 'k401']) if (!num(G[k])) errs.push(`global.${k} must be a number (today's balance).`);
  if (G.growth != null && !['assumed', 'none'].includes(G.growth)) errs.push('global.growth must be "assumed", or "none" to leave out every promotion, raise and refresher.');
  if (keys.length < 1) errs.push('A simulation needs at least one option.');
  for (const key of keys) {
    const O = plan.options[key], at = `options.${key}`;
    if (!/^[a-z][a-zA-Z0-9]*$/.test(key)) errs.push(`${at}: option keys are letters and digits, starting lowercase.`);
    if (!O.name) errs.push(`${at}.name is missing.`);
    if (!isDate(O.start)) errs.push(`${at}.start must be a date (YYYY-MM-DD).`);
    const P = O.pay || {}, lv = Array.isArray(P.levels) ? P.levels : null;
    if (lv ? !lv.length || !num(lv[0].base) : !num(P.base)) errs.push(`${at}.pay needs a base salary (pay.base, or pay.levels[0].base).`);
    if (lv) lv.slice(1).forEach((L, k) => {
      if (L.date && !isDate(L.date)) errs.push(`${at}.pay.levels.${k + 1}.date must be a date.`);
      if ((L.date || L.after != null) && !num(L.base)) errs.push(`${at}.pay.levels.${k + 1}.base is missing.`);
    });
    if (O.moveOn != null && O.moveOn !== 'start' && !isDate(O.moveOn)) errs.push(`${at}.moveOn must be a month (YYYY-MM), "start" to move the month the job starts, or null to stay home.`);
    if (O.city != null && !Object.hasOwn(CITIES, O.city)) errs.push(`${at}.city must be one of ${Object.keys(CITIES).join(', ')}. Add a new city to CITIES in core/decision.js and its state's taxes to WORK_STATES in core/tax.js.`);
    else if (O.city === 'other') { if (!num(O.stateTaxPct)) errs.push(`${at}.stateTaxPct is missing: the state and city income tax in ${cityOf(O).full}, as a percent of pay (0 if there is none).`); }
    else if (cityOf(O).workState !== 'NY') {
      if (livesAtHome(O)) errs.push(`${at}.moveOn must be "start" or a month no later than it: a job in ${cityOf(O).full} is taxed as living there from the first day.`);
      if (G.housing && G.housing.rents && !O.housing) errs.push(`${at}.housing is missing: global.housing holds New York rents, so ${cityOf(O).full} needs its own.`);
    }
    if (O.housing && !(O.housing.rents && Object.values(O.housing.rents).every(num))) errs.push(`${at}.housing.rents must list monthly rents by apartment size.`);
    for (const f of ['signOnYear2', 'matchUpToPct']) if (O[f] != null && !num(O[f])) errs.push(`${at}.${f} must be a number.`);
    const X = O.expenses || {};
    if (!X.home) errs.push(`${at}.expenses.home is missing: monthly costs while you live at home.`);
    if (O.moveOn && !X.city) errs.push(`${at}.expenses.city is missing: monthly costs after the move.`);
    for (const [kind, prof] of Object.entries(X)) {
      const profs = kind === 'city' && Object.keys(prof).every(y => /^\d{4}$/.test(y)) ? Object.values(prof) : [prof];
      for (const pr of profs) for (const c of Object.keys(pr)) if (!CATS.some(([k]) => k === c)) errs.push(`${at}.expenses.${kind}: unknown category "${c}".`);
    }
    const E = O.equity;
    if (E) {
      if (E.kind === 'rsu') {
        if (!num(E.newHire)) errs.push(`${at}.equity.newHire must be the new-hire grant in dollars.`);
        if (E.vestPcts != null && (!Array.isArray(E.vestPcts) || !E.vestPcts.length || E.vestPcts.some(v => !num(v) || +v < 0))) errs.push(`${at}.equity.vestPcts must be a list of vesting percentages.`);
        if (E.refreshVestPcts != null && (!Array.isArray(E.refreshVestPcts) || !E.refreshVestPcts.length || E.refreshVestPcts.some(v => !num(v) || +v < 0))) errs.push(`${at}.equity.refreshVestPcts must be a list of vesting percentages.`);
        if (E.refreshVestEveryMonths != null && (!num(E.refreshVestEveryMonths) || +E.refreshVestEveryMonths <= 0)) errs.push(`${at}.equity.refreshVestEveryMonths must be a positive number of months.`);
      } else if (E.kind === 'options') { for (const f of ['options', 'strike', 'pref', 'fdShares']) if (!num(E[f])) errs.push(`${at}.equity.${f} must be a number.`); }
      else errs.push(`${at}.equity.kind must be "rsu" or "options".`);
    }
    for (const pk of O.perks || []) if (!['wage', 'commuter', 'oneTime', 'reimburse'].includes(pk.kind)) errs.push(`${at}.perks: kind must be "wage", "commuter", "oneTime" or "reimburse" (got "${pk.kind}").`);
    (O.perks || []).forEach((pk, i) => {
      const paid = `${at}.perks.${i}`;
      if (pk.kind !== 'oneTime' || (!pk.date && !isTaxed(pk))) return;
      if (!pk.date) errs.push(`${paid}.date is missing: withheldPct needs the day the payment lands, to tax it in that year.`);
      else if (!isDay(pk.date)) errs.push(`${paid}.date must be the day the payment lands (YYYY-MM-DD).`);
      if (!num(pk.amount) || +pk.amount < 0) errs.push(`${paid}.amount must be what lands that day, in dollars.`);
      if (isTaxed(pk) && !(num(pk.withheldPct) && +pk.withheldPct >= 0 && +pk.withheldPct <= 60)) errs.push(`${paid}.withheldPct must be the percent withheld for tax, from 0 to 60.`);
      if (pk.clawback && !(+pk.clawback.months > 0)) errs.push(`${paid}.clawback.months must be a number of months.`);
    });
    const HL = O.health;
    if (HL) {
      if (!Array.isArray(HL.premiums) || HL.premiums.some(p => !num(p.perPaycheck))) errs.push(`${at}.health.premiums: each needs perPaycheck, what a paycheck takes for it.`);
      if (HL.paychecks != null && !(+HL.paychecks > 0)) errs.push(`${at}.health.paychecks must be the number of paychecks a year.`);
      if (HL.hsa && !HL.hsa.max && HL.hsa.annual != null && HL.hsa.annual !== '' && !num(HL.hsa.annual)) errs.push(`${at}.health.hsa.annual must be your own contribution a year (or set max to true).`);
    }
  }
  (plan.events || []).forEach((e, k) => {
    if (!isDate(e.date)) errs.push(`events.${k} (${e.label || 'unnamed'}): date must be YYYY-MM.`);
    if (!num(e.amount)) errs.push(`events.${k} (${e.label || 'unnamed'}): amount must be a number (negative for a cost).`);
    const ok = e.applies === 'all' || e.applies === 'both' || keys.includes(e.applies) || (Array.isArray(e.applies) && e.applies.every(a => keys.includes(a)));
    if (!ok) errs.push(`events.${k} (${e.label || 'unnamed'}): applies must be "all", an option key, or a list of keys.`);
  });
  return errs;
}

function simulate(plan, key) {
  const G = plan.global, O = G.growth === 'none' ? withoutGrowth(plan.options[key]) : plan.options[key];
  const horizon = effectiveHorizon(plan), workState = workStateOf(O), move = moveMonth(O), paidMonthly = !!(O.pay || {}).monthly;
  const H = plan.handoff && plan.handoff[key] && plan.handoff[key].date ? plan.handoff[key] : null;
  const asOf = parseD(H ? H.opening.date : G.asOf), baseYear = asOf.y, firstYear = baseYear + 1;
  const firstI = ym(firstYear, 1), endI = ym(horizon, 12);
  const start = parseD(O.start);
  const workStartI = start.d <= 15 ? start.i : start.i + 1;
  const signOnI = workStartI;
  const moveI = move ? ymOf(move) : Infinity;
  const levels = payLevels(O), rate = payRate(levels);
  const E = O.equity || null, isRsu = !!E && E.kind === 'rsu';
  const rsu = isRsu ? rsuVests(O, horizon) : { map: new Map(), grants: [] };
  const perks = O.perks || [];
  const wagePerk = perks.filter(p => p.kind === 'wage'), oneTimePerk = perks.filter(p => p.kind === 'oneTime' && !p.date);
  const payments = oneTimePayments(O).filter(p => H || p.date > G.asOf);
  const backPerk = perks.filter(p => p.kind === 'reimburse'), backMap = new Map(), usedIn = new Map();
  const moveEnd = isFinite(moveI) ? `${yOf(moveI - 1)}-${pad2(mOf(moveI - 1))}-${pad2(daysIn(moveI - 1))}` : null;
  const billList = (plan.bills || []).filter(b => b && b.key && +b.amount > 0 && /^\d{4}-\d{2}-\d{2}$/.test(b.date || '')).map(b => Object.assign({ at: parseD(b.date), step: billStep(b.frequency) }, b, b.untilMove ? { until: [b.untilOwn, moveEnd].filter(Boolean).sort()[0] || null } : {}));
  const billAvgOf = b => (b.step ? +b.amount * (b.step.d ? 365 / 12 / b.step.d : 1 / b.step.m) : 0);
  const today = H ? parseD(H.start.date) : null;
  const running = b => {
    if (!today || !b.step) return false;
    const i = b.step.m ? b.at.i - b.step.m : b.at.i;
    return (b.step.m ? dayNum(yOf(i), mOf(i), Math.min(b.at.d, daysIn(i))) : b.at.dn - b.step.d) <= today.dn + CHARGED_EARLY_DAYS;
  };
  for (const b of billList) b.running = running(b);
  const billTimes = (b, i) => {
    const end = b.until ? parseD(b.until) : null, from = dayNum(yOf(i), mOf(i), 1), to = Math.min(from + daysIn(i) - 1, end ? end.dn : Infinity);
    if (!b.step || b.step.m) return (i >= b.at.i || b.running) && (b.step ? (i - b.at.i) % b.step.m === 0 : i === b.at.i) && dayNum(yOf(i), mOf(i), Math.min(b.at.d, daysIn(i))) <= to ? 1 : 0;
    const k0 = Math.max(b.running ? -Infinity : 0, Math.ceil((from - b.at.dn) / b.step.d)), k1 = Math.floor((to - b.at.dn) / b.step.d);
    return Math.max(0, k1 - k0 + 1);
  };
  const withBills = (prof, i) => {
    if (!billList.length) return prof;
    const due = {}, avg = {}, out = Object.assign({}, prof), last = dayNum(yOf(i), mOf(i), daysIn(i));
    for (const b of billList) {
      const n = billTimes(b, i); if (n) due[b.key] = (due[b.key] || 0) + n * +b.amount;
      if (!b.until || parseD(b.until).dn >= last - daysIn(i) + 1) avg[b.key] = (avg[b.key] || 0) + billAvgOf(b);
    }
    for (const k of new Set(Object.keys(avg).concat(Object.keys(due)))) out[k] = Math.max(0, (+prof[k] || 0) - (avg[k] || 0)) + (due[k] || 0);
    return out;
  };
  const addBack = (i, label, amount) => { if (amount > 0.005) { if (!backMap.has(i)) backMap.set(i, []); backMap.get(i).push({ label, amount, expense: true }); } };
  for (const e of plan.events || []) if (appliesTo(e, key) && e.reimbursed && +e.reimbursed.amount > 0 && paysBack(plan, key, e.reimbursed.from)) addBack(Math.max(signOnI, ymOf(e.date)), e.label, +e.reimbursed.amount);
  const commuterMonthly = perks.filter(p => p.kind === 'commuter').reduce((a, p) => a + (+p.monthly || 0), 0);
  const bonus = (O.pay || {}).bonus || null, bonusPct = bonus ? (+bonus.pct || 0) / 100 : 0, bonusMonth = bonus ? +bonus.month || 3 : 0;
  const HL = O.health || null, premMonthly = HL ? premiumsPerMonth(HL) : 0, premYear = HL ? +HL.year || start.y : 0;
  const premGrowth = G.inflateCosts ? (+G.bracketIndex || 0) / 100 : 0;
  const hsaFromI = HL && HL.hsa ? (start.d === 1 ? start.i : start.i + 1) : Infinity;
  const yearSalary = {};
  const salaryOfYear = Y => (yearSalary[Y] != null ? yearSalary[Y] : (yearSalary[Y] = Array.from({ length: 12 }, (_, k) => salaryForMonth(ym(Y, k + 1), start.dn, rate)).reduce((a, v) => a + v, 0)));

  const q4Months = H ? H.rest.months : Math.max(0, (dayNum(baseYear, 12, 31) - asOf.dn) / (365 / 12));
  const q4Events = H ? 0 : (G.q4Events || []).reduce((a, e) => a + (+e.amount || 0), 0);
  const q4Spend = H ? H.rest.living : +G.q4Monthly * q4Months;
  const startNW = H ? H.start.nw : +G.cash + +G.roth + +G.brokerage + +G.k401;
  const hI = H ? parseD(H.date).i : -Infinity, hFrac = H ? (daysIn(hI) - parseD(H.date).d + 1) / daysIn(hI) : 1;
  const leadOf = new Map(H ? H.lead.map(L => [ymOf(L.ym), L]) : []);

  const evMap = new Map(), preItems = [], beforePayday = new Map();
  const payday = i => budget().businessDayOnOrBefore(ymStr(i), daysIn(i));
  const place = (i, on, label, amount) => {
    if (!evMap.has(i)) evMap.set(i, []);
    evMap.get(i).push({ label, amount });
    if (paidMonthly && on < payday(i)) beforePayday.set(i, (beforePayday.get(i) || 0) + amount);
  };
  const notInTheStart = e => {
    const early = H && (H.early || {})[e.id], amount = !early ? +e.amount : +e.amount > 0 ? (early.paid[0].date < H.date ? 0 : +e.amount) : Ev.leftToPay(e, early, H.date);
    return !early ? e : amount ? Object.assign({}, e, { amount }) : null;
  };
  for (const e of (plan.events || []).concat(payments).map(notInTheStart)) {
    if (!e || !appliesTo(e, key)) continue;
    if (Array.isArray(e.payments) && e.payments.length) {
      for (const p of e.payments) {
        if (H && String(p.date).slice(0, 10) < H.date) continue;
        const i = ymOf(p.date);
        if (i < firstI) { preItems.push({ label: e.label, amount: +p.amount || 0 }); continue; }
        place(i, String(p.date), e.label, +p.amount || 0);
      }
      continue;
    }
    const n = Math.max(1, +e.months || 1), base = ymOf(e.date);
    for (let k = 0; k < n; k++) {
      const i = base + k;
      if (H && (k ? `${yOf(i)}-${pad2(mOf(i))}-01` : String(e.date).length === 7 ? e.date + '-01' : String(e.date).slice(0, 10)) < H.date) continue;
      if (i < firstI) { preItems.push({ label: e.label, amount: (+e.amount || 0) / n }); continue; }
      place(i, k ? ymStr(i) : String(e.date), e.label, (+e.amount || 0) / n);
    }
  }

  const rows = [];
  for (let i = firstI; i <= endI; i++) {
    if (i < hI) {
      const L = leadOf.get(i) || { living: 0, events: [], end: null };
      const ev = L.events || [];
      rows.push({ i, label: monthLabel(i), year: yOf(i), salary: 0, emplFrac: 0, inCity: false, living: +L.living || 0, rent: 0,
        signOn: 0, bonus: 0, rsu: 0, perkWages: 0, perkCommute: 0, perkOneTime: 0, moveIn: 0, premiums: 0, hsaMonth: false,
        events: ev, eventsNet: ev.reduce((a, e) => a + e.amount, 0), wages: 0, lead: L.end || null });
      continue;
    }
    const salary = salaryForMonth(i, start.dn, rate);
    const emplFrac = i < start.i ? 0 : i === start.i ? (daysIn(i) - start.d + 1) / daysIn(i) : 1;
    const inCity = i >= moveI;
    const prof = withBills(costsFor(plan, key, inCity ? 'city' : (i < workStartI ? 'preStart' : 'home'), yOf(i)).prof, i);
    const living = sumCats(prof);
    const signOn = (i === signOnI ? +O.signOn || 0 : 0) + (i >= signOnI + 12 && i < signOnI + 24 ? (+O.signOnYear2 || 0) / 12 : 0);
    const rsuV = rsu.map.get(i) || 0;
    let perkWages = wagePerk.reduce((a, p) => a + (+p.monthly || 0) * emplFrac, 0);
    const perkCommute = commuterMonthly ? Math.min(commuterMonthly, +prof.commute || 0) * emplFrac : 0;
    const backs = (backMap.get(i) || []).slice(), taxedBacks = [];
    for (const p of backPerk) {
      const amt = +p.amount || 0, every = Math.max(0, Math.round(+p.every || 0));
      const to = p.taxed ? taxedBacks : backs;
      if (!every) { if (i === signOnI && amt > 0.005) to.push({ label: p.label, amount: amt }); continue; }
      const stretch = `${yOf(i)}/${Math.floor((mOf(i) - 1) / every)}`, u = usedIn.get(p) || { stretch: null, used: 0 };
      if (u.stretch !== stretch) { u.stretch = stretch; u.used = 0; }
      const known = p.monthly != null || p.yearly != null, once = p.yearly && +p.yearly.month === mOf(i) ? +p.yearly.amount || 0 : 0;
      const claim = emplFrac <= 0 ? 0 : known ? (+p.monthly || 0) + once : p.covers ? +prof[p.covers] || 0 : emplFrac === 1 ? amt : 0;
      const v = Math.max(0, Math.min(claim, amt - u.used));
      u.used += v; usedIn.set(p, u);
      if (v > 0.005) to.push({ label: p.label, amount: v });
    }
    const perkBack = backs.reduce((a, b) => a + b.amount, 0);
    perkWages += taxedBacks.reduce((a, b) => a + b.amount, 0);
    const perkOneTime = (i === signOnI ? oneTimePerk.reduce((a, p) => a + (+p.amount || 0), 0) : 0) + perkBack;
    const bonusPay = bonusPct && mOf(i) === bonusMonth ? salaryOfYear(yOf(i) - 1) * bonusPct : 0;
    const premiums = premMonthly * emplFrac * Math.pow(1 + premGrowth, Math.max(0, yOf(i) - premYear));
    let moveIn = 0;
    if (i === moveI) {
      const M = O.moveIn || {};
      const depositRent = housingRent(homeOf(plan, key), yOf(i), true);
      const deposit = M.depositAuto ? (depositRent != null ? depositRent : +prof.rent || 0) : (+M.deposit || 0);
      const items = Object.keys(M).filter(k => k !== 'depositAuto');
      if (M.depositAuto && !items.includes('deposit')) items.push('deposit');
      moveIn = items.reduce((a, k) => a + (k === 'deposit' ? deposit : (+M[k] || 0)), 0);
    }
    const ev = evMap.get(i) || [];
    const row = {
      i, label: monthLabel(i), year: yOf(i), salary, emplFrac, inCity, living, rent: +prof.rent || 0,
      livingBy: Object.fromEntries(CATS.map(([k]) => [k, +prof[k] || 0])),
      signOn, bonus: bonusPay, rsu: rsuV, perkWages, perkCommute, perkOneTime, moveIn, premiums, hsaMonth: i >= hsaFromI,
      events: ev, eventsNet: ev.reduce((a, e) => a + e.amount, 0),
      wages: salary + signOn + bonusPay + rsuV + perkWages,
    };
    if (perkBack) { row.perkBack = perkBack; row.perkBacks = backs; }
    if (taxedBacks.length) row.perkBacksTaxed = taxedBacks;
    if (i === hI) {
      const L = leadOf.get(i) || { living: 0, events: [] };
      row.handoff = true; row.frac = hFrac;
      row.flowLiving = living * hFrac; row.flowEvents = row.eventsNet; row.flowEventList = ev;
      row.living = row.flowLiving + (+L.living || 0);
      row.events = (L.events || []).concat(ev); row.eventsNet = row.events.reduce((a, e) => a + e.amount, 0);
    }
    rows.push(row);
  }

  const years = [];
  for (let Y = firstYear; Y <= horizon; Y++) years.push(Y);
  const taxByYear = {}, yrInfo = {};
  const pauseOn = (G.strategy || {}).pauseNegative === 'on';
  const apy = (+G.cashApy || 0) / 100 / 12, ret = (+G.investReturn || 0) / 100 / 12;
  const g = Math.pow(1 + (+(E && E.priceGrowth) || 0) / 100, 1 / 12);
  const hold = isRsu && G.rsuHandling === 'hold';
  const divY = (+G.divYield || 0) / 100 / 12;
  const toTaxable = (G.strategy || {}).surplus !== 'cash';
  const preEvents = preItems.reduce((a, e) => a + e.amount, 0);
  const O0 = H ? { cash: H.opening.cash + (+H.opening.loan || 0), roth: H.opening.roth, brokerage: H.opening.brokerage, k401: H.opening.k401 } : null;
  const c0 = H ? O0.cash : +G.cash - q4Spend + q4Events + preEvents;
  const r0 = H ? O0.roth : +G.roth, b0 = H ? O0.brokerage : +G.brokerage, k0 = H ? O0.k401 : +G.k401;
  const opening = { cash: c0, roth: r0, roth401: 0, brokerage: b0, basis: b0, k401: k0, held: 0, heldBasis: 0, hsa: 0, nw: c0 + r0 + b0 + k0 };
  let state = { cash: c0, roth: r0, brokerage: b0, k401: k0, held: 0, roth401: 0, basis: b0, heldBasis: 0, hsa: 0, minCash: c0, minCashI: firstI - 1, minBeforePayday: false, targetHitI: null };
  const atH = H ? { cash: H.at.cash + (+H.at.loan || 0), roth: H.at.roth, brokerage: H.at.brokerage, k401: H.at.k401 } : null;

  function setContributions(Y, yr, paused) {
    const salY = yr.reduce((a, r) => a + r.salary, 0);
    const target = Math.min(+O.k401Annual || 0, k401Limit(Y));
    let matchSoFar = 0;
    for (const r of yr) {
      r.paused = paused.has(r.i);
      const share = salY > 0 ? r.salary / salY : 0;
      r.k401Planned = target * share; r.iraPlanned = (+G.iraAnnual || 0) * share;
      r.k401 = r.paused ? 0 : r.k401Planned;
      r.ira = r.paused ? 0 : r.iraPlanned;
      const m = O.matchUpToPct != null ? (+O.matchRate || 0) / 100 * Math.min(r.k401, +O.matchUpToPct / 100 * r.salary)
        : Math.min((+O.matchRate || 0) / 100 * r.k401, Math.max(0, (+O.matchMax || 0) - matchSoFar));
      r.match = m; matchSoFar += m;
    }
    const hsaMonths = yr.filter(r => r.hsaMonth).length, hy = hsaYear(HL, Y, hsaMonths, +G.bracketIndex || 0);
    for (const r of yr) {
      r.hsaPlanned = r.hsaMonth ? hy.own / hsaMonths : 0;
      r.hsa = r.paused ? 0 : r.hsaPlanned;
      r.hsaEr = r.hsaMonth ? hy.employer / hsaMonths : 0;
    }
    const sum = k => yr.reduce((a, r) => a + (r[k] || 0), 0);
    const paid = payments.filter(p => p.date.startsWith(`${Y}-`)), paidSum = (k, some) => paid.filter(some || (() => true)).reduce((a, p) => a + p[k], 0);
    const payWages = sum('wages'), wages = payWages + paidSum('wages'), withheld = paidSum('withheld');
    const pretax = sum('k401'), s125 = sum('premiums') + sum('hsa');
    const cityW = yr.filter(r => r.inCity).reduce((a, r) => a + r.wages, 0) + paidSum('wages', p => ymOf(p.date) >= moveI);
    const fracNYC = wages > 0 ? cityW / wages : 0;
    const t = annualTax(Y, wages, pretax, fracNYC, +G.bracketIndex || 0, s125, workState);
    taxByYear[Y] = t;
    if (G.taxTiming === 'month') shareTaxByMonth(Y, yr, t, pretax, +G.bracketIndex || 0, s125, workState, withheld);
    else for (const r of yr) r.tax = payWages > 0 ? (t.total - withheld) * r.wages / payWages : 0;
    const tc = yr.reduce((a, r) => a + r.salary + r.rsu + r.signOn + r.bonus, 0);
    yrInfo[Y] = {
      tc, target: cashTarget(plan, key, Y), hsaLimit: hy.limit, iraRoute: iraRoute(Y, t.agi, sum('ira'), +G.bracketIndex || 0),
      budget: megaBudget(plan, key, Y, tc, sum('k401'), sum('match'), sum('ira'), sum('hsa') + sum('hsaEr')),
      rates: investRates(Y, wages, pretax, fracNYC, +G.bracketIndex || 0, s125, workState),
      megaSoFar: 0, paid, eff: wages > 0 ? t.total / wages : 0,
    };
  }

  const lowest = (s, cash, i, minBeforePayday) => Object.assign(s, { minCash: cash, minCashI: i, minBeforePayday });
  function runYear(Y, yr, s0) {
    const s = Object.assign({}, s0), info = yrInfo[Y], neg = new Set();
    info.megaSoFar = 0;
    for (const r of yr) {
      if (r.lead) {
        r.investTax = 0; r.netFlow = r.lead.cash + (+r.lead.loan || 0) - s.cash;
        s.cash = r.lead.cash + (+r.lead.loan || 0); s.roth = r.lead.roth; s.brokerage = r.lead.brokerage; s.k401 = r.lead.k401;
        r.target = info.target; r.mega = 0; r.toTaxable = 0;
        r.bal = { cash: s.cash, roth: s.roth, roth401: s.roth401, brokerage: s.brokerage, basis: s.basis, k401: s.k401, held: s.held, heldBasis: s.heldBasis, hsa: s.hsa };
        r.cash = s.cash; r.nw = s.cash + s.roth + s.roth401 + s.brokerage + s.k401 + s.held + s.hsa;
        if (s.cash < s.minCash) lowest(s, s.cash, r.i, false);
        continue;
      }
      let leadFlow = 0;
      if (r.handoff) { leadFlow = atH.cash - s.cash; Object.assign(s, atH); }
      const f = r.handoff ? r.frac : 1;
      if (r.salary > 0 && s.cash < -0.5) neg.add(r.i);
      r.investTax = 0; r.interest = 0;
      if (s.cash > 0) { const int = s.cash * apy * f; r.investTax += int * info.rates.ord; r.interest = int * (1 - info.rates.ord); s.cash += r.interest; }
      const div = s.brokerage * divY * f, dTax = div * info.rates.ltcg;
      s.brokerage = s.brokerage * (1 + ret * f) - dTax; s.basis += div - dTax; r.investTax += dTax;
      s.roth *= 1 + ret * f; s.roth401 *= 1 + ret * f; s.k401 *= 1 + ret * f; s.hsa *= 1 + ret * f; s.held *= Math.pow(g, f);
      if (paidMonthly && r.salary > 0) {
        const low = s.cash - (r.handoff ? r.flowLiving : r.living) - r.moveIn + (beforePayday.get(r.i) || 0);
        if (low < s.minCash) lowest(s, low, r.i, true);
      }
      const inflow = r.salary + r.signOn + r.bonus + (hold ? 0 : r.rsu) + r.perkWages + r.perkCommute + r.perkOneTime + (r.handoff ? r.flowEvents : r.eventsNet);
      const outflow = r.k401 + r.ira + r.premiums + r.hsa + r.tax + (r.handoff ? r.flowLiving : r.living) + r.moveIn;
      r.netFlow = inflow - outflow + leadFlow;
      s.cash += inflow - outflow;
      s.k401 += r.k401 + r.match;
      s.hsa += r.hsa + r.hsaEr;
      s.roth += r.ira;
      if (hold) { s.held += r.rsu; s.heldBasis += r.rsu; }
      r.target = info.target; r.mega = 0; r.toTaxable = 0;
      if (s.cash > info.target) {
        if (r.salary > 0 && info.budget > info.megaSoFar) {
          const m = Math.min(s.cash - info.target, info.budget - info.megaSoFar);
          info.megaSoFar += m; s.cash -= m; s.roth401 += m; r.mega = m;
        }
        if (toTaxable && s.cash > info.target) { const t = s.cash - info.target; s.cash -= t; s.brokerage += t; s.basis += t; r.toTaxable = t; }
      }
      if (s.targetHitI == null && info.target > 0 && s.cash >= info.target - 0.5) s.targetHitI = r.i;
      r.bal = { cash: s.cash, roth: s.roth, roth401: s.roth401, brokerage: s.brokerage, basis: s.basis, k401: s.k401, held: s.held, heldBasis: s.heldBasis, hsa: s.hsa };
      r.cash = s.cash;
      r.nw = s.cash + s.roth + s.roth401 + s.brokerage + s.k401 + s.held + s.hsa;
      if (s.cash < s.minCash) lowest(s, s.cash, r.i, false);
    }
    return { s, neg };
  }

  const keyOf = set => [...set].sort((x, y) => x - y).join(',');
  for (const Y of years) {
    const yr = rows.filter(r => r.year === Y);
    let paused = new Set(), res;
    const seen = new Set();
    for (let it = 0; ; it++) {
      setContributions(Y, yr, paused);
      res = runYear(Y, yr, state);
      if (!pauseOn) break;
      const k = keyOf(res.neg);
      if (k === keyOf(paused) || it >= 8) break;
      if (seen.has(k)) {
        paused = new Set([...paused, ...res.neg]);
        setContributions(Y, yr, paused);
        res = runYear(Y, yr, state);
        break;
      }
      seen.add(keyOf(paused));
      paused = res.neg;
    }
    state = res.s;
  }
  const { minCash, minCashI, minBeforePayday, targetHitI } = state;
  let repaidI = null;
  if (minCash < 0) { const after = rows.find(r => r.i >= minCashI && r.cash >= 0); repaidI = after ? after.i : null; }

  const annual = [];
  let prev = opening;
  for (const Y of years) {
    const yr = rows.filter(r => r.year === Y);
    const s = k => yr.reduce((a, r) => a + (r[k] || 0), 0);
    const last = yr[yr.length - 1];
    const end = Object.assign({ nw: last.nw }, last.bal);
    const workMonths = yr.reduce((a, r) => a + r.emplFrac, 0);
    const t = taxByYear[Y];
    const evList = [];
    for (const r of yr) for (const e of r.events) {
      const ex = evList.find(x => x.label === e.label);
      if (ex) ex.amount += e.amount; else evList.push({ label: e.label, amount: e.amount });
    }
    if (s('moveIn') > 0) evList.push({ label: 'Apartment move-in costs', amount: -s('moveIn') });
    const wagesY = s('wages');
    const { eff, paid } = yrInfo[Y];
    const takeHome = s('salary') + s('signOn') + s('bonus') + s('perkWages') + (hold ? 0 : s('rsu')) - s('tax') - s('k401') - s('premiums') - s('hsa') - s('ira');
    const netSalary = (s('salary') + s('perkWages')) * (1 - eff) - s('k401') - s('premiums') - s('hsa');
    const netRsu = s('rsu') * (1 - eff);
    annual.push({
      year: Y, age: Y - +G.birthYear,
      startNW: prev.nw, endNW: end.nw,
      salary: s('salary'), signOn: s('signOn'), bonus: s('bonus'), rsu: s('rsu'), match: s('match'),
      perkWages: s('perkWages'), perkCommute: s('perkCommute'), perkOneTime: s('perkOneTime'),
      benefits: s('perkWages') + s('perkCommute') + s('perkOneTime'),
      gross: wagesY + s('match') + s('hsaEr') + s('perkCommute') + s('perkOneTime'),
      premiums: s('premiums'), hsa: s('hsa'), hsaEr: s('hsaEr'), hsaLimit: yrInfo[Y].hsaLimit, hsaSkipped: s('hsaPlanned') - s('hsa'),
      tax: t, eff, paid, k401: s('k401'), ira: s('ira'), iraRoute: yrInfo[Y].iraRoute, living: s('living'), moveIn: s('moveIn'),
      eventsNet: s('eventsNet'), events: evList,
      takeHome, workMonths, netSignOn: s('signOn') * (1 - eff),
      monthlyNetSalary: workMonths ? netSalary / workMonths : 0,
      monthlyNetRsu: workMonths ? netRsu / workMonths : 0,
      monthlyIra: workMonths ? s('ira') / workMonths : 0,
      monthlyLiving: s('living') / yr.length,
      cashDelta: end.cash - prev.cash, k401Delta: end.k401 - prev.k401, rothDelta: end.roth - prev.roth,
      roth401Delta: end.roth401 - prev.roth401, brokerageDelta: end.brokerage - prev.brokerage, hsaDelta: end.hsa - prev.hsa,
      tc: yrInfo[Y].tc, target: yrInfo[Y].target, mega: s('mega'), toTaxable: s('toTaxable'), investTax: s('investTax'),
      retireTotal: s('k401') + s('match') + s('ira') + s('mega') + s('hsa') + s('hsaEr'),
      retireRate: yrInfo[Y].tc > 0 ? (s('k401') + s('match') + s('ira') + s('mega') + s('hsa') + s('hsaEr')) / yrInfo[Y].tc : 0,
      megaBudget: yrInfo[Y].budget, rates: yrInfo[Y].rates,
      pausedMonths: yr.filter(r => r.paused).length, k401Skipped: s('k401Planned') - s('k401'), iraSkipped: s('iraPlanned') - s('ira'),
      end: { cash: end.cash, roth: end.roth, roth401: end.roth401, brokerage: end.brokerage, basis: end.basis, k401: end.k401, held: end.held, heldBasis: end.heldBasis, hsa: end.hsa },
      cityMonths: yr.filter(r => r.inCity).length,
    });
    prev = end;
  }

  let unvested = 0;
  for (const [i, v] of rsu.map) if (i > endI) unvested += v;
  const cliff = E && E.kind === 'options' ? +E.cliffMonths || 0 : 12, vm = E && E.kind === 'options' ? +E.vestMonths || 48 : 48;
  const vestedFracAt = i => { const ms = i - start.i; return ms < cliff ? 0 : Math.min(1, cliff / vm + (ms - cliff) / vm); };

  return {
    which: key, rows, annual, opening, dec2026: opening, openingI: ym(baseYear, 12), startNW,
    q4: H ? { months: q4Months, spend: q4Spend, monthly: q4Months ? q4Spend / q4Months : 0, events: H.rest.events, items: H.rest.items, growth: H.rest.growth, fromPlan: true }
      : { months: q4Months, spend: q4Spend, monthly: +G.q4Monthly, events: q4Events + preEvents, items: preItems },
    start: H ? { date: H.start.date, cash: H.start.cash + (+H.start.loan || 0), nw: H.start.nw, fromPlan: true } : { date: G.asOf, cash: +G.cash, nw: startNW },
    handoff: H ? { date: H.date, i: hI, frac: hFrac } : null,
    end: rows[rows.length - 1], minCash, minCashI, minCashWhen: monthLabel(minCashI) + (minBeforePayday ? ', before payday' : ''), repaidI, moveI: isFinite(moveI) ? moveI : null, startI: start.i, workStartI,
    unvested, targetHitI, grants: rsu.grants, levels, vestedFracAt,
  };
}

function savingsYear(sim, Y) {
  const a = sim.annual.find(x => x.year === Y);
  if (!a) return null;
  const rows = sim.rows.filter(r => r.year === Y && !r.lead), into = rows.filter(r => r.toTaxable > 0.5);
  const fromI = into.length ? into[0].i : null, months = fromI != null ? ym(Y, 12) - fromI + 1 : 0;
  return {
    year: Y, cash: a.end.cash, target: a.target, targetHitI: sim.targetHitI, reached: sim.targetHitI != null && yOf(sim.targetHitI) <= Y,
    k401: a.k401, match: a.match, ira: a.ira, mega: a.mega, hsa: a.hsa, hsaEr: a.hsaEr, rsu: a.rsu, toTaxable: a.toTaxable,
    taxableFromI: fromI, taxableMonths: months, taxablePerMonth: months ? a.toTaxable / months : 0,
    paidFromI: Math.max(sim.workStartI, ym(Y, 1)),
  };
}

function fireOf(plan, key, sim) {
  const G = plan.global, multiple = +((G.fire || {}).multiple) || 25, born = +G.birthYear || 0;
  const yearOf = r => 12 * (r.handoff ? r.flowLiving / (r.frac || 1) : r.living);
  const find = rows => rows.find(r => r.living > 0 && r.nw >= multiple * yearOf(r));
  const at = (r, inWindow) => ({ multiple, i: r.i, label: monthLabel(r.i), year: yOf(r.i), age: born ? yOf(r.i) - born : null,
    target: Math.round(multiple * yearOf(r)), nw: Math.round(r.nw), inWindow });
  const hit = find(sim.rows);
  if (hit) return at(hit, true);
  const until = born ? born + 70 : effectiveHorizon(plan) + 30;
  if (until <= effectiveHorizon(plan)) return { multiple, i: null, until };
  const longer = simulate(Object.assign({}, plan, { global: Object.assign({}, G, { horizonFixed: until }) }), key);
  const later = find(longer.rows.filter(r => r.i > sim.end.i));
  return later ? at(later, false) : { multiple, i: null, until };
}

function compare(plan) {
  const keys = Object.keys(plan.options), sims = {};
  for (const k of keys) {
    sims[k] = simulate(plan, k);
    if (!sims[k].end) throw new Error(`${plan.options[k].name}: the simulation ends in ${effectiveHorizon(plan)}, so it has no months left to run. Set ${keys.length > 1 ? 'Compare' : 'Project'} through (global.horizon) to a later year.`);
  }
  const ranking = keys.slice().sort((a, b) => sims[b].end.nw - sims[a].end.nw);
  return { keys, sims, ranking, horizon: effectiveHorizon(plan) };
}

function optionsEquity(plan, sim, ref) {
  const E = plan.options[sim.which].equity;
  const t = (+E.taxRate || 0) / 100, d = (+E.dilution || 0) / 100;
  const fd = +E.fdShares, strike = +E.strike;
  const frac = sim.vestedFracAt(sim.end.i);
  const vested = +E.options * frac;
  const curVal = +E.pref * fd;
  const gap = ref.end.nw - sim.end.nw;
  const valueAt = v => { const pps = v * (1 - d) / fd; return { pps, after: vested * Math.max(0, pps - strike) * (1 - t) }; };
  const outcomes0 = E.outcomes || [];
  const probSum = outcomes0.reduce((a, o) => a + (+o.prob || 0), 0) || 1;
  const outcomes = outcomes0.map(o => {
    const { pps, after } = valueAt(+o.valuation);
    return { ...o, pps, after, total: sim.end.nw + after, ahead: sim.end.nw + after >= ref.end.nw, p: (+o.prob || 0) / probSum };
  });
  const ev = outcomes.reduce((a, o) => a + o.p * o.after, 0);
  const pAhead = outcomes.reduce((a, o) => a + (o.ahead ? o.p : 0), 0);
  let breakeven = null;
  if (gap <= 0) breakeven = { valuation: 0, multiple: 0, pps: strike, alreadyAhead: true };
  else if (vested > 0 && t < 1) {
    const pps = strike + gap / ((1 - t) * vested);
    const valuation = pps * fd / (1 - d);
    breakeven = { pps, valuation, multiple: valuation / curVal, alreadyAhead: false };
  }
  const vm = +E.vestMonths || 48, exercise = [];
  for (let n = 1; n <= Math.ceil(vm / 12); n++) {
    const f = Math.min(1, 12 * n / vm);
    exercise.push({ years: n, options: +E.options * f, cost: +E.options * f * strike });
  }
  return { vested, frac, curVal, gap, outcomes, ev, pAhead, breakeven, exercise, valueAt, exerciseAll: +E.options * strike };
}

function gapDrivers(A, B, labels) {
  const L = Object.assign({ rsu: 'RSUs vested', perks: 'Perks' }, labels || {});
  const sum = (sim, k) => sim.rows.reduce((a, r) => a + (r[k] || 0), 0);
  const d = k => sum(A, k) - sum(B, k);
  const items = [
    { key: 'salary', label: 'Base salary', v: d('salary') },
    { key: 'signOn', label: 'Sign-on bonus', v: d('signOn') },
    ...(d('bonus') || sum(A, 'bonus') ? [{ key: 'bonus', label: 'Annual bonus', v: d('bonus') }] : []),
    { key: 'rsu', label: L.rsu, v: d('rsu') },
    { key: 'match', label: '401(k) employer match', v: d('match') },
    ...(sum(A, 'hsaEr') || sum(B, 'hsaEr') ? [{ key: 'hsaEr', label: 'Employer HSA deposits', v: d('hsaEr') }] : []),
    { key: 'perks', label: L.perks, v: d('perkWages') + d('perkCommute') + d('perkOneTime') },
    ...(sum(A, 'premiums') || sum(B, 'premiums') ? [{ key: 'premiums', label: 'Health premiums', v: -d('premiums') }] : []),
    { key: 'tax', label: 'Income & payroll taxes', v: -d('tax') },
    { key: 'living', label: 'Monthly living costs', v: -d('living') },
    { key: 'oneTime', label: 'Move-in & one-time items', v: -d('moveIn') + d('eventsNet') },
  ];
  const gap = A.end.nw - B.end.nw;
  const explained = items.reduce((a, x) => a + x.v, 0) + (A.opening.nw - B.opening.nw);
  if (Math.abs(gap - explained) > 1) items.push({ key: 'growth', label: 'Investment growth, after tax', v: gap - explained });
  return { items, gap };
}

function projectAfterTax(sim, plan, age) {
  const G = plan.global, last = sim.annual[sim.annual.length - 1], e = last.end, born = +G.birthYear;
  const n = Math.max(0, born + age - last.year);
  const r = (+G.investReturn || 0) / 100, a = (+G.cashApy || 0) / 100, dy = (+G.divYield || 0) / 100;
  const { ord, ltcg } = last.rates, rt = (+G.retireTaxRate || 0) / 100;
  let v = e.brokerage, b = e.basis;
  for (let k = 0; k < n; k++) { const d = v * dy, tx = d * ltcg; v = v * (1 + r) - tx; b += d - tx; }
  const taxable = v - Math.max(0, v - b) * ltcg;
  const hv = e.held * Math.pow(1 + r, n), held = hv - Math.max(0, hv - e.heldBasis) * ltcg;
  const cash = e.cash > 0 ? e.cash * Math.pow(1 + a * (1 - ord), n) : e.cash;
  const roth = (e.roth + e.roth401) * Math.pow(1 + r, n);
  const pre = e.k401 * Math.pow(1 + r, n) * (1 - rt);
  const hsa = (e.hsa || 0) * Math.pow(1 + r, n);
  const total = cash + taxable + held + roth + pre + hsa;
  const infl = Math.pow(1 + (+G.bracketIndex || 0) / 100, born + age - parseD(G.asOf).y);
  return { years: n, year: born + age, cash, taxable, held, roth, pre, hsa, total, today: total / infl };
}

function scorecard(sc, keys) {
  const out = {};
  for (const k of keys) {
    let w = 0, v = 0;
    for (const f of (sc && sc.factors) || []) { w += +f.weight; v += +f.weight * +((f.scores || {})[k]); }
    out[k] = w ? v / w : 0;
  }
  return out;
}

function monthRates(r) {
  if (!r || !(r.wages > 0)) return { reg: 0, lump: 0 };
  if (r.taxReg == null) { const t = r.tax / r.wages; return { reg: t, lump: t }; }
  const regW = r.salary + (r.perkWages || 0), lumpW = r.wages - regW, reg = regW > 0 ? r.taxReg / regW : 0;
  return { reg, lump: lumpW > 0 ? r.taxLump / lumpW : reg };
}

const api = {
  monthRates,
  MONTHS, CATS, TAX, GLOBAL_DEFAULTS, CITY, CITIES, cityOf, workStateOf, moveMonth, livesAtHome, homeOf, APT_TYPES, DEFAULT_ROOMMATES, STRATEGY_PRESETS, EQUAL_QUARTERLY,
  ym, ymOf, yOf, mOf, ymStr, monthLabel, parseD, dayNum, addMonths, sumCats, clone, round10,
  progressive, nyTax, annualTax, limit415, investRates,
  appliesTo, oneTimePayments, payLevels, payRate, vestScheduleLabel, rsuGrants, rsuVests, housingRent, officeDerived, profileFor, costsFor, costsYear, fireOf,
  cashTarget, megaBudget, premiumsPerMonth, hsaYear, strategyKey, savingsYear, effectiveHorizon, normalize, validate, applyAssumptions, ASSUMPTION_KEYS,
  simulate, compare, optionsEquity, gapDrivers, projectAfterTax, scorecard,
};
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Decision = api;
})(typeof window !== 'undefined' ? window : globalThis);
