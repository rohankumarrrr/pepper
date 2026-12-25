'use strict';
const { spec, SERIES } = require('./keys.js');
const { stampOtherThan } = require('./clock.js');
const Ex = require('../core/expenses.js');
const SIM = require('../core/simulation.js');
const CF = require('../core/cashflow.js');
const INV = require('../core/investments.js');
const SH = require('./shapes.js');
const Starter = require('./starter.js');
const JR = require('./journal.js');

const out = (status, json, changed) => ({ status, json, changed: changed || [] });
const text = (status, t) => ({ status, text: t, changed: [] });
const listed = ps => `${ps.slice(0, 5).join('; ')}${ps.length > 5 ? `; and ${ps.length - 5} more` : ''}.`;
const SAVE_SHAPES = { 'plans/events': SH.EVENTS_PLAN_SHAPE };
async function newProblems(store, s, plan) {
  const shape = s.expense ? SH.EXPENSE_SHAPE : SAVE_SHAPES[s.key];
  if (!shape) return [];
  const cur = await store.getDoc(s.key);
  let before;
  try { before = cur ? JSON.parse(cur.text).plan : undefined; } catch (e) { before = undefined; }
  return SH.problemsAdded(shape, before, plan);
}

async function data(store, req) {
  const s = spec(req.key);
  if (!s || (s.decision && !(await store.decisionExists(s.decision)))) return text(404, 'Unknown data');
  if (req.method === 'GET') {
    if (s.kind === 'years') return out(200, await store.taxYears());
    if (s.kind === 'list') return out(200, await expenseList(store));
    if (s.kind === 'series') return out(200, await store.series(s.series));
    const d = await store.getDoc(s.key);
    if (s.kind === 'text') return { status: 200, text: d ? d.text : '', type: 'text/markdown; charset=utf-8', changed: [] };
    return d ? { status: 200, raw: d.text, changed: [] } : out(200, {});
  }
  if (req.method === 'DELETE' && s.expense) return removeExpense(store, s, req.ifMatch);
  if (req.method !== 'PUT' || !s.write) return text(405, 'Method not allowed');
  if (s.kind === 'text') { await store.putDoc(s.key, String(req.body || ''), {}); return out(200, { ok: true }, [s.key]); }
  let incoming;
  try { incoming = JSON.parse(req.body); } catch (e) { return text(400, 'Bad JSON'); }
  if (!incoming || typeof incoming !== 'object') return text(400, 'Expected an object');
  if (s.guard) {
    if (!s.flat && (typeof incoming.plan !== 'object' || incoming.plan === null)) return text(400, 'Missing plan');
    const savedAt = typeof incoming.savedAt === 'string' ? incoming.savedAt : new Date().toISOString();
    incoming = s.flat ? Object.assign(incoming, { savedAt }) : { savedAt, plan: incoming.plan };
    const bad = await newProblems(store, s, incoming.plan);
    if (bad.length) return text(400, `${s.key} wasn't saved: ${listed(bad)}`);
  }
  const r = await store.putDoc(s.key, JSON.stringify(incoming, null, 2) + '\n', { guard: s.guard, ifMatch: req.ifMatch || null });
  if (r.conflict !== undefined) return out(409, { error: 'conflict', savedAt: r.conflict });
  if (s.expense) {
    const at = await syncExpenseEvent(store, s.expense, incoming.plan);
    return out(200, { ok: true, savedAt: incoming.savedAt || null, at: at && at !== true ? at : r.at }, [s.key, 'expenses'].concat(at ? ['plans/events'] : []));
  }
  return out(200, { ok: true, savedAt: incoming.savedAt || null, at: r.at }, s.year ? [s.key, 'taxes/years'] : [s.key]);
}

const HUB_DOCS = ['decisions', 'profile/me', 'profile/accounts', 'budgets/category-map', 'budgets/periods', 'imports/banks', 'budgets/bills', 'plans/events', 'profile/assumptions',
  'budgets/deposits', 'budgets/history', 'imports/holdings', 'profile/lots', 'profile/fidelity', 'imports/connections', 'profile/rewards', 'imports/rewards', 'imports/logos', 'profile/alerts', 'imports/review', 'budgets/txn-overrides'];
