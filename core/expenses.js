(function (root) {
'use strict';

const KINDS = {
  envelope: { label: 'Envelope', what: 'An amount you’ve chosen to spend' },
  trip: { label: 'Trip', what: 'Travel, lodging and days away, each with its own certainty' },
  project: { label: 'Project', what: 'Things to buy, with options to compare' },
};
const STAGES = { idea: 'Idea', guess: 'Guess', options: 'Comparing', picked: 'Picked', bought: 'Bought', have: 'Have it' };
const COLUMNS = { idea: 'Idea', guess: 'Guess', picked: 'Picked', booked: 'Booked', paid: 'Paid' };
const r2 = v => Math.round(v * 100) / 100;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const dn = d => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 864e5;
const ds = n => new Date(n * 864e5).toISOString().slice(0, 10);
const span = (a, b) => dn(b) - dn(a) + 1;
const days = x => (x.start && x.end && x.end >= x.start ? span(x.start, x.end) : 0);

const pickOf = it => (it.pick && (it.options || []).find(o => o.id === it.pick)) || null;
function stageOf(it) {
  if (it.paid && it.paid.amount != null) return 'bought';
  if (it.have) return 'have';
  if (pickOf(it)) return 'picked';
  if (it.idea) return 'idea';
  if ((it.options || []).length) return 'options';
  return +it.guess ? 'guess' : 'idea';
}
function columnOf(it) {
  const s = stageOf(it);
  if (s === 'have') return 'paid';
  if (s === 'bought') return it.paid.tx || it.paid.by === 'agent' || it.paid.settled ? 'paid' : 'booked';
  return s === 'options' ? 'guess' : s;
}
function timesOf(x, it) {
  const n = days(x) || 1;
  if (it.per === 'day') return n;
  if (it.per === 'week') return n / 7;
  return +it.qty || 1;
}
const extrasOf = (x, it) => !!(x.extras && x.kind !== 'envelope' && (it.extras != null ? it.extras : x.kind === 'project'));
function costOf(x, it, base, o) {
  base = r2(+base || 0);
  if (!extrasOf(x, it) || base <= 0) return { base, ship: 0, tax: 0, total: base };
  const e = x.extras;
  const ship = r2(o && o.shipping != null && o.shipping !== '' ? +o.shipping || 0 : base * (+e.shipping || 0) / 100);
  const tax = o && o.taxIncluded ? 0 : r2((base + ship) * (+e.tax || 0) / 100);
  return { base, ship, tax, total: r2(base + ship + tax) };
}
function partsOf(x, it) {
  const c = costOfPart(x, it), back = it.payback && c.total > 0 ? r2(Math.min(c.total, Math.max(0, +it.payback.amount || 0))) : 0;
  return coverOf(it, back ? Object.assign(c, { full: c.total, back, total: r2(c.total - back) }) : c);
}
function coverOf(it, c) {
  const cv = it.cover, s = stageOf(it);
  if (!cv || !cv.from || !(+cv.amount > 0) || s === 'have') return c;
  if (s === 'bought') return Object.assign(c, { covered: r2(+cv.amount), coverFrom: cv.from, gross: r2(c.total + +cv.amount) });
  const covered = r2(Math.min(c.total, +cv.amount));
  return Object.assign(c, { gross: c.total, covered, coverFrom: cv.from, total: r2(c.total - covered) });
}
function costOfPart(x, it) {
  const s = stageOf(it);
  if (s === 'bought') { const v = r2(+it.paid.amount || 0); return { base: v, ship: 0, tax: 0, total: v }; }
  if (s === 'have' || s === 'idea') return { base: 0, ship: 0, tax: 0, total: 0 };
  if (s === 'picked') { const o = pickOf(it); return costOf(x, it, (+o.price || 0) * (+o.qty || +it.qty || 1), o); }
  return costOf(x, it, (+it.guess || 0) * timesOf(x, it), null);
}
const amountOf = (x, it) => partsOf(x, it).total;
const maybeOf = (x, it) => (it.idea && stageOf(it) === 'idea' ? amountOf(x, Object.assign({}, it, { idea: false })) : 0);
function rangeOf(it) {
  const p = (it.options || []).map(o => (+o.price || 0) * (+o.qty || +it.qty || 1)).filter(v => v > 0);
  return p.length ? { low: r2(Math.min(...p)), high: r2(Math.max(...p)) } : null;
}

function fundOf(x, items, expected) {
  const f = x.fund, amount = f ? r2(+f.amount || 0) : 0;
  if (!f || !(amount > 0) || x.kind === 'envelope') return null;
  const mine = items.filter(it => it.funded && it.amount > 0), put = r2(mine.reduce((a, it) => a + it.amount, 0)), back = Math.min(put, amount);
  return { from: f.from || '', amount, parts: mine.length, put, back, left: r2(amount - back), beyond: r2(put - back), yours: r2(expected - back) };
}

function summary(x) {
  const items = (x.items || []).map(it => { const c = partsOf(x, it), maybe = maybeOf(x, it); return Object.assign({}, it, { stage: stageOf(it), column: columnOf(it), amount: c.total, base: c.base, ship: c.ship, tax: c.tax, range: rangeOf(it) },
    c.back ? { full: c.full, back: c.back } : {}, c.covered ? { covered: c.covered, coverFrom: c.coverFrom, gross: c.gross } : {}, maybe ? { maybe } : {}); });
  const sum = f => r2(items.filter(f).reduce((a, it) => a + it.amount, 0));
  const itemsTotal = sum(() => true), bought = sum(it => it.stage === 'bought'), picked = sum(it => it.stage === 'picked');
  const u = x.unplanned || {};
  const unplanned = x.kind === 'envelope' ? 0 : r2(u.amount != null ? +u.amount || 0 : itemsTotal * (+u.pct || 0) / 100);
  const cap = x.cap != null && x.cap !== '' ? +x.cap : null;
  const expected = x.kind === 'envelope' ? (cap != null ? cap : itemsTotal) : r2(itemsTotal + unplanned);
  const firm = r2(bought + picked);
  const areas = [];
  for (const it of items) { const a = it.area || ''; let g = areas.find(z => z.name === a); if (!g) areas.push(g = { name: a, items: [], total: 0 }); g.items.push(it); g.total = r2(g.total + it.amount); }
  for (const name of x.areas || []) if (!areas.some(z => z.name === name)) areas.push({ name, items: [], total: 0 });
  const rank = name => { const i = (x.areas || []).indexOf(name); return i < 0 ? Infinity : i; };
  areas.sort((a, b) => (rank(a.name) === rank(b.name) ? 0 : rank(a.name) < rank(b.name) ? -1 : 1));
  const shipping = r2(items.reduce((a, it) => a + it.ship, 0)), taxes = r2(items.reduce((a, it) => a + it.tax, 0));
  const fund = fundOf(x, items, expected);
  return Object.assign({ items, areas, itemsTotal, bought, picked, firm, guesses: r2(itemsTotal - firm), unplanned, expected, remaining: r2(Math.max(0, expected - bought)), cap, owned: items.filter(it => it.stage === 'have').length,
    shipping, taxes, extras: r2(shipping + taxes),
    over: cap != null && x.kind !== 'envelope' ? r2(expected - cap) : 0, days: days(x) }, fund ? { fund } : {});
}

function payments(x, o) {
  const S = summary(x), out = [];
  const add = (date, amount, paid, label, column, back) => { if (date && (Math.abs(amount) >= 0.005 || back)) out.push(Object.assign({ date, amount: r2(amount), paid: !!paid, label, column }, back ? { payback: back } : {})); };
  const spread = (amount, label, column, back) => {
    const n = S.days;
    if (!n) { add(x.start || x.end, amount, false, label, column, back); return; }
    for (let d = dn(x.start), end = dn(x.end); d <= end;) {
      const day = ds(d), monthEnd = Math.min(end, dn(new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7), 0)).toISOString().slice(0, 10)));
      add(ds(monthEnd), amount * (monthEnd - d + 1) / n, false, label, column, monthEnd === end ? back : null);
      d = monthEnd + 1;
    }
  };
  if (x.kind === 'envelope') add(x.end || x.start, S.expected, false, x.name, 'cap');
  else {
    for (const it of S.items) {
      if (it.stage === 'have') continue;
      const back = paybackOf(it);
      if (it.stage === 'bought') add(it.paid.date || it.payDate || x.start || x.end, it.amount, true, it.name, it.column, back);
      else if (it.per && x.kind === 'trip' && !it.payDate) spread(it.amount, it.name, it.column, back);
      else add(it.payDate || (x.kind === 'project' ? x.end || x.start : x.start || x.end), it.amount, false, it.name, it.column, back);
    }
    if (S.unplanned) { if (x.kind === 'trip') spread(S.unplanned, 'Unplanned', 'unplanned'); else add(x.end || x.start, S.unplanned, false, 'Unplanned', 'unplanned'); }
  }
  if (o && o.detail) return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  out.forEach(p => { delete p.label; delete p.column; });
  const by = new Map();
  for (const p of out) {
    const k = p.date + (p.paid ? '|paid' : '') + (p.payback && p.payback.into ? '|' + p.payback.into : ''), q = by.get(k);
    if (!q) { by.set(k, Object.assign({}, p)); continue; }
    q.amount = r2(q.amount + p.amount);
    if (p.payback) q.payback = q.payback ? Object.assign({}, q.payback, { amount: r2(q.payback.amount + p.payback.amount), by: [q.payback.by, p.payback.by].filter(Boolean).sort().pop() }) : p.payback;
  }
  return [...by.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}
