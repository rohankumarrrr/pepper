import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { visitor, report } from './visit.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'), PORT = 8931, ORIGIN = `http://127.0.0.1:${PORT}`;
const pepper = spawn('npm', ['start'], { cwd: root, env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'ignore', 'inherit'], detached: true });
const up = async () => { for (let i = 0; i < 120; i++) { try { if ((await fetch(ORIGIN + '/api/whoami')).ok) return true; } catch (e) { await new Promise(r => setTimeout(r, 500)); } } return false; };

const wrong = [];
if (!(await up())) wrong.push('npm start never answered');
else {
  const V = await visitor(ORIGIN);
  for (const size of ['wide', 'phone']) {
    const { page, go, shoot } = await V.open(size, '/');
    await page.getByText('Get started').first().waitFor({ timeout: 20000 });
    await shoot('first-home');
    for (const p of ['setup', 'setup/about', 'transactions', 'budget', 'bills', 'plans', 'cashflow', 'accounts', 'investments', 'simulations', 'taxes', 'activity', 'settings']) {
      await go('#' + p);
      if (!(await page.locator('#view').innerText()).trim()) wrong.push(`${size} #${p} is empty`);
      if (/setup|taxes|accounts/.test(p)) await shoot(`first-${p.replace('/', '-')}`);
    }
  }
  const { page, go } = await V.open('wide', '/');
  await go('#setup/about');
  await page.fill('input[name="name"]', 'Robin Vale');
  await page.fill('input[name="birthYear"]', '1995');
  await page.selectOption('select[name="taxResidence"]', 'NY');
  await page.locator('[data-su-about] button[type="submit"]').click();
  await page.waitForTimeout(1500);
  const me = await page.evaluate(async () => (await fetch('/api/data/profile/me')).json());
  if (me.name !== 'Robin Vale' || me.taxResidence !== 'NY' || me.birthYear !== 1995) wrong.push(`About you saved ${JSON.stringify(me)}`);
  wrong.push(...V.problems);
  await V.close();
}
process.kill(-pepper.pid);
report('A new Pepper in a browser', wrong);
