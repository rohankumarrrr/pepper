const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { run } = require('./helpers/hub.js');
const root = path.join(__dirname, '..');
const Demo = require(path.join(root, 'api', 'demo.js'));

const DAY = '2026-12-10';
async function hubOn(day, change) {
  const B = Demo.build(day), docs = {};
  if (change) change(B.docs);
  for (const [k, v] of Object.entries(B.docs)) docs[k] = typeof v === 'string' ? v : JSON.stringify(v);
  const R = await run(root, { seed: { docs, series: B.series }, now: Date.parse(`${day}T15:00:00`), quiet: true });
  await R.boot();
  const page = async hash => { R.ctx.location.hash = hash; R.H.route(); await R.settle(); return text(R.shown()); };
  const menu = q => { R.ctx.Kit.palette.open(q); return text(String(R.dom.getSel('.pal-list').innerHTML)); };
  return { R, B, page, menu };
}
const text = html => String(html).replace(/<span class="c">([^<]*)<\/span>/g, '$1').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, '\'').replace(/\s+/g, ' ');
const typed = (R, q) => { R.type('.pal-q', q); return text(String(R.dom.getSel('.pal-list').innerHTML)); };
function callsOf(api, name) {
  const was = api[name], seen = { n: 0 };
  api[name] = function (...a) { seen.n++; return was.apply(this, a); };
  return seen;
}
const rowOf = (R, pred) => +[...String(R.dom.getSel('.pal-list').innerHTML).matchAll(/data-i="(\d+)"[^]*?class="pal-n">([^<]*)</g)].find(m => pred(m[2].replace(/&amp;/g, '&')))[1];
const grab = (s, re, what) => { const m = re.exec(s); assert.ok(m, `${what} isn’t on its page`); return m; };

