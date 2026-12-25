'use strict';
const QUERY_FIELDS = {
  daily: { date: 'date', amount: 'amount', eq: ['category'], order: ['date', 'category'], field: { category: 'key' } },
  actuals: { date: 'month', amount: 'actual', eq: ['category', 'complete'], order: ['month', 'category'], field: { category: 'cat' } },
  balances: { date: 'date', amount: 'balance', eq: ['account', 'bucket', 'active'], order: ['date', 'account'], field: {} },
  netWorth: { date: 'date', amount: 'net_worth', eq: [], order: ['date'], field: {} },
  transactions: { date: 'date', amount: 'amount', eq: ['id', 'category', 'account', 'pending'], search: 'name', order: ['date', 'id'], field: { category: 'key' } },
};

function queryRows(name, all, q) {
  const Q = QUERY_FIELDS[name];
  if (!Q) return { rows: [], total: 0, sum: 0 };
  q = q || {};
  const f = c => Q.field[c] || c, day = f(Q.date), needle = q.search ? String(q.search).toLowerCase() : null;
  const is = (cell, v) => (typeof v === 'boolean' ? !!cell === v : String(cell) === String(v));
  let rows = all.filter(r => !q.to || r[day] <= q.to);
  if (q.latest && Q.eq.includes(q.latest)) {
    const top = {}, k = f(q.latest);
    for (const r of rows) if (!top[r[k]] || r[day] > top[r[k]]) top[r[k]] = r[day];
    rows = rows.filter(r => r[day] === top[r[k]]);
  }
  rows = rows.filter(r => (!q.from || r[day] >= q.from)
    && Object.entries(q.eq || {}).every(([c, v]) => v == null || !Q.eq.includes(c) || [].concat(v).some(x => is(r[f(c)], x)))
    && (!needle || !Q.search || String(r[f(Q.search)] || '').toLowerCase().includes(needle)));
  const by = Q.order.map(f), dir = q.order === 'asc' ? 1 : -1;
  rows.sort((a, b) => { for (const k of by) { if (a[k] < b[k]) return -dir; if (a[k] > b[k]) return dir; } return 0; });
  const limit = Math.max(1, Math.min(+q.limit || 500, 1000)), offset = Math.max(0, +q.offset || 0);
  return { rows: rows.slice(offset, offset + limit), total: rows.length, sum: Math.round(rows.reduce((a, r) => a + (+r[f(Q.amount)] || 0), 0) * 100) / 100 };
}

module.exports = { QUERY_FIELDS, queryRows };
