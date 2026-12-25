const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { run } = require('./helpers/hub.js');
const root = path.join(__dirname, '..');
const Demo = require(path.join(root, 'api', 'demo.js'));

async function nextOn(day, change) {
  const B = Demo.build(day), docs = {};
  if (change) change(B.docs);
  for (const [k, v] of Object.entries(B.docs)) docs[k] = typeof v === 'string' ? v : JSON.stringify(v);
  const R = await run(root, { seed: { docs, series: B.series }, now: Date.parse(`${day}T15:00:00`), quiet: true });
  await R.boot();
  const view = () => R.dom.getSel('#view');
  const on = async hash => { R.ctx.location.hash = hash; R.H.route(); await R.settle(); return String(view().innerHTML); };
  const menuOn = async hash => {
    await on(hash);
    const [, arg, sub] = hash.slice(1).split('/');
    return String(R.ctx.Pages.simulations.menu({ S: R.H.S, arg: arg || null, sub: sub || null, flowModel: id => R.ctx.PepperState.flowModel(R.H.S, id) }));
  };
  return { R, on, view, menuOn };
}
const text = html => html.replace(/<span class="c">([^<]*)<\/span>/g, '$1').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const press = (el, data) => el.onclick({ target: { closest: () => ({ dataset: data }) } });

test('a simulation’s page says the summary its own document has, whatever copy the list of simulations still holds', async () => {
  const { on } = await nextOn('2026-12-10', docs => { docs[`decision/${Demo.FLOW_ID}`] = Object.assign(JSON.parse(JSON.stringify(docs[`decision/${Demo.FLOW_ID}`])), { summary: 'Corrected since.' }); });
  assert.ok(text(await on(`#sim/${Demo.FLOW_ID}`)).includes('Corrected since.'));
});

test('a cash-flow simulation leads with the shortfall core works out, its deadline need.by, and its paths side by side', async () => {
  const { R, on } = await nextOn('2026-12-10');
  const html = await on(`#sim/${Demo.FLOW_ID}`), t = text(html), U = R.ctx.UI;
  const m = R.ctx.PepperState.flowModel(R.H.S, Demo.FLOW_ID), s = m.C.none.sum, need = s.need;
  assert.ok(need && s.low.bank < 0, 'the demo runs short');
  assert.ok(t.includes(`Without a bridge, ${U.dateLabel(s.low.date)} ${U.money(s.low.bank, 0)}`), t.slice(0, 400));
  assert.ok(t.includes(`To line up ${U.money(need.ask, 0)} in checking by ${U.dateLabel(need.by)}`), 'the deadline is need.by');
  assert.ok(t.includes(`Comes due first ${U.money(need.cause.amount, 0)}`), 'the bill that runs it short');
  const shown = R.ctx.FlowPage.shown(m.C), best = shown.find(k => !(m.C.paths[k].short > 0.5));
  for (const k of shown) assert.ok(t.includes(m.C.paths[k].name) && t.includes(U.money(m.C.paths[k].cost, 0)), `${k} is side by side with its cost`);
  assert.match(html, new RegExp(`class="btn pri" data-sim-decide="${best}"`), 'Choose on the cheapest path is the one primary');
  assert.strictEqual((html.match(/btn pri/g) || []).length, 1, 'one primary button');
  for (const k of R.ctx.FlowPage.hiddenOnes(m.C)) assert.ok(t.includes(`Left out`) && t.includes(m.C.paths[k].name), `${k} is listed as left out`);
  assert.ok(/Overview.*Day by day.*Assumptions.*Decision notes/.test(t) && html.includes('data-sim-inputs'), 'tabs and Model inputs are there');
  assert.deepStrictEqual(R.log.filter(l => l.consoleError).map(l => l.consoleError), []);
});

