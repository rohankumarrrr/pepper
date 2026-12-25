'use strict';
const { stamp } = require('../clock.js');
const JR = require('../journal.js');
const { bound, stillAsRead, saveIfAsRead } = require('./together.js');

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS docs (key TEXT PRIMARY KEY, body TEXT NOT NULL, saved_at TEXT, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS revisions (key TEXT NOT NULL, updated_at TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (key, updated_at))`,
  `CREATE TABLE IF NOT EXISTS daily (date TEXT NOT NULL, category TEXT NOT NULL, amount REAL NOT NULL, count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (date, category))`,
  `CREATE TABLE IF NOT EXISTS actuals (month TEXT NOT NULL, category TEXT NOT NULL, actual REAL NOT NULL, txn_count INTEGER, complete INTEGER, PRIMARY KEY (month, category))`,
  `CREATE TABLE IF NOT EXISTS balances (date TEXT NOT NULL, account TEXT NOT NULL, bucket TEXT, balance REAL NOT NULL, active INTEGER, PRIMARY KEY (date, account))`,
  `CREATE TABLE IF NOT EXISTS net_worth (date TEXT PRIMARY KEY, net_worth REAL NOT NULL, source TEXT, cash REAL, brokerage REAL, retirement REAL, loans REAL)`,
  `CREATE TABLE IF NOT EXISTS transactions (id TEXT PRIMARY KEY, date TEXT NOT NULL, category TEXT NOT NULL, amount REAL NOT NULL, name TEXT, account TEXT, pending INTEGER NOT NULL DEFAULT 0)`,
  `CREATE INDEX IF NOT EXISTS transactions_by_date ON transactions (date)`,
  `CREATE TABLE IF NOT EXISTS last_pull (id INTEGER PRIMARY KEY CHECK (id = 1), state TEXT, result TEXT, checked_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS oauth_clients (id TEXT PRIMARY KEY, name TEXT, redirect_uris TEXT NOT NULL, created_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS oauth_codes (hash TEXT PRIMARY KEY, client_id TEXT NOT NULL, redirect_uri TEXT NOT NULL, challenge TEXT NOT NULL, scope TEXT, email TEXT NOT NULL, expires_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS oauth_tokens (hash TEXT PRIMARY KEY, id TEXT NOT NULL, kind TEXT NOT NULL, client_id TEXT, name TEXT, email TEXT, scope TEXT, family TEXT NOT NULL, expires_at INTEGER, created_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS oauth_tokens_by_family ON oauth_tokens (family)`,
  `CREATE TABLE IF NOT EXISTS blobs (key TEXT PRIMARY KEY, body TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS mcp_changes (id TEXT PRIMARY KEY, at TEXT NOT NULL, grant_id TEXT, app TEXT, tool TEXT NOT NULL, title TEXT NOT NULL, args TEXT, keys TEXT NOT NULL, proposal TEXT, undone_at TEXT, undone_by TEXT)`,
  `CREATE INDEX IF NOT EXISTS mcp_changes_by_at ON mcp_changes (at)`,
  `CREATE TABLE IF NOT EXISTS proposals (id TEXT PRIMARY KEY, at TEXT NOT NULL, grant_id TEXT, app TEXT, tool TEXT NOT NULL, title TEXT NOT NULL, detail TEXT, args TEXT NOT NULL, status TEXT NOT NULL, decided_at TEXT, result TEXT, change_id TEXT)`,
  `CREATE INDEX IF NOT EXISTS proposals_by_status ON proposals (status, at)`,
  `CREATE TABLE IF NOT EXISTS demo_docs (key TEXT PRIMARY KEY, body TEXT NOT NULL, saved_at TEXT, updated_at TEXT NOT NULL)`,
];
const KEEP_REVISIONS = 200;

const blank = v => (v == null ? '' : v);
const SERIES = {
  daily: { table: 'daily', key: ['date', 'category'], dated: 'date', cols: ['date', 'category', 'amount', 'count'], order: 'date, category',
    out: r => ({ date: r.date, key: r.category, amount: r.amount, count: r.count }), in: r => [r.date, r.key, +r.amount, +r.count || 0] },
  actuals: { table: 'actuals', key: ['month', 'category'], dated: 'month', cols: ['month', 'category', 'actual', 'txn_count', 'complete'], order: 'month, category',
    out: r => ({ month: r.month, cat: r.category, actual: r.actual, txn_count: r.txn_count, complete: !!r.complete }), in: r => [r.month, r.cat, +r.actual, r.txn_count == null || r.txn_count === '' ? null : +r.txn_count, r.complete === true || r.complete === 'true' || r.complete === 1 ? 1 : 0] },
  balances: { table: 'balances', key: ['date', 'account'], dated: 'date', cols: ['date', 'account', 'bucket', 'balance', 'active'], order: 'date, account',
    out: r => ({ date: r.date, account: r.account, bucket: r.bucket, balance: r.balance, active: !!r.active }), in: r => [r.date, r.account, r.bucket, +r.balance, r.active === false || r.active === 'false' || r.active === 0 ? 0 : 1] },
  netWorth: { table: 'net_worth', key: ['date'], dated: 'date', cols: ['date', 'net_worth', 'source', 'cash', 'brokerage', 'retirement', 'loans'], order: 'date',
    out: r => ({ date: r.date, net_worth: r.net_worth, source: blank(r.source), cash: blank(r.cash), brokerage: blank(r.brokerage), retirement: blank(r.retirement), loans: blank(r.loans) }),
    in: r => [r.date, +r.net_worth, r.source || null].concat(['cash', 'brokerage', 'retirement', 'loans'].map(k => (r[k] === '' || r[k] == null ? null : +r[k]))) },
  transactions: { table: 'transactions', key: ['id'], dated: 'date', cols: ['id', 'date', 'category', 'amount', 'name', 'account', 'pending'], order: 'date, id',
    out: r => ({ id: r.id, date: r.date, key: r.category, amount: r.amount, name: r.name || '', account: r.account || '', pending: !!r.pending }),
    in: r => [r.id, r.date, r.key, +r.amount, r.name || '', r.account || '', r.pending === true || r.pending === 1 || r.pending === 'true' ? 1 : 0] },
};

const QUERY = {
  daily: { date: 'date', amount: 'amount', eq: ['category'] },
  actuals: { date: 'month', amount: 'actual', eq: ['category', 'complete'] },
  balances: { date: 'date', amount: 'balance', eq: ['account', 'bucket', 'active'] },
  netWorth: { date: 'date', amount: 'net_worth', eq: [] },
  transactions: { date: 'date', amount: 'amount', eq: ['id', 'category', 'account', 'pending'], search: 'name' },
};

const likePrefix = prefix => prefix.replace(/[\\%_]/g, m => '\\' + m) + '%';
const READ = {
  getDocs: (db, keys, prefix) => ({
    stmt: keys ? db.prepare(`SELECT key, body FROM docs WHERE key IN (${keys.map((k, i) => '?' + (i + 1)).join(', ')})`).bind(...keys)
      : prefix ? db.prepare("SELECT key, body FROM docs WHERE key LIKE ?1 ESCAPE '\\'").bind(likePrefix(prefix))
      : db.prepare('SELECT key, body FROM docs'),
    out: rows => Object.fromEntries(rows.map(x => [x.key, x.body])),
  }),
  series: (db, name, span) => {
    const S = SERIES[name], sql = where => `SELECT ${S.cols.join(', ')} FROM ${S.table}${where} ORDER BY ${S.order}`;
    return { stmt: span && span.from !== null ? db.prepare(sql(` WHERE ${S.dated} >= ?1 AND ${S.dated} < ?2`)).bind(span.from, span.to + '\uffff') : db.prepare(sql('')), out: rows => rows.map(S.out) };
  },
  taxYears: db => ({ stmt: db.prepare("SELECT key FROM docs WHERE key LIKE 'taxes/%/inputs' ORDER BY key"), out: rows => rows.map(x => x.key.split('/')[1]).filter(y => /^\d{4}$/.test(y)) }),
  journal: db => ({ stmt: JR.read(db), out: rows => (rows[0] ? JSON.parse(rows[0].body) : null) }),
};

class D1Store {
  constructor(db) { this.db = db; }
  async read(what, ...args) { const R = READ[what](this.db, ...args); return R.out((await R.stmt.all()).results || []); }
  async snapshot(reads) {
    const R = reads.map(([what, ...args]) => READ[what](this.db, ...args)), got = await this.db.batch(R.map(x => x.stmt));
    return R.map((x, i) => x.out(got[i].results || []));
  }
  async write(stmts, parts, more) {
    const r = await this.db.batch([JR.stamp(this.db, parts, more), ...stmts, JR.version(this.db)]);
    const [now] = r[r.length - 1].results;
    return { results: r.slice(1, -1), at: now ? now.at : null };
  }
  async journal() { return this.read('journal'); }
  async startJournal() { await JR.start(this.db).run(); }
  async hubAt() { const r = await JR.version(this.db).first(); return r ? r.at : null; }
  async migrate() { await this.db.batch(SCHEMA.map(s => this.db.prepare(s))); }
  async getDoc(key) {
    const r = await this.db.prepare('SELECT body, saved_at FROM docs WHERE key = ?1').bind(key).first();
    return r ? { text: r.body, savedAt: r.saved_at || null } : null;
  }
  async putDoc(key, text, o) {
    o = o || {};
    let savedAt = null, done;
    try { savedAt = JSON.parse(text).savedAt || null; } catch (e) {  }
    const now = stamp();
    const keep = this.db.prepare('INSERT OR REPLACE INTO revisions (key, updated_at, body) SELECT key, updated_at, body FROM docs WHERE key = ?1').bind(key);
    if (o.guard) {
      const named = o.ifMatch || null;
      const keepIf = this.db.prepare('INSERT OR REPLACE INTO revisions (key, updated_at, body) SELECT key, updated_at, body FROM docs WHERE key = ?1 AND (saved_at = ?2 OR saved_at IS NULL)').bind(key, named);
      done = await this.write([keepIf, this.db.prepare('INSERT INTO docs (key, body, saved_at, updated_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(key) DO UPDATE SET body = excluded.body, saved_at = excluded.saved_at, updated_at = excluded.updated_at WHERE docs.saved_at = ?5 OR docs.saved_at IS NULL').bind(key, text, savedAt, now, named)], [key], { when: JR.namesVersion('docs', key, named) });
      if (!done.results[1].meta.changes) return { conflict: ((await this.getDoc(key)) || { savedAt: null }).savedAt };
    } else {
      done = await this.write([keep, this.db.prepare('INSERT INTO docs (key, body, saved_at, updated_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(key) DO UPDATE SET body = excluded.body, saved_at = excluded.saved_at, updated_at = excluded.updated_at').bind(key, text, savedAt, now)], [key]);
    }
    await this.db.prepare(`DELETE FROM revisions WHERE key = ?1 AND updated_at NOT IN (SELECT updated_at FROM revisions WHERE key = ?1 ORDER BY updated_at DESC LIMIT ${KEEP_REVISIONS})`).bind(key).run();
    return { ok: true, at: done.at };
  }
  async saveDocsTogether(rows) {
    const keep = bound(this.db, bind => `INSERT OR REPLACE INTO revisions (key, updated_at, body) SELECT key, updated_at, body FROM docs WHERE key IN (${rows.map(r => bind(r.key)).join(', ')}) AND ${stillAsRead('docs', rows, bind)}`);
    const trim = rows.map(r => this.db.prepare(`DELETE FROM revisions WHERE key = ?1 AND updated_at NOT IN (SELECT updated_at FROM revisions WHERE key = ?1 ORDER BY updated_at DESC LIMIT ${KEEP_REVISIONS})`).bind(r.key));
    const { results: [, saved] } = await this.write([keep, saveIfAsRead(this.db, 'docs', rows, stamp()), ...trim], rows.map(r => r.key), { when: bind => stillAsRead('docs', rows, bind) });
    return saved.meta && saved.meta.changes ? { ok: true } : { conflict: true };
  }
  async deleteDoc(key) {
    await this.write([this.db.prepare('INSERT OR REPLACE INTO revisions (key, updated_at, body) SELECT key, updated_at, body FROM docs WHERE key = ?1').bind(key), this.db.prepare('DELETE FROM docs WHERE key = ?1').bind(key)], [key]);
  }
  async series(name) { return SERIES[name] ? this.read('series', name) : []; }
  async seriesQuery(name, q) {
    const S = SERIES[name], Q = QUERY[name];
    if (!S || !Q) return { rows: [], total: 0, sum: 0 };
    q = q || {};
    const where = [], args = [], latest = Q.eq.includes(q.latest) ? q.latest : null;
    const arg = v => { args.push(v); return `?${args.length}`; };
    const cell = v => (typeof v === 'boolean' ? (v ? 1 : 0) : v), listed = v => `SELECT value FROM json_each(${arg(JSON.stringify([...new Set([].concat(v).map(cell))]))})`;
    if (q.from) where.push(`${Q.date} >= ${arg(q.from)}`);
    if (q.to) where.push(`${Q.date} <= ${arg(q.to)}`);
    for (const [c, v] of Object.entries(q.eq || {})) if (Q.eq.includes(c) && v != null && c !== latest) where.push(Array.isArray(v) ? `${c} IN (${listed(v)})` : `${c} = ${arg(cell(v))}`);
    if (q.search && Q.search) where.push(`${Q.search} LIKE ${arg('%' + String(q.search).replace(/[\\%_]/g, m => '\\' + m) + '%')} ESCAPE '\\'`);
    const W = where.length ? ` WHERE ${where.join(' AND ')}` : '';
    const limit = Math.max(1, Math.min(+q.limit || 500, 1000)), offset = Math.max(0, +q.offset || 0);
    const dir = q.order === 'asc' ? 'ASC' : 'DESC', order = ` ORDER BY ${S.order.split(', ').map(c => `${c} ${dir}`).join(', ')}`;
    if (latest) {
      const upTo = q.to ? ` WHERE ${Q.date} <= ${arg(q.to)}` : '', named = (q.eq || {})[latest];
      const walk = `WITH RECURSIVE walk(whose, day) AS (
        SELECT value, (SELECT MAX(${Q.date}) FROM ${S.table}${upTo}) FROM (${named != null ? listed(named) : `SELECT DISTINCT ${latest} AS value FROM ${S.table}${upTo}`})
        UNION ALL SELECT whose, (SELECT MAX(${Q.date}) FROM ${S.table} WHERE ${Q.date} < day) FROM walk
        WHERE day IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ${S.table} WHERE ${Q.date} = day AND ${latest} = whose))`;
      const all = (await this.db.prepare(`${walk} SELECT ${S.cols.join(', ')} FROM walk CROSS JOIN ${S.table} ON ${Q.date} = day AND ${latest} = whose${W}${order}`).bind(...args).all()).results || [];
      return { rows: all.slice(offset, offset + limit).map(S.out), total: all.length, sum: Math.round(all.reduce((a, r) => a + r[Q.amount], 0) * 100) / 100 };
    }
    const tot = await this.db.prepare(`SELECT COUNT(*) AS n, SUM(${Q.amount}) AS s FROM ${S.table}${W}`).bind(...args).first();
    const r = await this.db.prepare(`SELECT ${S.cols.join(', ')} FROM ${S.table}${W}${order} LIMIT ${limit} OFFSET ${offset}`).bind(...args).all();
    return { rows: (r.results || []).map(S.out), total: (tot && tot.n) || 0, sum: Math.round(((tot && tot.s) || 0) * 100) / 100 };
  }
  async getDocs(keys, prefix) { return keys && !keys.length ? {} : this.read('getDocs', keys, prefix); }
  async ensureBlobs() { await this.db.prepare('CREATE TABLE IF NOT EXISTS blobs (key TEXT PRIMARY KEY, body TEXT NOT NULL, updated_at TEXT NOT NULL)').run(); }
  async getBlob(key) { const r = await this.db.prepare('SELECT body FROM blobs WHERE key = ?1').bind(key).first(); return r ? r.body : null; }
  async getBlobs(prefix) { const r = await this.db.prepare('SELECT key, body FROM blobs WHERE key >= ?1 AND key < ?2 ORDER BY key').bind(prefix, prefix + '\uffff').all(); return Object.fromEntries((r.results || []).map(x => [x.key, x.body])); }
  async blobKeys() { const r = await this.db.prepare('SELECT key, length(body) AS size, updated_at FROM blobs ORDER BY key').all(); return r.results || []; }
  async putBlob(key, body) { await this.db.prepare('INSERT INTO blobs (key, body, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at').bind(key, body, new Date().toISOString()).run(); }
  async deleteBlob(key) { await this.db.prepare('DELETE FROM blobs WHERE key = ?1').bind(key).run(); }
  async saveBlobsTogether(rows, remove) {
    const now = new Date().toISOString();
    const stmts = Object.entries(rows).map(([key, body]) => this.db.prepare('INSERT INTO blobs (key, body, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at').bind(key, body, now))
      .concat(remove.map(key => this.db.prepare('DELETE FROM blobs WHERE key = ?1').bind(key)));
    if (stmts.length) await this.db.batch(stmts);
  }
  async writeRows(name, rows, statement) {
    const S = SERIES[name], moves = !S.key.includes(S.dated);
    for (let i = 0; i < rows.length; i += 100) {
      const some = rows.slice(i, i + 100), dated = some.filter(r => r[S.dated] != null);
      await this.write(some.map(statement), dated.map(r => JR.rowsPart(name, r[S.dated])), moves ? { leaving: { series: name, table: S.table, key: S.key[0], dated: S.dated, ids: some.map(r => r[S.key[0]]) } } : {});
    }
    return rows.length;
  }
  async upsertSeries(name, rows) {
    const S = SERIES[name];
    const sql = `INSERT INTO ${S.table} (${S.cols.join(', ')}) VALUES (${S.cols.map((c, i) => '?' + (i + 1)).join(', ')}) ON CONFLICT(${S.key.join(', ')}) DO UPDATE SET ${S.cols.filter(c => !S.key.includes(c)).map(c => `${c} = excluded.${c}`).join(', ')}`;
    return this.writeRows(name, rows, r => this.db.prepare(sql).bind(...S.in(r)));
  }
  async deleteSeries(name, keys) {
    const S = SERIES[name];
    const sql = `DELETE FROM ${S.table} WHERE ${S.key.map((c, i) => `${c} = ?${i + 1}`).join(' AND ')}`;
    return this.writeRows(name, keys, r => this.db.prepare(sql).bind(...S.in(r).slice(0, S.key.length)));
  }
  async clearSeries(name) { await this.write([this.db.prepare(`DELETE FROM ${SERIES[name].table}`)], [JR.rowsPart(name, JR.WHOLE)]); }
  async taxYears() { return this.read('taxYears'); }
  async decisionExists(id) {
    const r = await this.db.prepare('SELECT COUNT(*) AS n FROM docs WHERE key = ?1 OR key = ?2').bind(`decision/${id}`, `plan/${id}`).first();
    return !!(r && r.n);
  }
  async decisionHas(id, what) { return what === 'file' ? !!(await this.getDoc(`decision/${id}`)) : false; }
  async takenIds() {
    const r = await this.db.prepare("SELECT key FROM docs WHERE key LIKE 'decision/%' OR key LIKE 'plan/%'").all();
    return [...new Set((r.results || []).map(x => x.key.split('/')[1]))];
  }
  async docKeys() { const r = await this.db.prepare('SELECT key FROM docs ORDER BY key').all(); return (r.results || []).map(x => x.key); }
  async revisions(key, limit) {
    const r = await this.db.prepare('SELECT updated_at, body FROM revisions WHERE key = ?1 ORDER BY updated_at DESC LIMIT ?2').bind(key, limit || 20).all();
    return r.results || [];
  }
  async lastPull() { return (await this.db.prepare('SELECT state, result, checked_at FROM last_pull WHERE id = 1').first()) || {}; }
  async setLastPull(p) {
    await this.db.prepare('INSERT INTO last_pull (id, state, result, checked_at) VALUES (1, ?1, ?2, ?3) ON CONFLICT(id) DO UPDATE SET state = excluded.state, result = excluded.result, checked_at = excluded.checked_at').bind(p.state, p.result, p.checked_at).run();
  }
}

module.exports = { D1Store, SCHEMA, SERIES, QUERY };
