const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { root, SIM } = require('./helpers/live.js');
const { run } = require('./helpers/hub.js');
const { NOW, HOUR, MINUTE, TZ, KEYS, BANKS, SETUP_TOKEN, AUTO, WHEN, OPENED, clock, realTimeout, simplefin, pepper, openPage, after } = require('./helpers/live-pulls.js');
const API = require('../api/handlers.js');
const OV = require('../core/overview.js');
const SF = require('../api/simplefin.js');
const { makeServer } = require('../demo/client.js');

const PAGES = ['#home', '#transactions', '#budget', '#bills', '#plans', '#networth', '#networth/accounts', '#networth/cashflow', '#networth/investments', '#simulations', '#taxes', '#activity', '#settings'];
const HOWS = { silent: null, crashes: /the database stopped answering/, refused: /Pepper couldn’t read any of your banks \(INVALID_API_KEYS\)/ };

for (const [how, reason] of Object.entries(HOWS)) for (const hours of [1, 3, 12, 48]) test(`${how === 'silent' ? 'no pulls at all' : how === 'crashes' ? 'pulls that fail each time' : 'pulls in which every bank refuses'} for ${hours} h: ${hours < 2 ? 'the figures aren’t old yet' : 'Pepper says its figures are old and since when'}, on every page and through the MCP server`, async t => {
  const P = await after(t, how, hours), T = await openPage(P, OPENED), old = hours >= 2, here = clock(P.good), there = clock(P.good, TZ);
  for (const page of old && hours === 48 ? PAGES.concat(`#sim/${SIM}`) : ['#home', '#networth/accounts', '#settings']) {
    await T.go(page);
    if (old) assert.ok(T.bar().startsWith(`Pepper’s figures are from ${here}.`), `${page}: “${T.bar()}”`);
    else assert.strictEqual(T.bar(), '', `${page}: an hour without a pull isn’t old`);
  }
  assert.deepStrictEqual([T.status().textContent, T.note()], old ? ['Not up to date', `As of ${hours === 48 ? here : `${hours} hr ago`}`] : how === 'silent' ? ['Up to date', 'Refreshed 1 hr ago'] : ['Check failed', 'As of 1 hr ago']);
  await T.go('#networth/accounts');
  assert.ok(T.text().includes(`refreshed ${here}`), 'Accounts gives the last good pull, with its day');
  await T.go('#settings');
  if (old || reason) assert.ok(T.text().includes(`Pepper’s figures are from ${here}.`), 'Settings');
  if (reason) assert.match(T.text(), reason);
  await T.go('#home');
  assert.strictEqual(T.text().includes('Pepper couldn’t refresh'), !!reason && !old, 'Home lists a failed check until the bar takes over');

  for (const tool of ['overview', 'balances', 'budget']) {
    const F = (await P.tool(tool)).freshness;
    assert.deepStrictEqual([F.old, F.bankFiguresFrom], [old, new Date(P.good).toISOString()], tool);
    if (old || reason) assert.ok(F.note.startsWith(`Pepper’s figures are from ${there} EST.`), `${tool}: ${F.note}`);
    if (reason) assert.match(F.note, reason, tool);
    if (hours === 48) assert.strictEqual(F.balancesAsOf, '2026-12-14', tool);
  }
  const alerts = (await P.tool('alerts')).alerts.filter(a => /^(figures-old|pull-error)$/.test(a.id)).map(a => a.title);
  assert.deepStrictEqual(alerts, old ? [`Pepper’s figures are from ${there} EST`] : reason ? ['Pepper couldn’t refresh'] : []);
});

