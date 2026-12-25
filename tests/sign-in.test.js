const test = require('node:test');
const assert = require('node:assert');

const TEAM = 'https://acme.cloudflareaccess.com', AUD = 'a'.repeat(64), ME = 'jordan@mail.test';
const env = more => Object.assign({ ACCESS_TEAM: 'acme', ACCESS_AUD: AUD, OWNER_EMAIL: ME }, more);
const part = o => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
const pair = () => crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);

test('only the owner’s Access sign-in for this app gets in, and half-finished Access settings let nobody in', async () => {
  const { identify } = await import('../worker/src/auth.js'), [real, forged] = await Promise.all([pair(), pair()]), was = globalThis.fetch;
  const jwk = Object.assign(await crypto.subtle.exportKey('jwk', real.publicKey), { kid: 'k1' });
  globalThis.fetch = async url => { assert.strictEqual(String(url), `${TEAM}/cdn-cgi/access/certs`); return Response.json({ keys: [jwk] }); };
  const token = async (claims, o = {}) => {
    const text = `${part({ alg: o.alg || 'RS256', kid: 'k1' })}.${part(Object.assign({ iss: TEAM, aud: [AUD], email: ME, exp: Date.now() / 1000 + 600 }, claims))}`;
    return `${text}.${Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', (o.key || real).privateKey, Buffer.from(text))).toString('base64url')}`;
  };
  const who = async (e, t, url = 'https://pepper.acme.workers.dev/') => identify(new Request(url, { headers: t ? { 'Cf-Access-Jwt-Assertion': t } : {} }), e);
  try {
    const good = await token();
    assert.strictEqual((await who(env(), good)).email, ME);
    assert.strictEqual((await who(env({ OWNER_EMAIL: 'Jordan@Mail.test' }), good)).email, ME, 'an email’s capitals don’t matter');
    const refused = {
      'no sign-in': [env(), null], 'another app’s sign-in': [env(), await token({ aud: ['b'.repeat(64)] })], 'someone else': [env(), await token({ email: 'sam@mail.test' })],
      'an old sign-in': [env(), await token({ exp: Date.now() / 1000 - 600 })], 'another team': [env(), await token({ iss: 'https://evil.cloudflareaccess.com' })],
      'a forged signature': [env(), await token({}, { key: forged })], 'an unsigned token': [env(), await token({}, { alg: 'none' })], 'text that isn’t a token': [env(), 'a.b.c'],
      'no accessAud yet': [env({ ACCESS_AUD: undefined }), good], 'no accessTeam yet': [env({ ACCESS_TEAM: undefined }), good], 'no owner': [env({ OWNER_EMAIL: undefined }), good],
      'DEV on a public address': [env({ DEV: '1' }), null],
    };
    for (const [why, [e, t]] of Object.entries(refused)) assert.strictEqual(await who(e, t), null, why);
    assert.strictEqual((await who(env({ DEV: '1' }), null, 'http://127.0.0.1:8787/')).dev, true, 'npm start on this computer needs no sign-in');
  } finally { globalThis.fetch = was; }
});
