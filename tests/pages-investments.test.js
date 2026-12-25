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

test('Investments shows the Fidelity model’s value, gain, funds, dividends and when gains turn long-term', async () => {
  const { R, on } = await nextOn('2026-12-10');
  const S = R.H.S, U = R.ctx.UI, M = S.inv, IV = R.ctx.Investments;
  const html = await on('#investments'), page = text(html);
  assert.ok(page.includes(`Value ${U.money(M.value, 0)}`), page.slice(0, 200));
  const brk = M.accounts.find(a => a.taxable);
  assert.ok(page.includes(`Unrealized gain brokerage ${U.signed(brk.gain, 0)}`), 'the brokerage’s gain');
  const now = M.terms.find(g => g.on == null);
  assert.ok(page.includes(`Long-term now ${now.lots.length} lots`) && page.includes(U.money(now.value, 0)), 'long-term now');
  const Y = IV.dividendYear(M, 2026);
  assert.ok(page.includes(`Dividends 2026 so far · about ${U.money(Y.projected, 0)} for the year ${U.signed(Y.actual, 2)}`), 'dividends this year');
  for (const t of [...new Set(M.funds.map(f => f.ticker))]) {
    const v = M.funds.filter(f => f.ticker === t).reduce((a, f) => a + f.value, 0);
    assert.ok(page.includes(`${t} `) && page.includes(U.money(v, 0)), `${t} at ${U.money(v, 0)}`);
  }
  assert.ok(html.includes('href="#sim/first-paycheck"') && page.includes('prices a sale from these lots'), 'links the simulation that prices a sale');
  assert.deepStrictEqual(R.log.filter(l => l.consoleError).map(l => l.consoleError), []);
});
