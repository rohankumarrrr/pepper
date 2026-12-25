const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');

const SHARED = ['ui/pepper.css', 'app/pages/pages.css'];
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const loaded = [...read('app/index.html').matchAll(/<link rel="stylesheet" href="\/([^"]+\.css)">/g)].map(m => m[1]);
const pageSheets = loaded.filter(rel => !SHARED.includes(rel));

function rules(css) {
  const flat = css.replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '').replace(/@(?:media|supports)[^{]*\{/g, '');
  return [...flat.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap(m => m[1].split(',').map(s => [s.trim(), m[2]])).filter(([s]) => s);
}
const selectors = css => rules(css).map(([s]) => s);
const classesIn = s => [...s.matchAll(/\.([A-Za-z][\w-]*)/g)].map(m => m[1]);
const leading = s => s.replace(/:(?:not|is|where)\([^)]*\)/g, '').split(/\s*[\s>+~]\s*/)[0];
const shared = new Set(SHARED.flatMap(rel => selectors(read(rel)).flatMap(classesIn)));
const owner = s => classesIn(leading(s)).find(c => !shared.has(c));

test('every stylesheet the hub loads is either shared or one page’s own', () => {
  assert.ok(loaded.length > SHARED.length, 'the hub loads page stylesheets');
  for (const rel of SHARED) assert.ok(loaded.includes(rel), `${rel} is loaded`);
});

test('no two pages style the same class: the hub is one document, so a page’s rule reaches every page', () => {
  const claims = new Map();
  for (const rel of pageSheets) for (const s of selectors(read(rel))) {
    const c = owner(s);
    if (!c) continue;
    if (!claims.has(c)) claims.set(c, new Map());
    if (!claims.get(c).has(rel)) claims.get(c).set(rel, s);
  }
  const clashes = [...claims].filter(([, by]) => by.size > 1).map(([c, by]) => `.${c} is styled by ${[...by].map(([rel, s]) => `${rel} ("${s}")`).join(' and ')}`);
  assert.deepStrictEqual(clashes, [], `${clashes.join('\n')}\nRename it with its page's own prefix, or move the one shared rule to app/pages/pages.css.`);
});

test('cards side by side end at the same height: only ui/pepper.css aligns a .grid or a .col', () => {
  const markup = ['app', 'app/pages', 'ui'].flatMap(dir => fs.readdirSync(path.join(root, dir)).filter(f => /\.(js|html)$/.test(f)).map(f => read(`${dir}/${f}`)));
  const rows = new Set(['grid', 'col']);
  for (const m of markup.join('\n').matchAll(/class="([^"]*)"/g)) {
    const words = m[1].replace(/\$\{[^}]*\}/g, ' ').split(/\s+/);
    if (words.includes('grid') || words.includes('col')) words.filter(w => /^[A-Za-z][\w-]*$/.test(w)).forEach(w => rows.add(w));
  }
  const opts = [];
  for (const rel of loaded) for (const [s, body] of rules(read(rel))) {
    const parts = s.replace(/:(?:not|is|where)\([^)]*\)/g, '').split(/\s*([\s>+~])\s*/);
    const subject = parts[parts.length - 1], parent = parts[parts.length - 2] === '>' ? parts[parts.length - 3] : '';
    const sets = props => [...body.matchAll(/(?:^|;)\s*([\w-]+)\s*:\s*([\w-]+)/g)].some(([, p, v]) => props.includes(p) && !['stretch', 'normal', 'auto'].includes(v));
    const own = sets(['align-items', 'place-items']) && classesIn(subject).some(c => rows.has(c));
    const child = sets(['align-self', 'place-self']) && classesIn(parent).some(c => rows.has(c));
    if (own || child) opts.push(`${rel}: "${s}"`);
  }
  assert.deepStrictEqual(opts, [], `${opts.join('\n')}\nThese stop cards in one row ending at the same height. Delete the alignment: .grid stretches every card to its row's height, and a .col's last card fills its column (ui/pepper.css). Lay cards side by side only with .grid, and stack them only with .col.`);
});

test('a page’s stylesheet restyles shared parts only inside something of its own', () => {
  const leaks = [];
  for (const rel of pageSheets) for (const s of selectors(read(rel))) {
    const own = classesIn(s).some(c => !shared.has(c));
    if (!own && /\.[A-Za-z]/.test(s)) leaks.push(`${rel}: "${s}"`);
  }
  assert.deepStrictEqual(leaks, [], `${leaks.join('\n')}\nThese restyle a shared part on every page. Scope each under a class of the page's own, or move it to app/pages/pages.css if every page should have it.`);
});

test('content that reaches a card’s edges puts the card’s padding back, or is a table alone, whose cells have their own', () => {
  const sheets = ['ui', 'app', 'app/pages'].flatMap(dir => fs.readdirSync(path.join(root, dir)).filter(f => f.endsWith('.css')).map(f => `${dir}/${f}`));
  const bare = [];
  for (const rel of sheets) for (const [s, body] of rules(read(rel))) {
    if (!/(?:^|[;\s])margin[\w-]*:[^;]*-1 \* var\(--pad/.test(body)) continue;
    if (!/padding-inline:\s*var\(--pad/.test(body) && !s.includes(':has(> .tbl:only-child)')) bare.push(`${rel}: "${s}"`);
  }
  assert.deepStrictEqual(bare, [], `${bare.join('\n')}\nThese cancel the card's padding with nothing to put it back, so anything but a table runs into the card's edge. Add padding-inline: var(--pad, 16px) to the rule, or limit it to a wrapper that holds a table and nothing else with :has(> .tbl:only-child).`);
});
