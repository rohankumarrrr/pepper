const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { run } = require('./helpers/hub.js');
const { d1 } = require('./helpers/d1-sqlite.js');
const root = path.join(__dirname, '..');
const API = require(path.join(root, 'api', 'handlers.js'));
const Demo = require(path.join(root, 'api', 'demo.js'));
const MCP = require(path.join(root, 'api', 'mcp.js'));
const MW = require(path.join(root, 'api', 'mcp-write.js'));
const Tax = require(path.join(root, 'core', 'tax.js'));
const { D1Store } = require(path.join(root, 'api', 'stores', 'd1.js'));
const { Writes } = require(path.join(root, 'api', 'writes.js'));

const DAY = '2026-11-19', KEY = 'taxes/2026/inputs', ELSEWHERE = 5150, TYPED = 63;
const FAILURES = {
  'the connection drops': () => { throw new TypeError('Failed to fetch'); },
  'Pepper answers 500': resp => resp(500, 'Pepper hit an error: D1_ERROR', 'text/plain'),
  'a sign-in page comes back': resp => resp(200, '<!doctype html><title>Sign in</title>', 'text/html'),
  'half the answer arrives': resp => resp(200, '{"year": 2026, "w2": [{"emp', 'application/json'),
  'the document is missing': resp => resp(200, {}, 'application/json'),
};
const copy = o => JSON.parse(JSON.stringify(o));
const tuition = I => I.education.qualifiedExpensesPaid.amount, loanInterest = I => I.adjustments.studentLoanInterest.amount;
const setTuition = I => { I.education.qualifiedExpensesPaid = { amount: ELSEWHERE, status: 'confirmed' }; };

async function open(o) {
  o = o || {};
  const day = o.day || DAY, B = Demo.build(day), docs = copy(B.docs);
  if (o.change) o.change(docs);
  const R = await run(root, { seed: { docs, series: B.series }, now: Date.parse(`${day}T17:00:00Z`), quiet: true, fetch: (u, q, resp) => (R.net ? R.net(u, (q && q.method) || 'GET', resp, q) : undefined) });
  R.sockets = [];
  R.ctx.WebSocket = class { constructor() { R.sockets.push(this); } };
  R.stored = async () => JSON.parse((await R.store.getDoc(KEY)).text);
  R.taxPuts = () => R.log.filter(l => l.method === 'PUT' && l.key === KEY);
  R.saveElsewhere = async change => {
    const doc = await R.stored(), base = doc.savedAt || null;
    change(doc);
    doc.savedAt = '2026-11-19T17:12:00.000Z';
    assert.strictEqual((await API.data(R.store, { method: 'PUT', key: KEY, body: JSON.stringify(doc), ifMatch: base })).status, 200);
  };
  R.tell = async keys => { R.setNow(Date.parse(`${day}T17:05:00Z`)); R.sockets[0].onmessage({ data: JSON.stringify({ t: 'data', keys }) }); await R.settle(); };
  R.go = async (page, hash) => {
    let ctx;
    const P = R.ctx.Pages[page], real = P.render;
    P.render = (el, c) => { ctx = c; return real(el, c); };
    R.ctx.location.hash = hash || `#${page}`; R.H.route(); await R.settle();
    P.render = real;
    return ctx;
  };
  R.view = () => String(R.dom.getSel('#view').innerHTML);
  R.edit = async key => { await R.go('taxes'); R.view(); R.dom.getSel('#view').onclick({ target: { closest: () => ({ dataset: { txEdit: key } }) } }); };
  R.type = async (at, value) => { R.dom.getSel('#hub-insp-body').oninput({ target: { dataset: { tx: at }, value: String(value) } }); await R.settle(); };
  R.press = async data => { R.dom.getSel('#hub-insp-body').onclick({ target: { closest: () => ({ dataset: data }) } }); await R.settle(); };
  R.slide = async () => { await R.dom.getSel('#view').onchange({ target: { dataset: { txSlide: '' }, value: '100', closest: () => null } }); await R.settle(); };
  R.note = () => { const n = R.dom.getSel('#tax-unsaved'); return n.hidden ? '' : String(n.innerHTML); };
  R.retry = async () => { R.dom.getSel('#tax-unsaved').onclick({ target: { closest: () => ({}) } }); await R.settle(); };
  R.status = () => R.dom.getSel('#save-status').dataset.s;
  if (!o.shut) await R.boot();
  return R;
}
const typedLoanInterest = R => R.type('adjustments.studentLoanInterest.amount', TYPED);