const TAX_INPUTS = /^taxes\/\d{4}\/inputs$/;
const HUB_READS = [['getDocs', HUB_DOCS], ['getDocs', null, 'decision/'], ['getDocs', null, 'plan/'], ['getDocs', null, 'taxes/'], ['taxYears'], ['getDocs', null, 'expenses/'], ...Object.values(SERIES).map(n => ['series', n])];
const DOCS_A_READ = 90, CATCH_UP_TRIES = 3;
function hubKeys(decisions, taxYears) {
  let ids = [];
  try { ids = JSON.parse(decisions || '[]').map(d => d.id); } catch (e) {  }
  return HUB_DOCS.concat(ids.flatMap(id => [`decision/${id}`, `plan/${id}`]), taxYears.map(y => `taxes/${y}/inputs`));
}
const rawDocs = (keys, docs) => `{${keys.map(k => `${JSON.stringify(k)}:${docs[k] || '{}'}`).join(',')}}`;
const rawParts = parts => `{${Object.entries(parts).filter(([, text]) => text !== undefined).map(([k, text]) => `${JSON.stringify(k)}:${text}`).join(',')}}`;
async function readTogether(store, reads) {
  if (store.snapshot) return store.snapshot([['journal'], ...reads]);
  const J = store.journal ? await store.journal() : null;
  return [J, ...await Promise.all(reads.map(([what, ...args]) => store[what](...args)))];
}

async function hub(store, o) {
  o = o || {};
  const build = o.build || null, held = JR.parseVersion(o.since), demo = JSON.stringify(!!store.demo), part = held && (o.held || null) === build ? await hubSince(store, held, o, demo) : null;
  if (part) return { status: 200, raw: part, changed: [] };
  let got = await readTogether(store, HUB_READS);
  if (!got[0] && store.startJournal) { await store.startJournal(); got = await readTogether(store, HUB_READS); }
  const [J, main, decisions, plans, taxes, taxYears, expenses, ...rows] = got, docs = Object.assign({}, main, decisions, plans, taxes);
  if (!docs.decisions && (await Starter.start(store)).length) return hub(store, { build });
  return { status: 200, changed: [], raw: rawParts({ at: JSON.stringify(JR.versionOf(J)), build: JSON.stringify(build), demo, docs: rawDocs(hubKeys(docs.decisions, taxYears), docs),
    series: JSON.stringify(Object.fromEntries(Object.keys(SERIES).map((k, i) => [k, rows[i]]))), taxYears: JSON.stringify(taxYears), expenses: JSON.stringify(expensesOf(expenses)) }) };
}

