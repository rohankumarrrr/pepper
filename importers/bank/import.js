'use strict';
const path = require('path');
const IO = require('../io.js');
const B = require('../../core/budget.js');
const INV = require('../../core/investments.js');
const { objectIn } = require('../../api/blobs.js');
const BUCKETS = ['cash', 'card', 'roth', 'brokerage', 'k401', 'ira', 'loan'];
const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s), isMonth = s => /^\d{4}-\d{2}$/.test(s), num = v => typeof v === 'number' && isFinite(v);
const money = v => (Math.round(v * 100) / 100).toFixed(2);

function validate(S) {
  const CATS = JSON.parse(IO.fs.readFileSync(path.join(IO.root, 'budgets', 'category-map.json'), 'utf8')).categories.map(c => c[0]);
  const errors = [];
  if (!isDate(S.asOf)) errors.push('asOf must be YYYY-MM-DD');
  for (const m of S.months || []) {
    if (!isMonth(m.month)) errors.push(`bad month ${m.month}`);
    for (const [cat, v] of Object.entries(m.totals || {})) {
      if (!CATS.includes(cat) && !['events', 'business', 'debt'].includes(cat)) errors.push(`${m.month}: unknown category "${cat}"`);
      if (!num(v)) errors.push(`${m.month}: ${cat} is not a number`);
    }
  }
  for (const b of S.balances || []) {
    if (!b.account || !/^[a-z0-9-]+$/.test(b.account)) errors.push(`bad account id ${b.account}`);
    if (!BUCKETS.includes(b.bucket)) errors.push(`${b.account}: unknown bucket ${b.bucket}`);
    if (!num(b.balance) || !isDate(b.asOf)) errors.push(`${b.account}: needs a numeric balance and asOf date`);
  }
  for (const p of S.netWorth || []) if (!isDate(p.date) || !num(p.netWorth)) errors.push(`bad net-worth point ${JSON.stringify(p)}`);
  const DAILY_KEYS = CATS.concat(['business', 'debt']);
  for (const d of S.daily || []) {
    if (!isDate(d.date) || !num(d.amount)) errors.push(`bad daily row ${JSON.stringify(d)}`);
    else if (!DAILY_KEYS.includes(d.key) && !/^events\/[^,\n]+$/.test(d.key || '')) errors.push(`${d.date}: unknown daily key "${d.key}"`);
  }
  const C = S.coverage || null;
  if (S.daily && S.daily.length && !(C && isDate(C.transactionsThrough))) errors.push('daily rows need coverage.transactionsThrough (the last day the banks sent)');
  for (const b of S.bills || []) if (!b.name || !num(b.amount) || !isDate(b.date)) errors.push(`bad bill ${JSON.stringify(b)}`);
  for (const [a, v] of Object.entries(S.limits || {})) if (!/^[a-z0-9-]+$/.test(a) || !num(v)) errors.push(`bad card limit for ${a}`);
  for (const p of (C && C.pending) || []) {
    if (!p.account || !/^[a-z0-9-]+$/.test(p.account) || !num(p.net)) errors.push(`bad pending entry ${JSON.stringify(p)}`);
    if (![true, false, null].includes(p.inBalance)) errors.push(`${p.account}: pending inBalance must be true, false or null`);
  }
  return errors;
}

