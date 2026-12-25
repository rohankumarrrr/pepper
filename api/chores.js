'use strict';
const Ex = require('../core/expenses.js');
const BU = require('../core/budget.js');
const EV = require('../core/events.js');
const ALIAS = { amazon: '(?:amazon|amzn)(?!\\s*(?:prime|video|music|web\\s*services|aws))', 'amazon.com': '(?:amazon|amzn)(?!\\s*(?:prime|video|music|web\\s*services|aws))', 'home depot': 'home ?depot', 'b&h': 'b ?& ?h|bhphoto', ikea: 'ikea', target: 'target', walmart: 'walmart|wal-mart|wm supercenter|wmt', 'best buy': 'best ?buy|bestbuy|bby', wayfair: 'wayfair', etsy: 'etsy', ebay: 'ebay' };
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9&.]+/g, ' ').trim();
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function storeTest(store) {
  const s = norm(store).replace(/^www\./, '').replace(/\.(com|net|org|co|us)\b/g, '').trim(); if (!s) return null;
  const alias = ALIAS[s] || ALIAS[s.split(' ')[0]];
  const word = alias || s.split(' ').filter(w => w.length >= 3)[0];
  return word ? new RegExp(`(^|[^a-z])(${alias || escRe(word)})`, 'i') : null;
}
function billNames(b) {
  const list = (b.merchants || []).map(m => norm(String(m).replace(/^[a-z]+:/, ''))).filter(Boolean);
  if (!list.length) { const n = norm(b.name); if (n.length >= 4) list.push(n); }
  return list;
}
function isRecurring(p, bills) {
  if (p.key === 'subscriptions') return true;
  const name = norm(p.name);
  if (!name) return false;
  return (bills || []).some(b => {
    const amt = +b.amount || 0;
    if (amt > 0 && Math.abs(p.amount - amt) > Math.max(amt * 0.15, 2)) return false;
    return billNames(b).some(m => new RegExp(`(^|[^a-z0-9])${escRe(m)}($|[^a-z0-9])`, 'i').test(name));
  });
}
const shift = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const BOOKED_BEFORE_DAYS = 14;
const booked = it => !!(it.paid && it.paid.by !== 'agent' && it.paid.amount != null && +it.paid.amount > 0);
const near = (want, got, over) => got >= Math.min(want * 0.95, want - 1) && got <= Math.max(want * (1 + over), want + 1);
const CLOSE = 0.05, WITH_TAX = 0.1;
const daysApart = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;
const refusedBy = it => (it.refused || []).map(r => r.tx);
function poolsOf(purchases, expenses) {
  const lines = BU.planLines(expenses.filter(e => e.plan).map(({ id, plan }) => Ex.toEvent(Object.assign({ id }, plan), null)));
  const named = new Map(expenses.filter(e => e.plan && e.plan.name).map(({ id, plan }) => [EV.claimKey({ label: plan.name }), id]));
  const owner = new Map(purchases.map(p => [p.id, BU.planOf(p, lines) || named.get(p.key) || null]));
  return new Map(expenses.map(({ id }) => [id, purchases.filter(p => !owner.get(p.id) || owner.get(p.id) === id)]));
}
function findMatches(purchases, expenses, state, bills) {
  const st = JSON.parse(JSON.stringify(state || {})), matches = [], drops = [], refiles = [], links = [], unlinks = [], open = [];
  const pools = poolsOf(purchases, expenses);
  const byId = new Map(purchases.map(p => [p.id, p]));
  for (const { id, plan } of expenses) for (const it of (plan && plan.items) || []) {
    const k = `${id}/${it.id}`, tx = it.paid && it.paid.tx, was = st[k] || { rejected: [] }, p = byId.get(tx);
    if (tx && was.tx !== tx) st[k] = Object.assign({ rejected: was.rejected.filter(t => t !== tx), tx }, booked(it) && p ? { on: p.date } : {}, p && p.pending ? { pending: true } : {});
  }
  const used = new Set(Object.values(st).map(s => s && s.tx).filter(Boolean));
  const release = s => { const tx = s.tx; for (const k of ['tx', 'pending', 'on', 'keyed']) delete s[k]; if (!Object.values(st).some(z => z && z.tx === tx)) used.delete(tx); };
  const live = expenses.filter(e => e.plan && !e.plan.archived), stateOf = (id, it) => (st[`${id}/${it.id}`] = st[`${id}/${it.id}`] || { rejected: [] });
  const link = (id, it, p) => {
    const s = stateOf(id, it), keyed = !it.paid.key && !!p.key;
    used.add(p.id); Object.assign(s, { tx: p.id, on: p.date }, p.pending ? { pending: true } : {}, keyed ? { keyed } : {});
    links.push(Object.assign({ expense: id, item: it.id, name: it.name, tx: p.id }, keyed ? { key: p.key } : {}));
  };
  const unlinked = (id, it) => booked(it) && !it.paid.tx && !stateOf(id, it).tx;
  const saidPaid = () => [].concat(...live.map(({ id, plan }) => (plan.items || []).filter(it => (it.paid || {}).settled && unlinked(id, it)).map(it => ({ id, it }))));
  const leftOn = p => p.amount - [].concat(...expenses.map(({ id, plan }) => ((plan && plan.items) || []).filter(it => it.paid && (st[`${id}/${it.id}`] || {}).tx === p.id).map(it => +it.paid.amount || 0))).reduce((x, y) => x + y, 0);
  const paidOf = (p, amount) => Object.assign({ amount, date: p.date, by: 'agent', tx: p.id }, p.key ? { key: p.key } : {});
  for (const { id, plan } of live) for (const it of plan.items || []) {
    const s = stateOf(id, it), held = s.tx && (it.paid || {}).tx !== s.tx, refused = held && refusedBy(it).includes(s.tx);
    if (held && (refused || !it.paid)) { if (!refused && !s.on) s.rejected.push(s.tx); release(s); }
    if (!it.paid) continue;
    const now = s.tx && it.paid.by === 'agent' && it.paid.tx === s.tx && byId.get(s.tx);
    if (now && now.key && now.key !== it.paid.key) refiles.push({ expense: id, item: it.id, name: it.name, tx: s.tx, key: now.key });
    if (!s.pending || !s.tx) continue;
    const p = byId.get(s.tx);
    if (p && !p.pending) delete s.pending;
    else if (!p && it.paid.by === 'agent' && it.paid.tx === s.tx && purchases.some(q => q.date >= it.paid.date)) {
      drops.push({ expense: id, item: it.id, name: it.name, tx: s.tx });
      release(s);
    } else if (!p && booked(it) && it.paid.tx === s.tx && purchases.some(q => q.date >= (s.on || it.paid.date))) {
      unlinks.push({ expense: id, item: it.id, name: it.name, tx: s.tx, keyed: !!s.keyed });
      release(s);
    }
  }
  for (const { id, it } of saidPaid()) {
    const want = +it.paid.amount, own = (it.refused || []).filter(r => near(want, r.amount, WITH_TAX) && byId.has(r.tx) && leftOn(byId.get(r.tx)) >= want * 0.9);
    if (own.length) link(id, it, byId.get(own[own.length - 1].tx));
  }
  for (const { id, plan: x } of live) {
    const items = x.items || [], rejected = new Set([].concat(...items.map(it => stateOf(id, it).rejected.concat(refusedBy(it)))));
    for (const it of items) {
      const s = stateOf(id, it);
      if (it.have) continue;
      if (it.paid) {
        if (!unlinked(id, it)) continue;
        const said = !!it.paid.settled, picked = Ex.pickOf(it), from = picked ? [picked] : said ? it.options || [] : [], stores = from.map(o => storeTest(o.store)).filter(Boolean);
        const since = [...from.map(o => o.addedAt), x.start, it.paid.date && shift(it.paid.date, -BOOKED_BEFORE_DAYS)].filter(Boolean).sort()[0] || '0000';
        const refused = said ? new Set() : rejected, cand = pools.get(id).filter(p => !used.has(p.id) && !refused.has(p.id) && !isRecurring(p, bills) && p.date >= since && near(+it.paid.amount, p.amount, WITH_TAX) && stores.some(re => re.test(norm(p.name))));
        const close = cand.filter(p => near(+it.paid.amount, p.amount, CLOSE)), fits = close.length ? close : cand;
        if (fits.length === 1) link(id, it, fits[0]);
        else if (stores.length) open.push({ id, it, s, stores, since, rejected: refused, cents: Math.round(it.paid.amount * 100) });
        continue;
      }
      const o = Ex.pickOf(it), re = o && storeTest(o.store);
      if (!o || !(+o.price > 0) || !re) continue;
      const price = +o.price * (+o.qty || +it.qty || 1), cost = Ex.costOf(x, it, price, o), want = cost.total;
      const high = cost.total > cost.base ? Math.max(want * 1.03, want + 0.5) : Math.max(price * 1.1, price + 1);
      const since = o.addedAt || x.start || '0000';
      const cand = pools.get(id).filter(p => !used.has(p.id) && !rejected.has(p.id) && !isRecurring(p, bills) && p.date >= since
        && p.amount >= price * 0.95 && p.amount <= high && re.test(norm(p.name)))
        .sort((a, b) => Math.abs(a.amount - want) - Math.abs(b.amount - want));
      if (cand.length !== 1) {
        open.push({ id, it, s, stores: [re], since, rejected, cents: Math.round(Ex.costOf(x, it, price, Object.assign({}, o, { shipping: +o.shipping || 0 })).total * 100) });
        continue;
      }
      used.add(cand[0].id); s.tx = cand[0].id; if (cand[0].pending) s.pending = true;
      matches.push({ expense: id, item: it.id, name: it.name, paid: paidOf(cand[0], cand[0].amount) });
    }
  }
  for (const fits of [z => !z.it.paid, z => !z.s.tx]) {
    const orders = purchases.filter(p => !used.has(p.id) && !isRecurring(p, bills)).map(p => {
      const c = Math.round(p.amount * 100), sets = [];
      for (const id of new Set(open.map(z => z.id))) {
        if (!pools.get(id).includes(p)) continue;
        const parts = open.filter(z => fits(z) && z.id === id && p.date >= z.since && !z.rejected.has(p.id) && z.stores.some(re => re.test(norm(p.name))));
        if (parts.length > 12) continue;
        (function walk(i, set, sum) {
          if (set.length > 1 && Math.abs(sum - c) <= Math.ceil(set.length / 2)) sets.push(set);
          for (let j = i; j < parts.length && sets.length < 2; j++) if (sum + parts[j].cents <= c + parts.length) walk(j + 1, set.concat([parts[j]]), sum + parts[j].cents);
        })(0, [], 0);
      }
      return { p, set: sets.length === 1 ? sets[0] : null };
    }).filter(f => f.set);
    for (const { p, set } of orders) {
      if (orders.some(f => f.p !== p && f.set.some(z => set.includes(z)))) continue;
      const total = set.reduce((a, z) => a + z.cents, 0), c = Math.round(p.amount * 100);
      let left = c;
      set.forEach((z, k) => {
        const share = k < set.length - 1 ? Math.round(c * z.cents / total) : left;
        left -= share;
        if (z.it.paid) { link(z.id, z.it, p); return; }
        z.s.tx = p.id; if (p.pending) z.s.pending = true;
        matches.push({ expense: z.id, item: z.it.id, name: z.it.name, paid: paidOf(p, share / 100) });
      });
      used.add(p.id);
    }
  }
  for (const { id, it } of saidPaid()) {
    const { amount, date } = it.paid;
    const [p] = pools.get(id).filter(q => !used.has(q.id) && !isRecurring(q, bills) && Math.abs(q.amount - amount) < 0.005 && daysApart(q.date, date) <= BOOKED_BEFORE_DAYS).sort((a, b) => daysApart(a.date, date) - daysApart(b.date, date));
    if (p) link(id, it, p);
  }
  return { matches, drops, refiles, links, unlinks, state: st };
}
async function matchPurchases(purchases, docs, io) {
  const expenses = Object.entries(docs).filter(([k]) => /^expenses\//.test(k)).map(([k, t]) => { try { return { id: k.slice(9), plan: JSON.parse(t).plan }; } catch (e) { return null; } }).filter(Boolean);
  if (!expenses.length || !purchases) return 0;
  const parseDoc = k => { try { return JSON.parse(docs[k] || 'null'); } catch (e) { return null; } };
  const bills = ((parseDoc('budgets/bill-list') || parseDoc('budgets/bills') || {}).bills) || [];
  const prev = await io.loadMatched();
  const { matches, drops, refiles, links, unlinks, state } = findMatches(purchases, expenses, prev, bills);
  let saved = 0;
  const landed = new Set();
  for (const id of [...new Set(matches.concat(drops, refiles, links, unlinks).map(m => m.expense))]) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const cur = await io.call('GET', `/api/data/expenses/${id}`);
      if (!cur || !cur.plan) break;
      let n = 0;
      const mine = [];
      for (const m of matches.filter(z => z.expense === id)) { const it = (cur.plan.items || []).find(z => z.id === m.item); if (it && Ex.stageOf(it) === 'picked') { it.paid = m.paid; mine.push(m); n++; } }
      for (const m of refiles.filter(z => z.expense === id)) { const it = (cur.plan.items || []).find(z => z.id === m.item); if (it && it.paid && it.paid.by === 'agent' && it.paid.tx === m.tx && it.paid.key !== m.key) { it.paid.key = m.key; n++; } }
      for (const m of drops.filter(z => z.expense === id)) { const it = (cur.plan.items || []).find(z => z.id === m.item); if (it && it.paid && it.paid.by === 'agent' && it.paid.tx === m.tx) { delete it.paid; n++; } }
      for (const m of links.filter(z => z.expense === id)) { const it = (cur.plan.items || []).find(z => z.id === m.item); if (it && booked(it) && !it.paid.tx) { it.paid.tx = m.tx; if (m.key && !it.paid.key) it.paid.key = m.key; mine.push(m); n++; } }
      for (const m of unlinks.filter(z => z.expense === id)) { const it = (cur.plan.items || []).find(z => z.id === m.item); if (it && booked(it) && it.paid.tx === m.tx) { delete it.paid.tx; if (m.keyed) delete it.paid.key; n++; } }
      if (!n) break;
      const base = cur.savedAt; cur.savedAt = new Date().toISOString();
      try { await io.call('PUT', `/api/data/expenses/${id}`, cur, { headers: base ? { 'If-Match': base } : {} }); saved += n; mine.forEach(m => landed.add(m)); break; }
      catch (e) { if (e.status !== 409) throw e; }
    }
  }
  for (const m of matches.concat(links)) if (!landed.has(m)) { const { rejected } = state[`${m.expense}/${m.item}`]; state[`${m.expense}/${m.item}`] = { rejected }; }
  await io.saveMatched(state);
  if (matches.length) io.log(`matched ${matches.length} planned purchase${matches.length === 1 ? '' : 's'}: ${matches.map(m => `${m.name} (${m.expense})`).join(', ')}`);
  if (refiles.length) io.log(`refiled ${refiles.map(m => `${m.name} (${m.expense})`).join(', ')} under ${refiles[0].key}, where its charge is`);
  if (links.length) io.log(`paid ${links.map(m => `${m.name} (${m.expense})`).join(', ')}: the charge for what you booked posted`);
  if (unlinks.length) io.log(`back to booked: ${unlinks.map(m => `${m.name} (${m.expense})`).join(', ')}: the bank dropped the pending charge`);
  if (drops.length) io.log(`unmarked ${drops.map(m => `${m.name} (${m.expense})`).join(', ')}: the bank dropped the pending charge it was matched to`);
  return saved;
}
async function markClaimedPayments(purchases, io) {
  const seen = new Map((purchases || []).filter(x => !x.pending && /^events\//.test(x.key || '')).map(x => [x.key, x.id]).reverse()), ids = new Set((purchases || []).map(x => x.id));
  if (!seen.size) return 0;
  for (let attempt = 0; attempt < 3; attempt++) {
    const cur = await io.call('GET', '/api/data/plans/events');
    if (!cur || !cur.plan) return 0;
    const done = [], linked = [];
    for (const e of cur.plan.events || []) (e.payments || []).forEach((p, k) => {
      const tx = p.claim && seen.get(EV.claimKey(e, k));
      if (!tx || (p.paid && ids.has(p.tx))) return;
      (p.paid ? linked : done).push(`${e.label} #${k + 1}`);
      Object.assign(p, { paid: true, tx });
    });
    if (!done.length && !linked.length) return 0;
    const base = cur.savedAt; cur.savedAt = new Date().toISOString();
    try { await io.call('PUT', '/api/data/plans/events', cur, { headers: base ? { 'If-Match': base } : {} }); if (done.length) io.log(`marked paid: ${done.join(', ')}`); return done.length; }
    catch (e) { if (e.status !== 409) throw e; }
  }
  return 0;
}

const REPLAN_HOUR = 4;
function replanDue(now, tried, timeZone) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: timeZone || 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(now)).map(x => [x.type, x.value]));
  const day = `${p.year}-${p.month}-${p.day}`;
  return +p.hour >= REPLAN_HOUR && day !== tried ? day : null;
}
function replanOf(P, today) {
  const p = P.periods().find(x => x.start <= today && today <= x.end), name = p && (p.label || p.id);
  if (!p) return { why: 'no budget period covers today' };
  if ((p.plans || []).some(x => x.at >= today)) return { why: `${name} was already planned today` };
  const A = P.analyzePeriod(p);
  if (A.opening.projected) return { why: `${name} has no opening cash yet` };
  return { period: p, plan: Object.assign(BU.replan(A), { auto: true }) };
}
function withPlan(doc, period, plan) {
  const out = JSON.parse(JSON.stringify(doc && doc.plan ? doc : { plan: { periods: [] } }));
  const list = out.plan.periods = out.plan.periods || [];
  let p = list.find(x => x.id === period.id);
  if (!p) { p = JSON.parse(JSON.stringify(period)); delete p.virtual; list.push(p); list.sort((a, b) => (a.start < b.start ? -1 : 1)); }
  if ((p.plans || []).some(x => x.at >= plan.at)) return null;
  p.plans = (p.plans || []).concat([plan]);
  return out;
}
async function replanToday(today, io) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const { P, docs } = await io.picture(today);
    const r = replanOf(P, today);
    if (!r.plan) return r.why;
    const cur = JSON.parse(docs['budgets/periods'] || 'null'), doc = withPlan(cur, r.period, r.plan);
    if (!doc) return `${r.period.label || r.period.id} was already planned today`;
    const base = cur && cur.savedAt;
    doc.savedAt = new Date().toISOString();
    try {
      await io.call('PUT', '/api/data/budgets/periods', doc, { headers: base ? { 'If-Match': base } : {} });
      return `re-planned ${r.period.label || r.period.id} from ${today}: $${r.plan.basis.pot.toFixed(2)} to spend`;
    } catch (e) { if (e.status !== 409) throw e; }
  }
  throw new Error('the budget kept changing while it re-planned');
}

module.exports = { findMatches, matchPurchases, markClaimedPayments, replanDue, replanToday };
