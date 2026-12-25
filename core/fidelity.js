(function (root) {
'use strict';

const INV = typeof module !== 'undefined' && module.exports ? require('./investments.js') : root.Investments;
const core = ticker => INV.CORE.test(ticker.replace(/\*+$/, ''));
function cells(line) {
  const out = [];
  let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out.map(s => s.trim());
}
const num = s => { const t = String(s == null ? '' : s).replace(/[$,+%\s]/g, ''); return t === '' || t === '--' || isNaN(+t) ? null : +t; };
const day = s => { const m = String(s || '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/); return m ? `${m[3]}-${m[1]}-${m[2]}` : null; };
const MON = { Jan: '01', Feb: '02', Mar: '03', Apr: '04', May: '05', Jun: '06', Jul: '07', Aug: '08', Sep: '09', Oct: '10', Nov: '11', Dec: '12' };
function downloaded(text) {
  const m = text.match(/Date downloaded\s+(\d{2})\/(\d{2})\/(\d{4})/) || text.match(/Date downloaded\s+([A-Z][a-z]{2})-(\d{2})-(\d{4})/);
  if (!m) return null;
  return MON[m[1]] ? `${m[3]}-${MON[m[1]]}-${m[2]}` : `${m[3]}-${m[1]}-${m[2]}`;
}
function kindOf(action) {
  const a = String(action || '').toUpperCase().trim();
  if (/^YOU BOUGHT/.test(a)) return 'buy';
  if (/^YOU SOLD/.test(a)) return 'sell';
  if (/^REINVESTMENT/.test(a)) return 'reinvest';
  if (/^DIVIDEND RECEIVED|^LONG-TERM CAP GAIN|^SHORT-TERM CAP GAIN/.test(a)) return 'dividend';
  if (/^INTEREST/.test(a)) return 'interest';
  if (/^ROTH CONVERSION/.test(a)) return 'convertIn';
  if (/^CONV\.? TO ROTH/.test(a)) return 'convertOut';
  if (/^ROLLOVER/.test(a)) return 'rolloverIn';
  if (/CONTRIBUTION/.test(a)) return 'contribution';
  if (/^WITHDRAWAL/.test(a)) return 'withdrawal';
  if (/^FORFEITURE/.test(a)) return 'forfeiture';
  if (/^CHANGE IN MARKET VALUE/.test(a)) return 'marketValue';
  if (/TRANSFER|^ELECTRONIC FUNDS/.test(a)) return 'transfer';
  if (/FEE/.test(a)) return 'fee';
  return 'other';
}
const plainTicker = name => String(name || '').toUpperCase().replace(/\b(VANGUARD|FIDELITY|BLACKROCK|FUND|TRUST|INDEX|THE|CIT|CL\s*\w+)\b/g, ' ').replace(/\s+/g, ' ').trim() || 'FUND';

const quarter = d => `${d.slice(0, 4)}Q${Math.ceil(+d.slice(5, 7) / 3)}`;
const quarterStart = d => `${d.slice(0, 4)}-${String((Math.ceil(+d.slice(5, 7) / 3) - 1) * 3 + 1).padStart(2, '0')}-01`;
const quarterEnd = d => { const q = Math.ceil(+d.slice(5, 7) / 3), m = q * 3; return `${d.slice(0, 4)}-${String(m).padStart(2, '0')}-${m === 6 || m === 9 ? 30 : 31}`; };
const nextDay = d => new Date(Date.parse(d + 'T12:00:00Z') + 864e5).toISOString().slice(0, 10);
function union(ranges) {
  const out = [];
  for (const [a, b] of ranges.filter(r => r[0] && r[1]).sort((x, y) => (x[0] < y[0] ? -1 : 1))) {
    const last = out[out.length - 1];
    if (last && a <= nextDay(last[1])) { if (b > last[1]) last[1] = b; } else out.push([a, b]);
  }
  return out;
}

function parse(text) {
  const t = String(text || '').replace(/^﻿/, ''), lines = t.split(/\r?\n/);
  const h = lines.findIndex(l => /^(Run Date,|Account number,|Account Number,Account Name,)/i.test(l.trim()));
  if (h < 0) throw new Error('This isn’t a Fidelity history or positions export: download one from Activity & Orders or Positions.');
  const head = cells(lines[h]).map(c => c.toLowerCase().replace(/\s*\(\$\)\s*$/, '').trim()), at = name => head.indexOf(name);
  const body = [];
  for (let i = h + 1; i < lines.length && lines[i].trim(); i++) body.push(cells(lines[i]));
  const asOf = downloaded(t);
  if (head[0] === 'run date') {
    const c = k => at(k);
    const rows = body.map(r => {
      const date = day(r[c('run date')]);
      if (!date) return null;
      const sym = (r[c('symbol')] || '').replace(/\*+$/, '').toUpperCase(), name = r[c('description')] || '', type = r[c('type')] || '';
      const plan = !type;
      const ticker = sym || (plan && name ? plainTicker(name) : null);
      return { date, settle: day(r[c('settlement date')]) || null, account: r[c('account')] || '', kind: kindOf(r[c('action')]), action: r[c('action')] || '', ticker: ticker || null,
        name: name === 'No Description' ? '' : name, cash: !!(ticker && core(ticker)), plan, qty: num(r[c('quantity')]) || 0, price: num(r[c('price')]), amount: num(r[c('amount')]) || 0 };
    }).filter(Boolean);
    const days = rows.map(r => r.date).sort(), first = days[0] || asOf, last = days[days.length - 1] || asOf;
    const past = asOf && last && quarter(last) < quarter(asOf), tenBack = asOf ? new Date(Date.parse(asOf + 'T12:00:00Z') - 10 * 864e5).toISOString().slice(0, 10) : first;
    const to = past ? quarterEnd(last) : asOf || last, from = past ? quarterStart(first) : first && first < tenBack ? first : tenBack;
    return { kind: 'activity', rows, from, to, asOf, accounts: [...new Set(rows.map(r => r.account))] };
  }
  const c = k => at(k);
  const rows = body.filter(r => r.length > 3 && (r[c('symbol')] || '').trim()).map(r => {
    const sym = (r[c('symbol')] || '').toUpperCase(), cash = /\*\*$/.test(sym) || core(sym) || /MONEY MARKET/i.test(r[c('description')] || '');
    return { account: r[c('account name')] || '', ticker: sym.replace(/\*+$/, ''), name: r[c('description')] || '', cash, qty: cash ? num(r[c('current value')]) : num(r[c('quantity')]),
      price: cash ? 1 : num(r[c('last price')]), value: num(r[c('current value')]), cost: cash ? num(r[c('current value')]) : num(r[c('cost basis total')]), avg: num(r[c('average cost basis')]) };
  }).filter(r => !/^USD$/.test(r.ticker));
  return { kind: 'positions', rows, from: asOf, to: asOf, asOf, accounts: [...new Set(rows.map(r => r.account))] };
}

const BUCKET = [[/401\(?K\)?|403\(?B\)?|PLAN$/i, 'k401'], [/ROTH/i, 'roth'], [/ROLLOVER|TRADITIONAL|\bIRA\b/i, 'ira'], [/INDIVIDUAL|JOINT|BROKERAGE|TOD/i, 'brokerage']];
function accountOf(name, ledger) {
  const own = (ledger || []).find(a => a.fidelity && String(a.fidelity).toLowerCase() === String(name).toLowerCase());
  if (own) return own.id;
  const b = (BUCKET.find(([re]) => re.test(name)) || [])[1];
  if (!b) return null;
  const hits = (ledger || []).filter(a => a.bucket === b && /fidelity/i.test(`${(a.bank || {}).institution || ''} ${a.name || ''}`));
  return hits.length === 1 ? hits[0].id : hits.length ? (hits.find(a => a.active !== false) || hits[0]).id : null;
}

const keyOf = r => [r.date, r.account, r.action, r.ticker, r.qty, r.amount].join('|');
function merge(plan, files, ledger, now) {
  const out = JSON.parse(JSON.stringify(plan || {}));
  const act = out.activity = out.activity || { from: null, through: null, ranges: [], rows: [] };
  const unmatched = new Set(), counts = {};
  for (const r of act.rows) counts[keyOf(r)] = (counts[keyOf(r)] || 0) + 1;
  let added = 0, skipped = 0;
  for (const f of files) {
    const seen = {};
    for (const r0 of f.rows) {
      const id = accountOf(r0.account, ledger);
      if (!id) { unmatched.add(r0.account); continue; }
      const r = Object.assign({}, r0, { account: id, fidelity: r0.account });
      if (f.kind !== 'activity') continue;
      const k = keyOf(r);
      seen[k] = (seen[k] || 0) + 1;
      if (seen[k] <= (counts[k] || 0)) { skipped++; continue; }
      counts[k] = seen[k];
      act.rows.push(r); added++;
    }
    if (f.kind === 'activity') act.ranges = union((act.ranges || []).concat([[f.from, f.to]]));
    if (f.kind === 'positions' && (!out.positions || !out.positions.asOf || (f.asOf || '') >= out.positions.asOf)) {
      out.positions = { asOf: f.asOf, rows: f.rows.map(r => Object.assign({}, r, { account: accountOf(r.account, ledger), fidelity: r.account })).filter(r => r.account) };
    }
  }
  act.rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const latest = (act.ranges || [])[act.ranges.length - 1];
  act.from = latest ? latest[0] : null; act.through = latest ? latest[1] : null;
  out.files = (out.files || []).concat(files.map(f => ({ kind: f.kind, from: f.from, to: f.to, rows: f.rows.length, importedAt: now || null })));
  return { plan: out, added, skipped, unmatched: [...unmatched].filter(n => n && !/crypto/i.test(n)) };
}

const api = { parse, merge, kindOf, cells, union };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
root.Fidelity = api;
})(typeof window !== 'undefined' ? window : globalThis);
