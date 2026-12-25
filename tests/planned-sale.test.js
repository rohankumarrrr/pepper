const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const root = path.join(__dirname, '..');
const Demo = require(path.join(root, 'api', 'demo.js'));
const MCP = require(path.join(root, 'api', 'mcp.js'));
const T = require(path.join(root, 'core', 'tax.js'));
const ST = require(path.join(root, 'core', 'state.js'));

const SELL_ON = '2026-11-18', MOVED_ON = '2026-11-20', BRK = 'brokerage', SAVINGS = 'ally-savings';
const r2 = v => Math.round(v * 100) / 100;
const dayN = d => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 864e5;

async function demo(day, ...edits) {
  const B = Demo.build(day), docs = {};
  for (const [k, v] of Object.entries(B.docs)) docs[k] = typeof v === 'string' ? v : JSON.stringify(v);
  const D = { doc: k => JSON.parse(docs[k]), put: (k, v) => { docs[k] = JSON.stringify(v); }, series: B.series, day };
  for (const e of edits) e(D);
  return MCP.stateOf(docs, B.series, day);
}
const choose = (key, sellOn) => D => {
  D.put('decisions', D.doc('decisions').map(d => (d.id === Demo.FLOW_ID ? Object.assign({}, d, { status: 'decided', decided: key, decidedOn: '2026-11-10' }) : d)));
  if (sellOn) D.put(`plan/${Demo.FLOW_ID}`, { savedAt: '2026-11-10T12:00:00.000Z', plan: { paths: { [key]: { bridge: { source: 'brokerage', sellOn, rest: 'family' } } } } });
};
const fixedDate = D => D.put(`plan/${Demo.FLOW_ID}`, { savedAt: '2026-11-10T12:00:00.000Z', plan: { paths: { sell: { bridge: { source: 'brokerage', sellOn: SELL_ON, rest: 'family' } } } } });
const soldOn = (sellOn, movedOn) => D => {
  const H = D.doc('imports/holdings'), price = (tk, d) => H.prices[tk].p[dayN(d) - dayN(H.prices[tk].from)], qty = k => H.qty[k][H.qty[k].length - 1][1];
  const proceeds = r2(['VTI', 'VXUS'].reduce((a, tk) => a + qty(`${BRK}/${tk}`) * price(tk, sellOn), 0)), cash = r2(qty(`${BRK}/SPAXX`) + proceeds);
  for (const tk of ['VTI', 'VXUS']) H.qty[`${BRK}/${tk}`].push([sellOn, 0]);
  H.qty[`${BRK}/SPAXX`].push([sellOn, cash]);
  if (movedOn) H.qty[`${BRK}/SPAXX`].push([movedOn, 0]);
  H.holdings = H.holdings.filter(h => h.account !== BRK || h.ticker === 'SPAXX').map(h => (h.account === BRK ? Object.assign({}, h, { qty: movedOn ? 0 : cash, value: movedOn ? 0 : cash }) : h));
  D.put('imports/holdings', H);
  for (const b of D.series.balances) {
    if (b.account === BRK && b.date >= sellOn) b.balance = movedOn && b.date >= movedOn ? 0 : cash;
    if (b.account === SAVINGS && movedOn && b.date >= movedOn) b.balance = r2(b.balance + cash);
  }
  for (const n of D.series.netWorth) if (n.date >= sellOn) n.brokerage = movedOn && n.date >= movedOn ? 0 : cash;
};
const inputsOf = P => P.S.tax[P.S.taxYear].inputs.otherIncome;

test('a chosen sale counts once: in the forecast on its day, in the year’s gains as planned, and not in the simulation it came from', async () => {
  const before = await demo('2026-11-10', fixedDate), P = await demo('2026-11-10', fixedDate, choose('sell'));
  const [sale] = P.S.sales, path = P.flowModel(Demo.FLOW_ID).C.paths.sell;
  assert.deepStrictEqual([sale.on, sale.value, sale.lt, sale.st], [path.sale.on, path.sale.value, path.sale.lt, path.sale.st], 'the sale is the simulation’s Sell path');

  const was = before.flowModel(Demo.FLOW_ID).C, now = P.flowModel(Demo.FLOW_ID).C;
  assert.deepStrictEqual(now.none.sum, was.none.sum, 'doing nothing still means doing nothing');
  assert.ok(Math.abs(now.paths.sell.tax - was.paths.sell.tax) < 0.5, `the path’s tax isn’t counted on top of itself: ${was.paths.sell.tax} before, ${now.paths.sell.tax} once chosen, cents apart from the interest the proceeds earn`);

  const F = P.timeline().F, F0 = before.timeline().F, on = d => F.days.find(x => x.date === d), on0 = d => F0.days.find(x => x.date === d);
  assert.deepStrictEqual(F.items.filter(x => x.kind === 'sale').map(x => [x.date, x.amount]), [[sale.arrive, sale.value]]);
  const invested = -F.items.filter(x => x.to === 'brokerage' && x.kind !== 'sale' && x.date <= sale.arrive).reduce((a, x) => a + x.amount, 0);
  assert.strictEqual(on(sale.arrive).brokerage, r2(invested), 'what the brokerage held today is sold, with no growth assumed before the sale');
  assert.ok(Math.abs(on(sale.arrive).cash - on0(sale.arrive).cash - sale.value) < 1, 'and lands in cash after cards that day');

  const R = P.taxResult(P.S.taxYear), oi = inputsOf(P);
  assert.deepStrictEqual([R.federal.longTermGains, R.federal.shortTermGains], [sale.lt, sale.st]);
  assert.deepStrictEqual(oi.longTermGains.planned, { on: SELL_ON, from: `${P.S.decisions.find(d => d.id === Demo.FLOW_ID).title}: Sell index funds first`, amount: sale.lt });
  assert.ok(R.estimatedInputs.includes('longTermGains'), 'marked as an estimate');
  const without = T.estimateReturn(T.withoutPlanned(P.S.tax[P.S.taxYear].inputs));
  assert.strictEqual(r2(ST.netOf(without) - ST.netOf(R)), now.paths.sell.tax, 'the Taxes page moves by exactly the tax the simulation charges the path');
  assert.ok(R.newYork.refund < without.newYork.refund, 'and New York taxes it too');
});