async function hubSince(store, held, o, demo) {
  const base = { since: JSON.stringify(o.since), build: JSON.stringify(o.build || null), demo };
  for (let i = 0; i < CATCH_UP_TRIES; i++) {
    const J = await store.journal(), at = JR.versionOf(J);
    if (!J || J.id !== held.id || held.n > J.n) return null;
    if (J.n === held.n) return rawParts(Object.assign(base, { at: JSON.stringify(at) }));
    if (!J.at) return null;
    const moved = JR.since(J, held.n), docs = moved.docs.filter(k => HUB_DOCS.includes(k) || /^(decision|plan)\//.test(k) || TAX_INPUTS.test(k)), names = Object.keys(moved.series);
    const keysMoved = docs.some(k => k === 'decisions' || TAX_INPUTS.test(k)), plans = moved.docs.filter(k => k.startsWith('expenses/')).map(k => k.slice('expenses/'.length));
    const reads = [], ask = (...read) => reads.push(read);
    for (let k = 0; k < docs.length; k += DOCS_A_READ) ask('getDocs', docs.slice(k, k + DOCS_A_READ));
    const docReads = reads.length;
    for (const n of names) ask('series', n, moved.series[n]);
    if (keysMoved) { ask('getDocs', ['decisions']); ask('taxYears'); }
    if (plans.length) ask('getDocs', null, 'expenses/');
    const [now, ...got] = await readTogether(store, reads);
    if (!now || now.id !== J.id || now.n !== J.n) continue;
    const bodies = Object.assign({}, ...got.splice(0, docReads)), rows = got.splice(0, names.length), [registry, taxYears] = keysMoved ? got.splice(0, 2) : [];
    const list = plans.length ? expensesOf(got[0]) : null;
    return rawParts(Object.assign(base, { at: JSON.stringify(at), docs: rawDocs(docs, bodies),
      keys: keysMoved ? JSON.stringify(hubKeys(registry.decisions, taxYears)) : undefined, taxYears: keysMoved ? JSON.stringify(taxYears) : undefined,
      rows: JSON.stringify(Object.fromEntries(Object.entries(SERIES).filter(([, n]) => names.includes(n)).map(([k, n]) => [k, Object.assign({ rows: rows[names.indexOf(n)] }, moved.series[n])]))),
      expenses: list ? JSON.stringify({ order: list.map(x => x.id), changed: list.filter(x => plans.includes(x.id)) }) : undefined }));
  }
  return null;
}

const expenseList = async store => expensesOf(await store.getDocs(null, 'expenses/'));
function expensesOf(docs) {
  const list = [];
  for (const k of Object.keys(docs).sort()) {
    if (!/^expenses\/[a-z0-9-]+$/.test(k)) continue;
    let x; try { x = JSON.parse(docs[k]).plan; } catch (e) { continue; }
    if (!x) continue;
    const S = Ex.summary(x);
    const next = S.items.filter(it => it.bookBy && it.stage !== 'bought' && it.stage !== 'have').map(it => ({ item: it.id, name: it.name, bookBy: it.bookBy, stage: it.column }));
    const happens = S.items.filter(it => it.happens).map(it => ({ item: it.id, name: it.name, happens: it.happens, amount: it.amount, stage: it.stage }));
    const covers = Ex.coversOf(x), flights = Ex.flightsOf(x);
    const txs = [...new Set(S.items.filter(it => it.stage === 'bought' && it.paid.tx).map(it => it.paid.tx))];
    list.push(Object.assign({ id: k.slice('expenses/'.length), name: x.name, kind: x.kind, icon: x.icon || null, start: x.start || null, end: x.end || null, when: Ex.whenOf(x), archived: !!x.archived,
      expected: S.expected, firm: S.firm, bought: S.bought, remaining: S.remaining, cap: S.cap, over: S.over, match: x.match || [], matchFrom: x.matchFrom || x.start || null, next,
      parts: S.items.map(it => ({ id: it.id, name: it.name, column: it.column, amount: it.amount })) }, typeof x.archived === 'string' ? { archivedOn: x.archived } : {}, happens.length ? { happens } : {}, S.fund ? { fund: S.fund } : {},
      covers.length ? { covers } : {}, flights.length ? { flights } : {}, txs.length ? { txs } : {}));
  }
  return list.sort((a, b) => ((a.when || '9') < (b.when || '9') ? -1 : 1));
}
async function syncExpenseEvent(store, id, x) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const cur = await store.getDoc('plans/events');
    const doc = cur ? JSON.parse(cur.text) : { plan: { events: [] } };
    const events = ((doc.plan = doc.plan || {}).events = doc.plan.events || []);
    const at = events.findIndex(e => e.expense === id || (!e.expense && e.id === (x.event || id)));
    const next = Ex.toEvent(Object.assign({ id }, x), at >= 0 ? events[at] : null);
    if (!next.date) {
      if (at < 0 || events[at].expense !== id) return null;
      events.splice(at, 1);
    } else {
      if (at >= 0 && JSON.stringify(events[at]) === JSON.stringify(next)) return null;
      if (at >= 0) events[at] = next; else events.push(next);
    }
    doc.savedAt = new Date().toISOString();
    const r = await store.putDoc('plans/events', JSON.stringify(doc, null, 2) + '\n', { guard: true, ifMatch: cur ? cur.savedAt : null });
    if (r.conflict === undefined) return r.at || true;
  }
  return null;
}
async function removeExpense(store, s, ifMatch) {
  const cur = await store.getDoc(s.key);
  if (!cur) return text(404, 'Unknown data');
  if (ifMatch && cur.savedAt && cur.savedAt !== ifMatch) return out(409, { error: 'conflict', savedAt: cur.savedAt });
  if (((JSON.parse(cur.text).plan || {}).items || []).some(it => it.paid)) return text(409, 'Part of it is bought: archive it instead, so that money stays in the plan');
  const changed = [s.key, 'expenses'];
  for (let attempt = 0; ; attempt++) {
    const ev = await store.getDoc('plans/events'), doc = ev ? JSON.parse(ev.text) : { plan: { events: [] } };
    const events = (doc.plan && doc.plan.events) || [], left = events.filter(e => e.expense !== s.expense);
    if (left.length === events.length) break;
    doc.plan.events = left;
    doc.savedAt = new Date().toISOString();
    const r = await store.putDoc('plans/events', JSON.stringify(doc, null, 2) + '\n', { guard: true, ifMatch: ev.savedAt });
    if (r.conflict === undefined) { changed.push('plans/events'); break; }
    if (attempt === 2) return out(409, { error: 'conflict', savedAt: r.conflict });
  }
  await store.deleteDoc(s.key);
  return out(200, { ok: true }, changed);
}