function paybackOf(it) {
  if (!it.back) return null;
  const p = it.payback;
  return Object.assign(p.from ? { from: p.from } : {}, { amount: it.back }, p.by ? { by: p.by } : {}, it.name ? { for: it.name } : {}, it.paid && it.paid.key ? { into: it.paid.key } : {});
}

const whenOf = x => (x.kind === 'project' ? x.end || x.start : x.start || x.end) || null;

const isFlight = it => !!it && (it.flight === true || (it.flight !== false && /\b(flights?|airfare|plane tickets?)\b/i.test(it.name || '') && !/package|all.inclusive/i.test(it.name || '')));
const travelDay = (x, it) => (it.happens ? (typeof it.happens === 'string' ? it.happens : it.happens.from) : null) || x.start || whenOf(x);
function coversOf(x) {
  return summary(x).items.filter(it => it.cover && it.covered > 0).map(it => {
    const cv = it.cover, share = it.stage === 'bought' ? 1 : it.covered / (+cv.amount || it.covered);
    return Object.assign({ item: it.id, name: it.name, from: cv.from, covered: it.covered, bought: it.stage === 'bought', date: it.stage === 'bought' ? it.paid.date : it.payDate || whenOf(x) },
      cv.points != null ? { points: Math.round(+cv.points * share) } : {}, it.paid && it.paid.key ? { key: it.paid.key } : {});
  });
}
function flightsOf(x) {
  if (x.archived) return [];
  return summary(x).items.filter(it => isFlight(it) && it.stage !== 'bought' && it.stage !== 'have' && (it.gross != null ? it.gross : it.amount) > 0).map(it => {
    const cv = it.cover && it.covered ? it.cover : null;
    return Object.assign({ item: it.id, name: it.name, full: it.gross != null ? it.gross : it.amount, cash: it.amount, date: travelDay(x, it) },
      cv ? { cover: { from: cv.from, amount: +cv.amount }, covered: it.covered, coverPoints: cv.points != null ? Math.round(+cv.points * it.covered / (+cv.amount || it.covered)) : 0 } : {});
  });
}

