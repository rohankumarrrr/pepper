(function (root) {
'use strict';

const node = typeof module !== 'undefined' && module.exports && typeof require === 'function';
const Budget = node ? require('./budget.js') : root.Budget, Decision = node ? require('./decision.js') : root.Decision;
const r2 = v => Math.round(v * 100) / 100;
const ymAdd = (ym, n) => { const i = +ym.slice(0, 4) * 12 + +ym.slice(5, 7) - 1 + n; return `${Math.floor(i / 12)}-${String(i % 12 + 1).padStart(2, '0')}`; };
const ymOfI = i => `${Math.floor(i / 12)}-${String(i % 12 + 1).padStart(2, '0')}`;
const daysIn = ym => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate();
const short = s => String(s || '').replace(/\s*\([^)]*\)\s*$/, '').trim();

const LIVING = 'Living costs', ONE_TIME = Budget.BUCKET_LABELS.events, BUSINESS = Budget.BUCKET_LABELS.business, LOANS = Budget.BUCKET_LABELS.debt;
const groupOf = cat => (cat === 'events' ? ONE_TIME : cat === 'business' ? BUSINESS : cat === 'debt' ? LOANS : LIVING);
const INCOME = [['pay', 'Pay'], ['signOn', 'Sign-on bonus'], ['bonus', 'Bonus'], ['stock', 'Stock sold at vest'], ['interest', 'Interest'], ['refund', 'Tax refund'], ['other', 'Other money in']];
const refundOr = label => (/tax\b.*\brefund|refund\b.*\btax/i.test(label) ? 'refund' : 'other');

function part(src) {
  const p = { src, inl: [], out: [], by: { in: {}, out: {} } };
  p.in = (label, v, kind) => { if (put(p.inl, label, v, src)) add(p.by.in, kind, v); };
  p.spend = (label, v, cat) => { if (put(p.out, label, v, src)) add(p.by.out, cat, v); };
  return p;
}
function put(lines, label, v, src) {
  v = +v || 0;
  if (Math.abs(v) < 0.005) return false;
  const l = lines.find(x => x.label === label);
  if (l) l.amount += v; else lines.push({ label, amount: v, src });
  return true;
}
const add = (o, k, v) => { o[k] = (o[k] || 0) + (+v || 0); };
const incomeOf = (p, m) => {
  p.in(m.payFrom && m.payFrom.length ? `Pay, ${m.payFrom.join(' and ')}` : 'Pay', m.pay, 'pay');
  p.in('Interest', m.interest, 'interest'); p.in('Tax refund', m.refund, 'refund'); p.in('Other money in', m.other, 'other');
};
const spendOf = (p, byCat) => { for (const [cat, v] of Object.entries(byCat || {})) p.spend(groupOf(cat), v, cat); };

function fromBanks(ym, I) {
  const rows = (I.actuals || []).filter(r => r.month === ym), inc = (I.income || {})[ym];
  if (!rows.length && !inc) return null;
  const p = part('actual');
  const byCat = {};
  for (const r of rows) add(byCat, r.cat, r.actual);
  spendOf(p, byCat);
  if (inc) incomeOf(p, inc);
  p.complete = rows.some(r => r.complete === true || r.complete === 'true');
  return p;
}
function fromHistory(m) {
  const p = part('actual');
  spendOf(p, m.spend);
  incomeOf(p, m.income || {});
  p.complete = true;
  return p;
}
function fromForecast(x) {
  const p = part('plan');
  const by = Object.assign({}, x.livingBy || {}), spread = Object.values(by).reduce((a, v) => a + v, 0);
  if (Math.abs((+x.living || 0) - spread) >= 0.01) add(by, 'other', (+x.living || 0) - spread);
  const rest = [];
  for (const e of x.events || []) {
    const a = +e.amount || 0, id = String(e.id || '');
    if (e.kind === 'invest' || e.kind === 'sale') continue;
    if (e.kind === 'bill') add(by, id.split(':')[0] || 'other', -a);
    else if (/:payback$/.test(id)) rest.push(['out', `Paid back by ${String(e.label).split(':')[0]}`, -a, 'events']);
    else if (a < 0) rest.push(['out', short(e.label), -a, 'events']);
    else rest.push(['in', short(e.label), a, /^pay-/.test(id) ? 'pay' : /^vest-/.test(id) || e.kind === 'vest' ? 'stock' : refundOr(e.label)]);
  }
  for (const [cat, v] of Object.entries(by)) p.spend(groupOf(cat), v, cat);
  for (const [dir, label, v, k] of rest) (dir === 'in' ? p.in : p.spend)(label, v, k);
  p.in('Interest', x.interest, 'interest');
  return p;
}
function fromModel(r, o) {
  const p = part('plan'), k = o.share == null ? 1 : o.share, R = Decision.monthRates(r), t = R.reg, tl = R.lump;
  p.in(o.name ? `Pay, ${o.name}` : 'Pay', k * ((r.salary + (r.perkWages || 0)) * (1 - t) - (r.k401 || 0) - (r.premiums || 0) - (r.hsa || 0) + (r.perkCommute || 0)), 'pay');
  p.in('Sign-on bonus', k * (r.signOn * (1 - tl) + (r.perkOneTime || 0) - (r.perkBack || 0)), 'signOn');
  p.in(o.name ? `Paid back by ${o.name}` : 'Paid back through pay', k * (r.perkBack || 0), 'pay');
  p.in('Bonus', k * r.bonus * (1 - tl), 'bonus');
  if (!o.hold) p.in('Stock sold at vest', k * r.rsu * (1 - tl), 'stock');
  p.in('Interest', k * (r.interest || 0), 'interest');
  const living = k * (r.handoff ? r.flowLiving : r.living), by = r.livingBy || {}, tot = Object.values(by).reduce((a, v) => a + v, 0);
  if (tot > 0) for (const [cat, v] of Object.entries(by)) p.spend(groupOf(cat), living * v / tot, cat);
  else p.spend(LIVING, living, 'other');
  p.spend('Moving in', k * (r.moveIn || 0), 'events');
  for (const e of (r.handoff ? r.flowEventList : r.events) || []) { const a = k * (+e.amount || 0); if (a > 0) p.in(short(e.label), a, refundOr(e.label)); else p.spend(short(e.label), -a, 'events'); }
  return p;
}

function months(I) {
  const today = I.today, cur = today.slice(0, 7), F = I.forecast || null, M = I.model || null;
  const hist = (I.history && I.history.months) || {};
  const fm = new Map(((F && F.months) || []).map(x => [x.ym, x]));
  const rows = new Map(((M && M.rows) || []).filter(r => !r.lead).map(r => [ymOfI(r.i), r]));
  const known = Object.keys(hist).concat((I.actuals || []).map(r => r.month), Object.keys(I.income || {})).filter(ym => /^\d{4}-\d{2}$/.test(ym)).sort();
  const first = known[0] && known[0] < cur ? known[0] : cur;
  const lastPlanned = [...fm.keys(), ...rows.keys(), cur].sort().pop();
  const from = `${first.slice(0, 4)}-01`, to = `${lastPlanned.slice(0, 4)}-12`;
  const fEnd = F ? F.until : null, fCut = fEnd && fEnd.slice(8) !== '01' ? fEnd.slice(0, 7) : null;
  const planned = ym => {
    const x = fm.get(ym), r = rows.get(ym);
    if (r && r.handoff) return [x ? fromForecast(x) : null, fromModel(r, M)].filter(Boolean);
    if (x && ym === fCut && r) return [fromForecast(x), fromModel(r, Object.assign({}, M, { share: (daysIn(ym) - +fEnd.slice(8) + 1) / daysIn(ym) }))];
    if (x) return [fromForecast(x)];
    if (r) return [fromModel(r, M)];
    return [];
  };
  const out = [];
  for (let ym = from; ym <= to; ym = ymAdd(ym, 1)) {
    let parts = [], kind = 'plan', source = 'plan', partial = false;
    if (ym <= cur) {
      const h = hist[ym] ? fromHistory(hist[ym]) : null, c = h ? null : fromBanks(ym, I);
      if (h || c) parts.push(h || c);
      source = h ? 'app' : c ? 'feed' : null;
      kind = ym === cur ? 'current' : parts.length ? 'actual' : 'none';
      partial = ym < cur && !!c && !c.complete;
    }
    if (ym === cur) {
      const x = fm.get(ym), r = rows.get(ym);
      if (x) parts.push(fromForecast(x));
      else if (r) parts.push(fromModel(r, Object.assign({}, M, { share: (daysIn(ym) - +today.slice(8) + 1) / daysIn(ym) })));
    }
    if (ym > cur) { parts = planned(ym); if (!parts.length) { kind = 'none'; source = null; } }
    const sum = (key, src) => r2(parts.filter(p => !src || p.src === src).reduce((a, p) => a + p[key].reduce((b, l) => b + l.amount, 0), 0));
    const income = { actual: sum('inl', 'actual'), plan: sum('inl', 'plan') }, burn = { actual: sum('out', 'actual'), plan: sum('out', 'plan') };
    income.total = r2(income.actual + income.plan); burn.total = r2(burn.actual + burn.plan);
    const lines = key => [].concat(...parts.map(p => p[key])).map(l => Object.assign({}, l, { amount: r2(l.amount) })).filter(l => Math.abs(l.amount) >= 0.5);
    const byOf = (dir, src) => { const o = {}; for (const p of parts.filter(q => q.src === src)) for (const [k, v] of Object.entries(p.by[dir])) add(o, k, v); for (const k of Object.keys(o)) { o[k] = r2(o[k]); if (Math.abs(o[k]) < 0.5) delete o[k]; } return o; };
    out.push({ ym, kind, source, partial, income, burn, net: r2(income.total - burn.total), inl: lines('inl'), out: lines('out'),
      by: { out: { actual: byOf('out', 'actual'), plan: byOf('out', 'plan') }, in: { actual: byOf('in', 'actual'), plan: byOf('in', 'plan') } } });
  }
  return { from, to, cur, through: I.through || null, months: out };
}

const api = { months, INCOME, LIVING, ONE_TIME, BUSINESS, LOANS };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Flows = api;
})(typeof window !== 'undefined' ? window : globalThis);
