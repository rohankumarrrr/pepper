(function (root) {
'use strict';

const node = typeof module !== 'undefined' && module.exports && typeof require === 'function';
const D = node ? require('./decision.js') : root.Decision;
const clone = o => JSON.parse(JSON.stringify(o));
const round = (v, to) => Math.round(v / to) * to;

const slug = s => String(s || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'simulation';
function decisionId(title, today, taken) {
  const base = `${today.slice(0, 7)}-${slug(title)}`;
  let id = base, n = 2;
  while ((taken || []).includes(id)) id = `${base}-${n++}`;
  return id;
}
function optionKey(name, taken) {
  const words = String(name || '').replace(/[^A-Za-z0-9 ]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  let key = words.map((w, i) => (i ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w.toLowerCase())).join('') || 'option';
  if (!/^[a-z]/.test(key)) key = 'o' + key;
  let k = key, n = 2;
  while ((taken || []).includes(k)) k = key + n++;
  return k;
}

function recentAverages(actuals) {
  const rows = (actuals || []).filter(r => r.complete === true || r.complete === 'true');
  const months = [...new Set(rows.map(r => r.month))].sort().slice(-3);
  if (!months.length) return null;
  const out = {};
  for (const [k] of D.CATS) out[k] = round(rows.filter(r => months.includes(r.month) && r.cat === k).reduce((a, r) => a + (+r.actual || 0), 0) / months.length, 10);
  return { months, costs: out };
}
const zeroCosts = () => Object.fromEntries(D.CATS.map(([k]) => [k, 0]));

const VEST = {
  cliff4: { label: '4 years, 1-year cliff, then quarterly', every: 3, pcts: [0, 0, 0, 25].concat(Array(12).fill(6.25)) },
  even4: { label: '4 years, quarterly, no cliff', every: 3, pcts: Array(16).fill(6.25) },
  front3: { label: '3 years, quarterly, 40% / 35% / 25%', every: 3, pcts: Array(4).fill(10).concat(Array(4).fill(8.75), Array(4).fill(6.25)) },
  even3: { label: '3 years, quarterly, 33% / 33% / 33%', every: 3, pcts: Array(12).fill(100 / 12) },
};
const pctsMatch = (a, b) => Array.isArray(a) && a.length === b.length && a.every((x, i) => Math.abs(+x - b[i]) < 1e-6);
function vestKey(E) {
  if (!E || E.kind !== 'rsu') return null;
  for (const [k, v] of Object.entries(VEST)) if (+E.vestEveryMonths === v.every && pctsMatch(E.vestPcts, v.pcts)) return k;
  return 'custom';
}
function refreshVestKey(E) {
  if (!E || E.kind !== 'rsu') return null;
  if (!Array.isArray(E.refreshVestPcts) || !E.refreshVestPcts.length) return 'same';
  const every = +(E.refreshVestEveryMonths || E.vestEveryMonths) || 3;
  for (const [k, v] of Object.entries(VEST)) if (every === v.every && pctsMatch(E.refreshVestPcts, v.pcts)) return k;
  return 'custom';
}
function setVest(E, key) { const v = VEST[key]; if (v) { E.vestEveryMonths = v.every; E.vestPcts = v.pcts.slice(); } return E; }
function setRefreshVest(E, key) {
  if (key === 'same') { delete E.refreshVestPcts; delete E.refreshVestEveryMonths; return E; }
  const v = VEST[key];
  if (v) { E.refreshVestEveryMonths = v.every; E.refreshVestPcts = v.pcts.slice(); }
  return E;
}
function normalizeEquity(E) {
  if (!E || E.kind !== 'rsu') return E;
  if (E.refreshVestPcts == null) { delete E.refreshVestPcts; delete E.refreshVestEveryMonths; }
  else if (Array.isArray(E.refreshVestPcts) && E.refreshVestPcts.every(v => v !== '' && v != null && isFinite(+v))) E.refreshVestPcts = E.refreshVestPcts.map(Number);
  if (E.refreshVestEveryMonths == null || E.refreshVestEveryMonths === '') delete E.refreshVestEveryMonths;
  else if (isFinite(+E.refreshVestEveryMonths)) E.refreshVestEveryMonths = +E.refreshVestEveryMonths;
  return E;
}

function blankOption(today) {
  const y = +today.slice(0, 4);
  return {
    name: 'New option', start: `${y + 1}-01-15`, signOn: 0, pay: { raise: 3, levels: [{ name: 'Year 1', base: 0 }] }, equity: null,
    k401Annual: 0, matchRate: 0, matchMax: 0, afterTax: false, perks: [], office: null, moveOn: null, moveIn: {},
    expenses: { preStart: zeroCosts(), home: zeroCosts() },
  };
}
function fromPreset(key, sources, ctx) {
  const src = (sources || {})[key];
  const O = src ? clone(src.option) : blankOption(ctx.today);
  if ((!src || src.useLately) && ctx.lately) { O.expenses = O.expenses || {}; O.expenses.preStart = clone(ctx.lately); O.expenses.home = Object.assign({}, ctx.lately, { commute: (O.expenses.home || {}).commute || ctx.lately.commute || 0 }); }
  delete O.color; delete O.logo;
  if (src && src.keepBrand) { O.color = src.option.color; O.logo = src.option.logo; }
  return O;
}

function sliderCatalog(options) {
  const out = [];
  for (const [k, O] of Object.entries(options || {})) {
    const P = O.pay || {}, L = Array.isArray(P.levels) ? P.levels : [], E = O.equity, n = O.name || k;
    if (L[1] && L[1].date == null) out.push({ on: true, path: `options.${k}.pay.levels.1.after`, type: 'seg', label: `${n}: promotion to ${L[1].name || 'level 2'}`, opts: [[null, 'Never'], [1, '1 yr'], [1.5, '1.5 yrs'], [2, '2 yrs'], [3, '3 yrs']], hint: 'Years after you start. Every level after it follows its own number of years, and is off if this one is.' });
    if (E && E.kind === 'rsu') out.push({ on: true, path: `options.${k}.equity.priceGrowth`, type: 'range', min: -30, max: 30, step: 1, format: 'pctYr', label: `${n}: stock price change`, hint: 'Grants are made in dollars; this changes what each vest is worth.' });
    if (O.office) out.push({ on: true, path: `options.${k}.office.days`, type: 'range', min: 0, max: 5, step: 0.5, format: 'days', label: `${n}: office days per week`, hint: 'Sets the commute, free lunches and subway rides.' });
    out.push({ on: !E || E.kind !== 'rsu', path: `options.${k}.pay.raise`, type: 'range', min: 0, max: 10, step: 0.5, format: 'pctYr', label: `${n}: raises`, hint: 'Each year on the anniversary of reaching a level.' });
  }
  return out;
}

function buildDecision(form, ctx, previous) {
  const T = (ctx.template && ctx.template.plan && ctx.template.plan.global) || {};
  const prevG = (previous && previous.plan && previous.plan.global) || {};
  const options = {};
  for (const { key, option } of form.options) {
    const o = clone(option);
    normalizeEquity(o.equity);
    options[key] = o;
  }
  const own = Object.assign({}, ctx.baseGlobal || {});
  for (const k of ['asOf', 'cash', 'roth', 'brokerage', 'k401', 'q4Monthly', 'q4Events', 'horizon', 'birthYear', 'startFrom']) delete own[k];
  const global = Object.assign({}, clone(T), clone(own), clone(prevG), {
    asOf: ctx.today, horizon: +form.horizon, birthYear: +ctx.birthYear,
    cash: +(ctx.start || {}).cash || 0, roth: +(ctx.start || {}).roth || 0, brokerage: +(ctx.start || {}).brokerage || 0, k401: +(ctx.start || {}).k401 || 0,
    q4Monthly: prevG.q4Monthly != null ? prevG.q4Monthly : D.sumCats(((form.options[0] || {}).option || {}).expenses ? form.options[0].option.expenses.preStart || form.options[0].option.expenses.home || {} : {}),
    q4Events: [], startFrom: prevG.startFrom || 'plan',
  });
  const catalog = sliderCatalog(options), known = new Set(catalog.map(s => s.path)), gone = l => /^options\./.test(l.path) && !options[l.path.split('.')[1]];
  const handMade = ((previous && previous.levers) || []).filter(l => !known.has(l.path) && !gone(l)), chosen = new Set(form.sliders || catalog.filter(s => s.on).map(s => s.path));
  return Object.assign({}, previous ? clone(previous) : {}, {
    title: form.title, kind: form.kind || (previous && previous.kind) || 'Job offer',
    crumb: form.options.map(o => o.option.name).join(' vs. '), summary: form.summary || '',
    plan: { version: 2, global, options, events: [], scorecard: { factors: (form.factors || []).filter(f => f.name) } },
    levers: handMade.concat(catalog.filter(s => chosen.has(s.path)).map(({ on, ...s }) => s)),
    locked: (previous && previous.locked) || {}, sources: (previous && previous.sources) || [],
  });
}
function toForm(doc, entry) {
  const P = doc.plan || {};
  return {
    title: doc.title || (entry && entry.title) || '', summary: doc.summary || (entry && entry.summary) || '', kind: doc.kind || (entry && entry.kind) || 'Job offer',
    horizon: +(P.global || {}).horizon || +(doc.horizon || 0) || new Date().getFullYear() + 5,
    options: Object.entries(P.options || {}).map(([key, option]) => ({ key, option: clone(option) })),
    factors: clone((P.scorecard || {}).factors || []),
    sliders: (doc.levers || []).map(l => l.path),
  };
}
function check(doc) {
  const errs = D.validate(D.normalize(doc.plan));
  if (!String(doc.title || '').trim()) errs.unshift('Give the simulation a title.');
  return errs;
}

const api = { slug, decisionId, optionKey, recentAverages, zeroCosts, VEST, vestKey, refreshVestKey, setVest, setRefreshVest, normalizeEquity, blankOption, fromPreset, sliderCatalog, buildDecision, toForm, check };
if (node) module.exports = api; else root.Simulation = api;
})(typeof window !== 'undefined' ? window : globalThis);
