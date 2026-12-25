(function (root) {
'use strict';

const version = at => { const m = /^([a-z0-9]+)\.(\d+)$/.exec(at || ''); return m ? { id: m[1], n: +m[2] } : null; };
const copy = o => JSON.parse(JSON.stringify(o));
const monthOf = r => String(r.date || r.month).slice(0, 7);

function mergeRows(rows, part) {
  if (part.from === null) return part.rows;
  return rows.filter(r => monthOf(r) < part.from).concat(part.rows, rows.filter(r => monthOf(r) > part.to));
}
function merge(held, part) {
  const docs = {}, series = Object.assign({}, held.series);
  for (const k of part.keys || Object.keys(held.docs)) {
    const doc = Object.hasOwn(part.docs, k) ? part.docs[k] : held.docs[k];
    if (doc === undefined) return null;
    docs[k] = doc;
  }
  for (const [k, p] of Object.entries(part.rows)) series[k] = mergeRows(held.series[k], p);
  let expenses = held.expenses;
  if (part.expenses) {
    const byId = new Map(held.expenses.concat(part.expenses.changed).map(x => [x.id, x]));
    if (part.expenses.order.some(id => !byId.has(id))) return null;
    expenses = part.expenses.order.map(id => byId.get(id));
  }
  return { at: part.at, build: part.build, docs, series, taxYears: part.taxYears || held.taxYears, expenses };
}

class Held {
  constructor() { this.payload = null; this.heard = null; this.unsure = false; this.undrawn = false; }
  has() { return version(this.payload && this.payload.at); }
  hear(at, build) {
    if (!this.payload) return;
    const v = version(at), has = this.has();
    if (!v || !has || v.id !== has.id || (build !== undefined && (build || null) !== this.payload.build)) this.unsure = true;
    else if (v.n > has.n && !(this.heard && this.heard.n >= v.n)) this.heard = v;
  }
  doubt() { if (this.payload) this.unsure = true; }
  due() { const v = this.heard, has = this.has(); return this.undrawn || this.unsure || !!(v && (!has || v.id !== has.id || v.n > has.n)); }
  ask() {
    const heard = this.heard, P = this.payload;
    this.heard = null; this.unsure = false;
    const query = P && P.at ? `?${new URLSearchParams(Object.assign({ since: P.at }, P.build ? { build: P.build } : {}))}` : '';
    return { query, failed: () => { this.unsure = true; this.heard = this.heard || heard; } };
  }
  take(got) {
    if (got.since === undefined) { this.payload = Object.assign({ at: null, build: null }, got); this.undrawn = true; return true; }
    if (!this.payload || got.since !== this.payload.at) return false;
    if (got.at === got.since) return true;
    const next = merge(this.payload, got);
    if (!next) return false;
    this.payload = next; this.undrawn = true;
    return true;
  }
  fresh() {
    const { docs, series, expenses, ...rest } = this.payload;
    return Object.assign(rest, { docs: copy(docs), expenses: copy(expenses), series: Object.fromEntries(Object.entries(series).map(([k, rows]) => [k, Array.isArray(rows) ? rows.slice() : rows])) });
  }
  drew() { this.undrawn = false; }
}

const API = { Held, merge };
if (typeof module !== 'undefined' && module.exports) module.exports = API; else root.HubSync = API;
})(typeof window !== 'undefined' ? window : globalThis);
