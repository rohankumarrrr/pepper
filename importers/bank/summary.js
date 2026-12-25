const round2 = v => Math.round(v * 100) / 100;
const DAY = 86400000;
const dnum = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / DAY;
const dstr = n => new Date(n * DAY).toISOString().slice(0, 10);
const localDay = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const EV = require('../../core/events.js');
const INV = require('../../core/investments.js');
const { HELD_DAYS, chargesInBalance, sameDayAccounts } = require('./held.js');
const { PAIR_DAYS } = require('../../core/labels.js');
const TAX_PAYMENT = /\birs\b|us ?treas|usataxpymt|dept?\.? of rev|department of revenue|franchise tax|div(ision)? of tax|taxation|\btax pay|nys dtf|nj div|comptroller/i;
const RATE_CYCLES = 6, CYCLE_OFF_APY = 0.10, DEPOSIT_DAYS = 120;
const depositsFrom = (today, periods) => (periods || []).map(p => p.start).concat(dstr(dnum(today) - DEPOSIT_DAYS)).sort()[0];

function matchAccounts(bankAccounts, ledgerAccounts) {
  const eq = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
  const has = (a, b) => String(a || '').toLowerCase().includes(String(b || '').toLowerCase());
  const byAccount = {}, missing = [], ambiguous = [];
  for (const L of ledgerAccounts) {
    const s = L.bank;
    if (!s) continue;
    const hits = bankAccounts.filter(c => (!s.institution || eq(c.institution_name, s.institution)) && (!s.type || eq(c.account_type, s.type)) &&
      (!s.subtype || eq(c.subtype, s.subtype)) && (!s.mask || eq(c.mask, s.mask)) && (!s.id || c.account_id === s.id) && (!s.name || has(c.name, s.name) || has(c.official_name, s.name)));
    if (hits.length === 1) byAccount[hits[0].account_id] = L;
    else if (hits.length) ambiguous.push(L.id);
    else if (L.active !== false) missing.push(L.id);
  }
  const unknown = bankAccounts.filter(c => !byAccount[c.account_id] && !c.removed).map(c => `${c.name}${c.institution_name ? ' (' + c.institution_name + ')' : ''}`);
  return { byAccount, missing, ambiguous, unknown };
}
function keyFor(t, catMap) {
  const own = t.transaction_id && (catMap.txnOverrides || {})[t.transaction_id];
  if (own && own.key) return own.key === 'ignore' ? null : /^events\//.test(own.key) ? { key: own.key, month: 'events' } : { key: own.key };
  if (catMap.claimed) { if (t.transaction_id && catMap.claimed[t.transaction_id]) return { key: catMap.claimed[t.transaction_id], month: 'events' }; }
  else for (const c of catMap.claims || []) if (claimed(t, c)) return { key: c.key, month: 'events' };
  const merchant = [t.normalized_merchant, t.name, t.original_clean_name].filter(Boolean).join(' ');
  for (const r of catMap.merchantRules || []) if (new RegExp(r.pattern, 'i').test(merchant)) return { key: r.key };
  let name = t.category_name;
  if (!name || (catMap.uncategorized || []).includes(name)) {
    const plaid = (t.plaid_category_strings || [])[0];
    name = plaid && (catMap.plaidFallback || {})[plaid];
    if (!name) return { key: 'uncategorized' };
  }
  const to = (catMap.map || {})[name] === undefined && (catMap.categories || []).some(c => c[0] === name) ? name : (catMap.map || {})[name];
  if (to === undefined) return { key: 'other', unmapped: name };
  if (to === 'ignore') return null;
  if (to === 'events') return { key: 'events/' + name, month: 'events' };
  return { key: to };
}
const PAID_LATE_DAYS = 45;
function claimsOf(events) {
  const pattern = n => { if (!n) return null; try { return new RegExp(n, 'i'); } catch (err) { return { test: s => s.toLowerCase().includes(String(n).toLowerCase()) }; } };
  const one = (c, key, from, amount, once) => ({ key, category: c.category || null, name: pattern(c.name), min: c.min != null ? +c.min : null, max: c.max != null ? +c.max : null,
    from, to: c.to || null, amount, once });
  const out = [];
  for (const e of (events || []).filter(x => x && !x.archived && !x.expense)) {
    const pays = Array.isArray(e.payments) ? e.payments : [];
    if (e.claim && typeof e.claim === 'object' && !pays.length) out.push(one(e.claim, EV.claimKey(e), EV.claimFrom(e), Math.abs(+e.amount || 0), false));
    const claims = p => !!(p && p.claim && typeof p.claim === 'object'), opens = p => p.claim.from || dstr(dnum(EV.day(p.date)) - 10);
    pays.forEach((p, k) => {
      if (!claims(p)) return;
      const next = pays.filter(q => claims(q) && opens(q) > opens(p)).map(q => dstr(dnum(opens(q)) - 1));
      const until = p.paid ? { to: [p.claim.to, dstr(dnum(EV.day(p.date)) + PAID_LATE_DAYS), ...next].filter(Boolean).sort()[0] } : {};
      out.push(Object.assign(one(Object.assign({ category: e.claim && e.claim.category }, p.claim, until), EV.claimKey(e, k), opens(p), Math.abs(+p.amount || 0), true), p.paid ? { paid: true, tx: p.tx } : {}));
    });
  }
  return out.sort((a, b) => !!a.paid - !!b.paid || (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
}
const itsAmount = (t, c) => c.min != null || c.max != null || Math.abs(+t.amount - c.amount) <= Math.max(1, c.amount * 0.05);
function assignClaims(transactions, claims) {
  const out = {}, got = new Map();
  const spend = (transactions || []).filter(t => t.transaction_id && !t.plaid_deleted && +t.amount > 0)
    .sort((a, b) => (String(a.date) < String(b.date) ? -1 : String(a.date) > String(b.date) ? 1 : a.transaction_id < b.transaction_id ? -1 : 1));
  const rows = new Map(spend.map(t => [t.transaction_id, t]));
  for (const c of claims || []) if (rows.has(c.tx)) { out[c.tx] = c.key; got.set(c, +rows.get(c.tx).amount); }
  for (const t of spend) for (const c of claims || []) {
    if (out[t.transaction_id]) break;
    if ((c.once ? got.get(c) > 0 : (got.get(c) || 0) >= c.amount - 0.5) || !claimed(t, c) || (c.paid && !itsAmount(t, c))) continue;
    out[t.transaction_id] = c.key; got.set(c, (got.get(c) || 0) + +t.amount);
    break;
  }
  return out;
}
function claimed(t, c) {
  const date = String(t.date).slice(0, 10), amount = +t.amount || 0;
  if (amount <= 0 || date < c.from || (c.to && date > c.to)) return false;
  if (c.category && String(t.category_name || '').toLowerCase() !== c.category.toLowerCase()) return false;
  if (c.min != null && amount < c.min) return false;
  if (c.max != null && amount > c.max) return false;
  if (c.name && !c.name.test([t.normalized_merchant, t.name, t.original_clean_name].filter(Boolean).join(' '))) return false;
  return true;
}
function incomeKind(t, catMap) {
  const cat = t.category_name || '', plaid = (t.plaid_category_strings || []).join('/'), name = `${t.name || ''} ${t.normalized_merchant || ''}`;
  if (/payroll|paycheck|salary|wages|income/i.test(cat) || /Payroll/i.test(plaid)) return 'pay';
  if (/interest|dividend/i.test(cat) || /Interest/i.test(plaid)) return 'interest';
  if (/tax ref|irs treas|us ?treas/i.test(name) || /Tax Refund/i.test(plaid)) return 'refund';
  const k = keyFor(t, catMap);
  if (k && k.key !== 'uncategorized') return null;
  if (t.internal_transfer || /transfer|credit card/i.test(cat)) return null;
  return k ? 'other' : null;
}
function monthComplete(month, dates, cacheFrom, cacheThrough) {
  const first = month + '-01', lastDay = dstr(dnum(dstr(dnum(first) + 31).slice(0, 7) + '-01') - 1);
  if (first < cacheFrom || lastDay > cacheThrough || !dates.length) return false;
  const pts = [dnum(first) - 1].concat(dates.map(dnum), [dnum(lastDay) + 1]);
  for (let k = 1; k < pts.length; k++) if (pts[k] - pts[k - 1] > 7) return false;
  return true;
}

function interestAccount(o) {
  const posted = (o.txns || []).filter(t => !t.pending && !t.plaid_deleted)
    .map(t => ({ date: String(t.date).slice(0, 10), amount: +t.amount || 0, interest: /Interest Earned/i.test((t.plaid_category_strings || []).join('/')) }));
  const pays = posted.filter(t => t.interest && t.amount < 0 && t.date <= o.today).map(t => ({ date: t.date, amount: round2(-t.amount) })).sort((a, b) => (a.date < b.date ? -1 : 1));
  if (!pays.length) return null;
  const B = o.balanceDate || o.today;
  const closing = d => round2(posted.reduce((a, t) => a + (t.date > d && t.date <= B ? t.amount : t.date > B && t.date <= d ? -t.amount : 0), o.balance));
  const sumDays = (from, to) => { let s = 0; for (let n = dnum(from); n <= dnum(to); n++) s += closing(dstr(n)); return round2(s); };
  const payDay = Math.max(...pays.slice(-3).map(p => +p.date.slice(8, 10)));
  const dayIn = ym => { const dim = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate(); return `${ym}-${String(Math.min(payDay, dim)).padStart(2, '0')}`; };
  const apyDay = o.apy ? Math.pow(1 + o.apy / 100, 1 / 365) - 1 : null;
  const cycles = [];
  for (let k = pays.length - 1; k >= 1 && cycles.length < RATE_CYCLES; k--) {
    const from = dayIn(pays[k - 1].date.slice(0, 7)), to = dstr(dnum(dayIn(pays[k].date.slice(0, 7))) - 1);
    if (!o.from || from < o.from || to > o.today || from > to) continue;
    const balanceDays = sumDays(from, to), rate = balanceDays > 0 ? pays[k].amount / balanceDays : 0;
    cycles.unshift({ from, to, paid: pays[k].amount, on: pays[k].date, balanceDays, dailyRate: rate, used: rate > 0 && (!apyDay || Math.abs(rate / apyDay - 1) <= CYCLE_OFF_APY) });
  }
  const used = cycles.filter(c => c.used);
  const pooled = used.length ? used.reduce((a, c) => a + c.paid, 0) / used.reduce((a, c) => a + c.balanceDays, 0) : null;
  const dailyRate = pooled || apyDay;
  if (!dailyRate) return null;
  const last = pays[pays.length - 1], from = dayIn(last.date.slice(0, 7));
  return {
    account: o.account, lastPayment: last, payments: pays.slice(-6), payDay,
    apy: o.apy || null, dailyRate, monthlyRate: Math.pow(1 + dailyRate, 365 / 12) - 1,
    rateFrom: pooled ? (used.length === 1 ? 'last cycle' : 'recent cycles') : 'account name', cycles,
    balance: round2(closing(o.today)), cycle: { from, through: o.today, balanceDays: from <= o.today ? sumDays(from, o.today) : 0 },
  };
}

function heldInCardBalance(card, pendingRows) {
  if (card.account_type !== 'credit') return [];
  return chargesInBalance({ limit: card.limit, available: card.available_balance, current: card.current_balance }, pendingRows.filter(r => r.amount > 0)) || [];
}
function notInBalances(postings, heldNow, inBalance, from, today, kept, lastAsOf, timeZone, sameDay) {
  const out = {}, now = dnum(today), seenOn = at => dayOf(at, timeZone);
  const keepBefore = kept ? dstr(Math.min(lastAsOf ? dnum(lastAsOf) : now - SETTLES_IN, Math.max((lastAsOf ? dnum(lastAsOf) : now) - SETTLES_IN, now - HELD_DAYS - 1))) : null;
  if (keepBefore) for (const [d, v] of Object.entries(kept)) if (d <= keepBefore && v) out[d] = v;
  const first = Math.max(dnum(from), keepBefore ? dnum(keepBefore) + 1 : dnum(from));
  for (const p of postings) {
    const acctHeld = (inBalance || {})[p.account_id] || {};
    if (p.dropped) {
      const postedSameDay = p.posted && sameDay && sameDay.has(p.account_id) ? p.posted : null;
      for (const [d, rows] of Object.entries(acctHeld)) if (dnum(d) >= first && d < today && (!postedSameDay || d < postedSameDay) && rows && rows[p.id]) out[d] = (out[d] || 0) - rows[p.id];
      continue;
    }
    const pendEnd = p.posted_by && p.pending_at ? dstr(Math.min(dnum(seenOn(p.pending_at)), dnum(seenOn(p.posted_by)) - 1)) : null;
    const postedEnd = p.posted ? (sameDay && sameDay.has(p.account_id) ? dstr(dnum(p.posted) - 1) : p.posted) : null;
    const endDay = postedEnd ? (pendEnd && pendEnd > postedEnd ? pendEnd : postedEnd) : today;
    for (let n = Math.max(first, dnum(p.date)), last = Math.min(now, dnum(endDay)); n <= last; n++) {
      if (n === now && heldNow.has(p.id)) continue;
      const d = dstr(n), had = (acctHeld[d] || {})[p.id];
      const add = had !== undefined ? p.amount - had : p.amount;
      if (add) out[d] = (out[d] || 0) + add;
    }
  }
  return Object.fromEntries(Object.entries(out).map(([d, v]) => [d, round2(v)]).filter(([, v]) => v).sort());
}
const dayOf = (at, timeZone) => (!timeZone || String(at || '').length <= 10 ? String(at || '').slice(0, 10) : new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(at)));

const ROWS_KEPT_DAYS = 400, SETTLES_IN = 45;
const usd = v => `$${v.toFixed(2)}`;
function betweenAccounts({ moves, readOn, start, ledgerOf, notInYet, seenOn }) {
  const sides = new Map(), late = [], said = [];
  for (const t of moves) {
    const L = ledgerOf(t), on = L && readOn[L.id], date = String(t.date).slice(0, 10), posted = String(t.posted || date).slice(0, 10);
    if (!on) continue;
    const missing = notInYet(t, on), near = dnum(on) - dnum(posted) <= PAIR_DAYS;
    sides.set(t.transaction_id, { t, on, date, id: L.id, name: L.name, amount: +t.amount || 0, posted, missing, near, maybe: !missing && near && seenOn(t) > on });
  }
  let net = 0;
  for (const x of sides.values()) {
    const other = sides.get(x.t.other_side);
    if (!x.t.other_side && x.t.card_payment && x.date < start && x.near) said.push(`Pepper couldn’t find the other side of ${x.name}’s ${usd(Math.abs(x.amount))} card payment from ${x.posted}, so this opening could be off by that much`);
    if (!other || !(x.amount > 0)) continue;
    late.push(...[x, other].filter(side => side.missing && side.date < start));
    if (other.missing && !x.missing && !x.maybe) {
      net += x.amount;
      said.push(`${usd(x.amount)} had left ${x.name} and hadn’t reached ${other.name} yet, so it’s counted`);
    } else if (x.missing && !other.missing && !other.maybe) {
      net -= x.amount;
      said.push(`${usd(x.amount)} had reached ${other.name} and hadn’t left ${x.name} yet, so it’s counted once`);
    } else if (x.maybe && other.maybe) {
      const onDays = x.posted === other.posted ? x.posted : `${x.posted} and ${other.posted}`;
      said.push(`Pepper couldn’t tell whether ${x.name}’s or ${other.name}’s balance already showed the ${usd(x.amount)} moved on ${onDays}, so this opening could be off by that much`);
    } else if (x.maybe !== other.maybe) {
      const unsure = x.maybe ? x : other, known = x.maybe ? other : x;
      const cond = known.missing ? 'did' : 'didn’t';
      const off = x.maybe !== known.missing ? 'high' : 'low';
      said.push(`Pepper couldn’t tell whether ${unsure.name}’s balance already showed the ${usd(x.amount)} moved on ${unsure.posted}. If it ${cond}, this opening is too ${off} by that much`);
    }
  }
  return { net: round2(net), late, said };
}
function summarize(input) {
  const { today, pulledAt, cacheInfo, connections, accounts, history, transactions, catMap, ledgerAccounts, periods } = input;
  const CATS = catMap.categories.map(c => c[0]);
  const M = matchAccounts(accounts, ledgerAccounts);
  const spendAccount = id => { const L = M.byAccount[id]; return L && (L.bucket === 'cash' || L.bucket === 'card'); };
  const cacheFrom = input.wholeFrom || (cacheInfo.oldest_transaction_date || '').slice(0, 10), cacheThrough = (cacheInfo.newest_transaction_date || '').slice(0, 10);
  const open = (periods || []).filter(p => p.end >= today);
  const starts = open.map(p => dstr(dnum(p.start) - 45))
    .concat(...open.map(p => (p.reserves || []).map(r => r.countFrom).filter(Boolean)))
    .concat(...open.map(p => Object.values(p.eventNotes || {}).map(n => n && n.countFrom).filter(Boolean)));
  const lastMonth = dstr(dnum(today.slice(0, 7) + '-01') - 1).slice(0, 7) + '-01';
  const dailyFrom = starts.concat(dstr(dnum(today) - ROWS_KEPT_DAYS)).sort()[0];
  const coveredFrom = input.feedFrom || cacheFrom, rewriteFrom = coveredFrom && coveredFrom > dailyFrom ? coveredFrom : dailyFrom;
  const periodStart = open.length ? open.map(p => p.start).sort()[0] : today;
  const uncFrom = open.length ? periodStart : lastMonth;

  const monthTotals = {}, monthCount = {}, monthDates = {}, daily = {}, unmapped = {}, pendingBy = {}, pendingRows = {}, purchases = [];
  let pendingCount = 0, uncCount = 0, uncNet = 0;
  for (const t of transactions) {
    const date = String(t.date).slice(0, 10), month = date.slice(0, 7);
    (monthDates[month] = monthDates[month] || new Set()).add(date);
    if (!spendAccount(t.account_id) || t.plaid_deleted) continue;
    const amount = +t.amount || 0;
    if (t.pending) {
      const L = M.byAccount[t.account_id], p = pendingBy[L.id] = pendingBy[L.id] || { account: L.id, net: 0, count: 0, inBalance: false };
      p.net += amount; p.count++;
      (pendingRows[t.account_id] = pendingRows[t.account_id] || []).push({ id: t.transaction_id, account: L.id, amount });
    }
    const k = keyFor(t, catMap);
    if (!k) continue;
    if (k.key === 'uncategorized') { if (date >= uncFrom && !(amount < 0 && incomeKind(t, catMap) === 'other')) { uncCount++; uncNet += amount; } continue; }
    if (k.unmapped) unmapped[k.unmapped] = (unmapped[k.unmapped] || 0) + 1;
    if (t.pending) pendingCount++;
    const mk = k.month || k.key;
    const mt = monthTotals[month] = monthTotals[month] || {};
    mt[mk] = (mt[mk] || 0) + amount;
    monthCount[month] = (monthCount[month] || 0) + 1;
    if (date >= dailyFrom) {
      const d = daily[date + '|' + k.key] = daily[date + '|' + k.key] || { date, key: k.key, amount: 0, count: 0 }; d.amount += amount; d.count++;
      purchases.push({ id: t.transaction_id, date, key: k.key, amount: round2(amount), name: t.name || t.normalized_merchant || '', account: M.byAccount[t.account_id].id, pending: !!t.pending });
    }
  }
  const depFrom = depositsFrom(today, periods), interestByMonth = {}, incomeByMonth = {}, droppedPending = [], taxPayments = [];
  const depositOf = t => {
    const L = M.byAccount[t.account_id], date = String(t.date).slice(0, 10), amount = +t.amount || 0, cats = (t.plaid_category_strings || []).join('/');
    if (!L || t.plaid_deleted || amount >= 0 || date < depFrom) return null;
    const ik = spendAccount(t.account_id) ? incomeKind(t, catMap) : null;
    if (ik !== 'other' && !(L.bucket === 'cash' && (-amount >= 20 || /Interest/i.test(cats)))) return null;
    return { id: t.transaction_id, date, amount: round2(-amount), name: t.name || t.normalized_merchant || '', account: L.id, pending: !!t.pending,
      kind: /Payroll/i.test(cats) ? 'payroll' : /Interest/i.test(cats) ? 'interest' : /\birs\b|\btreas(?:ury)?\b|\btax(?!i)|taxr(?:ef|fd)/i.test(`${cats} ${t.name}`) ? 'tax' : 'other', income: ik === 'other' };
  };
  const deposits = transactions.map(depositOf).filter(Boolean);
  for (const t of transactions) {
    const L = M.byAccount[t.account_id], date = String(t.date).slice(0, 10), amount = +t.amount || 0;
    if (!L) continue;
    if (t.plaid_deleted && t.pending && !t.unlisted && date >= depFrom) droppedPending.push(t.transaction_id);
    if (t.plaid_deleted) continue;
    if (amount > 0 && L.bucket === 'cash' && date >= depFrom && TAX_PAYMENT.test(`${t.name} ${t.category_name || ''}`)) {
      const { key } = keyFor(t, catMap) || {};
      taxPayments.push(Object.assign({ id: t.transaction_id, date, amount: round2(amount), name: t.name || '' }, /^events\//.test(key) ? { filed: key } : {}));
    }
    if (amount >= 0) continue;
    const cats = (t.plaid_category_strings || []).join('/');
    if (/Interest Earned/i.test(cats)) interestByMonth[date.slice(0, 7)] = round2((interestByMonth[date.slice(0, 7)] || 0) - amount);
    const ik = L.bucket === 'cash' ? incomeKind(t, catMap) : null;
    if (ik) {
      const m = incomeByMonth[date.slice(0, 7)] = incomeByMonth[date.slice(0, 7)] || { pay: 0, interest: 0, refund: 0, other: 0 };
      m[ik] = round2(m[ik] - amount);
      const who = ik === 'pay' ? String(t.normalized_merchant || t.name || '').replace(/\s+(inc|llc|corp|payroll)\b.*$/i, '').trim().replace(/\b([A-Z])([A-Z]+)\b/g, (w, a, b) => a + b.toLowerCase()) : '';
      if (who && !(m.payFrom = m.payFrom || []).includes(who)) m.payFrom.push(who);
    }
  }
  const readFrom = {};
  for (const t of transactions) { const L = M.byAccount[t.account_id], date = String(t.date).slice(0, 10); if (L && !(readFrom[L.id] <= date)) readFrom[L.id] = date; }
  const unread = d => !d.pending && d.date >= depFrom && !(readFrom[d.account] <= d.date), listed = new Set(deposits.map(d => d.id));
  for (const d of input.lastDeposits || []) if (!listed.has(d.id) && unread(d)) deposits.push(d);

  const months = Object.keys(monthTotals).sort().map(m => {
    const totals = {};
    for (const c of CATS.concat(['events', 'business', 'debt'])) totals[c] = round2((monthTotals[m] || {})[c] || 0);
    return { month: m, complete: monthComplete(m, [...(monthDates[m] || [])].sort(), cacheFrom, cacheThrough), totals, txnCount: monthCount[m] || 0 };
  });

  const toLedgerBalance = (c, v) => round2((c && (c.account_type === 'credit' || c.account_type === 'loan') ? -1 : 1) * (+v || 0));
  const lastReading = {};
  for (const h of history) { const d = String(h.date).slice(0, 10); if (d <= today && (!lastReading[h.account_id] || d > lastReading[h.account_id])) lastReading[h.account_id] = d; }
  const syncedOn = {};
  for (const n of (connections || {}).connections || []) {
    const t = n.last_transactions_update ? new Date(n.last_transactions_update) : null;
    if (t && !isNaN(t)) syncedOn[n.institution_id || n.institution_name] = localDay(t);
  }
  const latestStored = {}, storedBy = {};
  for (const r of input.storedBalances || []) {
    const d = String(r.date || '').slice(0, 10);
    if (!r.account || !d || d > today) continue;
    const v = round2(+r.balance || 0), active = r.active !== false && r.active !== 'false';
    (storedBy[r.account] = storedBy[r.account] || {})[d] = { v, active };
    if (!latestStored[r.account] || d >= latestStored[r.account].date) latestStored[r.account] = { date: d, v, active };
  }
  const storedClosedOn = (id, d) => {
    const by = storedBy[id];
    if (!by) return false;
    const prevD = Object.keys(by).filter(x => x <= d).sort().pop();
    return !!prevD && !by[prevD].active;
  };
  const balances = [], skipped = [];
  for (const c of accounts) {
    const L = M.byAccount[c.account_id];
    if (!L) continue;
    const changed = lastReading[c.account_id] || (c.latest_balance_update ? String(c.latest_balance_update).slice(0, 10) : null);
    const synced = !c.removed && L.active !== false && syncedOn[c.institution_id || c.institution_name];
    let asOf = changed && synced && synced > changed && synced <= today ? synced : changed;
    if (!asOf) { skipped.push(L.id); continue; }
    const bal = toLedgerBalance(c, c.current_balance), prev = latestStored[L.id];
    if (L.active === false && asOf !== today && prev) {
      if (!prev.active) continue;
      asOf = today;
    } else if (L.active !== false && prev && !prev.active) {
      asOf = today;
    } else if (L.active !== false && asOf < today && storedClosedOn(L.id, asOf)) {
      asOf = prev && prev.active && prev.v === bal ? prev.date : today;
    }
    balances.push({ account: L.id, bucket: L.bucket, balance: bal, asOf, active: L.active !== false });
  }

  const series = {}, bucketOf = {};
  for (const h of history) {
    const L = M.byAccount[h.account_id];
    if (!L || L.active === false) continue;
    bucketOf[L.id] = L.bucket;
    (series[L.id] = series[L.id] || {})[String(h.date).slice(0, 10)] = toLedgerBalance(accounts.find(x => x.account_id === h.account_id), h.current_balance);
  }
  const noHistory = balances.filter(b => b.active && !series[b.account]).map(b => b.account);
  for (const b of balances) if (noHistory.includes(b.account)) { series[b.account] = { [b.asOf]: b.balance }; bucketOf[b.account] = b.bucket; }
  const nwSeries = {}, nwBucket = Object.assign({}, bucketOf), ledgerById = Object.fromEntries(ledgerAccounts.map(L => [L.id, L]));
  for (const r of input.storedBalances || []) {
    const d = String(r.date || '').slice(0, 10);
    if (!r.account || !d || d > today) continue;
    nwBucket[r.account] = (ledgerById[r.account] && ledgerById[r.account].bucket) || r.bucket;
    (nwSeries[r.account] = nwSeries[r.account] || {})[d] = { v: round2(+r.balance || 0), active: r.active !== false && r.active !== 'false' };
  }
  for (const [id, by] of Object.entries(series)) {
    for (const [d, v] of Object.entries(by)) {
      if (d > today || (d < today && storedClosedOn(id, d))) continue;
      (nwSeries[id] = nwSeries[id] || {})[d] = { v, active: true };
    }
  }
  for (const b of balances) if (b.asOf <= today) {
    if (!nwBucket[b.account]) nwBucket[b.account] = b.bucket;
    (nwSeries[b.account] = nwSeries[b.account] || {})[b.asOf] = { v: b.balance, active: b.active };
  }
  const liveIds = new Set(Object.keys(series).filter(id => nwSeries[id]));
  const ids = Object.keys(nwSeries), liveList = [...liveIds];
  const firstOf = (map, id) => Object.keys(map[id]).sort()[0];
  const endsClosed = new Set(ids.filter(id => { const ds = Object.keys(nwSeries[id]).sort(); return ds.length && !nwSeries[id][ds[ds.length - 1]].active; }));
  const lastActiveOf = {};
  for (const id of ids) lastActiveOf[id] = Object.keys(nwSeries[id]).filter(d => nwSeries[id][d].active).sort().pop() || null;
  if ((input.droppedAccounts || []).length) {
    const D = matchAccounts(input.droppedAccounts, ledgerAccounts).byAccount;
    for (const d of input.droppedAccounts) {
      const L = D[d.account_id];
      if (L && !liveIds.has(L.id) && nwSeries[L.id] && lastActiveOf[L.id] && d.until) lastActiveOf[L.id] = d.until;
    }
  }
  const seriesDays = id => Object.keys(series[id] || {}).filter(d => d <= today).sort();
  const liveSeries = liveList.filter(id => seriesDays(id).length > 0);
  const multi = liveSeries.filter(id => seriesDays(id).length > 1);
  const initialStart = (multi.length ? multi : liveSeries).map(id => seriesDays(id)[0]).sort().pop() || null;
  const earliestBal = ids.map(id => firstOf(nwSeries, id)).filter(Boolean).sort()[0] || null;
  const storedNwStart = earliestBal ? (input.storedNetWorth || []).filter(r => r.source === 'Banks').map(r => String(r.date || '').slice(0, 10)).filter(d => d >= earliestBal && d <= today).sort()[0] || null : null;
  const nonBanks = new Set((input.storedNetWorth || []).filter(r => r.source && r.source !== 'Banks').map(r => String(r.date || '').slice(0, 10)));
  const lastNonBanks = [...nonBanks].filter(d => d < today).sort().pop() || null;
  const nwStart = storedNwStart || (initialStart && lastNonBanks && initialStart <= lastNonBanks ? dstr(dnum(lastNonBanks) + 1) : initialStart);
  const netWorth = [];
  if (nwStart) {
    const last = {};
    for (const id of ids) {
      const ds = Object.keys(nwSeries[id]).filter(d => d <= nwStart).sort();
      last[id] = ds.length ? nwSeries[id][ds[ds.length - 1]] : null;
    }
    for (let n = dnum(nwStart); n <= dnum(today); n++) {
      const d = dstr(n);
      for (const id of ids) if (nwSeries[id][d] != null) last[id] = nwSeries[id][d];
      if (d < today && nonBanks.has(d)) continue;
      const on = ids.filter(id => last[id] && last[id].active && (liveIds.has(id) || endsClosed.has(id) || (d < today && lastActiveOf[id] && d <= lastActiveOf[id])));
      const part = bks => round2(on.filter(id => bks.includes(nwBucket[id])).reduce((a, id) => a + last[id].v, 0));
      netWorth.push({ date: d, netWorth: round2(on.reduce((a, id) => a + last[id].v, 0)),
        cash: part(['cash', 'card']), brokerage: part(['brokerage']), retirement: part(['roth', 'k401', 'ira']), loans: part(['loan']) });
    }
  }

  const interestAccounts = [];
  for (const L of ledgerAccounts.filter(a => a.active !== false && a.bucket === 'cash')) {
    const c = accounts.find(a => M.byAccount[a.account_id] === L);
    if (!c) continue;
    const own = (input.interestTransactions || {})[c.account_id];
    const txns = own ? own.transactions : transactions.filter(t => t.account_id === c.account_id);
    const apy = String(c.official_name || c.name || '').match(/(\d+(?:\.\d+)?)\s*%\s*APY/i);
    const ia = interestAccount({ account: L.id, balance: +c.current_balance || 0, balanceDate: String(c.latest_balance_update || today).slice(0, 10), today, txns,
      from: own ? own.from : (cacheInfo.oldest_transaction_date || '').slice(0, 10), apy: apy ? +apy[1] : null });
    if (ia) interestAccounts.push(ia);
  }

  const statements = [];
  for (const L of ledgerAccounts.filter(a => a.active !== false && a.bucket === 'card' && a.statement)) {
    const st = L.statement, day = +today.slice(8, 10);
    const ym = day > st.closes ? today.slice(0, 7) : dstr(dnum(today.slice(0, 7) + '-01') - 1).slice(0, 7);
    const dim = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
    let closedOn = `${ym}-${String(Math.min(st.closes, dim(+ym.slice(0, 4), +ym.slice(5, 7)))).padStart(2, '0')}`;
    let dueOn;
    if (st.due && st.due.daysAfter) dueOn = dstr(dnum(closedOn) + st.due.daysAfter);
    else { const n = dstr(dnum(ym + '-01') + 32).slice(0, 7); dueOn = `${n}-${String(Math.min((st.due || {}).dayOfNextMonth || 1, dim(+n.slice(0, 4), +n.slice(5, 7)))).padStart(2, '0')}`; }
    const fact = (input.statementFacts || {})[L.id], bank = fact && fact.closedOn && fact.balance != null && Math.abs(dnum(fact.closedOn) - dnum(closedOn)) <= 4 ? fact : null;
    if (bank) { closedOn = bank.closedOn; if (bank.due) dueOn = bank.due; }
    const after = dstr(dnum(closedOn) + 1);
    const days = Object.keys(series[L.id] || {}).sort(), before = days.filter(d => d <= (days.includes(after) ? after : closedOn));
    if (!before.length && !bank) { statements.push({ account: L.id, name: L.name, closedOn, dueOn, missing: true }); continue; }
    const owedAtClose = bank ? round2(bank.balance) : round2(-series[L.id][before[before.length - 1]]);
    const c = accounts.find(a => M.byAccount[a.account_id] === L), owedNow = c ? round2(-toLedgerBalance(c, c.current_balance)) : owedAtClose;
    const isPayment = t => /Credit Card Payment/i.test(t.category_name || '') || /Payment|Transfer/i.test((t.plaid_category_strings || []).join('/'));
    const since = transactions.filter(t => M.byAccount[t.account_id] === L && !t.pending && !t.plaid_deleted && !isPayment(t)
      && (String(t.date).slice(0, 10) > closedOn || String(t.created_timestamp || '').slice(0, 10) > closedOn));
    const posted = round2(since.reduce((a, t) => a + (+t.amount || 0), 0));
    const credited = round2(-since.reduce((a, t) => a + Math.min(0, +t.amount || 0), 0));
    const pendingPaid = -(input.pendingWithTransfers || []).filter(t => M.byAccount[t.account_id] === L && isPayment(t)).reduce((a, t) => a + Math.min(0, +t.amount || 0), 0);
    const bankPaid = bank && +bank.lastPayment > 0 && bank.lastPaymentDate && bank.lastPaymentDate > closedOn ? round2(+bank.lastPayment) : 0;
    const hasMoves = Array.isArray(input.moves) && !!c;
    const postedPaid = hasMoves
      ? -input.moves.filter(m => M.byAccount[m.account_id] === L && !m.pending && String(m.date).slice(0, 10) > closedOn && +m.amount < 0).reduce((a, m) => a + +m.amount, 0)
      : Math.max(0, owedAtClose + posted - owedNow);
    const paid = round2(Math.min(Math.max(postedPaid + pendingPaid, bankPaid), Math.max(0, owedAtClose)));
    statements.push({ account: L.id, name: L.name, closedOn, dueOn, balance: owedAtClose, paid, credited, left: round2(Math.max(0, owedAtClose - paid - credited)), owedNow, postedSince: posted, balanceFrom: bank ? 'bank' : before[before.length - 1] });
  }

  const rowsByAccount = {};
  for (const c of accounts) {
    const own = (input.interestTransactions || {})[c.account_id];
    if (own && Array.isArray(own.transactions)) { rowsByAccount[c.account_id] = own.transactions; continue; }
    const seen = new Map();
    for (const t of (transactions || []).concat(input.moves || [], input.pendingWithTransfers || [])) {
      if (t.account_id === c.account_id) seen.set(t.transaction_id || seen.size, t);
    }
    rowsByAccount[c.account_id] = [...seen.values()];
  }
  const sameDay = sameDayAccounts({ accounts, history, rowsByAccount, inBalance: input.inBalance, today, timeZone: input.timeZone, feedFrom: input.feedFrom || null });
  const sameDayLedger = new Set([...sameDay].map(id => M.byAccount[id] && M.byAccount[id].id).filter(Boolean));
  const joinNames = list => (list.length <= 1 ? list[0] || '' : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`);

  const openings = [], seenOn = at => dayOf(at, input.timeZone);
  const notInYet = (t, on) => !!t.pending || !!(t.posted_by && seenOn(t.pending_at) >= on && seenOn(t.posted_by) > on)
    || (sameDay.has(t.account_id) ? String(t.posted || t.date).slice(0, 10) > on : String(t.posted || t.date).slice(0, 10) >= on);
  for (const p of periods || []) {
    const kept = p.opening && p.opening.accounts ? p.opening : null;
    if (p.start > today || (kept && !(kept.auto && kept.settlesOn >= today))) continue;
    const start = kept ? kept.asOf : p.start, before = dstr(dnum(start) - 1), accts = {}, readOn = {}, gaps = [];
    for (const L of ledgerAccounts.filter(a => (kept ? a.id in kept.accounts : a.active !== false && (a.bucket === 'cash' || a.bucket === 'card')))) {
      const days = Object.keys(series[L.id] || {}).filter(d => d <= before).sort();
      if (days.length) { readOn[L.id] = days[days.length - 1]; accts[L.id] = series[L.id][readOn[L.id]]; } else gaps.push(L.id);
    }
    if (kept && Object.keys(accts).length < Object.keys(kept.accounts).length) continue;
    if (gaps.length || !Object.keys(accts).length) { openings.push({ period: p.id, missing: gaps }); continue; }
    const cantTell = {}, neverPosted = {}, putBack = (L, v) => { neverPosted[L.id] = round2((neverPosted[L.id] || 0) + v); };
    const pend = transactions.flatMap(t => {
      const L = M.byAccount[t.account_id], on = L && readOn[L.id], date = String(t.date).slice(0, 10), amount = +t.amount || 0;
      if (!on || date >= start) return [];
      const held = L.bucket === 'card' ? ((input.inBalance || {})[t.account_id] || {})[on] : {}, had = (held || {})[t.transaction_id];
      if (t.plaid_deleted) {
        if (had !== undefined && !(!t.pending && sameDay.has(t.account_id) && String(t.posted || t.date).slice(0, 10) <= on)) putBack(L, had);
        return [];
      }
      if (!notInYet(t, on)) return [];
      if (!held && amount > 0 && date <= on) cantTell[L.id] = round2((cantTell[L.id] || 0) + amount);
      if (had > amount) putBack(L, had - amount);
      return had === undefined ? [t] : round2(amount - had) > 0 ? [Object.assign({}, t, { amount: round2(amount - had) })] : [];
    });
    for (const [id, v] of Object.entries(neverPosted)) accts[id] = round2(accts[id] + v);
    const read = [...new Set(Object.values(readOn))].sort().pop(), older = ledgerAccounts.filter(L => readOn[L.id] < read), byAccount = {};
    for (const L of ledgerAccounts) { const mine = pend.filter(t => M.byAccount[t.account_id] === L); if (mine.length) byAccount[L.id] = round2(mine.reduce((a, t) => a + (+t.amount || 0), 0)); }
    const out = pend.filter(t => +t.amount > 0).length, back = pend.length - out, one = pend.length === 1;
    const adjusted = [out ? `less ${out} charge${out === 1 ? '' : 's'}` : '', back ? `plus ${back} deposit${back === 1 ? '' : 's'} or refund${back === 1 ? '' : 's'}` : ''].filter(Boolean).join(' and ');
    const between = betweenAccounts({ moves: input.moves || [], readOn, start, notInYet, ledgerOf: t => M.byAccount[t.account_id], seenOn: t => seenOn(t.created_timestamp) });
    for (const x of between.late) byAccount[x.id] = round2((byAccount[x.id] || 0) + x.amount);
    const sameDayUsed = ledgerAccounts.filter(L => L.id in readOn && sameDayLedger.has(L.id));
    const source = [`Bank balances as last read on ${read}${older.length ? ` (${older.map(L => `${L.name}’s is from ${readOn[L.id]}`).join(', ')})` : ''}${adjusted ? `, ${adjusted} from before the period that ${one ? 'wasn' : 'weren'}’t in them yet` : ''}`]
      .concat(ledgerAccounts.filter(L => cantTell[L.id]).map(L => `Pepper couldn’t tell whether ${L.name}’s balance already held ${usd(cantTell[L.id])} of that. If it did, this opening is too low by that much`))
      .concat(ledgerAccounts.filter(L => neverPosted[L.id]).map(L => `${L.name}’s balance held ${usd(neverPosted[L.id])} of charges the bank has since dropped or lowered, so that was put back`), between.said)
      .concat(sameDayUsed.length ? [`${joinNames(sameDayUsed.map(L => L.name))} ${sameDayUsed.length === 1 ? 'was' : 'were'} counted as showing postings the same day`] : []).join('. ');
    openings.push({
      period: p.id, again: !!kept, asOf: start, accounts: accts, pendingNet: round2(pend.reduce((a, t) => a + (+t.amount || 0), 0)), pendingByAccount: byAccount,
      settlesOn: [dstr(dnum(start) + SETTLES_IN), ...ledgerAccounts.filter(L => L.bucket === 'card' && readOn[L.id]).map(L => dstr(dnum(readOn[L.id]) + HELD_DAYS))].sort()[0],
      source, ...(between.net ? { betweenAccounts: between.net } : {}),
    });
  }

  const conn = ((connections || {}).connections || []).map(c => Object.assign({ institution: c.institution_name || 'Unknown', status: c.status || '', needsAttention: !!(c.login_required || c.disconnected || c.error_code) }, c.via ? { via: c.via } : {}));
  const notes = [
    input.source || 'Source: your banks.',
    `Whole months: ${months.filter(m => m.complete).map(m => m.month).join(', ') || 'none yet'}. A month counts as whole when every bank's rows cover it with no gap over 7 days.`,
    'Totals and daily amounts are net: refunds and repayments subtract, positive = spending. Transfers, card payments, payroll and interest are left out.',
  ];
  if (Object.keys(unmapped).length) notes.push(`Categories with no line of their own, counted as other: ${Object.entries(unmapped).map(([n, c]) => `${n} (${c})`).join(', ')}.`);
  if (M.unknown.length) notes.push(`Accounts Pepper doesn't count: ${M.unknown.join(', ')}.`);
  if (M.missing.length) notes.push(`Open accounts that no connection has: ${M.missing.join(', ')}.`);
  if (M.ambiguous.length) notes.push(`Accounts that match more than one bank account: ${M.ambiguous.join(', ')}.`);
  if (skipped.length) notes.push(`No balance date for ${skipped.join(', ')}, so its balance wasn't updated.`);
  if (noHistory.length) notes.push(`No balance history yet for ${noHistory.join(', ')}, so net worth counts each from its latest balance date.`);
  for (const c of conn.filter(c => c.needsAttention)) notes.push(`The connection to ${c.institution} needs attention (${c.status || 'error'}); its data may be stale.`);
  for (const t of input.pendingWithTransfers || []) {
    if (!t.pending || !t.internal_transfer || t.plaid_deleted || !spendAccount(t.account_id)) continue;
    const L = M.byAccount[t.account_id], p = pendingBy[L.id] = pendingBy[L.id] || { account: L.id, net: 0, count: 0, inBalance: false };
    p.transit = (p.transit || 0) + (+t.amount || 0);
  }
  const held = accounts.flatMap(c => heldInCardBalance(c, pendingRows[c.account_id] || []));
  const pending = Object.values(pendingBy).flatMap(p => {
    const rows = held.filter(r => r.account === p.account), net = rows.reduce((a, r) => a + r.amount, 0);
    return [Object.assign(p, { net: round2(p.net - net), count: p.count - rows.length }, p.transit ? { transit: round2(p.transit) } : {})]
      .concat(rows.length ? [{ account: p.account, net: round2(net), count: rows.length, inBalance: true, ids: rows.map(r => r.id) }] : []);
  });
  const moves = (input.moves || []).filter(m => M.byAccount[m.account_id] && spendAccount(m.account_id) && m.date >= periodStart).map(m => ({ account: M.byAccount[m.account_id].id, date: m.date, amount: round2(m.amount) }));
  if (pending.length) notes.push('Pending transactions are counted in the totals and marked as not in the balance, which shows posted ones only, except a card\'s charges its bank posted before the feed did: its limit less its balance and available credit is what the bank still has pending, and the pending charges that make up the rest to the cent are marked in the balance.');

  return {
    asOf: today,
    months, balances, netWorth, deposits, taxPayments, interestByMonth, incomeByMonth, interestAccounts, statements, openings, droppedPending,
    coverage: {
      transactionsFrom: cacheFrom, transactionsThrough: cacheThrough, countsFrom: input.feedFrom || cacheFrom || null, pulledAt, pendingCount,
      uncategorized: { since: uncFrom, count: uncCount, net: round2(uncNet) }, pending, connections: conn,
      moves,
      ...(input.postings ? { notInBalances: notInBalances(input.postings.filter(p => spendAccount(p.account_id)), new Set(held.map(r => r.id)), input.inBalance, depFrom, today, input.lastNotInBalances, input.lastAsOf, input.timeZone, sameDay) } : {}),
    },
    rewriteFrom, feedFrom: input.feedFrom || null,
    daily: Object.values(daily).filter(d => d.count).map(d => Object.assign(d, { amount: round2(d.amount) })).sort((a, b) => (a.date + a.key < b.date + b.key ? -1 : 1)),
    transactions: purchases.filter(p => p.id).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1)),
    notes,
    limits: Object.fromEntries(accounts.filter(c => M.byAccount[c.account_id] && c.account_type === 'credit' && +c.limit > 0).map(c => [M.byAccount[c.account_id].id, +c.limit])),
    holdings: input.holdings ? holdingsFrom({ today, pulledAt: input.pulledAt, holdings: input.holdings, accounts, connections, ledgerAccounts: input.ledgerAccounts }) : null,
    _accounts: { unknown: M.unknown, missing: M.missing, ambiguous: M.ambiguous },
  };
}

function holdingsFrom(input) {
  const M = matchAccounts(input.accounts, input.ledgerAccounts);
  const out = { asOf: input.today, pulledAt: input.pulledAt || null, holdings: [], prices: {}, qty: {}, noHistory: [] }, priceDays = {};
  const bankOf = {}, synced = {};
  for (const c of input.accounts || []) bankOf[c.account_id] = c.institution_id || c.institution_name;
  for (const n of (input.connections || {}).connections || []) if (n.last_investments_update && !isNaN(Date.parse(n.last_investments_update))) synced[n.institution_id || n.institution_name] = n.last_investments_update;
  for (const h of input.holdings || []) {
    const L = M.byAccount[h.account_id];
    if (!L || L.active === false || !h.ticker_symbol || !['brokerage', 'roth', 'k401', 'ira'].includes(L.bucket)) continue;
    const at = synced[bankOf[h.account_id]];
    if (at && (!out.syncedAt || Date.parse(at) < Date.parse(out.syncedAt))) out.syncedAt = at;
    const ticker = String(h.ticker_symbol).toUpperCase(), key = `${L.id}/${ticker}`, cash = !!h.is_cash_equivalent || INV.CORE.test(ticker) || /money market/i.test(h.name || '');
    const qty = +h.quantity || 0, price = +h.institution_price || 0;
    out.holdings.push(Object.assign({ account: L.id, ticker, name: h.name || ticker, type: h.type || '', cash, qty, price, value: round2(+h.institution_value || qty * price) }, typeof h.cost_basis === 'number' ? { cost: round2(h.cost_basis) } : {}));
    const snaps = {};
    for (const m of h.history || []) for (const [ts, v] of Object.entries(m.snapshots || {})) if (v && v.quantity != null) snaps[dstr(Math.floor((+ts - 12 * 3600e3) / DAY))] = v;
    if (!Object.keys(snaps).length) out.noHistory.push(key);
    snaps[input.today] = { quantity: qty, price };
    const pts = [];
    for (const d of Object.keys(snaps).sort()) {
      const q = +snaps[d].quantity;
      if (!pts.length || Math.abs(pts[pts.length - 1][1] - q) > 1e-9) pts.push([d, q]);
      if (!cash && snaps[d].price != null) (priceDays[ticker] = priceDays[ticker] || {})[d] = +snaps[d].price;
    }
    out.qty[key] = pts;
  }
  for (const [t, by] of Object.entries(priceDays)) { const P = INV.dense(by, input.today); if (P) out.prices[t] = P; }
  out.holdings.sort((a, b) => (a.account + a.ticker < b.account + b.ticker ? -1 : 1));
  return out.holdings.length ? out : null;
}

function purchasesFrom(input) {
  const M = matchAccounts(input.accounts, input.ledgerAccounts), from = dstr(dnum(input.today) - 120);
  const spend = id => { const L = M.byAccount[id]; return L && (L.bucket === 'cash' || L.bucket === 'card'); };
  return input.transactions.filter(t => spend(t.account_id) && !t.plaid_deleted && +t.amount > 0 && String(t.date).slice(0, 10) >= from)
    .map(t => { const k = keyFor(t, input.catMap); return { id: t.transaction_id, date: String(t.date).slice(0, 10), amount: round2(+t.amount), name: t.name || t.normalized_merchant || '', key: k ? k.key : null, pending: !!t.pending }; });
}

function summaryInput(o, g, read) {
  const claims = claimsOf(((read('plans/events.json') || {}).plan || {}).events || []);
  const taken = assignClaims(g.transactions, claims), last = read('importers/bank/last-import.json') || {};
  return {
    today: o.today, timeZone: o.timeZone || null, inBalance: g.inBalance, pulledAt: new Date().toISOString(), cacheInfo: g.cacheInfo, connections: g.connections, accounts: g.accounts, history: g.history, transactions: g.transactions, interestTransactions: g.interestTransactions, pendingWithTransfers: g.pendingWithTransfers, holdings: g.holdingsRaw,
    catMap: Object.assign(read('budgets/category-map.json'), { claims, claimed: taken, txnOverrides: (read('budgets/txn-overrides.json') || {}).overrides || {} }),
    ledgerAccounts: read('profile/accounts.json').accounts,
    periods: ((read('budgets/periods.json') || {}).plan || {}).periods || [],
    lastDeposits: (read('budgets/local/deposits.json') || {}).deposits || [],
    lastNotInBalances: (last.coverage && last.coverage.notInBalances) || null,
    lastAsOf: last.asOf || null,
    storedBalances: o.storedBalances || null,
    storedNetWorth: o.storedNetWorth || null,
    droppedAccounts: o.droppedAccounts || null,
  };
}

module.exports = { depositsFrom, matchAccounts, keyFor, interestAccount, summarize, holdingsFrom, purchasesFrom, summaryInput, round2, dnum, dstr, localDay };
