const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const root = path.join(__dirname, '..');
const API = require(path.join(root, 'api', 'handlers.js'));
const SH = require(path.join(root, 'api', 'shapes.js'));
const Demo = require(path.join(root, 'api', 'demo.js'));
const { D1Store } = require(path.join(root, 'api', 'stores', 'd1.js'));
const { d1 } = require('./helpers/d1-sqlite.js');
const { demoSeed } = require('./helpers/demo.js');

const parse = v => (typeof v === 'string' ? JSON.parse(v) : v);
const EVENTS = SH.EVENTS_PLAN_SHAPE;
async function database() {
  const s = new D1Store(d1());
  await s.migrate();
  for (const [k, text] of Object.entries(demoSeed('2026-12-10').docs)) await s.putDoc(k, text, {});
  return s;
}
const read = async (db, key) => JSON.parse((await db.getDoc(key)).text);
const save = (db, key, doc) => API.data(db, { method: 'PUT', key, body: JSON.stringify(doc), ifMatch: doc.savedAt });

test('every event and planned expense in the demo has the shape a save checks', () => {
  const docs = ['2026-11-05', '2026-11-27', '2026-12-20'].flatMap(today => Object.entries(Demo.build(today).docs)
    .filter(([k]) => k === 'plans/events' || k.startsWith('expenses/')).map(([k, v]) => [`${today} ${k}`, k === 'plans/events' ? EVENTS : SH.EXPENSE_SHAPE, parse(v).plan]));
  assert.ok(docs.length >= 12, `${docs.length} documents`);
  assert.deepStrictEqual(docs.map(([k, shape, plan]) => [k, SH.problems(shape, plan)]).filter(d => d[1].length), []);
});

test('a planned expense with no dates yet keeps no event in the shared list until it has one', async () => {
  const db = await database(), Ex = require(path.join(root, 'core', 'expenses.js')), x = Ex.blank('project', 'Someday couch', null, null);
  const put = async plan => { const cur = await db.getDoc('expenses/couch'); return API.data(db, { method: 'PUT', key: 'expenses/couch', body: JSON.stringify({ savedAt: cur ? JSON.parse(cur.text).savedAt : null, plan }), ifMatch: cur ? JSON.parse(cur.text).savedAt : null }); };
  const event = async () => (await read(db, 'plans/events')).plan.events.find(e => e.expense === 'couch');
  assert.strictEqual((await put(x)).status, 200);
  assert.strictEqual(await event(), undefined, 'undated: no event');
  assert.strictEqual((await put(Object.assign({}, x, { start: '2027-03-01', end: '2027-03-01' }))).status, 200);
  assert.strictEqual((await event()).date, '2027-03-01', 'dated: its event');
  assert.strictEqual((await put(Object.assign({}, x, { start: null, end: null }))).status, 200);
  assert.strictEqual(await event(), undefined, 'undated again: its event goes, as the models ignored it');
  const events = await read(db, 'plans/events');
  events.plan.events.push({ id: 'sofa', label: 'Sofa', date: '2027-04', amount: -700, applies: 'all' });
  assert.strictEqual((await save(db, 'plans/events', events)).status, 200);
  assert.strictEqual((await put(Object.assign({}, x, { event: 'sofa' }))).status, 200);
  assert.deepStrictEqual((await read(db, 'plans/events')).plan.events.find(e => e.id === 'sofa'), { id: 'sofa', label: 'Sofa', date: '2027-04', amount: -700, applies: 'all' }, 'a hand-made event it links to is left alone while it has no dates');
});

