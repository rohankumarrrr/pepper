(function () {
'use strict';
const { $, esc, usd } = window.Kit;
const B = window.Blocks, CF = window.Cashflow, BU = window.Budget, SK = window.SimKit;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dl = d => (d ? `${MON[+d.slice(5, 7) - 1]} ${+d.slice(8, 10)}` : '');
const dly = d => (d ? `${dl(d)}, ${d.slice(0, 4)}` : '');
const fig = (v, o) => B.money(v, o);
const plain = v => usd(Math.round(v));
const signed = v => (v > 0.5 ? '+' : v < -0.5 ? '−' : '') + usd(Math.abs(Math.round(v)));
const given = v => v != null && v !== '';
const canPayOverTime = c => c.amex && /gold|platinum|green/i.test(c.name);
const WHO = { family: 'Family', brokerage: 'Brokerage', loan: 'Amex loan', payOverTime: 'Pay Over Time' };
let CTX = null, EL = null, SEL = null, LEVERS = [], draw = () => {};

const user = () => (CTX.doc.plan = CTX.doc.plan || {});
const getPath = (o, p) => p.split('.').reduce((a, k) => (a == null ? a : a[k]), o);
function setPath(o, p, v) { const ks = p.split('.'); let x = o; for (let i = 0; i < ks.length - 1; i++) x = x[ks[i]] = x[ks[i]] && typeof x[ks[i]] === 'object' ? x[ks[i]] : {}; if (v === undefined) delete x[ks[ks.length - 1]]; else x[ks[ks.length - 1]] = v; }
const fromDefaults = p => (/^settings\./.test(p) ? getPath({ settings: CF.DEFAULTS }, p) : undefined);
const valueOf = p => { const v = getPath(CTX.plan, p); return v === undefined ? fromDefaults(p) : v; };
const baseOf = p => { const v = getPath(CTX.defaults, p); return v === undefined ? fromDefaults(p) : v; };
const saves = new Map();
function save() {
  const { id, doc: held, put, setStatus, changed } = CTX, key = `plan/${id}`;
  changed(key);
  if (!saves.has(id)) saves.set(id, window.Kit.saver(600));
  saves.get(id)(async () => {
    const base = held.savedAt, doc = { savedAt: new Date().toISOString(), plan: held.plan };
    try { await put(key, doc, base ? { 'if-match': base } : {}); held.savedAt = doc.savedAt; setStatus('saved'); }
    catch (e) { setStatus(e.code === 'conflict' ? 'conflict' : 'error'); }
  });
}
function change(path, value, except) {
  if (value === undefined) return;
  setPath(user(), path, SK.segVal(value) === SK.segVal(baseOf(path)) ? undefined : value);
  CTX.saved(); CTX.plan = CTX.merged(user());
  save();
  CTX.model = CTX.rerun(CTX.plan);
  draw({ except });
}
const selKey = () => `pepper-flow-sel:${CTX.id}`;
function pick(key) { SEL = key; try { localStorage.setItem(selKey(), key); } catch (e) {  } draw({ panel: true }); }
function archive(key, on) {
  const p = `paths.${key}.archived`;
  setPath(user(), p, on || (baseOf(p) ? false : undefined));
  const U = user().paths;
  if (U && U[key] && !Object.keys(U[key]).length) delete U[key];
  if (U && !Object.keys(U).length) delete user().paths;
  CTX.saved(); CTX.plan = CTX.merged(user());
  save();
  CTX.model = CTX.rerun(CTX.plan);
  draw({ panel: true });
}

const color = k => (CTX.styles[k] || {}).color || 'var(--muted)';
const dot = k => `<span class="fl-dot" style="--c:${color(k)}" aria-hidden="true"></span>`;
const checksAhead = R => (R.checks || []).filter(c => c.date >= CTX.today);
const shown = C => C.order.filter(k => !C.paths[k].blocked && !C.paths[k].archived);
const hiddenOnes = C => C.order.filter(k => C.paths[k].blocked && !C.paths[k].archived);
const archivedOnes = C => Object.keys(C.paths).filter(k => C.paths[k].archived).sort((a, b) => (C.paths[a].archived < C.paths[b].archived ? 1 : C.paths[a].archived > C.paths[b].archived ? -1 : C.order.indexOf(a) - C.order.indexOf(b)));
function contents(s) {
  if (s.known) return 'Already closed, not paid yet';
  const parts = (s.items || []).slice().sort((a, b) => b.amount - a.amount).map(x => `${x.label.replace(/\s*\(\d+ of \d+\)$/, '')} ${plain(x.amount)}`);
  if (s.everyday >= 1) parts.push(`everyday ${plain(s.everyday)}`);
  return parts.join(' · ');
}
function how(P) {
  const br = P.bridge;
  if (P.unneeded) return 'Not needed: nothing runs short on this path.';
  if (!br || !br.parts.length) return '';
  return br.parts.map(p => (p.who === 'brokerage' ? `Sell ${dl(p.on)}: ${plain(p.amount)}${P.sale && P.sale.gain != null ? `, ${plain(P.sale.gain)} gain${P.sale.st >= 25 ? ` (${plain(P.sale.st)} short-term)` : ', long-term'}` : ''}`
    : p.who === 'payOverTime' ? `Leave ${plain(p.amount)} of the ${dl(p.on)} statement on Pay Over Time until ${p.back ? dl(p.back) : 'later'}`
    : `${WHO[p.who]}: ${plain(p.amount)} ${dl(p.on)}${p.back ? ` → ${dl(p.back)}` : ''}`)).join(' · ');
}
function costParts(P) {
  const apr = (((P.bridge && P.bridge.parts) || []).find(x => x.apr) || {}).apr;
  const bits = [P.tax ? ['tax', P.tax] : null, P.drag >= 1 ? ['growth', P.drag] : null, P.interest >= 1 ? [`interest${apr ? ` at ${apr}%` : ''}`, P.interest] : null].filter(Boolean);
  if (P.unknown) return 'tax unknown: no lots for the brokerage';
  if (!bits.length) return P.unneeded ? 'not needed' : 'no interest';
  return bits.length === 1 ? bits[0][0] : bits.map(([l, v]) => `${l} ${plain(v)}`).join(' + ');
}

function chartLines(m) {
  const C = m.C, D = C.none.days, keys = shown(C);
  const raw = Object.fromEntries(keys.map(k => [k, (C.paths[k].R.after || C.paths[k].R).days.map(x => x.bank)]));
  const base = D.map(x => x.bank), all = [].concat(base, ...Object.values(raw));
  const tol = Math.max(50, (Math.max(...all) - Math.min(...all)) * 0.012);
  const groups = [];
  for (const k of keys) {
    const g = groups.find(G => raw[G.keys[0]].every((x, i) => Math.abs(x - raw[k][i]) <= tol));
    if (g) g.keys.push(k); else groups.push({ keys: [k] });
  }
  let first = Infinity;
  for (const G of groups) {
    const a = raw[G.keys[0]].map((x, i) => Math.abs(x - base[i]) > tol);
    G.values = raw[G.keys[0]].map((x, i) => (a[i] || a[i - 1] || a[i + 1] ? x : null));
    if (a.indexOf(true) >= 0) first = Math.min(first, a.indexOf(true));
  }
  const need = C.none.sum.need, back = need && need.back ? D.findIndex(x => x.date === need.back) : -1;
  const from = isFinite(first) ? Math.max(0, first - 14) : 0, to = back >= 0 ? Math.min(D.length - 1, back + 28) : D.length - 1;
  return { from, to, base, groups };
}

function pathRows(m, key) {
  const P = m.C.paths[key];
  if (!P) return null;
  const rows = [];
  if (P.need && m.C.none.sum.need && P.need.from !== m.C.none.sum.need.from) rows.push({ icon: 'alert', hue: 'var(--amber)', title: `On this path it runs short ${dl(P.need.from)}`, sub: `${esc(P.need.cause ? P.need.cause.label : '')}${P.need.cause ? `, ${plain(P.need.cause.amount)}` : ''}`, value: fig(P.need.ask), amount: P.need.ask, valueSub: 'needed' });
  for (const p of (P.bridge && P.bridge.parts) || []) {
    if (p.who === 'brokerage') rows.push({ icon: 'trend', hue: 'var(--c-fidelity)', title: `Sell the brokerage ${dl(p.on)}`, sub: `In checking about ${dl(p.arrive)}. ${P.sale && P.sale.gain != null ? `Gain ${plain(P.sale.gain)}: ${plain(P.sale.lt)} long-term, ${plain(P.sale.st)} short-term; taxed with your ${P.sale.year} return.` : ''}`, value: fig(p.amount), amount: p.amount, valueSub: P.tax ? `tax ${plain(P.tax)}` : '' });
    else if (p.who === 'payOverTime') rows.push({ bank: p.cardName || 'Amex', title: `Leave part of ${esc(p.cardName || 'the statement')} on Pay Over Time`, sub: `Pay the rest ${dl(p.on)}; pay this off ${p.back ? dl(p.back) : 'later'} at ${p.apr}%${p.aprGiven ? '' : ' (top of the range)'}.`, value: fig(p.amount), amount: p.amount, valueSub: `interest ${plain(p.interest)}` });
    else rows.push(Object.assign(p.who === 'family' ? { icon: 'user', hue: 'var(--c-wellness)' } : { bank: 'Amex' }, { title: p.who === 'family' ? 'Borrow from family' : 'Amex personal loan', sub: `In by ${dl(p.on)}, ask by ${dl(BU.addDays(p.on, -(CF.LEAD[p.who] || 0)))}; pay back ${p.back ? dl(p.back) : 'when you’re above your cushion'}${p.who === 'loan' ? ` at ${p.apr}%${p.aprGiven ? '' : ' (top of the range)'}` : ''}.`, value: fig(p.amount), amount: p.amount, valueSub: p.interest ? `interest ${plain(p.interest)}` : '0% interest' }));
  }
  if (P.needs.length) rows.push({ icon: 'check', hue: 'var(--c-other)', title: 'What it takes', sub: esc(P.needs.join(' · ')), value: '' });
  if (P.credit) rows.push({ icon: 'shield', hue: 'var(--c-tax)', title: `Credit: ${esc(P.credit.short)}`, sub: esc(P.credit.items.join('. ') + '.'), value: '' });
  return { P, rows, low: P.after && P.after.low, note: esc(how(P) || P.summary) };
}

function taxRows(m) {
  const R = m.C.none, T = R.tax, S = R.settings, need = R.sum.need;
  if (!T.refund && !T.due) return null;
  const rows = [];
  const variant = patch => { const p = JSON.parse(JSON.stringify(user())); for (const [k, v] of Object.entries(patch)) setPath(p, k, v); return CTX.rerun(CTX.merged(p)).C.none; };
  const say = (X, label) => { const s = X.sum; return s.short ? `${label}: lowest ${plain(s.low.bank)}, under your cushion ${s.short.days} days (${dl(s.short.from)} – ${dl(s.short.to)})` : `${label}: never under your cushion`; };
  if (T.refund) {
    const sub = T.filed ? `Filed ${dl(T.fileOn)}; counted on ${dl(T.refundOn)}` : T.counted ? `Counted on ${dl(T.refundOn)}, 3 weeks after you file ${dl(T.fileOn)}`
      : T.fileOn ? `Not counted. Filing ${dl(T.fileOn)}, it would land about ${dl(T.refundOn)}` : 'Not counted. Set when you’ll file in Model inputs';
    rows.push({ icon: 'inbox', hue: 'var(--c-tax)', title: 'Tax refund', sub, value: `<span class="t-good">${signed(+T.refund.amount)}</span>`, amount: +T.refund.amount, valueSub: 'estimate' });
  }
  if (T.due) {
    const during = need && T.dueOn >= need.from && (!need.back || T.dueOn < need.back);
    rows.push({ icon: 'file', hue: 'var(--c-tax)', title: 'Tax you owe', sub: `Paid ${dl(T.dueOn)}${during ? ', while you’re short' : ''}`, value: signed(+T.due.amount), amount: +T.due.amount, valueSub: 'due Apr 15' });
  }
  const notes = [];
  if (need && T.refund && T.fileOn && !T.filed) { const other = variant({ 'settings.taxes.countRefund': !T.counted || null }); notes.push(say(T.counted ? other : R, 'Without the refund'), say(T.counted ? R : other, `With it on ${dl(T.refundOn)}`)); }
  if (need && T.due && T.fileOn && T.dueOn !== T.fileOn) { const early = variant({ 'settings.taxes.payOn': T.fileOn }); if (Math.abs(early.sum.low.bank - R.sum.low.bank) >= 1) notes.push(say(early, `Paying it when you file (${dl(T.fileOn)})`)); }
  if (need && T.refund && !T.filed) {
    const by = BU.addDays(need.by, -(+(S.taxes.refundDays || CF.FACTS.refund.days)));
    notes.push(`To have the refund by ${dl(need.by)}, file by ${dl(by)}: it takes about 3 weeks.${S.taxes.formsBy ? ` Your last form may not come until about ${dl(S.taxes.formsBy)}.${S.taxes.formsNote ? ` ${S.taxes.formsNote.replace(/\.?$/, '.')}` : ''}` : ''}`);
  }
  return { rows, notes };
}

function moveRows(m, key) {
  const P = m.C.paths[key], R = P ? P.R : m.C.none, need = R.sum.need, D = (R.after || R).days;
  const end = BU.addDays(need && need.back ? need.back : CTX.today, need ? 21 : 60);
  const rows = [];
  let prev = R.start;
  for (const x of D) {
    if (x.date > end) break;
    const evs = x.events.slice().sort((a, b) => b.amount - a.amount), spent = prev + evs.reduce((a, e) => a + e.amount, 0) - x.bank;
    let run = prev - spent;
    prev = x.bank;
    for (const e of evs) {
      run += e.amount;
      if (Math.abs(e.amount) < 100 || e.kind === 'interest') continue;
      const cause = need && e.statement && need.cause && need.cause.statement === e.statement;
      const g = e.kind === 'statement' ? { bank: e.statement.name } : e.kind === 'pay' ? { icon: 'briefcase', hue: 'var(--c-plan)' }
        : e.kind === 'tax' ? { icon: 'file', hue: 'var(--c-tax)' } : e.kind === 'bridge' ? { path: key } : e.kind === 'invest' ? { icon: 'trend', hue: 'var(--c-subscriptions)' }
        : { icon: e.amount > 0 ? 'inbox' : 'receipt', hue: e.amount > 0 ? 'var(--c-groceries)' : 'var(--c-other)' };
      const sub = e.kind === 'statement' ? `${dl(x.date)} · ${contents(e.statement)}` : e.kind === 'pay' && e.check && e.check.signOn ? `${dl(x.date)} · sign-on ${plain(e.check.signOn)} after bonus withholding${e.check.back ? `, ${plain(e.check.back)} paid back` : ''}` : e.kind === 'pay' && e.check && e.check.back ? `${dl(x.date)} · ${plain(e.check.back)} paid back` : dl(x.date);
      rows.push(Object.assign(g, { date: x.date, title: esc(e.kind === 'statement' ? e.statement.name : e.label), sub, value: `<span class="${e.amount < 0 ? '' : 't-good'}">${signed(e.amount)}</span>`, amount: e.amount, left: run, valueSub: `leaves ${plain(run)}`, cause: !!cause, cls: `${cause ? 'fl-cause ' : ''}${run < 0 ? 'fl-neg' : ''}` }));
    }
  }
  return rows;
}

function openRows(m) {
  const C = m.C, R = C.none, S = R.settings, need = R.sum.need, st = need && need.cause && need.cause.statement, rows = [];
  const ev = id => (m.ctx.events || []).find(e => e.id === id) || {}, exp = id => (CTX.expenses || []).find(x => x.id === id);
  const billOf = id => R.statements.find(s => (s.items || []).some(i => i.id === id));
  let named = false;
  for (const b of R.big.filter(x => !need || !need.back || x.firstOn < need.back).sort((a, c) => c.amount - a.amount)) {
    const e = ev(b.id), x = e.expense && exp(e.expense);
    if (!x || x.kind === 'envelope') continue;
    const gap = Math.min(b.amount, Math.max(0, (+x.expected || 0) - (+x.firm || 0))), on = billOf(b.id), bits = [];
    if (gap >= 100) bits.push(gap >= b.amount - 1 ? 'all of it is still a guess' : `${plain(gap)} of it is still a guess`);
    if (x.start && x.end && x.start === x.end && x.kind === 'trip') bits.push('no trip dates yet');
    if (on && x.start && x.end && x.start <= on.closedOn && x.end > on.closedOn) bits.push(`it’s counted as charged ${dl(b.firstOn)}, but what you spend after ${dl(on.closedOn)} is due a month later`);
    if (!bits.length) continue;
    const s = bits.join('; '), short = !named && st && on === st;
    if (short) named = true;
    rows.push({ icon: 'plane', hue: 'var(--c-events)', title: `${esc(b.label)}, ${plain(b.amount)}`, sub: `${esc(s[0].toUpperCase() + s.slice(1))}.${on ? ` It’s on the ${dl(on.dueOn)} ${esc(on.name)} bill${short ? ', the one that runs you short' : ''}.` : ''}`, href: `#planned/${x.id}`, value: 'Planned' });
  }
  const pays = checksAhead(R).slice(0, 2);
  if (pays.length) rows.push({ icon: 'briefcase', hue: 'var(--c-plan)', title: 'Your first paychecks', sub: `${pays.map(c => `${plain(c.amount)} ${dl(c.date)}${c.signOn ? ' with the sign-on, withheld at the flat rates for a bonus' : ''}`).join('; ')}. Your first paystub firms them up. If the first check slips, change First paycheck in Model inputs.` });
  for (const e of (m.ctx.events || []).filter(x => x.payback && +x.payback.amount > 0 && (!need || !x.payback.by || x.payback.by < (need.back || '9')))) rows.push({ icon: 'inbox', hue: 'var(--c-groceries)', title: `${esc(e.payback.from || 'A payback')}: ${plain(e.payback.amount)}`, sub: `Counted${e.payback.by ? ` by ${dl(e.payback.by)}` : ''}, for ${esc(e.label.split(',')[0])}. If it’s late, the low point is up to ${plain(e.payback.amount)} lower.` });
  if (R.cards.some(c => c.amex) && !given(S.loan.apr)) rows.push({ bank: 'Amex', title: 'Your Amex loan rate', sub: `${S.loan.offerMax ? `Priced at your offer’s ${S.loan.offerMax}% maximum; your approved rate can be lower, and you’ll see it when you apply.` : `Priced at ${CF.FACTS.amexLoan.aprHigh}%, the top of Amex’s range, until you apply.`} An offer can change or go away, so check it’s still there before you count on it.` });
  if (R.cards.some(canPayOverTime) && !given(S.payOverTime.apr)) rows.push({ bank: R.cards.find(canPayOverTime).name, title: 'Pay Over Time', sub: `${S.payOverTime.active ? `Active${S.payOverTime.activeSince ? ` since ${dly(S.payOverTime.activeSince)}` : ''}` : 'Check it’s on (Account Services → Payment & Credit Options → Manage Pay Over Time)'}${given(S.payOverTime.limit) ? `, with a ${plain(S.payOverTime.limit)} limit, enough to carry the gap` : ''}. Still to check: your APR, in the interest section of your statement (priced at ${CF.FACTS.payOverTime.aprHigh}%, the top of Amex’s range, until you set it).` });
  const T = CTX.taxEstimated;
  if (T && T.inputs.length) rows.push({ icon: 'file', hue: 'var(--c-tax)', title: `${T.year} taxes`, sub: `${esc((a => { const s = a.length > 1 ? `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}` : a[0]; return s[0].toUpperCase() + s.slice(1); })(T.inputs.map(k => ({ taxableInterest: 'interest', qualifiedDividends: 'dividends', rothConversion: 'the Roth conversion' }[k] || k))))} ${T.inputs.length > 1 ? 'are' : 'is'} still estimated. A sale’s tax depends on them: gains past the 0% bracket pay 15%.`, href: '#taxes', value: 'Taxes' });
  return rows;
}

function sources(m) {
  const R = m.C.none, F = CF.FACTS, share = R.share, cards = R.cards, S = R.settings, bk = S.brokerage;
  const split = cards.map(c => `${esc(c.name)} ${Math.round((share[c.id] || 0) * 100)}%`).concat(share.bank >= 0.005 ? [`checking ${Math.round(share.bank * 100)}%`] : []).join(', ');
  const signOn = (R.checks || []).find(c => c.signOn > 0 && c.date >= CTX.today);
  const method = [
    'Spending follows your budget periods and planned expenses (the same forecast as Net worth), then lands on your cards: statements close on their days and are paid in full on their due dates.',
    `Everyday spending splits the way you’ve paid for the last 60 days: ${split || 'no purchases yet'}. Big expenses go on ${R.fallback === 'bank' ? 'checking' : esc((cards.find(c => c.id === R.fallback) || {}).name || 'your main card')} unless a path or Model inputs puts them elsewhere.`,
    signOn ? `The sign-on check is ${plain(signOn.amount)}, with its ${plain(signOn.signOn)} sign-on withheld at bonus rates. Your plan counts ${plain(signOn.planned)}; the difference comes back when you file.` : null,
    'A path’s cost is what it costs you in cash: interest, the tax on gains in the year they’re sold, and what the money would have earned invested over savings until you’d buy back in. Selling resets your cost basis, so part of that tax is tax you’d have paid later anyway.',
    'Savings interest lands on its payment day. Your tax refund counts only once you choose to count it.',
  ].filter(Boolean);
  const groups = [{ title: 'How it’s worked out', items: method }];
  const live = m.ctx.brokerage && m.ctx.brokerage.lots, list = live || bk.lots || [];
  if (list.length) groups.push({ title: live ? 'Your brokerage’s lots, today' : `Your brokerage, as entered${bk.checked ? ` (${dly(bk.checked)})` : ''}`, items: list.map(l => `${l.longFrom ? `Long-term from ${dly(l.longFrom)}` : 'Long-term now'}: worth ${plain(l.value)}, cost ${plain(l.cost)}, gain ${signed(l.value - l.cost)}`),
    note: live ? 'Your lots carried forward through the daily share counts, at today’s prices: <a href="#networth">Net worth, Investments</a>.' : `Worth ${plain(bk.valueThen)} then; it’s worth ${plain(m.ctx.brokerage.value)} now, and the gains move with it.` });
  for (const [title, f] of [['Amex personal loan', cards.some(c => c.amex) && F.amexLoan], ['Pay Over Time', cards.some(canPayOverTime) && F.payOverTime], ['Long-term gains', F.holding], ['Your credit', F.credit], ['Tax refund', F.refund], ['Tax forms', F.forms], ['Tax you owe', R.tax.due && F.taxDue], ['A loan from family', F.family], ['Bonus withholding', F.withholding]].filter(([, f]) => f))
    groups.push({ title, items: f.points.map(esc), links: f.sources });
  return { checked: F.checked, groups };
}

function buildLevers(m) {
  const C = m.C, F = CF.FACTS, R = C.none, need = () => CTX.model.C.none.sum.need;
  const big = R.big.filter(b => b.amount >= 100), fallback = R.fallback === 'bank' ? 'Checking' : (R.cards.find(c => c.id === R.fallback) || {}).name || 'Your main card';
  const cardOpts = [[null, `${fallback} (most of your spending)`]].concat(R.cards.map(c => [c.id, c.name]), [['bank', 'Checking (debit or transfer)']]);
  const optLabel = (opts, v) => { const o = opts.find(x => SK.segVal(x[0]) === SK.segVal(v == null ? null : v)); return o ? o[1] : ''; };
  const groups = [
    { group: 'Every path', items: [
      { id: 'fl-cushion', path: 'settings.cushion', type: 'range', min: 0, max: 3000, step: 100, label: 'Cushion', fmt: v => plain(v), hint: 'What you want left in checking and savings at the lowest point. Each path is sized to keep it.' },
      { id: 'fl-firstpay', path: 'settings.firstPay', type: 'seg', opts: [['on-time', 'On time'], ['late', 'With the second']], label: 'First paycheck', fmt: v => (v === 'late' ? 'with the second' : 'on time'), hint: 'A new hire who misses the first payroll cutoff is paid for both periods on the second payday.' },
      { id: 'fl-move', path: 'settings.brokerage.move', type: 'range', min: -30, max: 30, step: 1, label: 'Market move before you sell', fmt: v => (+v > 0 ? '+' : '') + (+v || 0) + '%', hint: 'A what-if on what the brokerage is worth, and its gains, when it’s sold.' },
    ] },
    { group: 'Rates', items: [
      { id: 'fl-loanapr', path: 'settings.loan.apr', type: 'range', min: F.amexLoan.aprLow, max: +(valueOf('settings.loan.offerMax') || F.amexLoan.aprHigh), step: 0.01, nullAs: +(valueOf('settings.loan.offerMax') || F.amexLoan.aprHigh), label: 'Amex loan APR', fmt: v => (v != null ? `${v}%` : valueOf('settings.loan.offerMax') ? `${valueOf('settings.loan.offerMax')}%, your offer’s max` : `${F.amexLoan.aprHigh}%, top of range`), hint: `${valueOf('settings.loan.offerMax') ? `Your pre-approved offer’s maximum is ${valueOf('settings.loan.offerMax')}%; the rate you get can only be lower. ` : ''}Amex’s rates run ${F.amexLoan.aprLow}% to ${F.amexLoan.aprHigh}%, and yours shows when you apply.` },
      { id: 'fl-potapr', path: 'settings.payOverTime.apr', type: 'range', min: F.payOverTime.aprLow, max: F.payOverTime.aprHigh, step: 0.01, nullAs: F.payOverTime.aprHigh, label: 'Pay Over Time APR', fmt: v => (v == null ? `${F.payOverTime.aprHigh}%, top of range` : `${v}%`), hint: `Amex’s Pay Over Time runs ${F.payOverTime.aprLow}% to ${F.payOverTime.aprHigh}% variable; your statement shows yours.` },
    ] },
    { group: 'Taxes', items: [
      { id: 'fl-file', path: 'settings.taxes.fileOn', type: 'date', label: 'You’ll file on', fmt: v => (v ? dl(v) : 'Not set'), hint: 'The refund lands about 3 weeks later, if you count it.' },
      { id: 'fl-count', path: 'settings.taxes.countRefund', type: 'seg', opts: [[false, 'Don’t count it'], [true, 'Count it']], label: 'Tax refund', fmt: v => (v ? 'counted' : 'not counted'), hint: 'Off until you file: a refund can take longer than 3 weeks.' },
      { id: 'fl-refdays', path: 'settings.taxes.refundDays', type: 'range', min: 7, max: 60, step: 1, nullAs: F.refund.days, label: 'Refund arrives after', fmt: v => `${v == null ? F.refund.days : v} days` },
      { id: 'fl-taxdue', path: 'settings.taxes.payOn', type: 'date', label: 'Tax owed is paid on', fmt: v => (v ? dl(v) : 'Apr 15, when due') },
    ] },
  ];
  if (big.length) groups.push({ group: 'Big expenses go on', open: false, items: big.map(b => ({ id: `fl-card-${SK.slug(b.id)}`, path: `settings.cards.${b.id}`, type: 'select', opts: cardOpts, label: `${b.label} · ${plain(b.amount)}`, fmt: v => optLabel(cardOpts, v).replace(/ \(.*\)$/, '') })) });
  for (const k of shown(C)) {
    const P = C.paths[k], src = P.bridge ? P.bridge.source : (((CTX.plan.paths || {})[k] || {}).bridge || {}).source, base = `paths.${k}.bridge`, items = [];
    const auto = (f, sfx) => v => (v == null || v === '' ? `Auto · ${f() || '—'}` : sfx(v));
    const part = who => { const Q = CTX.model.C.paths[k]; return Q && Q.bridge ? Q.bridge.parts.find(p => p.who === who) || Q.bridge.parts[0] : null; };
    if (src === 'brokerage') {
      items.push({ id: `fl-${k}-sell`, path: `${base}.sellOn`, type: 'date', label: 'Sell on', fmt: auto(() => { const p = part('brokerage'); return p && dl(p.on); }, dl), hint: 'Left empty, it sells in time for the shortfall. Lots bought more than a year before are taxed as long-term gains.' });
      const rest = [[null, 'Nothing'], ['family', 'Family'], ['loan', 'Amex loan']];
      items.push({ id: `fl-${k}-rest`, path: `${base}.rest`, type: 'select', opts: rest, label: 'What the sale doesn’t cover', fmt: v => optLabel(rest, v) });
    } else if (src) {
      const who = src === 'payOverTime' ? 'payOverTime' : src === 'loan' ? 'loan' : 'family';
      items.push({ id: `fl-${k}-amt`, path: `${base}.amount`, type: 'range', min: 0, max: 15000, step: 100, nullAs: () => (need() ? need().ask : 0), label: src === 'payOverTime' ? 'Left on the card' : 'Amount', fmt: auto(() => { const p = part(who); return p && plain(p.amount); }, plain), hint: 'Left on Auto, it’s what keeps you at your cushion, and moves with the numbers.' });
      if (src !== 'payOverTime') items.push({ id: `fl-${k}-on`, path: `${base}.on`, type: 'date', label: 'Money in by', fmt: auto(() => { const p = part(who); return p && dl(p.on); }, dl) });
      items.push({ id: `fl-${k}-back`, path: `${base}.repayOn`, type: 'date', label: src === 'payOverTime' ? 'Paid off' : 'Paid back', fmt: auto(() => { const p = part(who); return p && p.back && dl(p.back); }, dl) });
    }
    for (const id of Object.keys(((CTX.plan.paths || {})[k] || {}).cards || {})) {
      const b = R.big.find(x => x.id === id);
      items.push({ id: `fl-${k}-card-${SK.slug(id)}`, path: `paths.${k}.cards.${id}`, type: 'select', opts: cardOpts.slice(1), label: `${b ? b.label : id} goes on`, fmt: v => optLabel(cardOpts, v) });
    }
    if (items.length) groups.push({ group: P.name, key: k, mark: dot(k), open: false, items });
  }
  return groups;
}
const leverInput = (d, v) => (d.type === 'select' ? SK.segVal(v == null ? null : v) : v == null || v === '' ? (d.type === 'date' ? '' : typeof d.nullAs === 'function' ? d.nullAs() : d.nullAs != null ? d.nullAs : '') : v);
function syncPanel(except) {
  const n = SK.syncLevers(LEVERS, { get: d => valueOf(d.path), base: d => baseOf(d.path), toInput: leverInput, except });
  const note = $('#fl-mod-count', CTX.panel.body);
  if (note) note.innerHTML = SK.changedNote(n);
  CTX.panel.count(n ? `${n} changed` : '');
}
function renderPanel(m) {
  LEVERS = buildLevers(m);
  const s = m.C.none.sum, body = CTX.panel.show('Model inputs', s.need ? `Lowest ${plain(s.low.bank)} on ${dl(s.low.date)} without a bridge` : 'Never under your cushion', `<div class="fl-insp"><p class="insp-note" id="fl-mod-count"></p><div id="fl-levers"></div></div>`);
  SK.renderLevers($('#fl-levers', body), LEVERS, `pepper-flow-levers:${CTX.id}`);
  syncPanel();
  if (body.dataset.flWired) return;
  body.dataset.flWired = '1';
  const onEdit = e => {
    const el = e.target;
    if (!el.dataset || !el.dataset.path || !el.closest('#fl-levers')) return;
    if (e.type === 'input' && (el.type === 'date' || el.tagName === 'SELECT')) return;
    change(el.dataset.path, SK.readLever(el), el);
  };
  body.addEventListener('input', onEdit);
  body.addEventListener('change', onEdit);
  body.addEventListener('click', e => {
    const hb = e.target.closest('[data-hint]');
    if (hb) { const hp = document.getElementById(hb.dataset.hint); if (hp) { const open = hp.hidden; hp.hidden = !open; hb.setAttribute('aria-expanded', String(open)); } return; }
    const sg = e.target.closest('[data-seg-path]');
    if (sg && sg.closest('#fl-levers')) change(sg.dataset.segPath, JSON.parse(sg.dataset.value));
  });
}

function selected(m) {
  const C = m.C, keys = shown(C);
  if (!keys.includes(SEL)) SEL = (CTX.d.decided && keys.includes(CTX.d.decided) ? CTX.d.decided : C.best ? C.best.key : keys[0]) || null;
  return SEL;
}

function use(ctx, el, redraw) {
  CTX = ctx; EL = el; draw = redraw;
  try { SEL = localStorage.getItem(selKey()) || null; } catch (e) { SEL = null; }
  if (ctx.model) selected(ctx.model);
}

window.FlowPage = { use, change, shown, hiddenOnes, archivedOnes, chartLines, costParts, pathRows, moveRows, taxRows, openRows, sources, archive, pick, selected: () => SEL,
  panel: () => renderPanel(CTX.model), syncPanel };
})();