test('every tab of a cash-flow simulation draws from FlowPage’s rows', async () => {
  const { R, on } = await nextOn('2026-12-10');
  await on(`#sim/${Demo.FLOW_ID}`);
  const m = R.ctx.PepperState.flowModel(R.H.S, Demo.FLOW_ID), FP = R.ctx.FlowPage;
  const days = text(await on(`#sim/${Demo.FLOW_ID}/days`)), sel = FP.selected();
  assert.ok(days.includes(m.C.paths[sel].name) && days.includes('What moves it'), 'Day by day shows the chosen path and what moves it');
  for (const r of FP.moveRows(m, sel).slice(0, 3)) assert.ok(days.includes(R.ctx.UI.signed(r.amount, 0)), `${r.title} is listed`);
  const a = text(await on(`#sim/${Demo.FLOW_ID}/assumptions`));
  assert.ok(a.includes('Still to firm up') && a.includes('Where these numbers come from'), 'Assumptions keeps both lists');
  for (const g of FP.sources(m).groups) assert.ok(a.includes(g.title.replace(/<[^>]+>/g, '')), `${g.title} is a fold`);
  const n = await on(`#sim/${Demo.FLOW_ID}/notes`);
  assert.match(n, /id="sims-journal"/, 'the decision journal is there');
  assert.deepStrictEqual(R.log.filter(l => l.consoleError).map(l => l.consoleError), []);
});

test('archiving a path saves it, takes it out of Side by side, and lists it under Left out with a way back', async () => {
  const { R, on, view } = await nextOn('2026-12-10');
  await on(`#sim/${Demo.FLOW_ID}`);
  const m = R.ctx.PepperState.flowModel(R.H.S, Demo.FLOW_ID), k = R.ctx.FlowPage.shown(m.C)[1], name = m.C.paths[k].name;
  press(view(), { simArchive: k });
  await R.settle();
  const put = R.log.filter(l => l.method === 'PUT' && l.key === `plan/${Demo.FLOW_ID}`).pop();
  assert.ok(put && JSON.parse(put.body).plan.paths[k].archived === '2026-12-10', 'the archive is saved to the plan');
  const html = String(view().innerHTML);
  assert.ok(!new RegExp(`data-sim-decide="${k}"`).test(html), 'no Choose for an archived path');
  assert.ok(text(html).includes(`${name} Archived Dec 10`) && html.includes(`#sim/${Demo.FLOW_ID}/notes`), 'Left out links to its restore');
  const notes = await on(`#sim/${Demo.FLOW_ID}/notes`);
  assert.match(notes, new RegExp(`data-sim-restore="${k}"`), 'Decision notes offers Restore');
});

test('a job offer opens as its own dashboard with nothing of the hub’s around it, and the Simulations panel shows its figures from the model', async () => {
  const { R, on, menuOn } = await nextOn('2026-12-10');
  const U = R.ctx.UI, M = R.H.S.models[Demo.SIM_ID];
  const y = M.sims[M.options[0].key].annual[0].year;
  for (const sub of ['', '/ledger']) {
    const html = await on(`#sim/${Demo.SIM_ID}${sub}`);
    const frame = new RegExp(`<iframe class="sims-frame" data-sim="${Demo.SIM_ID}" title="[^"]*" src="/d/${Demo.SIM_ID}/\\?embed=1${sub ? '#' + sub.slice(1) : ''}"></iframe>`);
    assert.match(html, frame, `#sim/${Demo.SIM_ID}${sub} draws the dashboard`);
    const around = html.replace(frame, '');
    assert.strictEqual(text(around).trim(), '', `nothing is written around it: ${text(around).trim().slice(0, 120)}`);
    assert.doesNotMatch(around, /<(?:a|button|section|h\d|iframe)\b/, 'no head, headline card, out-link or Edit of the hub’s: the dashboard has its own Edit simulation');
  }
  const pop = text(await menuOn(`#sim/${Demo.FLOW_ID}`));
  assert.ok(pop.includes(`End of ${y}`), 'the panel shows the offer’s figures when another simulation is open');
  for (const o of M.options) {
    const a = M.sims[o.key].annual[0];
    assert.ok(pop.includes(U.money(a.endNW, 0)) && pop.includes(U.money(a.tax.total, 0)), `${o.name}: the panel’s figures are the model’s`);
  }
});

