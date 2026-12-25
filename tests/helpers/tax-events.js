'use strict';
const assert = require('node:assert');
const { world, IN_PLAN } = require('./simulation-edits.js');
const Ev = require('../../core/events.js');

const REFUND = 'tr', OWED = 'tax-ny';
const withheld = async (W, federal, NY) => { const I = await W.doc('taxes/2026/inputs'); I.w2[0].federalWithheld = federal; I.w2[0].stateWithheld.NY = NY; await W.put('taxes/2026/inputs', I); };
let synced = null;
async function owingNewYork() {
  const W = await world(async W => { await withheld(W, 2200, 380); if (synced) await W.put('plans/events', synced); });
  if (!synced) { await W.hub(); synced = await W.doc('plans/events'); }
  return W;
}
const event = async (W, id) => (await W.doc('plans/events')).plan.events.find(e => e.id === id);
const estimateMoves = async W => { await withheld(W, 2650, 520); return W.hub(); };
const errors = R => R.log.filter(l => l.consoleError).map(l => l.consoleError);

async function dashboard(W, opts) {
  const R = await W.dashboard(IN_PLAN, opts), rows = () => [...String(R.dom.getSel('#panel-inputs').innerHTML).matchAll(/data-path="events\.(\d+)\.label"[^>]*>([^<]*)</g)];
  R.edit = async (id, field, value) => {
    const { label } = await event(W, id), row = rows().find(m => m[2] === label);
    assert.ok(row, `${label} is in Big expenses`);
    if (field === 'amount') return R.set(`events.${row[1]}.amount`, value);
    R.dom.fire('change', { type: 'month', tagName: 'INPUT', value, dataset: { path: `events.${row[1]}.${field}` }, closest: () => null });
    return R.settle();
  };
  return R;
}
async function budgetPage(W) {
  const R = await W.hub();
  R.type = async (id, value) => {
    const e = await event(W, id), day = Ev.day(e.date), out = Ev.goesOut(e), kind = out ? 'res' : 'inc', period = R.H.S.periods.plan.periods.find(p => p.start <= day && p.end >= day);
    await R.go(`#budget/${period.id}`);
    const view = R.dom.getSel('#view'), row = view.querySelectorAll(`[data-${kind}]`).find(b => String(view.innerHTML).split(`data-${kind}="${b.dataset[kind]}"`)[1].split('</button>')[0].includes(e.label));
    assert.ok(row, `${e.label} is on the Budget page`);
    row.emit('click');
    const box = R.dom.getSel('#hub-insp-body').querySelectorAll('input[data-p="row"]').find(i => i.dataset.k === (out ? 'total' : 'amount'));
    box.value = value; box.emit('change');
    await R.settle();
  };
  return R;
}
const typing = (open, type) => async (W, amounts) => {
  const R = await open(W);
  for (const [id, v] of Object.entries(amounts)) await type(R, id, v);
  assert.deepStrictEqual(errors(R), []);
};
const PLACES = {
  'the Budget page': typing(budgetPage, (R, id, v) => R.type(id, String(Math.abs(v)))),
  'a job offer’s dashboard': typing(dashboard, (R, id, v) => R.edit(id, 'amount', v)),
  'the MCP server': async (W, amounts) => { for (const [id, v] of Object.entries(amounts)) await W.change(id, null, { amount: Math.abs(v) }, 'edit_event'); },
};

module.exports = { REFUND, OWED, PLACES, owingNewYork, event, estimateMoves, dashboard, budgetPage };
