
let certs = null, certsAt = 0;
const b64url = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
const json = part => JSON.parse(new TextDecoder().decode(b64url(part)));

async function keys(env) {
  if (certs && Date.now() - certsAt < 3600 * 1000) return certs;
  const r = await fetch(`https://${env.ACCESS_TEAM}.cloudflareaccess.com/cdn-cgi/access/certs`);
  if (!r.ok) throw new Error('Could not load the Access signing keys');
  certs = (await r.json()).keys || [];
  certsAt = Date.now();
  return certs;
}

async function verify(token, env) {
  const [h, p, s] = token.split('.');
  if (!h || !p || !s) return null;
  const head = json(h), claims = json(p);
  if (head.alg !== 'RS256') return null;
  let jwk = (await keys(env)).find(k => k.kid === head.kid);
  if (!jwk) { certs = null; jwk = (await keys(env)).find(k => k.kid === head.kid); }
  if (!jwk) return null;
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64url(s), new TextEncoder().encode(`${h}.${p}`));
  if (!ok) return null;
  const now = Date.now() / 1000, aud = [].concat(claims.aud || []);
  if (claims.exp && claims.exp < now - 30) return null;
  if (claims.iss !== `https://${env.ACCESS_TEAM}.cloudflareaccess.com`) return null;
  if (!aud.includes(env.ACCESS_AUD)) return null;
  return claims;
}

export async function identify(request, env) {
  const url = new URL(request.url);
  if (env.DEV === '1' && /^(localhost|127\.0\.0\.1)$/.test(url.hostname)) {
    return { email: env.OWNER_EMAIL, dev: true };
  }
  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!token || !env.ACCESS_TEAM || !env.ACCESS_AUD) return null;
  let claims = null;
  try { claims = await verify(token, env); } catch (e) { return null; }
  if (!claims || !claims.email || !env.OWNER_EMAIL) return null;
  return claims.email.toLowerCase() === String(env.OWNER_EMAIL).toLowerCase() ? { email: claims.email, aud: claims.aud } : null;
}
