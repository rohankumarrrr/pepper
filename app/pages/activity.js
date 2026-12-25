(function () {
'use strict';
const U = window.UI, { esc } = U;

const VIEWS = [['', 'All'], ['waiting', 'Waiting'], ['changes', 'Changes']];
const WHERE = [[/bill/, 'bills', 'Bills'], [/expense|happens|pay_with/, 'plans', 'Plans'], [/simulation|note|assumptions/, 'simulations', 'Simulations'], [/points|credit/, 'accounts', 'Accounts'],
  [/tax/, 'taxes', 'Taxes'], [/recategorize/, 'transactions', 'Transactions'], [/event|received|budget/, 'budget', 'Budget'], [/reminder/, 'home', 'Home']];
const CLOCK = '<svg class="i16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.5"/><path d="M8 5v3l2 1.5"/></svg>';
const UNDO = '<svg class="i16" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 10 2.5 6.5 6 3"/><path d="M2.5 6.5H10a3.5 3.5 0 0 1 0 7H8"/></svg>';

const where = tool => { const w = WHERE.find(([re]) => re.test(tool || '')); return w ? { href: `#${w[1]}`, label: w[2] } : null; };
const seeIt = (tool, cls) => { const w = where(tool); return w ? `<a class="act-go${cls ? ' ' + cls : ''}" href="${w.href}">See it in ${w.label}${U.icon('chev')}</a>` : ''; };
const who = app => `<span class="circ act-who" style="--h:var(--acc-ink)">${U.icon(/claude/i.test(app || '') ? 'spark' : 'agent')}</span>`;
const ago = iso => {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  return s < 90 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`;
};
const pad = n => String(n).padStart(2, '0');
const dayOf = iso => { const d = new Date(iso); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const pepperLogo = () => {
  const svg = document.querySelector('.side .brand .logo svg'), paths = svg && svg.innerHTML ? svg.innerHTML.replace(/<defs>[\s\S]*?<\/defs>/, '') : '';
  return paths ? `<span class="logo act-logo"><svg viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">${paths}</svg></span>` : `<span class="circ act-who" style="--h:var(--orchid)">${U.icon('agent')}</span>`;
};

function billDiff(p, ctx) {
  const a = p.args || {}, B = window.Budget, bills = (ctx.S.bills || []).filter(x => !(x.until && x.until < ctx.today));
  if (!B || !/^(set_bill_price|edit_bill)$/.test(p.tool || '') || !(+a.amount > 0)) return null;
  const want = String(a.bill || '').toLowerCase(), b = bills.find(x => x.id === a.bill) || bills.find(x => String(x.name || '').toLowerCase() === want);
  if (!b) return null;
  const next = B.billDates(b, U.addDays(ctx.today, 1), U.addDays(ctx.today, 800))[0];
  const total = bills.reduce((s, x) => s + B.billMonthly(x), 0), after = total - B.billMonthly(b) + B.billMonthly(Object.assign({}, b, { amount: +a.amount }));
  const arrow = `<span class="act-arrow">${U.icon('arrow')}</span>`, change = (was, now) => `<span class="amt act-was">${was}</span>${arrow}<span class="amt act-now">${now}</span>`;
  const label = (ctx.labels || {})[b.key] || b.category || '';
  return {
    why: a.why || '',
    rows: [
      U.row({ lead: U.circ(b.key), name: esc(b.name), sub: esc([label, b.frequency].filter(Boolean).join(' · ')), tail: change(U.money(+b.amount, 2), U.money(+a.amount, 2)) }),
      next ? U.row({ name: '<span class="act-plain">Applies from</span>', sub: 'charges already filed stay as they are', amt: `the next bill, ${U.dateLabel(next)}` }) : '',
      U.row({ name: '<span class="act-plain">Bills each month</span>', sub: 'across the whole list', tail: change(U.money(total, 2), U.money(after, 2)) }),
    ].join(''),
  };
}

function proposal(p, ctx, first) {
  const D = billDiff(p, ctx), detail = (p.detail || []).filter(Boolean);
  const why = D ? D.why || detail.filter(t => !/^Was\b/.test(t))[0] || '' : detail.length === 1 ? detail[0] : '';
  const rows = D ? D.rows : detail.length > 1 ? detail.map(t => U.row({ cls: 'act-text', name: `<span class="act-plain">${esc(t)}</span>` })).join('') : '';
  const acts = p.status === 'applying' ? '<span class="sub">Applying…</span>'
    : `<button type="button" class="btn${first ? ' pri' : ''}" data-ag="proposals/${esc(p.id)}/apply">Apply</button><button type="button" class="btn out" data-ag="proposals/${esc(p.id)}/discard">Discard</button>`;
  return `<section class="card${first ? ' lit' : ''} act-prop" aria-label="Proposal from ${esc(p.app || 'an agent')}">
    <div class="act-head">${who(p.app)}<div class="grow"><div class="name">${esc(p.app || 'An agent')}</div><div class="sub">proposed this ${esc(ago(p.at))}</div></div>${U.badge('Proposal', 'v')}</div>
    <h3 class="figm act-title">${esc(p.title)}</h3>
    ${why ? `<p class="act-why">${esc(why)}</p>` : ''}
    ${rows ? `<div class="act-diff">${rows}</div>` : ''}
    <div class="act-acts">${acts}<span class="grow"></span>${seeIt(p.tool)}</div>
  </section>`;
}

function changeRow(x, ctx) {
  if (x.failed) return U.row({ lead: who(x.app), name: esc(x.title), sub: `${esc(x.app || 'An agent')} · ${esc(x.result || 'it no longer fits')}`, tail: U.badge('couldn’t apply', 'bad') });
  const sub = [x.app || 'An agent', U.timeLabel(x.at)].concat(x.proposal ? ['you applied it'] : []).map(esc).join(' · ');
  return U.row({ lead: who(x.app), cls: x.undone_at ? 'act-undone' : '', name: esc(x.title), sub,
    tail: `${seeIt(x.tool, 'act-wide')}${x.undone_at ? U.badge('undone') : `<button type="button" class="btn sm out" data-ag="changes/${esc(x.id)}/undo" aria-label="Undo: ${esc(x.title)}">Undo</button>`}` });
}

function changes(W, ctx) {
  const list = (W.changes || []).map(c => Object.assign({ when: c.at }, c))
    .concat((W.decided || []).filter(p => p.status === 'failed').map(p => Object.assign({ failed: true, when: p.decided_at || p.at }, p)))
    .sort((a, b) => (a.when < b.when ? 1 : a.when > b.when ? -1 : 0));
  if (!list.length) return U.empty('Nothing changed this week', 'What agents change shows here, with Undo.');
  const yesterday = U.addDays(ctx.today, -1), out = [];
  let shown = null;
  for (const x of list) {
    const d = dayOf(x.when);
    if (d !== shown) { out.push(`<div class="act-day">${d === ctx.today ? 'Today' : d === yesterday ? 'Yesterday' : U.dateLabel(d)}</div>`); shown = d; }
    out.push(changeRow(x, ctx));
  }
  return `<section class="card act-log" aria-label="What agents changed">${out.join('')}<p class="sub act-end">Nothing else this past week</p></section>`;
}

function aside(W, ctx) {
  const how = [['check', 'Pepper files what it’s sure of', 'and asks about the rest in To file'], [UNDO, 'Direct changes apply at once', 'each one can be undone here'], [CLOCK, 'Proposals wait for you', 'nothing changes until you Apply']]
    .map(([g, name, sub]) => `<div class="row act-howrow"><span class="act-how">${g.startsWith('<') ? g : U.icon(g)}</span><div class="grow"><div class="name">${name}</div><div class="sub">${sub}</div></div></div>`).join('');
  const R = ctx.docs['imports/review'] || {}, done = (ctx.docs['budgets/txn-overrides'] || {}).overrides || {}, toFile = (R.ask || []).filter(r => !done[r.id]).length;
  const all = W ? (W.pending || []).concat(W.decided || [], W.changes || []) : [], apps = {};
  for (const x of all) { const k = x.app || 'An agent', a = apps[k] = apps[k] || {}; if (x.status || x.proposal) a.proposals = true; else a.direct = true; }
  const agents = [U.row({ lead: pepperLogo(), name: 'Pepper', sub: 'Files transactions on its own', tail: U.badge('direct') })]
    .concat(Object.entries(apps).map(([app, a]) => U.row({ lead: who(app), name: esc(app), sub: 'Pepper’s connector', tail: (a.direct ? U.badge('direct') : '') + (a.proposals ? U.badge('proposals', 'v') : '') })));
  return `<div class="col">
    ${U.card({ title: 'How changes reach you', cls: 'act-hows' }, how)}
    ${toFile ? `<a class="card act-file" href="#transactions" aria-label="${toFile} to file"><span class="circ" style="--h:var(--acc-ink)">${U.icon('tag')}</span><div class="grow"><div class="name">To file</div><div class="sub">Pepper wasn’t sure of these</div></div>${U.count(toFile, true)}<span class="chev">${U.icon('chev')}</span></a>` : ''}
    ${U.card({ title: 'Agents' }, agents.join(''))}
  </div>`;
}

function switcher(view, W) {
  const n = { waiting: W ? (W.pending || []).length : 0, changes: W ? (W.changes || []).length : 0 };
  return `<nav class="seg glass act-seg" aria-label="Show">${VIEWS.map(([k, label]) => `<a href="#activity${k ? '/' + k : ''}"${k === view ? ' aria-current="page"' : ''}>${label}${n[k] ? `<span class="n">${n[k]}</span>` : ''}</a>`).join('')}</nav>`;
}

async function press(path, ctx) {
  document.querySelectorAll('#view [data-ag]').forEach(b => { b.disabled = true; });
  try {
    const r = await ctx.call('/api/writes/' + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    const o = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(o.message || `That didn’t work (${r.status}).`);
    ctx.setStatus('saved', { apply: 'Applied', discard: 'Discarded', undo: 'Undone' }[path.split('/').pop()]);
  } catch (e) { ctx.setStatus('error', e.message); }
  await ctx.readWaiting();
}

function render(el, ctx) {
  const W = ctx.writes(), view = ['waiting', 'changes'].includes(ctx.arg) ? ctx.arg : '';
  const sub = document.getElementById('page-sub');
  if (sub) sub.innerHTML = switcher(view, W);
  const waiting = () => { const pend = W.pending || []; return `<div class="act-sech"><h2>Waiting on you</h2>${U.count(pend.length)}</div>
    ${pend.length ? pend.map((p, i) => proposal(p, ctx, i === 0)).join('') : U.empty('Nothing waiting', 'Proposals from agents wait here for a yes.')}`; };
  const changed = () => `<div class="act-sech"><h2>What agents changed</h2><span class="sub">undo any of it, newest first</span></div>${changes(W, ctx)}`;
  const main = W === undefined ? U.empty('Loading', 'Reading what your agents did.')
    : W === null ? `${U.empty('Couldn’t load what your agents did', 'Pepper didn’t answer.')}<p class="act-retry"><button type="button" class="btn sm" data-ag-retry>Try again</button></p>`
    : view === 'waiting' ? waiting() : view === 'changes' ? changed() : waiting() + changed();
  el.innerHTML = `<div class="grid g2"><div class="col">${main}</div>${aside(W, ctx)}</div>`;
  el.querySelectorAll('[data-ag]').forEach(b => b.addEventListener('click', () => press(b.dataset.ag, ctx)));
  el.querySelectorAll('[data-ag-retry]').forEach(b => b.addEventListener('click', () => ctx.readWaiting()));
}

window.Pages.activity = { title: 'Activity', render };
})();
