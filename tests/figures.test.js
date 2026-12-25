const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const any = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'length' ? 0 : k === Symbol.iterator ? [][Symbol.iterator].bind([]) : any()), apply: () => any(), set: () => true });
function loadHub() {
  const document = new Proxy({ querySelector: () => any(), querySelectorAll: () => [], getElementById: () => null, body: null }, { get: (t, k) => (k in t ? t[k] : any()) });
  const win = { document, console, Intl, Date, Math, JSON, setTimeout: () => 0, clearTimeout() {}, localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    location: { hostname: 'test', search: '', hash: '', pathname: '/', origin: 'http://test' }, navigator: { platform: '' } };
  for (const k of ['history', 'matchMedia', 'addEventListener', 'requestAnimationFrame', 'getComputedStyle', 'MutationObserver', 'ResizeObserver', 'IntersectionObserver', 'CustomEvent', 'Event', 'HTMLElement', 'URL', 'setInterval', 'clearInterval', 'postMessage', 'performance']) win[k] = any();
  const ctx = vm.createContext(win);
  ctx.window = ctx.self = ctx.parent = ctx;
  for (const f of ['ui/kit.js', 'ui/blocks.js', 'core/events.js', 'core/budget.js', 'core/overview.js', 'app/budget.js']) vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx, { filename: f });
  return ctx;
}

const TODAY = '2026-11-05';
const page = over => Object.assign({
  doc: { savedAt: 'x', plan: { periods: [{ id: 'p', label: 'Ten days', start: '2026-11-01', end: '2026-11-10', cashGoal: 2140,
    opening: { asOf: '2026-11-01', accounts: { checking: 3000, card: 0 } }, weights: { restaurants: 1, groceries: 1 },
    plans: [{ at: '2026-11-01', budgets: { restaurants: 300, groceries: 150, software: 400 } }] }] } },
  daily: [{ date: '2026-11-01', key: 'restaurants', amount: 100 }, { date: '2026-11-03', key: 'groceries', amount: 40 }, { date: TODAY, key: 'restaurants', amount: 22.5 }],
  balances: [{ date: TODAY, account: 'checking', balance: 2837.5 }, { date: TODAY, account: 'card', balance: 0 }],
  accounts: { accounts: [{ id: 'checking', name: 'Checking', bucket: 'cash' }, { id: 'card', name: 'Card', bucket: 'card' }] },
  categories: [['restaurants', 'Restaurants'], ['groceries', 'Groceries'], ['software', 'Software']],
  bills: [{ name: 'Design app', key: 'software', amount: 180, frequency: 'monthly', date: '2026-11-08' }],
  lastImport: { coverage: { transactionsThrough: TODAY } }, today: TODAY, events: [], deposits: [], transactions: [],
  put: async () => {}, setStatus() {},
}, over);

function replannedToday(H, ctx, after) {
  const s = H.BudgetPage.summary(ctx), plan = H.Budget.replan(s.A);
  ctx.doc.plan.periods[0].plans.push(plan);
  if (after) after(ctx);
  return H.BudgetPage.summary(ctx).A;
}
const card = (H, A) => { const T = H.Overview.todayView(A, TODAY); return { under: -T.pace, leftToday: T.leftToday, allowance: T.allowance }; };

test('on a re-plan’s first day, the Today card’s “under plan” is its “Left to spend today”', () => {
  const H = loadHub(), c = card(H, replannedToday(H, page()));
  assert.ok(c.leftToday > 0, JSON.stringify(c));
  assert.strictEqual(c.under, c.leftToday);
});

test('spending from before the re-plan that changed after it comes out of both', () => {
  const H = loadHub(), A = replannedToday(H, page(), ctx => { ctx.daily.find(r => r.date === '2026-11-03').amount += 6.4; });
  const c = card(H, A);
  assert.strictEqual(c.under, c.leftToday);
  assert.strictEqual(H.Overview.todayView(A, TODAY).late, 6.4, 'the tip added to Nov 3 since the re-plan');
});

test('a bill due today that hasn’t charged yet isn’t money under', () => {
  const bill = { name: 'Gym', key: 'groceries', amount: 19.5, frequency: 'monthly', date: TODAY, paid: false };
  const H = loadHub(), ctx = page({ bills: page().bills.concat([bill]) }), c = card(H, replannedToday(H, ctx));
  assert.strictEqual(c.under, c.leftToday);
});

