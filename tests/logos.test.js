const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fs = require('fs');
const os = require('os');
const at = (...p) => path.join(__dirname, '..', ...p);
const { serveLogo, MAX_BYTES, MISS_MS, STAND_IN_MS } = require(at('api', 'logos.js'));
const LG = require(at('importers', 'plaid', 'logos.js'));

const PLAID = 'https://plaid-merchant-logos.plaid.com/diner_12.png', FAV = 'https://www.google.com/s2/favicons?domain=grocer.example.com&sz=128';
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
function storeWith(urls) {
  const blobs = new Map(), doc = JSON.stringify({ names: {}, urls });
  return { blobs, getDoc: async k => (k === 'imports/logos' ? { text: doc } : null), ensureBlobs: async () => {}, getBlob: async k => blobs.get(k) || null, putBlob: async (k, v) => { blobs.set(k, v); } };
}
function web(answer) {
  const asked = [];
  const fetchImpl = async (url, o) => { asked.push(url); const a = answer(url) || {}; const body = a.body || PNG;
    return { ok: (a.status || 200) < 400, status: a.status || 200, headers: new Map(Object.entries({ 'content-type': a.type || 'image/png', 'content-length': String(a.length != null ? a.length : body.length) })), arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) }; };
  return { fetchImpl, asked };
}

test('a logo is fetched once from Plaid, kept, and served from Pepper with headers that keep it an image', async () => {
  const key = LG.logoKey(PLAID), store = storeWith({ [key]: PLAID }), w = web(() => ({}));
  const r = await serveLogo(store, key, { fetchImpl: w.fetchImpl, now: Date.parse('2026-12-10T12:00:00Z') });
  assert.deepStrictEqual([r.status, r.headers['content-type'], r.headers['x-content-type-options'], r.headers['content-security-policy']], [200, 'image/png', 'nosniff', "default-src 'none'"]);
  assert.match(r.headers['cache-control'], /^private, max-age=\d+, immutable$/);
  assert.deepStrictEqual([...r.body], [...PNG]);
  const again = await serveLogo(store, key, { fetchImpl: w.fetchImpl });
  assert.deepStrictEqual([...again.body], [...PNG]);
  assert.deepStrictEqual(w.asked, [PLAID], 'the second view comes from what Pepper kept');
});

test('the logo route only fetches URLs the logos document names, and only from Plaid\'s logo hosts and Google\'s favicons', async () => {
  const w = web(() => ({}));
  for (const [key, url] of [['0123456789abcdef', 'https://evil.example/x.png'], ['1123456789abcdef', 'http://plaid-merchant-logos.plaid.com/x.png'], ['2123456789abcdef', 'https://plaid-merchant-logos.plaid.com.evil.example/x.png'],
    ['3123456789abcdef', 'https://www.google.com/s2/favicons?domain=169.254.169.254&sz=128'], ['4123456789abcdef', 'https://www.google.com/s2/favicons?domain=a.example.com&sz=128&url=x'], ['5123456789abcdef', Object.assign(new URL('https://plaid-merchant-logos.plaid.com/x.png'), { username: 'u' }).href]]) {
    const r = await serveLogo(storeWith({ [key]: url }), key, { fetchImpl: w.fetchImpl });
    assert.strictEqual(r.status, 404, url);
  }
  for (const key of ['nothere000000000', '../../etc/hosts', '__proto__', 'abc']) assert.strictEqual((await serveLogo(storeWith({ [LG.logoKey(PLAID)]: PLAID }), key, { fetchImpl: w.fetchImpl })).status, 404, key);
  assert.deepStrictEqual(w.asked, [], 'none of them reached the network');
  assert.ok(LG.fetchable(PLAID) && LG.fetchable(FAV));
});

