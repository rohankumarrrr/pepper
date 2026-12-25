const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { run } = require('./helpers/hub.js');
const root = path.join(__dirname, '..');
const Demo = require(path.join(root, 'api', 'demo.js'));
const OV = require(path.join(root, 'core', 'overview.js'));

const DAY = '2026-12-10';
async function nextOn(day, tweak) {
  const B = Demo.build(day), docs = {};
  if (tweak) tweak(B);
  for (const [k, v] of Object.entries(B.docs)) docs[k] = typeof v === 'string' ? v : JSON.stringify(v);
  const R = await run(root, { seed: { docs, series: B.series }, now: Date.parse(`${day}T15:00:00`), quiet: true });
  await R.boot();
  const on = async hash => { R.ctx.location.hash = hash; R.H.route(); await R.settle(); return String(R.dom.getSel('#view').innerHTML); };
  return { R, B, on };
}
const text = html => html.replace(/<span class="c">([^<]*)<\/span>/g, '$1').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');

test('Transactions groups this month by day, each day’s total and every charge from the feed', async () => {
  const { R, B, on } = await nextOn(DAY);
  const page = text(await on('#transactions')), U = R.ctx.UI;
  const month = B.series.transactions.filter(t => t.date.slice(0, 7) === DAY.slice(0, 7) && t.date <= DAY);
  const days = [...new Set(month.map(t => t.date))].sort().reverse().slice(0, 6);
  for (const d of days) {
    const rows = month.filter(t => t.date === d), total = rows.reduce((s, t) => s + t.amount, 0);
    assert.ok(page.includes(`${U.dateLabel(d)} ${U.money(total, 2)}`), `${d} shows its total ${U.money(total, 2)}`);
    for (const t of rows) assert.ok(page.includes(`${OV.merchantName(t.name)}`) && page.includes(U.money(t.amount, 2)), `${t.name} on ${d}`);
  }
  assert.ok(page.includes('Today Thursday, Dec 10 $0.00 Nothing yet today.'), 'today shows even with nothing spent');
  assert.deepStrictEqual(R.log.filter(l => l.consoleError).map(l => l.consoleError), []);
});

test('To file counts Pepper’s open questions, shows its guess with a tick, and the inspector files under it', async () => {
  const { R, B, on } = await nextOn(DAY);
  const review = B.docs['imports/review'], ask = review.ask, labels = Object.fromEntries(review.lines);
  const page = text(await on('#transactions'));
  assert.ok(page.includes(`To file ${ask.length}`), 'the switcher counts what’s left to file');
  assert.ok(page.includes(`Pepper isn’t sure about ${ask.length}.`));
  const html = await on('#transactions');
  for (const r of ask) assert.ok(html.includes(`aria-label="Keep ${OV.merchantName(r.name)} in ${labels[r.suggest].replace(/&/g, '&amp;')}"`), `${r.name} has a tick`);
  await on(`#transactions/${ask[0].id}`);
  const panel = text(String(R.dom.getSel('#hub-insp-body').innerHTML));
  assert.ok(panel.includes(`1 of ${ask.length} to file`), panel.slice(0, 120));
  assert.ok(panel.includes(`File under ${labels[ask[0].suggest]}`), 'the one primary files under Pepper’s guess');
  assert.ok(panel.includes(R.ctx.UI.money(ask[0].amount, 2)));
});

test('a filed answer leaves To file and shows under its line on Transactions', async () => {
  const { R, B, on } = await nextOn(DAY);
  const review = B.docs['imports/review'], [first, ...rest] = review.ask;
  await R.ctx.ReviewCard.save(first, 'clothes');
  await R.H.loadAll();
  const page = text(await on('#transactions'));
  assert.ok(page.includes(`To file ${rest.length}`), 'one fewer to file');
  const html = await on('#transactions/' + first.id);
  assert.ok(!html.includes(`data-keep="${first.id}"`), 'its tick is gone');
  const panel = String(R.dom.getSel('#hub-insp-body').innerHTML);
  assert.match(panel, /<option value="clothes" selected>Shopping<\/option>/, 'the inspector shows it filed under Shopping, still changeable');
});

