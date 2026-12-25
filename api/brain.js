'use strict';
const API = require('./handlers.js');
const MCP = require('./mcp.js');
const CH = require('./chores.js');
const { memfs } = require('./memfs.js');
const { FileStore } = require('./stores/file.js');
const IO = require('../importers/io.js');
const SUM = require('../importers/bank/summary.js');
const IMPORT = require('../importers/bank/import.js');
const SYNC = require('../importers/plaid/sync-core.js');
const BUILD = require('../importers/plaid/build.js');
const CN = require('./connections.js');
const RW = require('../core/rewards.js');
const LG = require('../importers/plaid/logos.js');
const SF = require('./simplefin.js');
const A = require('../importers/plaid/adapt.js');
const AC = require('../importers/plaid/accounts.js');
const Starter = require('./starter.js');
const { ASKS_BANKS } = require('./pulls.js');
const { BLOB_KEYS: K, RECORDS, objectIn, unreadable } = require('./blobs.js');

const ROOT = '/pepper';
const SERIES_KEY = { daily: r => r.date + '|' + r.key, actuals: r => r.month + '|' + r.cat, balances: r => r.date + '|' + r.account, netWorth: r => r.date, transactions: r => r.id };
const SERIES_CSV = { daily: ['budgets/local/daily.csv', 'date,key,amount,count'], actuals: ['budgets/actuals.csv', 'month,cat,actual,txn_count,complete'],
  balances: ['profile/balances.csv', 'date,account,bucket,balance,active'], netWorth: ['profile/net-worth.csv', 'date,net_worth,source,cash,brokerage,retirement,loans'] };
const LOCAL = { [K.openings]: 'budgets/local/openings.json' };
const dayIn = (tz, now) => new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now || new Date());
const sha1 = async text => [...new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text)))].map(b => b.toString(16).padStart(2, '0')).join('');
const parse = (t, dflt) => { try { return JSON.parse(t); } catch (e) { return dflt; } };
const disconnect = (ctx, itemId) => CN.oneAtATime(async () => {
  const { store, plaid } = ctx, items = await CN.itemsOf(store), item = items.find(i => i.item_id === itemId), token = (await CN.readable(store, plaid) || {})[itemId];
  if (!item) throw Object.assign(new Error('Pepper has no such connection.'), { code: 'unknown', status: 404 });
  await loadStored(store);
  if (token) {
    try { await SYNC.plaidClient(Object.assign({ fetchImpl: ctx.fetchImpl || fetch }, plaid))('/item/remove', { access_token: token }); }
    catch (e) { if (!/^(ITEM_NOT_FOUND|INVALID_ACCESS_TOKEN)$/.test(e.code)) throw e; }
  }
  const left = items.filter(i => i !== item);
  await CN.dropToken(store, plaid, itemId, left.length);
  await store.putBlob(K.items, JSON.stringify(left));
  const { st, save } = await loadPlaid(store);
  if (st.items[itemId]) st.items[itemId].removed = true;
  await save(st, dayIn(ctx.timeZone, ctx.now));
  await closeAccounts(store, st, id => (st.accounts[id] || {}).item_id === itemId);
  await dropConnection(store, itemId);
  return item;
});
async function dropConnection(store, itemId) {
  const doc = await store.getDoc('imports/connections'), D = doc && parse(doc.text, null), left = ((D || {}).connections || []).filter(c => c.id !== itemId);
  if (D && D.connections && left.length < D.connections.length) await store.putDoc('imports/connections', JSON.stringify(Object.assign({}, D, { connections: left }), null, 2) + '\n', {});
}
async function closeAccounts(store, st, gone) {
  const doc = await store.getDoc('profile/accounts');
  if (!doc) return;
  const D = JSON.parse(doc.text), led = SUM.matchAccounts(A.accountsOf(st, A.livePairs(st)), D.accounts || []).byAccount;
  let n = 0;
  for (const [id, L] of Object.entries(led)) if (gone(id) && L.active !== false) { L.active = false; L.closedBy = 'disconnect'; n++; }
  if (n) await API.data(store, { method: 'PUT', key: 'profile/accounts', body: JSON.stringify(D, null, 2) + '\n' });
}

