import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DEPLOY, SECRETS, WRANGLER } from './config.mjs';

const name = process.argv[2];
if (!SECRETS.includes(name)) { console.error(`Name one of these: ${SECRETS.join(', ')}. For example: npm run secret PLAID_SECRET`); process.exit(1); }
if (!fs.existsSync(DEPLOY)) { console.error('Run npm run deploy once first, so there is a Worker to keep the secret.'); process.exit(1); }
process.exit(spawnSync(process.execPath, [WRANGLER, 'secret', 'put', name, '-c', DEPLOY], { cwd: path.dirname(fileURLToPath(import.meta.url)), stdio: 'inherit' }).status ?? 1);
