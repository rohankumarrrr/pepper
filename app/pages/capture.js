(function () {
'use strict';
const U = window.UI, X = window.Expenses, SR = window.Search, { esc } = U;
const LAST = 'pepper-capture-last';
const DESKTOP = !/iPhone|iPad|iPod|Android/.test(navigator.userAgent || '') && !(navigator.maxTouchPoints > 1);
const down = `<span class="dv">${U.icon('chev')}</span>`;

function pepperRead(d, loc) {
  const q = s => d.querySelector(s);
  const m = n => { const e = q(`meta[property="${n}"],meta[name="${n}"],meta[itemprop="${n}"]`); return e && e.getAttribute('content'); };
  const txt = e => (e ? String(e.textContent || '').replace(/\s+/g, ' ').trim() : '');
  let name = '', price = '', image = '', store = '', url = '';
  const visit = o => {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) { o.forEach(visit); return; }
    if (o['@graph']) visit(o['@graph']);
    if (/Product/i.test([].concat(o['@type'] || []).join(' '))) {
      name = name || o.name || '';
      const im = [].concat(o.image || [])[0]; image = image || (im && (im.url || im)) || '';
      const of = [].concat(o.offers || [])[0];
      if (of && !price) price = String(of.price || of.lowPrice || (of.priceSpecification && of.priceSpecification.price) || '');
    }
  };
  d.querySelectorAll('script[type="application/ld+json"]').forEach(s => { try { visit(JSON.parse(s.textContent)); } catch (e) {  } });
  if (/(^|\.)amazon\./.test(loc.hostname)) {
    name = txt(q('#productTitle')) || name;
    price = txt(q('#corePrice_feature_div .a-offscreen, #corePriceDisplay_desktop_feature_div .a-offscreen, #apex_desktop .a-price .a-offscreen, .priceToPay .a-offscreen, #priceblock_ourprice, #priceblock_dealprice, #tp_price_block_total_price_ww .a-offscreen')) || price;
    const im = q('#landingImage, #imgBlkFront, #main-image');
    if (im) image = im.getAttribute('data-old-hires') || im.currentSrc || im.src || image;
    store = 'Amazon';
    const a = (loc.pathname.match(/\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})/i) || [])[1];
    if (a) url = 'https://www.amazon.com/dp/' + a.toUpperCase();
  }
  name = name || m('og:title') || m('twitter:title') || d.title || '';
  image = image || m('og:image') || m('twitter:image') || '';
  price = price || m('product:price:amount') || m('og:price:amount') || m('price') || txt(q('[itemprop=price]')) || '';
  store = store || m('og:site_name') || loc.hostname.replace(/^www\./, '');
  const can = q('link[rel=canonical]');
  url = url || (can && can.href) || loc.href;
  const sel = String((d.getSelection && d.getSelection()) || '').trim();
  if (sel && /\d/.test(sel) && sel.length < 30) price = sel;
  const n = parseFloat(String(price).replace(/[^0-9.,]/g, '').replace(/,(?=\d{3}(\D|$))/g, '').replace(',', '.'));
  return { t: String(name).replace(/\s+/g, ' ').trim().slice(0, 200), p: isFinite(n) ? n : null, i: String(image).slice(0, 800), s: String(store).slice(0, 60), u: String(url).slice(0, 800) };
}
const READER = pepperRead.toString();
const bookmarklet = origin => 'javascript:' + encodeURIComponent(`(()=>{const r=(${READER})(document,location);const u='${origin}/?add='+encodeURIComponent(JSON.stringify(r));window.open(u,'pepper-add','width=540,height=820')||(location.href=u);})()`);
const shortcutJs = origin => `completion('${origin}/?add=' + encodeURIComponent(JSON.stringify((${READER})(document, location))));`;

function parse(raw) {
  try {
    const o = JSON.parse(raw);
    if (!o || typeof o !== 'object') return null;
    return { title: X.cleanTitle(String(o.t || '').slice(0, 200), o.s), price: o.p != null && isFinite(+o.p) ? +o.p : null, image: /^https?:/.test(o.i || '') ? o.i : '', store: String(o.s || '').slice(0, 60), url: /^https?:/.test(o.u || '') ? o.u : '' };
  } catch (e) { return null; }
}

