'use strict';
const DAY = 86400000, IS_DAY = /^\d{4}-\d{2}-\d{2}$/;
const HELD_DAYS = 60, SAME_DAY_MIN_DAYS = 8, SAME_DAY_MIN_SPAN = 21, MAX_POSTINGS = 12, MAX_GAP_DAYS = 7;
const cents = v => Math.round((+v || 0) * 100);
const dnum = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / DAY;
const dstr = n => new Date(n * DAY).toISOString().slice(0, 10);
const dayOf = (at, timeZone) => (!timeZone || String(at || '').length <= 10 ? String(at || '').slice(0, 10) : new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(at)));
const numBal = v => v != null && v !== '' && Number.isFinite(+v);

function chargesInBalance(card, charges) {
  if (!charges.length) return [];
  if (!(+card.limit > 0) || !(+card.available > 0) || card.current == null) return null;
  const stillPendingAtBank = cents(+card.limit - +card.current - +card.available);
  const held = charges.reduce((a, r) => a + cents(r.amount), 0) - stillPendingAtBank;
  if (held < 0) return null;
  if (!held) return [];
  const reachedFrom = new Map([[0, null]]);
  for (const r of charges) { const c = cents(r.amount); for (const s of [...reachedFrom.keys()]) if (s + c <= held && !reachedFrom.has(s + c)) reachedFrom.set(s + c, [s, r]); }
  if (!reachedFrom.has(held)) return null;
  const rows = [];
  for (let s = held; s; s = reachedFrom.get(s)[0]) rows.push(reachedFrom.get(s)[1]);
  return rows;
}

function waysToSum(amts, target) {
  let ways = 0;
  const n = amts.length;
  (function walk(i, sum) {
    if (ways > 1) return;
    if (i === n) { if (sum === target) ways++; return; }
    walk(i + 1, sum);
    walk(i + 1, sum + amts[i]);
  })(0, 0);
  return ways;
}