test('the filter bar holds the same controls on All, To file and a search, and where dates don’t narrow the list its date control stays in place at All dates', async () => {
  const { R, on } = await nextOn(DAY);
  const barOf = html => html.slice(html.indexOf('<div class="tx-bar">'), html.indexOf('<div class="tx-list"'));
  const controls = bar => [...bar.matchAll(/<(?:input|select|button)\b[^>]*?(?:id|data-show)="([^"]+)"/g)].map(m => m[1]);
  const months = bar => [...bar.matchAll(/<option value="(\d{4}-\d\d)"/g)].map(m => m[1]);
  const dates = bar => /<select id="tx-month"([^>]*)>.*?<option value="[^"]*" selected>([^<]*)</s.exec(bar).slice(1);
  const all = barOf(await on('#transactions'));
  R.ctx.Kit.palette.open('to file');
  R.ctx.Kit.palette.pick(+/data-i="(\d+)"[^]*?class="pal-n">To file</.exec(String(R.dom.getSel('.pal-list').innerHTML))[1]);
  const file = barOf(await on('#transactions'));
  assert.match(file, /aria-selected="true" data-show="file"/, 'the menu opened To file');
  R.ctx.Kit.palette.open('chipotle');
  R.ctx.Kit.palette.pick(0);
  const search = barOf(await on('#transactions'));
  assert.match(search, /id="tx-q"[^>]*value="chipotle"/, 'the menu opened a search');
  assert.deepStrictEqual(controls(all), ['tx-q', 'all', 'file', 'pending', 'tx-acct', 'tx-cat', 'tx-month']);
  for (const [name, bar] of Object.entries({ all, file, search })) {
    assert.doesNotMatch(bar, /\shidden[\s>=]/, `nothing in the bar is hidden on ${name}`);
    assert.deepStrictEqual(controls(bar), controls(all), `${name} has every control, in order`);
    assert.deepStrictEqual(months(bar), months(all), `${name} offers the same months, so the date control keeps its width`);
  }
  assert.deepStrictEqual(dates(all), ['', R.ctx.UI.span('2026-12-01', DAY) + ', 2026'], 'All narrows to this month');
  assert.deepStrictEqual(dates(file), [' disabled', 'All dates'], 'To file shows every date');
  assert.deepStrictEqual(dates(search), [' disabled', 'All dates'], 'a search looks across every date');
});

test('earlier days and months stay reachable from the list', async () => {
  const { R, on } = await nextOn(DAY);
  const html = await on('#transactions');
  assert.ok(html.includes('<option value="2026-11">November 2026</option>'), 'earlier months are a pick away');
  assert.ok(html.includes(`Show ${R.ctx.UI.span('2026-12-01', '2026-12-03')}`), 'the rest of the month is one tap');
});

const panelOf = R => String(R.dom.getSel('#hub-insp-body').innerHTML);
const selected = html => [...html.matchAll(/<option value="([^"]*)" selected/g)].map(m => m[1]);
const pickIn = (R, value) => R.dom.getSel('#hub-insp-body').onchange({ target: { id: 'ti-cat', value } });

test('a points credit waiting to be filed says what it is and starts on no line', async () => {
  const { R, B, on } = await nextOn(DAY, B => { Object.assign(B.docs['imports/review'].ask[0], { why: 'points', suggest: null }); });
  const credit = B.docs['imports/review'].ask[0];
  await on(`#transactions/${credit.id}`);
  const panel = panelOf(R);
  assert.match(text(panel), /A points credit: yours to file/);
  assert.deepStrictEqual(selected(panel), [''], 'no line is picked for it');
  assert.match(panel, /data-file disabled>File</, 'File waits for a line');
  assert.ok(!panel.includes('Pepper’s guess'), 'and Pepper claims no guess');
});

test('a row Pepper filed to a trip shows that trip as its line, though the trip isn’t one of the usual lines', async () => {
  const { R, B, on } = await nextOn(DAY, B => {
    const f = B.docs['imports/review'].filed[0];
    f.key = 'events/Lisbon';
    B.series.transactions.find(t => t.id === f.id).key = 'events/Lisbon';
  });
  const f = B.docs['imports/review'].filed[0];
  assert.ok(!(B.docs['imports/review'].events || []).includes('events/Lisbon'));
  await on(`#transactions/${f.id}`);
  const panel = panelOf(R);
  assert.deepStrictEqual(selected(panel), ['events/Lisbon']);
  assert.strictEqual((panel.match(/value="events\/Lisbon"/g) || []).length, 1, 'offered once');
  await on(`#transactions/${B.docs['imports/review'].filed[1].id}`);
  assert.ok(!panelOf(R).includes('value="events/Lisbon"'), 'only on its own row');
});

test('a line picked in the inspector stays picked through a redraw and after filing another charge', async () => {
  const { R, B, on } = await nextOn(DAY);
  const [a, b] = B.docs['imports/review'].ask;
  await on(`#transactions/${b.id}`);
  pickIn(R, 'restaurants');
  await R.H.loadAll(); R.H.route(); await R.settle();
  assert.deepStrictEqual(selected(panelOf(R)), ['restaurants'], 'a live reload keeps the pick');
  assert.match(text(panelOf(R)), /File under Restaurants/);
  await R.ctx.ReviewCard.save(a, a.suggest);
  await R.H.loadAll(); await on(`#transactions/${b.id}`);
  assert.deepStrictEqual(selected(panelOf(R)), ['restaurants'], `${b.name} keeps Restaurants after ${a.name} is filed`);
});

