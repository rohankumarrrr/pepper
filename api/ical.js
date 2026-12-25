'use strict';
const B = require('../core/budget.js');
const EV = require('../core/events.js');
const CF = require('../core/cashflow.js');
const OV = require('../core/overview.js');
const { hashOf, random } = require('./oauth.js');

const AHEAD = 365, BEHIND = 92;
const DAY = /^\d{4}-\d{2}-\d{2}$/, MONTH = /^\d{4}-\d{2}$/;
const money = v => B.fmt(Math.round(Math.abs(+v || 0) * 100) / 100);
const pad = n => String(n).padStart(2, '0');
const dim = ym => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate();
const addMonths = (ym, n) => { const d = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7) - 1 + n, 1)); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`; };
const slug = s => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'item';
const MONEY = /\s*[−-]?\$\d[\d,]*(?:\.\d+)?k?\b/gi;
function noMoney(s) {
  const t = String(s), out = t.replace(MONEY, '');
  if (out === t) return t.trim();
  return out.replace(/\s+(?:after|before|minus|plus|less|with|from|of|for)\s+\S+[’']s(?=$|[\s,:;.)])/gi, '').replace(/\s+([,:;.)])/g, '$1').replace(/[\s:,–—-]+$/, '').replace(/\s{2,}/g, ' ').trim();
}
const KIND = { envelope: 'Envelope', project: 'Project', purchase: 'Purchase' };

function spanOf(v, months) {
  if (v && typeof v === 'object' && DAY.test(v.from || '')) return { start: v.from, end: DAY.test(v.to || '') && v.to >= v.from ? v.to : v.from };
  if (DAY.test(v || '')) return { start: v, end: v };
  if (MONTH.test(v || '')) { const last = addMonths(v, Math.max(1, Math.round(+months || 1)) - 1); return { start: `${v}-01`, end: `${last}-${pad(dim(last))}` }; }
  return null;
}

const SKIP = /^(statement|bookby|renew|overcap|envelope)-/;
const ALERT_TITLES = [
  [/^cashflow-/, () => 'Line up cash: checking and savings run short'],
  [/^short-/, () => 'Card statements are more than checking and savings'],
  [/^checking-/, () => 'Move money to checking before rent'],
  [/^tax-forms-(\d{4})/, m => `${m[1]} taxes: forms still to enter`],
  [/^tax-file-(\d{4})/, m => `File your ${m[1]} taxes`],
  [/^tax-nj-(\d{4})/, m => `Pay New Jersey tax for ${m[1]}`],
  [/^ira-(\d{4})/, m => `Last day for a ${m[1]} IRA contribution`],
  [/^benefits-/, (m, a) => a.title.replace(/:.*$/, '')],
  [/^credit-/, (m, a) => a.title.replace(/:.*$/, '')],
];
const alertTitle = a => { for (const [re, f] of ALERT_TITLES) { const m = String(a.id).match(re); if (m) return f(m, a); } return noMoney(a.title); };

function view(P, upcoming) {
  const S = P.S, today = P.today, to = B.addDays(today, AHEAD), year = today.slice(0, 4);
  const when = d => `${B.label(d)}${d.slice(0, 4) !== year ? `, ${d.slice(0, 4)}` : ''}`;
  const monthOf = ym => `${B.label(`${ym}-01`).split(' ')[0]}${ym.slice(0, 4) !== year ? ` ${ym.slice(0, 4)}` : ''}`;
  const items = [], seen = new Set();
  const add = x => {
    if (!x.start || seen.has(x.uid)) return;
    seen.add(x.uid);
    items.push(Object.assign({}, x, { title: noMoney(x.title) || 'Pepper', detail: (x.detail || []).filter(Boolean).join('\n') }, x.end && x.end > x.start ? {} : { end: undefined }));
  };
  const payback = pb => (pb && +pb.amount ? `${pb.from || 'Someone'} pays you back ${money(pb.amount)}${pb.for ? ` for ${pb.for}` : ''}${pb.by ? ` by ${when(pb.by)}` : ''}.` : null);
  const onYou = (x, last) => (last < today ? Object.assign(x, { start: today, end: undefined, title: `${x.title} (overdue since ${when(last)})`, detail: [`Was due ${when(last)}.`].concat(x.detail || []) }) : x);
  const flow = v => `${money(v)} ${+v < 0 ? 'out' : 'in'}`;

  const li = S.lastImport || {}, known = li.statements || [], allAccts = (S.accounts && S.accounts.accounts) || [];
  const cards = allAccts.filter(x => x.active !== false && x.bucket === 'card' && x.statement && +x.statement.closes);
  const cardById = Object.fromEntries(cards.map(a => [a.id, a]));
  for (const st of OV.statementsDue(known, today)) {
    if (st.dueOn > to || allAccts.some(x => x.id === st.account && x.active === false)) continue;
    const a = cardById[st.account];
    add(onYou({ uid: `card-${st.account}-${st.closedOn}`, kind: 'card', start: st.dueOn, title: `${(a && a.name) || st.name} statement due`, link: '#overview', detail: [
      `${money(st.left)} of the ${money(st.balance)} statement still to pay.`,
      `Closed ${when(st.closedOn)}.`] }, st.dueOn));
  }
  for (const a of cards) {
    for (let ym = addMonths(today.slice(0, 7), 0); ym <= to.slice(0, 7); ym = addMonths(ym, 1)) {
      const closed = `${ym}-${pad(Math.min(+a.statement.closes, dim(ym)))}`, due = CF.dueAfter(a.statement, closed);
      if (closed < today || due > to || known.some(s => s.account === a.id && !s.missing && Math.abs(B.dnum(s.closedOn) - B.dnum(closed)) <= 4)) continue;
      add({ uid: `card-${a.id}-${closed}`, kind: 'card', start: due, title: `${a.name} statement due`, link: '#overview', detail: [
        'Pepper knows the amount once the statement closes.',
        `Closes ${when(closed)}.`] });
    }
  }

  const lines = new Map(), arrivals = new Map();
  for (const p of (P.periods ? P.periods() : []).filter(x => x.end >= B.addDays(today, -120) && x.start <= to)) {
    let A;
    try { A = P.analyzePeriod(p); } catch (err) { continue; }
    for (const r of A.reserves || []) if (r.event && !r.expense) { if (!lines.has(r.id)) lines.set(r.id, []); lines.get(r.id).push({ r, p }); }
    for (const x of A.incoming || []) if (x.event) arrivals.set(x.id, x);
  }
  const paidTax = OV.taxMoved(S.events, null, S.taxPayments), taxPaid = (e, amount) => amount < 0 && paidTax.has(e.id);
  const isTax = e => /^taxes\/\d{4}$/.test(String(e.source || ''));
  const keySeen = key => (S.daily || []).filter(r => r.key === key).reduce((t, r) => t + (+r.amount || 0), 0) > 0.5;
  const { paid: claimed, unplaced } = EV.placePayments(S.events, S.daily, S.path), lastDayOf = e => EV.windowOf(e).to || EV.day(e.date), restIsDue = e => !!e.early && !e.early.settled && lastDayOf(e) >= today;
  const paidInFull = e => (EV.paidSoFar(claimed.get(e) || []) >= 0.005 ? !restIsDue(e) : unplaced.has(EV.claimKey(e)) && lastDayOf(e) < today);
  const claimedPaid = (e, m, pays) => !isTax(e) && (pays ? !!(m.claim && keySeen(EV.claimKey(e, m.k))) : !!e.claim && paidInFull(e));
  function statusOf(e, days, pays) {
    const back = d => +((d.payback || (!pays ? e.payback : null)) || {}).amount || 0;
    const inPeriod = (d, p) => { const s = spanOf(d.date, e.months); return !!s && s.start >= p.start && s.start <= p.end; };
    const seen = !!e.claim || isTax(e) || !!(e.match || []).length || (pays || []).some(p => p.claim);
    return days.map(m => {
      const s = spanOf(m.date, e.months);
      if (!s) return { open: false };
      if (m.paid || taxPaid(e, m.amount) || (m.amount < 0 && claimedPaid(e, m, pays))) return { open: false, done: m.amount < 0 ? 'paid' : 'arrived' };
      if (m.amount > 0) { const x = arrivals.get(e.id); return x ? (x.received ? { open: false, done: 'arrived' } : { open: true }) : { open: s.end >= today }; }
      const L = (lines.get(e.id) || []).find(({ p }) => inPeriod(m, p));
      if (!L) return { open: s.end >= today || (!!e.claim || isTax(e)) };
      if (L.r.closed && !seen) return { open: false };
      let need = Math.max(0, (+L.r.full || 0) + (+L.r.owes || 0) - (+L.r.spent || 0));
      for (const d of days.filter(x => x.amount < 0 && !x.paid && inPeriod(x, L.p)).sort((x, y) => (x.date < y.date ? 1 : x.date > y.date ? -1 : y.k - x.k))) {
        if (d === m) return need > 0.5 ? { open: true } : { open: false, done: 'paid' };
        need -= Math.abs(d.amount) + back(d);
      }
      return { open: false, done: 'paid' };
    });
  }

  const events = (S.events || []).filter(e => !e.archived && EV.applies(e, S.path)), plain = events.filter(e => !e.expense);
  const asEvent = new Set(plain.map(e => e.label)), trips = new Set((S.expenses || []).filter(x => x.kind === 'trip').map(x => x.id));
  for (const x of upcoming(to).filter(y => !trips.has(y.expense))) {
    const id = `${slug(x.label)}-${x.date}`;
    if (x.kind === 'bill') add(onYou({ uid: `bill-${id}`, kind: 'bill', start: x.date, title: x.label, link: '#overview', detail: [`${money(x.amount)}${x.note ? ` · ${x.note}` : ''}`, x.overdue ? 'Pepper hasn’t seen it paid.' : null] }, x.date));
    else if (x.kind === 'in' && !asEvent.has(x.label)) add({ uid: `in-${id}`, kind: 'in', start: x.date, title: x.label, link: '#budget', detail: [`${money(x.amount)} coming in${x.note ? ` (${x.note})` : ''}.`, x.overdue ? 'Late: it was due earlier.' : null] });
    else if (x.kind === 'book') add(onYou({ uid: `book-${x.expense || 'x'}-${id}`, kind: 'book', start: x.date, title: x.label, link: x.expense ? `#planned/${x.expense}` : '#planned', detail: [x.stage ? `Stage: ${x.stage}.` : null] }, x.date));
  }
  for (const a of P.alerts()) if (a.due && DAY.test(a.due) && a.group !== 'data' && !SKIP.test(a.id))
    add(onYou({ uid: `alert-${a.id}`, kind: 'alert', start: a.due, title: alertTitle(a), link: a.group === 'tax' ? '#taxes' : '#overview', detail: [a.detail] }, a.due));
  for (const r of S.reminders || []) add({ uid: `remind-${r.id}`, kind: 'remind', start: r.date, title: r.label, link: '#home', detail: [r.note] });

  for (const e of plain.filter(x => !(isTax(x) && !+x.amount))) {
    const pays = Array.isArray(e.payments) && e.payments.length ? e.payments : null, happens = spanOf(e.happens);
    const note = e.note ? String(e.note) : null;
    const moneyDays = pays ? pays.map((p, k) => ({ k, date: p.date, amount: +p.amount, paid: !!p.paid, payback: p.payback, claim: p.claim })) : [{ k: 0, date: e.date, amount: +e.amount || 0, paid: false }];
    const status = statusOf(e, moneyDays, pays), doneText = st => (st.done ? ` (${st.done})` : '');
    if (happens) {
      add({ uid: `event-${e.id}`, kind: 'event', start: happens.start, end: happens.end, title: e.label, link: '#planned', detail: [
        moneyDays.map((m, i) => { const s = spanOf(m.date, e.months); return s ? `${flow(m.amount)} ${MONTH.test(m.date) ? `in ${monthOf(m.date)}` : `on ${when(s.start)}`}${doneText(status[i])}.` : null; }).filter(Boolean).join(' '),
        payback(e.payback), note] });
    }
    const { from, to: last } = EV.windowOf(e), windowed = !pays && DAY.test(from || '') && DAY.test(last || '') && last >= from ? { start: from, end: last } : null;
    moneyDays.forEach((m, i) => {
      const s = windowed || spanOf(m.date, e.months);
      if (!s || !status[i].open) return;
      const x = { uid: `event-${e.id}${pays ? `-${m.k + 1}` : ''}${happens ? '-money' : ''}`, kind: 'event', start: s.start, end: s.end,
        title: `${e.label}${pays && pays.length > 1 ? ` (${m.k + 1} of ${pays.length})` : ''}${happens ? (m.amount < 0 ? ': pay for it' : ': money in') : ''}${m.amount > 0 && s.end < today ? ' (late)' : ''}`, link: '#planned', detail: [
          `${flow(m.amount)}.`, e.early && !pays && EV.paidSoFar(e.early.paid) >= 0.005 ? `${money(EV.paidSoFar(e.early.paid))} of it is paid.` : null, payback(m.payback), m.k === 0 ? payback(EV.paybackAhead(e)) : null, happens ? `It happens ${when(happens.start)}${happens.end !== happens.start ? ` to ${when(happens.end)}` : ''}.` : null, note] };
      add(m.amount < 0 ? onYou(x, s.end) : x);
    });
  }

  for (const x of (S.expenses || []).filter(y => !y.archived && !trips.has(y.id) && DAY.test(y.start || ''))) {
    const e = (S.events || []).find(ev => ev.expense === x.id);
    if (e && (e.archived || !EV.applies(e, S.path))) continue;
    const pays = e && Array.isArray(e.payments) ? e.payments : [];
    add({ uid: `planned-${x.id}`, kind: 'planned', start: x.start, end: DAY.test(x.end || '') && x.end >= x.start ? x.end : x.start, title: x.name, link: `#planned/${x.id}`, detail: [
      `${KIND[x.kind] || 'Planned'}: ${money(x.expected)} planned${+x.firm > 0 ? ` (${money(x.firm)} firm)` : ''}.`,
      pays.length ? `Pays ${pays.map(p => `${money(p.amount)} on ${when(EV.day(p.date))}${p.paid ? ' (paid)' : ''}`).join(', ')}.` : null,
      ...pays.map(p => payback(p.payback)), e ? payback(e.payback) : null] });
    for (const it of x.happens || []) {
      const s = spanOf(it.happens);
      if (s) add({ uid: `planned-${x.id}-${it.item}`, kind: 'planned', start: s.start, end: s.end, title: it.name, link: `#planned/${x.id}`, detail: [
        `Part of ${x.name}${+it.amount > 0 ? `: ${money(it.amount)}${it.stage === 'bought' ? ', bought' : ' planned'}` : ''}.`] });
    }
  }

  items.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.uid < b.uid ? -1 : 1));
  return { from: B.addDays(today, -BEHIND), to, items };
}

