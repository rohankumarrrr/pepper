(function () {
'use strict';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayOf = iso => { const d = new Date(iso); return `${MONTHS[d.getMonth()]} ${d.getDate()}`; };
function ago(iso, now) {
  if (!iso) return null;
  const t = typeof iso === 'number' ? iso : Date.parse(String(iso).length === 10 ? iso + 'T12:00:00' : iso), m = Math.round(((now || Date.now()) - t) / 60000);
  if (!isFinite(m)) return null;
  if (m < 2) return 'just now';
  if (m < 60) return `${m} minutes ago`;
  if (m < 36 * 60) { const h = Math.round(m / 60); return `${h} hour${h === 1 ? '' : 's'} ago`; }
  return dayOf(t);
}
async function post(path, body) {
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  return Object.assign({ status: r.status }, j);
}

let script = null;
const plaidScript = () => script || (script = new Promise((res, rej) => {
  if (window.Plaid) return res();
  const s = document.createElement('script');
  s.src = 'https://cdn.plaid.com/link/v2/stable/link-initialize.js';
  s.onload = () => res(); s.onerror = () => { script = null; rej(new Error('Plaid’s window couldn’t load. Check your connection and try again.')); };
  document.head.appendChild(s);
}));
async function openPlaid(o) {
  const t = await post('/api/connections/link', o);
  if (!t.ok || !t.token) throw new Error(t.message || 'Plaid wouldn’t open its window.');
  await plaidScript();
  return new Promise(resolve => {
    window.Plaid.create({ token: t.token,
      onSuccess: (publicToken, meta) => resolve({ done: true, publicToken, institution: meta && meta.institution ? { institution_id: meta.institution.institution_id, name: meta.institution.name } : null }),
      onExit: (err, meta) => resolve({ done: false, error: err || null, status: meta && meta.status }),
    }).open();
  });
}

const clock = iso => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
function simplefinRead(r, name) {
  if (r.asked) return (r.errors || []).length ? `SimpleFIN answered with a problem: ${r.errors.join(' ')}` : `Read SimpleFIN just now. It has what ${name} last sent it; the bank’s newest rows can take a day or two to reach it.`;
  if (r.refused === 'locked') return r.errors.join(' ');
  if (r.refused === 'cap') return `SimpleFIN has been asked as often as it allows today, so this is what it last said. Pepper reads it again after ${clock(r.next)}.`;
  return `Pepper read SimpleFIN a few minutes ago, so this is what it last said. It reads it again after ${clock(r.next)}.`;
}
async function simplefinOne(body) {
  try {
    const r = await post('/api/connections/simplefin', body);
    return r.message || (r.ok ? 'Done.' : 'That didn’t work. Try again.');
  } catch (e) { return 'Pepper couldn’t be reached. Try again.'; }
}
const couldntRead = (name, code) => `Pepper couldn’t read all of ${name} (${code}), so some of its figures here can be old or missing. If that goes on, sign in to it again under Connections.`;
async function refreshOne(id, name) {
  try {
    const r = await post('/api/connections/refresh', { id });
    if (!r.ok) return r.message || 'That didn’t work. Try again.';
    if (r.simplefin) return simplefinRead(r, name);
    if (r.unread) return couldntRead(name, r.unread);
    const refused = (r.refused || [])[0];
    if (refused && !(r.asked || []).length) return `Plaid wouldn’t fetch from ${name} on demand (${refused.code}), so this is what Plaid last had${r.added ? `: ${r.added} new` : ', and nothing in it is new'}. Plaid checks the bank itself a few times a day.`;
    return r.added ? `${r.added} new from ${name}.` : `Asked ${name} for anything new. Nothing yet; Pepper looks once more in a minute.`;
  } catch (e) { return 'Pepper couldn’t be reached. Try again.'; }
}
async function linkOne(ask) {
  try {
    const w = await openPlaid(ask);
    if (!w.done) { const e = w.error; return e ? `Plaid couldn’t finish: ${e.display_message || e.error_message || e.error_code || 'it stopped'}. Nothing changed; try again later.` : 'Closed before it finished. Nothing changed.'; }
    const r = await post('/api/connections/linked', ask.id ? { id: ask.id } : { publicToken: w.publicToken, institution: w.institution });
    if (!r.ok) return r.message || 'Plaid finished, but Pepper couldn’t keep the connection. Try again.';
    const did = ask.id ? 'Signed in again' : `${r.institution || 'It'} is connected`;
    if (!r.pulled) return `${did}, but the pull after it failed: ${r.message}`;
    if (r.unread) return ask.id ? couldntRead(r.institution || 'the bank', r.unread) : `${did}, but Pepper couldn’t read all of it yet (${r.unread}).`;
    return ask.id ? `${did}. Its data is up to date.` : `${did}.`;
  } catch (e) { return e.message; }
}

async function disconnectOne(id) {
  try {
    const r = await post('/api/connections/disconnect', { id });
    return r.message || (r.ok ? 'Disconnected.' : 'That didn’t work. Try again.');
  } catch (e) { return 'Pepper couldn’t be reached. Try again.'; }
}

window.ConnectionsCard = { refresh: refreshOne, link: linkOne, simplefin: simplefinOne, disconnect: disconnectOne, ago };
})();