function toEvent(x, prev) {
  const S = summary(x), pay = payments(x);
  const e = Object.assign({}, prev || {}, { archived: undefined }, {
    id: (prev && prev.id) || x.event || x.id, expense: x.id, label: x.name,
    date: whenOf(x) || (pay[0] && pay[0].date), amount: -S.expected,
    payments: pay.map(p => Object.assign({ date: p.date, amount: -p.amount, paid: p.paid }, p.payback ? { payback: p.payback } : {})),
    applies: x.applies || (prev && prev.applies) || 'all',
    note: `Planned in Pepper (${KINDS[x.kind] ? KINDS[x.kind].label.toLowerCase() : x.kind}): ${S.firm ? `$${Math.round(S.firm).toLocaleString('en-US')} firm, ` : ''}the rest estimated.`,
  });
  if ((x.match || []).length) Object.assign(e, { match: x.match.slice(), from: x.matchFrom || x.start, to: x.end }); else { delete e.match; delete e.from; delete e.to; }
  if (x.kind === 'envelope') e.envelope = true; else delete e.envelope;
  if (x.kind === 'trip') e.trip = true; else delete e.trip;
  if (S.fund && S.fund.back > 0.005) e.reimbursed = Object.assign(S.fund.from ? { from: S.fund.from } : {}, { amount: S.fund.back }); else delete e.reimbursed;
  const bought = S.items.filter(it => it.stage === 'bought' && it.paid.key && it.paid.date).map(it => Object.assign({ date: it.paid.date, key: it.paid.key, amount: r2(+it.paid.amount || 0) }, it.paid.tx ? { tx: it.paid.tx } : {}));
  if (bought.length) e.purchases = bought; else delete e.purchases;
  delete e.months; delete e.archived;
  return DAY.test(x.archived) ? cutAt(e, x.archived, x.kind === 'envelope') : e;
}
function cutAt(e, day, envelope) {
  const ahead = p => !p.paid && p.date > day;
  const cap = d => !envelope && d && d > day;
  const capTo = (e.to && e.to > day) || (!envelope && (e.match || []).length && e.from && !e.to);
  if (!(e.payments || []).some(ahead) && !capTo && !cap(e.date)) return e;
  const pay = (e.payments || []).filter(p => envelope || !ahead(p)).map(p => (ahead(p) ? Object.assign({}, p, { date: day }) : p));
  const lastPay = pay.length ? pay.map(p => p.date).sort().pop() : null, end = lastPay || day;
  const out = Object.assign({}, e, { amount: r2(pay.reduce((a, p) => a + p.amount, 0)), payments: pay },
    cap(e.date) ? { date: end } : {},
    capTo ? { to: day } : {});
  if (!envelope && !pay.length) delete out.trip;
  return out;
}

