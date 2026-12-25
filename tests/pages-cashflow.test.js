const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { run } = require('./helpers/hub.js');
const root = path.join(__dirname, '..');
const Demo = require(path.join(root, 'api', 'demo.js'));

async function nextOn(day) {
  const B = Demo.build(day), docs = {};
  for (const [k, v] of Object.entries(B.docs)) docs[k] = typeof v === 'string' ? v : JSON.stringify(v);
  const R = await run(root, { seed: { docs, series: B.series }, now: Date.parse(`${day}T15:00:00`), quiet: true });
  await R.boot();
  const on = async hash => { R.ctx.location.hash = hash; R.H.route(); await R.settle(); return R.shown('#view'); };
  return { R, on };
}
const text = html => html.replace(/<svg[\s\S]*?<\/svg>/g, ' ').replace(/<span class="c">([^<]*)<\/span>/g, '$1').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');

test('Cash flow ahead draws checking and savings from the flow model, with its low point and the simulation that bridges it', async () => {
  const { R, on } = await nextOn('2026-12-10');
  const S = R.H.S, PS = R.ctx.PepperState, U = R.ctx.UI;
  const d = S.decisions.find(x => !PS.isArchived(x) && S.models[x.id] && S.models[x.id].flow);
  const C = PS.flowModel(S, d.id).C, sum = C.none.sum;
  const html = await on('#cashflow'), page = text(html);
  assert.ok(page.includes(`Checking and savings today ${U.money(C.none.start, 0)}`), page.slice(0, 200));
  assert.ok(page.includes(`${U.dateLabel(sum.low.date)} · low point ${U.money(sum.low.bank, 0)}`), 'the low point is the flow model’s');
  assert.ok(page.includes(`${sum.red.days} days in the red as things stand`), 'days in the red');
  assert.ok(page.includes(`Line up ${U.money(sum.need.ask, 0)} in checking by ${U.dateLabel(sum.need.by)}.`), 'what to line up and by when');
  assert.ok(html.includes(`href="#sim/${d.id}"`) && page.includes(`Open ${d.title}`), 'the low point links to the simulation');
  const st = C.none.statements.find(s => s.known);
  assert.ok(page.includes(`${st.name} statement ${U.dateLabel(st.dueOn)} · closed ${U.dateLabel(st.closedOn)} ${U.money(st.amount, 2)}`), 'a known statement moves the line');
  assert.ok(html.includes('aria-current="page">Ahead'), 'Ahead is the open tab');
  assert.deepStrictEqual(R.log.filter(l => l.consoleError).map(l => l.consoleError), []);
});

test('Cash flow behind adds up the year from core/flows.js, and the Ahead tab’s 2026 so far says the same', async () => {
  const { R, on } = await nextOn('2026-12-10');
  const S = R.H.S, PS = R.ctx.PepperState, U = R.ctx.UI;
  const FL = PS.cashFlow(S, PS.netWorthTimeline(S)), year = FL.months.filter(m => m.ym.startsWith('2026'));
  const inc = year.reduce((a, m) => a + m.income.total, 0), out = year.reduce((a, m) => a + m.burn.total, 0);
  const want = `Income ${U.money(inc, 0)} Burn ${U.money(out, 0)} Net ${U.signed(inc - out, 0)}`;
  const behind = await on('#cashflow/behind');
  assert.ok(text(behind).includes(want), text(behind).slice(0, 300));
  assert.ok(behind.includes('aria-current="page">Behind'), 'Behind is the open tab');
  assert.ok(text(behind).includes('Spending by category') && text(behind).includes('Income by category'), 'both category breakdowns stay');
  assert.ok(text(await on('#cashflow')).includes(`2026 so far Open Behind ${want}`), 'the Ahead tab’s summary matches');
});

test('Spending by category stacks a month’s actual spending solid and what’s still planned hatched, in each category’s colour', async () => {
  const { R, on } = await nextOn('2026-12-10');
  const html = await on('#cashflow/behind'), PS = R.ctx.PepperState, FL = PS.cashFlow(R.H.S, PS.netWorthTimeline(R.H.S));
  const cur = FL.months.filter(m => m.ym.startsWith('2026')), k = cur.findIndex(m => m.ym === FL.cur), x = cur[k];
  const both = Object.keys(x.by.out.actual).filter(c => (x.by.out.plan[c] || 0) >= 0.5).sort((a, b) => Math.min(x.by.out.actual[b], x.by.out.plan[b]) - Math.min(x.by.out.actual[a], x.by.out.plan[a])).slice(0, 1);
  assert.ok(both.length, 'this month has categories partly spent and partly planned');
  const svg = String(R.dom.getSel('.cf-cats-out .cf-cbars').innerHTML), month = svg.split(`<g class="mp-m" data-k="${k}">`)[1].split('</g>')[0];
  for (const c of both) {
    const segs = [...month.matchAll(new RegExp(`<path [^>]*data-ck="${c}"[^>]*>`, 'g'))].map(m => m[0]);
    assert.ok(segs.some(s => !s.includes('fill-opacity') && !s.includes('mp-pale')), `${c} has a solid piece for what was spent`);
    assert.ok(segs.some(s => s.includes('mp-pale')), `${c} has a hatched piece for what's still planned`);
  }
  assert.ok(String(html).includes('Spending by category'));
});

test('Every label on the Ahead chart is whole and clear of the others, from one day of the demo to the next', async () => {
  const drawn = [];
  for (const day of ['2026-12-10', '2026-12-24', '2027-01-15', '2027-03-02']) {
    const { R, on } = await nextOn(day);
    await on('#cashflow');
    const svg = String(R.dom.getSel('.cf-chart').innerHTML), W = +svg.match(/viewBox="0 0 (\d+)/)[1];
    const labels = [...svg.matchAll(/<text class="cf-lb([^"]*)" x="([\d.-]+)" y="([\d.-]+)"(?: text-anchor="(\w+)")?>(.*?)<\/text>/g)].map(([, cls, x, y, anchor, inner]) => {
      const said = inner.replace(/<[^>]+>/g, ''), w = said.length * 5.9, l = anchor === 'end' ? +x - w : anchor === 'middle' ? +x - w / 2 : +x;
      return { said, l, r: l + w, t: +y - 9, b: +y + 2 };
    });
    for (const a of labels) assert.ok(a.l >= 0 && a.r <= W, `${day}: “${a.said}” fits in the chart`);
    labels.forEach((a, i) => labels.slice(i + 1).forEach(b => assert.ok(a.r <= b.l || b.r <= a.l || a.b <= b.t || b.b <= a.t, `${day}: “${a.said}” is clear of “${b.said}”`)));
    drawn.push(...labels.map(l => l.said));
  }
  for (const kind of [/statement/, /low$/, /^Below \$0/]) assert.ok(drawn.some(l => kind.test(l)), `${kind} is drawn`);
});
