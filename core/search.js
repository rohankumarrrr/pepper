(function (root) {
'use strict';
const node = typeof module !== 'undefined' && module.exports && typeof require === 'function';
const B = node ? require('./budget.js') : root.Budget;
const OV = node ? require('./overview.js') : root.Overview;
const { addDays } = B;

const MONTH_NAMES = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const r2 = v => Math.round(v * 100) / 100;
const cents = v => Math.round(Math.abs(+v || 0) * 100);
const pad = n => String(n).padStart(2, '0');
const ymd = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const monthOf = t => { const k = MONTH_NAMES.findIndex(n => t.length >= 3 && n.startsWith(t)); return k >= 0 ? k + 1 : 0; };
const dayOf = t => { const m = /^(\d{1,2})(?:st|nd|rd|th)?$/.exec(t || ''); return m && +m[1] >= 1 && +m[1] <= 31 ? +m[1] : 0; };
const yearOf = t => (/^20\d\d$/.test(t || '') ? +t : 0);
const latest = (today, m, d) => { const y = +today.slice(0, 4); return ymd(y, m, d) > today ? y - 1 : y; };
const monthSpan = (y, m) => [ymd(y, m, 1), ymd(y, m, lastDay(y, m))];
const daySpan = (y, m, d) => (d <= lastDay(y, m) ? [ymd(y, m, d), ymd(y, m, d)] : null);
const ASKING = new Set(['how', 'much', 'many', 'what', 'whats', 'what\'s', 'did', 'do', 'does', 'i', 'ive', 'i\'ve', 'me', 'my', 'have', 'has', 'been', 'was', 'were', 'is', 'show', 'find', 'spend', 'spent', 'spending', 'pay', 'paid', 'total', 'all', 'on', 'at', 'in', 'for', 'from', 'during', 'the', 'to']);
const NUMBER = /^\$?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{0,2})?$/;
const plain = t => t.replace(/[$,]/g, '');

function relative(t, next, today) {
  if (t === 'today') return [[today, today], 1];
  if (t === 'yesterday') { const d = addDays(today, -1); return [[d, d], 1]; }
  if (t !== 'this' && t !== 'last') return null;
  const back = t === 'last', y = +today.slice(0, 4), m = +today.slice(5, 7);
  if (next === 'week') { const from = addDays(OV.weekStart(today), back ? -7 : 0); return [[from, addDays(from, 6)], 2]; }
  if (next === 'month') { const at = OV.addMonths(ymd(y, m, 1), back ? -1 : 0); return [monthSpan(+at.slice(0, 4), +at.slice(5, 7)), 2]; }
  if (next === 'year') return [[ymd(back ? y - 1 : y, 1, 1), ymd(back ? y - 1 : y, 12, 31)], 2];
  return null;
}

function dated(tokens, i, today) {
  const t = tokens[i], rel = relative(t, tokens[i + 1], today);
  if (rel) return rel;
  let m = /^(20\d\d)-(\d{2})(?:-(\d{2}))?$/.exec(t);
  if (m) return m[3] ? [daySpan(+m[1], +m[2], +m[3]), 1] : [monthSpan(+m[1], +m[2]), 1];
  m = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/.exec(t);
  if (m && +m[1] >= 1 && +m[1] <= 12 && dayOf(m[2])) {
    const y = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : latest(today, +m[1], +m[2]);
    return [daySpan(y, +m[1], +m[2]), 1];
  }
  const month = monthOf(t);
  if (month) {
    const d = dayOf(tokens[i + 1]), y = yearOf(tokens[i + (d ? 2 : 1)]);
    if (d) return [daySpan(y || latest(today, month, d), month, d), y ? 3 : 2];
    return [monthSpan(y || latest(today, month, 1), month), y ? 2 : 1];
  }
  const y = yearOf(t);
  if (y) return [[ymd(y, 1, 1), ymd(y, 12, 31)], 1];
  return null;
}

const OPS = { over: '>', above: '>', under: '<', below: '<', 'more than': '>', 'less than': '<' };
const BOUND = { '>': c => ({ minCents: c + 1 }), '>=': c => ({ minCents: c }), '<': c => ({ maxCents: c - 1 }), '<=': c => ({ maxCents: c }) };

function ranged(tokens, i) {
  const t = tokens[i], two = `${t} ${tokens[i + 1] || ''}`, sym = /^(>=?|<=?)(.*)$/.exec(t);
  const [op, num, used] = sym ? [sym[1], sym[2] || tokens[i + 1], sym[2] ? 1 : 2] : OPS[two] ? [OPS[two], tokens[i + 2], 3] : OPS[t] ? [OPS[t], tokens[i + 1], 2] : [];
  if (op) return num && NUMBER.test(num) ? [BOUND[op](cents(plain(num))), used] : null;
  const m = /^(\$?[\d,.]+)-(\$?[\d,.]+)$/.exec(t);
  if (!m || !NUMBER.test(m[1]) || !NUMBER.test(m[2])) return null;
  const a = cents(plain(m[1])), b = cents(plain(m[2]));
  return [{ minCents: Math.min(a, b), maxCents: Math.max(a, b) }, 1];
}

function parse(text, today) {
  const typed = String(text || '').trim();
  const all = typed.toLowerCase().replace(/[“”"?!’]/g, c => (c === '’' ? '\'' : ' ')).split(/\s+/).map(t => t.replace(/[,;:]+$/, '').replace(/^(\D.*)\.$/, '$1')).filter(Boolean);
  const tokens = all.length > 1 ? all.filter(t => !ASKING.has(t)) : all;
  const Q = { text: typed, words: [], minCents: null, maxCents: null, from: null, to: null };
  for (let i = 0; i < tokens.length;) {
    const since = tokens[i] === 'since', d = dated(tokens, since ? i + 1 : i, today);
    if (d && d[0]) {
      Q.from = Q.from && Q.from > d[0][0] ? Q.from : d[0][0];
      Q.to = since ? today : Q.to && Q.to < d[0][1] ? Q.to : d[0][1];
      i += d[1] + (since ? 1 : 0);
      continue;
    }
    const r = ranged(tokens, i);
    if (r) {
      if (r[0].minCents != null) Q.minCents = Math.max(Q.minCents == null ? -Infinity : Q.minCents, r[0].minCents);
      if (r[0].maxCents != null) Q.maxCents = Math.min(Q.maxCents == null ? Infinity : Q.maxCents, r[0].maxCents);
      i += r[1];
      continue;
    }
    const t = tokens[i++];
    Q.words.push(NUMBER.test(t) ? { text: t.startsWith('$') ? null : t, amount: plain(t) } : { text: t, amount: null });
  }
  return Q;
}

const active = Q => !!(Q && (Q.words.length || Q.from || Q.minCents != null || Q.maxCents != null));

const amountIs = (c, s) => { const f = (c / 100).toFixed(2); return s.includes('.') ? f.startsWith(s) : f.slice(0, -3) === s; };

function hit(Q, row, text) {
  if ((Q.from && row.date < Q.from) || (Q.to && row.date > Q.to)) return false;
  const c = cents(row.amount);
  if ((Q.minCents != null && c < Q.minCents) || (Q.maxCents != null && c > Q.maxCents)) return false;
  return Q.words.every(w => (w.text != null && text.includes(w.text)) || (w.amount != null && amountIs(c, w.amount)));
}

const named = (Q, text, amount) => Q.words.length > 0 && !Q.from && Q.minCents == null && Q.maxCents == null && hit(Q, { amount: amount || 0 }, String(text).toLowerCase());

function summary(rows) {
  const total = r2(rows.reduce((s, r) => s + (+r.amount || 0), 0)), dates = rows.map(r => r.date).sort();
  return { count: rows.length, total, average: rows.length ? r2(total / rows.length) : 0, first: dates[0] || null, last: dates[dates.length - 1] || null };
}

const api = { parse, active, hit, named, summary };
if (node) module.exports = api; else root.Search = api;
})(typeof window !== 'undefined' ? window : globalThis);
