'use strict';
const API = require('./handlers.js');
const { spec } = require('./keys.js');
const { stampOtherThan } = require('./clock.js');
const X = require('../core/expenses.js');
const EV = require('../core/events.js');
const DE = require('../core/decision.js');
const SIM = require('../core/simulation.js');
const CF = require('../core/cashflow.js');
const RW = require('../core/rewards.js');
const BU = require('../core/budget.js');
const ST = require('../core/state.js');

const bad = m => Object.assign(new Error(m), { tool: true });
const clone = o => (o == null ? o : JSON.parse(JSON.stringify(o)));
const r2 = v => Math.round(v * 100) / 100;
const money = v => `${v < 0 ? '−' : ''}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: Math.abs(v) % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
const show = v => (v == null ? 'nothing' : typeof v === 'number' ? String(v) : Array.isArray(v) ? `[${v.map(x => (typeof x === 'number' ? r2(x) : JSON.stringify(x))).join(', ')}]` : JSON.stringify(v));

const { validDay, validMonth } = require('./shapes.js');
function str(v, name, max, need) {
  if (v == null || v === '') { if (need) throw bad(`${name} is required.`); return null; }
  if (typeof v !== 'string') throw bad(`${name} must be text.`);
  const t = v.replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim();
  if (!t && need) throw bad(`${name} is required.`);
  if (t.length > max) throw bad(`${name} is longer than ${max} characters.`);
  return t || null;
}
function num(v, name, min, max, need) {
  if (v == null || v === '') { if (need) throw bad(`${name} is required.`); return null; }
  const n = typeof v === 'number' ? v : NaN;
  if (!isFinite(n)) throw bad(`${name} must be a number.`);
  if (n < min || n > max) throw bad(`${name} must be between ${min} and ${max}.`);
  return r2(n);
}
function date(v, name, need, month) {
  if (v == null || v === '') { if (need) throw bad(`${name} is required.`); return null; }
  if (typeof v === 'string' && (validDay(v) || (month && validMonth(v)))) return v;
  throw bad(`${name} must be YYYY-MM-DD${month ? ' or YYYY-MM' : ''}.`);
}
function paybackOf(v) {
  if (v === null) return null;
  if (typeof v !== 'object' || Array.isArray(v)) throw bad('payback must be { from, amount, by } or null.');
  const from = str(v.from, 'payback.from', 40), amount = num(v.amount, 'payback.amount', 0.01, 1000000, true), by = date(v.by, 'payback.by');
  return Object.assign(from ? { from } : {}, { amount }, by ? { by } : {});
}
function happensOf(v) {
  if (v === null) return null;
  if (typeof v === 'string') return date(v, 'happens', true);
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const from = date(v.from, 'happens.from', true), to = date(v.to, 'happens.to');
    if (to && to < from) throw bad('happens.to is before happens.from.');
    return to && to !== from ? { from, to } : from;
  }
  throw bad('happens must be YYYY-MM-DD, { from, to } or null.');
}
const happensText = h => (typeof h === 'string' ? h : `${h.from} to ${h.to}`);
const HAPPENS = { type: ['string', 'object'], properties: { from: { type: 'string' }, to: { type: 'string' } },
  description: 'The day it takes place, when that isn\'t when the money moves (a concert paid for months ahead): YYYY-MM-DD, or { from, to } for several days. It only puts it on the owner\'s calendar (Pepper\'s calendar feed); the plan doesn\'t change.' };
function oneOf(v, name, list, dflt) {
  if (v == null || v === '') return dflt;
  if (!list.includes(v)) throw bad(`${name} must be one of: ${list.join(', ')}.`);
  return v;
}
function link(v) {
  const u = str(v, 'url', 500);
  if (!u) return null;
  let x; try { x = new URL(u); } catch (e) { throw bad('url must be a full https:// address.'); }
  if (!/^https?:$/.test(x.protocol)) throw bad('url must be an http(s) address.');
  return x.toString();
}
const slugOf = (t, taken) => { const base = SIM.slug(t) || 'item'; let id = base, n = 2; while (taken.has(id)) id = `${base}-${n++}`; return id; };
const ID = /^[a-z0-9][a-z0-9-]{0,80}$/;
const idArg = (v, name) => { const t = str(v, name, 81, true); if (!ID.test(t)) throw bad(`${name} must be an id like the ones Pepper lists.`); return t; };

const parts = p => String(p).split('.');
const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
function getIn(o, p) { for (const k of parts(p)) { if (o == null || typeof o !== 'object' || !Object.prototype.hasOwnProperty.call(o, k)) return undefined; o = o[k]; } return o; }
function setIn(o, p, v) { const ks = parts(p); for (let i = 0; i < ks.length - 1; i++) { if (BAD_KEYS.has(ks[i])) throw bad(`${p} isn't a valid path.`); if (o[ks[i]] == null || typeof o[ks[i]] !== 'object') o[ks[i]] = /^\d+$/.test(ks[i + 1]) ? [] : {}; o = o[ks[i]]; } if (BAD_KEYS.has(ks[ks.length - 1])) throw bad(`${p} isn't a valid path.`); o[ks[ks.length - 1]] = v; }
function setPlanPath(docPlan, merged, p, v) {
  const ks = parts(p);
  let d = docPlan, m = merged;
  for (let i = 0; i < ks.length - 1; i++) {
    const k = ks[i], mNext = m && typeof m === 'object' ? m[k] : undefined;
    if (Array.isArray(mNext)) {
      if (!Array.isArray(d[k])) d[k] = clone(mNext);
    } else if (d[k] == null || typeof d[k] !== 'object' || Array.isArray(d[k])) {
      d[k] = /^\d+$/.test(ks[i + 1]) ? [] : {};
    }
    d = d[k]; m = mNext;
  }
  d[ks[ks.length - 1]] = v;
}
function lockFor(locked, p) {
  for (const [lp, why] of Object.entries(locked || {})) if (p === lp || p.startsWith(`${lp}.`) || lp.startsWith(`${p}.`)) return { path: lp, why };
  return null;
}
const isNumList = v => Array.isArray(v) && v.length > 0 && v.length <= 60 && v.every(x => typeof x === 'number' && isFinite(x));
const valKind = v => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);
function optionalPathKind(plan, p) {
  let m;
  if ((m = p.match(/^options\.([a-z][a-zA-Z0-9]*)\.equity\.(refreshVestPcts|vestPcts)$/))) {
    const O = (plan.options || {})[m[1]];
    return O && O.equity && O.equity.kind === 'rsu' ? 'array' : null;
  }
  if ((m = p.match(/^options\.([a-z][a-zA-Z0-9]*)\.equity\.(refreshVestEveryMonths|vestEveryMonths)$/))) {
    const O = (plan.options || {})[m[1]];
    return O && O.equity && O.equity.kind === 'rsu' ? 'number' : null;
  }
  if ((m = p.match(/^options\.([a-z][a-zA-Z0-9]*)\.pay\.levels\.(\d+)\.(base|grant|refresh|raise|after|date|name|enabled)$/))) {
    const O = (plan.options || {})[m[1]], lv = O && O.pay && Array.isArray(O.pay.levels) ? O.pay.levels : null;
    if (!lv || !Object.prototype.hasOwnProperty.call(lv, m[2])) return null;
    if (m[3] === 'enabled') return 'boolean';
    return m[3] === 'date' || m[3] === 'name' ? 'string' : 'number';
  }
  if ((m = p.match(/^options\.([a-z][a-zA-Z0-9]*)\.perks\.(\d+)\.(date|note|withheldPct|clawback\.months|clawback\.prorated)$/))) {
    const pk = (((plan.options || {})[m[1]] || {}).perks || [])[m[2]];
    if (!pk || pk.kind !== 'oneTime') return null;
    return { date: 'string', note: 'string', 'clawback.prorated': 'boolean' }[m[3]] || 'number';
  }
  if (p === 'global.horizonMax' || p === 'global.fire.multiple') return 'number';
  if (p === 'global.inflateCosts') return 'boolean';
  if (p === 'global.taxTiming') return 'string';
  return null;
}
function cleanNullOptionals(plan) {
  for (const O of Object.values((plan && plan.options) || {})) {
    if (!O || !O.equity || O.equity.kind !== 'rsu') continue;
    if (O.equity.refreshVestPcts === null) { delete O.equity.refreshVestPcts; delete O.equity.refreshVestEveryMonths; }
    if (O.equity.refreshVestEveryMonths === null) delete O.equity.refreshVestEveryMonths;
  }
}
function mergeDeep(base, saved) {
  if (Array.isArray(saved)) return clone(saved);
  if (saved && typeof saved === 'object' && base && typeof base === 'object' && !Array.isArray(base)) {
    const out = clone(base);
    for (const k of Object.keys(saved)) out[k] = k in base ? mergeDeep(base[k], saved[k]) : clone(saved[k]);
    return out;
  }
  return saved === undefined ? base : saved;
}

async function read(store, key) {
  const s = spec(key);
  if (!s) throw bad(`Pepper has no ${key}.`);
  const d = await store.getDoc(key);
  if (!d) return null;
  return s.kind === 'text' ? d.text : JSON.parse(d.text);
}
async function edit(store, key, fn) {
  const s = spec(key);
  for (let i = 0; i < 3; i++) {
    const cur = await store.getDoc(key);
    const doc = await fn(cur ? (s.kind === 'text' ? cur.text : JSON.parse(cur.text)) : null);
    let body = doc;
    if (s.kind !== 'text') { if (s.guard) doc.savedAt = new Date().toISOString(); body = JSON.stringify(doc); }
    const r = await API.data(store, { method: 'PUT', key, body, ifMatch: s.guard && cur ? cur.savedAt : null });
    if (r.status === 409) continue;
    if (r.status !== 200) throw bad(`Pepper wouldn't save ${key}: ${r.text || JSON.stringify(r.json)}`);
    return r.changed;
  }
  throw bad(`${key} kept changing while Pepper saved it; try again.`);
}
const docOp = (keyOf, change) => async (store, a, ctx) => {
  const key = typeof keyOf === 'function' ? await keyOf(store, a, ctx) : keyOf;
  const probe = change(clone(await read(store, key)), a, ctx);
  return { title: probe.title, detail: probe.detail || [], apply: () => edit(store, key, d => change(d, a, ctx).doc) };
};

