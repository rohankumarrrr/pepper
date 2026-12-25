'use strict';
const path = require('path');
const { ID } = require('../keys.js');
const { QUERY_FIELDS, queryRows } = require('./query.js');

const FILES = {
  decisions: 'decisions/index.json',
  'budgets/periods': 'budgets/periods.json',
  'plans/events': 'plans/events.json',
  'budgets/bills': 'budgets/local/bills.json',
  'budgets/deposits': 'budgets/local/deposits.json',
  'budgets/category-map': 'budgets/category-map.json',
  'budgets/history': 'budgets/history.json',
  'budgets/bill-list': 'budgets/bill-list.json',
  'budgets/txn-overrides': 'budgets/txn-overrides.json',
  'profile/accounts': 'profile/accounts.json',
  'profile/me': 'profile/me.json',
  'profile/assumptions': 'profile/assumptions.json',
  'profile/alerts': 'profile/alerts.json',
  'imports/banks': 'importers/bank/last-import.json',
  'imports/holdings': 'importers/bank/holdings.json',
  'imports/review': 'importers/plaid/local/review.json',
  'imports/connections': 'importers/plaid/local/connections.json',
  'imports/rewards': 'importers/plaid/local/rewards.json',
  'imports/logos': 'importers/plaid/local/logos.json',
  'profile/rewards': 'profile/local/rewards.json',
  'profile/lots': 'profile/local/lots.json',
  'profile/fidelity': 'profile/local/fidelity.json',
  'decision-template': 'decisions/_template/decision.json',
};
const SERIES_FILES = { daily: 'budgets/local/daily.csv', actuals: 'budgets/actuals.csv', balances: 'profile/balances.csv', netWorth: 'profile/net-worth.csv', transactions: 'budgets/local/transactions.json' };

function parseCSV(txt) {
  const lines = txt.split(/\r?\n/).filter(l => l.trim() && !l.startsWith('#'));
  if (!lines.length) return [];
  const head = lines[0].split(',');
  return lines.slice(1).map(l => {
    const cells = l.split(','), row = {};
    head.forEach((h, k) => { const v = (cells[k] || '').trim(); row[h] = v !== '' && !isNaN(+v) ? +v : v === 'true' ? true : v === 'false' ? false : v; });
    return row;
  });
}