const ST = { raw: null, data: null, expense: null, item: null, newName: '', area: '', pick: true, suggest: false, docs: {}, done: null, saving: false, error: null };
let CTX = null, EL = null;
const live = () => (CTX.S.expenses || []).filter(x => !x.archived);
const words = t => new Set(String(t || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(w => w.length >= 3 && !/^(and|the|with|for|pack|set|inch|new)$/.test(w)).map(w => w.replace(/s$/, '')));
const shortName = t => String(t || '').split(/[,|–—(]/)[0].trim().split(/\s+/).slice(0, 6).join(' ');

function suggest() {
  if (!ST.suggest) return;
  const x = (ST.docs[ST.expense] || {}).plan; if (!x) return;
  ST.suggest = false;
  const want = words(ST.data.title);
  const best = (x.items || []).filter(it => !it.paid).map(it => ({ it, n: [...words(it.name)].filter(w => want.has(w)).length })).sort((a, b) => b.n - a.n)[0];
  ST.item = best && best.n ? best.it.id : null;
  ST.pick = !ST.item || !best.it.pick;
}

function setupHTML() {
  const origin = window.Kit.site.base, phone = /iPhone|iPad|iPod|Android/.test(navigator.userAgent || '') || !!(window.matchMedia && matchMedia('(pointer: coarse) and (max-width: 600px)').matches);
  const computer = U.card({ title: 'On a computer', meta: 'A button in your bookmarks bar' }, `<p class="note">Drag this button to your bookmarks bar. Then, on a product page, click it. Highlight a price first if the page shows several.</p>
    <p class="cap-bm"><a class="btn pri" href="${esc(bookmarklet(origin))}" title="Drag me to your bookmarks bar" data-cap-bm>${U.icon('plus')}Add to Pepper</a></p>`);
  const iphone = U.card({ title: 'On an iPhone', meta: 'A Shortcut in Safari’s Share sheet' }, `<ol class="cap-steps note">
      <li>In the Shortcuts app, tap <b>+</b> and name it <b>Add to Pepper</b>. Under its details (ⓘ), turn on <b>Show in Share Sheet</b> and set it to receive <b>Safari web pages</b>.</li>
      <li>Add <b>Run JavaScript on Web Page</b> (on <b>Shortcut Input</b>) and paste this:
        <div class="cap-code"><code id="cap-js">${esc(shortcutJs(origin))}</code><button type="button" class="btn sm out" data-cap="copy">Copy</button></div></li>
      <li>Add <b>Open URLs</b> and set it to the <b>JavaScript Result</b>. That’s the whole Shortcut: two steps.</li>
      <li>In Safari, on a product page: <b>Share → Add to Pepper</b>. From the Amazon app, open the product in Safari first (Share → Open in Safari).</li>
    </ol>`);
  return `<p class="note cap-lead">On a product page, Amazon too, one click reads its name, price and picture and opens Pepper to file it under a plan.</p>
    <div class="grid g2e">${phone ? iphone + computer : computer + iphone}</div>`;
}

function formHTML() {
  const D = ST.data, list = live(), doc = ST.docs[ST.expense], x = doc && doc.plan;
  if (ST.done) {
    return U.card({ title: 'Added', lit: true, cls: 'cap-done' }, `<p class="figm">${esc(ST.done.expense)} · ${esc(ST.done.item)}</p>
      <p class="note cap-said">${ST.done.line}</p>
      <div class="cap-acts"><a class="btn pri" href="#plans/${encodeURIComponent(ST.done.id)}">Open ${esc(ST.done.expense)}</a><button type="button" class="btn out" data-cap="close">Close this window</button></div>`);
  }
  const product = U.card({ title: 'The product', meta: D.store ? `From ${esc(D.store)}` : '' }, `<div class="cap-prod">
      ${D.image ? `<div class="cap-img"><img src="${esc(D.image)}" alt="" referrerpolicy="no-referrer" onerror="this.parentNode.remove()"></div>` : ''}
      <div class="cap-fields">
        <div class="cap-fld"><label class="lbl" for="cap-t">Name</label><textarea id="cap-t" class="field" rows="2" data-capf="title">${esc(D.title)}</textarea></div>
        <div class="cap-two"><div class="cap-fld"><label class="lbl" for="cap-p">Price</label><input id="cap-p" class="field" type="number" min="0" step="0.01" data-capf="price" value="${D.price == null ? '' : D.price}" placeholder="Not found: type it"></div>
        <div class="cap-fld"><label class="lbl" for="cap-s">Store</label><input id="cap-s" class="field" type="text" data-capf="store" value="${esc(D.store)}"></div></div>
        ${D.url ? `<p class="sub"><a href="${esc(D.url)}" target="_blank" rel="noopener noreferrer">${esc(D.url.replace(/^https?:\/\/(www\.)?/, '').slice(0, 70))}</a></p>` : ''}
      </div></div>`);
  if (!list.length) return `<div class="grid g2e">${product}${U.card({ title: 'Add it to' }, `${U.empty('No plans yet', 'Make a trip, project or envelope first.')}<p class="cap-acts"><a class="btn pri" href="#plans/new">New plan</a></p>`)}</div>`;
  const items = x ? x.items || [] : [];
  const areas = x && x.kind === 'project' ? (x.areas || []).concat(items.map(i => i.area).filter(a => a && !(x.areas || []).includes(a))) : [];
  const radio = (id, name, sub, on) => `<label class="row cap-item"><input type="radio" name="cap-item" value="${esc(id)}"${on ? ' checked' : ''}><span class="grow"><span class="name">${name}</span>${sub ? `<span class="sub">${sub}</span>` : ''}</span></label>`;
  const itemRows = items.map(it => radio(it.id, esc(it.name || 'Untitled'), `${it.area ? `${esc(it.area)} · ` : ''}${it.paid ? 'bought' : (it.options || []).length ? `${it.options.length} option${it.options.length === 1 ? '' : 's'}` : 'nothing picked yet'}`, ST.item === it.id)).join('');
  const fresh = `<label class="row cap-item"><input type="radio" name="cap-item" value=""${!ST.item ? ' checked' : ''}><span class="grow"><span class="name">A new part</span>
      <span class="cap-new"><input class="field" type="text" data-capn="name" value="${esc(ST.newName || shortName(D.title))}" aria-label="The new part’s name">${areas.length ? `<span class="drop"><select data-capn="area" aria-label="Area">${areas.map(a => `<option${a === (ST.area || areas[0]) ? ' selected' : ''}>${esc(a)}</option>`).join('')}</select>${down}</span>` : ''}</span></span></label>`;
  const to = U.card({ title: 'Add it to' }, `<div class="cap-fld"><label class="lbl" for="cap-plan">Plan</label><span class="drop cap-plan"><select id="cap-plan" data-cap-plan>${list.map(e => `<option value="${esc(e.id)}"${ST.expense === e.id ? ' selected' : ''}>${esc(e.name)} · ${esc((X.KINDS[e.kind] || {}).label || '')}</option>`).join('')}</select>${down}</span></div>
    ${x ? `<p class="lbl cap-parts">Part</p><div class="cap-list">${itemRows}${fresh}</div>
      <label class="cap-pick"><input type="checkbox" data-cap="pick"${ST.pick ? ' checked' : ''}><span>This is the one I want <span class="sub">its price goes into your plan</span></span></label>` : `<p class="sub">Loading…</p>`}
    ${ST.error ? `<p class="note bad" role="alert">${esc(ST.error)}</p>` : ''}
    <div class="cap-acts"><button type="button" class="btn pri" data-cap="add"${!x || ST.saving ? ' disabled' : ''}>${ST.saving ? 'Adding…' : `Add${x ? ` to ${esc(x.name)}` : ''}`}</button></div>`);
  return `<div class="grid g2e">${product}${to}</div>`;
}

function draw() {
  if (!ST.data) { CTX.setSub('From any product page to a plan, in two clicks'); EL.innerHTML = setupHTML(); return; }
  CTX.setSub(ST.data.store ? `From ${ST.data.store}` : 'From a product page');
  EL.innerHTML = formHTML();
}

async function openPlan(id) {
  ST.expense = id; ST.item = null; ST.pick = true; ST.suggest = true;
  if (id && !ST.docs[id]) { draw(); ST.docs[id] = await CTX.get('expenses/' + id).catch(() => null); }
  suggest();
  draw();
}

async function add() {
  const elsewhere = DESKTOP && window.Kit.tabs ? window.Kit.tabs.others() : Promise.resolve(false);
  ST.saving = true; ST.error = null; draw();
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const doc = attempt ? await CTX.get('expenses/' + ST.expense) : ST.docs[ST.expense];
      const x = doc.plan, base = doc.savedAt;
      const to = X.addCapture(x, Object.assign({ source: 'capture' }, ST.data), { item: ST.item, name: ST.newName || shortName(ST.data.title), area: ST.area || (x.areas || [])[0], pick: ST.pick }, CTX.today);
      const next = { savedAt: new Date().toISOString(), plan: x };
      try { await CTX.put('expenses/' + ST.expense, next, base ? { 'if-match': base } : {}); }
      catch (err) { if (err.code === 'conflict') continue; throw err; }
      const it = x.items.find(z => z.id === to.item), S = X.summary(x);
      try { localStorage.setItem(LAST, JSON.stringify({ expense: ST.expense, item: to.item })); } catch (err) {  }
      ST.docs[ST.expense] = next;
      ST.done = { id: ST.expense, expense: x.name, item: it.name, line: `${ST.pick ? `Picked at ${ST.data.price != null ? U.money(ST.data.price, 2) : 'no price yet'}` : 'Added as an option to compare'}. ${esc(x.name)} is now expected at <b>${U.money(S.expected, 0)}</b>${S.cap != null ? ` of a ${U.money(S.cap, 0)} cap` : ''}.` };
      await CTX.plannedCtx().afterSave(ST.expense);
      break;
    }
    if (!ST.done) ST.error = 'It changed in Pepper while you were adding. Try again.';
  } catch (err) { ST.error = `Couldn’t add it: ${err.message}`; }
  ST.saving = false; draw();
  if (ST.done && await elsewhere) window.close();
}

