import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CONFIG, DEPLOY, WRANGLER, problems, deployConfig, readConfig, baseConfig } from './config.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, '..');
const stop = text => { console.error(text); process.exit(1); };
const wrangler = (args, o) => execFileSync(process.execPath, [WRANGLER, ...args], Object.assign({ cwd: here, stdio: 'inherit' }, o));

if (!fs.existsSync(CONFIG)) {
  fs.copyFileSync(path.join(root, 'pepper.config.example.json'), CONFIG);
  stop('Made pepper.config.json. Put your email in it, then run npm run deploy again. The README explains each line.');
}
const c = readConfig(), wrong = problems(c);
if (wrong.length) stop(`Fix these in pepper.config.json first:\n- ${wrong.join('\n- ')}`);

const databases = () => JSON.parse(wrangler(['d1', 'list', '--json'], { stdio: ['inherit', 'pipe', 'inherit'] }).toString());
if (!c.databaseId) {
  let db = databases().find(d => d.name === c.workerName);
  if (!db) { wrangler(['d1', 'create', c.workerName], { stdio: ['ignore', 'ignore', 'inherit'] }); db = databases().find(d => d.name === c.workerName); }
  if (!db) stop('Cloudflare made no database. Create one with npx wrangler d1 create pepper and put its id in pepper.config.json.');
  c.databaseId = db.uuid;
  fs.writeFileSync(CONFIG, JSON.stringify(c, null, 2) + '\n');
  console.log(`Using the D1 database "${db.name}"; its id is in pepper.config.json now.`);
}
fs.writeFileSync(DEPLOY, JSON.stringify(deployConfig(baseConfig(), c), null, 2) + '\n');
execFileSync(process.execPath, [path.join(here, 'build.mjs')], { stdio: 'inherit' });
wrangler(['d1', 'migrations', 'apply', c.workerName, '--remote', '-c', DEPLOY]);
wrangler(['deploy', '-c', DEPLOY]);
if (!c.accessTeam || !c.accessAud) console.log('\nPepper is up, but it lets nobody in yet. Turn on Cloudflare Access for it, put accessTeam and accessAud in pepper.config.json, and run npm run deploy again. See "Put it online" in the README.');
