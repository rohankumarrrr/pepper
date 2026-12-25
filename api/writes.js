'use strict';
const { spec } = require('./keys.js');
const { stamp } = require('./clock.js');
const JR = require('./journal.js');

const EXPIRE_DAYS = 14, RECENT_DAYS = 7, PER_HOUR = 60;
const now = stamp;
const ago = days => new Date(Date.now() - days * 864e5).toISOString();
const rid = p => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const bad = m => Object.assign(new Error(m), { tool: true });
function sumOf(text) {
  if (text == null) return null;
  let t = text;
  try { const o = JSON.parse(text); if (o && typeof o === 'object' && !Array.isArray(o)) { delete o.savedAt; t = JSON.stringify(o); } } catch (e) {  }
  let h = 0x811c9dc5;
  for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return `${(h >>> 0).toString(36)}:${t.length}`;
}
const row = r => r && Object.assign({}, r, { keys: r.keys ? JSON.parse(r.keys) : undefined, args: r.args ? JSON.parse(r.args) : undefined, detail: r.detail ? JSON.parse(r.detail) : undefined });

class Writes {
  constructor(db) { this.db = db; }

  async stamps(keys) {
    const r = keys ? await this.db.prepare(`SELECT key, updated_at FROM docs WHERE key IN (${keys.map((k, i) => '?' + (i + 1)).join(', ')})`).bind(...keys).all()
      : await this.db.prepare('SELECT key, updated_at FROM docs').all();
    return Object.fromEntries((r.results || []).map(x => [x.key, x.updated_at]));
  }
  async bodies(keys) {
    if (!keys.length) return {};
    const r = await this.db.prepare(`SELECT key, body FROM docs WHERE key IN (${keys.map((k, i) => '?' + (i + 1)).join(', ')})`).bind(...keys).all();
    return Object.fromEntries((r.results || []).map(x => [x.key, x.body]));
  }
  async record(meta, apply) {
    const before = await this.stamps(), changed = (await apply()) || [], after = await this.stamps();
    const moved = [...new Set(changed)].filter(k => (before[k] || null) !== (after[k] || null)), saved = await this.bodies(moved);
    const keys = moved.map(k => ({ key: k, before: before[k] || null, after: after[k] || null, sum: sumOf(saved[k]) }));
    const id = rid('c');
    await this.db.prepare('INSERT INTO mcp_changes (id, at, grant_id, app, tool, title, args, keys, proposal) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)')
      .bind(id, now(), meta.grant || null, meta.app || null, meta.tool, meta.title, JSON.stringify(meta.args || {}), JSON.stringify(keys), meta.proposal || null).run();
    return { id, keys: keys.map(k => k.key) };
  }
  async change(id) { return row(await this.db.prepare('SELECT * FROM mcp_changes WHERE id = ?1').bind(id).first()); }

  async undo(id, opts) {
    opts = opts || {};
    const c = await this.change(id);
    if (!c) throw bad(`No change ${id}.`);
    if (c.undone_at) throw bad(`${c.title}: already undone.`);
    if (opts.directOnly && c.proposal) throw bad('The owner applied that change from a proposal; only they can undo it, on Pepper\'s Activity page.');
    if (!c.keys.length) throw bad(`${c.title}: it didn't change anything to put back.`);
    const cur = await this.bodies(c.keys.map(k => k.key));
    const moved = c.keys.filter(k => sumOf(cur[k.key]) !== k.sum).map(k => k.key);
    if (moved.length) throw bad(`Saved again since this change: ${moved.join(', ')}.`);
    const bodies = {};
    for (const k of c.keys) {
      if (k.before === null) continue;
      const r = await this.db.prepare('SELECT body FROM revisions WHERE key = ?1 AND updated_at = ?2').bind(k.key, k.before).first();
      if (!r) throw bad(`Pepper no longer has the version of ${k.key} this change replaced.`);
      bodies[k.key] = r.body;
    }
    const at = now(), stmts = [JR.stamp(this.db, c.keys.map(k => k.key))];
    for (const k of c.keys) {
      stmts.push(this.db.prepare('INSERT OR REPLACE INTO revisions (key, updated_at, body) SELECT key, updated_at, body FROM docs WHERE key = ?1').bind(k.key));
      if (k.before === null) { stmts.push(this.db.prepare('DELETE FROM docs WHERE key = ?1').bind(k.key)); continue; }
      let text = bodies[k.key], savedAt = null;
      const s = spec(k.key);
      try { const o = JSON.parse(text); if (s && s.guard && o && typeof o === 'object') { o.savedAt = at; text = JSON.stringify(o, null, 2) + '\n'; } savedAt = o && o.savedAt || null; } catch (e) {  }
      stmts.push(this.db.prepare('INSERT INTO docs (key, body, saved_at, updated_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(key) DO UPDATE SET body = excluded.body, saved_at = excluded.saved_at, updated_at = excluded.updated_at').bind(k.key, text, savedAt, at));
    }
    stmts.push(this.db.prepare('UPDATE mcp_changes SET undone_at = ?2, undone_by = ?3 WHERE id = ?1').bind(id, at, opts.by || null));
    await this.db.batch(stmts);
    return { title: c.title, keys: c.keys.map(k => k.key) };
  }

  async propose(p) {
    const id = rid('p');
    await this.db.prepare("INSERT INTO proposals (id, at, grant_id, app, tool, title, detail, args, status) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'pending')")
      .bind(id, now(), p.grant || null, p.app || null, p.tool, p.title, JSON.stringify(p.detail || []), JSON.stringify(p.args || {})).run();
    return id;
  }
  async proposal(id) { return row(await this.db.prepare('SELECT * FROM proposals WHERE id = ?1').bind(id).first()); }
  async claim(id) {
    const r = await this.db.prepare("UPDATE proposals SET status = 'applying' WHERE id = ?1 AND status = 'pending'").bind(id).run();
    return !!(r.meta && r.meta.changes);
  }
  async decide(id, status, fields) {
    fields = fields || {};
    const r = await this.db.prepare("UPDATE proposals SET status = ?2, decided_at = ?3, result = ?4, change_id = ?5 WHERE id = ?1 AND status IN ('pending', 'applying')")
      .bind(id, status, now(), fields.result || null, fields.change || null).run();
    return !!(r.meta && r.meta.changes);
  }

  async overview(days) {
    const since = ago(days || RECENT_DAYS);
    await this.db.prepare("UPDATE proposals SET status = 'expired', decided_at = ?2 WHERE status = 'pending' AND at < ?1").bind(ago(EXPIRE_DAYS), now()).run();
    const P = await this.db.prepare("SELECT * FROM proposals WHERE status = 'pending' OR decided_at >= ?1 ORDER BY at DESC, rowid DESC LIMIT 50").bind(since).all();
    const C = await this.db.prepare('SELECT * FROM mcp_changes WHERE at >= ?1 ORDER BY at DESC, rowid DESC LIMIT 50').bind(since).all();
    const proposals = (P.results || []).map(row);
    return { pending: proposals.filter(p => p.status === 'pending'), decided: proposals.filter(p => p.status !== 'pending'), changes: (C.results || []).map(row) };
  }

  async allowed(grant) {
    const since = ago(1 / 24);
    const r = await this.db.prepare('SELECT (SELECT COUNT(*) FROM mcp_changes WHERE grant_id = ?1 AND at >= ?2) + (SELECT COUNT(*) FROM proposals WHERE grant_id = ?1 AND at >= ?2) AS n').bind(grant || '', since).first();
    return !r || r.n < PER_HOUR;
  }
}

module.exports = { Writes, PER_HOUR, EXPIRE_DAYS };
