(function (root) {
'use strict';

const node = typeof module !== 'undefined' && module.exports && typeof require === 'function';
const B = node ? require('./budget.js') : root.Budget;
const OV = node ? require('./overview.js') : root.Overview;
const EV = node ? require('./events.js') : root.Events;
const { addDays, dnum, latestBalances, businessDayOnOrBefore } = B;
const r2 = v => Math.round(v * 100) / 100;
const daysBetween = (a, b) => dnum(b) - dnum(a);
const dim = ym => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate();
const nextYm = ym => { const y = +ym.slice(0, 4), m = +ym.slice(5, 7); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`; };
const given = v => v != null && v !== '';

const FACTS = {
  checked: '2026-10-25',
  amexLoan: {
    min: 3500, aprLow: 6.99, aprHigh: 19.99, aprAsOf: '2026-07-19',
    points: [
      'Can’t be used to pay down or consolidate balances on American Express cards; other banks’ cards are fine.',
      'At least $3,500, repaid over 12 to 60 months, at 6.99% to 19.99% APR (rates as of Jul 19, 2026). A pre-approved offer sets a maximum APR, and the rate you get won’t exceed it.',
      'No origination fee and no prepayment penalty.',
      'Your credit score may be affected once you’re approved and accept.',
      'Money in your bank as fast as 1 day after you accept; your bank can take longer.',
      'A pre-approved offer can change or go away, and Amex may decline if your finances or credit have changed since.',
    ],
    sources: [{ label: 'Amex Personal Loans', url: 'https://www.americanexpress.com/en-us/banking/personal-loans/' }, { label: 'Amex loan terms', url: 'https://www.americanexpress.com/en-us/banking/personal-loans/terms-and-conditions/' }],
  },
  payOverTime: {
    aprLow: 19.74, aprHigh: 28.74,
    points: [
      'Amex’s published range: 19.74% to 28.74% variable APR on eligible charges; each card’s terms differ, and your statement shows yours.',
      'No interest on charges added to it as long as you pay the whole new balance each month; carry part and interest starts.',
      'It carries up to your Pay Over Time limit (not a spending limit). Your APR is in Balance Details on your account home page, the app or your statement; Amex sets it from your Experian score.',
      'The setting is On or Off; Amex’s help puts it under Account Services → Payment & Credit Options → Manage Pay Over Time.',
    ],
    sources: [{ label: 'Amex Pay Over Time', url: 'https://www.americanexpress.com/en-us/benefits/payment-flexibility/pay-over-time/' }, { label: 'Amex Gold Card', url: 'https://www.americanexpress.com/us/credit-cards/card/gold-card/' }, { label: 'Gold cardmember agreement (CFPB)', url: 'https://files.consumerfinance.gov/a/assets/credit-card-agreements/pdf/QCCA1Q2024/AMERICAN_EXPRESS_NATIONAL_BANK/American_Express_Gold_Card_Cardmember_Agreement-255468.pdf' }],
  },
  refund: {
    days: 21,
    points: ['An e-filed refund takes about 3 weeks from the day you file, longer if the return needs corrections or more review.', 'The mid-February hold is for the Earned Income Credit only.'],
    sources: [{ label: 'IRS refund FAQs', url: 'https://www.irs.gov/refunds/tax-season-refund-frequently-asked-questions' }],
  },
  forms: {
    points: ['For 2026, W-2s, 1099-R, 1099-INT and 1098-T are due by Feb 1, 2027 (Jan 31 is a Sunday).', 'A brokerage’s consolidated 1099 usually comes in mid-February, or in March for accounts holding unit trusts or funds that report late.', 'Filing opened Jan 26 in 2026.'],
    sources: [{ label: 'Fidelity tax forms', url: 'https://institutional.fidelity.com/advisors/tools-and-resources/tax-information-center' }, { label: 'IRS 2026 filing season', url: 'https://www.irs.gov/newsroom/irs-announces-first-day-of-2026-filing-season-online-tools-and-resources-help-with-tax-filing' }],
  },
  taxDue: {
    day: '04-15',
    points: ['Federal tax is due April 15, or the next business day when that’s a weekend or a holiday; your state may set its own day. You can file early and pay any time up to then.'],
    sources: [{ label: 'IRS, when to file', url: 'https://www.irs.gov/filing/individuals/when-to-file' }],
  },
  family: {
    limit: 10000,
    points: ['A loan between family members of $10,000 or less owes no imputed interest, unless it buys income-producing assets.'],
    sources: [{ label: '26 U.S.C. § 7872(c)(2)', url: 'https://www.law.cornell.edu/uscode/text/26/7872' }],
  },
  holding: {
    points: ['A sale is long-term when the shares were held more than a year: bought June 2, 2025, they’re long-term from June 3, 2026.'],
    sources: [{ label: 'IRS Publication 550', url: 'https://www.irs.gov/publications/p550' }],
  },
  credit: {
    points: [
      'For most people one more hard inquiry takes less than 5 points off FICO Scores; it counts for a year and stays on your report up to two.',
      'Amounts owed, card utilization among them, are 30% of a FICO Score; new credit is 10%.',
      'A card reports its statement balance, even one you then pay in full; paying before the statement closes lowers what’s reported.',
      'Amex says your credit score may be affected once you’re approved and accept its loan.',
    ],
    sources: [{ label: 'myFICO: inquiries', url: 'https://www.myfico.com/credit-education/credit-reports/credit-checks-and-inquiries' }, { label: 'myFICO: what’s in a score', url: 'https://www.myfico.com/credit-education/whats-in-your-credit-score' }, { label: 'myFICO: statement balances', url: 'https://www.myfico.com/credit-education/blog/carry-credit-card-balance-myth' }],
  },
  withholding: {
    fed: 0.22, ss: 0.062, medicare: 0.0145, states: { NY: 0.117 },
    points: ['A bonus is withheld at flat rates: 22% federal, 6.2% Social Security, 1.45% Medicare, and the state’s own. For a New York job that’s 11.70% (2026, from a payroll guide). For a state whose rate you typed in, it’s that rate.'],
    sources: [{ label: 'IRS Publication 15', url: 'https://www.irs.gov/publications/p15' }, { label: 'NY rate (Taxstra)', url: 'https://taxstra.com/tools/new-york-paycheck-tax-calculator/' }],
  },
};
const stateBonusRate = state => { const own = /^own:(-?[\d.]+)$/.exec(state || ''); return own ? +own[1] / 100 : FACTS.withholding.states[state || 'NY'] || 0; };
const LEAD = { family: 2, loan: 5, brokerage: 6, payOverTime: 0 };
const SOURCES = ['family', 'brokerage', 'loan', 'payOverTime'];

const DEFAULTS = {
  cushion: 500,
  firstPay: 'on-time',
  cards: {},
  loan: { apr: null, offerMax: null },
  payOverTime: { apr: null, limit: null, active: null, activeSince: null },
  brokerage: { checked: null, valueThen: null, lots: [], move: 0 },
  taxes: { fileOn: null, countRefund: false, refundDays: null, payOn: null, formsBy: null, formsNote: '' },
  credit: { fico: null, vantage: null, asOf: null },
  bridge: {},
};
function settings(plan) {
  const p = plan || {}, out = {};
  for (const [k, v] of Object.entries(DEFAULTS)) out[k] = v && typeof v === 'object' && !Array.isArray(v) ? Object.assign({}, v, p[k] || {}) : (p[k] != null ? p[k] : v);
  out.cushion = Math.max(0, +out.cushion || 0);
  return out;
}

const closesOn = (spec, d) => +d.slice(8, 10) === Math.min(+spec.closes, dim(d.slice(0, 7)));
function dueAfter(spec, closed) {
  const due = spec.due || {};
  if (due.daysAfter != null) return addDays(closed, +due.daysAfter);
  const ym = nextYm(closed.slice(0, 7));
  return `${ym}-${String(Math.min(+due.dayOfNextMonth || 1, dim(ym))).padStart(2, '0')}`;
}
const isAmex = c => /american express|amex/i.test(`${c.institution || ''} ${c.name || ''}`);
function cardsOf(ctx) {
  const latest = latestBalances(ctx.balances || []), pend = (ctx.coverage || {}).pending || [];
  const dueBy = Object.fromEntries(OV.statementsDue(ctx.statements, ctx.today).map(s => [s.account, s]));
  return (ctx.accounts || []).filter(a => a.active !== false && a.bucket === 'card' && a.statement && a.statement.closes).map(a => {
    const st = (ctx.statements || []).find(s => s.account === a.id) || null;
    const due = dueBy[a.id] || null;
    const owed = latest[a.id] ? -(+latest[a.id].balance) : 0;
    const pending = pend.filter(p => p.account === a.id && p.inBalance === false).reduce((s, p) => s + (+p.net || 0), 0);
    const left = due ? +due.left : 0;
    const now = Math.max(Math.min(0, owed), owed - left) + pending;
    const c = { id: a.id, name: a.name, institution: (a.bank || {}).institution || '', spec: a.statement, lastClose: st ? st.closedOn : null,
      cycle: { amount: now, everyday: now, items: [], from: st ? addDays(st.closedOn, 1) : ctx.today }, due: [] };
    if (due) c.due.push({ card: a.id, name: a.name, closedOn: due.closedOn, dueOn: due.overdue ? ctx.today : due.dueOn, amount: r2(left), everyday: r2(left), items: [], known: true });
    return c;
  });
}
function sharesOf(ctx, cards) {
  const from = addDays(ctx.today, -60), by = {};
  let total = 0;
  for (const t of ctx.transactions || []) {
    if (!(t.date >= from && t.date <= ctx.today) || !(+t.amount > 0) || /^events\//.test(t.key || '') || t.key === 'rent') continue;
    by[t.account] = (by[t.account] || 0) + +t.amount; total += +t.amount;
  }
  const out = { bank: 0 };
  for (const c of cards) out[c.id] = total ? (by[c.id] || 0) / total : 0;
  if (total) out.bank = Math.max(0, 1 - cards.reduce((a, c) => a + out[c.id], 0));
  else if (cards.length) out[cards[0].id] = 1; else out.bank = 1;
  return out;
}

const baseId = id => String(id || '').split(/[#:]/)[0];
const taxEvents = (events, deposits, taxPayments) => {
  const moved = OV.taxMoved(events, deposits, taxPayments), ahead = (events || []).filter(e => /^taxes\/\d{4}$/.test(e.source || '') && !moved.has(e.id)).map(e => (e.early ? Object.assign({}, e, { amount: EV.leftToPay(e, e.early) }) : e));
  const total = list => (list.length ? { source: list[0].source, amount: r2(list.reduce((a, e) => a + +e.amount, 0)) } : null);
  const refunds = ahead.filter(e => +e.amount > 0), owed = ahead.filter(e => +e.amount < 0);
  return { refunds, owed, refund: total(refunds), due: total(owed) };
};
const payOf = c => c.regular + c.signOn + c.oneTime + c.back;
function checksComing(x, checks, list) {
  if (!x.receivedSoFar) return list;
  const left = B.checksToCome(x), coming = left.length ? list.filter((c, k) => left.includes(checks[k])) : list.slice(-1), total = l => l.reduce((a, c) => a + payOf(c), 0);
  const [next, ...later] = coming, move = Math.max(-payOf(next), total(list) - x.receivedSoFar - total(coming));
  return [Object.assign(next, { regular: r2(next.regular + move), planned: r2(next.planned + move) }), ...later];
}
function paychecks(ctx, S) {
  const W = FACTS.withholding, flat = W.fed + W.ss + W.medicare, out = [], now = ctx.forecast.period || {};
  for (const p of ctx.periods || []) for (const x of (p.id === now.id && now.incoming) || p.incoming || []) {
    if (!/^pay-/.test(x.id || '') || x.received) continue;
    const checks = x.checks && x.checks.length ? x.checks : [{ date: x.date, regular: +x.amount || 0 }];
    out.push(...checksComing(x, checks, checks.map(c => {
      const date = businessDayOnOrBefore(c.date.slice(0, 7), +c.date.slice(8, 10));
      const signOn = c.signOnGross != null && c.signOnGross > 0 ? c.signOnGross * (1 - flat - stateBonusRate(c.workState)) + (c.perkOneTime || 0) : (+c.signOn || 0);
      return { date, overdue: p.id === now.id && date < ctx.today, regular: r2(+c.regular || 0), signOn: r2(signOn), oneTime: r2(+c.oneTime || 0), back: r2(+c.back || 0), planned: r2((+c.regular || 0) + (+c.signOn || 0) + (+c.oneTime || 0) + (+c.back || 0)), label: String(x.label || 'Pay').replace(/,.*$/, '').replace(/ pay$/i, '') };
    })));
  }
  out.sort((a, b) => (a.date < b.date ? -1 : 1));
  const seen = new Set(), list = out.filter(c => (seen.has(c.date) ? false : seen.add(c.date))).map(({ overdue, ...c }) => (overdue ? Object.assign(c, { date: ctx.today }) : c));
  if (S.firstPay === 'late') {
    const next = list.filter(c => c.date >= ctx.today);
    if (next.length > 1) { const [a, b] = next; b.regular = r2(b.regular + a.regular); b.signOn = r2(b.signOn + a.signOn); b.oneTime = r2(b.oneTime + a.oneTime); b.back = r2(b.back + a.back); b.late = a.date; list.splice(list.indexOf(a), 1); }
  }
  return list.map(c => Object.assign(c, { amount: r2(payOf(c)) }));
}

function simulate(ctx, S, extra) {
  const F = ctx.forecast, today = ctx.today, until = ctx.until || F.until;
  const cards = cardsOf(ctx), share = sharesOf(ctx, cards), byId = Object.fromEntries(cards.map(c => [c.id, c]));
  const biggest = cards.slice().sort((a, b) => share[b.id] - share[a.id])[0];
  const fallback = biggest && share[biggest.id] > 0 ? biggest.id : 'bank';
  const evOf = id => (ctx.events || []).find(e => e.id === baseId(id)) || null;
  const whereOf = (id, ev) => { const w = S.cards[baseId(id)]; return w === 'bank' || byId[w] ? w : ev && ev.months ? 'bank' : fallback; };
  const tax = taxEvents(ctx.events, ctx.deposits, ctx.taxPayments);
  const taxIds = new Set(tax.refunds.concat(tax.owed).map(e => e.id));

  const latest = latestBalances(ctx.balances || []), pend = (ctx.coverage || {}).pending || [];
  let bank = 0;
  for (const a of (ctx.accounts || []).filter(x => x.active !== false && x.bucket === 'cash')) {
    if (latest[a.id]) bank += +latest[a.id].balance;
    for (const p of pend) if (p.account === a.id && p.inBalance === false) bank -= +p.net || 0;
  }
  const start = r2(bank);

  const flows = new Map(), charges = new Map(), big = new Map();
  const push = (m, d, x) => { if (!m.has(d)) m.set(d, []); m.get(d).push(x); };
  const flow = (d, x) => { if (d >= until) return; push(flows, d < today ? today : d, x); };
  const charge = (d, where, amount, x) => {
    if (!(amount > 0.004) || d >= until) return;
    if (where === 'bank' || !byId[where]) return flow(d, Object.assign({}, x, { amount: -amount, paidFrom: 'bank' }));
    push(charges, d < today ? today : d, Object.assign({}, x, { card: where, amount }));
  };
  for (const x of F.items || []) {
    const ev = evOf(x.id);
    if (ev && taxIds.has(ev.id)) continue;
    if (x.kind === 'incoming' && /^pay-/.test(x.id || '')) continue;
    if (x.kind === 'bill') { for (const c of cards) charge(x.date, c.id, -x.amount * share[c.id], { label: x.label, kind: 'bill' }); if (share.bank) flow(x.date, { label: x.label, amount: x.amount * share.bank, kind: 'bill' }); continue; }
    if (x.amount >= 0 || x.kind === 'invest') { flow(x.date, { label: x.label, amount: x.amount, kind: x.kind, id: x.id }); continue; }
    const where = whereOf(x.id, ev), id = baseId(x.id);
    if (!big.has(id)) big.set(id, { id, label: ev ? ev.label : x.label, amount: 0, where, auto: !S.cards[id], firstOn: x.date });
    big.get(id).amount = r2(big.get(id).amount + -x.amount);
    charge(x.date, where, -x.amount, { label: x.label, kind: 'big', id });
  }
  const checks = paychecks(ctx, S);
  for (const c of checks) if (c.date >= today) flow(c.date, { label: c.signOn ? `${c.label} paycheck, with the sign-on` : `${c.label} paycheck`, amount: c.amount, kind: 'pay', check: c });
  const ia = ((ctx.lastImport || {}).interestAccounts || [])[0], payDay = (ia && ia.payDay) || 31;
  for (const m of F.months || []) if (m.interest > 0.005) flow(businessDayOnOrBefore(m.ym, payDay), { label: 'Savings interest', amount: m.interest, kind: 'interest' });
  const T = S.taxes, fileOn = ctx.filedOn || T.fileOn;
  const refundOn = tax.refund && fileOn ? addDays(fileOn, +(T.refundDays || FACTS.refund.days)) : null;
  if (tax.refund && refundOn && (T.countRefund || ctx.filedOn)) for (const e of tax.refunds) flow(refundOn, { label: e.label, amount: +e.amount, kind: 'tax', id: e.id });
  const dueOn = tax.due ? (T.payOn || `${+tax.due.source.slice(6) + 1}-${FACTS.taxDue.day}`) : null;
  if (dueOn) for (const e of tax.owed) flow(dueOn, { label: e.label, amount: +e.amount, kind: 'tax', id: e.id });
  for (const x of extra || []) flow(x.date, x);

  const days = [], statements = cards.flatMap(c => c.due.slice());
  for (let d = today; d < until; d = addDays(d, 1)) {
    const evs = [], sp = (F.spend || {})[d] || 0;
    if (sp > 0) { for (const c of cards) { const v = sp * share[c.id]; c.cycle.amount += v; c.cycle.everyday += v; } bank -= sp * share.bank; }
    for (const ch of charges.get(d) || []) {
      const c = byId[ch.card]; c.cycle.amount += ch.amount;
      if (ch.kind === 'big') c.cycle.items.push({ label: ch.label, amount: r2(ch.amount), date: d, id: ch.id }); else c.cycle.everyday += ch.amount;
    }
    for (const f of flows.get(d) || []) { bank += f.amount; evs.push(f); }
    for (const c of cards) {
      for (const s of c.due.filter(s => s.dueOn === d)) { bank -= s.amount; evs.push({ label: `${c.name} statement`, amount: -s.amount, kind: 'statement', statement: s }); }
      c.due = c.due.filter(s => s.dueOn !== d);
      if ((!c.lastClose || d > c.lastClose) && closesOn(c.spec, d)) {
        const s = { card: c.id, name: c.name, closedOn: d, dueOn: dueAfter(c.spec, d), amount: r2(c.cycle.amount), everyday: r2(c.cycle.everyday), items: c.cycle.items, amex: isAmex(c) };
        if (s.amount > 0.004) { c.due.push(s); statements.push(s); }
        const credit = Math.min(0, s.amount);
        c.cycle = { amount: credit, everyday: credit, items: [], from: addDays(d, 1) };
      }
    }
    const owed = cards.reduce((a, c) => a + c.cycle.amount + c.due.reduce((x, s) => x + s.amount, 0), 0);
    days.push({ date: d, bank: r2(bank), cards: r2(owed), events: evs });
  }
  for (const s of statements) s.amex = s.amex != null ? s.amex : isAmex(byId[s.card] || {});
  return { start, days, statements, checks, share, cards: cards.map(c => ({ id: c.id, name: c.name, amex: isAmex(c) })), big: [...big.values()], fallback,
    tax: { refund: tax.refund, due: tax.due, fileOn, refundOn, dueOn, counted: !!(tax.refund && refundOn && (T.countRefund || ctx.filedOn)), filed: !!ctx.filedOn } };
}

function summarize(R, cushion) {
  const D = R.days;
  if (!D.length) return { low: null, red: null, short: null, need: null };
  const low = D.reduce((a, x) => (x.bank < a.bank ? x : a), D[0]);
  const below = t => {
    const idx = []; D.forEach((x, k) => { if (x.bank < t - 0.004) idx.push(k); });
    if (!idx.length) return null;
    const last = idx[idx.length - 1];
    return { from: D[idx[0]].date, to: D[last].date, days: idx.length, back: last + 1 < D.length ? D[last + 1].date : null };
  };
  const red = below(0), short = below(cushion);
  let need = null;
  if (short) {
    const lowBefore = D.filter(x => x.date <= short.to).reduce((a, x) => Math.min(a, x.bank), Infinity);
    const amount = r2(cushion - lowBefore), day = D.find(x => x.date === short.from);
    const cause = day.events.filter(e => e.amount < 0).sort((a, b) => a.amount - b.amount)[0] || null;
    need = { amount, ask: Math.ceil(amount / 100) * 100, from: short.from, by: short.from > D[0].date ? addDays(short.from, -1) : D[0].date, back: short.back, days: short.days, cause: cause ? { label: cause.label, amount: -cause.amount, statement: cause.statement || null } : null };
  }
  return { low: { date: low.date, bank: low.bank }, red, short, need };
}

function holdings(ctx, S, onDay) {
  const live = ctx.brokerage && Array.isArray(ctx.brokerage.lots) && ctx.brokerage.lots.length ? ctx.brokerage.lots : null;
  const lots = (live || S.brokerage.lots || []).filter(l => l && +l.value > 0);
  const now = ctx.brokerage ? +ctx.brokerage.value || 0 : 0, value = r2(now * (1 + (+S.brokerage.move || 0) / 100));
  if (!lots.length) return { value, lt: null, st: null, gain: null };
  const then = (!live && +S.brokerage.valueThen) || lots.reduce((a, l) => a + +l.value, 0), k = then > 0 ? value / then : 1;
  let lt = 0, st = 0;
  for (const l of lots) { const g = +l.value * k - +l.cost; if (!l.longFrom || onDay >= l.longFrom) lt += g; else st += g; }
  return { value, held: r2(now), lt: r2(lt), st: r2(st), gain: r2(lt + st) };
}

function bridgeOf(base, ctx, S) {
  const b = S.bridge || {};
  if (!b.source) return null;
  const need = base.sum.need, ask = given(b.amount) ? +b.amount : need ? need.ask : 0;
  const out = { source: b.source, rest: b.rest || null, flows: [], parts: [], unneeded: !need && !(+b.amount > 0) };
  if (out.unneeded) return out;
  const on = b.on || (need ? need.by : ctx.today), back = b.repayOn || (need && need.back) || null;
  const lend = (who, amount) => {
    if (!(amount > 0)) return;
    const loan = who === 'loan', A = loan ? Math.max(amount, FACTS.amexLoan.min) : amount;
    const aprFrom = !loan ? null : given(S.loan.apr) ? 'yours' : given(S.loan.offerMax) ? 'offer' : 'range';
    const apr = !loan ? 0 : aprFrom === 'yours' ? +S.loan.apr : aprFrom === 'offer' ? +S.loan.offerMax : FACTS.amexLoan.aprHigh;
    const interest = back ? r2(A * apr / 100 * daysBetween(on, back) / 365) : null;
    out.parts.push({ who, amount: r2(A), on, back, apr, aprFrom, aprGiven: aprFrom === 'yours', interest: interest || 0 });
    out.flows.push({ date: on, label: loan ? 'Amex personal loan' : 'Loan from family', amount: r2(A), kind: 'bridge' });
    if (back) out.flows.push({ date: back, label: loan ? 'Amex loan paid off' : 'Paid family back', amount: -r2(A + (interest || 0)), kind: 'bridge' });
  };
  if (b.source === 'brokerage') {
    const planned = b.sellOn || (need ? addDays(need.from, -LEAD.brokerage) : ctx.today), sellOn = planned < ctx.today ? ctx.today : planned, arrive = addDays(sellOn, 2);
    const H = holdings(ctx, S, sellOn);
    out.parts.push({ who: 'brokerage', amount: H.value, on: sellOn, arrive, gains: H });
    out.flows.push({ date: arrive, label: 'Brokerage sold', amount: H.value, kind: 'bridge' });
    if (ask > H.value + 0.5) { if (b.rest) lend(b.rest, Math.ceil((ask - H.value) / 100) * 100); else out.uncovered = r2(ask - H.value); }
  } else if (b.source === 'payOverTime') {
    const st = need && need.cause && need.cause.statement, cap = given(S.payOverTime.limit) ? +S.payOverTime.limit : Infinity;
    const carry = st ? Math.min(ask, st.amount, cap) : 0, due = need ? need.from : on;
    const apr = given(S.payOverTime.apr) ? +S.payOverTime.apr : FACTS.payOverTime.aprHigh;
    const days = back ? daysBetween(due, back) : 0, interest = r2(carry * apr / 100 * days / 365);
    let grace = 0;
    if (st && back) for (let d = due; d < back; d = addDays(d, 1)) grace += ((ctx.forecast.spend || {})[d] || 0) * (base.share[st.card] || 0) * apr / 100 * daysBetween(d, back) / 365;
    out.parts.push({ who: 'payOverTime', amount: r2(carry), on: due, back, apr, aprGiven: given(S.payOverTime.apr), interest: r2(interest + grace), grace: r2(grace), card: st ? st.card : null, cardName: st ? st.name : null });
    if (carry > 0) {
      out.flows.push({ date: due, label: `Left on ${st.name}’s Pay Over Time`, amount: r2(carry), kind: 'bridge' });
      if (back) out.flows.push({ date: back, label: `${st.name}’s Pay Over Time paid off`, amount: -r2(carry + interest + grace), kind: 'bridge' });
    }
    if (ask > carry + 0.5) out.uncovered = r2(ask - carry);
  } else lend(b.source === 'loan' ? 'loan' : 'family', ask);
  return out;
}

function run(ctx) {
  const S = settings(ctx.settings);
  const base = simulate(ctx, S, []);
  base.sum = summarize(base, S.cushion);
  const bridge = bridgeOf(base, ctx, S);
  let after = null;
  if (bridge && bridge.flows.length) { after = simulate(ctx, S, bridge.flows); after.sum = summarize(after, S.cushion); after.settings = S; }
  return Object.assign(base, { settings: S, until: ctx.until || ctx.forecast.until, bridge, after });
}

function costOf(R, ctx) {
  const S = R.settings, need = R.sum.need, br = R.bridge, after = R.after ? R.after.sum : R.sum;
  const out = { need, bridge: br, after, interest: 0, tax: 0, drag: 0, cost: 0, needs: [], notes: [], blocked: null, short: 0, unknown: false };
  if (!need) { out.unneeded = true; return out; }
  if (!br) { out.short = r2(S.cushion - R.sum.low.bank); return out; }
  const cause = need.cause && need.cause.statement;
  for (const p of br.parts) {
    if (p.who === 'family') out.needs.push('A family member');
    if (p.who === 'loan') {
      out.interest += p.interest; out.needs.push('Amex’s approval');
      if (p.aprFrom === 'offer') out.notes.push(`At ${p.apr}%, your offer’s maximum; the rate you’re approved at can only be lower.`);
      else if (p.aprFrom === 'range') out.notes.push(`At ${p.apr}%, the top of Amex’s range; your offer’s APR sets it.`);
      if (cause && cause.amex) out.blocked = `The shortfall is the ${cause.name} statement, and Amex says its loans can’t pay Amex card balances.`;
      if (p.amount > need.ask + 0.5) out.notes.push(`Borrows the ${B.fmt(FACTS.amexLoan.min)} minimum, more than the ${B.fmt(need.ask)} needed.`);
    }
    if (p.who === 'payOverTime') {
      out.interest += p.interest; out.needs.push(p.cardName ? `Pay Over Time on ${p.cardName}` : 'Pay Over Time');
      if (!cause || !cause.amex) out.blocked = 'The shortfall isn’t an Amex statement, so there’s nothing to leave on Pay Over Time.';
      else if (S.payOverTime.active === false) out.blocked = 'Pay Over Time is off on your card.';
      if (!p.aprGiven) out.notes.push(`At ${p.apr}%, the top of Amex’s range; your statement shows your rate.`);
      if (p.grace >= 0.5) out.notes.push(`Includes about ${B.fmt(Math.round(p.grace))} of interest on new charges while the balance is carried.`);
    }
    if (p.who === 'brokerage') {
      const G = p.gains, year = +p.on.slice(0, 4);
      out.sale = { on: p.on, year, value: p.amount, lt: G.lt, st: G.st, gain: G.gain };
      if (G.gain == null || !ctx.taxOnGain) out.unknown = true;
      else { const t = ctx.taxOnGain(year, { lt: G.lt, st: G.st }); if (t == null) out.unknown = true; else out.tax = r2(t); }
      const As = ctx.assumptions || {}, gap = Math.max(0, (+As.investReturn || 0) - (+As.cashApy || 0)) / 100;
      const backIn = need.back || R.until;
      out.drag = r2(p.amount * gap * Math.max(0, daysBetween(p.on, backIn)) / 365);
      if (G.st >= 25) out.notes.push(`${B.fmt(Math.round(G.st))} of the gain is short-term on ${B.label(p.on)}, taxed like pay.`);
    }
  }
  out.interest = r2(out.interest);
  out.short = r2(after.short ? S.cushion - after.low.bank : br.uncovered || 0);
  out.cost = r2(out.interest + out.tax + out.drag);
  out.credit = creditOf(R, ctx, br);
  if (br.parts.some(p => p.who === 'loan')) out.notes.push('May affect your credit score once you accept.');
  return out;
}

function creditOf(R, ctx, br) {
  const items = [], S = R.settings, limits = ctx.limits || {};
  let level = 'none';
  for (const p of (br && br.parts) || []) {
    if (p.who === 'loan') { level = 'some'; items.push('A hard inquiry when you accept: under 5 FICO points for most people, counting for a year', 'A new installment loan on your report; paid off early, it stays as a closed account'); }
    if (p.who === 'payOverTime') { if (level === 'none') level = 'some'; items.push(`No inquiry; the ${B.fmt(Math.round(p.amount))} carried shows in ${p.cardName ? `${p.cardName}’s` : 'the card’s'} reported balance until it’s paid`); }
  }
  let util = null;
  for (const [id, card] of Object.entries(S.cards || {})) {
    if (!(limits[card] > 0)) continue;
    const s = (R.statements || []).find(x => x.card === card && (x.items || []).some(i => i.id === id));
    if (!s) continue;
    const used = s.amount / limits[card];
    if (!util || used > util.used) util = { used, s, limit: limits[card] };
  }
  if (util) {
    if (util.used >= 0.3) level = 'more';
    items.unshift(`${util.s.name} reports about ${Math.round(util.used * 100)}% of its ${B.fmt(util.limit)} limit used at its ${B.label(util.s.closedOn)} close; paying before then lowers it`);
  }
  const loan = br && br.parts.some(p => p.who === 'loan'), pot = br && br.parts.some(p => p.who === 'payOverTime');
  const short = level === 'none' ? 'None' : [loan ? 'Inquiry + new loan' : null, pot ? 'Carried balance' : null, util && !loan ? 'Card nearly full' : null].filter(Boolean).join(' · ');
  const detail = [util ? `${util.s.name.split(' ')[0]} ${Math.round(util.used * 100)}% full ${B.label(util.s.closedOn)}` : null, loan ? 'inquiry: under 5 pts, a year' : null, pot ? 'on the card until paid' : null].filter(Boolean).join(' · ');
  return { level, short, detail, items: items.length ? items : ['No credit check and nothing new on your report'], util: util ? { used: util.used, card: util.s.name, on: util.s.closedOn } : null };
}

const pathSettings = (base, P) => Object.assign({}, base, { cards: Object.assign({}, base.cards, P.cards || {}), bridge: Object.assign({}, P.bridge || {}) });
function plannedSale(ctx, plan, key) {
  const P = (plan.paths || {})[key];
  if (!P || P.archived || !P.bridge || P.bridge.source !== 'brokerage') return null;
  const R = run(Object.assign({}, ctx, { settings: pathSettings(settings(plan.settings), P) }));
  const part = R.bridge && R.bridge.parts.find(p => p.who === 'brokerage');
  return part && part.amount >= 1 ? { label: 'Brokerage sold', on: part.on, arrive: part.arrive, value: part.amount, held: part.gains.held, lt: part.gains.lt || 0, st: part.gains.st || 0 } : null;
}

function compare(ctx, plan) {
  const base = settings(plan.settings), paths = plan.paths || {};
  const none = run(Object.assign({}, ctx, { settings: Object.assign({}, base, { bridge: {} }) }));
  const out = {};
  for (const [key, P] of Object.entries(paths)) {
    const R = run(Object.assign({}, ctx, { settings: pathSettings(base, P) }));
    out[key] = Object.assign({ key, name: P.name || key, summary: P.summary || '', archived: P.archived || null, R }, costOf(R, ctx));
  }
  const rank = x => (x.blocked ? 3 : x.short > 0.5 ? 2 : x.unknown ? 1 : 0);
  const order = Object.keys(out).sort((a, b) => rank(out[a]) - rank(out[b]) || out[a].cost - out[b].cost);
  const first = order.find(k => !out[k].archived);
  return { none, paths: out, order, best: first && !rank(out[first]) ? out[first] : null };
}

function check(doc) {
  const errs = [], plan = (doc && doc.plan) || {}, paths = plan.paths || {};
  if (!String((doc && doc.title) || '').trim()) errs.push('Give the simulation a title.');
  if (!Object.keys(paths).length) errs.push('Add at least one path.');
  for (const [k, P] of Object.entries(paths)) {
    if (!/^[a-z][A-Za-z0-9]*$/.test(k)) errs.push(`Path key “${k}”: letters and digits, starting lowercase.`);
    if (!P || !String(P.name || '').trim()) errs.push(`Path “${k}” needs a name.`);
    const s = P && P.bridge && P.bridge.source;
    if (s && !SOURCES.includes(s)) errs.push(`Path “${k}”: a bridge comes from ${SOURCES.join(', ')}.`);
    if (P && P.bridge && P.bridge.rest && !['family', 'loan'].includes(P.bridge.rest)) errs.push(`Path “${k}”: the rest comes from family or loan.`);
    if (P && P.archived && !/^\d{4}-\d{2}-\d{2}$/.test(P.archived)) errs.push(`Path “${k}”: archived is the day you set it aside (YYYY-MM-DD).`);
  }
  return errs;
}

const api = { FACTS, DEFAULTS, LEAD, SOURCES, run, compare, plannedSale, costOf, holdings, check, summarize, dueAfter, sharesOf };
if (node) module.exports = api; else root.Cashflow = api;
})(typeof window !== 'undefined' ? window : globalThis);