function postingEvidence({ balances, rows, today, isCard, inBalance, timeZone, feedFrom }) {
  const days = Object.keys(balances || {}).filter(d => IS_DAY.test(d) && d < today && numBal(balances[d])).sort();
  if (days.length < 2) return { sameDay: false, same: 0, sameNeg: 0, disagree: 0, spanDays: 0 };
  const seenOn = at => dayOf(at, timeZone), pday = r => String(r.posted || r.date || '').slice(0, 10);
  const byPosted = {}, byId = new Map(), tainted = new Set();
  const mark = (from, to) => { for (let n = from; n <= to; n++) tainted.add(dstr(n)); };
  for (const r of rows || []) {
    if (r.transaction_id) byId.set(r.transaction_id, r);
    const d = String(r.date || '').slice(0, 10);
    if (!IS_DAY.test(d)) continue;
    if (r.pending) {
      const start = dnum(d) - 1, end = dnum(today) - dnum(d) <= 14 ? dnum(today) : dnum(d) + 7;
      mark(start, end);
      continue;
    }
    if (r.plaid_deleted) { mark(dnum(d) - 1, dnum(d) + 7); continue; }
    const p = pday(r);
    if (!IS_DAY.test(p)) continue;
    (byPosted[p] = byPosted[p] || []).push(r);
    const p0 = r.pending_at ? seenOn(r.pending_at) : null, p1 = r.posted_by ? seenOn(r.posted_by) : null;
    if (p1 && IS_DAY.test(p1) && p1 !== p) {
      mark(Math.min(dnum(d), dnum(p), p0 && IS_DAY.test(p0) ? dnum(p0) : dnum(p), dnum(p1)), Math.max(dnum(p), dnum(p1)) + 1);
    } else if (isCard && +r.amount > 0 && (d < p || (p0 && IS_DAY.test(p0) && p0 < p))) {
      const start = Math.min(dnum(d), p0 && IS_DAY.test(p0) && p0 < p ? dnum(p0) : dnum(p) - 1), end = dnum(p) - 1, check = [];
      for (let n = start; n <= end; n++) if (Object.hasOwn(balances || {}, dstr(n)) && numBal(balances[dstr(n)])) check.push(dstr(n));
      if (!check.length) check.push(dstr(end));
      if (check.some(day => { const held = inBalance && inBalance[day]; return !held || Object.hasOwn(held, r.transaction_id); })) mark(start, dnum(p) + 1);
    }
  }
  if (isCard && inBalance) {
    for (const [d, held] of Object.entries(inBalance)) {
      if (!held || typeof held !== 'object') continue;
      for (const tid of Object.keys(held)) {
        const r = byId.get(tid);
        if (!r || r.pending || r.plaid_deleted || pday(r) !== d) mark(dnum(d), dnum(d) + 1);
      }
    }
  }

  let same = 0, sameNeg = 0, disagree = 0, firstSame = null, lastSame = null;
  for (let i = 1; i < days.length; i++) {
    const dPrev = days[i - 1], d = days[i], gap = dnum(d) - dnum(dPrev);
    if (gap < 1 || gap > MAX_GAP_DAYS || (feedFrom && dPrev < feedFrom)) continue;
    let skip = false;
    for (let n = dnum(dPrev); n <= dnum(d); n++) if (tainted.has(dstr(n))) { skip = true; break; }
    if (skip) continue;
    const rPrev = (byPosted[dPrev] || []).map(r => cents(r.amount)).filter(Boolean);
    const rCur = (byPosted[d] || []).map(r => cents(r.amount)).filter(Boolean);
    let mid = 0;
    for (let n = dnum(dPrev) + 1; n < dnum(d); n++) for (const r of byPosted[dstr(n)] || []) mid += cents(r.amount);
    const sCur = rCur.reduce((a, b) => a + b, 0);
    const amts = rPrev.concat(rCur);
    if (!amts.length || amts.length > MAX_POSTINGS) continue;
    const obs = cents(balances[dPrev] - balances[d]), target = obs - mid;
    const ways = waysToSum(amts, target);
    if (target === sCur) {
      if (ways === 1 && rCur.length && sCur !== 0) {
        same++;
        if (rCur.some(a => a < 0)) sameNeg++;
        if (!firstSame) firstSame = d;
        lastSame = d;
      }
    } else if (ways > 0) {
      disagree++;
    }
  }
  const spanDays = firstSame && lastSame ? dnum(lastSame) - dnum(firstSame) : 0;
  const sameDay = disagree === 0 && same >= SAME_DAY_MIN_DAYS && spanDays >= SAME_DAY_MIN_SPAN && (!isCard || sameNeg >= 1);
  return { sameDay, same, sameNeg, disagree, spanDays };
}

function sameDayAccounts({ accounts, history, rowsByAccount, inBalance, today, timeZone, feedFrom }) {
  const byAcct = {};
  for (const h of history || []) {
    const d = String(h.date || '').slice(0, 10);
    if (h.account_id && IS_DAY.test(d) && numBal(h.current_balance)) (byAcct[h.account_id] = byAcct[h.account_id] || {})[d] = +h.current_balance;
  }
  const out = new Set();
  for (const c of accounts || []) {
    if (c.account_type !== 'depository' && c.account_type !== 'credit') continue;
    const raw = byAcct[c.account_id];
    if (!raw) continue;
    const sign = c.account_type === 'credit' ? -1 : 1;
    const balances = Object.fromEntries(Object.entries(raw).map(([d, v]) => [d, Math.round(sign * v * 100) / 100]));
    const ev = postingEvidence({
      balances, rows: (rowsByAccount || {})[c.account_id] || [], today,
      isCard: c.account_type === 'credit', inBalance: (inBalance || {})[c.account_id] || null, timeZone, feedFrom,
    });
    if (ev.sameDay) out.add(c.account_id);
  }
  return out;
}

module.exports = { HELD_DAYS, SAME_DAY_MIN_DAYS, SAME_DAY_MIN_SPAN, chargesInBalance, postingEvidence, sameDayAccounts };