test('a kept pick that’s no longer offered gives way to Pepper’s guess, so File never saves a line nobody picked', async () => {
  const { R, B, on } = await nextOn(DAY);
  const b = B.docs['imports/review'].ask[1];
  await on(`#transactions/${b.id}`);
  pickIn(R, 'events/Nowhere');
  R.H.route(); await R.settle();
  assert.deepStrictEqual(selected(panelOf(R)), [b.suggest]);
});

test('filing two charges at once keeps both: each save reads the answers the one before it wrote', async () => {
  const { R, B } = await nextOn(DAY);
  const [a, b] = B.docs['imports/review'].ask;
  await Promise.all([R.ctx.ReviewCard.save(a, 'rent'), R.ctx.ReviewCard.save(b, 'restaurants')]);
  const saved = JSON.parse(R.store.docs.get('budgets/txn-overrides').text).overrides;
  assert.deepStrictEqual([saved[a.id] && saved[a.id].key, saved[b.id] && saved[b.id].key], ['rent', 'restaurants']);
});

test('a pick left in a closed inspector stays in the inspector: the row and its tick keep Pepper’s guess, as Home does', async () => {
  const { R, B, on } = await nextOn(DAY);
  const b = B.docs['imports/review'].ask.find(r => r.suggest === 'clothes');
  await on(`#transactions/${b.id}`);
  pickIn(R, 'restaurants');
  R.H.S.view = null;
  const list = text(await on('#transactions'));
  assert.ok(list.includes('Keep Zara Usa in Shopping') || /Keep [^"]* in Shopping/.test(String(R.dom.getSel('#view').innerHTML)), 'the row\'s tick keeps Pepper\'s guess');
  assert.ok(!/Keep [^"]* in Restaurants/.test(String(R.dom.getSel('#view').innerHTML)), 'the pick isn\'t shown as Pepper\'s guess');
  assert.match(text(await on('#home')), /ZARA USA Shopping\?/);
});

test('a charge from a merchant Pepper has a logo for shows it, from Pepper\'s own address, over its category icon; the rest keep the icon', async () => {
  const B0 = Demo.build(DAY), month = B0.series.transactions.filter(t => t.date.slice(0, 7) === DAY.slice(0, 7) && t.date <= DAY);
  const withLogo = month.filter(t => /^[\w .-]+$/.test(OV.merchantName(t.name))).sort((a, b) => b.date.localeCompare(a.date))[0];
  const key = 'abcdef0123456789';
  const { on } = await nextOn(DAY, B => { B.docs['imports/logos'] = { at: `${DAY}T12:00:00Z`, names: { [OV.logoName(withLogo.name)]: key }, urls: { [key]: 'https://plaid-merchant-logos.plaid.com/x.png' } }; });
  const html = await on('#transactions');
  const rowOf = name => html.split('<div class="tx').find(r => r.includes(`>${OV.merchantName(name)}</a>`)) || '';
  assert.match(rowOf(withLogo.name), new RegExp(`<span class="circ has-logo"[^>]*><img src="/logo/${key}" alt="" loading="lazy"`), `${withLogo.name} shows its logo from /logo/`);
  assert.doesNotMatch(html, /plaid\.com/, 'the page never loads a logo from anyone else');
  const rows = html.split('<div class="tx').slice(1), lit = rows.filter(r => r.includes('<img'));
  assert.ok(lit.length && lit.every(r => r.includes(`>${OV.merchantName(withLogo.name)}</a>`)), 'only that merchant\'s rows have a logo');
  assert.ok(rows.length > lit.length, 'the rest keep their category icon');
});

const menuOf = R => String(R.dom.getSel('.pal-list').innerHTML);
const subsOf = html => [...html.matchAll(/class="pal-s">([^<]*)</g)].map(m => m[1].replace(/&amp;/g, '&'));
const tallyOf = (U, rows) => {
  const total = Math.round(rows.reduce((s, t) => s + t.amount, 0) * 100) / 100, last = rows.map(t => t.date).sort().pop();
  return { total: U.money(total, 2), line: rows.length === 1 ? `1 · ${U.dateLabel(last)}` : `${rows.length} · ${U.money(Math.round(total / rows.length * 100) / 100, 2)} average · last ${U.dateLabel(last)}` };
};

test('the menu lists a merchant’s transactions newest first under their count, total, average and last date, and Enter opens Transactions with the same figures', async () => {
  const { R, B, on } = await nextOn(DAY);
  await on('#home');
  const U = R.ctx.UI, accts = Object.fromEntries(B.docs['profile/accounts'].accounts.map(a => [a.id, a.name]));
  const rows = B.series.transactions.filter(t => /chipotle/i.test(t.name)).sort((a, b) => (a.date < b.date ? 1 : -1)), want = tallyOf(U, rows);
  assert.ok(rows.length > 5, 'the demo has enough Chipotle to page');
  R.ctx.Kit.palette.open('chipotle');
  const html = menuOf(R), menu = text(html);
  assert.ok(menu.includes(`Chipotle ${want.line} See all ${want.total}`), menu.slice(0, 240));
  assert.deepStrictEqual(subsOf(html).slice(1), rows.slice(0, 5).map(t => `${U.dateLabel(t.date)} · Restaurants · ${accts[t.account]}`), 'the five newest, each with its date, line and card');
  R.ctx.Kit.palette.pick(0);
  assert.strictEqual(R.ctx.location.hash, '#transactions');
  const page = text(await on('#transactions'));
  assert.ok(page.includes(`${want.line} ${want.total}`), 'Transactions shows the menu’s count, average, last date and total');
  assert.ok(!page.includes('Sweetgreen'), 'and only that merchant’s rows');
  R.ctx.Kit.palette.open('chipotle');
  R.ctx.Kit.palette.pick(1);
  assert.strictEqual(R.ctx.location.hash, `#transactions/${rows[0].id}`, 'a row opens that transaction');
});

test('the menu finds a charge by its amount, and a merchant in a month with that month’s total', async () => {
  const { R, B, on } = await nextOn(DAY);
  await on('#home');
  const U = R.ctx.UI, T = B.series.transactions, amount = Math.abs(T.find(t => /uber/i.test(t.name)).amount).toFixed(2);
  const same = T.filter(t => Math.abs(t.amount).toFixed(2) === amount);
  R.ctx.Kit.palette.open(amount);
  assert.ok(text(menuOf(R)).includes(`“${amount}” ${tallyOf(U, same).line}`), `every charge of $${amount}`);
  const nov = T.filter(t => /uber/i.test(t.name) && t.date.slice(0, 7) === '2026-11');
  assert.ok(nov.length > 1);
  R.ctx.Kit.palette.open('uber november');
  const want = tallyOf(U, nov);
  assert.ok(text(menuOf(R)).includes(`Uber · Nov 1–30 ${want.line} See all ${want.total}`), text(menuOf(R)).slice(0, 200));
  R.ctx.Kit.palette.pick(0);
  assert.ok(text(await on('#transactions')).includes(`${want.line} ${want.total}`), 'Transactions reads the month from the same words');
});

test('a merchant name from the bank feed shows in the menu as text, never as markup', async () => {
  const { R, on } = await nextOn(DAY, B => B.series.transactions.push({ id: 'evil1', date: '2026-12-09', key: 'restaurants', amount: 9.99, name: '<img src=x onerror=alert(1)>BURGER BARN', account: 'chase-sapphire', pending: false }));
  await on('#home');
  R.ctx.Kit.palette.open('burger barn');
  const html = menuOf(R);
  assert.ok(html.includes('&lt;img Src=x Onerror=alert(1)&gt;burger Barn'), html.slice(0, 400));
  assert.ok(!/<img[^>]*onerror/i.test(html), 'no tag from the feed reaches the menu');
});

test('a logo that loads fills its tile whole, and one that is mostly see-through sits on a white plate so a dark mark still shows on a dark row', async () => {
  const { R } = await nextOn(DAY);
  const real = R.dom.document.createElement;
  const loads = (src, solidShare) => {
    const n = 16 * 16, data = new Uint8ClampedArray(n * 4);
    for (let i = 0; i < Math.round(n * solidShare); i++) data[i * 4 + 3] = 255;
    const canvas = solidShare == null ? () => { throw new Error('no canvas'); } : () => ({ getContext: () => ({ drawImage() {}, getImageData: () => ({ data }) }) });
    R.dom.document.createElement = t => (t === 'canvas' ? canvas() : real(t));
    const cls = new Set(), img = { src, classList: { add: c => cls.add(c), toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)) } };
    R.ctx.UI.logoIn(img);
    return [...cls].sort().join(' ');
  };
  assert.strictEqual(loads('/logo/square', 1), 'in', 'a full square fills its tile');
  assert.strictEqual(loads('/logo/rounded', 0.8), 'in', 'a rounded tile keeps its own corners with nothing white behind them');
  assert.strictEqual(loads('/logo/badge', 0.55), 'in', 'a round badge keeps its own shape');
  assert.strictEqual(loads('/logo/wordmark', 0.15), 'in plate', 'a wordmark with nothing behind it gets a plate');
  assert.strictEqual(loads('/logo/small', 0.04), 'in plate', 'a small mark gets a plate');
  assert.strictEqual(loads('/logo/unread', null), 'in plate', 'a logo Pepper can\'t look into still shows, on a plate');
  R.dom.document.createElement = real;
});
