'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { run } = require('./helpers/hub.js');
const root = path.join(__dirname, '..');
const Demo = require(path.join(root, 'api', 'demo.js'));
const X = require(path.join(root, 'core', 'expenses.js'));

const TODAY = '2026-12-10', COLUMNS = Object.keys(X.COLUMNS);
async function boardPage(plan, extra) {
  const id = plan || 'montreal', B = Demo.build(TODAY), docs = {};
  for (const [k, v] of Object.entries(B.docs)) docs[k] = typeof v === 'string' ? v : JSON.stringify(v);
  if (extra) { const d = JSON.parse(docs[`expenses/${id}`]); d.plan.items.push(extra); docs[`expenses/${id}`] = JSON.stringify(d); }
  const R = await run(root, { seed: { docs, series: B.series }, now: Date.parse(`${TODAY}T15:00:00`), quiet: true });
  await R.boot();
  const board = { held: false }, made = [], create = R.ctx.document.createElement;
  R.ctx.CardDrag = { attach: (el, on) => Object.assign(board, on), active: () => board.held, cancel: () => { board.held = false; } };
  R.ctx.document.createElement = tag => { const el = create(tag); made.push(el); return el; };
  R.ctx.setTimeout = (f, ms) => (ms >= 5000 ? 0 : setTimeout(f, 0));
  const go = async hash => { R.ctx.location.hash = hash; R.H.route(); await R.settle(); };
  await go(`#plans/${id}`);
  const html = () => String(R.dom.getSel('#view').innerHTML), toast = () => made.find(el => /pl-toast/.test(el.className || ''));
  const column = k => [...html().match(new RegExp(`<section class="pl-col" data-col="${k}"[\\s\\S]*?</section>`))[0].matchAll(/data-part-card="([^"]+)"/g)].map(z => z[1]);
  const press = async data => { R.dom.getSel('#view').onclick({ target: { closest: sel => (sel === '.pl-page' ? {} : sel === '[data-pl]' ? { dataset: data, tagName: 'BUTTON' } : null) } }); await R.settle(); };
  return { R, board, go, html, column, press, toast,
    drop: async (pid, to, before) => { board.drop(pid, to, before == null ? null : before); await R.settle(); },
    answer: async v => { R.dom.getSel('#pl-ask-amt').value = String(v); await press({ pl: 'ask-save' }); },
    undo: async () => { toast().onclick({ target: { closest: sel => (sel === '[data-pl-undo]' ? {} : null) } }); await R.settle(); },
    plan: async () => JSON.parse((await R.store.getDoc(`expenses/${id}`)).text).plan };
}
const partOf = (plan, id) => plan.items.find(it => it.id === id);

test('the board has all five columns, every one takes a drop, and the tick and a card\'s name still work', async () => {
  const D = await boardPage();
  assert.deepStrictEqual([...D.html().matchAll(/data-col="(\w+)"/g)].map(m => m[1]), COLUMNS);
  assert.strictEqual((D.html().match(/data-col-list/g) || []).length, COLUMNS.length, 'each column has a list a card can land in');
  assert.match(D.html(), /<a class="name pl-pname" href="#plans\/montreal\/flights" draggable="false">/, 'a click on the name opens the part, and the browser won\'t drag the link');
  await D.press({ pl: 'tick', part: 'flights' });
  assert.deepStrictEqual([D.column('booked'), D.column('picked')], [['flights'], []]);
});

