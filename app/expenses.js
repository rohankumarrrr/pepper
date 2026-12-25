(function () {
'use strict';
const X = window.Expenses;
const BK = window.Blocks;
const KIND_LOOK = { trip: ['plane', 'var(--c-trip)'], project: ['hammer', 'var(--c-project)'], envelope: ['mail', 'var(--c-envelope)'] };
const NAME_ICON = [[/hallowe|spooky/i, 'ghost'], [/christmas|gift|birthday|holiday/i, 'gift'], [/san francisco|new york|nyc|chicago|city|seattle|boston/i, 'city'], [/beach|bali|hawaii|mexico|island|cancun/i, 'sun'], [/studio|office|apartment|room|home|house|move/i, 'home'], [/graduat|campus|school/i, 'grad']];
const expAuto = E => { const k = KIND_LOOK[E.kind] || ['tag', 'var(--c-other)'], n = NAME_ICON.find(([re]) => re.test(E.name || '')); return { icon: n ? n[1] : k[0], hue: k[1] }; };
const expLook = E => (BK.hasIcon(E.icon) ? { icon: E.icon, hue: expAuto(E).hue } : expAuto(E));
const PART_LOOK = [[/flight|plane|airfare|air ?line/i, 'plane', 'var(--c-commute)'], [/lodg|hotel|airbnb|stay|hostel/i, 'bed', 'var(--c-nightlife)'], [/food|eat|meal|restaurant|groceries|drink/i, 'utensils', 'var(--c-restaurants)'],
  [/getting around|transport|uber|lyft|train|taxi|car|rental|gas/i, 'train', 'var(--c-gym)'], [/things to do|activit|ticket|tour|show|concert|museum/i, 'ticket', 'var(--c-events)'], [/insur|visa|passport/i, 'shield', 'var(--c-rent)'],
  [/desk|table|chair|furniture|shel/i, 'box', 'var(--c-gas)'], [/monitor|screen|keyboard|mouse|cable|lamp|bulb|light|tech/i, 'zap', 'var(--c-subscriptions)'], [/paint|suppl|tool/i, 'hammer', 'var(--c-project)'], [/plant/i, 'sprout', 'var(--c-groceries)'],
  [/poster|frame|art|decor/i, 'tag', 'var(--c-clothes)'], [/costume|outfit|cloth/i, 'bag', 'var(--c-clothes)'], [/gift|present/i, 'gift', 'var(--c-events)']];
const autoLook = it => { const m = PART_LOOK.find(([re]) => re.test(it.name || '')); return { icon: m ? m[1] : 'tag', hue: m ? m[2] : 'var(--c-other)' }; };
const partLook = it => (BK.hasIcon(it.icon) ? { icon: it.icon, hue: BK.pickHue(it.icon) } : autoLook(it));
const { esc, usd } = window.Kit;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dLabel = d => (d ? `${MONTHS[+d.slice(5, 7) - 1]} ${+d.slice(8, 10)}` : '');
const whole = v => usd(Math.round(v), 0);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const slug = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'expense';

let CTX = null;
const UI = { id: null, doc: null, base: null, open: {}, edit: {}, buying: null, notesEdit: false, saving: false, dirty: false, kind: 'trip',
  found: {} };

const x = () => UI.doc.plan;

const isFirm = it => it.stage === 'bought' || it.stage === 'picked';
const isDone = it => it.stage === 'bought' || it.stage === 'have';

function nextStep(E, S, today = CTX.today) {
  const open = S.items.filter(it => !isDone(it));
  const book = open.filter(it => it.bookBy).sort((a, b) => (a.bookBy < b.bookBy ? -1 : 1))[0];
  const nm = it => esc(it.name || 'an item');
  if (book) return { it: book, label: `Book ${book.name || 'it'}`, text: `book ${nm(book)} by ${dLabel(book.bookBy)}${book.bookBy < today ? ', which has passed' : ''}.` };
  const ready = open.filter(it => it.stage === 'options').sort((a, b) => b.amount - a.amount)[0];
  if (ready) return { it: ready, label: `Pick ${ready.name || 'one'}`, text: ready.options.length === 1 ? `pick the ${exact(ready.range ? ready.range.low : 0)} option for ${nm(ready)}, or add more to compare.` : `pick one of ${plural(ready.options.length, 'option')} for ${nm(ready)}${ready.range ? ` (${whole(ready.range.low)}–${whole(ready.range.high)})` : ''}.` };
  const guess = open.filter(it => !isFirm(it) && it.amount > 0).sort((a, b) => b.amount - a.amount)[0];
  if (guess) return { it: guess, label: guess.stage === 'options' ? `Pick ${guess.name || 'one'}` : `Firm up ${guess.name || 'a part'}`,
    text: guess.stage === 'options' && guess.range ? `pick one of ${plural(guess.options.length, 'option')} for ${nm(guess)} (${whole(guess.range.low)}–${whole(guess.range.high)}).` : `firm up ${nm(guess)}, a ${whole(guess.base)} guess.` };
  const picked = open.filter(it => it.stage === 'picked').sort((a, b) => ((a.payDate || '') < (b.payDate || '') ? -1 : 1))[0];
  if (picked) return { it: picked, label: `Mark ${picked.name || 'it'} bought`, buy: true, text: `mark ${nm(picked)} bought once it’s paid.` };
  return null;
}

const exact = v => usd(v, Math.round(v * 100) % 100 ? 2 : 0);

function rewardsNow(E, C = CTX, id = C && C.id) {
  const R = C.rewards;
  if (!R || !window.Rewards) return null;
  const list = (C.list || []).filter(x => x.id !== id).concat([{ id, name: E.name, archived: !!E.archived, covers: X.coversOf(E) }]);
  try { return window.Rewards.estimate({ doc: R.doc, rows: R.rows, accounts: R.accounts, expenses: list, today: C.today }); } catch (e) { return null; }
}
const coverName = (est, from) => { const c = ((est && est.credits) || []).find(z => 'credit:' + z.id === from), p = ((est && est.programs) || []).find(z => z.id === from); return c ? c.name : p ? p.name : from; };

window.PlannedPage = { look: expLook, expAuto, partLook, autoLook, nextStep, rewardsNow, coverName, slug };
})();
