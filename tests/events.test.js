const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const Ev = require(path.join(__dirname, '..', 'core', 'events.js'));
const B = require(path.join(__dirname, '..', 'core', 'budget.js'));
const F = require(path.join(__dirname, '..', 'core', 'forecast.js'));

const D = 'job';
const events = [
  { id: 'trip', label: 'Trip', date: '2026-12-05', amount: -850, applies: 'all', match: ['events/Travel'] },
  { id: 'desk', label: 'Desk', date: '2027-02', amount: -500, applies: { [D]: ['a'] } },
  { id: 'party', label: 'Party', date: '2027-02-10', amount: -200, applies: { [D]: ['b'] } },
  { id: 'lease', label: 'Lease', date: '2027-01', amount: -900, months: 3, applies: 'all' },
  { id: 'refund', label: 'Refund', date: '2027-02-20', amount: 300, applies: 'all' },
];

test('a decision sees its events in its own format, and edits go back to the shared list', () => {
  const view = Ev.forDecision(events, D, ['a', 'b']);
  assert.deepStrictEqual(view.map(e => [e.id, e.applies]), [['trip', 'both'], ['desk', 'a'], ['party', 'b'], ['lease', 'both'], ['refund', 'both']]);
  view[1].amount = -650;
  const back = Ev.fromDecision(events, view, D, ['a', 'b']);
  assert.deepStrictEqual(back.find(e => e.id === 'desk'), Object.assign({}, events[1], { amount: -650 }));
  assert.strictEqual(back.find(e => e.id === 'trip').applies, 'all');
});

test('a budget period reserves the events inside it on the plan’s path', () => {
  const period = { start: '2027-01-01', end: '2027-02-28', eventNotes: { desk: { spentBefore: 100 } } };
  const f = Ev.forPeriod(period, events, { [D]: 'a' });
  assert.deepStrictEqual(f.reserves.map(r => [r.id, r.total, r.spentBefore]), [['desk', 500, 100], ['lease#1', 300, 0], ['lease#2', 300, 0]]);
  assert.deepStrictEqual(f.incoming.map(x => [x.id, x.amount]), [['refund', 300]]);
  assert.ok(!f.reserves.some(r => r.id === 'party'), 'option b’s party isn’t on path a');
  assert.deepStrictEqual(B.basePath([{ id: D, base: 'a' }, { id: 'other' }]), { [D]: 'a' });
});

test('a spread event is paid month by month in the forecast', () => {
  const R = F.run({ today: '2026-12-31', events: [events[3]], periods: [], balances: [{ date: '2026-12-31', account: 'checking', balance: 5000 }], accounts: [{ id: 'checking', bucket: 'cash' }] }, { until: '2027-04-01', assumptions: {} });
  assert.deepStrictEqual(R.months.filter(m => m.events.length).map(m => [m.ym, m.events.map(e => [e.label, e.amount])]),
    [['2027-01', [['Lease (1 of 3)', -300]]], ['2027-02', [['Lease (2 of 3)', -300]]], ['2027-03', [['Lease (3 of 3)', -300]]]]);
});

test('a payment can carry its own payback: the reserve in its period expects it, the others don’t', () => {
  const cabin = { id: 'cabin', label: 'Cabin share', date: '2027-02-12', amount: -500, applies: 'all', match: ['rent'], payments: [
    { date: '2027-02-03', amount: -0, paid: false, payback: { from: 'Sam', amount: 60, by: '2027-02-03' } },
    { date: '2027-02-12', amount: -150, paid: false, payback: { from: 'Sam', amount: 450, by: '2027-02-12' } },
    { date: '2027-03-10', amount: -140, paid: false }, { date: '2027-03-26', amount: -210, paid: false }] };
  const feb = Ev.forPeriod({ start: '2027-02-01', end: '2027-02-19' }, [cabin]).reserves;
  assert.deepStrictEqual(feb.map(r => [r.id, r.total, r.date, r.payback]), [['cabin', 150, '2027-02-12', { from: 'Sam', amount: 510, by: '2027-02-12' }]]);
  assert.deepStrictEqual(feb[0].match, ['rent']);
  const mar = Ev.forPeriod({ start: '2027-02-20', end: '2027-03-31' }, [cabin]).reserves;
  assert.deepStrictEqual(mar.map(r => [r.id, r.total, r.payback]), [['cabin', 350, undefined]]);
});