test('what isn\'t a small raster image is never served: SVG, HTML, too big or a failed fetch is a miss, tried again after a week', async () => {
  const now = Date.parse('2026-12-10T12:00:00Z');
  for (const a of [{ type: 'image/svg+xml' }, { type: 'text/html' }, { status: 404 }, { length: MAX_BYTES + 1 }, { body: new Uint8Array(MAX_BYTES + 1), length: 0 }]) {
    const key = LG.logoKey(FAV), store = storeWith({ [key]: FAV }), w = web(() => a);
    assert.strictEqual((await serveLogo(store, key, { fetchImpl: w.fetchImpl, now })).status, 404, JSON.stringify(a.type || a.status || a.length));
    assert.strictEqual((await serveLogo(store, key, { fetchImpl: w.fetchImpl, now: now + MISS_MS - 1 })).status, 404);
    assert.strictEqual(w.asked.length, 1, 'a miss isn\'t fetched again within the week');
    await serveLogo(store, key, { fetchImpl: web(() => ({})).fetchImpl, now: now + MISS_MS + 1 });
    assert.strictEqual((await serveLogo(store, key, { fetchImpl: w.fetchImpl, now: now + MISS_MS + 2 })).status, 200, 'after a week it tries again, and keeps what it gets');
  }
  let pulled = 0;
  const endless = { ok: true, status: 200, headers: new Map([['content-type', 'image/png']]), body: new ReadableStream({ pull(c) { pulled++; c.enqueue(new Uint8Array(64 * 1024)); } }) };
  const big = LG.logoKey(PLAID), bigStore = storeWith({ [big]: PLAID });
  assert.strictEqual((await serveLogo(bigStore, big, { fetchImpl: async () => endless, now })).status, 404, 'a body with no length that never ends is cut off at the limit');
  assert.ok(pulled <= MAX_BYTES / (64 * 1024) + 2, `it stops reading once past the limit (${pulled} chunks)`);
  const key = LG.logoKey(PLAID), store = storeWith({ [key]: PLAID });
  const r = await serveLogo(store, key, { fetchImpl: async () => { throw new Error('offline'); }, now });
  assert.strictEqual(r.status, 404, 'an unreachable host is a miss, not an error page');
});

test('redirects are followed by hand, and only to Plaid\'s logo hosts or Google\'s own favicon host', async () => {
  const key = LG.logoKey(FAV), GS = 'https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&url=http://grocer.example.com&size=128';
  const hop = (status, location) => ({ ok: false, status, headers: new Map([['location', location]]), arrayBuffer: async () => new ArrayBuffer(0) });
  const png = { ok: true, status: 200, headers: new Map([['content-type', 'image/png'], ['content-length', String(PNG.length)]]), arrayBuffer: async () => PNG.buffer.slice(0) };
  const run = async table => { const asked = [], modes = []; const r = await serveLogo(storeWith({ [key]: FAV }), key, { fetchImpl: async (u, o) => { asked.push(u); modes.push(o.redirect); return table[u] || hop(404, ''); } }); return { r, asked, modes }; };
  const good = await run({ [FAV]: hop(301, GS), [GS]: png });
  assert.deepStrictEqual([good.r.status, good.asked, [...new Set(good.modes)]], [200, [FAV, GS], ['manual']], 'Google\'s hop to gstatic is followed');
  for (const to of ['https://evil.example/x.png', 'http://t2.gstatic.com/faviconV2', 'https://t2.gstatic.com/other', 'https://t9.gstatic.com/faviconV2', 'https://169.254.169.254/latest/meta-data', '/faviconV2']) {
    const bad = await run({ [FAV]: hop(302, to) });
    assert.deepStrictEqual([bad.r.status, bad.asked], [404, [FAV]], `a hop to ${to} is never taken`);
  }
  const loop = await run({ [FAV]: hop(301, GS), [GS]: hop(301, GS) });
  assert.strictEqual(loop.r.status, 404, 'a redirect loop ends as a miss');
  assert.ok(loop.asked.length <= 5);
  for (const u of [FAV + '#x', Object.assign(new URL(FAV), { username: 'u' }).href, FAV.replace('sz=128', 'sz=128&x=1')]) assert.ok(!LG.fetchable(u), u);
});

