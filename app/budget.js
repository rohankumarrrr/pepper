(function () {
'use strict';
const B = window.Budget;
const { usd, saver } = window.Kit;
const savePeriods = saver(700), saveEventList = saver(700);

const UI = { periodId: null, replanOpen: false, addOpen: false, sel: undefined, mode: 'cum' };
let CTX = null;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dLabel = d => `${MONTHS[+d.slice(5, 7) - 1]} ${+d.slice(8, 10)}`;
const dLong = d => `${dLabel(d)}, ${d.slice(0, 4)}`;
const money = v => usd(v, Math.abs(v) < 100 && v % 1 ? 2 : 0);
const ICON = {
  warn: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.6 15 14H1L8 1.6Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M8 6.2v3.4M8 11.6v.1" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
  info: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.4" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 7.3v4M8 4.9v.1" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
  ok: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5 6.5 12 13 4.5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

const periods = () => ((CTX.doc && CTX.doc.plan) || {}).periods || [];
function currentPeriod(list, today) {
  return list.find(p => p.start <= today && today <= p.end) || list.filter(p => p.start > today).sort((a, b) => (a.start < b.start ? -1 : 1))[0] || list[list.length - 1] || null;
}
function analyzeOf(ctx, p) {
  const list = ((ctx.doc && ctx.doc.plan) || {}).periods || [];
  const prev = list.filter(x => x.end < p.start).sort((a, b) => (a.end < b.end ? -1 : 1)).pop();
  return B.analyze(p, {
    rows: ctx.daily, balances: ctx.balances, accounts: ctx.accounts.accounts || ctx.accounts, categories: ctx.categories, transactions: ctx.transactions,
    coverage: (ctx.lastImport && ctx.lastImport.coverage) || {}, today: ctx.today, previousGoal: prev ? prev.cashGoal : 0,
    events: ctx.events, path: ctx.path, periods: list, deposits: ctx.deposits, bills: ctx.bills, lastImport: ctx.lastImport,
    openingForecast: ctx.openingFor ? ctx.openingFor(p.start) : null,
    bankRun: ctx.bankRun,
  });
}
const sharedEvents = () => (CTX.eventsDoc && CTX.eventsDoc.plan && CTX.eventsDoc.plan.events) || null;
function saveEvents() {
  const { eventsDoc: held, put, setStatus, changed } = CTX;
  changed('plans/events');
  saveEventList(async () => {
    const base = held.savedAt, doc = { savedAt: new Date().toISOString(), plan: held.plan };
    try { await put('plans/events', doc, base ? { 'if-match': base } : {}); held.savedAt = doc.savedAt; setStatus('saved'); }
    catch (e) { setStatus(e.code === 'conflict' ? 'conflict' : 'error'); }
  });
}
function paceOf(l) {
  const tol = Math.max(5, 0.03 * Math.abs(l.budget));
  if (l.pace > tol) return { cls: 'over', icon: ICON.warn, text: `${money(l.pace)} over pace` };
  if (l.pace < -tol) return { cls: 'under', icon: ICON.ok, text: `${money(-l.pace)} under pace` };
  return { cls: 'on', icon: ICON.ok, text: 'On pace' };
}

function save() {
  const { doc: held, put, setStatus, changed } = CTX;
  changed('budgets/periods');
  savePeriods(async () => {
    const base = held.savedAt;
    const doc = { savedAt: new Date().toISOString(), plan: Object.assign({}, held.plan, { periods: held.plan.periods.filter(x => !x.virtual) }) };
    try {
      await put('budgets/periods', doc, base ? { 'if-match': base } : {});
      held.savedAt = doc.savedAt;
      setStatus('saved');
    } catch (e) { setStatus(e.code === 'conflict' ? 'conflict' : 'error'); }
  });
}

function summary(ctx) {
  const list = ((ctx.doc && ctx.doc.plan) || {}).periods || [];
  const p = currentPeriod(list, ctx.today);
  if (!p) return null;
  const A = analyzeOf(ctx, p);
  return { period: p, A, warnings: A.flags.filter(f => f.level === 'warn'), over: A.lines.filter(l => paceOf(l).cls === 'over') };
}

function recentAverage() {
  const rows = CTX.actuals || [];
  const months = [...new Set(rows.filter(r => r.complete === true || r.complete === 'true').map(r => r.month))].sort().slice(-3);
  if (!months.length) return null;
  const byCat = {};
  for (const r of rows) if (months.includes(r.month)) byCat[r.cat] = (byCat[r.cat] || 0) + (+r.actual || 0) / months.length;
  return { months, byCat };
}

function replanView(A) {
  const p = A.period, next = B.replan(A);
  const days = B.span(next.at, p.end);
  const stale = !!(A.through && A.today && A.through < B.addDays(A.today, -1));
  const nb = l => next.budgets[l.key] || 0, left = l => l.budget - ((next.spent || {})[l.key] || 0);
  const due = l => (l.bills || []).filter(b => b.date >= next.at).reduce((a, b) => a + b.amount, 0);
  const free = l => Math.round(Math.max(0, nb(l) - due(l)) / days * 100) / 100;
  const rows = A.lines.filter(l => l.active || nb(l)).map(l => ({ key: l.key, label: l.label, left: left(l), budget: nb(l), change: nb(l) - left(l), perDay: free(l), due: due(l) }));
  const billsOn = (l, f) => (l.bills || []).filter(f).reduce((a, b) => a + b.amount, 0);
  const firstDay = A.lines.reduce((a, l) => a + free(l) + Math.min(nb(l), billsOn(l, b => b.date === next.at)), 0);
  return {
    next, days, stale, rows, held: rows.filter(r => r.budget > r.left + 0.5 && r.budget <= r.due + 0.005),
    startUnder: firstDay - (next.basis.spentToday || 0), planDay: A.lines.reduce((a, l) => a + free(l), 0), billsDue: A.lines.reduce((a, l) => a + due(l), 0),
  };
}

const savedPeriods = () => periods().filter(x => !x.virtual);
const dimOf = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const monthEndOf = d => `${d.slice(0, 7)}-${String(dimOf(+d.slice(0, 4), +d.slice(5, 7))).padStart(2, '0')}`;
function monthsOn(d, n) {
  let y = +d.slice(0, 4), m = +d.slice(5, 7) + n;
  y += Math.floor((m - 1) / 12); m = ((m - 1) % 12) + 1;
  return B.addDays(`${y}-${String(m).padStart(2, '0')}-${String(Math.min(+d.slice(8, 10), dimOf(y, m))).padStart(2, '0')}`, -1);
}
function defaultEnd(start) {
  const end = monthEndOf(start), dim = +end.slice(8);
  return dim - +start.slice(8) + 1 < dim / 2 ? monthEndOf(B.addDays(end, 1)) : end;
}
function autoLabel(start, end) {
  const y = end.slice(0, 4), whole = start.slice(8) === '01' && end === monthEndOf(end);
  if (whole) return start.slice(0, 7) === end.slice(0, 7) ? `${MONTHS[+start.slice(5, 7) - 1]} ${y}` : `${MONTHS[+start.slice(5, 7) - 1]}${start.slice(0, 4) !== y ? ` ${start.slice(0, 4)}` : ''} – ${MONTHS[+end.slice(5, 7) - 1]} ${y}`;
  return start.slice(0, 4) === y ? `${dLabel(start)} – ${dLabel(end)}, ${y}` : `${dLong(start)} – ${dLong(end)}`;
}
const sourcesOf = () => (CTX.costSources ? CTX.costSources() : []);
const prevOf = start => savedPeriods().filter(x => x.end < start).sort((a, b) => (a.end < b.end ? -1 : 1)).pop() || null;
function setupDefaults() {
  const saved = savedPeriods().sort((a, b) => (a.end < b.end ? -1 : 1)), last = saved[saved.length - 1];
  const start = last && last.end >= CTX.today ? B.addDays(last.end, 1) : CTX.today, end = defaultEnd(start);
  return followDates({ label: autoLabel(start, end), labelEdited: false, start, end, budgets: null, edited: [], recalc: true, pay: true, newEvents: [], errors: [], chosen: {} });
}
function followDates(S0) {
  const prev = prevOf(S0.start), plan = sourcesOf().find(x => x.onPlan && x.start <= B.addDays(S0.end, 1));
  if (!S0.chosen.kind) { S0.kind = prev && prev.cashGoal != null ? 'goal' : 'plan'; S0.goal = prev && prev.cashGoal != null ? +prev.cashGoal : 0; }
  if (!S0.chosen.source) S0.source = plan ? plan.id : recentAverage() ? 'lately' : 'blank';
  return S0;
}
function freshBudgets(S0) {
  const lately = recentAverage(), bills = CTX.bills || [];
  if (S0.source === 'lately' && lately) return B.budgetsFrom(S0.start, S0.end, () => lately.byCat, () => 'lately', bills);
  if (S0.source.startsWith('decision:')) { const src = sourcesOf().find(x => x.id === S0.source); return src ? B.budgetsFrom(S0.start, S0.end, src.profileOf, src.kindOf, bills) : {}; }
  if (S0.source.startsWith('copy:')) {
    const P = periods().find(x => x.id === S0.source.slice(5)), plan = P && (P.plans || []).slice().sort((a, b) => (a.at < b.at ? -1 : 1)).pop();
    const ratio = P ? B.span(S0.start, S0.end) / B.span(plan ? plan.at : P.start, P.end) : 0, out = {};
    for (const [k, v] of Object.entries((plan && plan.budgets) || {})) out[k] = Math.round(v * ratio / 5) * 5;
    return out;
  }
  return {};
}
function setupBudgets(S0) {
  const fresh = freshBudgets(S0), out = {};
  for (const [k] of CTX.categories || []) {
    out[k] = S0.edited.includes(k) && S0.budgets ? +S0.budgets[k] || 0 : Math.round((+fresh[k] || 0) * 100) / 100;
  }
  return out;
}
function planOf(S0) {
  const src = sourcesOf().find(x => x.onPlan && (x.payParts || x.payOf));
  return src && src.start ? B.planItems({ from: S0.start, to: S0.end, start: src.start, partsOf: src.payParts, payOf: src.payOf, vests: src.vests, investOf: src.investOf, label: `${src.name} pay`, name: src.name, matchName: src.name }) : { incoming: [], reserves: [] };
}
function setupNumbers(S0, ctx) {
  const days = S0.end >= S0.start ? B.span(S0.start, S0.end) : 0;
  const opening = S0.start > ctx.today && ctx.openingFor ? ctx.openingFor(S0.start) : null;
  const P = { start: S0.start, end: S0.end, eventNotes: {} };
  const ev = window.Events ? window.Events.forPeriod(P, ctx.events || [], ctx.path, ctx.today) : { reserves: [], incoming: [] };
  const cov = (ctx.lastImport && ctx.lastImport.coverage) || {}, thru = cov.transactionsThrough || ctx.today;
  const bctx = { daily: ctx.daily || [], transactions: ctx.transactions, events: ctx.events || [], path: ctx.path, periods: ((ctx.doc && ctx.doc.plan) || {}).periods || ctx.periods, today: ctx.today, through: thru };
  ev.reserves = ev.reserves.map(r => { const before = B.spentBeforeOf(r, P, bctx); return before != null ? Object.assign({}, r, { spentBefore: before }) : r; });
  const added = S0.newEvents.filter(x => x.label && +x.amount && x.date >= S0.start && x.date <= S0.end);
  const plan = S0.pay ? planOf(S0) : { incoming: [], reserves: [] }, pay = plan.incoming, invest = plan.reserves;
  const invested = invest.reduce((a, r) => a + r.total, 0);
  const reserved = ev.reserves.reduce((a, r) => a + B.setAside(r), 0) + added.filter(x => x.kind === 'out').reduce((a, x) => a + Math.abs(+x.amount), 0) + invested;
  const incoming = ev.incoming.reduce((a, x) => a + x.amount, 0) + added.filter(x => x.kind === 'in').reduce((a, x) => a + Math.abs(+x.amount), 0) + pay.reduce((a, x) => a + x.amount, 0);
  const budgetTotal = Object.values(S0.budgets).reduce((a, v) => a + (+v || 0), 0);
  return { days, opening, ev, pay, invest, invested, reserved, incoming, budgetTotal };
}
const endsOn = (S0, v) => (v === 'month' ? monthEndOf(S0.start) : v === 'one' ? monthsOn(S0.start, 1) : v === 'three' ? monthsOn(S0.start, 3) : B.addDays(v.slice(6), -1));
function setupView(ctx) {
  CTX = ctx;
  if (!UI.setup) UI.setup = setupDefaults();
  const S0 = UI.setup;
  if (S0.recalc || !S0.budgets) { S0.budgets = setupBudgets(S0); S0.recalc = false; }
  const N = setupNumbers(S0, ctx), saved = savedPeriods(), prev = prevOf(S0.start), lately = recentAverage(), sources = sourcesOf();
  const bills = B.billsIn(ctx.bills || [], S0.start, S0.end), cats = ctx.categories || [];
  const planned = periods().filter(x => x.virtual && x.start <= S0.end && x.end >= S0.start);
  const gap = prev && S0.start > B.addDays(prev.end, 1) ? [B.addDays(prev.end, 1), B.addDays(S0.start, -1)] : null;
  const quick = [['month', 'To the end of the month', 'Month’s end'], ['one', 'One month', '1 month'], ['three', 'Three months', '3 months']]
    .concat(sources.filter(x => x.onPlan && x.start > S0.start).map(x => [`until:${x.start}`, `Until ${x.name} starts`]));
  const srcNote = S0.source === 'lately' ? 'Your average month of spending, spread over these days, with bills on their due dates.'
    : S0.source.startsWith('decision:') ? (sources.find(x => x.id === S0.source) || {}).onPlan ? 'The option your plan follows: its budgets keep up with it until the period starts. Lines you change stay yours.' : 'A copy of that option’s living costs as they are now.'
    : S0.source.startsWith('copy:') ? 'That period’s latest plan, scaled by the day.' : 'Every line starts at $0.';
  const plan = planOf(S0);
  return { S: S0, N, saved, prev, lately, sources, bills, cats, after: B.addDays(S0.end, 1), goal: +S0.goal || 0, planned, gap, quick, endsOn: v => endsOn(S0, v), srcNote, planCount: plan.incoming.length + plan.reserves.length };
}
function setupSet(f, v, j) {
  const S0 = UI.setup;
  if (!S0) return false;
  const datesChanged = () => { if (!S0.labelEdited) S0.label = autoLabel(S0.start, S0.end); followDates(S0); S0.recalc = true; S0.errors = []; };
  if (f === 'label') { S0.label = v; S0.labelEdited = !!String(v).trim(); return false; }
  if (f === 'goal') { S0.goal = Math.max(0, parseFloat(v) || 0); S0.chosen.kind = true; return true; }
  if (f === 'start' || f === 'end') {
    if (!v) return false;
    S0[f] = v;
    if (f === 'start' && S0.end < S0.start) S0.end = defaultEnd(S0.start);
    datesChanged(); return true;
  }
  if (f === 'quick') { S0.end = endsOn(S0, v); datesChanged(); return true; }
  if (f === 'kind') { S0.kind = v; S0.chosen.kind = true; return true; }
  if (f === 'source') { S0.source = v; S0.chosen.source = true; S0.edited = []; S0.recalc = true; return true; }
  if (f === 'budget') { S0.budgets[j] = Math.max(0, parseFloat(v) || 0); if (!S0.edited.includes(j)) S0.edited.push(j); return true; }
  if (f === 'event') { const [k, g] = String(j).split(':'); S0.newEvents[+k][g] = g === 'amount' ? Math.abs(parseFloat(v) || 0) : v; return true; }
  if (f === 'pay') { S0.pay = !!v; return true; }
  if (f === 'add-out' || f === 'add-in') { S0.newEvents.push({ kind: f === 'add-in' ? 'in' : 'out', label: '', date: f === 'add-in' ? S0.start : S0.end, amount: 0 }); return true; }
  if (f === 'del-ev') { S0.newEvents.splice(+j, 1); return true; }
  return false;
}
function commitSetup(ctx) {
  CTX = ctx;
  const S0 = UI.setup, saved = savedPeriods();
  S0.errors = [];
  if (!String(S0.label || '').trim()) S0.errors.push('Give it a name.');
  if (!S0.start || !S0.end || S0.end < S0.start) S0.errors.push('It has to end on or after the day it starts.');
  const clash = saved.filter(x => x.start <= S0.end && x.end >= S0.start).sort((a, b) => (a.start < b.start ? -1 : 1));
  if (clash.length) S0.errors.push(`It overlaps ${clash.map(x => `${x.label} (${dLong(x.start)} to ${dLong(x.end)})`).join(' and ')}. Pick dates outside ${clash.length === 1 ? 'it' : 'them'}, or change ${clash.length === 1 ? 'that period' : 'those periods'} first.`);
  const half = S0.newEvents.filter(x => (x.label && !+x.amount) || (!x.label && +x.amount));
  if (half.length) S0.errors.push('Each new big expense or money you expect needs both a name and an amount (or remove it).');
  const outside = S0.newEvents.filter(x => x.label && +x.amount && (x.date < S0.start || x.date > S0.end));
  if (outside.length) S0.errors.push(`${outside.map(x => x.label).join(', ')} ${outside.length === 1 ? 'is' : 'are'} dated outside the period.`);
  if (S0.errors.length) return { errors: S0.errors };

  const budgets = Object.fromEntries(Object.entries(S0.budgets).filter(([, v]) => +v > 0).map(([k, v]) => [k, Math.round(+v * 100) / 100]));
  const p = {
    id: S0.start.slice(0, 7) + '-' + Date.now().toString(36).slice(-4), label: S0.label.trim(), start: S0.start, end: S0.end,
    cashGoal: S0.kind === 'goal' ? +S0.goal || 0 : null, opening: null,
    ...(S0.pay ? planOf(S0) : { incoming: [], reserves: [] }), weights: B.usualMonth(budgets, S0.start, S0.end, ctx.bills), eventNotes: {}, plans: [{ at: S0.start, budgets }],
  };
  if (S0.source.startsWith('decision:')) { const [, decision, option] = S0.source.split(':'); p.follow = { decision, option }; p.edited = S0.edited.slice(); }
  const list = sharedEvents(), adds = S0.newEvents.filter(x => x.label && +x.amount);
  if (list) adds.forEach((x, j) => list.push({ id: 'e' + Date.now().toString(36) + j, label: x.label.trim(), date: x.date, amount: (x.kind === 'in' ? 1 : -1) * Math.abs(+x.amount), kind: x.kind, applies: 'all' }));
  const withP = periods().filter(x => !(x.virtual && x.start <= p.end && x.end >= p.start)).concat([p]).sort((a, b) => (a.start < b.start ? -1 : 1));
  if (p.cashGoal != null) { const A = analyzeOf(Object.assign({}, ctx, { doc: { plan: { periods: withP } } }), p); p.plans[0].basis = { cash: A.opening.cash, onTheWay: A.onTheWayAtStart, goal: p.cashGoal, reserves: A.reservedAtStart, pot: A.pot }; }
  CTX.doc.plan.periods = withP;
  UI.periodId = p.id; UI.addOpen = false; UI.setup = null; UI.sel = null; UI.replanOpen = false;
  save();
  if (list && adds.length) saveEvents();
  if (p.start <= ctx.today) setTimeout(() => fetch('/api/refresh', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => {}), 1500);
  return { id: p.id };
}

const Edits = {
  replan(p, A) { const next = B.replan(A); p.plans = p.plans.filter(x => x.at < next.at).concat([next]); return ['period']; },
  line(p, l, v) {
    const plan = p.plans[p.plans.length - 1];
    plan.budgets[l.key] = Math.max(0, Math.round((v - (l.budget - l.segmentBudget)) * 100) / 100);
    if (p.follow && !(p.edited = p.edited || []).includes(l.key)) p.edited.push(l.key);
    delete p.virtual;
    return ['period'];
  },
  field(p, f, v) { p[f] = v; delete p.virtual; if (f === 'start' && p.plans.length && p.plans[0].at < p.start) p.plans[0].at = p.start; return ['period']; },
  row(p, row, f, v, sign) {
    if (Number.isNaN(v)) { if (f !== 'spentBefore') return []; v = 0; }
    const list = sharedEvents(), e = list && list.find(x => x.id === row.id);
    if (row.event && e) {
      if (f === 'spentBefore' || f === 'received') { const n = p.eventNotes = p.eventNotes || {}, note = n[row.id] = n[row.id] || {}; if (f === 'received') B.markReceived(note, v, CTX.today); else note[f] = v; delete p.virtual; return ['period']; }
      if (f === 'happens') { const to = e.happens && e.happens.to; if (!v) delete e.happens; else e.happens = to && to > v ? { from: v, to } : v; return ['events']; }
      if (f === 'total' || f === 'amount') window.Events.typeAmount(e, v, sign < 0 ? 'out' : 'in'); else e[f] = v;
      return ['events'];
    }
    const own = (f === 'total' || f === 'spentBefore' ? p.reserves : p.incoming) || [];
    const t = own.find(x => x.id === row.id);
    if (!t) return [];
    if (f === 'received') B.markReceived(t, v, CTX.today); else t[f] = v;
    delete t.estimate; delete p.virtual;
    return ['period'];
  },
  add(p, out, o) {
    o = o || {};
    const list = sharedEvents(), id = Date.now().toString(36), amount = Math.abs(+o.amount || 0);
    if (list) { list.push({ id: 'e' + id, label: o.label || (out ? 'New expense' : 'Money you expect'), date: o.date || (out ? p.end : p.start), amount: out ? -amount : amount, kind: out ? 'out' : 'in', applies: 'all' }); return ['events']; }
    if (out) (p.reserves = p.reserves || []).push({ id: 'r' + id, label: o.label || 'New expense', date: o.date || p.end, total: amount, spentBefore: 0, match: [] });
    else (p.incoming = p.incoming || []).push(Object.assign({ id: 'i' + id, label: o.label || 'Money you expect', amount, received: false }, o.date ? { date: o.date } : {}));
    delete p.virtual;
    return ['period'];
  },
  remove(p, row, out) {
    const list = sharedEvents();
    if (row.event && list) {
      const k = list.findIndex(e => e.id === row.id), docs = [];
      if (k >= 0) list.splice(k, 1);
      if (p.eventNotes && p.eventNotes[row.id]) { delete p.eventNotes[row.id]; docs.push('period'); }
      return docs.concat(['events']);
    }
    const own = (out ? p.reserves : p.incoming) || [], k = own.findIndex(x => x.id === row.id);
    if (k >= 0) own.splice(k, 1);
    delete p.virtual;
    return ['period'];
  },
  reopen(p) {
    const latest = B.latestBalances(CTX.balances), accts = (CTX.accounts.accounts || CTX.accounts).filter(x => x.active !== false && (x.bucket === 'cash' || x.bucket === 'card'));
    const dates = accts.map(x => latest[x.id] && latest[x.id].date).filter(Boolean).sort(), asOf = dates[dates.length - 1] || CTX.today;
    const cov = (CTX.lastImport && CTX.lastImport.coverage) || {}, notIn = new Set((cov.pending || []).filter(x => x.inBalance === false).map(x => x.account));
    const held = new Set((cov.pending || []).filter(x => x.inBalance === true).flatMap(x => x.ids || [])), byAcct = {};
    for (const t of CTX.transactions || []) if (t.pending && !held.has(t.id) && t.date < asOf && notIn.has(t.account) && accts.some(x => x.id === t.account)) byAcct[t.account] = Math.round(((byAcct[t.account] || 0) + +t.amount) * 100) / 100;
    const pendingNet = Math.round(Object.values(byAcct).reduce((s, v) => s + v, 0) * 100) / 100;
    p.opening = Object.assign({ asOf, source: `Bank balances, ${dLabel(asOf)}`, accounts: Object.fromEntries(accts.filter(x => latest[x.id]).map(x => [x.id, +latest[x.id].balance])) },
      pendingNet ? { pendingNet, pendingByAccount: byAcct } : { pendingByAccount: {} });
    const A = analyzeOf(CTX, p);
    if (p.plans.length === 1) p.plans[0].basis = { cash: A.opening.cash, onTheWay: A.onTheWayAtStart, goal: +p.cashGoal || 0, reserves: A.reservedAtStart, pot: A.pot };
    delete p.virtual;
    return ['period'];
  },
  drop(p) { CTX.doc.plan.periods = periods().filter(x => x.id !== p.id); return ['period']; },
};
const persist = docs => { if (docs.includes('period')) save(); if (docs.includes('events')) saveEvents(); };

window.BudgetPage = {
  summary, analyze: analyzeOf, current: currentPeriod, paceOf, replanView,
  lately: ctx => { CTX = ctx; return recentAverage(); },
  edit: (ctx, change) => { CTX = ctx; persist(change(Edits) || []); },
  setup: { view: setupView, set: setupSet, save: commitSetup, drop: () => { UI.setup = null; UI.addOpen = false; } },
};
})();