const tx = (id, key, amount, name, date = TODAY) => ({ id, date, key, amount, name });
const gym = { name: 'Gym', key: 'groceries', amount: 19.5, frequency: 'monthly', date: TODAY };
const today = (H, ctx, after) => {
  const A = replannedToday(H, ctx, after), T = H.Overview.todayView(A, TODAY), SP = H.Overview.todaySpending(A, ctx.transactions, TODAY);
  return { under: -T.pace, leftToday: T.leftToday, spentToday: T.spentToday, counted: SP.counted, card: H.Overview.todayCard(T, SP) };
};
const addsUp = c => {
  for (const [k, v] of Object.entries(c.card)) if (k !== 'extra') assert.ok(v >= -0.005, `${k} is ${v}: the bar draws no negative part`);
  assert.strictEqual(c.card.left, c.leftToday, 'the card’s money less what it shows spent is Left to spend today');
  const drawn = Math.round((c.card.used + Math.max(0, c.card.allowance - c.card.used) + Math.max(0, c.card.extra)) * 100) / 100;
  assert.strictEqual(drawn, Math.max(c.card.money, c.card.used), 'the bar’s parts fill it exactly');
};

test('a refund today counts in Left to spend today as in “under plan”, and the card adds up', () => {
  const H = loadHub(), c = today(H, page({ daily: page().daily.concat([{ date: TODAY, key: 'groceries', amount: -31.47 }]), transactions: [tx('t1', 'restaurants', 22.5, 'Diner'), tx('t2', 'groceries', -31.47, 'Grocer refund')] }));
  assert.strictEqual(c.under, c.leftToday);
  assert.strictEqual(c.counted, c.spentToday, 'the card’s items add up to what Left to spend today takes off');
  addsUp(c);
});

test('a bill that charges less than its price gives today the difference, as “under plan” does', () => {
  const power = { name: 'Power Co', key: 'groceries', amount: 61.2, frequency: 'monthly', date: TODAY };
  const H = loadHub(), c = today(H, page({ bills: page().bills.concat([power]), daily: page().daily.concat([{ date: TODAY, key: 'groceries', amount: 55.1 }]), transactions: [tx('t1', 'restaurants', 22.5, 'Diner'), tx('t2', 'groceries', 55.1, 'Power Co')] }));
  assert.strictEqual(c.under, c.leftToday);
  assert.strictEqual(c.counted, c.spentToday);
  addsUp(c);
});

test('a refund on the line whose bill charged in full today counts whole, and the card adds up', () => {
  const H = loadHub(), c = today(H, page({ bills: page().bills.concat([gym]), daily: page().daily.concat([{ date: TODAY, key: 'groceries', amount: 19.5 - 31.47 }]), transactions: [tx('t1', 'restaurants', 22.5, 'Diner'), tx('t2', 'groceries', -31.47, 'Grocer refund'), tx('t3', 'groceries', 19.5, 'Gym')] }));
  assert.strictEqual(c.under, c.leftToday);
  assert.strictEqual(c.counted, c.spentToday);
  addsUp(c);
});

test('a refund smaller than the bill that charged on its line today counts too', () => {
  const H = loadHub(), c = today(H, page({ bills: page().bills.concat([gym]), daily: page().daily.concat([{ date: TODAY, key: 'groceries', amount: 19.5 - 5 }]), transactions: [tx('t1', 'restaurants', 22.5, 'Diner'), tx('t2', 'groceries', -5, 'Grocer refund'), tx('t3', 'groceries', 19.5, 'Gym')] }));
  assert.strictEqual(c.under, c.leftToday);
  assert.strictEqual(c.counted, c.spentToday);
  addsUp(c);
});

test('a planned part marked bought today, with no charge of its own today, leaves today’s money as it was', () => {
  const H = loadHub(), make = () => { const c = page({ transactions: [tx('t1', 'restaurants', 22.5, 'Diner')] }); c.doc.plan.periods[0].reserves = [{ id: 'shed', label: 'Shed', date: '2026-11-08', total: 300, spentBefore: 0, match: [], purchases: [] }]; return c; };
  const mark = ctx => { ctx.doc.plan.periods[0].reserves[0].purchases = [{ date: TODAY, key: 'groceries', amount: 120 }]; };
  const before = today(H, make());
  assert.strictEqual(today(H, make(), mark).leftToday, before.leftToday, 'its charge hasn’t landed');
  const yesterday = make(); yesterday.daily.push({ date: '2026-11-04', key: 'groceries', amount: 120 }); yesterday.transactions.push(tx('t9', 'groceries', 120, 'Shed', '2026-11-04'));
  assert.strictEqual(today(H, yesterday, mark).leftToday, today(H, (() => { const c = make(); c.daily.push({ date: '2026-11-04', key: 'groceries', amount: 120 }); return c; })()).leftToday, 'its charge landed yesterday');
  addsUp(today(H, make(), mark));
});

