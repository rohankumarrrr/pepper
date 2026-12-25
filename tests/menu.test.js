const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { run } = require('./helpers/hub.js');
const root = path.join(__dirname, '..');
const Demo = require(path.join(root, 'api', 'demo.js'));

const DAY = '2026-12-10';
async function hubOn(day) {
  const B = Demo.build(day), docs = {};
  for (const [k, v] of Object.entries(B.docs)) docs[k] = typeof v === 'string' ? v : JSON.stringify(v);
  const R = await run(root, { seed: { docs, series: B.series }, now: Date.parse(`${day}T15:00:00`), quiet: true });
  await R.boot();
  const page = async hash => { R.ctx.location.hash = hash; R.H.route(); await R.settle(); return text(R.shown()); };
  const menu = q => { R.ctx.Kit.palette.open(q); return text(String(R.dom.getSel('.pal-list').innerHTML)); };
  return { R, B, page, menu };
}
const text = html => String(html).replace(/<span class="c">([^<]*)<\/span>/g, '$1').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, '\'').replace(/\s+/g, ' ');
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
