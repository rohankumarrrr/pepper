const test = require('node:test');
const assert = require('node:assert');
const { NOON, SIM, DAY, DAY_BEFORE, EDITS, CHANGES, stored, lately, dice, decidedToSell, hubTab, sameAsFresh } = require('./helpers/live.js');

const RUNS = +process.env.HUB_PAGE_RUNS || 8;
const ELSEWHERE = Object.keys(CHANGES).filter(k => k !== 'remove a simulation');
const PAGES = [...new Set(Object.values(EDITS).map(e => e.on)), '#home', '#plans', '#networth', '#networth/accounts', '#networth/cashflow', '#networth/investments', '#activity', '#settings', `#sim/${SIM}`];
async function wander(seed, steps) {
  const R = dice(seed), store = await lately(), log = [], wrong = [], hopes = new Map(), changes = [], n = at => +at.split('.')[1];
  if (R.chance(0.5)) await decidedToSell(store);
  let now = R.pick([NOON, DAY_BEFORE - DAY]), step = 0, lost = false, hidden = false, savingPeriods = false;
  const T = await hubTab({ store, now, hash: R.pick(PAGES) }), pass = ms => { now += ms; T.R.setNow(now); }, tick = () => { T.ping(); T.minute(); };
  T.net.before = async (method, key) => {
    if (method !== 'PUT' || key !== 'budgets/periods') return;
    if (savingPeriods) { savingPeriods = false; return; }
    const unread = changes.filter(c => c.n > n(T.net.readAt) && c.step < step);
    if (hidden || unread.length) wrong.push(`step ${step}: the page saved a period by itself ${hidden ? 'while hidden' : `without reading ${unread.map(c => c.what).join(', ')}`}`);
  };
  const DO = {
    edit: async () => {
      if (hidden) return;
      const what = R.pick(Object.keys(EDITS)), { on, key, edit } = EDITS[what], v = 100 + step;
      if (T.W.location.hash !== on || what === 'a plan') await T.go(on, what !== 'a plan' && R.chance(0.5));
      log.push(`you change ${what} to ${v}`);
      if (key === 'budgets/periods') savingPeriods = true;
      hopes.set(what, { key, v, read: edit(T, v) });
    },
    elsewhere: async () => {
      const what = R.pick(ELSEWHERE), told = R.chance(0.7);
      log.push(`elsewhere: ${what}${told ? '' : ', message lost'}`);
      const r = await CHANGES[what](store, R, step), touched = r && r.changed;
      for (const [k, h] of hopes) if (!touched || touched.includes(h.key)) hopes.delete(k);
      changes.push({ n: n(await store.hubAt()), step, what });
      if (told) await T.tell(touched || ['decisions']); else lost = true;
    },
    look: async () => { hidden = !hidden; log.push(hidden ? 'you look away' : 'you look back'); T.see(!hidden); },
    day: async () => { pass(DAY); log.push('the day changes'); tick(); },
    go: async () => { if (hidden) return; const to = R.pick(PAGES); log.push(`you open ${to}`); await T.go(to, true); },
    drop: async () => { log.push('the connection drops'); T.cut(); },
  };
  const check = async when => {
    if (hidden) await DO.look();
    await T.quiet();
    if (lost) { pass(200000); tick(); lost = false; }
    await T.quiet(); await T.quiet();
    const story = `seed ${seed}, ${when}. After: ${log.join('; ')}`;
    assert.deepStrictEqual(wrong, [], story);
    for (const [what, h] of hopes) if (!T.net.refused.includes(h.key)) assert.strictEqual(h.read(await stored(store, h.key)), h.v, `${story}: ${what} isn't what was saved`);
    hopes.clear(); T.net.refused.length = 0;
    await sameAsFresh(T, store, story, now);
  };
  for (step = 1; step <= steps; step++) {
    pass(5000);
    await DO[R.pick(['edit', 'edit', 'edit', 'edit', 'elsewhere', 'elsewhere', 'elsewhere', 'look', 'day', 'go', 'drop'])]();
    const ms = R.pick([0, 0, 3, 10, 40, 150]);
    if (ms) await new Promise(yes => setTimeout(yes, ms));
    if (R.chance(0.12)) await check(`step ${step}`);
  }
  await check('at the end');
}
for (const part of [0, 1, 2, 3]) test(`whatever you do on the pages, whatever changes elsewhere, hidden or past midnight, the page is a fresh load's page and no edit is lost (${part + 1} of 4)`, async () => {
  for (let seed = part; seed < RUNS; seed += 4) await wander(seed + 1, 20);
});
