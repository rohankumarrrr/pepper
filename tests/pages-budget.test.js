const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { run } = require('./helpers/hub.js');
const root = path.join(__dirname, '..');
const Demo = require(path.join(root, 'api', 'demo.js'));

const DAY = '2026-12-10';
async function shell(change = () => {}) {
  const B = Demo.build(DAY), docs = {};
  change(B.docs);
  for (const [k, v] of Object.entries(B.docs)) docs[k] = typeof v === 'string' ? v : JSON.stringify(v);
  const R = await run(root, { seed: { docs, series: B.series }, now: Date.parse(`${DAY}T15:00:00`), quiet: true });
  await R.boot();
  const page = R.ctx.Pages.budget, draw = page.render;
  let ctx = null;
  page.render = (el, c) => { ctx = c; return draw(el, c); };
  const on = async hash => { R.ctx.location.hash = hash; R.H.route(); await R.settle(); return String(R.dom.getSel('#view').innerHTML); };
  const state = () => { const s = ctx.summary(); return { s, A: s.A, T: R.ctx.Overview.todayView(s.A, DAY) }; };
  return { R, on, state, ctx: () => ctx };
}
const text = html => html.replace(/<span class="c">([^<]*)<\/span>/g, '$1').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const figAfter = (t, label) => (t.match(new RegExp(`${label}[^$−]*?(−?\\$[\\d,]+(?:\\.\\d\\d)?)`)) || [])[1];

test('Budget leads with Left to spend today, and its figures are the ones core works out', async () => {
  const { R, on, state } = await shell();
  const html = await on('#budget'), t = text(html), U = R.ctx.UI, { A, T } = state(), Tt = A.totals;
  assert.strictEqual(figAfter(t, 'Left to spend today'), U.money(T.leftToday, 2));
  assert.ok(t.includes(`${U.money(Tt.perDayFree, 2)} a day from here · ${A.after} days`), 'the per-day figure is the period’s');
  assert.ok(t.includes(`Spent in December ${U.money(Tt.spent, 0)} of ${U.money(Tt.budget, 0)}`));
  assert.ok(t.includes(`plan, ${U.money(Tt.expected, 0)} by today`));
  assert.strictEqual(figAfter(t, 'How it’s worked out'), U.money(T.projectedEnd, 0), 'Cash on Jan 1 is the Today view’s');
  assert.ok(t.includes(`${U.money(T.gap, 0)} above the goal`));
  assert.deepStrictEqual(R.log.filter(l => l.consoleError), []);
});

test('Where the number comes from adds up to the cent from the period’s own figures', async () => {
  const { R, on, state } = await shell();
  const t = text(await on('#budget')), U = R.ctx.UI, { A } = state(), Tt = A.totals;
  assert.strictEqual(figAfter(t, 'Cash today'), U.money(A.now.cash.total, 2));
  assert.ok(t.includes(`On its way ${U.signed(A.onTheWayNow, 2)}`));
  assert.ok(t.includes(`Cash goal for Jan 1 ${U.money(-A.goal, 2)}`));
  assert.ok(t.includes(`Reserved ${U.money(-A.reservesLeft, 2)}`));
  assert.ok(t.includes(`To spend ${U.money(A.now.replanPot, 2)}`));
  assert.ok(t.includes(`In the lines ${U.money(Tt.left, 2)}`) && t.includes(`Unassigned ${U.money(Tt.spare, 2)}`));
  assert.strictEqual(Math.round((A.now.cash.total + A.onTheWayNow - A.goal - A.reservesLeft) * 100) / 100, A.now.replanPot);
  assert.ok(t.includes(`less ${U.money(Tt.billsLeft, 2)} of bills still due`));
});

test('each line shows what it has left of its budget, with its pace in words', async () => {
  const { R, on, state } = await shell();
  const html = await on('#budget'), U = R.ctx.UI, { A } = state();
  const whole = v => U.money(v, Math.abs(v) < 1 ? 2 : 0);
  for (const l of A.lines.filter(x => x.active)) assert.ok(html.includes(`aria-label="${U.esc(l.label)}: ${whole(Math.abs(l.left))} ${l.left < -0.5 ? 'over' : 'left'} of ${whole(l.budget)}"`), l.label);
  const ahead = A.lines.filter(l => l.active && !l.billsTotal && R.ctx.BudgetPage.paceOf(l).cls === 'over');
  assert.ok(ahead.length && text(html).includes(`${ahead.length} ahead of pace`));
  for (const l of ahead) assert.ok(text(html).includes(`${U.money(l.pace, 0)} ahead of pace`), l.label);
});