async function connectorOf(R, more) {
  const raw = d1(), store = new D1Store(raw);
  await store.migrate();
  for (const [k, d] of R.store.docs) await store.putDoc(k, d.text, {});
  for (const [name, rows] of Object.entries(R.store.seriesData)) await store.upsertSeries(name, rows);
  const ctx = Object.assign({ today: DAY, timeZone: 'America/New_York', write: true, who: { grant: 'g_test', app: 'Test agent' }, writes: new Writes(raw), tell() {}, queuePull() {} }, more || {});
  const call = async (name, args) => { const r = (await MCP.handle(store, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args || {} } }, ctx)).json.result; return r.isError ? { error: r.content[0].text } : JSON.parse(r.content[0].text); };
  return { store, ctx, call, inputs: async () => JSON.parse((await store.getDoc(KEY)).text) };
}

test('opening Pepper while another tab saves a tax figure keeps that figure, and the plan’s refund follows it', async () => {
  const R = await open({ shut: true });
  let once = true;
  R.net = async (u, m, resp) => {
    if (u !== '/api/hub' || !once) return undefined;
    once = false;
    const early = await API.hub(R.store);
    await R.saveElsewhere(setTuition);
    return resp(200, early.raw, 'application/json');
  };
  await R.boot();
  await R.settle();
  assert.strictEqual(tuition(await R.stored()), ELSEWHERE);
  assert.deepStrictEqual(R.taxPuts(), [], 'opening Pepper saves no tax inputs');
  const C = await connectorOf(R), P = await MCP.stateOf(await C.store.getDocs(), R.store.seriesData, DAY);
  const events = JSON.parse((await R.store.getDoc('plans/events')).text).plan.events;
  for (const want of Tax.ledgerEvents(P.taxResult(2026))) assert.strictEqual(events.find(e => e.id === want.id).amount, want.amount, want.label);
});

test('a tax figure typed in a panel that was open during a live reload leaves what the other tab saved', async () => {
  const R = await open();
  await R.edit('sli');
  await R.saveElsewhere(setTuition);
  await R.tell([KEY]);
  assert.strictEqual(tuition(R.H.S.tax[2026].inputs), ELSEWHERE, 'the page has read it');
  await typedLoanInterest(R);
  assert.deepStrictEqual([tuition(await R.stored()), loanInterest(await R.stored())], [ELSEWHERE, TYPED]);
  assert.strictEqual(R.status(), 'saved');
});

test('a tax figure typed after a live reload that failed leaves what the other tab saved', async () => {
  const R = await open();
  R.net = (u, m, resp) => (u === '/api/hub' ? FAILURES['Pepper answers 500'](resp) : undefined);
  await R.saveElsewhere(setTuition);
  await R.tell([KEY]);
  assert.notStrictEqual(tuition(R.H.S.tax[2026].inputs), ELSEWHERE, 'the page still holds the old copy');
  await R.edit('sli');
  await typedLoanInterest(R);
  assert.deepStrictEqual([tuition(await R.stored()), loanInterest(await R.stored())], [ELSEWHERE, TYPED]);
});

test('sliding to mark the year filed on an old page leaves what another tab saved', async () => {
  const R = await open();
  await R.go('taxes');
  await R.saveElsewhere(setTuition);
  await R.slide();
  assert.deepStrictEqual([tuition(await R.stored()), (await R.stored()).filed], [ELSEWHERE, DAY]);
});

test('Mark filed on an alert leaves what another tab saved', async () => {
  const R = await open(), ctx = await R.go('home');
  await R.saveElsewhere(setTuition);
  await ctx.alertAction('filed', 'tax-file-2026');
  await R.settle();
  assert.deepStrictEqual([tuition(await R.stored()), (await R.stored()).filed], [ELSEWHERE, DAY]);
});