let seq = 0;
const newId = p => (p || 'x') + Date.now().toString(36).slice(-5) + (seq++).toString(36);
function blank(kind, name, start, end, extras) {
  const item = (n, o) => Object.assign({ id: newId('i'), name: n, guess: 0, options: [] }, o || {});
  const items = kind === 'trip' ? [item('Flights'), item('Lodging'), item('Food', { per: 'day' }), item('Getting around', { per: 'day' }), item('Things to do')]
    : kind === 'project' ? [] : [];
  return { name: name || '', kind, start: start || null, end: end || start || null, cap: null, unplanned: kind === 'trip' ? { pct: 10 } : { amount: 0 },
    match: [], areas: kind === 'project' ? ['Things to buy'] : [], items: kind === 'project' ? [item('', { area: 'Things to buy' })] : items, notes: '',
    ...(extras && kind !== 'envelope' && (+extras.tax || +extras.shipping) ? { extras: { tax: +extras.tax || 0, shipping: +extras.shipping || 0 } } : {}) };
}

function cleanTitle(t, store) {
  let s = String(t || '').replace(/\s+/g, ' ').trim();
  const st = String(store || '').toLowerCase().replace(/^www\./, '').replace(/\.(com|net|org|co|us)$/, '');
  s = s.replace(/^(amazon\.com|walmart\.com|target\.com)\s*:\s*/i, '');
  const m = s.match(/^(.*\S)\s+[-|–—:]\s+([^-|–—:]{2,40})$/);
  if (m) { const tail = m[2].toLowerCase(); if ((st && tail.includes(st)) || /\.(com|net|org|co)\b/.test(tail) || /^(amazon|walmart|target|ikea|best buy|wayfair|home depot|etsy|ebay)/.test(tail)) s = m[1]; }
  return s;
}
function addCapture(x, c, target, today) {
  const o = { id: newId('o'), title: cleanTitle(c.title, c.store), price: c.price != null && c.price !== '' && isFinite(+c.price) ? Math.round(+c.price * 100) / 100 : null,
    store: c.store || '', url: c.url || '', image: c.image || '', note: '', source: c.source || 'capture', addedAt: today, checkedAt: today };
  x.items = x.items || [];
  let it = target.item ? x.items.find(z => z.id === target.item) : null;
  if (!it) {
    it = { id: newId('i'), name: String(target.name || o.title || 'New item').trim().slice(0, 80), guess: o.price || 0, options: [] };
    if (x.kind === 'project') { it.area = target.area || (x.areas || [])[0] || 'Things to buy'; if (!(x.areas || []).includes(it.area)) x.areas = (x.areas || []).concat(it.area); }
    x.items.push(it);
  }
  (it.options = it.options || []).push(o);
  if (target.pick && !it.paid) { it.pick = o.id; delete it.idea; }
  return { item: it.id, option: o.id };
}