async function simulations(store, req) {
  if (!(req.method === 'POST' && !req.id) && !(req.method === 'PUT' && req.id)) return text(405, 'Method not allowed');
  let o;
  try { o = JSON.parse(req.body); } catch (e) { return text(400, 'Bad JSON'); }
  const regDoc = await store.getDoc('decisions'), reg = regDoc ? JSON.parse(regDoc.text) : [];
  const today = req.today || (/^\d{4}-\d{2}-\d{2}$/.test(o.today || '') ? o.today : new Date().toISOString().slice(0, 10)), now = new Date().toISOString();
  const flow = doc => doc && doc.type === 'cashflow';
  const check = doc => (flow(doc) ? CF.check(doc) : SIM.check(doc));
  const entryFor = (doc, prev) => Object.assign({}, prev || { status: 'deciding', opened: today }, flow(doc) ? { type: 'cashflow' } : {}, {
    title: doc.title, kind: doc.kind || (prev && prev.kind) || (flow(doc) ? 'Cash flow' : 'Job offer'), summary: doc.summary != null ? doc.summary : (prev && prev.summary) || '',
    options: Object.entries(flow(doc) ? doc.plan.paths : doc.plan.options).map(([key, O]) => Object.assign({}, ((prev && prev.options) || []).find(x => x.key === key) || {}, { key, name: O.name })),
  });
  const setBase = (entry, base) => {
    if (base === undefined) return;
    if (base) { if (entry.base !== base) delete entry.baseNote; entry.base = base; for (const d of reg) if (d !== entry && d.id !== entry.id) { delete d.base; delete d.baseNote; } }
    else { delete entry.base; delete entry.baseNote; }
  };
  const saveReg = () => store.putDoc('decisions', JSON.stringify(reg, null, 2) + '\n', {});
  if (req.method === 'POST') {
    const doc = o.doc, errs = doc && doc.plan ? check(doc) : ['Missing the simulation.'];
    if (errs.length) return out(400, { error: 'invalid', errors: errs });
    const id = SIM.decisionId(doc.title, today, reg.map(d => d.id).concat(await store.takenIds()));
    doc.savedAt = now;
    await store.putDoc(`decision/${id}`, JSON.stringify(doc, null, 2) + '\n', {});
    await store.putDoc(`plan/${id}`, JSON.stringify({ savedAt: now, plan: {} }, null, 2) + '\n', {});
    const entry = Object.assign({ id }, entryFor(doc));
    setBase(entry, o.base);
    reg.push(entry);
    await saveReg();
    return out(200, { ok: true, id, savedAt: doc.savedAt }, ['decisions', `decision/${id}`, `plan/${id}`]);
  }
  const id = req.id, k = reg.findIndex(d => d.id === id);
  if (!(await store.decisionExists(id)) || k < 0) return text(404, 'Unknown simulation');
  const changed = ['decisions'];
  const current = await store.getDoc(`decision/${id}`);
  if (current && o.doc) {
    const cur = JSON.parse(current.text);
    const over = await store.getDoc(`plan/${id}`), version = (over && JSON.parse(over.text).savedAt) || null;
    for (const [read, now] of [[o.savedAt, cur.savedAt], [o.planSavedAt, version]]) if ((read || null) !== (now || null)) return out(409, { error: 'conflict', savedAt: now || null });
    const errs = check(o.doc);
    if (errs.length) return out(400, { error: 'invalid', errors: errs });
    const { plan, saved } = flow(o.doc) ? { plan: o.doc.plan, saved: {} } : SIM.asTerms(cur.plan || {}, o.doc.plan);
    const savedAt = stampOtherThan(cur.savedAt, version);
    Object.assign(o.doc, { plan, savedAt });
    const r = await store.saveDocsTogether([
      { key: `decision/${id}`, text: JSON.stringify(o.doc, null, 2) + '\n', was: current.text },
      { key: `plan/${id}`, text: JSON.stringify({ savedAt, plan: saved }, null, 2) + '\n', was: over ? over.text : null },
    ]);
    if (r.conflict) return out(409, { error: 'conflict' });
    reg[k] = Object.assign({ id }, entryFor(o.doc, reg[k]));
    changed.push(`decision/${id}`, `plan/${id}`);
  } else if (o.meta) {
    reg[k] = Object.assign({}, reg[k], { title: o.meta.title || reg[k].title, summary: o.meta.summary != null ? o.meta.summary : reg[k].summary });
    if ('decided' in o.meta) {
      if (o.meta.decided && !(reg[k].options || []).some(x => x.key === o.meta.decided)) return text(400, 'Unknown option');
      if (o.meta.decided) Object.assign(reg[k], { status: 'decided', decided: o.meta.decided, decidedOn: today });
      else { reg[k].status = 'deciding'; delete reg[k].decided; delete reg[k].decidedOn; }
    }
  }
  setBase(reg[k], o.base);
  await saveReg();
  return out(200, { ok: true, id, savedAt: o.doc ? o.doc.savedAt : null }, changed);
}

