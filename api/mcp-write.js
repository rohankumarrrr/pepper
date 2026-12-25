'use strict';
const { OPS, BY_NAME, kindOf, bad } = require('./ops.js');
const { PER_HOUR } = require('./writes.js');

const DRY = { type: 'boolean', description: 'true: say what would change, and change nothing' };
const W = (o, destructive) => Object.assign(o, { write: true, annotations: { title: o.title, readOnlyHint: false, destructiveHint: !!destructive, idempotentHint: false, openWorldHint: false } });
const strip = a => { const o = Object.assign({}, a); delete o.dryRun; delete o.today; return o; };

async function runOp(op, c, a, ctx) {
  if (!ctx.writes) throw bad('Changes need Pepper\'s database.');
  const who = ctx.who || {}, kind = await kindOf(op, c.store, a);
  const prep = await op.prepare(c.store, a, { today: c.today, app: who.app });
  const out = { kind, title: prep.title, detail: prep.detail };
  if (a.dryRun) return Object.assign({ dryRun: true }, out, { note: kind === 'direct' ? 'Nothing changed: call again without dryRun to make the change.' : 'Nothing proposed: call again without dryRun to send it to the owner.' });
  if (!(await ctx.writes.allowed(who.grant))) throw bad(`This app has made ${PER_HOUR} changes and proposals in the last hour; Pepper stops there for now.`);
  if (kind === 'direct') {
    const r = await ctx.writes.record({ grant: who.grant, app: who.app, tool: op.name, title: prep.title, args: strip(a) }, prep.apply);
    if (ctx.tell) ctx.tell(r.keys.concat('agent-writes'));
    if (op.pull && ctx.queuePull) await ctx.queuePull();
    return Object.assign({ done: true, change: r.id }, out, { changed: r.keys, note: 'Done. undo with this change id takes it back.' });
  }
  const id = await ctx.writes.propose({ grant: who.grant, app: who.app, tool: op.name, title: prep.title, detail: prep.detail, args: strip(a) });
  if (ctx.tell) ctx.tell(['agent-writes']);
  return Object.assign({ proposed: true, proposal: id }, out, { note: 'Proposed: it waits for the owner to apply or discard it on Pepper\'s Activity page. The changes tool shows where it stands.' });
}

const WRITE_TOOLS = OPS.map(op => W({
  name: op.name, title: op.title, description: op.description,
  inputSchema: Object.assign({}, op.inputSchema, { properties: Object.assign({}, op.inputSchema.properties, { dryRun: DRY }) }),
  run: (c, a, ctx) => runOp(op, c, a, ctx),
})).concat([
  W({
    name: 'changes', title: 'What agents changed and proposed',
    description: 'The last days\' changes made through Pepper\'s MCP server (with their ids for undo, and whether they were undone), and proposals: those waiting for the owner and those they applied, discarded or that failed or expired.',
    inputSchema: { type: 'object', properties: { days: { type: 'integer', minimum: 1, maximum: 30, description: 'Default 7' } } },
    async run(c, a, ctx) {
      if (!ctx.writes) throw bad('Changes need Pepper\'s database.');
      const O = await ctx.writes.overview(Math.min(30, Math.max(1, +a.days || 7)));
      return {
        waiting: O.pending.map(p => ({ proposal: p.id, at: p.at, app: p.app, title: p.title, detail: p.detail })),
        decided: O.decided.map(p => ({ proposal: p.id, at: p.at, app: p.app, title: p.title, status: p.status, decidedAt: p.decided_at, result: p.result || undefined, change: p.change_id || undefined })),
        changes: O.changes.map(x => ({ change: x.id, at: x.at, app: x.app, title: x.title, documents: x.keys.map(k => k.key), fromProposal: x.proposal || undefined, undone: x.undone_at ? { at: x.undone_at, by: x.undone_by } : undefined })),
      };
    },
  }),
  W({
    name: 'undo', title: 'Undo a change',
    description: 'Takes back a change made through Pepper\'s MCP server (its id from the reply or the changes tool): the documents it changed go back to how they were, and anything it made is removed. Refused when something has saved over those documents since. Changes the owner applied from a proposal are theirs to undo, on Activity.',
    inputSchema: { type: 'object', properties: { change: { type: 'string' } }, required: ['change'] },
    async run(c, a, ctx) {
      if (!ctx.writes) throw bad('Changes need Pepper\'s database.');
      const r = await ctx.writes.undo(String(a.change || ''), { directOnly: true, by: (ctx.who || {}).app });
      if (ctx.tell) ctx.tell(r.keys.concat('agent-writes'));
      return { undone: true, title: r.title, documents: r.keys };
    },
  }, true),
]);

async function applyProposal(store, writes, id, ctx) {
  const p = await writes.proposal(id);
  if (!p) throw bad(`No proposal ${id}.`);
  const op = BY_NAME[p.tool];
  if (!op) throw bad(`Pepper no longer has ${p.tool}.`);
  if (!(await writes.claim(id))) throw bad(`That proposal is already ${p.status}.`);
  let r;
  try {
    const prep = await op.prepare(store, p.args, { today: ctx.today, app: p.app });
    r = await writes.record({ grant: p.grant_id, app: p.app, tool: p.tool, title: prep.title, args: p.args, proposal: id }, prep.apply);
  } catch (e) {
    await writes.decide(id, 'failed', { result: e.tool ? e.message : `Pepper hit an error: ${e.message}` });
    return { failed: true, message: e.message };
  }
  await writes.decide(id, 'applied', { change: r.id });
  return { applied: true, change: r.id, keys: r.keys, pull: !!op.pull };
}

module.exports = { WRITE_TOOLS, applyProposal, runOp };
