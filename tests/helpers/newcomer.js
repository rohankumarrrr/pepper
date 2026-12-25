'use strict';
const path = require('path');
const { d1 } = require('./d1-sqlite.js');
const { FakePlaid, household } = require('./fake-plaid.js');
const { run } = require('./hub.js');
const { D1Store } = require('../../api/stores/d1.js');
const API = require('../../api/handlers.js');
const BR = require('../../api/brain.js');
const CN = require('../../api/connections.js');
const SYNC = require('../../importers/plaid/sync-core.js');

const ROOT = path.join(__dirname, '..', '..'), TODAY = '2026-06-15', NOW = new Date(`${TODAY}T16:00:00Z`);
const NAMES = { bank: 'First Bank', card: 'Summit', invest: 'Index Funds' };
const SERIES = ['daily', 'actuals', 'balances', 'netWorth', 'transactions'];

async function emptyStore() {
  const store = new D1Store(d1());
  await store.migrate();
  await API.hub(store);
  return store;
}
async function withBanks(banks) {
  const store = await emptyStore(), web = new FakePlaid(household(TODAY)), plaid = { clientId: 'cid', secret: 'shh', base: 'https://sandbox.plaid.com' };
  for (const b of banks) await CN.linked({ store, call: SYNC.plaidClient({ fetchImpl: web.fetchImpl, ...plaid }), plaid, st: (await BR.loadPlaid(store)).st, now: NOW }, { publicToken: web.publicToken(b), institution: { institution_id: b, name: NAMES[b] } });
  await BR.pull({ store, plaid, timeZone: 'America/New_York', now: NOW, fetchImpl: web.fetchImpl, source: 'timer' });
  return store;
}
async function open(store, o) {
  const docs = await store.getDocs(), series = {};
  for (const n of SERIES) series[n] = await store.series(n);
  const R = await run(ROOT, Object.assign({ seed: { docs, series }, now: NOW.getTime(), quiet: true }, o));
  await R.boot();
  const page = async hash => {
    R.ctx.location.hash = hash;
    R.H.route();
    await R.settle();
    return String(R.shown('#view'));
  };
  const text = html => html.replace(/<style[\s\S]*?<\/style>|<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const press = async (sel, dataset) => {
    const b = { dataset, disabled: false };
    await R.dom.getSel(sel).onclick({ target: { closest: s => (s.includes(Object.keys(dataset)[0].replace(/[A-Z]/g, c => '-' + c.toLowerCase())) ? b : null) } });
    await R.settle();
  };
  const errors = () => R.log.filter(l => l.consoleError).map(l => l.consoleError);
  return Object.assign(R, { page, text, press, errors });
}

module.exports = { TODAY, NOW, emptyStore, withBanks, open };