test('filling old rows backs off after a failed call and never gives up, and each window is asked whole so a dropped row can\'t shift the rest', async () => {
  const SYNC = require(at('importers', 'plaid', 'sync-core.js'));
  const day = n => `2026-${String(3 + Math.floor(n / 28)).padStart(2, '0')}-${String(1 + (n % 28)).padStart(2, '0')}`;
  const plaid = Array.from({ length: 100 }, (_, i) => ({ transaction_id: `t${i}`, account_id: 'a1', date: day(i), amount: 5, name: `SHOP ${i}`, merchant_name: `Shop ${i}`, logo_url: `https://plaid-merchant-logos.plaid.com/shop${i}.png` }));
  const store = Object.assign(SYNC.emptyStore(), { items: { it: {} }, accounts: { a1: { item_id: 'it' } } });
  for (const t of plaid) store.transactions[t.transaction_id] = { transaction_id: t.transaction_id, account_id: 'a1', date: t.date, amount: 5, name: t.name, merchant_name: t.merchant_name };
  let failing = true, live = plaid.slice(), calls = 0;
  const call = async (p, b) => { calls++; if (failing) throw Object.assign(new Error('login'), { code: 'ITEM_LOGIN_REQUIRED' }); const rows = live.filter(t => t.date >= b.start_date && t.date <= b.end_date); return { transactions: rows.slice(0, 500), total_transactions: rows.length }; };
  const pull = (iso, left = 2) => SYNC.fillLogos(call, store, { item_id: 'it' }, 'tok', iso.slice(0, 10), { left }, iso);
  for (const iso of ['2026-07-01T10:00:00Z', '2026-07-01T10:30:00Z', '2026-07-01T11:00:00Z', '2026-07-01T11:30:00Z']) await pull(iso);
  assert.deepStrictEqual([calls, !!store.items.it.logos.done, store.items.it.logos.error], [1, false, 'ITEM_LOGIN_REQUIRED'], 'one failed call, then it waits instead of asking every pull, and it hasn\'t given up');
  failing = false;
  await pull('2026-07-01T16:30:00Z');
  live = live.filter(t => t.transaction_id !== 't99');
  for (let h = 17; h < 30 && !store.items.it.logos.done; h++) await pull(`2026-07-0${1 + Math.floor(h / 24)}T${String(h % 24).padStart(2, '0')}:00:00Z`);
  assert.ok(store.items.it.logos.done, 'it finishes once the sign-in is fixed');
  const unfilled = Object.values(store.transactions).filter(t => !t.logo && t.transaction_id !== 't99').map(t => t.transaction_id);
  assert.deepStrictEqual(unfilled, [], 'a row dropped mid-fill leaves no other row unfilled');
});

test('a malformed answer from Plaid while filling logos never fails a pull or loses what it synced', async () => {
  const SYNC = require(at('importers', 'plaid', 'sync-core.js'));
  assert.deepStrictEqual(SYNC.logoFields({ counterparties: 'x', logo_url: 'https://plaid-merchant-logos.plaid.com/a.png' }), { logo: 'https://plaid-merchant-logos.plaid.com/a.png' });
  let saved = null;
  const answers = {
    '/item/get': { item: { products: ['transactions'] }, status: {} },
    '/accounts/get': { accounts: [{ account_id: 'a1', name: 'Card', type: 'credit', subtype: 'credit card', balances: { current: 1 } }] },
    '/transactions/sync': { added: [{ transaction_id: 't1', account_id: 'a1', date: '2026-11-01', amount: 3, name: 'X' }], modified: [], removed: [], next_cursor: 'c', has_more: false },
    '/transactions/get': { transactions: [null, 7, { transaction_id: 't1', counterparties: { bad: true } }], total_transactions: 'many' },
  };
  const out = await SYNC.syncAll({ call: async p => answers[p], token: async () => 'tok', items: async () => [{ item_id: 'it', which: 'card' }], load: async () => null, save: async st => { saved = st; } }, { now: new Date('2026-11-02T12:00:00Z'), today: '2026-11-02' });
  assert.ok(saved && saved.transactions.t1, 'the store is saved with what it synced');
  assert.deepStrictEqual(out.errors, [], 'and the pull reports no error for it');
});

test('another site can\'t learn your merchants by loading /logo/<key> as an image: cross-site asks get the same miss, and every answer is same-origin only', async () => {
  const key = LG.logoKey(PLAID), store = storeWith({ [key]: PLAID }), w = web(() => ({}));
  const mine = await serveLogo(store, key, { fetchImpl: w.fetchImpl, site: 'same-origin' });
  assert.deepStrictEqual([mine.status, mine.headers['cross-origin-resource-policy']], [200, 'same-origin']);
  for (const site of ['cross-site', 'same-site']) {
    const theirs = await serveLogo(store, key, { fetchImpl: w.fetchImpl, site });
    assert.deepStrictEqual([theirs.status, theirs.headers['cross-origin-resource-policy']], [404, 'same-origin'], `${site} looks the same as a merchant you don't have`);
  }
  assert.strictEqual((await serveLogo(store, 'ffffffffffffffff', { site: 'same-origin' })).headers['cross-origin-resource-policy'], 'same-origin');
});

