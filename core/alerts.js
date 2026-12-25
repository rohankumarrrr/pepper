(function (root) {
'use strict';

const node = typeof module !== 'undefined' && module.exports && typeof require === 'function';
const B = node ? require('./budget.js') : root.Budget;
const O = node ? require('./overview.js') : root.Overview;
const RW = node ? require('./rewards.js') : root.Rewards;
const TX = node ? require('./tax.js') : root.Tax;
const { span, addDays, latestBalances, label, fmt } = B;

const RANK = { urgent: 0, warn: 1, notice: 2 };
const money = v => fmt(Math.round(v * 100) / 100);
const days = (from, to) => B.dnum(to) - B.dnum(from);
const inDays = n => (n < 0 ? `${-n} day${n === -1 ? '' : 's'} overdue` : n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`);

function statementAlerts(ctx) {
  return O.statementsDue(ctx.statements, ctx.today).map(x => ({
    id: `statement-${x.account}-${x.closedOn}`, group: 'cards', level: x.overdue || x.daysLeft <= 3 ? 'urgent' : 'warn', due: x.dueOn,
    title: `${x.name}: ${money(x.left)} ${x.overdue ? 'was due' : 'due'} ${label(x.dueOn)}`,
    detail: `${x.overdue ? inDays(x.daysLeft) : `Due ${inDays(x.daysLeft)}`} · statement closed ${label(x.closedOn)} · ${x.partial ? `${money(x.paid)} of ${money(x.balance)} paid` : 'not paid yet'}${x.credited >= 1 ? ` · ${money(x.credited)} credited` : ''}`,
    actions: [{ label: 'Paid', act: 'dismiss' }],
  }));
}

function liquid(ctx) {
  const latest = latestBalances(ctx.balances || []), pend = (ctx.coverage || {}).pending || [];
  let total = 0;
  const accts = (ctx.accounts || []).filter(a => a.active !== false && a.bucket === 'cash');
  for (const a of accts) {
    if (latest[a.id]) total += +latest[a.id].balance;
    for (const p of pend) if (p.account === a.id && p.inBalance === false) total -= +p.net || 0;
  }
  return Math.round(total * 100) / 100;
}
function cashAlerts(ctx) {
  const out = [], today = ctx.today;
  const due = O.statementsDue(ctx.statements, today).filter(x => x.daysLeft <= 35);
  const cash = liquid(ctx);
  const owed = due.reduce((a, x) => a + x.left, 0);
  if (due.length && owed > cash + 1) out.push({
    id: `short-${due.map(x => x.closedOn).join('-')}`, group: 'cash', level: 'urgent', due: due[0].dueOn,
    title: `Card statements are ${money(owed - cash)} more than checking and savings`,
    detail: `${due.map(x => `${x.name} ${money(x.left)} due ${label(x.dueOn)}`).join(', ')}; checking and savings have ${money(cash)}. Move money in, or line up a loan, before ${label(due[0].dueOn)}.`,
  });
  for (const x of (ctx.A && ctx.A.incoming) || []) {
    if (x.received || !x.date || /^taxes\//.test(x.source || '') || TX.returnOf(x.id) || days(x.date, today) <= 7) continue;
    out.push({
      id: `late-${x.id}`, group: 'cash', level: 'warn', due: null,
      title: `${x.label} hasn’t arrived`,
      detail: `${money(x.amount)} was expected ${label(x.date)}${x.receivedSoFar ? `; ${money(x.receivedSoFar)} has come in so far` : ''}, and Pepper hasn’t seen ${x.receivedSoFar ? 'the rest' : 'it'} come in.`,
    });
  }
  return out;
}

const FORM = {
  'otherIncome.taxableInterest': '1099-INT (interest)', 'otherIncome.qualifiedDividends': '1099-DIV (dividends)', 'otherIncome.rothConversion': '1099-R (Roth conversion)',
  'otherIncome.longTermGains': '1099-B (long-term gains)', 'otherIncome.shortTermGains': '1099-B (short-term gains)', 'otherIncome.selfEmployment': '1099-NEC', 'adjustments.studentLoanInterest': '1098-E (student loan interest)',
  'education.qualifiedExpensesPaid': '1098-T (tuition)', 'education.scholarshipsGrants': '1098-T (scholarships)', dependency: 'whether you can be claimed',
};
function unconfirmed(inputs) {
  const out = [];
  const walk = (o, p) => {
    if (Array.isArray(o)) { o.forEach((v, k) => walk(v, `${p}[${k}]`)); return; }
    if (!o || typeof o !== 'object') return;
    if (typeof o.status === 'string' && o.status !== 'confirmed' && o.includeInEstimate !== false) {
      out.push(/^w2\[/.test(p) ? `W-2${o.employer ? ` (${o.employer})` : ''}` : FORM[p] || p);
    }
    for (const [k, v] of Object.entries(o)) if (k !== 'status') walk(v, p ? `${p}.${k}` : k);
  };
  walk(inputs, '');
  return out;
}
function taxAlerts(ctx) {
  const T = ctx.tax;
  if (!T || !T.inputs || !T.result) return [];
  const Y = +T.year, today = ctx.today, open = `${Y + 1}-01-31`, deadline = `${Y + 1}-04-15`;
  if (today < open || today > addDays(deadline, 60)) return [];
  const list = TX.returns(T.result), paid = {}, moved = O.taxMoney(Y, list, T.deposits, T.taxPayments, paid), ahead = list.filter(r => !moved[r.key]), backs = ahead.filter(r => !r.owes);
  const owed = ahead.filter(r => r.owes).map(r => Object.assign({}, r, { amount: r.amount - (paid[r.key] || []).reduce((n, p) => n + +p.amount, 0) }));
  const landed = list.filter(r => !r.owes && moved[r.key]).map(r => moved[r.key]).sort()[0], filedOn = T.inputs.filed || (landed && !owed.length ? landed : null);
  const left = days(today, deadline), level = left <= 7 ? 'urgent' : 'warn', and = l => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l[l.length - 1]}`);
  if (filedOn) {
    const out = owed.map(r => ({ id: `tax-${r.key.toLowerCase()}-${Y}`, group: 'tax', level, due: deadline, title: `Pay ${r.payee} ${money(r.amount)} for ${Y} by ${label(deadline)}`,
      detail: `Your returns are filed; ${r.payee === 'the IRS' ? 'the IRS’s' : `${r.name}’s`} payment ${left < 0 ? `was due ${-left} day${left === -1 ? '' : 's'} ago` : `is due ${inDays(left)}`}. Pepper sees it once it leaves your account.`, actions: [{ label: 'Paid', act: 'dismiss' }, { label: 'Taxes', act: 'go:taxes' }] }));
    if (backs.length && days(filedOn, today) > 28) out.push({ id: `tax-refund-${Y}`, group: 'tax', level: 'warn', due: null, title: `Your ${Y} ${and(backs.map(r => r.name))} refund${backs.length > 1 ? 's haven’t' : ' hasn’t'} arrived`,
      detail: `You filed ${label(filedOn)}, ${days(filedOn, today)} days ago, and Pepper hasn’t seen about ${and(backs.map(r => `${money(r.amount)} from ${r.payee}`))} come in. Check ${and(backs.map(r => (r.key === 'federal' ? '“Where’s my refund” on irs.gov' : `${r.name}’s refund status`)))}.` });
    return out;
  }
  const missing = unconfirmed(T.inputs);
  if (missing.length) return [{
    id: `tax-forms-${Y}`, group: 'tax', level: today >= `${Y + 1}-04-01` ? 'urgent' : 'warn', due: deadline,
    title: `${Y} taxes: ${missing.length} form${missing.length === 1 ? '' : 's'} still to enter`,
    detail: `Forms were due to you by ${label(open)} (brokerage 1099s by mid-February). Enter ${missing.join(', ')} on the Taxes page; the reminder to file starts once everything’s confirmed. Returns are due ${label(deadline)}.`,
    actions: [{ label: 'Taxes', act: 'go:taxes' }],
  }];
  return [{
    id: `tax-file-${Y}`, group: 'tax', level, due: deadline,
    title: `Ready to file your ${Y} taxes: due ${label(deadline)}, ${inDays(left)}`,
    detail: `Every form is in.${backs.length ? ` About ${money(backs.reduce((a, r) => a + r.amount, 0))} comes back from ${and(backs.map(r => r.payee))}.` : ''}${owed.length ? ` You owe ${and(owed.map(r => `${r.payee} ${money(r.amount)}`))} by ${label(deadline)}.` : ''}`,
    actions: [{ label: 'Mark filed', act: 'filed' }, { label: 'Taxes', act: 'go:taxes' }],
  }];
}

function deadlineAlerts(ctx) {
  const out = [], today = ctx.today;
  for (const b of ctx.bills || []) {
    if (!/annual|yearly|quarter|semi-annual|semiannual/i.test(b.frequency || '')) continue;
    const d = B.billDates(b, today, addDays(today, 7))[0];
    if (d) out.push({ id: `renew-${b.name}-${d}`, group: 'deadline', level: 'notice', due: d, title: `${b.name} renews ${label(d)}: ${money(+b.amount)}`, detail: `It renews ${String(b.frequency).toLowerCase()}, ${inDays(days(today, d))}. Cancel before then if you don’t need it.`, actions: [{ label: 'Done', act: 'dismiss' }] });
  }
  const P = ctx.plan || {}, y = +today.slice(0, 4), deadline = `${y}-04-15`, ira = P.ira || {}, last = ira[y - 1], now = ira[y];
  if (+P.iraAnnual > 0 && today >= `${y}-03-01` && today <= deadline) out.push({
    id: `ira-${y - 1}`, group: 'deadline', level: days(today, deadline) <= 7 ? 'warn' : 'notice', due: deadline,
    title: `Last day for a ${y - 1} ${last ? last.name : 'IRA'} contribution: ${label(deadline)}`,
    detail: `Your plan puts ${money(+P.iraAnnual)} a year in.${last ? ` ${last.why} ${last.steps}` : ''} Skip this if ${y - 1}’s is already in.`, actions: [{ label: 'Done', act: 'dismiss' }],
  });
  if (now && now.taxable > 0) out.push({
    id: `ira-pretax-${y}`, group: 'deadline', level: 'warn', due: null,
    title: `Your ${y} ${now.name} would be partly taxed`,
    detail: `${now.why} ${now.steps} Rolling the pre-tax money into a 401(k) that takes roll-ins, before Dec 31, keeps the conversion tax-free.`, actions: [{ label: 'Done', act: 'dismiss' }],
  });
  const HL = P.health || null, win = +(HL && HL.enrollDays) || 30;
  if (P.start && today >= addDays(P.start, -7) && today <= addDays(P.start, win)) {
    const by = addDays(P.start, win), picks = HL ? (HL.premiums || []).map(p => p.label).filter(Boolean) : [];
    out.push({
      id: `benefits-${P.start}`, group: 'deadline', level: days(today, by) <= 7 ? 'warn' : 'notice', due: by,
      title: `${P.name || 'New job'} benefits and 401(k) enrollment: by ${HL && HL.enrollDays ? '' : 'about '}${label(by)}`,
      detail: `${HL && HL.enrollDays ? `New-hire elections close ${win} days after you start (${label(P.start)}); coverage goes back to that day.` : `New-hire elections usually close 30 days after you start (${label(P.start)}); check the exact date in your onboarding.`}${picks.length ? ` Your plan has ${picks.join(', ')}${HL.hsa ? (HL.hsa.max ? ', and the HSA at its yearly limit' : ` and ${money(+HL.hsa.annual || 0)} a year to the HSA`) : ''}.` : ''}${+P.k401Annual ? ` Your plan assumes ${money(+P.k401Annual)} a year to the 401(k).` : ''}`,
      actions: [{ label: 'Done', act: 'dismiss' }],
    });
  }
  return out;
}

function expenseAlerts(ctx) {
  const out = [], today = ctx.today;
  for (const x of (ctx.expenses || []).filter(z => !z.archived)) {
    const go = [{ label: 'Open', act: `go:plans/${x.id}` }];
    for (const n of x.next || []) {
      const d = days(today, n.bookBy);
      if (d > 14 || (x.end && x.end < today)) continue;
      out.push({ id: `bookby-${x.id}-${n.item}-${n.bookBy}`, group: 'planned', level: d <= 3 ? 'warn' : 'notice', due: n.bookBy,
        title: `${x.name}: book ${String(n.name || 'it').toLowerCase()} by ${label(n.bookBy)}`,
        detail: `${d < 0 ? inDays(d) : `Due ${inDays(d)}`}, ${n.stage === 'picked' ? 'picked but not bought' : 'nothing picked yet'}. Marking it bought clears this.`, actions: go });
    }
    if (x.kind !== 'envelope' && x.cap != null && x.over >= 1 && !(x.end && x.end < today)) out.push({
      id: `overcap-${x.id}-${Math.round(x.expected)}`, group: 'planned', level: 'notice', due: x.when || null,
      title: `${x.name} is ${money(x.over)} over its ${money(x.cap)} cap`,
      detail: `Expected ${money(x.expected)}, ${money(x.firm)} of it bought or picked. Your plan uses the expected total, so this is already in your forecast.`,
      actions: go.concat([{ label: 'Done', act: 'dismiss' }]) });
    if (x.kind === 'envelope' && x.cap > 0 && x.start && x.end && today >= x.start && today <= x.end && (x.match || []).length) {
      const { spent, left, from } = B.planSpending(x, ctx);
      if (spent >= 0.8 * x.cap) out.push({ id: `envelope-${x.id}-${left <= 0 ? 'over' : 'low'}`, group: 'planned', level: left < 0 ? 'warn' : 'notice', due: x.end,
        title: left < 0 ? `${x.name}: ${money(-left)} over its ${money(x.cap)}` : `${x.name}: ${money(left)} of ${money(x.cap)} left`,
        detail: `${money(spent)} spent since ${label(from)}; it ends ${label(x.end)}.`, actions: go });
    }
  }
  return out;
}

function cashflowAlerts(ctx) {
  const out = [], money = v => fmt(Math.round(v));
  for (const cf of ctx.cashflow || []) {
    const need = cf.need, ch = cf.chosen;
    if (!need) continue;
    if (ch && !ch.blocked && !(ch.short > 0.5)) continue;
    const by = need.by, left = days(ctx.today, by);
    const act = [{ label: cf.title, act: cf.page ? 'go:cashflow' : `go:sim/${cf.id}` }];
    if (ch) {
      out.push({ id: `cashflow-short-${cf.id}-${need.from}`, group: 'cash', level: left <= 30 ? 'urgent' : 'warn', due: by,
        title: ch.blocked ? `${ch.name} doesn’t work any more` : `${ch.name} is ${money(ch.short)} short now`,
        detail: ch.blocked ? ch.blocked : `The numbers moved: checking and savings would still drop to ${money(ch.low ? ch.low.bank : cf.low.bank)}${ch.low ? ` on ${label(ch.low.date)}` : ''}. Pick another path, or let its amount follow the numbers.`,
        actions: act });
      continue;
    }
    const due = need.cause ? `${need.cause.statement ? `${need.cause.statement.name}’s ${money(need.cause.amount)} statement` : `${need.cause.label} (${money(need.cause.amount)})`} is due ${label(need.from)}` : `It starts ${label(need.from)}`;
    out.push({ id: `cashflow-${cf.id}-${need.from}`, group: 'cash', level: left <= 7 ? 'urgent' : left <= 30 ? 'warn' : 'notice', due: by,
      title: `Checking and savings drop to ${money(cf.low.bank)} on ${label(cf.low.date)}`,
      detail: `${due}, before enough pay comes in. Line up ${money(need.ask)} in checking by ${label(by)}${cf.best ? ` (cheapest: ${cf.best.name.toLowerCase()}, ${money(cf.best.cost)})` : ''}; you’re back above ${money(cf.cushion)} ${need.back ? label(need.back) : 'later'}.`,
      actions: act });
  }
  return out;
}

const CONNECTION_STALE_DAYS = 7;
function connectionStale(c, today) {
  if (!c || (c.via !== 'plaid' && c.via !== 'simplefin') || c.state === 'login' || c.state === 'new' || !c.bankAt) return null;
  const since = String(c.bankAt).slice(0, 10), n = days(since, today);
  return n > CONNECTION_STALE_DAYS ? { since, days: n } : null;
}
const COMES_IN = {
  plaid: () => 'Pepper reads what Plaid has every 30 minutes, and Plaid checks the bank a few times a day.',
  simplefin: banks => `${banks} ${banks.includes(',') ? 'come' : 'comes'} through SimpleFIN: Pepper reads SimpleFIN every two hours, and SimpleFIN only has what the bank last sent it.`,
};
function staleWhy(stale, connections) {
  const by = {};
  for (const a of stale) {
    const c = ((connections || {}).connections || []).find(x => (x.accounts || []).some(y => y.id === a.id)), via = c && COMES_IN[c.via] ? c.via : 'plaid';
    (by[via] = by[via] || new Set()).add((c && c.institution) || '');
  }
  return Object.keys(COMES_IN).filter(v => by[v]).map(v => COMES_IN[v]([...by[v]].filter(Boolean).join(', '))).join(' ');
}
const COULDNT_REFRESH = 'Pepper couldn’t refresh';
const pullAlert = age => (age.old ? { id: 'figures-old', group: 'data', level: 'warn', due: null, title: age.title, detail: age.detail }
  : age.failing ? { id: 'pull-error', group: 'data', level: 'warn', due: null, title: COULDNT_REFRESH, detail: `${age.title}. ${age.detail}` } : null);
const signInAlertId = bank => `connection-${bank}`;
const isBankAge = a => /^(bank-unread|conn-stale)-/.test(a.id);
function bankAgeAlerts(connections, others, { today, now, timeZone, figures }) {
  const told = new Set(others.map(a => a.id)), age = figures && figures.old ? figures : null, out = [];
  const old = new Map((now ? O.unreadBanks(connections, { now, timeZone, figures: age }) : []).filter(b => b.old).map(b => [b.id, b]));
  for (const c of (connections || {}).connections || []) {
    const b = old.get(c.id), st = b ? null : connectionStale(c, today);
    if (b ? b.inFiguresAge || (c.error && (b.banks || [b.bank]).every(name => told.has(signInAlertId(name)))) : !st) continue;
    out.push(Object.assign(b && c.via === 'simplefin' ? { id: `bank-unread-${b.id}`, title: b.title,
      detail: `Pepper has asked SimpleFIN for ${b.bank}${b.since ? ' since then' : ''} and got nothing it could use (${b.code}), so its balances and transactions here can be ${b.never ? 'missing' : 'out of date'}. Pepper asks again every two hours. If this goes on, Connections on the Accounts page says what SimpleFIN answered.` }
      : b ? { id: `bank-unread-${b.id}`, title: b.title,
        detail: `Pepper has tried to read ${b.bank}${b.since ? ' since then' : ''} and couldn’t (${b.code}), so its balances and transactions here can be ${b.never ? 'missing' : 'out of date'}. Retry it; if it still doesn’t answer, sign in to it again under Connections.` }
      : { id: `conn-stale-${c.id}-${st.since}`, title: `${c.institution || 'A bank'} hasn’t sent new data since ${label(st.since)}`,
        detail: `That’s ${st.days} days, so something is wrong with the connection${c.state === 'error' && c.error ? ` (${c.error})` : ''}. Retry it; if it still doesn’t update, sign in to it again under Connections.` },
    { group: 'data', level: 'warn', due: null, actions: [{ label: 'Retry', act: `retry:${c.id}` }, { label: 'Connections', act: 'go:accounts/connections' }] }));
  }
  return out;
}
function dataAlerts(ctx) {
  const out = [], today = ctx.today, latest = latestBalances(ctx.balances || []);
  const unread = new Set((ctx.now ? O.unreadBanks(ctx.connections, ctx) : []).filter(b => b.old).flatMap(b => b.accounts));
  const stale = (ctx.accounts || []).filter(a => a.active !== false && !unread.has(a.id) && (a.bucket === 'cash' || a.bucket === 'card') && latest[a.id] && days(latest[a.id].date, today) > 2);
  if (stale.length) {
    const oldest = stale.map(a => latest[a.id].date).sort()[0];
    out.push({ id: `stale-${oldest}`, group: 'data', level: 'warn', due: null, title: `Some balances are from ${label(oldest)}`, detail: `${stale.map(a => a.name).join(', ')}. ${staleWhy(stale, ctx.connections)}` });
  }
  for (const x of ctx.broken || []) out.push({ id: `simulation-${x.id}`, group: 'data', level: 'warn', due: null, title: `“${x.title}” can’t be worked out`,
    detail: `${x.error.replace(/ \(global\.\w+\)/, '').replace(/\.?$/, '.')}${x.inPlan ? ' Your plan follows it, so the pay and costs it adds are missing from your budget and forecast until it’s fixed.' : ''}`,
    actions: [{ label: 'Open it', act: `go:sim/${x.id}` }] });
  if (ctx.pullError) out.push({ id: 'pull-error', group: 'data', level: 'warn', due: null, title: COULDNT_REFRESH, detail: ctx.pullError });
  for (const c of ((ctx.coverage || {}).connections || []).filter(c => c.needsAttention)) out.push({
    id: signInAlertId(c.institution), group: 'data', level: 'warn', due: null, title: `${c.institution} needs you to sign in again`,
    detail: c.via === 'simplefin' ? `Pepper can’t read ${c.institution} through SimpleFIN until you sign in again, so its accounts may be out of date. Connections on the Accounts page says how.`
      : `Pepper’s connection to ${c.institution} is ${c.status || 'broken'}, so its accounts may be out of date. Sign in again under Connections on the Accounts page.`,
    actions: [{ label: 'Connections', act: 'go:accounts/connections' }],
  });
  out.push(...bankAgeAlerts(ctx.connections, out, ctx));
  for (const n of (ctx.notes || []).filter(n => /^Pepper can't read its record/.test(n))) out.push({ id: `unread-record-${/your plans/.test(n) ? 'matches' : 'openings'}`, group: 'data', level: 'warn', due: null, title: 'Pepper can’t read a record it keeps', detail: n });
  for (const n of (ctx.notes || []).filter(n => /doesn.t know|no connection has|more than one bank account|no line of their own/.test(n))) out.push({
    id: `mapping-${n.slice(0, 40)}`, group: 'data', level: 'warn', due: null, title: /account/.test(n) ? 'There’s an account Pepper can’t match' : 'Data Pepper can’t place', detail: n,
  });
  return out;
}

function alerts(ctx) {
  const dismissed = ctx.dismissed || {};
  const rewards = ctx.rewards && RW ? RW.alerts(ctx.rewards, ctx.today) : [];
  return [].concat(statementAlerts(ctx), cashAlerts(ctx), cashflowAlerts(ctx), taxAlerts(ctx), deadlineAlerts(ctx), rewards, expenseAlerts(ctx), dataAlerts(ctx))
    .filter(a => !((a.actions || []).some(x => x.act === 'dismiss') && dismissed[a.id]))
    .sort((a, b) => RANK[a.level] - RANK[b.level] || ((a.due || '9') < (b.due || '9') ? -1 : (a.due || '9') > (b.due || '9') ? 1 : 0));
}

const api = { alerts, pullAlert, isBankAge, bankAgeAlerts, unconfirmed, liquid, connectionStale, CONNECTION_STALE_DAYS };
if (node) module.exports = api; else root.Alerts = api;
})(typeof window !== 'undefined' ? window : globalThis);
