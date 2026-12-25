const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { run } = require('./helpers/hub.js');
const root = path.join(__dirname, '..');
const Demo = require(path.join(root, 'api', 'demo.js'));
const X = require(path.join(root, 'core', 'expenses.js'));

const DAY = '2026-12-10';
async function nextOn(day) {
  const B = Demo.build(day), docs = {};
  for (const [k, v] of Object.entries(B.docs)) docs[k] = typeof v === 'string' ? v : JSON.stringify(v);
  const R = await run(root, { seed: { docs, series: B.series }, now: Date.parse(`${day}T15:00:00`), quiet: true });
  await R.boot();
  const on = async hash => { R.ctx.location.hash = hash; R.H.route(); await R.settle(); return String(R.dom.getSel('#view').innerHTML); };
  return { R, B, on };
}
const text = html => html.replace(/<span class="c">([^<]*)<\/span>/g, '$1').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, '\'').replace(/\s+/g, ' ');
const planOf = (B, id) => B.docs[`expenses/${id}`].plan;
const click = (R, data) => R.dom.getSel('#view').onclick({ target: { closest: sel => (sel === '.pl-page' ? {} : sel === '[data-pl]' ? { dataset: data, tagName: 'BUTTON' } : null) } });

test('Plans shows every live plan with what’s firm of what’s expected, as Expenses.summary works them out', async () => {
  const { R, B, on } = await nextOn(DAY);
  const U = R.ctx.UI, page = text(await on('#plans'));
  const ids = Object.keys(B.docs).filter(k => /^expenses\/[a-z0-9-]+$/.test(k)).map(k => k.slice(9)).filter(id => !planOf(B, id).archived);
  assert.ok(ids.length >= 3, 'the demo has plans');
  for (const id of ids) {
    const E = planOf(B, id), S = X.summary(E);
    assert.ok(page.includes(E.name), `${E.name} is listed`);
    if (E.kind === 'envelope') assert.ok(page.includes(`${U.money(S.expected, 0)} left of ${U.money(S.expected, 0)}`), `${E.name}: what’s left of what’s set aside`);
    else assert.ok(page.includes(`${U.money(S.firm, 0)} of ${U.money(S.expected, 0)} firm`), `${E.name}: ${U.money(S.firm, 0)} of ${U.money(S.expected, 0)} firm`);
  }
  assert.match(page, /plans on their dates/, 'the timeline card');
  assert.match(String(R.dom.getSel('#page-actions').innerHTML), /href="#plans\/new"[^>]*>.*New plan/, 'New plan is the page’s one primary');
  assert.match(page, /Delta eCredit .*Try on Montreal/, 'a credit that can pay Montreal’s flight offers to');
  assert.deepStrictEqual(R.log.filter(l => l.consoleError).map(l => l.consoleError), []);
});

test('a trip is a board: each column holds its parts and their total, and the header names the next step', async () => {
  const { R, B, on } = await nextOn(DAY);
  const U = R.ctx.UI, html = await on('#plans/montreal'), S = X.summary(planOf(B, 'montreal'));
  const sum = f => Math.round(S.items.filter(f).reduce((a, it) => a + it.amount, 0) * 100) / 100;
  const guesses = S.items.filter(it => it.stage === 'guess' || it.stage === 'options');
  assert.ok(html.includes(`aria-label="Guess, ${guesses.length} parts, ${U.money(sum(it => guesses.includes(it)))}"`), 'the Guess column');
  assert.ok(html.includes(`aria-label="Picked, 1 part, ${U.money(S.picked)}"`), 'the Picked column');
  for (const k of ['Idea', 'Booked', 'Paid']) assert.ok(html.includes(`aria-label="${k}, 0 parts, $0"`), `the ${k} column is empty`);
  assert.ok(text(html).includes(`${U.money(S.firm, 0)} of ${U.money(S.expected, 0)} firm`));
  const biggest = guesses.slice().sort((a, b) => b.amount - a.amount)[0];
  assert.ok(String(R.dom.getSel('#page-actions').innerHTML).includes(`Firm up ${biggest.name.replace(/&/g, '&amp;')}`), 'the one primary firms up the biggest guess');
  assert.match(text(html), /Delta eCredit can pay \$286/, 'the credit that can pay for the flight shows on its card');
});

test('a part with options opens as a sheet: the options side by side, the cheapest marked, and what picking one does', async () => {
  const { R, B, on } = await nextOn(DAY);
  const U = R.ctx.UI, E = planOf(B, 'first-apartment'), couch = E.items.find(it => it.id === 'couch');
  const page = text(await on('#plans/first-apartment/couch'));
  for (const o of couch.options) assert.ok(page.includes(o.title), `${o.title} is an option`);
  const cheapest = couch.options.slice().sort((a, b) => a.price - b.price)[0];
  const picked = JSON.parse(JSON.stringify(E)); picked.items.find(it => it.id === 'couch').pick = cheapest.id;
  assert.ok(page.includes(`Cheapest ${cheapest.title}`), 'the cheapest is marked');
  assert.ok(page.includes(`Picking ${cheapest.title}: ${E.name} goes from ${U.money(X.summary(E).expected, 0)} to ${U.money(X.summary(picked).expected, 0)}`), 'what picking it does to the plan');
  assert.ok(page.includes('Pick this one'));
});

test('ticking a picked part saves it booked and moves its card to Booked', async () => {
  const { R, on } = await nextOn(DAY);
  await on('#plans/montreal');
  click(R, { pl: 'tick', part: 'flights' });
  await R.settle();
  const put = R.log.filter(l => l.method === 'PUT' && l.key === 'expenses/montreal').pop();
  assert.ok(put, 'the plan is saved');
  const flight = JSON.parse(put.body).plan.items.find(it => it.id === 'flights');
  assert.deepStrictEqual(flight.paid, { amount: 286.4, date: DAY, by: 'you' });
  const html = await on('#plans/montreal');
  assert.ok(html.includes('aria-label="Booked, 1 part, $286.40"'), 'the flight is booked');
  assert.ok(html.includes('aria-label="Picked, 0 parts, $0"'));
});

test('an envelope shows what’s left of what’s set aside, and New plan asks for a name first', async () => {
  const { R, B, on } = await nextOn(DAY);
  const U = R.ctx.UI, E = planOf(B, 'gifts');
  assert.ok(text(await on('#plans/gifts')).includes(`${U.money(E.cap, 0)} left of ${U.money(E.cap, 0)}`));
  const form = text(await on('#plans/new'));
  for (const w of ['Trip', 'Project', 'Envelope', 'Name', 'Create']) assert.ok(form.includes(w), `New plan has ${w}`);
  assert.deepStrictEqual(R.log.filter(l => l.consoleError).map(l => l.consoleError), []);
});