async function copy(b) {
  const code = EL.querySelector('#cap-js');
  try { await navigator.clipboard.writeText(code.textContent); b.textContent = 'Copied'; }
  catch (e) { const r = document.createRange(); r.selectNodeContents(code); const s = getSelection(); s.removeAllRanges(); s.addRange(r); b.textContent = 'Selected: copy it'; }
}

function render(el, ctx) {
  CTX = ctx; EL = el;
  const raw = ctx.S.capture || null;
  if (raw && raw !== ST.raw) Object.assign(ST, { raw, data: parse(raw), done: null, error: null, expense: null, item: null, newName: '', area: '', pick: true });
  el.onclick = e => {
    const b = e.target.closest && e.target.closest('[data-cap], [data-cap-bm]');
    if (!b) return;
    if (b.dataset.capBm != null) { e.preventDefault(); return; }
    const a = b.dataset.cap;
    if (a === 'copy') copy(b);
    else if (a === 'pick') ST.pick = b.checked;
    else if (a === 'close') window.close();
    else if (a === 'add') add();
  };
  el.oninput = e => {
    const t = e.target;
    if (t.dataset.capf) ST.data[t.dataset.capf] = t.dataset.capf === 'price' ? (t.value === '' ? null : +t.value) : t.value;
    else if (t.dataset.capn === 'name') ST.newName = t.value;
  };
  el.onchange = e => {
    const t = e.target;
    if (t.dataset.capPlan != null) openPlan(t.value);
    else if (t.dataset.capn === 'area') ST.area = t.value;
    else if (t.name === 'cap-item') { ST.item = t.value || null; const it = ST.item && (((ST.docs[ST.expense] || {}).plan || {}).items || []).find(z => z.id === ST.item); ST.pick = !it || !it.pick; draw(); }
  };
  if (ST.data && !ST.done) {
    const list = live();
    if (!ST.expense || !list.some(x => x.id === ST.expense)) {
      let last = null; try { last = JSON.parse(localStorage.getItem(LAST) || 'null'); } catch (e) {  }
      const id = (last && list.some(x => x.id === last.expense) ? last.expense : (list.find(x => x.kind === 'project') || list.find(x => x.kind === 'trip') || list[0] || {}).id) || null;
      if (id) { openPlan(id); return; }
    }
  }
  draw();
}

const find = (ctx, Q) => (!Q.text || SR.named(Q, 'add to pepper a product from a store link') ? [{ group: 'Actions', rank: 0, text: 'Add to Pepper', sub: 'File a product from a store’s page into a plan', icon: { key: 'other', glyph: 'plus' }, run: () => ctx.go('#capture') }] : []);

window.Pages.capture = { title: 'Add to Pepper', render, find };
})();
