import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDemo } from '../../demo/build.mjs';
import { serveDemo } from '../../demo/serve.mjs';
import { visitor, layoutAudit, report } from './visit.mjs';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'demo', 'dist'), PORT = 8788, ORIGIN = `http://127.0.0.1:${PORT}`;
const PAGES = ['home', 'transactions', 'budget', 'bills', 'plans', 'plans/montreal', 'cashflow', 'accounts', 'investments', 'taxes', 'activity', 'settings', 'capture'];
await buildDemo(dir);
const server = await serveDemo(dir, PORT), V = await visitor(ORIGIN), wrong = V.problems;

async function pages(size) {
  const { page, go, shoot } = await V.open(size, '/pepper/');
  for (const p of PAGES) {
    await go('#' + p);
    if ((await page.locator('#view').innerText()).trim().length < 40) wrong.push(`${size} #${p} is empty`);
    await shoot(p.replace('/', '-'));
  }
  await go('#sim/northwind-vs-fieldstone');
  await page.frameLocator('#view iframe').locator('#hero > *').first().waitFor({ timeout: 20000 });
  await page.waitForTimeout(600);
  await shoot('simulation');
}
async function layout(size) {
  const { page } = await V.open(size, '/pepper/'), r = await page.evaluate(`${layoutAudit}({ wait: 250 })`);
  console.log(`${size}: ${r.routes} addresses looked at`);
  wrong.push(...r.found.map(x => `${size} layout: ${x}`));
}
async function edits() {
  const { page, go } = await V.open('wide', '/pepper/'), name = async () => { await go('#settings'); return page.locator('#set-about').innerText(); };
  await page.evaluate(async () => { const at = '/api/data/profile/me', me = await (await fetch(at)).json(); await fetch(at, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...me, name: 'Robin Vale' }) }); });
  await page.reload();
  await page.waitForSelector('#view > *');
  if (!(await name()).includes('Robin Vale')) wrong.push('an edit is gone after a reload');
  await page.locator('[data-set-again]').click();
  await page.waitForLoadState('load');
  await page.waitForTimeout(1500);
  if (!(await name()).includes('Jordan Avery')) wrong.push('Start the demo over didn’t bring Jordan back');
}
await Promise.all([pages('wide'), pages('phone'), layout('wide'), layout('phone'), edits()]);
await V.close();
server.close();
report('The demo in a browser', wrong);
