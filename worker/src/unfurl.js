import Ex from '../../core/expenses.js';
const fail = (status, message, code) => Object.assign(new Error(message), { status, code });
const num = v => (v == null || v === '' || isNaN(+v) ? null : +v);

const ASIN = /(?:\/dp\/|\/gp\/product\/|\/gp\/aw\/d\/|[?&]asin=)([A-Z0-9]{10})(?:[/?&#]|$)/i;
const isAmazon = host => /(^|\.)amazon\.[a-z.]+$/i.test(host) || /(^|\.)(amzn\.to|amzn\.com|a\.co)$/i.test(host);
export async function unfurl(env, raw) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch (e) { throw fail(400, 'That isn’t a web address.'); }
  if (!/^https?:$/.test(u.protocol)) throw fail(400, 'That isn’t a web address.');
  if (isAmazon(u.hostname)) {
    const m = u.href.match(ASIN);
    return { title: null, price: null, store: 'Amazon', url: m ? `https://www.amazon.com/dp/${m[1].toUpperCase()}` : u.href, image: null,
      note: 'Pepper can’t read Amazon’s pages, so this has just the link. On the product page, Add to Pepper fills in the rest.' };
  }
  const r = await fetch(u.href, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; PepperLinkPreview/1.0; a personal planning app reading one page you shared)', accept: 'text/html' }, redirect: 'follow' });
  if (!r.ok) throw fail(502, `That page answered ${r.status}, so add its details yourself.`);
  const meta = {}, ld = [];
  let title = '', inTitle = false, ldBuf = '';
  await new HTMLRewriter()
    .on('meta', { element(e) { const k = (e.getAttribute('property') || e.getAttribute('name') || e.getAttribute('itemprop') || '').toLowerCase(), v = e.getAttribute('content'); if (k && v && !(k in meta)) meta[k] = v; } })
    .on('title', { element() { inTitle = true; }, text(t) { if (inTitle) title += t.text; if (t.lastInTextNode) inTitle = false; } })
    .on('script[type="application/ld+json"]', { text(t) { ldBuf += t.text; if (t.lastInTextNode) { ld.push(ldBuf); ldBuf = ''; } } })
    .transform(new Response(r.body, r)).arrayBuffer();
  let ldPrice = null, ldName = null, ldImage = null;
  const visit = o => {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) { o.forEach(visit); return; }
    if (/Product/i.test([].concat(o['@type'] || []).join(' '))) { ldName = ldName || o.name || null; ldImage = ldImage || [].concat(o.image || [])[0] || null; for (const of of [].concat(o.offers || [])) { const p = num(of && (of.price || of.lowPrice)); if (p != null && ldPrice == null) ldPrice = p; } }
    if (o['@graph']) visit(o['@graph']);
  };
  for (const s of ld) { try { visit(JSON.parse(s)); } catch (e) {  } }
  const price = ldPrice != null ? ldPrice : num(meta['product:price:amount'] || meta['og:price:amount'] || meta.price);
  const image = ldImage && typeof ldImage === 'object' ? ldImage.url : ldImage;
  const store = meta['og:site_name'] || u.hostname.replace(/^www\./, '');
  return { title: Ex.cleanTitle(ldName || meta['og:title'] || meta['twitter:title'] || title || '', store).slice(0, 200) || null, price,
    store, url: u.href, image: image || meta['og:image'] || meta['twitter:image'] || null };
}
