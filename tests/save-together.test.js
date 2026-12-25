const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { d1 } = require('./helpers/d1-sqlite.js');
const root = path.join(__dirname, '..');
const at = (...p) => path.join(root, ...p);
const { D1Store } = require(at('api', 'stores', 'd1.js'));
const { FileStore } = require(at('api', 'stores', 'file.js'));
const { storeOn, storeInTab } = require(at('api', 'demo.js'));
const { stampOtherThan } = require(at('api', 'clock.js'));

const TERMS = 'decision/which-job', PLAN = 'plan/which-job', AT = '2026-11-18T08:00:00.000Z';
const body = (savedAt, n) => JSON.stringify({ savedAt, n });
async function keepsItsWord(store, label) {
  const now = async () => Promise.all([TERMS, PLAN].map(async k => { const d = await store.getDoc(k); return d && d.text; }));
  const set = async texts => { for (const [i, k] of [TERMS, PLAN].entries()) { if (texts[i] === null) await store.deleteDoc(k); else await store.putDoc(k, texts[i], {}); } };
  const save = (was, texts) => store.saveDocsTogether([{ key: TERMS, text: texts[0], was: was[0] }, { key: PLAN, text: texts[1], was: was[1] }]);
  const v = n => [body(AT, `terms ${n}`), body(AT, `plan ${n}`)];
  for (const [what, was] of [['both there', v(1)], ['no saved plan', [v(1)[0], null]], ['neither there', [null, null]], ['no versions', ['{"n":1}', '{"n":2}']]]) {
    await set(was);
    assert.deepStrictEqual(await save(was, v(2)), { ok: true }, `${label}: ${what}`);
    assert.deepStrictEqual(await now(), v(2), `${label}: ${what}`);
    assert.deepStrictEqual(await save(was, v(3)), { conflict: true }, `${label}: ${what}, a second save of the same version in the same millisecond`);
    assert.deepStrictEqual(await now(), v(2), `${label}: ${what}, and the first stays`);
    for (const [i, name] of [[0, 'terms'], [1, 'saved plan']]) for (const [how, text] of [['moved', '{"n":"newer"}'], ['gone', null]]) {
      const moved = was.slice(); moved[i] = text;
      if (was[i] === text) continue;
      await set(moved);
      assert.deepStrictEqual(await save(was, v(2)), { conflict: true }, `${label}: ${what}, the ${name} ${how}`);
      assert.deepStrictEqual(await now(), moved, `${label}: ${what}, the ${name} ${how}, and nothing was saved`);
    }
  }
}

function tabStorage() {
  const kept = new Map();
  return { get length() { return kept.size; }, key: i => [...kept.keys()][i], getItem: k => (kept.has(k) ? kept.get(k) : null), setItem: (k, v) => { kept.set(k, String(v)); }, removeItem: k => { kept.delete(k); } };
}
async function survivesABrokenWrite(store, label, breakOn) {
  const now = async () => Promise.all([TERMS, PLAN].map(async k => { const d = await store.getDoc(k); return d && d.text; })), next = [body(AT, 'new terms'), body(AT, 'new plan')];
  for (const was of [[body(AT, 'terms'), body(AT, 'plan')], [body(AT, 'terms'), null]]) for (const key of [TERMS, PLAN]) {
    await store.putDoc(TERMS, was[0], {});
    if (was[1] === null) await store.deleteDoc(PLAN); else await store.putDoc(PLAN, was[1], {});
    const save = () => store.saveDocsTogether([{ key: TERMS, text: next[0], was: was[0] }, { key: PLAN, text: next[1], was: was[1] }]), mend = await breakOn(key);
    await assert.rejects(save(), /disk full/, `${label}: ${key}`);
    assert.deepStrictEqual(await now(), was, `${label}: writing ${key} broke, and both are as they were`);
    await mend();
    assert.deepStrictEqual([await save(), await now()], [{ ok: true }, next], `${label}: and it goes through after`);
  }
}
const breakTable = (db, table) => async key => {
  for (const when of ['INSERT', 'UPDATE']) await db.prepare(`CREATE TRIGGER full_${when} BEFORE ${when} ON ${table} WHEN NEW.key = '${key}' BEGIN SELECT RAISE(ABORT, 'disk full'); END`).run();
  return async () => { for (const when of ['INSERT', 'UPDATE']) await db.prepare(`DROP TRIGGER full_${when}`).run(); };
};

