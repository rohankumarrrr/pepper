import fs from 'node:fs';
import path from 'node:path';

const STYLESHEET = /<link rel="stylesheet" href="\/((?:app|ui)\/(?:pages\/)?[\w.-]+\.css)">/g, SCRIPT = /<script src="\/((?:app|ui|core)\/(?:pages\/)?[\w.-]+\.js)"><\/script>/g;
export const HUB_PAGES = ['app/index.html'];
const SPRITE = '<div id="sprite-host" aria-hidden="true"></div>';

export function hubPage(root, rel) {
  const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
  const page = read(rel)
    .replace(SPRITE, () => `<div id="sprite-host" aria-hidden="true">${read('ui/logos.svg')}</div>`)
    .replace(STYLESHEET, (_, rel) => `<style data-from="${rel}">\n${read(rel)}</style>`)
    .replace(SCRIPT, (_, rel) => {
      const code = read(rel);
      if (/<\/script/i.test(code)) throw new Error(`${rel} contains "</script", which would end its inline <script> early. Write it as "<\\/script".`);
      return `<script data-from="${rel}">\n${code}</script>`;
    });
  const left = page.match(/<script src="\/[^"]*"|<link rel="stylesheet"[^>]*>/);
  if (left) throw new Error(`${rel} still loads ${left[0]} from the network. The hub is one document so a sign-in can't leave it half-loaded: load stylesheets and scripts from app/, ui/ or core/.`);
  return page;
}

export function writeHub(root, dist) {
  for (const rel of HUB_PAGES) {
    const to = path.join(dist, rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, hubPage(root, rel));
  }
}
