'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const BU = require(path.join(__dirname, '..', 'core', 'budget.js'));
const { explore } = require('./helpers/explore.js');
const { HELD, ROTH, bankOf, between, buy, connectorAgrees, countsOnce, deposit, figures, history, home, reads, sale, stateOf, trueHistory, unnamed, whole, worth } = require('./helpers/household.js');

const r2 = v => Math.round(v * 100) / 100;

for (const [what, DAYS, kinds] of [
  ['its pending row, its posting, Fidelity catching up in one or two steps, another transfer of the same amount and a new period', ['2026-07-23', '2026-07-30', '2026-08-02', '2026-08-20'], ['sold', 'pending', 'posted', 'part', 'rest', 'other']],
  ['its posting, a balance that holds it later, Fidelity catching up in one or two steps, another transfer of the same amount and a new period', ['2026-07-23', '2026-07-30', '2026-08-02'], ['sold', 'posted', 'held', 'part', 'rest', 'other']],
]) test(`in every order of the sale, ${what}: nothing changes until the bank’s balance holds the money, and it counts once after`, async () => {
  const seen = [], landsBy = kinds.includes('held') ? 'held' : 'posted';
  const homeOf = s => {
    const on = k => DAYS[s.at[k]], has = k => s.at[k] != null, made = has('pending') ? on('pending') : on('posted');
    return home({ today: DAYS[s.day] }, reads(BU.addDays(DAYS[0], -1), HELD + 50), ...(has('sold') ? [reads(on('sold'), HELD)] : []), ...(made ? [sale({ made, posted: has('posted') ? on('posted') : null, held: has(landsBy) ? on(landsBy) : '2026-12-31' })] : []),
      ...(has('part') ? [reads(on('part'), 1500)] : []), ...(has('rest') ? [reads(on('rest'), 0)] : []), ...(has('other') ? [between(on('other'), HELD)] : []));
  };
  const steps = s => {
    const has = k => s.at[k] != null, made = has('pending') ? s.at.pending : s.at.posted, soon = made == null || BU.addDays(DAYS[made], 14) >= DAYS[s.day], out = s.day < DAYS.length - 1 ? [{ name: 'a day passes', next: { day: s.day + 1, at: s.at } }] : [];
    const can = { sold: true, pending: has('sold') && !has('posted'), posted: has('sold') && soon, held: has('posted') && soon, part: (has('pending') || has('posted')) && s.at.sold !== s.day, rest: (has('pending') || has('posted')) && s.at.sold !== s.day, other: true };
    for (const k of kinds) if (can[k] && !has(k) && !(k === 'part' && has('rest')) && !(k === 'rest' && s.at.part === s.day)) out.push({ name: k, next: { day: s.day, at: Object.fromEntries(Object.entries(Object.assign({}, s.at, { [k]: s.day })).sort()) } });
    return out;
  };
  const invariant = s => {
    const H = homeOf(s);
    if (s.at[landsBy] == null) {
      const X = figures(stateOf(H)), made = s.at.pending != null ? s.at.pending : s.at.posted, late = s.at.posted != null && BU.addDays(DAYS[made], 14) < DAYS[s.day];
      return whole(H) !== whole(unnamed(H)) ? 'a figure moved before the bank’s balance held the money' : X.note && !late ? 'a note before the money landed' : X.retake && !stateOf(unnamed(H)).budgetSummary().A.flags.some(f => /retake/.test(f.text)) ? 'a new warning' : null;
    }
    seen.push(H);
    const X = countsOnce(H, {}, JSON.stringify(s));
    if (typeof X === 'string') return X;
    if (JSON.stringify(history(H)) !== JSON.stringify(trueHistory(H, DAYS[s.at[landsBy]]))) return 'a day in the history is wrong';
    return !!X.note === (s.at.rest == null) ? null : 'the note is wrong';
  };
  const R = explore({ init: { day: 0, at: {} }, steps, invariant });
  assert.ok(R.ok, `${R.why} after ${(R.path || []).join(', ')}`);
  assert.ok(R.states > 200 && seen.length > 100, `${R.states} states, ${seen.length} after it landed`);
  for (const H of seen) await connectorAgrees(H, H.today);
});

test('in every order with an ordinary deposit near the same amount and a purchase, it still counts once', () => {
  const DAYS = ['2026-07-23', '2026-07-24', '2026-08-03'];
  const homeOf = s => { const on = k => DAYS[s.at[k]], has = k => s.at[k] != null;
    return home({ today: DAYS[s.day] }, ...(has('posted') ? [sale({ made: on('posted'), posted: on('posted') })] : []), ...(has('rest') ? [reads(on('rest'), 0)] : []), ...(has('deposit') ? [deposit(on('deposit'), HELD - 10)] : []), ...(has('buy') ? [buy(on('buy'), 85)] : []), ...(has('card') ? [buy(on('card'), 60, 'card')] : [])); };
  const steps = s => ['posted', 'rest', 'deposit', 'buy', 'card'].filter(k => s.at[k] == null && (k !== 'rest' || s.at.posted != null)).map(k => ({ name: k, next: { day: s.day, at: Object.fromEntries(Object.entries(Object.assign({}, s.at, { [k]: s.day })).sort()) } }))
    .concat(s.day < DAYS.length - 1 ? [{ name: 'a day passes', next: { day: s.day + 1, at: s.at } }] : []);
  const R = explore({ init: { day: 0, at: {} }, steps, invariant: s => { const X = countsOnce(homeOf(s), { brokerage: s.at.posted == null ? HELD : 0 }, JSON.stringify(s)); return typeof X === 'string' ? X : null; } });
  assert.ok(R.ok, `${R.why} after ${(R.path || []).join(', ')}`);
});

test('in every order of small market moves, new money, a small dividend and the sale leaving in one or two steps, Fidelity’s side ends by itself, once', () => {
  const DIVIDEND = 20, NEW = 600, FIRST = '2026-07-22', dayOf = k => BU.addDays(FIRST, k);
  const homeOf = s => home({ today: dayOf(s.seen.length) }, sale(), ...s.seen.map((v, k) => reads(dayOf(k + 1), v)));
  const steps = s => {
    if (s.seen.length >= 5) return [];
    const go = (name, c) => { const n = Object.assign({}, s, c); n.seen = s.seen.concat(r2((n.left ? n.left + n.noise : 0) + n.extra)); return { name, next: n }; };
    return [...(s.left ? [] : [go('no news', {})]), ...(s.left ? [go('up 1.5%', { noise: s.noise + HELD * 0.015 }), go('down 1.5%', { noise: s.noise - HELD * 0.015 }), go('all of it leaves', { left: 0 })] : []), ...(s.left === HELD ? [go('part of it leaves', { left: 2000 })] : []),
      ...(s.paid ? [] : [go('a small dividend', { extra: s.extra + DIVIDEND, paid: true })]), ...(s.more ? [] : [go('new money', { extra: s.extra + NEW, more: true })])];
  };
  const invariant = s => {
    const H = homeOf(s), X = worth(stateOf(H).S), off = r2(X.latest - bankOf(H) - ROTH - s.extra);
    if (s.left ? Math.abs(off) > DIVIDEND : off !== 0) return `net worth is ${off} off: ${s.seen.join(', ')}`;
    return !!X.note === !!s.left ? null : 'the note is wrong';
  };
  const R = explore({ init: { left: HELD, noise: 0, extra: 0, paid: false, more: false, seen: [] }, steps, invariant });
  assert.ok(R.ok, `${R.why} after ${(R.path || []).join(', ')}`);
  assert.ok(R.states > 1000, `${R.states} states`);
});
