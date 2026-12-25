const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const OWNED = [
  { what: 'a bucket label (one-time items, loan payments)', owner: 'core/budget.js', use: 'Budget.BUCKET_LABELS', pattern: /'(?:One-time items|Loan payments)'/ },
  { what: 'a table of bill frequencies', owner: 'core/budget.js', use: 'Budget.BILL_EVERY, billDates or billMonthly', pattern: /'(?:bi-weekly|semi-monthly|semi-annually)'/ },
  { what: 'a month’s tax rates', owner: 'core/decision.js', use: 'Decision.monthRates', pattern: /function monthRates\b/ },
  { what: 'the plan’s everyday money a day, added up from the lines', owner: 'core/budget.js', use: 'A.totals.perDayPlanFree', pattern: /(?:sum|reduce)\([^;]*\.perDayPlanFree\b/ },
  { what: 'an option’s take-home pay by month', owner: 'core/state.js', use: 'PepperState.payPartsOfOption or payOfOption', pattern: /r\.salary \+ r\.perkWages/ },
  { what: 'where a simulation’s options start (cash and net worth on each start date)', owner: 'core/state.js', use: 'PepperState.handoffFor', pattern: /(?:Forecast|FC)\.forDecision\(/ },
  { what: 'the budget periods a simulation plans', owner: 'core/state.js', use: 'PepperState.refreshPlannedPeriods', pattern: /\.monthlyPeriods\(/ },
  { what: 'a cash-flow simulation’s run', owner: 'core/state.js', use: 'PepperState.flowModel', pattern: /(?:Cashflow|CF)\.compare\(/ },
  { what: 'what the alerts are worked out from', owner: 'core/state.js', use: 'PepperState.alerts', pattern: /\.alerts\(\{/ },
  { what: 'the list of Fidelity money-market tickers', owner: 'core/investments.js', use: 'Investments.CORE', pattern: /\b(?:FDRXX|FZFXX|SPRXX|FZDXX)\b/ },
  { what: 'a swipe’s numbers (edge, slop, commit share, flick)', owner: 'ui/kit.js', use: 'Kit.SWIPE', pattern: /clientX\s*[<>]=?\s*\d|Math\.abs\(d[xy]\)\s*<\s*\d|Math\.abs\((?:d\.x|g\.dx)\)\s*>=?\s*(?:\d|[dg]\.W\s*\*\s*0?\.\d)|Math\.abs\(v\)\s*>=?\s*0?\.\d+\s*&&\s*Math\.(?:sign|abs)|Math\.sign\(dx\)\s*\*\s*\d/ },
  { what: 'a blob key of Pepper’s own pull', owner: 'api/blobs.js', use: 'BLOB_KEYS', pattern: /['"`](?:plaid\/(?:items|seed|rest|store)|local\/(?:openings|matched|replan|rest-wanted|health)|simplefin\/(?:access|read|asked))|(?:plaid|local)\\\/\(?(?:items|seed|rest|store|openings|matched|replan|health)/ },
  { what: 'a label tier’s threshold', owner: 'core/labels.js', use: 'Labels.TIERS', pattern: /\.seen\s*>=?\s*\d|\.share\s*>=?\s*0?\.\d/ },
  { what: 'a card’s earning rate', owner: 'core/rewards.js', use: 'Rewards.EARN', pattern: /\b(?:amexTravel|chaseTravel|drugstores):\s*\d/ },
  { what: 'an RSU grant’s vesting schedule and amounts', owner: 'core/decision.js', use: 'Decision.rsuVests (sim.grants[].vested, unvested, byYear, schedule)', pattern: /\.gcd\s*\+|(?:vestPcts|refreshVestPcts|RSU_PCTS)\.forEach\(/ },
  { what: 'the day a shortfall’s money has to be in checking', owner: 'core/cashflow.js', use: 'need.by (Cashflow.summary)', pattern: /\bneed\.from,\s*-1\b/ },
  { what: 'which transactions a typed search finds, and their count, total, average and last date', owner: 'core/search.js', use: 'Search.parse, Search.hit and Search.summary', pattern: /\b\w+\.(?:raw|acctName)\b[^;]*\.includes\(|Math\.abs\(\w+\.amount\)\.toFixed\(2\)/ },
  { what: 'the brokerage sale a chosen cash-flow path counts on', owner: 'core/state.js', use: 'PepperState.plannedSales (S.sales, which the forecast and the year’s gains read)', pattern: /(?:Cashflow|CF)\.plannedSale\(/ },
  { what: 'the note that a brokerage sale’s money is, or may be, in two places', owner: 'core/state.js', use: 'the note on Overview.netWorthView or Forecast.run (written by PepperState.settleSale)', pattern: /may be counted twice|still shows (?:it|the \$)/ },
  { what: 'a year’s brokerage gains, what’s sold and what a chosen path plans', owner: 'core/state.js', use: 'PepperState.brokerageGains', pattern: /\.proceeds\s*-\s*\w+\.cost\b/ },
  { what: 'which closed card statements are still due', owner: 'core/overview.js', use: 'Overview.statementsDue', pattern: /\b(?:st|stmt)\.left\s*[>=]|\bst\s*&&\s*left\s*[>=]|statements\b[^;]*\.left\s*[>=]|!\w+\.missing\s*&&\s*\w+\.left/ },
  { what: 'which agency tax money came from or went to', owner: 'core/tax.js', use: 'Overview.taxMoney (the day each return’s refund or payment moved), Overview.taxMoved for the plan’s tax events, or Tax.isRefund and Tax.agencyIn for one row', pattern: /\.kind === 'tax' \|\||\bnj\|new jersey\// },
  { what: 'months of freedom, or the money it counts (cash after cards plus the brokerage)', owner: 'core/overview.js', use: 'Overview.monthsOfFreedom (months, money, cash, taxable, monthly, counted, leftOut)', pattern: /\bcash\s*\+\s*(?:[A-Za-z_$][\w$]*\.)*brokerage\b|\bbrokerage\s*\+\s*(?:[A-Za-z_$][\w$]*\.)*cash\b|\/\s*(?:[A-Za-z_$][\w$]*\.)*monthly\b/ },
  { what: 'a planned expense’s spending in its categories, or what an envelope has left', owner: 'core/budget.js', use: 'Budget.planSpending (spent, left, rows, buys)', pattern: /\bkeys\.has\(\w+\.key\)|\bcap\s+-\s+\(?\w+\.bought\b|\b(?:cap|expected)\s+-\s+(?:\w+\.)?(?:spent|total)\b|\bexpected\s+-\s+spentOf\(|\bspent\s+-\s+\w+\.cap\b/ },
  { what: 'what a period’s starting plan gave each line, and how far spending is over it', owner: 'core/budget.js', use: 'A.startingPlan (Budget.analyze: at, budget, spent, over, lines)', pattern: /budgetUnder\[0\]|\bA\.plans\[0\]\.budgets\b/ },
  { what: 'which column of its board a plan’s part is in', owner: 'core/expenses.js', use: 'Expenses.columnOf (column, on each of Expenses.summary’s items), and Expenses.moveTo to change it', pattern: /\.tx\s*\|\|[^;]*\bby\s*===\s*'agent'|=== 'have'\)\s*return\s*'paid'/ },
  { what: 'which way a bank comes in (Plaid or SimpleFIN)', owner: 'api/connections.js', use: 'each connection’s via in imports/connections (connectionsDoc)', pattern: /\b(?:Ally|Amex|American Express|Bank of America|Capital One|Chase|Citi|Discover|Fidelity|Schwab|SoFi|Synchrony|Vanguard|Wells Fargo)\b[^;]*\bcomes? through\b/ },
  { what: 'how a year’s IRA money goes in (straight to the Roth IRA, or as a backdoor Roth) and what it’s called', owner: 'core/tax.js', use: 'Tax.iraRoute (label, name, why, steps), on each simulated year’s iraRoute', pattern: /[Bb]ackdoor Roth|Roth IRA[^;]*\.ira\b/ },
  { what: 'when Pepper last read one bank in full, and whether that’s old', owner: 'core/overview.js', use: 'Overview.unreadBanks (bank, since, never, old, title, lastRead, code), on imports/connections', pattern: /\bunread\.(?:since|from|never)\b|Pepper last read it\b/ },
  { what: 'how old Pepper’s figures are, and why', owner: 'core/overview.js', use: 'Overview.figuresAge (since, old, failing, title, why, detail), on API.pullsOf’s answer', pattern: /figures are from\b|\bnow\w*(?:\(\))?\s*-\s*[^;]*\bgoodAt\b/ },
  { what: 'what’s still to come of money you expect, such as a month’s pay with one of its two checks in', owner: 'core/budget.js', use: 'Budget.stillToCome (and Budget.checksToCome for which checks)', pattern: /\.amount\b[^,;]*-\s*\(?(?:\w+\.)+receivedSoFar\b|!\s*\w+\.received\b[^;]*\.amount\b/ },
  { what: 'which payments count toward a planned event', owner: 'core/events.js', use: 'Events.claimedPayments (each payment goes to one event), or the event’s early (what was paid before it’s due, and whether that’s all of it)', pattern: /Seen\((?:EV|Ev)\.claimKey\(\w+\)|claimKey\(\w+\)\s*===\s*\w+\.key/ },
  { what: 'an amount typed for an event, and the mark that says it was typed', owner: 'core/events.js', use: 'Events.typeAmount', pattern: /\be\.(?:kind|amount) = / },
  { what: 'the days an event’s money can move on', owner: 'core/events.js', use: 'Events.windowOf (from, to)', pattern: /\be\.(?:from|to) \|\| / },
  { what: 'what a future reserve has already spent in earlier periods', owner: 'core/budget.js', use: 'Budget.spentBeforeOf', pattern: /function tripLedger\b|r\.countFrom && rowsFrom\(/ },
  { what: 'a trip’s filing key (events/<trip name>)', owner: 'core/events.js', use: 'Events.tripKey', pattern: /Planned in Pepper \(trip\):|kind === 'trip'[^;]*claimKey\(/ },
  { what: 'which planned expense owns a transaction row', owner: 'core/budget.js', use: 'Budget.expenseForRow', pattern: /\(x\.txs \|\| \[\]\)\.includes\(/ },
];
const source = () => execFileSync('git', ['ls-files', '-co', '--exclude-standard', '--', '*.js', '*.mjs', '*.html'], { cwd: root, encoding: 'utf8' }).split('\n')
  .filter(f => f && fs.existsSync(path.join(root, f)) && !/^tests\//.test(f));

test('each shared figure and list has one owner, and every page and the connector read it from there', () => {
  const files = source(), found = [];
  assert.ok(files.includes('core/budget.js') && files.includes('app/hub.js'), 'scans the app');
  for (const f of files) {
    const lines = fs.readFileSync(path.join(root, f), 'utf8').split('\n');
    for (const o of OWNED) if (f !== o.owner) lines.forEach((l, k) => { if (o.pattern.test(l)) found.push(`${f}:${k + 1} writes ${o.what} again. Read ${o.use} (${o.owner}) instead, so every page and the connector show the same thing.`); });
  }
  assert.deepStrictEqual(found, []);
});
