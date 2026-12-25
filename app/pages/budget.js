(function () {
'use strict';
const U = window.UI, OV = window.Overview, B = window.Budget, BP = window.BudgetPage, SR = window.Search, { esc } = U;
let OPEN = null, WANT = null, wired = false, spentMode = 'cum';

const listOf = bc => (((bc.doc && bc.doc.plan) || {}).periods || []).slice().sort((a, b) => (a.start < b.start ? -1 : 1));
const short = p => String(p.label || '').replace(/^(\w{3}) (\d+) – \1 (\d+)$/, '$1 $2 – $3');
const whole = v => U.money(v, Math.abs(v) < 1 && Math.abs(v) >= 0.005 ? 2 : 0);
const cents = v => U.money(v, 2);
const days = n => `${n} day${n === 1 ? '' : 's'}`;
const isMonth = p => p.start.slice(8) === '01' && U.addDays(p.end, 1).slice(8) === '01' && p.start.slice(0, 7) === p.end.slice(0, 7);
const frac = (a, b) => (b > 0 ? a / b : a > 0.004 ? 1.01 : 0);
const toneOf = pace => (Math.abs(pace) <= 5 ? ['On plan', 'good'] : pace > 0 ? [`${U.money(pace, 0)} ahead of pace`, 'warn'] : [`${U.money(-pace, 0)} under`, 'good']);
const firstSentence = t => { const m = String(t).match(/^(.*?[.!?])\s+(\S[\s\S]*)$/); return m ? [m[1], m[2]] : [String(t), '']; };
const field = (label, attrs, value, type) => `<label class="b-f"><span class="lbl">${label}</span><input class="field" type="${type || 'text'}" ${attrs} value="${esc(value == null ? '' : value)}"></label>`;
const sw = (on, attrs, label) => `<button type="button" class="sw" role="switch" aria-checked="${!!on}" aria-label="${esc(label)}" ${attrs}><i></i></button>`;

function model(ctx, bc, p) {
  const s = ctx.summary(), A = s && s.period && s.period.id === p.id ? s.A : BP.analyze(bc, p);
  const st = A.opening.projected ? 'ahead' : ctx.today > p.end ? 'ended' : 'live';
  return { p, A, st, T: st === 'live' ? OV.todayView(A, ctx.today) : null };
}

function topBar(ctx, bc, M) {
  const list = listOf(bc), cur = BP.current(list, ctx.today), at = Math.max(0, list.indexOf(cur));
  const shown = list.slice(at, at + 3);
  if (!shown.includes(M.p)) shown.push(M.p);
  const more = list.length - shown.length;
  const sub = document.getElementById('page-sub');
  if (sub) sub.innerHTML = `<span class="seg glass b-periods" role="tablist" aria-label="Budget period">${shown.map(x => `<a role="tab" href="#budget/${encodeURIComponent(x.id)}" aria-selected="${x === M.p}">${esc(short(x))}${x.virtual ? '<span class="b-pl">, planned</span>' : ''}</a>`).join('')}${more > 0 ? `<button type="button" data-b="periods" aria-label="All ${list.length} periods">+${more}</button>` : ''}</span><a class="btn txt b-new" href="#budget/new">${U.icon('plus')}New period</a>`;
  if (ctx.actions) ctx.actions.innerHTML = `<button type="button" class="btn pri" data-b="replan"${M.st === 'live' ? '' : ' disabled'}>${U.icon('refresh')}Re-plan from today</button>`;
}

function strip(bc, M) {
  const { p, A, st } = M, list = listOf(bc), next = list[list.indexOf(p) + 1];
  const day = U.days(p.start, A.today || p.start) + 1;
  const when = st === 'live' ? `day ${day} of ${A.days}` : st === 'ended' ? `ended ${U.dateLabel(p.end)}` : `starts ${U.dateLabel(p.start)} · ${days(A.days)}`;
  const src = next && (bc.costSources ? bc.costSources() : []).find(x => x.onPlan && x.start === U.addDays(next.end, 1));
  const nextLine = next ? `Next: ${esc(short(next))}, ${next.cashGoal == null || next.cashGoal === '' ? 'a spending plan' : `cash goal ${U.money(next.cashGoal, 0)}`}${src ? ` until ${esc(src.name)} starts` : ''}` : '';
  return `<div class="pstrip">
    <span class="name">${U.span(p.start, p.end)}</span><span class="sub">${when}</span>
    ${st === 'live' ? `<span class="ps-m">${U.meter(day / A.days, { label: `Day ${day} of ${A.days}` })}</span>` : ''}
    <span class="sub ps-goal">${A.goalless ? 'a spending plan, no cash goal' : `ends with a cash goal for ${U.dateLabel(U.addDays(p.end, 1))}`}</span>
    <span class="grow"></span>
    ${next ? `<a class="ps-next" href="#budget/${encodeURIComponent(next.id)}"><span>${nextLine}</span>${U.icon('chev')}</a>` : ''}
    <button type="button" class="btn sm out" data-b="period">Edit period</button>
  </div>`;
}

function flags(A) {
  const warn = A.flags.filter(f => f.level === 'warn');
  if (!warn.length) return '';
  return U.card({ title: 'Check first', count: U.count(warn.length), cls: 'b-flags' }, warn.map(flagRow).join(''));
}
const flagRow = f => { const [head, rest] = firstSentence(f.text); return `<details class="b-flag ${f.level}"><summary>${U.icon(f.level === 'warn' ? 'alert' : 'info')}<span>${esc(head)}</span></summary>${rest ? `<p class="note">${esc(rest)}</p>` : ''}</details>`; };

function hero(M) {
  const { p, A, st, T } = M, Tt = A.totals;
  const stats = `<div class="ph-only b-stats">${cashStat(M)}</div>`;
  const where = `<button type="button" class="link ph-only b-wherelink" data-b="where">Where it comes from${U.icon('chev')}</button>`;
  if (st === 'live') {
    const left = T.leftToday, tone = toneOf(T.pace);
    return `<section class="card lit b-hero" aria-label="Left to spend today">
      <div class="b-hh"><p class="lbl">${left >= -0.004 ? 'Left to spend today' : 'Over today’s plan'}</p>${where}</div>
      <p class="figx">${U.fig(Math.abs(left))}</p>
      <p class="b-tone dt-only">${U.badge(tone[0], tone[1])}<span class="sub">since ${U.dateLabel(A.current.at)}</span></p>
      <div class="b-foot">
        <p class="num b-perday">${Tt.perDayFree != null ? `${cents(Tt.perDayFree)} a day from here · ${days(A.after)}` : `${days(A.after)} left`}</p>
        <div class="dt-only">${U.meter(frac(T.spentToday, T.allowance), { label: 'Spent today' })}
          <div class="b-row2"><span class="sub">${T.spentToday >= 0.005 ? `${cents(T.spentToday)} of ${cents(T.allowance)} spent today` : 'Nothing spent yet today'}</span><span class="sub">${U.longDate(A.today)}</span></div></div>
        ${stats}
      </div>
    </section>`;
  }
  const label = st === 'ended' ? (Tt.left >= -0.5 ? 'Left at the end' : 'Over the plan') : A.goalless ? 'Spending plan' : 'To spend';
  const value = st === 'ended' ? Math.abs(Tt.left) : A.pot;
  const badge = st === 'ended' ? U.badge(...toneOf(Tt.pace)) : p.virtual ? U.badge('planned', 'v') : U.badge(`starts ${U.dateLabel(p.start)}`, 'info');
  const line = st === 'ended' ? `${U.money(Tt.spent, 0)} spent of ${U.money(Tt.budget, 0)}` : `${cents(A.potPerDay)} a day · ${days(A.days)}`;
  const from = st === 'ahead' ? `opens with ${U.money(A.opening.cash, 0)}, ${A.opening.fromForecast ? 'the forecast' : 'the previous goal'}` : U.span(p.start, p.end);
  return `<section class="card lit b-hero" aria-label="${label}">
    <div class="b-hh"><p class="lbl">${label}</p>${where}</div>
    <p class="figx">${U.fig(value)}</p>
    <p class="b-tone">${badge}</p>
    <div class="b-foot"><p class="num b-perday">${line}</p><div class="b-row2"><span class="sub">${from}</span></div>${stats}</div>
  </section>`;
}
function cashStat(M) {
  const { A, T, p } = M, end = U.dateLabel(U.addDays(p.end, 1));
  if (A.goalless) return `<div><div class="lbl">Cash on ${end}</div><div class="figm${A.endCash < -0.5 ? ' bad' : ''}">${U.money(A.endCash, 0)}</div><div class="sub">what this plan leaves</div></div>`;
  if (!T) return `<div><div class="lbl">Cash goal, ${end}</div><div class="figm">${U.money(A.goal, 0)}</div><div class="sub num">opens with ${U.money(A.opening.cash, 0)}</div></div>`;
  return `<div><div class="lbl">Cash on ${end}</div><div class="figm">${U.money(T.projectedEnd, 0)}</div><div class="sub num">goal ${U.money(A.goal, 0)}</div></div>`;
}

const spendLines = A => A.lines.filter(l => l.active || Math.abs(l.spent) >= 0.005).sort((a, b) => b.budget - a.budget || b.spent - a.spent);
const hideKey = p => `pepper-budget-hide:${p.id}`;
const spentKey = (M, part) => {
  const by = M.st === 'live' ? 'today' : 'the end', planBy = M.st === 'ahead' ? null : part ? part.planBy : M.A.known ? M.A.totals.expected : null;
  return (part ? `<span class="sub">${part.shown} of ${part.all} lines${M.st === 'ahead' ? '' : ` · ${U.money(part.spent, 0)} spent`}</span>` : '')
    + `<span class="sub"><i class="k-plan"></i>plan${planBy != null ? `, ${U.money(planBy, 0)} by ${by}` : ''}</span>`;
};

function spentCard(M) {
  const { p, A, st } = M, Tt = A.totals;
  const title = st === 'ahead' ? 'Planned spending' : isMonth(p) ? `Spent in ${U.monthName(p.start)}` : 'Spent so far';
  const seg = `<div class="seg sm glass" role="tablist" aria-label="How the chart adds up">${[['cum', 'Cumulative'], ['daily', 'Daily']].map(([k, l]) => `<button type="button" role="tab" data-bmode="${k}" aria-selected="${spentMode === k}">${l}</button>`).join('')}</div>`;
  return `<section class="card b-spent" aria-label="${title}">
    <div class="b-sh"><div><p class="lbl">${title}</p>
    ${st === 'ahead' ? '<p class="sub">how the lines spend it, day by day</p>' : `<p class="figl">${U.money(Tt.spent, 0)} <span class="sub of">of ${U.money(Tt.budget, 0)}</span></p>`}</div>${seg}</div>
    <div class="chart b-chart"></div>
    <div class="b-key">${spentKey(M)}</div>
    <div class="b-chips"></div>
  </section>`;
}
function drawSpent(el, M) {
  const MP = window.MoneyKit, card = el.querySelector('.b-spent');
  if (!MP || !card) return;
  const { p, A, st } = M, n = A.dayList.length, known = st === 'ahead' ? 0 : A.measured, now = Math.max(0, known - 1);
  const lines = spendLines(A), keys = lines.map(l => l.key), hidden = MP.keptSet(hideKey(p));
  for (const k of [...hidden]) if (!keys.includes(k)) hidden.delete(k);
  const host = card.querySelector('.b-chart'), key = card.querySelector('.b-key'), box = card.querySelector('.b-chips');
  box.innerHTML = MP.chips(lines.map(l => ({ key: l.key, label: l.label, color: U.hue(l.key), on: !hidden.has(l.key), value: whole(st === 'ahead' ? l.budget : l.spent) })), { label: 'Categories on the chart', id: 'b-chips' });
  const row = window.Kit.tipRow;
  const draw = () => {
    MP.keepSet(hideKey(p), hidden);
    const shown = lines.filter(l => !hidden.has(l.key)), all = shown.length === lines.length;
    const plan = A.dayList.map((d, k) => shown.reduce((a, l) => a + (l.plan[k] || 0), 0));
    if (!shown.length) { host.innerHTML = '<p class="sub b-none">No lines shown. Turn one on below, or All.</p>'; key.innerHTML = ''; return; }
    const at = now / Math.max(1, n - 1), narrow = MP.phone(), h = narrow ? 188 : 220;
    if (spentMode === 'daily') {
      const day = shown.map(l => l.actual.map((v, k) => (k < known ? Math.max(0, (v || 0) - (k ? l.actual[k - 1] || 0 : 0)) : 0)));
      const step = Math.max(1, Math.ceil(n / (narrow ? 4 : 8)));
      MP.bars(host, {
        h, m: { l: 44, r: 4, t: 10, b: 22 }, label: `Spending each day by category${all ? '' : `, ${shown.length} of ${lines.length} lines`}`, start: now,
        months: A.dayList.map((d, k) => ({ label: k % step === 0 ? U.dateLabel(d) : '', hi: st === 'live' && k === now, groups: [shown.map((l, i) => ({ key: l.key, v: day[i][k], color: U.hue(l.key) }))] })),
        tip: k => { const rows = shown.map((l, i) => [l, day[i][k]]).filter(([, v]) => v >= 0.5).sort((a, b) => b[1] - a[1]);
          return `<div class="t">${U.dateYear(A.dayList[k])}${k < known ? '' : ' · still to come'}</div>${rows.map(([l, v]) => row(U.hue(l.key), l.label, U.money(v, 2))).join('')}${row('', all ? 'Spent that day' : 'These lines', U.money(rows.reduce((a, [, v]) => a + v, 0), 2))}`; },
      });
      key.innerHTML = all ? '' : `<span class="sub">${shown.length} of ${lines.length} lines</span>`;
      return;
    }
    const xTicks = [{ x: 0, label: U.dateLabel(p.start), anchor: 'start' }].concat(st === 'live' && at > 0.12 && at < 0.86 ? [{ x: now, label: 'Today', hi: true }] : [], [{ x: n - 1, label: U.dateLabel(p.end), anchor: 'end' }]);
    const f = MP.stack(host, {
      n, known, h, m: { l: 44, r: 6, t: 10, b: 24 }, yN: narrow ? 3 : 4, xTicks, plan, future: st === 'live' ? now : null,
      label: `${all ? 'Spending' : `Spending in ${shown.length} of ${lines.length} lines`} by category against the plan`,
      layers: shown.map(l => ({ key: l.key, color: U.hue(l.key), vals: l.actual })),
      tip: (k, vals) => `<div class="t">${U.dateYear(A.dayList[k])}${vals ? ' · so far' : ' · still to come'}</div>`
        + (vals ? shown.map((l, i) => [l, vals[i]]).filter(([, v]) => v >= 0.5).reverse().map(([l, v]) => row(U.hue(l.key), l.label, U.money(v, 0))).join('') + row('', all ? 'Spent' : 'These lines', U.money(vals.reduce((a, v) => a + v, 0), 0)) : '')
        + row('var(--ink-3)', 'Plan by then', U.money(plan[k], 0)),
    });
    key.innerHTML = spentKey(M, all ? null : { shown: shown.length, all: lines.length, spent: f.total.length ? f.total[f.total.length - 1] : 0, planBy: known ? plan[now] : null });
  };
  draw();
  MP.wireChips(box.firstElementChild, { host, keys, hidden, change: draw });
  card.querySelectorAll('[data-bmode]').forEach(b => b.addEventListener('click', () => {
    spentMode = b.dataset.bmode;
    card.querySelectorAll('[data-bmode]').forEach(x => x.setAttribute('aria-selected', String(x === b)));
    draw();
  }));
}

function cashCard(M) {
  const { p, A, T, st } = M, end = U.dateLabel(U.addDays(p.end, 1));
  const head = `<div class="ch"><p class="lbl">Cash on ${end}</p><button type="button" class="more" data-b="where">How it’s worked out</button></div>`;
  if (A.goalless) {
    const low = A.endCash < -0.5;
    return `<section class="card b-cash dt-only" aria-label="Cash on ${end}">${head}<p class="figl${low ? ' bad' : ''}">${U.money(A.endCash, 0)}</p><p class="sub">what this plan leaves</p>
      <div class="b-foot"><p class="b-say">${low ? `<span class="bad num">${U.money(-A.endCash, 0)} below $0</span> by the end` : 'No cash goal: the lines are the plan'}</p></div></section>`;
  }
  if (st === 'ahead' || !T) {
    return `<section class="card b-cash dt-only" aria-label="Cash goal">${head}<p class="figl">${U.money(A.goal, 0)}</p><p class="sub">the goal; it opens with ${U.money(A.opening.cash, 0)}</p></section>`;
  }
  const scale = Math.max(T.goal, T.projectedEnd, 1), gap = T.gap;
  const say = gap >= 0.5 ? `<span class="good num">${U.money(gap, 0)} above</span> the goal: ${A.now.kept ? `${U.money(A.now.kept, 0)} of it is from your brokerage sale` : 'the unassigned money'}` : gap <= -0.5 ? `<span class="bad num">${U.money(-gap, 0)} short of</span> the goal` : 'Right on the goal';
  return `<section class="card b-cash dt-only" aria-label="Cash on ${end}">${head}
    <p class="figl">${U.money(T.projectedEnd, 0)}</p>
    <p class="sub">if every line ends ${isMonth(p) ? U.monthName(p.start) : 'the period'} on plan</p>
    <div class="b-foot">${U.meter(Math.max(0, T.projectedEnd) / scale, { tick: T.goal / scale, label: `${U.money(T.projectedEnd, 0)} against a ${U.money(T.goal, 0)} goal` })}
      <div class="b-row2"><span class="sub">$0</span><span class="sub">goal ${U.money(T.goal, 0)}</span></div>
      <p class="b-say">${say}</p></div>
  </section>`;
}

function lineNote(A, l, st) {
  const pc = BP.paceOf(l).cls;
  if (st === 'ahead') return [l.billsTotal >= 0.005 ? `${whole(l.billsTotal)} of bills` : `${cents(l.perDayPlanFree)} a day`, ''];
  if (l.left < -0.5) return [`${U.money(-l.left, 0)} over`, 'bad'];
  if (A.known && pc === 'over') return [`${U.money(l.pace, 0)} ahead of pace`, 'ahead'];
  if (l.billsTotal >= 0.005) {
    const due = l.bills.filter(b => b.date > (A.through || U.addDays(A.period.start, -1)));
    if (!due.length) return [l.bills.length === 1 ? 'bill paid' : 'bills paid', ''];
    return [due.length === 1 ? `${cents(due[0].amount)} due ${U.dateLabel(due[0].date)}` : `${cents(l.billsLeft)} of bills due`, ''];
  }
  if (!A.known) return ['Nothing spent yet', ''];
  return [pc === 'under' ? `${U.money(-l.pace, 0)} under` : 'On pace', ''];
}
function lineRow(A, l, st) {
  const [note, cls] = lineNote(A, l, st), ahead = cls === 'ahead' || cls === 'bad';
  const leftWord = l.left < -0.5 ? 'over' : 'left';
  return `<button type="button" class="cr" data-line="${esc(l.key)}" aria-label="${esc(l.label)}: ${st === 'ahead' ? whole(l.budget) : `${whole(Math.abs(l.left))} ${leftWord} of ${whole(l.budget)}`}">
    ${U.circ(l.key)}<span class="name">${esc(l.label)}</span>
    ${U.meter(frac(l.spent, l.budget), { tone: ahead ? 'over' : undefined, tick: A.known && st !== 'ahead' && l.billsTotal < 0.005 ? Math.min(1, frac(l.expected, l.budget)) : null })}
    ${st === 'ahead' ? `<span class="cr-amt">${whole(l.budget)}</span><span class="of"></span>` : `<span class="cr-amt${l.left < -0.5 ? ' bad' : ''}"><span class="dt-only">${whole(Math.abs(l.left))} ${leftWord}</span><span class="ph-only">${cents(Math.abs(l.left))}</span><span class="sub ph-only">${leftWord}</span></span>
    <span class="of">of ${whole(l.budget)}</span>`}<span class="pn${cls ? ' ' + cls : ''}">${cls === 'ahead' ? U.icon('arrow') : ''}${note}</span>
  </button>`;
}
function categories(M) {
  const { A, st } = M, live = A.lines.filter(l => l.active);
  const fixed = live.filter(l => l.billsTotal >= 0.005).sort((a, b) => b.budget - a.budget);
  const ahead = l => A.known && st !== 'ahead' && BP.paceOf(l).cls === 'over';
  const rest = live.filter(l => !fixed.includes(l)), up = rest.filter(ahead).sort((a, b) => b.pace - a.pace);
  const everyday = up.concat(rest.filter(l => !up.includes(l)).sort((a, b) => b.budget - a.budget));
  const sumOf = (ls, k) => ls.reduce((s, l) => s + l[k], 0);
  const group = (name, ls, tail, cls) => (ls.length ? `<div class="bgrp ${cls}"><div class="gh"><h3>${name}</h3><span class="sub num">${st === 'ahead' ? '' : `${U.money(sumOf(ls, 'spent'), 0)} of `}${U.money(sumOf(ls, 'budget'), 0)}</span>${tail}</div><div class="grows">${ls.map(l => lineRow(A, l, st)).join('')}</div></div>` : '');
  const nUp = up.length + fixed.filter(ahead).length;
  const spare = A.totals.spare;
  return `<section class="card b-cats" aria-label="Categories">
    <div class="ch"><h2>Categories</h2><span class="meta">${live.length} line${live.length === 1 ? '' : 's'}</span>
      ${A.known && st !== 'ahead' ? '<span class="sub b-tickkey"><i></i>where the plan has you today</span>' : '<span class="grow"></span>'}
      <button type="button" class="more" data-b="lines">Edit lines</button></div>
    ${group('Fixed', fixed, '<span class="grow"></span><span class="sub">set by your bills</span>', 'g-fixed')}
    ${group('Everyday', everyday, nUp ? U.badge(`${nUp} ahead of pace`, 'warn') : '', 'g-every')}
    ${live.length ? '' : U.empty('No lines yet', 'Give a category a budget to start.')}
    <div class="bgrp g-spare ph-only"><div class="grows">${Math.abs(spare) >= 1 ? U.row({ name: spare > 0 ? 'Unassigned' : 'Short of the lines', sub: spare > 0 ? 'Not in any category yet' : 'Re-plan to bring them in line', amt: cents(Math.abs(spare)), tone: spare > 0 ? '' : 'bad' }) : ''}${U.row({ name: 'Edit lines', button: 'data-b="lines"', tail: `<span class="chev">${U.icon('chev')}</span>` })}</div></div>
  </section>`;
}

function startRow(l) {
  const on = Math.abs(l.over) <= 0.5, over = l.over > 0.5, word = on ? 'on plan' : over ? 'over' : 'under', said = on ? word : `${whole(Math.abs(l.over))} ${word}`;
  return `<button type="button" class="cr" data-line="${esc(l.key)}" aria-label="${esc(l.label)}: ${said}, started with ${whole(l.budget)}">
    ${U.circ(l.key)}<span class="name">${esc(l.label)}</span>
    ${U.meter(frac(l.spent, l.budget), { tone: over ? 'over' : undefined })}
    <span class="cr-amt${over ? ' bad' : ''}">${on ? word : `<span class="dt-only">${said}</span><span class="ph-only">${cents(Math.abs(l.over))}</span><span class="sub ph-only">${word}</span>`}</span>
    <span class="of">of ${whole(l.budget)}</span><span class="pn"></span>
  </button>`;
}
function startCard(M) {
  const { A, st } = M, S = A.startingPlan;
  if (st === 'ahead' || A.plans.length < 2) return '';
  const total = Math.abs(S.over) <= 0.5 ? 'On the starting plan' : `${U.money(Math.abs(S.over), 2)} ${S.over > 0 ? 'over' : 'under'}`;
  return U.card({ title: 'Against the starting plan', cls: 'b-start' },
    `<p class="figm${S.over > 0.5 ? ' bad' : ''}">${total}</p>
    <p class="sub">the lines started with ${U.money(S.budget, 0)} on ${U.dateLabel(S.at)}</p>
    <div class="b-srows">${S.lines.map(startRow).join('')}</div>`);
}

function waterfall(M) {
  const { p, A, st } = M, Tt = A.totals, end = U.dateLabel(U.addDays(p.end, 1)), c = A.now.cash;
  const gap = c.ledger != null && Math.abs(c.fromBalances - c.ledger) >= 25;
  const on = st === 'ahead' ? A.onTheWayAtStart : A.onTheWayNow, res = st === 'ahead' ? A.reservedAtStart : A.reservesLeft;
  const coming = A.incoming.filter(x => !x.received), allInterest = coming.length && coming.every(x => x.kind === 'interest');
  const steps = [st === 'ahead'
    ? { label: 'Cash at the start', ex: A.opening.fromForecast ? 'Your plan’s forecast for that morning' : 'The previous period’s goal', v: A.opening.cash, kind: 'start' }
    : { label: 'Cash today', ex: gap ? `From your transactions; balances say ${cents(c.fromBalances)}` : 'Checking and savings, less what’s on your cards', v: c.total, kind: 'start' }];
  if (on >= 0.005) steps.push({ op: '+', label: 'On its way', ex: allInterest ? 'Interest landing before the period ends' : 'Paybacks, pay and interest due before it ends', v: on, kind: 'in' });
  if (A.goalless) steps.push({ op: '−', label: st === 'ahead' ? 'Spending plan' : 'Left in your spending plan', ex: 'What the lines still hold', v: -(st === 'ahead' ? A.pot : Math.max(0, Tt.left)), kind: 'out' });
  else steps.push({ op: '−', label: `Cash goal for ${end}`, ex: `What ${isMonth(p) ? U.monthName(p.start) : 'this period'} has to leave in the bank`, v: -A.goal, kind: 'out' });
  if (!A.goalless && st !== 'ahead' && A.now.kept) steps.push({ op: '−', label: 'From your brokerage sale', ex: 'Kept out of what you have to spend', v: -A.now.kept, kind: 'out' });
  if (res >= 0.005) steps.push({ op: '−', label: 'Reserved', ex: 'Big expenses set aside this period', v: -res, kind: 'out' });
  else if (res <= -0.005) steps.push({ op: '+', label: 'Paid back from earlier', ex: 'Money coming back from expenses already fronted', v: -res, kind: 'in' });
  const total = A.goalless ? A.endCash : st === 'ahead' ? A.pot : A.now.replanPot;
  let run = 0;
  const peak = Math.max(1, ...steps.map(s => (run += s.v)), steps[0].v);
  run = 0;
  const at = v => Math.max(0, Math.min(1, v / peak)) * 100;
  const bar = (from, to, bg) => `<span class="tr"><i style="left:${at(Math.min(from, to)).toFixed(2)}%;width:${(at(Math.max(from, to)) - at(Math.min(from, to))).toFixed(2)}%;background:${bg}"></i></span>`;
  const BG = { start: 'var(--ink-3)', in: 'var(--good)', out: 'color-mix(in srgb, var(--acc-ink) 38%, transparent)' };
  const rows = steps.map((s, k) => { const from = run; run += s.v; return `<div class="ws${k ? '' : ' first'}"><span class="op">${s.op || ''}</span><span class="lab">${s.label}</span><span class="amt${s.kind === 'in' ? ' good' : ''}">${s.kind === 'in' ? U.signed(s.v, 2) : cents(s.v)}</span><span class="ex">${s.ex}</span>${bar(from, run, BG[s.kind])}</div>`; }).join('');
  const tot = `<div class="ws tot"><span class="op">=</span><span class="lab">${A.goalless ? `Cash on ${end}` : 'To spend'}</span><span class="amt${total < -0.5 ? ' bad' : ''}">${cents(total)}</span>${bar(0, Math.max(0, total), 'linear-gradient(90deg, var(--rim-a), var(--rim-b))')}</div>`;
  let split = '';
  if (!A.goalless) {
    const held = st === 'ahead' ? total - Tt.unallocated : Tt.left, spare = st === 'ahead' ? Tt.unallocated : Tt.spare, w = total > 0 ? Math.min(1, Math.max(0, held / total)) : 0;
    split = `<div class="b-split">
      <div class="b-sbar" role="img" aria-label="${cents(held)} in the lines, ${cents(spare)} ${spare >= 0 ? 'unassigned' : 'short'}"><i style="width:${(w * 100).toFixed(1)}%"></i>${spare > 0.5 ? `<b style="left:calc(${(w * 100).toFixed(1)}% + 4px)"></b>` : ''}</div>
      <div class="b-sk"><div><div class="sub"><span class="pdot" style="background:var(--rim-b)"></span>In the lines</div><div class="amt l">${cents(held)}</div></div><div><div class="sub"><span class="pdot" style="background:var(--ink-4)"></span>${spare >= -0.5 ? 'Unassigned' : 'Short'}</div><div class="amt l${spare < -0.5 ? ' bad' : ''}">${cents(Math.abs(spare))}</div></div></div>
    </div>`;
  }
  const pace = st === 'ahead' ? `${cents(A.potPerDay)} a day for ${days(A.days)}.` : Tt.billsLeft >= 1 ? `The lines, less ${cents(Tt.billsLeft)} of bills still due, set today’s pace.` : 'The lines set today’s pace.';
  return `<section class="card b-where" id="b-where" aria-label="Where the number comes from" tabindex="-1">
    <div class="ch"><h2>Where the number comes from</h2>${st === 'ahead' ? '<span class="meta">projected</span>' : ''}</div>
    ${rows}${tot}${split}<p class="sub b-pace">${pace}</p>
    <details class="b-fold"><summary>${st === 'ahead' ? 'Accounts, reserves and re-plans' : 'How cash today is counted'}</summary><div class="b-rcpt">${receipt(M)}</div></details>
  </section>`;
}
function receipt(M) {
  const { A, st } = M, Tt = A.totals, end = U.addDays(A.period.end, 1);
  const rl = (l, v, cls) => `<div class="rl${cls ? ' ' + cls : ''}"><span>${l}</span><b class="num">${cents(v)}</b></div>`;
  const rs = (l, v) => `<div class="rs"><span>${l}</span><span class="num">${v == null ? '' : cents(v)}</span></div>`;
  if (st === 'ahead') {
    const alloc = A.lines.reduce((a, l) => a + (+(A.current.budgets || {})[l.key] || 0), 0);
    return rl('Cash at the start', A.opening.cash)
      + (A.onTheWayAtStart ? rl('Money on its way', A.onTheWayAtStart) + A.incoming.filter(x => x.dueAtStart).map(x => rs(esc(x.label), x.dueAtStart)).join('') : '')
      + (A.goalless ? rl('Spending plan', -A.pot) : rl(`Cash goal for ${U.dateYear(end)}`, -A.goal))
      + rl(A.reservedAtStart < -0.005 ? 'Paid back from earlier' : 'Big expenses reserved', -A.reservedAtStart) + A.reserves.map(r => rs(esc(r.label), r.reserved)).join('')
      + (A.goalless ? rl(`Cash on ${U.dateYear(end)}`, A.endCash, 'tot') : rl('To spend', A.pot, 'tot'))
      + rs(`Assigned to categories${Math.abs(Tt.unallocated) >= 1 ? `, ${cents(Math.abs(Tt.unallocated))} ${Tt.unallocated > 0 ? 'buffer' : 'over'}` : ''}`, alloc);
  }
  const c = A.now.cash, P = c.parts, gap = c.ledger != null && Math.abs(c.fromBalances - c.ledger) >= 25;
  const still = A.incoming.map(x => ({ label: x.label, amount: B.stillToCome(x) })).filter(x => x.amount > 0.005)
    .concat(A.reserves.filter(r => r.owed > 0.005).map(r => ({ label: `${r.payback.from || 'Paid back'}: ${r.payback.for || r.label}`, amount: r.owed })));
  const held = A.reserves.filter(r => r.left > 0.005);
  const cash = P ? rl(`Cash on ${U.dateLabel(P.from)}`, P.opening) + A.opening.rows.map(r => rs(esc(r.name), r.balance)).join('')
      + (A.opening.pendingNet ? rs('Pending, not in the balances yet', -A.opening.pendingNet) : '')
      + (A.opening.betweenAccounts ? rs(A.opening.betweenAccounts > 0 ? 'On its way between your accounts' : 'In two of your accounts at once', A.opening.betweenAccounts) : '')
      + rl(`Spent since ${U.dateLabel(P.from)}`, -P.spent)
      + (P.arrived >= 0.005 ? rl('Money that arrived', P.arrived) + P.arrivedItems.map(x => rs(`${esc(x.label)}${x.on ? `, ${U.dateLabel(x.on)}` : ''}`, x.amount)).join('') : '')
      + (P.interest >= 0.005 ? rl('Interest', P.interest) : '') + (P.invested >= 0.005 ? rl('Moved to investments', -P.invested) : '')
      + rl('Cash today', c.total, 'tot') + (gap ? rs('Your balances say', c.fromBalances) : '')
    : rl('Cash today', c.total) + c.rows.map(r => rs(esc(r.name), r.balance || 0)).join('');
  const set = A.plans.filter(pl => pl.basis), mid = set.length > 3 ? set.slice(1, -2) : [];
  const plans = set.map(pl => (mid.includes(pl) ? (pl === mid[0] ? rs(`${mid.length} more re-plans, ${U.dateLabel(mid[0].at)}–${U.dateLabel(mid[mid.length - 1].at)}`, null) : '')
    : rs(`${pl === A.plans[0] ? 'Set' : pl.auto ? 'Daily re-plan' : 'Re-planned'} ${U.dateLabel(pl.at)} from ${cents(pl.basis.cash)} cash`, pl.basis.pot))).join('');
  return cash + (still.length ? rl('Still on its way', A.onTheWayNow) + still.map(x => rs(esc(x.label), x.amount)).join('') : '')
    + (A.goalless ? rl('Left in your spending plan', -Math.max(0, Tt.left)) : rl(`Cash goal for ${U.dateYear(end)}`, -A.goal))
    + (!A.goalless && A.now.kept ? rl('From your brokerage sale, kept out of To spend', -A.now.kept) : '')
    + (held.length ? rl('Big expenses still reserved', -A.reservesLeft) + held.map(r => rs(esc(r.label), r.left)).join('') : '')
    + (A.goalless ? rl(`Cash on ${U.dateYear(end)}`, A.endCash, 'tot') : rl('To spend', A.now.replanPot, 'tot'))
    + (plans ? `<div class="rl"><span>How the plan was set</span></div>${plans}` : '');
}

function arrivedOf(A) {
  const out = [];
  for (const x of A.incoming) if (x.received && x.receivedFrom === 'feed') out.push({ label: x.label, amount: +x.receivedAmount || +x.amount || 0, on: x.receivedOn, how: 'Arrived' });
  for (const r of A.reserves) if (r.owes && r.owed <= 0.5) out.push({ label: `${r.payback.from || 'Paid back'}: ${r.payback.for || r.label}`, amount: r.paidBack, on: null, how: 'Paid back' });
  for (const dp of A.incomeIn) out.push({ label: dp.name, amount: dp.amount, on: dp.date, how: 'Arrived' });
  return out;
}
function onItsWay(M) {
  const { A, p } = M, rows = [];
  A.incoming.forEach((x, k) => {
    if (x.received && x.receivedFrom === 'feed') return;
    if (x.kind === 'interest') {
      rows.push(`<button type="button" class="row" data-inc="${k}"><span class="circ" style="--h:var(--info)">${U.icon('bank')}</span><div class="grow"><div class="name">${esc(x.label)}</div><div class="sub">Lands ${U.dateLabel(x.date)}${x.apy ? ` · ${x.apy}% a year` : ''}</div></div>${x.estimate ? U.badge('estimate') : `<span class="amt">${cents(x.amount)}</span>`}</button>`
        + (x.estimate ? `<div class="b-nest">${x.earned >= 0.005 ? `<div class="row"><span class="grow sub">Earned so far</span><span class="amt">${cents(x.earned)}</span></div>` : ''}<div class="row"><span class="grow sub">More by ${U.dateLabel(x.cycleTo)}</span><span class="amt">${cents(x.projected)}</span></div></div>` : ''));
      return;
    }
    rows.push(U.row({ button: `data-inc="${k}"`, lead: `<span class="circ" style="--h:var(--good)">${U.icon('coins')}</span>`, name: esc(x.label), sub: `${x.received ? 'Received' : x.estimate ? (x.kind === 'vest' ? 'After tax' : 'From your plan') : 'Expected'}${x.date ? ` ${U.dateLabel(x.date)}` : ''}`, amt: cents(x.received ? x.amount : B.stillToCome(x)), tail: x.estimate ? U.badge('estimate') : '' }));
  });
  for (const r of A.reserves) if (r.owes && r.owed > 0.5) rows.push(U.row({ lead: `<span class="circ" style="--h:var(--good)">${U.icon('arrow')}</span>`, name: esc(`${r.payback.from || 'Paid back'}: ${r.payback.for || r.label}`), sub: r.paidBack >= 0.5 ? `${whole(r.paidBack)} of their ${whole(r.owes)} back` : `their share${r.payback.by ? `, by ${U.dateLabel(r.payback.by)}` : ''}`, amt: cents(r.owed) }));
  const done = arrivedOf(A);
  return U.card({ title: 'Money on its way', cls: 'b-onway', tools: '<button type="button" class="more" data-b="add-in">Add money you expect</button>' },
    (rows.length ? rows.join('') : `<p class="sub">Nothing is on its way now.</p>`)
    + (done.length ? `<details class="b-fold"><summary>Arrived since ${U.dateLabel(p.start)} · ${done.length}</summary>${done.map(x => U.row({ name: esc(x.label), sub: `${x.how}${x.on ? ` ${U.dateLabel(x.on)}` : ''}`, amt: cents(x.amount) })).join('')}</details>` : ''));
}
function reserved(M) {
  const { A } = M;
  const rows = A.reserves.map((r, k) => {
    const lead = r.invest ? `<span class="circ" style="--h:var(--acc-ink)">${U.icon('chart')}</span>` : r.expense ? U.circ('trip', 'plane', true) : `<span class="circ" style="--h:var(--acc-ink)">${U.icon('calendar')}</span>`;
    const sub = r.invest ? `${r.moved ? 'Moved' : 'Moves'} ${U.dateLabel(r.date)} · a planned buy`
      : r.closed ? `closed ${U.dateLabel(r.closesOn)}${r.released >= 1 ? `, ${whole(r.released)} back` : ''}`
      : `${r.date ? `${U.dateLabel(r.date)} · ` : ''}${r.part && r.reserved < 0 ? 'paid back to you' : (r.paidBefore || r.spentBefore > 0.5) && r.reserved < 0.5 ? 'paid early' : r.reserved < -0.005 ? 'paid back early' : `${whole(r.spent)} spent of ${whole(r.reserved)}`}`;
    return U.row({ button: `data-res="${k}"`, lead, name: esc(r.label), sub, amt: cents(r.left), tone: r.over ? 'bad' : '' });
  });
  return U.card({ title: 'Reserved', cls: 'b-res', more: ['Reserve for a plan', '#plans'] },
    (rows.length ? rows.join('') : `<p class="sub">Nothing set aside this period.</p>`) + '<button type="button" class="btn sm txt b-addres" data-b="add-out">' + U.icon('plus') + 'Add a big expense</button>');
}

function history(A) {
  const list = A.plans.slice().reverse();
  const rowOf = (pl, k) => {
    const note = String(pl.note || ''), cut = note.indexOf(':');
    const name = cut > 0 ? note.slice(0, cut) : pl === A.plans[0] ? 'Starting split' : pl.auto ? 'Daily re-plan' : 'Re-planned';
    const rest = cut > 0 ? note.slice(cut + 1).trim().replace(/\.$/, '') : pl.basis ? `${cents(pl.basis.pot)} to spend from ${cents(pl.basis.cash)} cash` : '';
    return `<div class="hist${k ? '' : ' first'}"><span class="sub num">${U.dateLabel(pl.at)}</span><span class="h-mid"><span class="name">${esc(name.charAt(0).toUpperCase() + name.slice(1))}</span><span class="sub">${esc(rest.charAt(0).toUpperCase() + rest.slice(1))}</span></span>${U.badge(pl.auto ? 'Pepper' : 'you')}</div>`;
  };
  return U.card({ title: 'Plan history', cls: 'b-hist', tools: '<span class="sub b-histnote">A re-plan splits what’s left by a usual month, less each line’s bills.</span>' },
    list.slice(0, 4).map(rowOf).join('') + (list.length > 4 ? `<details class="b-fold"><summary>${list.length - 4} earlier</summary>${list.slice(4).map((pl, k) => rowOf(pl, k + 1)).join('')}</details>` : ''));
}

function notes(A, st) {
  const shown = new Set(['payback', 'incoming'].concat(st === 'ahead' || A.goalless ? [] : ['plan']));
  const info = A.flags.filter(f => f.level === 'info' && !shown.has(f.kind));
  if (!info.length) return '';
  return `<section class="card b-notes" aria-label="Notes on the data"><details class="b-fold"><summary>Notes on the data · ${info.length}</summary>${info.map(flagRow).join('')}</details></section>`;
}

function render(el, ctx) {
  const bc = ctx.budgetCtx(), list = listOf(bc);
  if (ctx.arg === 'new' || !list.length) return setup(el, ctx, bc);
  const p = list.find(x => x.id === ctx.arg) || BP.current(list, ctx.today);
  const M = model(ctx, bc, p);
  topBar(ctx, bc, M);
  el.innerHTML = `<div class="b-page">
    ${flags(M.A)}${strip(bc, M)}
    <div class="grid b-three">${hero(M)}${cashCard(M)}${spentCard(M)}</div>
    <div class="grid b-main">
      <div class="col b-left">${categories(M)}${startCard(M)}${history(M.A)}${notes(M.A, M.st)}</div>
      <div class="col b-right">${waterfall(M)}${onItsWay(M)}${reserved(M)}</div>
    </div>
  </div>`;
  drawSpent(el, M);
  wire(el, ctx, bc, M);
  const o = WANT || (OPEN && panelShown() ? OPEN : null);
  WANT = null;
  if (o) openPanel(ctx, bc, M, o);
  else OPEN = null;
}

const panelShown = () => { const el = document.getElementById('hub-insp'); return !!el && !el.hidden; };
function closePanel(ctx) { OPEN = null; ctx.panel.hide(); }
function onceGlobal(ctx) {
  if (wired) return;
  wired = true;
  const close = () => { if (OPEN) closePanel(ctx); };
  document.addEventListener('click', e => { if (e.target.closest && e.target.closest('#hub-insp-close, #hub-insp-scrim')) close(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
}

function wire(el, ctx, bc, M) {
  onceGlobal(ctx);
  const on = (root, sel, ev, fn) => root && root.querySelectorAll(sel).forEach(b => b.addEventListener(ev, () => fn(b)));
  const go = b => {
    const a = b.dataset.b;
    if (a === 'where') { const w = el.querySelector('#b-where'); if (w) { w.scrollIntoView({ behavior: 'smooth', block: 'start' }); w.focus({ preventScroll: true }); } return; }
    openPanel(ctx, bc, M, { kind: a });
  };
  on(el, '[data-b]', 'click', go);
  on(ctx.actions, '[data-b]', 'click', go);
  on(document.getElementById('page-sub'), '[data-b]', 'click', go);
  on(el, '[data-line]', 'click', b => openPanel(ctx, bc, M, { kind: 'line', key: b.dataset.line }));
  on(el, '[data-inc]', 'click', b => openPanel(ctx, bc, M, { kind: 'inc', key: +b.dataset.inc }));
  on(el, '[data-res]', 'click', b => openPanel(ctx, bc, M, { kind: 'res', key: +b.dataset.res }));
}

const PANELS = {
  line(M, o, bc) {
    const { A, p, st } = M, l = A.lines.find(x => x.key === o.key);
    if (!l) return null;
    const lately = (p.follow || p.virtual) && st === 'ahead' ? BP.lately(bc) : null, w = +(p.weights || {})[l.key] || 0;
    const kv = [['Spent', cents(l.spent)]].concat(A.known && st !== 'ahead' ? [['Plan by today', cents(l.expected)], ['Pace', lineNote(A, l, st)[0]]] : [])
      .concat(st === 'live' && l.perDayFree != null ? [['A day from here', cents(l.perDayFree)]] : []).concat(w ? [['Usual month', cents(w)]] : [])
      .concat(lately && lately.byCat[l.key] ? [['You, lately', `${whole(lately.byCat[l.key])} a month`]] : [])
      .concat(p.follow ? [['Budget from', (p.edited || []).includes(l.key) ? 'you' : 'the simulation']] : []);
    const through = A.through || U.addDays(p.start, -1);
    return { title: l.label, html: `<p class="figm${l.left < -0.5 ? ' bad' : ''}">${cents(Math.abs(l.left))} ${l.left < -0.5 ? 'over' : 'left'}</p><p class="sub">of ${cents(l.budget)} for the period</p>
      ${U.meter(frac(l.spent, l.budget), { tick: A.known && st !== 'ahead' ? Math.min(1, frac(l.expected, l.budget)) : null })}
      <div>${kv.map(([k, v]) => `<div class="kv"><span class="k">${k}</span><span class="v amt">${v}</span></div>`).join('')}</div>
      ${l.bills.length ? `<div><p class="lbl">Bills in it</p>${l.bills.map(b => U.row({ name: esc(b.name), sub: U.dateLabel(b.dueOn || b.date), amt: cents(b.amount), tail: U.badge(b.date > through ? 'due' : 'paid', b.date > through ? '' : 'good') })).join('')}</div>` : ''}
      ${field('Budget for the period', `data-p="line" data-k="${esc(l.key)}" min="0" step="10" inputmode="decimal"`, Math.round(l.budget * 100) / 100, 'number')}` };
  },
  lines(M) {
    const { A } = M;
    return { title: 'Edit lines', html: `<p class="sub">Each line’s budget for the whole period.</p><div>${A.lines.map(l => `<label class="row b-lrow">${U.circ(l.key)}<span class="grow name">${esc(l.label)}</span><input class="field b-num" type="number" min="0" step="10" inputmode="decimal" data-p="line" data-k="${esc(l.key)}" value="${Math.round(l.budget * 100) / 100}" aria-label="${esc(l.label)} budget"></label>`).join('')}</div>
      <div class="kv"><span class="k">All lines</span><span class="v amt">${cents(A.totals.budget)}</span></div>` };
  },
  period(M, o, bc) {
    const { A, p } = M, many = listOf(bc).length > 1, c = A.now.cash, bal = c.fromBalances != null ? c.fromBalances : c.total;
    const opening = A.opening.projected ? `${A.opening.fromForecast ? 'Your plan’s forecast' : 'The previous period’s goal'}: ${cents(A.opening.cash)}.` : `${cents(A.opening.cash)} on ${U.dateLabel(A.opening.asOf)}, from your balances. Now ${cents(c.ledger != null ? c.ledger : bal)}${c.ledger != null && Math.abs(bal - c.ledger) >= 1 ? `; balances say ${cents(bal)}` : ''}.`;
    const how = [A.opening.source, ...A.opening.corrections].filter(Boolean).map(said => esc(said.replace(/\d{4}-\d\d-\d\d/g, d => U.dateLabel(d))).replace(/\.?$/, '.')).join(' ');
    return { title: 'Edit period', html: `${field('Name', 'data-p="field" data-k="label"', p.label)}
      <div class="b-pair">${field('Starts', 'data-p="field" data-k="start"', p.start, 'date')}${field('Ends', 'data-p="field" data-k="end"', p.end, 'date')}</div>
      <p class="sub">${days(A.days)}${A.today && A.today >= p.start && A.today <= p.end ? `, ${A.after} still to come` : ''}</p>
      ${field(`Cash on ${U.dateLabel(U.addDays(p.end, 1))}`, 'data-p="field" data-k="cashGoal" step="100" placeholder="None: a spending plan"', p.cashGoal, 'number')}
      ${A.goalless ? '<p class="sub">No goal: the lines are the plan.</p>' : ''}
      <div><p class="lbl">Opening cash</p><p class="note">${opening}</p>${how ? `<p class="note">${how}</p>` : ''}</div>
      <button type="button" class="btn out sm" data-p="reopen">${A.opening.projected ? 'Start with today’s balances' : 'Retake from latest balances'}</button>
      ${many && !p.virtual ? `<div class="b-del"><button type="button" class="btn dng sm" data-p="ask-del">Delete this period</button><span class="b-confirm" hidden><span class="sub">Delete ${esc(p.label)}?</span><button type="button" class="btn dng sm" data-p="del">Delete</button><button type="button" class="btn sm txt" data-p="keep">Keep</button></span></div>` : ''}` };
  },
  replan(M) {
    const { A } = M, R = BP.replanView(A), b = R.next.basis;
    const kv = [['Cash today', cents(b.cash)], ['On its way', U.signed(b.onTheWay, 2)]].concat(A.goalless ? [] : [['Cash goal', cents(-b.goal)]]).concat([['Reserves left', cents(-b.reserves)]])
      .concat(b.spentToday ? [['Spent today', U.signed(b.spentToday, 2)]] : []).concat([['To spend', cents(b.pot)]]);
    return { title: 'Re-plan from today', html: `${R.stale ? `<p class="b-warn">${U.icon('alert')}Spending is in only through ${U.dateLabel(A.through)}. Refresh first.</p>` : ''}
      <p class="figm">${cents(b.pot)} <span class="sub of">for ${days(R.days)}</span></p>
      <p class="sub">${cents(R.planDay)} a day${R.billsDue >= 1 ? ` after ${cents(R.billsDue)} of bills` : ''}. You start ${whole(Math.abs(R.startUnder))} ${R.startUnder >= 0 ? 'under' : 'over'}.</p>
      <div>${kv.map(([k, v], i) => `<div class="kv${i === kv.length - 1 ? ' b-kvt' : ''}"><span class="k">${k}</span><span class="v amt">${v}</span></div>`).join('')}</div>
      <div><p class="lbl">New budgets for the rest</p>${R.rows.map(r => `<div class="row b-rp"><span class="grow"><span class="name">${esc(r.label)}</span><span class="sub">${r.left < -0.5 ? `${whole(-r.left)} over now` : `${whole(Math.max(0, r.left))} left now`}</span></span><span class="r"><span class="amt">${whole(r.budget)}</span><span class="sub${r.change >= 0.5 ? ' good' : r.change <= -0.5 ? ' warn' : ''}">${Math.abs(r.change) < 0.5 ? 'same' : U.signed(r.change, 0)}</span></span></div>`).join('')}</div>
      ${R.held.length ? `<p class="sub b-wrap">${R.held.map(r => esc(r.label)).join(', ')} start${R.held.length === 1 ? 's' : ''} again from ${R.held.some(r => r.due > 0) ? 'the bills still due' : '$0'}.</p>` : ''}
      <div class="b-acts"><button type="button" class="btn pri" data-p="use-replan">Use this plan</button><button type="button" class="btn txt" data-p="close">Cancel</button></div>` };
  },
  inc(M, o) {
    const { A } = M, x = A.incoming[o.key];
    if (!x) return null;
    const kv = [['Amount', cents(x.amount)]].concat(x.receivedSoFar && !x.received ? [['Arrived so far', cents(x.receivedSoFar)], ['Still to come', cents(B.stillToCome(x))]] : []).concat(x.date ? [['Lands', U.dateLabel(x.date)]] : []).concat(x.kind === 'interest' && x.estimate ? [['Earned so far', cents(x.earned || 0)], [`More by ${U.dateLabel(x.cycleTo)}`, cents(x.projected || 0)], ['Rate', `${x.apy}% a year`]] : [])
      .concat((x.includes || []).map(i => [i.label, cents(i.amount)]));
    if (x.estimate || x.kind === 'interest') return { title: x.label, html: `${kv.map(([k, v]) => `<div class="kv"><span class="k">${esc(k)}</span><span class="v amt">${v}</span></div>`).join('')}<p class="sub">${x.kind === 'interest' ? 'An estimate. It updates with each refresh.' : x.kind === 'vest' ? 'After tax, from your plan.' : 'From your plan; matched to your deposits as they land.'}</p>` };
    return { title: x.label, html: `${field('Name', 'data-p="row" data-k="label"', x.label)}${field('Amount', 'data-p="row" data-k="amount" step="10" inputmode="decimal"', x.amount, 'number')}
      <div class="kv"><span class="k">Received</span><span class="v">${sw(x.received, 'data-p="received"', 'Received')}</span></div>
      <button type="button" class="btn dng sm" data-p="remove">Remove</button>` };
  },
  res(M, o, bc) {
    const { A, p } = M, r = A.reserves[o.key];
    if (!r) return null;
    const tags = (r.match || []).concat(r.ownKey && !(r.match || []).includes(r.ownKey) ? [r.ownKey] : []);
    const kv = [['Left', cents(r.left)], ...(r.invest ? [] : [['Spent since', `${cents(r.spent)}${tags.length ? ` · ${esc(tags.map(m => m.replace('events/', '')).join(', '))}` : ''}`]]), ...(r.closesOn && !r.invest ? [[r.closed ? 'Closed' : 'Closes', U.dateLabel(r.closesOn)]] : []),
      ...(r.reimbursed && +r.reimbursed.amount >= 0.5 ? [['Back in your pay', cents(+r.reimbursed.amount)]] : []), ...(r.owes ? [['Their share', `${cents(r.owed)} still owed`]] : [])];
    const info = kv.map(([k, v]) => `<div class="kv"><span class="k">${k}</span><span class="v amt">${v}</span></div>`).join('');
    if (r.expense) return { title: r.label, html: `<div class="kv"><span class="k">In this period</span><span class="v amt">${cents(+r.total || 0)}</span></div>${info}<a class="btn out sm" href="#plans/${encodeURIComponent(r.expense)}">Open the plan</a>` };
    const ro = r.parent || r.carried || r.part ? ' disabled' : '';
    const ev = r.event && !r.parent && !r.part && ((bc.eventsDoc && bc.eventsDoc.plan && bc.eventsDoc.plan.events) || []).find(e => e.id === r.id), hap = ev && ev.happens, hv = typeof hap === 'string' ? hap : (hap && hap.from) || '';
    return { title: r.label, html: `${field('Name', `data-p="row" data-k="label"${ro}`, r.label)}
      <div class="b-pair">${field('When', `data-p="row" data-k="date"${ro}`, r.date || '', 'date')}${field(r.owes ? 'Your share' : 'Total', `data-p="row" data-k="total" min="0" step="10"${ro}`, +r.total || 0, 'number')}</div>
      ${!r.invest && r.spentBeforeFrom !== 'feed' ? field(`Spent before ${U.dateLabel(p.start)}`, `data-p="row" data-k="spentBefore" min="0" step="10"${ro}`, +r.spentBefore || 0, 'number') : ''}
      ${ev ? field('Happens', 'data-p="row" data-k="happens"', hv, 'date') : ''}
      ${info}${r.parent ? '<p class="sub">Spread over several months; change it in your events.</p>' : r.carried ? '<p class="sub">Carried from an earlier period until you pay it.</p>' : r.part && !r.part.settled ? `<p class="sub">The part you’ve paid of what’s due ${U.dateLabel(r.part.due)}. Change it in that period.</p>` : `${r.part ? `<p class="sub">Paid before it was due on ${U.dateLabel(r.part.due)}.</p>` : '<button type="button" class="btn dng sm" data-p="remove">Remove from your plan</button>'}`}` };
  },
  'add-in': M => addForm(M, false),
  'add-out': M => addForm(M, true),
  periods(M, o, bc) {
    return { title: 'Periods', html: listOf(bc).map(x => U.row({ href: `#budget/${encodeURIComponent(x.id)}`, name: esc(x.label), sub: `${U.span(x.start, x.end)}${x.cashGoal == null || x.cashGoal === '' ? ' · spending plan' : ` · goal ${U.money(x.cashGoal, 0)}`}`, tail: x.virtual ? U.badge('planned', 'v') : x === M.p ? U.badge('open') : '' })).join('') + '<a class="btn out sm" href="#budget/new">New period</a>' };
  },
};
function addForm(M, out) {
  const { p } = M;
  return { title: out ? 'Add a big expense' : 'Add money you expect', html: `${field('Name', 'data-f="label" required', '')}
    <div class="b-pair">${field('When', 'data-f="date"', out ? p.end : p.start, 'date')}${field('Amount', 'data-f="amount" min="0" step="10" inputmode="decimal"', '', 'number')}</div>
    <p class="sub">It goes on your events, so the forecast counts it too.</p>
    <div class="b-acts"><button type="button" class="btn pri" data-p="add">Add</button><button type="button" class="btn txt" data-p="close">Cancel</button></div>` };
}

function openPanel(ctx, bc, M, o) {
  const view = PANELS[o.kind] && PANELS[o.kind](M, o, bc);
  if (!view) return;
  OPEN = o;
  const body = ctx.panel.show(view.title, '', `<div class="b-panel">${view.html}</div>`);
  ctx.panel.set(true);
  if (!body) return;
  const { p, A } = M, again = () => ctx.rerender();
  const edit = (change, close) => { BP.edit(bc, change); if (close) closePanel(ctx); again(); };
  const num = v => parseFloat(v);
  body.querySelectorAll('input[data-p="line"]').forEach(inp => inp.addEventListener('change', () => {
    const v = num(inp.value), l = A.lines.find(x => x.key === inp.dataset.k);
    if (!l || !isFinite(v) || v < 0) return;
    edit(E => E.line(p, l, v));
  }));
  body.querySelectorAll('input[data-p="field"]').forEach(inp => inp.addEventListener('change', () => {
    const f = inp.dataset.k;
    if (inp.type === 'date' && !inp.value) return;
    edit(E => E.field(p, f, f === 'cashGoal' && inp.value === '' ? null : inp.type === 'number' ? num(inp.value) || 0 : inp.value));
  }));
  const row = o.kind === 'inc' ? A.incoming[o.key] : o.kind === 'res' ? A.reserves[o.key] : null, sign = o.kind === 'res' ? -1 : 1;
  body.querySelectorAll('input[data-p="row"]').forEach(inp => inp.addEventListener('change', () => edit(E => E.row(p, row, inp.dataset.k, inp.type === 'number' ? num(inp.value) : inp.value, sign))));
  const btn = (k, fn) => body.querySelectorAll(`[data-p="${k}"]`).forEach(b => b.addEventListener('click', () => fn(b)));
  btn('received', b => edit(E => E.row(p, row, 'received', b.getAttribute('aria-checked') !== 'true', 1)));
  btn('remove', () => edit(E => E.remove(p, row, o.kind === 'res'), true));
  btn('reopen', () => edit(E => E.reopen(p)));
  btn('ask-del', b => { b.hidden = true; body.querySelector('.b-confirm').hidden = false; });
  btn('keep', () => { body.querySelector('[data-p="ask-del"]').hidden = false; body.querySelector('.b-confirm').hidden = true; });
  btn('del', () => { BP.edit(bc, E => E.drop(p)); closePanel(ctx); ctx.go('#budget'); again(); });
  btn('use-replan', () => edit(E => E.replan(p, A), true));
  btn('close', () => closePanel(ctx));
  btn('add', () => {
    const val = k => (body.querySelector(`[data-f="${k}"]`) || {}).value || '';
    const label = val('label').trim(), amount = Math.abs(num(val('amount')) || 0);
    if (!label || !amount) { const bad = body.querySelector(`[data-f="${label ? 'amount' : 'label'}"]`); if (bad) { bad.setAttribute('aria-invalid', 'true'); bad.focus(); } return; }
    edit(E => E.add(p, o.kind === 'add-out', { label, amount, date: val('date') }), true);
  });
}

function setup(el, ctx, bc) {
  const V = BP.setup.view(bc), S0 = V.S, N = V.N, money0 = v => U.money(Math.round(v), 0);
  ctx.setTitle('New period');
  const sub = document.getElementById('page-sub'); if (sub) sub.innerHTML = '';
  if (ctx.actions) ctx.actions.innerHTML = '<button type="button" class="btn txt" data-s="cancel">Cancel</button><button type="button" class="btn pri" data-s="save">Save period</button>';
  const kvr = (k, v, cls) => `<div class="kv${cls ? ' ' + cls : ''}"><span class="k">${k}</span><span class="v amt">${v}</span></div>`;
  const pot = N.opening != null ? N.opening + N.incoming - N.reserved - V.goal : null;
  const sums = (N.opening != null ? kvr(`Cash on ${U.dateLabel(S0.start)}`, money0(N.opening)) : '')
    + (N.incoming ? kvr('Money coming in', U.signed(Math.round(N.incoming), 0)) : '')
    + (N.reserved - N.invested >= 0.5 ? kvr('Big expenses', money0(-(N.reserved - N.invested))) : N.reserved - N.invested <= -0.5 ? kvr('Paid back from earlier', U.signed(Math.round(-(N.reserved - N.invested)), 0)) : '')
    + (N.invested >= 0.5 ? kvr('Moved to investments', money0(-N.invested)) : '')
    + (S0.kind === 'goal' ? kvr('Cash goal', money0(-V.goal)) + (pot != null ? kvr('To spend', money0(pot), 'b-kvt') + kvr('Budgets below', `${money0(N.budgetTotal)}${Math.abs(pot - N.budgetTotal) >= 1 ? `, ${money0(Math.abs(pot - N.budgetTotal))} ${pot > N.budgetTotal ? 'buffer' : 'over'}` : ''}`) : kvr('Budgets below', money0(N.budgetTotal)))
      : kvr('Budgets below', money0(-N.budgetTotal)) + (N.opening != null ? kvr(`Cash on ${U.dateLabel(V.after)}`, money0(N.opening + N.incoming - N.reserved - N.budgetTotal), 'b-kvt') : ''))
    + (N.days ? kvr(days(N.days), `${cents(N.budgetTotal / N.days)} a day`) : '');
  const srcs = (V.lately ? [['lately', 'What you actually spend lately']] : []).concat(V.sources.map(x => [x.id, `${x.name}’s living costs (${x.title})`]))
    .concat(V.saved.slice().sort((a, b) => (a.start < b.start ? 1 : -1)).map(x => [`copy:${x.id}`, `A copy of ${x.label}`])).concat([['blank', 'Blank']]);
  const evRows = N.ev.reserves.map(r => [r.date, r.label, -B.setAside(r), '']).concat(N.ev.incoming.map(x => [x.date, x.label, x.amount, ''])).concat(N.pay.map(x => [x.date, x.label, Math.round(x.amount), 'estimate'])).concat(N.invest.map(r => [r.date, r.label, -Math.round(r.total), 'to investments']));
  el.innerHTML = `<div class="b-page b-setup">
    ${S0.errors.length ? `<section class="card b-errors" role="alert" tabindex="-1"><div class="ch"><h2>Before it can be saved</h2></div>${S0.errors.map(e => `<p class="b-warn bad">${U.icon('alert')}${esc(e)}</p>`).join('')}</section>` : ''}
    <div class="grid b-main">
      <div class="col">
        ${U.card({ title: 'When', meta: N.days ? days(N.days) : 'Pick an end on or after the start' }, `${field('Name', 'data-sf="label"', S0.label)}
          <div class="b-pair">${field('Starts', 'data-sf="start"', S0.start, 'date')}${field('Ends', `data-sf="end" min="${S0.start}"`, S0.end, 'date')}</div>
          <div class="seg glass sm b-quick" role="group" aria-label="Quick lengths">${V.quick.map(([v, l]) => `<button type="button" data-sq="${esc(v)}" aria-pressed="${S0.end === V.endsOn(v)}">${esc(l)}</button>`).join('')}</div>
          ${V.prev ? `<p class="sub">After ${esc(V.prev.label)}, which ends ${U.dateLabel(V.prev.end)}</p>` : ''}
          ${V.planned.length ? `<p class="sub">Takes the place of ${V.planned.map(x => esc(x.label)).join(', ')} (planned)</p>` : ''}
          ${V.gap ? `<p class="sub warn">Nothing covers ${U.span(V.gap[0], V.gap[1])}</p>` : ''}`)}
        ${U.card({ title: 'Budgets', meta: money0(N.budgetTotal) }, `<label class="b-f"><span class="lbl">Start from</span><span class="drop"><select data-ss>${srcs.map(([v, l]) => `<option value="${esc(v)}"${S0.source === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select><span class="dv">${U.icon('chev')}</span></span></label>
          <p class="sub b-wrap">${esc(V.srcNote)}</p>
          ${V.cats.map(([k, label]) => { const b = V.bills.filter(x => x.key === k), v = +S0.budgets[k] || 0; return `<label class="row b-lrow">${U.circ(k)}<span class="grow"><span class="name">${esc(label)}${S0.edited.includes(k) ? ' <span class="badge">yours</span>' : ''}</span><span class="sub">${[V.lately && V.lately.byCat[k] ? `lately ${money0(V.lately.byCat[k])}` : '', b.length ? `${cents(b.reduce((a, x) => a + x.amount, 0))} of bills` : '', N.days && v ? `${cents(v / N.days)} a day` : ''].filter(Boolean).join(' · ') || '&nbsp;'}</span></span><input class="field b-num" type="number" min="0" step="10" inputmode="decimal" data-sb="${esc(k)}" value="${v ? Math.round(v * 100) / 100 : ''}" placeholder="0" aria-label="${esc(label)} budget"></label>`; }).join('')}`)}
      </div>
      <div class="col">
        ${U.card({ title: 'Goal' }, `<div class="seg glass b-kind" role="group" aria-label="Kind of period">${[['plan', 'Spending plan'], ['goal', 'Save to a cash goal']].map(([v, l]) => `<button type="button" data-sk="${v}" aria-pressed="${S0.kind === v}">${l}</button>`).join('')}</div>
          ${S0.kind === 'goal' ? field(`Cash on ${U.dateLabel(V.after)}`, 'data-sf="goal" min="0" step="100"', V.goal, 'number') : '<p class="sub">Budgets you set; cash lands wherever they leave it.</p>'}
          <div>${sums}</div>${N.opening == null ? '<p class="sub b-wrap">It has started, so it opens with your balances from the day before.</p>' : ''}`)}
        ${U.card({ title: 'Big expenses and money coming in' }, `${evRows.length ? evRows.map(([d, l, a, tag]) => U.row({ name: esc(l), sub: `${U.dateLabel(d)}${tag ? ` · ${tag}` : ''}`, amt: a < 0 ? cents(a) : U.signed(a, 2), tone: a > 0 ? 'good' : '' })).join('') : '<p class="sub">Nothing on your events for these dates.</p>'}
          ${V.planCount ? `<div class="kv"><span class="k">Follow your plan’s pay and investing</span><span class="v">${sw(S0.pay, 'data-sw="pay"', 'Follow your plan’s pay and investing')}</span></div>` : ''}
          ${S0.newEvents.map((x, j) => `<div class="b-newev">${field(x.kind === 'in' ? 'Money you expect' : 'A big expense', `data-se="${j}:label"`, x.label)}<div class="b-pair">${field('When', `data-se="${j}:date" min="${S0.start}" max="${S0.end}"`, x.date, 'date')}${field('Amount', `data-se="${j}:amount" min="0" step="10"`, x.amount || '', 'number')}</div><button type="button" class="btn sm txt" data-s="del-ev" data-j="${j}">Remove</button></div>`).join('')}
          <div class="b-acts"><button type="button" class="btn sm out" data-s="add-out">${U.icon('plus')}Big expense</button><button type="button" class="btn sm out" data-s="add-in">${U.icon('plus')}Money you expect</button></div>`)}
      </div>
    </div>
  </div>`;
  const redraw = () => setup(el, ctx, bc), set = (f, v, j) => { if (BP.setup.set(f, v, j)) redraw(); };
  const on = (root, sel, ev, fn) => root && root.querySelectorAll(sel).forEach(b => b.addEventListener(ev, () => fn(b)));
  on(el, '[data-sf]', 'change', i => set(i.dataset.sf, i.value));
  on(el, '[data-sq]', 'click', b => set('quick', b.dataset.sq));
  on(el, '[data-sk]', 'click', b => set('kind', b.dataset.sk));
  on(el, '[data-ss]', 'change', s => set('source', s.value));
  on(el, '[data-sb]', 'change', i => set('budget', i.value, i.dataset.sb));
  on(el, '[data-se]', 'change', i => set('event', i.value, i.dataset.se));
  on(el, '[data-sw]', 'click', b => set(b.dataset.sw, b.getAttribute('aria-checked') !== 'true'));
  const act = b => {
    const a = b.dataset.s;
    if (a === 'cancel') { BP.setup.drop(); ctx.go('#budget'); return; }
    if (a === 'save') { const r = BP.setup.save(bc); if (r.errors) { redraw(); const e = el.querySelector('.b-errors'); if (e) e.focus(); } else ctx.go(`#budget/${encodeURIComponent(r.id)}`); return; }
    set(a, null, b.dataset.j);
  };
  on(el, '[data-s]', 'click', act);
  on(ctx.actions, '[data-s]', 'click', act);
}

function find(ctx, Q) {
  const bc = ctx.budgetCtx(), list = listOf(bc), p = list.length ? BP.current(list, ctx.today) : null;
  if (!p) return [];
  const M = model(ctx, bc, p);
  return M.A.lines.filter(l => l.active && SR.named(Q, `${l.label} ${l.key}`, l.budget)).map(l => {
    const over = M.st !== 'ahead' && l.left < -0.5;
    return { group: 'Budget', rank: 0, text: l.label, sub: `${M.st === 'ahead' ? 'planned' : `of ${whole(l.budget)}`} · ${lineNote(M.A, l, M.st)[0]}`, icon: { key: l.key },
      amt: M.st === 'ahead' ? whole(l.budget) : `${whole(Math.abs(l.left))} ${over ? 'over' : 'left'}`, tone: over ? 'bad' : '',
      run: () => { WANT = { kind: 'line', key: l.key }; ctx.go(`#budget/${encodeURIComponent(p.id)}`); } };
  });
}

window.Pages.budget = { title: 'Budget', render, find };
})();
