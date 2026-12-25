const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { run } = require('./helpers/hub.js');
const root = path.join(__dirname, '..');
const Demo = require(path.join(root, 'api', 'demo.js'));

async function homeOn(day, seed) {
  const B = seed ? null : Demo.build(day), docs = {};
  if (B) for (const [k, v] of Object.entries(B.docs)) docs[k] = typeof v === 'string' ? v : JSON.stringify(v);
  const R = await run(root, { seed: seed || { docs, series: B.series }, now: Date.parse(`${day}T15:00:00`), quiet: true });
  await R.boot();
  R.ctx.location.hash = '#home'; R.H.route(); await R.settle();
  return R;
}

test('Home’s Today chart is drawn at its own shape, with Today’s label, the hatched rest of the period and the dot all at today', async () => {
  const R = await homeOn('2026-12-10');
  const svg = String(R.dom.getSel('.home-chart').innerHTML);
  assert.ok(/^<svg viewBox="0 0 \d+ \d+"/.test(svg) && !svg.includes('preserveAspectRatio="none"'), 'never stretched, so the dot stays round');
  const at = re => { const m = svg.match(re); return m ? +m[1] : NaN; };
  const today = at(/<line class="mp-today" x1="([\d.]+)"/), future = at(/<rect class="mp-future" x="([\d.]+)"[^>]*fill="url\(#[\w-]+-hatch\)"/), dot = at(/<circle class="home-now-halo" cx="([\d.]+)"/), label = at(/<text class="mp-ax hi" x="([\d.]+)"[^>]*>Today<\/text>/);
  assert.ok(today > 0, 'today is marked');
  for (const [name, x] of [['the hatch', future], ['the dot', dot], ['the Today label', label]]) assert.ok(Math.abs(x - today) < 0.5, `${name} is at today (${x} vs ${today})`);
  assert.ok(/stroke-dasharray="[^"]+"/.test(svg), 'the plan is dashed');
  assert.deepStrictEqual(R.log.filter(l => l.consoleError).map(l => l.consoleError), []);
});

test('Home fills its middle row: with nothing to file, Where it’s gone sits beside Waiting on you and Coming up, its lines from core', async () => {
  const B = Demo.build('2026-12-10'), docs = {};
  for (const [k, v] of Object.entries(B.docs)) docs[k] = typeof v === 'string' ? v : JSON.stringify(v);
  const R = await run(root, { seed: { docs, series: B.series }, now: Date.parse('2026-12-10T15:00:00'), quiet: true });
  await R.boot();
  const page = R.ctx.Pages.home, draw = page.render;
  let ctx = null;
  page.render = (el, c) => { ctx = c; return draw(el, c); };
  R.ctx.location.hash = '#home'; R.H.route(); await R.settle();
  const html = String(R.shown('#view')), U = R.ctx.UI, A = ctx.summary().A;
  const rows = html.split('<div class="grid ').slice(1).map(s => ({ cls: s.slice(0, s.indexOf('"')), titles: [...s.matchAll(/<h2>([^<]+)<\/h2>/g)].map(m => m[1]), html: s }));
  const mid = rows.find(r => r.titles.includes('Waiting on you'));
  assert.ok(mid && mid.titles.length === 3, `the middle row has three cards: ${mid && mid.titles.join(', ')}`);
  if (!mid.titles.includes('To file')) assert.ok(mid.titles.includes('Where it’s gone'), 'with nothing to file, Where it’s gone fills it');
  for (const r of rows) assert.ok(r.titles.length < 3 || /\bg3\b/.test(r.cls), `${r.titles.join(', ')} spans three columns`);
  for (const r of rows) assert.ok(r.titles.length !== 2 || /\bg2e?\b/.test(r.cls), `${r.titles.join(', ')} spans two columns`);
  const card = rows.find(r => r.titles.includes('Where it’s gone')).html, where = card.slice(card.indexOf('<h2>Where it’s gone</h2>')).split('</section>')[0].replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
  for (const l of A.lines.filter(x => x.spent >= 0.5).sort((a, b) => b.spent - a.spent).slice(0, 5)) assert.ok(where.includes(`${l.label} ${Math.round(l.spent / A.totals.spent * 100)}%`) && where.includes(U.money(l.spent, 0)), `${l.label} with what it spent`);
});