test('a budget line in the menu shows what Budget shows for it, and Enter opens that line on Budget', async () => {
  const { R, page, menu } = await hubOn(DAY);
  const html = (await page('#budget'), String(R.shown()));
  const [, left, of] = grab(html, /aria-label="Restaurants: (\$[\d,]+) left of (\$[\d,]+)"/, 'Restaurants');
  assert.match(menu('restaurants'), new RegExp(`Budget Restaurants of \\${of} · [^$]*\\$[\\d,]+ (?:under|ahead of pace|On pace)[^$]*\\${left} left`));
  await page('#home');
  menu('restaurants');
  R.ctx.Kit.palette.pick(0);
  assert.match(R.ctx.location.hash, /^#budget\/[\w-]+$/);
  await page(R.ctx.location.hash);
  assert.strictEqual(R.dom.getSel('#hub-insp-title').textContent, 'Restaurants', 'the line’s panel is open');
});

test('bills in the menu show their price and next date as Bills does, with the monthly total of the ones it finds', async () => {
  const { page, menu } = await hubOn(DAY);
  const bills = await page('#bills');
  const [, next, price] = grab(bills, /Netflix Monthly · (\w{3}, \w{3} \d+) Subscriptions Monthly \w{3}, \w{3} \d+ (\$[\d.,]+)/, 'Netflix');
  assert.ok(menu('netflix').includes(`Bills Netflix Monthly · next ${next} ${price}`), menu('netflix').slice(0, 120));
  const [, total] = grab(bills, /Bills \d+ bills? (\$[\d.,]+) a month/, 'the monthly total');
  assert.match(menu('bills'), new RegExp(`Bills \\d+ bills a month \\${total}`), 'every bill adds up to the Bills card’s total');
});

test('a plan, a part of one, an account, points, a credit, a fund and the tax year each show their page’s figure', async () => {
  const { R, page, menu } = await hubOn(DAY);
  const home = await page('#home');
  const [, firm, expected] = grab(home, /Montreal Trip · [^$]*(\$[\d,]+) of (\$[\d,]+) firm/, 'Montreal');
  assert.ok(menu('montreal').includes(`Montreal Trip · Jan 21–24 · of ${expected} ${firm} firm`), menu('montreal').slice(0, 120));
  assert.match(menu('flight'), /Plans Flight Montreal · Picked \$[\d,]+/);
  R.ctx.Kit.palette.pick(0);
  assert.match(R.ctx.location.hash, /^#plans\/montreal\/[\w-]+$/, 'a part opens on its plan');
  const due = grab(home, /Chase Sapphire Preferred: (\$[\d.,]+) due (\w{3} \d+)/, 'the Sapphire statement');
  const accounts = await page('#networth/accounts');
  const [, owed] = grab(accounts, /Chase Sapphire Preferred Credit card · [^−]*(−\$[\d,]+)/, 'the Sapphire balance');
  assert.ok(menu('sapphire').includes(`Chase Sapphire Preferred ${due[1]} statement due ${due[2]} ${owed}`), menu('sapphire').slice(0, 160));
  const [, pts] = grab(accounts, /Chase Ultimate Rewards [^]*?([\d,]+ pts)/, 'Ultimate Rewards');
  assert.ok(menu('ultimate').includes(pts));
  const [, credit] = grab(accounts, /Delta eCredit Travel by [^$]*(\$[\d.,]+)/, 'the Delta credit');
  assert.ok(menu('delta').includes(`Delta eCredit Travel by Jan 29, 2027 · Delta only ${credit}`));
  const [, vti] = grab(accounts, /VTI Vanguard Total Stock Market ETF Brokerage (\$[\d,]+)/, 'VTI');
  assert.ok(menu('vti').includes(`Vanguard Total Stock Market ETF VTI · Brokerage ${vti}`));
  const [, back] = grab(await page('#taxes'), /Coming back for 2026 (\$[\d.,]+)/, 'the refund');
  assert.ok(menu('refund').includes(`Coming back for 2026 Every return you file ${back}`));
});

test('a thing’s name searches only things: a date or an amount range narrows transactions and leaves the rest out', async () => {
  const { menu } = await hubOn(DAY);
  assert.ok(menu('netflix').includes('Bills Netflix'));
  const later = menu('netflix november');
  assert.ok(!later.includes('Bills') && later.includes('Transactions'), later.slice(0, 80));
});

test('a question in the menu gives the same answer as its plain words', async () => {
  const { menu } = await hubOn(DAY);
  const plain = menu('chipotle this year').replace(/^.*?Chipotle · /, ''), asked = menu('how much did i spend at chipotle this year?').replace(/^.*?Chipotle · /, '');
  assert.strictEqual(asked, plain);
  assert.match(plain, /^Jan 1 – Dec 31 \d+ · \$[\d.,]+ average/);
});

test('the empty menu shows what’s waiting as Home does, what’s to file, Add to Pepper, and this month’s top everyday merchants with Transactions’ figures', async () => {
  const { R, page, menu } = await hubOn(DAY);
  const home = await page('#home'), open = menu('');
  const [, toFile] = grab(home, /To file (\d+)/, 'To file');
  assert.ok(open.includes(`To file ${toFile} waiting for you`), open.slice(0, 200));
  assert.ok(open.includes('Add to Pepper'));
  for (const t of ['Chase Sapphire Preferred: $667.21 due Dec 19', 'Use your Delta eCredit by Jan 29, 2027: $312.40 left']) assert.ok(home.includes(t) && open.includes(`Waiting on you`) && open.includes(t), t);
  assert.ok(open.indexOf('Waiting on you') < open.indexOf('Actions'), 'what needs you comes before the actions');
  const top = grab(open, /Top this month (.+?) (\d+ · [^$]*\$[\d.,]+ average · last \w{3} \d+|1 · \w{3} \d+) (\$[\d.,]+)/, 'a top merchant');
  assert.ok(!/Parkside|Con ?Ed/i.test(open.slice(open.indexOf('Top this month'))), 'rent and utilities are bills, not everyday spending');
  R.ctx.Kit.palette.pick(rowOf(R, n => n === top[1]));
  const tx = await page('#transactions');
  assert.ok(tx.includes(`${top[2]} ${top[3]}`), `Transactions shows ${top[1]}’s ${top[2]} ${top[3]} too`);
});

test('an alert’s own step runs from the menu as it does from Home', async () => {
  const { R, page, menu } = await hubOn(DAY);
  await page('#home');
  assert.ok(menu('sapphire').includes('Paid: Chase Sapphire Preferred: $667.21 due Dec 19'));
  const before = R.log.length;
  R.ctx.Kit.palette.pick(rowOf(R, n => n.startsWith('Paid: ')));
  await R.settle();
  const put = R.log.slice(before).find(l => l.method === 'PUT' && l.key === 'profile/alerts');
  assert.ok(put && Object.keys(JSON.parse(put.body).dismissed).some(k => /sapphire/i.test(k)), 'the statement alert is put away, as Home’s Paid does');
});

test('recent searches stay in this browser, and demo mode never shows the real ones', async () => {
  const real = await hubOn(DAY);
  real.menu('chipotle');
  real.R.ctx.Kit.palette.pick(0);
  assert.match(real.menu(''), /^ ?Recent 1 chipotle /, 'a search that opened something comes back first');
  const B = Demo.build(DAY), docs = {};
  for (const [k, v] of Object.entries(B.docs)) docs[k] = typeof v === 'string' ? v : JSON.stringify(v);
  const R = await run(root, { seed: { docs, series: B.series }, now: Date.parse(`${DAY}T15:00:00`), quiet: true, cookie: 'pepper-demo=1' });
  await R.boot();
  R.ctx.localStorage.setItem('pepper-pal-recent', JSON.stringify(['your real bar']));
  R.ctx.Kit.palette.open('');
  assert.ok(!text(String(R.dom.getSel('.pal-list').innerHTML)).includes('your real bar'));
  R.ctx.Kit.palette.open('chipotle');
  R.ctx.Kit.palette.pick(0);
  assert.deepStrictEqual(JSON.parse(R.ctx.localStorage.getItem('pepper-pal-recent')), ['your real bar'], 'demo searches never land in the real list');
  assert.deepStrictEqual(JSON.parse(R.ctx.localStorage.getItem('pepper-pal-recent:demo')), ['chipotle']);
});

test('typing in the menu runs one search a letter and no model again, on a plan that fits and on one that overspends', async () => {
  const overspent = docs => {
    const p = docs['budgets/periods'].plan.periods.find(x => x.start <= DAY && x.end >= DAY), { budgets } = p.plans[p.plans.length - 1];
    p.cashGoal = null;
    for (const k of Object.keys(budgets)) budgets[k] *= 25;
  };
  for (const change of [null, overspent]) {
    const { R, menu } = await hubOn(DAY, change), runs = callsOf(R.ctx.Cashflow, 'compare'), searches = callsOf(R.ctx.Search, 'parse');
    menu('');
    assert.strictEqual(runs.n, 1, 'the alerts and the budget share one cash-flow run');
    for (const word of ['to file', 'groceries']) for (let k = 1; k <= word.length; k++) {
      const before = searches.n;
      typed(R, word.slice(0, k));
      assert.strictEqual(searches.n - before, 1, `“${word.slice(0, k)}”`);
    }
    assert.strictEqual(runs.n, 1, 'and typing runs it no more');
  }
});

test('an open menu shows a changed alert at the next letter: a new day, a failed bank check, a saved plan, one put away elsewhere', async () => {
  const { R, menu } = await hubOn(DAY), due = 'Chase Sapphire Preferred: $667.21 due Dec 19', home = R.ctx.Pages.home, { find } = home;
  let ctx = null;
  home.find = (c, Q) => { ctx = c; return find(c, Q); };
  menu('');
  assert.ok(typed(R, 'sapphire').includes(due) && typed(R, 'sapphire').includes('Due in 9 days'));
  const opened = ctx;

  R.setNow(Date.parse('2026-12-11T00:00:05'));
  assert.ok(typed(R, 'sapphir').includes('Due in 8 days'), 'a new day');

  R.H.S.pullError = 'First Bank is down.';
  assert.ok(typed(R, 'refresh').includes('First Bank is down.'), 'a failed bank check');
  R.H.S.pullError = null;
  assert.ok(!typed(R, 'refres').includes('First Bank is down.'), 'and one that works again');

  const book = () => /Montreal: book [^$]*by Dec 13/.test(typed(R, 'montreal'));
  assert.ok(!book());
  const trip = JSON.parse((await R.store.getDoc('expenses/montreal')).text);
  trip.plan.items.find(x => x.id === 'flights').bookBy = '2026-12-13';
  await R.store.putDoc('expenses/montreal', JSON.stringify(trip));
  await ctx.plannedCtx().afterSave('montreal');
  assert.ok(book(), 'a saved plan');

  const { id } = opened.alerts().find(a => /Sapphire/.test(a.title));
  await R.store.putDoc('profile/alerts', JSON.stringify({ dismissed: { [id]: '2026-12-11' } }));
  await R.H.loadAll();
  assert.ok(!typed(R, 'sapphire').includes(due), 'one put away elsewhere');
  assert.strictEqual(ctx, opened, 'all in the menu that was open from the start');
});
