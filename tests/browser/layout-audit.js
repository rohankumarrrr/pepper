(async function layoutAudit(opts) {
  opts = Object.assign({ wait: 500, panels: 12 }, opts || {});
  const SCROLLERS = '.seg, .tabs, .tb-row, .hscroll, [data-hscroll], .b-periods, #page-sub, .cf-keys, .sbs, .tbl-wrap, .cap-code, .pl-track, .pl-board, .chart, svg';
  const PANEL_TRIGGERS = [['#budget', '#view [data-b], .top-acts [data-b]'], ['#plans/montreal', '#view [data-pl]:not([data-pl="archive"]):not([data-pl="del"]):not([data-pl="unbuy"])'], ['#networth', '#view [data-iv-fund], #view [data-iv-div], #nw-acts-investments [data-iv-import]']];
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const until = async (f, ms) => { for (let t = 0; t < ms && !f(); t += 100) await sleep(100); };
  const still = page => until(() => !page.getAnimations().some(a => a.playState === 'running' && a.effect.getTiming().iterations !== Infinity), 3000);
  const shown = el => { const cs = getComputedStyle(el); return cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity > 0.05; };
  const visible = el => { const r = el.getBoundingClientRect(); return !!(r.width && r.height) && shown(el); };
  const hidden = el => {
    if (el.closest('.vh')) return true;
    for (let d = el.closest('details'); d; d = d.parentElement && d.parentElement.closest('details')) if (!d.open && !(el.closest('summary') && el.closest('summary').parentElement === d)) return true;
    return false;
  };
  const name = el => { const c = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 3).join('.') : ''; return `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${c ? '.' + c : ''}`; };
  const clipOf = el => { for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) if (getComputedStyle(a).overflowX !== 'visible') return a; return null; };
  const boxed = el => { const cs = getComputedStyle(el); return el.getBoundingClientRect().height > 40 && parseFloat(cs.borderTopLeftRadius) > 0 && (!/rgba\(0, 0, 0, 0\)|transparent/.test(cs.backgroundColor) || ['Top', 'Right', 'Bottom', 'Left'].every(s => parseFloat(cs[`border${s}Width`]) > 0) || cs.boxShadow !== 'none'); };
  const boxEnd = el => { if (boxed(el)) return el.getBoundingClientRect().bottom; const ends = [...el.querySelectorAll('*')].filter(c => visible(c) && boxed(c)).map(c => c.getBoundingClientRect().bottom); return ends.length ? Math.max(...ends) : null; };
  const inline = el => /^inline/.test(getComputedStyle(el).display);
  const ellipsised = (el, clip) => { if (!clip || getComputedStyle(clip).textOverflow !== 'ellipsis') return false; for (let a = el; a !== clip; a = a.parentElement) if (!inline(a)) return a === el && !ownText(el).length; return true; };
  function chartLabels(svg) {
    const said = [], texts = [...svg.querySelectorAll('text')].filter(t => t.textContent.trim() && visible(t)).map(t => ({ t, r: t.getBoundingClientRect() })), quote = t => `"${t.textContent.trim().slice(0, 28)}"`;
    texts.forEach((a, i) => {
      for (const b of texts.slice(i + 1)) if (Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left) > 3 && Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top) > 5) said.push(`${quote(a.t)} is drawn over ${quote(b.t)}`);
      const clip = clipOf(a.t), box = clip && clip.getBoundingClientRect();
      if (box && !/auto|scroll/.test(getComputedStyle(clip).overflowX) && (a.r.right > box.right + 1.5 || a.r.left < box.left - 1.5)) said.push(`${quote(a.t)} is cut off by ${name(clip)}`);
    });
    return said;
  }
  const clipOfY = el => { for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) { const o = getComputedStyle(a).overflowY; if (o === 'auto' || o === 'scroll') return null; if (o !== 'visible') return a; } return null; };
  const EDGE = 6;
  const ownText = el => [...el.childNodes].filter(n => n.nodeType === 3 && n.data.trim());
  function painted(el, card) {
    const own = ownText(el).map(n => { const range = el.ownerDocument.createRange(); range.selectNodeContents(n); return range.getBoundingClientRect(); });
    const r = { left: Math.min(...own.map(t => t.left)), right: Math.max(...own.map(t => t.right)), bottom: Math.max(...own.map(t => t.bottom)) };
    for (let a = el; a !== card.parentElement; a = a.parentElement) {
      const cs = getComputedStyle(a), b = a.getBoundingClientRect();
      if (cs.overflowX !== 'visible') {
        if (r.left < b.left - 1 || a.scrollLeft > 1) r.cutLeft = true;
        if (r.right > b.right + 1 || a.scrollLeft + a.clientWidth < a.scrollWidth - 1) r.cutRight = true;
        r.left = Math.max(r.left, b.left);
        r.right = Math.min(r.right, b.right);
      }
      if (cs.overflowY !== 'visible' && a.scrollTop + a.clientHeight < a.scrollHeight - 1) r.cutBottom = true;
    }
    return r;
  }
  function atCardEdge(el) {
    if (/^(TEXTAREA|OPTION|SELECT)$/.test(el.tagName) || !ownText(el).length) return null;
    let card = el.parentElement;
    while (card && !boxed(card)) card = card.parentElement;
    if (!card) return null;
    const t = painted(el, card), c = card.getBoundingClientRect(), gaps = [];
    if (!t.cutLeft) gaps.push(['left', t.left - c.left]);
    if (!t.cutRight) gaps.push(['right', c.right - t.right]);
    if (!t.cutBottom) gaps.push(['bottom', c.bottom - t.bottom]);
    const near = gaps.filter(([, gap]) => gap < EDGE);
    return near.length ? `"${el.textContent.trim().slice(0, 24)}" is ${near.map(([side, gap]) => `${Math.round(gap)}px from the ${side}`).join(' and ')} edge of ${name(card)}` : null;
  }
  function audit(label, doc) {
    const page = doc || document, vw = page.documentElement.clientWidth, out = [];
    const roots = [page.getElementById(doc ? 'main' : 'view'), page.querySelector('.top'), page.getElementById('hub-insp'), ...page.querySelectorAll('.sim-pop, .pl-sheet, .k-sheet, .help, .pal, .toast')].filter(r => r && !r.hidden && visible(r));
    for (const root of roots) for (const el of root.querySelectorAll('*')) {
      const edge = visible(el) && !hidden(el) && atCardEdge(el);
      if (edge) out.push(`${label} | edge | ${edge}`);
    }
    for (const root of roots) for (const svg of root.querySelectorAll('svg')) if (visible(svg) && !hidden(svg)) for (const said of chartLabels(svg)) out.push(`${label} | chart | ${said}`);
    for (const root of roots) for (const el of root.querySelectorAll('*')) {
      if (el.closest(SCROLLERS) || hidden(el)) continue;
      const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
      if (!el.children.length && el.textContent.trim().length > 1 && r.height > 0 && r.width < 12 && shown(el) && el.parentElement && visible(el.parentElement) && !/^(INPUT|SELECT|OPTION)$/.test(el.tagName)) out.push(`${label} | squeezed | ${name(el)} "${el.textContent.trim().slice(0, 24)}" ${Math.round(r.width)}px`);
      if (!visible(el) || /absolute|fixed/.test(cs.position)) continue;
      const clip = clipOf(el), lim = clip ? clip.getBoundingClientRect() : { left: 0, right: vw };
      const right = Math.min(vw, lim.right), left = Math.max(0, lim.left);
      if (!ellipsised(el, clip) && (r.right > right + 1.5 || r.left < left - 1.5)) out.push(`${label} | overflow | ${name(el)} [${Math.round(r.left)}..${Math.round(r.right)}] past ${clip ? name(clip) : 'screen'} [${Math.round(left)}..${Math.round(right)}]`);
      const clipY = clipOfY(el);
      if (clipY && r.height > 4) { const b = clipY.getBoundingClientRect(); if (r.bottom > b.bottom + 1.5 || r.top < b.top - 1.5) out.push(`${label} | clipped | ${name(el)} [${Math.round(r.top)}..${Math.round(r.bottom)}] cut off by ${name(clipY)} [${Math.round(b.top)}..${Math.round(b.bottom)}]`); }
      if (!/flex|grid/.test(cs.display)) continue;
      const kids = [...el.children].filter(k => visible(k) && !/absolute|fixed/.test(getComputedStyle(k).position));
      for (let i = 0; i < kids.length; i++) for (let j = i + 1; j < kids.length; j++) {
        const a = kids[i].getBoundingClientRect(), b = kids[j].getBoundingClientRect();
        const w = Math.min(a.right, b.right) - Math.max(a.left, b.left), h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (w > 3 && h > 3) out.push(`${label} | overlap | in ${name(el)}: ${name(kids[i])} × ${name(kids[j])} ${Math.round(w)}×${Math.round(h)}`);
      }
      if (/column/.test(cs.flexDirection) && !/grid/.test(cs.display)) continue;
      const rows = {};
      for (const k of kids) { const end = boxEnd(k); if (end != null) (rows[Math.round(k.getBoundingClientRect().top)] ||= []).push([k, end]); }
      for (const row of Object.values(rows)) if (row.length > 1 && Math.max(...row.map(x => x[1])) - Math.min(...row.map(x => x[1])) > 1.5) out.push(`${label} | uneven | in ${name(el)}: ${row.map(([k, end]) => `${name(k)} ends at ${Math.round(end)}`).join(' × ')}`);
    }
    return out;
  }
  async function go(hash) { if (location.hash === hash) { location.hash = '#home'; await sleep(200); } location.hash = hash; await sleep(opts.wait); await still(document); }
  async function close() {
    const c = document.getElementById('hub-insp-close'), p = document.getElementById('hub-insp');
    if (p && !p.hidden && c) { c.click(); await sleep(300); }
    if (document.querySelector('.sim-pop')) document.getElementById('sim-pop-scrim').click();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await sleep(120);
  }
  async function links(hash, sel, n) { await go(hash); return [...new Set([...document.querySelectorAll(sel)].map(a => a.getAttribute('href')).filter(Boolean))].slice(0, n); }
  const routes = ['#home', '#transactions', '#budget', '#budget/new', '#bills', '#plans', '#plans/new', '#networth', '#networth/accounts/readings', '#networth/accounts/connections', '#simulations', '#simulations/new', '#taxes', '#activity', '#settings', '#capture'];
  routes.push(...await links('#transactions', '#view a[href^="#transactions/"]', 1));
  routes.push(...await links('#bills', '#view a[href^="#bills/"]:not([href="#bills/new"])', 2));
  const plans = await links('#plans', '#view a.pl-card', 4);
  routes.push(...plans);
  if (plans[0]) routes.push(...(await links(plans[1] || plans[0], '#view a[href^="#plans/"]', 12)).filter(h => h.split('/').length === 3).slice(0, 2));
  const sims = await links('#simulations', '.sim-pop a.simi[href^="#sim/"]', 12);
  routes.push(...sims, ...sims.slice(0, 1).map(h => h.replace('#sim/', '#simulations/') + '/edit'));
  const found = [];
  async function auditFrame(h) {
    const frame = document.querySelector('#view iframe');
    if (!frame) return;
    await until(() => frame.contentDocument.querySelector('#hero > *'), 8000);
    const page = frame.contentDocument;
    for (const tab of [...page.querySelectorAll('[role="tab"]')].filter(visible)) {
      tab.click();
      await sleep(opts.wait);
      await still(page);
      found.push(...audit(`${h} ${tab.textContent.trim()}`, page));
    }
  }
  for (const h of routes) { await go(h); found.push(...audit(h)); await auditFrame(h); await close(); }
  for (const [h, sel] of PANEL_TRIGGERS) {
    await go(h);
    const n = Math.min(document.querySelectorAll(sel).length, opts.panels);
    for (let i = 0; i < n; i++) {
      await go(h);
      const el = document.querySelectorAll(sel)[i];
      if (!el) continue;
      const tag = `${h} click(${(el.dataset && (el.dataset.b || el.dataset.pl)) || el.textContent.trim().slice(0, 18)})`;
      el.click();
      await sleep(opts.wait);
      found.push(...audit(tag));
      await close();
    }
  }
  return { width: innerWidth, routes: routes.length, found };
})
