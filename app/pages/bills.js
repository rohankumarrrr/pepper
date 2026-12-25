(function () {
'use strict';
const U = window.UI, OV = window.Overview, BU = window.Budget, SR = window.Search, { esc } = U;
const V = { month: '', touched: {}, worked: null, note: null, removing: null, y: null, asked: false, list: null, readAt: 0 };
const DOW = iso => U.dowLabel(iso).split(' ')[0];
const PRICE_TOOLS = ['set_bill_price', 'edit_bill'];
const hrefOf = id => `#bills/${encodeURIComponent(id)}`;

function nextLabel(ctx, d) {
  return d.slice(0, 4) !== ctx.today.slice(0, 4) && U.days(ctx.today, d) > 45 ? U.dateYear(d) : `${DOW(d)}, ${U.dateLabel(d)}`;
}

function model(ctx) {
  const list = V.list, doc = ctx.docs['budgets/bills'] || {}, can = !!(list && Array.isArray(list.bills));
  const raw = ctx.S.billsRaw || ctx.S.bills || [], sig = JSON.stringify(raw);
  if (sig !== V.worked) { V.worked = sig; V.touched = {}; }
  const W = Object.fromEntries(raw.map(b => [b.id, b]));
  const mStart = ctx.today.slice(0, 8) + '01', mEnd = U.addDays(U.addDays(mStart, 32).slice(0, 8) + '01', -1), far = U.addDays(ctx.today, 800);
  const bills = (can ? list.bills : raw).map(b => {
    const w = !V.touched[b.id] && W[b.id], x = { id: b.id, name: b.name || 'Bill', key: b.key || null, frequency: b.frequency || 'monthly', until: b.until || null,
      amount: w ? +w.amount : +b.amount || 0, date: w ? w.date : b.anchor || b.date || null, paid: !!(w && w.paid), late: !!(w && w.when === 'overdue') };
    const on = d => BU.billDates(x, d, far), open = d => !(x.paid && d === x.date);
    const month = BU.billDates(x, mStart, mEnd), left = month.filter(open).filter(d => x.late ? true : d >= ctx.today);
    x.next = on(x.late ? x.date : ctx.today).find(open) || null;
    x.group = x.late || left.length ? 'due' : month.length ? 'paid' : 'later';
    x.leftThisMonth = left.length * x.amount;
    x.monthly = BU.billMonthly(x);
    return x;
  });
  const taken = new Set((can ? list.bills : []).flatMap(b => b.merchants || [])), gone = new Set((list && list.dismissed) || []);
  const suggest = can ? (doc.suggest || []).filter(x => !(x.merchants || []).some(k => taken.has(k) || gone.has(k))) : [];
  return { can, bills, suggest, mStart, mEnd };
}

function badgeOf(ctx, b) {
  if (b.late) return U.badge('Overdue', 'bad');
  if (b.group === 'paid') return U.badge(`Paid ${U.dateLabel(b.date)}`, 'good');
  if (b.group === 'later' || !b.next) return U.badge('Not this month');
  const n = U.days(ctx.today, b.next);
  return n <= 1 ? U.badge(n ? 'Due tomorrow' : 'Due today', 'warn') : U.badge(`In ${n} days`);
}

function billRow(ctx, M, b, first) {
  const tag = M.can ? 'button' : 'div', freq = window.BillsCard.freqOf(b.frequency)[3], next = b.next ? nextLabel(ctx, b.next) : '';
  return `<${tag} class="br${first ? ' first' : ''}"${M.can ? ` type="button" data-bill="${esc(b.id)}" aria-label="Change ${esc(b.name)}"` : ''}>${U.circ(b.key)}
    <span class="br-n"><span class="name">${esc(b.name)}</span><span class="sub br-s">${esc(freq)}${next ? ` · ${next}` : ''}</span></span>
    <span class="br-c">${b.key ? U.pill(b.key, labelOf(ctx, b.key)) : ''}</span><span class="cell br-f">${esc(freq)}</span><span class="cell br-d">${next}</span>
    <span class="amt">${U.money(b.amount, 2)}</span><span class="end">${badgeOf(ctx, b)}</span></${tag}>`;
}

const labelOf = (ctx, k) => ctx.labels[k] || (/^events\//.test(k) ? k.slice(7) : k);

function calendar(ctx, M) {
  const month = V.month || ctx.today.slice(0, 7), from = month + '-01', to = U.addDays(U.addDays(from, 32).slice(0, 8) + '01', -1);
  const first = ctx.today.slice(0, 7), last = U.addDays(first + '-01', 330).slice(0, 7);
  const prev = U.addDays(from, -1).slice(0, 7), next = U.addDays(to, 1).slice(0, 7), name = m => `${U.monthName(m + '-01')} ${m.slice(0, 4)}`;
  const due = OV.statementsDue((ctx.S.lastImport || {}).statements, ctx.today).filter(s => s.dueOn >= from && s.dueOn <= to);
  const chips = {};
  const put = (d, html) => { (chips[d] = chips[d] || []).push(html); };
  for (const b of M.bills) for (const d of BU.billDates(b, from, to)) {
    const paid = b.paid && d === b.date, late = b.late && d === b.date;
    put(d, `<${M.can ? `button type="button" data-bill="${esc(b.id)}"` : 'span'} class="bc${paid ? ' paid' : late ? ' late' : ''}" title="${esc(`${b.name} ${U.money(b.amount, 2)}${paid ? ', paid' : late ? ', overdue' : ''}`)}">${paid ? U.icon('check') : ''}<span class="bn">${esc(b.name)}</span><span class="ba">${U.money(b.amount)}</span></${M.can ? 'button' : 'span'}>`);
  }
  for (const s of due) put(s.dueOn, `<span class="bc st" title="${esc(`${s.name} statement ${U.money(s.left, 2)}`)}">${U.icon('card')}<span class="bn">${esc(s.name.split(/\s+/)[0])}</span><span class="ba">${U.money(s.left)}</span></span>`);
  const start = OV.weekStart(from), end = U.addDays(OV.weekStart(to), 6), cells = [];
  for (let d = start; d <= end; d = U.addDays(d, 1)) {
    const out = d < from || d > to, today = d === ctx.today, n = +d.slice(8, 10);
    const num = today ? `<span class="tn">${n}</span><span class="tl">Today</span>` : out && n === 1 ? `${U.dateLabel(d)}` : String(n);
    cells.push(`<div class="dc${out ? ' out' : ''}${today ? ' today' : ''}"${today ? ' aria-current="date"' : ''}><span class="dn">${num}</span>${out ? '' : (chips[d] || []).join('')}</div>`);
  }
  const key = (cls, label, inner) => `<span class="sub cal-k"><span class="bc ${cls}">${inner || ''}</span>${label}</span>`;
  return `<section class="card bl-cal" aria-label="${esc(name(month))} calendar">
    <div class="ch"><button type="button" class="btn sm ic out" data-month="${prev}" aria-label="${esc(name(prev))}"${month <= first ? ' disabled' : ''}><span class="flip">${U.icon('chev')}</span></button>
      <h2 class="cal-t">${esc(name(month))}</h2>
      <button type="button" class="btn sm ic out" data-month="${next}" aria-label="${esc(name(next))}"${month >= last ? ' disabled' : ''}>${U.icon('chev')}</button>
      <span class="grow"></span><span class="cal-keys">${key('paid', 'paid', U.icon('check'))}${key('', 'due')}${key('st', 'card statement')}<span class="sub cal-k"><span class="cal-dot"></span>today</span></span></div>
    <div class="cal" role="group" aria-label="Bills in ${esc(name(month))}">${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(w => `<div class="wd" aria-hidden="true">${w}</div>`).join('')}${cells.join('')}</div>
  </section>`;
}

function proposals(ctx) {
  const W = ctx.writes() || {};
  return (W.pending || []).filter(p => PRICE_TOOLS.includes(p.tool)).map(p => `<a class="pc" href="#activity">
    <span class="circ" style="--h:var(--acc-ink)">${U.icon('agent')}</span>
    <span class="grow"><span class="name">${esc(p.title)}</span><span class="sub">${esc((p.detail || [])[0] || '')}</span></span>
    <span class="pc-go">${esc(p.app || p.by || 'An agent')} proposed this · review in Activity${U.icon('chev')}</span></a>`).join('');
}

function billsCard(ctx, M) {
  if (!M.bills.length && !M.suggest.length) return U.card({ title: 'Bills' }, U.empty('No bills yet', M.can ? 'Add one, and Pepper sets its money aside on the day it’s due.' : 'They show here after the next refresh.'));
  const total = M.bills.reduce((s, b) => s + b.monthly, 0), odd = M.bills.filter(b => window.BillsCard.freqOf(b.frequency)[0] !== 'monthly' && b.monthly > 0);
  const group = (k, title, withTotal) => {
    const list = M.bills.filter(b => b.group === k).sort((a, b) => ((a.next || a.date || '') < (b.next || b.date || '') ? -1 : 1));
    if (!list.length) return '';
    const sum = k === 'due' ? list.reduce((s, b) => s + b.leftThisMonth, 0) : list.reduce((s, b) => s + b.amount, 0);
    return `<div class="bl-gh"><h3>${title}</h3>${withTotal ? `<span class="sub num">${U.money(sum, 2)}</span>` : ''}</div>${list.map((b, i) => billRow(ctx, M, b, i === 0)).join('')}`;
  };
  const foot = odd.length === 1 ? `The monthly total counts ${odd[0].name} as ${U.money(odd[0].monthly, 2)} a month.` : odd.length ? `The monthly total counts ${odd.length} bills that aren’t monthly at their share a month.` : '';
  const offered = M.suggest.length ? `<div class="bl-gh"><h3>Looks like a bill</h3></div>${M.suggest.map((x, i) => `<div class="br sg${i ? '' : ' first'}" data-offer="${esc(x.id)}">${U.circ(x.key)}
      <span class="br-n"><span class="name">${esc(x.name)}</span><span class="sub">${U.money(x.amount, 2)} · ${x.seen === 1 ? `first charged ${U.dateLabel(x.last)}` : `charged ${x.seen} times, last ${U.dateLabel(x.last)}`}</span></span>
      <span class="sg-acts"><button type="button" class="btn sm" data-take>Add</button><button type="button" class="btn sm txt" data-skip>Not a bill</button></span></div>`).join('')}` : '';
  return `<section class="card bl-list" aria-label="Bills">
    <div class="ch"><h2>Bills</h2><span class="meta">${M.bills.length} bill${M.bills.length === 1 ? '' : 's'}</span><span class="bl-tot"><span class="amt">${U.money(total, 2)}</span><span class="sub">a month</span></span></div>
    ${V.note ? `<p class="sub bl-note bad" role="status">${esc(V.note)}</p>` : ''}${proposals(ctx)}
    ${M.bills.length ? '' : '<p class="sub card-lead">None of your own yet. Add the ones that are bills, and Pepper sets their money aside.</p>'}<div class="br hd"${M.bills.length ? '' : ' hidden'}><span></span><span class="lbl">Bill</span><span class="lbl">Category</span><span class="lbl">Repeats</span><span class="lbl">Next</span><span class="lbl r">Amount</span><span class="lbl r">This month</span></div>
    ${group('due', 'Still due', true)}${group('paid', 'Paid', true)}${group('later', 'Later', false)}${offered}
    ${foot ? `<p class="sub bl-foot">${esc(foot)}</p>` : ''}
  </section>`;
}

function statementsCard(ctx) {
  const li = ctx.S.lastImport || {}, C = OV.cardsView({ balances: ctx.S.balances, accounts: (ctx.S.accounts || {}).accounts, limits: li.limits, pending: (li.coverage || {}).pending });
  if (!C.cards.length) return '';
  const due = OV.statementsDue(li.statements, ctx.today), all = li.statements || [];
  const rows = C.cards.map((c, i) => {
    const st = due.find(x => x.account === c.id || x.name === c.name);
    const last = st ? null : all.filter(x => (x.account === c.id || x.name === c.name) && !x.missing && x.closedOn < ctx.today).sort((a, b) => (a.closedOn < b.closedOn ? 1 : -1))[0];
    const used = c.limit && c.owed != null ? `<span class="sub">${Math.round((c.util || 0) * 100)}% of ${U.money(c.limit, 0)} used</span>` : '';
    const sub = st ? `Statement closed ${U.dateLabel(st.closedOn)}${st.partial ? ` · ${U.money(st.paid, 2)} of ${U.money(st.balance, 2)} paid` : ''}`
      : last ? `${U.dateLabel(last.closedOn)} statement paid` : 'No statement yet';
    const badge = st ? (st.overdue ? U.badge('Overdue', 'bad') : U.badge(st.daysLeft === 0 ? 'Due today' : st.daysLeft === 1 ? 'Due tomorrow' : `Due in ${st.daysLeft} days`, 'warn')) : U.badge('Not closed yet');
    const amt = st ? U.money(st.left, 2) : c.credit ? `${U.money(c.credit, 2)}<span class="sub so-far"> credit</span>` : c.owed != null ? `${U.money(c.owed, 2)}<span class="sub so-far"> so far</span>` : '—';
    return `<div class="sr${i ? '' : ' first'}"><span class="circ ini">${esc(c.name.charAt(0))}</span>
      <span class="sr-n"><span class="name">${esc(c.name)}</span><span class="sub">${esc(sub)}${c.pending && !st ? ` · ${U.signed(c.pending, 2)} pending` : ''}</span></span>
      <span class="cell sr-d">${st ? `Due ${nextLabel(ctx, st.dueOn)}` : 'Next statement'}</span>
      <span class="sr-a"><span class="amt">${amt}</span>${used}</span><span class="end">${badge}</span></div>`;
  }).join('');
  return `<section class="card bl-st" aria-label="Card statements">
    <div class="ch"><h2>Card statements</h2><span class="sub st-say">Pepper marks a statement paid when it sees the payment.</span></div>${rows}
    <p class="sub bl-foot"><span class="dot${C.covers ? '' : ' bad'}"></span>Checking and savings (${U.money(C.liquid, 0)}) ${C.covers ? 'cover' : 'don’t cover'} the ${U.money(C.owed, 0)} owed.</p>
  </section>`;
}

function editor(ctx, M, b) {
  const fresh = !b, x = b || { frequency: 'monthly', amount: '', date: '', name: '', key: '' }, lines = ctx.categories;
  const opt = (v, l, on) => `<option value="${esc(v)}"${on ? ' selected' : ''}>${esc(l)}</option>`;
  const date = b ? b.next || b.date || '' : '';
  return `<div class="be">
    ${V.note ? `<p class="sub bad" role="status">${esc(V.note)}</p>` : ''}
    <label class="lbl" for="be-name">Name</label><input class="field" id="be-name" type="text" maxlength="60" autocomplete="off" value="${esc(x.name)}">
    <label class="lbl" for="be-amount">Price</label><input class="field" id="be-amount" type="number" min="0.01" step="0.01" inputmode="decimal" value="${x.amount ? x.amount : ''}" data-was="${x.amount || 0}">
    <label class="lbl" for="be-line">Category</label><span class="drop"><select id="be-line">${x.key && lines.some(l => l[0] === x.key) ? '' : opt('', 'Choose a category', true)}${lines.map(([k, l]) => opt(k, l, k === x.key)).join('')}</select><span class="dv">${U.icon('chev')}</span></span>
    <label class="lbl" for="be-freq">How often</label><span class="drop"><select id="be-freq">${window.BillsCard.FREQ.map(f => opt(f[0], f[1], f[0] === window.BillsCard.freqOf(x.frequency)[0])).join('')}</select><span class="dv">${U.icon('chev')}</span></span>
    <label class="lbl" for="be-date">Next due</label><input class="field" id="be-date" type="date" value="${esc(date)}" data-was="${esc(b ? b.date || '' : '')}">
    <button type="button" class="btn pri be-save" data-save>${fresh ? 'Add bill' : 'Save'}</button>
    ${fresh ? '' : `<button type="button" class="btn dng be-rm" data-remove>${V.removing === b.id ? `Remove ${esc(b.name)}?` : 'Remove'}</button>`}
  </div>`;
}

async function apply(ctx, fn, touched, then) {
  try {
    const doc = await window.BillsCard.change(fn);
    V.list = doc;
    for (const id of touched || []) V.touched[id] = true;
    V.note = null; V.removing = null;
    clearTimeout(apply.t); apply.t = setTimeout(() => ctx.refresh(), 4000);
    then();
  } catch (e) { V.note = e.message; ctx.rerender(); }
}

function openEditor(ctx, M, id) {
  const b = id === 'new' ? null : M.bills.find(x => x.id === id);
  if (id !== 'new' && !b) return;
  const body = ctx.panel.show(b ? b.name : 'New bill', '', editor(ctx, M, b));
  ctx.panel.set(true);
  document.getElementById('hub-insp-toggle').hidden = true;
  const today = ctx.today, labels = k => ctx.labels[k] || null, close = () => { V.y = V.y == null ? U.scrollTop() : V.y; ctx.go('#bills'); };
  const val = s => body.querySelector(s).value;
  body.querySelector('[data-save]').addEventListener('click', e => {
    const f = window.BillsCard.clean({ name: val('#be-name'), amount: val('#be-amount'), key: val('#be-line'), frequency: val('#be-freq'), date: val('#be-date') });
    if (typeof f === 'string') { V.note = f; const kept = ['#be-name', '#be-amount', '#be-line', '#be-freq', '#be-date'].map(s => [s, val(s)]); openEditor(ctx, M, id); kept.forEach(([s, v]) => { ctx.panel.body.querySelector(s).value = v; }); return; }
    e.currentTarget.disabled = true;
    const was = { amount: +body.querySelector('#be-amount').dataset.was || 0, date: body.querySelector('#be-date').value === body.querySelector('#be-date').defaultValue ? f.date : body.querySelector('#be-date').dataset.was };
    if (!b) { const nid = window.BillsCard.newId(); return apply(ctx, doc => window.BillsCard.edit.add(doc, nid, f, labels, today), [nid], close); }
    apply(ctx, doc => window.BillsCard.edit.update(doc, b.id, f, was, labels, today), [b.id], close);
  });
  const rm = body.querySelector('[data-remove]');
  if (rm) rm.addEventListener('click', () => {
    if (V.removing !== b.id) { V.removing = b.id; rm.textContent = `Remove ${b.name}?`; return; }
    rm.disabled = true;
    apply(ctx, doc => window.BillsCard.edit.remove(doc, b.id), [], close);
  });
}

let bound = false;
function bindClose() {
  if (bound) return;
  bound = true;
  const open = () => /^#bills\/./.test(location.hash) && !document.getElementById('hub-insp').hidden;
  const back = e => { e.preventDefault(); e.stopPropagation(); V.y = U.scrollTop(); V.note = null; V.removing = null; location.hash = '#bills'; };
  document.addEventListener('click', e => { if (open() && e.target.closest('#hub-insp-close, #hub-insp-scrim')) back(e); }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && open()) back(e); }, true);
}

function render(el, ctx) {
  bindClose();
  if (!ctx.writes() && !V.asked && ctx.readWaiting) { V.asked = true; ctx.readWaiting().then(() => { if (/^#bills/.test(location.hash)) ctx.rerender(); }); }
  if (V.at !== ctx.at || Date.now() - V.readAt > 5000) {
    const at = V.at = ctx.at;
    V.readAt = Date.now();
    window.BillsCard.read('budgets/bill-list').then(doc => { if (V.at !== at) return; const was = JSON.stringify(V.list); V.list = doc; if (JSON.stringify(doc) !== was && /^#bills/.test(location.hash)) ctx.rerender(); }).catch(() => {});
  }
  const M = model(ctx);
  ctx.actions.innerHTML = M.can ? `<a class="btn out" href="#bills/new">${U.icon('plus')}Add a bill</a>` : '';
  el.innerHTML = `${calendar(ctx, M)}${billsCard(ctx, M)}${statementsCard(ctx)}`;
  const go = id => { V.y = U.scrollTop(); ctx.go(hrefOf(id)); };
  el.querySelectorAll('[data-month]').forEach(b => b.addEventListener('click', () => { V.month = b.dataset.month; ctx.rerender(); }));
  el.querySelectorAll('[data-bill]').forEach(b => b.addEventListener('click', () => { V.note = null; V.removing = null; go(b.dataset.bill); }));
  const offer = btn => M.suggest.find(x => x.id === btn.closest('[data-offer]').dataset.offer);
  const labels = k => ctx.labels[k] || null;
  el.querySelectorAll('[data-take]').forEach(b => b.addEventListener('click', () => { const x = offer(b), nid = window.BillsCard.newId(); b.disabled = true; apply(ctx, doc => window.BillsCard.edit.take(doc, nid, x, labels, ctx.today), [nid], () => ctx.rerender()); }));
  el.querySelectorAll('[data-skip]').forEach(b => b.addEventListener('click', () => { const x = offer(b); b.disabled = true; apply(ctx, doc => window.BillsCard.edit.skip(doc, x), [], () => ctx.rerender()); }));
  if (V.y != null) { U.scrollTo(V.y); V.y = null; }
  if (ctx.arg && M.can) openEditor(ctx, M, ctx.arg);
}

function find(ctx, Q) {
  const hits = model(ctx).bills.filter(b => SR.named(Q, `${b.name} ${b.key ? labelOf(ctx, b.key) : ''} bills`, b.amount));
  const row = b => ({ group: 'Bills', rank: 0, text: b.name, icon: { key: b.key }, amt: U.money(b.amount, 2), run: () => ctx.go(hrefOf(b.id)),
    sub: [window.BillsCard.freqOf(b.frequency)[3], b.late ? 'overdue' : b.group === 'paid' ? `paid ${U.dateLabel(b.date)}` : b.next ? `next ${nextLabel(ctx, b.next)}` : ''].filter(Boolean).join(' · ') });
  const all = hits.length > 1 ? [{ group: 'Bills', rank: 0, text: `${hits.length} bills`, sub: 'a month', amt: U.money(hits.reduce((s, b) => s + b.monthly, 0), 2), icon: { key: 'subscriptions', glyph: 'calendar' }, run: () => ctx.go('#bills') }] : [];
  return all.concat(hits.slice(0, 6).map(row));
}

window.Pages.bills = { title: 'Bills', render, find };
})();