const sfErrors = rd => (rd && rd.last && rd.last.errors) || [];

// External: Cloudflare D1 caps a string, BLOB or table row at 2 MB.
function splitStore(st) {
  const { transactions, removed, ...state } = st, out = { [K.storeState]: JSON.stringify(state), [K.storeRemoved]: JSON.stringify(removed || {}) }, byYear = {};
  for (const [id, t] of Object.entries(transactions || {})) (byYear[String(t.date).slice(0, 4)] = byYear[String(t.date).slice(0, 4)] || {})[id] = t;
  for (const [y, rows] of Object.entries(byYear)) out[K.storeTxns + y] = JSON.stringify(rows);
  return out;
}
const isYear = k => k.startsWith(K.storeTxns), and = list => list.join(', ').replace(/, ([^,]*)$/, ' and $1');
function whatIsIn(keys) {
  const years = keys.filter(isYear).map(k => k.slice(K.storeTxns.length));
  return and([keys.includes(K.storeState) && 'your accounts and balances', years.length && `your ${and(years)} transactions`, keys.includes(K.storeRemoved) && 'the charges your banks took back',
    keys.some(k => !isYear(k) && k !== K.storeState && k !== K.storeRemoved) && 'a part it doesn\'t know'].filter(Boolean));
}
async function loadPlaid(store) {
  const parts = await store.getBlobs(K.store), read = Object.fromEntries(Object.entries(parts).map(([k, t]) => [k, objectIn(t)])), broken = Object.keys(parts).filter(k => !read[k]);
  if (Object.keys(parts).length && !(K.storeState in parts)) broken.push(K.storeState);
  if (broken.length) throw unreadable(whatIsIn(broken));
  const st = Object.assign(SYNC.emptyStore(), read[K.storeState], { removed: read[K.storeRemoved] || {}, transactions: Object.assign({}, ...Object.keys(read).filter(isYear).map(k => read[k])) });
  return { st, save: (now, today) => savePlaid(store, now, parts, today) };
}
async function loadStored(store) {
  const loaded = await loadPlaid(store);
  await SF.stored(store);
  return loaded;
}
async function savePlaid(store, st, parts, today) {
  const cut = new Date(Date.parse(today) - 150 * 864e5).toISOString().slice(0, 10);
  for (const [id, t] of Object.entries(st.removed || {})) if (String(t.date) < cut) delete st.removed[id];
  const out = splitStore(st);
  await store.saveBlobsTogether(Object.fromEntries(Object.entries(out).filter(([k, v]) => parts[k] !== v)), Object.keys(parts).filter(k => isYear(k) && !(k in out)));
}