test('when one name covers several merchants, the logo most of its rows carry wins, and it doesn\'t flip with the newest row', async () => {
  const OV = require(at('core', 'overview.js'));
  const row = (id, date, logo) => ({ transaction_id: id, date, amount: 9, name: 'AMAZON MKTPL', merchant_name: 'Amazon', logo });
  const AMZ = 'https://plaid-merchant-logos.plaid.com/amazon_1.png', AWS = 'https://plaid-merchant-logos.plaid.com/aws_4.png';
  const store = { transactions: { a: row('a', '2026-11-01', AMZ), b: row('b', '2026-11-05', AMZ), c: row('c', '2026-11-20', AWS) } };
  const doc = LG.logosDoc(store, 'now');
  assert.strictEqual(doc.urls[doc.names[OV.logoName('Amazon')]], AMZ);
  store.transactions.d = row('d', '2026-12-01', AWS);
  store.transactions.e = row('e', '2026-12-02', AMZ);
  const again = LG.logosDoc(store, 'later');
  assert.strictEqual(again.urls[again.names.amazon], AMZ, 'a newer row with another logo doesn\'t take over');
});

test('a merchant Plaid gave no logo or site gets logo.dev’s guess only when its top hit is that name at <name>.com and no other hit has the name', () => {
  const hit = (name, domain) => ({ name, domain }), top = (q, ...hits) => LG.confidentDomain(q, hits);
  assert.strictEqual(top('Uber Eats', hit('Uber Eats', 'ubereats.com'), hit('Uber', 'uber.com')), 'ubereats.com');
  assert.strictEqual(top('Corner Market', hit('Corner Market', 'cornermarket.ca')), null, 'a namesake in another country');
  assert.strictEqual(top('Corner Market', hit('Corner Market', 'cornermarket.com'), hit('Corner Market', 'cornermarket.org')), null, 'two places with one name');
  assert.strictEqual(top('Copper Bar', hit('Copper Barbell', 'copperbar.com')), null, 'another name at that address');
  assert.strictEqual(top('Copper Bar'), null, 'no hits');
  assert.strictEqual(LG.confidentDomain('Uber Eats', 'nope'), null, 'a malformed answer is no match');
});

const LD = 'https://api.logo.dev/v2/brands/logo?domain=ubereats.com', SEALED = 'https://img.logo.dev/assets/SEALED_TOKEN';
function logoDevWeb(api) {
  const asked = [];
  const fetchImpl = async (url, o) => {
    asked.push({ url, auth: (o.headers || {}).authorization || null });
    if (new URL(url).hostname === 'api.logo.dev') { const a = api(url); return { ok: a.status < 400, status: a.status, headers: new Map(), arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(a.body || {})).buffer }; }
    return { ok: true, status: 200, headers: new Map([['content-type', 'image/png'], ['content-length', String(PNG.length)]]), arrayBuffer: async () => PNG.buffer.slice(0) };
  };
  return { fetchImpl, asked };
}

test('a logo.dev logo is looked up with the secret key on api.logo.dev alone, downloaded from its signed link without it, and kept like any other; the key is never stored', async () => {
  assert.ok(LG.fetchable(LD));
  for (const u of [LD + '&token=x', 'https://api.logo.dev/v2/brands/logo?domain=169.254.169.254', 'https://api.logo.dev/v2/brands/logo?name=Uber', 'http://api.logo.dev/v2/brands/logo?domain=ubereats.com']) assert.ok(!LG.fetchable(u), u);
  const key = LG.logoKey(LD), store = storeWith({ [key]: LD }), w = logoDevWeb(() => ({ status: 200, body: { data: { url: SEALED } } }));
  const r = await serveLogo(store, key, { fetchImpl: w.fetchImpl, logoDevKey: 'sk_test', now: Date.parse('2026-12-10T12:00:00Z') });
  assert.deepStrictEqual([r.status, r.headers['content-type'], [...r.body]], [200, 'image/png', [...PNG]]);
  assert.deepStrictEqual(w.asked, [{ url: LD, auth: 'Bearer sk_test' }, { url: `${SEALED}?size=128&format=png`, auth: null }], 'the key goes to api.logo.dev and nowhere else');
  assert.ok(![...store.blobs.values()].some(v => v.includes('sk_test') || v.includes('SEALED_TOKEN')), 'neither the key nor the signed link is kept');
  await serveLogo(store, key, { fetchImpl: w.fetchImpl, logoDevKey: 'sk_test' });
  assert.strictEqual(w.asked.length, 2, 'the next view comes from what Pepper kept, so logo.dev bills it once');
  assert.strictEqual((await serveLogo(store, key, { fetchImpl: w.fetchImpl })).status, 200, 'a kept logo needs no key to show');
});