test('a refund the feed hasn’t itemized yet still adds up on the card, as money back', () => {
  const H = loadHub(), c = today(H, page({ daily: page().daily.concat([{ date: TODAY, key: 'groceries', amount: -31.47 }]), transactions: [tx('t1', 'restaurants', 22.5, 'Diner')] }));
  assert.strictEqual(c.under, c.leftToday);
  assert.strictEqual(c.card.unitemized, 31.47);
  addsUp(c);
});

test('on a re-plan’s first day the Budget page’s “under” is its “Left to spend today”, and its one per-day figure is the period’s, over the days after today', async () => {
  const Demo = require(path.join(root, 'api', 'demo.js')), { run } = require('./helpers/hub.js'), day = '2026-12-10';
  const B = Demo.build(day), docs = {};
  for (const [k, v] of Object.entries(B.docs)) docs[k] = typeof v === 'string' ? v : JSON.stringify(v);
  const R = await run(root, { seed: { docs, series: B.series }, now: Date.parse(`${day}T15:00:00`), quiet: true });
  await R.boot();
  const page = R.ctx.Pages.budget, draw = page.render; let ctx = null;
  page.render = (el, c) => { ctx = c; return draw(el, c); };
  const show = async () => { R.ctx.location.hash = '#budget'; R.H.route(); await R.settle(); return String(R.dom.getSel('#view').innerHTML).replace(/<span class="c">([^<]*)<\/span>/g, '$1').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '); };
  const perDay = (t, A) => {
    const U = R.ctx.UI, rates = [...t.matchAll(/(−?\$[\d,]+\.\d\d) a day/g)].map(m => m[1]), spans = [...t.matchAll(/a day from here · (\d+) days?/g)].map(m => +m[1]);
    assert.deepStrictEqual([...new Set(rates)], [U.money(A.totals.perDayFree, 2)], 'no other per-day figure (the cash total over days counting today, bills left in)');
    assert.deepStrictEqual([...new Set(spans)], [A.after], 'the days after today, not counting it');
  };
  perDay(await show(), ctx.summary().A);
  const s = ctx.summary(), bc = ctx.budgetCtx(), p = bc.doc.plan.periods.find(x => x.id === s.period.id);
  R.ctx.BudgetPage.edit(bc, E => E.replan(p, s.A));
  await R.settle();
  const t = await show(), A = ctx.summary().A, T = R.ctx.Overview.todayView(A, day);
  const left = +(t.match(/Left to spend today[^$−]*?\$([\d,]+\.\d\d)/) || [])[1].replace(/,/g, ''), under = +(t.match(/\$([\d,]+) under since/) || [])[1].replace(/,/g, '');
  assert.strictEqual(left, T.leftToday);
  assert.strictEqual(under, Math.round(T.leftToday), 'under plan, to the dollar, is Left to spend today');
  perDay(t, A);
});

test('Home’s alert and the simulation name one day to have the money in checking ', async () => {
  const Demo = require(path.join(root, 'api', 'demo.js')), { run } = require('./helpers/hub.js');
  const B = Demo.build('2026-12-10'), docs = {};
  for (const [k, v] of Object.entries(B.docs)) docs[k] = typeof v === 'string' ? v : JSON.stringify(v);
  const R = await run(root, { seed: { docs, series: B.series }, now: Date.parse('2026-12-10T15:00:00'), quiet: true });
  await R.boot();
  const on = async hash => { R.ctx.location.hash = hash; R.H.route(); await R.settle(); return String(R.dom.getSel('#view').innerHTML).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '); };
  const alert = (await on('#home')).match(/Line up \$([\d,]+) (?:in checking )?by (\w+ \d+)/);
  const sim = (await on(`#sim/${Demo.FLOW_ID}`)).match(/To line up \$\s*([\d,]+) in checking by (\w+ \d+)/);
  assert.ok(alert && sim, `alert: ${alert && alert[0]}; simulation: ${sim && sim[0]}`);
  assert.deepStrictEqual([alert[1], alert[2]], [sim[1], sim[2]]);
  const MCP = require(path.join(root, 'api', 'mcp.js')), entry = MCP.calendarOf(await MCP.stateOf(docs, B.series, '2026-12-10')).items.find(i => /^alert-cashflow/.test(i.uid));
  const day = new Date(entry.start + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  assert.strictEqual(day, sim[2], 'the calendar feed puts the alert on that day too');
});