class FileStore {
  constructor(root, fsImpl) { this.root = root; this.fs = fsImpl || require('fs'); }
  abs(rel) { return path.join(this.root, rel); }
  writeAside(rel, text) {
    const file = this.abs(rel), aside = file + '.tmp';
    this.fs.mkdirSync(path.dirname(file), { recursive: true });
    this.fs.writeFileSync(aside, text);
    return () => this.fs.renameSync(aside, file);
  }
  writeAtomic(rel, text) { this.writeAside(rel, text)(); }
  async decisionExists(id) {
    if (!ID.test(id)) return false;
    const dir = this.abs(`decisions/${id}`);
    return this.fs.existsSync(path.join(dir, 'data')) || this.fs.existsSync(path.join(dir, 'decision.json'));
  }
  async decisionHas(id, what) { return (await this.decisionExists(id)) && this.fs.existsSync(this.abs(`decisions/${id}/${what === 'dashboard' ? 'dashboard.html' : 'decision.json'}`)); }
  async takenIds() { const dir = this.abs('decisions'); return this.fs.existsSync(dir) ? this.fs.readdirSync(dir) : []; }
  fileOf(key) {
    let m;
    if (FILES[key]) return FILES[key];
    if ((m = key.match(/^plan\/([a-z0-9-]+)$/))) return `decisions/${m[1]}/data/saved-plan.json`;
    if ((m = key.match(/^notes\/([a-z0-9-]+)$/))) return `decisions/${m[1]}/notes.md`;
    if ((m = key.match(/^decision\/([a-z0-9-]+)$/))) return `decisions/${m[1]}/decision.json`;
    if ((m = key.match(/^expenses\/([a-z0-9-]+)$/))) return `expenses/${m[1]}.json`;
    if ((m = key.match(/^taxes\/(\d{4})\/(inputs|estimate)$/))) return `taxes/${m[1]}/${m[2]}.json`;
    return null;
  }
  async getDoc(key) { return this.docAt(this.fileOf(key)); }
  docAt(rel) {
    if (!rel || !this.fs.existsSync(this.abs(rel))) return null;
    const text = this.fs.readFileSync(this.abs(rel), 'utf8');
    let savedAt = null;
    try { savedAt = JSON.parse(text).savedAt || null; } catch (e) {  }
    return { text, savedAt };
  }
  async putDoc(key, text, o) {
    const rel = this.fileOf(key);
    if (!rel) throw new Error(`No file for ${key}`);
    const cur = o && o.guard ? this.docAt(rel) : null;
    if (cur && cur.savedAt && cur.savedAt !== o.ifMatch) return { conflict: cur.savedAt };
    this.writeAtomic(rel, text);
    return { ok: true };
  }
  async saveDocsTogether(rows) {
    const files = rows.map(r => Object.assign({ rel: this.fileOf(r.key) }, r)), textOf = rel => (this.fs.existsSync(this.abs(rel)) ? this.fs.readFileSync(this.abs(rel), 'utf8') : null);
    for (const f of files) if (!f.rel) throw new Error(`No file for ${f.key}`);
    if (files.some(f => textOf(f.rel) !== f.was)) return { conflict: true };
    try { for (const put of files.map(f => this.writeAside(f.rel, f.text))) put(); } catch (e) {
      for (const f of files) {
        this.fs.rmSync(`${this.abs(f.rel)}.tmp`, { force: true });
        if (textOf(f.rel) !== f.was) { if (f.was === null) this.fs.rmSync(this.abs(f.rel), { force: true }); else this.writeAtomic(f.rel, f.was); }
      }
      throw e;
    }
    return { ok: true };
  }
  async deleteDoc(key) { const rel = this.fileOf(key); if (rel) this.fs.rmSync(this.abs(rel), { force: true }); }
  async series(name) {
    const rel = SERIES_FILES[name];
    if (!rel || !this.fs.existsSync(this.abs(rel))) return [];
    const text = this.fs.readFileSync(this.abs(rel), 'utf8');
    return rel.endsWith('.json') ? JSON.parse(text).rows || [] : parseCSV(text);
  }
  async seriesQuery(name, q) { return queryRows(name, QUERY_FIELDS[name] ? await this.series(name) : [], q); }
  async getDocs(keys, prefix) {
    const out = {};
    for (const k of keys || (await this.docKeys()).filter(x => !prefix || x.startsWith(prefix))) { const d = await this.getDoc(k); if (d) out[k] = d.text; }
    return out;
  }
  async taxYears() {
    const dir = this.abs('taxes');
    return this.fs.existsSync(dir) ? this.fs.readdirSync(dir).filter(n => /^\d{4}$/.test(n) && this.fs.existsSync(path.join(dir, n, 'inputs.json'))).sort() : [];
  }
  async docKeys() {
    const keys = Object.keys(FILES).filter(k => this.fs.existsSync(this.abs(FILES[k])));
    for (const id of await this.takenIds()) {
      if (!ID.test(id)) continue;
      for (const [k, f] of [[`plan/${id}`, 'data/saved-plan.json'], [`notes/${id}`, 'notes.md'], [`decision/${id}`, 'decision.json']]) if (this.fs.existsSync(this.abs(`decisions/${id}/${f}`))) keys.push(k);
    }
    for (const y of await this.taxYears()) for (const f of ['inputs', 'estimate']) if (this.fs.existsSync(this.abs(`taxes/${y}/${f}.json`))) keys.push(`taxes/${y}/${f}`);
    const ex = this.abs('expenses');
    if (this.fs.existsSync(ex)) for (const f of this.fs.readdirSync(ex).sort()) { const id = f.replace(/\.json$/, ''); if (f.endsWith('.json') && ID.test(id)) keys.push(`expenses/${id}`); }
    return keys;
  }
}

module.exports = { FileStore, parseCSV, FILES, SERIES_FILES };