const priced = o => o.price != null && o.price !== '';
function refuse(it) {
  const p = it.paid;
  if (p && p.tx) it.refused = (it.refused || []).filter(r => r.tx !== p.tx).concat({ tx: p.tx, amount: +p.amount || 0 });
}
function undoPayment(it) { refuse(it); delete it.paid; delete it.payback; delete it.have; }
function paidEach(x, it) {
  if (!it.paid) return 0;
  const all = (+it.paid.amount || 0) + ((it.cover && +it.cover.amount) || 0), extras = costOf(x, it, 1e6, null).total / 1e6;
  return r2(all / extras / timesOf(x, it));
}
const unitOf = it => it.per || (+it.qty > 1 ? 'each' : null);
const askPrice = (amount, unit) => Object.assign({ ask: 'price', amount: amount || null }, unit ? { unit } : {});
function unpick(it) {
  const o = pickOf(it);
  delete it.pick;
  if (o && o.source === 'guess') it.options = it.options.filter(z => z !== o);
}
function pay(x, it, a) {
  delete it.have;
  const o = pickOf(it), firm = !!o && priced(o), opts = it.options || [];
  delete it.idea;
  if (!o && opts.length === 1) it.pick = opts[0].id;
  const c = partsOf(x, it), due = r2(c.total + (c.back || 0));
  if (a.amount == null && !firm) return { ask: 'amount', amount: due || c.covered ? due : null };
  it.paid = { amount: a.amount != null ? r2(+a.amount) : due, date: a.today, by: 'you' };
  return null;
}
const MOVES = {
  idea(x, it) {
    undoPayment(it); unpick(it);
    if (stageOf(it) !== 'idea') it.idea = true;
    return null;
  },
  guess(x, it, a) {
    const was = paidEach(x, it);
    undoPayment(it); unpick(it); delete it.idea;
    if (a.amount > 0) it.guess = r2(+a.amount);
    return columnOf(it) === 'guess' ? null : askPrice(was, unitOf(it));
  },
  picked(x, it, a) {
    const each = +it.guess || paidEach(x, it);
    undoPayment(it); delete it.idea;
    if (pickOf(it) && !a.option) return null;
    const opts = it.options || [], o = a.option ? opts.find(z => z.id === a.option) : opts.length === 1 ? opts[0] : null;
    if (opts.length && !o) return { ask: 'option' };
    if (o) {
      if (a.amount > 0) o.price = r2(+a.amount);
      if (!priced(o)) return it.per ? askPrice(r2(each * timesOf(x, it))) : askPrice(each, unitOf(it));
      it.pick = o.id;
      return null;
    }
    if (a.amount > 0) it.guess = r2(+a.amount);
    if (!+it.guess) return askPrice(each, unitOf(it));
    const made = Object.assign({ id: newId('o'), title: it.name || '', price: it.per ? r2(it.guess * timesOf(x, it)) : +it.guess }, it.per ? { qty: 1 } : {}, { source: 'guess', addedAt: a.today });
    it.options = [made]; it.pick = made.id;
    return null;
  },
  booked(x, it, a) {
    if (!it.paid) return pay(x, it, a);
    const { amount, date, key, tx, by } = it.paid;
    refuse(it);
    it.paid = Object.assign({ amount, date, by: 'you' }, key && !tx && by !== 'agent' ? { key } : {});
    return null;
  },
  paid(x, it, a) {
    const ask = it.paid ? null : pay(x, it, a);
    if (!ask) it.paid.settled = true;
    return ask;
  },
};
function place(x, id, before) {
  const from = x.items.findIndex(z => z.id === id), col = columnOf(x.items[from]), below = x.items.slice(from + 1).find(z => columnOf(z) === col);
  if ((below ? below.id : null) === before) return;
  const [it] = x.items.splice(from, 1);
  const at = before == null ? -1 : x.items.findIndex(z => z.id === before), last = x.items.map(columnOf).lastIndexOf(col);
  x.items.splice(at >= 0 ? at : last >= 0 ? last + 1 : from, 0, it);
}
function moveTo(x, id, to, o) {
  const a = o || {}, k = (x.items || []).findIndex(z => z.id === id);
  if (k < 0) throw new Error(`No part ${id} in ${x.name || 'this plan'}`);
  if (!COLUMNS[to]) throw new Error(`No column ${to}; the columns are ${Object.keys(COLUMNS).join(', ')}`);
  if (columnOf(x.items[k]) !== to || a.option) {
    const it = JSON.parse(JSON.stringify(x.items[k])), ask = MOVES[to](x, it, a);
    if (ask) return ask;
    x.items[k] = it;
  }
  if (a.before !== undefined && a.before !== id) place(x, id, a.before);
  return null;
}
function paidWith(was, now) {
  const same = !!was && +was.amount === now.amount && was.date === now.date && (was.key || '') === (now.key || '');
  return Object.assign({ amount: now.amount, date: now.date, by: same ? was.by || 'you' : 'you' }, now.key ? { key: now.key } : {}, was && was.tx ? { tx: was.tx } : {}, was && was.settled ? { settled: true } : {});
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const reordered = (base, v) => { const ids = l => (l || []).map(o => o.id), b = ids(base), w = ids(v); return !same(b.filter(id => w.includes(id)), w.filter(id => b.includes(id))); };
const byIds = v => Array.isArray(v) && v.length > 0 && v.every(o => o && typeof o === 'object' && typeof o.id === 'string');
function merge3(base, mine, theirs) {
  if (same(mine, base)) return theirs === undefined ? undefined : JSON.parse(JSON.stringify(theirs));
  if (same(theirs, base) || same(mine, theirs)) return mine === undefined ? undefined : JSON.parse(JSON.stringify(mine));
  if ((byIds(mine) || byIds(theirs) || byIds(base)) && [base, mine, theirs].every(v => v === undefined || Array.isArray(v))) {
    const B = new Map((base || []).map(o => [o.id, o])), M = new Map((mine || []).map(o => [o.id, o])), T = new Map((theirs || []).map(o => [o.id, o]));
    const [lead, rest] = reordered(base, mine) && !reordered(base, theirs) ? [M, T] : [T, M];
    const ids = [...lead.keys()].concat([...rest.keys()].filter(id => !lead.has(id)));
    const out = [];
    for (const id of ids) {
      const b = B.get(id), m = M.get(id), t = T.get(id);
      if (m && t) out.push(merge3(b, m, t));
      else if (m && !t) { if (!b || !same(m, b)) out.push(JSON.parse(JSON.stringify(m))); }
      else if (t && !m) { if (!b || !same(t, b)) out.push(JSON.parse(JSON.stringify(t))); }
    }
    return out;
  }
  const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
  if (isObj(mine) && isObj(theirs) && (base === undefined || isObj(base))) {
    const out = {}, b = base || {};
    for (const k of new Set(Object.keys(b).concat(Object.keys(mine), Object.keys(theirs)))) {
      const v = merge3(b[k], mine[k], theirs[k]);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  return mine === undefined ? undefined : JSON.parse(JSON.stringify(mine));
}

const api = { KINDS, STAGES, COLUMNS, columnOf, moveTo, undoPayment, paidWith, whenOf, days, span, addCapture, merge3, cleanTitle, stageOf, pickOf, amountOf, partsOf, costOf, extrasOf, rangeOf, summary, payments, toEvent, blank, newId, isFlight, coversOf, flightsOf };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Expenses = api;
})(typeof window !== 'undefined' ? window : globalThis);