test('a drop on any column shows there, is saved, says what it did to the plan\'s total, and Undo puts it back', async () => {
  const D = await boardPage(), was = await D.plan(), expected = X.summary(was).expected, money = n => `$${Math.round(n).toLocaleString('en-US')}`;
  for (const pid of ['flights', 'todo']) for (const to of COLUMNS) {
    const from = X.columnOf(partOf(was, pid)), said = `${pid} from ${from} to ${to}`;
    await D.drop(pid, to);
    if (/id="pl-ask-amt"/.test(D.html())) {
      assert.ok(D.column(to).includes(pid), `${said}: the question shows where it landed`);
      assert.deepStrictEqual(await D.plan(), was, `${said}: nothing's saved before you answer`);
      const filled = D.html().match(/id="pl-ask-amt"[^>]* value="([^"]*)"/)[1];
      assert.strictEqual(filled, '120', `${said}: your guess is filled in`);
      await D.answer(filled);
    }
    const now = await D.plan();
    assert.strictEqual(X.columnOf(partOf(now, pid)), to, said);
    assert.ok(D.column(to).includes(pid), `${said}: the board shows it`);
    if (from === to) continue;
    const total = X.summary(now).expected, says = String(D.toast().innerHTML).replace(/<[^>]+>/g, '');
    assert.ok(says.includes(`moved to ${X.COLUMNS[to]}`) && says.includes(total === expected ? `stays at ${money(total)}` : `goes from ${money(expected)} to ${money(total)}`), `${said}: "${says}"`);
    assert.strictEqual(partOf({ items: D.R.H.S.expenses.find(x => x.id === 'montreal').parts }, pid).column, to, `${said}: the plans list and the ⌘K menu read the same column`);
    await D.undo();
    assert.deepStrictEqual(partOf(await D.plan(), pid), partOf(was, pid), `${said}, undone`);
    assert.deepStrictEqual((await D.plan()).items.map(it => it.id), was.items.map(it => it.id), `${said}, back in its place`);
    assert.ok(D.column(from).includes(pid), `${said}, undone on the board`);
  }
});

test('Cancel puts the card back, and a bad amount keeps asking', async () => {
  const D = await boardPage(), was = await D.plan();
  await D.drop('todo', 'paid');
  assert.match(D.html(), /What did you pay\?/);
  for (const bad of ['', '-5', 'abc']) { await D.answer(bad); assert.match(D.html(), /id="pl-ask-amt"/, `"${bad}" isn't an amount`); }
  await D.press({ pl: 'ask-no' });
  assert.ok(D.column('guess').includes('todo'));
  assert.ok(!/id="pl-ask-amt"/.test(D.html()));
  assert.deepStrictEqual(await D.plan(), was);
});

test('dropped on Picked with several options, the part opens so you can choose, and lands once you have', async () => {
  const D = await boardPage('first-apartment'), was = await D.plan(), couch = partOf(was, 'couch');
  assert.ok(couch.options.length > 1 && !couch.pick);
  await D.drop('couch', 'picked');
  assert.strictEqual(D.R.ctx.location.hash, '#plans/first-apartment/couch');
  await D.go('#plans/first-apartment/couch');
  assert.deepStrictEqual(await D.plan(), was, 'nothing changes until you choose');
  await D.press({ pl: 'pick', opt: couch.options[1].id });
  assert.strictEqual(partOf(await D.plan(), 'couch').pick, couch.options[1].id);
  await D.undo();
  assert.deepStrictEqual((await D.plan()).items, was.items);
});

test('every move works without a drag: the part\'s own columns do what a drop does, and Move later reorders it', async () => {
  const D = await boardPage();
  await D.go('#plans/montreal/flights');
  for (const to of COLUMNS) assert.match(D.html(), new RegExp(`id="pl-to-${to}" data-pl="to" data-to="${to}"`), `a button for ${to}`);
  await D.press({ pl: 'to', to: 'idea' });
  assert.strictEqual(X.columnOf(partOf(await D.plan(), 'flights')), 'idea');
  await D.go('#plans/montreal/stay');
  const guesses = () => D.plan().then(P => P.items.filter(it => X.columnOf(it) === 'guess').map(it => it.id)), was = await guesses();
  assert.match(D.html(), /id="pl-down"/);
  await D.press({ pl: 'move', by: '1' });
  assert.deepStrictEqual(await guesses(), [was[1], was[0], ...was.slice(2)]);
});

test('a change landing while you hold a card waits until you let go', async () => {
  const D = await boardPage(), before = D.html(), theirs = await D.plan();
  D.board.held = true;
  partOf(theirs, 'todo').name = 'Renamed elsewhere';
  await D.R.store.putDoc('expenses/montreal', JSON.stringify({ savedAt: '2026-12-10T16:00:00.000Z', plan: theirs }), {});
  await D.go('#plans/montreal');
  assert.strictEqual(D.html(), before, 'the board under your card isn\'t redrawn');
  D.board.held = false;
  D.board.back();
  assert.match(D.html(), /Renamed elsewhere/, 'let go, it shows');
});

