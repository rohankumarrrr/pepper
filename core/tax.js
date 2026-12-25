(function (root) {
'use strict';

const Ev = typeof module !== 'undefined' && module.exports && typeof require === 'function' ? require('./events.js') : root.Events;

const TAX = {
  fed: { brackets: [12400, 50400, 105700, 201775, 256225, 640600], rates: [.10, .12, .22, .24, .32, .35, .37], std: 16100 },
  ssBase: { 2026: 184500, 2027: 192300 },
  ny: {
    brackets: [8500, 11700, 13900, 80650, 215400, 1077550, 5e6, 25e6],
    rates2026: [.039, .044, .0515, .054, .059, .0685, .0965, .103, .109],
    rates2027: [.038, .043, .0505, .053, .058, .0685, .0965, .103, .109],
    std: 8000,
  },
  nyc: { brackets: [12000, 25000, 50000], rates: [.03078, .03762, .03819, .03876] },
  nj: { brackets: [20000, 35000, 40000, 75000, 500000, 1e6], rates: [.014, .0175, .035, .05525, .0637, .0897, .1075], exemption: 1000 },
  pfl: { 2026: { rate: .00432, cap: 411.91 }, 2027: { rate: .00452, cap: 451.81 } },
  dbl: 31.2,
  waPaidLeave: { 2026: { rate: .0113, employee: .7143 }, 2027: { rate: .012, employee: .707 } },
  waCares: .0058,
  k401Limit: { 2026: 24500, 2027: 25500 },
  limit415: { 2026: 72000 },
  hsaLimit: { 2026: 4400, 2027: 4500 },
  iraLimit: { 2026: 7500, 2027: 7500 },
  rothPhaseoutSingle: { 2026: [153000, 168000], 2027: [158000, 173000] },
};

const GAIN_RATES = [0, 0.15, 0.20];
const RETURN_RULES = {
  2026: {
    gainTops: [49450, 545500],
    capitalLossLimit: 3000,
    sliMax: 2500, sliPhase: [85000, 100000],
    eduPhase: [80000, 90000],
    nyStd: 8000,
  },
};

function progressive(income, brackets, rates) {
  let tax = 0, prev = 0;
  for (let k = 0; k < rates.length; k++) {
    const top = k < brackets.length ? brackets[k] : Infinity;
    if (income <= prev) break;
    tax += (Math.min(income, top) - prev) * rates[k];
    prev = top;
  }
  return tax;
}
const idxF = (year, idx) => Math.pow(1 + idx / 100, Math.max(0, year - 2026));
const fedStd = (year, idx) => TAX.fed.std * idxF(year, idx);
const ssBase = year => TAX.ssBase[year] || 192300 * Math.pow(1.04, year - 2027);
const k401Limit = year => TAX.k401Limit[year] || 25500 + 500 * (year - 2027);
const limit415 = (year, idx) => TAX.limit415[year] || Math.floor(72000 * idxF(year, idx) / 1000) * 1000;
const indexedFrom2027 = (v, year, idx, step) => Math.floor(v * Math.pow(1 + idx / 100, Math.max(0, year - 2027)) / step) * step;
const iraLimit = (year, idx) => TAX.iraLimit[year] || indexedFrom2027(TAX.iraLimit[2027], year, idx, 500);
function rothPhaseoutSingle(year, idx) {
  if (TAX.rothPhaseoutSingle[year]) return TAX.rothPhaseoutSingle[year];
  const [lo, hi] = TAX.rothPhaseoutSingle[2027], start = indexedFrom2027(lo, year, idx, 1000);
  return [start, start + hi - lo];
}
const hsaLimit = (year, idx) => TAX.hsaLimit[year] || Math.floor(4500 * Math.pow(1 + idx / 100, Math.max(0, year - 2027)) / 50) * 50;

function nyTax(ti, agi, year) {
  const rates = year >= 2027 ? TAX.ny.rates2027 : TAX.ny.rates2026;
  const B = TAX.ny.brackets;
  ti = Math.max(0, ti);
  const T0 = progressive(ti, B, rates);
  if (agi <= 107650) return T0;
  const r5 = rates[4], r6 = rates[5];
  const T1 = r5 * Math.min(ti, 215400) + Math.max(0, progressive(ti, B, rates) - progressive(215400, B, rates));
  if (agi <= 215400 || ti > 1077550) return T0 + (T1 - T0) * Math.min(1, (agi - 107650) / 50000);
  return T1 + (r6 * ti - T1) * Math.min(1, (agi - 215400) / 50000);
}

const NO_WAGE_TAX = ['AK', 'FL', 'NV', 'NH', 'SD', 'TN', 'TX', 'WA', 'WY'];
const STATE_NAMES = { AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'Washington, DC', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming' };

const WORK_STATES = {
  NY: {
    taxes: 'federal, FICA, New York and NYC', homeNote: ' If home is in another state, its own tax isn’t counted: it credits what New York takes, which leaves little or nothing.',
    of({ year, wages, agi, fracNYC }) {
      const nyTI = Math.max(0, agi - TAX.ny.std), p = TAX.pfl[Math.min(Math.max(year, 2026), 2027)];
      return { ny: nyTax(nyTI, agi, year), nyc: progressive(nyTI, TAX.nyc.brackets, TAX.nyc.rates) * fracNYC, sdi: Math.min(p.rate * wages, p.cap) + TAX.dbl };
    },
  },
  WA: {
    taxes: 'federal, FICA and Washington’s Paid Leave and WA Cares premiums', note: ' Washington has no income tax on wages.',
    of({ year, wages }) {
      const p = TAX.waPaidLeave[Math.min(Math.max(year, 2026), 2027)];
      return { ny: 0, nyc: 0, sdi: p.rate * p.employee * Math.min(wages, ssBase(year)) + TAX.waCares * wages };
    },
  },
  TX: { taxes: 'federal and FICA', note: ' Texas has no income tax on wages.', of: () => ({ ny: 0, nyc: 0, sdi: 0 }) },
};
const ownRate = pct => `own:${+pct || 0}`;
function workState(key) {
  const own = /^own:(-?[\d.]+)$/.exec(key);
  if (!own) return WORK_STATES[key];
  const pct = +own[1];
  return { taxes: pct ? `federal, FICA and ${pct}% for the state and city` : 'federal and FICA', note: pct ? ' The state and city rate is the one you entered.' : '', of: ({ agi }) => ({ ny: agi * pct / 100, nyc: 0, sdi: 0 }) };
}

function annualTax(year, wages, pretax, fracNYC, idx, s125 = 0, stateKey = 'NY') {
  const z = { fed: 0, ss: 0, med: 0, ny: 0, nyc: 0, sdi: 0, total: 0, wages: 0, agi: 0 };
  if (wages <= 0) return z;
  const fica = wages - s125;
  const fedTI = Math.max(0, wages - pretax - s125 - fedStd(year, idx));
  const fed = progressive(fedTI, TAX.fed.brackets.map(b => b * idxF(year, idx)), TAX.fed.rates);
  const ss = 0.062 * Math.min(fica, ssBase(year));
  const med = 0.0145 * fica + 0.009 * Math.max(0, fica - 200000);
  const agi = wages - pretax - s125;
  const { ny, nyc, sdi } = workState(stateKey).of({ year, wages, agi, fracNYC });
  const total = fed + ss + med + ny + nyc + sdi;
  return { fed, ss, med, ny, nyc, sdi, total, wages, agi };
}

function investRates(year, wages, pretax, fracNYC, idx, s125 = 0, stateKey = 'NY') {
  const a = annualTax(year, wages, pretax, fracNYC, idx, s125, stateKey), b = annualTax(year, wages + 1000, pretax, fracNYC, idx, s125, stateKey);
  const st = ((b.ny + b.nyc) - (a.ny + a.nyc)) / 1000;
  const fed = (b.fed - a.fed) / 1000;
  const niit = wages - pretax - s125 > 200000 ? 0.038 : 0;
  return { ord: Math.max(0, fed + st + niit), ltcg: (fed > 0.12 ? 0.15 : 0) + st + niit };
}

const amt = o => (o && typeof o === 'object' ? +o.amount || 0 : +o || 0);
const plannedOf = v => (v && v.status === 'sales' && v.planned ? v.planned : null);
const round = v => Math.round(v * 100) / 100;
const phase = (magi, [lo, hi]) => Math.max(0, Math.min(1, (hi - magi) / (hi - lo)));
const dollars = v => '$' + Math.round(v).toLocaleString('en-US');

const IRA_ROUTES = {
  direct: { name: 'Roth IRA', label: 'Roth IRA' },
  backdoor: { name: 'backdoor Roth', label: 'Backdoor Roth' },
  split: { name: 'Roth IRA and backdoor Roth', label: 'Roth IRA and backdoor Roth' },
};
function iraRoute(year, magi, amount, idx, preTaxIra = 0) {
  const phaseout = rothPhaseoutSingle(year, idx), limit = iraLimit(year, idx), share = phase(magi, phaseout);
  const room = share >= 1 ? limit : share <= 0 ? 0 : Math.max(200, Math.ceil(limit * share / 10) * 10);
  const direct = Math.min(amount, room), backdoor = amount - direct;
  const taxable = backdoor > 0 && preTaxIra > 0 ? backdoor * preTaxIra / (preTaxIra + backdoor) : 0;
  const kind = backdoor < 0.005 ? 'direct' : direct < 0.005 ? 'backdoor' : 'split', [lo, hi] = phaseout;
  const convert = 'in a traditional IRA without deducting it, convert it to the Roth IRA, and report both on Form 8606.';
  const after = taxable > 0
    ? ` About ${dollars(taxable)} of the conversion is taxable: your traditional IRA holds ${dollars(preTaxIra)} before tax, and the pro-rata rule counts what’s left in it on Dec 31.`
    : ' The conversion is tax-free while no pre-tax IRA money is left on Dec 31.';
  const why = kind === 'direct' ? `${year} income is under the Roth limit, ${dollars(lo)}.`
    : kind === 'backdoor' ? `${year} income is over the Roth limit, ${dollars(hi)}.`
    : `${year} income is inside the Roth phase-out, ${dollars(lo)} to ${dollars(hi)}, so ${dollars(direct)} can go in directly.`;
  const steps = kind === 'direct' ? 'Contribute straight to the Roth IRA.'
    : kind === 'backdoor' ? `Put it ${convert}${after}`
    : `Contribute ${dollars(direct)} straight to the Roth IRA. Put the other ${dollars(backdoor)} ${convert}${after}`;
  return Object.assign({ year, magi, phaseout, direct, backdoor, preTaxIra, taxable, kind, why, steps }, IRA_ROUTES[kind]);
}

const typedReturn = (I, code) => { const o = (I.typedReturns || {})[code]; return o && o.amount !== null && o.amount !== '' && isFinite(+o.amount) ? round(+o.amount) : null; };
function statesOf(I) {
  const home = String((I.residency || {}).resident || '').toUpperCase() || null, worked = new Set(), withheld = {};
  for (const w of I.w2 || []) {
    if (w.workState) worked.add(w.workState);
    for (const [s, v] of Object.entries(w.stateWages || {})) if (+v > 0) worked.add(s);
    for (const [s, v] of Object.entries(w.stateWithheld || {})) if (+v > 0) { worked.add(s); withheld[s] = (withheld[s] || 0) + +v; }
  }
  const taxed = [...new Set([home, ...worked].filter(Boolean))].filter(s => !NO_WAGE_TAX.includes(s) || withheld[s]);
  return { home, taxed, withheld };
}

function estimateReturn(I) {
  const year = +I.year;
  const R = RETURN_RULES[year];
  if (!R) throw new Error(`Pepper has no return rules for ${year}. Add them to RETURN_RULES in core/tax.js once the IRS publishes them.`);
  const typedFederal = typedReturn(I, 'federal');
  if (I.filingStatus && I.filingStatus !== 'single' && typedFederal == null) throw new Error('Pepper works out a single filer’s return only. Type in your own federal figure to use it here.');
  const sum = f => (I.w2 || []).reduce((a, w) => a + f(w), 0), states = statesOf(I);

  const wages = sum(w => w.federalWages);
  const interest = amt(I.otherIncome.taxableInterest);
  if (amt(I.otherIncome.capitalGains)) throw new Error('otherIncome.capitalGains is now longTermGains and shortTermGains: put its amount under the one that matches how long the shares were held.');
  const qdiv = amt(I.otherIncome.qualifiedDividends);
  const conversion = amt(I.otherIncome.rothConversion);
  const lt = amt(I.otherIncome.longTermGains), st = amt(I.otherIncome.shortTermGains);
  const capital = Math.max(-R.capitalLossLimit, lt + st), netCapitalGain = Math.max(0, lt + Math.min(0, st));
  const other = amt(I.otherIncome.selfEmployment);
  const totalIncome = wages + interest + qdiv + conversion + other + capital;
  const sliPaid = amt(I.adjustments.studentLoanInterest);
  const sli = I.claimedAsDependent ? 0 : Math.min(R.sliMax, sliPaid) * phase(totalIncome, R.sliPhase);
  const agi = totalIncome - sli;
  const std = TAX.fed.std;
  const taxable = Math.max(0, agi - std);
  const ordinary = Math.max(0, taxable - qdiv - netCapitalGain);
  const ordTax = progressive(ordinary, TAX.fed.brackets, TAX.fed.rates);
  const fedTaxBeforeCredits = Math.min(ordTax + progressive(taxable, R.gainTops, GAIN_RATES) - progressive(ordinary, R.gainTops, GAIN_RATES), progressive(taxable, TAX.fed.brackets, TAX.fed.rates));
  const fedWithheld = sum(w => w.federalWithheld) + ((I.estimatedPayments || {}).federal || 0);

  const expenses = Math.max(0, amt(I.education.qualifiedExpensesPaid) - amt(I.education.scholarshipsGrants));
  const eduScale = phase(agi, R.eduPhase);
  const aotcFull = (Math.min(expenses, 2000) + 0.25 * Math.max(0, Math.min(expenses, 4000) - 2000)) * eduScale;
  const llc = 0.2 * Math.min(expenses, 10000) * eduScale;
  const federalWith = (credit, refundableShare) => {
    const refundable = credit * refundableShare;
    const nonref = Math.min(fedTaxBeforeCredits, credit - refundable);
    const tax = fedTaxBeforeCredits - nonref;
    return { taxAfterCredits: tax, credit: nonref + refundable, withheld: fedWithheld, refund: fedWithheld - tax + refundable };
  };
  const aotcStatus = I.education.aotcEligible;
  const fedNoCredit = federalWith(0, 0), fedAotc = federalWith(aotcFull, 0.4), fedLlc = federalWith(llc, 0);

  const nySource = sum(w => (w.stateWages || {}).NY || 0), nyResident = states.home === 'NY';
  const nyBase = nyTax(Math.max(0, agi - R.nyStd), agi, year);
  const nyPct = nyResident ? 1 : agi > 0 ? Math.min(1, nySource / agi) : 0;
  const nyCity = nyResident && (I.residency || {}).city === 'nyc' ? progressive(Math.max(0, agi - R.nyStd), TAX.nyc.brackets, TAX.nyc.rates) : 0;
  const nyLiability = nyBase * nyPct + nyCity;
  const nyWithheld = sum(w => (w.stateWithheld || {}).NY || 0) + ((I.estimatedPayments || {}).NY || 0);
  const nyRefund = nyWithheld - nyLiability;

  const njGross = totalIncome - capital + Math.max(0, lt + st);
  const njTaxable = Math.max(0, njGross - TAX.nj.exemption);
  const njTax = progressive(njTaxable, TAX.nj.brackets, TAX.nj.rates);
  const njCredit = Math.min(nyLiability, njGross > 0 ? njTax * (nySource / njGross) : 0);
  const njAfter = njTax - njCredit;
  const njWithheld = sum(w => (w.stateWithheld || {}).NJ || 0) + ((I.estimatedPayments || {}).NJ || 0);
  const njDue = njAfter - njWithheld;

  const newYork = states.taxed.includes('NY') ? { resident: nyResident, nySourceWages: round(nySource), incomePercentage: Math.round(nyPct * 1e4) / 1e4, baseTax: round(nyBase), cityTax: round(nyCity), tax: round(nyLiability), withheld: nyWithheld, refund: round(nyRefund) } : null;
  const newJersey = states.home === 'NJ' ? { grossIncome: round(njGross), tax: round(njTax), creditForNY: round(njCredit), taxAfterCredit: round(njAfter), withheld: njWithheld, balanceDue: round(njDue) } : null;
  const otherStates = states.taxed.filter(s => s !== 'NY' && !(s === 'NJ' && newJersey)).map(s => ({ state: s, name: STATE_NAMES[s] || s, withheld: round(states.withheld[s] || 0), refund: typedReturn(I, s) }));
  const statesBack = (newYork ? nyRefund : 0) - (newJersey ? njDue : 0) + otherStates.reduce((a, s) => a + (s.refund || 0), 0);

  const chosen = typedFederal != null ? { refund: typedFederal } : aotcStatus === true ? fedAotc : fedNoCredit;
  const netWith = federal => round((typedFederal != null ? typedFederal : federal.refund) + statesBack);
  return {
    year, computedAt: new Date().toISOString(), basis: 'core/tax.js estimateReturn() from inputs.json',
    federal: {
      wages: round(wages), interest, qualifiedDividends: qdiv, longTermGains: round(lt), shortTermGains: round(st), rothConversion: conversion,
      studentLoanInterestDeduction: round(sli), agi: round(agi), standardDeduction: std, taxableIncome: round(taxable),
      taxBeforeCredits: round(fedTaxBeforeCredits), withheld: round(fedWithheld),
      refund: { noEducationCredit: round(fedNoCredit.refund), withAOTC: round(fedAotc.refund), withLLC: round(fedLlc.refund) },
      aotc: round(aotcFull), lifetimeLearningCredit: round(llc), aotcStatus,
    },
    typedFederal, newYork, newJersey, otherStates,
    net: {
      usedInLedger: aotcStatus === true ? 'withAOTC' : 'noEducationCredit',
      noEducationCredit: netWith(fedNoCredit),
      withAOTC: netWith(fedAotc),
      withLLC: netWith(fedLlc),
    },
    estimatedInputs: Object.entries(I.otherIncome).filter(([, v]) => v && (v.status === 'estimated' || plannedOf(v))).map(([k]) => k),
    chosenFederalRefund: round(chosen.refund),
  };
}

function withoutPlanned(I) {
  const out = JSON.parse(JSON.stringify(I));
  for (const v of Object.values(out.otherIncome || {})) if (plannedOf(v)) { v.amount = round((+v.amount || 0) - (+v.planned.amount || 0)); delete v.planned; }
  return out;
}

function returns(result) {
  const all = [{ key: 'federal', refund: result.chosenFederalRefund }]
    .concat(result.newYork ? [{ key: 'NY', refund: result.newYork.refund }] : [], (result.otherStates || []).filter(s => s.refund != null).map(s => ({ key: s.state, refund: s.refund })));
  for (const same of [all.filter(r => r.refund >= 0), all.filter(r => r.refund < 0)]) wholeDollars(same);
  return all.concat(result.newJersey ? [{ key: 'NJ', dollars: -Math.round(result.newJersey.balanceDue || 0) }] : []).filter(r => r.dollars)
    .map(r => ({ key: r.key, name: STATE_NAMES[r.key] || 'federal', payee: STATE_NAMES[r.key] || 'the IRS', owes: r.dollars < 0, amount: Math.abs(r.dollars) }));
}
function wholeDollars(list) {
  let left = Math.round(list.reduce((a, r) => a + r.refund, 0));
  for (const r of list) left -= (r.dollars = Math.floor(r.refund));
  for (const r of list.slice().sort((a, b) => (b.refund - b.dollars) - (a.refund - a.dollars)).slice(0, left)) r.dollars++;
}
const RETURN_KEYS = ['federal'].concat(Object.keys(STATE_NAMES)), ledgerId = key => ({ federal: 'tr', NJ: 'tnj' }[key] || `tax-${key.toLowerCase()}`);
const LEDGER_IDS = RETURN_KEYS.map(ledgerId), returnOf = id => RETURN_KEYS[LEDGER_IDS.indexOf(id)] || null;
const AGENCY = { federal: /\birs\b|\bus ?treas|usataxpymt/i, NY: /\bnys|new york state|\bny (?:state|dept|tax)/i, NJ: /\bnj|new jersey/i };
const TAX_REFUND = /\birs\b|\btreas(?:ury)?\b|\btax ref|taxr(?:ef|fd)/i, isRefund = d => d.kind === 'tax' || TAX_REFUND.test(d.name || '');
const agencyIn = (text, keys) => ['federal', 'NY', 'NJ'].concat(keys || []).find(k => (AGENCY[k] || new RegExp(`\\b${k}\\b|${STATE_NAMES[k]}`, 'i')).test(text || '')) || null;
const TAX_PAYEES = { federal: '\\birs\\b|us ?treas|usataxpymt', NY: 'nys dtf|nys tax', NJ: 'nj ?div|nj ?tax|new jersey|state of nj' }, ANY_STATE = 'dept?\\.? of rev|department of revenue|franchise tax|comptroller';
const payeePattern = (key, alone) => TAX_PAYEES[key] || `\\b${key} (?:state|st|dept|dep|div|tax|rev)\\b|${STATE_NAMES[key]}.*(?:\\brev|\\btax\\b)|(?:\\brev|\\btax\\b).*${STATE_NAMES[key]}${alone ? `|${ANY_STATE}` : ''}`;
function ledgerEvents(result) {
  const y = result.year, $ = v => (v < 0 ? '-$' : '$') + Math.abs(Math.round(v)).toLocaleString('en-US'), list = returns(result);
  const withAotc = result.net.usedInLedger === 'withAOTC' && result.typedFederal == null, NY = result.newYork, NJ = result.newJersey;
  const missing = (result.otherStates || []).filter(s => s.refund == null).map(s => s.name), alone = list.filter(r => r.owes && !TAX_PAYEES[r.key]).length === 1;
  const noteOf = r => (r.key === 'federal' ? `From taxes/${y}/estimate.json.${withAotc || !(result.federal.aotc > 0) ? '' : ` The AOTC would add ${$(result.federal.aotc)} once eligibility is confirmed.`}`
    : r.key === 'NY' && NY ? `NY tax ${$(NY.tax)}, with ${$(NY.withheld)} withheld for NY.`
      : r.key === 'NJ' && NJ ? `NJ resident tax ${$(NJ.tax)}${NJ.creditForNY ? ` minus a ${$(NJ.creditForNY)} credit for NY tax` : ''}. ${NJ.withheld ? `${$(NJ.withheld)} was withheld for NJ.` : 'Nothing was withheld for NJ.'}`
        : `The figure you typed in for ${r.name}.`);
  return list.map((r, k) => Object.assign({ id: ledgerId(r.key), agency: r.key, label: `${y} ${r.key} tax ${r.owes ? 'due' : 'refund'} (estimate${withAotc && r.key === 'federal' ? ' with the AOTC' : ''})` },
    r.owes ? { date: `${y + 1}-04-15`, from: `${y + 1}-02-15`, to: `${y + 1}-04-15`, claim: { name: payeePattern(r.key, alone) } } : { date: `${y + 1}-03` },
    { amount: r.owes ? -r.amount : r.amount, applies: 'both', note: noteOf(r) + (k === 0 && missing.length ? ` ${missing.join(' and ')} isn’t in it: Pepper doesn’t estimate that return.` : '') }));
}
const PEPPERS_OWN = { label: /^\d{4} [A-Za-z+ ]+ tax (?:refund|due) \(estimate/, note: /^(?:From taxes\/|NY tax |NJ resident tax |The figure you typed in for )/ }, OWN_DATE = { in: /^\d{4}-03$/, out: /^\d{4}-04(?:-15)?$/ };
const typedIn = (e, f) => (f === 'amount' ? !!e.kind : !!e[f] && !(f === 'date' ? OWN_DATE[Ev.goesOut(e) ? 'out' : 'in'] : PEPPERS_OWN[f]).test(e[f]));
const sameWay = (a, b) => Ev.goesOut(a) === Ev.goesOut(b);
function followed(want, had, extra, reset) {
  const out = Object.assign({}, had, want, extra, had.applies !== undefined ? { applies: had.applies } : {});
  for (const f of ['from', 'to', 'claim']) if (!(f in want)) delete out[f];
  for (const f of ['label', 'note']) if (typedIn(had, f)) out[f] = had[f];
  if (reset || !sameWay(want, had)) { delete out.kind; return out; }
  for (const f of ['date', 'amount']) if (typedIn(had, f)) out[f] = had[f];
  return out;
}
function splitCombined(old, want, periodNotes, aloneNJ) {
  const within = want.filter(w => !(w.agency === 'NJ' && aloneNJ)), parts = within.filter(w => sameWay(w, old)), sum = list => list.reduce((a, w) => a + w.amount, 0), out = new Map();
  const whole = +old.amount - sum(within.filter(w => !sameWay(w, old))), all = sum(parts);
  let left = whole, before = 0;
  parts.forEach((w, k) => {
    const share = k === parts.length - 1 ? left : round(whole * w.amount / all), had = Object.assign({}, old, { amount: round(share) });
    left -= share;
    if (w.id !== old.id) { delete had.label; delete had.note; }
    if (k === 0 && w.amount < 0 && !typedIn(old, 'label') && old.label !== w.label) had.match = [...new Set((old.match || []).concat(`events/${old.label}`))];
    if (w.id !== old.id) {
      const notes = Object.entries(periodNotes || {}).map(([id, n]) => [id, Object.assign({}, n, n.spentBefore ? { spentBefore: Math.max(0, n.spentBefore - before) } : {})]);
      if (notes.length) had.carried = Object.fromEntries(notes);
    }
    before += Math.abs(w.amount);
    out.set(w.id, had);
  });
  return out;
}
function applyLedgerEvents(plan, result, extra, o) {
  const { periodNotes, reset } = o || {}, events = plan.events || (plan.events = []), want = ledgerEvents(result), kept = new Set(want.map(w => w.id));
  const old = events.find(e => e.id === 'tr' && !e.agency), split = old && old.source === (extra || {}).source ? splitCombined(old, want, periodNotes, !!result.newJersey) : null;
  for (let k = events.length - 1; k >= 0; k--) if (LEDGER_IDS.includes(events[k].id) && !kept.has(events[k].id)) events.splice(k, 1);
  for (const w of want) {
    const k = events.findIndex(e => e.id === w.id), had = (split && split.get(w.id)) || (k >= 0 && events[k] !== old && events[k].source === (extra || {}).source ? events[k] : {});
    const next = followed(w, Object.assign({ amount: w.amount }, had), extra, reset);
    if (k >= 0) events[k] = next; else events.push(next);
  }
  return plan;
}

const api = { TAX, WORK_STATES, workState, ownRate, NO_WAGE_TAX, STATE_NAMES, RETURN_RULES, LEDGER_IDS, statesOf, returns, returnOf, typedIn, agencyIn, isRefund, progressive, idxF, fedStd, ssBase, k401Limit, limit415, hsaLimit, iraLimit, iraRoute, nyTax, annualTax, investRates, estimateReturn, withoutPlanned, ledgerEvents, applyLedgerEvents };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Tax = api;
})(typeof window !== 'undefined' ? window : globalThis);