function readCSV(f) {
  if (!IO.fs.existsSync(f)) return { head: null, rows: [] };
  const lines = IO.fs.readFileSync(f, 'utf8').split(/\r?\n/).filter(l => l.trim());
  return { head: lines[0], rows: lines.slice(1) };
}
function writeCSV(f, head, rows) {
  const tmp = f + '.tmp';
  IO.fs.writeFileSync(tmp, [head, ...rows].join('\n') + '\n');
  IO.fs.renameSync(tmp, f);
}
writeCSV.json = (f, obj) => { IO.fs.mkdirSync(path.dirname(f), { recursive: true }); const tmp = f + '.tmp'; IO.fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n'); IO.fs.renameSync(tmp, f); };
function merge(f, head, newRows, keyOf, keep) {
  const cur = readCSV(f);
  const map = new Map(cur.rows.filter(r => !keep || keep(r.split(','))).map(r => [keyOf(r.split(',')), r]));
  for (const r of newRows) map.set(keyOf(r.split(',')), r);
  writeCSV(f, head, [...map.values()].sort());
  return newRows.length;
}

function writePeriodTotals(to) {
  const periodsFile = path.join(IO.root, 'budgets', 'periods.json'), dailyFile = path.join(IO.root, 'budgets', 'local', 'daily.csv');
  if (!to || !IO.fs.existsSync(periodsFile) || !IO.fs.existsSync(dailyFile)) return 0;
  const evFile = path.join(IO.root, 'plans', 'events.json'), regFile = path.join(IO.root, 'decisions', 'index.json');
  const events = IO.fs.existsSync(evFile) ? (JSON.parse(IO.fs.readFileSync(evFile, 'utf8')).plan || {}).events : null;
  const pathOf = IO.fs.existsSync(regFile) ? B.basePath(JSON.parse(IO.fs.readFileSync(regFile, 'utf8'))) : {};
  const periods = ((JSON.parse(IO.fs.readFileSync(periodsFile, 'utf8')).plan || {}).periods || []).map(p => B.resolvePeriod(p, events, pathOf));
  const all = readCSV(dailyFile).rows.map(r => { const c = r.split(','); return { date: c[0], key: c[1], amount: +c[2] }; });
  const out = [];
  let n = 0;
  for (const p of periods) {
    const through = to < p.end ? to : p.end;
    if (through < p.start) continue;
    const tot = {};
    for (const r of all) if (r.date >= p.start && r.date <= through) { const l = B.lineOf(r, p); tot[l] = (tot[l] || 0) + r.amount; }
    for (const [l, v] of Object.entries(tot)) out.push(`${p.id},${l},${money(v)},${through}`);
    n++;
  }
  const totalsFile = path.join(IO.root, 'budgets', 'period-totals.csv'), done = new Set(out.map(r => r.split(',')[0]));
  const ids = new Set(periods.map(p => p.id));
  writeCSV(totalsFile, 'period,line,spent,through', readCSV(totalsFile).rows.filter(r => !done.has(r.split(',')[0]) && ids.has(r.split(',')[0])).concat(out).sort());
  return n;
}

function applyOpenings(S) {
  const periodsFile = path.join(IO.root, 'budgets', 'periods.json'), localFile = path.join(IO.root, 'budgets', 'local', 'openings.json');
  if (!IO.fs.existsSync(periodsFile)) return [];
  const doc = JSON.parse(IO.fs.readFileSync(periodsFile, 'utf8')), periods = (doc.plan || {}).periods || [];
  const local = IO.fs.existsSync(localFile) ? objectIn(IO.fs.readFileSync(localFile, 'utf8')) : {};
  if (!local) return [];
  const changes = [], dropped = new Set(S.droppedPending || []);
  for (const o of S.openings || []) {
    const p = periods.find(x => x.id === o.period);
    const was = p && p.opening && p.opening.accounts ? p.opening : null;
    if (!p || !o.accounts || (was && !(was.auto && was.settlesOn))) continue;
    const next = { asOf: o.asOf, accounts: o.accounts, pendingNet: o.pendingNet, pendingByAccount: o.pendingByAccount, source: o.source, auto: true, settlesOn: was ? was.settlesOn : o.settlesOn, ...(o.betweenAccounts ? { betweenAccounts: o.betweenAccounts } : {}) };
    if (JSON.stringify(was) === JSON.stringify(next)) continue;
    p.opening = next;
    changes.push(`${p.label}: opening cash ${was ? 'worked out again, because the bank changed something from before the period' : 'taken from the bank balances'}.`);
  }
  for (const p of periods) {
    const L = local[p.id];
    if (!p.opening || !p.opening.auto || p.opening.settlesOn || !L || !L.pending) continue;
    const corrected = p.opening.dropped || [], all = L.pending.filter(x => dropped.has(x.id) && !corrected.includes(x.id));
    if (!all.length) continue;
    const gone = all.filter(x => !x.inBalance), inReading = all.filter(x => x.inBalance), amt = gone.reduce((a, x) => a + x.amount, 0), on = new Date().toISOString().slice(0, 10);
    p.opening.dropped = corrected.concat(all.map(x => x.id));
    p.opening.pendingNet = Math.round((p.opening.pendingNet - amt) * 100) / 100;
    const byAcct = p.opening.pendingByAccount;
    if (byAcct) for (const x of gone) { if (!x.account) { delete p.opening.pendingByAccount; break; } byAcct[x.account] = Math.round(((byAcct[x.account] || 0) - x.amount) * 100) / 100; }
    for (const x of inReading) p.opening.accounts[x.account] = Math.round((p.opening.accounts[x.account] + x.amount) * 100) / 100;
    p.opening.corrections = (p.opening.corrections || []).concat(
      gone.length ? `${on}: the bank dropped ${gone.length} pending item${gone.length === 1 ? '' : 's'} ($${money(Math.abs(amt))} ${amt < 0 ? 'in' : 'out'}) counted in the opening, so it was taken back out.` : [],
      inReading.map(x => `${on}: the bank dropped a charge of $${money(x.amount)} that ${x.name}’s balance held in the opening, so it was put back into that balance.`));
    changes.push(`${p.label}: a pending item the bank dropped was taken out of the opening.`);
  }
  if (!changes.length) return [];
  doc.savedAt = new Date().toISOString();
  writeCSV.json(periodsFile, doc);
  return changes;
}

function importSummary(S, opts) {
  const errors = validate(S);
  if (errors.length) { const e = new Error('Not imported:\n  ' + errors.join('\n  ')); e.errors = errors; throw e; }
  const C = S.coverage || null, from = (opts && opts.from) || 'summary';

  const nMonths = merge(path.join(IO.root, 'budgets', 'actuals.csv'), 'month,cat,actual,txn_count,complete',
    (S.months || []).filter(m => (m.txnCount || 0) > 0 && !(S.feedFrom && `${m.month}-01` < S.feedFrom))
      .flatMap(m => Object.entries(m.totals || {}).map(([cat, v]) => `${m.month},${cat},${money(v)},${m.txnCount || 0},${!!m.complete}`)),
    c => c[0] + '|' + c[1], C && C.countsFrom ? c => c[0] >= C.countsFrom.slice(0, 7) : null);
  const nBal = merge(path.join(IO.root, 'profile', 'balances.csv'), 'date,account,bucket,balance,active',
    (S.balances || []).map(b => `${b.asOf},${b.account},${b.bucket},${money(b.balance)},${b.active !== false}`),
    c => c[0] + '|' + c[1]);
  const part = v => (num(v) ? money(v) : '');
  const nNW = merge(path.join(IO.root, 'profile', 'net-worth.csv'), 'date,net_worth,source,cash,brokerage,retirement,loans',
    (S.netWorth || []).map(p => `${p.date},${money(p.netWorth)},Banks,${part(p.cash)},${part(p.brokerage)},${part(p.retirement)},${part(p.loans)}`),
    c => c[0]);

  let nDaily = 0, nPeriods = 0;
  const daily = S.daily || [], earliest = daily.length ? daily.reduce((m, d) => (d.date < m ? d.date : m), daily[0].date) : null;
  const first = S.rewriteFrom || earliest, to = C && C.transactionsThrough;
  if (first && to) {
    const dailyFile = path.join(IO.root, 'budgets', 'local', 'daily.csv');
    IO.fs.mkdirSync(path.dirname(dailyFile), { recursive: true });
    const kept = readCSV(dailyFile).rows.filter(r => { const d = r.split(',')[0]; return d < first || d > to; });
    const fresh = daily.filter(d => d.date >= first && d.date <= to).map(d => `${d.date},${d.key},${money(d.amount)},${d.count || 0}`);
    writeCSV(dailyFile, 'date,key,amount,count', kept.concat(fresh).sort());
    nDaily = fresh.length;
    nPeriods = writePeriodTotals(to);
  }

  if (Array.isArray(S.transactions) && first && to) {
    const file = path.join(IO.root, 'budgets', 'local', 'transactions.json');
    let old = []; try { old = JSON.parse(IO.fs.readFileSync(file, 'utf8')).rows || []; } catch (e) {  }
    const rows = old.filter(t => t.date < first || t.date > to).concat(S.transactions.filter(t => t.date >= first && t.date <= to)).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1));
    writeCSV.json(file, { rows });
  }

  if (Array.isArray(S.deposits)) writeCSV.json(path.join(IO.root, 'budgets', 'local', 'deposits.json'), { asOf: S.asOf, deposits: S.deposits, taxPayments: S.taxPayments || [] });
  const openingChanges = applyOpenings(S);
  if (openingChanges.length) nPeriods = writePeriodTotals(C && C.transactionsThrough) || nPeriods;

  if (Array.isArray(S.bills)) {
    const billsFile = path.join(IO.root, 'budgets', 'local', 'bills.json');
    IO.fs.mkdirSync(path.dirname(billsFile), { recursive: true });
    IO.fs.writeFileSync(billsFile, JSON.stringify(Object.assign({ asOf: S.asOf, bills: S.bills }, Array.isArray(S.billSuggest) ? { suggest: S.billSuggest } : {}), null, 2) + '\n');
  }
  let nHoldings = 0;
  if (S.holdings && Array.isArray(S.holdings.holdings)) {
    const file = path.join(IO.root, 'importers', 'bank', 'holdings.json');
    let prev = null; try { prev = JSON.parse(IO.fs.readFileSync(file, 'utf8')); } catch (e) {  }
    const doc = INV.merge(prev, S.holdings), txt = INV.text(doc);
    if (!IO.fs.existsSync(file) || IO.fs.readFileSync(file, 'utf8') !== txt) { IO.fs.writeFileSync(file + '.tmp', txt); IO.fs.renameSync(file + '.tmp', file); }
    nHoldings = doc.holdings.length;
  }
  const lastFile = path.join(IO.root, 'importers', 'bank', 'last-import.json');
  let prev = null, prevLimits = {}, prevInterest = {}, prevIncome = {}, was = null;
  try { const p = was = JSON.parse(IO.fs.readFileSync(lastFile, 'utf8')); prev = p.netWorthLatest != null ? { importedAt: p.importedAt, netWorth: p.netWorthLatest } : p.previous || null; prevLimits = p.limits || {}; prevInterest = p.interestByMonth || {}; prevIncome = p.incomeByMonth || {}; } catch (e) {  }
  const relabel = !!(opts && opts.relabel && was && was.importedAt);
  const nwLatest = (S.netWorth || []).length ? S.netWorth[S.netWorth.length - 1].netWorth : null;
  const last = {
    importedAt: relabel ? was.importedAt : new Date().toISOString(), asOf: S.asOf, from, source: (opts && opts.source) || 'file', fingerprint: (opts && opts.fingerprint) || null,
    netWorthLatest: nwLatest, previous: relabel ? was.previous || null : prev, limits: S.limits && Object.keys(S.limits).length ? S.limits : prevLimits,
    months: (S.months || []).map(m => ({ month: m.month, complete: !!m.complete })), balances: nBal, netWorthPoints: nNW,
    coverage: C ? Object.assign((C.openingsUnread || []).length ? { openingsUnread: C.openingsUnread } : {}, { transactionsFrom: C.transactionsFrom || null, transactionsThrough: C.transactionsThrough || null, pulledAt: (relabel && was.coverage ? was.coverage.pulledAt : C.pulledAt) || null, pendingCount: C.pendingCount || 0, uncategorized: C.uncategorized || null, pending: C.pending || [], connections: C.connections || [], moves: C.moves || [], arriving: C.arriving || [] }, C.notInBalances ? { notInBalances: C.notInBalances } : {}) : null,
    dailyRows: nDaily,
    interestByMonth: Object.assign({}, prevInterest, S.interestByMonth || {}),
    incomeByMonth: Object.assign(Object.fromEntries(Object.entries(prevIncome).filter(([m]) => !(C && C.transactionsFrom) || m < C.transactionsFrom.slice(0, 7))), S.incomeByMonth || {}),
    interestAccounts: S.interestAccounts || [],
    statements: S.statements || [],
    notes: (S.notes || []).concat(openingChanges),
  };
  IO.fs.writeFileSync(lastFile, JSON.stringify(last, null, 2) + '\n');
  return { nMonths, nBal, nNW, nDaily, nPeriods, nHoldings, last };
}

module.exports = { importSummary, validate, writePeriodTotals };