const PULL_DOCS = ['budgets/bills', 'budgets/deposits', 'imports/banks', 'imports/holdings', 'imports/review', 'imports/connections', 'imports/rewards', 'imports/logos'];
const SERIES_KEY = { daily: 'budgets/daily', actuals: 'budgets/actuals', balances: 'profile/balances', netWorth: 'profile/net-worth', transactions: 'budgets/transactions' };
const SERIES_ROW_KEY = { daily: { date: 'day', key: 'string' }, actuals: { month: 'month', cat: 'string' }, balances: { date: 'day', account: 'string' }, netWorth: { date: 'day' }, transactions: { id: 'string' } };
const SERIES_ROW = {
  daily: Object.assign({ amount: 'number' }, SERIES_ROW_KEY.daily),
  actuals: Object.assign({ actual: 'number' }, SERIES_ROW_KEY.actuals),
  balances: Object.assign({ bucket: 'text or null', balance: 'number' }, SERIES_ROW_KEY.balances),
  netWorth: Object.assign({ net_worth: 'number', 'source?': 'string' }, SERIES_ROW_KEY.netWorth),
  transactions: Object.assign({ date: 'day', key: 'string', amount: 'number', 'name?': 'string', 'account?': 'string' }, SERIES_ROW_KEY.transactions),
};
const PUSH_SHAPE = {
  'series?': { '*': { 'replace?': 'boolean', 'upsert?': ['object'], 'delete?': ['object'] } }, 'docs?': { '*': 'object' }, 'openings?': { '*': { accounts: 'object' } },
};
function pushProblems(push) {
  const out = SH.problems(PUSH_SHAPE, push);
  if (out.length) return out;
  for (const k of Object.keys(push)) if (!Object.hasOwn(PUSH_SHAPE, `${k}?`)) out.push(`${k} isn't part of a push`);
  for (const [name, p] of Object.entries(push.series || {})) {
    if (!Object.hasOwn(SERIES_ROW, name)) { out.push(`series.${name} isn't a series Pepper keeps`); continue; }
    SH.problems([SERIES_ROW[name]], p.upsert || [], `series.${name}.upsert`, out);
    SH.problems([SERIES_ROW_KEY[name]], p.delete || [], `series.${name}.delete`, out);
  }
  for (const key of Object.keys(push.docs || {})) if (!PULL_DOCS.includes(key)) out.push(`docs.${key} isn't a document a pull writes`);
  return out;
}