const W2 = (employer, federalWages) => ({ employer, federalWages, federalWithheld: 0, stateWages: {}, stateWithheld: {}, status: 'estimated' });
test('adding a W-2 on an old page keeps the one another tab added, and the one its panel opened takes what you type', async () => {
  const R = await open();
  await R.go('taxes');
  await R.saveElsewhere(I => { setTuition(I); });
  R.dom.getSel('#view').onclick({ target: { closest: () => ({ dataset: { txW2: '' } }) } });
  await R.settle();
  const added = await R.stored();
  assert.deepStrictEqual([tuition(added), added.w2.map(w => w.employer)], [ELSEWHERE, ['Brightline Systems, Inc.', 'New employer']]);
  await R.type('w2.1.federalWages', 1840);
  const typed = await R.stored();
  assert.deepStrictEqual([typed.w2[0].federalWages, typed.w2[1].federalWages, R.status()], [added.w2[0].federalWages, 1840, 'saved']);
});

test('removing a W-2 on an old page takes out that one, wherever another tab has moved it', async () => {
  const R = await open({ change: docs => { docs[KEY].w2.push(W2('Campus Library', 2210)); } });
  R.ctx.confirm = () => true;
  await R.edit('w2-1');
  await R.saveElsewhere(I => { I.w2.unshift(W2('Summer Camp', 1775)); });
  await R.press({ txDrop: '1' });
  assert.deepStrictEqual((await R.stored()).w2.map(w => w.employer), ['Summer Camp', 'Brightline Systems, Inc.']);
});

test('a state picked for a W-2 on an old page leaves what another tab saved', async () => {
  const R = await open();
  await R.edit('w2-0');
  await R.saveElsewhere(setTuition);
  R.dom.getSel('#hub-insp-body').onchange({ target: { dataset: { txState: 'w2.0' }, value: 'CT' } });
  await R.settle();
  const after = await R.stored();
  assert.deepStrictEqual([tuition(after), Object.keys(after.w2[0].stateWages).sort(), after.w2[0].stateWages.CT], [ELSEWHERE, ['CT', 'NY'], 0]);
});

const typedDividends = docs => { Object.assign(docs[KEY].otherIncome.qualifiedDividends, { amount: 8, status: 'estimated' }); };
async function investmentsButton(R, selector) {
  const ctx = await R.go('investments', '#investments'), pressed = [];
  const button = { dataset: {}, addEventListener: (t, f) => pressed.push(f) };
  const withButton = el => new Proxy(el, { get: (t, k) => (k === 'querySelectorAll' ? sel => (sel === selector ? [button] : []) : t[k]), set: (t, k, v) => { t[k] = v; return true; } });
  R.ctx.Pages.investments.render(withButton(R.dom.getSel('#view')), Object.assign({}, ctx, { actions: withButton(ctx.actions) }));
  assert.ok(pressed.length, `${selector} is on the page`);
  pressed[pressed.length - 1]();
}

test('“Use this for taxes” on Investments changes the dividends alone', async () => {
  const R = await open({ change: typedDividends });
  await investmentsButton(R, '[data-iv-div]');
  await R.saveElsewhere(setTuition);
  const before = await R.stored();
  R.dom.getSel('[data-iv-usediv]').emit('click');
  await R.settle();
  const after = await R.stored(), div = after.otherIncome.qualifiedDividends;
  assert.strictEqual(tuition(after), ELSEWHERE);
  assert.strictEqual(div.status, 'feed');
  assert.strictEqual(div.amount, R.ctx.PepperState.bankDividends(R.H.S, 2026).projectedQualified);
  before.otherIncome.qualifiedDividends = div; before.savedAt = after.savedAt;
  assert.deepStrictEqual(after, before, 'nothing else moved');
});

