import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = path.dirname(fileURLToPath(import.meta.url));
export const SHOTS = path.join(here, 'shots');
export const SIZES = { wide: { width: 1280, height: 860 }, phone: { width: 390, height: 844 } };
export const layoutAudit = fs.readFileSync(path.join(here, 'layout-audit.js'), 'utf8').trim();

export async function visitor(origin) {
  fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch(), problems = [];
  async function open(size, at) {
    const context = await browser.newContext({ viewport: SIZES[size], deviceScaleFactor: size === 'phone' ? 2 : 1, hasTouch: size === 'phone', reducedMotion: 'reduce', timezoneId: 'America/New_York' }), page = await context.newPage();
    page.on('console', m => { if (m.type() === 'error') problems.push(`${size} ${page.url()}: ${m.text()}`); });
    page.on('pageerror', e => problems.push(`${size} ${page.url()}: ${e.message}`));
    page.on('request', r => { if (!r.url().startsWith(origin) && !/^(data|blob|about):/.test(r.url())) problems.push(`${size} ${page.url()} asked ${r.url()}`); });
    await page.goto(origin + at);
    await page.waitForSelector('#view > *', { timeout: 30000 });
    const go = async hash => { await page.evaluate(h => { location.hash = h; }, hash); await page.waitForTimeout(500); };
    const shoot = name => page.screenshot({ path: path.join(SHOTS, `${size}-${name}.png`) });
    return { page, go, shoot };
  }
  return { open, problems, close: () => browser.close() };
}
export function report(name, problems) {
  if (!problems.length) { console.log(`${name}: nothing wrong`); return; }
  console.error(`${name}: ${problems.length} problems\n${[...new Set(problems)].join('\n')}`);
  process.exitCode = 1;
}
