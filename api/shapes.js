'use strict';

const DAY = /^\d{4}-\d{2}-\d{2}$/, MONTH = /^\d{4}-\d{2}$/;
const validDay = d => DAY.test(d) && !isNaN(Date.parse(d + 'T12:00:00Z')) && new Date(d + 'T12:00:00Z').toISOString().slice(0, 10) === d;
const validMonth = m => MONTH.test(m) && +m.slice(5) >= 1 && +m.slice(5) <= 12;
const LEAVES = {
  string: { ok: v => typeof v === 'string', says: 'text' },
  number: { ok: v => typeof v === 'number' && Number.isFinite(v), says: 'a number' },
  boolean: { ok: v => typeof v === 'boolean', says: 'true or false' },
  object: { ok: v => !!v && typeof v === 'object' && !Array.isArray(v), says: 'an object' },
  day: { ok: v => typeof v === 'string' && validDay(v), says: 'a day (YYYY-MM-DD)' },
  month: { ok: v => typeof v === 'string' && validMonth(v), says: 'a month (YYYY-MM)' },
  'month or day': { ok: v => typeof v === 'string' && (validMonth(v) || validDay(v)), says: 'a month (YYYY-MM) or a day (YYYY-MM-DD)' },
  'text or null': { ok: v => v === null || typeof v === 'string', says: 'text or null' },
};

const HAPPENS = { anyOf: ['day', { from: 'day', to: 'day' }] };
const APPLIES = { anyOf: [{ oneOf: ['all'] }, { '*': ['string'] }] };
const PAYBACK = { 'from?': 'string', amount: 'number', 'by?': 'day', 'for?': 'string', 'into?': 'string' };
const CLAIM = { 'category?': 'string', 'name?': 'string', 'min?': 'number', 'max?': 'number', 'from?': 'day', 'to?': 'day' };
const ADDED = { 'by?': 'string', 'on?': 'day' };

const EVENT_SHAPE = {
  id: 'string', label: 'string', date: 'month or day', amount: 'number', applies: APPLIES,
  'months?': 'number', 'note?': 'string', 'kind?': { oneOf: ['in', 'out'] }, 'match?': ['string'], 'from?': 'day', 'to?': 'day',
  'payments?': [{ date: 'day', amount: 'number', 'paid?': 'boolean', 'tx?': 'string', 'payback?': PAYBACK, 'claim?': CLAIM }],
  'payback?': PAYBACK, 'expense?': 'string', 'envelope?': 'boolean', 'trip?': 'boolean', 'happens?': HAPPENS, 'claim?': CLAIM,
  'purchases?': [{ date: 'day', amount: 'number', 'key?': 'string', 'tx?': 'string' }],
  'reimbursed?': { 'from?': 'string', amount: 'number' }, 'source?': 'string', 'agency?': 'string', 'carried?': { '*': { 'received?': 'boolean', 'spentBefore?': 'number' } }, 'added?': ADDED,
};
const REMINDER_SHAPE = { id: 'string', date: 'day', label: 'string', 'note?': 'string', 'added?': ADDED };
const EVENTS_PLAN_SHAPE = { 'events?': [EVENT_SHAPE], 'reminders?': [REMINDER_SHAPE] };

const OPTION_SHAPE = {
  id: 'string', 'title?': 'string', 'price?': 'number', 'qty?': 'number', 'store?': 'string', 'url?': 'string', 'image?': 'string', 'note?': 'string',
  'source?': 'string', 'addedAt?': 'day', 'checkedAt?': 'day', 'shipping?': 'number', 'taxIncluded?': 'boolean', 'added?': ADDED,
};
const ITEM_SHAPE = {
  id: 'string', name: 'string', 'area?': 'string', 'guess?': 'number', 'per?': { oneOf: ['day', 'week'] }, 'qty?': 'number',
  'payDate?': 'day', 'bookBy?': 'day', 'note?': 'string', 'extras?': 'boolean', 'options?': [OPTION_SHAPE], 'pick?': 'string',
  'paid?': { amount: 'number', date: 'day', 'key?': 'string', 'by?': { oneOf: ['agent', 'you'] }, 'tx?': 'string', 'settled?': 'boolean' },
  'refused?': [{ tx: 'string', amount: 'number' }],
  'have?': 'boolean', 'idea?': 'boolean', 'funded?': 'boolean', 'payback?': PAYBACK, 'happens?': HAPPENS,
  'cover?': { from: 'string', amount: 'number', 'points?': 'number', 'on?': 'day', 'by?': 'string' },
  'flight?': 'boolean', 'icon?': 'string', 'added?': ADDED,
};
const EXPENSE_SHAPE = {
  name: 'string', kind: { oneOf: ['envelope', 'trip', 'project'] }, 'start?': 'day', 'end?': 'day', 'cap?': 'number',
  'unplanned?': { anyOf: [{ pct: 'number' }, { amount: 'number' }] }, 'extras?': { 'tax?': 'number', 'shipping?': 'number' },
  'match?': ['string'], 'matchFrom?': 'day', 'areas?': ['string'], 'fund?': { 'from?': 'string', 'amount?': 'number' },
  items: [ITEM_SHAPE], 'notes?': 'string', 'archived?': 'day', 'applies?': APPLIES, 'event?': 'string', 'icon?': 'string', 'added?': ADDED,
};