test('without the key a logo.dev logo is a quiet miss that asks no one, and a download link anywhere but img.logo.dev is never fetched', async () => {
  const key = LG.logoKey(LD), now = Date.parse('2026-12-10T12:00:00Z');
  const none = logoDevWeb(() => ({ status: 200, body: { data: { url: SEALED } } }));
  assert.strictEqual((await serveLogo(storeWith({ [key]: LD }), key, { fetchImpl: none.fetchImpl, now })).status, 404);
  assert.deepStrictEqual(none.asked, []);
  for (const url of ['https://evil.example/assets/x', 'http://img.logo.dev/assets/x', 'https://img.logo.dev/other/x', 'https://u:p@img.logo.dev/assets/x', 42]) {
    const s = storeWith({ [key]: LD }), bad = logoDevWeb(() => ({ status: 200, body: { data: { url } } }));
    await serveLogo(s, key, { fetchImpl: bad.fetchImpl, logoDevKey: 'sk_test', now });
    assert.deepStrictEqual(bad.asked.map(a => new URL(a.url).hostname), ['api.logo.dev', 'www.google.com'], `${url} isn't fetched; the favicon stands in`);
  }
});

test('when logo.dev can\'t give a logo yet (no brand, credits spent, too many lookups at once, an error, still indexing, a slow lookup, a failed download), the site\'s favicon stands in for a day and logo.dev is asked again after', async () => {
  const key = LG.logoKey(LD), now = Date.parse('2026-12-10T12:00:00Z'), FAVICON = 'https://www.google.com/s2/favicons?domain=ubereats.com&sz=128';
  const healthy = () => ({ status: 200, body: { data: { url: SEALED } } });
  const cases = [['no brand', () => ({ status: 404 })], ['credits spent', () => ({ status: 402 })], ['too many at once', () => ({ status: 429 })], ['an error', () => ({ status: 500 })],
    ['still indexing', () => ({ status: 202, body: { data: { status: 'not_indexed' } } })], ['a slow lookup', () => { throw new Error('The operation was aborted due to timeout'); }]];
  for (const [why, first] of cases) {
    const store = storeWith({ [key]: LD });
    let answer = first;
    const w = logoDevWeb(u => answer(u));
    const r = await serveLogo(store, key, { fetchImpl: w.fetchImpl, logoDevKey: 'sk_test', now });
    assert.deepStrictEqual([r.status, r.headers['cache-control']], [200, 'private, max-age=86400'], `${why}: the favicon shows, and the browser keeps it a day, not a month`);
    assert.deepStrictEqual(w.asked[w.asked.length - 1], { url: FAVICON, auth: null }, `${why}: Google never sees the key`);
    answer = healthy;
    await serveLogo(store, key, { fetchImpl: w.fetchImpl, logoDevKey: 'sk_test', now: now + STAND_IN_MS - 1 });
    const before = w.asked.length;
    const later = await serveLogo(store, key, { fetchImpl: w.fetchImpl, logoDevKey: 'sk_test', now: now + STAND_IN_MS + 1 });
    assert.deepStrictEqual(w.asked.slice(before).map(a => a.url), [LD, `${SEALED}?size=128&format=png`], `${why}: a day on, logo.dev is asked again`);
    assert.match(later.headers['cache-control'], /immutable/, `${why}: and its logo is kept for good`);
  }
  const store = storeWith({ [key]: LD }), broken = { fetchImpl: async u => { if (new URL(u).hostname === 'img.logo.dev') return { ok: false, status: 500, headers: new Map() }; return logoDevWeb(healthy).fetchImpl(u, {}); } };
  assert.strictEqual((await serveLogo(store, key, { fetchImpl: broken.fetchImpl, logoDevKey: 'sk_test', now })).status, 200, 'a failed download gets the favicon too');
  const offline = await serveLogo(store, key, { fetchImpl: async () => { throw new Error('offline'); }, logoDevKey: 'sk_test', now: now + STAND_IN_MS + 1 });
  assert.strictEqual(offline.status, 200, 'and when everything is down a day later, the favicon it had keeps showing');
  const shown = await serveLogo(storeWith({ [key]: LD }), key, { fetchImpl: async () => { throw new Error('offline'); }, logoDevKey: 'sk_test', now });
  assert.strictEqual(shown.status, 404, 'with nothing kept and nothing reachable, it\'s a miss');
});

