const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { run } = require('./helpers/hub.js');
const root = path.join(__dirname, '..');
const Demo = require(path.join(root, 'api', 'demo.js'));
const AL = require(path.join(root, 'core', 'alerts.js'));
const RW = require(path.join(root, 'core', 'rewards.js'));

async function shellOn(day, tweak) {
  const B = Demo.build(day), docs = {};
  if (tweak) tweak(B);
  for (const [k, v] of Object.entries(B.docs)) docs[k] = typeof v === 'string' ? v : JSON.stringify(v);
  const R = await run(root, { seed: { docs, series: B.series }, now: Date.parse(`${day}T15:00:00`), quiet: true });
  await R.boot();
  const on = async hash => { R.ctx.location.hash = hash; R.H.route(); await R.settle(); return String(R.dom.getSel('#view').innerHTML); };
  return { R, B, on };
}
const text = html => html.replace(/<span class="c">([^<]*)<\/span>/g, '$1').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');

test('the app is one page, and every stylesheet and script it names is there', () => {
  const html = fs.readFileSync(path.join(root, 'app', 'index.html'), 'utf8');
  const loaded = [...html.matchAll(/(?:href|src)="\/((?:app|ui|core)\/[^"?]+)"/g)].map(m => m[1]).filter(f => /\.(css|js)$/.test(f));
  for (const f of loaded) assert.ok(fs.existsSync(path.join(root, f)), `${f} exists`);
  assert.ok(!loaded.includes('ui/style.css'), 'the dashboards’ stylesheet stays with the dashboards');
  assert.ok(loaded.includes('ui/pepper.css'));
  assert.match(html, /window\.pepperHub=fetch\("\/api\/hub"/, 'the hub’s data is asked for before anything else loads');
  assert.match(html, /pepper-demo=1/, 'demo mode is marked before the first paint');
});

test('the shell draws every page on the demo without an error', async () => {
  const { R, on } = await shellOn('2026-12-10');
  for (const k of Object.keys(R.ctx.Pages)) assert.ok((await on('#' + k)).length > 60, `#${k} draws`);
  assert.deepStrictEqual(R.log.filter(l => l.consoleError).map(l => l.consoleError), []);
});

test('the old addresses land on their new homes', async () => {
  const { R } = await shellOn('2026-12-10');
  for (const [from, to] of [['#overview', '#home'], ['#accounts', '#networth/accounts'], ['#accounts/readings', '#networth/accounts/readings'], ['#cashflow/behind', '#networth/cashflow/behind'], ['#investments', '#networth/investments'], ['#profile', '#settings'], ['#planned', '#plans'], ['#planned/all', '#plans'], ['#planned/montreal', '#plans/montreal'], ['#decisions', '#simulations'], ['#archive', '#simulations']]) {
    R.ctx.location.hash = from; R.H.route();
    assert.strictEqual(R.ctx.location.hash, to, from);
  }
  for (const kept of ['#budget/2026-12-month', '#taxes', `#sim/${Demo.FLOW_ID}`, '#capture']) { R.ctx.location.hash = kept; R.H.route(); assert.strictEqual(R.ctx.location.hash, kept, `${kept} keeps its address`); }
});

test('Home leads with Left to spend today, the figure core works out, and its Cash on Jan 1 is the Budget’s', async () => {
  const { R, on } = await shellOn('2026-12-10');
  const home = text(await on('#home'));
  const ctx = R.ctx, A = ctx.BudgetPage.summary(Object.assign({}, { doc: R.H.S.periods, daily: R.H.S.daily, balances: R.H.S.balances, accounts: R.H.S.accounts, categories: R.H.S.catMap.categories, lastImport: R.H.S.lastImport, today: '2026-12-10', events: R.H.S.events, deposits: R.H.S.deposits, actuals: R.H.S.actuals, bills: R.H.S.bills, transactions: R.H.S.transactions })).A;
  const T = ctx.Overview.todayView(A, '2026-12-10');
  assert.ok(home.includes(`Left to spend today ${ctx.UI.money(T.leftToday, 2)}`), `Home: ${home.slice(0, 160)}`);
  assert.ok(home.includes(`Cash on ${ctx.UI.dateLabel(T.goalDate)} How it’s worked out ${ctx.UI.money(T.projectedEnd, 0)}`), 'the outlook card shows the Budget’s end-of-period cash');
});

test('every place an alert sends you is a page the app draws, and its panel opens', async () => {
  const today = '2027-02-01', { R } = await shellOn('2026-12-10');
  const accounts = [{ id: 'checking', name: 'Checking', bucket: 'cash' }], balances = [{ date: today, account: 'checking', balance: 900 }];
  const tax = { year: 2026, inputs: { w2: [{ employer: 'Northwind', status: 'confirmed' }], otherIncome: { qualifiedDividends: { status: 'estimated' } } }, result: { chosenFederalRefund: 600, newYork: { refund: 0 }, newJersey: { balanceDue: 0 } } };
  const list = AL.alerts({ today, accounts, balances, tax,
    coverage: { connections: [{ institution: 'Chase', via: 'plaid', status: 'login required', needsAttention: true }] },
    expenses: [{ id: 'montreal', name: 'Montreal', next: [{ item: 'flights', name: 'Flights', bookBy: '2027-02-05', stage: 'guess' }] } ] })
    .concat(RW.alerts({ any: true, reconcile: { due: today, last: '2027-01-01' }, programs: [], credits: [] }, today));
  const flow = R.ctx.PepperState.alerts(R.H.S, { taxResult: () => null, rewards: () => null, flowModel: id => R.ctx.PepperState.flowModel(R.H.S, id) }).filter(a => (a.actions || []).some(x => /^go:sim\//.test(x.act)));
  const targets = [...new Set(list.concat(flow).flatMap(a => (a.actions || []).filter(x => x.act.startsWith('go:')).map(x => x.act.slice(3))))].sort();
  for (const want of ['accounts/connections', 'accounts/readings', 'plans/montreal', 'taxes', `sim/${Demo.FLOW_ID}`]) assert.ok(targets.includes(want), `an alert sends you to #${want}: ${targets}`);
  const PAGE = { sim: 'simulations', accounts: 'networth', cashflow: 'networth', investments: 'networth' };
  for (const t of targets) {
    R.ctx.location.hash = '#' + t; R.H.route(); await R.settle();
    const [page, arg] = t.split('/');
    assert.strictEqual(R.H.S.view, PAGE[page] || page, `#${t} draws its page, not Home`);
    if (page === 'accounts') assert.strictEqual(R.dom.getSel('#hub-insp-title').textContent, arg === 'connections' ? 'Connections' : 'Points and credits', `#${t} opens its panel`);
  }
});

test('an alert with a step of its own, like Paid, puts it on Home as a button that runs it', async () => {
  const { R, on } = await shellOn('2026-12-10', B => {
    const x = Object.keys(B.docs).filter(k => k.startsWith('expenses/')).map(k => B.docs[k]).find(d => d.plan.kind === 'envelope');
    x.plan.cap = 1;
  });
  const html = await on('#home');
  assert.match(html, /data-alert-act="dismiss" data-alert-id="[^"]+">(?:Paid|Done)<\/button>/, 'its step is a button');
});

test('Add to Pepper: with nothing captured it sets up the bookmark and the Shortcut; a captured product files under a plan', async () => {
  const { R, B, on } = await shellOn('2026-12-10');
  const setup = await on('#capture'), t = text(setup);
  assert.ok(t.includes('On a computer') && t.includes('On an iPhone'), 'both ways to set it up');
  assert.match(setup, /<a class="btn pri" href="javascript:[^"]+" title="Drag me to your bookmarks bar"/, 'the bookmark to drag');
  assert.ok(setup.includes('id="cap-js"') && setup.includes('data-cap="copy"'), 'the Shortcut’s script, with Copy');
  assert.strictEqual(R.H.S.view, 'capture');
  R.H.S.capture = JSON.stringify({ t: 'Hartwell Dutch Oven, 5 Quart', p: 64.95, s: 'Amazon', u: 'https://www.amazon.com/dp/B000000000', i: '' });
  const formHtml = await on('#capture'), form = text(formHtml);
  const plan = Object.keys(B.docs).filter(k => /^expenses\/[a-z0-9-]+$/.test(k)).map(k => Object.assign({ id: k.slice(9) }, B.docs[k].plan)).filter(x => !x.archived).find(x => x.kind === 'project');
  assert.ok(form.includes('Hartwell Dutch Oven') && formHtml.includes('value="64.95"') && form.includes('From Amazon'), form.slice(0, 200));
  assert.ok(form.includes(`Add to ${plan.name}`), `it offers ${plan.name}, the first project`);
  R.dom.getSel('#view').onclick({ target: { closest: () => ({ dataset: { cap: 'add' } }) } });
  for (let i = 0; i < 4; i++) await R.settle();
  const put = R.log.filter(l => l.method === 'PUT' && l.key === `expenses/${plan.id}`).pop();
  assert.ok(put, 'the plan is saved');
  assert.ok(JSON.parse(put.body).plan.items.some(it => (it.options || []).some(o => o.price === 64.95 && o.source === 'capture')), 'with the product as a picked option');
  assert.ok(text(String(R.dom.getSel('#view').innerHTML)).includes(`Open ${plan.name}`), 'and says where it went');
  assert.deepStrictEqual(R.log.filter(l => l.consoleError).map(l => l.consoleError), []);
});

test('Home reaches every alert waiting on you: past the fifth they fold under “more waiting”, never drop off', async () => {
  const { R, on } = await shellOn('2026-12-10');
  const PS = R.ctx.PepperState, real = PS.alerts;
  PS.alerts = () => Array.from({ length: 7 }, (_, k) => ({ id: `a${k}`, group: 'cards', level: 'notice', title: `Alert number ${k + 1}`, detail: 'Something to do', actions: [] }));
  try {
    const home = text(await on('#home'));
    for (let k = 1; k <= 7; k++) assert.ok(home.includes(`Alert number ${k}`), `alert ${k} is on Home`);
    assert.match(home, /2 more waiting/);
  } finally { PS.alerts = real; }
});

test('pages scroll through UI.scrollTop and UI.scrollTo: on a phone the page scrolls inside #main, not the window', () => {
  const html = fs.readFileSync(path.join(root, 'app', 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script src="\/(app\/[^"]+\.js)"><\/script>/g)].map(m => m[1]).filter(f => f !== 'app/pages/ui.js');
  assert.ok(scripts.includes('app/hub.js'));
  const bad = scripts.flatMap(f => fs.readFileSync(path.join(root, f), 'utf8').split('\n').map((line, i) => [f, i + 1, line])).filter(([, , line]) => /window\.scroll(?:Y|X|To|By)\b|pageYOffset|scrollingElement/.test(line)).map(([f, n]) => `${f}:${n}`);
  assert.deepStrictEqual(bad, [], `${bad.join(', ')} scroll the window. Use UI.scrollTop() and UI.scrollTo(y) from app/pages/ui.js, which scroll whichever of #main and the page actually scrolls.`);
  const css = fs.readFileSync(path.join(root, 'ui', 'pepper.css'), 'utf8'), phone = css.slice(css.indexOf('@media (max-width: 900px)'));
  assert.match(phone, /html, body \{[^}]*overflow: hidden/, 'on a phone the page itself never scrolls, so iOS has nothing to move the tab bar against');
  assert.match(phone, /\.main \{[^}]*overflow-y: auto/, 'on a phone #main is what scrolls');
  assert.doesNotMatch(phone, /\.tbar \{[^}]*position: fixed/, 'the phone tab bar sits outside the scrolling area instead of being fixed to the window');
  assert.match(html, /<nav class="tbar glass" aria-label="Pages"><div class="tb-row" id="tb-row"><\/div><\/nav>/, 'the phone tab bar is filled from the sidebar’s own links, so the page list is written once');
});

test('Net worth is one page again: Accounts, then Cash flow, then Investments, each drawn in its own section', async () => {
  const html = fs.readFileSync(path.join(root, 'app', 'index.html'), 'utf8');
  assert.match(html, /data-page="networth"/, 'the sidebar, and so the phone tab bar, has Net worth');
  for (const gone of ['accounts', 'cashflow', 'investments']) assert.doesNotMatch(html, new RegExp(`data-page="${gone}"`), `${gone} is a section of Net worth, not its own entry`);
  const { R, on } = await shellOn('2026-12-10');
  await on('#networth');
  const page = R.shown('#view');
  const at = ['nw-accounts', 'nw-cashflow', 'nw-investments'].map(id => page.indexOf(`id="${id}"`));
  assert.ok(at.every(i => i >= 0) && at[0] < at[1] && at[1] < at[2], `the three sections, in order: ${at}`);
  assert.match(text(String(R.dom.getSel('#nw-body-accounts').innerHTML)), /Net worth/, 'Accounts draws its net worth hero');
  assert.ok(String(R.dom.getSel('#nw-body-cashflow').innerHTML).length > 200, 'Cash flow draws');
  assert.ok(String(R.dom.getSel('#nw-body-investments').innerHTML).length > 200, 'Investments draws');
  assert.strictEqual(R.dom.getSel('#nw-sub-cashflow').textContent, 'Checking and savings, day by day', 'each section keeps its own subtitle');
  assert.match(String(R.dom.getSel('#nw-acts-accounts').innerHTML), /data-refresh/, 'and its own buttons');
  await on('#cashflow/behind');
  assert.strictEqual(R.ctx.location.hash, '#networth/cashflow/behind');
  assert.match(text(String(R.dom.getSel('#nw-body-cashflow').innerHTML)), /so far/, 'an old Cash flow address opens its section on the tab it named');
});

test('pages move in when you arrive, never when they redraw with new data, and a redraw only marks the figures that changed', async () => {
  const { R, on } = await shellOn('2026-12-10');
  const M = R.ctx.Motion, entered = [], ticks = [];
  assert.ok(M && M.enter && M.ticked, 'the hub loads app/motion.js');
  const enter = M.enter, ticked = M.ticked;
  M.enter = (v, k) => { entered.push(k); return enter(v, k); };
  M.ticked = (v, before) => { ticks.push(before ? before.size : null); return ticked(v, before); };
  await on('#budget');
  await on('#plans');
  R.H.route(); await R.settle();
  await on('#plans/montreal');
  R.H.route(); await R.settle();
  assert.deepStrictEqual(entered, ['budget', 'plans', 'plans'], 'arriving on a page, or on a plan inside Plans, moves in; a redraw of the same page doesn\'t');
  assert.strictEqual(ticks.length, 2, 'each redraw compares its figures with what was on screen, to mark only the ones that changed');
  const css = fs.readFileSync(path.join(root, 'ui', 'pepper.css'), 'utf8');
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\*, \*::before, \*::after \{ transition: none !important; animation: none !important; \}/, 'and none of it runs for someone who asked for less motion');
  assert.match(fs.readFileSync(path.join(root, 'app', 'motion.js'), 'utf8'), /prefers-reduced-motion: reduce/, 'including the motion scripts drive');
});