const cell = (v, col) => (col === 'complete' || col === 'active' ? String(v === true || v === 1 || v === 'true') : v == null || v === '' ? '' : typeof v === 'number' ? (Number.isInteger(v) ? String(v) : v.toFixed(2)) : String(v));
function writeSeries(fs, root, name, rows) {
  if (name === 'transactions') { fs.mkdirSync(root + '/budgets/local', { recursive: true }); fs.writeFileSync(root + '/budgets/local/transactions.json', JSON.stringify({ rows }, null, 2) + '\n'); return; }
  const [rel, head] = SERIES_CSV[name], cols = head.split(',');
  fs.mkdirSync((root + '/' + rel).replace(/\/[^/]*$/, ''), { recursive: true });
  fs.writeFileSync(root + '/' + rel, [head].concat(rows.map(r => cols.map(c => cell(r[c], c)).join(',')).sort()).join('\n') + '\n');
}
async function checkout(store) {
  const fs = memfs(), F = new FileStore(ROOT, fs), docs = await store.getDocs(), before = { docs: {}, series: {}, local: {} };
  for (const [key, text] of Object.entries(docs)) { const rel = F.fileOf(key); if (rel) { F.writeAtomic(rel, text); before.docs[key] = text; } }
  for (const name of Object.keys(SERIES_KEY)) {
    const rows = await store.series(name);
    writeSeries(fs, ROOT, name, rows);
    before.series[name] = Object.fromEntries((await F.series(name)).map(r => [SERIES_KEY[name](r), JSON.stringify(r)]));
  }
  for (const [blob, rel] of Object.entries(LOCAL)) { const t = await store.getBlob(blob); if (t != null) { F.writeAtomic(rel, t); before.local[blob] = t; } }
  return { fs, F, docs, before };
}
async function changes(co) {
  const push = { series: {}, docs: {}, openings: {} }, local = {};
  for (const [name, keyOf] of Object.entries(SERIES_KEY)) {
    const rows = await co.F.series(name), now = new Set(), upsert = [];
    for (const r of rows) { const k = keyOf(r); now.add(k); if (co.before.series[name][k] !== JSON.stringify(r)) upsert.push(r); }
    const del = Object.keys(co.before.series[name]).filter(k => !now.has(k)).map(k => { const i = k.indexOf('|'), a = i < 0 ? k : k.slice(0, i), b = i < 0 ? '' : k.slice(i + 1); return name === 'transactions' ? { id: k } : name === 'daily' ? { date: a, key: b } : name === 'actuals' ? { month: a, cat: b } : name === 'balances' ? { date: a, account: b } : { date: a }; });
    if (upsert.length || del.length) push.series[name] = { upsert, delete: del };
  }
  for (const key of API.PULL_DOCS) { const d = await co.F.getDoc(key); if (d && d.text !== co.before.docs[key]) push.docs[key] = JSON.parse(d.text); }
  const was = Object.fromEntries((((parse(co.before.docs['budgets/periods'] || 'null', null) || {}).plan || {}).periods || []).map(p => [p.id, JSON.stringify(p.opening || null)]));
  const cur = await co.F.getDoc('budgets/periods');
  for (const p of cur ? (JSON.parse(cur.text).plan || {}).periods || [] : []) if (p.opening && p.opening.auto && was[p.id] !== JSON.stringify(p.opening)) push.openings[p.id] = p.opening;
  for (const [blob, rel] of Object.entries(LOCAL)) { const f = ROOT + '/' + rel; if (co.fs.existsSync(f)) { const t = co.fs.readFileSync(f); if (t !== co.before.local[blob]) local[blob] = t; } }
  return { push, local };
}

async function picture(store, today) {
  const docs = await store.getDocs(), series = {};
  for (const name of Object.keys(SERIES_KEY)) series[name] = await store.series(name);
  return { P: await MCP.stateOf(docs, series, today), docs };
}

