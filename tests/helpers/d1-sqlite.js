'use strict';
process.removeAllListeners('warning');   // External: Node 22 prints an ExperimentalWarning when node:sqlite loads.
const { DatabaseSync } = require('node:sqlite');
const { SERIES } = require('../../api/stores/d1.js');
const JR = require('../../api/journal.js');

// External: D1 takes numbered placeholders (?1, reusable); node:sqlite fails on a repeated ?N given positional arguments.
function plain(sql, args) {
  const order = [];
  const text = sql.replace(/\?(\d+)/g, (m, n) => { order.push(+n - 1); return '?'; });
  return order.length ? [text, order.map(i => args[i])] : [sql, args];
}
const D1_MAX_BOUND = 100;
const HUB_TABLES = [['docs', at => `${at}.key`], ...Object.entries(SERIES).map(([name, S]) => [S.table, at => `'series/${name}/' || substr(${at}.${S.dated}, 1, 7)`])];
function watchHub(db) {
  const has = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(r => r.name));
  db.exec('CREATE TEMP TABLE IF NOT EXISTS hub_touched (part TEXT)');
  for (const [table, part] of HUB_TABLES) if (has.has(table)) for (const [event, rows] of [['INSERT', ['NEW']], ['UPDATE', ['OLD', 'NEW']], ['DELETE', ['OLD']]])
    db.exec(`CREATE TEMP TRIGGER IF NOT EXISTS hub_${table}_${event} AFTER ${event} ON main.${table} BEGIN ${rows.map(at => `INSERT INTO hub_touched VALUES (${part(at)});`).join(' ')} END`);
}
function journalOf(db) { try { return JSON.parse(db.prepare(`SELECT body FROM blobs WHERE key = '${JR.KEY}'`).get().body); } catch (e) { return null; } }
function unheard(db, was) {
  const parts = db.prepare('SELECT DISTINCT part FROM temp.hub_touched').all().map(r => r.part), J = journalOf(db);
  if (!parts.length) return J && J.id;
  db.exec('DELETE FROM temp.hub_touched');
  const stamped = p => J && (J.id !== was || J.at[p] === J.n || J.at[p.replace(/^(series\/\w+\/).*/, '$1*')] === J.n), missed = parts.filter(p => !stamped(p));
  if (missed.length) throw new Error(`${missed.slice(0, 3).join(', ')} changed and the hub's journal wasn't told, so a page that is open would never show it. Write docs and series rows through D1Store.write(stmts, parts) in api/stores/d1.js, or put JR.stamp(db, parts) first in the batch.`);
  return J.id;
}
function d1(file) {
  const db = new DatabaseSync(file || ':memory:');
  watchHub(db);
  let journal = (journalOf(db) || {}).id || null;
  const told = (sql, out) => { if (/CREATE TABLE/i.test(sql)) watchHub(db); journal = unheard(db, journal); return out; };
  const statement = (sql0, args0) => { const [sql, args] = plain(sql0, args0 || []); return {
    bind: (...a) => { if (a.length > D1_MAX_BOUND) throw new Error(`D1_ERROR: variable number must be between ?1 and ?${D1_MAX_BOUND}: a statement bound ${a.length} values. Split the query, or read by prefix.`); return statement(sql0, a); },
    first: async col => { const r = db.prepare(sql).get(...(args || [])); return r ? (col ? r[col] : Object.assign({}, r)) : null; },
    all: async () => ({ results: db.prepare(sql).all(...(args || [])).map(r => Object.assign({}, r)), success: true }),
    run: async () => { const r = db.prepare(sql).run(...(args || [])); return told(sql, { success: true, meta: { changes: Number(r.changes) } }); },
    sql,
    _run: () => { const s = db.prepare(sql); return /^\s*select/i.test(sql) ? { results: s.all(...(args || [])), meta: { changes: 0 } } : { meta: { changes: Number(s.run(...(args || [])).changes) } }; },
  }; };
  return {
    prepare: sql => statement(sql, []),
    batch: async stmts => {
      db.exec('BEGIN');
      try { const out = stmts.map(s => s._run()); told(stmts.map(s => s.sql).join(';'), out); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    exec: async sql => { db.exec(sql); return told(sql, { count: 1 }); },
    close: () => db.close(),
  };
}

module.exports = { d1 };
