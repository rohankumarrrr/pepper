import { DurableObject } from 'cloudflare:workers';
import D1 from '../../api/stores/d1.js';
import API from '../../api/handlers.js';
import BR from '../../api/brain.js';
import MCP from '../../api/mcp.js';
import WritesLib from '../../api/writes.js';
import CN from '../../api/connections.js';
import PullsLib from '../../api/pulls.js';
import SYNC from '../../importers/plaid/sync-core.js';
import SF from '../../api/simplefin.js';

const EVERY_MS = 30 * 60 * 1000, RETRY_MS = 5 * 60 * 1000, ARRIVING_MS = 2 * 60 * 1000, READY_FOR_MS = 60 * 1000;

export class Brain extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.pulls = new PullsLib.Pulls((source, force) => this.run(source, force)); this.readyAt = 0; this.readiness = null; }
  store() { return new D1.D1Store(this.env.DB); }
  plaid() {
    const e = this.env;
    return e.PLAID_CLIENT_ID && e.PLAID_SECRET ? { clientId: e.PLAID_CLIENT_ID, secret: e.PLAID_SECRET, base: `https://${e.PLAID_ENV === 'sandbox' ? 'sandbox' : 'production'}.plaid.com` } : null;
  }
  tell(msg) { this.ctx.waitUntil(this.env.LIVE.get(this.env.LIVE.idFromName('pepper')).broadcast(msg).catch(() => {})); }
  async status(fresh) {
    if (fresh || !this.readiness || Date.now() - this.readyAt > READY_FOR_MS) {
      const store = this.store();
      await store.ensureBlobs();
      this.readiness = await BR.ready(store, this.plaid()); this.readyAt = Date.now();
    }
    const R = this.readiness;
    if (R.ready && !(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + 60 * 1000);
    return { ready: R.ready, needs: R.needs, missing: R.missing, running: !!this.pulls.running, last: (await this.ctx.storage.get('last')) || null, okAt: (await this.ctx.storage.get('okAt')) || null };
  }
  pull(source, force) { return this.pulls.pull(source || 'pepper', force); }
  relabel() { return this.pulls.relabel(); }
  async relabelNow() {
    try {
      const r = await BR.pull({ store: this.store(), plaid: this.plaid(), logoDev: this.env.LOGO_DEV_KEY || null, timeZone: this.env.TIME_ZONE, source: 'relabel' });
      if (r.changed.length) this.tell({ t: 'data', keys: r.changed });
      return { ok: true, changed: r.changed };
    } catch (e) { return { ok: false, code: e.code || 'failed', message: e.message }; }
  }
  async askBanks() {
    const out = { asked: [], refused: [] };
    try {
      const p = this.plaid(), store = this.store();
      if (!p) return out;
      const call = SYNC.plaidClient(p), tokens = await CN.tokens(store, p), { st } = await BR.loadStored(store);
      await Promise.all((await CN.itemsOf(store)).filter(i => tokens[i.item_id]).map(async i => {
        const r = await CN.askBank(call, tokens[i.item_id], st, i.item_id), bank = i.institution;
        if (r.asked.length) out.asked.push(bank);
        for (const x of r.refused) out.refused.push({ bank, what: x.what, code: x.code });
      }));
    } catch (e) {  }
    return out;
  }
  async run(source, force) {
    if (source === 'relabel') return this.relabelNow();
    const store = this.store(), at = new Date().toISOString();
    this.tell({ t: 'pull', state: 'running', source });
    const banks = source === 'manual' || source === 'mcp' ? await this.askBanks() : null;
    if (banks && banks.asked.length) { await new Promise(r => setTimeout(r, 7000)); await this.ctx.storage.setAlarm(Date.now() + 75 * 1000); }
    try {
      const r = await BR.pull({ store, plaid: this.plaid(), logoDev: this.env.LOGO_DEV_KEY || null, timeZone: this.env.TIME_ZONE, source, force: !!force });
      await this.ctx.storage.put({ last: { ok: true, at, source, unchanged: r.unchanged, through: r.summary.through }, okAt: at });
      if (r.changed.length) this.tell({ t: 'data', keys: r.changed });
      this.tell({ t: 'pull', state: r.unchanged ? 'unchanged' : 'done', source, pulls: r.pulls, through: r.summary.through });
      return { ok: true, unchanged: r.unchanged, pulls: r.pulls, summary: banks ? Object.assign({}, r.summary, { banks }) : r.summary };
    } catch (e) {
      const message = `${e.message}${e.code && !/^(not_set_up|locked|unreadable)$/.test(e.code) ? ` (${e.code})` : ''}`;
      await this.ctx.storage.put('last', { ok: false, at, source, code: e.code || 'failed', message });
      this.readiness = null;
      let pulls;
      if (e.code !== 'not_set_up') {
        try {
          const failed = API.pullDone(await store.lastPull(), { ok: false, source, code: e.code || 'failed', message }, at);
          await store.setLastPull(failed);
          pulls = API.pullsOf(failed);
        } catch (err) {  }
        this.tell({ t: 'pull', state: 'error', source, pulls, message });
      }
      return { ok: false, code: e.code || 'failed', message, pulls };
    }
  }
  async alarm() {
    let next = EVERY_MS;
    try { const st = await this.status(); if (st.ready) { const r = await this.pull('timer'); if (!r.ok) next = RETRY_MS; else if ((r.summary.arriving || []).length) next = ARRIVING_MS; } }
    catch (e) { next = RETRY_MS; }
    await this.ctx.storage.setAlarm(Date.now() + next);
  }
  async link(o) {
    try {
      const p = this.plaid(), store = this.store();
      if (!p) return { ok: false, message: 'Plaid\'s keys aren\'t set up here yet.' };
      const call = SYNC.plaidClient(p);
      await BR.loadStored(store);
      if (o && o.id) {
        const token = (await CN.tokens(store, p))[o.id];
        if (!token) return { ok: false, message: 'Pepper has no such connection.' };
        return Object.assign({ ok: true }, await CN.linkToken(call, { accessToken: token }));
      }
      return Object.assign({ ok: true }, await CN.linkNew({ store, call, plaid: p }, o && o.kind));
    } catch (e) { return { ok: false, code: e.code || 'failed', message: e.message }; }
  }
  async linked(o) {
    try {
      const p = this.plaid(), store = this.store();
      if (!p) return { ok: false, message: 'Plaid\'s keys aren\'t set up here yet.' };
      let item = null;
      if (o && o.publicToken && !o.id) item = await CN.linked({ store, call: SYNC.plaidClient(p), plaid: p, st: (await BR.loadStored(store)).st }, o);
      this.readiness = null;
      const r = await this.pull('connection', true), read = r.ok ? await this.lastRead(item ? item.item_id : o.id) : {};
      await this.ctx.storage.setAlarm(Date.now() + 20 * 1000);
      return { ok: true, institution: item ? item.institution : read.institution || null, unread: read.unread ? read.unread.code : null, pulled: r.ok, message: r.ok ? null : r.message, notes: r.ok ? r.summary.notes : [] };
    } catch (e) { return { ok: false, code: e.code || 'failed', message: e.message }; }
  }
  async lastRead(id) { return (await BR.loadPlaid(this.store())).st.items[id] || {}; }
  async refreshOne(id) {
    try {
      const p = this.plaid(), store = this.store();
      const token = p ? (await CN.tokens(store, p))[id] : null;
      if (!token) return { ok: false, message: 'Pepper has no such connection.' };
      const asked = await CN.askBank(SYNC.plaidClient(p), token, (await BR.loadStored(store)).st, id);
      if (asked.asked.length) await new Promise(r => setTimeout(r, 7000));
      const r = await this.pull('connection');
      if (asked.asked.length) await this.ctx.storage.setAlarm(Date.now() + 75 * 1000);
      const { unread } = r.ok ? await this.lastRead(id) : {};
      return { ok: r.ok, unread: unread ? unread.code : null, asked: asked.asked, refused: asked.refused, added: r.ok ? r.summary.plaid.added : 0, message: r.ok ? null : r.message };
    } catch (e) { return { ok: false, code: e.code || 'failed', message: e.message }; }
  }
  async simplefin(o) {
    try {
      const secret = this.env.PLAID_SECRET, store = this.store(), off = !!(o && o.disconnect);
      if (!secret) return { ok: false, message: 'Set PLAID_SECRET first: Pepper seals SimpleFIN\'s access with it.' };
      await store.ensureBlobs();
      if (this.pulls.running) await this.pulls.running.catch(() => {});
      await BR.loadStored(store);
      if (off) await SF.disconnect(store);
      else await SF.connect(store, secret, o && o.token, { timeZone: this.env.TIME_ZONE });
      const r = await this.pull('connection', true), s = r.ok ? r.summary.simplefin || null : null, inUse = s ? s.inUse : [], problems = s ? s.errors : [];
      const message = off ? 'SimpleFIN is disconnected: Pepper deleted its access.'
        : !r.ok ? `SimpleFIN is connected, but the pull after it failed: ${r.message}`
          : problems.length ? `SimpleFIN is connected, but it said: ${problems.join(' ')}`
            : inUse.length ? `SimpleFIN is connected. Pepper reads ${inUse.join(', ')} through it now.`
              : s && s.refused ? 'SimpleFIN is connected. Pepper reads it at its next turn.' : 'SimpleFIN is connected, but it sent no account Pepper can use yet.';
      return { ok: true, connected: !off, inUse, problems, message };
    } catch (e) { return { ok: false, code: e.code || 'failed', status: e.status || 500, message: e.message }; }
  }
  async unlink(id) {
    try {
      const p = this.plaid(), store = this.store();
      if (!p) return { ok: false, message: 'Plaid\'s keys aren\'t set up here yet.' };
      if (this.pulls.running) await this.pulls.running.catch(() => {});
      const item = await BR.disconnect({ store, plaid: p, timeZone: this.env.TIME_ZONE }, id);
      this.readiness = null;
      if ((await this.status(true)).ready) await this.pull('relabel');
      this.tell({ t: 'data', keys: ['profile/accounts', 'imports/connections'] });
      return { ok: true, institution: item.institution, message: `${item.institution} is disconnected. What it already sent stays in your history.` };
    } catch (e) { return { ok: false, code: e.code || 'failed', status: e.status || 500, message: e.message }; }
  }
  async refreshSimplefin() {
    const r = await this.pull('connection');
    if (!r.ok) return { ok: false, message: r.message };
    const s = r.summary.simplefin;
    return s ? { ok: true, simplefin: true, asked: s.asked, refused: s.refused, next: s.next, errors: s.errors, inUse: s.inUse } : { ok: false, message: 'SimpleFIN isn\'t connected.' };
  }
  async mcp(text, who) {
    const store = this.store(), env = this.env;
    return MCP.handle(store, text, {
      timeZone: env.TIME_ZONE, write: !!who.write, who: who.who, writes: new WritesLib.Writes(env.DB),
      tell: keys => this.tell({ t: 'data', keys }),
      queuePull: () => { this.ctx.waitUntil(this.pull('manual')); },
      pulls: async () => BR.pullsNow(store, (await this.status()).needs),
      refresh: async () => {
        const r = await this.pull('mcp');
        if (!r.ok) throw Object.assign(new Error(r.message), { tool: true });
        const d = await store.getDoc('imports/banks'), l = d ? JSON.parse(d.text) : null;
        return Object.assign({ ok: true, last: l ? { importedAt: l.importedAt, asOf: l.asOf, through: (l.coverage && l.coverage.transactionsThrough) || l.asOf } : null }, r.summary);
      },
    });
  }
  async calendar() {
    const { P } = await BR.picture(this.store(), BR.dayIn(this.env.TIME_ZONE));
    return MCP.calendarOf(P);
  }
}
