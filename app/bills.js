(function () {
'use strict';

const FREQ = [['weekly', 'Every week', 52 / 12, 'Weekly'], ['biweekly', 'Every 2 weeks', 26 / 12, 'Every 2 weeks'], ['monthly', 'Every month', 1, 'Monthly'], ['bimonthly', 'Every 2 months', 1 / 2, 'Every 2 months'], ['quarterly', 'Every 3 months', 1 / 3, 'Quarterly'], ['semiannually', 'Twice a year', 1 / 6, 'Twice a year'], ['annually', 'Every year', 1 / 12, 'Yearly']];
const freqOf = f => FREQ.find(x => x[0] === (String(f || 'monthly').toLowerCase() === 'yearly' ? 'annually' : String(f || 'monthly').toLowerCase())) || FREQ[2];
const isDate = d => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
const newId = () => 'b-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

async function read(key) {
  const r = await fetch('/api/data/' + key, { cache: 'no-store' });
  if (!r.ok) throw new Error(`${key}: ${r.status}`);
  return r.json();
}
async function change(fn) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const doc = await read('budgets/bill-list');
    if (!doc || !Array.isArray(doc.bills)) throw new Error('Your bills list isn’t set up yet. Refresh once, then try again.');
    fn(doc);
    const r = await fetch('/api/data/budgets/bill-list', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(doc, null, 2) });
    if (r.ok) return doc;
  }
  throw new Error('Couldn’t save that. Try again.');
}

function clean(v) {
  const name = String(v.name || '').trim(), amount = Math.round(parseFloat(v.amount) * 100) / 100;
  if (!name) return 'Give it a name.';
  if (!(amount > 0)) return 'Give it a price.';
  if (!v.key) return 'Choose its budget line.';
  if (!isDate(v.date)) return 'Say when it’s next due.';
  return { name, amount, key: v.key, frequency: v.frequency, date: v.date };
}
const edit = {
  add: (doc, id, f, labelOf, today) => { doc.bills.push({ id, name: f.name, category: labelOf(f.key), key: f.key, amount: f.amount, amountSetOn: today, frequency: f.frequency, anchor: f.date, merchants: [], addedOn: today }); },
  update: (doc, id, f, was, labelOf, today) => {
    const b = doc.bills.find(x => x.id === id);
    if (!b) throw new Error('That bill is no longer on the list.');
    b.name = f.name; b.frequency = f.frequency;
    if (b.key !== f.key) { b.key = f.key; b.category = labelOf(f.key); }
    if (f.amount !== was.amount) { b.amount = f.amount; b.amountSetOn = today; }
    if (f.date !== was.date) b.anchor = f.date;
  },
  remove: (doc, id) => { doc.bills = doc.bills.filter(x => x.id !== id); },
  take: (doc, id, x, labelOf, today) => { doc.bills.push({ id, name: x.name, category: labelOf(x.key), key: x.key || null, amount: x.amount, frequency: x.frequency, anchor: x.next, merchants: x.merchants || [], addedOn: today }); },
  skip: (doc, x) => { doc.dismissed = [...new Set((doc.dismissed || []).concat(x.merchants || []))]; },
};

window.BillsCard = { FREQ, freqOf, read, change, clean, edit, newId };
})();
