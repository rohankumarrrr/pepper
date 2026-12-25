(function () {
'use strict';
const D = window.Decision;
const { $, $$, esc, usd, usdK, sgn, pct, drawChart, tipRow, optionStyles, scrollCue, detToggle, detClass, journal } = window.Kit;
const ID = window.Kit.site.shown();

let DOC = null, DEFAULTS = null, plan = null, R = null, ST = {}, KEYS = [], LEVERS = [];
let ledgerKey = null, costsKey = null;
let base = null, canSave = false, dirty = false, saving = false, savePending = false, saveTimer = null;
let shared = null, changes = 0;

const getIn = (obj, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
function setIn(obj, path, v) { const ks = path.split('.'); let o = obj; for (let i = 0; i < ks.length - 1; i++) { if (o[ks[i]] == null) o[ks[i]] = {}; o = o[ks[i]]; } o[ks[ks.length - 1]] = v; }
function mergeDeep(b, saved) {
  if (Array.isArray(saved)) return D.clone(saved);
  if (saved && typeof saved === 'object' && b && typeof b === 'object' && !Array.isArray(b)) {
    const out = D.clone(b);
    for (const k of Object.keys(saved)) out[k] = k in b ? mergeDeep(b[k], saved[k]) : D.clone(saved[k]);
    return out;
  }
  return saved === undefined ? b : saved;
}
const monthName = s => { const p = String(s).split('-').map(Number); return D.MONTHS[p[1] - 1] + ' ' + p[0]; };
const STALE_START_DAYS = 7;
const dateName = s => { const d = D.parseD(s); return `${D.MONTHS[d.m - 1]} ${d.d}, ${d.y}`; };
const H = () => D.effectiveHorizon(plan);
const solo = () => KEYS.length === 1;
const nm = k => plan.options[k].name;
const head = k => `<span class="th-off">${ST[k].mark}${esc(nm(k))}</span>`;
const title = k => `${ST[k].mark}${esc(nm(k))}`;
const who = k => `<b class="who" style="color:${ST[k].ink}">${esc(nm(k))}</b>`;
const city = k => D.cityOf(plan.options[k]).name;
const cities = keys => list([...new Set(keys.map(city))]);
const moves = k => !!D.moveMonth(plan.options[k]);
const cashGoalOf = k => { const st = plan.global.strategy; return st.cashMode === 'fixed' ? 'your fixed amount' : `${+st.cashMonths} month${+st.cashMonths === 1 ? '' : 's'} of ${moves(k) ? city(k) : 'home'} costs`; };
const list = a => a.length < 3 ? a.join(' and ') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
const ICON = {
  warn: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.6 15 14H1L8 1.6Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M8 6.2v3.4M8 11.6v.1" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
  ok: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5 6.5 12 13 4.5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  info: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.4" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 7.3v4M8 4.9v.1" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
  help: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.3"/><path d="M6.3 6.3a1.8 1.8 0 0 1 3.5.5c0 1.2-1.8 1.5-1.8 2.6M8 11.4v.1"/></svg>',
};
const chip = (kind, html, icon) => `<li class="${kind}">${ICON[icon || (kind === 'warn' ? 'warn' : 'info')]}<span>${html}</span></li>`;
const LOCK = '<svg viewBox="0 0 12 12" aria-hidden="true"><rect x="2" y="5.2" width="8" height="5.6" rx="1.4" fill="currentColor"/><path d="M4 5.2V4a2 2 0 0 1 4 0v1.2" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>';
const FORMATS = {
  usd: v => usd(+v), usdK: v => usdK(+v), pct: v => v + '%', raise: v => (+v ? v + '% / yr' : 'Flat'),
  pctYr: v => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v) + '% / yr',
  days: v => (+v === 1 ? '1 day' : v + ' days') + ' / week', years: v => (v == null ? 'Off' : v + ' yrs'),
  month: v => (v ? monthName(v) : 'Never'), date: v => dateName(v), number: v => String(v),
};
const locked = path => (DOC.locked || {})[path];
function applyLocks() { for (const p of Object.keys(DOC.locked || {})) { const v = getIn(DEFAULTS, p); if (v !== undefined) setIn(plan, p, D.clone(v)); } }

function dataLever(L) {
  const id = 'lv-' + L.path.replace(/[^a-zA-Z0-9]+/g, '-');
  const fmt = FORMATS[L.format] || (L.type === 'seg' || L.type === 'select' ? v => { const o = (L.opts || []).find(x => JSON.stringify(x[0]) === JSON.stringify(v == null ? null : v)); return o ? o[1] : ''; } : v => String(v));
  return Object.assign({}, L, { id, fmt });
}
function buildLevers() {
  const G = DEFAULTS.global, y0 = D.parseD(G.asOf).y + 1, groups = [], hMax = +((plan && plan.global.horizonMax) || G.horizonMax) || y0 + 13;
  groups.push({ group: 'Timeline', items: [{ id: 'lv-horizon', path: 'global.horizon', type: 'range', min: y0 + 2, max: hMax, step: 1, label: 'Compare through', fmt: v => 'Dec ' + v, hint: 'December of any year in the range. Everything stops here, including promotions and grants: anything dated after it is left out of the comparison.' },
    { id: 'lv-fire', path: 'global.fire.multiple', type: 'range', min: 15, max: 40, step: 1, label: 'FIRE at', fmt: v => `${v}× a year’s spending`, hint: 'Financial independence: when your savings (cash, taxable, Roth, 401(k)) reach this many years of living costs. 25× is the 4% rule; 33× is about 3%. Shown as a point on the chart, or when you’re on pace for it if that’s after the window.' }] });
  for (const k of KEYS) {
    const O = DEFAULTS.options[k], items = [];
    if (O.moveOn && O.moveOn !== 'start') items.push({ id: `lv-${k}-move`, path: `options.${k}.moveOn`, type: 'month', min: D.ymStr(D.ymOf(G.asOf) + 1), max: (y0 + 5) + '-12', label: `Move to ${city(k)}`, fmt: v => monthName(v), hint: `You live at home until then. ${city(k)} rent, move-in costs and ${city(k)} income tax start that month.` });
    for (const L of (DOC.levers || []).filter(l => !l.group && l.path.indexOf(`options.${k}.`) === 0)) items.push(dataLever(L));
    if (O.housing) items.push(...housingLevers(`options.${k}.housing`, [k], y0));
    if (items.length) groups.push({ group: O.name, key: k, items });
  }
  const named = {};
  for (const L of (DOC.levers || []).filter(l => l.group)) (named[L.group] = named[L.group] || []).push(dataLever(L));
  for (const [g, items] of Object.entries(named)) groups.push({ group: g, items });
  const sharing = KEYS.filter(k => !DEFAULTS.options[k].housing);
  if (G.housing && G.housing.rents && sharing.length) groups.push({ group: `Housing, ${sharing.length === KEYS.length ? 'every option' : list(sharing.map(nm))}`, items: housingLevers('global.housing', sharing, y0) });
  groups.push({ group: 'Savings strategy, every option', items: [
    { id: 'lv-cashmode', path: 'global.strategy.cashMode', type: 'seg', opts: [['months', 'Months of costs'], ['fixed', 'Fixed amount']], label: 'Cash to hold first', fmt: () => cashTargetLabel(), hint: 'Savings fill this cash buffer before anything is invested. Months of costs uses each option’s city living costs (home costs for an option that stays home), so the target rises with rent.' },
    { id: 'lv-cashmonths', path: 'global.strategy.cashMonths', type: 'range', min: 0, max: 24, step: 1, label: 'Months of costs', fmt: v => (+v ? v + (+v === 1 ? ' month' : ' months') : 'No buffer'), showIf: st => st.cashMode !== 'fixed', hint: '12 months is a year of runway.' },
    { id: 'lv-cashfixed', path: 'global.strategy.cashFixed', type: 'range', min: 0, max: 200000, step: 5000, label: 'Cash amount', fmt: v => usdK(+v), showIf: st => st.cashMode === 'fixed', hint: 'A flat target that doesn’t rise with rent.' },
    { id: 'lv-retire', path: 'global.strategy.retire', type: 'seg', opts: [['pct', '% of pay'], ['max', 'Max out'], ['base', '401(k) + IRA']], label: 'Retirement savings', fmt: () => '', hint: '% of pay: a share of total pay goes to retirement, topped up with after-tax 401(k) contributions converted to Roth where the plan allows them. Max out: fills the 401(k)’s yearly limit. 401(k) + IRA: only the pre-tax 401(k), the match and the Roth IRA.' },
    { id: 'lv-retpct', path: 'global.strategy.retirePct', type: 'range', min: 5, max: 40, step: 1, label: 'Share of total pay', fmt: v => v + '%', showIf: st => st.retire === 'pct', hint: 'Counts the pre-tax 401(k), the employer match and the Roth IRA; after-tax contributions make up the rest.' },
    { id: 'lv-surplus', path: 'global.strategy.surplus', type: 'seg', opts: [['taxable', 'Taxable brokerage'], ['cash', 'Keep in cash']], label: 'Above the cash target', fmt: () => '', hint: 'Where savings go once the buffer is full and retirement is covered.' },
    { id: 'lv-pause', path: 'global.strategy.pauseNegative', type: 'seg', opts: [['off', 'Keep contributing'], ['on', 'Pause']], label: 'While cash is negative', fmt: () => '', hint: 'Pause skips the pre-tax 401(k) and IRA contributions in any month that starts with negative cash. Skipped amounts aren’t made up later.' },
  ] });
  groups.push({ group: 'Returns, every option', items: [
    { id: 'lv-ret', path: 'global.investReturn', type: 'range', min: 0, max: 10, step: 0.5, label: 'Investment return', fmt: v => v + '% / yr', hint: 'Total return on the Roth IRA, 401(k) and taxable brokerage.' },
    { id: 'lv-apy', path: 'global.cashApy', type: 'range', min: 0, max: 5, step: 0.25, label: 'Cash yield', fmt: v => v + '% APY', hint: 'On positive cash balances, taxed as ordinary income.' },
  ] });
  return groups;
}
function housingLevers(path, keys, y0) {
  const id = path === 'global.housing' ? 'lv' : 'lv-' + keys[0], where = cities(keys), owner = () => (path === 'global.housing' ? plan.global : plan.options[keys[0]]);
  return [
    { id: `${id}-apt`, path: `${path}.type`, type: 'seg', opts: D.APT_TYPES.filter(([t]) => t in getIn(DEFAULTS, path).rents), label: 'Apartment', fmt: () => usd(D.housingRent(owner(), y0)) + '/mo in ' + y0, hint: `Rent for your share, with utilities, in ${keys.length === 1 ? 'its' : 'every option’s'} ${where} months. Choosing a type sets a typical roommate count, which you can change.` },
    { id: `${id}-roommates`, path: `${path}.roommates`, type: 'seg', opts: [[0, 'Alone'], [1, '1'], [2, '2'], [3, '3']], label: 'Roommates', fmt: v => (+v ? 'split ' + (+v + 1) + ' ways' : 'living alone'), hint: 'Rent and utilities are split evenly.' },
    { id: `${id}-rentg`, path: `${path}.growth`, type: 'range', min: 0, max: 10, step: 0.5, label: 'Rent growth', fmt: v => v + '% / yr', hint: 'Yearly increase from the listed rents.' },
  ];
}
function cashTargetLabel() {
  const st = plan.global.strategy;
  if (st.cashMode === 'fixed') return usdK(+st.cashFixed);
  if (!R || R.problems.length) return '';
  const y = Math.min(D.parseD(plan.global.asOf).y + 2, H());
  return '≈ ' + usdK(D.cashTarget(R.plan, KEYS[0], y)) + ' in ' + y;
}
const SK = window.SimKit;
const segVal = SK.segVal;
const GROUPS_KEY = 'ledger-levers:' + ID;
const monthIn = d => (d.type === 'month' ? Object.assign({}, d, { min: D.ymOf(d.min), max: D.ymOf(d.max) }) : d);
function renderLevers() {
  SK.renderLevers($('#levers'), LEVERS.map(g => Object.assign({}, g, { mark: g.key ? ST[g.key].mark : '', items: g.items.map(monthIn) })), GROUPS_KEY);
  syncLevers();
}
function syncLevers(except) {
  const changed = SK.syncLevers(LEVERS, {
    get: d => getIn(plan, d.path), base: d => getIn(DEFAULTS, d.path), except,
    hidden: d => !!(d.showIf && !d.showIf(plan.global.strategy)),
    toInput: (d, v) => (d.type === 'month' ? D.ymOf(v) : d.type === 'select' ? segVal(v) : v),
  });
  $('#mod-count').innerHTML = SK.changedNote(changed);
  $('#mod-count-m').textContent = changed ? changed + ' changed' : '';
}

function firstFullYear(O) { const d = D.parseD(O.start); return d.y + (d.m > 1 || d.d > 15 ? 1 : 0); }
function compute() {
  applyLocks();
  const p = D.normalize(plan), blocked = problems => { R = { problems, plan: p }; };
  try { work(p, blocked); } catch (e) { console.error(ID, e); blocked([window.PepperState.reasonOf(e)]); }
}
function work(p, blocked) {
  if (shared && !shared.archived) p.bills = shared.S.billsRaw;
  const H = shared && window.PepperState.handoffFor(shared.S, { id: ID }, p, sharedEvents());
  if (H) p.handoff = H;
  const problems = D.validate(p);
  if (problems.length) return blocked(problems);
  R = Object.assign(D.compare(p), { plan: p, problems });
  R.fire = {}; for (const k of KEYS) R.fire[k] = D.fireOf(p, k, R.sims[k]);
  R.leader = R.ranking[0]; R.runner = R.ranking[1] || null;
  R.eq = {};
  for (const k of KEYS) { const E = p.options[k].equity; if (E && E.kind === 'options') R.eq[k] = D.optionsEquity(p, R.sims[k], R.sims[R.ranking.find(x => x !== k) || k]); }
  R.drivers = R.runner ? D.gapDrivers(R.sims[R.leader], R.sims[R.runner]) : null;
  R.at59 = {}; for (const k of KEYS) R.at59[k] = D.projectAfterTax(R.sims[k], p, 59);
  R.score = D.scorecard(p.scorecard, KEYS);
  R.year = Math.min(R.horizon, Math.max(...KEYS.map(k => firstFullYear(p.options[k]))));
  R.goal = D.savingsYear(R.sims[R.leader], D.parseD(p.options[R.leader].start).y);
}

function renderProblems() {
  const el = $('#problems');
  el.hidden = !R.problems.length;
  el.innerHTML = R.problems.length ? `<div class="card"><div class="card-head"><div><h2>This decision can’t be calculated yet</h2><p>Fix these with Edit simulation (or the inputs below), then reload.</p></div></div><ul class="notes attn">${R.problems.map(t => chip('warn', esc(t))).join('')}</ul></div>` : '';
  for (const id of ['#hero', '#panel-overview', '#panel-ledger', '#panel-equity', '#panel-score']) $(id).classList.toggle('blocked', !!R.problems.length);
}

const kpi = SK.kpi;
function renderHero() {
  if (solo()) return renderSoloHero();
  const h = R.horizon, L = R.leader, N = R.runner, gap = R.sims[L].end.nw - R.sims[N].end.nw;
  const anyOptions = Object.keys(R.eq).length;
  const rest = KEYS.length > 2 ? ', the next best' : '';
  const lede = gap >= 10000
    ? `${who(L)} leaves you <span class="num">${usd(gap)}</span> richer than ${who(N)}${rest}, by December ${h}.`
    : `It’s close: ${who(L)} is ahead of ${who(N)} by only <span class="num">${usd(gap)}</span> in December ${h}.`;
  const cond = anyOptions ? ` <span class="cond">Stock options count at $0 here; the Equity tab puts a value on them.</span>` : '';
  const y = R.year;
  const BK = window.Blocks;
  if (!BK) {
    const cards = KEYS.map(k => kpi(`${ST[k].mark}${esc(nm(k))} net worth`, usd(R.sims[k].end.nw), `December ${h}`));
    $('#hero').innerHTML = `<p class="lede">${lede}${cond}</p><div class="kpis" data-n="${cards.length}">${cards.join('')}</div>`;
    return;
  }
  const mini = (label, value, sub) => `<div class="mini"><p class="mini-l">${label}</p><b>${value}</b>${sub ? `<small>${sub}</small>` : ''}</div>`;
  $('#hero').innerHTML = `<section class="card mod lead d-hero" style="--h:var(--c-plan)"><div class="b-hero-top">
      ${BK.hero({ label: `${ST[L].mark}${esc(nm(L))} leads, December ${h}`, value: BK.money(gap, { sign: true }), delta: BK.delta(gap >= 10000 ? 'good' : 'flat', null, gap >= 10000 ? `richer than ${esc(nm(N))}${rest}` : `close to ${esc(nm(N))}${rest}`), info: anyOptions ? 'Stock options count at $0 here; the Equity tab puts a value on them.' : '' })}
      <div class="minis d-side">${KEYS.map(k => mini(`${ST[k].mark}${esc(nm(k))}`, BK.money(R.sims[k].end.nw), `net worth, Dec ${h}`)).join('')}</div></div></section>`;
}

function renderSoloHero() {
  const h = R.horizon, k = KEYS[0], s = R.sims[k], G = R.goal;
  const hit = s.targetHitI != null ? D.monthLabel(s.targetHitI) : null;
  const lede = `${who(k)} leaves you with <span class="num">${usd(s.end.nw)}</span> in net worth by December ${h}.${G ? ` Your ${G.year} goal is <span class="num">${usd(G.cash)}</span> cash on Dec 31, on the way to ${usd(G.target)} (${cashGoalOf(k)})${hit ? `, full in ${hit}` : ''}.` : ''}`;
  const BK = window.Blocks;
  if (!BK) {
    const cards = [kpi(`${ST[k].mark}Net worth`, usd(s.end.nw), `December ${h}`)];
    $('#hero').innerHTML = `<p class="lede">${lede}</p><div class="kpis" data-n="${cards.length}">${cards.join('')}</div>`;
    return;
  }
  const mini = (label, value, sub) => `<div class="mini"><p class="mini-l">${label}</p><b>${value}</b>${sub ? `<small>${sub}</small>` : ''}</div>`;
  const pct = G && G.target > 0 ? G.cash / G.target : null;
  const F = R.fire[k];
  const fireMini = F.i == null ? mini('FIRE', `Not by ${F.until}`, `${F.multiple}× a year’s spending`)
    : mini(F.inWindow ? 'FIRE' : 'On pace for FIRE', `${F.inWindow ? '' : 'by '}${F.label}`, `${F.age != null ? `at ${F.age} · ` : ''}${usdK(F.target)}, ${F.multiple}× spending`);
  $('#hero').innerHTML = `<section class="card mod lead d-hero" style="--h:var(--c-plan)"><div class="b-hero-top">
      ${BK.hero({ label: `${ST[k].mark}${esc(nm(k))}: net worth, Dec ${h}`, value: BK.money(s.end.nw), delta: hit ? BK.delta('good', null, `Cash goal full in ${hit}`) : BK.delta('bad', null, `Cash goal not full by ${h}`) })}
      ${G ? `<div class="d-side">${BK.ring({ pct: Math.min(1, pct), size: 76, stroke: 6, tone: hit ? 'good' : 'bad', inner: `<b class="ring-mid">${Math.round(pct * 100)}%</b><small>Dec ${G.year}</small>`, label: `${Math.round(pct * 100)}% of the cash goal by Dec 31, ${G.year}` })}
        <div class="minis">${mini(`Cash, Dec 31, ${G.year}`, BK.money(G.cash), `your ${G.year} goal`)}${mini('Cash goal', BK.money(G.target), cashGoalOf(k))}${mini(`Into taxable, ${G.year}`, G.toTaxable >= 1 ? `${usd(G.taxablePerMonth)}/mo` : '$0', G.toTaxable >= 1 ? `from ${D.monthLabel(G.taxableFromI)}` : 'cash goal first')}${fireMini}</div></div>` : ''}
    </div></section>`;
}
function afterCashGoal(k) {
  const st = plan.global.strategy, rest = st.surplus === 'cash' ? 'stays in cash' : 'goes to taxable';
  if (!plan.options[k].afterTax || st.retire === 'base') return `then the rest ${rest}`;
  return `then ${st.retire === 'max' ? 'the after-tax 401(k) fills to its yearly limit' : `the after-tax 401(k) brings retirement to ${+st.retirePct || 0}% of pay`}, and the rest ${rest}`;
}
function iraText(s) {
  const runs = [];
  for (const a of s.annual.filter(x => x.ira >= 1)) {
    const r = runs[runs.length - 1];
    if (r && r.route.kind === a.iraRoute.kind) r.to = a.year; else runs.push({ route: a.iraRoute, from: a.year, to: a.year });
  }
  return runs.map(r => `${r.route.label}, ${r.from}${r.to > r.from ? `–${r.to}` : ''}: ${r.route.why} ${r.route.steps}`).join(' ');
}
function savingsTable(k) {
  const s = R.sims[k];
  const det = parts => { const p = parts.filter(Boolean); return p.length ? `<div class="det">${p.map(x => `<span>${x}</span>`).join('')}</div>` : ''; };
  const rows = s.annual.map(a => {
    const Y = D.savingsYear(s, a.year);
    const retire = a.k401 + a.match + a.ira + a.mega + (a.hsa || 0) + (a.hsaEr || 0);
    return `<tr><td class="yr">${a.year}</td>
      <td class="r"><span class="big">${usd(a.target)}</span></td>
      <td class="r"><span class="big">${usd(a.end.cash)}</span>${det([a.end.cash >= a.target - 0.5 ? 'full' : ''])}</td>
      <td class="r"><span class="big">${usd(retire)}</span>${det([`401(k) ${usd(a.k401)}`, a.match ? `Match ${usd(a.match)}` : '', a.ira ? `${a.iraRoute.label} ${usd(a.ira)}` : '', a.hsa || a.hsaEr ? `HSA ${usd(a.hsa + a.hsaEr)}` : '', a.mega ? `After-tax ${usd(a.mega)}` : ''])}</td>
      <td class="r">${a.toTaxable >= 1 ? `<span class="big">${usd(a.toTaxable)}</span>${det([`${usd(Y.taxablePerMonth)}/mo from ${D.MONTHS[D.mOf(Y.taxableFromI) - 1]}`])}` : '<span class="muted">—</span>'}</td></tr>`;
  }).join('');
  return `<table class="tbl savings" data-ph-pick="row" data-ph-key="savings"><thead><tr><th>Year</th><th class="r">Cash goal</th><th class="r">Cash, Dec 31</th><th class="r">Retirement</th><th class="r">Into taxable</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function milestones(k) {
  const s = R.sims[k], first = s.rows[0].i, out = [];
  const add = (i, short, long) => {
    if (i <= first || !s.rows.some(r => r.i === i)) return;
    const m = out.find(x => x.i === i);
    if (m) { m.short += ' · ' + short; m.long += '; ' + long; } else out.push({ i, short, long });
  };
  if (s.moveI != null) add(s.moveI, city(k), `moves to ${city(k)}`);
  for (const L of s.levels.slice(1)) add(D.ymOf(L.date), L.name.length <= 10 ? L.name : 'Raise', L.name.length <= 10 ? L.name + ' starts' : L.name);
  const E = R.plan.options[k].equity;
  if (E && E.kind === 'options') add(s.startI + (+E.cliffMonths || 0), 'Cliff', 'option cliff');
  const F = R.fire[k];
  if (F.inWindow) add(F.i, 'FIRE', `FIRE: savings reach ${F.multiple}× a year’s spending (${usd(F.target)})`);
  return out;
}
function compareTable() {
  const h = R.horizon, y = R.year, yr = k => R.sims[k].annual.find(a => a.year === y) || R.sims[k].annual[R.sims[k].annual.length - 1];
  const iraNames = [...new Set(KEYS.map(k => yr(k).iraRoute.name))];
  const cell = (k, f) => f(R.sims[k], yr(k), R.plan.options[k]);
  const oneCity = new Set(KEYS.map(city)).size === 1;
  const moveS = k => { const s = R.sims[k], when = s.moveI == null ? 'Stays home' : s.moveI > D.ym(h, 12) ? `Not before ${h + 1}` : D.monthLabel(s.moveI); return oneCity || s.moveI == null ? when : `${esc(city(k))}<small>${when}</small>`; };
  const equityS = (k, s, O) => {
    const E = O.equity;
    if (!E) return '—';
    if (E.kind === 'rsu') return `${usd(s.unvested)}<small>unvested RSUs after ${h}</small>`;
    const eq = R.eq[k];
    return `${Math.round(eq.vested).toLocaleString()} options vested<small>worth $0 at the $${(+E.strike).toFixed(2)} strike</small>`;
  };
  const rows = [
    ['Start date', k => dateName(R.plan.options[k].start)],
    [`Net worth, Dec ${h}`, k => usd(R.sims[k].end.nw), 'hl'],
    [`Total pay, ${y}`, k => cell(k, (s, a) => `${usd(a.gross)}<small>${[`salary ${usdK(a.salary)}`, a.signOn ? `sign-on ${usdK(a.signOn)}` : '', a.bonus ? `bonus ${usdK(a.bonus)}` : '', a.rsu ? `RSUs ${usdK(a.rsu)}` : '', a.match ? `match ${usdK(a.match)}` : ''].filter(Boolean).join(' · ')}</small>`)],
    [`Take-home per month, ${y}<div class="det"><span>after tax, 401(k)${KEYS.some(k => R.plan.options[k].health) ? ', health premiums, HSA' : ''} and ${iraNames.length === 1 ? iraNames[0] : 'IRA'}</span></div>`, k => cell(k, (s, a) => usd(a.takeHome / 12)), '', true],
    [`Living costs per month, ${y}`, k => cell(k, (s, a) => usd(a.monthlyLiving))],
    [`Effective tax rate, ${y}`, k => cell(k, (s, a) => pct(a.eff, 1))],
    [oneCity ? `Moves to ${city(KEYS[0])}` : 'Moves to', moveS],
    ['Lowest cash balance', k => cell(k, s => `${usd(s.minCash)}<small>${s.minCashWhen}</small>`)],
    ['Cash target first reached', k => cell(k, s => (s.targetHitI != null ? D.monthLabel(s.targetHitI) : `Not by Dec ${h}`))],
    [`Retirement savings, ${y}`, k => cell(k, (s, a) => `${pct(a.retireRate, 1)}<small>${usd(a.retireTotal)} of total pay</small>`)],
    ['Equity', k => cell(k, (s, a, O) => equityS(k, s, O))],
    ['Worth at 59, after tax', k => `${usd(R.at59[k].total)}<small>${usd(R.at59[k].today)} in today’s dollars</small>`],
  ];
  if ((R.plan.scorecard.factors || []).length) rows.push(['Scorecard', k => `${R.score[k].toFixed(2)}<small>of 5, weighted</small>`]);
  return SK.compareTable(KEYS.map(k => ({ key: k, head: head(k) })), rows);
}
function renderOverview() {
  const el = $('#panel-overview'), h = R.horizon;
  if (!el.dataset.built) {
    el.innerHTML = `
      <div class="card mod" style="--h:var(--c-plan)">
        <header class="mod-h">${window.Blocks ? window.Blocks.glyph('trend', 'var(--c-plan)', 'sm') : ''}<h2>Net worth over time</h2><div class="legend" id="nw-legend"></div></header>
        <div class="chart" id="nw-chart"></div>
        <ul class="notes" id="cash-chips"></ul>
      </div>
      <div class="card mod" style="--h:var(--c-subscriptions)"><header class="mod-h">${window.Blocks ? window.Blocks.glyph('layers', 'var(--c-subscriptions)', 'sm') : ''}<h2>Side by side</h2><span class="mod-note" id="cmp-sub"></span></header><div class="tbl-wrap" id="offers"></div></div>
      <div class="${KEYS.length > 2 ? 'stack' : 'two wide-first'}">
        <div class="card mod" id="drv-card" style="--h:var(--c-groceries)"><header class="mod-h">${window.Blocks ? window.Blocks.glyph('coins', 'var(--c-groceries)', 'sm') : ''}<h2 id="drv-title"></h2><span id="drv-info"></span><div class="row-actions" id="drv-acts"></div></header><p class="note-p" id="drv-sub" hidden></p><div id="drivers" class="tbl-wrap"></div></div>
        <div class="card mod" style="--h:var(--c-events)"><header class="mod-h">${window.Blocks ? window.Blocks.glyph('calendar', 'var(--c-events)', 'sm') : ''}<h2>Year-end net worth</h2><span class="mod-note">each December</span></header><div class="tbl-wrap" id="nw-table"></div></div>
      </div>`;
    el.dataset.built = '1';
  }
  $('#nw-legend').innerHTML = KEYS.map(k => `<span><i style="background:${ST[k].color}"></i>${esc(nm(k))}</span>`).join('');
  $('#cmp-sub').textContent = solo() ? `Pay figures are for ${R.year}, the first full year.` : `Pay figures are for ${R.year}, the first full year at every option.`;
  $('#offers').innerHTML = compareTable();

  const s0 = R.sims[KEYS[0]], xs = [s0.openingI, ...s0.rows.map(r => r.i)];
  const series = KEYS.map(k => ({ label: nm(k), color: ST[k].color, logo: ST[k].logo, values: [R.sims[k].opening.nw, ...R.sims[k].rows.map(r => r.nw)] }));
  const ms = {}, points = [], ABOVE = -10, BELOW = 18;
  KEYS.forEach((k, n) => {
    ms[k] = milestones(k);
    for (const m of ms[k]) {
      const nwOf = o => R.sims[o].rows.find(x => x.i === m.i).nw, lowest = !solo() && KEYS.every(o => o === k || nwOf(o) > nwOf(k));
      points.push({ x: m.i, y: nwOf(k), color: ST[k].color, label: m.short, dy: lowest ? BELOW : ABOVE });
    }
  });
  const cw = $('#nw-chart').clientWidth, narrow = cw < 520;
  if (narrow) for (const p of points) delete p.label;
  const plotW = Math.max(1, cw - 50 - (narrow ? 92 : 118)), y0 = D.yOf(s0.rows[0].i), step = Math.max(1, Math.ceil((h - y0 + 1) * 40 / plotW));
  const pxPerMonth = plotW / Math.max(1, xs.length - 1), wOf = p => (p.label || '').length * 6.5;
  const last = {}, fits = (p, dy) => !last[dy] || (p.x - last[dy].x) * pxPerMonth >= (wOf(last[dy]) + wOf(p)) / 2 + 8;
  for (const p of points.filter(q => q.label).sort((a, b) => a.x - b.x)) {
    const other = p.dy === ABOVE ? BELOW : ABOVE;
    if (!fits(p, p.dy) && fits(p, other)) p.dy = other;
    last[p.dy] = p;
  }
  const xTicks = []; for (let y = y0; y <= h; y += step) xTicks.push({ x: D.ym(y, 1), label: String(y) });
  drawChart($('#nw-chart'), {
    aria: `Net worth by month for ${list(KEYS.map(nm))} through December ${h}`, xs, xTicks, yFmt: usdK, points, series,
    fillBetween: KEYS.length === 2 ? [0, 1] : null,
    tip: j => {
      const i = xs[j], marks = KEYS.flatMap(k => ms[k].filter(m => m.i === i).map(m => `${nm(k)} ${m.long}`));
      return `<div class="t">${D.monthLabel(i)}${marks.length ? ' · ' + esc(marks.join('; ')) : ''}</div>${series.map(se => tipRow(se.color, se.label, usd(se.values[j]))).join('')}` +
        (j > 0 ? `<div class="t" style="margin-top:6px">Cash only</div>${KEYS.map(k => tipRow('', nm(k), usd(R.sims[k].rows[j - 1].cash))).join('')}` : '');
    },
  });
  const paused = s => s.annual.reduce((a, x) => a + x.pausedMonths, 0);
  $('#cash-chips').innerHTML = KEYS.map(k => {
    const s = R.sims[k];
    return s.minCash < 0
      ? chip('warn', `<b>${esc(nm(k))}:</b> cash dips to ${usd(s.minCash)} in ${s.minCashWhen}${s.repaidI === s.minCashI ? ', back above $0 once it lands' : s.repaidI ? `, back above $0 by ${D.monthLabel(s.repaidI)}` : ', still negative at the end of the window'}${paused(s) ? `, with the 401(k) and IRA paused ${paused(s)} month${paused(s) === 1 ? '' : 's'}` : ''}`)
      : chip('ok', `<b>${esc(nm(k))}:</b> cash never goes negative`, 'ok');
  }).join('') + (DOC.unconfirmed ? chip('info', `<b>Not confirmed:</b> ${esc(DOC.unconfirmed)}`) : '');

  const y1 = D.yOf(s0.rows[0].i);
  if (solo()) {
    $('#drv-title').textContent = 'Savings plan, year by year';
    $('#drv-sub').hidden = true;
    $('#drv-info').innerHTML = window.Blocks ? window.Blocks.info('401(k) to the match and the IRA every year; cash fills the cash goal (' + cashGoalOf(KEYS[0]) + ') next, ' + afterCashGoal(KEYS[0]) + '. ' + iraText(s0)) : '';
    $('#drv-card').className = detClass('savings') + ' mod';
    $('#drv-acts').innerHTML = detToggle('savings');
    $('#drivers').innerHTML = savingsTable(KEYS[0]);
    const s = R.sims[KEYS[0]];
    $('#nw-table').innerHTML = `<table class="tbl"><thead><tr><th>Dec</th><th class="r">Net worth</th><th class="r">Cash</th></tr></thead><tbody>
      <tr><td class="yr">${D.yOf(s.openingI)}</td><td class="r">${usd(s.opening.nw)}</td><td class="r">${usd(s.opening.cash)}</td></tr>
      ${s.annual.map(a => `<tr><td class="yr">${a.year}</td><td class="r">${usd(a.endNW)}</td><td class="r">${usd(a.end.cash)}</td></tr>`).join('')}</tbody></table>`;
    return;
  }
  const L = R.leader, N = R.runner, dr = R.drivers, items = dr.items.filter(x => Math.abs(x.v) >= 1);
  const maxAbs = Math.max(1, ...items.map(x => Math.abs(x.v)));
  $('#drv-card').className = 'card mod';
  $('#drv-acts').innerHTML = '';
  $('#drv-info').innerHTML = '';
  $('#drv-sub').hidden = false;
  $('#drv-title').textContent = `Where ${nm(L)}’s lead over ${nm(N)} comes from`;
  $('#drv-sub').textContent = `Totals for ${y1}–${h}; they add up to the ${usd(Math.abs(dr.gap))} gap.`;
  $('#drivers').innerHTML = `<div class="drivers">
    <div class="drv-axis"><div></div><div><span>← ${esc(nm(N))}</span><span>${esc(nm(L))} →</span></div><div></div></div>
    ${items.map(x => {
      const w = Math.abs(x.v) / maxAbs * 50;
      const style = x.v >= 0 ? `left:50%;width:${w}%;background:${ST[L].color}` : `left:${50 - w}%;width:${w}%;background:${ST[N].color}`;
      return `<div class="drv"><span>${esc(x.label)}</span><div class="bar"><b style="${style}"></b></div><span class="v">${sgn(x.v)}</span></div>`;
    }).join('')}
    <div class="drv net"><span>Net</span><div></div><span class="v">${sgn(dr.gap)}</span></div>
  </div>`;
  const years = [{ y: D.yOf(s0.openingI), v: KEYS.map(k => R.sims[k].opening.nw) }].concat(s0.annual.map((a, j) => ({ y: a.year, v: KEYS.map(k => R.sims[k].annual[j].endNW) })));
  $('#nw-table').innerHTML = `<table class="tbl"><thead><tr><th>Dec</th>${KEYS.map(k => `<th class="r">${esc(nm(k))}</th>`).join('')}<th class="r">Leads</th></tr></thead><tbody>
    ${years.map(r => `<tr><td class="yr">${r.y}</td>${r.v.map(v => `<td class="r">${usd(v)}</td>`).join('')}<td class="r">${leads(r.v)}</td></tr>`).join('')}
  </tbody></table>`;
}

function leads(values) {
  const top = usd(Math.max(...values)), first = KEYS.filter((k, i) => usd(values[i]) === top);
  return first.length > 1 ? '<span class="muted">Tie</span>' : `<span class="tag opt" style="--c:${ST[first[0]].color}">${esc(nm(first[0]))}</span>`;
}
const seg = (kind, cur) => `<div class="seg" role="group" aria-label="Option">${KEYS.map(k => `<button type="button" data-view="${kind}:${k}" aria-pressed="${k === cur}">${esc(nm(k))}</button>`).join('')}</div>`;
function renderLedger() {
  const el = $('#panel-ledger'), k = ledgerKey, s = R.sims[k], h = R.horizon, O = R.plan.options[k], W = window.Tax.workState(D.workStateOf(O));
  const det = parts => `<div class="det">${parts.filter(Boolean).map(p => `<span>${p}</span>`).join('')}</div>`;
  const rows = s.annual.map(a => {
    const oneTime = a.events.reduce((x, e) => x + e.amount, 0);
    return `<tr>
      <td><span class="yr">${a.year}</span>${det([`Age ${a.age}`, a.cityMonths === 12 ? `In ${city(k)}` : a.cityMonths ? `${a.cityMonths} months in ${city(k)}` : 'At home'])}</td>
      <td class="r"><span class="big">${usd(a.gross)}</span>${det([`Salary ${usd(a.salary)}`, a.bonus ? `Bonus ${usd(a.bonus)}` : '', a.signOn ? `Sign-on ${usd(a.signOn)}` : '', a.rsu ? `RSUs ${usd(a.rsu)}` : '', a.match ? `Match ${usd(a.match)}` : '', a.hsaEr ? `HSA deposit ${usd(a.hsaEr)}` : '', a.benefits ? `Perks ${usd(a.benefits)}` : ''])}</td>
      <td class="r"><span class="big">${usd(a.tax.total)}</span>${det([`${pct(a.eff, 1)} of wages`].concat(a.paid.filter(p => p.withheld).map(p => `${usd(p.withheld)} of it withheld from ${esc(p.label)}`)))}</td>
      <td class="r"><span class="big">${usd(a.retireTotal)}</span>${det([`${pct(a.retireRate, 1)} of pay`, a.hsa || a.hsaEr ? `HSA ${usd(a.hsa + a.hsaEr)}` : '', a.mega ? `After-tax ${usd(a.mega)}` : '', a.pausedMonths ? `Paused ${a.pausedMonths} mo` : ''])}</td>
      <td class="r"><span class="big">${usd(a.living)}</span>${det([`${usd(a.monthlyLiving)} / mo`, a.premiums ? `Plus ${usd(a.premiums)} health premiums from pay` : ''])}</td>
      <td class="r">${oneTime ? `<span class="big">${sgn(oneTime)}</span>${det(a.events.map(e => `${esc(e.label)}: ${sgn(e.amount)}`))}` : '<span class="muted">—</span>'}</td>
      <td class="r"><span class="big">${usd(a.end.cash)}</span>${det([a.toTaxable ? `To taxable ${usd(a.toTaxable)}` : ''])}</td>
      <td class="r"><span class="big">${usd(a.endNW)}</span>${det([`Taxable ${usd(a.end.brokerage)}`, `Roth ${usd(a.end.roth + a.end.roth401)}`, `401(k) ${usd(a.end.k401)}`, a.end.hsa ? `HSA ${usd(a.end.hsa)}` : '', a.end.held ? `Held stock ${usd(a.end.held)}` : ''])}</td>
    </tr>`;
  }).join('');
  el.innerHTML = `<div class="${detClass('ledger')}">
    <div class="card-head"><div><h2>${title(k)}, year by year</h2><p>Pay includes the employer match and perks; taxes are ${W.taxes} combined.${W.note || ''}${D.livesAtHome(O) ? W.homeNote || '' : ''}</p></div><div class="row-actions">${detToggle('ledger')}${seg('ledger', k)}</div></div>
    <div class="tbl-wrap"><table class="tbl ledger" data-ph-pick="row" data-ph-key="ledger"><thead><tr><th>Year</th><th class="r">Total pay</th><th class="r">Taxes</th><th class="r">Retirement</th><th class="r">Living costs</th><th class="r">One-time</th><th class="r">Cash, Dec</th><th class="r">Net worth, Dec</th></tr></thead><tbody>${rows}</tbody></table></div>
  </div>`;
}

function hasEquity() { return KEYS.some(k => plan.options[k].equity); }
function rsuCard(k) {
  const s = R.sims[k], O = R.plan.options[k], E = O.equity, h = R.horizon;
  const rows = s.grants.map(gr => `<tr><td>${esc(gr.label)}</td><td>${D.monthLabel(gr.gcd)}</td><td>${esc(gr.schedule)}</td><td class="r">${usd(gr.value)}</td><td class="r">${usd(gr.vested)}</td><td class="r">${gr.unvested ? usd(gr.unvested) : '<span class="muted">—</span>'}</td></tr>`).join('');
  const total = s.rows.reduce((a, r) => a + r.rsu, 0);
  return `<div class="card"><div class="card-head"><div><h2>${title(k)} RSUs</h2><p>Grants made by December ${h}, at ${(+E.priceGrowth || 0) === 0 ? 'today’s share price' : FORMATS.pctYr(+E.priceGrowth) + ' share price change'}. ${usd(total)} vests inside the window and ${usd(s.unvested)} after it.</p></div></div>
    <div class="tbl-wrap"><table class="tbl" data-ph-pick="row" data-ph-key="rsu"><thead><tr><th>Grant</th><th>Granted</th><th>Schedule</th><th class="r">Value</th><th class="r">Vests by Dec ${h}</th><th class="r">Vests after</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
}
function optionsCard(k) {
  const eq = R.eq[k], O = plan.options[k], E = O.equity, h = R.horizon, ref = R.ranking.find(x => x !== k);
  const be = eq.breakeven;
  const beS = !be ? `Nothing vests before the ${E.cliffMonths || 0}-month cliff.` : be.alreadyAhead ? `${esc(nm(k))} already leads with its options at $0.` : `A sale at ${usdK(be.valuation)} (${be.multiple.toFixed(1)}× the latest round, ${usd(be.pps, 2)} a share) would close the ${usd(eq.gap)} gap to ${esc(nm(ref))}.`;
  const rows = (E.outcomes || []).map((o, j) => `<tr>
    <td><textarea class="cell-text" rows="1" data-path="options.${k}.equity.outcomes.${j}.name" aria-label="Outcome name">${esc(o.name)}</textarea></td>
    <td class="r"><input type="number" data-path="options.${k}.equity.outcomes.${j}.valuation" data-kind="num" data-scale="1000000" value="${+(o.valuation / 1e6).toFixed(1)}" step="10" min="0" aria-label="Sale value in millions"></td>
    <td class="r"><input type="number" data-path="options.${k}.equity.outcomes.${j}.prob" data-kind="num" value="${o.prob}" step="1" min="0" max="100" aria-label="Probability percent"></td>
    <td class="r" id="oc-${k}-${j}-after"></td><td class="r" id="oc-${k}-${j}-tot"></td>
    <td class="r"><button type="button" class="icon-btn" data-act="del-outcome" data-key="${k}" data-idx="${j}" aria-label="Remove ${esc(o.name)}">×</button></td></tr>`).join('');
  return `<div class="card" id="eq-${k}"><div class="card-head"><div><h2>${title(k)} stock options</h2><p>${Math.round(eq.vested).toLocaleString()} of ${(+E.options).toLocaleString()} options vested by December ${h}, at a $${(+E.strike).toFixed(2)} strike, ${E.dilution || 0}% dilution before a sale and ${E.taxRate || 0}% tax on the gain.</p></div></div>
    <div class="kv"><div><b id="eq-${k}-ev">${usd(eq.ev)}</b><span>Expected value after tax, by your probabilities</span></div><div><b id="eq-${k}-ahead">${pct(eq.pAhead)}</b><span>Chance it ends ahead of ${esc(nm(ref))}</span></div><div><b>${usd(eq.exerciseAll)}</b><span>Cost to exercise every option</span></div></div>
    <p class="note-p" id="eq-${k}-be">${beS}</p>
    <div class="tbl-wrap"><table class="tbl edit"><thead><tr><th>Outcome</th><th class="r">Sale value ($M)</th><th class="r">Chance (%)</th><th class="r">Options, after tax</th><th class="r">Net worth with them</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
    <div class="row-actions"><button type="button" class="btn sm add" data-act="add-outcome" data-key="${k}">Add outcome</button></div></div>`;
}
function renderEquity(force) {
  const el = $('#panel-equity');
  $('#tab-equity').hidden = !hasEquity();
  if (!hasEquity() || R.problems.length) { if (!hasEquity()) el.innerHTML = ''; return; }
  if (force || !el.dataset.built) {
    el.innerHTML = KEYS.filter(k => plan.options[k].equity).map(k => (plan.options[k].equity.kind === 'rsu' ? `<div id="rsu-${k}"></div>` : optionsCard(k))).join('');
    el.dataset.built = '1';
    growText(el);
  }
  for (const k of KEYS) {
    const E = plan.options[k].equity;
    if (!E) continue;
    if (E.kind === 'rsu') { $('#rsu-' + k).innerHTML = rsuCard(k); continue; }
    const eq = R.eq[k];
    eq.outcomes.forEach((o, j) => { const a = $(`#oc-${k}-${j}-after`), t = $(`#oc-${k}-${j}-tot`); if (a) a.textContent = usd(o.after); if (t) t.textContent = usd(o.total); });
    const ev = $(`#eq-${k}-ev`), ah = $(`#eq-${k}-ahead`);
    if (ev) ev.textContent = usd(eq.ev);
    if (ah) ah.textContent = pct(eq.pAhead);
  }
}

function field(label, path, kind, hint, step) {
  const v = getIn(plan, path), id = 'f-' + path.replace(/[^a-zA-Z0-9]+/g, '-'), lock = locked(path), dis = lock ? ' disabled' : '';
  const lab = `<label for="${id}">${esc(label)}${lock ? ` <span class="lock">${LOCK}${esc(lock)}</span>` : ''}</label>`;
  let input;
  if (kind === 'bool') return `<div class="field check"><input type="checkbox" id="${id}" data-path="${path}" ${v ? 'checked' : ''}${dis}><label for="${id}">${esc(label)}${lock ? ` <span class="lock">${LOCK}${esc(lock)}</span>` : ''}</label>${hint ? `<span class="hint" style="grid-column:1/-1">${esc(hint)}</span>` : ''}</div>`;
  if (kind === 'date' || kind === 'month') input = `<input type="${kind}" id="${id}" data-path="${path}" value="${esc(v == null ? '' : v)}"${dis}>`;
  else if (kind === 'text') input = `<input type="text" id="${id}" data-path="${path}" value="${esc(v == null ? '' : v)}"${dis}>`;
  else input = `<input type="number" id="${id}" data-path="${path}" data-kind="${kind === 'numOrNull' ? 'numOrNull' : 'num'}" value="${v == null ? '' : v}" step="${step || 'any'}"${dis}>`;
  return `<div class="field${lock ? ' locked' : ''}">${lab}${input}${hint ? `<span class="hint">${esc(hint)}</span>` : ''}</div>`;
}
const repayText = cb => (cb ? `Repayable${cb.prorated ? ', prorated,' : ''} if you leave within ${cb.months} months.` : '');
function oneTimeFields(pk, i, path) {
  const amount = hint => field(`${pk.label} (one-time)`, `${path}.amount`, 'num', hint, 100);
  if (!pk.date) return [amount('Paid with the first paycheck.')];
  const p = D.oneTimePayments(plan.options[path.split('.')[1]]).find(x => x.id === `perk-${i}`);
  return [
    amount([`What lands on ${dateName(pk.date)}.`, p.wages ? `Taxed as ${usd(p.wages)} of wages, with ${usd(p.withheld)} withheld.` : 'Not taxed.', repayText(pk.clawback)].filter(Boolean).join(' ')),
    field(`${pk.label}: paid on`, `${path}.date`, 'date', pk.note || ''),
    field(`${pk.label}: withheld for tax (%)`, `${path}.withheldPct`, 'numOrNull', 'Leave empty if it isn’t taxed.', 0.01),
  ];
}
function termsCard(k) {
  const O = plan.options[k], p = `options.${k}`, P = O.pay || {}, E = O.equity, F = [];
  F.push(field('Start date', `${p}.start`, 'date'));
  F.push(field('Sign-on bonus', `${p}.signOn`, 'num', repayText(O.signOnClawback), 500));
  if (O.signOnYear2 != null) F.push(field('Second-year sign-on', `${p}.signOnYear2`, 'num', 'Paid in equal parts over months 13 to 24, taxed as wages.', 500));
  F.push(field('Raise (%/yr)', `${p}.pay.raise`, 'num', 'On each anniversary of reaching a level.', 0.5));
  if (Array.isArray(P.levels)) {
    P.levels.forEach((L, i) => {
      const n = L.name || 'Level ' + (i + 1);
      F.push(field(`${n}: base salary`, `${p}.pay.levels.${i}.base`, 'num', '', 1000));
      if (i) {
        if (L.date != null) F.push(field(`${n}: starts`, `${p}.pay.levels.${i}.date`, 'date'));
        else F.push(field(`${n}: years after ${P.levels[i - 1].name || 'the level before'}`, `${p}.pay.levels.${i}.after`, 'numOrNull', 'Leave empty for never (and every level after it).', 0.5));
        if (E && E.kind === 'rsu') F.push(field(`${n}: promotion grant`, `${p}.pay.levels.${i}.grant`, 'num', '', 5000));
      }
      if (E && E.kind === 'rsu' && E.refresh) F.push(field(`${n}: refresh grant ($/yr)`, `${p}.pay.levels.${i}.refresh`, 'num', '', 5000));
    });
  } else F.push(field('Base salary', `${p}.pay.base`, 'num', '', 1000));
  if (P.bonus) F.push(field('Annual bonus (% of base)', `${p}.pay.bonus.pct`, 'num', `Paid in ${D.MONTHS[(+P.bonus.month || 3) - 1]}, on the previous year’s base.`, 0.5));
  if (E && E.kind === 'rsu') {
    F.push(field('New-hire RSU grant', `${p}.equity.newHire`, 'num', '', 5000));
    F.push(field('Share price change (%/yr)', `${p}.equity.priceGrowth`, 'num', '', 1));
  }
  if (E && E.kind === 'options') {
    F.push(field('Options granted', `${p}.equity.options`, 'num'));
    F.push(field('Strike price ($)', `${p}.equity.strike`, 'num', '', 0.01));
    F.push(field('Latest round price ($)', `${p}.equity.pref`, 'num', '', 0.01));
    F.push(field('Fully diluted shares', `${p}.equity.fdShares`, 'num', '', 100000));
    F.push(field('Dilution before a sale (%)', `${p}.equity.dilution`, 'num', '', 5));
    F.push(field('Tax on option gains (%)', `${p}.equity.taxRate`, 'num', '', 1));
  }
  F.push(field('401(k) contribution ($/yr)', `${p}.k401Annual`, 'num', '', 500));
  F.push(field('Employer match (%)', `${p}.matchRate`, 'num', '', 5));
  F.push(O.matchUpToPct != null ? field('Matched on up to (% of base pay)', `${p}.matchUpToPct`, 'num', '', 0.5) : field('Match cap ($/yr)', `${p}.matchMax`, 'num', '', 500));
  F.push(field('After-tax 401(k), converted to Roth', `${p}.afterTax`, 'bool'));
  (O.perks || []).forEach((pk, i) => F.push(...(pk.kind === 'oneTime' ? oneTimeFields(pk, i, `${p}.perks.${i}`) : [pk.kind === 'reimburse' ? field(`${pk.label} (${+pk.every === 1 ? '$/mo' : +pk.every === 3 ? 'up to, a quarter' : +pk.every === 12 ? 'up to, a year' : +pk.every ? `up to, every ${+pk.every} months` : 'paid back once'})`, `${p}.perks.${i}.amount`, 'num', `Paid in a paycheck for what you spend, ${pk.taxed ? 'taxed as wages' : 'untaxed'}.`, 10)
    : field(`${pk.label} ($/mo)`, `${p}.perks.${i}.monthly`, 'num', pk.kind === 'wage' ? 'Taxed as wages.' : 'Pre-tax, up to what you spend commuting.', 10)])));
  if (O.office) { F.push(field('Office days per week', `${p}.office.days`, 'num', '', 0.5)); if (O.office.homeRoundTrip != null) F.push(field('Commute round trip from home ($)', `${p}.office.homeRoundTrip`, 'num', 'While you live at home.', 1)); }
  if (O.moveOn != null && O.moveOn !== 'start') F.push(field(`Move to ${city(k)}`, `${p}.moveOn`, 'month'));
  const moveIn = Object.keys(O.moveIn || {}).filter(x => x !== 'depositAuto' && !(x === 'deposit' && O.moveIn.depositAuto));
  return `<div class="card terms-card"><div class="card-head"><div><h2>${title(k)} terms</h2></div></div>
    <div class="fields">${F.join('')}</div>${healthFields(k)}
    ${O.moveOn != null && moveIn.length ? `<p class="subhead">Move-in costs${O.moveIn.depositAuto ? ' <span class="muted small">(plus a deposit of one month’s rent)</span>' : ''}</p><div class="fields">${moveIn.map(x => field(x.replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase()), `${p}.moveIn.${x}`, 'num', '', 100)).join('')}</div>` : ''}</div>`;
}
function healthFields(k) {
  const H = plan.options[k].health;
  if (!H) return '';
  const p = `options.${k}.health`, n = +H.paychecks || 24, Y = Math.max(D.parseD(plan.options[k].start).y, D.parseD(plan.global.asOf).y + 1);
  const F = (H.premiums || []).map((x, i) => field(`${x.label} ($/paycheck)`, `${p}.premiums.${i}.perPaycheck`, 'num', '', 0.5));
  if (H.hsa) {
    F.push(field('Max the HSA every year', `${p}.hsa.max`, 'bool', `The IRS limit (${usd(window.Tax.hsaLimit(Y, +plan.global.bracketIndex || 0))} in ${Y}), prorated to the months you’re covered, less the employer’s deposit.`));
    if (!H.hsa.max) F.push(field('Your HSA contribution ($/yr)', `${p}.hsa.annual`, 'num', '', 100));
    F.push(field('Employer HSA deposit ($/yr)', `${p}.hsa.employer`, 'num', 'Prorated to the months you’re covered.', 50));
  }
  const total = (H.premiums || []).reduce((a, x) => a + (+x.perPaycheck || 0), 0);
  return `<p class="subhead">Health insurance <span class="muted small">(${usd(total)} a paycheck, ${n} a year, before tax${H.note ? `; ${esc(H.note)}` : ''})</span></p><div class="fields">${F.join('')}</div>`;
}
function costsCard() {
  const k = costsKey, O = plan.options[k], X = O.expenses || {}, p = `options.${k}.expenses`, y0 = D.parseD(plan.global.asOf).y + 1;
  const cols = [];
  if (X.preStart) cols.push({ label: 'Before you start', kind: 'preStart', path: `${p}.preStart`, y: y0 });
  if (X.home && D.livesAtHome(O)) cols.push({ label: 'At home', kind: 'home', path: `${p}.home`, y: y0 });
  if (moves(k) && X.city) {
    const ys = Object.keys(X.city);
    if (ys.length && ys.every(y => /^\d{4}$/.test(y))) ys.forEach(y => cols.push({ label: `${city(k)} ${y}`, kind: 'city', path: `${p}.city.${y}`, y: +y }));
    else cols.push({ label: `In ${city(k)}`, kind: 'city', path: `${p}.city`, y: Math.max(y0, D.yOf(D.ymOf(D.moveMonth(O)))) });
  }
  const der = cols.map(c => (R.problems.length ? { prof: {}, derived: {} } : D.profileFor(R.plan, k, c.kind, c.y)));
  const rows = D.CATS.map(([cat, label]) => `<tr><td>${esc(label)}</td>${cols.map((c, j) => {
    const dv = der[j].derived[cat];
    return dv ? `<td class="r" title="${esc(dv)}"><input type="number" value="${der[j].prof[cat]}" disabled aria-label="${esc(label)}, ${esc(c.label)}: ${esc(dv)}"></td>` : `<td class="r"><input type="number" data-path="${c.path}.${cat}" data-kind="num" value="${getIn(plan, c.path + '.' + cat) || 0}" step="10" min="0" aria-label="${esc(label)}, ${esc(c.label)}"></td>`;
  }).join('')}</tr>`).join('');
  const totals = `<tr class="total"><td>Total per month</td>${der.map((d, j) => `<td class="r" id="cost-tot-${j}">${usd(R.problems.length ? 0 : D.sumCats(d.prof))}</td>`).join('')}</tr>`;
  return `<div class="card" id="costs-card"><div class="card-head"><div><h2>${title(k)} monthly living costs</h2><p>${plan.global.inflateCosts ? `In ${D.costsYear(plan, k)} dollars: each later year grows by inflation (${+plan.global.bracketIndex || 0}%), all but rent. ` : ''}Grey cells are set elsewhere: rent by Housing, commuting and restaurants by office days.</p></div>${seg('costs', k)}</div>
    <div class="tbl-wrap"><table class="tbl edit costs" data-ph-pick="col" data-ph-key="costs-${esc(k)}"><thead><tr><th>Category</th>${cols.map(c => `<th class="r">${esc(c.label)}</th>`).join('')}</tr></thead><tbody>${rows}${totals}</tbody></table></div></div>`;
}
function eventsCard() {
  const ev = plan.events || [];
  const appliesSel = (e, j) => {
    const opts = [['"all"', 'Every option']].concat(KEYS.map(k => [JSON.stringify(k), nm(k)]));
    const cur = JSON.stringify(e.applies === 'both' ? 'all' : e.applies);
    if (Array.isArray(e.applies)) opts.push([cur, e.applies.map(a => (plan.options[a] ? nm(a) : a)).join(' + ')]);
    return `<select data-path="events.${j}.applies" data-kind="json" aria-label="Applies to">${opts.map(([v, l]) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  };
  const planned = e => `<tr class="ev-planned">
    <td><a class="ev-link" href="/#planned/${esc(e.expense)}" target="_top">${esc(e.label)}</a><small>Planned expense</small></td>
    <td>${esc(String(e.date).slice(0, 7))}</td>
    <td class="r">${usd(e.amount)}</td>
    <td class="r">${(e.payments || []).length || 1}<small>${(e.payments || []).length === 1 ? 'payment' : 'payments'}</small></td>
    <td>Every option</td><td></td></tr>`;
  const rows = ev.map((e, j) => (e.expense ? planned(e) : `<tr data-sheet="ev-${esc(e.id || j)}" data-sheet-title="${esc(e.label)}">
    <td class="ph-sheet" data-l="Item"><textarea class="cell-text" rows="1" data-path="events.${j}.label" aria-label="Item">${esc(e.label)}</textarea></td>
    <td class="ph-sheet" data-l="Month"><input type="month" data-path="events.${j}.date" value="${esc(String(e.date).slice(0, 7))}" aria-label="Month"></td>
    <td class="r ph-sheet" data-l="Amount (negative for a cost)"><input type="number" data-path="events.${j}.amount" data-kind="num" value="${e.amount}" step="50" aria-label="Amount (negative for a cost)"></td>
    <td class="r ph-sheet" data-l="Spread over months"><input type="number" data-path="events.${j}.months" data-kind="num" value="${e.months || 1}" step="1" min="1" aria-label="Spread over months"></td>
    <td class="ph-sheet" data-l="Applies to">${appliesSel(e, j)}</td>
    <td class="r ph-hide"><button type="button" class="icon-btn" data-act="del-event" data-idx="${j}" aria-label="Remove ${esc(e.label)}">×</button></td>
    <td class="ph-sheet ph-only"><button type="button" class="btn sm" data-act="del-event" data-idx="${j}">Remove</button></td>
    <td class="ph-only ev-ph"><b>${esc(e.label)}</b><small>${esc(String(e.date).slice(0, 7))}${(+e.months || 1) > 1 ? ` · over ${+e.months} months` : ''}</small></td><td class="ph-only r ev-ph-v">${sgn(+e.amount || 0)}</td><td class="ph-only"><button type="button" class="ph-open" aria-label="${esc(e.label)}: details">›</button></td></tr>`)).join('');
  return `<div class="card"><div class="card-head"><div><h2>Big expenses</h2></div></div>
    <div class="tbl-wrap"><table class="tbl edit events"><thead><tr><th>Item</th><th>Month</th><th class="r">Amount</th><th class="r">Months</th><th>Applies to</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
    <div class="row-actions"><button type="button" class="btn sm add" data-act="add-event">Add big expense</button></div></div>`;
}
function startNotes(H) {
  const day = (d, n) => window.Budget.addDays(d, n);
  return KEYS.filter(k => H[k]).flatMap(k => {
    const h = H[k], name = esc(plan.options[k].name || k), eve = day(h.date, -1), at = h.started ? h.at : {}, late = at.oldest && at.oldest < day(eve, -STALE_START_DAYS);
    return [h.started ? `${name} has started, so it keeps ${at.day > eve ? `the first balances Pepper has, from ${dateName(at.day)}` : `the balances from ${dateName(eve)}`}.${late ? ` One of them was last read on ${dateName(at.oldest)}.` : ''}${(at.unread || []).map(a => ` ${esc(a.name)} isn’t in them: Pepper first read it on ${dateName(a.from)}.`).join('')}${Math.abs(at.onTheWay || 0) >= 1 ? ` Money still to come or go that evening is counted too: ${sgn(at.onTheWay)}.` : ''}` : '',
      h.payFrom ? `${name} starts with your pay from ${esc(h.payFrom)} until ${dateName(h.date)}.` : ''];
  }).filter(Boolean).map(t => `<p class="sub">${t}</p>`).join('');
}
function startCard() {
  const G = plan.global, y = D.parseD(G.asOf).y, H = R && R.plan && R.plan.handoff;
  const sources = (DOC.sources || []).length ? `<p class="subhead">Sources</p><ul class="sources">${DOC.sources.map(s => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.label)}</a></li>`).join('')}</ul>` : '';
  if (H) {
    const rows = KEYS.filter(k => H[k]).map(k => `<tr><td>${esc(plan.options[k].name || k)}</td><td>${dateName(H[k].date)}</td><td class="r">${usd(H[k].at.cash)}</td><td class="r">${usd(H[k].at.nw)}</td></tr>`).join('');
    return `<div class="card"><div class="card-head"><div><h2>Where you start</h2><p>Each option starts where your budget plan has you on its start date: today’s balances, what each budget period has left to spend, your events list and growth at the shared assumptions.</p>${startNotes(H)}</div></div>
      <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Option</th><th>Starts</th><th class="r">Cash</th><th class="r">Net worth</th></tr></thead><tbody>${rows}</tbody></table></div>
      <div class="fields">${field('IRA per year', 'global.iraAnnual', 'num', '', 500)}</div>
      ${sources}</div>`;
  }
  return `<div class="card"><div class="card-head"><div><h2>Where you start</h2><p>Balances on ${dateName(G.asOf)}, and spending through December ${y}.</p></div></div>
    <div class="fields">${field('Balances as of', 'global.asOf', 'date')}${field('Cash, net of cards', 'global.cash', 'num', '', 100)}${field('Roth IRA', 'global.roth', 'num', '', 100)}${field('Taxable brokerage', 'global.brokerage', 'num', '', 100)}${field('401(k)', 'global.k401', 'num', '', 100)}${field(`Spending per month, rest of ${y}`, 'global.q4Monthly', 'num', '', 10)}${field('IRA per year', 'global.iraAnnual', 'num', '', 500)}</div>
    ${sources}</div>`;
}
const growText = root => { if (window.Kit && window.Kit.growText) window.Kit.growText(root); else $$('textarea.cell-text, textarea.wrap-text', root).forEach(t => { if (!t.offsetParent) return; t.style.height = 'auto'; t.style.height = t.scrollHeight + 2 + 'px'; }); };
function renderInputs() {
  $('#panel-inputs').innerHTML = startCard() + KEYS.map(termsCard).join('') + '<div id="costs-host"></div>' + eventsCard();
  $$('#panel-inputs .terms-card').forEach(c => window.Kit.phFoldCard(c));
  renderCosts();
  growText($('#panel-inputs'));
}
function renderCosts() { const el = $('#costs-host'); if (el) el.innerHTML = costsCard(); }
function updateCostTotals() {
  if (R.problems.length || !$('#costs-card')) return;
  if (!$('#costs-card').contains(document.activeElement)) { renderCosts(); return; }
  const k = costsKey, O = R.plan.options[k], y0 = D.parseD(plan.global.asOf).y + 1, X = O.expenses || {};
  const kinds = [];
  if (X.preStart) kinds.push(['preStart', y0]);
  if (X.home && D.livesAtHome(O)) kinds.push(['home', y0]);
  if (moves(k) && X.city) { const ys = Object.keys(X.city); if (ys.length && ys.every(y => /^\d{4}$/.test(y))) ys.forEach(y => kinds.push(['city', +y])); else kinds.push(['city', Math.max(y0, D.yOf(D.ymOf(D.moveMonth(O))))]); }
  kinds.forEach(([kind, y], j) => { const el = $('#cost-tot-' + j); if (el) el.textContent = usd(D.sumCats(D.profileFor(R.plan, k, kind, y).prof)); });
}

function renderScoreInputs() {
  const F = plan.scorecard.factors || [];
  $('#panel-score').innerHTML = `<div class="card"><div class="card-head"><div><h2>Scorecard</h2><p>What the money doesn’t capture. Weight each factor 1–5 by how much it matters, and score each option 1–5.</p></div></div>
    <div class="score-bars" id="score-out"></div>
    <div class="tbl-wrap"><table class="tbl edit score"><thead><tr><th>Factor</th><th class="r">Weight</th>${KEYS.map(k => `<th class="r">${head(k)}</th>`).join('')}<th></th></tr></thead><tbody>
      ${F.map((f, j) => `<tr><td><textarea class="cell-text" rows="1" data-path="scorecard.factors.${j}.name" aria-label="Factor">${esc(f.name)}</textarea></td><td class="r"><input type="number" data-path="scorecard.factors.${j}.weight" data-kind="num" value="${f.weight}" min="0" max="5" step="1" aria-label="Weight"></td>${KEYS.map(k => `<td class="r"><input type="number" data-path="scorecard.factors.${j}.scores.${k}" data-kind="num" value="${(f.scores || {})[k] == null ? '' : f.scores[k]}" min="1" max="5" step="1" aria-label="${esc(nm(k))} score"></td>`).join('')}<td class="r"><button type="button" class="icon-btn" data-act="del-factor" data-idx="${j}" aria-label="Remove ${esc(f.name)}">×</button></td></tr>`).join('')}
    </tbody></table></div>
    <div class="row-actions"><button type="button" class="btn sm add" data-act="add-factor">Add factor</button></div></div><div id="journal-host"></div>`;
  journal($('#journal-host'), ID, { setStatus: s => (s === 'saved' ? settled() : setStatus(s)) });
  growText($('#panel-score'));
}
function renderScore() {
  const out = $('#score-out');
  if (!out || R.problems.length) return;
  out.innerHTML = KEYS.map(k => `<div><span>${esc(nm(k))}</span><i style="width:${(R.score[k] / 5 * 100).toFixed(1)}%;background:${ST[k].color}"></i><b class="num" style="text-align:right">${R.score[k].toFixed(2)}</b></div>`).join('');
}

function renderOutputs() {
  renderProblems();
  if (R.problems.length) return;
  renderHero();
  renderOverview();
  ['#drivers', '#offers', '#nw-table'].forEach(id => scrollCue($(id)));
  renderLedger();
  renderEquity();
  renderScore();
  updateCostTotals();
}
function renderAll() {
  ST = optionStyles(KEYS.map(k => Object.assign({ key: k }, plan.options[k])));
  $('#tab-score').hidden = solo();
  compute();
  renderLevers();
  renderInputs();
  renderScoreInputs();
  renderEquity(true);
  renderOutputs();
}

function readInput(el) {
  const kind = el.dataset.kind;
  if (kind === 'month') return D.ymStr(+el.value);
  if (kind === 'json') { try { return JSON.parse(el.value); } catch (e) { return undefined; } }
  if (el.type === 'checkbox') return el.checked;
  if (kind === 'numOrNull' && el.value === '') return null;
  if (kind === 'num' || kind === 'numOrNull' || el.type === 'range' || el.type === 'number') {
    const v = parseFloat(el.value);
    if (!isFinite(v)) return undefined;
    return el.dataset.scale ? v * +el.dataset.scale : v;
  }
  if ((el.type === 'month' || el.type === 'date') && !el.value) return undefined;
  return el.value;
}
function applyPath(path, v) {
  if (v === undefined || locked(path)) return false;
  const typed = path.match(/^events\.(\d+)\.amount$/);
  if (typed) window.Events.typeAmount(plan.events[+typed[1]], v); else setIn(plan, path, v);
  if (/\.housing\.type$/.test(path)) setIn(plan, path.replace(/type$/, 'roommates'), D.DEFAULT_ROOMMATES[v] || 0);
  if (/^events\./.test(path)) eventsChanged();
  return true;
}
function syncInputs(except) {
  for (const el of $$('[data-path]')) {
    if (el === except || el.closest('#levers') || el.disabled) continue;
    const v = getIn(plan, el.dataset.path);
    if (v === undefined) continue;
    if (el.type === 'checkbox') { if (el.checked !== !!v) el.checked = !!v; continue; }
    if (el.dataset.kind === 'json') { if (el.value !== JSON.stringify(v)) el.value = JSON.stringify(v); continue; }
    if (el.type === 'number') {
      const scale = +(el.dataset.scale || 1), cur = parseFloat(el.value);
      if (v === null) { if (el.value !== '') el.value = ''; continue; }
      if (!(isFinite(cur) && Math.abs(cur * scale - v) < 1e-6)) el.value = +(v / scale).toFixed(6);
      continue;
    }
    if (String(el.value) !== String(v)) el.value = v;
  }
}
function update(except, structural) {
  compute();
  syncLevers(except);
  if (structural) { renderInputs(); renderScoreInputs(); renderEquity(true); } else syncInputs(except);
  renderOutputs();
  scheduleSave();
}
function onEdit(e) {
  const el = e.target;
  if (!el || !el.dataset || !el.dataset.path) return;
  if (e.type === 'input' && (el.type === 'text' || el.type === 'month' || el.type === 'date' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA')) return;
  if (!applyPath(el.dataset.path, readInput(el))) return;
  dirty = true;
  update(el, false);
}
document.addEventListener('input', onEdit);
document.addEventListener('change', onEdit);
document.addEventListener('click', e => {
  const hb = e.target.closest('[data-hint]');
  if (hb) { const hp = document.getElementById(hb.dataset.hint); if (hp) { const open = hp.hidden; hp.hidden = !open; hb.setAttribute('aria-expanded', String(open)); } return; }
  const sg = e.target.closest('[data-seg-path]');
  if (sg) { if (applyPath(sg.dataset.segPath, JSON.parse(sg.dataset.value))) { dirty = true; update(); } return; }
  const view = e.target.closest('[data-view]');
  if (view) {
    const [kind, k] = view.dataset.view.split(':');
    if (kind === 'ledger') { ledgerKey = k; renderLedger(); }
    if (kind === 'costs') { costsKey = k; renderCosts(); }
    return;
  }
  const act = e.target.closest('[data-act]');
  if (act) handleAction(act.dataset.act, act);
});
function handleAction(act, el) {
  const idx = +el.dataset.idx, k = el.dataset.key;
  if (act === 'retry') { el.disabled = true; start(); return; }
  if (!plan) return;
  if (act === 'add-event') { plan.events.push({ id: 'e' + Date.now().toString(36), label: 'New item', date: (D.parseD(plan.global.asOf).y + 1) + '-06', amount: -500, applies: 'all' }); eventsChanged(); }
  else if (act === 'del-event') { plan.events.splice(idx, 1); eventsChanged(); }
  else if (act === 'add-outcome') plan.options[k].equity.outcomes.push({ name: 'New outcome', valuation: 1e9, prob: 0 });
  else if (act === 'del-outcome') plan.options[k].equity.outcomes.splice(idx, 1);
  else if (act === 'add-factor') plan.scorecard.factors.push({ name: 'New factor', weight: 3, scores: Object.fromEntries(KEYS.map(x => [x, 3])) });
  else if (act === 'del-factor') plan.scorecard.factors.splice(idx, 1);
  else if (act === 'reset') { $('#reset-confirm').hidden = false; $('#reset-btn').hidden = true; return; }
  else if (act === 'reset-no') { $('#reset-confirm').hidden = true; $('#reset-btn').hidden = false; return; }
  else if (act === 'reset-yes') {
    const unsent = evTimer || evSending || evState === 'error' ? (plan.events || []).filter(e => !e.local) : null;
    plan = D.clone(DEFAULTS);
    adoptShared(unsent);
    $('#reset-confirm').hidden = true; $('#reset-btn').hidden = false;
    dirty = true; renderAll(); scheduleSave(); return;
  } else return;
  dirty = true;
  update(null, true);
}

const TITLES = { overview: 'Overview', ledger: 'Year by year', equity: 'Equity', inputs: 'Terms & costs', score: 'Scorecard' };
function selectTab(id, push) {
  if (id === 'equity' && !hasEquity()) id = 'overview';
  $('#main').dataset.tab = id;
  $$('[role="tab"]').forEach(t => { const on = t.dataset.tab === id; t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1; });
  $('#page-title').textContent = (DOC && DOC.title) || TITLES[id] || 'Overview';
  $$('[role="tabpanel"]').forEach(p => { p.hidden = p.id !== 'panel-' + id; });
  if (push) { try { history.replaceState(null, '', '#' + id); } catch (e) {  } window.scrollTo(0, 0); }
  if (R && !R.problems.length && id === 'overview') renderOverview();
  growText($('#panel-' + id));
  scrollCue($('.nav-tabs'));
}
$$('[role="tab"]').forEach(t => t.addEventListener('click', () => selectTab(t.dataset.tab, true)));
let resizeT = null, lastW = $('#main').clientWidth;
document.addEventListener('click', e => { if (e.target.closest('[data-toggle-det]')) requestAnimationFrame(() => ['#drivers', '#offers', '#nw-table'].forEach(id => scrollCue($(id)))); });
new ResizeObserver(() => { clearTimeout(resizeT); resizeT = setTimeout(() => { const w = $('#main').clientWidth; if (w !== lastW && R && !R.problems.length) { lastW = w; renderOverview(); } }, 150); }).observe($('#main'));

function setStatus(s, text) {
  const el = $('#save-status');
  el.dataset.s = s;
  el.textContent = text || { loading: 'Loading…', saving: 'Saving…', saved: 'All changes saved', conflict: 'Changed elsewhere (another tab or the tax estimate). Reload to keep editing.', error: 'Couldn’t save. Will retry on your next change.', readonly: 'View only. Changes aren’t saved.' }[s] || s;
}
const unwritten = () => dirty || saving || !!evState;
function settled() {
  if (evState === 'conflict') { setStatus('conflict'); return; }
  if (dirty || saving || evState === 'saving') return;
  if (reading) { setStatus('loading'); return; }
  if (evState) setStatus(evState); else if (behind) setStatus('error', 'Couldn’t load the latest'); else setStatus('saved');
  if (liveDue) liveReload();
}
function scheduleSave() {
  if (!dirty || !canSave) return;
  changes++;
  if (evState === 'error') eventsChanged();
  setStatus('saving');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 1200);
}
async function flushSave() {
  if (!canSave) return;
  if (saving || evState === 'saving') { savePending = true; return; }
  saving = true;
  const sent = changes;
  try {
    const doc = { plan: planToSave(), savedAt: new Date().toISOString() };
    const headers = { 'content-type': 'application/json' };
    if (base) headers['if-match'] = base;
    ownWrite = Date.now();
    const w = await fetch('/api/data/plan/' + ID, { method: 'PUT', headers, body: JSON.stringify(doc) });
    if (w.status === 409) { canSave = false; setStatus('conflict'); return; }
    if (!w.ok) throw new Error('Save failed: ' + w.status);
    base = doc.savedAt; dirty = changes !== sent;
  } catch (e) { setStatus('error'); }
  finally { saving = false; if (savePending) { savePending = false; flushSave(); } else settled(); }
}

$('#page-actions').onclick = async e => {
  const link = e.target.closest('a');
  if (!link || !canSave || !unwritten() || e.metaKey || e.ctrlKey) return;
  e.preventDefault();
  if (evState === 'error') eventsChanged();
  clearTimeout(saveTimer);
  await flushSave();
  while (saving || evState === 'saving') await new Promise(r => setTimeout(r, 50));
  if (!unwritten()) link.click();
};

async function loadShared() {
  if (!canSave || !window.PepperState) return null;
  try {
    const r = await fetch('/api/hub', { cache: 'no-store' });
    if (!r.ok) throw new Error(`hub: ${r.status}`);
    const H = await r.json();
    if (!!H.demo !== window.Kit.demo.on) { location.reload(); throw new Error('Demo mode was switched in another window'); }
    const found = sharedFrom(H);
    showArchived(H.docs.decisions || []);
    return found;
  } catch (e) { throw Object.assign(new Error(e.message), { unread: 'shared' }); }
}
function sharedFrom(hub) {
  const eventsDoc = hub.docs['plans/events'], S = window.PepperState.build(window.PepperState.fromHub(hub), { today: localToday() }).S;
  if (!eventsDoc || !eventsDoc.plan || !S.balances.length) return null;
  return { hub, eventsDoc, S, assumptions: S.assumptions, archived: !!(S.decisions.find(d => d.id === ID) || {}).archived };
}
function showArchived(decisions) {
  const entry = decisions.find(d => d.id === ID), host = $('#hero');
  let n = document.getElementById('archived-note');
  if (!entry || !entry.archived) { if (n) n.remove(); return; }
  if (!n) { n = document.createElement('section'); n.id = 'archived-note'; n.className = 'card archived-note'; host.parentNode.insertBefore(n, host); }
  const opt = (entry.options || []).find(o => o.key === entry.decided), other = decisions.find(d => d.base && d.id !== ID);
  n.innerHTML = `<ul class="notes attn">${chip('info', `<b>Archived${typeof entry.archived === 'string' ? ` ${dateName(entry.archived)}` : ''}.</b> ${opt ? `You decided on ${esc(opt.name)}. ` : ''}This simulation no longer drives your plan${other ? `; your ${esc(other.title)} simulation does` : ''}. It stays as it was for reference.`)}</ul>`;
}
const sharedEvents = () => window.Events.fromDecision(shared.eventsDoc.plan.events || [], (plan.events || []).filter(e => !e.local), ID, KEYS, shared.S.path);
function adoptShared(unsent) {
  if (!shared) return;
  const own = (plan.events || []).filter(e => e.local);
  plan.events = own.concat(unsent || window.Events.forDecision(shared.eventsDoc.plan.events || [], ID, KEYS, shared.S.path));
  plan.global = D.applyAssumptions(plan.global, DEFAULTS.global, shared.assumptions);
}
const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
let evTimer = null, evState = null, evSending = false, ownEvents = 0;
function eventsChanged() {
  if (!shared) return;
  evState = 'saving';
  clearTimeout(evTimer);
  evTimer = setTimeout(async () => {
    evTimer = null;
    if (evSending) { eventsChanged(); return; }
    evSending = true;
    let failed = null;
    const doc = shared.eventsDoc, base = doc.savedAt, events = sharedEvents();
    const next = { savedAt: new Date().toISOString(), plan: Object.assign({}, doc.plan, { events }) };
    try {
      ownEvents = Date.now();
      const w = await fetch('/api/data/plans/events', { method: 'PUT', headers: Object.assign({ 'content-type': 'application/json' }, base ? { 'if-match': base } : {}), body: JSON.stringify(next, null, 2) });
      if (!w.ok && w.status !== 409) throw new Error('Save failed: ' + w.status);
      if (w.status === 409) { failed = 'conflict'; canSave = false; clearTimeout(saveTimer); }
      else { doc.plan.events = events; doc.savedAt = next.savedAt; shared = sharedFrom(shared.hub); }
    } catch (e) { failed = 'error'; }
    evSending = false;
    evState = evTimer ? 'saving' : failed;
    settled();
    if (savePending && !saving) { savePending = false; flushSave(); }
  }, 800);
}
function planToSave() {
  const out = JSON.parse(JSON.stringify(plan));
  if (!shared) return out;
  out.events = (out.events || []).filter(e => e.local);
  if (!out.events.length && !DEFAULTS.events.some(e => e.local)) delete out.events;
  const A = shared.assumptions || {};
  for (const [k, a] of Object.entries(D.ASSUMPTION_KEYS)) if (A[a] != null && out.global && +out.global[k] === +A[a] && +DEFAULTS.global[k] !== +A[a]) delete out.global[k];
  return out;
}
let ownWrite = 0, liveT = null, liveDue = null, reads = 0, reading = 0, behind = false;
function liveReload() {
  clearTimeout(liveT);
  liveT = setTimeout(async () => {
    if (unwritten()) return;
    if (liveDue === 'page') { location.reload(); return; }
    const before = changes, turn = reading = ++reads;
    liveDue = null;
    setStatus('loading');
    const next = await loadShared().catch(() => undefined);
    if (reading !== turn) return;
    reading = 0; behind = next === undefined;
    if (changes !== before) liveDue = liveDue || 'shared';
    else if (next) { shared = next; adoptShared(); renderAll(); }
    settled();
  }, 400);
}
function connectLive() {
  if (!canSave) return;
  const elsewhere = k => k !== 'plan/' + ID && !k.startsWith('notes/');
  let retry = 500;
  (function open() {
    let ws;
    try { ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/__live`); } catch (e) { return; }
    ws.onopen = () => { retry = 500; };
    ws.onmessage = e => {
      let m; try { m = JSON.parse(e.data); } catch (err) { return; }
      if (m.t !== 'data') return;
      const keys = m.keys || [], mine = keys.includes('plan/' + ID) && Date.now() - ownWrite > 3000, def = keys.includes('decision/' + ID);
      if (!mine && !def && !keys.some(elsewhere)) return;
      if (keys.every(k => k === 'plans/events') && Date.now() - ownEvents < 3000) return;
      if (mine || def) liveDue = 'page'; else liveDue = liveDue || 'shared';
      liveReload();
    };
    ws.onclose = () => setTimeout(open, retry = Math.min(retry * 2, 10000));
  })();
  fetch('/api/refresh', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"auto":true}' }).catch(() => {});
}

async function savedPlan() {
  try {
    const r = await fetch('/api/data/plan/' + ID, { cache: 'no-store' });
    if (r.status === 404) return {};
    if (!r.ok) throw new Error(`plan/${ID}: ${r.status}`);
    return (await r.json()) || {};
  } catch (e) { throw Object.assign(new Error(e.message), { unread: 'plan' }); }
}
async function boot() {
  fetch('/ui/logos.svg').then(r => r.text()).then(t => { $('#sprite-host').innerHTML = t; }).catch(() => {});
  const get = async key => { const r = await fetch('/api/data/' + key, { cache: 'no-store' }); if (!r.ok) throw new Error(`${key}: ${r.status}`); return r.json(); };
  DOC = await get('decision/' + ID);
  const saved = await savedPlan();
  canSave = true;
  shared = await loadShared();
  DEFAULTS = D.normalize(DOC.plan || {});
  plan = mergeDeep(D.clone(DEFAULTS), saved.plan || {});
  base = saved.savedAt || null;
  KEYS = Object.keys(plan.options || {});
  adoptShared();
  ledgerKey = costsKey = KEYS[0];
  document.title = `${DOC.title || 'Decision'} · Pepper`;
  $('#brand-name').textContent = DOC.title || ID;
  $('#brand-sub').textContent = DOC.kind || 'Decision';
  $('#page-eyebrow').textContent = DOC.kind || 'Decision';
  $('#page-actions').innerHTML = `<a class="btn sm hub-only" href="/#simulations/${ID}/edit">Edit simulation</a>`;
  $('#page-sub').textContent = DOC.crumb || DOC.summary || '';
  ST = optionStyles(KEYS.map(k => Object.assign({ key: k }, plan.options[k])));
  $('#brand-mark').innerHTML = KEYS.slice(0, 3).map(k => ST[k].mark).join('');
  LEVERS = buildLevers();
  renderAll();
  const hash = (location.hash || '').replace('#', '');
  selectTab(TITLES[hash] && !(hash === 'score' && solo()) ? hash : 'overview', false);
  setStatus(canSave ? 'saved' : 'readonly');
  connectLive();
}
const UNREAD = {
  plan: '<h2>Your saved plan couldn’t be loaded</h2><p>So no numbers are shown here, and nothing is saved over your plan. If trying again doesn’t help, reload Pepper: your sign-in may have run out.</p>',
  shared: '<h2>Your balances and budget couldn’t be loaded</h2><p>This simulation starts from them, so no numbers are shown here, and nothing is saved. If trying again doesn’t help, reload Pepper: your sign-in may have run out.</p>',
};
function notLoaded(err) {
  setStatus('error', 'Couldn’t load');
  $('#problems').hidden = false;
  $('#problems').innerHTML = `<div class="card" role="alert"><div class="card-head"><div>${UNREAD[err.unread]
    || `<h2>This decision couldn’t be loaded</h2><p>${esc(err.message)}. It needs a saved simulation named <span class="mono">${esc(ID || '…')}</span>; open it from Pepper.</p>`}</div><button type="button" class="btn sm" data-act="retry">Try again</button></div></div>`;
}
const start = () => { setStatus('loading'); boot().catch(notLoaded); };
start();
})();
