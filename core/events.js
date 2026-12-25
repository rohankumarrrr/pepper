(function (root) {
'use strict';

const day = d => (String(d).length === 7 ? d + '-01' : String(d).slice(0, 10));
const claimKey = (e, k) => { const key = 'events/' + String(e.label).replace(/\s*[,\r\n]+\s*/g, ' ').trim(); return k == null ? key : `${key} #${k + 1}`; };
const isTrip = e => !!(e && (e.kind === 'trip' || (e.expense && !e.envelope && (e.trip === true || /^Planned in Pepper \(trip\):/.test(e.note || '')))));
const tripKey = e => {
  if (!isTrip(e) || e.archived) return null;
  if (Array.isArray(e.payments) && !e.payments.length && Math.abs(+e.amount || 0) < 0.005) return null;
  const label = e.label != null ? e.label : e.name;
  return String(label || '').replace(/\s*[,\r\n]+\s*/g, ' ').trim() ? claimKey({ label }) : null;
};
function tripSpan(e) {
  if (!e) return null;
  const w = windowOf(e);
  const fromOk = w.from && (!w.to || w.from <= w.to);
  const ds = (e.payments || []).map(p => day(p.date)).concat(e.date ? [day(e.date)] : [], fromOk ? [w.from] : [], w.to ? [w.to] : []).filter(Boolean).sort();
  return ds.length ? [ds[0], ds[ds.length - 1]] : null;
}
const monthEnd = d => (/^\d{4}-\d{2}$/.test(d || '') ? new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7), 0)).toISOString().slice(0, 10) : null);
function windowOf(e) {
  const first = day(e.date), last = monthEnd(e.date) || first, reaches = !e.expense && !!e.date;
  return Object.assign({}, e.from ? { from: reaches && e.from > last ? first : e.from } : {}, e.to ? { to: reaches && e.to < first ? last : e.to } : {});
}
function lastDay(e) {
  const { to } = windowOf(e);
  return /^\d{4}-\d{2}-\d{2}$/.test(to || '') ? to : monthEnd(e.date);
}
const daysBefore = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') - n * 864e5).toISOString().slice(0, 10);
const claimFrom = e => (e.claim && e.claim.from) || daysBefore(windowOf(e).from || day(e.date), 30);
const goesOut = e => +e.amount < 0 || (+e.amount === 0 && e.kind !== 'in');
function typeAmount(e, amount, direction) {
  const out = direction ? direction === 'out' : +amount ? amount < 0 : goesOut(e);
  return Object.assign(e, { amount: (out ? -Math.abs(amount) : Math.abs(amount)) || 0, kind: out ? 'out' : 'in' });
}

function applies(e, path) {
  if (e.applies === 'all' || e.applies == null) return true;
  if (typeof e.applies !== 'object') return false;
  return Object.entries(e.applies).every(([dec, opts]) => !path || path[dec] == null || (opts || []).includes(path[dec]));
}

const cents = v => Math.round(v * 100) / 100;
const total = list => cents(list.reduce((a, p) => a + p.amount, 0));
const paidBackOf = e => Math.max(0, (e.payback && +e.payback.amount) || 0), priceOf = e => cents(-e.amount + paidBackOf(e));
const paidSoFar = paid => total(paid.filter(p => !p.back));
const owedBack = (e, paid) => Math.max(0, cents(paidBackOf(e) + total(paid.filter(p => p.back))));
function leftToPay(e, early, before) {
  const paid = early.paid.filter(p => !before || p.date < before), owed = owedBack(e, paid);
  return early.settled && paid.length === early.paid.length ? owed : Math.min(owed, cents(+e.amount + total(paid)));
}
function paybackAhead(e) {
  if (!e.early || !e.payback) return e.payback;
  const amount = owedBack(e, e.early.paid);
  return amount >= 0.005 ? Object.assign({}, e.payback, { amount }) : undefined;
}