const DIVIDENDS = `Run Date,Account,Account Number,Action,Symbol,Description,Type,Price ($),Quantity,Commission ($),Fees ($),Accrued Interest ($),Amount ($),Settlement Date
11/17/2026,Individual,X00000001,DIVIDEND RECEIVED AAA ETF UNITS (VTI) (Cash),VTI,AAA ETF UNITS,Cash,"",0,"","","",52,""
06/12/2026,Individual,X00000001,DIVIDEND RECEIVED AAA ETF UNITS (VTI) (Cash),VTI,AAA ETF UNITS,Cash,"",0,"","","",31,""
`;
test('importing Fidelity files saves no tax inputs, so a figure another tab saves meanwhile stays, and the dividends taxes use follow the import', async () => {
  const R = await open(), dividends = () => R.H.S.tax[2026].inputs.otherIncome.qualifiedDividends.amount;
  await investmentsButton(R, '[data-iv-import]');
  const input = R.dom.getSel('#iv-file'), before = await R.stored(), shown = dividends();
  input.files = [{ name: 'activity.csv', text: async () => DIVIDENDS }];
  input.emit('change');
  await R.settle();
  let once = true;
  R.net = async (u, m, resp) => {
    if (u !== '/api/hub' || !once) return undefined;
    once = false;
    const early = await API.hub(R.store);
    await R.saveElsewhere(setTuition);
    return resp(200, early.raw, 'application/json');
  };
  R.dom.getSel('[data-iv-save]').emit('click', { currentTarget: {} });
  await R.settle();
  assert.ok(R.log.some(l => l.method === 'PUT' && l.key === 'profile/fidelity'), 'the import is saved');
  assert.strictEqual(once, false, 'the page read everything again');
  assert.notStrictEqual(dividends(), shown, 'the import moves the dividends');
  assert.strictEqual(dividends(), R.ctx.PepperState.bankDividends(R.H.S, 2026).projectedQualified);
  const after = await R.stored();
  assert.strictEqual(tuition(after), ELSEWHERE);
  setTuition(before); before.savedAt = after.savedAt;
  assert.deepStrictEqual(after, before, 'nothing else moved');
});

for (const [why, fail] of Object.entries(FAILURES)) {
  test(`a tax change made when the inputs can’t be read saves nothing, says so and stays to try again: ${why}`, async () => {
    const R = await open();
    await R.edit('sli');
    await R.saveElsewhere(setTuition);
    const before = await R.stored(), puts = R.log.length;
    R.net = (u, m, resp) => (u === `/api/data/${KEY}` && m === 'GET' ? fail(resp) : undefined);
    await typedLoanInterest(R);
    assert.deepStrictEqual(await R.stored(), before);
    assert.deepStrictEqual(R.log.slice(puts).filter(l => l.key), [], 'nothing was sent, the estimate and the plan included');
    assert.strictEqual(R.status(), 'error');
    assert.match(R.note(), /couldn’t save your tax change.*Try again</);
    await R.tell(['budgets/daily']);
    assert.strictEqual(loanInterest(R.H.S.tax[2026].inputs), TYPED, 'a live reload keeps what was typed');
    await R.retry();
    assert.match(R.note(), /Try again</, 'still down, it still says so');
    R.net = null;
    await R.retry();
    assert.deepStrictEqual([tuition(await R.stored()), loanInterest(await R.stored())], [ELSEWHERE, TYPED]);
    assert.strictEqual(R.note(), '');
    assert.strictEqual(R.status(), 'saved');
  });
}

test('while a tax change waits to be saved, another save never makes the page say saved, and a live reload reads once', async () => {
  const R = await open();
  await R.edit('sli');
  let reads = 0;
  R.net = (u, m, resp) => {
    if (u === '/api/hub') reads++;
    return u === `/api/data/${KEY}` && m === 'GET' ? FAILURES['Pepper answers 500'](resp) : undefined;
  };
  await typedLoanInterest(R);
  assert.strictEqual(R.status(), 'error');
  await (await R.go('home')).alertAction('dismiss', 'tax-file-2026');
  await R.settle();
  assert.strictEqual(R.status(), 'error', 'the dismissed alert saved, the tax change didn’t');
  reads = 0;
  await R.tell(['budgets/daily']);
  await R.settle();
  assert.strictEqual(reads, 1, 'the live reload doesn’t start over and over');
  R.net = null;
  await R.retry();
  assert.deepStrictEqual([loanInterest(await R.stored()), R.status()], [TYPED, 'saved']);
});

test('marking the year filed when the inputs can’t be read saves nothing and says so, from the slider and from the alert', async () => {
  for (const act of [async R => { await R.go('taxes'); await R.slide(); }, async R => { await (await R.go('home')).alertAction('filed', 'tax-file-2026'); await R.settle(); }]) {
    const R = await open();
    R.net = (u, m, resp) => (u === `/api/data/${KEY}` && m === 'GET' ? FAILURES['the connection drops'](resp) : undefined);
    await act(R);
    assert.strictEqual((await R.stored()).filed, undefined);
    assert.match(R.note(), /couldn’t save your tax change/);
    R.net = null;
    await R.retry();
    assert.strictEqual((await R.stored()).filed, DAY);
  }
});

