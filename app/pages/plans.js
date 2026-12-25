(function () {
'use strict';
const U = window.UI, X = window.Expenses, SR = window.Search, { esc } = U;
const PP = () => window.PlannedPage;
const enc = encodeURIComponent;
const KIND = { trip: ['Trip', 'Trips'], project: ['Project', 'Projects'], envelope: ['Envelope', 'Envelopes'] };
const COLS = Object.entries(X.COLUMNS);
const EMPTY = { idea: 'Maybes go here. They count $0.', guess: 'Nothing here is still a guess.', picked: 'Pick an option, or drag a part here.', booked: 'Tick a picked part once it’s booked, or drag one here.', paid: 'Parts move here by themselves when the charge posts. Paid another way? Drag it here.' };
const TOAST_MS = 10000;
const VIEWS = [['board', 'Board'], ['list', 'List'], ['days', 'Days']];
const DV = '<svg class="i16 dv" viewBox="0 0 16 16" aria-hidden="true"><path d="m4.5 6.5 3.5 3.5 3.5-3.5"/></svg>';
const CLOSE = '<svg class="i16" viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8"/></svg>';
const ST = { docs: new Map(), base: new Map(), missing: new Set(), dirty: new Set(), savers: new Map(), kind: 'all', view: kept('pepper-plans-view') || 'board',
  sel: {}, edit: {}, found: {}, folds: {}, buying: null, ask: null, choosing: null, stale: false, notes: false, details: false, newKind: 'trip', sheet: null };
let CTX = null, EL = null;

function kept(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } return v; }
const copy = o => JSON.parse(JSON.stringify(o));
const plural = (n, w, ws) => `${n} ${n === 1 ? w : ws || w + 's'}`;
const r2 = v => Math.round(v * 100) / 100;
const bi = name => `<svg class="i16 pl-bi" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-${esc(name)}"/></svg>`;
const hue = h => String(h || 'var(--c-other)').replace(/var\((--[\w-]+)\)/, 'var($1, var(--c-other))');
const circ = (L, cls) => `<span class="circ${cls ? ' ' + cls : ''}" style="--h:${hue(L.hue)}">${bi(L.icon)}</span>`;
const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return ''; } };
const planOf = id => (ST.docs.get(id) || {}).plan || null;
const itemOf = (E, pid) => (E.items || []).find(it => it.id === pid) || null;
const today = () => CTX.today;
const later = f => setTimeout(f, 0);
const focusLater = sel => later(() => { const f = EL && EL.querySelector(sel); if (f && f.focus) f.focus(); });
const spentOf = (id, E) => window.Budget.planSpending(Object.assign({ id }, E), CTX.S);
const rewardsOf = (E, id) => (window.Rewards ? PP().rewardsNow(E, { rewards: CTX.plannedCtx().rewards, list: CTX.S.expenses, today: today() }, id) : null);

function factsOf(E, S) {
  if (E.kind === 'trip') return E.start ? `${U.span(E.start, E.end)} · ${plural(S.days || 1, 'day')}` : 'No dates yet';
  if (E.kind === 'project') return E.end ? `by ${U.dateYear(E.end)}` : 'No date yet';
  return E.start ? U.span(E.start, E.end) : 'No dates yet';
}
const dayOf = (E, it) => (it.payDate ? U.dateLabel(it.payDate) : it.per && E.kind === 'trip' ? 'Across the trip' : X.whenOf(E) ? U.dateLabel(X.whenOf(E)) : '');
function chargeOf(it) {
  const t = it.paid && it.paid.tx && (CTX.S.transactions || []).find(z => z.id === it.paid.tx);
  return t ? (window.Overview ? window.Overview.merchantName(t.name) : t.name) || '' : '';
}
function statusOf(E, it) {
  const col = it.column, due = it.bookBy && (col === 'guess' || col === 'picked' || col === 'idea') ? `Book by ${U.dateLabel(it.bookBy)}` : '';
  if (col === 'paid') return it.stage === 'have' ? 'Already yours' : [`Paid ${U.dateLabel(it.paid.date)}`, chargeOf(it)].filter(Boolean).join(' · ');
  if (col === 'booked') return `Booked ${U.dateLabel(it.paid.date)}`;
  if (col === 'picked') { const o = X.pickOf(it); return [o && (o.store || hostOf(o.url)), due || dayOf(E, it)].filter(Boolean).join(' · '); }
  if (it.per && E.kind === 'trip' && col === 'guess') return `${U.money(+it.guess || 0)} a ${it.per} · ${plural(X.days(E) || 1, 'day')}`;
  if (col === 'idea') return due || (it.maybe ? `Would cost ${U.money(it.maybe)}` : 'No price yet');
  return [due || dayOf(E, it), E.kind === 'project' ? it.area : ''].filter(Boolean).join(' · ');
}
function hintOf(E, it, est) {
  if (it.covered && it.coverFrom) return `${est ? PP().coverName(est, it.coverFrom) : 'Points'} pay ${U.money(it.covered)}`;
  if (!est || !window.Rewards || !X.isFlight(it) || it.stage === 'bought' || it.stage === 'have') return '';
  const f = X.flightsOf(E).find(z => z.item === it.id), best = f ? window.Rewards.suggest(est, f)[0] : null;
  return best ? `${best.label} can pay ${U.money(best.amount, 0)}` : '';
}
function nextOf(E, S) {
  if (E.kind === 'envelope' || E.archived) return null;
  const n = PP().nextStep(E, S, today());
  if (!n) return null;
  const name = n.it.name || 'a part', opts = (n.it.options || []).length;
  const words = n.buy ? `Mark ${name} booked` : n.it.bookBy && n.label.startsWith('Book ') ? `Book ${name}` : `Firm up ${name}`;
  const side = n.buy ? 'once it’s paid' : n.it.bookBy ? `by ${U.dateLabel(n.it.bookBy)}` : opts > 1 ? `${opts} options to compare` : '';
  return { it: n.it, words, side };
}
function envelopeNext(E) {
  const end = E.end || E.start;
  if (end && end < today()) return { words: `Ended ${U.dateLabel(end)}`, quiet: true };
  if (E.start && E.start > today()) return { words: `Nothing to do until ${U.monthName(E.start)}`, quiet: true };
  return (E.match || []).length ? { words: 'Next · file its charges as they post', side: 'from Transactions', href: '#transactions' } : { words: 'Next · choose the spending that counts', side: '' };
}

function save(id) {
  ST.dirty.add(id);
  CTX.changed('expenses/' + id);
  if (!ST.savers.has(id)) ST.savers.set(id, window.Kit.saver(700));
  ST.savers.get(id)(async () => {
    const C = CTX;
    let merged = false;
    try {
      for (let attempt = 0; ; attempt++) {
        const D = ST.docs.get(id), base = D.savedAt, doc = { savedAt: new Date().toISOString(), plan: copy(D.plan) };
        try {
          await C.put('expenses/' + id, doc, base ? { 'if-match': base } : {});
          D.savedAt = doc.savedAt; ST.base.set(id, doc);
          if (JSON.stringify(D.plan) === JSON.stringify(doc.plan)) ST.dirty.delete(id);
          break;
        } catch (e) {
          if (e.code !== 'conflict' || attempt >= 2) throw e;
          const theirs = await C.get('expenses/' + id);
          ST.docs.set(id, { savedAt: theirs.savedAt, plan: X.merge3((ST.base.get(id) || theirs).plan, ST.docs.get(id).plan, theirs.plan) });
          merged = true;
        }
      }
      C.setStatus('saved', merged ? 'Saved, with a change made elsewhere' : undefined);
      await C.plannedCtx().afterSave(id);
      if (merged || !C.arg) paint();
    } catch (e) { C.setStatus(e.code === 'conflict' ? 'conflict' : 'error'); }
  });
}
const totalWords = (E, from, to) => `${esc(E.name)} ${Math.abs(to - from) < 0.5 ? `stays at <b class="num">${U.money(to, 0)}</b>` : `goes from <span class="num">${U.money(from, 0)}</span> to <b class="num">${U.money(to, 0)}</b>`}`;
let TOAST = null;
function toast(html, undo) {
  if (!TOAST) { TOAST = document.createElement('div'); TOAST.className = 'toast gpanel pl-toast'; TOAST.setAttribute('role', 'status'); document.body.appendChild(TOAST); }
  const T = TOAST, hide = () => { clearTimeout(T.timer); T.hidden = true; T.innerHTML = ''; };
  const wait = () => { T.timer = setTimeout(() => (T.matches(':hover, :focus-within') ? wait() : hide()), TOAST_MS); };
  hide();
  T.hidden = false;
  T.innerHTML = `<span class="pl-tw">${html}</span><button type="button" class="btn sm out" data-pl-undo>Undo</button>`;
  T.onclick = e => { if (e.target.closest('[data-pl-undo]')) { hide(); undo(); } };
  wait();
}
function alter(id, pid, fn) {
  const E = planOf(id), it = E && itemOf(E, pid); if (!it) { later(paint); return null; }
  const was = { items: copy(E.items), column: X.columnOf(it), total: X.summary(E).expected }, ask = fn(E, it);
  if (ask) return ask;
  const items = copy(E.items), now = itemOf(E, pid), column = X.columnOf(now), total = X.summary(E).expected;
  if (JSON.stringify(items) === JSON.stringify(was.items)) { later(paint); return null; }
  save(id); later(paint);
  const name = esc(now.name || 'Untitled part'), reordered = JSON.stringify(now) === JSON.stringify(itemOf(was, pid));
  toast(`<b>${reordered ? `${name} moved within ${X.COLUMNS[column]}` : column === was.column ? `${name} changed` : `${name} moved to ${X.COLUMNS[column]}`}</b>${reordered ? '' : `<span class="sub">${totalWords(E, was.total, total)}</span>`}`,
    () => change(id, P => { P.items = X.merge3(items, was.items, P.items).filter(z => itemOf(P, z.id)); }));
  return null;
}
function move(id, pid, to, o) {
  const a = Object.assign({ today: today() }, o), ask = alter(id, pid, E => X.moveTo(E, pid, to, a)), here = CTX.sub === pid;
  ST.ask = null;
  if (!ask) { ST.choosing = null; if (a.close) CTX.go('#plans/' + enc(id)); return; }
  if (ask.ask === 'option') {
    ST.choosing = { pid, before: a.before, close: !here };
    if (here) paint(); else CTX.go(`#plans/${enc(id)}/${enc(pid)}`);
    return;
  }
  ST.choosing = null;
  ST.ask = { id, pid, to, before: a.before, option: a.option, close: a.close, about: ask.ask, unit: ask.unit, value: ask.amount == null ? '' : String(ask.amount) };
  paint(); focusLater('#pl-ask-amt');
}
function answer() {
  const A = ST.ask, f = EL.querySelector('#pl-ask-amt'), v = String((f && f.value) || '').trim(), n = r2(+v);
  if (!A) return;
  if (v === '' || !(n >= 0) || (A.about === 'price' && !n)) { if (f) { f.setAttribute('aria-invalid', 'true'); f.focus(); } return; }
  move(A.id, A.pid, A.to, { before: A.before, option: A.option, close: A.close, amount: n });
}
function askForm() {
  const A = ST.ask, each = !A.unit ? '' : A.unit === 'each' ? ' each' : ` a ${A.unit}`;
  const label = A.about === 'amount' ? (A.to === 'paid' ? 'What did you pay?' : 'What did you book it for?') : A.to === 'guess' ? `What’s your guess${each}?` : `What’s the price${each}?`;
  return `<div class="pl-ask" data-no-drag><label for="pl-ask-amt">${label}</label><input id="pl-ask-amt" class="field" type="number" min="0" step="0.01" inputmode="decimal" data-pl-ask value="${esc(A.value)}">
    <div class="pl-acts"><button type="button" class="btn sm pri" id="pl-ask-save" data-pl="ask-save">Save</button><button type="button" class="btn sm txt" id="pl-ask-no" data-pl="ask-no">Cancel</button></div></div>`;
}
function change(id, fn, redraw) { const E = planOf(id); if (!E) return; fn(E); save(id); if (redraw !== false) later(paint); }