test('a save whose write breaks leaves both documents as they were, in every store', async () => {
  const db = d1(), store = new D1Store(db), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pepper-together-'));
  await store.migrate();
  try {
    await survivesABrokenWrite(store, 'the database', breakTable(db, 'docs'));
    await survivesABrokenWrite(storeOn(db, '2026-11-19'), 'demo mode', breakTable(db, 'demo_docs'));
    let full = () => false;
    const files = new FileStore(dir, Object.assign({}, fs, { writeFileSync: (f, t) => { if (full(f)) throw new Error('disk full'); return fs.writeFileSync(f, t); }, renameSync: (a, b) => { if (full(b)) throw new Error('disk full'); return fs.renameSync(a, b); } }));
    const breaks = hit => async key => { full = hit(path.basename(files.fileOf(key))); return async () => { full = () => false; }; };
    await survivesABrokenWrite(files, 'a file that can’t be written', breaks(name => f => path.basename(f) === `${name}.tmp`));
    await survivesABrokenWrite(files, 'a file that can’t be replaced', breaks(name => f => path.basename(f) === name));
    await survivesABrokenWrite(files, 'a disk that fills up part-way', breaks(name => { let hit = false; return f => { hit = hit || path.basename(f) === `${name}.tmp`; return hit && f.endsWith('.tmp'); }; }));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('two documents are saved together or not at all, only over the versions the save read, in every store', async () => {
  const db = d1(), store = new D1Store(db), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pepper-together-'));
  await store.migrate();
  try {
    await keepsItsWord(store, 'the database');
    await keepsItsWord(storeOn(db, '2026-11-19'), 'demo mode');
    await keepsItsWord(storeInTab(tabStorage(), '2026-11-19'), 'the demo in a tab');
    await keepsItsWord(new FileStore(dir), 'the files');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a refused save keeps no version, and an accepted one keeps both it replaced', async () => {
  const db = d1(), store = new D1Store(db), kept = async () => (await db.prepare('SELECT key, body FROM revisions ORDER BY key').all()).results.map(r => [r.key, r.body]);
  await store.migrate();
  await store.putDoc(TERMS, '1', {}); await store.putDoc(PLAN, '2', {});
  const rows = was => [{ key: TERMS, text: '3', was: '1' }, { key: PLAN, text: '4', was }];
  assert.deepStrictEqual([await store.saveDocsTogether(rows('other')), await kept()], [{ conflict: true }, []]);
  assert.deepStrictEqual([await store.saveDocsTogether(rows('2')), await kept()], [{ ok: true }, [[TERMS, '1'], [PLAN, '2']]]);
});

test('a save never gets the version it replaces, even in the same millisecond', () => {
  const first = stampOtherThan(), soon = new Date(Date.parse(first) + 1).toISOString();
  const next = stampOtherThan(first, soon);
  assert.ok(![first, soon].includes(next));
});

test('two documents are saved together or not at all in Cloudflare’s own D1', async () => {
  const { Miniflare, convertV4MiniflareOptions } = await import('miniflare');
  const mf = new Miniflare(convertV4MiniflareOptions({ modules: true, script: 'export default { fetch() { return new Response("ok"); } }', compatibilityDate: '2026-09-01', d1Databases: { DB: 'save-together' } }));
  try {
    const db = await mf.getD1Database('DB'), store = new D1Store(db);
    await store.migrate();
    await keepsItsWord(store, 'Cloudflare');
    await survivesABrokenWrite(store, 'Cloudflare', breakTable(db, 'docs'));
  } finally { await mf.dispose(); }
});