test('a save that lands between this page’s read and its write is kept: the page reads again and adds its own change', async () => {
  const R = await open();
  await R.edit('sli');
  let once = true;
  R.net = async (u, m, resp) => {
    if (u !== `/api/data/${KEY}` || m !== 'GET' || !once) return undefined;
    once = false;
    const early = (await R.store.getDoc(KEY)).text;
    await R.saveElsewhere(setTuition);
    return resp(200, early, 'application/json');
  };
  await typedLoanInterest(R);
  assert.deepStrictEqual([tuition(await R.stored()), loanInterest(await R.stored())], [ELSEWHERE, TYPED]);
  assert.strictEqual(R.status(), 'saved');
});

test('a change made while the one before is still being sent waits for it, so the late one can’t replace it', async () => {
  const R = await open();
  await R.edit('');
  let arrive, held = null;
  R.net = async (u, m) => {
    if (u !== `/api/data/${KEY}` || m !== 'PUT' || held) return undefined;
    held = new Promise(ok => { arrive = ok; });
    await held;
    return undefined;
  };
  await R.type('adjustments.studentLoanInterest.amount', 14);
  assert.ok(held, 'the first save is on its way');
  await typedLoanInterest(R);
  await R.type('education.qualifiedExpensesPaid.amount', ELSEWHERE);
  const meanwhile = R.status();
  arrive();
  await R.settle();
  assert.deepStrictEqual([tuition(await R.stored()), loanInterest(await R.stored())], [ELSEWHERE, TYPED]);
  assert.deepStrictEqual([meanwhile, R.status()], ['saving', 'saved']);
});

test('a typed figure changes that field alone, and no followed figure on screen moves', async () => {
  for (const day of ['2026-10-22', DAY]) {
    const R = await open({ day });
    await R.edit('sli');
    const before = await R.stored(), shown = copy(R.H.S.tax[2026].inputs.otherIncome);
    await typedLoanInterest(R);
    const after = await R.stored();
    before.adjustments.studentLoanInterest.amount = TYPED; before.savedAt = after.savedAt;
    assert.deepStrictEqual(after, before, day);
    assert.deepStrictEqual(copy(R.H.S.tax[2026].inputs.otherIncome), shown, `${day}: the followed figures read as they did`);
  }
});

test('Mark confirmed and “Type it instead” keep the followed amount that was on screen; “Use this figure” follows again', async () => {
  const at = 'otherIncome.taxableInterest';
  for (const [data, status] of [[{ txConfirm: `${at}.status` }, 'confirmed'], [{ txFollow: 'int', on: '' }, 'estimated']]) {
    const R = await open();
    await R.edit('int');
    const { amount } = R.H.S.tax[2026].inputs.otherIncome.taxableInterest;
    assert.notStrictEqual((await R.stored()).otherIncome.taxableInterest.amount, amount, 'the stored amount is behind');
    await R.press(data);
    const pinned = (await R.stored()).otherIncome.taxableInterest;
    assert.deepStrictEqual([pinned.status, pinned.amount], [status, amount]);
    await R.press({ txFollow: 'int', on: 'feed' });
    assert.strictEqual((await R.stored()).otherIncome.taxableInterest.status, 'feed');
    await R.H.loadAll();
    assert.strictEqual(R.H.S.tax[2026].inputs.otherIncome.taxableInterest.amount, amount);
  }
});

test('a gain you pin is the one on screen, not an older planned sale still in the stored inputs', async () => {
  const R = await open({ change: docs => { Object.assign(docs[KEY].otherIncome.longTermGains, { amount: 615.4, status: 'sales', planned: { on: '2026-12-03', from: 'Sell some first', amount: 615.4 } }); } });
  await R.edit('ltg');
  assert.strictEqual(R.H.S.tax[2026].inputs.otherIncome.longTermGains.amount, 0, 'the plan no longer counts on that sale');
  await R.press({ txFollow: 'ltg', on: '' });
  const g = (await R.stored()).otherIncome.longTermGains;
  assert.deepStrictEqual([g.status, g.amount, g.planned], ['estimated', 0, undefined]);
});

