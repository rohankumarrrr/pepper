(function () {
'use strict';
const U = window.UI, OV = window.Overview, SR = window.Search, { esc } = U;
const V = { q: '', show: 'all', acct: '', cat: '', month: '', days: 7, sel: null, y: null, filters: false, picked: new Map() };
const PLAIN = { ignore: 'Not spending', income: 'Money in', uncategorized: 'Uncategorized' };
const WHY = { new: 'New to Pepper', person: 'A person: yours to file', points: 'A points credit: yours to file' };
const SEARCH = '<svg class="i16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3 3"/></svg>';
const FILTER = '<svg class="i20" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4.5h11M4.5 8h7M6.5 11.5h3"/></svg>';
const down = `<span class="dv">${U.icon('chev')}</span>`;
const hrefOf = id => `#transactions/${encodeURIComponent(id)}`;

function labelOf(ctx, k) {
  if (!k) return 'Uncategorized';
  if (ctx.labels[k]) return ctx.labels[k];
  if (/^events\//.test(k)) return k.slice(7);
  return PLAIN[k] || window.Budget.BUCKET_LABELS[k] || k;
}

const tripsOf = (ctx, R) => [...new Set((R.events || []).concat((ctx.S.expenses || []).filter(x => !x.archived).flatMap(x => (x.match || []).filter(k => /^events\//.test(k)).concat(window.Events && window.Events.tripKey(x) ? [window.Events.tripKey(x)] : []))))];
const offered = (ctx, R, row, k) => !!k && ((R.lines || ctx.categories).some(l => l[0] === k) || tripsOf(ctx, R).includes(k) || k === 'ignore' || (k === 'income' && +row.amount < 0));

function model(ctx) {
  const R = ctx.docs['imports/review'] || {}, done = ((ctx.docs['budgets/txn-overrides'] || {}).overrides) || {};
  const accts = (ctx.S.accounts && ctx.S.accounts.accounts) || [];
  const acctOf = a => accts.find(x => x.id === a || x.name === a) || { id: a || '', name: a || '' };
  const ask = new Map((R.ask || []).filter(r => !done[r.id]).map(r => [r.id, r]));
  const src = new Map((R.ask || []).concat(R.filed || []).map(r => [r.id, r]));
  const seen = new Set();
  const logos = ctx.docs['imports/logos'] || null;
  const rowOf = t => {
    const a = acctOf(t.account), q = ask.get(t.id), pick = q && V.picked.get(t.id);
    seen.add(t.id);
    return { id: t.id, date: t.date, raw: t.name || '', name: OV.merchantName(t.name), logo: OV.logoPath(logos, t.name), key: done[t.id] ? done[t.id].key : q ? q.suggest || null : t.key, pick: q && offered(ctx, R, t, pick) ? pick : null, amount: +t.amount || 0,
      acct: a.id, acctName: a.name, pending: !!t.pending, ask: q || null, src: src.get(t.id) || null };
  };
  const rows = (ctx.S.transactions || []).map(rowOf);
  for (const r of ask.values()) if (!seen.has(r.id)) rows.push(rowOf(r));
  rows.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.ask ? 1 : 0) - (a.ask ? 1 : 0)));
  return { R, rows, ask: rows.filter(r => r.ask), filed: (R.filed || []).length };
}

const textOf = (ctx, r) => r.text || (r.text = [r.name, r.raw, labelOf(ctx, r.key), r.acctName].join(' ').toLowerCase());
const found = (ctx, M, Q) => M.rows.filter(r => SR.hit(Q, r, textOf(ctx, r)));

function visible(ctx, M) {
  const Q = SR.parse(V.q, ctx.today), q = SR.active(Q), ranged = V.show === 'all' && !q, month = V.month || ctx.today.slice(0, 7);
  const list = (q ? found(ctx, M, Q) : M.rows).filter(r => (V.show !== 'file' || r.ask) && (V.show !== 'pending' || r.pending) && (!V.acct || r.acct === V.acct) && (!V.cat || r.key === V.cat)
    && (!ranged || r.date.slice(0, 7) === month));
  const groups = [];
  for (const r of list) { const g = groups[groups.length - 1]; if (g && g.date === r.date) g.rows.push(r); else groups.push({ date: r.date, rows: [r] }); }
  if (ranged && month === ctx.today.slice(0, 7) && !V.acct && !V.cat && (!groups[0] || groups[0].date !== ctx.today)) groups.unshift({ date: ctx.today, rows: [] });
  return { ranged, month, groups, sum: q ? SR.summary(list) : null };
}

function dayHead(ctx, g) {
  const wd = U.longDate(g.date).split(',')[0], dt = g.date.slice(0, 4) === ctx.today.slice(0, 4) ? U.dateLabel(g.date) : U.dateYear(g.date);
  const tot = g.rows.reduce((s, r) => s + r.amount, 0);
  return `<div class="day"><h2>${g.date === ctx.today ? 'Today' : wd}</h2><span class="dt">${g.date === ctx.today ? `${wd}, ${dt}` : dt}</span><span class="tot">${tot < -0.004 ? `<span class="good">${U.signed(-tot, 2)}</span>` : U.money(tot, 2)}</span></div>`;
}

function txRow(ctx, r) {
  const lbl = labelOf(ctx, r.key), sug = !!r.ask, back = r.amount < 0, on = V.sel === r.id;
  const pill = sug && !r.key ? '<span class="pill sug">No guess</span>' : U.pill(r.key, lbl, sug);
  const act = !sug ? '' : r.key ? `<button type="button" class="chk" data-keep="${esc(r.id)}" aria-label="Keep ${esc(r.name)} in ${esc(lbl)}">${U.icon('check')}</button>` : `<a class="btn sm" href="${hrefOf(r.id)}">File</a>`;
  const bank = esc(r.acctName.split(/\s+/)[0]);
  const sub = sug ? `${pill}${r.pending ? '<span class="sub">Pending</span>' : ''}` : `<span class="pdot" style="background:${U.hue(r.key)}"></span><span class="sub">${esc(lbl)} · ${bank}${r.pending ? ' · pending' : ''}</span>`;
  return `<div class="tx${on ? ' on' : ''}"${on ? ' aria-current="true"' : ''}>${U.circ(r.key, null, false, r.logo)}
    <span class="tx-m"><span class="tx-n"><a class="name" href="${hrefOf(r.id)}">${esc(r.name)}</a>${r.pending ? U.badge('Pending') : ''}</span><span class="tx-s">${sub}</span></span>
    <span class="tx-c">${pill}</span><span class="acct">${esc(r.acctName)}</span>
    <span class="amt${r.pending ? ' pend' : ''}${back ? ' good' : ''}">${back ? U.signed(-r.amount, 2) : U.money(r.amount, 2)}</span><span class="tx-k">${act}</span></div>`;
}

const dayOf = (ctx, d) => (d.slice(0, 4) === ctx.today.slice(0, 4) ? U.dateLabel(d) : U.dateYear(d));
const totalOf = v => (v < -0.004 ? U.signed(-v, 2) : U.money(v, 2));
const tally = (ctx, S) => (S.count === 1 ? `1 · ${dayOf(ctx, S.last)}` : `${S.count} · ${U.money(S.average, 2)} average · last ${dayOf(ctx, S.last)}`);

function list(ctx, M) {
  const { ranged, groups, sum } = visible(ctx, M), shown = groups.slice(0, V.days), next = groups.slice(V.days, V.days + 7);
  const lead = M.ask.length && V.show !== 'pending' && !sum ? `<p class="sub tx-lead">Pepper isn’t sure about ${M.ask.length}. Tick to keep its guess.</p>` : '';
  if (!groups.length) return V.show === 'file' ? U.empty('Nothing to file', 'Pepper filed everything.') : U.empty('No transactions match', 'Try another filter or search.');
  const days = shown.map(g => `<section aria-label="${esc(U.longDate(g.date))}">${dayHead(ctx, g)}${g.rows.length ? g.rows.map(r => txRow(ctx, r)).join('') : `<p class="tx-none">${ranged ? 'Nothing yet today.' : ''}</p>`}</section>`).join('');
  const more = next.length ? `<div class="tx-more"><button type="button" class="btn out" data-more>Show ${U.span(next[next.length - 1].date, next[0].date)}</button></div>` : '';
  const head = sum ? `<p class="tx-found"><span class="sub">${esc(tally(ctx, sum))}</span><span class="amt${sum.total < -0.004 ? ' good' : ''}">${totalOf(sum.total)}</span></p>` : '';
  return `${head}${lead}${days}${more}`;
}

const opt = (v, l, on) => `<option value="${esc(v)}"${on ? ' selected' : ''}>${esc(l)}</option>`;

function dateOptions(ctx, M, ranged) {
  const first = M.rows.reduce((m, r) => (r.date < m ? r.date : m), ctx.today).slice(0, 7), months = [], month = V.month || ctx.today.slice(0, 7);
  for (let m = ctx.today.slice(0, 7); m >= first && months.length < 36; m = U.addDays(m + '-01', -1).slice(0, 7)) months.push(m);
  const monthLabel = m => (m === ctx.today.slice(0, 7) ? `${U.span(m + '-01', ctx.today)}, ${m.slice(0, 4)}` : `${U.monthName(m + '-01')} ${m.slice(0, 4)}`);
  return `${ranged ? '' : opt('', 'All dates', true)}${months.map(m => opt(m, monthLabel(m), ranged && m === month)).join('')}`;
}

function bar(ctx, M) {
  const { ranged } = visible(ctx, M), accts = [...new Map(M.rows.filter(r => r.acct).map(r => [r.acct, r.acctName])).entries()];
  const keys = new Set(M.rows.map(r => r.key).filter(Boolean)), cats = ctx.categories.filter(([k]) => keys.has(k)).map(([k]) => k);
  const rest = [...keys].filter(k => !cats.includes(k)).sort((a, b) => labelOf(ctx, a).localeCompare(labelOf(ctx, b)));
  const tab = (k, l) => `<button type="button" role="tab" aria-selected="${V.show === k}" data-show="${k}">${l}</button>`;
  return `<div class="tx-bar">
    <label class="srch" for="tx-q">${SEARCH}<span class="vh">Search transactions</span><input id="tx-q" type="search" placeholder="Search merchants and amounts" value="${esc(V.q)}" autocomplete="off"></label>
    <div class="seg glass" role="tablist" aria-label="Show">${tab('all', 'All')}${tab('file', `To file${U.count(M.ask.length, true)}`)}${tab('pending', 'Pending')}</div>
    <div class="tx-filters${V.filters ? ' open' : ''}" id="tx-filters">
      <span class="drop"><label class="vh" for="tx-acct">Account</label><select id="tx-acct">${opt('', 'All accounts', !V.acct)}${accts.map(([id, n]) => opt(id, n, V.acct === id)).join('')}</select>${down}</span>
      <span class="drop"><label class="vh" for="tx-cat">Category</label><select id="tx-cat">${opt('', 'All categories', !V.cat)}${cats.concat(rest).map(k => opt(k, labelOf(ctx, k), V.cat === k)).join('')}</select>${down}</span>
      <span class="drop tx-range"><span class="dd">${U.icon('calendar')}</span><label class="vh" for="tx-month">Dates</label><select id="tx-month"${ranged ? '' : ' disabled'}>${dateOptions(ctx, M, ranged)}</select>${down}</span>
    </div>
  </div>`;
}

function lineOptions(ctx, M, r) {
  const opt = (k, l) => `<option value="${esc(k)}"${k === r.key ? ' selected' : ''}>${esc(l)}</option>`;
  const lines = M.R.lines || ctx.categories, has = k => lines.some(l => l[0] === k);
  const trips = [...new Set(tripsOf(ctx, M.R).concat(/^events\//.test(r.key || '') ? [r.key] : []))];
  const other = r.key && !has(r.key) && !trips.includes(r.key) && !['ignore', 'income'].includes(r.key) ? opt(r.key, labelOf(ctx, r.key)) : '';
  return `${r.key ? other : '<option value="" selected disabled>Choose a category</option>'}${lines.map(([k, l]) => opt(k, l)).join('')}${trips.length ? `<optgroup label="Trips and one-offs">${trips.map(k => opt(k, k.slice(7))).join('')}</optgroup>` : ''}<optgroup label="Not a purchase">${opt('ignore', 'Not spending (a transfer)')}${r.amount < 0 ? opt('income', 'Money in') : ''}</optgroup>`;
}

function inspector(ctx, M, row) {
  const r = row.pick ? Object.assign({}, row, { key: row.pick }) : row;
  const lbl = labelOf(ctx, r.key), i = M.ask.indexOf(r), n = M.ask.length, wd = U.longDate(r.date).split(',')[0];
  const step = d => M.ask[(i + d + n) % n];
  const nav = r.ask && n > 1 ? `<div class="ti-nav"><span class="lbl">${i + 1} of ${n} to file</span><span class="grow"></span>
    <a class="btn sm ic txt ti-prev" href="${hrefOf(step(-1).id)}" aria-label="Previous to file">${U.icon('chev')}</a><a class="btn sm ic txt" href="${hrefOf(step(1).id)}" aria-label="Next to file">${U.icon('chev')}</a></div>` : '';
  const evs = ctx.S.events || [], applies = e => !window.Events || window.Events.applies(e, ctx.S.path);
  const activePlans = (ctx.S.expenses || []).filter(x => { const e = evs.find(ev => ev.expense === x.id); return !x.archived && (!e || applies(e)); });
  const plan = window.Budget ? window.Budget.expenseForRow(r, activePlans, evs, ctx.S.path, ctx.S) : null;
  const same = M.rows.filter(x => x.name === r.name && x.id !== r.id).length;
  const cat = r.src ? `<div class="ti-f"><label class="lbl" for="ti-cat">Category</label><span class="drop"><span class="pdot dd" style="background:${U.hue(r.key)}"></span><select id="ti-cat">${lineOptions(ctx, M, r)}</select>${down}</span>
      ${r.ask ? `<p class="sub ti-why">${r.key && r.key === r.ask.suggest ? U.badge('Pepper’s guess', 'v') : ''}<span>${esc(WHY[r.ask.why] || WHY.new)}</span></p>` : ''}</div>`
    : `<div class="kv"><span class="k">Category</span><span class="v">${U.pill(r.key, lbl)}</span></div><p class="sub ti-why">Pepper refiles the last three weeks only.</p>`;
  return `${nav}<div class="ti-h">${U.circ(r.key, null, false, r.logo)}<div class="grow"><div class="figm name">${esc(r.name)}</div><div class="sub">${r.pending ? 'Pending · posts in a day or two' : esc(r.raw)}</div></div></div>
    <p class="figl ti-amt">${r.amount < 0 ? `<span class="good">+${U.fig(-r.amount)}</span>` : U.fig(r.amount)}</p>
    <div class="ti-kv"><div class="kv"><span class="k">Date</span><span class="v">${wd}, ${r.date.slice(0, 4) === ctx.today.slice(0, 4) ? U.dateLabel(r.date) : U.dateYear(r.date)}</span></div>
    <div class="kv"><span class="k">Account</span><span class="v">${esc(r.acctName)}</span></div>
    ${plan ? `<div class="kv"><span class="k">Plan</span><span class="v"><a href="#plans/${encodeURIComponent(plan.id)}">${esc(plan.name)}</a></span></div>` : ''}</div>
    ${cat}
    ${r.ask ? `<button type="button" class="btn pri ti-file" data-file${r.key ? '' : ' disabled'}>${r.key ? `File under ${esc(lbl)}` : 'File'}</button>` : ''}
    ${same ? `<button type="button" class="link ti-more" data-merchant>Show ${same} more from ${esc(r.name)}</button>` : ''}`;
}

async function file(ctx, r, key) {
  if (!r.src || !key || !window.ReviewCard) return;
  V.picked.delete(r.id);
  const doc = ctx.docs['budgets/txn-overrides'] || (ctx.docs['budgets/txn-overrides'] = {}), set = doc.overrides || (doc.overrides = {}), was = set[r.id];
  set[r.id] = { key, was: r.src.key || 'uncategorized', name: r.src.name, date: r.src.date, amount: r.src.amount, by: 'you' };
  try { await window.ReviewCard.save(r.src, key); } catch (e) { if (was) set[r.id] = was; else delete set[r.id]; ctx.setStatus('error', e.message); ctx.rerender(); }
}

function openPanel(ctx, M, r) {
  const body = ctx.panel.show(r.ask ? 'To file' : 'Transaction', `${r.name} ${U.money(r.amount, 2)}`, `<div class="ti">${inspector(ctx, M, r)}</div>`);
  ctx.panel.set(true);
  document.getElementById('hub-insp-toggle').hidden = true;
  const sel = body.querySelector('#ti-cat'), btn = body.querySelector('[data-file]');
  body.onchange = e => {
    const v = e.target && e.target.id === 'ti-cat' ? e.target.value : null, dot = body.querySelector('.ti .dd');
    if (v == null) return;
    if (dot) dot.style.background = U.hue(v);
    if (btn) { V.picked.set(r.id, v); btn.disabled = !v; btn.textContent = `File under ${labelOf(ctx, v)}`; return; }
    file(ctx, r, v); ctx.rerender();
  };
  if (btn) btn.addEventListener('click', () => {
    const after = M.ask.length > 1 ? M.ask[(M.ask.indexOf(r) + 1) % M.ask.length] : null;
    file(ctx, r, sel.value);
    V.y = V.y == null ? U.scrollTop() : V.y;
    ctx.go(after ? hrefOf(after.id) : '#transactions');
  });
  const more = body.querySelector('[data-merchant]');
  if (more) more.addEventListener('click', () => { Object.assign(V, { q: r.name, show: 'all', acct: '', cat: '', days: 7 }); ctx.go('#transactions'); });
  body.querySelectorAll('.ti-nav a').forEach(a => a.addEventListener('click', () => { V.y = V.y == null ? U.scrollTop() : V.y; }));
}

let bound = false;
function bindClose() {
  if (bound) return;
  bound = true;
  const open = () => /^#transactions\/./.test(location.hash) && !document.getElementById('hub-insp').hidden;
  const back = e => { e.preventDefault(); e.stopPropagation(); V.y = U.scrollTop(); location.hash = '#transactions'; };
  document.addEventListener('click', e => { if (open() && e.target.closest('#hub-insp-close, #hub-insp-scrim')) back(e); }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && open()) back(e); }, true);
}

function render(el, ctx) {
  bindClose();
  const M = model(ctx);
  V.sel = ctx.arg || null;
  ctx.actions.innerHTML = `<button type="button" class="btn out tx-refresh" data-refresh>${U.icon('refresh')}Refresh</button>
    <button type="button" class="btn ic glass tx-fbtn" aria-controls="tx-filters" aria-expanded="${V.filters}" aria-label="Filter by account, category and dates">${FILTER}</button>`;
  el.innerHTML = `${bar(ctx, M)}<div class="tx-list" id="tx-list">${list(ctx, M)}</div>`;
  const reset = patch => { Object.assign(V, patch, { days: 7 }); ctx.rerender(); };
  const relist = () => {
    el.querySelector('#tx-list').innerHTML = list(ctx, M);
    const { ranged } = visible(ctx, M), dates = el.querySelector('#tx-month');
    dates.disabled = !ranged;
    dates.innerHTML = dateOptions(ctx, M, ranged);
  };
  el.querySelector('#tx-q').addEventListener('input', e => { V.q = e.target.value; V.days = 7; relist(); });
  el.querySelectorAll('[data-show]').forEach(b => b.addEventListener('click', () => reset({ show: b.dataset.show })));
  for (const [id, k] of [['#tx-acct', 'acct'], ['#tx-cat', 'cat'], ['#tx-month', 'month']]) el.querySelector(id).addEventListener('change', e => reset({ [k]: e.target.value }));
  ctx.actions.querySelector('.tx-fbtn').addEventListener('click', e => { V.filters = !V.filters; e.currentTarget.setAttribute('aria-expanded', String(V.filters)); el.querySelector('#tx-filters').classList.toggle('open', V.filters); });
  el.querySelector('#tx-list').addEventListener('click', e => {
    const keep = e.target.closest('[data-keep]'), more = e.target.closest('[data-more]'), link = e.target.closest('a[href^="#transactions/"]');
    if (more) { V.days += 7; relist(); return; }
    if (link) { V.y = U.scrollTop(); return; }
    if (!keep) return;
    const r = M.rows.find(x => x.id === keep.dataset.keep);
    if (!r) return;
    keep.setAttribute('aria-pressed', 'true'); keep.disabled = true;
    file(ctx, r, r.key);
    const row = keep.closest('.tx'), M8 = window.Motion;
    if (M8 && row) M8.leave(row).then(() => ctx.rerender()); else ctx.rerender();
  });
  if (V.y != null) { U.scrollTo(V.y); V.y = null; }
  const r = V.sel && M.rows.find(x => x.id === V.sel);
  if (r) openPanel(ctx, M, r);
}

const show = (ctx, q, hash, which) => { Object.assign(V, { q, show: which || 'all', acct: '', cat: '', month: '', days: 7, filters: false }); ctx.go(hash); };
const models = new WeakMap();
const NOT_SPENDING = new Set(['ignore', 'income']);

const toFile = (ctx, M) => (M.ask.length ? [{ group: 'Actions', rank: 0, text: 'To file', sub: `${M.ask.length} waiting for you`, icon: { key: 'other', glyph: 'tag' }, run: () => show(ctx, '', '#transactions', 'file') }] : []);
function idle(ctx, M) {
  const month = ctx.today.slice(0, 7), thisMonth = { rows: M.rows.filter(r => r.date.slice(0, 7) === month) }, names = new Map(), s = ctx.summary(), fixed = new Set(s ? s.A.lines.filter(l => l.billsTotal >= 0.005).map(l => l.key) : []);
  for (const r of thisMonth.rows) if (r.amount > 0 && !NOT_SPENDING.has(r.key) && !fixed.has(r.key) && !names.has(r.name)) names.set(r.name, r);
  const top = [...names.values()].map(r => { const q = `${r.name} this month`; return { r, q, S: SR.summary(found(ctx, thisMonth, SR.parse(q, ctx.today))) }; }).sort((a, b) => b.S.total - a.S.total).slice(0, 5);
  return toFile(ctx, M).concat(top.map(({ r, q, S }) => ({ group: 'Top this month', rank: 1, text: r.name, sub: tally(ctx, S), amt: totalOf(S.total), icon: { key: r.key, logo: r.logo }, run: () => show(ctx, q, '#transactions') })));
}

function find(ctx, Q) {
  if (!models.has(ctx)) models.set(ctx, model(ctx));
  const M = models.get(ctx);
  if (!Q.text) return idle(ctx, M);
  const file = SR.named(Q, 'to file transactions') ? toFile(ctx, M) : [];
  if (Q.text.length < 2 || !SR.active(Q)) return file;
  const list = found(ctx, M, Q);
  if (!list.length) return file;
  const S = SR.summary(list), names = new Set(list.map(r => r.name)), onlyWords = Q.words.every(w => w.amount == null) && Q.minCents == null && Q.maxCents == null;
  const when = Q.from ? `${U.span(Q.from, Q.to)}${Q.from.slice(0, 4) === ctx.today.slice(0, 4) ? '' : ', ' + Q.from.slice(0, 4)}` : '';
  const title = names.size === 1 && onlyWords && Q.words.length ? [...names][0] + (when ? ` · ${when}` : '') : `“${Q.text}”`;
  const item = { group: 'Transactions', rank: 1 };
  return file.concat([Object.assign({ text: title, sub: tally(ctx, S), amt: totalOf(S.total), tone: S.total < -0.004 ? 'good' : '', hint: 'See all', icon: names.size === 1 ? { key: list[0].key, logo: list[0].logo } : { key: 'other', glyph: 'tag' }, run: () => show(ctx, Q.text, '#transactions') }, item)]
    .concat(list.slice(0, 5).map(r => Object.assign({ text: r.name, sub: `${dayOf(ctx, r.date)} · ${labelOf(ctx, r.key)} · ${r.acctName}`, amt: totalOf(r.amount), tone: r.amount < 0 ? 'good' : '',
      icon: { key: r.key, logo: r.logo }, run: () => show(ctx, Q.text, hrefOf(r.id)) }, item))));
}

window.Pages.transactions = { title: 'Transactions', render, find };
})();