const simKind = async (store, a) => {
  const id = idArg(a.id, 'id'), d = ((await read(store, 'decisions')) || []).find(x => x.id === id);
  return d && (d.base || d.status === 'decided' || d.status === 'plan') ? 'proposal' : 'direct';
};
async function openSim(store, id) {
  const entry = ((await read(store, 'decisions')) || []).find(x => x.id === id);
  if (!entry) throw bad(`No simulation ${id}; the simulation tool lists them.`);
  if (entry.archived) throw bad(`${entry.title} is archived: it's kept as it was.`);
  const def = await read(store, `decision/${id}`);
  if (!def || !def.plan) throw bad(`${entry.title} has its own dashboard; change it there.`);
  return { entry, def };
}
const WORDS = { summary: ['Summary', 500], crumb: ['Line under the title', 200], unconfirmed: ['“Not confirmed” note', 1000] };
function listOf(v, name) {
  if (v == null) return [];
  if (!Array.isArray(v) || v.length > 30 || v.some(x => !x || typeof x !== 'object')) throw bad(`${name} must be a list of up to 30 objects.`);
  return v;
}
function reword(def, a) {
  const detail = [];
  const say = (o, k, what, v) => {
    if ((o[k] || null) === v) throw bad(`${what} already reads that way; leave it out.`);
    detail.push(`${what}: ${show(o[k] || null)} → ${show(v)}`);
    if (v === null) delete o[k]; else o[k] = v;
  };
  if (def.type === 'cashflow' && ['crumb', 'unconfirmed', 'controls', 'sources'].some(k => a[k] && a[k].length !== 0)) throw bad(`${def.title} is a cash-flow simulation: its page shows only its summary.`);
  for (const [k, [what, max]] of Object.entries(WORDS)) if (a[k] != null) say(def, k, what, str(a[k], k, max));
  for (const c of listOf(a.controls, 'controls')) {
    const levers = def.levers || [], L = levers.find(l => l.path === c.path);
    if (!L) throw bad(`No control at ${c.path}; ${def.title} has ${levers.map(l => l.path).join(', ') || 'none'}.`);
    const lock = lockFor(def.locked, L.path), what = `“${L.label}”`;
    if (lock) throw bad(`${what} is locked: ${lock.why}.`);
    if (c.label != null) say(L, 'label', `${what} label`, str(c.label, 'label', 80, true));
    if (c.hint != null) say(L, 'hint', `${what} hint`, str(c.hint, 'hint', 500));
  }
  for (const s of listOf(a.sources, 'sources')) {
    const list = (def.sources = def.sources || []), label = str(s.label, 'label', 200, !s.was), old = s.was ? list.find(x => x.label === s.was) : null;
    if (s.was && !old) throw bad(`No source called “${s.was}”; get decision/<id> lists them.`);
    if (old && s.remove === true) { list.splice(list.indexOf(old), 1); detail.push(`Source removed: ${old.label} (${old.url})`); continue; }
    if (label && list.some(x => x !== old && x.label === label)) throw bad(`A source called “${label}” is already there; give was to correct it.`);
    const url = link(s.url);
    if (old) { if (label) say(old, 'label', `Source “${s.was}”`, label); if (url) say(old, 'url', `Source “${s.was}” link`, url); continue; }
    if (!url) throw bad('url is required.');
    list.push({ label, url }); detail.push(`Source added: ${label} (${url})`);
  }
  if (!detail.length) throw bad('Nothing to change: give at least one text to correct.');
  return detail;
}

const eventsOf = doc => { if (!doc || !doc.plan) throw bad('Pepper has no events list yet.'); return (doc.plan.events = doc.plan.events || []); };
const eventIn = (doc, id) => { const e = eventsOf(doc).find(x => x.id === id); if (!e) throw bad(`No event ${id}; the plans tool lists them.`); return e; };
const notExpenseEvent = e => { if (e.expense) throw bad(`“${e.label}” comes from the planned expense ${e.expense}; change the expense instead (its event follows it).`); };
const expenseOf = (doc, id) => { if (!doc || !doc.plan) throw bad(`No planned expense ${id}; the plans tool lists them.`); return doc.plan; };
const itemOf = (x, id) => { const it = (x.items || []).find(z => z.id === id); if (!it) throw bad(`No item ${id} in ${x.name}; its items are ${(x.items || []).map(z => `${z.id} (${z.name || 'unnamed'})`).join(', ') || 'none'}.`); return it; };
const live = x => { if (x.archived) throw bad(`${x.name} is archived; restore it first.`); return x; };
const stamp = ctx => ({ by: ctx.app || 'an agent', on: ctx.today });
async function rewardsNow(store, today) {
  const [doc, rows, accts] = await Promise.all([read(store, 'profile/rewards'), read(store, 'imports/rewards'), read(store, 'profile/accounts')]);
  return RW.estimate({ doc: doc || {}, rows, accounts: (accts || {}).accounts || [], expenses: await API.expenseList(store), today });
}
const count = n => Math.round(n).toLocaleString('en-US');
const expenseKey = (s, a) => `expenses/${idArg(a.expense, 'expense')}`;
const label = x => (x && x.name) || 'the expense';
const BILL_FREQUENCIES = Object.keys(BU.BILL_EVERY).filter(k => !k.includes('-') && k !== 'yearly');
function findBill(bills, want) {
  const hits = bills.filter(b => b.id === want || String(b.name || '').toLowerCase() === want.toLowerCase());
  const b = hits.find(x => x.id === want) || (hits.length === 1 ? hits[0] : null);
  if (!b || !b.id) throw bad(hits.length > 1 ? `More than one bill is called ${want}; give its id.` : `No bill ${want}; the bills are ${bills.map(x => `${x.name} (${x.id})`).join(', ') || 'none'}.`);
  return b;
}

const EVENT_ARGS = {
  label: { type: 'string', description: 'What it is, e.g. "Sam pays back dinner"' },
  date: { type: 'string', description: 'YYYY-MM-DD, or YYYY-MM for sometime that month' },
  amount: { type: 'number', description: 'Dollars, always positive; direction says which way' },
  direction: { type: 'string', enum: ['out', 'in'], description: 'out: money you spend (default); in: money you expect' },
  months: { type: 'integer', minimum: 1, maximum: 24, description: 'Spread evenly over this many months' },
  note: { type: 'string' },
  eventCategory: { type: 'string', description: 'The event category its spending lands in (e.g. Travel), so the budget counts it against this event' },
};

