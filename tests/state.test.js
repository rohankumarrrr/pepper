const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const root = path.join(__dirname, '..');
const Demo = require(path.join(root, 'api', 'demo.js'));
const API = require(path.join(root, 'api', 'handlers.js'));
const ST = require(path.join(root, 'core', 'state.js'));

const TODAY = '2026-11-27';
const demoData = async () => {
  const B = Demo.build(TODAY), texts = {}, docs = {};
  for (const [k, v] of Object.entries(B.docs)) texts[k] = typeof v === 'string' ? v : JSON.stringify(v);
  for (const [k, t] of Object.entries(texts)) { try { docs[k] = JSON.parse(t); } catch (e) { docs[k] = t; } }
  const mem = { getDocs: async () => texts };
  return { docs, series: B.series, expenses: await API.expenseList(mem) };
};
const loaded = data => ST.load({ today: TODAY, plans: {}, models: {}, tax: {} }, data);

test('a load fills the tax inputs that follow the accounts, whatever amount is stored, and leaves the stored ones alone', async () => {
  const data = await demoData(), stored = JSON.stringify(data.docs), S = loaded(data), year = S.taxYear;
  const interest = docs => docs[`taxes/${year}/inputs`].otherIncome.taxableInterest, now = S.tax[year].inputs.otherIncome.taxableInterest;
  assert.strictEqual(interest(data.docs).status, 'feed');
  assert.notStrictEqual(now.amount, interest(data.docs).amount);
  assert.strictEqual(JSON.stringify(data.docs), stored);

  interest(data.docs).amount = 8080;
  assert.deepStrictEqual(loaded(data).tax[year].inputs.otherIncome.taxableInterest, now);
});

test('planning the budget periods hands back the saved periods that changed, and nothing once they’re saved', async () => {
  const data = await demoData(), S = loaded(data);
  const toSave = ST.refreshPlannedPeriods(S);
  assert.ok(toSave.length > 0);
  assert.deepStrictEqual(toSave.filter(p => p.virtual), []);
  assert.ok(S.periods.plan.periods.some(p => p.virtual), 'the months still ahead stay planned, not saved');

  data.docs['budgets/periods'] = Object.assign({}, data.docs['budgets/periods'], { plan: Object.assign({}, data.docs['budgets/periods'].plan, { periods: toSave }) });
  assert.strictEqual(ST.refreshPlannedPeriods(loaded(data)), null);
});
