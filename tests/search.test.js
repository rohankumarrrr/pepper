const test = require('node:test');
const assert = require('node:assert');
const Search = require('../core/search.js');

const ROWS = [
  { id: 'netflix', date: '2026-11-21', amount: 15.25, text: 'netflix' },
  { id: 'amazon', date: '2026-11-03', amount: 115.25, text: 'amazon' },
  { id: 'zelle', date: '2026-12-02', amount: 180, text: 'zelle to sam' },
  { id: 'uber-2025', date: '2025-11-15', amount: 12.5, text: 'uber' },
  { id: 'uber', date: '2026-11-29', amount: 23.1, text: 'uber' },
  { id: 'armour', date: '2026-12-05', amount: 100, text: 'under armour' },
  { id: 'gas', date: '2026-12-06', amount: 100.01, text: '76 gas' },
  { id: 'refund', date: '2026-12-10', amount: -40, text: 'uber refund' },
];
const find = (q, today) => { const Q = Search.parse(q, today || '2026-12-10'); return ROWS.filter(r => Search.hit(Q, r, r.text)).map(r => r.id); };

test('a typed search finds rows by words, amounts, amount ranges and dates', () => {
  const cases = [
    ['uber', ['uber-2025', 'uber', 'refund']],
    ['15.25', ['netflix']],
    ['15', ['netflix']],
    ['15.2', ['netflix']],
    ['$180', ['zelle']],
    ['40', ['refund']],
    ['>100', ['amazon', 'zelle', 'gas']],
    ['>=100', ['amazon', 'zelle', 'armour', 'gas']],
    ['over 100', ['amazon', 'zelle', 'gas']],
    ['under 20', ['netflix', 'uber-2025']],
    ['less than 20', ['netflix', 'uber-2025']],
    ['100-200', ['amazon', 'zelle', 'armour', 'gas']],
    ['under armour', ['armour']],
    ['76', ['gas']],
    ['uber november', ['uber']],
    ['uber nov 2025', ['uber-2025']],
    ['nov 21', ['netflix']],
    ['11/21', ['netflix']],
    ['2026-11', ['netflix', 'amazon', 'uber']],
    ['last week', ['zelle', 'uber', 'armour']],
    ['this week', ['gas', 'refund']],
    ['this month', ['zelle', 'armour', 'gas', 'refund']],
    ['last year', ['uber-2025']],
    ['today', ['refund']],
    ['burger barn', []],
  ];
  for (const [q, want] of cases) assert.deepStrictEqual(find(q), want, q);
});

test('a month without a year is the latest one that has started', () => {
  assert.deepStrictEqual(find('november', '2027-01-15'), ['netflix', 'amazon', 'uber']);
  assert.deepStrictEqual(find('december', '2026-12-10'), ['zelle', 'armour', 'gas', 'refund']);
  assert.deepStrictEqual(find('nov 15', '2026-11-10'), ['uber-2025']);
});

test('a summary counts, totals and averages what a search found, refunds netted', () => {
  assert.deepStrictEqual(Search.summary(ROWS.filter(r => /uber/.test(r.text))), { count: 3, total: -4.4, average: -1.47, first: '2025-11-15', last: '2026-12-10' });
});

test('a question finds what its words would: asking words drop out, and since runs to today', () => {
  assert.deepStrictEqual(find('how much on uber in november'), find('uber november'));
  assert.deepStrictEqual(find('what did i spend at netflix in november?'), ['netflix']);
  assert.deepStrictEqual(find('how much did i spend on 15.25'), ['netflix']);
  assert.deepStrictEqual(find('uber since nov 20'), ['uber', 'refund']);
  assert.deepStrictEqual(find('zelle to sam'), ['zelle']);
});