test('money between two accounts as the period began has its own line, so the cash still adds up', async () => {
  const usual = (await shell()), was = (await usual.on('#budget'), usual.state().A.opening.cash);
  for (const [between, label] of [[300, 'On its way between your accounts'], [-300, 'In two of your accounts at once']]) {
    const { R, on, state } = await shell(docs => { for (const p of docs['budgets/periods'].plan.periods) if (p.opening) p.opening.betweenAccounts = between; });
    const t = text(await on('#budget')), U = R.ctx.UI, { A } = state(), O = A.opening, lines = O.rows.map(r => r.balance).concat(-O.pendingNet, between);
    assert.strictEqual(O.cash, Math.round((was + between) * 100) / 100);
    assert.strictEqual(U.money(lines.reduce((a, v) => a + v, 0), 2), U.money(O.cash, 2));
    assert.strictEqual(figAfter(t, label), U.money(between, 2));
  }
});

test('Home and Budget show the same Left to spend today and Cash on Jan 1', async () => {
  const { on } = await shell();
  const home = text(await on('#home')), budget = text(await on('#budget'));
  assert.strictEqual(figAfter(budget, 'Left to spend today'), figAfter(home, 'Left to spend today'));
  assert.strictEqual(figAfter(budget, 'How it’s worked out'), figAfter(home, 'How it’s worked out'));
});

test('every period opens, planned ones are marked, and New period sets one up', async () => {
  const { R, on } = await shell();
  const list = R.H.S.periods.plan.periods;
  assert.ok(list.some(p => p.virtual) && list.some(p => p.cashGoal == null));
  for (const p of list) {
    const t = text(await on(`#budget/${p.id}`));
    assert.ok(t.includes(p.cashGoal == null ? 'a spending plan, no cash goal' : 'ends with a cash goal'), p.id);
  }
  assert.ok(String(R.dom.getSel('#page-sub').innerHTML).includes('planned'), 'the switcher marks a planned period');
  const t = text(await on('#budget/new'));
  assert.ok(t.includes('When') && t.includes('Budgets') && t.includes('Big expenses and money coming in'));
  assert.ok(String(R.dom.getSel('#page-actions').innerHTML).includes('Save period'));
  assert.deepStrictEqual(R.log.filter(l => l.consoleError), []);
});

test('a re-plan from today saves the period and the page shows the new plan', async () => {
  const { R, on, state, ctx } = await shell();
  await on('#budget');
  const { s, A } = state(), bc = ctx().budgetCtx(), p = bc.doc.plan.periods.find(x => x.id === s.period.id);
  R.ctx.BudgetPage.edit(bc, E => E.replan(p, A));
  await R.settle();
  const put = R.log.filter(l => l.method === 'PUT' && l.key === 'budgets/periods').pop();
  assert.ok(put, 'the periods document was saved');
  const saved = JSON.parse(put.body).plan.periods.find(x => x.id === p.id);
  assert.deepStrictEqual(saved.plans.map(x => x.at), [p.start, DAY]);
  const t = text(await on('#budget')), U = R.ctx.UI, after = state();
  assert.ok(t.includes(`Dec 10 Re-planned ${U.money(after.A.current.basis.pot, 2)} to spend`), 'plan history shows the re-plan');
  assert.strictEqual(figAfter(t, 'Left to spend today'), U.money(after.T.leftToday, 2));
});

test('changing a line’s budget saves it and the line shows the new budget', async () => {
  const { R, on, state, ctx } = await shell();
  await on('#budget');
  const { s, A } = state(), bc = ctx().budgetCtx(), p = bc.doc.plan.periods.find(x => x.id === s.period.id), l = A.lines.find(x => x.key === 'clothes');
  R.ctx.BudgetPage.edit(bc, E => E.line(p, l, 150));
  await R.settle();
  assert.ok(R.log.some(x => x.method === 'PUT' && x.key === 'budgets/periods'));
  const html = await on('#budget'), now = state().A.lines.find(x => x.key === 'clothes');
  assert.strictEqual(now.budget, 150);
  assert.ok(html.includes(`aria-label="Shopping: ${R.ctx.UI.money(now.left, 0)} left of $150"`));
});