function render(el, ctx) {
  CTX = ctx; EL = el;
  const moved = ST.route !== (ctx.arg || ''), opened = ST.part !== ctx.sub;
  if (moved || opened) window.CardDrag.cancel();
  if (moved) Object.assign(ST, { route: ctx.arg || '', details: false, notes: false, buying: null, ask: null });
  if (opened) Object.assign(ST, { part: ctx.sub, buying: null, ask: null, choosing: ST.choosing && ST.choosing.pid === ctx.sub ? ST.choosing : null });
  el.onclick = onClick; el.onchange = onChange; el.oninput = onInput; el.onkeydown = onKey;
  paint();
  if (ctx.arg === 'new') return;
  const ids = ctx.arg ? [ctx.arg] : (ctx.S.expenses || []).filter(x => !x.archived).map(x => x.id);
  Promise.all(ids.filter(id => !ST.dirty.has(id)).map(id => ctx.get('expenses/' + id).then(d => {
    if (ST.dirty.has(id)) return false;
    if (!d || !d.plan) { ST.missing.add(id); return true; }
    ST.missing.delete(id);
    const was = ST.docs.get(id);
    if (was && JSON.stringify(was) === JSON.stringify(d)) return false;
    ST.docs.set(id, d); ST.base.set(id, copy(d));
    return true;
  }).catch(() => false))).then(changed => { if (changed.some(Boolean)) paint(); });
}
function paint() {
  if (!CTX || CTX.S.view !== 'plans' || !EL) return;
  if (window.CardDrag.active()) { const E = planOf(CTX.arg), S = E && X.summary(E); ST.stale = true; if (S) setTop(CTX.arg, E, S, nextOf(E, S)); return; }
  ST.stale = false;
  const keep = document.activeElement && document.activeElement.id;
  if (CTX.arg === 'new') paintNew();
  else if (!CTX.arg) paintIndex();
  else paintPlan(CTX.arg, CTX.sub);
  if (keep) { const f = document.getElementById(keep); if (f && f.focus) f.focus({ preventScroll: true }); }
}