test('a save that adds a malformed event is refused, says which field, and saves nothing', async () => {
  const db = await database(), doc = await read(db, 'plans/events'), was = JSON.stringify(doc);
  doc.plan.events.push({ id: 'ski', label: 'Ski trip', date: 'January', amount: '-600', applies: 'all', payments: [{ date: '2027-01-10', amount: -600, paid: 'no' }] });
  const r = await save(db, 'plans/events', doc);
  assert.strictEqual(r.status, 400);
  assert.strictEqual(r.text, 'plans/events wasn\'t saved: events[ski].date should be a month (YYYY-MM) or a day (YYYY-MM-DD); events[ski].amount should be a number; events[ski].payments[0].paid should be true or false.');
  assert.strictEqual(JSON.stringify(await read(db, 'plans/events')), was);
  const noId = await read(db, 'plans/events');
  noId.plan.events.push({ label: 'Concert', date: '2027-02', amount: -80 });
  assert.match((await save(db, 'plans/events', noId)).text, /events\[\d+\]\.id is missing; events\[\d+\]\.applies is missing\.$/);
  const reminder = await read(db, 'plans/events');
  reminder.plan.reminders = [{ id: 'passport', label: 'Renew your passport', date: '2026-12' }, { date: '2027-03-15', note: 3 }];
  assert.strictEqual((await save(db, 'plans/events', reminder)).text, 'plans/events wasn\'t saved: reminders[passport].date should be a day (YYYY-MM-DD); reminders[1].id is missing; reminders[1].label is missing; reminders[1].note should be text.');
  assert.strictEqual(JSON.stringify(await read(db, 'plans/events')), was);
});

test('a save that leaves an event as it was goes through, even one stored before saves were checked', async () => {
  const db = await database(), doc = await read(db, 'plans/events');
  doc.plan.events.push({ id: 'old', label: 'Typed by hand', date: '2027-3', amount: -40, applies: 'all' });
  await db.putDoc('plans/events', JSON.stringify(doc), { guard: true, ifMatch: doc.savedAt });
  const next = await read(db, 'plans/events');
  next.plan.events.unshift({ id: 'gift', label: 'Gift', date: '2026-12-20', amount: -50, applies: 'all' });
  next.plan.events.find(e => e.id === 'old').note = 'still to fix';
  assert.strictEqual((await save(db, 'plans/events', next)).status, 200);
  next.savedAt = (await read(db, 'plans/events')).savedAt;
  next.plan.events.find(e => e.id === 'gift').amount = 'fifty';
  assert.strictEqual((await save(db, 'plans/events', next)).text, 'plans/events wasn\'t saved: events[gift].amount should be a number.');
});

test('an entry stored malformed doesn\'t block a save that moves it, and a new malformed one beside it is still refused', async () => {
  const db = await database(), doc = await read(db, 'plans/events');
  doc.plan.events.push({ id: 'split', label: 'Split rent', date: '2027-03-01', amount: -90, applies: 'all', payments: [{ date: '2027-03-01', amount: -45, paid: false }, { date: '2027-04', amount: -45, paid: false }] });
  doc.plan.events.push({ label: 'No id yet', date: '2027-05', amount: -20, applies: 'all' });
  await db.putDoc('plans/events', JSON.stringify(doc), { guard: true, ifMatch: doc.savedAt });
  const fresh = async () => read(db, 'plans/events');
  let next = await fresh();
  next.plan.events.find(e => e.id === 'split').payments.shift();
  assert.deepStrictEqual([(await save(db, 'plans/events', next)).status], [200], 'the old payment, now first, is as it was');
  next = await fresh();
  next.plan.events.splice(0, 1);
  next.plan.events.unshift({ id: 'gift', label: 'Gift', date: '2026-12-20', amount: -50, applies: 'all' });
  assert.strictEqual((await save(db, 'plans/events', next)).status, 200, 'the event with no id, moved, is as it was');
  next = await fresh();
  next.plan.events.push({ id: 'split', label: 'Split rent again', date: 'next spring', amount: -90, applies: 'all' });
  assert.strictEqual((await save(db, 'plans/events', next)).text, 'plans/events wasn\'t saved: events[split].date should be a month (YYYY-MM) or a day (YYYY-MM-DD).');
  next = await fresh();
  next.plan.events.find(e => e.id === 'split').payments[0].date = 'May';
  assert.strictEqual((await save(db, 'plans/events', next)).text, 'plans/events wasn\'t saved: events[split].payments[0].date should be a day (YYYY-MM-DD).', 'a malformed value changed to another is refused');
});