test('the demo’s events: unique ids, valid dates, and every option-specific event names a real option', () => {
  const { docs } = require('../api/demo.js').build('2026-12-10'), list = docs['plans/events'].plan.events, reg = docs.decisions, ids = new Set();
  assert.ok(list.length > 3);
  for (const e of list) {
    assert.ok(!ids.has(e.id), `duplicate id ${e.id}`); ids.add(e.id);
    assert.ok(/^\d{4}-\d{2}(-\d{2})?$/.test(e.date), `${e.id} date`);
    if (e.applies !== 'all') for (const [dec, opts] of Object.entries(e.applies)) {
      const d = reg.find(x => x.id === dec);
      assert.ok(d, `${e.id}: unknown simulation ${dec}`);
      for (const o of opts) assert.ok(d.options.some(x => x.key === o), `${e.id}: unknown option ${o}`);
    }
  }
});

test('a new $0 item stays in the list it was added to, and a round trip through a decision keeps budget fields', () => {
  const list = [{ id: 'n1', label: 'New expense', date: '2026-11-20', amount: 0, kind: 'out', applies: 'all' },
    { id: 'n2', label: 'Money you expect', date: '2026-11-01', amount: 0, kind: 'in', applies: 'all' }];
  const f = Ev.forPeriod({ start: '2026-11-01', end: '2026-11-30' }, list, {});
  assert.deepStrictEqual([f.reserves.map(r => r.id), f.incoming.map(r => r.id)], [['n1'], ['n2']]);
  const back = Ev.fromDecision(events, Ev.forDecision(events, D, ['a', 'b']), D, ['a', 'b']);
  assert.deepStrictEqual(back.find(e => e.id === 'trip'), events[0], 'match and the exact day survive');
  assert.deepStrictEqual(back.find(e => e.id === 'lease').months, 3);
});

test('an event that depends on another decision follows that decision’s chosen option', () => {
  const evs = [{ id: 'move', label: 'Move', date: '2027-02', amount: -1000, applies: { job: ['a'] } }, { id: 'stay', label: 'Stay', date: '2027-02', amount: -50, applies: { job: ['b'] } }];
  const view = Ev.forDecision(evs, 'car', ['buy', 'lease'], { job: 'a' });
  assert.deepStrictEqual(view.map(e => [e.id, e.applies]), [['move', 'both']], 'on job a either way; job b’s item never happens');
  assert.deepStrictEqual(Ev.forDecision(evs, 'car', ['buy', 'lease']).map(e => e.id), ['move', 'stay'], 'without a path, both');
});

test('saving from a decision keeps another decision’s items tied to it, and writes each once', () => {
  const evs = [{ id: 'move', label: 'Move', date: '2027-02', amount: -1000, applies: { job: ['a'] } }, { id: 'stay', label: 'Stay', date: '2027-02', amount: -50, applies: { job: ['b'] } },
    { id: 'trip', label: 'Trip', date: '2027-03', amount: -400, applies: 'all' }];
  const view = Ev.forDecision(evs, 'car', ['buy'], { job: 'a', car: 'buy' });
  view.find(e => e.id === 'move').amount = -1200;
  view.push({ id: 'n1', label: 'Laptop', date: '2027-04', amount: -1300, applies: 'all' });
  const back = Ev.fromDecision(evs, view, 'car', ['buy'], { job: 'a', car: 'buy' });
  assert.deepStrictEqual(back.map(e => [e.id, JSON.stringify(e.applies), e.amount]).sort(), [['move', '{"job":["a"]}', -1200], ['n1', '"all"', -1300], ['stay', '{"job":["b"]}', -50], ['trip', '"all"', -400]]);
});