function rowsOf(list) {
  return list.map(x => {
    const E = planOf(x.id) || x, S = planOf(x.id) ? X.summary(E) : null;
    return { x, E, S, firm: S ? S.firm : x.firm, expected: S ? S.expected : x.expected, when: X.whenOf(E) || x.when };
  });
}
function badgeOf(E) {
  const a = E.start || E.end, b = E.end || E.start, t = today();
  if (!a) return '';
  if (a <= t && b >= t) return U.badge('open now', 'info');
  if (b < t) return U.badge('ended');
  const d = U.days(t, X.whenOf(E) || a);
  return U.badge(d < 60 ? `in ${plural(d, 'day')}` : `in ${plural(Math.round(d / 30.4), 'month')}`);
}
function planCard(r) {
  const { x, E, S } = r, L = PP().look(E), env = E.kind === 'envelope';
  let fig, meter, next;
  if (env) {
    const { spent, left } = spentOf(x.id, E), cap = r.expected;
    fig = `<span class="figm">${U.money(Math.abs(left))}</span><span class="sub of">${left < 0 ? 'over' : 'left of'} ${U.money(cap, 0)}</span><span class="grow"></span><span class="sub">${spent >= 0.5 ? `${U.money(spent, 0)} spent` : 'nothing spent yet'}</span>`;
    meter = U.meter(cap > 0 ? spent / cap : 0, { label: `${E.name}: spent against what’s set aside` });
    next = envelopeNext(E);
  } else if (!(r.expected > 0)) {
    fig = `<span class="figm dim">Not priced yet</span><span class="grow"></span><span class="sub">${S && S.items.length ? plural(S.items.length, 'part') : 'no parts yet'}</span>`;
    meter = '<div class="pl-nobar"></div>';
    const n = S && nextOf(E, S);
    next = n ? { words: `Next · ${n.words.charAt(0).toLowerCase()}${n.words.slice(1)}`, side: n.side } : { words: 'Next · add its parts' };
  } else {
    const W = [['paid', 'paid'], ['booked', 'booked'], ['picked', 'picked'], ['guess', 'guess', 'guesses'], ['idea', 'idea', 'ideas']];
    const counts = S ? [plural(S.items.length, 'part')].concat(W.map(([k, one, many]) => [S.items.filter(it => it.column === k).length, one, many]).filter(z => z[0]).map(([n, one, many]) => `${n} ${n === 1 ? one : many || one}`)).join(' · ') : '';
    fig = `<span class="figm">${U.money(r.firm, 0)}</span><span class="sub of">of ${U.money(r.expected, 0)} firm</span><span class="grow"></span><span class="sub">${esc(counts)}</span>`;
    meter = U.meter(r.firm / r.expected, { label: `${E.name}: firm against expected` });
    const n = S && nextOf(E, S);
    next = n ? { words: `Next · ${n.words.charAt(0).toLowerCase()}${n.words.slice(1)}`, side: n.side } : S ? { words: 'Everything’s firm', quiet: true } : null;
  }
  return `<a class="card pl-card" href="#plans/${enc(x.id)}">
    <div class="pl-ch"><span class="pl-tile" style="--h:${hue(L.hue)}">${bi(L.icon)}</span><div class="grow"><div class="pl-ct">${esc(E.name)}</div><div class="sub">${KIND[E.kind] ? KIND[E.kind][0] : 'Plan'} · ${esc(factsOf(E, S || { days: X.days(E) }))}</div></div>${badgeOf(E)}<span class="chev">${U.icon('chev')}</span></div>
    <div><div class="pl-cfig">${fig}</div>${meter}</div>
    ${next ? `<div class="pl-nx">${U.icon('arrow')}<span class="grow${next.quiet ? ' dim' : ''}">${esc(next.words)}</span>${next.side ? `<span class="sub">${esc(next.side)}</span>` : ''}</div>` : ''}
  </a>`;
}
const TL_ROWS = 8, TL_ROW = 32, TL_TOP = 30;
function timeline(rows) {
  const dated = rows.filter(r => r.E.start || r.E.end);
  if (!dated.length) return '';
  const t = today(), first = t.slice(0, 7) + '-01';
  const lastEnd = dated.map(r => r.E.end || r.E.start).sort().pop();
  let months = [], m = first;
  while ((m <= lastEnd || months.length < 4) && months.length < 18) { months.push(m); m = U.addDays(m.slice(0, 8) + '28', 7).slice(0, 8) + '01'; }
  const endDay = m, total = U.days(first, endDay), at = d => Math.max(0, Math.min(100, U.days(first, d) / total * 100));
  const mon = d => U.dateLabel(d).replace(/ \d+$/, '');
  const ahead = dated.filter(r => r.E.kind in KIND && (r.E.end || r.E.start) >= first).sort((x, y) => (x.E.start || x.E.end).localeCompare(y.E.start || y.E.end) || x.E.name.localeCompare(y.E.name));
  const shown = ahead.slice(0, TL_ROWS);
  const bars = shown.map((r, i) => {
    const E = r.E, a = E.start && E.start > first ? E.start : first, b = E.end || E.start, left = at(a), right = at(U.addDays(b, 1)), w = Math.max(right - left, 1.2), top = TL_TOP + i * TL_ROW;
    const name = esc(E.name), roomL = left, roomR = 100 - left - w, inside = Math.max(roomL, roomR) < 28;
    const lab = inside ? '' : roomR >= roomL
      ? `<span class="pl-blab" style="left:calc(max(${(left + w).toFixed(2)}%, ${left.toFixed(2)}% + 10px) + 8px);max-width:calc(${roomR.toFixed(2)}% - 8px);top:${top}px">${name}</span>`
      : `<span class="pl-blab end" style="right:calc(${(100 - left).toFixed(2)}% + 8px);max-width:calc(${roomL.toFixed(2)}% - 8px);top:${top}px">${name}</span>`;
    return `<span class="pl-bar ${E.kind}" style="left:${left.toFixed(2)}%;width:${w.toFixed(2)}%;top:${top}px">${inside ? name : ''}</span>${lab}`;
  }).join('');
  const label = ahead.map(r => `${r.E.name} ${r.E.kind === 'project' ? `by ${U.dateLabel(r.E.end || r.E.start)}` : U.span(r.E.start || r.E.end, r.E.end)}`).join(', ');
  const meta = ahead.length > shown.length ? `the next ${shown.length} of ${ahead.length} plans on their dates` : plural(ahead.length, 'plan') + ' on their dates';
  const height = TL_TOP + Math.max(shown.length, 1) * TL_ROW;
  return U.card({ title: `${mon(first)} to ${mon(months[months.length - 1])}`, meta, more: ['See them on Cash flow', '#cashflow'], cls: 'pl-tl-card' },
    `<div class="pl-track" role="img" aria-label="${esc(label)}" style="height:${height}px">
      ${months.map(d => `<span class="pl-mo" style="left:${at(d).toFixed(2)}%">${mon(d)}${d.slice(5, 7) === '01' ? `<i> ${d.slice(0, 4)}</i>` : ''}</span><span class="pl-gl" style="left:${at(d).toFixed(2)}%"></span>`).join('')}<span class="pl-gl" style="left:100%"></span>
      <span class="pl-nowl" style="left:${at(t).toFixed(2)}%"></span>
      ${bars}
    </div>
    <div class="pl-key">${Object.keys(KIND).filter(k => shown.some(r => r.E.kind === k)).map(k => `<span><span class="pdot" style="background:var(--c-${k})"></span>${KIND[k][1]}</span>`).join('')}</div>`);
}
function pointsCard() {
  const est = CTX.rewards && CTX.rewards();
  if (!est || !est.any) return '';
  const trips = (CTX.S.expenses || []).filter(x => !x.archived && (x.flights || []).length);
  const tryOn = c => { for (const x of trips) for (const f of x.flights) if (window.Rewards.suggest(est, f).some(o => o.from === 'credit:' + c.id)) return `<a class="btn sm out" href="#plans/${enc(x.id)}/${enc(f.item)}">Try on ${esc(x.name)}</a>`; return ''; };
  const overdue = est.reconcile && today() > est.reconcile.due;
  const rows = (est.credits || []).filter(c => !c.expired && c.remaining >= 0.5).map(c => U.row({ cls: 'first', lead: `<span class="circ" style="--h:var(--c-trip)">${U.icon('plane')}</span>`, name: esc(c.name),
    sub: [c.travelBy ? `Use by ${U.dateLabel(c.travelBy)}` : '', c.airline ? `${esc(c.airline)} flights only` : '', c.planned >= 0.5 ? `${U.money(c.planned)} planned` : ''].filter(Boolean).join(' · '), tail: `${c.planned >= 0.5 ? '' : tryOn(c)}<div class="amt num">${U.money(c.left)}</div>` }))
    .concat((est.programs || []).filter(p => p.estimate != null).map(p => U.row({ cls: 'first', lead: `<span class="circ" style="--h:var(--acc-ink)">${U.icon('star')}</span>`, name: esc(p.name),
      sub: `About ${Math.round(p.estimate).toLocaleString('en-US')} ${p.unit || 'points'}${p.cents ? ` at ${p.cents}¢` : ''}${overdue ? ' · reading overdue' : ''}`, amt: U.money(p.value, 0) })));
  if (!rows.length) return '';
  return U.card({ title: 'Points and credits', meta: 'can pay for a plan · not in net worth', more: ['Accounts', '#accounts'] }, `<div class="pl-pts">${rows.join('')}</div>`);
}
function monthsFold(rows) {
  const by = new Map(), t = today();
  for (const r of rows) {
    if (!r.S) continue;
    const pays = r.E.kind === 'envelope' ? [{ date: r.E.end || r.E.start || t, amount: Math.max(0, spentOf(r.x.id, r.E).left), paid: false }] : X.payments(r.E, { detail: true });
    for (const p of pays) {
      if (p.paid || !(p.amount >= 0.5)) continue;
      const ym = (p.date < t ? t : p.date).slice(0, 7), m = by.get(ym) || { ym, total: 0, names: [] };
      m.total = r2(m.total + p.amount); if (!m.names.includes(r.E.name)) m.names.push(r.E.name);
      by.set(ym, m);
    }
  }
  const list = [...by.values()].sort((a, b) => (a.ym < b.ym ? -1 : 1));
  if (!list.length) return '';
  return fold('months', 'Money leaving each month', `${plural(list.length, 'month')} with plans still to pay`,
    list.map(m => U.row({ name: `${U.monthName(m.ym + '-01')} ${m.ym.slice(0, 4)}`, sub: esc(m.names.join(', ')), amt: U.money(m.total, 0) })).join(''));
}
function fold(key, title, line, body, cls) {
  return `<details class="card pl-fold${cls ? ' ' + cls : ''}"${ST.folds[key] ? ' open' : ''}><summary data-pl-fold="${key}"><span class="pl-ft">${esc(title)}</span><span class="sub grow">${line}</span></summary><div class="pl-fb">${body}</div></details>`;
}
function paintIndex() {
  const all = CTX.S.expenses || [], live = all.filter(x => !x.archived), gone = all.filter(x => x.archived);
  const rows = rowsOf(live).filter(r => ST.kind === 'all' || r.E.kind === ST.kind);
  const sub = document.getElementById('page-sub');
  if (sub) {
    sub.innerHTML = `<span class="seg glass pl-kinds" role="tablist" aria-label="Kind of plan">${[['all', 'All']].concat(Object.entries(KIND).map(([k, v]) => [k, v[1]])).map(([k, w]) => `<button type="button" role="tab" aria-selected="${ST.kind === k}" data-pl-kind="${k}">${w}</button>`).join('')}</span>`;
    sub.querySelectorAll('[data-pl-kind]').forEach(b => { b.onclick = () => { ST.kind = b.dataset.plKind; paint(); }; });
  }
  CTX.actions.innerHTML = `<a class="btn pri" href="#plans/new">${U.icon('plus')}New plan</a>`;
  const cards = rows.map(planCard).join('');
  EL.innerHTML = `<div class="pl-page">
    ${timeline(rows)}
    ${cards ? `<div class="grid g2e pl-cards">${cards}</div>` : U.empty(live.length ? `No ${KIND[ST.kind] ? KIND[ST.kind][1].toLowerCase() : 'plans'} yet` : 'Nothing planned yet', 'A trip, a project or an amount set aside: add one with New plan.')}
    ${ST.kind === 'all' ? pointsCard() : ''}
    ${monthsFold(rowsOf(live))}
    ${gone.length ? fold('archived', 'Archived', plural(gone.length, 'plan'), gone.map(x => U.row({ href: `#plans/${enc(x.id)}`, lead: circ(PP().look(x)), name: esc(x.name), sub: `${KIND[x.kind] ? KIND[x.kind][0] : 'Plan'}${x.start ? ` · ${U.span(x.start, x.end)}` : ''}`, amt: U.money(x.expected, 0) })).join('')) : ''}
    <p class="sub pl-foot"><a href="/#capture">Set up Add to Pepper</a> to file products from any store.</p>
  </div>`;
}

function seg(cur) {
  return `<div class="seg glass pl-views" role="tablist" aria-label="View">${VIEWS.map(([k, w]) => `<button type="button" role="tab" aria-selected="${cur === k}" data-pl="view" data-view="${k}">${w}</button>`).join('')}</div>`;
}
function capWords(S) {
  if (S.cap == null) return '';
  return S.over > 0.5 ? `<span class="bad">${U.money(S.over, 0)} over</span> the ${U.money(S.cap, 0)} cap` : S.over < -0.5 ? `${U.money(-S.over, 0)} under the ${U.money(S.cap, 0)} cap` : `at the ${U.money(S.cap, 0)} cap`;
}
function summary(id, E, S, sp, next) {
  const env = E.kind === 'envelope';
  if (env) {
    const left = sp.left, end = E.end || E.start, n = sp.buys.length || sp.rows.reduce((a, r) => a + (+r.count || 0), 0);
    const ends = !end ? '' : end < today() ? `ended ${U.dateLabel(end)}` : end === today() ? 'ends today' : `ends in ${plural(U.days(today(), end), 'day')}`;
    return `<section class="pl-sum" aria-label="${esc(E.name)} so far">
      <div class="pl-sum-fig"><p class="pl-firm"><span class="figm">${U.money(Math.abs(left))}</span><span class="sub of">${left < 0 ? 'over' : 'left of'} ${U.money(S.expected, 0)}</span></p>
        <div class="pl-sum-m">${U.meter(S.expected > 0 ? sp.spent / S.expected : 0, { label: `${E.name}: spent against what’s set aside` })}<p class="sub num">${[sp.spent >= 0.005 ? `${U.money(sp.spent)} spent · ${plural(n, 'purchase')}` : 'nothing spent yet', ends].filter(Boolean).join(' · ')}</p></div></div>
      <div class="pl-sum-acts"><button type="button" class="btn out" data-pl="add-part">${U.icon('plus')}Add to the list</button><button type="button" class="btn txt" data-pl="details">Details</button></div>
    </section>`;
  }
  const pct = S.expected > 0 ? Math.round(Math.min(1, S.firm / S.expected) * 100) : 0;
  const bits = [`${U.money(S.itemsTotal)} in parts${S.unplanned >= 0.5 ? ` + ${U.money(S.unplanned, 0)} cushion` : ''}`, capWords(S),
    S.fund && S.fund.back >= 0.5 ? `${U.money(S.fund.back, 0)} back from ${esc(E.fund.from || 'the fund')}` : '', sp.spent >= 0.005 ? `${U.money(sp.spent)} spent` : 'nothing spent yet'].filter(Boolean).join(' · ');
  return `<section class="pl-sum" aria-label="${esc(E.name)} so far">
    <div class="pl-sum-fig"><p class="pl-firm"><span class="figm">${U.money(S.firm, 0)}</span><span class="sub of">of ${U.money(S.expected, 0)} firm</span><span class="sub num pl-pct">${pct}%</span></p>
      <div class="pl-sum-m">${U.meter(S.expected > 0 ? S.firm / S.expected : 0, { label: `${pct}% of ${E.name} is firm` })}<p class="sub num">${bits}</p></div></div>
    ${next ? `<a class="btn pri pl-next-ph" href="#plans/${enc(id)}/${enc(next.it.id)}"><span>${esc(next.words)}</span></a>` : ''}
    ${seg(ST.view)}
    <div class="pl-sum-acts"><button type="button" class="btn out pl-addp" data-pl="add-part">${U.icon('plus')}Add a part</button><button type="button" class="btn txt" data-pl="details">Details</button></div>
  </section>`;
}
function partCard(id, E, it, est) {
  const col = it.column, href = `#plans/${enc(id)}/${enc(it.id)}`, n = (it.options || []).length, name = it.name || 'Untitled part', asking = askingOn(it), chip = asking ? '' : hintOf(E, it, est);
  const right = col === 'picked' || col === 'booked'
    ? `<button type="button" class="chk" data-pl="tick" data-part="${esc(it.id)}" aria-pressed="${col === 'booked'}" aria-label="${esc(col === 'booked' ? `${name} is booked. Untick to undo` : `Mark ${name} booked`)}">${U.icon('check')}</button>`
    : (col === 'guess' || col === 'idea') && n ? `<a class="pl-optl" href="${href}" draggable="false">${plural(n, 'option')}</a>` : '';
  return `<div class="pl-part${col === 'idea' || col === 'guess' ? ' guess' : ''}" data-part-card="${esc(it.id)}">${circ(PP().partLook(it), 'sm')}<a class="name pl-pname" href="${href}" draggable="false">${esc(name)}</a><span class="pl-pamt num">${U.money(it.amount)}</span>
    ${asking ? askForm() : `<div class="pl-st"><span class="sub grow">${esc(statusOf(E, it))}</span>${right}</div>`}${chip ? `<div class="pl-hint">${U.icon('info')}<span>${esc(chip)}</span></div>` : ''}</div>`;
}
const askingOn = it => !!ST.ask && !CTX.sub && ST.ask.pid === it.id;
function shownIn(S, k) {
  const A = CTX.sub ? null : ST.ask, held = A && S.items.find(it => it.id === A.pid), items = S.items.filter(it => it.column === k && it !== held);
  if (!held || A.to !== k) return items;
  const at = items.findIndex(it => it.id === A.before);
  items.splice(at < 0 ? items.length : at, 0, held);
  return items;
}
function board(id, E, S, est) {
  return `<div class="pl-board">${COLS.map(([k, w]) => {
    const items = shownIn(S, k), total = r2(items.reduce((a, it) => a + (it.column === k ? it.amount : 0), 0));
    return `<section class="pl-col" data-col="${k}" aria-label="${w}, ${plural(items.length, 'part')}, ${U.money(total)}"><div class="pl-colh"><h2>${w}</h2><span class="sub">${items.length}</span><span class="grow"></span><span class="amt num${total ? '' : ' dim'}">${U.money(total)}</span></div>
      <div class="pl-colb" data-col-list>${items.length ? items.map(it => partCard(id, E, it, est)).join('') : `<div class="pl-cempty">${EMPTY[k]}</div>`}${k === 'idea' ? `<button type="button" class="btn out pl-idea" data-pl="add-part">${U.icon('plus')}Add an idea</button>` : ''}</div></section>`;
  }).join('')}</div><p class="sub pl-legend">Dashed cards are still guesses. <span class="pl-how-mouse">Drag a card to any column.</span><span class="pl-how-touch">Hold a card, then drag it to any column.</span></p>`;
}
function listView(id, E, S) {
  const proj = E.kind === 'project', groups = proj ? S.areas : [{ name: '', items: S.items, total: S.itemsTotal }];
  const rowOf = it => U.row({ href: `#plans/${enc(id)}/${enc(it.id)}`, lead: circ(PP().partLook(it)), name: esc(it.name || 'Untitled part'), sub: `${X.COLUMNS[it.column]} · ${esc(statusOf(E, it))}`, amt: U.money(it.amount) });
  const body = groups.map(g => `${proj ? `<div class="pl-area"><label class="vh" for="pl-area-${esc(g.name)}">Area name</label><input id="pl-area-${esc(g.name)}" class="pl-area-in" data-pl-area="${esc(g.name)}" value="${esc(g.name)}" placeholder="Area"><span class="amt num">${U.money(g.total)}</span>
      <button type="button" class="btn sm txt" data-pl="add-part" data-area="${esc(g.name)}">Add part</button>${g.items.length ? '' : `<button type="button" class="btn sm txt" data-pl="del-area" data-area="${esc(g.name)}">Remove</button>`}</div>` : ''}${g.items.map(rowOf).join('')}`).join('');
  const tot = (k, v, cls) => `<div class="kv${cls ? ' ' + cls : ''}"><span class="k">${k}</span><span class="v amt num">${v}</span></div>`;
  const F = S.fund;
  const totals = (E.kind === 'envelope' ? [tot('On the list', U.money(S.itemsTotal, 0))] : [S.unplanned >= 0.5 ? tot('Parts', U.money(S.itemsTotal, 0)) : '', S.unplanned >= 0.5 ? tot('Cushion', U.money(S.unplanned, 0)) : '', tot('Expected', U.money(S.expected, 0), 'pl-tot'),
    F ? tot(`${esc(E.fund.from || 'The fund')} pays back`, U.signed(-F.back, 0)) : '', F ? tot('Yours', U.money(F.yours, 0), 'pl-tot') : '']).join('');
  return U.card({ title: proj ? 'Things to buy' : E.kind === 'envelope' ? 'List' : 'Parts', count: '', tools: proj ? '<button type="button" class="more" data-pl="add-area">Add area</button>' : '' },
    `${body || '<p class="sub">Nothing on it yet.</p>'}<div class="pl-totals">${totals}</div>`);
}
function daysView(id, E) {
  const t = today();
  const by = new Map();
  for (const p of X.payments(E, { detail: true })) { const d = !p.paid && p.date < t ? t : p.date; if (!by.has(d)) by.set(d, []); by.get(d).push(p); }
  const days = [...by.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1));
  if (!days.length) return U.empty('Nothing to pay yet', 'Give a part a price and it lands on its day.');
  return `<section class="card flush pl-days" aria-label="By day">${days.map(([d, ps]) => `<div class="day"><h2>${U.longDate(d)}</h2><span class="tot">${U.money(r2(ps.reduce((a, p) => a + p.amount, 0)))}</span></div>
    ${ps.map(p => U.row({ name: esc(p.label || 'Part'), sub: X.COLUMNS[p.column] || 'Cushion', amt: U.money(p.amount) })).join('')}`).join('')}</section>`;
}
function spendRows(sp) {
  const itemized = new Set(sp.buys.map(t => t.date + '|' + t.key));
  return sp.buys.map(t => ({ date: t.date, what: window.Overview ? window.Overview.merchantName(t.name) : t.name || 'Purchase', amount: +t.amount, pending: t.pending }))
    .concat(sp.rows.filter(r => !itemized.has(r.date + '|' + r.key)).map(r => ({ date: r.date, what: plural(+r.count || 1, 'purchase') + ' that day', amount: +r.amount })))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.amount - a.amount))
    .map(l => U.row({ name: esc(l.what), sub: `${U.dateLabel(l.date)}${l.pending ? ' · pending' : ''}`, amt: U.money(l.amount) })).join('');
}
function notesFold(E) {
  const first = String(E.notes || '').split('\n').map(l => l.replace(/^[#\-*\s]+/, '').trim()).find(Boolean) || 'No notes yet';
  const body = ST.notes
    ? `<label class="vh" for="pl-notes">Notes, in Markdown</label><textarea id="pl-notes" class="field pl-notes-in" data-pl-in="notes">${esc(E.notes || '')}</textarea><div class="pl-acts"><button type="button" class="btn sm" data-pl="notes-done">Done</button><span class="sub">## headings, - lists, **bold**</span></div>`
    : `${E.notes ? `<div class="pl-md">${window.Kit.mdToHtml(E.notes)}</div>` : ''}<div class="pl-acts"><button type="button" class="btn sm txt" data-pl="notes-edit">Edit notes</button></div>`;
  return `<details class="card pl-fold pl-notes"${ST.folds.notes || ST.notes ? ' open' : ''}><summary data-pl-fold="notes">${bi('file')}<span class="pl-ft">Notes</span><span class="sub grow">${esc(first)}</span></summary><div class="pl-fb">${body}</div></details>`;
}
function archivedNote(E) {
  const on = /^\d{4}-\d{2}-\d{2}$/.test(E.archived) ? E.archived : null;
  return `<div class="card pl-archived"><span class="grow"><b>Archived${on ? ` ${U.dateLabel(on)}` : ''}.</b> <span class="sub">It stays as it was, and what it spent still counts.</span></span><button type="button" class="btn sm out" data-pl="archive">Restore</button></div>`;
}
function setTop(id, E, S, next) {
  const h = document.getElementById('page-title'), L = PP().look(E);
  if (h) h.innerHTML = `<a class="pl-crumb" href="#plans" aria-label="Back to Plans"><span class="pl-crumb-t">Plans</span><svg class="i24 pl-back" viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3.5 5.5 8l4.5 4.5"/></svg></a><span class="pl-sep">${U.icon('chev')}</span><button type="button" class="pl-ttile" style="--h:${hue(L.hue)}" data-pl-top="icon" aria-label="Change the icon for ${esc(E.name)}">${bi(L.icon)}</button><span class="pl-tname">${esc(E.name || 'Untitled plan')}</span>`;
  const icon = h && h.querySelector('[data-pl-top="icon"]');
  if (icon) icon.onclick = () => iconFor(id, icon);
  CTX.setSub(factsOf(E, S));
  CTX.actions.innerHTML = next ? `<a class="btn pri pl-next" href="#plans/${enc(id)}/${enc(next.it.id)}"><span>${esc(next.words)}</span></a>` : '';
}
function paintPlan(id, sub) {
  const E = planOf(id);
  if (!E) {
    EL.innerHTML = `<div class="pl-page">${ST.missing.has(id) ? U.empty('No such plan', `Pepper has no plan called ${id}.`) + '<p class="pl-acts"><a class="btn out" href="#plans">All plans</a></p>' : '<div class="card"><p class="sub">Loading…</p></div>'}</div>`;
    return;
  }
  const S = X.summary(E), sp = spentOf(id, E), env = E.kind === 'envelope', next = nextOf(E, S), est = rewardsOf(E, id);
  setTop(id, E, S, next);
  const view = env ? 'list' : ST.view, it = sub && S.items.find(z => z.id === sub);
  const main = `${E.archived ? archivedNote(E) : ''}${summary(id, E, S, sp, next)}
    ${env ? `${U.card({ title: 'Spending', meta: (E.match || []).length ? esc((E.match || []).map(k => CTX.labels[k] || k.replace(/^events\//, '')).join(', ')) : 'no categories yet' }, sp.rows.length ? spendRows(sp) : '<p class="sub">Nothing spent yet.</p>')}${(E.items || []).length ? listView(id, E, S) : ''}`
      : view === 'list' ? listView(id, E, S) : view === 'days' ? daysView(id, E) : board(id, E, S, est)}
    ${!env && sp.rows.length ? fold('spent', 'Spent in its categories', `${U.money(sp.spent)} · ${plural(sp.buys.length || sp.rows.length, 'purchase')}`, spendRows(sp)) : ''}
    ${notesFold(E)}`;
  const sheet = ST.details ? detailsSheet(id, E, S, sp) : it ? partSheet(id, E, S, it, est) : '';
  const was = EL.querySelector('.pl-board'), across = was && ST.shown === id ? was.scrollLeft : 0;
  EL.innerHTML = `<div class="pl-page${env ? ' pl-env' : ''}"><div class="pl-main"${sheet ? ' inert' : ''}>${main}</div>${sheet}</div>`;
  ST.shown = id;
  const now = EL.querySelector('.pl-board');
  if (now) { now.scrollLeft = across; window.CardDrag.attach(now, { drop: (pid, to, before) => move(id, pid, to, { before }), back: () => { if (ST.stale) paint(); } }); }
  const opened = sheet ? (ST.details ? 'details' : sub) : null;
  if (opened && ST.sheet !== opened) { const h = EL.querySelector(it && !it.name ? '#pl-p-name' : '#pl-sheet-t'); if (h && h.focus) h.focus({ preventScroll: true }); }
  ST.sheet = opened;
}

function optCard(E, it, o, f) {
  if (ST.edit[o.id] != null ? ST.edit[o.id] : !o.title && (o.price == null || o.price === '')) return editCard(E, it, o);
  const on = o.id === f.sel, picked = it.pick === o.id, q = +o.qty || +it.qty || 1, has = o.price != null && o.price !== '', price = (+o.price || 0) * q;
  const store = o.store || hostOf(o.url), guess = (+it.guess || 0) * (+it.qty || 1);
  const vs = !has || !(guess > 0) ? '—' : Math.abs(price - guess) < 0.5 ? 'At your guess' : price < guess ? `${U.money(guess - price, 0)} under` : `${U.money(price - guess, 0)} over`;
  const fr = (k, v, key) => `<div class="pl-f${key ? ' key' : ''}"><span>${k}</span><span class="num">${v}</span></div>`;
  const rows = [fr('Price', has ? U.money(price) : 'No price yet', true), f.each ? fr('Each', has ? U.money(+o.price) : '—') : '', f.extras ? fr('With tax and shipping', has ? U.money(X.costOf(E, it, price, o).total) : '—') : '',
    f.vs ? fr('Against your guess', vs) : '', fr('Store', store ? (o.url ? `<a href="${esc(o.url)}" target="_blank" rel="noopener noreferrer">${esc(store)}</a>` : esc(store)) : '—')].join('');
  const title = o.title || 'Untitled option';
  return `<article class="pl-opt${on ? ' on' : ''}" data-pl="sel" data-opt="${esc(o.id)}">
    <div class="pl-otop">${picked ? U.badge('Picked', 'good') : ''}${o.id === f.cheapest ? U.badge('Cheapest', 'v') : ''}<button type="button" class="pl-radio${on ? ' on' : ''}" role="radio" aria-checked="${on}" data-pl="sel" data-opt="${esc(o.id)}" aria-label="Choose ${esc(title)}">${on ? U.icon('check') : ''}</button></div>
    <h3 title="${esc(title)}">${esc(title)}</h3><p class="sub">${esc(o.note || (store ? `From ${store}` : ' '))}</p>
    ${rows}
    ${on && !picked && !f.locked ? `<button type="button" class="btn pri pl-pick" data-pl="pick" data-opt="${esc(o.id)}">Pick this one</button>` : ''}
    <div class="pl-oacts">${picked && !f.locked ? '<button type="button" class="btn sm txt" data-pl="unpick">Unpick</button>' : ''}<button type="button" class="btn sm txt" data-pl="opt-edit" data-opt="${esc(o.id)}">Edit</button><button type="button" class="btn sm txt" data-pl="opt-del" data-opt="${esc(o.id)}" aria-label="Remove ${esc(title)}">Remove</button></div>
  </article>`;
}
function editCard(E, it, o) {
  const k = `pl-o-${esc(o.id)}`, at = f => `data-pl-o="${f}" data-opt="${esc(o.id)}"`;
  const fld = (label, f, type, v, extra) => `<div class="pl-fld"><label for="${k}-${f}">${label}</label><input id="${k}-${f}" class="field" type="${type}" ${at(f)} value="${esc(v == null ? '' : v)}"${extra || ''}></div>`;
  return `<article class="pl-opt editing">
    ${fld('Name', 'title', 'text', o.title, ' placeholder="What is it?"')}
    <div class="pl-two">${fld('Price', 'price', 'number', o.price, ' min="0" step="0.01" inputmode="decimal"')}${fld('Store', 'store', 'text', o.store)}</div>
    ${fld('Link', 'url', 'url', o.url, ' placeholder="https://"')}${fld('Notes', 'note', 'text', o.note, ' placeholder="Pros, cons, sizes"')}
    ${X.extrasOf(E, it) ? `<div class="pl-two">${fld('Shipping', 'shipping', 'number', o.shipping, ` min="0" step="0.01" placeholder="${+E.extras.shipping || 0}% if empty"`)}<div class="pl-fld"><label for="${k}-tax">Tax</label><span class="drop"><select id="${k}-tax" ${at('taxIncluded')}><option value="">Added at checkout</option><option value="1"${o.taxIncluded ? ' selected' : ''}>In the price</option></select>${DV}</span></div></div>` : ''}
    <div class="pl-oacts"><button type="button" class="btn sm" data-pl="opt-done" data-opt="${esc(o.id)}">Done</button><button type="button" class="btn sm txt" data-pl="opt-del" data-opt="${esc(o.id)}">Remove</button></div>
  </article>`;
}
function addTile(it) {
  const F = ST.found[it.id] || {};
  return `<div class="pl-opt pl-addopt"><h3>Add an option</h3>
    <label class="vh" for="pl-link">Product link for ${esc(it.name || 'this part')}</label><input id="pl-link" class="field" type="url" data-pl-link placeholder="Paste a product link"${F.loading ? ' disabled' : ''}>
    <div class="pl-acts"><button type="button" class="btn sm" data-pl="unfurl"${F.loading ? ' disabled' : ''}>${F.loading ? 'Reading…' : 'Add link'}</button><button type="button" class="link" data-pl="opt-add">or enter one by hand</button></div>
    <p class="sub pl-wrap${F.error ? ' bad' : ''}">${F.error ? esc(F.error) : 'Amazon: use <a href="/#capture">Add to Pepper</a> on its page.'}</p></div>`;
}
function coverBlock(E, it, est) {
  if (it.stage === 'have' || !(X.isFlight(it) || it.cover) || !est || !window.Rewards) return '';
  const name = from => esc(PP().coverName(est, from));
  if (it.stage === 'bought') return it.covered ? `<p class="sub pl-wrap">${U.money(it.covered)} of it was paid with ${name(it.coverFrom)}.</p>` : '';
  const f = X.flightsOf(E).find(z => z.item === it.id), opts = f ? window.Rewards.suggest(est, f) : [], on = it.cover && it.covered ? it.cover : null;
  if (!opts.length && !on) return '';
  const rows = opts.map(o => {
    const using = on && on.from === o.from && Math.abs(+on.amount - o.amount) < 0.005;
    return U.row({ lead: `<span class="circ" style="--h:${o.from.startsWith('credit:') ? 'var(--c-trip)' : 'var(--acc-ink)'}">${U.icon(o.from.startsWith('credit:') ? 'plane' : 'star')}</span>`, name: `${esc(o.label)}${o.points ? ` · ${o.points.toLocaleString('en-US')} points` : ''}`,
      sub: `${o.cash >= 0.005 ? `${U.money(o.cash)} left in cash` : 'nothing in cash'}${o.best ? ' · Pepper’s pick' : ''}`, attrs: `title="${esc(o.why)}"`, amt: U.money(o.amount),
      tail: `<button type="button" class="btn sm out" data-pl="cover" data-from="${esc(o.from)}" data-amount="${o.amount}"${o.points ? ` data-points="${o.points}"` : ''}${using ? ' disabled' : ''}>${using ? 'Using it' : 'Use'}</button>` });
  }).join('');
  return `<section class="pl-blk"><h3>Pay with points or a credit</h3>${rows}${on ? `<p class="sub pl-wrap">Paying ${U.money(it.covered)} of ${U.money(it.gross)} with ${name(on.from)}, so the plan counts ${U.money(it.amount)} in cash. <button type="button" class="link" data-pl="uncover">Pay it all in cash</button></p>` : ''}</section>`;
}
function buyForm(it, raw) {
  const paid = raw.paid || {}, pb = raw.payback || null, o = X.pickOf(raw), q = o ? +o.qty || +raw.qty || 1 : 1;
  const amt = raw.paid ? +paid.amount : o ? r2((+o.price || 0) * q - (it.covered || 0)) : +raw.guess || 0;
  const cats = CTX.plannedCtx().categories || [];
  return `<section class="pl-blk pl-buy"><h3>Mark it booked</h3>
    <div class="pl-three"><div class="pl-fld"><label for="pl-b-amt">Paid</label><input id="pl-b-amt" class="field" type="number" min="0" step="0.01" value="${amt}"></div>
      <div class="pl-fld"><label for="pl-b-date">On</label><input id="pl-b-date" class="field" type="date" value="${esc(paid.date || today())}"></div>
      <div class="pl-fld"><label for="pl-b-cat">Category</label><span class="drop"><select id="pl-b-cat"><option value="">Not sure</option>${cats.map(([k, l]) => `<option value="${esc(k)}"${k === paid.key ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>${DV}</span></div></div>
    <label class="pl-check"><input type="checkbox" id="pl-b-share"${pb ? ' checked' : ''}> Someone pays you back part of it</label>
    <div class="pl-three"><div class="pl-fld"><label for="pl-b-who">Who</label><input id="pl-b-who" class="field" type="text" maxlength="40" placeholder="Their name" value="${esc((pb && pb.from) || '')}"></div>
      <div class="pl-fld"><label for="pl-b-back">Their share</label><input id="pl-b-back" class="field" type="number" min="0" step="0.01" value="${pb ? +pb.amount || '' : ''}"></div>
      <div class="pl-fld"><label for="pl-b-by">By</label><input id="pl-b-by" class="field" type="date" value="${esc((pb && pb.by) || '')}"></div></div>
    <div class="pl-acts"><button type="button" class="btn pri" data-pl="buy-save">Save</button><button type="button" class="btn txt" data-pl="buy-cancel">Cancel</button></div></section>`;
}
function statusBlock(E, it, raw, primary) {
  if (ST.buying === it.id) return buyForm(it, raw);
  if (it.stage === 'bought') {
    const where = chargeOf(it), key = raw.paid.key ? CTX.labels[raw.paid.key] || raw.paid.key.replace(/^events\//, '') : '';
    const back = it.back ? ` ${esc(raw.payback.from || 'Someone')} pays back ${U.money(it.back)}${raw.payback.by ? ` by ${U.dateLabel(raw.payback.by)}` : ''}.` : '';
    return `<section class="pl-blk pl-done"><p class="pl-wrap">${X.COLUMNS[it.column]} for <b class="num">${U.money(+raw.paid.amount)}</b> on ${U.dateYear(raw.paid.date)}${where ? ` at ${esc(where)}` : ''}${key ? ` (${esc(key)})` : ''}.${back}</p>
      <div class="pl-acts"><button type="button" class="btn sm out" data-pl="buy">Edit</button><button type="button" class="btn sm txt" data-pl="unbuy">Undo</button></div></section>`;
  }
  if (it.stage === 'have') return `<section class="pl-blk pl-done"><p>Already yours, so it counts $0.</p><div class="pl-acts"><button type="button" class="btn sm txt" data-pl="unhave">Undo</button></div></section>`;
  return `<div class="pl-acts pl-status"><button type="button" class="btn ${primary ? 'pri' : 'out'}" data-pl="buy">${U.icon('check')}Mark booked</button><button type="button" class="btn txt" data-pl="have">Already have it</button></div>`;
}
const peersOf = (E, raw) => (ST.view === 'board' && E.kind !== 'envelope' ? E.items.filter(it => X.columnOf(it) === X.columnOf(raw)) : E.items);
function partFields(E, it, raw) {
  const trip = E.kind === 'trip', firm = it.stage === 'picked' || it.stage === 'bought' || it.stage === 'have', done = it.stage === 'bought' || it.stage === 'have', S = X.summary(E);
  const fld = (label, html, hint) => `<div class="pl-fld">${label}${html}${hint ? `<span class="sub">${hint}</span>` : ''}</div>`;
  const lab = (f, t) => `<label for="pl-p-${f}">${t}</label>`;
  const d = X.whenOf(E), spread = trip && raw.per && !raw.payDate;
  const top = [fld(lab('name', 'Name'), `<input id="pl-p-name" class="field" type="text" data-pl-f="name" value="${esc(raw.name || '')}" placeholder="What is it?">`),
    firm ? '' : fld(lab('guess', raw.per ? `Guess a ${raw.per}` : 'Guess'), `<input id="pl-p-guess" class="field" type="number" min="0" step="10" data-pl-f="guess" value="${+raw.guess || 0}">`, it.column === 'idea' && it.maybe ? 'An idea counts $0. A new price makes it a guess.' : raw.per ? `${U.money(it.amount)} for ${plural(X.days(E) || 1, 'day')}` : ''),
    trip && !firm ? fld(lab('per', 'Counted'), `<span class="drop"><select id="pl-p-per" data-pl-f="per"><option value="">in total</option><option value="day"${raw.per === 'day' ? ' selected' : ''}>a day</option><option value="week"${raw.per === 'week' ? ' selected' : ''}>a week</option></select>${DV}</span>`) : ''].join('');
  const more = [done ? '' : fld(lab('payDate', 'Pays on'), `<input id="pl-p-payDate" class="field" type="date" data-pl-f="payDate" value="${esc(raw.payDate || (spread ? '' : d || ''))}">`, spread ? 'Empty: across the trip' : raw.payDate ? '' : `The ${E.kind === 'project' ? 'target day' : 'first day'} until you change it`),
    trip && !done ? fld(lab('bookBy', 'Book by'), `<input id="pl-p-bookBy" class="field" type="date" data-pl-f="bookBy" value="${esc(raw.bookBy || '')}">`) : '',
    E.kind !== 'project' ? fld(lab('happens', 'Happens on'), `<input id="pl-p-happens" class="field" type="date" data-pl-f="happens" value="${esc(typeof raw.happens === 'string' ? raw.happens : (raw.happens && raw.happens.from) || '')}">`, trip ? 'Optional: the day it takes place' : 'Optional: puts it on your calendar') : '',
    E.extras && E.kind !== 'envelope' && !done ? fld(lab('extras', 'Tax and shipping'), `<span class="drop"><select id="pl-p-extras" data-pl-f="extras"><option value="on"${X.extrasOf(E, raw) ? ' selected' : ''}>Added</option><option value="off"${X.extrasOf(E, raw) ? '' : ' selected'}>Not added</option></select>${DV}</span>`) : '',
    E.fund && +E.fund.amount > 0 && E.kind !== 'envelope' && it.stage !== 'have' ? fld(lab('funded', 'Paid for by'), `<span class="drop"><select id="pl-p-funded" data-pl-f="funded"><option value="">You</option><option value="on"${raw.funded ? ' selected' : ''}>${esc(E.fund.from || 'The fund')}, paid back</option></select>${DV}</span>`) : '',
    E.kind === 'project' ? fld(lab('area', 'Area'), `<span class="drop"><select id="pl-p-area" data-pl-f="area">${S.areas.map(a => `<option value="${esc(a.name)}"${a.name === (raw.area || '') ? ' selected' : ''}>${esc(a.name || 'No area')}</option>`).join('')}</select>${DV}</span>`) : ''].join('');
  const peers = peersOf(E, raw), k = peers.indexOf(raw), n = peers.length;
  return `<div class="pl-fields">${top}</div>${fold('part-more', 'Dates and more', 'when it pays, book by, who pays', `<div class="pl-fields">${more}</div>
    <div class="pl-acts">${k > 0 ? '<button type="button" class="btn sm txt" id="pl-up" data-pl="move" data-by="-1">Move earlier</button>' : ''}${k < n - 1 ? '<button type="button" class="btn sm txt" id="pl-down" data-pl="move" data-by="1">Move later</button>' : ''}<span class="grow"></span><button type="button" class="btn sm dng" data-pl="del-part">Remove part</button></div>`, 'pl-inner')}`;
}
function columnPicker(it, name) {
  const asking = ST.ask && ST.ask.pid === it.id, choosing = ST.choosing && ST.choosing.pid === it.id;
  return `<section class="pl-blk"><div class="seg glass pl-where" role="group" aria-label="Column for ${esc(name)}">${COLS.map(([k, w]) => `<button type="button" id="pl-to-${k}" data-pl="to" data-to="${k}" aria-pressed="${it.column === k}">${w}</button>`).join('')}</div>
    ${asking ? askForm() : ''}${choosing ? `<p class="sub pl-wrap" role="status">Pick one of its options and it moves to ${X.COLUMNS.picked}.</p>` : ''}</section>`;
}
function partSheet(id, E, S, it, est) {
  const raw = itemOf(E, it.id), opts = raw.options || [], n = opts.length, name = it.name || 'Untitled part';
  const priced = opts.filter(o => o.price != null && o.price !== '').map(o => [o.id, (+o.price || 0) * (+o.qty || +raw.qty || 1)]);
  const cheapest = priced.length > 1 ? priced.reduce((a, b) => (b[1] < a[1] ? b : a))[0] : null;
  const sel = ST.sel[it.id] && opts.some(o => o.id === ST.sel[it.id]) ? ST.sel[it.id] : raw.pick || cheapest || (opts[0] && opts[0].id) || null;
  const choosing = ST.choosing && ST.choosing.pid === it.id, locked = !choosing && (it.stage === 'bought' || it.stage === 'have' || ST.buying === it.id);
  const f = { sel, cheapest, locked, each: opts.some(o => (+o.qty || +raw.qty || 1) > 1), extras: X.extrasOf(E, raw), vs: (+raw.guess || 0) > 0 };
  const so = opts.find(o => o.id === sel);
  let impact = '';
  if (so && sel !== raw.pick && !locked) {
    const E2 = copy(E), asks = X.moveTo(E2, it.id, 'picked', { option: sel, today: today() }), to = X.summary(E2).expected;
    if (!asks) impact = `<div class="pl-impact"><span class="circ" style="--h:var(--good)">${U.icon('arrow')}</span><div class="grow"><div class="pl-wrap">Picking ${esc(so.title || 'this one')}: ${totalWords(E, S.expected, to)}</div><div class="sub">${esc(name)} moves to Picked</div></div></div>`;
  }
  const primaryBook = !(so && sel !== raw.pick) && it.stage === 'picked';
  return `<div class="scrim pl-scrim" data-pl="close"></div>
  <section class="gpanel pl-sheet" role="dialog" aria-modal="true" aria-labelledby="pl-sheet-t">
    <header class="pl-sh"><button type="button" class="pl-sico" data-pl="part-icon" style="--h:${hue(PP().partLook(raw).hue)}" aria-label="Change the icon for ${esc(name)}">${bi(PP().partLook(raw).icon)}</button>
      <div class="grow"><h2 id="pl-sheet-t" tabindex="-1">${esc(name)}${n ? ` · ${plural(n, 'option')}` : ''}</h2><p class="sub">${esc(E.name)} · ${esc(factsOf(E, S))} · ${U.money(it.amount)}</p></div>
      ${locked ? '' : `<button type="button" class="btn out sm pl-addo" data-pl="focus-link">${U.icon('plus')}Add an option</button>`}<a class="btn txt ic" href="#plans/${enc(id)}" aria-label="Close">${CLOSE}</a></header>
    <div class="pl-sb">
      ${columnPicker(it, name)}
      ${n || !locked ? `<div class="pl-opts" role="radiogroup" aria-label="Options for ${esc(name)}">${opts.map(o => optCard(E, raw, o, f)).join('')}${locked ? '' : addTile(raw)}</div>` : ''}
      ${impact}${coverBlock(E, it, est)}${statusBlock(E, it, raw, primaryBook)}${partFields(E, it, raw)}
    </div>
  </section>`;
}
function detailsSheet(id, E, S, sp) {
  const fld = (label, f, type, v, extra, hint) => `<div class="pl-fld"><label for="pl-d-${f}">${label}</label><input id="pl-d-${f}" class="field" type="${type}" data-pl-d="${f}" value="${esc(v == null ? '' : v)}"${extra || ''}>${hint ? `<span class="sub">${hint}</span>` : ''}</div>`;
  const u = E.unplanned || {}, fixed = u.amount != null, env = E.kind === 'envelope', L = PP().look(E);
  const lab = { trip: ['Leave', 'Return'], project: ['Starts', 'Done by'], envelope: ['From', 'Until'] }[E.kind] || ['From', 'Until'];
  const known = new Set((CTX.plannedCtx().categories || []).map(([k]) => k)), cats = (CTX.plannedCtx().categories || []).concat((E.match || []).filter(k => !known.has(k)).map(k => [k, k.replace(/^events\//, '')]));
  const catName = k => (cats.find(([c]) => c === k) || [k, k])[1];
  return `<div class="scrim pl-scrim" data-pl="close"></div>
  <section class="gpanel pl-sheet pl-narrow" role="dialog" aria-modal="true" aria-labelledby="pl-sheet-t">
    <header class="pl-sh"><button type="button" class="pl-sico" data-pl="plan-icon" style="--h:${hue(L.hue)}" aria-label="Change the icon for ${esc(E.name)}">${bi(L.icon)}</button><div class="grow"><h2 id="pl-sheet-t" tabindex="-1">Details</h2><p class="sub">${esc(E.name)}</p></div><button type="button" class="btn txt ic" data-pl="close" aria-label="Close">${CLOSE}</button></header>
    <div class="pl-sb">
      ${fld('Name', 'name', 'text', E.name)}
      <div class="pl-fld"><label for="pl-d-kind">Kind</label><span class="drop"><select id="pl-d-kind" data-pl-d="kind">${Object.entries(KIND).map(([k, v]) => `<option value="${k}"${E.kind === k ? ' selected' : ''}>${v[0]}</option>`).join('')}</select>${DV}</span></div>
      <div class="pl-two">${fld(lab[0], 'start', 'date', E.start)}${fld(lab[1], 'end', 'date', E.end, '', E.kind === 'trip' && S.days ? plural(S.days, 'day') : '')}</div>
      ${fld(env ? 'Set aside' : 'Cap', 'cap', 'number', E.cap, ' min="0" step="10" placeholder="None"')}
      ${env ? '' : `<div class="pl-fld"><label for="pl-d-unplanned">Cushion</label><span class="pl-unp"><input id="pl-d-unplanned" class="field" type="number" min="0" step="${fixed ? 10 : 1}" data-pl-d="unplanned" value="${fixed ? +u.amount || 0 : +u.pct || 0}"><span class="seg glass sm" role="group" aria-label="Cushion as"><button type="button" data-pl="unp" data-as="pct" aria-pressed="${!fixed}">%</button><button type="button" data-pl="unp" data-as="amt" aria-pressed="${fixed}">$</button></span></span><span class="sub">For what isn’t planned: ${U.money(S.unplanned, 0)}</span></div>
      <div class="pl-two">${fld('Sales tax %', 'tax', 'number', E.extras ? +E.extras.tax || 0 : '', ' min="0" step="0.125" placeholder="0"')}${fld('Shipping %', 'shipping', 'number', E.extras ? +E.extras.shipping || 0 : '', ' min="0" step="1" placeholder="0"')}</div>
      <div class="pl-two">${fld('Paid back by', 'fundFrom', 'text', (E.fund && E.fund.from) || '', ' maxlength="40" placeholder="No one"')}${fld('Up to', 'fundAmount', 'number', E.fund && +E.fund.amount ? +E.fund.amount : '', ' min="0" step="50" placeholder="0"')}</div>`}
      <div class="pl-fld"><span class="lbl">Spending that counts</span>${(E.match || []).length ? `<div class="pl-chips">${(E.match || []).map(k => `<span class="pill">${esc(catName(k))}<button type="button" class="pl-x" data-pl="cat-del" data-key="${esc(k)}" aria-label="Stop counting ${esc(catName(k))}">${CLOSE}</button></span>`).join('')}</div>` : ''}
        <span class="drop"><select id="pl-d-catadd" data-pl-d="catadd" aria-label="Add a category"><option value="">Add a category…</option>${cats.filter(([k]) => !(E.match || []).includes(k)).map(([k, l]) => `<option value="${esc(k)}">${esc(l)}</option>`).join('')}</select>${DV}</span></div>
      ${fld('Count from', 'matchFrom', 'date', E.matchFrom, '', (E.match || []).length ? `${U.money(sp.spent)} counted so far` : '')}
      <div class="pl-acts"><button type="button" class="btn out" data-pl="archive">${E.archived ? 'Restore' : 'Archive'}</button><span class="sub">${E.archived ? 'Back on your plans.' : 'Once it’s done. What it spent stays.'}</span></div>
    </div>
  </section>`;
}

function paintNew() {
  const k = ST.newKind, lab = { trip: ['Leave', 'Return', 'Montreal in January'], project: ['Starts', 'Done by', 'Kitchen refresh'], envelope: ['From', 'Until', 'Birthday dinner'] }[k];
  const h = document.getElementById('page-title'); if (h) h.textContent = 'New plan';
  CTX.setSub('');
  CTX.actions.innerHTML = '';
  EL.innerHTML = `<div class="pl-page"><section class="card pl-new" aria-label="New plan">
    <div class="seg glass pl-kindseg" role="group" aria-label="Kind">${Object.entries(KIND).map(([key, v]) => `<button type="button" data-pl="new-kind" data-kind="${key}" aria-pressed="${k === key}">${v[0]}</button>`).join('')}</div>
    <p class="sub pl-wrap">${esc(X.KINDS[k].what)}.</p>
    <div class="pl-fld"><label for="pl-n-name">Name</label><input id="pl-n-name" class="field" type="text" placeholder="${lab[2]}"></div>
    <div class="pl-two"><div class="pl-fld"><label for="pl-n-start">${lab[0]}</label><input id="pl-n-start" class="field" type="date" value="${today()}"></div><div class="pl-fld"><label for="pl-n-end">${lab[1]}</label><input id="pl-n-end" class="field" type="date"></div></div>
    <div class="pl-fld"><label for="pl-n-cap">${k === 'envelope' ? 'Amount' : 'Cap, if any'}</label><input id="pl-n-cap" class="field" type="number" min="0" step="10"></div>
    <div class="pl-acts"><button type="button" class="btn pri" data-pl="create">Create</button><a class="btn txt" href="#plans">Cancel</a><span class="sub" id="pl-n-note" role="status"></span></div>
  </section></div>`;
}
async function create() {
  const v = s => ((EL.querySelector(s) || {}).value || '').trim(), note = EL.querySelector('#pl-n-note');
  const name = v('#pl-n-name'), start = v('#pl-n-start') || null, end = v('#pl-n-end') || start, cap = v('#pl-n-cap');
  if (!name) { note.textContent = 'Give it a name first.'; return; }
  if (ST.newKind === 'envelope' && cap === '') { note.textContent = 'An envelope needs an amount.'; return; }
  const taken = new Set((CTX.S.expenses || []).map(z => z.id)), base = PP().slug(name);
  let id = base, n = 2; while (taken.has(id)) id = `${base}-${n++}`;
  const A = CTX.S.assumptions || {}, plan = Object.assign(X.blank(ST.newKind, name, start, end, { tax: A.salesTax, shipping: A.shippingAllowance }), { cap: cap === '' ? null : +cap });
  CTX.setStatus('saving');
  try {
    const doc = { savedAt: new Date().toISOString(), plan };
    await CTX.put('expenses/' + id, doc);
    ST.docs.set(id, doc); ST.base.set(id, copy(doc));
    CTX.setStatus('saved');
    await CTX.plannedCtx().afterSave(id);
    CTX.go('#plans/' + id);
  } catch (e) { CTX.setStatus('error'); note.textContent = 'Couldn’t save it. Try again.'; }
}

function iconFor(id, anchor, pid) {
  const E = planOf(id); if (!E || !window.Kit.iconPicker) return;
  const raw = pid ? itemOf(E, pid) : E, auto = pid ? PP().autoLook(raw) : PP().expAuto(E);
  window.Kit.iconPicker(anchor, { current: window.Blocks.hasIcon(raw.icon) ? raw.icon : null, auto, hue: pid ? undefined : auto.hue, label: raw.name || 'this plan', onPick: name => change(id, P => { const t = pid ? itemOf(P, pid) : P; if (!t) return; if (name) t.icon = name; else delete t.icon; }) });
}
function addPart(id, area) {
  const E = planOf(id); if (!E) return;
  const n = { id: X.newId('i'), name: '', guess: 0, options: [] };
  if (E.kind === 'project') n.area = area != null ? area : (E.areas || [])[0] || 'Things to buy';
  change(id, P => { if (n.area && !(P.areas || []).includes(n.area)) P.areas = (P.areas || []).concat(n.area); (P.items = P.items || []).push(n); }, false);
  ST.details = false;
  CTX.go(`#plans/${enc(id)}/${enc(n.id)}`);
}
function unfurl(id, pid) {
  const inp = EL.querySelector('[data-pl-link]'), url = ((inp || {}).value || '').trim(); if (!url) return;
  const t = today(), push = o => change(id, E => { const it = itemOf(E, pid); if (it) (it.options = it.options || []).push(Object.assign({ id: X.newId('o'), note: '', source: 'link', addedAt: t }, o)); });
  ST.found[pid] = { loading: true }; paint();
  fetch('/api/unfurl', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url }) })
    .then(async r => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.message || `That didn’t work (${r.status}).`); return j; })
    .then(r => { const o = r.option; ST.found[pid] = o.note ? { error: o.note } : {}; push({ title: o.title || url, price: o.price, store: o.store || '', url: o.url || url, image: o.image || '', checkedAt: t }); })
    .catch(e => { ST.found[pid] = { error: `${e.message} It’s added with the link; fill in the rest.` }; push({ title: '', price: null, store: '', url, image: '' }); });
}
function saveBuy(id, pid) {
  const v = s => ((EL.querySelector(s) || {}).value || '').trim();
  const amt = r2(+v('#pl-b-amt')), date = v('#pl-b-date'), key = v('#pl-b-cat');
  if (!(amt >= 0) || !date) return;
  const shared = !!(EL.querySelector('#pl-b-share') || {}).checked, back = r2(+v('#pl-b-back')), who = v('#pl-b-who'), by = v('#pl-b-by');
  if (shared && !(back > 0 && back <= amt)) { const f = EL.querySelector('#pl-b-back'); if (f) { f.setAttribute('aria-invalid', 'true'); f.focus(); } return; }
  ST.buying = null;
  alter(id, pid, (E, it) => {
    it.paid = X.paidWith(it.paid, { amount: amt, date, key }); delete it.idea;
    if (shared) it.payback = Object.assign(who ? { from: who } : {}, { amount: back }, by ? { by } : {}); else delete it.payback;
  });
}
const unpay = (id, pid) => alter(id, pid, (E, it) => { X.undoPayment(it); });
function tick(id, pid) {
  const raw = itemOf(planOf(id) || {}, pid);
  if (raw && raw.paid) unpay(id, pid); else move(id, pid, 'booked');
}

function act(a, b) {
  const id = CTX.arg, pid = CTX.sub, d = b.dataset || {};
  if (a === 'create') return create();
  if (a === 'new-kind') { ST.newKind = d.kind; paint(); return; }
  if (!id || id === 'new') return;
  if (a === 'view') { ST.view = d.view; kept('pepper-plans-view', d.view); paint(); return; }
  if (a === 'close') { ST.details = false; ST.buying = null; if (pid) CTX.go('#plans/' + enc(id)); else paint(); return; }
  if (a === 'details') { ST.details = true; paint(); return; }
  if (a === 'add-part') return addPart(id, d.area);
  if (a === 'add-area') { change(id, E => { const name = `Area ${(E.areas || []).length + 1}`; E.areas = (E.areas || []).concat(name); }); return; }
  if (a === 'del-area') { change(id, E => { E.areas = (E.areas || []).filter(z => z !== d.area); }); return; }
  if (a === 'notes-edit') { ST.notes = true; paint(); focusLater('#pl-notes'); return; }
  if (a === 'notes-done') { ST.notes = false; ST.folds.notes = true; paint(); return; }
  if (a === 'archive') { change(id, E => { if (E.archived) delete E.archived; else E.archived = today(); }); return; }
  if (a === 'plan-icon') return iconFor(id, b);
  if (a === 'unp') { change(id, E => { const S = X.summary(E), u = E.unplanned || {}; if (d.as === 'amt' && u.amount == null) E.unplanned = { amount: Math.round(S.unplanned) }; if (d.as === 'pct' && u.pct == null) E.unplanned = { pct: S.itemsTotal > 0 ? Math.round(S.unplanned / S.itemsTotal * 1000) / 10 : 10 }; }); return; }
  if (a === 'cat-del') { change(id, E => { E.match = (E.match || []).filter(k => k !== d.key); }); return; }
  if (a === 'tick') return tick(id, d.part);
  if (a === 'ask-save') return answer();
  if (a === 'ask-no') { ST.ask = null; paint(); return; }
  if (!pid) return;
  const E = planOf(id), raw = E && itemOf(E, pid); if (!raw) return;
  if (a === 'part-icon') return iconFor(id, b, pid);
  if (a === 'sel') { ST.sel[pid] = d.opt; paint(); return; }
  if (a === 'to') return move(id, pid, d.to);
  if (a === 'pick') { const c = ST.choosing; ST.sel[pid] = d.opt; move(id, pid, 'picked', c ? { option: d.opt, before: c.before, close: c.close } : { option: d.opt }); return; }
  if (a === 'unpick') return move(id, pid, 'guess');
  if (a === 'focus-link') { const f = EL.querySelector('#pl-link'); if (f) f.focus(); return; }
  if (a === 'unfurl') return unfurl(id, pid);
  if (a === 'opt-add') { const oid = X.newId('o'); ST.edit[oid] = true; change(id, P => { (itemOf(P, pid).options = itemOf(P, pid).options || []).push({ id: oid, title: '', price: null, store: '', url: '', note: '', source: 'you', addedAt: today(), checkedAt: today() }); }); focusLater(`#pl-o-${oid}-title`); return; }
  if (a === 'opt-edit') { ST.edit[d.opt] = true; paint(); focusLater(`#pl-o-${d.opt}-title`); return; }
  if (a === 'opt-done') { ST.edit[d.opt] = false; paint(); return; }
  if (a === 'opt-del') { delete ST.edit[d.opt]; change(id, P => { const it = itemOf(P, pid); it.options = (it.options || []).filter(o => o.id !== d.opt); if (it.pick === d.opt) delete it.pick; }); return; }
  if (a === 'buy') { ST.buying = pid; paint(); focusLater('#pl-b-amt'); return; }
  if (a === 'buy-cancel') { ST.buying = null; paint(); return; }
  if (a === 'buy-save') return saveBuy(id, pid);
  if (a === 'unbuy' || a === 'unhave') return unpay(id, pid);
  if (a === 'have') { ST.buying = null; alter(id, pid, (P, it) => { it.have = true; delete it.idea; }); return; }
  if (a === 'cover') { const pts = d.points ? Math.round(+d.points) : null; change(id, P => { itemOf(P, pid).cover = Object.assign({ from: d.from, amount: +d.amount }, pts != null ? { points: pts } : {}, { on: today(), by: 'you' }); }); return; }
  if (a === 'uncover') { change(id, P => { delete itemOf(P, pid).cover; }); return; }
  if (a === 'move') { alter(id, pid, (P, it) => { const peers = peersOf(P, it), to = peers[peers.indexOf(it) + +d.by]; if (!to) return; const at = P.items.indexOf(to); P.items.splice(P.items.indexOf(it), 1); P.items.splice(at, 0, it); }); return; }
  if (a === 'del-part') { change(id, P => { P.items = (P.items || []).filter(z => z.id !== pid); }, false); CTX.go('#plans/' + enc(id)); }
}
function onClick(e) {
  const t = e.target;
  if (!t || !t.closest || !t.closest('.pl-page')) return;
  const sum = t.closest('summary[data-pl-fold]');
  if (sum) { ST.folds[sum.dataset.plFold] = !sum.parentElement.open; return; }
  const b = t.closest('[data-pl]');
  if (!b || b.disabled) return;
  if (b.dataset.pl === 'sel' && b.tagName === 'ARTICLE' && t.closest('a, button:not([data-pl="sel"]), input, select')) return;
  act(b.dataset.pl, b);
}
function onChange(e) {
  const t = e.target, id = CTX && CTX.arg, pid = CTX && CTX.sub;
  if (!t || !t.dataset || !id || !t.closest || !t.closest('.pl-page')) return;
  const v = t.value, ds = t.dataset;
  if (ds.plF && pid) change(id, E => {
    const it = itemOf(E, pid); if (!it) return;
    const f = ds.plF;
    if (f === 'guess') { it.guess = +v || 0; if (it.guess) delete it.idea; }
    else if (f === 'per') { if (v) it.per = v; else delete it.per; }
    else if (f === 'payDate' || f === 'bookBy') { if (v) it[f] = v; else delete it[f]; }
    else if (f === 'happens') { const to = it.happens && it.happens.to; if (!v) delete it.happens; else it.happens = to && to > v ? { from: v, to } : v; }
    else if (f === 'funded') { if (v) it.funded = true; else delete it.funded; }
    else if (f === 'extras') { const on = v === 'on'; if (on === (E.kind === 'project')) delete it.extras; else it.extras = on; }
    else it[f] = f === 'name' ? v.trim() : v;
  });
  else if (ds.plO && pid) change(id, E => {
    const it = itemOf(E, pid), o = it && (it.options || []).find(z => z.id === ds.opt); if (!o) return;
    const f = ds.plO;
    if (f === 'price') o.price = v === '' ? null : +v;
    else if (f === 'shipping') { if (v === '') delete o.shipping; else o.shipping = +v || 0; }
    else if (f === 'taxIncluded') { if (v) o.taxIncluded = true; else delete o.taxIncluded; }
    else o[f] = v;
    if (o.source === 'guess') o.source = 'you';
    o.checkedAt = today();
  }, false);
  else if (ds.plArea != null) change(id, E => { const from = ds.plArea, to = v.trim() || from; E.areas = (E.areas || []).map(a => (a === from ? to : a)); for (const it of E.items || []) if ((it.area || '') === from) it.area = to; });
  else if (ds.plD) change(id, E => {
    const k = ds.plD;
    if (k === 'cap') E.cap = v === '' ? null : +v;
    else if (k === 'kind') { const S = X.summary(E); if (v === 'envelope' && E.cap == null) E.cap = Math.round(S.expected); if (v === 'project' && !(E.areas || []).length) { E.areas = ['Things to buy']; for (const it of E.items || []) if (!it.area) it.area = 'Things to buy'; } if (v !== 'trip') for (const it of E.items || []) if (it.per) { it.guess = X.partsOf(E, it).base; delete it.per; } E.kind = v; }
    else if (k === 'unplanned') E.unplanned = (E.unplanned || {}).amount != null ? { amount: +v || 0 } : { pct: +v || 0 };
    else if (k === 'matchFrom') { if (v) E.matchFrom = v; else delete E.matchFrom; }
    else if (k === 'catadd') { if (v) E.match = [...new Set((E.match || []).concat(v))]; }
    else if (k === 'tax' || k === 'shipping') { const x = Object.assign({ tax: 0, shipping: 0 }, E.extras); x[k] = Math.max(0, +v || 0); if (x.tax || x.shipping) E.extras = x; else delete E.extras; }
    else if (k === 'fundFrom' || k === 'fundAmount') { const fd = Object.assign({ amount: 0 }, E.fund); if (k === 'fundAmount') fd.amount = Math.max(0, r2(+v || 0)); else if (v.trim()) fd.from = v.trim().slice(0, 40); else delete fd.from; if (fd.amount > 0 || fd.from) E.fund = fd; else delete E.fund; }
    else if (k === 'start' || k === 'end') { E[k] = v || null; if (k === 'start' && E.end && v && E.end < v) E.end = v; }
    else if (k === 'name') { if (v.trim()) E.name = v.trim(); }
  });
}
function onInput(e) {
  const t = e.target, id = CTX && CTX.arg;
  if (t && t.dataset && t.dataset.plAsk != null && ST.ask) { ST.ask.value = t.value; return; }
  if (t && t.dataset && t.dataset.plIn === 'notes' && id) change(id, E => { E.notes = t.value; }, false);
}
function onKey(e) {
  const t = e.target; if (!t || !t.closest || !t.closest('.pl-page')) return;
  if (e.key === 'Enter' && t.matches && t.matches('[data-pl-link]')) { e.preventDefault(); act('unfurl', t); return; }
  if (t.dataset && t.dataset.plAsk != null && (e.key === 'Enter' || e.key === 'Escape')) { e.preventDefault(); act(e.key === 'Enter' ? 'ask-save' : 'ask-no', t); return; }
  const tile = t.closest('.pl-opt.editing');
  if (tile && (e.key === 'Enter' || e.key === 'Escape')) { e.preventDefault(); t.blur(); const b = tile.querySelector('[data-pl="opt-done"]'); if (b) act('opt-done', b); return; }
  if (e.key === 'Escape' && (ST.details || CTX.sub)) { e.preventDefault(); if (ST.buying) { ST.buying = null; paint(); } else act('close', t); }
}

const GLYPH = { trip: 'plane', project: 'hammer', envelope: 'envelope' };
function find(ctx, Q) {
  const out = [];
  for (const x of ctx.S.expenses || []) {
    const kind = KIND[x.kind] ? KIND[x.kind][0] : 'Plan', icon = { key: x.kind, glyph: GLYPH[x.kind] };
    if (SR.named(Q, `${x.name} ${kind}`, x.expected)) {
      const env = x.kind === 'envelope' && x.cap ? window.Budget.planSpending(x, ctx.S) : null, firm = +x.firm || 0, expected = +x.expected || 0;
      const [amt, of] = env ? [`${U.money(Math.abs(env.left))} ${env.left < 0 ? 'over' : 'left'}`, `of ${U.money(x.cap, 0)}`] : expected ? [`${U.money(firm, 0)} firm`, `of ${U.money(expected, 0)}`] : ['', 'not priced yet'];
      out.push({ group: 'Plans', rank: 0, text: x.name, sub: [kind, x.start ? U.span(x.start, x.end) : '', of, x.archived ? 'put away' : ''].filter(Boolean).join(' · '), amt, icon, run: () => ctx.go(`#plans/${enc(x.id)}`) });
    }
    for (const it of x.parts || []) if (SR.named(Q, it.name, it.amount)) out.push({ group: 'Plans', rank: 0, text: it.name, sub: [x.name, X.COLUMNS[it.column]].filter(Boolean).join(' · '), amt: it.amount >= 0.5 ? U.money(it.amount, 0) : '', icon, run: () => ctx.go(`#plans/${enc(x.id)}/${enc(it.id)}`) });
  }
  return out.slice(0, 8);
}

window.Pages.plans = { title: 'Plans', render, find };
})();
