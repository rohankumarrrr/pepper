import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, '..');
export const CONFIG = path.join(root, 'pepper.config.json'), DEPLOY = path.join(here, 'wrangler.deploy.json');
export const WRANGLER = path.join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
export const SECRETS = ['PLAID_CLIENT_ID', 'PLAID_SECRET', 'LOGO_DEV_KEY'];

export function problems(c) {
  const out = [];
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(c.workerName || '')) out.push('workerName: small letters, numbers and dashes, such as "pepper".');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c.ownerEmail || '') || /@example\.com$/.test(c.ownerEmail)) out.push('ownerEmail: the email you sign in to Cloudflare Access with. Nobody else gets in.');
  try { new Intl.DateTimeFormat('en-US', { timeZone: c.timeZone || '?' }); } catch (e) { out.push('timeZone: a name such as "America/New_York".'); }
  if (c.accessTeam && !/^[a-z0-9-]+$/.test(c.accessTeam)) out.push('accessTeam: only the first part of your team domain, so "acme" for acme.cloudflareaccess.com.');
  if (c.accessAud && !/^[0-9a-f]{64}$/.test(c.accessAud)) out.push('accessAud: the 64-character Application Audience (AUD) tag.');
  return out;
}
export function deployConfig(base, c) {
  const vars = Object.assign({}, base.vars, { TIME_ZONE: c.timeZone, OWNER_EMAIL: c.ownerEmail }, c.accessTeam ? { ACCESS_TEAM: c.accessTeam } : {}, c.accessAud ? { ACCESS_AUD: c.accessAud } : {});
  return Object.assign({}, base, { name: c.workerName, vars, d1_databases: base.d1_databases.map(d => Object.assign({}, d, { database_name: c.workerName, database_id: c.databaseId })) });
}
export const readConfig = () => JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
export const baseConfig = () => JSON.parse(fs.readFileSync(path.join(here, 'wrangler.jsonc'), 'utf8'));
