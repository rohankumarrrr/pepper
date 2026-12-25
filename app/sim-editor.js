(function () {
'use strict';
const { $, $$, esc } = window.Kit;
const D = window.Decision, SIM = window.Simulation;
let st = null, CTX = null, EL = null, opening = null, openAt = '';

const clone = o => JSON.parse(JSON.stringify(o));
const getIn = (o, p) => p.split('.').reduce((a, k) => (a == null ? undefined : a[k]), o);
function setIn(o, p, v) { const ks = p.split('.'); let x = o; for (let i = 0; i < ks.length - 1; i++) { if (x[ks[i]] == null) x[ks[i]] = /^\d+$/.test(ks[i + 1]) ? [] : {}; x = x[ks[i]]; } x[ks[ks.length - 1]] = v; }
function mergeDeep(base, saved) {
  if (Array.isArray(saved)) return clone(saved);
  if (saved && typeof saved === 'object' && base && typeof base === 'object' && !Array.isArray(base)) {
    const out = clone(base);
    for (const k of Object.keys(saved)) out[k] = k in base ? mergeDeep(base[k], saved[k]) : clone(saved[k]);
    return out;
  }
  return saved === undefined ? base : saved;
}
const money = v => (v == null || v === '' ? '' : '$' + Math.round(+v).toLocaleString('en-US'));
const LOCK = '<svg viewBox="0 0 12 12" aria-hidden="true"><rect x="2.5" y="5.5" width="7" height="5" fill="none" stroke="currentColor"/><path d="M4 5.5V4a2 2 0 0 1 4 0v1.5" fill="none" stroke="currentColor"/></svg>';

window.addEventListener('hashchange', () => { if (location.hash === openAt) return; opening = null; if (st) st.away = true; });
const readFrom = s => JSON.stringify([(s.prevDoc || {}).savedAt, s.planSavedAt, s.entry]);
async function read(key, ifNone) {
  const r = await fetch(`/api/data/${key}`, { cache: 'no-store' });
  if (r.status === 404 && ifNone) return ifNone;
  if (!r.ok) throw new Error(`${key}: ${r.status}`);
  return r.json();
}
async function load(ctx) {
  const id = ctx.id, entry = id ? ctx.decisions.find(d => d.id === id) : null, M = id ? ctx.models[id] : null;
  const template = await fetch('/api/data/decision-template', { cache: 'no-store' }).then(r => r.json()).catch(() => null);
  const late = SIM.recentAverages(ctx.actuals);
  const s = { id, entry, template, lately: late && late.costs, latelyMonths: late && late.months, errors: [], locks: {}, base: (entry && entry.base) || '' };
  s.sources = {};
  for (const d of ctx.decisions) {
    const sh = ctx.models[d.id] && ctx.models[d.id].shared;
    for (const [k, O] of Object.entries((sh && sh.options) || {})) s.sources[`copy:${d.id}:${k}`] = { label: `A copy of your ${O.name} offer`, detail: d.title, option: O, keepBrand: true };
  }
  const T = (template && template.plan && template.plan.options) || {};
  if (T.bigtech) s.sources.bigtech = { label: 'Big-tech job', detail: 'RSUs, a bonus and promotions; moves to the city', option: T.bigtech, useLately: true };
  if (T.startup) s.sources.startup = { label: 'Startup', detail: 'Stock options, a smaller salary; in the city', option: T.startup, useLately: true };
  if (T.remote) s.sources.remote = { label: 'Remote job', detail: 'No move; perks for working from home', option: T.remote, useLately: true };
  s.sources.blank = { label: 'Blank', detail: 'Start from zero', option: null, useLately: true };
  if (!id) {
    s.mode = 'new';
    s.form = { title: '', summary: '', kind: 'Job offer', horizon: +ctx.today.slice(0, 4) + 5, options: [{ pending: true }], factors: [], sliders: null };
  } else {
    s.mode = 'edit';
    const [terms, saved] = await Promise.all([read(`decision/${id}`), read(`plan/${id}`, {})]);
    Object.assign(s, { prevDoc: terms, planSavedAt: saved.savedAt || null, shown: Object.assign({}, terms, { plan: mergeDeep(terms.plan, saved.plan || {}) }) });
    s.form = SIM.toForm(s.shown, entry);
    const L = s.prevDoc.locked || {};
    for (const { key } of s.form.options) s.locks[key] = { vesting: !!L[`options.${key}.equity.vestPcts`], refreshVesting: !!L[`options.${key}.equity.refreshVestPcts`] };
  }
  return s;
}
const lockOf = key => (st && st.locks && st.locks[key]) || {};

const fid = p => 'se-' + p.replace(/[^a-zA-Z0-9]+/g, '-');
function f(label, path, type, o) {
  o = Object.assign({}, o || {});
  const fx = !o.lock && st.prevDoc && st.prevDoc.locked && path.match(/^options\.(\d+)\.option\.(.+)$/);
  if (fx) { const e = st.form.options[+fx[1]]; o.lock = st.prevDoc.locked[`options.${e.key}.${fx[2]}`] || null; }
  const v = getIn(st.form, path), id = fid(path), dis = o.lock ? ' disabled' : '';
  const lock = o.lock ? ` <span class="lock">${LOCK}${esc(typeof o.lock === 'string' ? o.lock : 'Fixed')}</span>` : '';
  const hint = o.hint ? `<span class="hint">${esc(o.hint)}</span>` : '';
  if (type === 'check') return `<div class="field check"><input type="checkbox" id="${id}" data-se="${path}" ${v ? 'checked' : ''}${dis}><label for="${id}">${esc(label)}${lock}</label>${hint}</div>`;
  let input;
  if (type === 'select') input = `<select id="${id}" data-se="${path}"${dis}>${o.opts.map(([val, l]) => `<option value="${esc(val)}" ${String(v) === String(val) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  else if (type === 'textarea') input = `<textarea class="wrap-text" rows="1" id="${id}" data-se="${path}"${o.placeholder ? ` placeholder="${esc(o.placeholder)}"` : ''}${dis}>${esc(v == null ? '' : v)}</textarea>`;
  else if (type === 'num') input = `<input type="number" id="${id}" data-se="${path}" data-num="${o.nullable ? 'null' : '1'}" value="${v == null ? '' : v}" step="${o.step || 'any'}"${o.min != null ? ` min="${o.min}"` : ''}${dis}>`;
  else input = `<input type="${type}" id="${id}" data-se="${path}" value="${esc(v == null ? '' : v)}"${o.placeholder ? ` placeholder="${esc(o.placeholder)}"` : ''}${dis}>`;
  return `<div class="field${o.lock ? ' locked' : ''}${o.wide ? ' se-wide' : ''}"><label for="${id}">${esc(label)}${o.req ? ' <span class="se-req">required</span>' : ''}${lock}</label>${input}${hint}</div>`;
}
const seg = (path, opts, cur, lock) => `<div class="seg" role="group">${opts.map(([v, l]) => `<button type="button" data-seg="${path}" data-val="${esc(v)}" aria-pressed="${String(cur) === String(v)}"${lock ? ' disabled' : ''}>${esc(l)}</button>`).join('')}</div>`;

function render(el, ctx) {
  CTX = ctx; EL = el; openAt = location.hash;
  const target = ctx.id || 'new', holds = () => st && st.target === target;
  if (holds() && (st.mode === 'new' || !st.away)) { st.away = false; draw(); return; }
  el.innerHTML = '<p class="note-p">Loading…</p>';
  const mine = opening = load(ctx).then(s => {
    if (opening !== mine) return;
    if (!holds() || readFrom(st) !== readFrom(s)) st = Object.assign(s, { target });
    st.away = false;
    draw();
  }).catch(e => { if (opening === mine) el.innerHTML = `<p class="note-p">Couldn’t open this simulation: ${esc(e.message)}</p>`; });
}
function draw() {
  const F = st.form, ctx = CTX;
  $('#page-title').textContent = st.mode === 'new' ? 'Add a simulation' : `Edit ${F.title || 'simulation'}`;
  ctx.setSub(st.mode === 'new' ? 'Fill in what you know; everything else starts from a sensible default. It starts where your plan’s forecast has you.' : 'Saving makes what its dashboard shows now the simulation itself.', st.mode === 'new' ? 'Fill in what you know; the rest starts from defaults.' : undefined);
  if (ctx.actions) {
    ctx.actions.innerHTML = `<a class="btn sm" href="${st.mode === 'new' ? '#overview' : `#sim/${esc(st.id)}`}" data-se-act="cancel">Cancel</a><button type="button" class="btn sm primary" data-se-act="save"${st.saving ? ' disabled aria-busy="true"' : ''}>${st.saving ? 'Saving…' : st.mode === 'new' ? 'Save simulation' : 'Save changes'}</button>`;
    $$('[data-se-act]', ctx.actions).forEach(b => b.addEventListener('click', () => act(b.dataset.seAct, b)));
  }
  EL.innerHTML = `
    ${st.errors.length ? `<section class="se-errors" role="alert"><b>Before it can be saved</b><ul>${st.errors.map(e => `<li>${esc(e)}</li>`).join('')}</ul></section>` : ''}
    ${aboutCard()}
    ${F.options.map((e, i) => (e.pending ? presetCard(i) : optionCard(i))).join('')}
    ${addOptionRow()}
    ${F.options.length > 1 ? scorecardCard() : ''}
    ${slidersCard()}`;
  wire();
  if (window.Kit && window.Kit.growText) window.Kit.growText(EL); else $$('textarea.wrap-text, textarea.cell-text', EL).forEach(t => { if (!t.offsetParent) return; t.style.height = 'auto'; t.style.height = t.scrollHeight + 2 + 'px'; });
}

function aboutCard() {
  const F = st.form, named = F.options.filter(e => !e.pending);
  const others = CTX.decisions.filter(d => d.base && d.id !== st.id);
  return `<div class="card"><div class="card-head"><div><h2>Simulation</h2><p>${F.options.length > 1 ? 'What you’re deciding between. Each option below is one path.' : 'One path to project. Add an option to compare it with another.'}</p></div></div>
    <div class="fields">
      ${f('Title', 'title', 'text', { req: true, placeholder: 'Job A vs. job B', wide: true })}
      ${f(F.options.length > 1 ? 'What you’re deciding' : 'Summary', 'summary', 'textarea', { placeholder: 'What each one is, in a line', wide: true })}
      ${f('Kind', 'kind', 'text', { placeholder: 'Job offer' })}
      ${f(F.options.length > 1 ? 'Compare through' : 'Project through', 'horizon', 'num', { step: 1, min: +CTX.today.slice(0, 4) + 2, hint: 'December of this year.' })}
      <div class="field"><label for="se-base">Your plan follows</label><select id="se-base" data-se-base>${[['', 'Not this simulation']].concat(named.map(e => [e.key, e.option.name])).map(([v, l]) => `<option value="${esc(v)}" ${st.base === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
        <span class="hint">The option your budget, forecast and Net worth follow.${others.length ? ` Choosing one takes it from ${others.map(d => esc(d.title)).join(', ')}.` : ''}</span></div>
    </div></div>`;
}

function presetCard(i) {
  return `<div class="card se-pending"><div class="card-head"><div><h2>Option ${i + 1}</h2><p>Pick where it starts; you can change every number after.</p></div>${st.form.options.length > 1 ? `<button type="button" class="icon-btn" data-se-act="remove" data-i="${i}" aria-label="Remove option ${i + 1}">×</button>` : ''}</div>
    <div class="se-presets">${Object.entries(st.sources).map(([k, s]) => `<button type="button" class="se-preset" data-se-act="preset" data-i="${i}" data-preset="${esc(k)}"><b>${esc(s.label)}</b><span>${esc(s.detail || '')}</span></button>`).join('')}</div></div>`;
}
function addOptionRow() {
  return `<div class="se-add"><button type="button" class="btn sm add" data-se-act="add">Add an option</button><span class="note-p">One option projects a single path. Add more to compare them side by side.</span></div>`;
}

function optionCard(i) {
  const e = st.form.options[i], O = e.option, L = lockOf(e.key), p = `options.${i}.option`;
  const P = O.pay || {}, lv = Array.isArray(P.levels) ? P.levels : null, E = O.equity, base = lv ? `${p}.pay.levels.0.base` : `${p}.pay.base`;
  const kind = E ? E.kind : 'none', moving = O.moveOn != null, where = D.cityOf(O).full;
  const vest = E && E.kind === 'rsu' ? SIM.vestKey(E) : null;
  const refVest = E && E.kind === 'rsu' ? SIM.refreshVestKey(E) : null;
  const refVestLock = !!L.refreshVesting;
  return `<div class="card se-option" id="se-opt-${i}"><div class="card-head"><div><h2>${esc(O.name || `Option ${i + 1}`)}</h2><p>${esc(e.presetLabel || (st.mode === 'new' ? '' : 'As its dashboard shows it now'))}</p></div>${st.form.options.length > 1 ? `<button type="button" class="icon-btn" data-se-act="remove" data-i="${i}" aria-label="Remove ${esc(O.name)}">×</button>` : ''}</div>
    <p class="subhead">Pay</p>
    <div class="fields">
      ${f('Name', `${p}.name`, 'text', { req: true, lock: L.name ? 'Fixed' : null })}
      ${f('Start date', `${p}.start`, 'date', { req: true })}
      ${f('Base salary', base, 'num', { req: true, step: 1000 })}
      ${f('Raises (%/yr)', `${p}.pay.raise`, 'num', { step: 0.5, hint: 'Each year on the anniversary of reaching a level.' })}
      ${L.bonus ? `<div class="field locked"><label>Annual bonus <span class="lock">${LOCK}None</span></label><input disabled value="—"><span class="hint">${esc(L.bonus)}</span></div>` : f('Annual bonus (% of base)', `${p}.pay.bonus.pct`, 'num', { step: 0.5, nullable: true, hint: 'Leave empty for none.' })}
      ${f('Sign-on bonus', `${p}.signOn`, 'num', { step: 500 })}
      ${f('Second-year sign-on', `${p}.signOnYear2`, 'num', { step: 500, nullable: true, hint: 'Spread over the second year’s paychecks.' }) + f('Paid once a month', `${p}.pay.monthly`, 'check', { hint: 'Your lowest cash then counts the wait for payday.' })}
    </div>
    <p class="subhead">Stock</p>
    ${L.equityKind ? '' : seg(`${p}.equity`, [['none', 'None'], ['rsu', 'RSUs'], ['options', 'Stock options']], kind)}
    ${kind === 'rsu' ? `<div class="fields">
      ${f('New-hire RSU grant ($)', `${p}.equity.newHire`, 'num', { step: 5000, hint: 'The dollar value of the grant.' })}
      ${f('Stock price change (%/yr)', `${p}.equity.priceGrowth`, 'num', { step: 1 })}
      <div class="field se-vest se-wide${L.vesting ? ' locked' : ''}"><label for="se-vest-${i}">New-hire vesting${L.vesting ? ` <span class="lock">${LOCK}Offer</span>` : ''}</label><select id="se-vest-${i}" data-se-vest="${i}"${L.vesting ? ' disabled' : ''}>${Object.entries(SIM.VEST).map(([k, v]) => `<option value="${k}" ${vest === k ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}${vest === 'custom' ? '<option value="custom" selected>As set in the file</option>' : ''}</select></div>
      <div class="field se-vest se-wide${refVestLock ? ' locked' : ''}"><label for="se-refvest-${i}">Promo &amp; refresh vesting${refVestLock ? ` <span class="lock">${LOCK}Offer</span>` : ''}</label><select id="se-refvest-${i}" data-se-refvest="${i}"${refVestLock ? ' disabled' : ''}><option value="same" ${refVest === 'same' ? 'selected' : ''}>Same as new-hire grant</option>${Object.entries(SIM.VEST).map(([k, v]) => `<option value="${k}" ${refVest === k ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}${refVest === 'custom' ? '<option value="custom" selected>As set in the file</option>' : ''}</select></div>
    </div>` : kind === 'options' ? `<div class="fields">
      ${f('Options granted', `${p}.equity.options`, 'num', { step: 1000 })}
      ${f('Strike price ($)', `${p}.equity.strike`, 'num', { step: 0.01 })}
      ${f('Latest round price ($)', `${p}.equity.pref`, 'num', { step: 0.01 })}
      ${f('Fully diluted shares', `${p}.equity.fdShares`, 'num', { step: 100000 })}
    </div>` : '<p class="note-p">No stock with this option.</p>'}
    <p class="subhead">Retirement</p>
    <div class="fields">
      ${f('Your 401(k) ($/yr)', `${p}.k401Annual`, 'num', { step: 500 })}
      ${f('Employer match (% of yours)', `${p}.matchRate`, 'num', { step: 5 })}
      ${O.matchUpToPct != null ? f('Matched on up to (% of base pay)', `${p}.matchUpToPct`, 'num', { step: 0.5 }) : f('Match up to ($/yr)', `${p}.matchMax`, 'num', { step: 500 })}
    </div>
    <p class="subhead">Where you’ll live</p>
    <div class="se-row">${seg(`${p}.moveOn`, [['home', 'At home']].concat(Object.entries(D.CITIES).map(([c, C]) => [c, `Move to ${C.full}`])), moving ? O.city || 'nyc' : 'home')}${!moving ? '' : O.moveOn === 'start' ? `<p class="note-p">You move to ${esc(where)} the month the job starts.</p>` : f('Move in', `${p}.moveOn`, 'month')}</div>
    <div class="fields">${O.city === 'other' ? f('Which city', `${p}.place`, 'text', { hint: 'Its rent goes under Living costs below.' }) : ''}${f('State and city income tax (% of pay)', `${p}.stateTaxPct`, 'num', { step: 0.1, min: 0, nullable: true, req: O.city === 'other', hint: O.city === 'other' ? 'Your effective rate there: 0 if there is none.' : 'Leave empty for a New York City job (Pepper works out New York’s) or one in Seattle or Austin. Anywhere else, type your effective rate.' })}</div>
    ${costsTable(i)}
    <details class="disc se-more"${st.openMore && st.openMore[i] ? ' open' : ''} data-more="${i}"><summary>More: promotions, refreshers, perks, office, move-in, clawback</summary>${moreFields(i)}</details>
  </div>`;
}

function costsTable(i) {
  const O = st.form.options[i].option, X = O.expenses || {}, p = `options.${i}.option.expenses`;
  const cols = [['preStart', 'Before you start']].concat(D.livesAtHome(O) ? [['home', 'At home']] : []), where = D.cityOf(O).full;
  if (O.moveOn != null) {
    const inCity = X.city || {};
    const byYear = Object.keys(inCity).length && Object.keys(inCity).every(y => /^\d{4}$/.test(y));
    if (byYear) Object.keys(inCity).sort().forEach(y => cols.push([`city.${y}`, `${where} ${y}`])); else cols.push(['city', where]);
  }
  const L = st.lately;
  const total = c => D.CATS.reduce((a, [k]) => a + (+getIn(X, `${c}.${k}`) || 0), 0);
  return `<p class="subhead">Living costs a month${L ? ` <button type="button" class="linkish" data-se-act="lately" data-i="${i}">Use what you actually spend for before you start and at home</button>` : ''}</p>
    <div class="tbl-wrap"><table class="tbl edit se-costs"><thead><tr><th>Category</th>${L ? `<th class="r">You, lately</th>` : ''}${cols.map(([, l]) => `<th class="r">${esc(l)}</th>`).join('')}</tr></thead><tbody>
      ${D.CATS.map(([k, l]) => `<tr><td>${esc(l)}</td>${L ? `<td class="r muted">${money(L[k] || 0)}</td>` : ''}${cols.map(([c]) => `<td class="r"><input type="number" step="10" min="0" data-se="${p}.${c}.${k}" data-num="1" value="${getIn(X, `${c}.${k}`) == null ? '' : getIn(X, `${c}.${k}`)}" aria-label="${esc(l)}, ${esc(c)}"></td>`).join('')}</tr>`).join('')}
      <tr class="total"><td>Total</td>${L ? `<td class="r muted">${money(D.CATS.reduce((a, [k]) => a + (L[k] || 0), 0))}</td>` : ''}${cols.map(([c]) => `<td class="r" data-se-total="${i}:${c}">${money(total(c))}</td>`).join('')}</tr>
    </tbody></table></div>
    ${L ? `<p class="note-p">“You, lately” is your average spending over ${st.latelyMonths.map(m => D.monthLabel(D.ymOf(m))).join(', ')}.${O.moveOn != null ? ` It isn’t from living in ${esc(where)}, so city costs start from the preset.` : ''}</p>` : ''}`;
}

const AMT = pk => (pk.kind === 'oneTime' || pk.kind === 'reimburse' ? 'amount' : 'monthly');
function moreFields(i) {
  const e = st.form.options[i], O = e.option, L = lockOf(e.key), p = `options.${i}.option`, P = O.pay || {}, lv = Array.isArray(P.levels) ? P.levels : [], E = O.equity;
  const rsu = E && E.kind === 'rsu';
  const levels = L.levels ? `<p class="note-p">${LOCK} ${esc(L.levels)}</p>` : `
    <div class="tbl-wrap"><table class="tbl edit se-mini"><thead><tr><th>Promotion</th><th>When</th><th class="r">Years after the last / date</th><th class="r">New base</th>${rsu ? '<th class="r">Promotion grant</th><th class="r">Refresh ($/yr)</th>' : ''}<th></th></tr></thead><tbody>
      ${lv.slice(1).map((Lv, j) => { const k = j + 1, q = `${p}.pay.levels.${k}`; return `<tr>
        <td><input type="text" data-se="${q}.name" value="${esc(Lv.name || '')}" aria-label="Level name"></td>
        <td><select data-se-when="${i}:${k}" aria-label="When">${[['after', 'Years after'], ['date', 'On a date']].map(([v, l]) => `<option value="${v}" ${(Lv.date != null ? 'date' : 'after') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
        <td class="r">${Lv.date != null ? `<input type="date" data-se="${q}.date" value="${esc(Lv.date)}">` : `<input type="number" step="0.5" data-se="${q}.after" data-num="null" value="${Lv.after == null ? '' : Lv.after}" placeholder="never">`}</td>
        <td class="r"><input type="number" step="1000" data-se="${q}.base" data-num="1" value="${Lv.base == null ? '' : Lv.base}"></td>
        ${rsu ? `<td class="r"><input type="number" step="5000" data-se="${q}.grant" data-num="1" value="${Lv.grant || 0}"></td><td class="r"><input type="number" step="5000" data-se="${q}.refresh" data-num="1" value="${Lv.refresh || 0}"></td>` : ''}
        <td><button type="button" class="icon-btn" data-se-act="del-level" data-i="${i}" data-k="${k}" aria-label="Remove promotion">×</button></td></tr>`; }).join('')}
    </tbody></table></div>
    <div class="row-actions"><button type="button" class="btn sm add" data-se-act="add-level" data-i="${i}">Add a promotion</button></div>`;
  const perks = (O.perks || []).map((pk, j) => `<tr>
    <td><input type="text" data-se="${p}.perks.${j}.label" value="${esc(pk.label || '')}" aria-label="Perk"${L.perksFixed ? ' disabled' : ''}></td>
    <td><select data-se-perkkind="${i}:${j}" aria-label="Kind"${L.perksFixed ? ' disabled' : ''}>${[['wage', 'Monthly, taxed as pay'], ['commuter', 'Monthly commuter, pre-tax'], ['oneTime', 'One-time'], ['reimburse', 'Paid back for what you spend']].map(([v, l]) => `<option value="${v}" ${pk.kind === v ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
    <td class="r"><input type="number" step="10" data-se="${p}.perks.${j}.${AMT(pk)}" data-num="1" value="${pk[AMT(pk)] || 0}" aria-label="Amount"${L.perksFixed ? ' disabled' : ''}></td>
    <td>${L.perksFixed ? '' : `<button type="button" class="icon-btn" data-se-act="del-perk" data-i="${i}" data-k="${j}" aria-label="Remove perk">×</button>`}</td></tr>${pk.kind === 'oneTime' && !L.perksFixed ? `<tr><td colspan="4"><div class="fields">
      ${f('Paid on', `${p}.perks.${j}.date`, 'date', { hint: 'Leave empty if it comes with the first paycheck.' })}
      ${f('Withheld for tax (%)', `${p}.perks.${j}.withheldPct`, 'num', { step: 0.01, min: 0, nullable: true, hint: 'The amount above is what lands. Leave empty if it isn’t taxed.' })}
    </div></td></tr>` : ''}`).join('');
  const moveIn = Object.keys(O.moveIn || {}).filter(k => k !== 'depositAuto');
  return `<div class="se-more-body">
    <p class="subhead">Promotions</p>${levels}
    ${rsu ? `<p class="subhead">Refresh grants</p><div class="fields">
      ${lv.length ? f(`${lv[0].name || 'First level'}: refresh ($/yr)`, `${p}.pay.levels.0.refresh`, 'num', { step: 5000 }) : ''}
      ${f('Granted in month (1–12)', `${p}.equity.refresh.month`, 'num', { step: 1, min: 1 })}
      ${f('First refresh year', `${p}.equity.refresh.startYear`, 'num', { step: 1 })}
      ${f('After a promotion too', `${p}.equity.refresh.afterPromotion`, 'check')}
    </div>` : ''}
    ${E && E.kind === 'options' ? `<p class="subhead">Stock options</p><div class="fields">
      ${f('Dilution before a sale (%)', `${p}.equity.dilution`, 'num', { step: 5 })}
      ${f('Tax on option gains (%)', `${p}.equity.taxRate`, 'num', { step: 1 })}
      ${f('Cliff (months)', `${p}.equity.cliffMonths`, 'num', { step: 1 })}
      ${f('Vesting (months)', `${p}.equity.vestMonths`, 'num', { step: 1 })}
    </div>${outcomesTable(i)}` : ''}
    ${(P.bonus && P.bonus.pct) ? `<p class="subhead">Bonus</p><div class="fields">${f('Paid in month (1–12)', `${p}.pay.bonus.month`, 'num', { step: 1, min: 1, hint: 'On the previous year’s base.' })}</div>` : ''}
    <p class="subhead">Sign-on clawback</p><div class="fields">
      ${f('Repay if you leave within (months)', `${p}.signOnClawback.months`, 'num', { step: 1, lock: L.clawback ? 'Offer' : null })}
      ${f('Prorated', `${p}.signOnClawback.prorated`, 'check', { lock: L.clawback ? 'Offer' : null })}
    </div>
    <p class="subhead">Perks</p>
    ${(O.perks || []).length ? `<div class="tbl-wrap"><table class="tbl edit se-mini"><thead><tr><th>Perk</th><th>Kind</th><th class="r">Amount</th><th></th></tr></thead><tbody>${perks}</tbody></table></div>` : '<p class="note-p">None.</p>'}
    ${L.perksFixed ? '' : `<div class="row-actions"><button type="button" class="btn sm add" data-se-act="add-perk" data-i="${i}">Add a perk</button></div>`}
    ${L.officeFixed ? '' : `<p class="subhead">Office</p><div class="fields">
      ${f('Goes to an office', `${p}.office`, 'check')}
      ${O.office ? `${f('Days a week', `${p}.office.days`, 'num', { step: 0.5 })}${f('Free lunch there', `${p}.office.freeLunch`, 'check')}${f('Round trip from home ($)', `${p}.office.homeRoundTrip`, 'num', { step: 1, nullable: true, hint: 'While you live at home.' })}` : ''}
    </div>`}
    ${O.moveOn != null ? `<p class="subhead">Move-in costs</p><div class="fields">
      ${f('Deposit of one month’s rent', `${p}.moveIn.depositAuto`, 'check')}
      ${moveIn.map(k => f(k.replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase()), `${p}.moveIn.${k}`, 'num', { step: 100 })).join('')}
    </div>` : ''}
    <p class="subhead">After-tax 401(k)</p><div class="fields">${f('Converted to Roth (mega backdoor)', `${p}.afterTax`, 'check', { hint: 'If the plan allows it.' })}</div>
  </div>`;
}
function outcomesTable(i) {
  const O = st.form.options[i].option, list = (O.equity && O.equity.outcomes) || [], p = `options.${i}.option.equity.outcomes`;
  return `<div class="tbl-wrap"><table class="tbl edit se-mini"><thead><tr><th>How it ends</th><th class="r">Company value</th><th class="r">Chance (%)</th><th></th></tr></thead><tbody>
    ${list.map((x, j) => `<tr><td><input type="text" data-se="${p}.${j}.name" value="${esc(x.name || '')}" aria-label="Outcome"></td><td class="r"><input type="number" step="1000000" data-se="${p}.${j}.valuation" data-num="1" value="${x.valuation || 0}" aria-label="Value"></td><td class="r"><input type="number" step="1" data-se="${p}.${j}.prob" data-num="1" value="${x.prob || 0}" aria-label="Chance"></td><td><button type="button" class="icon-btn" data-se-act="del-outcome" data-i="${i}" data-k="${j}" aria-label="Remove outcome">×</button></td></tr>`).join('')}
  </tbody></table></div><div class="row-actions"><button type="button" class="btn sm add" data-se-act="add-outcome" data-i="${i}">Add an outcome</button><span class="note-p">Chances should add up to 100%: now ${list.reduce((a, x) => a + (+x.prob || 0), 0)}%.</span></div>`;
}

function scorecardCard() {
  const F = st.form, named = F.options.filter(e => !e.pending);
  return `<details class="card disc se-card"${st.openScore ? ' open' : ''} data-score><summary><h2>Scorecard</h2><span class="note-p">What money doesn’t capture: each factor weighted 1–5 and scored 1–5 per option.</span></summary>
    ${F.factors.length ? `<div class="tbl-wrap"><table class="tbl edit se-mini"><thead><tr><th>Factor</th><th class="r">Weight</th>${named.map(e => `<th class="r">${esc(e.option.name)}</th>`).join('')}<th></th></tr></thead><tbody>
      ${F.factors.map((x, j) => `<tr><td><input type="text" data-se="factors.${j}.name" value="${esc(x.name || '')}" aria-label="Factor"></td>
        <td class="r">${score(`factors.${j}.weight`, x.weight)}</td>${named.map(e => `<td class="r">${score(`factors.${j}.scores.${e.key}`, scoreOf(x, e))}</td>`).join('')}
        <td><button type="button" class="icon-btn" data-se-act="del-factor" data-k="${j}" aria-label="Remove factor">×</button></td></tr>`).join('')}
    </tbody></table></div>` : '<p class="note-p">No factors yet.</p>'}
    <div class="row-actions"><button type="button" class="btn sm add" data-se-act="add-factor">Add a factor</button></div></details>`;
}
const scoreOf = (x, e) => { const v = (x.scores || {})[e.key]; return v == null && e.fresh ? 3 : v; };
const score = (path, v) => `<select data-se="${path}" data-num="1" aria-label="Score">${v == null ? '<option value="" selected disabled>—</option>' : ''}${[1, 2, 3, 4, 5].map(n => `<option value="${n}" ${+v === n ? 'selected' : ''}>${n}</option>`).join('')}</select>`;

function slidersCard() {
  const opts = Object.fromEntries(st.form.options.filter(e => !e.pending).map(e => [e.key, e.option]));
  const cat = SIM.sliderCatalog(opts), chosen = st.form.sliders ? new Set(st.form.sliders) : new Set(cat.filter(s => s.on).map(s => s.path));
  return `<details class="card disc se-card"${st.openSliders ? ' open' : ''} data-sliders><summary><h2>Sliders on its dashboard</h2><span class="note-p">The what-ifs you can drag; “compare through” is always there.</span></summary>
    ${cat.length ? `<div class="se-sliders">${cat.map(s => `<label class="field check"><input type="checkbox" data-se-slider="${esc(s.path)}" ${chosen.has(s.path) ? 'checked' : ''}><span>${esc(s.label)}</span></label>`).join('')}</div>` : '<p class="note-p">Pick a preset for each option first.</p>'}</details>`;
}

function readInput(el) {
  if (el.type === 'checkbox') return el.checked;
  if (el.dataset.num) { if (el.value === '') return el.dataset.num === 'null' ? null : 0; const v = parseFloat(el.value); return isFinite(v) ? v : 0; }
  return el.value;
}
function wire() {
  $$('[data-se]', EL).forEach(el => {
    const on = () => {
      const path = el.dataset.se, v = readInput(el);
      if (/\.office$/.test(path)) { setIn(st.form, path, v ? { days: 3, freeLunch: false, homeRoundTrip: null } : null); draw(); return; }
      if (/\.pay\.bonus\.pct$/.test(path)) { const opt = getIn(st.form, path.replace(/\.pay\.bonus\.pct$/, '')); if (v == null || v === 0) { delete opt.pay.bonus; draw(); return; } opt.pay.bonus = Object.assign({ month: 3 }, opt.pay.bonus, { pct: v }); return; }
      if (/\.signOnClawback\./.test(path) && getIn(st.form, path.replace(/\.(months|prorated)$/, '')) == null) setIn(st.form, path.replace(/\.(months|prorated)$/, ''), { months: 12, prorated: false });
      setIn(st.form, path, v);
      const m = path.match(/^options\.(\d+)\.option\.expenses\.(.+)\.[a-zA-Z]+$/);
      if (m) { const X = st.form.options[+m[1]].option.expenses, t = $(`[data-se-total="${m[1]}:${m[2]}"]`, EL); if (t) t.textContent = money(D.CATS.reduce((a, [k]) => a + (+getIn(X, `${m[2]}.${k}`) || 0), 0)); }
      if (/\.name$/.test(path) && /^options\.\d+\.option\.name$/.test(path)) { const h = el.closest('.se-option').querySelector('h2'); if (h) h.textContent = v || 'Option'; }
    };
    el.addEventListener(el.type === 'checkbox' || el.tagName === 'SELECT' ? 'change' : 'input', on);
  });
  $$('[data-seg]', EL).forEach(b => b.addEventListener('click', () => {
    const path = b.dataset.seg, v = b.dataset.val, i = +path.split('.')[1], O = st.form.options[i].option, T = (st.template && st.template.plan.options) || {};
    if (/\.equity$/.test(path)) {
      if (v === 'none') O.equity = null;
      else if (v === 'rsu' && (!O.equity || O.equity.kind !== 'rsu')) O.equity = SIM.setVest({ kind: 'rsu', newHire: 0, priceGrowth: 0, refresh: null }, 'cliff4');
      else if (v === 'options' && (!O.equity || O.equity.kind !== 'options')) O.equity = Object.assign(clone((T.startup || {}).equity || { kind: 'options', cliffMonths: 12, vestMonths: 48, outcomes: [] }), { options: 0, strike: 0, pref: 0 });
    }
    if (/\.moveOn$/.test(path)) {
      if (v === (O.moveOn != null ? O.city || 'nyc' : 'home')) return;
      const city = D.CITIES[v];
      delete O.city; delete O.housing; delete O.place;
      if (v !== 'other') delete O.stateTaxPct;
      if (v === 'home') O.moveOn = null;
      else {
        if (v === 'other') O.city = 'other';
        if (city.housing) Object.assign(O, { city: v, housing: clone(city.housing), moveOn: 'start' });
        else O.moveOn = O.moveOn && O.moveOn !== 'start' ? O.moveOn : String(O.start || CTX.today).slice(0, 7);
        O.expenses = O.expenses || {};
        if (!O.expenses.city) O.expenses.city = clone(((T.bigtech || {}).expenses || {}).city || SIM.zeroCosts());
        if (!O.moveIn || !Object.keys(O.moveIn).length) O.moveIn = clone((T.bigtech || {}).moveIn || { depositAuto: true });
      }
    }
    draw();
  }));
  $$('[data-se-vest]', EL).forEach(s => s.addEventListener('change', () => { const O = st.form.options[+s.dataset.seVest].option; if (SIM.VEST[s.value]) SIM.setVest(O.equity, s.value); }));
  $$('[data-se-refvest]', EL).forEach(s => s.addEventListener('change', () => { const O = st.form.options[+s.dataset.seRefvest].option; if (s.value === 'same' || SIM.VEST[s.value]) SIM.setRefreshVest(O.equity, s.value); }));
  $$('[data-se-when]', EL).forEach(s => s.addEventListener('change', () => {
    const [i, k] = s.dataset.seWhen.split(':').map(Number), Lv = st.form.options[i].option.pay.levels[k];
    if (s.value === 'date') { delete Lv.after; Lv.date = `${+CTX.today.slice(0, 4) + 2}-03-01`; } else { delete Lv.date; Lv.after = 2; }
    draw();
  }));
  $$('[data-se-perkkind]', EL).forEach(s => s.addEventListener('change', () => {
    const [i, j] = s.dataset.sePerkkind.split(':').map(Number), pk = st.form.options[i].option.perks[j], amt = pk[AMT(pk)];
    pk.kind = s.value; delete pk.amount; delete pk.monthly; delete pk.yearly; delete pk.every; delete pk.covers; delete pk.taxed; delete pk.date; delete pk.withheldPct; delete pk.clawback; delete pk.note;
    if (s.value === 'reimburse') pk.every = 3;
    pk[AMT(pk)] = amt || 0;
    draw();
  }));
  $$('[data-se-slider]', EL).forEach(c => c.addEventListener('change', () => { st.form.sliders = $$('[data-se-slider]', EL).filter(x => x.checked).map(x => x.dataset.seSlider); }));
  const base = $('[data-se-base]', EL); if (base) base.addEventListener('change', () => { st.base = base.value; });
  $$('details[data-more]', EL).forEach(d => d.addEventListener('toggle', () => { (st.openMore = st.openMore || {})[d.dataset.more] = d.open; }));
  const sc = $('details[data-score]', EL); if (sc) sc.addEventListener('toggle', () => { st.openScore = sc.open; });
  const sl = $('details[data-sliders]', EL); if (sl) sl.addEventListener('toggle', () => { st.openSliders = sl.open; });
  $$('[data-se-act]', EL).forEach(b => b.addEventListener('click', () => act(b.dataset.seAct, b)));
}

const unsavedKey = () => `new-${st.added = (st.added || 0) + 1}`, isUnsaved = key => key.startsWith('new-');
function act(a, el) {
  const F = st.form, i = el && el.dataset.i != null ? +el.dataset.i : null, k = el && el.dataset.k != null ? +el.dataset.k : null;
  const O = i != null && F.options[i] && F.options[i].option;
  if (a === 'save') return save();
  if (a === 'cancel') { if (st.mode === 'edit') st = null; return; }
  if (a === 'preset') {
    const src = st.sources[el.dataset.preset], opt = SIM.fromPreset(el.dataset.preset === 'blank' ? null : el.dataset.preset, st.sources, { today: CTX.today, lately: st.lately });
    if (el.dataset.preset === 'blank') opt.name = `Option ${i + 1}`;
    F.options[i] = { key: unsavedKey(), option: opt, presetLabel: `Started from: ${src.label.replace(/^A copy/, 'a copy')}`, fresh: true };
  }
  if (a === 'add') F.options.push({ pending: true });
  if (a === 'remove') { const gone = F.options[i].key; F.options.splice(i, 1); if (F.sliders && gone) F.sliders = F.sliders.filter(p => !p.startsWith(`options.${gone}.`)); if (st.base === gone) st.base = ''; for (const fx of F.factors) if (fx.scores) delete fx.scores[gone]; }
  if (a === 'lately' && st.lately) { O.expenses = O.expenses || {}; O.expenses.preStart = clone(st.lately); O.expenses.home = Object.assign(clone(st.lately), { commute: ((O.expenses.home || {}).commute) || st.lately.commute || 0 }); }
  if (a === 'add-level') { O.pay = O.pay || {}; O.pay.levels = O.pay.levels || [{ name: 'Level 1', base: +O.pay.base || 0 }]; const prev = O.pay.levels[O.pay.levels.length - 1]; O.pay.levels.push({ name: `Level ${O.pay.levels.length + 1}`, after: 2, base: Math.round((+prev.base || 0) * 1.15 / 1000) * 1000, grant: 0, refresh: 0 }); }
  if (a === 'del-level') O.pay.levels.splice(k, 1);
  if (a === 'add-perk') (O.perks = O.perks || []).push({ label: 'New perk', kind: 'wage', monthly: 0 });
  if (a === 'del-perk') O.perks.splice(k, 1);
  if (a === 'add-outcome') (O.equity.outcomes = O.equity.outcomes || []).push({ name: 'New outcome', valuation: 0, prob: 0 });
  if (a === 'del-outcome') O.equity.outcomes.splice(k, 1);
  if (a === 'add-factor') { F.factors.push({ fresh: true, name: '', weight: 3, scores: Object.fromEntries(F.options.filter(e => !e.pending).map(e => [e.key, 3])) }); st.openScore = true; }
  if (a === 'del-factor') F.factors.splice(k, 1);
  draw();
}

function keyed() {
  const F = st.form, taken = F.options.filter(e => !e.pending && !isUnsaved(e.key)).map(e => e.key);
  for (const e of F.options.filter(x => !x.pending && isUnsaved(x.key))) {
    const old = e.key, from = `options.${old}.`;
    e.key = SIM.optionKey(e.option.name, taken);
    taken.push(e.key);
    for (const fx of F.factors) if (fx.scores && old in fx.scores) { fx.scores[e.key] = fx.scores[old]; delete fx.scores[old]; }
    if (F.sliders) F.sliders = F.sliders.map(p => (p.startsWith(from) ? `options.${e.key}.${p.slice(from.length)}` : p));
    if (st.base === old) st.base = e.key;
  }
  for (const { key } of F.options.filter(e => e.fresh)) for (const fx of F.factors) { fx.scores = fx.scores || {}; if (fx.scores[key] == null) fx.scores[key] = 3; }
}
async function save() {
  const F = st.form;
  st.errors = [];
  if (F.options.some(e => e.pending)) st.errors.push('Pick where each option starts, or remove the empty one.');
  keyed();
  if (st.base && !F.options.some(e => e.key === st.base)) st.base = '';
  const start = CTX.startBalances() || {};
  const doc = SIM.buildDecision(F, { today: CTX.today, birthYear: CTX.birthYear, start, template: st.template, baseGlobal: CTX.baseGlobal, entry: st.entry }, st.shown);
  st.errors.push(...SIM.check(doc));
  const req = async () => {
    const out = st.mode === 'new' ? await post('/api/simulations', 'POST', { doc, base: st.base || null }) : await post(`/api/simulations/${st.id}`, 'PUT', { doc, savedAt: st.prevDoc && st.prevDoc.savedAt, planSavedAt: st.planSavedAt, base: st.base || null });
    return out.id;
  };
  if (st.errors.length) { draw(); window.UI.scrollTo(0, true); return; }
  const mine = st;
  st.saving = true; draw();
  try {
    const id = await req();
    if (st === mine) st = null;
    if (CTX.opened) CTX.opened(id); else location.href = window.Kit.site.dashboard(id);
  } catch (e) { mine.saving = false; mine.errors = [e.message]; if (st === mine && !mine.away) { draw(); window.UI.scrollTo(0, true); } }
}
async function post(url, method, body) {
  const r = await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const out = await r.json().catch(() => ({}));
  if (r.status === 409) throw new Error('This simulation changed somewhere else since you opened it. Reload the page to start from the new version.');
  if (!r.ok) throw new Error((out.errors && out.errors.join(' ')) || out.message || `Couldn’t save (${r.status}).`);
  return out;
}

window.SimEditor = { render };
})();