const OPS = [
  {
    name: 'add_event', kind: 'direct', title: 'Add a one-time item or expected money',
    description: 'Adds to the shared events list that the budget, forecast and every simulation read: a one-time expense (a trip, a purchase) or money you expect (a payback, a reimbursement, a refund). Applied now; undo reverses it.',
    inputSchema: { type: 'object', properties: Object.assign({}, EVENT_ARGS, { happens: HAPPENS }), required: ['label', 'date', 'amount'] },
    prepare: docOp('plans/events', (doc, a, ctx) => {
      const list = eventsOf(doc), l = str(a.label, 'label', 80, true), d = date(a.date, 'date', true, true), amt = num(a.amount, 'amount', 0.01, 100000, true);
      const dir = oneOf(a.direction, 'direction', ['out', 'in'], 'out'), months = a.months == null ? null : num(a.months, 'months', 1, 24), note = str(a.note, 'note', 500), cat = str(a.eventCategory, 'eventCategory', 60);
      const happens = a.happens == null ? null : happensOf(a.happens);
      const e = Object.assign({ id: slugOf(l, new Set(list.map(x => x.id))), label: l, date: d, amount: dir === 'out' ? -amt : amt, kind: dir, applies: 'all' },
        months > 1 ? { months: Math.round(months) } : {}, note ? { note } : {}, cat ? { match: [`events/${cat}`] } : {}, happens ? { happens } : {}, { added: stamp(ctx) });
      list.push(e);
      return { doc, title: `Add “${l}”: ${money(amt)} ${dir === 'out' ? 'out' : 'in'} on ${d}`, detail: [`${dir === 'out' ? 'Spending' : 'Money in'} of ${money(amt)}${months > 1 ? ` over ${Math.round(months)} months` : ''}, on every path`].concat(happens ? [`Happens ${happensText(happens)}`] : [], note ? [`Note: ${note}`] : []) };
    }),
  },
  {
    name: 'add_reminder', kind: 'direct', title: 'Add a reminder',
    description: 'Adds a dated reminder that carries no money: a label and a note. It shows in Coming up (the upcoming tool) through its day, and on the owner\'s calendar (Pepper\'s calendar feed) on that day. The budget, forecast and simulations never count it. Applied now; undo removes it.',
    inputSchema: { type: 'object', properties: { label: { type: 'string', description: 'What to do, e.g. "Renew your passport"' }, date: { type: 'string', description: 'YYYY-MM-DD' }, note: { type: 'string', description: 'The detail to read that day' } }, required: ['label', 'date'] },
    prepare: docOp('plans/events', (doc, a, ctx) => {
      if (!doc || !doc.plan) throw bad('Pepper has no events list yet.');
      const list = (doc.plan.reminders = doc.plan.reminders || []), l = str(a.label, 'label', 80, true), d = date(a.date, 'date', true), note = str(a.note, 'note', 1000);
      list.push(Object.assign({ id: slugOf(l, new Set(list.map(x => x.id))), date: d, label: l }, note ? { note } : {}, { added: stamp(ctx) }));
      return { doc, title: `Remind you on ${d}: “${l}”`, detail: note ? [`Note: ${note}`] : [] };
    }),
  },
  {
    name: 'remove_reminder', kind: 'direct', title: 'Remove a reminder',
    description: 'Removes a reminder (the plans tool lists them with their ids), for one added by mistake or no longer needed. It carries no money, so nothing in the plan changes. Applied now; undo puts it back.',
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'The reminder\'s id (the plans tool lists them)' } }, required: ['id'] },
    prepare: docOp('plans/events', (doc, a) => {
      const id = idArg(a.id, 'id'), list = (doc && doc.plan && doc.plan.reminders) || [], r = list.find(x => x.id === id);
      if (!r) throw bad(`No reminder ${id}; the plans tool lists them.`);
      doc.plan.reminders = list.filter(x => x !== r);
      return { doc, title: `Remove the reminder “${r.label}” on ${r.date}` };
    }),
  },
  {
    name: 'edit_event', kind: 'proposal', title: 'Change an event',
    description: 'Changes an event in the shared list (its label, date, amount, months or note). Waits for the owner to apply it on Pepper\'s Activity page. An amount of 0 keeps the event on the list and counts nothing for it. An event with its own list of payments counts those, whatever its amount. On a tax refund or payment, an amount set here stays when the estimate moves, until the estimate turns from a refund into money owed, the other way round, or to $0. Events made by a planned expense change through the expense instead. The day it takes place (for the calendar) is set_happens, which changes nothing in the plan and applies at once.',
    inputSchema: { type: 'object', properties: Object.assign({ id: { type: 'string', description: 'The event id (the plans tool lists them)' } }, EVENT_ARGS), required: ['id'] },
    prepare: docOp('plans/events', (doc, a) => {
      const e = eventIn(doc, a.id), before = clone(e), detail = [];
      notExpenseEvent(e);
      const set = (k, v, txt) => { if (v == null || JSON.stringify(e[k]) === JSON.stringify(v)) return; detail.push(`${txt}: ${show(before[k])} → ${show(v)}`); e[k] = v; };
      set('label', str(a.label, 'label', 80), 'Label');
      set('date', date(a.date, 'date', false, true), 'Date');
      if (a.amount != null || a.direction != null) {
        const amt = a.amount != null ? num(a.amount, 'amount', 0, 100000, true) : Math.abs(+e.amount || 0);
        EV.typeAmount(e, amt, oneOf(a.direction, 'direction', ['out', 'in'], EV.goesOut(e) ? 'out' : 'in'));
        if (e.amount !== before.amount) detail.push(`Amount (negative is money out): ${show(before.amount)} → ${show(e.amount)}`);
      }
      if (a.months != null) set('months', Math.round(num(a.months, 'months', 1, 24)), 'Months');
      set('note', str(a.note, 'note', 500), 'Note');
      if (a.eventCategory != null) set('match', [`events/${str(a.eventCategory, 'eventCategory', 60, true)}`], 'Counts spending in');
      if (!detail.length) throw bad('Nothing to change: give at least one field that differs.');
      return { doc, title: `Change “${before.label}”`, detail };
    }),
  },
  {
    name: 'delete_event', kind: 'proposal', title: 'Remove an event',
    description: 'Removes an event from the shared list, so the budget, forecast and simulations stop counting it. Waits for the owner to apply it on Pepper\'s Activity page.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, why: { type: 'string', description: 'Shown to the owner with the proposal' } }, required: ['id'] },
    prepare: docOp('plans/events', (doc, a) => {
      const e = eventIn(doc, a.id); notExpenseEvent(e);
      doc.plan.events = doc.plan.events.filter(x => x !== e);
      return { doc, title: `Remove “${e.label}” (${money(Math.abs(+e.amount || 0))} ${+e.amount < 0 ? 'out' : 'in'}, ${e.date})`, detail: [str(a.why, 'why', 300)].filter(Boolean) };
    }),
  },
  {
    name: 'create_expense', kind: 'direct', title: 'Plan a big expense',
    description: 'Makes a planned expense: a trip (flights, lodging, food and getting around to fill in), a project (things to buy and compare) or an envelope (an amount you\'ve chosen to spend). Its total feeds one event, so the plan counts it. Applied now; undo reverses it.',
    inputSchema: { type: 'object', properties: {
      name: { type: 'string' }, kind: { type: 'string', enum: ['trip', 'project', 'envelope'] }, start: { type: 'string', description: 'YYYY-MM-DD' }, end: { type: 'string', description: 'YYYY-MM-DD (a trip\'s last day; default: start)' },
      cap: { type: 'number', description: 'An envelope\'s amount, or a project\'s or trip\'s ceiling' }, notes: { type: 'string' } }, required: ['name', 'kind', 'start'] },
    async prepare(store, a, ctx) {
      const name = str(a.name, 'name', 80, true), kind = oneOf(a.kind, 'kind', Object.keys(X.KINDS)), start = date(a.start, 'start', true), end = date(a.end, 'end') || start;
      if (!kind) throw bad('kind is required: trip, project or envelope.');
      if (end < start) throw bad('end is before start.');
      const cap = a.cap == null ? null : num(a.cap, 'cap', 0, 1000000), notes = str(a.notes, 'notes', 2000);
      const id = slugOf(name, new Set(Object.keys(await store.getDocs(null, 'expenses/')).map(k => k.slice(9))));
      const A = (await read(store, 'profile/assumptions')) || {};
      const plan = Object.assign(X.blank(kind, name, start, end, { tax: A.salesTax, shipping: A.shippingAllowance }), { cap }, notes ? { notes } : {}, { added: stamp(ctx) });
      return { title: `Plan “${name}” (${X.KINDS[kind].label.toLowerCase()}, ${start}${end !== start ? ` to ${end}` : ''})`, detail: [`expenses/${id}${cap != null ? `, ${money(cap)}` : ''}`],
        apply: () => edit(store, `expenses/${id}`, cur => { if (cur) throw bad(`expenses/${id} appeared meanwhile; try again.`); return { plan }; }) };
    },
  },
  {
    name: 'add_expense_item', kind: 'direct', title: 'Add a part to a planned expense',
    description: 'Adds a part (an item to buy, a trip\'s flights or a night\'s lodging) to a planned expense, with a guess at its cost. Applied now; undo reverses it.',
    inputSchema: { type: 'object', properties: { expense: { type: 'string', description: 'The expense id' }, name: { type: 'string' }, guess: { type: 'number', description: 'What you expect it to cost (per day or week for per)' },
      area: { type: 'string', description: 'A project\'s area (a new one is added)' }, per: { type: 'string', enum: ['day', 'week'], description: 'A trip part that repeats' }, qty: { type: 'integer', minimum: 1, maximum: 100 }, note: { type: 'string' },
      happens: Object.assign({}, HAPPENS, { description: 'The day this part takes place, like a concert paid for months ahead: YYYY-MM-DD, or { from, to }. It puts it on the owner\'s calendar, unless the expense is a trip; the plan doesn\'t change.' }) }, required: ['expense', 'name'] },
    prepare: docOp(expenseKey, (doc, a, ctx) => {
      const x = live(expenseOf(doc, a.expense)), name = str(a.name, 'name', 80, true), guess = a.guess == null ? 0 : num(a.guess, 'guess', 0, 1000000);
      const happens = a.happens == null ? null : happensOf(a.happens);
      const it = Object.assign({ id: X.newId('i'), name, guess, options: [] }, a.per ? { per: oneOf(a.per, 'per', ['day', 'week']) } : {}, a.qty ? { qty: Math.round(num(a.qty, 'qty', 1, 100)) } : {}, a.note ? { note: str(a.note, 'note', 500) } : {}, happens ? { happens } : {}, { added: stamp(ctx) });
      if (x.kind === 'project') { it.area = str(a.area, 'area', 60) || (x.areas || [])[0] || 'Things to buy'; if (!(x.areas || []).includes(it.area)) x.areas = (x.areas || []).concat(it.area); }
      (x.items = x.items || []).push(it);
      return { doc, title: `Add “${name}” to ${label(x)}${guess ? `, about ${money(guess)}${it.per ? ` a ${it.per}` : ''}` : ''}`, detail: [`Item ${it.id}`].concat(happens ? [`Happens ${happensText(happens)}`] : []) };
    }),
  },
  {
    name: 'set_happens', kind: 'direct', title: 'Say when something takes place',
    description: 'Sets the day an event, or a part of a planned expense, takes place, when that isn\'t when the money moves: a concert or a game paid for months ahead. It puts it on the owner\'s calendar (Pepper\'s calendar feed) on that day, unless it\'s part of a trip: nothing from a trip is on the calendar. It changes nothing in the plan. Give event, or expense and item; happens null clears it. Applied now; undo reverses it.',
    inputSchema: { type: 'object', properties: {
      event: { type: 'string', description: 'An event id (the plans tool lists them)' }, expense: { type: 'string', description: 'A planned expense id, with item' }, item: { type: 'string', description: 'The part\'s id' },
      happens: Object.assign({}, HAPPENS, { type: ['string', 'object', 'null'], description: 'YYYY-MM-DD, { from, to } for several days, or null to clear it' }) }, required: ['happens'] },
    prepare: docOp((s, a) => {
      if (a.event && (a.expense || a.item)) throw bad('Give event, or expense and item, not both.');
      if (a.event) return 'plans/events';
      if (!a.expense || !a.item) throw bad('Give event, or expense and item.');
      return expenseKey(s, a);
    }, (doc, a) => {
      if (a.happens === undefined) throw bad('happens is required (null clears it).');
      const h = happensOf(a.happens);
      let thing, what;
      if (a.event) { thing = eventIn(doc, idArg(a.event, 'event')); notExpenseEvent(thing); what = `“${thing.label}”`; }
      else { const x = live(expenseOf(doc, a.expense)); thing = itemOf(x, a.item); what = `${thing.name || 'a part'} in ${label(x)}`; }
      const was = thing.happens || null;
      if (JSON.stringify(was) === JSON.stringify(h)) throw bad(h ? `${what} already happens ${happensText(h)}.` : `${what} has no day set.`);
      if (h) thing.happens = h; else delete thing.happens;
      return { doc, title: h ? `${what} happens ${happensText(h)}` : `Clear the day ${what} happens`, detail: was ? [`It was ${happensText(was)}`] : [] };
    }),
  },
  {
    name: 'add_expense_option', kind: 'direct', title: 'Add an option to compare',
    description: 'Adds an option (a product, a flight, a place to stay) to a part of a planned expense, with its price and store; pick makes it the one you want. Applied now; undo reverses it.',
    inputSchema: { type: 'object', properties: { expense: { type: 'string' }, item: { type: 'string', description: 'The part\'s id' }, title: { type: 'string' }, price: { type: 'number' }, store: { type: 'string' },
      url: { type: 'string' }, qty: { type: 'integer', minimum: 1, maximum: 100 }, note: { type: 'string' }, pick: { type: 'boolean', description: 'Make it the pick (default false)' } }, required: ['expense', 'item', 'title'] },
    prepare: docOp(expenseKey, (doc, a, ctx) => {
      const x = live(expenseOf(doc, a.expense)), it = itemOf(x, a.item), title = str(a.title, 'title', 160, true);
      const price = a.price == null ? null : num(a.price, 'price', 0, 1000000), url = link(a.url), store = str(a.store, 'store', 60), note = str(a.note, 'note', 500);
      const where = X.addCapture(x, { title, price, store, url, source: 'agent' }, { item: it.id, pick: !!a.pick }, ctx.today);
      const o = it.options.find(z => z.id === where.option);
      Object.assign(o, a.qty ? { qty: Math.round(num(a.qty, 'qty', 1, 100)) } : {}, note ? { note } : {}, { added: stamp(ctx) });
      return { doc, title: `Add “${o.title}”${price != null ? ` at ${money(price)}` : ''} to ${it.name || 'a part'} in ${label(x)}${a.pick && !it.paid ? ', picked' : ''}`, detail: [store ? `From ${store}` : null, url].filter(Boolean) };
    }),
  },
  {
    name: 'pick_expense_option', kind: 'direct', title: 'Pick an option',
    description: 'Makes one option the pick for a part of a planned expense, so the plan counts its price. Applied now; undo reverses it.',
    inputSchema: { type: 'object', properties: { expense: { type: 'string' }, item: { type: 'string' }, option: { type: 'string' } }, required: ['expense', 'item', 'option'] },
    prepare: docOp(expenseKey, (doc, a) => {
      const x = live(expenseOf(doc, a.expense)), it = itemOf(x, a.item), o = (it.options || []).find(z => z.id === a.option);
      if (!o) throw bad(`No option ${a.option} on ${it.name}; its options are ${(it.options || []).map(z => `${z.id} (${z.title})`).join(', ') || 'none'}.`);
      if (it.paid) throw bad(`${it.name} is already bought.`);
      const was = X.pickOf(it);
      it.pick = o.id; delete it.idea;
      return { doc, title: `Pick “${o.title}”${o.price != null ? ` (${money(+o.price)})` : ''} for ${it.name} in ${label(x)}`, detail: was ? [`Instead of “${was.title}”`] : [] };
    }),
  },
  {
    name: 'set_expense_fund', kind: 'direct', title: 'Give a planned expense a reimbursement fund',
    description: 'Gives a project or trip a reimbursement fund: someone pays the owner back for the parts they put to it (fund_expense_item), up to an amount, like an employer\'s moving allowance. The owner still pays for everything first, so the plan\'s payments don\'t change; the expense then shows what it costs them in the end. amount: null removes the fund. Applied now; undo reverses it.',
    inputSchema: { type: 'object', properties: { expense: { type: 'string' }, from: { type: 'string', description: 'Who pays it back, e.g. your employer (left out: kept as it is)' }, amount: { type: ['number', 'null'], description: 'The most it pays back, or null for no fund' } }, required: ['expense', 'amount'] },
    prepare: docOp(expenseKey, (doc, a) => {
      const x = live(expenseOf(doc, a.expense)), was = x.fund || null, whose = f => (f && f.from ? `${f.from}’s` : 'the');
      if (x.kind === 'envelope') throw bad(`${label(x)} is an envelope: its amount is all the owner will spend, so it takes no fund.`);
      if (a.amount === null) {
        if (!was) throw bad(`${label(x)} has no fund.`);
        delete x.fund;
        return { doc, title: `Remove ${whose(was)} ${money(+was.amount || 0)} fund from ${label(x)}`, detail: ['The parts put to it stay marked, and count as yours again'] };
      }
      const amount = num(a.amount, 'amount', 0.01, 1000000, true), from = str(a.from, 'from', 40) || (was && was.from) || null;
      x.fund = Object.assign(from ? { from } : {}, { amount });
      const F = X.summary(x).fund;
      return { doc, title: `${was ? 'Change' : 'Give'} ${label(x)} ${was ? `${whose(was)} fund to` : 'a fund of'} ${money(amount)}${from ? ` from ${from}` : ''}`,
        detail: [F.parts ? `${F.parts} of its parts are put to it (${money(F.put)}): ${money(F.back)} comes back, so it costs you ${money(F.yours)}` : 'No part is put to it yet (fund_expense_item)'] };
    }),
  },
  {
    name: 'fund_expense_item', kind: 'direct', title: 'Put a part to the reimbursement fund, or take it off',
    description: 'Puts a part of a planned expense to its reimbursement fund (set_expense_fund), or takes it off. The fund pays the owner back for the parts put to it, up to its amount; the rest is theirs. Not everything qualifies (an employer\'s moving allowance may leave some things out), so they choose part by part. Applied now; undo reverses it.',
    inputSchema: { type: 'object', properties: { expense: { type: 'string' }, item: { type: 'string', description: 'The part\'s id' }, funded: { type: 'boolean', description: 'true to put it to the fund (default), false to take it off' } }, required: ['expense', 'item'] },
    prepare: docOp(expenseKey, (doc, a) => {
      const x = live(expenseOf(doc, a.expense)), it = itemOf(x, a.item), on = a.funded !== false;
      if (a.funded != null && typeof a.funded !== 'boolean') throw bad('funded must be true or false.');
      if (!x.fund) throw bad(`${label(x)} has no fund; set_expense_fund gives it one.`);
      if (on) it.funded = true; else delete it.funded;
      const F = X.summary(x).fund, who = x.fund.from || 'The fund';
      return { doc, title: on ? `Put ${it.name || 'a part'} in ${label(x)} to ${x.fund.from ? `${x.fund.from}’s` : 'its'} fund` : `Take ${it.name || 'a part'} in ${label(x)} off ${x.fund.from ? `${x.fund.from}’s` : 'its'} fund`,
        detail: [`${who} pays back ${money(F.back)} of its ${money(F.amount)}${F.beyond > 0.005 ? `; ${money(F.beyond)} more is put to it than it has` : F.left > 0.005 ? `; ${money(F.left)} of it is unused` : ''}`, `${label(x)} then costs you ${money(F.yours)}`] };
    }),
  },
  {
    name: 'mark_expense_item', kind: 'proposal', title: 'Mark a part bought, already had, or not bought',
    description: 'Marks a part of a planned expense bought (with what it cost and when), one the owner already has (it counts $0), or undoes either. A shared purchase takes payback: who pays the owner back how much of it and by when; the part then counts the owner\'s share, and the rest is money on its way until it lands in the part\'s category. On a part already bought, amount, date and category default to what\'s saved, so { state: "bought", payback } just adds the payback, and payback: null removes it. A wrong "bought" hides money still to spend, so it waits for the owner to apply it on Pepper\'s Overview.',
    inputSchema: { type: 'object', properties: { expense: { type: 'string' }, item: { type: 'string' }, state: { type: 'string', enum: ['bought', 'have', 'not bought'] },
      amount: { type: 'number', description: 'What it cost, all of it, for bought (required unless it\'s already bought)' }, date: { type: 'string', description: 'When, for bought (YYYY-MM-DD; required unless it\'s already bought)' },
      category: { type: 'string', description: 'Its Pepper category, for bought (e.g. events/Concerts): where a payback lands' },
      payback: { type: ['object', 'null'], description: 'For bought: someone paying the owner back part of it, or null to remove one (left out: kept as it is)',
        properties: { from: { type: 'string', description: 'Who' }, amount: { type: 'number', description: 'Their share, at most what it cost' }, by: { type: 'string', description: 'When they\'ll have paid (YYYY-MM-DD)' } }, required: ['amount'] } },
      required: ['expense', 'item', 'state'] },
    prepare: docOp(expenseKey, (doc, a) => {
      const x = live(expenseOf(doc, a.expense)), it = itemOf(x, a.item), st = oneOf(a.state, 'state', ['bought', 'have', 'not bought']);
      if (!st) throw bad('state is required.');
      if (a.payback !== undefined && st !== 'bought') throw bad('payback goes with state "bought".');
      if (st === 'bought') {
        const was = it.paid || null;
        const amt = num(a.amount, 'amount', 0, 1000000, !was), d = date(a.date, 'date', !was), cat = str(a.category, 'category', 60);
        const paid = { amount: amt != null ? amt : r2(+was.amount || 0), date: d || was.date, key: cat || (was && was.key) || null };
        const pb = a.payback === undefined ? it.payback || null : paybackOf(a.payback);
        if (pb && pb.amount > paid.amount) throw bad(`payback.amount (${money(pb.amount)}) is more than ${it.name} cost (${money(paid.amount)}).`);
        it.paid = X.paidWith(was, paid); delete it.have; delete it.idea;
        if (pb) it.payback = pb; else delete it.payback;
        const detail = pb ? [`${pb.from || 'Someone'} pays back ${money(pb.amount)}${pb.by ? ` by ${pb.by}` : ''}, so it counts ${money(r2(paid.amount - pb.amount))}`] : a.payback === null ? ['No one pays any of it back'] : [];
        return { doc, title: `Mark ${it.name} in ${label(x)} bought: ${money(paid.amount)} on ${paid.date}`, detail };
      }
      if (st === 'have') { X.undoPayment(it); delete it.idea; it.have = true; return { doc, title: `Mark ${it.name} in ${label(x)} as one you already have`, detail: ['It counts $0 and is never bought'] }; }
      if (!it.paid && !it.have) throw bad(`${it.name} isn't marked bought or had.`);
      X.undoPayment(it);
      return { doc, title: `Mark ${it.name} in ${label(x)} not bought`, detail: ['The plan counts it again'] };
    }),
  },
  {
    name: 'remove_expense_part', kind: 'proposal', title: 'Remove a part, option or area',
    description: 'Removes a part of a planned expense, an option from a part, or an empty area from a project. Waits for the owner to apply it on Pepper\'s Activity page.',
    inputSchema: { type: 'object', properties: { expense: { type: 'string' }, item: { type: 'string', description: 'The part (alone: remove it; with option: remove that option)' }, option: { type: 'string' }, area: { type: 'string', description: 'An empty project area' } }, required: ['expense'] },
    prepare: docOp(expenseKey, (doc, a) => {
      const x = live(expenseOf(doc, a.expense));
      if (a.area) {
        if (a.item || a.option) throw bad('Give an area, or an item (and option), not both.');
        if (!(x.areas || []).includes(a.area)) throw bad(`No area “${a.area}” in ${label(x)}.`);
        if ((x.items || []).some(z => z.area === a.area)) throw bad(`Area “${a.area}” still has parts; remove or move them first.`);
        x.areas = x.areas.filter(z => z !== a.area);
        return { doc, title: `Remove the area “${a.area}” from ${label(x)}`, detail: [] };
      }
      const it = itemOf(x, a.item);
      if (a.option) {
        const o = (it.options || []).find(z => z.id === a.option);
        if (!o) throw bad(`No option ${a.option} on ${it.name}.`);
        it.options = it.options.filter(z => z !== o); if (it.pick === o.id) delete it.pick;
        return { doc, title: `Remove the option “${o.title}” from ${it.name} in ${label(x)}`, detail: [] };
      }
      x.items = x.items.filter(z => z !== it);
      return { doc, title: `Remove ${it.name || 'a part'} from ${label(x)}`, detail: it.paid ? [`It was bought: ${money(+it.paid.amount)}`] : [] };
    }),
  },
  {
    name: 'archive_expense', kind: 'proposal', title: 'Archive or restore a planned expense',
    description: 'Archives a planned expense (put away as done: what it set aside and spent stays in the plan, and only what was still ahead of today drops out) or restores one. Waits for the owner to apply it on Pepper\'s Activity page.',
    inputSchema: { type: 'object', properties: { expense: { type: 'string' }, archived: { type: 'boolean', description: 'true to archive (default), false to restore' } }, required: ['expense'] },
    prepare: docOp(expenseKey, (doc, a, ctx) => {
      const x = expenseOf(doc, a.expense), on = a.archived !== false;
      if (!!x.archived === on) throw bad(`${label(x)} is already ${on ? 'archived' : 'not archived'}.`);
      if (on) x.archived = ctx.today; else delete x.archived;
      return { doc, title: `${on ? 'Archive' : 'Restore'} ${label(x)}`, detail: [on ? 'What it set aside and spent stays in the plan; anything still ahead drops out' : 'The plan counts all of it again'] };
    }),
  },
  {
    name: 'create_simulation', kind: 'direct', title: 'Draft a simulation',
    description: 'Drafts a new simulation from a document in the decision format (README "Adding a decision"; get decision-template for a complete example): a job offer or move with its options, or { type: "cashflow", plan: { settings, paths } }. It opens as one you\'re deciding, never as your plan\'s path. Applied now; undo removes it.',
    inputSchema: { type: 'object', properties: { doc: { type: 'object', description: '{ title, kind?, summary?, type?, plan }' } }, required: ['doc'] },
    async prepare(store, a, ctx) {
      const doc = a.doc;
      if (!doc || typeof doc !== 'object' || !doc.plan || typeof doc.plan !== 'object') throw bad('doc must be { title, plan, ... }.');
      if (JSON.stringify(doc).length > 200000) throw bad('That simulation is too large.');
      const d = clone(doc); delete d.base; delete d.savedAt; d.title = str(d.title, 'doc.title', 100, true); if (d.summary != null) d.summary = str(d.summary, 'doc.summary', 500);
      d.added = stamp(ctx);
      const errs = d.type === 'cashflow' ? CF.check(d) : SIM.check(d);
      if (errs.length) throw bad(`The simulation doesn't check out: ${errs.slice(0, 8).join(' ')}`);
      const options = Object.values(d.type === 'cashflow' ? d.plan.paths : d.plan.options).map(o => o.name).filter(Boolean);
      return { title: `Draft the simulation “${d.title}”`, detail: [`${d.type === 'cashflow' ? 'Paths' : 'Options'}: ${options.join(', ')}`],
        async apply() { const r = await API.simulations(store, { method: 'POST', body: JSON.stringify({ doc: d }), today: ctx.today }); if (r.status !== 200) throw bad(`Pepper refused it: ${JSON.stringify(r.json || r.text)}`); return r.changed; } };
    },
  },
  {
    name: 'edit_simulation', title: 'Change a simulation\'s inputs',
    description: 'Changes inputs of a simulation, as its Model inputs do: changes maps dot paths in its plan to new values (number, text, true/false, null, or a list of numbers such as equity.refreshVestPcts), e.g. {"options.acme.pay.levels.0.base": 120000, "global.investReturn": 6}. A oneTime perk can take fields it doesn\'t have yet, as options.<key>.perks.<n>.: date (the day it\'s paid; without one it comes with the first paycheck, untaxed), withheldPct (the percent withheld for tax when it\'s taxed as wages; amount is always what lands), clawback.months, clawback.prorated and note (what\'s assumed about the date). Set saveAsDefaults: true to save the merged plan (existing overrides plus changes) as the simulation\'s defaults and clear saved overrides; a return, inflation or other shared assumption it sets for itself stays saved as an override, since one equal to its default follows Settings. On a simulation you\'re deciding it\'s applied now (undo reverses it). On your plan\'s own simulation it waits for the owner to apply it on Pepper\'s Overview. Locked inputs (a signed offer\'s terms) and archived simulations can\'t change.',
    inputSchema: { type: 'object', properties: {
      id: { type: 'string' },
      changes: { type: 'object', description: 'path → number, text, true/false, null, or list of numbers (optional when saveAsDefaults is true)' },
      saveAsDefaults: { type: 'boolean', description: 'true: save the merged plan (existing overrides plus changes) as the simulation\'s defaults and clear saved overrides' },
    }, required: ['id'] },
    kind: simKind,
    async prepare(store, a, ctx) {
      const id = idArg(a.id, 'id'), { entry, def } = await openSim(store, id);
      if (a.saveAsDefaults != null && typeof a.saveAsDefaults !== 'boolean') throw bad('saveAsDefaults must be true or false.');
      const saveDefaults = !!a.saveAsDefaults;
      if (a.changes !== undefined && (!a.changes || typeof a.changes !== 'object' || Array.isArray(a.changes))) throw bad('changes must be an object mapping paths to values.');
      const ch = a.changes ? Object.entries(a.changes) : [];
      if (!saveDefaults && (!ch.length || ch.length > 30)) throw bad('changes must map 1 to 30 paths to values.');
      if (saveDefaults && ch.length > 30) throw bad('changes must map at most 30 paths to values.');
      const build = (curDef, scenario) => {
        const flow = curDef.type === 'cashflow';
        const doc = scenario && scenario.plan ? clone(scenario) : { plan: {} };
        const merged = mergeDeep(clone(curDef.plan), doc.plan), detail = [];
        for (const [p, v] of ch) {
          if (!/^[A-Za-z0-9_]+(\.[A-Za-z0-9_]+){0,8}$/.test(p)) throw bad(`${p} isn't a path like options.acme.pay.levels.0.base.`);
          if (parts(p).some(k => BAD_KEYS.has(k) || /^0\d+$/.test(k))) throw bad(`${p} isn't a valid path.`);
          const lock = lockFor(curDef.locked, p);
          if (lock) throw bad(`${p} is locked: ${lock.why}.`);
          if (typeof v === 'number' && !isFinite(v)) throw bad(`${p}: not a number.`);
          const okVal = v === null || typeof v === 'boolean' || (typeof v === 'string' && v.length <= 2000) || (typeof v === 'number' && isFinite(v)) || isNumList(v);
          if (!okVal) throw bad(`${p}: only a number, text, true/false, null, or a list of numbers.`);
          const old = getIn(merged, p);
          if (old === undefined) {
            const expected = !flow ? optionalPathKind(merged, p) : null;
            if (!expected) throw bad(`${p} isn't in ${entry.title}'s plan; get decision/${id} to see its inputs.`);
            if (v !== null && valKind(v) !== expected) throw bad(`${p} must be a ${expected === 'array' ? 'list of numbers' : expected}.`);
          } else if (old !== null && typeof old === 'object' && !Array.isArray(old)) {
            throw bad(`${p} is a group of settings; change a field inside it instead.`);
          } else if (Array.isArray(old)) {
            if (!old.length || !old.every(x => typeof x === 'number')) throw bad(`${p} is a list of items; change a field inside one instead.`);
            if (v !== null && !Array.isArray(v)) throw bad(`${p} is a list of numbers, not a ${typeof v}.`);
          } else if (Array.isArray(v)) {
            if (!(old === null && !flow && optionalPathKind(merged, p) === 'array')) throw bad(`${p} is a ${old === null ? 'scalar' : typeof old}, not a list.`);
          } else if (old !== null && v !== null && typeof old !== typeof v) {
            throw bad(`${p} is a ${typeof old}, not a ${typeof v}.`);
          }
          setPlanPath(doc.plan, merged, p, clone(v));
          setIn(merged, p, clone(v));
          detail.push(`${p}: ${show(old)} → ${show(v)}`);
        }
        if (saveDefaults) cleanNullOptionals(merged);
        const terms = flow || !saveDefaults ? merged : SIM.asTerms(curDef.plan, merged).plan;
        if (saveDefaults && !ch.length && JSON.stringify(terms) === JSON.stringify(curDef.plan)) throw bad('Nothing to change: give at least one input change, or have saved overrides to save as defaults.');
        for (const [lp, why] of Object.entries(curDef.locked || {})) {
          if (JSON.stringify(getIn(curDef.plan, lp)) !== JSON.stringify(getIn(merged, lp))) throw bad(`${lp} is locked: ${why}.`);
        }
        const errs = flow ? CF.check({ type: 'cashflow', title: curDef.title, plan: merged }) : DE.validate(DE.normalize(merged));
        if (errs.length) throw bad(`That breaks the simulation: ${errs.slice(0, 6).join(' ')}`);
        if (saveDefaults) {
          const simErrs = flow ? CF.check(Object.assign(clone(curDef), { plan: merged })) : SIM.check(Object.assign(clone(curDef), { plan: merged }));
          if (simErrs.length) throw bad(`That breaks the simulation: ${simErrs.slice(0, 6).join(' ')}`);
          detail.push('Saves these settings and current overrides as the simulation\'s defaults, and clears saved overrides. Shared assumptions it sets for itself stay its own.');
        }
        return { doc, merged, detail };
      };
      const probe = build(def, await read(store, `plan/${id}`));
      const title = saveDefaults
        ? `Update ${entry.title} defaults: ${ch.length ? `${ch.length} input${ch.length === 1 ? '' : 's'}` : 'save current overrides'}`
        : `Change ${entry.title}: ${ch.length === 1 ? ch[0][0].split('.').slice(-2).join(' ') : `${ch.length} inputs`}`;
      const apply = saveDefaults
        ? async () => {
          for (let i = 0; i < 3; i++) {
            const { def: curDef } = await openSim(store, id), saved = await read(store, `plan/${id}`), { merged } = build(curDef, saved);
            const nextDef = Object.assign(clone(curDef), { plan: merged });
            const r = await API.simulations(store, { method: 'PUT', id, body: JSON.stringify({ doc: nextDef, savedAt: curDef.savedAt, planSavedAt: (saved || {}).savedAt || null }), today: ctx && ctx.today });
            if (r.status === 409) continue;
            if (r.status !== 200) throw bad(`Pepper wouldn't save ${id}: ${r.text || JSON.stringify(r.json)}`);
            return r.changed;
          }
          throw bad(`${id} kept changing while Pepper saved it; try again.`);
        }
        : () => edit(store, `plan/${id}`, async cur => build((await openSim(store, id)).def, cur).doc);
      return { title, detail: probe.detail, apply };
    },
  },
  {
    name: 'edit_simulation_wording', title: 'Correct what a simulation says',
    description: 'Corrects the words on a simulation\'s page, never its numbers: summary (what it\'s about, in the list of simulations), crumb (the line under the title on its dashboard), unconfirmed (the "Not confirmed" note under the net worth chart), a control\'s label and hint, and its sources. Give only what should read differently (a text that already reads that way is refused); get decision/<id> shows how each reads now. "" takes an optional text away. A cash-flow simulation shows only its summary. On a simulation you\'re deciding it\'s applied now (undo reverses it). On your plan\'s own simulation it waits for the owner to apply it on Pepper\'s Activity page. A locked input\'s control (a signed offer\'s term) and archived simulations can\'t change. For the inputs themselves, use edit_simulation.',
    inputSchema: { type: 'object', properties: {
      id: { type: 'string' }, summary: { type: 'string' }, crumb: { type: 'string' }, unconfirmed: { type: 'string' },
      controls: { type: 'array', description: 'Controls to correct, each by its path in levers', items: { type: 'object', properties: { path: { type: 'string', description: 'e.g. options.acme.start' }, label: { type: 'string' }, hint: { type: 'string' } }, required: ['path'] } },
      sources: { type: 'array', description: '{ label, url } adds a source. { was, label and/or url } corrects the one labelled was, and { was, remove: true } takes it out. The rest stay as they are.',
        items: { type: 'object', properties: { was: { type: 'string', description: 'The label it has now' }, label: { type: 'string' }, url: { type: 'string' }, remove: { type: 'boolean' } } } },
    }, required: ['id'] },
    kind: simKind,
    async prepare(store, a) {
      const id = idArg(a.id, 'id'), key = `decision/${id}`, { entry, def } = await openSim(store, id), detail = reword(def, a);
      return { title: `Correct the wording of ${entry.title} in ${detail.length === 1 ? '1 place' : `${detail.length} places`}`, detail,
        async apply() {
          for (let i = 0; i < 3; i++) {
            await openSim(store, id);
            const { text: was } = await store.getDoc(key), doc = JSON.parse(was);
            reword(doc, a);
            doc.savedAt = stampOtherThan(doc.savedAt);
            if (!(await store.saveDocsTogether([{ key, text: JSON.stringify(doc, null, 2) + '\n', was }])).conflict) return [key];
          }
          throw bad(`${id} kept changing while Pepper saved it; try again.`);
        } };
    },
  },
  {
    name: 'add_note', kind: 'direct', title: 'Add to a decision\'s notes',
    description: 'Adds a dated paragraph to the end of a simulation\'s notes (its decision journal). Nothing already there changes. Applied now; undo reverses it.',
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'The simulation id' }, text: { type: 'string' } }, required: ['id', 'text'] },
    async prepare(store, a, ctx) {
      const id = idArg(a.id, 'id'), text = str(a.text, 'text', 4000, true);
      if (!(await store.decisionExists(id))) throw bad(`No simulation ${id}.`);
      const para = `**${ctx.today}, from ${ctx.app || 'an agent'}:** ${text}`;
      return { title: `Add a note to ${id}`, detail: [text.length > 160 ? text.slice(0, 157) + '…' : text],
        apply: () => edit(store, `notes/${id}`, cur => `${(cur || '').replace(/\s+$/, '')}${cur && cur.trim() ? '\n\n' : ''}${para}\n`) };
    },
  },
  {
    name: 'record_points_balance', kind: 'direct', title: 'Record a points or miles balance',
    description: 'Records what a points or miles app shows (program: an id from the rewards tool). Pepper\'s estimate starts fresh from it, and keeps its own estimate at that moment so later checks show how close it was. pending: points the app shows as pending (Chase shows the current statement\'s); without it, a card\'s reading counts transactions through the card\'s last statement close, since that\'s when Amex adds points. through: the last day of transactions the balance includes, if known. Applied now; undo reverses it.',
    inputSchema: { type: 'object', properties: { program: { type: 'string' }, balance: { type: 'integer', minimum: 0, description: 'Points or miles the app shows' },
      pending: { type: ['integer', 'null'], description: 'Points it shows as pending, if any (can be negative)' }, on: { type: 'string', description: 'The day the app showed it (YYYY-MM-DD; default today)' },
      through: { type: 'string', description: 'The last day of transactions it includes (YYYY-MM-DD), if known' } }, required: ['program', 'balance'] },
    async prepare(store, a, ctx) {
      const id = str(a.program, 'program', 40, true), bal = num(a.balance, 'balance', 0, 1e9, true), pend = a.pending == null ? null : num(a.pending, 'pending', -1e7, 1e7);
      const on = date(a.on, 'on') || ctx.today, thr = date(a.through, 'through');
      const doc = await read(store, 'profile/rewards'), list = (doc && doc.programs) || [], p = list.find(x => x.id === id);
      if (!p) throw bad(`No program ${id}; the rewards tool lists them${list.length ? `: ${list.map(x => x.id).join(', ')}` : ''}.`);
      const E = await rewardsNow(store, ctx.today), was = (E.programs.find(x => x.id === id) || {}).estimate;
      const r = RW.reading(E, id, { on, balance: bal, pending: pend, through: thr, by: ctx.app || 'an agent' });
      return { title: `${p.name}: ${count(bal)}${pend ? ` with ${count(pend)} pending` : ''} on ${on}`, detail: was != null ? [`Pepper's estimate was ${count(was)}, ${count(Math.abs(bal + (pend || 0) - was))} ${bal + (pend || 0) >= was ? 'under' : 'over'} the app`] : [],
        apply: () => edit(store, 'profile/rewards', d => { const q = ((d && d.programs) || []).find(x => x.id === id); if (!q) throw bad(`No program ${id}.`); q.readings = (q.readings || []).concat([r]).slice(-24); return d; }) };
    },
  },
  {
    name: 'add_travel_credit', kind: 'direct', title: 'Add a travel credit',
    description: 'Adds an airline or travel credit the owner holds (a future flight credit, a travel certificate): what it\'s worth, the airline, and the day travel must begin by. Pepper then counts it, reminds the owner before it runs out, and offers it for their flights (pay_with_points). Applied now; undo reverses it.',
    inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'e.g. Delta eCredit' }, airline: { type: 'string' }, amount: { type: 'number', description: 'Dollars' },
      travelBy: { type: 'string', description: 'Travel must begin by (YYYY-MM-DD)' }, traveler: { type: 'string' }, confirmation: { type: 'string', description: 'The confirmation number it\'s booked with' }, note: { type: 'string' } },
      required: ['name', 'airline', 'amount', 'travelBy'] },
    prepare: docOp('profile/rewards', (doc, a, ctx) => {
      const name = str(a.name, 'name', 80, true), airline = str(a.airline, 'airline', 40, true), amount = num(a.amount, 'amount', 1, 100000, true), by = date(a.travelBy, 'travelBy', true);
      const conf = str(a.confirmation, 'confirmation', 20), traveler = str(a.traveler, 'traveler', 60), note = str(a.note, 'note', 300);
      doc = doc || { programs: [], credits: [] };
      const credits = (doc.credits = doc.credits || []), taken = new Set(credits.map(c => c.id));
      if (conf && credits.some(c => c.confirmation === conf)) throw bad(`A credit with confirmation ${conf} is already in Pepper.`);
      const id = slugOf(`${airline} ${conf || name}`.toLowerCase(), taken);
      credits.push(Object.assign({ id, name, airline, amount: r2(amount), travelBy: by }, traveler ? { traveler } : {}, conf ? { confirmation: conf } : {}, note ? { note } : {}, { added: stamp(ctx) }));
      return { doc, title: `Add ${name}: ${money(amount)}, travel by ${by}`, detail: [`Offered for ${airline} flights; a reminder 60 days before it runs out`] };
    }),
  },
  {
    name: 'pay_with_points', kind: 'proposal', title: 'Pay for a part with points or a travel credit',
    description: 'Pays for a part of a planned expense (usually a flight) with points, miles or a travel credit, so the plan counts only the cash left. from: a program id or credit:<id>, from the rewards tool, whose flights list shows each flight\'s options with Pepper\'s pick first; null pays it all in cash again. amount: the dollars it covers (default: what that source can cover of the part); points: how many it spends (default: the dollars at the program\'s cents each). Waits for the owner to apply it on Pepper\'s Activity page, since it changes what the plan counts on.',
    inputSchema: { type: 'object', properties: { expense: { type: 'string' }, item: { type: 'string' }, from: { type: ['string', 'null'] }, amount: { type: 'number' }, points: { type: 'integer' } }, required: ['expense', 'item', 'from'] },
    async prepare(store, a, ctx) {
      const key = expenseKey(store, a), x = live(expenseOf(await read(store, key), a.expense)), it = itemOf(x, a.item);
      const put = cover => () => edit(store, key, d => { const t = itemOf(live(expenseOf(d, a.expense)), a.item); if (cover) t.cover = cover; else delete t.cover; return d; });
      if (a.from === null) {
        if (!it.cover) throw bad(`${it.name} isn't paid with points or a credit.`);
        return { title: `Pay for ${it.name} in ${label(x)} all in cash`, detail: [], apply: put(null) };
      }
      const from = str(a.from, 'from', 80, true), E = await rewardsNow(store, ctx.today);
      const credit = from.startsWith('credit:') ? E.credits.find(c => 'credit:' + c.id === from) : null, prog = credit ? null : E.programs.find(p => p.id === from);
      if (!credit && !prog) throw bad(`No points program or credit ${from}; the rewards tool lists them.`);
      const S = X.summary(x).items.find(z => z.id === it.id), full = S.gross != null ? S.gross : S.amount, own = it.cover && it.cover.from === from ? it.cover : null;
      if (S.stage === 'have') throw bad(`${it.name} is one the owner already has.`);
      let amount = a.amount != null ? num(a.amount, 'amount', 0.01, 1000000) : null, points = a.points != null ? Math.round(num(a.points, 'points', 1, 1e9)) : null;
      if (credit) {
        const day = (it.happens && (typeof it.happens === 'string' ? it.happens : it.happens.from)) || x.start || null;
        if (credit.expired) throw bad(`${credit.name} ran out on ${credit.travelBy}.`);
        if (day && credit.travelBy && day > credit.travelBy) throw bad(`${credit.name} needs travel to begin by ${credit.travelBy}; ${it.name} is ${day}.`);
        const avail = r2(credit.left + (own ? +S.covered || 0 : 0));
        if (amount == null) amount = r2(Math.min(full, avail));
        if (amount > avail + 0.005) throw bad(`${credit.name} has ${money(avail)} left after what's planned.`);
        points = null;
      } else {
        if (!(prog.cents > 0) || prog.estimate == null) throw bad(`${prog.name} has no balance or value in Pepper yet.`);
        const avail = Math.max(0, prog.afterPlans + (own && own.points ? Math.round(own.points * (S.covered || 0) / (+own.amount || 1)) : 0));
        if (points == null && amount == null) points = Math.min(avail, Math.ceil(full * 100 / prog.cents));
        else if (points == null) points = Math.ceil(amount * 100 / prog.cents);
        if (amount == null) amount = r2(Math.min(full, points * prog.cents / 100));
        if (points > avail) throw bad(`${prog.name} has about ${count(avail)} after what's planned, short of ${count(points)}.`);
      }
      if (!(amount > 0)) throw bad(`There's nothing left to put toward ${it.name}.`);
      if (S.stage !== 'bought' && amount > full + 0.005) throw bad(`${it.name} costs ${money(full)}, less than ${money(amount)}.`);
      const cover = Object.assign({ from, amount: r2(amount) }, points != null ? { points } : {}, { on: ctx.today, by: ctx.app || 'an agent' });
      return { title: `Pay ${money(amount)} of ${it.name} in ${label(x)} with ${credit ? credit.name : prog.name}${points != null ? ` (${count(points)})` : ''}`,
        detail: [S.stage === 'bought' ? 'It\'s bought, so what was paid stays the cash' : `The plan then counts ${money(r2(full - amount))} in cash for it`], apply: put(cover) };
    },
  },
  {
    name: 'dismiss_reminder', kind: 'direct', title: 'Mark a reminder done',
    description: 'Marks one of Pepper\'s reminders done: a renewal, the IRA deadline, benefits enrollment, checking points against the apps, or a travel credit running out (ids starting renew-, ira-, benefits-, rewards- or credit-, from the alerts tool). Warnings about money due (card statements, cash, taxes) clear themselves when the data shows they\'re done, so they can\'t be dismissed here. Applied now; undo reverses it.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    async prepare(store, a, ctx) {
      const id = str(a.id, 'id', 200, true);
      if (!/^(renew|ira|benefits|rewards|credit)-/.test(id)) throw bad('Only a renewal, IRA, benefits, points or travel-credit reminder can be marked done here; card statements, cash and taxes clear themselves when they\'re done.');
      const D = await store.getDerived(['alerts']), list = D.alerts ? (JSON.parse(D.alerts).alerts || []) : null;
      const al = list && list.find(x => x.id === id);
      if (list && !al) throw bad(`No reminder ${id} right now; the alerts tool lists them.`);
      return { title: `Mark done: ${al ? al.title : id}`, detail: [],
        apply: () => edit(store, 'profile/alerts', cur => { const doc = cur || {}; (doc.dismissed = doc.dismissed || {})[id] = ctx.today; return doc; }) };
    },
  },
  {
    name: 'edit_budget', kind: 'proposal', title: 'Change a budget period',
    description: 'Changes a saved budget period: category lines (the period\'s total for each), its cash goal, or the split a re-plan uses (weights). Waits for the owner to apply it on Pepper\'s Activity page. A planned month is saved only once it starts or the owner changes it on the Budget page.',
    inputSchema: { type: 'object', properties: { period: { type: 'string', description: 'A period id from the budget tool' }, lines: { type: 'object', description: 'category key → the period\'s total' },
      cashGoal: { type: ['number', 'null'], description: 'Cash to have when it ends (null: a spending plan with no goal)' }, weights: { type: 'object', description: 'category key → its share in a re-plan' } }, required: ['period'] },
    prepare: docOp('budgets/periods', (doc, a) => {
      const P = ((doc && doc.plan) || {}).periods || [], p = P.find(x => x.id === a.period);
      if (!p) throw bad(`No saved budget period ${a.period}; saved ones: ${P.map(x => x.id).join(', ')}. A planned month is saved once it starts or you change it on the Budget page.`);
      const detail = [], pl = p.plans[p.plans.length - 1];
      pl.budgets = pl.budgets || {};
      for (const [k, v] of Object.entries(a.lines || {})) {
        const total = num(v, `lines.${k}`, 0, 100000, true);
        if (!(k in (pl.budgets || {})) && !(k in (p.weights || {}))) throw bad(`${p.label || p.id} has no line ${k}; its lines are ${Object.keys(pl.budgets || {}).join(', ')}.`);
        let base = 0;
        if (pl.at > p.start) { if (!pl.spent) throw bad(`${p.label || p.id} was re-planned before Pepper kept what each line had spent, so change ${k} on the Budget page.`); base = +pl.spent[k] || 0; }
        const was = r2(base + (+(pl.budgets || {})[k] || 0));
        if (was === total) continue;
        pl.budgets[k] = Math.max(0, r2(total - base));
        if (p.follow && !(p.edited = p.edited || []).includes(k)) p.edited.push(k);
        detail.push(`${k}: ${money(was)} → ${money(total)}`);
      }
      if (a.cashGoal !== undefined) {
        const g = a.cashGoal === null ? null : num(a.cashGoal, 'cashGoal', 0, 1000000, true);
        if (g !== (p.cashGoal == null ? null : +p.cashGoal)) { detail.push(`Cash goal: ${p.cashGoal == null ? 'none' : money(+p.cashGoal)} → ${g == null ? 'none' : money(g)}`); p.cashGoal = g; }
      }
      for (const [k, v] of Object.entries(a.weights || {})) {
        const w = num(v, `weights.${k}`, 0, 100000, true);
        if ((p.weights || {})[k] === w) continue;
        detail.push(`Re-plan weight for ${k}: ${show((p.weights || {})[k])} → ${w}`); (p.weights = p.weights || {})[k] = w;
      }
      if (!detail.length) throw bad('Nothing to change.');
      return { doc, title: `Change the budget for ${p.label || p.id}`, detail };
    }),
  },
  {
    name: 'mark_received', kind: 'proposal', title: 'Mark expected money received',
    description: 'Marks money a budget period expects as received (or not), when it came in a way Pepper doesn\'t match on its own. Waits for the owner to apply it on Pepper\'s Activity page.',
    inputSchema: { type: 'object', properties: { period: { type: 'string' }, id: { type: 'string', description: 'The expected item\'s id: an event, or the period\'s own' }, received: { type: 'boolean', description: 'Default true' } }, required: ['period', 'id'] },
    async prepare(store, a, ctx) {
      const on = a.received !== false, ev = await read(store, 'plans/events');
      const e = ((ev && ev.plan && ev.plan.events) || []).find(x => x.id === a.id);
      if (e && !(+e.amount > 0)) throw bad(`${e.label} is money out, not money expected.`);
      const change = doc => {
        const p = (((doc && doc.plan) || {}).periods || []).find(x => x.id === a.period);
        if (!p) throw bad(`No saved budget period ${a.period}.`);
        let name;
        if (e) { const n = (p.eventNotes = p.eventNotes || {}); BU.markReceived(n[e.id] = n[e.id] || {}, on, ctx.today); name = e.label; }
        else { const x = (p.incoming || []).find(z => z.id === a.id); if (!x) throw bad(`No expected money ${a.id} in ${p.label || p.id}.`); BU.markReceived(x, on, ctx.today); name = x.label; }
        return { doc, title: `Mark ${name} ${on ? 'received' : 'not received'} in ${p.label || p.id}` };
      };
      const probe = change(clone(await read(store, 'budgets/periods')));
      return { title: probe.title, detail: [], apply: () => edit(store, 'budgets/periods', d => change(d).doc) };
    },
  },
  {
    name: 'set_assumptions', kind: 'proposal', title: 'Change the shared assumptions',
    description: 'Changes the assumptions every forecast shares (percentages a year): investReturn, cashApy, inflation, divYield, retireTaxRate, iraAnnual ($), salesTax and shippingAllowance (% for new projects). Waits for the owner to apply it on Pepper\'s Activity page.',
    inputSchema: { type: 'object', properties: { values: { type: 'object' } }, required: ['values'] },
    prepare: docOp('profile/assumptions', (doc, a) => {
      const B = { investReturn: [-10, 20], cashApy: [0, 15], inflation: [-5, 20], divYield: [0, 10], retireTaxRate: [0, 60], iraAnnual: [0, 50000], salesTax: [0, 15], shippingAllowance: [0, 50] };
      doc = doc || {};
      const detail = [];
      for (const [k, v] of Object.entries(a.values || {})) {
        if (!B[k]) throw bad(`${k} isn't one of ${Object.keys(B).join(', ')}.`);
        const n = num(v, k, B[k][0], B[k][1], true);
        if (doc[k] === n) continue;
        detail.push(`${k}: ${show(doc[k])} → ${n}`); doc[k] = n;
      }
      if (!detail.length) throw bad('Nothing to change.');
      return { doc, title: 'Change the shared assumptions', detail };
    }),
  },
  {
    name: 'enter_tax_figures', kind: 'proposal', title: 'Enter figures from a tax form',
    description: 'Enters a tax form\'s figures into the year\'s inputs: W-2 (employer, federalWages, federalWithheld, ssWages, stateWages, stateWithheld, pretax401k, workState), 1099-B (both longTerm and shortTerm, the net gain or loss on each, 0 when there is none), 1099-INT, 1099-DIV, 1099-R, 1099-NEC, 1098-E (amount) or 1098-T (qualifiedExpensesPaid, scholarshipsGrants). They go in as "not confirmed" until the owner checks them on the Taxes page. Waits for the owner to apply it on Pepper\'s Activity page.',
    inputSchema: { type: 'object', properties: { year: { type: 'integer' }, form: { type: 'string', enum: ['W-2', '1099-INT', '1099-DIV', '1099-R', '1099-B', '1099-NEC', '1098-E', '1098-T'] }, employer: { type: 'string', description: 'For a W-2' },
      figures: { type: 'object', description: 'For a W-2 the fields named above; for a 1099-B longTerm and shortTerm; for a 1098-T qualifiedExpensesPaid and scholarshipsGrants; otherwise { amount }' }, note: { type: 'string' } }, required: ['year', 'form', 'figures'] },
    prepare: docOp((s, a) => `taxes/${Math.round(+a.year)}/inputs`, (doc, a, ctx) => {
      if (!doc) throw bad(`No tax inputs for ${a.year}.`);
      const form = oneOf(a.form, 'form', ['W-2', '1099-INT', '1099-DIV', '1099-R', '1099-B', '1099-NEC', '1098-E', '1098-T']), F = a.figures || {}, note = str(a.note, 'note', 500);
      if (!form) throw bad('form is required.');
      const source = `${form}, entered by ${ctx.app || 'an agent'} on ${ctx.today}`, detail = [], STATUS = 'unconfirmed';
      if (form === 'W-2') {
        const emp = str(a.employer, 'employer', 100, true), W = ['grossYTD', 'federalWages', 'ssWages', 'federalWithheld', 'stateWages', 'stateWithheld', 'pretax401k'];
        let w = (doc.w2 = doc.w2 || []).find(x => String(x.employer || '').toLowerCase().includes(emp.toLowerCase()) || emp.toLowerCase().includes(String(x.employer || '').toLowerCase() || '\u0000'));
        if (!w) { w = { employer: emp }; doc.w2.push(w); detail.push(`A new W-2 for ${emp}`); }
        for (const [k, v] of Object.entries(F)) {
          if (k === 'workState') { const st = str(v, 'workState', 2, true).toUpperCase(); if (w.workState !== st) detail.push(`${w.employer} work state: ${show(w.workState)} → ${st}`); w.workState = st; continue; }
          if (!W.includes(k)) throw bad(`A W-2 takes ${W.concat('workState').join(', ')}; not ${k}.`);
          const n = num(v, k, 0, 10000000, true);
          if (w[k] !== n) detail.push(`${w.employer} ${k}: ${show(w[k])} → ${n}`);
          w[k] = n;
        }
        Object.assign(w, { status: STATUS, source }, note ? { note } : {});
      } else {
        const PATH = { '1099-INT': ['otherIncome', 'taxableInterest'], '1099-DIV': ['otherIncome', 'qualifiedDividends'], '1099-R': ['otherIncome', 'rothConversion'], '1099-NEC': ['otherIncome', 'selfEmployment'], '1098-E': ['adjustments', 'studentLoanInterest'] };
        const set = (sec, k, v, min = 0) => {
          const o = ((doc[sec] = doc[sec] || {})[k] = doc[sec][k] && typeof doc[sec][k] === 'object' ? doc[sec][k] : { amount: +doc[sec][k] || 0 }), n = num(v, `${k}`, min, 10000000, true);
          if (o.amount !== n) detail.push(`${sec}.${k}: ${ST.FOLLOWED.has(o.status) ? 'the figure from your accounts' : show(o.amount)} → ${n}`);
          else if (o.status !== STATUS && o.status !== 'confirmed') detail.push(`${sec}.${k}: ${show(n)}, from the form now`);
          Object.assign(o, { amount: n, status: STATUS, source }, note ? { note } : {});
          delete o.planned;
        };
        if (form === '1099-B') {
          const K = { longTerm: 'longTermGains', shortTerm: 'shortTermGains' };
          for (const k of Object.keys(F)) if (!K[k]) throw bad(`A 1099-B takes longTerm and shortTerm; not ${k}.`);
          if (!('longTerm' in F && 'shortTerm' in F)) throw bad('A 1099-B takes both longTerm and shortTerm, the net gain or loss on each (0 when there is none).');
          for (const [k, input] of Object.entries(K)) set('otherIncome', input, F[k], -10000000);
        } else if (form === '1098-T') {
          const K = ['qualifiedExpensesPaid', 'scholarshipsGrants'];
          for (const [k, v] of Object.entries(F)) { if (!K.includes(k)) throw bad(`A 1098-T takes ${K.join(' and ')}; not ${k}.`); set('education', k, v); }
        } else {
          if (Object.keys(F).some(k => k !== 'amount')) throw bad(`A ${form} takes { amount }.`);
          set(PATH[form][0], PATH[form][1], F.amount);
        }
      }
      if (!detail.length) throw bad('Those figures are already in.');
      return { doc, title: `Enter ${form}${a.employer ? ` (${a.employer})` : ''} figures for ${doc.year || a.year}`, detail: detail.concat('Saved as not confirmed until you check them on the Taxes page') };
    }),
  },
  {
    name: 'mark_taxes_filed', kind: 'proposal', title: 'Mark the tax return filed',
    description: 'Records the day the year\'s returns were filed, which moves Pepper\'s tax reminders on to what\'s owed and the refund. Waits for the owner to apply it on Pepper\'s Activity page.',
    inputSchema: { type: 'object', properties: { year: { type: 'integer' }, date: { type: 'string', description: 'YYYY-MM-DD (default today)' } }, required: ['year'] },
    prepare: docOp((s, a) => `taxes/${Math.round(+a.year)}/inputs`, (doc, a, ctx) => {
      if (!doc) throw bad(`No tax inputs for ${a.year}.`);
      const d = date(a.date, 'date') || ctx.today;
      if (d > ctx.today) throw bad('That date is in the future.');
      if (doc.filed === d) throw bad(`Already marked filed on ${d}.`);
      const was = doc.filed; doc.filed = d;
      return { doc, title: `Mark the ${doc.year || a.year} returns filed on ${d}`, detail: was ? [`Was ${was}`] : [] };
    }),
  },
  {
    name: 'set_bill_price', kind: 'proposal', pull: true, title: 'Correct a bill\'s price',
    description: 'Sets what a recurring bill costs, on Pepper\'s bills list (the Budget page\'s Bills card); the price stands until a newer charge from it shows another. Takes effect at the next pull, which applying it starts. Waits for the owner to apply it on Pepper\'s Activity page.',
    inputSchema: { type: 'object', properties: { bill: { type: 'string', description: 'The bill\'s id or name (the upcoming tool lists bills)' }, amount: { type: 'number' }, why: { type: 'string' } }, required: ['bill', 'amount'] },
    async prepare(store, a, ctx) {
      const want = str(a.bill, 'bill', 100, true), amt = num(a.amount, 'amount', 0.01, 100000, true), why = str(a.why, 'why', 300);
      const b = findBill((((await read(store, 'budgets/bills')) || {}).bills || []), want);
      const list = await read(store, 'budgets/bill-list');
      if (list && Array.isArray(list.bills) && list.bills.some(x => x.id === b.id)) {
        const onList = doc => { const it = ((doc && doc.bills) || []).find(x => x.id === b.id); if (!it) throw bad(`${b.name} is no longer on the bills list.`); it.amount = amt; it.amountSetOn = ctx.today; if (why) it.priceNote = why; return doc; };
        return { title: `${b.name} costs ${money(amt)}`, detail: [`Was ${money(+b.amount || 0)}`, why].filter(Boolean), apply: () => edit(store, 'budgets/bill-list', onList) };
      }
      throw bad(`${b.name} isn't on the bills list yet. Refresh once, then try again.`);
    },
  },
  {
    name: 'edit_bill', kind: 'proposal', pull: true, title: 'Change a bill\'s schedule or price',
    description: 'Changes a recurring bill on Pepper\'s bills list (the Budget page\'s Bills card): the next day it\'s due (anchor, today or later), how often it comes (frequency, which requires anchor), or what it costs (amount, which stands until a newer charge from it shows another). Give at least one. Takes effect at the next pull, which applying it starts. Waits for the owner to apply it on Pepper\'s Activity page.',
    inputSchema: { type: 'object', properties: { bill: { type: 'string', description: 'The bill\'s id or name (the upcoming tool lists bills)' }, anchor: { type: 'string', description: 'The next day it\'s due, YYYY-MM-DD (today or later, within 5 years); required when changing frequency' },
      frequency: { type: 'string', enum: BILL_FREQUENCIES, description: 'How often it comes (requires anchor when changing)' }, amount: { type: 'number', description: 'What it costs, in dollars' }, why: { type: 'string' } }, required: ['bill'] },
    async prepare(store, a, ctx) {
      const want = str(a.bill, 'bill', 100, true), why = str(a.why, 'why', 300);
      const anchor = a.anchor === undefined ? null : date(a.anchor, 'anchor', true), maxAnchor = BU.addDays(ctx.today, 366 * 5);
      if (anchor != null && (anchor < ctx.today || anchor > maxAnchor)) throw bad(`anchor must be between ${ctx.today} and ${maxAnchor}.`);
      const freq = a.frequency === undefined ? null : oneOf(str(a.frequency, 'frequency', 20, true), 'frequency', BILL_FREQUENCIES);
      const amt = a.amount === undefined ? null : num(a.amount, 'amount', 0.01, 100000, true);
      const [list, worked] = await Promise.all([read(store, 'budgets/bill-list'), read(store, 'budgets/bills')]);
      if (!list || !Array.isArray(list.bills)) throw bad('Your bills list isn\'t set up yet. Refresh once, then try again.');
      const b = findBill(list.bills, want), w = ((worked && worked.bills) || []).find(x => x.id === b.id);
      const change = doc => {
        const it = ((doc && doc.bills) || []).find(x => x.id === b.id), detail = [];
        if (!it) throw bad(`${b.name} is no longer on the bills list.`);
        if (anchor != null && it.anchor !== anchor) {
          const shown = w && w.date ? w.date : it.anchor;
          detail.push(shown && shown !== anchor ? `Next due: ${shown} → ${anchor}` : `Anchor: ${it.anchor || 'none'} → ${anchor}`);
          it.anchor = anchor;
        }
        if (freq != null && (it.frequency || 'monthly') !== freq) {
          if (anchor == null) throw bad('Give anchor (the next due date) when changing frequency.');
          detail.push(`Frequency: ${it.frequency || 'monthly'} → ${freq}`);
          it.frequency = freq;
        }
        if (amt != null) {
          const was = w && +w.amount > 0 ? +w.amount : +it.amount || 0;
          if (+it.amount !== amt || was !== amt) {
            detail.push(was !== amt ? `Price: ${money(was)} → ${money(amt)}` : `Price: lock in ${money(amt)} (bills list had ${money(+it.amount || 0)})`);
            it.amount = amt;
            it.amountSetOn = ctx.today;
          }
        }
        if (!detail.length) throw bad('Nothing to change: give at least one field that differs.');
        if (why) detail.push(why);
        return { doc, title: `Change bill “${b.name}”`, detail };
      };
      const probe = change(clone(list));
      return { title: probe.title, detail: probe.detail, apply: () => edit(store, 'budgets/bill-list', d => change(d).doc) };
    },
  },
  {
    name: 'recategorize', kind: 'proposal', pull: true, title: 'Put a transaction in another category',
    description: 'Moves one transaction to another Pepper category: a category key from the spending tool, events/<event category> for a one-time item, or ignore to leave it out of spending. Takes effect at Pepper\'s next pull, which applying it starts. Waits for the owner to apply it on Pepper\'s Activity page.',
    inputSchema: { type: 'object', properties: { transaction: { type: 'string', description: 'Its id, from the transactions tool' }, category: { type: 'string' }, note: { type: 'string' } }, required: ['transaction', 'category'] },
    async prepare(store, a, ctx) {
      const id = str(a.transaction, 'transaction', 100, true), cat = str(a.category, 'category', 80, true), note = str(a.note, 'note', 300);
      const t = (await store.seriesQuery('transactions', { eq: { id }, limit: 1 })).rows[0];
      if (!t) throw bad(`No transaction ${id}.`);
      const keys = (((await read(store, 'budgets/category-map')) || {}).categories || []).map(x => x[0]);
      if (!(keys.includes(cat) || cat === 'ignore' || /^events\/.{1,60}$/.test(cat))) throw bad(`${cat} isn't a category; use one of ${keys.join(', ')}, events/<event category>, or ignore.`);
      if (t.key === cat) throw bad(`It's already in ${cat}.`);
      const change = doc => {
        doc = doc || { note: 'One transaction\'s Pepper category, over the category map: each pull applies these (importers/bank/summary.js keyFor).', overrides: {} };
        (doc.overrides = doc.overrides || {})[id] = Object.assign({ key: cat, was: t.key, name: t.name, date: t.date, amount: t.amount, setOn: ctx.today }, note ? { note } : {}, { by: ctx.app || 'an agent' });
        return doc;
      };
      return { title: `Move ${t.name} (${money(+t.amount)}, ${t.date}) from ${t.key} to ${cat}`, detail: [note].filter(Boolean), apply: () => edit(store, 'budgets/txn-overrides', change) };
    },
  },
];
const BY_NAME = Object.fromEntries(OPS.map(o => [o.name, o]));
const kindOf = async (op, store, a) => (typeof op.kind === 'function' ? op.kind(store, a) : op.kind);

module.exports = { OPS, BY_NAME, kindOf, getIn, setIn, bad };