const pushRefusal = push => { const bad = pushProblems(push); return bad.length ? `Pepper didn't take the push: ${listed(bad)}` : null; };

async function importPush(store, push) {
  const refused = pushRefusal(push);
  if (refused) return text(400, refused);
  const changed = [], counts = {};
  for (const [name, p] of Object.entries(push.series || {})) {
    if (p.replace) await store.clearSeries(name);
    const del = p.delete && p.delete.length ? await store.deleteSeries(name, p.delete) : 0;
    const up = p.upsert && p.upsert.length ? await store.upsertSeries(name, p.upsert) : 0;
    counts[name] = { upsert: up, delete: del, replace: !!p.replace };
    if (up || del || p.replace) changed.push(SERIES_KEY[name]);
  }
  const DONE = 'imports/banks', docs = push.docs || {}, put = async key => {
    await store.putDoc(key, key === 'imports/holdings' ? INV.text(docs[key]) : JSON.stringify(docs[key], null, 2) + '\n', {});
    changed.push(key);
  };
  for (const key of Object.keys(docs)) if (key !== DONE) await put(key);
  const openings = push.openings && typeof push.openings === 'object' ? push.openings : null;
  if (openings && Object.keys(openings).length) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const cur = await store.getDoc('budgets/periods');
      if (!cur) break;
      const doc = JSON.parse(cur.text), periods = (doc.plan || {}).periods || [];
      let n = 0;
      for (const p of periods) {
        const o = openings[p.id];
        if (!o) continue;
        if (p.opening && p.opening.accounts && !p.opening.auto) continue;
        if (JSON.stringify(p.opening) === JSON.stringify(o)) continue;
        p.opening = o; n++;
      }
      if (!n) break;
      doc.savedAt = new Date().toISOString();
      const r = await store.putDoc('budgets/periods', JSON.stringify(doc, null, 2) + '\n', { guard: true, ifMatch: cur.savedAt });
      if (r.conflict === undefined) { changed.push('budgets/periods'); counts.openings = n; break; }
    }
  }
  if (DONE in docs) await put(DONE);
  return out(200, { ok: true, counts }, [...new Set(changed)]);
}

function pullDone(row, report, now) {
  const goodAt = report.ok && !report.unread ? now : pullsOf(row).goodAt;
  return { state: report.ok ? 'done' : 'error', checked_at: now, result: JSON.stringify(Object.assign({}, report, { at: now, goodAt })) };
}
function pullsOf(row) {
  const last = (row.result && JSON.parse(row.result)) || {}, triedAt = row.checked_at || null;
  const goodAt = 'goodAt' in last ? last.goodAt : last.ok === false ? null : triedAt;
  const message = last.ok === false ? last.message || 'The pull failed.' : last.unread || null;
  return { goodAt, triedAt, message: message && message.slice(0, 300) };
}

module.exports = { data, hub, HUB_DOCS, simulations, importPush, pushRefusal, PULL_DOCS, spec, expenseList, pullDone, pullsOf };