const asked = D => { const m = D.html().match(/<label for="pl-ask-amt">([^<]*)<\/label><input id="pl-ask-amt"[^>]* value="([^"]*)"/); return m && [m[1], m[2]]; };

test('a booked part, or one you already have, with several options and none picked can still be put in Picked', async () => {
  const options = [{ id: 'a', title: 'Blue', price: 70 }, { id: 'b', title: 'Red', price: 90 }];
  for (const facts of [{ paid: { amount: 75, date: '2026-12-01', by: 'you' } }, { have: true }]) {
    const D = await boardPage('montreal', Object.assign({ id: 'bags', name: 'Bags', guess: 90, options }, facts));
    await D.drop('bags', 'picked');
    await D.go('#plans/montreal/bags');
    await D.press({ pl: 'sel', opt: 'b', part: 'bags' });
    assert.match(D.html(), /data-pl="pick" data-opt="b"/, 'the option you\'re on has its button');
    await D.press({ pl: 'pick', opt: 'b' });
    const it = partOf(await D.plan(), 'bags');
    assert.deepStrictEqual([X.columnOf(it), it.pick, it.paid, it.have], ['picked', 'b', undefined, undefined]);
  }
});

test('choosing an option with no price asks for the price, then picks it and goes back to the board', async () => {
  const D = await boardPage('montreal', { id: 'bags', name: 'Bags', guess: 90, options: [{ id: 'a', title: 'Blue' }, { id: 'b', title: 'Red' }] }), was = await D.plan();
  await D.drop('bags', 'picked');
  await D.go('#plans/montreal/bags');
  await D.press({ pl: 'pick', opt: 'b' });
  assert.deepStrictEqual(asked(D), ['What’s the price?', '90']);
  assert.deepStrictEqual(await D.plan(), was);
  D.R.ctx.location.hash = '#plans/montreal/bags';
  await D.answer('85');
  const it = partOf(await D.plan(), 'bags');
  assert.deepStrictEqual([it.pick, it.options[1].price, X.columnOf(it)], ['b', 85, 'picked']);
  assert.strictEqual(D.R.ctx.location.hash, '#plans/montreal');
});

test('the question names the unit its answer is counted in', async () => {
  const ask = async (part, to) => { const D = await boardPage('montreal', Object.assign({ id: 'x', name: 'X' }, part)); await D.drop('x', to); return asked(D); };
  assert.deepStrictEqual(await ask({ guess: 20, per: 'day', options: [{ id: 'a', title: 'Pass' }] }, 'picked'), ['What’s the price?', '80']);
  assert.deepStrictEqual(await ask({ per: 'day' }, 'guess'), ['What’s your guess a day?', '']);
  assert.deepStrictEqual(await ask({ qty: 3, paid: { amount: 90, date: '2026-12-01', by: 'you' } }, 'guess'), ['What’s your guess each?', '30']);
});

test('a card held while its part is removed elsewhere is gone once you let go', async () => {
  const D = await boardPage(), theirs = await D.plan();
  D.board.held = true;
  theirs.items = theirs.items.filter(it => it.id !== 'todo');
  await D.R.store.putDoc('expenses/montreal', JSON.stringify({ savedAt: '2026-12-10T16:00:00.000Z', plan: theirs }), {});
  await D.go('#plans/montreal');
  D.board.held = false;
  await D.drop('todo', 'idea');
  assert.doesNotMatch(D.html(), /data-part-card="todo"/);
  assert.deepStrictEqual(await D.plan(), theirs);
});

test('a plan whose next step is a part with options and no prices still opens', async () => {
  const D = await boardPage('first-apartment', { id: 'rug', name: 'Rug', guess: 9000, options: [{ id: 'a', title: 'Blue' }, { id: 'b', title: 'Red' }] });
  assert.match(D.html(), /href="#plans\/first-apartment\/rug"><span>Firm up Rug</);
});

test('Undo leaves alone a part removed since the drop', async () => {
  const D = await boardPage();
  await D.drop('todo', 'idea');
  await D.go('#plans/montreal/todo');
  await D.press({ pl: 'del-part' });
  const left = (await D.plan()).items.map(it => it.id);
  assert.ok(!left.includes('todo'));
  await D.go('#plans/montreal');
  await D.undo();
  assert.deepStrictEqual((await D.plan()).items.map(it => it.id), left);
});
