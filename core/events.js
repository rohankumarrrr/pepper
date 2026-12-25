(function (root) {
'use strict';

const day = d => (String(d).length === 7 ? d + '-01' : String(d).slice(0, 10));
const claimKey = (e, k) => { const key = 'events/' + String(e.label).replace(/\s*[,\r\n]+\s*/g, ' ').trim(); return k == null ? key : `${key} #${k + 1}`; };
const monthEnd = d => (/^\d{4}-\d{2}$/.test(d || '') ? new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7), 0)).toISOString().slice(0, 10) : null);
function windowOf(e) {
  const first = day(e.date), last = monthEnd(e.date) || first, reaches = !e.expense && !!e.date;
  return Object.assign({}, e.from ? { from: reaches && e.from > last ? first : e.from } : {}, e.to ? { to: reaches && e.to < first ? last : e.to } : {});
}
function lastDay(e) {
  const { to } = windowOf(e);
  return /^\d{4}-\d{2}-\d{2}$/.test(to || '') ? to : monthEnd(e.date);
}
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

function slices(events, today) {
  const out = [];
  for (const e of events || []) {
    if (e.archived) continue;
    if (Array.isArray(e.payments) && e.payments.length) {
      e.payments.forEach((p, k) => out.push(Object.assign({}, e, { id: `${e.id}#${k + 1}`, parent: e.id, payment: true, paid: !!p.paid,
        date: !p.paid && today && day(p.date) < today ? today : p.date, amount: +p.amount, payments: undefined, months: 1 },
        p.payback ? { payback: p.payback } : {}, p.claim && !e.expense ? { payKey: claimKey(e, k) } : {})));
      continue;
    }
    const n = Math.max(1, +e.months || 1);
    if (n === 1) { out.push(e); continue; }
    const d0 = day(e.date), y = +d0.slice(0, 4), m = +d0.slice(5, 7) - 1;
    for (let k = 0; k < n; k++) {
      const t = new Date(Date.UTC(y, m + k, 1)).toISOString().slice(0, 7);
      out.push(Object.assign({}, e, { id: `${e.id}#${k + 1}`, parent: e.id, date: k ? t : e.date, amount: +e.amount / n, months: 1, label: `${e.label} (${k + 1} of ${n})` }));
    }
  }
  return out;
}
function between(events, from, to, path, today) {
  return slices(events, today).filter(e => applies(e, path) && day(e.date) >= from && day(e.date) <= to);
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
        a = opts.length === optionKeys.length ? 'both' : opts.length === 1 ? opts[0] : opts;
      } else a = 'both';
    }
    out.push(Object.assign({}, e, { applies: a }));
  }
  return out;
}
function fromDecision(all, edited, decisionId, optionKeys) {
  const byId = new Map((all || []).map(e => [e.id, e])), shown = new Set(edited.map(e => e.id).filter(Boolean));
  const others = e => e && e.applies && e.applies !== 'all' && typeof e.applies === 'object' && !e.applies[decisionId];
  const keep = (all || []).filter(e => (e.archived || others(e)) && !shown.has(e.id));
  const back = edited.map(e => {
    const every = e.applies === 'both' || e.applies === 'all' || e.applies == null, orig = e.id && byId.get(e.id);
    const a = every && others(orig) ? orig.applies : every ? 'all' : { [decisionId]: [].concat(e.applies) };
    const out = Object.assign({}, e, { applies: a });
    if (!out.id) out.id = 'e' + Math.random().toString(36).slice(2, 8);
    return out;
  });
  return keep.concat(back);
}

function addPayback(a, b) {
  if (!a) return b;
  const by = [a.by, b.by].filter(Boolean).sort().pop();
  return Object.assign({}, a, { amount: Math.round(((+a.amount || 0) + (+b.amount || 0)) * 100) / 100 }, by ? { by } : {});
}
const heldAcross = e => !!(e.envelope && e.expense && e.from && e.to);
function forPeriod(period, events, path, today) {
  const carried = Object.fromEntries((events || []).filter(e => e.carried).map(e => [e.id, e.carried[period.id]])), notesOf = id => Object.assign({}, carried[id], (period.eventNotes || {})[id]), order = new Map((events || []).map((e, k) => [e.id, k]));
  const inside = between((events || []).filter(e => !heldAcross(e)), period.start, period.end, path, today);
  const merged = [];
  for (const e of inside.filter(goesOut)) {
    const m = e.payment && merged.find(x => x.payment && x.parent === e.parent);
    if (m) {
      m.amount = +m.amount + +e.amount; if (day(e.date) > day(m.date)) m.date = e.date;
      if (e.payback && e.payback !== m.payback) m.payback = addPayback(m.payback, e.payback);
      if (e.payKey) m.payKeys = (m.payKeys || []).concat(e.payKey);
    } else merged.push(Object.assign({}, e, e.payment ? { id: e.parent } : {}, e.payKey ? { payKeys: [e.payKey] } : {}));
  }
  for (const e of events || []) if (heldAcross(e) && !e.archived && applies(e, path) && e.from <= period.end && e.to >= period.start) merged.push(Object.assign({}, e, { date: e.to }));
  merged.sort((a, b) => order.get(a.parent || a.id) - order.get(b.parent || b.id));
  const keysOf = e => (e.expense ? [] : e.claim && !e.payment ? [claimKey(e)] : e.payKeys || []);
  const reserves = merged.map(e => Object.assign({
    id: e.id, label: e.label, date: day(e.date), total: Math.round(-(+e.amount) * 100) / 100, spentBefore: 0, match: (e.match || []).concat(keysOf(e)), event: true, note: e.note,
  }, windowOf(e), !e.expense && !e.payment && lastDay(e) ? { until: lastDay(e) } : {}, keysOf(e).length ? { claimKeys: keysOf(e) } : {}, e.expense ? { expense: e.expense } : {}, heldAcross(e) ? { envelope: true } : {}, e.payback ? { payback: e.payback } : {}, e.reimbursed ? { reimbursed: e.reimbursed } : {},
    e.purchases ? { purchases: e.purchases.filter(p => p.date >= period.start && p.date <= period.end) } : {}, notesOf(e.id)));
  const incoming = inside.filter(e => !goesOut(e)).map(e => Object.assign({
    id: e.id, label: e.label, date: day(e.date), amount: +e.amount, received: false, event: true,
  }, e.expense ? { expense: e.expense } : {}, e.agency ? { agency: e.agency } : {}, notesOf(e.id)));
  return { reserves, incoming };
}

const api = { day, claimKey, windowOf, goesOut, typeAmount, applies, slices, between, forDecision, fromDecision, forPeriod };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Events = api;
})(typeof window !== 'undefined' ? window : globalThis);