const noRuntime = !fs.existsSync(at('node_modules', 'miniflare')) && !process.env.CI && 'needs npm ci';
test('in Cloudflare\'s own runtime, with its own fetch, the name search and the logo lookup reach logo.dev, and the key goes nowhere else', { skip: noRuntime }, async () => {
  const esbuild = require(at('node_modules', 'esbuild'));
  const { Miniflare, convertV4MiniflareOptions } = await import(at('node_modules', 'miniflare', 'dist', 'src', 'index.js'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'logo-dev-runtime-')), entry = path.join(dir, 'entry.mjs');
  fs.writeFileSync(entry, `import LG from ${JSON.stringify(at('importers', 'plaid', 'logos.js'))};
import L from ${JSON.stringify(at('api', 'logos.js'))};
export default { async fetch() {
  const found = await LG.findDomains([{ name: 'uber eats', query: 'Uber Eats' }], { key: 'sk_test', fetchImpl: fetch, at: 'now' });
  const url = 'https://api.logo.dev/v2/brands/logo?domain=ubereats.com', key = LG.logoKey(url), blobs = new Map();
  const store = { getDoc: async () => ({ text: JSON.stringify({ names: {}, urls: { [key]: url } }) }), ensureBlobs: async () => {}, getBlob: async k => blobs.get(k) || null, putBlob: async (k, v) => { blobs.set(k, v); } };
  const r = await L.serveLogo(store, key, { logoDevKey: 'sk_test' });
  return Response.json({ found, logo: [r.status, r.headers['content-type'] || null], kept: [...blobs.values()].join('') });
} };
`);
  const seen = [], script = (await esbuild.build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'neutral', mainFields: ['main', 'module'], write: false, logLevel: 'silent' })).outputFiles[0].text;
  const mf = new Miniflare(convertV4MiniflareOptions({ modules: true, script, compatibilityDate: '2026-10-01', compatibilityFlags: ['nodejs_compat'],
    outboundService: async req => {
      const u = new URL(req.url);
      seen.push(`${u.hostname}${u.pathname} ${req.headers.get('authorization') || 'no key'}`);
      if (u.pathname === '/v2/search') return Response.json({ data: [{ name: 'Uber Eats', domain: 'ubereats.com' }] });
      if (u.pathname === '/v2/brands/logo') return Response.json({ data: { url: 'https://img.logo.dev/assets/SEALED_TOKEN' } });
      return new Response(PNG, { headers: { 'content-type': 'image/png', 'content-length': String(PNG.length) } });
    } }));
  try {
    const body = await (await mf.dispatchFetch('http://pepper.test/')).json();
    assert.deepStrictEqual(body.found, { 'uber eats': { domain: 'ubereats.com', at: 'now' } }, 'the search ran');
    assert.deepStrictEqual(body.logo, [200, 'image/png'], 'and the logo came back');
    assert.deepStrictEqual(seen, ['api.logo.dev/v2/search Bearer sk_test', 'api.logo.dev/v2/brands/logo Bearer sk_test', 'img.logo.dev/assets/SEALED_TOKEN no key']);
    assert.ok(!body.kept.includes('sk_test') && !body.kept.includes('SEALED_TOKEN'));
  } finally { await mf.dispose(); fs.rmSync(dir, { recursive: true, force: true }); }
});