test('a simulation, New and Edit open full width, with no list of simulations beside them', async () => {
  const { R, on } = await nextOn('2026-12-10');
  let seen = null;
  const real = R.ctx.SimEditor.render;
  R.ctx.SimEditor.render = (host, o) => { seen = o; };
  const ids = R.H.S.decisions.map(d => d.id);
  for (const hash of [`#sim/${Demo.FLOW_ID}`, `#sim/${Demo.SIM_ID}`, '#simulations/new', `#simulations/${Demo.SIM_ID}/edit`]) {
    const html = await on(hash);
    assert.ok(!html.includes('class="simi'), `${hash} draws no list`);
    for (const id of ids.filter(x => !hash.includes(x))) assert.ok(!html.includes(`href="#sim/${id}"`), `${hash} links to no other simulation`);
    if (hash === '#simulations/new') assert.ok(seen && seen.id === null, 'New simulation opens the editor');
  }
  assert.strictEqual(seen.id, Demo.SIM_ID, 'Edit opens it in the editor');
  R.ctx.SimEditor.render = real;
  assert.deepStrictEqual(R.log.filter(l => l.consoleError).map(l => l.consoleError), []);
});

test('Simulations opens one panel of every simulation that marks what the page shows, and bare #simulations opens it over the first', async () => {
  const { R, on, menuOn } = await nextOn('2026-12-10');
  R.ctx.SimEditor.render = () => {};
  const live = R.H.S.decisions.filter(d => !d.archived);
  assert.ok(live.length >= 2, 'the demo has simulations to pick from');
  const html = await on('#simulations'), pop = String(R.dom.getSel('#sim-pop').innerHTML);
  assert.strictEqual(R.dom.getSel('#sim-pop-scrim').hidden, false, 'the panel is open, and a click outside it closes it');
  for (const d of live) assert.match(pop, new RegExp(`<a class="simi" href="#sim/${d.id}"`), `${d.title} is in it`);
  assert.match(pop, /href="#simulations\/new"/, 'and it starts a new one');
  assert.doesNotMatch(text(pop), /\b1 options\b/);
  assert.ok((text(html).includes(live[0].title) || html.includes(`data-sim="${live[0].id}" title="${live[0].title}"`)) && !html.includes(`href="#sim/${live[1].id}"`), 'the page shows the first simulation, full width');
  assert.match(pop, new RegExp(`href="#sim/${live[0].id}" aria-current="page"`), 'and the panel marks it');
  for (const [hash, marked] of [[`#sim/${Demo.FLOW_ID}`, `#sim/${Demo.FLOW_ID}`], ['#simulations/new', '#simulations/new'], [`#simulations/${Demo.SIM_ID}/edit`, `#sim/${Demo.SIM_ID}`], ['#home', null]]) {
    const cur = [...(await menuOn(hash)).matchAll(/href="([^"]+)" aria-current="page"/g)].map(m => m[1]);
    assert.deepStrictEqual(cur, marked ? [marked] : [], `on ${hash} the panel marks ${marked || 'nothing'}`);
  }
});

test('a job offer shows its companies’ logos in the Simulations panel, and a cash-flow plan keeps its icon', async () => {
  const { R, menuOn } = await nextOn('2026-12-10');
  const d = R.H.S.decisions.find(x => !R.H.S.models[x.id].flow && !x.archived), M = R.H.S.models[d.id];
  M.options[0].logo = 'acme';
  const pop = await menuOn(`#sim/${d.id}`);
  const item = pop.slice(pop.indexOf(`href="#sim/${d.id}"`)).split('</a>')[0];
  assert.ok(item.includes('<use href="#logo-acme"'), 'the panel shows the logo');
  const flow = pop.slice(pop.indexOf(`href="#sim/${Demo.FLOW_ID}"`)).split('</a>')[0];
  assert.ok(!flow.includes('logo') && flow.includes('circ sim-ic'), 'a cash-flow plan keeps its icon');
});
