(function () {
'use strict';
const U = window.UI, { esc } = U;
let open = null;

const BODY = {
  connect: ctx => window.Setup.connectHTML(ctx) + banks(ctx),
  accounts: ctx => `${window.Setup.accountsHTML(ctx)}${ctx.S.accounts.accounts.length ? '<div class="su-acts"><button type="button" class="btn pri" data-su-seen>These look right</button></div>' : ''}`,
  about: ctx => window.Setup.aboutHTML(ctx.S.me || {}),
  budget: () => `<p class="sub wrap">A budget covers one stretch of time, such as a month or a school term. Pepper suggests an amount for each category from what you spent lately, and you change what you like.</p><div class="su-acts"><a class="btn pri" href="#budget/new">New period</a><a class="btn out" href="#bills">Bills it found</a></div>`,
  taxes: () => '<p class="sub wrap">Pepper works out a federal return for a single filer, with New York and New Jersey when they apply. For any other state you can type in your own figure. It’s an estimate, not tax advice.</p><div class="su-acts"><a class="btn pri" href="#taxes">Open Taxes</a></div>',
};
function banks(ctx) {
  const list = (ctx.S.connections || {}).connections || [];
  if (!list.length) return '';
  const arriving = list.some(c => c.arriving), unread = new Map(window.Overview.unreadBanks(ctx.S.connections, { now: Date.now() }).map(b => [b.id, b.lastRead]));
  return `<div class="su-banks">${list.map(c => U.row({ lead: `<span class="circ" style="--h:var(--${unread.has(c.id) ? 'warn' : 'good'})">${U.icon(unread.has(c.id) ? 'refresh' : 'check')}</span>`, name: esc(c.institution || 'A bank'), sub: `${(c.accounts || []).length} account${(c.accounts || []).length === 1 ? '' : 's'}${unread.has(c.id) ? ` · ${unread.get(c.id)}` : c.arriving ? ' · older transactions are still arriving' : ''}` })).join('')}</div>
    ${arriving ? '<p class="sub wrap">Plaid sends the last 30 days first and the older ones over the next few minutes to a day. Pepper picks them up by itself.</p>' : ''}<p class="sub"><a class="link" href="#accounts/connections">Manage connections</a></p>`;
}

function render(el, ctx) {
  if (window.Setup.demoOn()) { el.innerHTML = U.empty('This is the demo', window.Setup.site().repo ? 'Set up your own Pepper from the README on GitHub.' : 'Leave demo mode in Settings to set up your own.'); return; }
  const all = window.Setup.steps(ctx), first = all.find(s => !s.done && !s.locked), done = all.filter(s => s.done && !s.optional).length, need = all.filter(s => !s.optional).length;
  const picked = all.find(s => s.key === ctx.arg && !s.locked);
  open = (picked || first || {}).key || null;
  ctx.setSub(done === need ? 'Everything Pepper needs is in' : `${done} of ${need} done`);
  el.innerHTML = `<div class="su-page">${all.map((s, k) => {
    const on = s.key === open, tone = s.done ? 'good' : on ? 'acc-ink' : 'ink-3';
    return `<section class="card su-step${on ? ' on' : ''}" aria-label="${esc(s.title)}"><a class="su-head" href="#setup/${s.key}"${on ? ' aria-current="step"' : ''}${s.locked ? ' aria-disabled="true" tabindex="-1"' : ''}>
      <span class="circ ini" style="--h:var(--${tone})">${s.done ? U.icon('check') : k + 1}</span><span class="grow"><span class="name">${esc(s.title)}</span><span class="sub">${s.locked ? 'Connect a bank first' : esc(s.sub)}</span></span>${s.optional ? U.badge('optional') : ''}</a>
      ${on ? `<div class="su-body">${BODY[s.key](ctx)}</div>` : ''}</section>`;
  }).join('')}</div>`;
  const redraw = () => render(el, ctx);
  window.Setup.wireConnect(el, ctx, redraw);
  window.Setup.wireAccounts(el, ctx, redraw);
  window.Setup.wireAbout(el, ctx, redraw);
  el.querySelectorAll('[data-su-seen]').forEach(b => b.addEventListener('click', async () => { await window.Setup.mark(ctx, { accounts: ctx.today }); ctx.go('#setup'); }));
}

window.Pages.setup = { title: 'Get started', render };
})();
