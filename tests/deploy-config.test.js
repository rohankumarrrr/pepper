const test = require('node:test');
const assert = require('node:assert');
const example = require('../pepper.config.example.json');

const mine = more => Object.assign({}, example, { workerName: 'pepper', ownerEmail: 'jordan@mail.test', timeZone: 'America/Denver', accessTeam: 'acme', accessAud: 'a'.repeat(64), databaseId: 'db-1' }, more);

test('a config is checked before anything is deployed, and each problem names its field and what it should be', async () => {
  const { problems } = await import('../worker/config.mjs');
  assert.deepStrictEqual(problems(mine()), []);
  assert.deepStrictEqual(problems(mine({ accessTeam: '', accessAud: '' })), [], 'Access can come after the first deploy');
  assert.ok(problems(example).some(p => p.startsWith('ownerEmail:')), 'the example’s own email is refused');
  for (const [k, v] of [['workerName', 'My Pepper'], ['ownerEmail', 'jordan'], ['timeZone', 'Central'], ['accessTeam', 'acme.cloudflareaccess.com'], ['accessAud', 'abc']])
    assert.deepStrictEqual(problems(mine({ [k]: v })).map(p => p.split(':')[0]), [k]);
});

test('the deployed settings carry the owner, the time zone, Access and the database, and never the local ones', async () => {
  const { deployConfig, baseConfig } = await import('../worker/config.mjs'), base = baseConfig(), D = deployConfig(base, mine());
  assert.deepStrictEqual([D.name, D.vars.OWNER_EMAIL, D.vars.TIME_ZONE, D.vars.ACCESS_TEAM, D.vars.ACCESS_AUD], ['pepper', 'jordan@mail.test', 'America/Denver', 'acme', 'a'.repeat(64)]);
  assert.deepStrictEqual(D.d1_databases.map(d => [d.binding, d.database_name, d.database_id]), base.d1_databases.map(d => [d.binding, 'pepper', 'db-1']));
  assert.ok(!('DEV' in D.vars), 'DEV skips the sign-in, so it never leaves this computer');
  const before = deployConfig(base, mine({ accessTeam: '', accessAud: '' })).vars;
  assert.ok(!('ACCESS_TEAM' in before) && !('ACCESS_AUD' in before), 'without Access set up, the Worker lets nobody in');
});