test('a reserve knows the last day its money can move: its `to`, or a month-dated event\'s month end', () => {
  const list = [
    { id: 'bike', label: 'Bike', date: '2027-06', amount: -1300, applies: 'all' },
    { id: 'state', label: 'State tax', date: '2027-04', from: '2027-03-01', to: '2027-04-15', amount: -900, applies: 'all' },
    { id: 'day', label: 'Dinner', date: '2027-06-10', amount: -60, applies: 'all' },
    { id: 'monitor', label: 'Monitor', date: '2028-02', amount: -900, applies: 'all' },
  ];
  const june = Ev.forPeriod({ start: '2027-06-01', end: '2027-06-30' }, list, {}).reserves, apr = Ev.forPeriod({ start: '2027-04-01', end: '2027-04-30' }, list, {}).reserves;
  assert.strictEqual(june.find(r => r.id === 'bike').until, '2027-06-30');
  assert.ok(!('until' in june.find(r => r.id === 'day')), 'a dated one closes a week after its date, as before');
  assert.deepStrictEqual([apr.find(r => r.id === 'state').until, apr.find(r => r.id === 'state').from], ['2027-04-15', '2027-03-01']);
  assert.strictEqual(Ev.forPeriod({ start: '2028-02-01', end: '2028-02-29' }, list, {}).reserves.find(r => r.id === 'monitor').until, '2028-02-29', 'a leap year’s February');
});

test('the days an event’s money can move on reach the day it’s set for, and a plan keeps its own', () => {
  const tax = more => Ev.windowOf(Object.assign({ date: '2027-04-15', from: '2027-02-15', to: '2027-04-15' }, more));
  assert.deepStrictEqual(tax(), { from: '2027-02-15', to: '2027-04-15' });
  assert.deepStrictEqual(tax({ date: '2027-04' }), { from: '2027-02-15', to: '2027-04-15' }, 'a month it’s already in');
  assert.deepStrictEqual(tax({ date: '2027-05-10' }), { from: '2027-02-15', to: '2027-05-10' });
  assert.deepStrictEqual(tax({ date: '2028-02' }), { from: '2027-02-15', to: '2028-02-29' });
  assert.deepStrictEqual(tax({ date: '2027-01-06' }), { from: '2027-01-06', to: '2027-04-15' });
  assert.deepStrictEqual(tax({ date: '2027-05-10', expense: 'trip' }), { from: '2027-02-15', to: '2027-04-15' });
  assert.deepStrictEqual([tax({ date: undefined }), Ev.windowOf({ date: '2027-05-10' })], [{ from: '2027-02-15', to: '2027-04-15' }, {}]);
});

test('a typed amount says which way it goes, and a typed 0 keeps the way it went', () => {
  const typed = (e, v, dir) => { const { amount, kind } = Ev.typeAmount(Object.assign({ id: 'x' }, e), v, dir); return [amount, kind]; };
  assert.deepStrictEqual([typed({ amount: 520 }, 900), typed({ amount: 520 }, -40), typed({ amount: -300 }, 260, 'out')], [[900, 'in'], [-40, 'out'], [-260, 'out']]);
  assert.deepStrictEqual([typed({ amount: 520 }, 0), typed({ amount: -300 }, 0), typed({ amount: 0, kind: 'in' }, 0), typed({ amount: 0, kind: 'out' }, 0)], [[0, 'in'], [0, 'out'], [0, 'in'], [0, 'out']]);
});

test('an event that claims its purchase counts it: its reserve watches the key the importer files it under', () => {
  const e = { id: 'bk', label: 'Harvest Tour, Main Hall (Denver)', date: '2026-11-03', amount: -120, applies: 'all', claim: { category: 'Gifts', name: 'sam' } };
  const r = Ev.forPeriod({ start: '2026-11-01', end: '2026-11-30' }, [e, { id: 'p', label: 'Plain', date: '2026-11-04', amount: -5, applies: 'all', match: ['events/Reunion'] }], {}).reserves;
  assert.deepStrictEqual(r.find(x => x.id === 'bk').match, ['events/Harvest Tour Main Hall (Denver)']);
  assert.deepStrictEqual(r.find(x => x.id === 'p').match, ['events/Reunion'], 'without a claim, as before');
});

