const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { run } = require('./helpers/hub.js');
const root = path.join(__dirname, '..');
const Demo = require(path.join(root, 'api', 'demo.js'));
const Budget = require(path.join(root, 'core', 'budget.js'));

const DAY = '2026-12-10';
async function activity(W) {
  const B = Demo.build(DAY), docs = {};
  for (const [k, v] of Object.entries(B.docs)) docs[k] = typeof v === 'string' ? v : JSON.stringify(v);
  const fetch = (url, o, resp) => (url === '/api/writes' ? resp(200, W, 'application/json') : undefined);
  const R = await run(root, { seed: { docs, series: B.series }, now: Date.parse(`${DAY}T15:00:00`), quiet: true, fetch });
  await R.boot();
  const on = async hash => { R.ctx.location.hash = hash; R.H.route(); await R.settle(); return String(R.dom.getSel('#view').innerHTML); };
  return { R, on };
}
const text = html => html.replace(/<span class="c">([^<]*)<\/span>/g, '$1').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const count = (s, needle) => s.split(needle).length - 1;

test('Activity shows the waiting proposal with the bill’s price change worked out from the bills list', async () => {
  const W = Demo.writes(DAY), { R, on } = await activity(W);
  const html = await on('#activity'), words = text(html), U = R.ctx.UI;
  const p = W.pending[0], bill = R.H.S.bills.find(b => b.id === p.args.bill);
  const total = R.H.S.bills.reduce((s, b) => s + Budget.billMonthly(b), 0);
  const next = Budget.billDates(bill, U.addDays(DAY, 1), U.addDays(DAY, 800))[0];
  assert.ok(words.includes(`Waiting on you ${W.pending.length} ${p.app} proposed this`), words.slice(0, 200));
  assert.ok(words.includes(p.title) && words.includes(p.args.why), 'the title and the agent’s reason');
  assert.ok(words.includes(`${bill.name} Subscriptions · monthly ${U.money(bill.amount, 2)} ${U.money(p.args.amount, 2)}`), 'the bill goes from its listed price to the proposed one');
  assert.ok(words.includes(`the next bill, ${U.dateLabel(next)}`), `applies from ${next}`);
  assert.ok(words.includes(`${U.money(total, 2)} ${U.money(total - bill.amount + p.args.amount, 2)}`), 'bills each month before and after');
  assert.strictEqual(count(html, 'btn pri'), 1, 'Apply is the page’s one primary');
  assert.ok(html.includes(`data-ag="proposals/${p.id}/apply"`) && html.includes(`data-ag="proposals/${p.id}/discard"`));
  assert.ok(html.includes('href="#bills"'), 'a price change links to Bills');
  for (const c of W.changes) {
    assert.ok(words.includes(c.title), c.title);
    assert.ok(html.includes(`data-ag="changes/${c.id}/undo"`), `${c.title} can be undone`);
  }
  assert.strictEqual(String(R.dom.getSel('#ct-act').textContent), String(W.pending.length), 'the sidebar counts what waits');
  assert.ok(text(String(R.dom.getSel('#page-sub').innerHTML)).includes(`All Waiting ${W.pending.length} Changes ${W.changes.length}`), 'the switcher counts each view');
  assert.deepStrictEqual(R.log.filter(l => l.consoleError).map(l => l.consoleError), []);
});

test('Activity’s switcher shows only what waits, or only what changed', async () => {
  const W = Demo.writes(DAY), { on } = await activity(W);
  const waiting = text(await on('#activity/waiting')), changes = text(await on('#activity/changes'));
  assert.ok(waiting.includes(W.pending[0].title) && !waiting.includes(W.changes[0].title), 'Waiting');
  assert.ok(changes.includes(W.changes[0].title) && !changes.includes(W.pending[0].title), 'Changes');
});

test('Once decided, a proposal leaves Waiting: its change shows undone, and one that couldn’t apply says why', async () => {
  const W = Demo.writes(DAY), at = new Date(Date.parse(`${DAY}T14:00:00`)).toISOString(), p = W.pending.pop();
  W.decided.push(Object.assign({}, p, { status: 'applied', decided_at: at }), { id: 'dmp2', at, decided_at: at, app: 'Claude', tool: 'edit_budget', title: 'Re-plan December', status: 'failed', result: 'The period changed since.' });
  W.changes.unshift({ id: 'dmp1c', at, app: p.app, tool: p.tool, title: p.title, proposal: p.id, undone_at: at });
  const { R, on } = await activity(W), html = await on('#activity'), words = text(html);
  assert.ok(words.includes('Nothing waiting'), 'the waiting list is empty');
  assert.ok(words.includes(`${p.title} ${p.app} · `) && words.includes('you applied it') && words.includes('undone'), 'the applied change, undone');
  assert.ok(!html.includes('data-ag="changes/dmp1c/undo"'), 'an undone change has no Undo');
  assert.ok(words.includes('Re-plan December Claude · The period changed since. couldn’t apply'), 'a failed proposal says why');
  assert.ok(!html.includes('btn pri'), 'nothing to apply, so no primary');
  assert.strictEqual(R.dom.getSel('#ct-act').hidden, true, 'the sidebar count goes');
});
