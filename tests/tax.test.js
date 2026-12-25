const test = require('node:test');
const assert = require('node:assert');
const T = require('../core/tax.js');

const known = amount => ({ amount, status: 'confirmed' });
const inputs = (wages = 52000, income = {}) => ({
  year: 2026, filingStatus: 'single', residency: { resident: 'NJ' },
  w2: [{ employer: 'Acme', workState: 'NY', status: 'confirmed', federalWages: wages, ssWages: wages, federalWithheld: 4000, stateWages: { NY: wages }, stateWithheld: { NY: 2000 } }],
  otherIncome: Object.assign({ taxableInterest: known(0), qualifiedDividends: known(200), rothConversion: known(0), selfEmployment: known(0), longTermGains: known(0), shortTermGains: known(0) }, income),
  adjustments: { studentLoanInterest: known(0) }, education: { qualifiedExpensesPaid: known(0), scholarshipsGrants: known(0), aotcEligible: false },
  estimatedPayments: { federal: 0, NJ: 0, NY: 0 }, dependency: { canBeClaimed: false },
});
const withGains = (longTerm, shortTerm, wages) => T.estimateReturn(inputs(wages, { longTermGains: known(longTerm), shortTermGains: known(shortTerm) }));
const fedTax = R => R.federal.taxBeforeCredits, cents = n => Math.round(n * 100) / 100;

test('a single return worked by hand: $52,000 of pay less the $16,100 standard deduction, at 10% and then 12%', () => {
  const R = T.estimateReturn(inputs(52000, { qualifiedDividends: known(0) }));
  assert.strictEqual(R.federal.taxableIncome, 35900);
  assert.strictEqual(fedTax(R), 1240 + 0.12 * (35900 - 12400));
});

test('long-term gains stack on qualified dividends at 0%, 15% and 20%, short-term gains are taxed like pay, and a net loss counts up to $3,000', () => {
  const none = withGains(0, 0), room = T.RETURN_RULES[2026].gainTops[0] - none.federal.taxableIncome;
  assert.strictEqual(fedTax(withGains(room, 0)), fedTax(none), 'all inside the 0% bracket');
  assert.strictEqual(cents(fedTax(withGains(room + 1000, 0)) - fedTax(none)), 150, '15% on what passes $49,450');
  assert.strictEqual(cents(fedTax(withGains(600100, 0)) - fedTax(withGains(600000, 0))), 20, '20% past $545,500');
  assert.strictEqual(cents(fedTax(withGains(0, 1000)) - fedTax(none)), 120, 'short-term at the 12% bracket the pay is in');
  assert.strictEqual(fedTax(withGains(1000, -400)), fedTax(none), 'a short-term loss comes off the long-term gain first');
  assert.strictEqual(withGains(-10000, 0).federal.agi, cents(none.federal.agi - 3000), 'a net loss comes off income only up to $3,000');
  assert.strictEqual(withGains(-10000, 0).newJersey.grossIncome, none.newJersey.grossIncome, 'New Jersey takes no net loss against other income');
  assert.strictEqual(Math.round(withGains(1000, 0).newJersey.grossIncome - none.newJersey.grossIncome), 1000, 'New Jersey taxes gains as income');
  assert.ok(withGains(1000, 0).newYork.incomePercentage < none.newYork.incomePercentage, 'gains aren’t New York income but count in the federal AGI New York divides by');
});

test('where pay is in the 12% bracket and gains would pay 15%, the return charges the smaller, as the worksheet’s last line does', () => {
  const none = withGains(0, 0, 65800);
  assert.ok(none.federal.taxableIncome - none.federal.qualifiedDividends > T.RETURN_RULES[2026].gainTops[0] && none.federal.taxableIncome + 400 < T.TAX.fed.brackets[1], 'pay alone is past $49,450, and the gain stays under $50,400');
  assert.strictEqual(cents(fedTax(withGains(400, 0, 65800)) - fedTax(none)), 48, '12%, not 15%');
});

test('a gain in a single capitalGains input is refused, naming the two inputs to use; a $0 there changes nothing', () => {
  const I = inputs(), before = T.estimateReturn(I);
  I.otherIncome.capitalGains = known(0);
  assert.strictEqual(T.estimateReturn(I).net.withAOTC, before.net.withAOTC);
  I.otherIncome.capitalGains.amount = 1000;
  assert.throws(() => T.estimateReturn(I), /longTermGains and shortTermGains/);
});

test('a direct Roth contribution shrinks across the single filer’s phase-out, and what can’t go in directly goes in as a backdoor Roth', () => {
  const route = (year, magi, preTax) => { const r = T.iraRoute(year, magi, 7500, 2.5, preTax); return [r.label, r.direct, r.backdoor, r.phaseout, Math.round(r.taxable)]; };
  assert.deepStrictEqual(route(2026, 98000), ['Roth IRA', 7500, 0, [153000, 168000], 0], 'IRS IR-2026-136: 2026 is $153,000 to $168,000');
  assert.deepStrictEqual(route(2027, 190000), ['Backdoor Roth', 0, 7500, [158000, 173000], 0], 'and 2027 is $158,000 to $173,000');
  assert.deepStrictEqual(route(2027, 165500), ['Roth IRA and backdoor Roth', 3750, 3750, [158000, 173000], 0], 'halfway through, half goes in directly');
  assert.deepStrictEqual(route(2027, 160001).slice(1, 3), [6500, 1000], 'Pub 590-A rounds the direct amount up to the next $10');
  assert.deepStrictEqual(route(2027, 172990).slice(1, 3), [200, 7300], 'and never below $200 while any is allowed');
  assert.deepStrictEqual(route(2028, 175000).slice(1, 4), [500, 7000, [161000, 176000]], 'later years carry 2027’s start forward by inflation, to the $1,000 below, over the same $15,000');
  assert.strictEqual(T.iraLimit(2027, 2.5), 7500);
  assert.strictEqual(T.iraLimit(2029, 2.5), 7500, 'the IRA limit rises in $500 steps');
  assert.strictEqual(T.iraLimit(2031, 2.5), 8000);
  assert.deepStrictEqual(route(2027, 190000, 22500).slice(1), [0, 7500, [158000, 173000], 5625], 'pre-tax IRA money makes that share of the conversion taxable');
  assert.match(T.iraRoute(2027, 190000, 7500, 2.5, 22500).steps, /About \$5,625 of the conversion is taxable: your traditional IRA holds \$22,500 before tax/);
  assert.match(T.iraRoute(2027, 190000, 7500, 2.5).steps, /^Put it in a traditional IRA without deducting it, convert it to the Roth IRA, and report both on Form 8606\. The conversion is tax-free while no pre-tax IRA money is left on Dec 31\.$/);
});
