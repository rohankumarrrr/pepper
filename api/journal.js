'use strict';
const { BLOB_KEYS } = require('./blobs.js');
const { bound } = require('./stores/together.js');

const KEY = BLOB_KEYS.journal, WHOLE = '*';
const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const monthOf = day => { const m = /^\d{4}-\d{2}/.exec(String(day)); return m ? m[0] : WHOLE; };
const rowsPart = (series, day) => `series/${series}/${day === WHOLE ? WHOLE : monthOf(day)}`;
const versionOf = J => (J ? `${J.id}.${J.n}` : null);
function parseVersion(at) { const m = /^([a-z0-9]+)\.(\d+)$/.exec(at || ''); return m ? { id: m[1], n: +m[2] } : null; }

const VERSION = `SELECT json_extract(body, '$.id') || '.' || json_extract(body, '$.n') AS at FROM blobs WHERE key = '${KEY}'`;
const version = db => db.prepare(VERSION);
const read = db => db.prepare(`SELECT body FROM blobs WHERE key = '${KEY}'`);
const start = db => db.prepare(`INSERT OR IGNORE INTO blobs (key, body, updated_at) VALUES ('${KEY}', json_object('id', ?1, 'n', 0, 'at', json('{}')), ?2)`).bind(newId(), new Date().toISOString());

const namesVersion = (table, key, version) => bind => `NOT EXISTS (SELECT 1 FROM ${table} WHERE key = ${bind(key)} AND saved_at IS NOT NULL AND saved_at IS NOT ${bind(version)})`;
const stamp = (db, parts, { leaving, when } = {}) => bound(db, bind => {
  const from = leaving ? ` UNION SELECT 'series/${leaving.series}/' || substr(${leaving.dated}, 1, 7) FROM ${leaving.table} WHERE ${leaving.key} IN (SELECT value FROM json_each(${bind(JSON.stringify(leaving.ids))}))` : '';
  return `INSERT INTO blobs (key, body, updated_at) SELECT '${KEY}', json_object('id', ${bind(newId())}, 'n', 1, 'at', json('{}')), ${bind(new Date().toISOString())} WHERE ${when ? when(bind) : 'true'}
    ON CONFLICT(key) DO UPDATE SET updated_at = excluded.updated_at, body = CASE WHEN json_valid(blobs.body) AND json_type(blobs.body, '$.n') = 'integer' THEN json_patch(blobs.body, (
      SELECT json_object('n', json_extract(blobs.body, '$.n') + 1, 'at', json_group_object(part, json_extract(blobs.body, '$.n') + 1)) FROM (SELECT value AS part FROM json_each(${bind(JSON.stringify([...new Set(parts)]))})${from}))) ELSE excluded.body END`;
});

function since(J, n) {
  const docs = [], series = {};
  for (const [part, at] of Object.entries(J.at)) {
    if (at <= n) continue;
    const m = /^series\/([A-Za-z]+)\/(.*)$/.exec(part);
    if (!m) { docs.push(part); continue; }
    const [, name, month] = m, whole = !/^\d{4}-\d{2}$/.test(month), was = series[name];
    series[name] = whole || (was && was.from === null) ? { from: null, to: null } : { from: was && was.from < month ? was.from : month, to: was && was.to > month ? was.to : month };
  }
  return { docs, series };
}

module.exports = { KEY, WHOLE, newId, monthOf, rowsPart, versionOf, parseVersion, version, read, start, namesVersion, stamp, since };
