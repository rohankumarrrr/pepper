'use strict';
process.removeAllListeners('warning');   // External: Node 22 prints an ExperimentalWarning when node:sqlite loads.
const { DatabaseSync } = require('node:sqlite');

// External: D1 takes numbered placeholders (?1, reusable); node:sqlite fails on a repeated ?N given positional arguments.
function plain(sql, args) {
  const order = [];
  const text = sql.replace(/\?(\d+)/g, (m, n) => { order.push(+n - 1); return '?'; });
  return order.length ? [text, order.map(i => args[i])] : [sql, args];
}
const D1_MAX_BOUND = 100;
function d1(file) {
  const db = new DatabaseSync(file || ':memory:');
  const statement = (sql0, args0) => { const [sql, args] = plain(sql0, args0 || []); return {
    bind: (...a) => { if (a.length > D1_MAX_BOUND) throw new Error(`D1_ERROR: variable number must be between ?1 and ?${D1_MAX_BOUND}: a statement bound ${a.length} values. Split the query, or read by prefix.`); return statement(sql0, a); },
    first: async col => { const r = db.prepare(sql).get(...(args || [])); return r ? (col ? r[col] : Object.assign({}, r)) : null; },
    all: async () => ({ results: db.prepare(sql).all(...(args || [])).map(r => Object.assign({}, r)), success: true }),
    run: async () => { const r = db.prepare(sql).run(...(args || [])); return { success: true, meta: { changes: Number(r.changes) } }; },
    _run: () => { const s = db.prepare(sql); return /^\s*select/i.test(sql) ? { results: s.all(...(args || [])), meta: { changes: 0 } } : { meta: { changes: Number(s.run(...(args || [])).changes) } }; },
  }; };
  return {
    prepare: sql => statement(sql, []),
    batch: async stmts => {
      db.exec('BEGIN');
      try { const out = stmts.map(s => s._run()); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    exec: async sql => { db.exec(sql); return { count: 1 }; },
    close: () => db.close(),
  };
}

module.exports = { d1 };
