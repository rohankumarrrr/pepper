const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const root = path.join(__dirname, '..');
const Demo = require(path.join(root, 'api', 'demo.js'));
const { run } = require('./helpers/hub.js');

const DAY = '2026-12-10', NAMES = ['Northwind', 'Fieldstone'];
async function dashboard(colors) {
  const B = Demo.build(DAY), docs = Object.assign({}, B.docs), key = `decision/${Demo.SIM_ID}`, doc = JSON.parse(typeof docs[key] === 'string' ? docs[key] : JSON.stringify(docs[key]));
  for (const [k, look] of Object.entries(colors)) Object.assign(doc.plan.options[k], look);
  docs[key] = doc;
  const page = await run(root, { seed: { docs, series: B.series }, now: Date.parse(`${DAY}T17:00:00Z`), quiet: true, page: 'app/decision.html', pathname: `/d/${Demo.SIM_ID}/` });
  await page.settle();
  return { Kit: page.ctx.Kit, html: id => String(page.dom.getSel(id).innerHTML) };
}
const drawn = html => [...new Set([...html.matchAll(/(?:background|stroke="|--c):? ?(var\(--(?:opt\d)\))/g)].map(m => m[1]))].sort();

test('two options stored in colours that look alike are drawn in two that don’t, the same ones in the chart, its legend, the bars and the table', async () => {
  const D = await dashboard({ northwind: { color: 'opt1' }, fieldstone: { color: 'opt6' } });
  for (const id of ['#nw-chart', '#nw-legend', '#drivers']) assert.deepStrictEqual(drawn(D.html(id)), ['var(--opt1)', 'var(--opt2)'], id);
  assert.doesNotMatch(D.html('#nw-table'), /--opt6/);
});

test('a year the options end level is a tie, and names neither as the leader', async () => {
  const rows = [...(await dashboard({})).html('#nw-table').matchAll(/<tr><td class="yr">.*?<\/tr>/g)].map(m => [...m[0].matchAll(/<td[^>]*>(.*?)<\/td>/g)].map(c => c[1].replace(/<[^>]+>/g, '')));
  assert.ok(rows.length > 2);
  assert.strictEqual(rows[0][1], rows[0][2], 'both start from the same money');
  for (const [year, a, b, leads] of rows) {
    if (a === b) assert.strictEqual(leads, 'Tie', year);
    else assert.ok(NAMES.includes(leads), `${year}: ${leads}`);
  }
});

test('whatever colours up to three options are stored with, no two are drawn in colours that look alike', async () => {
  const { Kit } = await dashboard({}), stored = ['opt1', 'opt2', 'opt3', 'opt4', 'opt5', 'opt6', '#e8102a', undefined];
  const ALIKE = [['opt2', '#e8102a'], ['opt1', 'opt6'], ['opt1', 'opt5'], ['opt3', 'opt6'], ['opt2', 'opt5']];
  const clashes = [];
  for (const a of stored) for (const b of stored) for (const c of stored) {
    const styles = Kit.optionStyles([a, b, c].map((color, i) => ({ key: String(i), color }))), got = Object.values(styles).map(s => s.token);
    if (new Set(got).size < 3 || ALIKE.some(pair => pair.every(x => got.includes(x)))) clashes.push(`${a}, ${b}, ${c} came out as ${got.join(', ')}`);
  }
  assert.deepStrictEqual(clashes, [], 'Kit.optionStyles (ui/kit.js) picks each option’s colour');
});

test('two options stored in colours that already look different keep them', async () => {
  const { Kit } = await dashboard({}), tokens = colors => Object.values(Kit.optionStyles(colors.map((color, i) => ({ key: String(i), color })))).map(s => s.token);
  assert.deepStrictEqual(tokens(['opt1', 'opt2']), ['opt1', 'opt2']);
  assert.deepStrictEqual(tokens(['opt1', 'opt2', 'opt3', 'opt4']), ['opt1', 'opt2', 'opt3', 'opt4']);
});