const join = (at, key) => (at ? `${at}.${key}` : key);
function describe(shape) {
  if (typeof shape === 'string') return LEAVES[shape].says;
  if (Array.isArray(shape)) return `a list of ${describe(shape[0])}`;
  if (shape.oneOf) return `one of ${shape.oneOf.join(', ')}`;
  if (shape.anyOf) return shape.anyOf.map(describe).join(', or ');
  if (shape['*']) return `an object of ${describe(shape['*'])}`;
  return `an object with ${Object.keys(shape).filter(k => !k.endsWith('?')).join(', ')}`;
}
function problems(shape, v, at = '', out = []) {
  if (typeof shape === 'string') { if (!LEAVES[shape].ok(v)) out.push(`${at} should be ${LEAVES[shape].says}`); return out; }
  if (Array.isArray(shape)) {
    if (!Array.isArray(v)) { out.push(`${at} should be a list`); return out; }
    v.forEach((x, i) => problems(shape[0], x, `${at}[${x && typeof x.id === 'string' ? x.id : i}]`, out));
    return out;
  }
  if (shape.oneOf) { if (!shape.oneOf.includes(v)) out.push(`${at} should be one of ${shape.oneOf.join(', ')}`); return out; }
  if (shape.anyOf) { if (!shape.anyOf.some(s => !problems(s, v, at).length)) out.push(`${at} should be ${describe(shape)}`); return out; }
  if (!LEAVES.object.ok(v)) { out.push(`${at} should be an object`); return out; }
  if (shape['*']) { for (const [k, x] of Object.entries(v)) problems(shape['*'], x, join(at, k), out); return out; }
  for (const [name, s] of Object.entries(shape)) {
    const optional = name.endsWith('?'), key = optional ? name.slice(0, -1) : name;
    if (v[key] === undefined || (optional && v[key] === null)) { if (!optional) out.push(`${join(at, key)} is missing`); continue; }
    problems(s, v[key], join(at, key), out);
  }
  return out;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const counterpart = (olds, x) => {
  const id = x && typeof x.id === 'string' ? x.id : null;
  return id === null ? olds.find(o => same(o, x)) : olds.find(o => o && o.id === id && same(o, x)) || olds.find(o => o && o.id === id);
};
const isRecord = shape => !!shape && typeof shape === 'object' && !Array.isArray(shape) && !shape.oneOf && !shape.anyOf;
function changed(shape, v, was, at, out) {
  if (was !== undefined && same(v, was)) return out;
  if (Array.isArray(shape) && Array.isArray(v)) {
    const olds = Array.isArray(was) ? was : [];
    v.forEach((x, i) => changed(shape[0], x, counterpart(olds, x), `${at}[${x && typeof x.id === 'string' ? x.id : i}]`, out));
    return out;
  }
  if (!isRecord(shape) || !LEAVES.object.ok(v)) return problems(shape, v, at, out);
  const before = LEAVES.object.ok(was) ? was : {};
  if (shape['*']) { for (const [k, x] of Object.entries(v)) changed(shape['*'], x, before[k], join(at, k), out); return out; }
  for (const [name, s] of Object.entries(shape)) {
    const optional = name.endsWith('?'), key = optional ? name.slice(0, -1) : name;
    if (v[key] === undefined || (optional && v[key] === null)) { if (!optional && (was === undefined || before[key] !== undefined)) out.push(`${join(at, key)} is missing`); continue; }
    changed(s, v[key], before[key], join(at, key), out);
  }
  return out;
}
const problemsAdded = (shape, before, after) => changed(shape, after, before, '', []);

module.exports = { problems, problemsAdded, describe, validDay, validMonth, EVENT_SHAPE, REMINDER_SHAPE, EVENTS_PLAN_SHAPE, EXPENSE_SHAPE, ITEM_SHAPE, OPTION_SHAPE };