const daysApart = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const daysOff = (e, d) => Math.max(0, daysApart(d, windowOf(e).from || day(e.date)), daysApart(lastDay(e) || day(e.date), d));
const nearestTo = (list, d) => list.reduce((best, e) => (!best || daysOff(e, d) < daysOff(best, d) ? e : best), null);
const nothingLeft = e => !!e.early && e.early.settled && !paybackAhead(e);
function placePayments(events, rows, path) {
  const claims = (events || []).filter(e => e.claim && !e.archived && !e.expense && !(e.payments || []).length && +e.amount < 0 && applies(e, path)).sort((a, b) => (day(a.date) < day(b.date) ? -1 : 1));
  const paid = new Map(), unplaced = new Set(), of = e => paid.get(e) || [], leftOn = e => cents(priceOf(e) - paidSoFar(of(e))), lastPaid = e => of(e).filter(p => p.amount > 0).pop().date;
  const goingOut = (list, d, left) => {
    const open = list.filter(e => leftOn(e) >= 0.5), e = nearestTo(open, d), next = e && nearestTo(open.filter(x => x !== e), d);
    return e && { e, amount: next && left - leftOn(e) >= leftOn(next) - 0.5 ? leftOn(e) : left };
  };
  const comingBack = (list, d, left) => {
    const owing = nearestTo(list.filter(e => owedBack(e, of(e)) >= 0.005), d);
    if (owing) return { e: owing, amount: Math.min(left, owedBack(owing, of(owing))), back: true };
    const refunded = list.filter(e => paidSoFar(of(e)) >= 0.005).sort((a, b) => (lastPaid(a) < lastPaid(b) ? 1 : -1))[0];
    return refunded && { e: refunded, amount: Math.min(left, paidSoFar(of(refunded))) };
  };
  const mine = claims.length ? (rows || []).filter(x => !x.moved && /^events\//.test(x.key) && Math.abs(+x.amount) > 0.005).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)) : [];
  for (const r of mine) {
    const list = claims.filter(e => claimKey(e) === r.key && r.date >= claimFrom(e)), out = +r.amount > 0;
    for (let left = Math.abs(+r.amount); left > 0.005;) {
      const to = (out ? goingOut : comingBack)(list, r.date, left);
      if (!to) { if (out) unplaced.add(r.key); break; }
      paid.set(to.e, of(to.e).concat(Object.assign({ date: r.date, amount: cents(out ? to.amount : -to.amount), filed: true }, to.back ? { back: true } : {})));
      left = cents(left - to.amount);
    }
  }
  return { paid, unplaced };
}
const claimedPayments = (events, rows, path) => placePayments(events, rows, path).paid;

function slices(events, today) {
  const out = [];
  for (const e of events || []) {
    if (e.archived) continue;
    if (Array.isArray(e.payments) && (e.payments.length || (e.expense && Math.abs(+e.amount || 0) < 0.005))) {
      e.payments.forEach((p, k) => {
        const rolled = !p.paid && today && day(p.date) < today;
        out.push(Object.assign({}, e, { id: `${e.id}#${k + 1}`, parent: e.id, payment: true, paid: !!p.paid,
          date: rolled ? today : p.date, amount: +p.amount, payments: undefined, months: 1 },
          rolled ? { origDate: day(p.date) } : {},
          p.payback ? { payback: p.payback } : {}, p.claim && !e.expense ? { payKey: claimKey(e, k) } : {}));
      });
      continue;
    }
    const n = Math.max(1, +e.months || 1);
    if (n === 1) { out.push(e.early ? Object.assign({}, e, { amount: leftToPay(e, e.early), whole: +e.amount, payback: paybackAhead(e) }) : e); continue; }
    const d0 = day(e.date), y = +d0.slice(0, 4), m = +d0.slice(5, 7) - 1;
    for (let k = 0; k < n; k++) {
      const t = new Date(Date.UTC(y, m + k, 1)).toISOString().slice(0, 7);
      out.push(Object.assign({}, e, { id: `${e.id}#${k + 1}`, parent: e.id, date: k ? t : e.date, amount: +e.amount / n, months: 1, label: `${e.label} (${k + 1} of ${n})` }));
    }
  }
  return out;
}
function between(events, from, to, path, today) {
  return slices((events || []).filter(e => !nothingLeft(e)), today).filter(e => applies(e, path) && day(e.date) >= from && day(e.date) <= to);
}

function forDecision(events, decisionId, optionKeys, path) {
  const out = [];
  for (const e of events || []) {
    if (e.archived) continue;
    let a;
    if (e.applies === 'all' || e.applies == null) a = 'both';
    else {
      const others = Object.entries(e.applies).filter(([dec]) => dec !== decisionId);
      if (others.some(([dec, opts]) => path && path[dec] != null && !(opts || []).includes(path[dec]))) continue;
      if (e.applies[decisionId]) {
        const opts = e.applies[decisionId].filter(k => optionKeys.includes(k));
        if (!opts.length) continue;
        a = opts.length === 1 ? opts[0] : opts.length === optionKeys.length ? 'both' : opts;
      } else a = 'both';
    }
    out.push(Object.assign({}, e, { applies: a }));
  }
  return out;
}
const everyOption = a => a === 'both' || a === 'all' || a == null;
const sameOptions = (a, b) => (everyOption(a) && everyOption(b)) || JSON.stringify(a) === JSON.stringify(b);
function appliesNow(e, stored, shown, decisionId) {
  if (stored && sameOptions(e.applies, shown.applies)) return stored.applies;
  const elsewhere = stored && stored.applies && typeof stored.applies === 'object' ? Object.entries(stored.applies).filter(([dec]) => dec !== decisionId) : [];
  const now = Object.fromEntries(elsewhere.concat(everyOption(e.applies) ? [] : [[decisionId, [].concat(e.applies)]]));
  return Object.keys(now).length ? now : 'all';
}
function fromDecision(all, edited, decisionId, optionKeys, path) {
  const left = (edited || []).slice(), take = id => { const i = id ? left.findIndex(e => e.id === id) : -1; return i < 0 ? null : left.splice(i, 1)[0]; };
  const back = (e, stored, shown) => {
    const a = appliesNow(e, stored, shown, decisionId), out = Object.assign({}, e);
    if (a === undefined) delete out.applies; else out.applies = a;
    return out;
  };
  const kept = (all || []).flatMap(stored => {
    const shown = forDecision([stored], decisionId, optionKeys, path)[0], mine = shown && take(stored.id);
    return mine ? [back(mine, stored, shown)] : shown ? [] : [stored];
  });
  return kept.concat(left.map(e => Object.assign(back(e), { id: e.id || 'e' + Math.random().toString(36).slice(2, 8) })));
}

function addPayback(a, b) {
  if (!a) return b;
  const by = [a.by, b.by].filter(Boolean).sort().pop();
  const aHas = !!(a.into || (Array.isArray(a.intos) && a.intos.length));
  const bHas = !!(b.into || (Array.isArray(b.intos) && b.intos.length));
  const intos = [...new Set([a.into, b.into].concat(a.intos || [], b.intos || []).filter(Boolean))];
  const open = !!(a.open || b.open || (intos.length && (!aHas || !bHas)));
  const out = Object.assign({}, a, { amount: Math.round(((+a.amount || 0) + (+b.amount || 0)) * 100) / 100 }, by ? { by } : {});
  if (intos.length === 1) { out.into = intos[0]; delete out.intos; }
  else if (intos.length > 1) { out.into = intos[0]; out.intos = intos; }
  if (open) out.open = true; else delete out.open;
  return out;
}
function ownCompetitors(events, path) {
  const byKey = new Map(), blockers = new Map();
  const add = (m, k, v) => (m.get(k) || (m.set(k, []), m.get(k))).push(v);
  for (const e of events || []) {
    if (!e || e.archived || !applies(e, path)) continue;
    if (Array.isArray(e.payments) && !e.payments.length && Math.abs(+e.amount || 0) < 0.005) continue;
    const tk = tripKey(e);
    if (tk) {
      const sp = tripSpan(e);
      if (sp) add(byKey, tk, { id: e.id, span: sp });
    }
    const w = windowOf(e);
    if ((w.from || w.to) && !(w.from && w.to && w.from > w.to)) for (const k of e.match || []) add(blockers, k, { id: e.id, from: w.from || null, to: w.to || null });
    if (!e.expense) {
      if (e.claim && !(e.payments || []).length) add(blockers, claimKey(e), { id: e.id, from: null, to: null });
      else (e.payments || []).forEach((p, k) => { if (p.claim) add(blockers, claimKey(e, k), { id: e.id, from: null, to: null }); });
    }
  }
  return { byKey, blockers };
}
const heldAcross = e => !!(e.envelope && e.expense && e.from && e.to);
function forPeriod(period, events, path, today) {
  const carried = Object.fromEntries((events || []).filter(e => e.carried).map(e => [e.id, e.carried[period.id]])), notesOf = id => Object.assign({}, carried[id], (period.eventNotes || {})[id]), order = new Map((events || []).map((e, k) => [e.id, k])), rawById = new Map((events || []).map(e => [e.id, e]));
  const here = p => p.date >= period.start && p.date <= period.end, paidHere = e => (e.early ? e.early.paid.filter(p => p.filed && here(p)) : []);
  const asItBegan = e => { const paid = e.early && e.early.paid.filter(p => p.date < period.start || !p.filed); return e.early ? Object.assign({}, e, { early: paid.length ? { settled: e.early.settled, paid } : null }) : e; };
  const inside = slices((events || []).filter(e => !heldAcross(e) && !(nothingLeft(e) && !paidHere(e).length)).map(asItBegan), today).filter(e => applies(e, path) && here({ date: day(e.date) }));
  const paidBefore = e => (e.early ? total(e.early.paid) : 0);
  const partPaidHere = e => Object.assign({}, e, { early: null, match: [], payback: undefined, part: { due: day(e.date), settled: e.early.settled }, amount: -total(paidHere(e)), date: (paidHere(e).filter(p => p.amount > 0).pop() || paidHere(e).pop()).date });
  const partsPaidHere = (events || []).filter(e => !e.archived && applies(e, path) && !here({ date: day(e.date) }) && Math.abs(total(paidHere(e))) >= 0.005).map(partPaidHere);
  const merged = [];
  const owes = e => !!e.early || goesOut(e);
  for (const e of inside.filter(owes).concat(partsPaidHere)) {
    const m = e.payment && merged.find(x => x.payment && x.parent === e.parent), ed = day(e.date);
    const pbEntry = e.payback ? [{ date: ed, into: e.payback.into || null }] : [];
    const dates = e.origDate && e.origDate !== ed ? [e.origDate, ed] : [ed];
    const rLo = e.origDate || null, rHi = e.origDate ? ed : null;
    if (m) {
      m.amount = +m.amount + +e.amount;
      if (ed < m.firstDate) m.firstDate = ed;
      if (ed > day(m.date)) m.date = e.date;
      for (const d of dates) if (!m.sliceDates.includes(d)) m.sliceDates.push(d);
      if (rLo && (!m.rollSpan || rLo < m.rollSpan[0])) m.rollSpan = [rLo, m.rollSpan ? (rHi > m.rollSpan[1] ? rHi : m.rollSpan[1]) : rHi];
      else if (rHi && m.rollSpan && rHi > m.rollSpan[1]) m.rollSpan = [m.rollSpan[0], rHi];
      if (e.payback) {
        if (e.payback !== m.payback) m.payback = addPayback(m.payback, e.payback);
        m.pbSlices = (m.pbSlices || []).concat(pbEntry);
      }
      if (e.payKey) m.payKeys = (m.payKeys || []).concat(e.payKey);
    } else merged.push(Object.assign({}, e, e.payment ? { id: e.parent } : {}, { firstDate: ed, sliceDates: dates }, rLo ? { rollSpan: [rLo, rHi] } : {}, pbEntry.length ? { pbSlices: pbEntry } : {}, e.payKey ? { payKeys: [e.payKey] } : {}));
  }
  for (const e of events || []) if (heldAcross(e) && !e.archived && applies(e, path) && e.from <= period.end && e.to >= period.start) merged.push(Object.assign({}, e, { date: e.to }));
  merged.sort((a, b) => order.get(a.parent || a.id) - order.get(b.parent || b.id));
  const keysOf = e => (e.expense ? [] : e.claim && !e.payment ? [claimKey(e)] : e.payKeys || []);
  const { byKey: tripByKey, blockers: tripBlockers } = ownCompetitors(events, path);
  const reserves = merged.map(e => {
    const raw = rawById.get(e.parent || e.id) || e, tk = tripKey(raw), ts = tk ? tripSpan(raw) : null;
    const others = tk ? (tripByKey.get(tk) || []).filter(x => x.id !== raw.id) : [];
    const blocks = tk ? (tripBlockers.get(tk) || []).filter(x => x.id !== raw.id).map(({ from, to }) => ({ from, to })) : [];
    const lastD = day(e.date), sp = e.firstDate && e.firstDate < lastD ? [e.firstDate, lastD] : null;
    return Object.assign({
      id: e.id, label: e.label, date: lastD, total: cents(-(e.early ? e.whole : +e.amount)), spentBefore: 0, match: (e.match || []).concat(keysOf(e)), event: true, note: e.note,
    }, windowOf(e), !e.expense && !e.payment && lastDay(e) ? { until: lastDay(e) } : {}, keysOf(e).length ? { claimKeys: keysOf(e) } : {}, tk ? { ownKey: tk } : {}, ts ? { ownSpan: ts } : {}, sp ? { span: sp } : {}, e.sliceDates && e.sliceDates.length > 1 ? { sliceDates: e.sliceDates } : {}, tk && e.rollSpan ? { rollSpan: e.rollSpan } : {}, e.pbSlices ? { pbSlices: e.pbSlices } : {}, others.length ? { otherSpans: others } : {}, blocks.length ? { otherBlockers: blocks } : {}, e.expense ? { expense: e.expense } : {}, heldAcross(e) ? { envelope: true } : {}, e.payback ? { payback: e.payback } : {}, e.reimbursed ? { reimbursed: e.reimbursed } : {},
      e.purchases ? { purchases: e.purchases.filter(p => p.date >= period.start && p.date <= period.end) } : {}, notesOf(e.id), e.part ? { part: e.part, spentBefore: 0 } : {}, paidBefore(e) ? { paidBefore: paidBefore(e), spentBefore: paidBefore(e) } : {});
  });
  const incoming = inside.filter(e => !owes(e)).map(e => Object.assign({
    id: e.id, label: e.label, date: day(e.date), amount: +e.amount, received: false, event: true,
  }, e.expense ? { expense: e.expense } : {}, e.agency ? { agency: e.agency } : {}, notesOf(e.id)));
  return { reserves, incoming };
}

const api = { day, claimKey, isTrip, tripKey, tripSpan, ownCompetitors, placePayments, claimedPayments, claimFrom, priceOf, paidSoFar, owedBack, paybackAhead, leftToPay, windowOf, goesOut, typeAmount, applies, slices, between, forDecision, fromDecision, forPeriod };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Events = api;
})(typeof window !== 'undefined' ? window : globalThis);