test('an envelope shows one left on Home: its Set aside row, its alert and its Plans card agree when another plan claimed one of its charges', async () => {
  const day = '2026-12-10', B = Demo.build(day), X = require(path.join(root, 'core', 'expenses.js'));
  Object.assign(B.docs['expenses/gifts'].plan, { start: '2026-12-01', end: '2026-12-24' });
  B.docs['expenses/montreal'].plan.items.find(it => it.id === 'todo').paid = { amount: 12.5, date: '2026-12-09', by: 'agent', tx: 'gift-2', key: 'events/Gifts' };
  const events = B.docs['plans/events'].plan.events;
  for (const id of ['gifts', 'montreal']) { const k = events.findIndex(e => e.expense === id); events[k] = X.toEvent(Object.assign({ id }, B.docs[`expenses/${id}`].plan), events[k]); }
  for (const [id, amount] of [['gift-1', 200], ['gift-2', 12.5]]) {
    const date = id === 'gift-1' ? '2026-12-08' : '2026-12-09';
    B.series.daily.push({ date, key: 'events/Gifts', amount, count: 1 });
    B.series.transactions.push({ id, date, key: 'events/Gifts', amount, name: 'AMAZON.COM*GIFT', account: 'blue-cash', pending: false });
  }
  const docs = {};
  for (const [k, v] of Object.entries(B.docs)) docs[k] = typeof v === 'string' ? v : JSON.stringify(v);
  const R = await run(root, { seed: { docs, series: B.series }, now: Date.parse(`${day}T15:00:00`), quiet: true });
  await R.boot();
  R.ctx.location.hash = '#home'; R.H.route(); await R.settle();
  const t = String(R.dom.getSel('#view').innerHTML).replace(/<span class="c">([^<]*)<\/span>/g, '$1').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const setAside = (t.match(/Set aside Gifts, Dec 24 (\$[\d,.]+)/) || [])[1];
  const alert = (t.match(/Gifts: (\$[\d,.]+) of \$250 left/) || [])[1];
  const card = (t.match(/Gifts Envelope · [^$]*?(\$[\d,.]+) left of \$250/) || [])[1];
  R.ctx.Kit.palette.open('gifts');
  const menu = (String(R.dom.getSel('.pal-list').innerHTML).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').match(/Gifts Envelope · [^$]*of \$250 (\$[\d,.]+) left/) || [])[1];
  const dollars = s => (s ? +s.replace(/[$,]/g, '') : null);
  assert.deepStrictEqual({ setAside: dollars(setAside), alert: dollars(alert), card: dollars(card), menu: dollars(menu) }, { setAside: 50, alert: 50, card: 50, menu: 50 }, 'the $12.50 Montreal claimed is out of all four');
  assert.deepStrictEqual(R.log.filter(l => l.consoleError).map(l => l.consoleError), []);
});

test('an envelope that runs into the next period is set aside on Home from its first day, at what its Plans card says is left (the demo’s Gifts, Dec 6 – Jan 25)', async () => {
  const R = await homeOn('2026-12-10');
  const t = String(R.dom.getSel('#view').innerHTML).replace(/<span class="c">([^<]*)<\/span>/g, '$1').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const setAside = (t.match(/Set aside Gifts, Jan 25 (\$[\d,.]+)/) || [])[1], card = (t.match(/Gifts Envelope · [^$]*?(\$[\d,.]+) left of \$250/) || [])[1];
  assert.ok(card, 'the Plans card shows Gifts');
  assert.strictEqual(setAside, card && R.ctx.UI.money(+card.replace(/[$,]/g, ''), 2), 'Cash on Jan 1 holds what Gifts has left');
});

test('a reminder shows in Home’s Coming up through its own day, with no amount, and leaves the day after', async () => {
  const comingUpOn = async day => {
    const B = Demo.build(day), docs = {};
    B.docs['plans/events'].plan.reminders = [{ id: 'passport', date: '2026-12-17', label: 'Renew your passport', note: 'Bring two photos.' }, { id: 'amex', date: '2026-12-17', label: 'Download the card statement' }];
    for (const [k, v] of Object.entries(B.docs)) docs[k] = typeof v === 'string' ? v : JSON.stringify(v);
    const R = await run(root, { seed: { docs, series: B.series }, now: Date.parse(`${day}T15:00:00`), quiet: true });
    await R.boot();
    R.ctx.location.hash = '#home'; R.H.route(); await R.settle();
    const html = String(R.shown('#view'));
    return html.slice(html.indexOf('<h2>Coming up</h2>')).split('</section>')[0];
  };
  const row = '<span class="sub num when-col">Thu 17</span><span class="grow name-col"><span class="name">Renew your passport</span><span class="badge info">reminder</span></span></div>';
  assert.ok((await comingUpOn('2026-12-14')).includes(row), 'listed ahead of its day, with no amount');
  const onTheDay = await comingUpOn('2026-12-17');
  assert.ok(onTheDay.includes(row), 'and on its day');
  assert.ok(onTheDay.includes('<span class="name">Download the card statement</span>'), 'a reminder keeps the word “statement” that card rows drop');
  assert.ok(!(await comingUpOn('2026-12-18')).includes('Renew your passport'), 'gone the day after');
});

test('Home shows the connector’s months of freedom from one state, with its money, monthly spending and months, and an incomplete month left out', async () => {
  const day = '2026-12-10', B = Demo.build(day), docs = {};
  for (const r of B.series.actuals.filter(x => x.month === '2026-10')) r.complete = false;
  for (const [k, v] of Object.entries(B.docs)) docs[k] = typeof v === 'string' ? v : JSON.stringify(v);
  const { D1Store } = require(path.join(root, 'api', 'stores', 'd1.js')), { d1 } = require('./helpers/d1-sqlite.js'), MCP = require(path.join(root, 'api', 'mcp.js'));
  const db = new D1Store(d1());
  await db.migrate();
  for (const [k, text] of Object.entries(docs)) await db.putDoc(k, text);
  for (const [name, rows] of Object.entries(B.series)) await db.upsertSeries(name, rows);
  const answer = (await MCP.handle(db, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'overview', arguments: {} } }, { today: day, timeZone: 'America/New_York', agent: async () => null })).json;
  const F = JSON.parse(answer.result.content[0].text).monthsOfFreedom;
  assert.deepStrictEqual([F.counted.map(m => m.month), F.leftOut.map(m => m.month)], [['2026-08', '2026-09', '2026-11'], ['2026-10']]);
  const R = await homeOn(day, { docs, series: B.series }), U = R.ctx.UI;
  const html = String(R.shown('#view')), free = html.slice(html.indexOf('<details class="home-free">')).split('</details>')[0].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const month = (name, m) => `Spent in ${name} ${m.out ? `${m.out} ` : ''}${U.money(m.spent, 2)}`;
  for (const want of ['Months of freedom', `At ${U.money(F.monthly, 0)} a month ${F.months.toFixed(1)} `, `Cash after cards Pending charges counted ${U.money(F.cash, 2)}`, `Brokerage Sells within days ${U.money(F.taxable, 2)}`,
    month('August', F.counted[0]) + ' ' + month('September', F.counted[1]) + ' ' + month('October', Object.assign({ out: 'Left out: the data is incomplete' }, F.leftOut[0])) + ' ' + month('November', F.counted[2])]) assert.ok(free.includes(want), `Home shows “${want}”: ${free}`);
});
