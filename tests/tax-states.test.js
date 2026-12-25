'use strict';
const test = require('node:test');
const assert = require('node:assert');
const T = require('../core/tax.js');

const zero = () => ({ amount: 0, status: 'confirmed' });
const inputs = (residency, w2, more) => Object.assign({
  year: 2026, filingStatus: 'single', claimedAsDependent: false, residency, w2,
  otherIncome: { taxableInterest: zero(), qualifiedDividends: zero(), rothConversion: zero(), longTermGains: zero(), shortTermGains: zero() },
  adjustments: { studentLoanInterest: zero() }, education: { aotcEligible: false, qualifiedExpensesPaid: zero(), scholarshipsGrants: zero() }, typedReturns: {},
}, more);
const job = (state, wages, federal, withheld) => ({ employer: 'Acme', workState: state, federalWages: wages, federalWithheld: federal, stateWages: { [state]: wages }, stateWithheld: { [state]: withheld }, status: 'confirmed' });
const net = r => r.net[r.net.usedInLedger];
const FEDERAL_TAX_ON_60000 = 1240 + 0.12 * (60000 - 16100 - 12400);

test('someone in a state with no wage tax files a federal return alone', () => {
  const r = T.estimateReturn(inputs({ resident: 'TX' }, [job('TX', 60000, 6000, 0)]));
  assert.equal(r.newYork, null);
  assert.equal(r.newJersey, null);
  assert.deepEqual(r.otherStates, []);
  assert.equal(net(r), Math.round((6000 - FEDERAL_TAX_ON_60000) * 100) / 100);
});

test('a state Pepper has no rules for is named and left out until its figure is typed in', () => {
  const ca = [job('CA', 60000, 6000, 2100)], r = T.estimateReturn(inputs({ resident: 'CA' }, ca));
  assert.deepEqual(r.otherStates, [{ state: 'CA', name: 'California', withheld: 2100, refund: null }]);
  assert.match(T.ledgerEvents(r)[0].note, /California isn’t in it/);
  const typed = T.estimateReturn(inputs({ resident: 'CA' }, ca, { typedReturns: { CA: { amount: -140 } } }));
  assert.equal(typed.otherStates[0].refund, -140);
  assert.equal(net(typed), Math.round((net(r) - 140) * 100) / 100);
});

test('a New York resident is taxed on all of it, and New York City adds its own', () => {
  const w2 = [job('NY', 60000, 6000, 2700)], state = T.estimateReturn(inputs({ resident: 'NY' }, w2)), city = T.estimateReturn(inputs({ resident: 'NY', city: 'nyc' }, w2));
  assert.equal(state.newYork.resident, true);
  assert.equal(state.newYork.incomePercentage, 1);
  assert.equal(state.newYork.cityTax, 0);
  assert.equal(state.newJersey, null);
  const cityTax = T.progressive(52000, T.TAX.nyc.brackets, T.TAX.nyc.rates);
  assert.equal(city.newYork.cityTax, Math.round(cityTax * 100) / 100);
  assert.ok(Math.abs(state.newYork.refund - city.newYork.refund - cityTax) < 0.02);
});

test('a New Jersey resident who works in New York files both, with New Jersey crediting New York', () => {
  const r = T.estimateReturn(inputs({ resident: 'NJ' }, [job('NY', 60000, 6000, 2700)]));
  assert.equal(r.newYork.resident, false);
  assert.ok(r.newJersey.creditForNY > 0);
  assert.ok(r.newJersey.taxAfterCredit < r.newJersey.tax);
  assert.deepEqual(r.otherStates, []);
});

test('someone who works in New Jersey and lives elsewhere types their New Jersey figure in', () => {
  const r = T.estimateReturn(inputs({ resident: 'PA' }, [job('NJ', 60000, 6000, 900)]));
  assert.equal(r.newJersey, null);
  assert.deepEqual(r.otherStates.map(s => s.state).sort(), ['NJ', 'PA']);
});

test('a married return needs a typed federal figure, and then uses it', () => {
  const w2 = [job('TX', 60000, 6000, 0)];
  assert.throws(() => T.estimateReturn(inputs({ resident: 'TX' }, w2, { filingStatus: 'married' })), /single filer/);
  const r = T.estimateReturn(inputs({ resident: 'TX' }, w2, { filingStatus: 'married', typedReturns: { federal: { amount: 812 } } }));
  assert.equal(r.chosenFederalRefund, 812);
  assert.equal(net(r), 812);
});

test('a plan moved from owing to a refund keeps one entry for the return', () => {
  const plan = { events: [] };
  T.applyLedgerEvents(plan, T.estimateReturn(inputs({ resident: 'TX' }, [job('TX', 60000, 1000, 0)])));
  assert.deepEqual(plan.events.map(e => [e.id, e.amount < 0]), [['tr', true]]);
  T.applyLedgerEvents(plan, T.estimateReturn(inputs({ resident: 'TX' }, [job('TX', 60000, 9000, 0)])));
  assert.deepEqual(plan.events.map(e => [e.id, e.amount > 0, 'to' in e]), [['tr', true, false]]);
});

test('a year with no return rules says so', () => {
  assert.throws(() => T.estimateReturn(Object.assign(inputs({ resident: 'TX' }, []), { year: 2031 })), /no return rules for 2031/);
});