test('once the sale shows in the accounts, the real gains replace the planned ones, and once the money moves the planned sale stops counting', async () => {
  const sold = await demo('2026-12-17', choose('sell', SELL_ON), soldOn(SELL_ON, null));
  const realized = sold.S.inv.sold.filter(x => x.account === BRK && x.date === SELL_ON);
  const lt = r2(realized.filter(x => x.long).reduce((a, x) => a + x.proceeds - x.cost, 0)), st = r2(realized.filter(x => !x.long).reduce((a, x) => a + x.proceeds - x.cost, 0));
  assert.ok(lt > 0 && realized.length > 0);
  assert.deepStrictEqual([inputsOf(sold).longTermGains.amount, inputsOf(sold).shortTermGains.amount], [lt, st], 'the gains are what was sold');
  assert.deepStrictEqual([inputsOf(sold).longTermGains.planned, inputsOf(sold).shortTermGains.planned], [undefined, undefined], 'nothing is planned on top of them');
  assert.deepStrictEqual(sold.taxResult(sold.S.taxYear).estimatedInputs.filter(k => /Gains/.test(k)), []);
  const cash = sold.S.balances.find(b => b.account === BRK && b.date === '2026-12-17').balance;
  assert.deepStrictEqual(sold.S.sales.map(s => [s.value, s.lt, s.st]), [[cash, 0, 0]], 'the proceeds still sitting at Fidelity are still to move');

  const moved = await demo('2026-12-19', choose('sell', SELL_ON), soldOn(SELL_ON, MOVED_ON));
  assert.deepStrictEqual(moved.S.sales, [], 'nothing left to sell');
  assert.deepStrictEqual(moved.timeline().F.items.filter(x => x.kind === 'sale'), []);
  assert.ok(Math.abs(moved.timeline().F.start.brokerage) < 1);
  assert.deepStrictEqual([inputsOf(moved).longTermGains.amount, inputsOf(moved).shortTermGains.amount], [lt, st]);
});

test('a chosen sale with no date of its own sells when the simulation says, in the forecast too', async () => {
  const P = await demo('2026-11-10', choose('sell')), path = P.flowModel(Demo.FLOW_ID).C.paths.sell;
  assert.deepStrictEqual(P.S.sales.map(s => [s.on, s.arrive, s.value]), [[path.sale.on, path.R.bridge.parts[0].arrive, path.sale.value]]);
  assert.deepStrictEqual(P.timeline().F.items.filter(x => x.kind === 'sale').map(x => x.date), [path.R.bridge.parts[0].arrive]);
});

test('with a sale chosen, a spending plan that ends under $0 reads its bank low from the chosen path', async () => {
  const P = await demo('2026-11-10', fixedDate, choose('sell')), C = P.flowModel(Demo.FLOW_ID).C;
  const short = P.periods().find(p => p.cashGoal == null && P.budgetSummary(p.id).A.endCash < -0.5);
  assert.ok(short, 'the demo has one');
  const said = P.budgetSummary(short.id).A.flags.find(f => f.kind === 'plan').text, low = C.paths.sell.R.after.days.filter(d => d.date >= short.start).reduce((a, d) => (d.bank < a.bank ? d : a));
  assert.match(said, /lowest bank balance|under \$0|cushion/, said);
  assert.ok(C.paths.sell.R.after.settings.cushion === C.none.settings.cushion && low, 'the chosen run carries its settings');
});

test('a chosen sale whose day passed unsold sells from today, in the year it can still happen', async () => {
  const P = await demo('2027-01-05', choose('sell', SELL_ON)), [sale] = P.S.sales;
  assert.deepStrictEqual([sale.on, sale.arrive], ['2027-01-05', '2027-01-07']);
  assert.strictEqual(inputsOf(P).longTermGains.amount, 0, 'nothing was sold in 2026');
  assert.strictEqual(inputsOf(P).longTermGains.planned, undefined);
});

