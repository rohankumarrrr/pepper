const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const list = (dir, ext) => fs.readdirSync(path.join(root, dir)).filter(f => f.endsWith(ext)).map(f => `${dir}/${f}`);
const css = ['ui/style.css', 'ui/pepper.css', ...list('app', '.css'), ...list('app/pages', '.css')];
const heads = ['app/index.html', 'app/decision.html'];

const orange = (r, g, b) => {
  const mx = Math.max(r, g, b) / 255, mn = Math.min(r, g, b) / 255, l = (mx + mn) / 2, d = mx - mn;
  if (!d) return false;
  const s = d / (1 - Math.abs(2 * l - 1));
  let h = mx === r / 255 ? ((g - b) / 255 / d) % 6 : mx === g / 255 ? (b - r) / 255 / d + 2 : (r - g) / 255 / d + 4;
  h = (h * 60 + 360) % 360;
  return h >= 15 && h <= 45 && s > 0.45 && l > 0.25 && l < 0.85;
};

test('no orange anywhere, warnings included', () => {
  const found = [];
  for (const f of css) for (const m of read(f).matchAll(/#([0-9a-f]{6}|[0-9a-f]{3})\b|rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/gi)) {
    let r, g, b;
    if (m[1]) { const h = m[1].length === 3 ? m[1].replace(/./g, c => c + c) : m[1]; [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)); }
    else [r, g, b] = [m[2], m[3], m[4]].map(Number);
    if (orange(r, g, b)) found.push(`${f} ${m[0]}`);
  }
  assert.deepStrictEqual(found, []);
});

test('no page loads a web font', () => {
  for (const f of heads) assert.ok(!/fonts\.(googleapis|gstatic)\.com/.test(read(f)), `${f} loads a web font`);
});

