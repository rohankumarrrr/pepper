'use strict';

const savedAtOf = text => { try { return JSON.parse(text).savedAt || null; } catch (e) { return null; } };
const stillAsRead = (table, rows, bind) => rows.map(r => `(SELECT body FROM ${table} WHERE key = ${bind(r.key)}) IS ${bind(r.was)}`).join(' AND ');
function bound(db, write) {
  const args = [], sql = write(v => '?' + args.push(v));
  return db.prepare(sql).bind(...args);
}
const saveIfAsRead = (db, table, rows, now) => bound(db, bind => {
  const values = rows.map(r => `SELECT ${bind(r.key)} AS key, ${bind(r.text)} AS body, ${bind(savedAtOf(r.text))} AS saved_at, ${bind(now)} AS updated_at`).join(' UNION ALL ');
  return `INSERT INTO ${table} (key, body, saved_at, updated_at) SELECT * FROM (${values}) WHERE ${stillAsRead(table, rows, bind)} ON CONFLICT(key) DO UPDATE SET body = excluded.body, saved_at = excluded.saved_at, updated_at = excluded.updated_at`;
});

module.exports = { bound, stillAsRead, saveIfAsRead };