// External: RFC 5545 limits a content line to 75 octets; a longer one folds with CRLF and a leading space.
const esc = s => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\r|\n/g, '\\n');
const NON_ASCII = /[^\x00-\x7f]/;
const asciiFitsOneLine = line => line.length <= 75 && !NON_ASCII.test(line);
function fold(line) {
  if (asciiFitsOneLine(line)) return line;
  const parts = [];
  let start = 0, n = 0;
  for (let i = 0; i < line.length;) {
    const c = line.charCodeAt(i), pair = c >= 0xd800 && c < 0xdc00, b = c < 0x80 ? 1 : c < 0x800 ? 2 : pair ? 4 : 3;
    if (n + b > 75) { parts.push(line.slice(start, i)); start = i; n = 1; }
    n += b; i += pair ? 2 : 1;
  }
  parts.push(line.slice(start));
  return parts.join('\r\n ');
}
const ymd = d => d.replace(/-/g, '');
const utc = iso => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');

function ics(v, o) {
  const origin = String(o.origin || '').replace(/\/$/, ''), host = origin.replace(/^https?:\/\//, '') || 'pepper', stamp = utc(o.stamp || Date.now());
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Pepper//Money dates//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:Pepper',
    `X-WR-CALDESC:${esc('Money dates from Pepper: card statements, bills, rent, money coming in, deadlines, one-time events, planned expenses other than trips, and reminders.')}`,
    `X-WR-TIMEZONE:${o.timeZone || 'America/New_York'}`, 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H'];
  for (const x of v.items || []) {
    const link = origin ? `${origin}/${x.link || ''}` : null;
    lines.push('BEGIN:VEVENT', `UID:${esc(x.uid)}@${host}`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${ymd(x.start)}`, `DTEND;VALUE=DATE:${ymd(B.addDays(x.end || x.start, 1))}`,
      `SUMMARY:${esc(x.title)}`);
    const detail = [x.detail, link ? `Open in Pepper: ${link}` : null].filter(Boolean).join('\n\n');
    if (detail) lines.push(`DESCRIPTION:${esc(detail)}`);
    if (link) lines.push(`URL:${link}`);
    if (x.kind) lines.push(`CATEGORIES:${esc(x.kind)}`);
    lines.push('TRANSP:TRANSPARENT', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

const TOKEN = /^pf_[A-Za-z0-9_-]{40,64}$/;
class Feeds {
  constructor(db) { this.db = db; }
  async mint(name, email) {
    const token = `pf_${random(32)}`, id = `f_${random(9)}`, at = Math.floor(Date.now() / 1000);
    await this.db.prepare("INSERT INTO oauth_tokens (hash, id, kind, client_id, name, email, scope, family, expires_at, created_at) VALUES (?1, ?2, 'feed', NULL, ?3, ?4, 'pepper.calendar', ?2, NULL, ?5)")
      .bind(await hashOf(token), id, String(name || 'Calendar').replace(/[\u0000-\u001f]/g, '').slice(0, 80), email || null, at).run();
    return { id, token };
  }
  async verify(token) {
    if (!TOKEN.test(token || '')) return null;
    const r = await this.db.prepare("SELECT id, name FROM oauth_tokens WHERE hash = ?1 AND kind = 'feed'").bind(await hashOf(token)).first();
    return r ? { id: r.id, name: r.name } : null;
  }
  async list() {
    const r = await this.db.prepare("SELECT id, name, created_at FROM oauth_tokens WHERE kind = 'feed' ORDER BY created_at DESC").all();
    return (r.results || []).map(x => ({ id: x.id, name: x.name, created: new Date(x.created_at * 1000).toISOString() }));
  }
  async revoke(id) {
    const r = await this.db.prepare("DELETE FROM oauth_tokens WHERE id = ?1 AND kind = 'feed'").bind(String(id)).run();
    return (r.meta && r.meta.changes) || 0;
  }
}

module.exports = { view, ics, fold, esc, Feeds, TOKEN, AHEAD, BEHIND };
