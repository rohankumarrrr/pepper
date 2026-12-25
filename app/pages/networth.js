(function () {
'use strict';
const U = window.UI, { esc } = U;
const PARTS = [['accounts', 'Accounts'], ['cashflow', 'Cash flow'], ['investments', 'Investments']];
const ARGS = { accounts: ['readings', 'connections'], cashflow: ['behind'] };

function jump(to) {
  const sec = document.getElementById(`nw-${to}`);
  if (sec && sec.scrollIntoView) sec.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

function render(el, ctx) {
  const to = PARTS.some(([k]) => k === ctx.arg) ? ctx.arg : null;
  const sub = document.getElementById('page-sub');
  if (sub) {
    sub.innerHTML = `<span class="seg glass nw-jump" role="group" aria-label="Go to">${PARTS.map(([k, name]) => `<button type="button" data-nw-to="${k}">${name}</button>`).join('')}</span>`;
    sub.querySelectorAll('[data-nw-to]').forEach(b => { b.onclick = () => jump(b.dataset.nwTo); });
  }
  if (ctx.actions) ctx.actions.innerHTML = '';
  el.innerHTML = PARTS.map(([k, name]) => `<section class="nw-part" id="nw-${k}" aria-labelledby="nw-h-${k}">
    <header class="nw-ph"><h2 id="nw-h-${k}">${esc(name)}</h2><span class="sub nw-sub" id="nw-sub-${k}"></span><span class="grow"></span><div class="top-acts" id="nw-acts-${k}"></div></header>
    <div class="nw-body" id="nw-body-${k}"></div>
  </section>`).join('');
  for (const [k] of PARTS) {
    const page = window.Pages[k], body = el.querySelector(`#nw-body-${k}`), subEl = el.querySelector(`#nw-sub-${k}`);
    if (!page || !body) continue;
    const arg = k === to && ARGS[k] && ARGS[k].includes(ctx.sub) ? ctx.sub : null;
    page.render(body, Object.assign({}, ctx, { arg, sub: null, actions: el.querySelector(`#nw-acts-${k}`), setSub: t => { if (subEl) subEl.textContent = t || ''; } }));
  }
  if (to && to !== 'accounts') (window.requestAnimationFrame || setTimeout)(() => { const sec = document.getElementById(`nw-${to}`); if (sec && sec.scrollIntoView) sec.scrollIntoView({ block: 'start' }); });
}

window.Pages.networth = { title: 'Net worth', render, parts: PARTS.map(([k]) => k) };
})();
