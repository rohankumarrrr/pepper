(function () {
'use strict';
const U = window.UI, SR = window.Search, T = window.Tax, { esc } = U;
const DOC = '<path d="M4 2.5h5.5L12 5v8.5H4z"/><path d="M9.5 2.5V5H12M6 8.5h4M6 11h2.5"/>';
const docIcon = hue => `<span class="circ" data-sq style="--h:${hue}"><svg class="i16" viewBox="0 0 16 16" aria-hidden="true">${DOC}</svg></span>`;
const STATUS = { confirmed: ['Confirmed', 'good', 'check'], estimated: ['Estimated', 'warn', 'alert'], pending: ['Not sure', 'warn', 'alert'], feed: ['From your accounts', 'info', 'refresh'], fidelity: ['From Fidelity', 'info', 'refresh'], sales: ['From your sales', 'info', 'refresh'], planned: ['Planned sale', 'warn', 'alert'] };
const titleOf = x => (x.seg ? x.seg[1] : x.name);
const statusOf = s => STATUS[s] || ['Not confirmed', '', 'info'];
const SETTLED = new Set(['confirmed', 'feed', 'fidelity', 'sales']);
const shownStatus = x => x.shown || x.status;
const getPath = (o, p) => p.split('.').reduce((a, k) => (a == null ? a : a[k]), o);
function setPath(o, p, v) { const ks = p.split('.'); let x = o; for (let i = 0; i < ks.length - 1; i++) x = x[ks[i]] = x[ks[i]] || {}; x[ks[ks.length - 1]] = v; }
const parentOf = p => p.slice(0, p.lastIndexOf('.'));
function pin(input, status, amount) {
  if (window.PepperState.FOLLOWED.has(input.status)) { input.amount = amount; delete input.planned; }
  input.status = status;
}
function type(I, p, v) {
  const input = getPath(I, parentOf(p));
  if (input && window.PepperState.FOLLOWED.has(input.status)) pin(input, 'estimated', v);
  setPath(I, p, v);
}
const dl = U.dateLabel, mon = ym => `${U.dateLabel(ym + '-01').split(' ')[0]} ${ym.slice(0, 4)}`;
let OWN = null, saveT = null;
const shut = () => setTimeout(() => { if (OWN && !OWN.drawer) { const p = document.getElementById('hub-insp'); if (p) p.hidden = true; OWN = null; } }, 0);
document.addEventListener('click', e => { if (OWN && e.target.closest && e.target.closest('#hub-insp-close, #hub-insp-scrim')) shut(); });
document.addEventListener('keydown', e => { if (OWN && e.key === 'Escape') shut(); });
function openPanel(ctx, title, html) {
  const body = ctx.panel.show(title, '', html), t = document.getElementById('hub-insp-toggle');
  if (t) t.hidden = true;
  ctx.panel.set(true);
  OWN = ctx.panel;
  return body;
}

const typedOf = (I, code) => (I.typedReturns || {})[code] || null;
function typedInput(I, code, name) {
  const o = typedOf(I, code), has = o && o.amount != null && o.amount !== '';
  return { key: `typed-${code}`, name, sub: has ? `${+o.amount < 0 ? 'Owe' : 'Refund'} ${U.money(Math.abs(+o.amount))} · your figure` : 'Not estimated: type your own', status: has ? 'confirmed' : 'pending', typed: code };
}
function inputsOf(ctx, I, y) {
  const S = ctx.S, PS = ctx.PS, oi = I.otherIncome || {}, ad = I.adjustments || {}, ed = I.education || {};
  const home = (I.residency || {}).resident, list = [
    { key: 'home', name: home ? `Lives in ${T.STATE_NAMES[home] || home}` : 'Which state you live in', sub: home ? 'Decides the state returns' : 'Needed for the state returns', status: home ? 'confirmed' : 'pending', home: true },
    { key: 'dep', name: I.claimedAsDependent ? 'Claimed as a dependent' : 'Not a dependent', sub: `Filing ${I.filingStatus || 'single'}`, status: (I.dependency && I.dependency.status) || 'confirmed', seg: ['claimedAsDependent', 'Claimed as someone’s dependent', [[false, 'No'], [true, 'Yes']]] },
    { key: 'aotc', name: 'American Opportunity Credit', sub: ed.aotcEligible === true ? 'Eligible' : ed.aotcEligible === false ? 'Not eligible' : 'Not sure yet', status: ed.aotcEligible === 'pending' ? 'pending' : 'confirmed', seg: ['education.aotcEligible', 'Eligible for the American Opportunity Credit', [[true, 'Yes'], [false, 'No'], ['pending', 'Not sure']]] },
  ];
  (I.w2 || []).forEach((w, k) => list.push({ key: `w2-${k}`, name: `W-2 · ${w.employer}`, sub: 'Wages and withholding', status: w.status, w2: k }));
  if (I.filingStatus && I.filingStatus !== 'single') list.push(typedInput(I, 'federal', 'Federal return'));
  for (const s of T.statesOf(I).taxed.filter(s => s !== 'NY' && !(s === 'NJ' && home === 'NJ'))) list.push(typedInput(I, s, `${T.STATE_NAMES[s] || s} return`));
  const money = (key, name, form, path, o, follow) => o && list.push({ key, name, sub: `${U.money(o.amount || 0)} · Form ${form}`, status: o.status, shown: o.status === 'sales' && o.planned ? 'planned' : o.status, path, note: o.note, follow });
  const ci = PS.bankInterest(S, y), cd = PS.bankDividends(S, y), cf = PS.fidelityConversion(S, y), bg = PS.brokerageGains(S, y);
  const gainsText = part => [bg.realized.sales ? `${U.money(bg.realized[part], 2)} from what you’ve sold in ${y}.` : `Nothing sold in ${y} yet.`,
    bg.planned ? `${U.money(bg.planned[part], 2)} from the sale your plan counts on, ${dl(bg.planned.on)} (${bg.planned.from}); the sale replaces it once it shows in your accounts.` : '',
    'Your 1099-B is the figure to file.'].filter(Boolean).join(' ');
  money('int', 'Taxable interest', '1099-INT', 'otherIncome.taxableInterest', oi.taxableInterest, ci && {
    on: 'feed', text: `${U.money(ci.actual, 2)} of interest paid ${mon(ci.from)} – ${mon(ci.through)}${ci.given.length ? ', some months as you typed them' : ''}. ${ci.ahead.length ? `${ci.ahead.map(x => `${mon(x.ym).split(' ')[0]} about ${U.money(x.amount, 2)}`).join(', ')} still to come. ` : ''}About ${U.money(ci.projected, 0)} for ${y}.`,
    use: () => PS.applyBankInterest(S, y) });
  money('div', 'Qualified dividends', '1099-DIV', 'otherIncome.qualifiedDividends', oi.qualifiedDividends, cd && {
    on: 'feed', text: `${U.money(cd.qualified, 2)} qualified, ${dl(cd.from)} – ${dl(cd.through)}; ${U.money(cd.actual - cd.qualified, 2)} more from the money market isn’t. About ${U.money(cd.projectedQualified, 0)} for ${y}. Your 1099-DIV is the figure to file.`,
    use: () => PS.applyBankDividends(S, y) });
  money('conv', 'Roth conversion', '1099-R', 'otherIncome.rothConversion', oi.rothConversion, cf && {
    on: 'fidelity', text: `${U.money(cf.amount, 2)} converted to your Roth IRA in ${cf.year}, ${cf.rows} transfers, from Fidelity’s activity through ${U.dateYear(cf.through)}. The 1099-R confirms it.`,
    use: () => PS.applyFidelityConversion(S, y) });
  money('ltg', 'Long-term gains', '1099-B', 'otherIncome.longTermGains', oi.longTermGains, { on: 'sales', text: gainsText('lt'), use: () => PS.applyBrokerageGains(S, y) });
  money('stg', 'Short-term gains', '1099-B', 'otherIncome.shortTermGains', oi.shortTermGains, { on: 'sales', text: gainsText('st'), use: () => PS.applyBrokerageGains(S, y) });
  money('sli', 'Student-loan interest', '1098-E', 'adjustments.studentLoanInterest', ad.studentLoanInterest);
  money('tuition', 'Tuition', '1098-T', 'education.qualifiedExpensesPaid', ed.qualifiedExpensesPaid);
  money('schol', 'Scholarships', '1098-T', 'education.scholarshipsGrants', ed.scholarshipsGrants);
  return list;
}

function editorHTML(x, I) {
  const st = statusOf(shownStatus(x)), badge = x.status ? U.badge(st[0], st[1]) : '';
  const states = (now, blank) => window.Setup.options(window.Setup.states(), now, blank), pick = (attr, label, html) => `<label class="tax-f"><span class="lbl">${esc(label)}</span><span class="drop"><select ${attr}>${html}</select></span></label>`;
  const confirm = path => (x.status && x.status !== 'confirmed' && shownStatus(x) !== 'planned' ? `<button type="button" class="btn sm out" data-tx-confirm="${path}">Mark confirmed</button>` : '');
  const field = (path, label, v, off) => `<label class="tax-f"><span class="lbl">${esc(label)}</span><input class="field num" type="number" step="0.01" inputmode="decimal" data-tx="${path}" value="${+v || 0}"${off ? ' disabled' : ''}></label>`;
  let body;
  if (x.home) {
    const R = I.residency || {};
    body = `${pick('data-tx-pick="residency.resident"', 'State you lived in all year', states(R.resident, 'Choose a state'))}
      ${R.resident === 'NY' ? `<div class="seg glass" role="group" aria-label="Lived in New York City">${[['nyc', 'In New York City'], ['', 'Elsewhere in New York']].map(([v, l]) => `<button type="button" data-tx-seg="residency.city" data-val="${esc(JSON.stringify(v))}" aria-pressed="${(R.city || '') === v}">${l}</button>`).join('')}</div>` : ''}
      ${pick('data-tx-pick="filingStatus"', 'Filing status', window.Setup.options(window.Setup.FILING, I.filingStatus || 'single'))}
      <p class="note">Pepper estimates New York and New Jersey, and knows which states don’t tax wages. For the rest, and for a married or head-of-household return, type in the figure from your tax software.</p>`;
  } else if (x.typed) {
    const o = typedOf(I, x.typed) || {};
    body = `<label class="tax-f"><span class="lbl">Refund, or a minus amount if you owe</span><input class="field num" type="number" step="0.01" inputmode="text" data-tx-typed="${esc(x.typed)}" value="${o.amount != null ? esc(o.amount) : ''}"></label><p class="note">Pepper doesn’t work this return out. Leave it empty to keep it out of the total.</p>`;
  } else if (x.seg) body = `<div class="seg glass" role="group" aria-label="${esc(x.seg[1])}">${x.seg[2].map(([v, l]) => `<button type="button" data-tx-seg="${x.seg[0]}" data-val="${esc(JSON.stringify(v))}" aria-pressed="${String(getPath(I, x.seg[0])) === String(v)}">${l}</button>`).join('')}</div>`;
  else if (x.w2 != null) {
    const w = I.w2[x.w2], p = `w2.${x.w2}`, at = [...new Set([w.workState].concat(Object.keys(w.stateWages || {}), Object.keys(w.stateWithheld || {})).filter(Boolean))];
    body = `<label class="tax-f"><span class="lbl">Employer</span><input class="field" type="text" maxlength="80" data-tx-text="${p}.employer" value="${esc(w.employer || '')}"></label>
      ${field(`${p}.federalWages`, 'Federal wages (box 1)', w.federalWages)}${field(`${p}.federalWithheld`, 'Federal withheld (box 2)', w.federalWithheld)}
      ${at.filter(s => !T.NO_WAGE_TAX.includes(s) || (w.stateWithheld || {})[s]).map(s => `${field(`${p}.stateWages.${s}`, `${s} wages (box 16)`, (w.stateWages || {})[s])}${field(`${p}.stateWithheld.${s}`, `${s} withheld (box 17)`, (w.stateWithheld || {})[s])}`).join('')}
      ${pick(`data-tx-state="${p}"`, at.length ? 'Add another state' : 'State on this W-2 (box 15)', states(null, 'Choose a state'))}
      <div class="tax-st">${badge}${confirm(`${p}.status`)}<button type="button" class="btn sm txt" data-tx-drop="${x.w2}">Remove this W-2</button></div>`;
  } else {
    const follows = x.follow && x.status === x.follow.on;
    body = `${field(`${x.path}.amount`, 'Amount', getPath(I, x.path).amount, follows)}<div class="tax-st">${badge}${confirm(`${x.path}.status`)}</div>
      ${x.note ? `<p class="note">${esc(x.note)}</p>` : ''}
      ${x.follow ? `<div class="tax-follow"><p class="note">${esc(x.follow.text)}${follows ? ' This input follows it on every refresh.' : ''}</p><button type="button" class="btn sm ${follows ? 'txt' : 'out'}" data-tx-follow="${x.key}" data-on="${follows ? '' : x.follow.on}">${follows ? 'Type it instead' : 'Use this figure'}</button></div>` : ''}`;
  }
  return `<section class="tax-ed" data-tx-key="${x.key}"><h3 class="name">${esc(titleOf(x))}</h3>${body}</section>`;
}

const HUES = ['var(--c-rent)', 'var(--c-commute)', 'var(--c-selfcare)', 'var(--c-gym)'];
function returnsOf(r, I) {
  const f = r.federal, withAotc = r.net.usedInLedger === 'withAOTC', credit = r.chosenFederalRefund - f.withheld + f.taxBeforeCredits, NY = r.newYork, NJ = r.newJersey;
  const nyBy = (I.w2 || []).filter(w => (w.stateWithheld || {}).NY);
  const minus = v => (Math.abs(v) < 0.5 ? '$0' : U.signed(-v)), line = (k, v, total) => `<div class="kv${total ? ' tax-tot' : ''}"><span class="k">${k}</span><span class="v num">${v}</span></div>`;
  const last = v => line(v >= 0 ? 'Refund' : 'Owed', U.money(Math.abs(v)), true);
  const out = [r.typedFederal != null ? { key: 'federal', name: 'Federal', form: 'Form 1040 · your figure', hue: 'var(--acc-ink)', v: r.typedFederal, typed: 'federal', rows: [['Paid', 'withheld from your pay', f.withheld]] }
    : { key: 'federal', name: 'Federal', form: 'Form 1040 · single', hue: 'var(--acc-ink)', v: r.chosenFederalRefund,
      rows: [['Tax', 'before credits', f.taxBeforeCredits], ['Paid', 'withheld from your pay', f.withheld]].concat(credit >= 1 ? [['Education credit', 'American Opportunity', credit, true]] : []),
      math: line('Wages (W-2s)', U.money(f.wages)) + line('Interest', U.money(f.interest)) + line('Qualified dividends', U.money(f.qualifiedDividends))
        + (f.longTermGains || f.shortTermGains ? line('Long-term gains', U.signed(f.longTermGains)) + line('Short-term gains', U.signed(f.shortTermGains)) : '') + line('Roth conversion', U.money(f.rothConversion))
        + line('Student-loan interest', minus(f.studentLoanInterestDeduction)) + line('Adjusted gross income', U.money(f.agi), true) + line('Standard deduction', minus(f.standardDeduction)) + line('Taxable income', U.money(f.taxableIncome), true)
        + line('Tax', U.money(f.taxBeforeCredits)) + line(withAotc ? 'American Opportunity Credit' : 'Education credit, not applied', withAotc ? U.signed(-f.aotc) : '—') + line('Withheld', minus(f.withheld)) + last(r.chosenFederalRefund) }];
  if (NY) out.push({ key: 'ny', name: 'New York', form: NY.resident ? 'IT-201 · resident' : 'IT-203 · nonresident', hue: 'var(--info)', v: NY.refund,
    rows: [['Tax', NY.resident ? (NY.cityTax ? 'state and city' : 'state') : `on the ${Math.round(NY.incomePercentage * 100)}% of pay earned in NY`, NY.tax], ['Paid', nyBy.length === 1 ? `withheld by ${esc(nyBy[0].employer.split(/[ ,]/)[0])}` : 'withheld from your pay', NY.withheld]],
    math: line(NY.resident ? 'State tax' : 'Tax on all income, as a resident', U.money(NY.baseTax)) + (NY.resident ? '' : line('Share earned in New York', `${(NY.incomePercentage * 100).toFixed(1)}%`)) + (NY.cityTax ? line('New York City tax', U.money(NY.cityTax)) : '')
      + line('New York tax', U.money(NY.tax), true) + line('Withheld', minus(NY.withheld)) + last(NY.refund) });
  if (NJ) out.push({ key: 'nj', name: 'New Jersey', form: 'NJ-1040 · resident', hue: 'var(--good)', v: -NJ.balanceDue,
    rows: [['Tax', NJ.creditForNY ? 'after the credit for NY tax' : 'on all your income', NJ.taxAfterCredit], ['Paid', NJ.withheld ? 'withheld from your pay' : 'nothing was withheld for NJ', NJ.withheld]],
    math: line('Gross income', U.money(NJ.grossIncome)) + line('Tax', U.money(NJ.tax)) + line('Credit for New York tax', minus(NJ.creditForNY)) + line('New Jersey tax', U.money(NJ.taxAfterCredit), true)
      + line('Withheld', minus(NJ.withheld)) + last(-NJ.balanceDue) });
  return out.concat((r.otherStates || []).map((s, k) => ({ key: `st-${s.state}`, name: esc(s.name), form: s.refund == null ? 'Not estimated' : 'Your figure', hue: HUES[k % HUES.length], v: s.refund, typed: s.state, rows: [['Paid', 'withheld from your pay', s.withheld]] })));
}

function flowRefund(ctx) {
  for (const d of (ctx.S.decisions || []).filter(x => !x.archived && ctx.S.models[x.id] && ctx.S.models[x.id].flow)) {
    const m = ctx.flowModel(d.id), T = m && m.C.none.tax;
    if (T && T.refund) return { d, T };
  }
  return null;
}

function heroHTML(ctx, r, y, I, list, sync) {
  const net = ctx.PS.netOf(r), f = r.federal, withAotc = r.net.usedInLedger === 'withAOTC', open = list.filter(x => x.status && !SETTLED.has(shownStatus(x))).length;
  const all = returnsOf(r, I), R = all.filter(x => x.v != null), out = all.filter(x => x.v == null), fl = flowRefund(ctx), filed = I.filed;
  const parts = R.map(x => ({ x, w: net >= 0 ? Math.max(0, x.v) : Math.max(0, -x.v), owed: x.v < 0 }));
  const bar = parts.filter(p => p.w > 0.5 || p.owed).map(p => `<span style="${p.w > 0.5 && (net < 0 || !p.owed) ? `flex:${p.w.toFixed(2)} 1 0` : 'flex:0 0 6px'};background:${p.owed ? 'var(--bad-ink)' : p.x.hue}"></span>`).join('');
  let lands;
  if (filed) lands = `<p class="name">Filed ${dl(filed)}</p><p class="sub">${fl && fl.T.refundOn ? `Lands about ${dl(fl.T.refundOn)}` : 'Pepper watches for the refund'}</p>`;
  else if (fl && fl.T.counted) lands = `<p class="name">Counted on ${dl(fl.T.refundOn)}</p><p class="sub">3 weeks after you file ${dl(fl.T.fileOn)}</p><button type="button" class="btn out" data-tx-filing="${esc(fl.d.id)}">${U.icon('calendar')}Change filing day</button>`;
  else if (fl) lands = `<p class="name"><a href="#sim/${esc(fl.d.id)}">Not in ${esc(fl.d.title)} yet</a></p><p class="sub">${fl.T.fileOn ? `Filing ${dl(fl.T.fileOn)}, not counted` : 'It’s counted once you set a filing day'}</p><button type="button" class="btn pri" data-tx-filing="${esc(fl.d.id)}">${U.icon('calendar')}Set a filing day</button>`;
  return `<section class="card lit tax-hero" aria-label="${net >= 0 ? 'Coming back' : 'To pay'} for ${y}">
    <div class="tax-hero-top">
      <div class="tax-hero-a">
        <p class="lbl">${net >= 0 ? 'Coming back' : 'To pay'} for ${y}</p>
        <p class="figx">${U.fig(Math.abs(net))}</p>
        <p class="tax-line">${open ? U.badge(`${open} to confirm`, 'warn') : U.badge('Every input confirmed', 'good')}<span class="sub">${out.length ? `${out.map(x => x.name).join(' and ')} not included` : net >= 0 && R.some(x => x.v <= -0.5) ? `After what you owe: ${R.filter(x => x.v <= -0.5).map(x => `${x.name} ${U.money(-x.v, 0)}`).join(', ')}` : r.typedFederal != null || !(f.aotc > 0) ? 'Every return you file' : withAotc ? `Includes a ${U.money(f.aotc, 0)} education credit` : `${U.signed(r.net.withAOTC, 0)} with the education credit`}</span></p>
        ${sync ? `<p class="tax-line">${U.badge(sync.typed ? 'Plan has a figure you typed' : 'Plan has an older estimate', 'info')}<button type="button" class="btn sm out" data-tx-sync>${sync.typed ? 'Use the estimate' : 'Update plan'}</button></p>` : ''}
      </div>
      ${lands ? `<div class="tax-hero-b"><p class="lbl">When it lands</p>${lands}</div>` : ''}
    </div>
    ${bar ? `<div class="tax-split"><div class="tax-bar" role="img" aria-label="${esc(R.map(x => `${x.name} ${U.signed(x.v)}`).join(', '))}">${bar}</div>
      <div class="tax-lgd sub">${R.map(x => `<span><span class="pdot" style="background:${x.v < 0 ? 'var(--bad-ink)' : x.hue}"></span>${x.name}${x.v < 0 ? ', owed' : ''}</span>`).join('')}</div></div>` : ''}
  </section>`;
}

function returnsHTML(r, I) {
  const R = returnsOf(r, I);
  return `<div class="grid tax-rets" style="--rets:${Math.min(3, R.length)}">${R.map(x => (x.v == null ? `<section class="card tax-ret" aria-label="${x.name} return">
    <div class="ch">${docIcon(x.hue)}<span class="grow"><span class="name">${x.name}</span><span class="sub">${x.form}</span></span></div>
    <p class="sub wrap">Pepper doesn’t estimate this return. Type in the figure from your tax software and it joins the total.</p>
    ${x.rows.map(([n, s, v]) => `<div class="row"><div class="grow"><div class="name n4">${n}</div><div class="sub">${s}</div></div><div class="amt">${U.money(v)}</div></div>`).join('')}
    <div class="tax-math"><button type="button" class="btn sm out" data-tx-edit="typed-${x.typed}">Type it in</button></div></section>` : `<section class="card tax-ret" aria-label="${x.name} return">
    <div class="ch">${docIcon(x.v < 0 ? 'var(--bad-ink)' : x.hue)}<span class="grow"><span class="name">${x.name}</span><span class="sub">${x.form}</span></span>${U.badge(x.v < 0 ? 'Owed' : 'Refund', x.v < 0 ? 'bad' : 'good')}</div>
    <p class="figl ${x.v < 0 ? 'bad' : 'good'}">${x.v < 0 ? U.MINUS : '+'}${U.fig(Math.abs(x.v))}</p>
    ${x.rows.map(([n, s, v, plus]) => `<div class="row"><div class="grow"><div class="name n4">${n}</div><div class="sub">${s}</div></div><div class="amt${plus ? ' good' : ''}">${plus ? U.signed(v) : U.money(v)}</div></div>`).join('')}
    ${x.math ? `<details class="tax-math"><summary class="btn txt sm">Show the math</summary><div class="tax-kv">${x.math}</div></details>` : `<div class="tax-math"><button type="button" class="btn sm txt" data-tx-edit="typed-${x.typed}">Change it</button></div>`}
  </section>`)).join('')}</div>`;
}

function inputsHTML(list) {
  return `<section class="card tax-ins" aria-label="What the returns use"><div class="ch"><h2>What the returns use</h2><span class="meta">${list.length} inputs</span><button type="button" class="more" data-tx-w2>Add a W-2</button><button type="button" class="more" data-tx-edit="">Change an input</button></div>
    <div class="ins">${list.map((x, k) => { const st = statusOf(shownStatus(x)); return `<button type="button" class="row${k < 2 ? ' first' : ''}" data-tx-edit="${x.key}"><span class="tax-ok ${st[1]}">${U.icon(st[2])}</span><span class="grow"><span class="name">${esc(x.name)}</span><span class="sub">${esc(x.sub)}</span></span>${x.status ? U.badge(st[0], st[1]) : ''}</button>`; }).join('')}</div></section>`;
}

function futureHTML(ctx) {
  const S = ctx.S, d = ctx.PS.baseDecision(S), M = d && S.models[d.id];
  if (!M || M.flow || !M.sims) return '';
  const pick = d.decided || d.base, years = M.sims[M.options[0].key].annual.map(a => a.year);
  const tax = (o, y) => ((M.sims[o.key].annual.find(a => a.year === y) || {}).tax || {}).total || 0;
  const max = Math.max(1, ...years.flatMap(y => M.options.map(o => tax(o, y))));
  const ink = o => (o.key === pick ? 'var(--acc-ink)' : 'var(--ink-4)');
  const year = y => `<div class="yr" style="--n:${M.options.length}"><span class="yr-y">${y}</span>${M.options.map(o => { const a = M.sims[o.key].annual.find(x => x.year === y) || {}; return `<span class="hbar" style="width:${(tax(o, y) / max * 100).toFixed(1)}%;background:${ink(o)}" role="img" aria-label="${esc(o.name)} ${y}: ${U.money(tax(o, y), 0)}${a.eff != null ? `, ${(a.eff * 100).toFixed(1)}% of wages` : ''}"></span><span class="amt${o.key === pick ? '' : ' dim'}">${U.money(tax(o, y), 0)}</span>`; }).join('')}</div>`;
  return `<section class="card tax-future" aria-label="Tax in the years ahead"><div class="ch"><h2>Tax in the years ahead</h2></div>
    <div class="tax-lgd sub">${M.options.map(o => `<span><span class="pdot" style="background:${ink(o)}"></span>${esc(o.name)}${o.key === pick ? (d.decided ? ' · picked' : ' · on your plan') : ''}</span>`).join('')}</div>
    ${years.slice(0, 2).map(year).join('')}
    ${years.length > 2 ? `<details class="tax-more"><summary class="btn txt sm">${years[2]} – ${years[years.length - 1]}</summary>${years.slice(2).map(year).join('')}</details>` : ''}
    ${U.row({ href: `#sim/${encodeURIComponent(d.id)}`, name: esc(d.title), sub: 'Where these come from' })}
  </section>`;
}

function filedHTML(I, r, y) {
  if (I.filed) return '';
  return `<section class="card tax-file" aria-label="Mark filed"><div class="grow"><p class="name">Filed ${returnsOf(r, I).length === 1 ? 'it' : 'them all'}?</p><p class="sub">Mark ${returnsOf(r, I).length === 1 ? 'it once it’s' : 'them once they’re'} sent · this can’t be undone</p></div>
    <div class="tax-slide"><input type="range" min="0" max="100" step="1" value="0" data-tx-slide aria-label="Slide to mark ${y} filed"><span class="tax-slide-l" aria-hidden="true"><b>Slide</b> to mark ${y} filed</span><span class="orb tax-knob" aria-hidden="true">${U.icon('chev')}</span></div></section>`;
}

const YEARS = Object.keys(T.RETURN_RULES);
function newYear(year, me) {
  const zero = status => ({ amount: 0, status });
  return { year: +year, filingStatus: me.filingStatus || 'single', claimedAsDependent: false, dependency: { status: 'estimated' }, residency: me.taxResidence ? { resident: me.taxResidence } : {}, w2: [],
    otherIncome: { taxableInterest: zero('feed'), qualifiedDividends: zero('feed'), rothConversion: zero('estimated'), longTermGains: zero('sales'), shortTermGains: zero('sales') },
    adjustments: { studentLoanInterest: zero('estimated') }, education: { aotcEligible: false, qualifiedExpensesPaid: zero('estimated'), scholarshipsGrants: zero('estimated') }, typedReturns: {}, filed: null };
}
function startHTML(ctx) {
  const me = ctx.S.me || {};
  return `<section class="card tax-start" aria-label="Start a tax year"><div class="ch"><h2>Start a tax year</h2></div>
    <p class="sub wrap">Enter your W-2s and Pepper estimates what comes back or what you owe. It picks up interest, dividends and sales from your connected accounts. It’s an estimate, not tax advice.</p>
    ${me.taxResidence ? '' : '<p class="sub wrap"><a class="link" href="#setup/about">Say which state you live in</a> first, so the state returns are right.</p>'}
    <div class="su-acts">${YEARS.map(v => `<button type="button" class="btn pri" data-tx-start="${v}">Start ${v}</button>`).join('')}</div></section>`;
}

function render(el, ctx) {
  const S = ctx.S, y = S.taxYear;
  if (!y || !S.tax[y]) {
    el.innerHTML = startHTML(ctx);
    el.oninput = null; el.onchange = null;
    el.onclick = async e => {
      const b = e.target.closest && e.target.closest('[data-tx-start]');
      if (!b) return;
      b.disabled = true; ctx.setStatus('saving');
      try { await ctx.put(`taxes/${b.dataset.txStart}/inputs`, newYear(b.dataset.txStart, S.me || {})); ctx.setStatus('saved'); await ctx.reload(); } catch (err) { b.disabled = false; ctx.setStatus('error'); }
    };
    return;
  }
  ctx.setSub(`${y} returns`);
  ctx.actions.innerHTML = (S.taxYears || []).length > 1 ? `<div class="seg glass" role="group" aria-label="Tax year">${S.taxYears.map(v => `<button type="button" data-year="${v}" aria-pressed="${+v === +y}">${v}</button>`).join('')}</div>` : '';
  ctx.actions.onclick = e => { const b = e.target.closest && e.target.closest('[data-year]'); if (b && S.view === 'taxes') { S.taxYear = +b.dataset.year; ctx.rerender(); } };
  const draw = () => {
    const I = S.tax[y].inputs, r = ctx.taxResult(y), list = inputsOf(ctx, I, y), sync = r && ctx.ledgerSync(r).find(s => !s.inSync);
    el.innerHTML = r ? `${heroHTML(ctx, r, y, I, list, sync)}${returnsHTML(r, I)}<div class="grid tax-low">${inputsHTML(list)}${futureHTML(ctx)}</div>${filedHTML(I, r, y)}`
      : `${U.empty('These inputs can’t be estimated yet', S.tax[y].error || 'Check the inputs below.')}${inputsHTML(list)}`;
    return list;
  };
  let list = draw();
  const change = fn => {
    ctx.editTax(y, fn);
    list = draw();
    ctx.setStatus('saving');
    clearTimeout(saveT);
    saveT = setTimeout(async () => { await ctx.saveTax(); if (S.view === 'taxes') ctx.rerender(); }, 700);
  };
  const shown = p => getPath(S.tax[y].inputs, p);
  const edit = key => {
    const now = () => { const I = S.tax[y].inputs; return inputsOf(ctx, I, y).filter(x => !key || x.key === key).map(x => editorHTML(x, I)).join(''); };
    const body = openPanel(ctx, key ? titleOf(list.find(x => x.key === key)) : `Your ${y} inputs`, `<div class="tax-eds">${now()}</div>`);
    const again = () => { const host = body.querySelector('.tax-eds'); if (host) host.innerHTML = now(); };
    body.oninput = e => {
      const { tx, txText, txTyped } = e.target.dataset || {}, v = e.target.value;
      if (tx) change(I => type(I, tx, +v || 0));
      else if (txText) change(I => setPath(I, txText, v));
      else if (txTyped) change(I => setPath(I, `typedReturns.${txTyped}`, { amount: v === '' || !isFinite(+v) ? null : +v }));
    };
    body.onchange = e => {
      const { txPick, txState } = e.target.dataset || {}, v = e.target.value;
      if (txPick) change(I => setPath(I, txPick, v || null));
      else if (txState && v) change(I => { const w = getPath(I, txState); if (!w.workState) w.workState = v; setPath(w, `stateWages.${v}`, +(w.stateWages || {})[v] || 0); setPath(w, `stateWithheld.${v}`, +(w.stateWithheld || {})[v] || 0); });
      else return;
      again();
    };
    body.onclick = e => {
      const b = e.target.closest && e.target.closest('[data-tx-seg], [data-tx-confirm], [data-tx-follow], [data-tx-drop]');
      if (!b) return;
      const { txSeg, txConfirm, txFollow, txDrop, val, on } = b.dataset;
      if (txDrop) {
        const w = shown('w2')[+txDrop], was = JSON.stringify(w);
        if (!window.confirm(`Remove the W-2 from ${w.employer}?`)) return;
        change(I => { const k = (I.w2 || []).findIndex(x => JSON.stringify(x) === was); if (k >= 0) I.w2.splice(k, 1); });
        ctx.panel.set(false); shut();
        return;
      }
      if (txSeg) change(I => setPath(I, txSeg, JSON.parse(val)));
      else if (txConfirm) { const p = parentOf(txConfirm), { amount } = shown(p); change(I => pin(getPath(I, p), 'confirmed', amount)); }
      else {
        const x = list.find(z => z.key === txFollow), input = shown(x.path);
        input.status = on || 'estimated'; x.follow.use();
        const { status, amount, planned } = input;
        change(I => (on ? Object.assign(getPath(I, x.path), { status, amount, planned }) : pin(getPath(I, x.path), status, amount)));
      }
      again();
    };
  };
  const filing = id => {
    const m = ctx.flowModel(id), T = m && m.C.none.tax;
    const body = openPanel(ctx, 'Filing day', `<div class="tax-eds"><label class="tax-f"><span class="lbl">You’ll file on</span><input class="field" type="date" data-tx-day value="${T && T.fileOn ? T.fileOn : ''}"></label>
      <div class="tax-st"><span class="name n4">Count the refund in the simulation</span><button type="button" class="sw" role="switch" data-tx-count aria-checked="${T && T.fileOn ? !!T.counted : true}" aria-label="Count the refund"><i></i></button></div>
      <p class="note">It lands about three weeks after you file.</p><button type="button" class="btn pri" data-tx-setday>Save</button></div>`);
    body.oninput = null; body.onchange = null;
    body.onclick = e => {
      const sw = e.target.closest && e.target.closest('[data-tx-count]');
      if (sw) { sw.setAttribute('aria-checked', String(sw.getAttribute('aria-checked') !== 'true')); return; }
      if (!(e.target.closest && e.target.closest('[data-tx-setday]'))) return;
      const day = body.querySelector('[data-tx-day]').value || null, count = body.querySelector('[data-tx-count]').getAttribute('aria-checked') === 'true';
      const FP = window.FlowPage, F = ctx.flowCtx(id);
      FP.use(F, null, () => {});
      FP.change('settings.taxes.fileOn', day);
      FP.change('settings.taxes.countRefund', !!(day && count));
      ctx.panel.set(false); shut();
      ctx.rerender();
    };
  };
  el.onclick = e => {
    const b = e.target.closest && e.target.closest('[data-tx-edit], [data-tx-sync], [data-tx-filing], [data-tx-w2]');
    if (!b) return;
    if (b.dataset.txW2 != null) { change(I => { (I.w2 || (I.w2 = [])).push({ employer: 'New employer', federalWages: 0, federalWithheld: 0, stateWages: {}, stateWithheld: {}, status: 'estimated' }); }); edit(`w2-${shown('w2').length - 1}`); return; }
    if (b.dataset.txFiling) filing(b.dataset.txFiling);
    else if (b.dataset.txSync != null) ctx.applyTaxToPlan(ctx.taxResult(y), false);
    else edit(b.dataset.txEdit);
  };
  const slid = (t, v) => { const w = t.closest && t.closest('.tax-slide'); if (w) w.style.setProperty('--v', v); };
  el.oninput = e => { if (e.target.dataset && e.target.dataset.txSlide != null) slid(e.target, e.target.value); };
  el.onchange = async e => {
    const t = e.target;
    if (!t.dataset || t.dataset.txSlide == null) return;
    if (+t.value < 96) { t.value = 0; slid(t, 0); return; }
    const on = ctx.today;
    ctx.editTax(y, I => { I.filed = on; });
    await ctx.saveTax();
    ctx.rerender();
  };
}

function find(ctx, Q) {
  const y = ctx.S.taxYear, r = y && ctx.S.tax[y] ? ctx.taxResult(y) : null;
  if (!r || !SR.named(Q, `taxes tax return refund owed ${y}`)) return [];
  const net = ctx.PS.netOf(r), filed = ctx.S.tax[y].inputs.filed;
  return [{ group: 'Taxes', rank: 0, text: `${net >= 0 ? 'Coming back' : 'To pay'} for ${y}`, sub: filed ? `Filed ${U.dateLabel(filed)}` : 'Every return you file', amt: U.money(Math.abs(net), 2), icon: { key: 'other', glyph: 'tag' }, run: () => ctx.go('#taxes') }];
}

window.Pages.taxes = { title: 'Taxes', render, find };
})();
