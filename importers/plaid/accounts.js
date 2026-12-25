'use strict';
const A = require('./adapt.js');

const SET_ASIDE = /hsa|529|education|ugma|utma|pension|annuity|retirement|keogh|thrift savings/i;
function bucketOf(a) {
  const sub = String(a.subtype || '').toLowerCase();
  if (a.type === 'credit') return 'card';
  if (a.type === 'loan') return 'loan';
  if (a.type === 'depository') return SET_ASIDE.test(sub) ? 'ira' : 'cash';
  if (a.type !== 'investment' && a.type !== 'brokerage') return null;
  if (/401k|401a|403b|457b/i.test(sub)) return 'k401';
  if (sub === 'roth') return 'roth';
  if (/\bira\b/.test(sub) || SET_ASIDE.test(sub)) return 'ira';
  return 'brokerage';
}

const GENERIC = /^(credit card|card|checking|savings|account|loan|brokerage)$/i;
const words = s => String(s || '').replace(/[®™]/g, '').replace(/\s+/g, ' ').trim();
const calm = s => (s === s.toUpperCase() ? s.toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase()).replace(/\bIra\b/g, 'IRA') : s);
function nameOf(a, institution) {
  const own = words(a.name), official = words(a.official_name), name = calm(GENERIC.test(own) && official ? official : own || official || 'Account');
  const first = words(institution).split(' ')[0].toLowerCase();
  return !first || name.toLowerCase().includes(first) ? name : `${words(institution)} ${name}`;
}
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'account';

function specOf(a, institution, bankAccounts, matchAccounts) {
  const spec = { institution, type: a.account_type, ...(a.subtype ? { subtype: a.subtype } : {}), ...(a.mask ? { mask: a.mask } : {}) };
  if (a.source === 'simplefin') return Object.assign(spec, { id: a.account_id });
  const alone = s => { const M = matchAccounts(bankAccounts, [{ id: 'x', bank: s }]); return !!M.byAccount[a.account_id]; };
  if (alone(spec)) return spec;
  if (a.name) spec.name = a.name;
  return alone(spec) ? spec : Object.assign(spec, { id: a.account_id });
}

function statementOf(facts) {
  if (!facts || !facts.statementDate) return null;
  const closes = +facts.statementDate.slice(8, 10), after = facts.due ? A.dnum(facts.due) - A.dnum(facts.statementDate) : null;
  return { closes, due: { daysAfter: after > 0 && after < 60 ? after : 25 }, from: 'bank' };
}

function keepAccounts({ st, ledger, matchAccounts, today }) {
  const pairs = A.livePairs(st), bank = A.accountsOf(st, pairs), accounts = (ledger || []).map(L => Object.assign({}, L)), added = [], skipped = [];
  let changed = false;
  const M = matchAccounts(bank, accounts), byAccount = Object.assign({}, M.byAccount), ids = new Set(accounts.map(L => L.id));
  for (const a of bank) {
    if (byAccount[a.account_id] || a.removed) continue;
    const bucket = bucketOf({ type: a.account_type, subtype: a.subtype });
    if (!bucket) { skipped.push(`${a.name} (${a.institution_name})`); continue; }
    const name = nameOf(a, a.institution_name), base = slug(name);
    let id = base;
    for (let n = 2; ids.has(id); n++) id = a.mask && n === 2 ? `${base}-${slug(a.mask)}` : `${base}-${n}`;
    ids.add(id);
    const L = { id, name, bucket, active: true, bank: specOf(a, a.institution_name, bank, matchAccounts), addedOn: today };
    accounts.push(L); added.push(L); byAccount[a.account_id] = L; changed = true;
  }
  for (const [id, L] of Object.entries(byAccount)) {
    if (L.bucket !== 'card' || (L.statement && L.statement.from !== 'bank')) continue;
    const S = statementOf((st.liabilities || {})[id]);
    if (S && JSON.stringify(S) !== JSON.stringify(L.statement || null)) { L.statement = S; changed = true; }
  }
  for (const a of bank) {
    const L = byAccount[a.account_id];
    if (L && a.source === 'simplefin' && L.addedOn && L.bank && !L.bank.id) { L.bank = Object.assign({}, L.bank, { id: a.account_id }); changed = true; }
    if (!L || a.removed || L.active !== false || !L.closedBy || L.closedBy !== 'disconnect') continue;
    L.active = true; delete L.closedBy; changed = true;
  }
  return { accounts, added, skipped, changed };
}

module.exports = { bucketOf, nameOf, statementOf, keepAccounts };
