'use strict';
const HELD_DAYS = 60;
function chargesInBalance(card, charges) {
  if (!charges.length) return [];
  if (!(+card.limit > 0) || !(+card.available > 0) || card.current == null) return null;
  const cents = v => Math.round(v * 100), stillPendingAtBank = cents(+card.limit - +card.current - +card.available);
  const held = charges.reduce((a, r) => a + cents(r.amount), 0) - stillPendingAtBank;
  if (held < 0) return null;
  if (!held) return [];
  const reachedFrom = new Map([[0, null]]);
  for (const r of charges) { const c = cents(r.amount); for (const s of [...reachedFrom.keys()]) if (s + c <= held && !reachedFrom.has(s + c)) reachedFrom.set(s + c, [s, r]); }
  if (!reachedFrom.has(held)) return null;
  const rows = [];
  for (let s = held; s; s = reachedFrom.get(s)[0]) rows.push(reachedFrom.get(s)[1]);
  return rows;
}

module.exports = { HELD_DAYS, chargesInBalance };