function choreIO(store, today, changed, notes) {
  return {
    log: t => notes.push(t),
    call: async (method, path, body, o) => {
      const key = String(path).replace(/^\/api\/data\//, '');
      const r = await API.data(store, { method, key, body: method === 'PUT' ? JSON.stringify(body) : undefined, ifMatch: (o && o.headers && o.headers['If-Match']) || null });
      if (r.status >= 400) throw Object.assign(new Error(`${method} ${path}: ${r.status}`), { status: r.status });
      for (const k of r.changed || []) changed.add(k);
      return r.raw !== undefined ? JSON.parse(r.raw) : r.json;
    },
    loadMatched: async () => parse(await store.getBlob(K.matched), null),
    saveMatched: async state => store.putBlob(K.matched, JSON.stringify(state)),
    picture: () => picture(store, today),
  };
}

const NEEDS = {
  keys: 'Plaid\'s keys. Put PLAID_CLIENT_ID and PLAID_SECRET in worker/.dev.vars, or in the Worker\'s secrets once it\'s deployed, and restart it.',
  bank: 'a bank. Connect one on Accounts.',
};
async function ready(store, plaid) {
  const needs = !plaid || !plaid.clientId || !plaid.secret ? 'keys' : !(await CN.anyBank(store)) ? 'bank' : null;
  return { ready: !needs, needs, missing: needs ? [NEEDS[needs]] : [] };
}

const pullsNow = async (store, needs) => (needs === 'bank' && !(await store.getBlob(K.sfAccess)) ? null : API.pullsOf(await store.lastPull()));

async function recordsUnread(store) {
  const texts = await Promise.all(Object.keys(RECORDS).map(async k => [k, await store.getBlob(k)]));
  return texts.filter(([, t]) => t != null && !objectIn(t)).map(([k]) => k);
}
const LOCAL_DOCS = { review: d => JSON.stringify(Object.assign({}, d, { at: null })), connections: CN.sameConnections, rewards: RW.sameRows, logos: LG.sameLogos };
async function pull(ctx) {
  const store = ctx.store, now = ctx.now || new Date(), today = dayIn(ctx.timeZone, now), nowISO = now.toISOString();
  await store.ensureBlobs();
  await CN.settled();
  const R = await ready(store, ctx.plaid);
  if (!R.ready) throw Object.assign(new Error(`Pepper still needs ${R.missing[0]}`), { code: 'not_set_up' });
  const items = await CN.itemsOf(store), loaded = await loadStored(store), stored = ctx.source === 'relabel';
  await Starter.start(store);

  const call = stored ? async () => { throw Object.assign(new Error('A relabel reads what Pepper already has from Plaid'), { code: 'stored' }); } : SYNC.plaidClient(Object.assign({ fetchImpl: ctx.fetchImpl || fetch }, ctx.plaid));
  const tokens = stored ? {} : await CN.tokens(store, ctx.plaid);
  const synced = stored ? { store: loaded.st, added: 0, removed: 0, errors: [] } : await SYNC.syncAll({ call, token: id => tokens[id] || null, items: () => items,
    load: () => loaded.st, settle: A.rejoin, save: st => loaded.save(st, today) }, { now, today });
  const refused = synced.errors.filter(SYNC.isRefusal), codes = [...new Set(refused.map(e => e.code))].join(', ');
  const sfr = await SF.read(store, ctx.plaid && ctx.plaid.secret, { fetchImpl: ctx.fetchImpl, now, timeZone: ctx.timeZone, pressed: ASKS_BANKS.has(ctx.source), ask: !stored });
  const answered = sfr.read && !sfr.read.gone && !(sfr.asked && !(sfr.read.last || {}).ok);
  const them = items.length === 1 ? items[0].institution || 'your bank' : `any of your ${answered ? 'Plaid ' : ''}banks`;
  const unread = items.length && items.every(i => refused.some(e => e.item === i.item_id)) ? `Pepper couldn’t read ${them} (${codes})` : null;
  const sf = SF.withSimplefin(synced.store, sfr.read, today, ctx.timeZone), st = sf.st;
  if (!Object.keys(st.accounts).length) {
    const why = synced.errors.map(e => e.message).filter(Boolean)[0];
    throw Object.assign(new Error(why ? `Plaid couldn't read your bank yet: ${why}` : 'Your bank hasn\'t sent anything yet. Pepper tries again in a few minutes.'), { code: 'empty_store' });
  }

  const co = await checkout(store), changed = new Set(), choreNotes = [], unreadRecords = await recordsUnread(store);
  let summary, extra, purchases, unchanged = false, out, logosNow = null, accountsNow = null, sfReport = null;
  IO.use({ fs: co.fs, root: ROOT });
  try {
    const read = f => { try { return JSON.parse(co.fs.readFileSync(ROOT + '/' + f)); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };
    const keepLocal = (name, doc) => {
      const file = `importers/plaid/local/${name}.json`, was = read(file), same = LOCAL_DOCS[name];
      if (was && same(was) === same(doc)) return false;
      co.F.writeAtomic(file, JSON.stringify(doc, null, 2) + '\n');
      return true;
    };
    const catMap = read('budgets/category-map.json'), accountsDoc = read('profile/accounts.json');
    const kept = AC.keepAccounts({ st, ledger: accountsDoc.accounts, matchAccounts: SUM.matchAccounts, today }), ledgerAccounts = kept.accounts;
    if (kept.changed) { accountsNow = JSON.stringify(Object.assign({}, accountsDoc, { accounts: ledgerAccounts }), null, 2) + '\n'; co.F.writeAtomic('profile/accounts.json', accountsNow); }
    const b = BUILD.build({ st, today, catMap, overrides: (read('budgets/txn-overrides.json') || {}).overrides || {}, ledgerAccounts,
      billList: read('budgets/bill-list.json'), programs: (read('profile/local/rewards.json') || {}).programs, expenses: await API.expenseList(co.F), matchAccounts: SUM.matchAccounts });
    const input = BUILD.finishInput(SUM.summaryInput({ today, timeZone: ctx.timeZone, storedBalances: await co.F.series('balances'), storedNetWorth: await co.F.series('netWorth'), droppedAccounts: sf.dropped }, b.g, read), b, ledgerAccounts, SUM.matchAccounts);
    summary = SUM.summarize(input);
    extra = summary._accounts; delete summary._accounts;
    summary.bills = b.bills; summary.billSuggest = b.billSuggest;
    const arriving = Object.values(st.items).filter(i => CN.waiting(i, now)).map(i => i.institution);
    summary.coverage.arriving = arriving;
    for (const e of synced.errors) summary.notes.push(`Plaid couldn't read ${e.bank || 'a bank'}'s ${e.step} (${e.code}); what Pepper had stands.`);
    for (const L of ledgerAccounts.filter(a => a.addedOn === today)) summary.notes.push(`${L.name} is new, so Pepper added it to Accounts.`);
    for (const name of kept.skipped) summary.notes.push(`Pepper doesn't know what kind of account ${name} is, so it isn't counted.`);
    if (arriving.length) summary.notes.push(`${arriving.join(', ')}: older transactions are still arriving from Plaid.`);
    summary.notes.push(...sf.notes, ...unreadRecords.map(k => RECORDS[k]));
    if (unreadRecords.includes(K.openings)) summary.coverage.openingsUnread = summary.openings.filter(o => o.accounts && !o.again).map(o => o.period);
    const sfOn = sfr.read && !sfr.read.gone;
    sfReport = sfOn ? { asked: sfr.asked, refused: sfr.refused, next: sfr.next, ok: sfr.read.last ? sfr.read.last.ok : null, errors: sfErrors(sfr.read).map(e => e.msg), inUse: sf.banks } : null;
    purchases = SUM.purchasesFrom({ today, accounts: input.accounts, transactions: input.transactions, catMap: input.catMap, ledgerAccounts });

    keepLocal('review', b.review);
    const led = SUM.matchAccounts(b.g.accounts, ledgerAccounts).byAccount;
    keepLocal('connections', CN.connectionsDoc({ st, items, led, now, simplefin: sfOn ? { read: sfr.read, banks: sf.banks, notes: sf.notes, unread: sf.unread } : null }));
    keepLocal('rewards', RW.rowsDoc({ rows: b.rows, from: RW.addDays(today, -RW.KEEP_DAYS), cardOf: b.cardOf }));

    const lopts = { logoDev: !!ctx.logoDev, found: parse(await store.getBlob(K.logoFound), {}) || {} };
    if (ctx.logoDev && !stored) {
      const asked = await LG.findDomains(LG.toSearch(st, LG.logosDoc(st, nowISO, lopts), lopts.found, nowISO), { key: ctx.logoDev, fetchImpl: ctx.fetchImpl || fetch, at: nowISO });
      if (Object.keys(asked).length) await store.putBlob(K.logoFound, JSON.stringify(Object.assign(lopts.found, asked)));
    }
    const ldoc = LG.logosDoc(st, nowISO, lopts);
    if (keepLocal('logos', ldoc)) logosNow = ldoc;

    const timeless = o => (o ? Object.assign({}, o, { pulledAt: null, syncedAt: null }) : o);
    const fingerprint = await sha1(JSON.stringify(Object.assign({}, summary, { coverage: timeless(summary.coverage), holdings: timeless(summary.holdings) })));
    const last = read('importers/bank/last-import.json');
    unchanged = !ctx.force && !!last && last.fingerprint === fingerprint;
    if (!unchanged) IMPORT.importSummary(summary, { from: 'pepper', source: 'app', fingerprint, relabel: stored });

    const c = await changes(co);
    for (const [blob, text] of Object.entries(c.local)) await store.putBlob(blob, text);
    out = await API.importPush(store, c.push);
    if (out.status >= 400) throw Object.assign(new Error(out.text), { code: 'bad_push' });
    for (const k of (out && out.changed) || []) changed.add(k);
    if (accountsNow) { const r = await API.data(store, { method: 'PUT', key: 'profile/accounts', body: accountsNow }); if (r.status < 400) changed.add('profile/accounts'); }
  } finally { IO.use(null); }

  if (logosNow) {
    try { for (const b of await store.blobKeys()) if (b.key.startsWith(K.logo) && !Object.hasOwn(logosNow.urls, b.key.slice(K.logo.length))) await store.deleteBlob(b.key); }
    catch (e) { choreNotes.push(`clearing old logos failed: ${e.message}`); }
  }
  const io = choreIO(store, today, changed, choreNotes), sum = {};
  if (!unreadRecords.includes(K.matched)) try { sum.matched = await CH.matchPurchases(purchases, co.docs, io); } catch (e) { choreNotes.push(`matching planned purchases failed: ${e.message}`); }
  try { sum.paid = await CH.markClaimedPayments(purchases, io); } catch (e) { choreNotes.push(`marking claimed payments failed: ${e.message}`); }
  if (!unreadRecords.length) try {
    const tried = await store.getBlob(K.replan), due = CH.replanDue(now.getTime(), tried, ctx.timeZone);
    if (due) { sum.replan = await CH.replanToday(due, io); await store.putBlob(K.replan, due); }
  } catch (e) { choreNotes.push(`the daily re-plan failed (it tries again at the next pull): ${e.message}`); }

  const nw = summary.netWorth[summary.netWorth.length - 1];
  const report = Object.assign({ unchanged, asOf: summary.asOf, through: summary.coverage.transactionsThrough, pendingCount: summary.coverage.pendingCount,
    months: summary.months.filter(m => m.txnCount).map(m => ({ month: m.month, complete: m.complete })), dailyRows: summary.daily.length, netWorth: nw ? nw.netWorth : null, accounts: extra, notes: summary.notes.concat(choreNotes),
    plaid: { added: synced.added, removed: synced.removed, errors: synced.errors.map(e => `${e.bank} ${e.step}: ${e.code}`) }, arriving: summary.coverage.arriving }, sfReport ? { simplefin: sfReport } : {}, sum);
  let pulls;
  if (!stored) {
    const done = API.pullDone(await store.lastPull(), { ok: true, unchanged, unread, source: ctx.source || 'pepper', summary: report }, nowISO);
    await store.setLastPull(done);
    pulls = API.pullsOf(done);
  }
  return { ok: true, unchanged, pulls, summary: report, changed: [...changed] };
}

module.exports = { pull, ready, pullsNow, disconnect, picture, checkout, changes, writeSeries, splitStore, loadPlaid, loadStored, dayIn, SERIES_KEY };
