(function () {
'use strict';
const U = window.UI, SR = window.Search, K = window.Kit, { esc } = U;
const FP = () => window.FlowPage;
const TABS = [['overview', 'Overview'], ['days', 'Day by day'], ['assumptions', 'Assumptions'], ['notes', 'Decision notes']];
const INK = ['var(--acc-ink)', 'var(--info)', 'var(--c-selfcare)', 'var(--c-gym)', 'var(--c-restaurants)', 'var(--c-groceries)'];
const HUE = { 'var(--c-plan)': 'var(--acc-ink)', 'var(--amber)': 'var(--warn)', 'var(--c-fidelity)': 'var(--c-commute)' };
const GLYPH = {
  briefcase: '<rect x="2.5" y="5" width="11" height="8" rx="1.5"/><path d="M6 5V3.5h4V5M2.5 8.5h11"/>',
  user: '<circle cx="8" cy="5.5" r="2.5"/><path d="M3 13.5c.6-2.6 2.6-4 5-4s4.4 1.4 5 4"/>',
  file: '<path d="M4 2.5h5.5L12 5v8.5H4z"/><path d="M9.5 2.5V5H12M6 8.5h4M6 11h2.5"/>',
  inbox: '<path d="M2.5 9.5 4 3.5h8l1.5 6v3a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1Z"/><path d="M2.5 9.5h3l1 1.5h3l1-1.5h3"/>',
  receipt: '<path d="M4 2.5h8v11l-2-1-2 1-2-1-2 1Z"/><path d="M6 6h4M6 8.5h4"/>',
  shield: '<path d="M8 2.5 13 4v4c0 3-2.2 4.8-5 5.5C5.2 12.8 3 11 3 8V4Z"/>',
  flag: '<path d="M3.5 14V2.5M3.5 3h8l-1.5 3 1.5 3h-8"/>',
  archive: '<rect x="2.5" y="3" width="11" height="3"/><path d="M3.5 6v7h9V6M6.5 8.5h3"/>',
  sliders: '<path d="M2.5 5h6M11.5 5h2M2.5 11h2M7.5 11h6"/><circle cx="10" cy="5" r="1.5"/><circle cx="6" cy="11" r="1.5"/>',
  ban: '<circle cx="8" cy="8" r="5.5"/><path d="M4.2 11.8 11.8 4.2"/>',
  trend: '<path d="M2.5 12 6 8l3 2 4.5-5.5"/><path d="M10.5 4.5h3v3"/>',
};
const ic = (name, size) => (GLYPH[name] ? `<svg class="i${size || 16}" viewBox="0 0 16 16" aria-hidden="true">${GLYPH[name]}</svg>` : U.icon(name, size));
const circ = (glyph, hue) => `<span class="circ" style="--h:${HUE[hue] || hue || 'var(--c-other)'}">${ic(glyph)}</span>`;
const dl = U.dateLabel, whole = v => U.money(v, 0);
const decidedOf = d => d.decided || (d.status === 'decided' ? d.base : null);
const cap = s => (s ? s[0].toUpperCase() + s.slice(1) : s);
let OWN = null;
const shut = () => setTimeout(() => { if (OWN && !OWN.drawer) { const p = document.getElementById('hub-insp'); if (p) p.hidden = true; OWN = null; } }, 0);
document.addEventListener('click', e => { if (OWN && e.target.closest && e.target.closest('#hub-insp-close, #hub-insp-scrim')) shut(); });
document.addEventListener('keydown', e => { if (OWN && e.key === 'Escape') shut(); });
function holdPanel(panel) {
  const t = document.getElementById('hub-insp-toggle');
  if (t) t.hidden = true;
  OWN = panel;
}

const inkOf = (M, k) => { const i = Math.max(0, (M.options || []).findIndex(o => o.key === k)); return { ink: INK[i % INK.length], dash: i % 2 === 1 }; };
const logoOf = o => `<span class="sim-logo"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#logo-${esc(o.logo)}" width="24" height="24"/></svg></span>`;
const logosOf = M => { const L = (M.options || []).filter(o => o.logo).slice(0, 3); return L.length ? `<span class="sim-logos" aria-hidden="true">${L.map(logoOf).join('')}</span>` : ''; };
const swatch = (M, k) => { const s = inkOf(M, k); return `<span class="sk-line${s.dash ? ' dash' : ''}" style="--p:${s.ink}"></span>`; };
const leadOf = (r, M) => (r.path ? `<span class="circ sim-pathc">${swatch(M, r.path)}</span>` : r.bank ? circ('card', 'var(--c-debt)') : circ(r.icon, r.hue));
const amtOf = (r, signed) => (r.amount == null ? '' : `<div class="amt${signed && r.amount > 0 ? ' good' : ''}">${signed ? U.signed(r.amount, 0) : whole(r.amount)}${r.valueSub ? `<div class="sub">${esc(r.valueSub)}</div>` : ''}</div>`);
const plainText = html => String(html || '').replace(/<[^>]+>/g, '');
function foldRow(r, M, signed) {
  const lead = leadOf(r, M), sub = r.sub || '', long = plainText(sub).length > 70;
  const head = `${lead}<div class="grow"><div class="name">${r.title}</div>${sub ? `<div class="sub">${sub}</div>` : ''}</div>${amtOf(r, signed)}`;
  if (r.href && !long) return `<a class="row" href="${r.href}">${head}<span class="chev">${U.icon('chev')}</span></a>`;
  if (!long) return `<div class="row">${head}</div>`;
  return `<details class="row sims-fr"><summary>${head}<span class="chev sims-fold">${U.icon('chev')}</span></summary><p class="note">${sub}${r.href ? ` <a href="${r.href}">${esc(r.value || 'Open')}</a>` : ''}</p></details>`;
}

function madeOf(P) {
  if (P.unneeded) return 'Nothing needed';
  const parts = (P.bridge && P.bridge.parts) || [];
  return parts.map(p => (p.who === 'brokerage' ? `Brokerage ${whole(p.amount)}` : p.who === 'loan' ? `Amex loan ${whole(p.amount)}` : p.who === 'payOverTime' ? `${whole(p.amount)} on Pay Over Time` : `${whole(p.amount)} from family`)).join(' + ') || '—';
}
function movesOf(P) {
  if (P.unneeded) return 'Nothing moves';
  const parts = (P.bridge && P.bridge.parts) || [], back = p => (p.back ? dl(p.back) : 'later');
  if (parts.length === 1 && parts[0].who === 'family') return `In ${dl(parts[0].on)} → repaid ${back(parts[0])}`;
  return cap(parts.map(p => (p.who === 'brokerage' ? `sold ${dl(p.on)}` : `${p.who === 'loan' ? 'loan' : p.who === 'payOverTime' ? 'on the card' : 'family'} ${dl(p.on)} → ${back(p)}`)).join(' · ')) || '—';
}
const gainOf = P => (P.sale && P.sale.gain != null ? `${whole(P.sale.gain)} gain, ${P.sale.st >= 25 ? `${whole(P.sale.st)} of it short-term` : 'long-term'}` : '');

function listHTML(ctx, all, openId, flowOf) {
  const S = ctx.S;
  const item = d => {
    const M = S.models[d.id] || {}, on = d.id === openId, pick = decidedOf(d), opt = pick && (M.options || []).find(o => o.key === pick);
    let sub, tone;
    if (M.error || (M.flow && S.balances.length && !flowOf(d.id))) {
      sub = `${M.flow ? 'Cash flow' : d.kind || 'Job offer'} · can’t be worked out`;
      tone = d.archived ? 'mute' : 'bad';
    } else if (M.flow) {
      const m = flowOf(d.id), C = m && m.C;
      sub = `Cash flow · ${opt ? `${opt.name} chosen` : C ? `${FP().shown(C).length} paths` : 'needs balances'}`;
      tone = d.archived ? 'mute' : pick ? 'good' : C && C.none.sum.need ? 'bad' : 'v';
    } else {
      const n = (M.options || []).length;
      sub = `${d.kind || 'Job offer'} · ${opt ? `${opt.name} picked` : `${n} option${n === 1 ? '' : 's'}`}`;
      tone = d.archived ? 'mute' : pick ? 'good' : 'v';
    }
    return `<a class="simi" href="#sim/${esc(d.id)}"${on ? ' aria-current="page"' : ''}>${(!M.flow && logosOf(M)) || `<span class="circ sim-ic ${tone}">${ic(M.flow ? 'trend' : 'briefcase')}</span>`}<span class="grow"><span class="name">${esc(d.title)}</span><span class="sub">${esc(sub)}</span></span></a>${!M.flow && M.sims && !on ? mini(M) : ''}`;
  };
  const live = all.filter(d => !d.archived), arch = all.filter(d => d.archived);
  const groups = [['Needs a choice', live.filter(d => !decidedOf(d))], ['Decided', live.filter(d => decidedOf(d))]].filter(g => g[1].length);
  return groups.map(([t, ds], k) => `<p class="lbl glbl${k ? ' gap' : ''}">${t}</p>${ds.map(item).join('')}`).join('')
    + (arch.length ? `<details class="sims-arch"${arch.some(d => d.id === openId) ? ' open' : ''}><summary class="lbl glbl">Archived · ${arch.length}<span class="chev">${U.icon('chev')}</span></summary>${arch.map(item).join('')}</details>` : '')
    + `<p class="lbl glbl sep">Start from</p><a class="simi quiet" href="#simulations/new"${openId === 'new' ? ' aria-current="page"' : ''}><span class="circ sim-ic mute">${U.icon('plus')}</span><span class="grow"><span class="name">Compare job offers</span><span class="sub">Pay, stock, tax and costs</span></span></a>`;
}
function offerYear(M) { const a = (M.sims[M.options[0].key].annual || [])[0]; return a ? a.year : null; }
function mini(M) {
  const y = offerYear(M);
  if (!y) return '';
  const at = o => M.sims[o.key].annual.find(a => a.year === y) || {};
  const cells = (label, f) => `<span class="lbl">${label}</span>${M.options.map((o, i) => `<span class="amt${i ? ' dim' : ''}">${whole(f(o))}</span>`).join('')}`;
  return `<div class="sims-mini" style="--n:${M.options.length}">${cells(`End of ${y}`, o => at(o).endNW)}${cells(`${y} tax`, o => (at(o).tax || {}).total)}</div>`;
}

const offerHTML = (d, sub) => `<iframe class="sims-frame" data-sim="${esc(d.id)}" title="${esc(d.title)}" src="${window.Kit.site.dashboard(encodeURIComponent(d.id))}${window.Kit.site.repo ? '&' : '?'}embed=1${sub ? '#' + encodeURIComponent(sub) : ''}"></iframe>`;
const head = (d, tone, glyph, tools) => `<div class="sims-head"><span class="circ sim-ic ${tone}">${ic(glyph, 20)}</span><div class="grow"><h2 class="figm">${esc(d.title)}</h2><p class="sub">${esc(d.summary || d.kind || '')}</p></div>${tools || ''}</div>`;

function heroHTML(m) {
  const R = m.C.none, s = R.sum, need = s.need, cushion = R.settings.cushion;
  if (!s.low) return '';
  const stat = (label, value, sub, cls) => `<div class="stat"><p class="lbl">${label}</p><p class="${cls}">${value}</p><p class="sub">${sub}</p></div>`;
  if (!need) return `<section class="card lit sims-hero" aria-label="The lowest point">${stat(`Lowest through ${dl(R.days[R.days.length - 1].date)}`, whole(s.low.bank), `Never under your ${whole(cushion)} cushion`, 'figx')}<div class="vr"></div>${stat('Owed on cards now', whole(R.days[0].cards), 'paid as each bill comes due', 'figl')}</section>`;
  const st = need.cause && need.cause.statement;
  return `<section class="card lit${s.low.bank < 0 ? ' rose' : ''} sims-hero" aria-label="The shortfall">
    ${stat(`Without a bridge, ${dl(s.low.date)}`, whole(s.low.bank), 'Lowest point for checking and savings', `figx${s.low.bank < 0 ? ' bad' : ''}`)}
    <div class="vr"></div>${stat('To line up', whole(need.ask), `in checking by ${dl(need.by)}`, 'figl')}
    ${need.cause ? `<div class="vr"></div>${stat('Comes due first', whole(need.cause.amount), `${esc(st ? st.name : need.cause.label)} · ${dl(need.from)}`, 'figl')}` : ''}
  </section>`;
}

function decidedHTML(d, m) {
  const P = d.decided && m.C.paths[d.decided];
  if (!P) return '';
  const ok = !P.blocked && !(P.short > 0.5);
  return `<section class="card flush" aria-label="Your choice"><div class="row">${circ(ok ? 'check' : 'alert', ok ? 'var(--good)' : 'var(--warn)')}<div class="grow"><div class="name">You chose ${esc(P.name)}</div><div class="sub"${P.blocked ? ` title="${esc(P.blocked)}"` : ''}>${d.decidedOn ? `Decided ${dl(d.decidedOn)} · ` : ''}${P.blocked ? esc(P.blocked) : ok ? 'It covers the gap' : `${whole(P.short)} short now the numbers moved`}</div></div><button type="button" class="btn sm txt" data-sim-decide="">Reopen</button></div></section>`;
}

function sideHTML(d, m, M) {
  const C = m.C, keys = FP().shown(C), P = k => C.paths[k];
  if (!keys.length) return U.card({ title: 'Side by side' }, U.empty('Every path is archived', 'Restore one from Decision notes.'));
  const best = keys.find(k => !(P(k).short > 0.5)), chosen = d.decided;
  const tag = k => (chosen === k ? U.badge('Your choice', 'v') : k === best ? U.badge('Cheapest', 'good') : P(k).short > 0.5 ? U.badge(`${whole(P(k).short)} short`, 'bad') : '');
  const cls = (k, x) => `cv${k === (chosen || best) ? ' pick' : ''}${x ? ' ' + x : ''}`;
  const rows = [
    ['Cost', k => `<div class="figm${!P(k).unknown && P(k).cost < 0.5 ? ' good' : ''}">${P(k).unknown ? '—' : whole(P(k).cost)}</div><div class="sub num">${esc(FP().costParts(P(k)))}</div>`],
    ['Made of', k => `<div class="v1">${esc(madeOf(P(k)))}</div>${gainOf(P(k)) ? `<div class="sub num">${gainOf(P(k))}</div>` : ''}`],
    ['Lowest balance', k => { const low = P(k).after && P(k).after.low; return low ? `<div class="v1">${whole(low.bank)}</div><div class="sub">on ${dl(low.date)}</div>` : '<div class="v1">—</div>'; }],
    ['Money moves', k => `<div class="v1">${esc(movesOf(P(k)))}</div>`],
    ['Credit', k => { const c = P(k).credit; return c && c.level !== 'none' ? `<div class="v1">${esc(c.short)}</div>${c.detail ? `<div class="sub">${esc(c.detail)}</div>` : ''}` : '<div class="v1 dim">None</div>'; }],
    ['What it takes', k => `<div class="v1">${esc(P(k).needs.join(', ') || '—')}</div>`],
  ];
  const act = k => (chosen === k ? '' : `<div class="acts"><button type="button" class="btn ${!chosen && k === best ? 'pri' : 'out'}" data-sim-decide="${esc(k)}">Choose</button><button type="button" class="btn ic txt" data-sim-archive="${esc(k)}" aria-label="Archive ${esc(P(k).name)}" title="Archive">${ic('archive')}</button></div>`);
  return `<section class="card" aria-label="Side by side"><div class="ch"><h2>Side by side</h2><span class="meta">cheapest first</span></div>
    <div class="sbs" style="--n:${keys.length}"><div class="hd"></div>${keys.map(k => `<div class="hd ${cls(k)}"><span class="name">${swatch(M, k)}${esc(P(k).name)}</span>${tag(k)}</div>`).join('')}
      ${rows.map(([label, f]) => `<div class="k">${label}</div>${keys.map(k => `<div class="${cls(k)}" data-k="${label}">${f(k)}</div>`).join('')}`).join('')}
      <div class="ft"></div>${keys.map(k => `<div class="${cls(k, 'ft')}">${act(k)}</div>`).join('')}
    </div></section>`;
}

function leftOutHTML(d, m) {
  const C = m.C, T = C.none.tax, rows = [];
  for (const k of FP().hiddenOnes(C)) rows.push(`<div class="row">${circ('ban', 'var(--ink-2)')}<div class="grow"><div class="name">${esc(C.paths[k].name)}</div><div class="sub" title="${esc(C.paths[k].blocked)}">${esc(C.paths[k].blocked)}</div></div></div>`);
  for (const k of FP().archivedOnes(C)) rows.push(U.row({ href: `#sim/${esc(d.id)}/notes`, lead: circ('archive', 'var(--ink-2)'), name: esc(C.paths[k].name), sub: `Archived ${dl(C.paths[k].archived)}` }));
  if (T.refund && !T.counted) rows.push(U.row({ href: '#taxes', lead: circ('file', 'var(--info)'), name: 'Your tax refund', sub: T.fileOn ? `Filing ${dl(T.fileOn)} · not counted yet` : 'Counted once a filing day is set', amt: U.signed(+T.refund.amount, 0), tone: 'good' }));
  return rows.length ? U.card({ title: 'Left out', meta: 'so the paths stay honest' }, rows.join('')) : '';
}

function daysHTML(m, M, sel) {
  const X = FP().pathRows(m, sel), keys = FP().shown(m.C);
  const pick = keys.length > 1 ? `<span class="drop sims-pick"><label class="vh" for="sims-path">Path</label><select id="sims-path" data-sim-path>${keys.map(k => `<option value="${esc(k)}"${k === sel ? ' selected' : ''}>${esc(m.C.paths[k].name)}</option>`).join('')}</select><span class="dv">${U.icon('chev')}</span></span>` : '';
  const pathCard = X ? `<section class="card" aria-label="${esc(X.P.name)}"><div class="ch">${swatch(M, sel)}<h2>${esc(X.P.name)}</h2>${X.low ? `<span class="meta">lowest ${whole(X.low.bank)} · ${dl(X.low.date)}</span>` : ''}${pick ? `<span class="grow"></span>${pick}` : ''}</div>
    ${X.rows.length ? X.rows.map(r => foldRow(r, M)).join('') : `<p class="note">${X.note}</p>`}</section>` : '';
  const moves = FP().moveRows(m, sel);
  const moveRow = r => `<div class="row${r.cause ? ' sims-cause' : ''}">${leadOf(r, M)}<div class="grow"><div class="name">${r.title}</div><div class="sub">${r.sub}</div></div><div class="amt${r.amount > 0 ? ' good' : ''}">${U.signed(r.amount, 0)}<div class="sub${r.left < 0 ? ' bad' : ''}">leaves ${whole(r.left)}</div></div></div>`;
  return `${pathCard}${U.card({ title: 'What moves it', meta: 'over $100' }, moves.length ? moves.map(moveRow).join('') : U.empty('Nothing over $100 before then'))}`;
}

function assumptionsHTML(m, M) {
  const open = FP().openRows(m), tax = FP().taxRows(m), src = FP().sources(m);
  const facts = src.groups.map(g => `<details class="sims-fact"><summary><span class="name">${g.title}</span><span class="chev sims-fold">${U.icon('chev')}</span></summary><ul>${g.items.map(p => `<li>${p}</li>`).join('')}</ul>${g.note ? `<p class="note">${g.note}</p>` : ''}${g.links ? `<p class="note">${g.links.map(s => `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.label)}</a>`).join(' · ')}</p>` : ''}</details>`).join('');
  return (open.length ? U.card({ title: 'Still to firm up', count: U.count(open.length, true) }, open.map(r => foldRow(r, M)).join('')) : '')
    + (tax ? U.card({ title: 'Taxes' }, tax.rows.map(r => foldRow(r, M, true)).join('') + (tax.notes.length ? `<ul class="sims-notes">${tax.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : '')) : '')
    + U.card({ title: 'Where these numbers come from', meta: `facts checked ${dl(src.checked)}` }, facts);
}

function notesHTML(d, m, M) {
  const C = m.C, gone = FP().archivedOnes(C);
  const rows = gone.map(k => {
    const P = C.paths[k], now = P.blocked ? 'doesn’t fit now' : P.short > 0.5 ? `${whole(P.short)} short now` : P.unknown ? 'cost unknown' : `costs ${whole(P.cost)} today`;
    return `<div class="row">${leadOf({ path: k }, M)}<div class="grow"><div class="name">${esc(P.name)}</div><div class="sub">Archived ${dl(P.archived)} · ${now}</div></div><button type="button" class="btn sm out" data-sim-restore="${esc(k)}" aria-label="Restore ${esc(P.name)}">Restore</button></div>`;
  });
  return `${rows.length ? U.card({ title: 'Archived paths', meta: `${rows.length} set aside` }, rows.join('')) : ''}<div id="sims-journal" class="sims-journal"></div>`;
}

function flowHTML(ctx, d, F, tab, broken) {
  const M = ctx.S.models[d.id], m = F && F.model;
  const tools = m ? `<button type="button" class="btn out" data-sim-inputs aria-haspopup="dialog" aria-label="Model inputs">${ic('sliders')}<span class="lb">Model inputs</span></button>` : '';
  const need = m && m.C.none.sum.need;
  const tabs = `<nav class="tabs" aria-label="Simulation views">${TABS.map(([k, l]) => `<a href="#sim/${esc(d.id)}${k === 'overview' ? '' : '/' + k}"${k === tab ? ' aria-current="page"' : ''}>${l}</a>`).join('')}</nav>`;
  if (broken) return `${head(d, 'bad', 'trend')}${U.empty('This simulation can’t be worked out', `${esc(broken)} If something changed it, undo that on <a href="#activity">Activity</a>.`)}`;
  if (!m) return `${head(d, 'mute', 'trend')}${U.empty('This simulation needs today’s balances', 'Press the sync status in the sidebar to refresh.')}`;
  const sel = FP().selected();
  const body = tab === 'days' ? daysHTML(m, M, sel) : tab === 'assumptions' ? assumptionsHTML(m, M) : tab === 'notes' ? notesHTML(d, m, M)
    : `${decidedHTML(d, m)}${heroHTML(m)}${chartCard(m, M, d.id)}${sideHTML(d, m, M)}${leftOutHTML(d, m)}`;
  return `${head(d, decidedOf(d) ? 'good' : need ? 'bad' : 'v', 'trend', tools)}${tabs}${body}`;
}

const hideKey = id => `pepper-flow-hide:${id}`;
function hidden(id) { try { return new Set(JSON.parse(localStorage.getItem(hideKey(id))) || []); } catch (e) { return new Set(); } }
function chartCard(m, M, id) {
  const R = m.C.none, s = R.sum, L = FP().chartLines(m), D = R.days, end = D[Math.min(D.length - 1, L.to)];
  const groups = L.groups, keys = FP().shown(m.C), hide = hidden(id);
  const twin = k => { const G = groups.find(g => g.keys.includes(k)); return G && G.keys[0] !== k ? G.keys[0] : null; };
  const red = s.red ? `<span class="lg"><span class="sk-red"></span>In the red ${s.red.days} day${s.red.days === 1 ? '' : 's'} · ${U.span(s.red.from, s.red.to)}</span>`
    : s.short ? `<span class="lg"><span class="sk-red warn"></span>Under your cushion ${s.short.days} days · ${U.span(s.short.from, s.short.to)}</span>` : '';
  return `<section class="card" aria-label="The paths"><div class="ch"><h2>The paths</h2><span class="meta">checking and savings, today to ${U.dateLabel(end.date).split(' ')[0]} ${end.date.slice(0, 4)}</span></div>
    <div class="sims-chart" data-sims-chart></div>
    <div class="sims-lgd sub"><span class="lg"><span class="sk-line" style="--p:var(--ink-nav)"></span>No bridge</span>${red}
      ${keys.map(k => `<button type="button" class="lg" data-sim-line="${esc(k)}" aria-pressed="${!hide.has(k)}">${swatch(M, k)}${esc(m.C.paths[k].name)}${twin(k) ? ` · same line as ${esc(m.C.paths[twin(k)].name)}` : ''}</button>`).join('')}
    </div></section>`;
}

function drawChart(host, ctx, d, F) {
  if (!host || !F.model) return;
  const m = F.model, M = ctx.S.models[d.id], C = m.C, R = C.none, D = R.days, L = FP().chartLines(m), n = Math.max(2, Math.min(D.length, L.to + 1));
  const W = Math.max(320, Math.round(host.clientWidth || 800)), H = W < 560 ? 240 : 300, l = 48, r = 10, t = 24, b = 28;
  const hide = hidden(d.id), shownKeys = FP().shown(C).filter(k => !hide.has(k)), plan = (F.plan && F.plan.paths) || {};
  const groups = L.groups.map(G => ({ keys: G.keys.filter(k => !hide.has(k)), values: G.values.slice(0, n) })).filter(G => G.keys.length);
  const base = L.base.slice(0, n), ys = base.concat(...groups.map(G => G.values.filter(v => v != null)), [0]);
  const ticks = K.niceTicks(Math.min(...ys), Math.max(...ys), W < 560 ? 4 : 5), y0 = ticks[0], y1 = ticks[ticks.length - 1];
  const X = i => l + (i / (n - 1)) * (W - l - r), Y = v => t + ((y1 - v) / ((y1 - y0) || 1)) * (H - t - b), f1 = v => v.toFixed(1);
  const seg = vals => { let p = '', on = false; vals.forEach((v, i) => { if (v == null) { on = false; return; } p += `${on ? 'L' : 'M'}${f1(X(i))} ${f1(Y(v))}`; on = true; }); return p; };
  const kfmt = v => (Math.abs(v) < 0.5 ? '$0' : `${v < 0 ? U.MINUS : ''}$${Math.abs(v) >= 1000 ? +(Math.abs(v) / 1000).toFixed(1) + 'k' : Math.round(Math.abs(v))}`);
  const iOf = date => { const i = D.findIndex(x => x.date === date); return i >= 0 && i < n ? i : -1; };
  const daysOf = k => (C.paths[k].R.after || C.paths[k].R).days;
  const short = k => (plan[k] && (plan[k].short || plan[k].name)) || C.paths[k].name;
  const months = []; for (let i = 0; i < n; i++) if (D[i].date.slice(8) === '01') months.push(i);
  const mon = i => { const nm = U.dateLabel(D[i].date).split(' ')[0]; return D[i].date.slice(5, 7) === '01' ? `${nm} ${D[i].date.slice(0, 4)}` : nm; };
  const xticks = []; (months[0] == null || X(months[0]) - X(0) > 44 ? [0] : []).concat(months).forEach(i => { const m = mon(i), last = xticks[xticks.length - 1]; if (!last || X(i) > X(last[0]) + last[1].length * 6.2 + 8) xticks.push([i, m]); });
  const zero = Y(Math.max(y0, Math.min(y1, 0)));
  const boxes = [], labels = [];
  const label = (x, y, text, cls, anchor) => {
    const w = text.length * 6.2, a = anchor || (x > W * 0.72 ? 'end' : 'start');
    for (const dy of [0, -14, 14, -28]) {
      const yy = y + dy, x0 = a === 'end' ? x - w : x, x1 = x0 + w;
      if (yy < 10 || yy > H - b + 4 || x0 < l - 4 || x1 > W) continue;
      if (boxes.some(B => x0 < B[1] && x1 > B[0] && Math.abs(yy - B[2]) < 13)) continue;
      boxes.push([x0, x1, yy]); labels.push(`<text x="${f1(x)}" y="${f1(yy)}" text-anchor="${a}" class="${cls || ''}">${esc(text)}</text>`);
      return;
    }
  };
  const dots = [], vlines = [];
  dots.push(`<circle cx="${f1(X(0))}" cy="${f1(Y(base[0]))}" r="9" class="sd-halo"/><circle cx="${f1(X(0))}" cy="${f1(Y(base[0]))}" r="4.5" class="sd-today"/>`);
  label(X(0) + 8, Y(base[0]) - 12, 'Today', 't-hi', 'start');
  const pay = (R.checks || []).find(c => c.date >= ctx.today), payI = pay ? iOf(pay.date) : -1;
  if (payI > 0) { vlines.push(`<line x1="${f1(X(payI))}" y1="${t - 6}" x2="${f1(X(payI))}" y2="${H - b}" class="sl-pay"/>`); label(X(payI) - 4, 14, `${pay.label || 'First'} pays · ${dl(pay.date)}`, 't-good', 'end'); }
  const low = R.sum.low, lowI = low ? iOf(low.date) : -1;
  if (lowI >= 0 && low.bank < R.settings.cushion) { dots.push(`<circle cx="${f1(X(lowI))}" cy="${f1(Y(low.bank))}" r="10" class="sd-lowh"/><circle cx="${f1(X(lowI))}" cy="${f1(Y(low.bank))}" r="5" class="sd-low"/>`); label(X(lowI) + 9, Y(low.bank) + 18, dl(low.date), 't-bad', 'start'); }
  const need = R.sum.need, causeI = need && need.cause ? iOf(need.from) : -1;
  if (causeI >= 0) { dots.push(`<circle cx="${f1(X(causeI))}" cy="${f1(Y(base[causeI]))}" r="3" class="sd-ev"/>`); label(X(causeI) - 6, Y(base[causeI]) + 18, `${(need.cause.statement ? need.cause.statement.name : need.cause.label).split(' ')[0]} · ${dl(need.from)}`, '', 'end'); }
  const sel = FP().selected(), SP = sel && shownKeys.includes(sel) ? C.paths[sel] : null;
  for (const p of (SP && SP.bridge && SP.bridge.parts) || []) {
    const i = iOf(p.on), word = p.who === 'brokerage' ? 'Sell' : p.who === 'family' ? 'Family lends' : p.who === 'loan' ? 'Loan' : 'On the card';
    if (i >= 0) { const v = daysOf(sel)[i].bank, s = inkOf(M, sel); dots.push(`<circle cx="${f1(X(i))}" cy="${f1(Y(v))}" r="3.5" class="sd-path" style="--p:${s.ink}"/>`); label(X(i) + 6, Y(v) - 10, `${word} · ${dl(p.on)}`, '', 'start'); }
    const j = p.back ? iOf(p.back) : -1;
    if (j >= 0) label(X(j) - 4, 14, `Repaid · ${dl(p.back)}`, '', 'end');
  }
  const area = `M${f1(X(0))} ${f1(zero)}${base.map((v, i) => `L${f1(X(i))} ${f1(Y(Math.min(v, 0)))}`).join('')}L${f1(X(n - 1))} ${f1(zero)}Z`;
  const svg = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Checking and savings by day on ${shownKeys.length} path${shownKeys.length === 1 ? '' : 's'}; without a bridge the lowest is ${esc(whole(low.bank))} on ${dl(low.date)}">
    <defs><clipPath id="sims-ab"><rect x="0" y="0" width="${W}" height="${f1(zero)}"/></clipPath><clipPath id="sims-bl"><rect x="0" y="${f1(zero)}" width="${W}" height="${f1(H - zero)}"/></clipPath></defs>
    <g class="sl-grid">${ticks.map(v => `<line x1="${l}" y1="${f1(Y(v))}" x2="${W - r}" y2="${f1(Y(v))}"/>`).join('')}${months.map(i => `<line x1="${f1(X(i))}" y1="${t - 4}" x2="${f1(X(i))}" y2="${H - b}"/>`).join('')}</g>
    ${y0 < 0 && y1 > 0 ? `<line x1="${l}" y1="${f1(zero)}" x2="${W - r}" y2="${f1(zero)}" class="sl-zero"/>` : ''}
    <g text-anchor="end">${ticks.map(v => `<text x="${l - 8}" y="${f1(Y(v) + 4)}"${Math.abs(v) < 0.5 ? ' class="t-ink"' : ''}>${kfmt(v)}</text>`).join('')}</g>
    <path d="${area}" class="sl-area"/>${vlines.join('')}
    <path d="${seg(base)}" class="sl-base" clip-path="url(#sims-ab)"/><path d="${seg(base)}" class="sl-base red" clip-path="url(#sims-bl)"/>
    ${groups.map(G => { const s = inkOf(M, G.keys[0]); return `<path d="${seg(G.values)}" class="sl-path${s.dash ? ' dash' : ''}" style="--p:${s.ink}"/>`; }).join('')}
    ${dots.join('')}<g>${labels.join('')}</g>
    <g>${xticks.map(([i, m]) => `<text x="${f1(X(i) + 4)}" y="${H - 8}">${m}</text>`).join('')}</g>
    <line class="sl-cur" x1="0" y1="${t - 4}" x2="0" y2="${H - b}" visibility="hidden"/>
  </svg>`;
  host.innerHTML = svg;
  const el = host.querySelector('svg'), cur = host.querySelector('.sl-cur');
  if (!el || !el.addEventListener) return;
  const tr = (ink, name, v) => `<div class="sim-tr"><span><i style="--p:${ink}"></i>${esc(name)}</span><b>${v}</b></div>`;
  const tip = i => `<div class="sim-tt">${U.dateYear(D[i].date)}</div>${shownKeys.map(k => [k, daysOf(k)[i].bank]).sort((a, z) => z[1] - a[1]).map(([k, v]) => tr(inkOf(M, k).ink, short(k), whole(v))).join('')}${tr('var(--ink-nav)', 'No bridge', whole(D[i].bank))}`
    + D[i].events.filter(e => Math.abs(e.amount) >= 100 && e.kind !== 'interest').map(e => `<div class="sim-tr sub"><span>${esc(e.label)}</span><b>${U.signed(e.amount, 0)}</b></div>`).join('');
  const show = (i, p) => { i = Math.max(0, Math.min(n - 1, i)); if (cur) { cur.setAttribute('x1', X(i)); cur.setAttribute('x2', X(i)); cur.setAttribute('visibility', 'visible'); } K.placeTip(p, tip(i)); };
  const hideTip = () => { if (cur) cur.setAttribute('visibility', 'hidden'); K.hideTip(); };
  const at = e => { const rc = el.getBoundingClientRect(); return Math.round((((e.clientX - rc.left) * (W / (rc.width || W))) - l) / (W - l - r) * (n - 1)); };
  el.addEventListener('pointermove', e => show(at(e), e));
  el.addEventListener('pointerdown', e => show(at(e), e));
  el.addEventListener('pointerleave', hideTip);
  K.scrub(el, { n, start: 0, at: i => ({ x: X(i), y: Y(base[i]) }), show, hide: hideTip });
}

function editor(host, ctx, id) {
  const S = ctx.S, PS = ctx.PS, FC = window.Forecast;
  if (!host) return;
  if (!window.SimEditor) { host.innerHTML = U.empty('The editor didn’t load', 'Reload the page.'); return; }
  const base = PS.baseDecision(S), BM = base && S.models[base.id];
  window.SimEditor.render(host, {
    id, decisions: S.decisions, models: S.models, actuals: S.actuals, birthYear: (S.me || {}).birthYear, today: ctx.today, setSub: ctx.setSub, actions: ctx.actions,
    startBalances: () => (FC ? FC.startBalances(PS.forecastCtx(S)).b : null), baseGlobal: BM && BM.shared ? BM.shared.global : null,
    opened: async nid => { try { await ctx.reload(); } catch (e) {  } ctx.go(`#sim/${nid}`); },
  });
}

function opened(ctx) {
  const all = ctx.S.decisions || [], editing = ctx.sub === 'edit' && all.some(x => x.id === ctx.arg), adding = !editing && (ctx.arg === 'new' || !all.length);
  const d = adding ? null : all.find(x => x.id === ctx.arg) || all.find(x => !x.archived) || all[0];
  return { editing, adding, d, id: adding ? 'new' : d && d.id };
}

function render(el, ctx) {
  const S = ctx.S, { editing, adding, d } = opened(ctx), M = d && S.models[d.id];
  ctx.actions.innerHTML = `<a class="btn out" href="#simulations/new">${U.icon('plus')}New simulation</a>`;
  const tab = TABS.some(x => x[0] === ctx.sub) ? ctx.sub : 'overview';
  if (d && M && !M.flow && !editing) {
    const f = el.querySelector('iframe.sims-frame');
    if (f && f.tagName === 'IFRAME' && f.dataset.sim === d.id) {
      if (ctx.sub && f.contentWindow) f.contentWindow.postMessage({ pepper: 'select', tab: ctx.sub }, location.origin);
      return;
    }
  }
  let F = null, broken = (M && M.flow && M.error) || null;
  if (d && M && M.flow && !editing) { try { F = ctx.flowCtx(d.id, tab); } catch (e) { broken = ctx.PS.reasonOf(e); } }
  const paint = () => {
    const open = adding || editing ? '<div class="sims-edit" id="sims-editor"></div>' : !d ? '' : M.flow ? flowHTML(ctx, d, F, tab, broken) : offerHTML(d, ctx.sub);
    el.innerHTML = `<div class="sims-open">${open}</div>`;
    if (adding || editing) return editor(el.querySelector('#sims-editor'), ctx, editing ? d.id : null);
    if (!F || !F.model) return;
    drawChart(el.querySelector('[data-sims-chart]'), ctx, d, F);
    if (tab === 'notes' && K.journal) K.journal(el.querySelector('#sims-journal'), d.id, { setStatus: ctx.setStatus });
  };
  if (F && F.model) {
    FP().use(F, el, o => {
      o = o || {};
      paint();
      if (OWN && ctx.panel.drawer && ctx.panel.body && ctx.panel.body.querySelector('#fl-levers')) { if (o.panel) { FP().panel(); holdPanel(ctx.panel); } else FP().syncPanel(o.except); }
    });
  }
  paint();
  el.onclick = e => {
    const b = e.target.closest && e.target.closest('[data-sim-decide], [data-sim-archive], [data-sim-restore], [data-sim-line], [data-sim-inputs]');
    if (!b || !F || !F.model) return;
    if (b.dataset.simInputs != null) { FP().panel(); holdPanel(ctx.panel); ctx.panel.set(true); }
    else if (b.dataset.simArchive) FP().archive(b.dataset.simArchive, ctx.today);
    else if (b.dataset.simRestore) FP().archive(b.dataset.simRestore, null);
    else if (b.dataset.simLine) {
      const h = hidden(d.id), k = b.dataset.simLine;
      if (h.has(k)) h.delete(k); else h.add(k);
      try { localStorage.setItem(hideKey(d.id), JSON.stringify([...h])); } catch (err) {  }
      b.setAttribute('aria-pressed', String(!h.has(k)));
      drawChart(el.querySelector('[data-sims-chart]'), ctx, d, F);
    } else F.decide(b.dataset.simDecide || null);
  };
  el.onchange = e => { if (e.target.matches && e.target.matches('[data-sim-path]') && F && F.model) FP().pick(e.target.value); };
}

window.addEventListener('message', e => {
  if (e.origin !== location.origin || !e.data || (e.data.pepper !== 'tab' && e.data.pepper !== 'ready') || !e.data.tab) return;
  const f = document.querySelector('iframe.sims-frame');
  if (!f || f.tagName !== 'IFRAME' || f.contentWindow !== e.source) return;
  const want = `#sim/${f.dataset.sim}${e.data.tab === 'overview' ? '' : '/' + e.data.tab}`;
  if (location.hash !== want) { try { history.replaceState(null, '', want); } catch (err) {  } }
});

function menu(ctx) {
  const flows = {}, flowOf = id => (id in flows ? flows[id] : (flows[id] = ctx.flowModel(id)));
  return listHTML(ctx, ctx.S.decisions || [], ctx.S.view === 'simulations' ? opened(ctx).id : null, flowOf);
}

function find(ctx, Q) {
  return (ctx.S.decisions || []).filter(d => SR.named(Q, `${d.title} ${d.kind || ''}`)).map(d => { const M = ctx.S.models[d.id] || {};
    return { group: 'Simulations', rank: 0, text: d.title, sub: `${M.flow ? 'Cash flow' : d.kind || 'Job offer'}${d.archived ? ' · archived' : decidedOf(d) ? ' · decided' : ''}`, icon: { key: 'other', glyph: M.flow ? 'chart' : 'star' }, run: () => ctx.go(`#sim/${encodeURIComponent(d.id)}`) }; });
}

window.Pages.simulations = { title: 'Simulations', render, menu, find, opened };
})();
