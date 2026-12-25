(function () {
'use strict';
const U = window.UI, { esc } = U;

const FACTS = [['Name', 'name'], ['Home', 'home'], ['Tax residence', 'taxResidence'], ['Filing status', 'filingStatus'], ['Born', 'birthYear'], ['School', 'school'], ['Health coverage', 'healthCoverage']], IN_FORM = new Set(['name', 'home', 'taxResidence', 'filingStatus', 'birthYear']);
const SECTION = { about: 'about', data: 'data', connections: 'data', demo: 'app', refresh: 'app', keyboard: 'app', apps: 'apps', calendar: 'feeds' };
const cap = v => (typeof v === 'string' ? v.charAt(0).toUpperCase() + v.slice(1) : String(v));
const pad = n => String(n).padStart(2, '0');
const when = iso => { const d = new Date(iso); return d.toDateString() === new Date().toDateString() ? U.timeLabel(iso) : `${U.dateLabel(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`)}, ${U.timeLabel(iso)}`; };
const val = (main, sub) => `<div class="set-val"><div class="amt">${main}</div>${sub ? `<div class="sub">${sub}</div>` : ''}</div>`;
const lead = glyph => `<span class="circ" style="--h:var(--acc-ink)">${U.icon(glyph)}</span>`;

function about(me) {
  const demo = window.Setup.demoOn(), facts = FACTS.filter(([, k]) => (demo || !IN_FORM.has(k)) && me[k] != null && me[k] !== '').map(([label, k]) => {
    const v = esc(k === 'filingStatus' ? cap(me[k]) : me[k]);
    return `<div class="kv"><span class="k">${label}</span><span class="v set-fact" title="${v}">${v}</span></div>`;
  });
  const notes = (me.notes || []).map(n => `<p class="note set-note">${esc(n)}</p>`).join('');
  return U.card({ title: 'About you', id: 'set-about' }, (demo ? '' : window.Setup.aboutHTML(me)) + facts.join('') + notes);
}

function sources(ctx) {
  const S = ctx.S, li = S.lastImport, conns = ((S.connections || {}).connections || []).length, notes = (li && li.notes) || [];
  const through = li && ((li.coverage && li.coverage.transactionsThrough) || li.asOf);
  const age = ctx.figures(), said = age && age.detail ? age : null;
  const unread = window.Overview.unreadBanks(S.connections, { now: Date.now(), figures: said }).filter(b => !b.inFiguresAge).map(b => `${b.bank}: ${b.lastRead}`).join('; ');
  const sync = S.pulling ? 'Checking now…' : said ? `${said.title}. ${said.detail}${unread ? ` ${unread}.` : ''}` : S.pullError ? `Last check failed: ${S.pullError}` : S.checkedAt ? `Checked ${when(new Date(S.checkedAt).toISOString())}${unread ? `, except ${unread}` : ''}` : 'Asks your banks for anything new';
  const rows = [
    U.row({ lead: lead('bank'), href: conns ? '#accounts/connections' : '#setup/connect', name: 'Your banks', sub: li && through ? `Transactions through ${U.dateLabel(through)}` : conns ? `${conns} connected` : 'None connected yet', tail: li && li.importedAt ? val(ctx.refreshed(), li.source === 'app' ? 'refreshed in Pepper' : 'refreshed') : '' }),
    U.row({ lead: lead('refresh'), name: 'Check for new data', sub: esc(sync), tail: '<button type="button" class="btn sm" data-refresh>Refresh</button>' }),
    U.row({ href: '#taxes', lead: lead('tag'), name: 'Tax years', amt: esc((S.taxYears || []).join(', ') || 'None') }),
    U.row({ href: '#simulations', lead: lead('spark'), name: 'Simulations', amt: String((S.decisions || []).length) }),
    U.row({ href: '#accounts', lead: lead('card'), name: 'Accounts', sub: 'Balances, connections, points and credits' }),
  ].join('');
  const fold = notes.length ? `<details class="set-fold"><summary>Import notes <span class="dim">${notes.length}</span></summary><ul>${notes.map(n => `<li class="note">${esc(n)}</li>`).join('')}</ul></details>` : '';
  return U.card({ title: 'Data sources', id: 'set-data' }, rows + fold);
}

function app() {
  const on = window.Setup.demoOn(), alone = !!window.Setup.site().repo;
  const start = `<div class="row"><span class="circ" style="--h:var(--orchid)">${U.icon('star')}</span><div class="grow"><div class="name">Start the demo over</div><div class="sub">Undoes everything you changed in this tab</div></div><button type="button" class="btn sm" data-set-again>Start over</button></div>`;
  return U.card({ title: 'Pepper', id: 'set-app' },
    `${alone ? start : `<div class="row set-sw"><span class="circ" style="--h:var(--orchid)">${U.icon('star')}</span><div class="grow"><div class="name" id="set-demo-l">Demo mode</div><div class="sub">${on ? 'Showing a made-up person' : 'Show a made-up person instead of you'}</div></div><button type="button" class="sw" role="switch" aria-checked="${on}" aria-labelledby="set-demo-l" data-set-demo><i></i></button></div>`}
    <div class="row"><span class="circ" style="--h:var(--ink-2)">${U.icon('info')}</span><div class="grow"><div class="name">Keyboard shortcuts</div><div class="sub">Press ? anywhere</div></div><button type="button" class="btn sm txt" data-set-keys>Show</button></div>`);
}

async function setDemo(next, ctx) {
  if (!next && !window.confirm('Leave demo mode? Your own numbers come back on screen.')) return ctx.rerender();
  try {
    const r = await ctx.call(next ? '/api/demo/start' : '/api/demo/stop', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    if (!r.ok) throw new Error(String(r.status));
    location.reload();
  } catch (e) { ctx.setStatus('error', `Couldn’t ${next ? 'start' : 'leave'} demo mode (${e.message})`); ctx.rerender(); }
}

function render(el, ctx) {
  el.innerHTML = `<div class="grid g2 set-grid"><div class="col">${about(ctx.S.me || {})}${window.Setup.listCard('apps')}</div><div class="col">${sources(ctx)}${window.Setup.listCard('feeds')}${app()}</div></div>`;
  window.Setup.wireAbout(el, ctx, () => render(el, ctx));
  window.Setup.wireLists(el);
  el.querySelectorAll('[data-set-demo]').forEach(b => b.addEventListener('click', () => { const next = b.getAttribute('aria-checked') !== 'true'; b.setAttribute('aria-checked', String(next)); b.disabled = true; setDemo(next, ctx); }));
  el.querySelectorAll('[data-set-again]').forEach(b => b.addEventListener('click', window.Setup.startOver));
  el.querySelectorAll('[data-set-keys]').forEach(b => b.addEventListener('click', () => window.Kit.help.open()));
  const target = SECTION[ctx.arg] && el.querySelector(`#set-${SECTION[ctx.arg]}`);
  if (target && target.scrollIntoView && !U.scrollTop()) target.scrollIntoView({ block: 'start' });
}

window.Pages.settings = { title: 'Settings', render };
})();
