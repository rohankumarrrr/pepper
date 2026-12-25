(function (root) {
'use strict';
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ICON = {
  help: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.3"/><path d="M6.3 6.3a1.8 1.8 0 0 1 3.5.5c0 1.2-1.8 1.5-1.8 2.6M8 11.4v.1"/></svg>',
  info: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.4" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 7.3v4M8 4.9v.1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
};

const tabs = (list, current, label) => `<div class="tabs"><div class="nav-tabs" role="tablist"${label ? ` aria-label="${esc(label)}"` : ''} aria-orientation="horizontal">${list.map(([id, l]) => `<button type="button" role="tab" data-tab="${esc(id)}" aria-selected="${id === current}" tabindex="${id === current ? 0 : -1}">${esc(l)}</button>`).join('')}</div></div>`;

const segVal = v => JSON.stringify(v === undefined ? null : v);
function leverHTML(d) {
  let ctl = '';
  if (d.type === 'range') ctl = `<input type="range" id="${d.id}" min="${d.min}" max="${d.max}" step="${d.step}" data-path="${d.path}" data-kind="num">`;
  else if (d.type === 'month') ctl = `<input type="range" id="${d.id}" min="${d.min}" max="${d.max}" step="1" data-path="${d.path}" data-kind="month">`;
  else if (d.type === 'date') ctl = `<input type="date" class="lever-date" id="${d.id}" data-path="${d.path}" data-kind="date">`;
  else if (d.type === 'select') ctl = `<select class="sel" id="${d.id}" data-path="${d.path}" data-kind="json">${d.opts.map(([v, l]) => `<option value="${esc(segVal(v))}">${esc(l)}</option>`).join('')}</select>`;
  else if (d.type === 'seg') ctl = `<div class="seg" role="group" aria-label="${esc(d.label)}" id="${d.id}">${d.opts.map(([v, l]) => `<button type="button" data-seg-path="${d.path}" data-value="${esc(segVal(v))}">${esc(l)}</button>`).join('')}</div>`;
  const lab = d.type === 'seg' ? `<span class="lab">${esc(d.label)}</span>` : `<label for="${d.id}">${esc(d.label)}</label>`;
  const info = d.hint ? `<button type="button" class="info-btn" data-hint="${d.id}-hint" aria-expanded="false" aria-controls="${d.id}-hint" aria-label="About ${esc(d.label)}">${ICON.help}</button>` : '';
  return `<div class="lever" data-lever="${d.id}"><div class="lever-top"><span class="lever-lab">${lab}${info}</span><span class="val" id="${d.id}-val"></span></div>${ctl}${d.hint ? `<p class="hint" id="${d.id}-hint" hidden>${esc(d.hint)}</p>` : ''}</div>`;
}
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
function groupsOpen(key) { try { return JSON.parse(localStorage.getItem(key)) || {}; } catch (e) { return {}; } }
function renderLevers(host, groups, key) {
  const open = groupsOpen(key);
  host.innerHTML = groups.map(g => { const k = slug(g.group); const isOpen = k in open ? open[k] : g.open !== false; return `<details class="lv-group" data-group="${k}"${isOpen ? ' open' : ''}><summary class="lv-title">${g.mark || ''}${esc(g.group)}<span class="lv-count" id="lvc-${k}"></span></summary><div class="lv-body">${g.items.map(leverHTML).join('')}</div></details>`; }).join('');
  if (!host.dataset.leversWired) {
    host.dataset.leversWired = '1';
    host.addEventListener('toggle', e => {
      const g = e.target.dataset && e.target.dataset.group;
      if (!g) return;
      try { const o = groupsOpen(host.dataset.leversKey); o[g] = e.target.open; localStorage.setItem(host.dataset.leversKey, JSON.stringify(o)); } catch (err) {  }
    }, true);
  }
  host.dataset.leversKey = key;
}
function syncLevers(groups, o) {
  let changed = 0;
  for (const g of groups) {
    let inGroup = 0;
    for (const d of g.items) {
      const v = o.get(d), b = o.base(d);
      const el = document.getElementById(d.id), out = document.getElementById(d.id + '-val');
      if (!el) continue;
      if (d.type === 'seg') el.querySelectorAll('button').forEach(btn => btn.setAttribute('aria-pressed', String(btn.dataset.value === segVal(v))));
      else if (el !== o.except) el.value = o.toInput ? o.toInput(d, v) : d.type === 'select' ? segVal(v) : v == null ? (d.type === 'date' ? '' : el.value) : v;
      const wrap = el.closest('.lever'), hidden = !!(o.hidden && o.hidden(d));
      if (wrap) wrap.hidden = hidden;
      if (el.type === 'range') el.style.setProperty('--p', ((el.value - el.min) / (el.max - el.min) * 100).toFixed(1) + '%');
      const mod = segVal(v) !== segVal(b);
      if (mod) { changed++; if (!hidden) inGroup++; }
      if (out) { out.textContent = d.fmt ? d.fmt(v) : ''; out.dataset.mod = mod ? '1' : '0'; out.title = mod ? 'Changed from the default' : ''; }
    }
    const gc = document.getElementById('lvc-' + slug(g.group));
    if (gc) gc.textContent = inGroup ? inGroup + ' changed' : '';
  }
  return changed;
}
const changedNote = n => (n ? `<b>${n} changed</b> from the defaults.` : 'All at defaults.');
function readLever(el, fromMonth) {
  const kind = el.dataset.kind;
  if (kind === 'month') return fromMonth ? fromMonth(+el.value) : +el.value;
  if (kind === 'json') { try { return JSON.parse(el.value); } catch (e) { return undefined; } }
  if (kind === 'date') return el.value || null;
  if (kind === 'num' || el.type === 'range' || el.type === 'number') { const v = parseFloat(el.value); return isFinite(v) ? v : undefined; }
  return el.value;
}

const kpi = (label, value, sub) => `<div class="kpi"><p class="k-l">${label}</p><p class="k-v">${value}</p><p class="k-s">${sub || ''}</p></div>`;
function compareTable(cols, rows) {
  return `<table class="tbl cmp${cols.length > 3 ? ' many" data-ph-pick="col" data-ph-key="cmp' : ''}"><thead><tr><th></th>${cols.map(c => `<th class="r optc">${c.head}</th>`).join('')}</tr></thead><tbody>
    ${rows.map(([label, f, cls, html]) => `<tr class="${cls || ''}"><td>${html ? label : esc(label)}</td>${cols.map(c => `<td class="r">${f(c.key)}</td>`).join('')}</tr>`).join('')}
  </tbody></table>`;
}
const notice = (html, kind) => `<section class="card sim-notice"><ul class="notes attn"><li class="${kind || 'info'}">${ICON.info}<span>${html}</span></li></ul></section>`;

root.SimKit = { tabs, leverHTML, renderLevers, syncLevers, readLever, segVal, changedNote, kpi, compareTable, notice, slug };
})(typeof window !== 'undefined' ? window : globalThis);