test('a day or month that isn\'t on the calendar is refused, as the write tools refuse it', async () => {
  const db = await database(), doc = await read(db, 'plans/events');
  doc.plan.events.push({ id: 'feb31', label: 'Feb 31 concert', date: '2027-02-31', amount: -80, applies: 'all' }, { id: 'm13', label: 'Month 13', date: '2027-13', amount: -10, applies: 'all' });
  assert.strictEqual((await save(db, 'plans/events', doc)).text, 'plans/events wasn\'t saved: events[feb31].date should be a month (YYYY-MM) or a day (YYYY-MM-DD); events[m13].date should be a month (YYYY-MM) or a day (YYYY-MM-DD).');
});

test('a planned expense saved with a malformed part or option is refused, and one with its own shape goes through', async () => {
  const db = await database(), key = (await db.docKeys()).find(k => k.startsWith('expenses/')), doc = await read(db, key);
  const good = JSON.parse(JSON.stringify(doc));
  good.plan.items.push({ id: 'spare-shelf', name: 'Shelf', guess: 300, options: [{ id: 'oak-shelf', title: 'Oak shelf', price: null, store: 'IKEA' }], paid: { amount: 280, date: '2026-11-20', by: 'you' } });
  assert.strictEqual((await save(db, key, good)).status, 200);
  const bad = await read(db, key);
  bad.plan.items.find(it => it.id === 'spare-shelf').options[0].price = '$140';
  bad.plan.items.find(it => it.id === 'spare-shelf').per = 'month';
  bad.plan.kind = 'vacation';
  const r = await save(db, key, bad);
  assert.strictEqual(r.text, `${key} wasn't saved: kind should be one of envelope, trip, project; items[spare-shelf].per should be one of day, week; items[spare-shelf].options[oak-shelf].price should be a number.`);
  assert.strictEqual((await read(db, key)).plan.items.find(it => it.id === 'spare-shelf').options[0].price, null);
});

test('a malformed push from a pull is refused whole and names what\'s wrong', async () => {
  const db = await database(), before = await db.series('daily');
  const row = { date: '2099-01-01', key: 'gym', amount: 5, count: 1 };
  const cases = [
    [{ series: { daily: { upsert: [row, Object.assign({}, row, { date: '2099-01-02', amount: '7.50' })] } } }, 'series.daily.upsert[1].amount should be a number'],
    [{ series: { daily: { delete: [{ date: '2099-01-01' }] } } }, 'series.daily.delete[0].key is missing'],
    [{ series: { budgets: { upsert: [row] } } }, 'series.budgets isn\'t a series Pepper keeps'],
    [{ series: { daily: { upsert: [row] } }, derived: { views: {} } }, 'derived isn\'t part of a push'],
    [{ series: { daily: { upsert: [row] } }, extra: true }, 'extra isn\'t part of a push'],
    [{ openings: { p1: { asOf: '2099-01-01' } } }, 'openings.p1.accounts is missing'],
    [{ series: { daily: { upsert: [row] } }, docs: { 'imports/banks': null } }, 'docs.imports/banks should be an object'],
    [{ series: { daily: { upsert: [row] }, toString: { upsert: [row] } } }, 'series.toString isn\'t a series Pepper keeps'],
    [JSON.parse('{"series":{"daily":{"upsert":[{"date":"2099-01-01","key":"gym","amount":5}]},"__proto__":{"upsert":[]}}}'), 'series.__proto__ isn\'t a series Pepper keeps'],
    [{ series: { daily: { upsert: [row] }, balances: { upsert: [{ date: '2099-01-01', account: 'chk', balance: 9 }] } } }, 'series.balances.upsert[0].bucket is missing'],
    [{ series: { daily: { upsert: [row] }, transactions: { upsert: [{ id: 't1', date: '2099-01-01', key: 'gym', amount: 5, name: ['GYM'] }] } } }, 'series.transactions.upsert[t1].name should be text'],
  ];
  for (const [push, said] of cases) {
    const r = await API.importPush(db, push);
    assert.deepStrictEqual([r.status, r.text], [400, `Pepper didn't take the push: ${said}.`]);
  }
  assert.deepStrictEqual(await db.series('daily'), before, 'nothing from a refused push lands');
  assert.strictEqual((await API.importPush(db, { series: { daily: { upsert: [row] } } })).status, 200);
});