test('stored bank data Pepper can’t read stops every pull, and Home, Settings, Refresh and the MCP server say which data it is; the bar follows after two hours', async t => {
  const P = await after(t, 'silent', 1), why = /Pepper can(?:'|&#39;)t read some of the bank data it saved: your 2026 transactions\. So it asked no bank and changed nothing\. Its database has to go back to a time when it could; the README says how/;
  const whole = await P.store.getBlob('plaid/store/txns/2026');
  await P.store.putBlob('plaid/store/txns/2026', whole.slice(0, 500));
  await P.pull(NOW - 5 * MINUTE, 'answers');
  P.at(NOW);
  const T = await openPage(P, OPENED);
  assert.deepStrictEqual([T.bar(), T.status().textContent, T.note()], ['', 'Check failed', 'As of 1 hr ago']);
  assert.match(T.text(), /Pepper couldn’t refresh/);
  assert.match(T.text(), why);
  await T.go('#settings');
  assert.match(T.text(), why);
  t.mock.method(globalThis, 'setTimeout', (f, ms, ...a) => realTimeout(f, Math.min(ms || 0, 5), ...a));
  await P.during('answers', async () => { T.R.dom.fire('click', { closest: q => (q === '[data-refresh]' ? {} : null), matches: () => false }); await T.R.settle(); await T.R.settle(); });
  assert.match(T.status().textContent, why);
  assert.match((await P.tool('overview')).freshness.note, why);
  assert.match((await P.tool('alerts')).alerts.find(a => a.id === 'pull-error').detail, why);
  for (const [path, body] of [['link', { kind: 'bank' }], ['link', { id: 'item-1' }], ['linked', { publicToken: 'public-sandbox-invest', institution: { institution_id: 'ins_invest', name: 'Harbor' } }], ['refresh', { id: 'item-1' }], ['disconnect', { id: 'item-1' }], ['simplefin', { token: SETUP_TOKEN }], ['simplefin', { disconnect: true }]])
    assert.match((await (await P.ask(`/api/connections/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json()).message, why, `${path} ${JSON.stringify(body)} asks no bank meanwhile`);
  await P.pull(NOW + 80 * MINUTE, 'answers');
  T.R.setNow(NOW + 80 * MINUTE); await T.R.tick();
  assert.strictEqual(T.bar(), `Pepper’s figures are from ${clock(NOW - HOUR)}. Pepper has tried to refresh them since then and couldn’t. Refresh`);
  await P.store.putBlob('plaid/store/txns/2026', whole);
  await P.pull(NOW + 85 * MINUTE, 'answers');
  T.R.setNow(NOW + 85 * MINUTE); await T.R.tick();
  assert.deepStrictEqual([T.bar(), T.note()], ['', 'Refreshed just now']);
});

test('a pull that found nothing new is not old, however long ago the last change was', async t => {
  for (const hours of [3, 48]) {
    const P = await after(t, 'nothing new', hours), T = await openPage(P, OPENED), F = (await P.tool('overview')).freshness;
    for (const page of ['#home', '#networth/accounts', '#settings']) { await T.go(page); assert.strictEqual(T.bar(), '', page); }
    assert.deepStrictEqual([T.status().textContent, T.note(), F.old, F.note], ['Up to date', 'Refreshed 10 min ago', false, undefined]);
    await T.go('#networth/accounts');
    assert.ok(T.text().includes(`refreshed ${clock(NOW - 10 * MINUTE)}`));
    assert.ok(!(await P.tool('alerts')).alerts.some(a => /^(figures-old|pull-error)$/.test(a.id)));
    const asked = T.asked.length;
    T.R.setNow(NOW + 20 * MINUTE); await P.pull(NOW + 20 * MINUTE, 'answers'); await T.R.settle();
    assert.deepStrictEqual([T.note(), T.asked.length], ['Refreshed just now', asked], 'an open page hears of each one without asking');
  }
});

test('one bank that answers is a read, even when the one that refuses has the same name', async t => {
  for (const names of [BANKS, { bank: 'Summit', card: 'Summit' }]) {
    const P = await after(t, 'silent', 12, { names });
    P.refusals.push({ token: 'access-sandbox-1', code: 'INVALID_API_KEYS' });
    await P.pull(NOW - 5 * MINUTE, 'answers');
    P.at(NOW);
    const T = await openPage(P, OPENED), F = (await P.tool('overview')).freshness;
    assert.deepStrictEqual([T.bar(), T.note(), F.old, F.bankFiguresFrom], ['', `${names.bank} as of 12 hr ago`, false, new Date(NOW - 5 * MINUTE).toISOString()]);
  }
});

test('with one bank connected, a pull it refuses names it', async t => {
  const P = await after(t, 'refused', 3, { banks: ['card'] }), why = 'Pepper couldn’t read Summit (INVALID_API_KEYS)', T = await openPage(P, OPENED);
  await T.go('#settings');
  assert.ok(T.text().includes(why));
  assert.ok((await P.tool('overview')).freshness.note.includes(why));
});

test('a bank Plaid gives only some things for is read, however long it has been that way; one whose charges it couldn’t get isn’t', async t => {
  for (const [code, read] of [['ADDITIONAL_CONSENT_REQUIRED', true], ['INTERNAL_SERVER_ERROR', false]]) {
    const P = await pepper(t, { banks: ['card'] }), good = NOW - 6 * HOUR;
    await P.pull(good, 'answers');
    P.refusals.push({ token: 'access-sandbox-1', at: '/transactions/sync', code });
    for (const h of [4, 2, 0]) await P.pull(NOW - h * HOUR, 'answers');
    P.at(NOW);
    const T = await openPage(P, OPENED), F = (await P.tool('overview')).freshness;
    assert.deepStrictEqual([!T.bar(), F.old, F.bankFiguresFrom], [read, !read, new Date(read ? NOW : good).toISOString()], code);
  }
});

test('an open page says so once two hours pass, a failed pull never makes its figures look newer, and a good one clears it', async t => {
  const P = await after(t, 'nothing new', 3), T = await openPage(P, OPENED), later = async (ms, how) => {
    T.R.setNow(ms);
    if (how) await P.pull(ms, how); else P.at(ms);
    await T.R.tick();
  };
  await later(NOW + 100 * MINUTE);
  assert.strictEqual(T.bar(), '');
  await later(NOW + 111 * MINUTE);
  assert.strictEqual(T.bar(), `Pepper’s figures are from ${clock(NOW - 10 * MINUTE)}. Pepper hasn’t read your banks since then. Refresh`);
  for (const [k, how] of ['crashes', 'refused', 'crashes'].entries()) {
    await later(NOW + (120 + 5 * k) * MINUTE, how);
    assert.strictEqual(T.bar(), `Pepper’s figures are from ${clock(NOW - 10 * MINUTE)}. Pepper has tried to refresh them since then and couldn’t. Refresh`);
    assert.strictEqual(T.status().textContent, 'Not up to date');
  }
  await later(NOW + 140 * MINUTE, 'answers');
  assert.deepStrictEqual([T.bar(), T.status().textContent, T.note()], ['', 'Up to date', 'Refreshed just now']);
});

test('Refresh says when no bank could be read, and clears the bar when one does', async t => {
  const P = await after(t, 'silent', 12), T = await openPage(P, OPENED);
  t.mock.method(globalThis, 'setTimeout', (f, ms, ...a) => realTimeout(f, Math.min(ms || 0, 5), ...a));
  const press = async how => { await P.during(how, async () => { T.R.dom.fire('click', { closest: q => (q === '[data-refresh]' ? {} : null), matches: () => false }); await T.R.settle(); await T.R.settle(); }); };
  await press('refused');
  assert.match(T.status().textContent, /Pepper couldn’t read any of your banks \(INVALID_API_KEYS\)\. Pepper’s figures are from Dec 1\d, /);
  assert.match(T.bar(), /^Pepper’s figures are from Dec 1\d, /);
  await press('answers');
  assert.match(T.status().textContent, /^Refreshed/);
  assert.strictEqual(T.bar(), '');
});
for (const already of [false, true]) test(`back after hours away, with a pull ${already ? 'already running' : 'started by coming back'}: no bar over figures the server read 20 minutes ago, and no “Up to date” before it says so`, async t => {
  const P = await after(t, 'nothing new', 3), o = Object.assign({}, OPENED), T = await openPage(P, o);
  assert.deepStrictEqual(T.footer(), ['', 'Up to date', 'Refreshed 10 min ago']);
  T.look(true);
  P.sockets.length = 0;
  const back = NOW + 3 * HOUR;
  for (let m = 170; m >= 20; m -= 30) await P.pull(back - m * MINUTE, 'answers');
  P.at(back); T.R.setNow(back);
  await T.R.tick();
  assert.strictEqual(T.bar(), '', 'nor while the page is hidden');
  const before = T.asked.length;
  o.onRefresh = null;
  await P.during('takes its time', async () => {
    if (already) P.startPull();
    T.look(false);
    assert.deepStrictEqual(T.footer(), ['', 'Checking…', 'Checking when your banks were last read…']);
    await T.R.settle();
    assert.deepStrictEqual(T.footer(), ['', 'Up to date', 'Refreshed 20 min ago']);
    assert.deepStrictEqual(T.asked.slice(before), [AUTO]);
  });
});

for (const how of ['silent', 'crashes', 'refused']) test(`with no live connection, figures 48 hours old (${how}) are never “Up to date”: the bar shows, or the page says it can’t check`, async t => {
  const P = await after(t, how, 48);
  await P.during('takes its time', async () => {
    const T = await openPage(P, { noSocket: true });
    assert.ok(T.bar().startsWith(`Pepper’s figures are from ${clock(P.good)}.`), `“${T.bar()}”`);
    assert.strictEqual(T.status().textContent, 'Not up to date');
    const U = await openPage(P, { noSocket: true, onRefresh: () => { throw new TypeError('Failed to fetch'); } });
    assert.deepStrictEqual(U.footer(), ['', 'Can’t check now', 'Can’t check now']);
    await U.go('#networth/accounts');
    assert.match(U.text(), /refreshed …/, 'a page that never heard gives no time');
  });
});

test('a laptop that wakes with Pepper in front asks once when the banks were last read, and shows no bar', async t => {
  const P = await after(t, 'nothing new', 3), T = await openPage(P, OPENED), before = T.asked.length, back = NOW + 5 * HOUR;
  P.sockets.length = 0;
  for (let m = 280; m >= 10; m -= 30) await P.pull(back - m * MINUTE, 'answers');
  P.at(back); T.R.setNow(back);
  T.pings();
  assert.deepStrictEqual(T.footer(), ['', 'Checking…', 'Checking when your banks were last read…']);
  for (let i = 0; i < 3; i++) { T.pings(); await T.R.tick(); }
  assert.deepStrictEqual([T.footer(), T.asked.slice(before)], [['', 'Up to date', 'Refreshed 10 min ago'], [WHEN]]);
});

test('the demo left open for hours shows no bar and asks only when its own times run out', async t => {
  const P = await after(t, 'silent', 48), T = await openPage(P, { demo: true });
  assert.deepStrictEqual(T.footer(), ['', 'Up to date', 'Refreshed 4 min ago']);
  for (let m = 1, asked = 1; m <= 300; m++) {
    P.at(NOW + m * MINUTE); T.R.setNow(NOW + m * MINUTE);
    T.pings(); T.minute();
    assert.strictEqual(T.bar(), '', `${m} min`);
    if (T.asked.length > asked) { asked = T.asked.length; await T.R.settle(); assert.deepStrictEqual(T.footer(), ['', 'Up to date', 'Refreshed 4 min ago'], `${m} min`); }
  }
  assert.deepStrictEqual([T.status().textContent, T.asked], ['Up to date', [AUTO, WHEN, WHEN]]);
});

test('hours without internet: no bar, no “Up to date”, one question a minute at most, and it catches up without another pull', async t => {
  const P = await after(t, 'nothing new', 3), T = await openPage(P, OPENED), before = T.asked.length;
  P.sockets.length = 0; P.net.up = false;
  for (let s = 20; s <= 180 * 60; s += 20) {
    P.at(NOW + s * 1000); T.R.setNow(NOW + s * 1000);
    T.pings(); if (s % 60 === 0) T.minute();
    if (s >= 105 * 60) { await new Promise(ok => setTimeout(ok, 1)); assert.strictEqual(T.bar(), '', `${s / 60} min`); if (s >= 111 * 60) assert.notStrictEqual(T.status().textContent, 'Up to date', `${s / 60} min`); }
  }
  const asked = T.asked.slice(before);
  assert.ok(asked.length >= 60 && asked.length <= 71 && asked.every(x => x === WHEN), `${asked.length} questions, ${asked.filter(x => x !== WHEN).length} of them for a pull`);
  await P.pull(NOW + 170 * MINUTE, 'answers');
  P.at(NOW + 182 * MINUTE); T.R.setNow(NOW + 182 * MINUTE); P.net.up = true;
  T.pings(); T.R.fire('online'); await T.R.settle(); await T.R.settle();
  assert.deepStrictEqual([T.footer(), T.asked.filter(x => x !== WHEN).length], [['', 'Up to date', 'Refreshed 12 min ago'], 1]);
});

test('while the server can’t say when the banks were last read, the page says so, and a late answer never puts older times back', async t => {
  const P = await after(t, 'nothing new', 3), o = Object.assign({}, OPENED), T = await openPage(P, o), before = T.asked.length;
  o.onRefresh = async resp => resp(500, { error: 'down' }, 'application/json');
  for (let m = 1; m <= 130; m++) { P.at(NOW + m * MINUTE); T.R.setNow(NOW + m * MINUTE); T.pings(); T.minute(); if (m >= 105) await T.R.settle(); }
  assert.deepStrictEqual([T.footer(), T.asked.slice(before).every(x => x === WHEN)], [['', 'Can’t check now', 'Can’t check now · as of 2 hr ago'], true]);
  assert.ok(T.asked.length - before <= 21, `${T.asked.length - before} questions in the 20 minutes past two hours`);
  const old = API.pullsOf(await P.store.lastPull());
  let answer;
  o.onRefresh = resp => new Promise(ok => { answer = () => ok(resp(202, { started: true, pulls: old }, 'application/json')); });
  T.look(false);
  await P.pull(NOW + 131 * MINUTE, 'answers');
  T.R.setNow(NOW + 131 * MINUTE); await T.R.settle();
  answer(); await T.R.settle();
  assert.deepStrictEqual(T.footer(), ['', 'Up to date', 'Refreshed just now']);
});

test('when every Plaid bank refuses and SimpleFIN answers in the same pull, Pepper says it was the Plaid banks', async t => {
  for (const [up, who] of [[true, 'Plaid banks'], [false, 'banks']]) {
    const P = await pepper(t), good = NOW - 6 * HOUR;
    P.at(good); await P.during('answers', () => SF.connect(P.store, KEYS.secret, SETUP_TOKEN, { now: new Date(good), timeZone: TZ }));
    await P.pull(good, 'answers');
    await P.pull(NOW - 5 * MINUTE, 'refused', simplefin(up));
    P.at(NOW);
    const T = await openPage(P, OPENED), why = `Pepper couldn’t read any of your ${who} (INVALID_API_KEYS)`;
    assert.strictEqual(API.pullsOf(await P.store.lastPull()).message, why);
    assert.strictEqual(T.bar(), `Pepper’s figures are from ${clock(good)}. Pepper has tried to refresh them since then and couldn’t. Refresh`);
    await T.go('#settings');
    assert.ok(T.text().includes(why));
    assert.ok((await P.tool('overview')).freshness.note.includes(why));
  }
});

async function disconnectLast(P) {
  const { connections } = await (await P.ask('/api/data/imports/connections')).json(), { id } = connections.find(c => c.via === 'plaid');
  const r = await P.during('answers', () => P.ask('/api/connections/disconnect', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }) }));
  assert.strictEqual(r.status, 200, await r.text());
  P.at(NOW);
  return P;
}
for (const [who, open] of Object.entries({
  'a new Pepper': async t => { const P = await pepper(t, { banks: [] }); P.at(NOW); return P; },
  'one whose last bank was disconnected days later': async t => disconnectLast(await after(t, 'silent', 48, { banks: ['card'] })),
})) test(`with nothing connected there is nothing to be old: ${who}`, async t => {
  const P = await open(t), T = await openPage(P);
  assert.deepStrictEqual([T.bar(), T.status().textContent], ['', 'No banks yet']);
  await T.go('#settings');
  assert.doesNotMatch(T.text(), /figures are from|Last check failed/);
  const F = (await P.tool('overview')).freshness;
  assert.deepStrictEqual([F.old, F.bankFiguresFrom, F.note], [undefined, undefined, undefined]);
  assert.ok(!(await P.tool('alerts')).alerts.some(a => /^(figures-old|pull-error)$/.test(a.id)));
});

test('disconnecting your last bank takes the bar off the page you do it on', async t => {
  const P = await after(t, 'refused', 48, { banks: ['card'] }), T = await openPage(P, OPENED);
  await T.go('#networth/accounts');
  assert.match(T.bar(), /^Pepper’s figures are from/);
  await disconnectLast(P);
  await T.ctx().checkSetup();
  assert.deepStrictEqual([T.bar(), T.status().textContent], ['', 'No banks yet']);
});

test('with only SimpleFIN left, which Pepper reads only beside a Plaid bank, the figures it stopped reading say how old they are', async t => {
  const P = await pepper(t, { banks: ['card'] }), good = NOW - 48 * HOUR;
  P.at(good); await P.during('answers', () => SF.connect(P.store, KEYS.secret, SETUP_TOKEN, { now: new Date(good), timeZone: TZ }));
  await P.pull(good, 'answers');
  await disconnectLast(P);
  const T = await openPage(P);
  assert.deepStrictEqual([T.bar(), T.status().textContent], [`Pepper’s figures are from ${clock(good)}. Pepper hasn’t read your banks since then. Refresh`, 'Not up to date']);
  assert.strictEqual((await P.tool('overview')).freshness.old, true);
});

test('Accounts gives no refresh time to someone with nothing read yet', async t => {
  const P = await pepper(t, { banks: [] });
  await P.store.deleteDoc('imports/banks');
  P.at(NOW);
  const T = await openPage(P, { noSocket: true, onRefresh: () => { throw new TypeError('Failed to fetch'); } });
  await T.go('#networth/accounts');
  assert.match(T.text(), /No banks connected|connections? /);
  assert.doesNotMatch(T.text(), /refreshed/);
});

test('a failed pull recorded before Pepper kept its last good time falls back to its last import', async t => {
  const P = await after(t, 'silent', 12);
  await P.store.setLastPull({ state: 'error', checked_at: new Date(NOW - 5 * MINUTE).toISOString(), result: JSON.stringify({ ok: false, message: 'Plaid didn’t answer' }) });
  const T = await openPage(P, OPENED);
  assert.ok(T.bar().startsWith(`Pepper’s figures are from ${clock(P.good)}.`), T.bar());
  await T.go('#settings');
  assert.ok(T.text().includes('Plaid didn’t answer.'), 'the reason reaches the page, whatever letters it has');
  assert.deepStrictEqual([OV.figuresAge(null, { now: NOW }), OV.figuresAge(API.pullsOf({}), { now: NOW })], [null, null]);
});

test('the demo site’s own server is never old, however long its tab stays open', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const kept = new Map(), tab = { get length() { return kept.size; }, key: i => [...kept.keys()][i] ?? null, getItem: k => (kept.has(k) ? kept.get(k) : null), setItem: (k, v) => { kept.set(k, String(v)); }, removeItem: k => { kept.delete(k); } };
  const server = makeServer(tab), heard = [], ages = [], age = pulls => ages.push([OV.figuresAge(pulls, { now: Date.now() }).old, Date.now() - Date.parse(pulls.goodAt)]);
  server.sockets.add({ hear: m => heard.push(m) });
  for (const hours of [0, 5, 30]) {
    t.mock.timers.setTime(NOW + hours * HOUR);
    age((await server.hello()).pulls);
    for (const q of [{ method: 'GET' }, { method: 'POST', body: AUTO }]) age((await server.answer(Object.assign({ path: '/api/refresh' }, q))).json.pulls);
  }
  assert.deepStrictEqual(ages, Array(9).fill([false, 4 * MINUTE]));
  await server.answer({ path: '/api/refresh', method: 'POST', body: '{}' });
  await new Promise(ok => setImmediate(ok));
  assert.strictEqual(Date.parse(heard[0].pulls.goodAt), Date.now(), 'and pressing Refresh there refreshes it');
});
