'use strict';
const test = require('node:test');
const assert = require('node:assert');
const N = require('./helpers/newcomer.js');
const Demo = require('../api/demo.js');

const PAGES = ['home', 'setup', 'budget', 'budget/new', 'transactions', 'bills', 'plans', 'cashflow', 'networth', 'investments', 'accounts', 'simulations', 'taxes', 'activity', 'settings', 'capture'];
const stepOpen = html => (html.match(/class="card su-step on" aria-label="([^"]+)"/) || [])[1];

test('every page draws for someone with nothing in Pepper yet, and none of them breaks', async () => {
  const app = await N.open(await N.emptyStore(), { needs: 'bank' });
  for (const p of PAGES) assert.ok(app.text(await app.page('#' + p)).length > 20, `#${p} is blank`);
  assert.deepStrictEqual(app.errors(), []);
});

test('Home starts a new person at connecting a bank, and the steps that need one wait', async () => {
  const app = await N.open(await N.emptyStore(), { needs: 'bank' });
  assert.match(await app.page('#home'), /href="#setup\/connect">Continue/);
  const html = await app.page('#setup');
  assert.strictEqual(stepOpen(html), 'Connect your banks');
  assert.match(html, /data-su-link="bank"/);
  assert.match(html, /data-su-link="invest"/);
  assert.match(html, /href="#setup\/accounts" aria-disabled="true"/);
  assert.strictEqual(stepOpen(await app.page('#setup/accounts')), 'Connect your banks');
});

test('with no Plaid keys the first step names the two that are missing, and offers no button that would fail', async () => {
  const app = await N.open(await N.emptyStore(), { needs: 'keys' }), html = await app.page('#setup/connect');
  assert.match(html, /PLAID_CLIENT_ID/);
  assert.match(html, /PLAID_SECRET/);
  assert.doesNotMatch(html, /data-su-link/);
});

test('once banks are in, setup moves on to checking the accounts, and Bills offers the bills it found', async () => {
  const app = await N.open(await N.withBanks(['bank', 'card']));
  const html = await app.page('#setup');
  assert.strictEqual(stepOpen(html), 'Check your accounts');
  assert.match(html, /value="First Bank Everyday Checking"/);
  const bills = app.text(await app.page('#bills'));
  assert.match(bills, /Looks like a bill/);
  assert.match(bills, /Netflix \$15\.49 · charged 6 times/);
  assert.match(bills, /Maple Street Apartments \$1,450\.00/);
});

test('starting a tax year makes one Pepper can work out, with a W-2 added from the page', async () => {
  const store = await N.withBanks(['bank']);
  await store.putDoc('profile/me', JSON.stringify({ name: 'Sam', taxResidence: 'CA', birthYear: 1990 }));
  const app = await N.open(store);
  assert.match(await app.page('#taxes'), /data-tx-start="2026"/);
  await app.press('#view', { txStart: '2026' });
  const inputs = JSON.parse((await app.store.getDoc('taxes/2026/inputs')).text);
  assert.deepStrictEqual([inputs.year, inputs.residency, inputs.w2], [2026, { resident: 'CA' }, []]);
  const started = app.text(await app.page('#taxes'));
  assert.match(started, /Lives in California/);
  assert.match(started, /California Not estimated/);
  await app.press('#view', { txW2: '' });
  assert.match(app.text(await app.page('#taxes')), /W-2 · New employer/);
  assert.deepStrictEqual(app.errors(), []);
});

test('the demo asks for nothing: no setup on Home, no forms in Settings, no way to connect a bank', async () => {
  const D = Demo.build('2026-12-24'), app = await N.open({ getDocs: async () => D.docs, series: async n => D.series[n] || [] }, { cookie: 'pepper-demo=1', now: Date.parse('2026-12-24T15:00:00') });
  const home = await app.page('#home');
  assert.doesNotMatch(home, /Get started/);
  assert.match(app.text(await app.page('#setup')), /This is the demo/);
  const settings = await app.page('#settings');
  assert.doesNotMatch(settings, /data-su-about|data-su-make/);
  assert.match(settings, /Jordan Avery/);
  assert.doesNotMatch(await app.page('#networth/accounts'), /data-cn-drop|data-su-link|#accounts\/edit/);
});
