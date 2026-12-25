(function () {
'use strict';
const { $, $$, esc, hideTip, optionStyles } = window.Kit;
const T = window.Tax, DE = window.Decision, PS = window.PepperState;
const { mergeDeep, isArchived, kindsFor, payOfOption, payPartsOfOption, vestsOfOption, investOfOption } = PS;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dateLabel = d => { const [y, m, dd] = d.split('-').map(Number); return `${MONTHS[m - 1]} ${dd}, ${y}`; };

// External: Cloudflare Access answers an expired session with a cross-site login redirect, which fetch reports as "Failed to fetch".
const SIGNED_OUT = 'Your sign-in to Pepper ran out. Reload the page to sign in again.';
let signedOut = false;
async function checkSignIn() {
  if (!signedOut) try { signedOut = (await fetch('/api/whoami', { cache: 'no-store', redirect: 'manual' })).type === 'opaqueredirect'; } catch (e) {  }
  if (signedOut) showSignIn();
  return signedOut;
}
async function call(url, opts) {
  try { return await fetch(url, opts); } catch (e) {
    const gaveUp = !!(opts && opts.signal && opts.signal.aborted), out = !gaveUp && await checkSignIn();
    throw Object.assign(new Error(out ? SIGNED_OUT : 'Couldn’t reach Pepper. Check your connection and try again.'), { code: out ? 'signedOut' : 'offline' });
  }
}
async function get(key) {
  const r = await call('/api/data/' + key, { cache: 'no-store' });
  if (!r.ok) throw new Error(`${key}: ${r.status}`);
  return /json/.test(r.headers.get('content-type') || '') ? r.json() : r.text();
}
const held = new window.HubSync.Held(), unwritten = new Map();
let saving = 0, changes = 0, loads = 0, said = ['loading'];
function changed(key) { unwritten.set(key, { failed: null }); setStatus('saving'); }
async function put(key, data, headers) {
  const text = typeof data === 'string', change = unwritten.get(key);
  saving++;
  try {
    const r = await call('/api/data/' + key, { method: 'PUT', body: text ? data : JSON.stringify(data, null, 2), headers: Object.assign({ 'content-type': text ? 'text/markdown' : 'application/json' }, headers || {}) });
    if (r.status === 409) { scheduleReload(); const e = new Error('conflict'); e.code = 'conflict'; throw e; }
    if (!r.ok) throw new Error('Save failed: ' + r.status);
    if (unwritten.get(key) === change) unwritten.delete(key);
    const out = await r.json();
    saveLanded(out.at);
    return out;
  } catch (e) { if (change) change.failed = e.code === 'conflict' ? 'conflict' : 'error'; throw e; }
  finally { saving--; }
}
function saveLanded(at) { held.hear(at); if (held.due()) catchUpSoon(); }
if (window.ReviewCard) window.ReviewCard.onSaved = saveLanded;

const S = {
  decisions: [], plans: {}, planDocs: {}, models: {}, me: {}, accounts: { accounts: [], buckets: {} }, balances: [], netWorth: [],
  actuals: [], catMap: { categories: [], buckets: {} }, periods: { plan: { periods: [] } }, daily: [], taxYears: [], tax: {}, lastImport: null,
  view: 'home', taxYear: null,
  get today() { return todayStr(); },
};

function statusNow() {
  const [s, text] = said, left = [...unwritten.values()], failed = left.find(x => x.failed);
  if (!/^(saved|ready)$/.test(s)) return said;
  return failed ? [failed.failed] : left.length ? ['saving'] : loads ? ['loading'] : [s, text];
}
function setStatus(s, text, stillTrue) {
  if (s === 'saving') changes++;
  said = [s, text, stillTrue];
  showStatus();
}
function showStatus() {
  const el = $('#save-status'), [s, text] = statusNow();
  el.dataset.s = s;
  el.dataset.said = text || { loading: 'Loading…', saved: 'All changes saved', saving: 'Saving…', error: 'Couldn’t save. Try again.', conflict: 'Changed elsewhere. Reload to continue.', ready: 'Up to date' }[s] || s;
  syncNote();
}

function styleModel(id) {
  const d = S.decisions.find(x => x.id === id), M = S.models[id];
  if (M.error) { M.styles = optionStyles(M.options = (d.options && d.options.length ? d.options : M.options).map(o => Object.assign({}, o))); return; }
  if (M.flow) {
    const options = Object.entries(M.defaults.paths || {}).map(([key, P]) => ({ key, name: P.name, color: P.color }));
    M.styles = optionStyles(options);
    M.options = options.map(o => Object.assign(o, { mark: M.styles[o.key].mark, color: M.styles[o.key].color }));
    return;
  }
  const reg = Object.fromEntries((d.options || []).map(o => [o.key, o])), keys = M.options.map(o => o.key);
  M.options = keys.map(k => Object.assign({ key: k, name: M.shared.options[k].name, color: M.shared.options[k].color, logo: M.shared.options[k].logo }, reg[k] || {}));
  M.styles = optionStyles(M.options);
  for (const o of M.options) o.mark = M.styles[o.key].mark;
  const fullYear = O => { const p = DE.parseD(O.start); return p.y + (p.m > 1 || p.d > 15 ? 1 : 0); };
  M.year = Math.min(M.horizon, Math.max(...keys.map(k => fullYear(M.shared.options[k]))));
  M.withOptions = keys.filter(k => (M.shared.options[k].equity || {}).kind === 'options').map(k => M.shared.options[k].name);
}
function simulateDecision(id) {
  if (S.models[id].flow) return;
  PS.simulateDecision(S, id);
  styleModel(id);
}
function costSources() {
  const out = [], bd = baseDecision();
  for (const d of S.decisions.filter(x => !isArchived(x))) {
    const M = S.models[d.id];
    if (!M || M.flow || M.error) continue;
    for (const [key, O] of Object.entries((M && M.shared && M.shared.options) || {})) out.push({
      id: `decision:${d.id}:${key}`, decision: d.id, option: key, name: O.name, title: d.title, base: (d.decided || d.base) === key, start: O.start,
      onPlan: !!bd && bd.id === d.id && (d.decided || d.base) === key,
      profileOf: (kind, y) => DE.costsFor(M.shared, key, kind, y).prof, kindOf: kindsFor(O), payOf: payOfOption(M, key), payParts: payPartsOfOption(M, key),
      vests: vestsOfOption(M, key), investOf: investOfOption(M, key),
    });
  }
  return out;
}

function refreshPlannedPeriods() {
  const doc = S.periods, changed = PS.settle(S, simulateDecision);
  if (!changed) return;
  const base = doc.savedAt;
  doc.savedAt = new Date().toISOString();
  put('budgets/periods', { savedAt: doc.savedAt, plan: Object.assign({}, doc.plan, { periods: changed }) }, base ? { 'if-match': base } : {}).catch(() => {});
}

const baseDecision = () => PS.baseDecision(S);

function buildTabs() {
  const row = $('#tb-row');
  if (!row) return;
  row.innerHTML = '<span class="tb-lens" id="tb-lens" aria-hidden="true"></span>' + $$('.side .nv[data-page]').map(a => {
    const k = a.dataset.page, svg = a.querySelector('svg'), count = a.querySelector('.count');
    const label = Array.from(a.childNodes || []).filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim();
    return `<a href="#${k}" data-tab="${k}">${svg ? svg.outerHTML.replace('class="i16"', 'class="i24"') : ''}<span class="tb-l">${esc(label)}</span>${count ? `<span class="${count.className}" id="${count.id}-tab" hidden></span>` : ''}</a>`;
  }).join('');
  row.addEventListener('scroll', fadeTabs, { passive: true });
  for (const a of $$(SIM_OPENERS)) {
    a.setAttribute('aria-haspopup', 'dialog');
    a.setAttribute('aria-expanded', 'false');
    a.addEventListener('click', e => { e.preventDefault(); if (simPop) closeSimPop(); else openSimPop(a); });
  }
  row.addEventListener('click', e => {
    const a = e.target.closest && e.target.closest('a[data-tab]');
    if (a && !e.defaultPrevented && a.getAttribute('href') === location.hash) window.UI.scrollTo(0, true);
  });
  const scrim = $('#sim-pop-scrim');
  if (scrim) scrim.addEventListener('click', () => closeSimPop());
  fadeTabs();
}
const SIM_OPENERS = '.side .nv[data-page="simulations"], #tb-row a[data-tab="simulations"]';
let simPop = null, simFrom = null;
function openSimPop(from) {
  const [, arg, sub] = (location.hash || '').slice(1).split('/');
  simFrom = from || null;
  simPop = document.createElement('section');
  simPop.id = 'sim-pop';
  simPop.className = 'sim-pop gpanel';
  simPop.setAttribute('role', 'dialog');
  simPop.setAttribute('aria-label', 'Simulations');
  simPop.innerHTML = `<div class="sim-pop-h"><h2>Simulations</h2></div><div class="sim-pop-b">${window.Pages.simulations.menu(pageCtx(arg ? decodeURIComponent(arg) : null, sub ? decodeURIComponent(sub) : null))}</div>`;
  simPop.addEventListener('click', e => { if (e.target.closest && e.target.closest('a[href]')) setTimeout(closeSimPop, 0); });
  $('.app').appendChild(simPop);
  const link = $('.side .nv[data-page="simulations"]').getBoundingClientRect();
  simPop.style.setProperty('--at', `${Math.max(8, Math.min(link.top - 12, window.innerHeight - simPop.offsetHeight - 8))}px`);
  const first = simPop.querySelector('.simi[aria-current]') || simPop.querySelector('.simi');
  if (from && first) first.focus({ preventScroll: true });
  const scrim = $('#sim-pop-scrim');
  if (scrim) scrim.hidden = false;
  $$(SIM_OPENERS).forEach(a => a.setAttribute('aria-expanded', 'true'));
}
function closeSimPop() {
  if (!simPop) return;
  const held = simPop.contains(document.activeElement);
  simPop.remove();
  simPop = null;
  if (held && simFrom) simFrom.focus({ preventScroll: true });
  const scrim = $('#sim-pop-scrim');
  if (scrim) scrim.hidden = true;
  $$(SIM_OPENERS).forEach(a => a.setAttribute('aria-expanded', 'false'));
}
document.addEventListener('keydown', e => { if (e.key === 'Escape' && simPop) { e.preventDefault(); closeSimPop(); } });
function fadeTabs() {
  const row = $('#tb-row');
  if (!row || !row.toggleAttribute) return;
  const more = row.scrollWidth > row.clientWidth + 1;
  row.toggleAttribute('data-more-start', more && row.scrollLeft > 2);
  row.toggleAttribute('data-more-end', more && row.scrollLeft + row.clientWidth < row.scrollWidth - 2);
}
function showTab(smooth) {
  const row = $('#tb-row'), cur = row && row.querySelector('a[aria-current]');
  if (window.Motion) { window.Motion.lens($('#tb-lens'), cur); window.Motion.lens($('#side-lens'), $('.side .nv[aria-current]')); }
  if (!cur || !row.scrollTo || !(row.scrollWidth > row.clientWidth)) return;
  const left = cur.offsetLeft - (row.clientWidth - cur.offsetWidth) / 2;
  row.scrollTo({ left: Math.max(0, left), behavior: smooth ? 'smooth' : 'auto' });
}
const TYPED = 'input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="file"]):not([type="button"]), textarea, [contenteditable="true"]';
let typingT = 0;
document.addEventListener('focusin', e => { if (e.target && e.target.matches && e.target.matches(TYPED)) { clearTimeout(typingT); document.documentElement.setAttribute('data-typing', ''); } });
document.addEventListener('focusout', e => { if (e.target && e.target.matches && e.target.matches(TYPED)) typingT = setTimeout(() => document.documentElement.removeAttribute('data-typing'), 120); });

async function boot() {
  buildTabs();
  pullToRefresh();
  setStatus('loading');
  await loadAll();
  setStatus('ready');
  readWaiting();
  connectLive();
  autoPull();
  syncTaxEvents();
}
async function readHub() {
  const early = window.pepperHub;
  window.pepperHub = null;
  const r = (early && (await early.catch(() => null))) || (await call('/api/hub', { cache: 'no-store' }));
  if (!r.ok) throw new Error(`Pepper's data: ${r.status}`);
  return inThisMode(await r.json());
}
function inThisMode(answer) {
  if (!!answer.demo === window.Kit.demo.on) return answer;
  location.reload();
  throw new Error(`Demo mode was turned ${answer.demo ? 'on' : 'off'} in another window`);
}
const ANSWER_MS = 20000, BODY_MS = 120000;
async function askHub(query) {
  const stop = new AbortController();
  let t = setTimeout(() => stop.abort(), ANSWER_MS);
  try {
    const r = await call('/api/hub' + query, { cache: 'no-store', signal: stop.signal });
    clearTimeout(t);
    t = setTimeout(() => stop.abort(), BODY_MS);
    if (!r.ok) throw new Error(`Pepper's data: ${r.status}`);
    return inThisMode(await r.json().catch(() => { throw new Error('The answer was cut off'); }));
  } finally { clearTimeout(t); }
}
async function readLatest() {
  const asked = held.ask();
  try { if (!held.take(held.payload ? await askHub(asked.query) : await readHub())) held.take(await askHub('')); } catch (e) { asked.failed(); throw e; }
}
let turn = Promise.resolve();
const inTurn = job => { const mine = turn.then(job); turn = mine.catch(() => {}); return mine; };
async function loadAll() {
  const before = changes;
  try {
    await reading(async () => { await readLatest(); draw(() => editWaits() || changes !== before); });
    synced();
    if (held.due()) catchUpSoon();
  } catch (e) { if (S.syncedAt && held.due()) missed(e); throw e; }
}
async function reading(job, quiet) {
  if (!quiet) { loads++; showStatus(); }
  try { await inTurn(job); } finally { if (!quiet) { loads--; showStatus(); } }
}
function draw(unless) {
  if (unless()) return;
  rebuild(held.fresh());
  held.drew();
  S.day = todayStr();
  route();
}
function rebuild(H) {
  const docs = H.docs;
  S.hubDocs = docs;
  for (const d of docs.decisions) {
    const def = docs[`decision/${d.id}`] || {}, doc = docs[`plan/${d.id}`];
    S.planDocs[d.id] = def.type === 'cashflow' && !(doc && doc.plan) ? { savedAt: null, plan: {} } : doc;
  }
  PS.load(S, PS.fromHub(H));
  redoTaxEdits();
  if (S.invError) console.error('Investments', S.invError);
  for (const d of S.decisions) {
    styleModel(d.id);
    if (S.models[d.id].error) console.error(d.id, S.models[d.id].error);
  }
  refreshPlannedPeriods();
  syncNote();
}

let refreshingNow = false;
const timeLabel = iso => { const d = new Date(iso); return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`; };
function agoLabel(iso) {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  if (min < 24 * 60) return `${Math.round(min / 60)} hr ago`;
  return timeLabel(iso);
}
const HEARD_MS = 60000;
let heardAt = null, unanswered = false, asking = 0, askedAt = Date.now();
function heard() { heardAt = Date.now(); unanswered = false; }
function figures() {
  const age = window.Overview.figuresAge(S.pulls, { now: Date.now(), importedAt: S.lastImport && S.lastImport.importedAt });
  if (!age || !age.old || S.figuresOld || Date.now() - heardAt < HEARD_MS) return age;
  return Object.assign({}, age, { old: false, unsure: true, detail: age.failing ? age.detail : null });
}
const oldBanks = () => (S.needs ? [] : window.Overview.unreadBanks(S.connections, { now: Date.now() }).filter(b => b.old));
const unsure = () => heardAt === null || !!(figures() || {}).unsure;
async function askServer(how) {
  const stop = new AbortController(), t = setTimeout(() => stop.abort(), ANSWER_MS);
  asking++; askedAt = Date.now();
  try {
    const r = await fetch('/api/refresh', Object.assign({ cache: 'no-store', signal: stop.signal }, how)), o = await r.json();
    if (!r.ok) throw new Error(`Pepper's last pull: ${r.status}`);
    heard(); hearPulls(o.pulls); setNeeds(o.needs || null);
  } catch (e) { unanswered = true; checkSignIn(); }
  finally { clearTimeout(t); asking--; syncNote(); if (timePassed()) catchUpSoon(0); }
}
const autoPull = () => askServer({ method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"auto":true}' });
function askAgain() {
  if (asking || signedOut || !S.day || document.visibilityState === 'hidden' || !(S.figuresOld || unsure())) return;
  if (Date.now() - Math.max(askedAt, heardAt || 0) >= (S.figuresOld ? ASK_EVERY_MS : HEARD_MS)) askServer({});
}
const refreshedAt = () => { const age = figures(); return age ? age.since : heardAt === null ? null : (S.lastImport && S.lastImport.importedAt) || null; };
const pullTrouble = () => { const age = figures(); return S.figuresOld ? null : age && age.failing ? `${age.title}. ${age.detail}` : S.pullError; };
function hearPulls(pulls, message) {
  if (pulls && S.pulls && (pulls.triedAt || '') < (S.pulls.triedAt || '')) return;
  if (pulls !== undefined) { S.pulls = pulls; S.checkedAt = pulls && pulls.goodAt ? Date.parse(pulls.goodAt) : null; }
  S.pullError = pulls ? pulls.message : message || null;
}
function showOld(age) {
  const said = age && age.old && !signedOut ? `${age.title}. ${age.why}` : null;
  let bar = $('#old-bar');
  S.figuresOld = !!said;
  if (!said) { if (bar) bar.remove(); return; }
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'old-bar'; bar.className = 'update-bar'; bar.setAttribute('role', 'status');
    $('#main').prepend(bar);
  }
  if (bar.dataset.said === said) return;
  bar.dataset.said = said;
  bar.innerHTML = `<span>${esc(said)}</span><button type="button" class="btn sm pri" data-refresh>Refresh</button>`;
}
function syncNote() {
  askAgain();
  const age = figures(), old = age && age.old ? `${age.title}. ${age.detail} ` : '', doubt = !unsure() ? '' : unanswered ? 'unknown' : 'asking';
  const unknown = doubt === 'unknown' ? 'Pepper couldn’t find out when it last read your banks, so these figures may be old. It keeps trying. ' : '';
  showOld(age);
  const refused = old ? [] : oldBanks(), notRead = refused.map(b => `${b.title}. `).join('');
  const li = S.lastImport, checked = S.checkedAt && (!li || !li.importedAt || S.checkedAt > Date.parse(li.importedAt)) ? new Date(S.checkedAt).toISOString() : null;
  const never = S.needs ? 'No banks connected yet' : 'Not refreshed yet';
  const t = li && li.importedAt ? `Last new data ${timeLabel(li.importedAt)}${checked ? `; checked your banks ${timeLabel(checked)}` : ''}${li.coverage && li.coverage.transactionsThrough ? `; transactions through ${dateLabel(li.coverage.transactionsThrough)}` : ''}. Pepper checks when you open it and every 30 minutes, reading what Plaid last fetched from your banks; Refresh asks them for anything newer.` : never;
  const behind = S.behind ? `Pepper couldn’t load its latest changes (${S.behind.replace(/\.$/, '')}). It keeps trying. ` : '';
  $$('[data-refresh]').forEach(b => { b.title = behind + old + unknown + notRead + t; });
  const st = $('#save-status'), n = $('#sync-note');
  const sync = st && /^(ready|saved)$/.test(st.dataset.s) ? (behind || old ? 'behind' : doubt ? doubt : S.pullError && !S.pulling ? 'failed' : notRead ? 'behind' : S.pulling ? '' : S.needs ? 'offline' : '') : '';
  if (st) {
    if (sync) st.dataset.sync = sync; else delete st.dataset.sync;
    const words = sync === 'behind' && !behind && !old && st.dataset.s === 'saved' ? st.dataset.said : 'Not up to date';
    const said = sync === 'behind' ? words : sync === 'asking' ? 'Checking…' : sync === 'unknown' ? 'Can’t check now' : sync === 'failed' ? 'Check failed' : sync === 'offline' ? 'No banks yet' : st.dataset.said || st.textContent;
    if (st.textContent !== said) st.textContent = said;
  }
  const at = refreshedAt(), when = at ? agoLabel(at) : null;
  $$('[data-refreshed]').forEach(e => { e.textContent = at ? timeLabel(at) : '…'; });
  if (!n) return;
  const refusedCount = refused.reduce((a, b) => a + (b.banks || [b.bank]).length, 0);
  n.textContent = behind ? `Trying again · as of ${agoLabel(S.syncedAt)}` : S.pulling ? 'Checking your banks…'
    : old ? `As of ${agoLabel(age.since)}`
    : doubt ? (doubt === 'asking' ? 'Checking when your banks were last read…' : `Can’t check now${when ? ` · as of ${when}` : ''}`)
    : S.pullError ? (sync ? (when ? `As of ${when}` : never) : 'Refresh failed')
    : notRead ? (refusedCount > 1 ? `${refusedCount} banks not read` : `${refused[0].bank} ${refused[0].since ? `as of ${agoLabel(refused[0].since)}` : 'not read'}`)
    : when ? `Refreshed ${when}` : never;
  n.title = behind ? behind + t : old ? old + t : unknown ? unknown + t : S.pullError ? `Refresh failed: ${S.pullError.replace(/\.?$/, '.')} ${t}` : notRead + t;
  if (st) st.title = sync ? n.title : '';
}
setInterval(syncNote, 60000);

let liveLastInput = 0, catchUpT = null, misses = 0;
['input', 'keydown', 'pointerdown'].forEach(t => addEventListener(t, () => { liveLastInput = Date.now(); }, true));
const IN_A_FIELD_MS = 60000, JUST_PRESSED_MS = 3000;
const busyTyping = () => { const a = document.activeElement; return !!a && a.matches('input, textarea, select, [contenteditable="true"]') && Date.now() - liveLastInput < (a.matches(`${TYPED}, select`) ? IN_A_FIELD_MS : JUST_PRESSED_MS); };
const BURST_MS = 60, BUSY_MS = 400, RETRY_MS = 1000, RETRY_MAX_MS = 60000, MISSES_FOR_BAR = 3;
function catchUpSoon(ms) { clearTimeout(catchUpT); catchUpT = setTimeout(() => catchUp(), ms === undefined ? BURST_MS : ms); }
const editWaits = () => [...unwritten.values()].some(x => !x.failed);
const filing = () => !!window.ReviewCard && window.ReviewCard.saving();
const busy = () => busyTyping() || refreshingNow || saving > 0 || filing() || editWaits() || $('#save-status').dataset.s === 'saving';
const newDay = () => !!S.day && S.day !== todayStr();
const whatIsOld = () => [S.figuresOld ? 'figures' : '', ...oldBanks().map(b => b.id)].join();
const timePassed = () => newDay() || (!!S.day && S.shownOld !== whatIsOld());
const due = () => held.due() || timePassed();
async function catchUp(quiet) {
  if (document.visibilityState === 'hidden' || !due()) return;
  if (busy()) { catchUpSoon(BUSY_MS); return; }
  const turned = newDay(), before = changes;
  try {
    await reading(async () => {
      if (!due()) return;
      await readLatest();
      if (held.undrawn || timePassed()) draw(() => busy() || changes !== before);
      synced();
    }, quiet);
  } catch (e) {
    if (due()) missed(e); else { synced(); console.error(e); }
    return;
  }
  if (due()) catchUpSoon(busy() ? BUSY_MS : BURST_MS);
  else if (turned) autoPull();
}
function scheduleReload() { held.doubt(); catchUpSoon(); }
function synced() {
  S.syncedAt = Date.now(); misses = 0;
  if (!S.behind) return;
  S.behind = null;
  const bar = $('#behind-bar');
  if (bar) bar.remove();
  syncNote();
}
function missed(e) {
  S.behind = e.message; misses++;
  syncNote();
  if (misses >= MISSES_FOR_BAR) showBehind();
  if (e.code !== 'signedOut') catchUpSoon(Math.min(RETRY_MS * 2 ** (misses - 1), RETRY_MAX_MS));
}
function showBehind() {
  if (signedOut || $('#behind-bar')) return;
  const bar = document.createElement('div');
  bar.id = 'behind-bar'; bar.className = 'update-bar'; bar.setAttribute('role', 'status');
  bar.innerHTML = '<span>Pepper couldn’t load its latest changes, so this page may be out of date.</span><button type="button" class="btn sm pri">Try again</button>';
  bar.querySelector('button').addEventListener('click', () => catchUpSoon(0));
  $('#main').prepend(bar);
}
function showUpdate() {
  if ($('#update-bar')) return;
  const bar = document.createElement('div');
  bar.id = 'update-bar'; bar.className = 'update-bar'; bar.setAttribute('role', 'status');
  bar.innerHTML = '<span>Pepper has been updated.</span><button type="button" class="btn sm pri">Reload</button>';
  bar.querySelector('button').addEventListener('click', () => location.reload());
  $('#main').prepend(bar);
}
function showSignIn() {
  if ($('#signin-bar')) return;
  const bar = document.createElement('div');
  bar.id = 'signin-bar'; bar.className = 'update-bar'; bar.setAttribute('role', 'alert');
  bar.innerHTML = '<span>Your sign-in to Pepper ran out, so this page can’t load or save.</span><button type="button" class="btn sm pri">Sign in again</button>';
  bar.querySelector('button').addEventListener('click', () => location.reload());
  $('#main').prepend(bar);
}
const PING_MS = 20000, PONG_MS = 10000, UNCONFIRMED_MS = 30000, ASK_EVERY_MS = 180000;
let ping = () => {};
setInterval(() => {
  if (document.visibilityState === 'hidden') return;
  ping();
  if (!misses && Date.now() - S.syncedAt >= ASK_EVERY_MS) { held.doubt(); catchUp(true); }
  if (S.figuresOld || unsure()) syncNote();
}, PING_MS);
function connectLive() {
  let retry = 500;
  (function open() {
    let ws, opened = false, over = false, pongT = null;
    const closed = () => {
      if (over) return;
      over = true; S.live = false; clearTimeout(pongT);
      if (!opened) { checkSignIn(); if (!misses && Date.now() - S.syncedAt > UNCONFIRMED_MS) scheduleReload(); }
      setTimeout(open, retry = Math.min(retry * 2, 10000));
    };
    const confirmed = () => { if (held.due()) catchUpSoon(); else synced(); };
    try { ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/__live`); } catch (e) { return; }
    ws.onopen = () => { retry = 500; opened = true; S.live = true; };
    ping = () => { if (!opened || over) return; ws.send('ping'); clearTimeout(pongT); pongT = setTimeout(() => { closed(); ws.close(); }, PONG_MS); };
    ws.onmessage = e => {
      if (over) return;
      clearTimeout(pongT);
      if (e.data === 'pong') return;
      let m; try { m = JSON.parse(e.data); } catch (err) { return; }
      if (m.t === 'hello') {
        heard(); hearPulls(m.pulls); S.pulling = !!m.running; syncNote();
        if (m.version) { if (!S.version) S.version = m.version; else if (m.version !== S.version) showUpdate(); }
        held.hear(m.at, m.version); confirmed();
      }
      if (m.t === 'pull') {
        S.pulling = m.state === 'running';
        if (m.pulls) heard();
        hearPulls(m.pulls, m.message);
        syncNote();
        if (m.state !== 'running') { held.hear(m.at); confirmed(); }
      }
      if (m.t === 'data') {
        if ((m.keys || []).includes('agent-writes')) readWaiting();
        held.hear(m.at); confirmed();
      }
    };
    ws.onclose = closed;
  })();
}
function setNeeds(needs) {
  if (S.needs === needs) return;
  S.needs = needs;
  syncNote();
  if (S.day && !busyTyping() && ['home', 'setup', 'accounts'].includes(S.view)) route();
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { autoPull(); syncNote(); checkNow(); } });
function checkNow() { held.doubt(); catchUpSoon(0); }
addEventListener('online', checkNow);
addEventListener('pageshow', e => { if (e.persisted) checkNow(); });
setInterval(() => { if (timePassed()) catchUpSoon(0); }, 60 * 1000);
async function refreshBanks() {
  if (refreshingNow) return;
  refreshingNow = true;
  $$('[data-refresh]').forEach(b => { b.disabled = true; b.setAttribute('aria-busy', 'true'); });
  setStatus('saving', 'Refreshing…');
  try {
    const r = await call('/api/refresh', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    const out = await r.json().catch(() => ({}));
    if ('pulls' in out) { heard(); hearPulls(out.pulls); }
    if (out.error === 'not_set_up') { setNeeds(out.needs); setStatus('ready'); location.hash = 'setup'; return; }
    if (!r.ok) throw new Error(out.error === 'running' ? 'A refresh is already running.' : out.message || `Refresh failed (${r.status}).`);
    await loadAll();
    if (S.pullError) throw new Error(`${S.pullError.replace(/\.?$/, '.')} ${figures() ? figures().title : 'Nothing new came in'}.`);
    const odd = (out.notes || []).filter(n => /doesn.t know|doesn.t have|needs attention|no connection has|more than one|no line of their own/.test(n));
    const banks = out.banks || null, refused = banks && banks.refused.length && !banks.asked.length ? banks.refused[0] : null;
    setStatus(odd.length ? 'error' : 'saved', odd.length ? `Refreshed, but check: ${odd[0]}` : refused ? `Refreshed with what Plaid last had: it wouldn’t fetch from your banks on demand (${refused.code})` : `Refreshed: transactions through ${dateLabel(out.through)}${out.plaid && out.plaid.added ? `, ${out.plaid.added} new` : ''}`);
  } catch (e) { setStatus('error', e.message); }
  finally { refreshingNow = false; $$('[data-refresh]').forEach(b => { b.disabled = false; b.removeAttribute('aria-busy'); }); syncNote(); }
}
document.addEventListener('click', e => { if (e.target.closest('[data-refresh]')) refreshBanks(); });
const PULL_REACH = 72, PULL_MAX = 110, PULL_GIVE = 0.5;
function pullToRefresh() {
  const main = $('#main'), cue = $('#pull-cue');
  if (!main || !cue) return;
  cue.innerHTML = window.UI.icon('refresh');
  let y0 = null, pulled = 0;
  const show = (d, spin) => {
    cue.style.setProperty('--pull', String(Math.min(d, PULL_MAX)));
    cue.toggleAttribute('data-ready', d >= PULL_REACH);
    cue.toggleAttribute('data-spin', !!spin);
    cue.hidden = !spin && d <= 0;
  };
  main.addEventListener('touchstart', e => { y0 = !refreshingNow && main.scrollTop <= 0 && e.touches.length === 1 ? e.touches[0].clientY : null; pulled = 0; }, { passive: true });
  main.addEventListener('touchmove', e => {
    if (y0 == null) return;
    const dy = e.touches[0].clientY - y0;
    pulled = dy > 0 && main.scrollTop <= 0 ? dy * PULL_GIVE : 0;
    show(pulled);
  }, { passive: true });
  const end = () => {
    if (y0 == null) return;
    y0 = null;
    if (pulled >= PULL_REACH && !refreshingNow) { show(PULL_REACH, true); refreshBanks().finally(() => show(0)); } else show(0);
    pulled = 0;
  };
  main.addEventListener('touchend', end, { passive: true });
  main.addEventListener('touchcancel', () => { y0 = null; pulled = 0; show(0); }, { passive: true });
}

const CATS = () => S.catMap.categories || [];
const netWorthNow = () => OV.netWorthView({ netWorth: S.netWorth, lastImport: S.lastImport, balances: S.balances, accounts: S.accounts.accounts });
const nwPoints = N => {
  const pts = [...S.netWorth].sort((a, b) => (a.date < b.date ? -1 : 1)), last = pts[pts.length - 1];
  if (last && N && N.pending) pts[pts.length - 1] = Object.assign({}, last, { net_worth: N.latest }, last.cash !== '' && last.cash != null ? { cash: Math.round((+last.cash + N.pending) * 100) / 100 } : {});
  return pts;
};
function taxResult(year) {
  const t = S.tax[year];
  if (!t) return null;
  try { t.result = T.estimateReturn(t.inputs); t.error = null; } catch (e) { t.result = null; t.error = e.message; }
  return t.result;
}

function ledgerSync(result) {
  const want = T.ledgerEvents(result).map(w => Object.assign({}, w, { applies: 'all' }));
  const inPlan = S.eventsDoc.plan.events || [], have = want.map(w => inPlan.find(e => e.id === w.id) || null), extra = inPlan.some(e => T.LEDGER_IDS.includes(e.id) && !want.some(w => w.id === e.id));
  const inSync = !extra && want.every((w, k) => have[k] && have[k].amount === w.amount && String(have[k].date).slice(0, 7) === w.date.slice(0, 7));
  const typed = f => have.some(e => e && T.typedIn(e, f));
  return [{ title: 'your plan', want, have, inSync, typed: typed('amount') ? 'a figure you typed' : typed('date') ? 'a date you picked' : null }];
}

const setSub = (text, short) => { const el = $('#page-sub'); if (short == null || short === text) el.textContent = text || ''; else el.innerHTML = window.Kit.short(esc(text || ''), esc(short)); };
const panel = {
  drawer: false,
  show(title, summary, html, o) {
    o = o || {};
    $('#hub-insp').hidden = false; $('#hub-insp-toggle').hidden = false;
    if (panel.page !== location.hash) { panel.page = location.hash; panel.drawer = false; }
    const t = $('#hub-insp-toggle'), ic = $('svg', t);
    panel.icon0 = panel.icon0 || ic.outerHTML;
    ic.outerHTML = o.icon || panel.icon0;
    t.dataset.panel = o.id || '';
    $('#hub-insp-title').textContent = title; $('#hub-insp-label').textContent = title; panel.count('');
    t.title = summary || '';
    $('#hub-insp-body').innerHTML = html;
    panel.sync();
    return $('#hub-insp-body');
  },
  hide() { $('#hub-insp').hidden = true; $('#hub-insp-toggle').hidden = true; panel.drawer = false; panel.sync(); $('#hub-insp-body').innerHTML = ''; },
  get body() { return $('#hub-insp-body'); },
  count(text, quiet) { const c = $('#hub-insp-count'); c.textContent = text || ''; c.classList.toggle('quiet', !!quiet); },
  sync() {
    const el = $('#hub-insp'), open = panel.drawer && !el.hidden;
    el.classList.toggle('open', open);
    $('#hub-insp-toggle').setAttribute('aria-expanded', String(open));
    $('#hub-insp-close').setAttribute('aria-label', `Close ${$('#hub-insp-title').textContent.toLowerCase()}`);
    window.Kit.modal($('#hub-insp-scrim'), open, [el]);
  },
  set(open) {
    panel.drawer = !!open;
    panel.sync();
    if (open) $('#hub-insp-close').focus({ preventScroll: true });
    else if (!$('#hub-insp-toggle').hidden) $('#hub-insp-toggle').focus({ preventScroll: true });
  },
};
document.addEventListener('click', e => {
  if (e.target.closest('#hub-insp-toggle')) panel.set($('#hub-insp-toggle').getAttribute('aria-expanded') !== 'true');
  else if (e.target.closest('#hub-insp-close, #hub-insp-scrim')) panel.hide();
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && panel.drawer && !e.defaultPrevented) { e.preventDefault(); panel.hide(); } });
let shownView = null;
let drawnW = 0;
const MOVED = { more: 'home', overview: 'home', accounts: 'networth/accounts', cashflow: 'networth/cashflow', investments: 'networth/investments', profile: 'settings', planned: 'plans', decisions: 'simulations', archive: 'simulations' };
let movedTo = null;
const PAGE_OF = { sim: 'simulations' }, NAV_OF = { capture: 'plans', setup: 'home' };
function route() {
  let [v0, arg, sub] = (location.hash || '#home').slice(1).split('/');
  if (MOVED[v0]) {
    movedTo = '#' + [MOVED[v0]].concat(arg && !(v0 === 'planned' && arg === 'all') ? [arg] : [], sub ? [sub] : []).join('/');
    location.replace(movedTo);
    [v0, arg, sub] = movedTo.slice(1).split('/');
  }
  const key = window.Pages[PAGE_OF[v0] || v0] ? PAGE_OF[v0] || v0 : 'home', page = window.Pages[key];
  const picking = key === 'simulations' && !arg && S.decisions.length > 0;
  if (picking) { arg = encodeURIComponent(page.opened(pageCtx()).id); history.replaceState(null, '', `#sim/${arg}`); }
  const changed = key + '/' + (arg || '') !== shownView;
  if (changed) { shownView = key + '/' + (arg || ''); window.UI.scrollTo(0); panel.hide(); closeSimPop(); }
  S.view = key;
  S.shownOld = whatIsOld();
  const stillTrue = said[2];
  if (stillTrue && !stillTrue()) setStatus('ready');
  const nav = NAV_OF[key] || key;
  $$('.side .nv[data-page], .tbar a[data-tab]').forEach(a => { const k = a.dataset.page || a.dataset.tab; if (k === nav) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  showTab(changed);
  $('#page-title').textContent = page.title || '';
  setSub('');
  $('#page-actions').innerHTML = '';
  hideTip();
  const figsBefore = !changed && window.Motion ? window.Motion.figures($('#view')) : null;
  page.render($('#view'), pageCtx(arg ? decodeURIComponent(arg) : null, sub ? decodeURIComponent(sub) : null));
  if (picking) openSimPop();
  if (window.Motion) { if (changed) window.Motion.enter($('#view'), nav); else window.Motion.ticked($('#view'), figsBefore); }
  drawnW = $('#main').clientWidth;
  paintCounts();
}
function paintCounts() {
  const R = (S.hubDocs && S.hubDocs['imports/review']) || {}, done = ((S.hubDocs && S.hubDocs['budgets/txn-overrides']) || {}).overrides || {};
  const toFile = (R.ask || []).filter(r => !done[r.id]).length, waiting = S.waiting || 0;
  for (const [id, n] of [['#ct-file', toFile], ['#ct-file-tab', toFile], ['#ct-act', waiting], ['#ct-act-tab', waiting]]) { const el = $(id); if (el) { el.textContent = n || ''; el.hidden = !n; } }
  const me = S.me || {}, first = String(me.name || '').trim().split(/\s+/)[0] || '';
  if ($('#who-name')) { $('#who-name').textContent = first; $('#who-initial').textContent = first.charAt(0).toUpperCase(); }
}
async function readWaiting() {
  try { const r = await call('/api/writes', { cache: 'no-store' }); const W = r.ok ? await r.json() : null; S.writes = W; S.waiting = W ? (W.pending || []).length : 0; } catch (e) { S.waiting = 0; }
  if (S.view === 'home' || S.view === 'activity') route(); else paintCounts();
  return S.writes;
}
function pageCtx(arg, sub) {
  let bs;
  const kept = new Map();
  const whileUnchanged = (name, work) => {
    const from = Object.values(S), was = kept.get(name);
    if (was && from.every((v, k) => v === was.from[k])) return was.answer;
    const answer = work();
    kept.set(name, { from, answer });
    return answer;
  };
  const flowModel = id => whileUnchanged(`flow:${id}`, () => flowModelOrNull(id));
  const summary = () => (bs === undefined ? (bs = window.BudgetPage ? window.BudgetPage.summary(Object.assign(budgetCtx(), { bankRun: () => PS.bankRun(S, flowModel) })) : null) : bs);
  return {
    S, PS, arg, sub, today: todayStr(), docs: S.hubDocs || {}, at: held.payload && held.payload.at, categories: CATS(), labels: Object.fromEntries(CATS()),
    summary, budgetCtx, plannedCtx, taxResult, ledgerSync, applyTaxToPlan, rewards: rewardsNow, flowModel: flowModelOrNull,
    netWorth: netWorthNow, nwPoints, figures, refreshed: () => { const at = refreshedAt(); return S.lastImport && S.lastImport.importedAt ? `<span data-refreshed>${esc(at ? timeLabel(at) : '…')}</span>` : ''; },
    syncTaxEvents, editTax, saveTax,
    alerts: () => whileUnchanged(`alerts ${whatIsOld()}`, () => PS.alerts(S, { A: summary() && summary().A, now: Date.now(), figures: figures(), pullError: pullTrouble(), taxResult, flowModel, rewards: rewardsNow })),
    alertAction: async (act, id) => {
      if (act.startsWith('go:')) { location.hash = act.slice(3); return; }
      if (act.startsWith('retry:') && window.ConnectionsCard) {
        const cid = act.slice(6), c = ((S.connections || {}).connections || []).find(x => x.id === cid);
        setStatus('saving', `Retrying ${(c && c.institution) || 'the bank'}…`);
        const said = await window.ConnectionsCard.refresh(cid, (c && c.institution) || 'the bank');
        try { await loadAll(); } catch (e) { setStatus('error', e.message); return; }
        const unread = () => window.Overview.unreadBanks(S.connections, { now: Date.now() }).some(b => b.id === cid);
        if (unread()) setStatus('error', said, unread); else setStatus('saved', said);
        return;
      }
      if (act === 'filed' && S.taxYear) {
        const year = S.taxYear, on = todayStr();
        editTax(year, I => { I.filed = on; });
        await saveTax();
        route();
        return;
      }
      try {
        if (act === 'dismiss') { S.alertsDoc.dismissed[id] = todayStr(); await put('profile/alerts', S.alertsDoc); }
        setStatus('saved');
      } catch (e) { setStatus('error'); }
      route();
    },
    weekView: start => { const li = S.lastImport || {}; return OV.weekView({ today: todayStr(), from: start, transactions: S.transactions, daily: S.daily, bills: S.bills, A: summary() && summary().A, statements: li.statements,
      through: (li.coverage || {}).transactionsThrough, expenses: S.expenses, events: S.events, reminders: S.reminders, path: S.path, periods: (S.periods.plan || {}).periods, labels: Object.fromEntries(CATS()) }); },
    writes: () => S.writes, readWaiting,
    flowCtx: (id, tab) => flowCtx(id, S.decisions.find(x => x.id === id), tab || 'overview'),
    get, put, call, setStatus, changed, setSub, actions: $('#page-actions'), panel, setTitle: t => { $('#page-title').textContent = t; },
    checkSetup: async () => { const o = await (await call('/api/refresh', { cache: 'no-store' })).json(); heard(); hearPulls(o.pulls); setNeeds(o.needs || null); syncNote(); },
    reload: loadAll, refresh: refreshBanks, go: h => { if (location.hash === h) route(); else location.hash = h; },
    rerender: () => { S.events = PS.planEvents(S); route(); },
  };
}
window.addEventListener('hashchange', () => { const skip = movedTo && location.hash === movedTo; movedTo = null; if (!skip) route(); });
document.addEventListener('focusin', e => { if (e.target && e.target.id === 'ask' && window.Kit.palette) { e.target.blur(); window.Kit.palette.open(); } });
window.Kit.palette.source(() => { const ctx = pageCtx(); return text => { const Q = window.Search.parse(text, ctx.today); return Object.values(window.Pages).flatMap(p => (p.find ? p.find(ctx, Q) : [])); }; });
let resizeT = null, lastW = window.innerWidth;
window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => { fadeTabs(); showTab(false); if (window.innerWidth !== lastW) { lastW = window.innerWidth; if (S.day) route(); } }, 150); });
let colT = null, colWait = false;
function redrawAtWidth() {
  const m = $('#main');
  if (!S.day || !m || m.hidden || !m.clientWidth || Math.abs(m.clientWidth - drawnW) < 2) return;
  const f = document.activeElement;
  if (f && f.matches && f.matches('input, textarea, select, [contenteditable="true"]')) { colWait = true; return; }
  drawnW = m.clientWidth;
  route();
}
if (window.ResizeObserver) new ResizeObserver(() => { clearTimeout(colT); colT = setTimeout(redrawAtWidth, 160); }).observe($('#main'));
document.addEventListener('focusout', () => { if (colWait) setTimeout(() => { colWait = false; redrawAtWidth(); }, 0); });

function rewardsNow() {
  try { return PS.rewards(S); } catch (e) { console.error('Rewards', e); return null; }
}
const OV = window.Overview;

const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
function budgetCtx() {
  return { doc: S.periods, daily: S.daily, balances: S.balances, accounts: S.accounts, categories: CATS(), lastImport: S.lastImport, today: todayStr(), put, setStatus, changed, setSub, actions: $('#page-actions'), refresh: refreshBanks,
    costSources, goal: PS.planGoal(S),
    events: S.events, eventsDoc: S.eventsDoc, path: S.path, deposits: S.deposits, actuals: S.actuals, bills: S.bills, transactions: S.transactions,
    openingFor: day => PS.openingFor(S, PS.netWorthTimeline(S), day),
    bankRun: () => PS.bankRun(S, flowModelOrNull) };
}
function plannedCtx() {
  return { list: S.expenses, get, put, setStatus, setSub, setTitle: t => { $('#page-title').textContent = t; }, actions: $('#page-actions'), panel,
    today: todayStr(), daily: S.daily, transactions: S.transactions, assumptions: S.assumptions,
    rewards: S.rewardsDoc && ((S.rewardsDoc.programs || []).length || (S.rewardsDoc.credits || []).length) ? { doc: S.rewardsDoc, rows: S.rewardsRows, accounts: (S.accounts && S.accounts.accounts) || [] } : null,
    categories: CATS().concat([...new Set((S.daily || []).map(r => r.key).filter(k => /^events\//.test(k)))].sort().map(k => [k, `${k.slice(7)} (event)`])),
    afterSave: () => catchUp() };
}

const flowModelOrNull = id => { try { return PS.flowModel(S, id); } catch (e) { return null; } };
function flowCtx(id, d, tab) {
  return {
      setTitle: html => { $('#page-title').innerHTML = html; },
      id, d, tab: tab || 'overview', model: PS.flowModel(S, id), rerun: plan => PS.flowModel(S, id, plan), defaults: S.models[id].defaults, styles: S.models[id].styles,
      doc: S.planDocs[id], plan: S.plans[id], today: todayStr(), panel, put, setStatus, changed, setSub, actions: $('#page-actions'),
      expenses: S.expenses, taxEstimated: (() => { const r = S.taxYear ? taxResult(S.taxYear) : null; return r ? { year: S.taxYear, inputs: r.estimatedInputs || [] } : null; })(),
      merged: user => mergeDeep(JSON.parse(JSON.stringify(S.models[id].defaults)), user || {}),
      saved: () => { S.plans[id] = mergeDeep(JSON.parse(JSON.stringify(S.models[id].defaults)), S.planDocs[id].plan || {}); },
      decide: async key => {
        setStatus('saving');
        try {
          const r = await fetch(`/api/simulations/${id}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ meta: { decided: key }, today: todayStr() }) });
          if (!r.ok) throw new Error(String(r.status));
          await loadAll(); setStatus('saved');
        } catch (e) { setStatus('error'); }
      },
  };
}
const addParam = new URLSearchParams(location.search).get('add');
if (addParam) { S.capture = addParam; try { history.replaceState(null, '', location.pathname + '#capture'); } catch (e) {  } }

let taxEdits = [], taxSaving = Promise.resolve(), taxSyncing = false;
const redoTaxEdits = () => taxEdits.forEach(e => { if (S.tax[e.year]) e.change(S.tax[e.year].inputs); });
const taxKey = year => `taxes/${year}/inputs`;
function editTax(year, change) { taxEdits.push({ year: String(year), change }); change(S.tax[year].inputs); changed(taxKey(year)); }
function taxUnsaved() {
  for (const { year } of taxEdits) { const waiting = unwritten.get(taxKey(year)); if (waiting && !waiting.failed) waiting.failed = 'error'; }
  setStatus('error');
  showTaxUnsaved(true);
}
async function readTax(year) {
  const doc = await get(taxKey(year));
  if (!doc || typeof doc !== 'object' || !Object.keys(doc).length) throw new Error(`The ${year} tax inputs couldn’t be read`);
  return doc;
}
function saveTax() {
  setStatus('saving');
  taxSaving = taxSaving.then(writeTax).then(() => { setStatus(taxEdits.length ? 'saving' : 'saved'); showTaxUnsaved(false); syncTaxEvents(); }, taxUnsaved);
  return taxSaving;
}
async function writeTax() {
  for (const year of new Set(taxEdits.map(e => e.year))) {
    const edits = taxEdits.filter(e => e.year === year);
    PS.retakeTax(S, year, await putTax(year, edits, 3));
    taxEdits = taxEdits.filter(e => !edits.includes(e));
    redoTaxEdits();
    const r = taxResult(year);
    if (r) await put(`taxes/${year}/estimate`, r).catch(() => {});
  }
}
async function putTax(year, edits, tries) {
  const inputs = await readTax(year), base = inputs.savedAt;
  edits.forEach(e => e.change(inputs));
  inputs.savedAt = new Date().toISOString();
  try { await put(taxKey(year), inputs, base ? { 'if-match': base } : {}); } catch (e) {
    if (e.code !== 'conflict' || tries <= 1) throw e;
    return putTax(year, edits, tries - 1);
  }
  return inputs;
}
let taxNote = null;
function showTaxUnsaved(unsaved) {
  if (!taxNote) {
    if (!unsaved) return;
    taxNote = document.createElement('div');
    taxNote.id = 'tax-unsaved'; taxNote.className = 'toast gpanel pl-toast'; taxNote.setAttribute('role', 'alert');
    document.body.appendChild(taxNote);
  }
  taxNote.hidden = !unsaved;
  taxNote.innerHTML = unsaved ? '<span class="pl-tw">Pepper couldn’t save your tax change. Keep this page open and try again.</span><button type="button" class="btn sm pri">Try again</button>' : '';
  taxNote.onclick = e => { if (e.target.closest('button')) saveTax().then(route); };
}
const taxInPlan = (plan, result, reset) => T.applyLedgerEvents(plan, result, { applies: 'all', source: `taxes/${S.taxYear}` }, { reset, periodNotes: Object.fromEntries(((S.periods.plan || {}).periods || []).filter(p => (p.eventNotes || {}).tr).map(p => [p.id, p.eventNotes.tr])) });
const planBehindTax = year => { const r = taxResult(year), plan = JSON.stringify({ events: S.eventsDoc.plan.events || [] }); return r && JSON.stringify(taxInPlan(JSON.parse(plan), r)) !== plan ? r : null; };
async function syncTaxEvents() {
  const year = S.taxYear;
  if (!year || taxSyncing || taxEdits.length || !planBehindTax(year)) return;
  taxSyncing = true;
  try {
    PS.retakeTax(S, year, await readTax(year));
    redoTaxEdits();
    const r = taxEdits.length ? null : planBehindTax(year);
    if (r) await applyTaxToPlan(r, true);
  } catch (e) {  } finally { taxSyncing = false; }
}
async function applyTaxToPlan(result, quiet) {
  if (!quiet) setStatus('saving');
  try {
    const doc = await get('plans/events');
    const base = doc.savedAt;
    doc.plan = doc.plan || { events: [] };
    taxInPlan(doc.plan, result, !quiet);
    doc.savedAt = new Date().toISOString();
    await put('plans/events', doc, base ? { 'if-match': base } : {});
    if (!quiet) { await loadAll(); setStatus('saved', 'Plan updated.'); }
  } catch (e) { if (!quiet) setStatus(e.code === 'conflict' ? 'conflict' : 'error'); }
}

boot().catch(err => { setStatus('error', 'Couldn’t load your data'); $('#view').innerHTML = `<section class="card" aria-label="Something went wrong"><div class="empty"><b>Something went wrong</b><span>${esc(err.message)}</span></div></section>`; });
})();
