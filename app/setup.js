(function () {
'use strict';
const U = window.UI, T = window.Tax, { esc } = U;

const BUCKETS = [['cash', 'Checking or savings'], ['card', 'Credit card'], ['brokerage', 'Taxable brokerage'], ['roth', 'Roth IRA'], ['k401', '401(k) or 403(b)'], ['ira', 'Traditional IRA, HSA or set aside'], ['loan', 'Loan']];
const FILING = [['single', 'Single'], ['married', 'Married'], ['head', 'Head of household']];
const states = () => Object.entries(T.STATE_NAMES).sort((a, b) => (a[1] < b[1] ? -1 : 1));
const demoOn = () => !!(window.Kit && window.Kit.demo && window.Kit.demo.on);
const options = (list, now, blank) => `${blank ? `<option value="">${esc(blank)}</option>` : ''}${list.map(([v, l]) => `<option value="${esc(v)}"${v === now ? ' selected' : ''}>${esc(l)}</option>`).join('')}`;
const say = text => (text ? `<p class="su-msg" role="status">${esc(text)}</p>` : '');
async function send(url, method, body) {
  const r = await fetch(url, Object.assign({ method, headers: { 'content-type': 'application/json' } }, body ? { body: JSON.stringify(body) } : {}));
  const o = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(o.message || `That didn’t work (${r.status}).`);
  return o;
}

const ST = { msg: {}, busy: {}, sealed: {} };

const KEYS_HTML = `<p class="sub wrap">Pepper needs your own Plaid keys before it can reach a bank. Get them at <a class="link" href="https://dashboard.plaid.com/developers/keys" target="_blank" rel="noreferrer">dashboard.plaid.com</a>.</p>
  <ul class="su-list sub wrap"><li>On your computer: put <code>PLAID_CLIENT_ID</code> and <code>PLAID_SECRET</code> in <code>worker/.dev.vars</code>, then restart Pepper.</li><li>On Cloudflare: run <code>npm run secret PLAID_CLIENT_ID</code> and <code>npm run secret PLAID_SECRET</code>.</li></ul>
  <p class="sub wrap">The setup guide in the README walks through both.</p>`;
function connectHTML(ctx) {
  if (ctx.S.needs === 'keys') return KEYS_HTML;
  const busy = !!ST.busy.connect, off = busy ? ' disabled aria-busy="true"' : '';
  return `<div class="su-acts"><button type="button" class="btn pri" data-su-link="bank"${off}>${busy ? 'Connecting…' : 'Connect a bank or card'}</button><button type="button" class="btn out" data-su-link="invest"${off}>Connect investments</button></div>
    <p class="sub wrap">Plaid opens its own window for the sign-in. Pepper never sees your bank password.</p>${say(ST.msg.connect)}
    <details class="su-fold"><summary class="link">Plaid can’t reach your bank?</summary><form class="su-token" data-su-simplefin>
      <p class="sub wrap">SimpleFIN Bridge covers some banks Plaid doesn’t. Make a setup token at <a class="link" href="https://beta-bridge.simplefin.org/" target="_blank" rel="noreferrer">SimpleFIN Bridge</a> and paste it here.</p>
      <label class="lbl" for="su-sf">SimpleFIN setup token</label><div class="su-line"><input class="field" id="su-sf" type="password" autocomplete="off" spellcheck="false" autocapitalize="off"><button type="submit" class="btn out"${off}>Connect</button></div></form></details>`;
}
function wireConnect(root, ctx, redraw) {
  const run = async job => {
    ST.busy.connect = true; ST.msg.connect = null; redraw();
    ST.msg.connect = await job();
    ST.busy.connect = false;
    try { if (ctx.checkSetup) await ctx.checkSetup(); await ctx.reload(); } catch (e) { ST.msg.connect = e.message; }
    redraw();
  };
  root.querySelectorAll('[data-su-link]').forEach(b => b.addEventListener('click', () => run(() => window.ConnectionsCard.link({ kind: b.dataset.suLink }))));
  root.querySelectorAll('[data-su-simplefin]').forEach(f => f.addEventListener('submit', e => {
    e.preventDefault();
    const input = f.querySelector('input'), token = input.value.trim();
    if (!token) { input.setAttribute('aria-invalid', 'true'); input.focus(); return; }
    run(() => window.ConnectionsCard.simplefin({ token }));
  }));
}

function accountsHTML(ctx) {
  const list = ctx.S.accounts.accounts, bal = ctx.PS.latestBalances(ctx.S);
  if (!list.length) return U.empty('No accounts yet', 'They show here once a bank is connected.');
  return `<div class="su-accts">${list.map((a, k) => `<div class="su-acct" data-su-acct="${k}">
      <input class="field su-name" type="text" value="${esc(a.name)}" maxlength="80" data-f="name" aria-label="Account name">
      <span class="drop"><select data-f="bucket" aria-label="What ${esc(a.name)} is">${options(BUCKETS, a.bucket)}</select></span>
      <span class="su-bal num">${bal[a.id] ? U.money(+bal[a.id].balance, 0) : '—'}</span>
      <label class="su-on"><input type="checkbox" data-f="active"${a.active === false ? '' : ' checked'}><span class="sub">Count it</span></label></div>`).join('')}</div>
    <p class="sub wrap">An account you don’t count stays out of every total. A “set aside” account counts in net worth but not in your cash.</p>${say(ST.msg.accounts)}`;
}
function wireAccounts(root, ctx, redraw) {
  root.querySelectorAll('[data-su-acct]').forEach(el => el.addEventListener('change', async e => {
    const f = e.target.dataset && e.target.dataset.f;
    if (!f) return;
    const doc = JSON.parse(JSON.stringify(ctx.S.accounts)), a = doc.accounts[+el.dataset.suAcct];
    const v = f === 'active' ? e.target.checked : String(e.target.value).trim();
    if (v === '') { e.target.value = a.name; return; }
    a[f] = v;
    if (f === 'active') { delete a.closedBy; if (!v) a.closedOn = ctx.today; else delete a.closedOn; }
    ctx.setStatus('saving');
    try { await ctx.put('profile/accounts', doc); ctx.S.accounts = doc; ctx.setStatus('saved'); ST.msg.accounts = null; await ctx.reload(); } catch (err) { ctx.setStatus('error'); ST.msg.accounts = 'Couldn’t save that. Try again.'; redraw(); }
  }));
}

function aboutHTML(me) {
  return `<form class="su-form" data-su-about>
    <label><span class="lbl">Name</span><input class="field" name="name" type="text" maxlength="80" value="${esc(me.name || '')}" autocomplete="name"></label>
    <label><span class="lbl">Birth year</span><input class="field num" name="birthYear" type="number" min="1900" max="2020" step="1" inputmode="numeric" value="${esc(me.birthYear || '')}"></label>
    <label><span class="lbl">State you live in, for taxes</span><span class="drop"><select name="taxResidence">${options(states(), me.taxResidence, 'Choose a state')}</select></span></label>
    <label><span class="lbl">Filing status</span><span class="drop"><select name="filingStatus">${options(FILING, me.filingStatus || 'single')}</select></span></label>
    <label class="wide"><span class="lbl">Home town</span><input class="field" name="home" type="text" maxlength="120" value="${esc(me.home || '')}" placeholder="Springfield, IL"></label>
    <div class="wide su-acts"><button type="submit" class="btn pri">Save</button></div></form>${say(ST.msg.about)}`;
}
function wireAbout(root, ctx, redraw) {
  root.querySelectorAll('[data-su-about]').forEach(f => f.addEventListener('submit', async e => {
    e.preventDefault();
    const me = Object.assign({}, ctx.S.me);
    for (const k of ['name', 'home', 'taxResidence', 'filingStatus']) { const v = String(f.elements[k].value || '').trim(); if (v) me[k] = v; else delete me[k]; }
    const y = Math.round(+f.elements.birthYear.value);
    if (y >= 1900 && y <= 2020) me.birthYear = y; else delete me.birthYear;
    ctx.setStatus('saving');
    try { await ctx.put('profile/me', me); ctx.S.me = me; ctx.setStatus('saved'); ST.msg.about = 'Saved.'; await ctx.reload(); } catch (err) { ctx.setStatus('error'); ST.msg.about = 'Couldn’t save that. Try again.'; }
    redraw();
  }));
}

const LISTS = {
  apps: { url: '/api/apps', key: 'apps', title: 'AI apps', none: 'No apps connected', lead: () => `Claude, or any app that speaks MCP, can read Pepper at <code>${esc(location.origin)}/mcp</code>. It signs in through Pepper and asks you first.`,
    row: a => ({ name: esc(a.name), sub: `${a.changes ? 'Reads and makes changes' : 'Reads only'} · since ${U.dateLabel(String(a.created).slice(0, 10))}` }), add: 'Make a token', field: 'Name this token', extra: '<label class="su-on"><input type="checkbox" name="write"><span class="sub">Let it make changes</span></label>',
    made: o => ({ label: 'Copy this token now: Pepper won’t show it again', text: o.token }) },
  feeds: { url: '/api/feeds', key: 'feeds', title: 'Calendar link', none: 'No calendar links', lead: () => 'Bills, statements, paydays and reminders as a calendar any app can follow. Anyone with a link can read it, so keep it to yourself.',
    row: a => ({ name: esc(a.name), sub: `Since ${U.dateLabel(String(a.created).slice(0, 10))}` }), add: 'Make a link', field: 'Name this link', extra: '',
    made: o => ({ label: 'Copy this link now: Pepper won’t show it again', text: `${location.origin}/cal/${o.token}.ics` }) },
};
function listHTML(which) {
  const L = LISTS[which], items = ST[which], made = ST.sealed[which];
  const rows = !items ? '<p class="sub">Loading…</p>' : items.length ? items.map(a => U.row(Object.assign(L.row(a), { tail: `<button type="button" class="btn sm txt" data-su-revoke="${esc(a.id)}" aria-label="Remove ${esc(a.name)}">Remove</button>` }))).join('') : `<p class="sub">${L.none}</p>`;
  const secret = made ? `<div class="su-secret" role="status"><p class="lbl">${esc(made.label)}</p><input class="field" type="text" readonly value="${esc(made.text)}" data-su-copy aria-label="${esc(made.label)}"></div>` : '';
  const form = demoOn() ? '<p class="sub wrap">Off in demo mode.</p>' : `<form class="su-token" data-su-make="${which}"><label class="lbl" for="su-${which}">${L.field}</label><div class="su-line"><input class="field" id="su-${which}" name="name" type="text" maxlength="80"><button type="submit" class="btn out">${L.add}</button></div>${L.extra}</form>`;
  return `<p class="sub wrap">${L.lead()}</p>${rows}${secret}${form}${say(ST.msg[which])}`;
}
const listCard = which => U.card({ title: LISTS[which].title, id: `set-${which}`, cls: 'su-list-card' }, `<div data-su-list="${which}">${listHTML(which)}</div>`);
function wireLists(root) {
  root.querySelectorAll('[data-su-list]').forEach(host => {
    const which = host.dataset.suList, L = LISTS[which];
    const load = async () => { try { ST[which] = (await send(L.url, 'GET'))[L.key] || []; } catch (e) { ST[which] = ST[which] || []; ST.msg[which] = e.message; } draw(); };
    const draw = () => { if (!host.isConnected && host.isConnected !== undefined) return; host.innerHTML = listHTML(which); wire(); };
    const wire = () => {
      host.querySelectorAll('[data-su-copy]').forEach(i => i.addEventListener('focus', () => i.select()));
      host.querySelectorAll('[data-su-revoke]').forEach(b => b.addEventListener('click', async () => {
        const it = (ST[which] || []).find(a => a.id === b.dataset.suRevoke);
        if (!window.confirm(`Remove ${it ? it.name : 'it'}? It stops working right away.`)) return;
        try { await send(`${L.url}/${encodeURIComponent(b.dataset.suRevoke)}`, 'DELETE'); ST.msg[which] = null; } catch (e) { ST.msg[which] = e.message; }
        load();
      }));
      host.querySelectorAll('[data-su-make]').forEach(f => f.addEventListener('submit', async e => {
        e.preventDefault();
        const name = String(f.elements.name.value || '').trim();
        if (!name) { f.elements.name.setAttribute('aria-invalid', 'true'); f.elements.name.focus(); return; }
        try { ST.sealed[which] = L.made(await send(L.url, 'POST', { name, write: !!(f.elements.write && f.elements.write.checked) })); ST.msg[which] = null; } catch (err) { ST.msg[which] = err.message; }
        load();
      }));
    };
    wire(); load();
  });
}

const connected = S => ((S.connections || {}).connections || []).length > 0;
function steps(ctx) {
  const S = ctx.S, me = S.me || {}, seen = me.setup || {}, some = S.accounts.accounts.length > 0;
  return [
    { key: 'connect', title: 'Connect your banks', sub: 'Checking, savings, cards, brokerage, retirement and loans', done: connected(S) || (some && S.needs == null) },
    { key: 'accounts', title: 'Check your accounts', sub: 'What each one is, and whether it counts', done: some && !!seen.accounts, locked: !some },
    { key: 'about', title: 'Tell Pepper about you', sub: 'For taxes, retirement limits and simulations', done: !!(me.name && me.taxResidence && me.birthYear) },
    { key: 'budget', title: 'Make your first budget', sub: 'A period, what each category gets, and the cash you want left', done: ((S.periods.plan || {}).periods || []).length > 0, locked: !some },
    { key: 'taxes', title: 'Start your tax year', sub: 'W-2s and 1099s, and what comes back', done: (S.taxYears || []).length > 0, optional: true },
  ];
}
const unfinished = ctx => steps(ctx).filter(s => !s.done && !s.optional);
const showOnHome = ctx => !demoOn() && !((ctx.S.me || {}).setup || {}).hidden && ctx.S.needs !== undefined && unfinished(ctx).length > 0;
async function mark(ctx, patch) {
  const me = Object.assign({}, ctx.S.me, { setup: Object.assign({}, (ctx.S.me || {}).setup, patch) });
  ctx.setStatus('saving');
  try { await ctx.put('profile/me', me); ctx.S.me = me; ctx.setStatus('saved'); } catch (e) { ctx.setStatus('error'); }
  ctx.rerender();
}
const site = () => (window.Kit && window.Kit.site) || {};
function demoCard() {
  return U.card({ title: 'This is Pepper’s demo', cls: 'su-home' }, `<p class="sub wrap">Jordan Avery and every number here are made up. Change anything you like: it stays in this tab, and nothing is sent anywhere.</p>
    <div class="su-acts"><a class="btn pri" href="${esc(site().repo)}" target="_blank" rel="noreferrer">Set up your own</a><button type="button" class="btn txt" data-su-again>Start over</button></div>`);
}
async function startOver() { await send('/api/demo/start', 'POST', {}); location.reload(); }
function homeCard(ctx) {
  if (site().repo) return demoCard();
  if (!showOnHome(ctx)) return '';
  const all = steps(ctx).filter(s => !s.optional), done = all.filter(s => s.done).length, next = all.find(s => !s.done);
  return U.card({ title: 'Get started', meta: `${done} of ${all.length} done`, cls: 'su-home' }, `<div class="su-prog">${U.meter(done / all.length, { label: 'Setup done' })}</div>${U.row({ href: `#setup/${next.key}`, lead: `<span class="circ" style="--h:var(--acc-ink)">${U.icon('arrow')}</span>`, name: esc(next.title), sub: esc(next.sub) })}
    <div class="su-acts"><a class="btn pri" href="#setup/${next.key}">Continue</a><button type="button" class="btn txt" data-su-hide>Hide this</button></div>`);
}
function wireHome(root, ctx) { root.querySelectorAll('[data-su-again]').forEach(b => b.addEventListener('click', startOver)); root.querySelectorAll('[data-su-hide]').forEach(b => b.addEventListener('click', () => mark(ctx, { hidden: ctx.today }))); }

window.Setup = { connectHTML, wireConnect, accountsHTML, wireAccounts, aboutHTML, wireAbout, listCard, wireLists, steps, homeCard, wireHome, mark, demoOn, site, startOver, states, options, FILING };
})();