test('followed figures are right on every page and in the connector with nothing written to the tax inputs, and after new data', async () => {
  const R = await open(), first = await R.stored(), U = R.ctx.UI;
  const agree = async when => {
    const said = await (await connectorOf(R)).call('taxes'), I = R.H.S.tax[2026].inputs, net = said.estimate.net[said.estimate.net.usedInLedger];
    assert.strictEqual(I.otherIncome.taxableInterest.amount, said.estimate.federal.interest, `${when}: interest`);
    assert.strictEqual(I.otherIncome.qualifiedDividends.amount, said.estimate.federal.qualifiedDividends, `${when}: dividends`);
    assert.strictEqual(I.w2[0].federalWages, said.estimate.federal.wages, `${when}: wages`);
    const ctx = await R.go('taxes'), page = R.view(), plain = page.replace(/<[^>]+>/g, '');
    assert.ok(page.includes(`${U.money(said.estimate.federal.interest)} · Form 1099-INT`), `${when}: Taxes shows the interest`);
    assert.ok(plain.includes(U.money(Math.abs(net), 2)), `${when}: Taxes shows ${net}`);
    assert.strictEqual(R.ctx.Pages.taxes.find(ctx, R.ctx.Search.parse('taxes', DAY))[0].amt, U.money(Math.abs(net), 2), `${when}: the menu`);
    await investmentsButton(R, '[data-iv-div]');
    const sheet = String(R.dom.getSel('#hub-insp-body').innerHTML);
    assert.ok(sheet.includes('Taxes use this') && sheet.includes(U.money(said.estimate.federal.qualifiedDividends, 0)), `${when}: Investments`);
    const back = R.H.S.events.filter(e => e.source === 'taxes/2026').reduce((a, e) => a + e.amount, 0);
    assert.strictEqual(back, Math.round(said.estimate.chosenFederalRefund + said.estimate.newYork.refund), `${when}: the plan’s refund`);
    return said.estimate.federal.interest;
  };
  const before = await agree('on opening');
  assert.notStrictEqual(before, first.otherIncome.taxableInterest.amount, 'the stored amount isn’t what’s shown');
  const li = JSON.parse(R.store.docs.get('imports/banks').text);
  li.interestByMonth = Object.assign({}, li.interestByMonth, { '2026-10': ((li.interestByMonth || {})['2026-10'] || 0) + 75 });
  R.store.docs.set('imports/banks', { text: JSON.stringify(li), savedAt: null });
  await R.H.loadAll(); R.H.route(); await R.settle();
  R.net = null;
  const again = await open({ shut: true });
  for (const [k, v] of R.store.docs) again.store.docs.set(k, v);
  await again.boot();
  R.store.docs.set('plans/events', again.store.docs.get('plans/events'));
  await R.H.loadAll();
  assert.notStrictEqual(await agree('after new interest'), before);
  assert.deepStrictEqual(await R.stored(), first, 'the tax inputs are as they were');
  assert.deepStrictEqual(again.taxPuts(), []);
});

test('the connector enters a form, files the year and undoes it on a versioned document, and says which figures are only as saved', async () => {
  const R = await open();
  await R.edit('sli');
  await typedLoanInterest(R);
  const C = await connectorOf(R), before = await C.inputs();
  assert.ok(before.savedAt, 'the page’s save gave it a version');
  const apply = async (tool, args) => { const p = await C.call(tool, args); assert.ok(p.proposed, JSON.stringify(p)); const a = await MW.applyProposal(C.store, C.ctx.writes, p.proposal, { today: DAY }); assert.ok(a.applied); return Object.assign({ detail: p.detail }, a); };
  const form = await apply('enter_tax_figures', { year: 2026, form: '1099-INT', figures: { amount: 318.4 } });
  assert.match(JSON.stringify(form.detail), /the figure from your accounts → 318\.4/);
  await apply('mark_taxes_filed', { year: 2026 });
  const after = await C.inputs();
  assert.deepStrictEqual([after.otherIncome.taxableInterest.amount, after.filed, loanInterest(after)], [318.4, DAY, TYPED]);
  assert.notStrictEqual(after.savedAt, before.savedAt);
  const { changes } = await C.call('changes');
  for (const c of changes) await C.ctx.writes.undo(c.change);
  const undone = await C.inputs();
  assert.deepStrictEqual(Object.assign({}, undone, { savedAt: null }), Object.assign({}, before, { savedAt: null }));
  assert.match((await C.call('get', { key: KEY })).note, /as they were last saved.*use the taxes tool/);
});