test('a market move before the sale moves net worth, and the brokerage still empties', async () => {
  const at = async move => {
    const P = await demo('2026-11-10', choose('sell', SELL_ON), D => D.put(`plan/${Demo.FLOW_ID}`, { savedAt: '2026-11-10T12:00:00.000Z', plan: { settings: { brokerage: { move } }, paths: { sell: { bridge: { source: 'brokerage', sellOn: SELL_ON, rest: 'family' } } } } }));
    const [sale] = P.S.sales, F = P.timeline().F, day = F.days.find(x => x.date === sale.arrive);
    const invested = -F.items.filter(x => x.to === 'brokerage' && x.kind !== 'sale' && x.date <= sale.arrive).reduce((a, x) => a + x.amount, 0);
    return { sale, brokerage: day.brokerage, invested: r2(invested), nw: day.nw };
  };
  const flat = await at(0), down = await at(-20);
  assert.strictEqual(down.brokerage, down.invested, 'what was held today is sold, whatever it fetches');
  assert.ok(Math.abs((flat.nw - down.nw) - (flat.sale.value - down.sale.value)) < 1, 'net worth moves by what the market move takes off the sale');
});

test('a planned gain marked confirmed or typed over keeps only what was sold, so the simulation never charges the sale twice', async () => {
  const nearTop = D => { const I = D.doc('taxes/2026/inputs'); I.w2[0].federalWages += 39500; D.put('taxes/2026/inputs', I); };
  const P = await demo('2026-11-10', nearTop, fixedDate, choose('sell')), was = P.flowModel(Demo.FLOW_ID).C.paths.sell.tax;
  for (const status of ['confirmed', 'estimated']) {
    const saved = JSON.parse(JSON.stringify(P.S.tax[2026].inputs));
    for (const k of ['longTermGains', 'shortTermGains']) saved.otherIncome[k].status = status;
    const Q = await demo('2026-11-10', nearTop, fixedDate, choose('sell'), D => D.put('taxes/2026/inputs', saved));
    assert.deepStrictEqual([inputsOf(Q).longTermGains.amount, inputsOf(Q).longTermGains.planned], [0, undefined], status);
    assert.strictEqual(Q.flowModel(Demo.FLOW_ID).C.paths.sell.tax, was, status);
  }
});

test('two decided simulations that both sell the brokerage sell it once, on the earlier day', async () => {
  const second = D => {
    const ds = D.doc('decisions'), d = ds.find(x => x.id === Demo.FLOW_ID);
    D.put('decisions', ds.concat(Object.assign({}, d, { id: 'second-flow', title: 'A second way across' })));
    D.put('decision/second-flow', D.doc(`decision/${Demo.FLOW_ID}`));
    D.put('plan/second-flow', { savedAt: '2026-11-10T12:00:00.000Z', plan: { paths: { sell: { bridge: { source: 'brokerage', sellOn: '2026-11-27', rest: 'family' } } } } });
  };
  const P = await demo('2026-11-10', fixedDate, choose('sell'), second), F = P.timeline().F;
  assert.deepStrictEqual(P.S.sales.map(s => [s.decision, s.on]), [[Demo.FLOW_ID, SELL_ON]]);
  assert.ok(Math.min(...F.days.map(d => d.brokerage)) >= 0, 'the brokerage never goes below $0');
  assert.strictEqual(inputsOf(P).longTermGains.amount, P.S.sales[0].lt);
});

test('a job simulation’s dashboard shows the net worth and lowest cash the connector gives, with a brokerage sale still to come', async () => {
  const { run } = require('./helpers/hub.js'), day = '2026-11-10', B = Demo.build(day), docs = Object.assign({}, B.docs);
  const D = { doc: k => (typeof docs[k] === 'string' ? JSON.parse(docs[k]) : docs[k]), put: (k, v) => { docs[k] = v; }, series: B.series, day };
  fixedDate(D); choose('sell')(D);
  const P = await MCP.stateOf(Object.fromEntries(Object.entries(docs).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)])), B.series, day);
  assert.strictEqual(P.S.sales.length, 1);
  const page = await run(root, { seed: { docs, series: B.series }, now: Date.parse(`${day}T17:00:00Z`), quiet: true, page: 'app/decision.html', pathname: `/d/${Demo.SIM_ID}/` });
  await page.settle();
  const M = P.S.models[Demo.SIM_ID], usd = page.ctx.Kit.usd, html = id => String(page.dom.getSel(id).innerHTML);
  for (const { key, name } of M.options) {
    for (const a of M.sims[key].annual) assert.ok(html('#nw-table').includes(`>${usd(a.endNW)}<`), `${name}, end of ${a.year}: ${usd(a.endNW)}`);
    assert.ok(html('#offers').includes(usd(M.sims[key].minCash)), `${name}’s lowest cash, ${usd(M.sims[key].minCash)}`);
  }
});