test('every custom property a stylesheet reads without a fallback is defined somewhere', () => {
  const sources = [...css, ...list('ui', '.js'), ...list('app', '.js'), ...list('app/pages', '.js'), ...list('app', '.html')].map(read).join('\n');
  const defined = new Set([...sources.matchAll(/(--[\w-]+)\s*:/g), ...sources.matchAll(/setProperty\(\s*['"`](--[\w-]+)/g)].map(m => m[1]));
  const missing = css.flatMap(f => [...read(f).matchAll(/var\(\s*(--[\w-]+)\s*\)/g)].map(m => m[1]).filter(v => !defined.has(v)).map(v => `${f} ${v}`));
  assert.deepStrictEqual([...new Set(missing)], []);
});

test('a meter stays inside its track however far over it is: the overspend fills its room and stops', () => {
  require('../ui/blocks.js');
  const meter = o => globalThis.Blocks.meter(o);
  const ends = html => [...html.matchAll(/left:([\d.]+)%;width:([\d.]+)%/g)].map(m => +m[1] + +m[2]);
  for (const [what, o] of [['a $0 budget with spending', { value: 40, max: 0.01, mark: 0, tone: 'bad', room: 0.25 }], ['twice its budget', { value: 160, max: 75, tone: 'bad', room: 0.25 }], ['over, with no room', { value: 1200, max: 1000, tone: 'bad' }]]) {
    assert.ok(ends(meter(o)).every(e => e <= 100), `${what} draws past its track: ${meter(o)}`);
  }
  assert.match(meter({ value: 40, max: 0.01, tone: 'bad', room: 0.25 }), /<i style="width:80.00%"><\/i><s style="left:80.00%;width:20.00%">/, 'a $0 budget with spending shows as fully over');
  assert.match(meter({ value: 110, max: 100, tone: 'bad', room: 0.25 }), /<s style="left:80.00%;width:8.00%">/, 'a row 10% over shows its overspend to scale');
});

test('one stylesheet of tokens: Avenir Next, dark surfaces, and no page naming a colour of its own', () => {
  const pepper = read('ui/pepper.css');
  assert.match(pepper, /--font: 'Avenir Next', Avenir, -apple-system/, 'set in Avenir Next');
  for (const [token, value] of [['--chrome', '#0A080D'], ['--canvas', '#0C0A10'], ['--card', '#141218'], ['--card-edge', '#221E2B'], ['--raised', '#1B1723'], ['--sel', '#1E1830'], ['--ink-2', '#A09AAD'], ['--acc', '#8A6CFF'], ['--acc-btn', '#7458E8'], ['--acc-ink', '#B9A6FF'], ['--good', '#7FE3C4'], ['--warn', '#F3E6A8'], ['--bad', '#FF7A9A'], ['--info', '#7FD6FF'], ['--rim-a', '#45CFFF'], ['--rim-b', '#805CFF'], ['--rim-c', '#FF4FB8'], ['--orchid', '#B777BB']]) {
    assert.match(pepper, new RegExp(`${token}: ${value};`), `${token} is ${value}`);
  }
  const loose = list('app/pages', '.css').flatMap(f => [...read(f).matchAll(/#[0-9a-f]{6}\b/gi)].map(m => `${f} ${m[0]}`));
  assert.deepStrictEqual(loose, [], 'a page stylesheet names a colour instead of a token from ui/pepper.css');
  const card = pepper.match(/^\.card \{[^}]*\}/m)[0];
  assert.ok(!/backdrop-filter/.test(card), 'a card of data is glass');
});

test('a job offer’s dashboard reads as the same app: ui/style.css has ui/pepper.css’s type, flat cards and colours, dark only', () => {
  const style = read('ui/style.css'), pepper = read('ui/pepper.css'), tok = (src, t) => (src.match(new RegExp(`${t}:\\s*([^;]+);`)) || [])[1];
  assert.strictEqual(tok(style, '--font'), tok(pepper, '--font'), 'set in Avenir Next, as the app is');
  for (const t of ['--chrome', '--canvas', '--card', '--raised', '--field', '--sel', '--acc', '--acc-btn', '--acc-ink', '--good', '--warn', '--bad', '--info', '--rim-a', '--rim-b', '--rim-c', '--r-card', '--r-ctl', '--c-rent', '--c-restaurants', '--c-groceries', '--c-tax', '--c-other']) {
    assert.strictEqual(tok(style, t), tok(pepper, t), `${t} is the same in both`);
  }
  const card = style.match(/^\.card \{[^}]*\}/m)[0];
  assert.match(card, /background: var\(--card\)/, 'a card is flat');
  assert.match(card, /box-shadow: inset 0 0 0 1px var\(--card-edge\)/);
  assert.ok(!/^\.card::(?:before|after)/m.test(style), 'only the lead card is lit along its bottom');
  assert.ok(!/text-transform:\s*uppercase/.test(style), 'labels are in sentence case, not small capitals');
  for (const sel of ['.hero-v', '.k-v', '.mini b']) assert.match(style, new RegExp(`^${sel.replace(/\./g, '\\.')} \\{[^}]*font-weight: 700`, 'm'), `${sel} is a bold figure`);
  assert.ok(!/data-theme="light"|data-theme-toggle/.test(style + read('app/decision.html')), 'dark only, like the app');
  assert.ok(!/feTurbulence|data-tilt/.test(style + read('ui/blocks.js')), 'nothing grains or tilts the page');
});

test('a side panel holds the page still: Kit.modal makes the page behind it inert, and the hub and the dashboards open theirs as modal dialogs', () => {
  assert.match(read('ui/kit.js'), /el\.inert = open/, 'Kit.modal no longer makes the page behind a panel inert');
  for (const f of ['ui/kit.js', 'app/hub.js']) assert.match(read(f), /\bmodal\(/, `${f} opens its panel without Kit.modal`);
  assert.match(read('app/index.html'), /id="hub-insp" role="dialog" aria-modal="true"/, 'the hub’s panel isn’t a modal dialog');
  for (const f of ['app/decision.html']) assert.match(read(f), /class="insp[^"]*"[^>]*role="dialog" aria-modal="true"/, `${f}'s side panel isn't a modal dialog`);
});