test('Spent so far stacks each line in its own colour under the plan, with a chip per line to filter', async () => {
  const { R, on, state } = await shell();
  await on('#budget');
  const { A } = state(), U = R.ctx.UI;
  const lines = A.lines.filter(l => l.active || Math.abs(l.spent) >= 0.005);
  const svg = String(R.dom.getSel('.b-chart').innerHTML), chips = String(R.dom.getSel('.b-chips').innerHTML);
  const bands = [...svg.matchAll(/<g class="mp-band" data-ck="([^"]+)"><path d="[^"]+" fill="([^"]+)"/g)].map(m => [m[1], m[2]]);
  assert.deepStrictEqual(bands.map(b => b[0]).sort(), lines.map(l => l.key).sort(), 'a band for every line');
  for (const [k, fill] of bands) assert.strictEqual(fill, U.hue(k), `${k} is drawn in its own colour`);
  assert.ok(/<path class="mp-plan"[^>]*stroke-dasharray/.test(svg), 'the plan is dashed');
  assert.ok(/<rect class="mp-future"[^>]*-hatch\)"/.test(svg), 'the rest of the period is hatched');
  for (const l of lines) assert.ok(text(chips).replace(/&amp;/g, '&').includes(`${l.label} ${U.money(l.spent, Math.abs(l.spent) < 1 && Math.abs(l.spent) >= 0.005 ? 2 : 0)}`), `${l.label} has a chip with what it spent`);
  assert.ok(/data-chip-all/.test(chips), 'and one chip for all of them');
});

test('after a re-plan, each line shows its spending against what the period’s starting plan gave it, the biggest overage first', async () => {
  const { R, on, state, ctx } = await shell();
  const U = R.ctx.UI, BP = R.ctx.BudgetPage;
  assert.ok(!text(await on('#budget')).includes('Against the starting plan'), 'with one plan, Categories already is the comparison');
  const { s, A } = state(), bc = ctx().budgetCtx(), p = bc.doc.plan.periods.find(x => x.id === s.period.id);
  BP.edit(bc, E => E.line(p, A.lines.find(l => l.key === 'wellness'), 20));
  await on('#budget');
  BP.edit(bc, E => E.replan(p, state().A));
  await on('#budget');
  BP.edit(bc, E => E.line(p, state().A.lines.find(l => l.key === 'clothes'), 150));
  const html = await on('#budget'), now = state().A, start = p.plans[0].budgets;
  assert.deepStrictEqual(p.plans.map(x => x.at), [p.start, DAY]);
  const card = (html.match(/<section class="card b-start"[\s\S]*?<\/section>/) || [''])[0], t = text(card);
  assert.ok(card, 'the card shows once the period has been re-planned');
  const whole = v => U.money(v, Math.abs(v) < 1 && Math.abs(v) >= 0.005 ? 2 : 0);
  const want = now.lines.map(l => ({ l, start: +start[l.key] || 0, over: Math.round((l.spent - (+start[l.key] || 0)) * 100) / 100 }))
    .filter(x => Math.abs(x.start) >= 0.005 || Math.abs(x.l.spent) >= 0.005).sort((a, b) => b.over - a.over);
  assert.ok(want[0].l.key === 'wellness' && want[0].over > 0.5, 'Health started with $20 and spent more');
  assert.deepStrictEqual([...card.matchAll(/data-line="([^"]+)"/g)].map(m => m[1]), want.map(x => x.l.key), 'every line, the biggest overage first');
  for (const { l, start: b, over } of want) {
    const word = Math.abs(over) <= 0.5 ? 'on plan' : over > 0 ? 'over' : 'under';
    assert.ok(card.includes(`aria-label="${U.esc(l.label)}: ${word === 'on plan' ? word : `${whole(Math.abs(over))} ${word}`}, started with ${whole(b)}"`), l.label);
  }
  assert.ok(card.includes(`<span class="cr-amt bad"><span class="dt-only">${whole(want[0].over)} over</span>`), 'an overage is in words, in the over colour');
  const shopping = (card.match(/<button[^>]*data-line="clothes"[\s\S]*?<\/button>/) || [''])[0];
  assert.ok(html.includes(`aria-label="Shopping: ${U.money(now.lines.find(l => l.key === 'clothes').left, 0)} left of $150"`), 'Categories has the newest plan’s $150');
  assert.ok(start.clothes !== 150 && shopping.includes(`<span class="of">of ${whole(start.clothes)}</span>`), 'the comparison keeps what Shopping started with');
  const budget = want.reduce((a, x) => a + x.start, 0), over = want.reduce((a, x) => a + x.l.spent, 0) - budget;
  assert.ok(t.includes(`Against the starting plan ${U.money(Math.abs(over), 2)} ${over > 0 ? 'over' : 'under'} the lines started with ${U.money(budget, 0)} on ${U.dateLabel(p.start)}`), t.slice(0, 200));
  assert.deepStrictEqual(R.log.filter(l => l.consoleError), []);
});
