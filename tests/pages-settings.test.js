const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { run } = require('./helpers/hub.js');
const root = path.join(__dirname, '..');
const Demo = require(path.join(root, 'api', 'demo.js'));

const DAY = '2026-12-10';
const text = html => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('Settings holds About you, where the data comes from, Refresh, demo mode and the shortcuts', async () => {
  const B = Demo.build(DAY), docs = {};
  for (const [k, v] of Object.entries(B.docs)) docs[k] = typeof v === 'string' ? v : JSON.stringify(v);
  const R = await run(root, { seed: { docs, series: B.series }, now: Date.parse(`${DAY}T15:00:00`), quiet: true });
  await R.boot();
  R.ctx.location.hash = '#settings'; R.H.route(); await R.settle();
  const html = String(R.dom.getSel('#view').innerHTML), words = text(html), S = R.H.S, U = R.ctx.UI;
  for (const v of [`value="${S.me.name}"`, `value="${S.me.birthYear}"`, `value="${S.me.home}"`, 'value="NY" selected', 'value="single" selected']) assert.ok(html.includes(v), `${v} is filled in the form`);
  for (const [label, v] of [['School', S.me.school], ['Health coverage', S.me.healthCoverage]])
    assert.ok(words.includes(`${label} ${v}`), `${label}: ${words.slice(0, 300)}`);
  assert.ok(words.includes(S.me.notes[0]), 'the profile’s notes');
  assert.ok(words.includes(`Your banks Transactions through ${U.dateLabel(S.lastImport.coverage.transactionsThrough)}`), 'the feed and how far it reaches');
  assert.ok(words.includes(`Tax years ${S.taxYears.join(', ')}`) && words.includes(`Simulations ${S.decisions.length}`), 'tax years and simulations');
  assert.ok(words.includes(`Import notes ${S.lastImport.notes.length}`) && words.includes(S.lastImport.notes[0]), 'import notes in a fold');
  assert.ok(html.includes('data-refresh'), 'Refresh runs the sidebar’s refresh');
  assert.ok(/role="switch" aria-checked="false"[^>]*data-set-demo/.test(html), 'demo mode is a switch, off outside the demo');
  assert.ok(html.includes('data-set-keys') && words.includes('Keyboard shortcuts'), 'the shortcuts sheet');
  assert.ok(html.includes('href="#accounts"'), 'accounts and points live on Accounts');
  assert.ok(!/light|theme/i.test(words), 'no light mode');
  assert.deepStrictEqual(R.log.filter(l => l.consoleError).map(l => l.consoleError), []);
});