test('saving from a simulation keeps hidden events untouched and keeps an event’s stored options unless edited there', () => {
  const path = { car: 'buy' };
  const hidden = [
    { id: 'removed-opt', label: 'Relocation', date: '2027-03', amount: -1200, applies: { job: ['gone'] } },
    { id: 'both-and-other', label: 'Parking', date: '2027-03', amount: -300, applies: { job: ['a'], car: ['lease'] } },
    { id: 'other-only', label: 'Lease fee', date: '2027-03', amount: -400, applies: { car: ['lease'] } },
    { id: 'archived-ev', label: 'Old trip', date: '2026-10', amount: -500, applies: 'all', archived: '2026-11-01' },
  ];
  const visible = [
    { id: 'all', label: 'Every', date: '2027-04', amount: -100, applies: 'all' },
    { id: 'one', label: 'Option A', date: '2027-04', amount: -200, applies: { job: ['a'] } },
    { id: 'both', label: 'Both', date: '2027-04', amount: -250, applies: { job: ['a', 'b'] } },
    { id: 'mixed', label: 'With gone', date: '2027-04', amount: -350, applies: { job: ['a', 'gone'] } },
    { id: 'car-buy', label: 'Car buy', date: '2027-04', amount: -450, applies: { car: ['buy'] } },
    { id: 'combo', label: 'Combo', date: '2027-04', amount: -550, applies: { job: ['a'], car: ['buy'] } },
    { id: 'plain', label: 'No applies', date: '2027-04', amount: -50 },
  ];
  const stored = hidden.concat(visible);
  for (const keys of [['a', 'b'], ['a']]) {
    const view = Ev.forDecision(stored, 'job', keys, path);
    assert.deepStrictEqual(view.map(e => e.id), visible.map(e => e.id), `keys=${keys}: only visible events are shown`);
    assert.deepStrictEqual(Ev.fromDecision(stored, view, 'job', keys, path), stored, `keys=${keys}: untouched round trip is identical`);

    const edited = view.map(e => Object.assign({}, e));
    edited.find(e => e.id === 'all').amount = -180;
    edited.splice(edited.findIndex(e => e.id === 'one'), 1);
    edited.push({ id: 'added', label: 'Added', date: '2027-05', amount: -90, applies: 'all' });
    const after = Ev.fromDecision(stored, edited, 'job', keys, path);
    for (const h of hidden) assert.deepStrictEqual(after.find(e => e.id === h.id), h, `keys=${keys}: hidden ${h.id} stays verbatim`);
    assert.strictEqual(after.find(e => e.id === 'one'), undefined, 'shown event removed on page is dropped');
    assert.strictEqual(after.find(e => e.id === 'all').amount, -180);
    assert.deepStrictEqual(after.find(e => e.id === 'mixed').applies, { job: ['a', 'gone'] }, 'removed option kept when applies was untouched');
    assert.strictEqual('applies' in after.find(e => e.id === 'plain'), false, 'missing applies stays omitted when untouched');
    assert.strictEqual(after.find(e => e.id === 'added').applies, 'all');
  }
  const view = Ev.forDecision(stored, 'job', ['a', 'b'], path);
  view.find(e => e.id === 'combo').applies = 'b';
  view.find(e => e.id === 'car-buy').applies = 'b';
  const changed = Ev.fromDecision(stored, view, 'job', ['a', 'b'], path);
  assert.deepStrictEqual(changed.find(e => e.id === 'combo').applies, { car: ['buy'], job: ['b'] }, 'other decision’s option is preserved');
  assert.deepStrictEqual(changed.find(e => e.id === 'car-buy').applies, { car: ['buy'], job: ['b'] });
  view.find(e => e.id === 'combo').applies = 'all';
  assert.deepStrictEqual(Ev.fromDecision(stored, view, 'job', ['a', 'b'], path).find(e => e.id === 'combo').applies, { car: ['buy'] });

  const solo = Ev.forDecision(stored, 'job', ['a'], path);
  assert.strictEqual(solo.find(e => e.id === 'one').applies, 'a', '1-option view still shows option-specific applies as that option');
  solo.find(e => e.id === 'one').applies = 'all';
  solo.find(e => e.id === 'all').applies = 'a';
  const soloSaved = Ev.fromDecision(stored, solo, 'job', ['a'], path);
  assert.strictEqual(soloSaved.find(e => e.id === 'one').applies, 'all', '1-option view can broaden { job: [a] } back to all');
  assert.deepStrictEqual(soloSaved.find(e => e.id === 'all').applies, { job: ['a'] }, '1-option view can narrow all to a');
  const soloAgain = Ev.forDecision(soloSaved, 'job', ['a'], path);
  soloAgain.find(e => e.id === 'all').applies = 'all';
  assert.strictEqual(Ev.fromDecision(soloSaved, soloAgain, 'job', ['a'], path).find(e => e.id === 'all').applies, 'all', 'and broaden it back to all');
});
