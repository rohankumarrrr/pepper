(function () {
'use strict';

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
async function read(key) {
  const r = await fetch('/api/data/' + key, { cache: 'no-store' });
  if (!r.ok) throw new Error(`${key}: ${r.status}`);
  return r.json();
}
async function write(row, key) {
  for (let attempt = 0; attempt < 2; attempt++) {
    let doc = await read('budgets/txn-overrides').catch(() => { throw new Error('Couldn’t save that. Try again.'); });
    if (!doc || typeof doc.overrides !== 'object' || !doc.overrides) doc = { note: 'One transaction\'s category, as you filed it.', overrides: {} };
    doc.overrides[row.id] = { key, was: row.key || 'uncategorized', name: row.name, date: row.date, amount: row.amount, setOn: today(), by: 'you' };
    const r = await fetch('/api/data/budgets/txn-overrides', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(doc, null, 2) });
    if (r.ok) return (await r.json().catch(() => ({}))).at;
  }
  throw new Error('Couldn’t save that. Try again.');
}
let saving = Promise.resolve(), open = 0;
const save = (row, key) => {
  open++;
  const next = saving.then(() => write(row, key)).finally(() => { open--; }).then(at => { if (window.ReviewCard.onSaved) window.ReviewCard.onSaved(at); });
  saving = next.catch(() => {});
  return next;
};

window.ReviewCard = { save, saving: () => open > 0 };
})();
