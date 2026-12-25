const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { run } = require('./helpers/hub.js');
const root = path.join(__dirname, '..');
const Demo = require(path.join(root, 'api', 'demo.js'));

async function nextOn(day, edit) {
  const B = Demo.build(day), docs = {};
  for (const [k, v] of Object.entries(B.docs)) docs[k] = typeof v === 'string' ? v : JSON.stringify(v);
  if (edit) edit(docs);
  const R = await run(root, { seed: { docs, series: B.series }, now: Date.parse(`${day}T15:00:00`), quiet: true });
  await R.boot();
  const view = () => R.dom.getSel('#view');
  const on = async hash => { R.ctx.location.hash = hash; R.H.route(); await R.settle(); return String(view().innerHTML); };
  return { R, on, view };
}
const text = html => html.replace(/<span class="c">([^<]*)<\/span>/g, '$1').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const press = (el, data) => el.onclick({ target: { closest: () => ({ dataset: data }) } });

test('Taxes leads with what comes back, then each return with its math, from core/tax.js', async () => {
  for (const home of ['NY', 'NJ']) {
    const { R, on } = await nextOn('2026-12-10', docs => { const I = JSON.parse(docs['taxes/2026/inputs']); I.residency.resident = home; docs['taxes/2026/inputs'] = JSON.stringify(I); });
    const html = await on('#taxes'), t = text(html), U = R.ctx.UI, S = R.H.S, y = S.taxYear;
    const r = R.ctx.Tax.estimateReturn(S.tax[y].inputs), net = R.ctx.PepperState.netOf(r);
    assert.ok(t.includes(`${net >= 0 ? 'Coming back' : 'To pay'} for ${y} ${U.money(Math.abs(net), 2)}`), t.slice(0, 300));
    const returns = [['Federal', r.chosenFederalRefund], ['New York', r.newYork.refund]].concat(home === 'NJ' ? [['New Jersey', -r.newJersey.balanceDue]] : []);
    for (const [name, v] of returns) {
      assert.ok(t.includes(`${name}`) && t.includes(`${v < 0 ? U.MINUS : '+'}${U.money(Math.abs(v), 2)}`), `${name} ${v}`);
    }
    assert.strictEqual((html.match(/<details class="tax-math">/g) || []).length, returns.length, 'each return has Show the math');
    assert.ok(t.includes(`Adjusted gross income ${U.money(r.federal.agi)}`), 'the federal math');
    assert.ok(t.includes('What the returns use') && t.includes('W-2 · Brightline Systems, Inc.') && t.includes('From your accounts'), 'the inputs with their status');
    assert.deepStrictEqual(R.log.filter(l => l.consoleError).map(l => l.consoleError), []);
  }
});

test('future years come from the plan’s job-offer model, and the filing day from the cash-flow simulation', async () => {
  const { R, on } = await nextOn('2026-12-10');
  const t = text(await on('#taxes')), U = R.ctx.UI, S = R.H.S, d = R.ctx.PepperState.baseDecision(S), M = S.models[d.id];
  for (const o of M.options) for (const a of M.sims[o.key].annual) assert.ok(t.includes(`${a.year}`) && t.includes(U.money(a.tax.total, 0)), `${o.name} ${a.year}`);
  const m = R.ctx.PepperState.flowModel(S, Demo.FLOW_ID);
  assert.ok(!m.C.none.tax.counted && t.includes('Set a filing day'), 'the refund is not counted until a filing day is set');
});

test('changing an input re-estimates the returns and saves them', async () => {
  const { R, on, view } = await nextOn('2026-12-10');
  await on('#taxes');
  const S = R.H.S, y = S.taxYear, U = R.ctx.UI;
  press(view(), { txEdit: 'aotc' });
  R.dom.getSel('#hub-insp-body').onclick({ target: { closest: () => ({ dataset: { txSeg: 'education.aotcEligible', val: '"pending"' } }) } });
  await R.settle();
  const r = R.ctx.Tax.estimateReturn(S.tax[y].inputs);
  assert.strictEqual(r.net.usedInLedger, 'noEducationCredit');
  assert.ok(text(String(view().innerHTML)).includes(U.money(Math.abs(R.ctx.PepperState.netOf(r)), 2)), 'the hero follows the new estimate');
  const saved = R.log.filter(l => l.method === 'PUT' && l.key === `taxes/${y}/inputs`).pop();
  assert.ok(saved && JSON.parse(saved.body).education.aotcEligible === 'pending', 'the inputs are saved');
  assert.ok(R.log.some(l => l.method === 'PUT' && l.key === `taxes/${y}/estimate`), 'and the estimate');
});

test('sliding to the end marks the year filed; a short slide springs back', async () => {
  const { R, on, view } = await nextOn('2026-12-10');
  await on('#taxes');
  const y = R.H.S.taxYear, el = view();
  const slide = { dataset: { txSlide: '' }, value: '60', closest: () => null }, before = R.log.length;
  await el.onchange({ target: slide });
  assert.strictEqual(slide.value, 0);
  assert.ok(!R.log.slice(before).some(l => l.method === 'PUT' && l.key === `taxes/${y}/inputs`), 'nothing saved');
  slide.value = '100';
  await el.onchange({ target: slide });
  await R.settle();
  const put = R.log.filter(l => l.method === 'PUT' && l.key === `taxes/${y}/inputs`).pop();
  assert.strictEqual(JSON.parse(put.body).filed, '2026-12-10');
  const t = text(String(el.innerHTML));
  assert.ok(t.includes('Filed Dec 10') && !t.includes('Slide to mark'), 'filed, and the slide is gone');
});
