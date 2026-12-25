'use strict';

const ACCESS_TTL = 3600, REFRESH_TTL = 30 * 86400, CODE_TTL = 300, PERSONAL_TTL = 365 * 86400;
const MAX_CLIENTS = 100;
const SCOPE = 'pepper.read', WRITE = 'pepper.write';
const scopeOf = write => (write ? `${SCOPE} ${WRITE}` : SCOPE);

const enc = new TextEncoder();
const b64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)));
const sha256 = async s => new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)));
const hashOf = async s => [...(await sha256(s))].map(b => b.toString(16).padStart(2, '0')).join('');
const now = () => Math.floor(Date.now() / 1000);
const fail = (error, description, status) => Object.assign(new Error(description), { oauth: { error, error_description: description }, status: status || 400 });

function okRedirect(u) {
  let x;
  try { x = new URL(u); } catch (e) { return false; }
  if (x.hash || u.length > 500) return false;
  if (x.protocol === 'https:') return true;
  return x.protocol === 'http:' && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(x.hostname);
}

class OAuth {
  constructor(db, issuer) { this.db = db; this.issuer = issuer; this.resource = `${issuer}/mcp`; }

  resourceMetadata() {
    return { resource: this.resource, authorization_servers: [this.issuer], scopes_supported: [SCOPE, WRITE], bearer_methods_supported: ['header'], resource_name: 'Pepper' };
  }
  serverMetadata() {
    return {
      issuer: this.issuer, authorization_endpoint: `${this.issuer}/oauth/authorize`, token_endpoint: `${this.issuer}/mcp/token`, registration_endpoint: `${this.issuer}/mcp/register`,
      response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'], scopes_supported: [SCOPE, WRITE], service_documentation: `${this.issuer}/`,
    };
  }

  async register(body) {
    const uris = body && Array.isArray(body.redirect_uris) ? body.redirect_uris : null;
    if (!uris || !uris.length || uris.length > 5) throw fail('invalid_redirect_uri', 'Give one to five redirect_uris.');
    if (!uris.every(u => typeof u === 'string' && okRedirect(u))) throw fail('invalid_redirect_uri', 'A redirect_uri must be https, or http to localhost.');
    const name = String((body && body.client_name) || 'An MCP client').replace(/[\u0000-\u001f]/g, '').slice(0, 100);
    await this.db.prepare('DELETE FROM oauth_clients WHERE created_at < ?1 AND id NOT IN (SELECT client_id FROM oauth_tokens WHERE client_id IS NOT NULL)').bind(now() - 86400).run();
    const n = await this.db.prepare('SELECT COUNT(*) AS n FROM oauth_clients').first();
    if (n && n.n >= MAX_CLIENTS) throw fail('invalid_client_metadata', 'Too many connected apps; remove some in Settings, AI apps.');
    const id = `pc_${random(18)}`, at = now();
    await this.db.prepare('INSERT INTO oauth_clients (id, name, redirect_uris, created_at) VALUES (?1, ?2, ?3, ?4)').bind(id, name, JSON.stringify(uris), at).run();
    return { client_id: id, client_id_issued_at: at, client_name: name, redirect_uris: uris, token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], scope: scopeOf(true) };
  }
  async client(id) {
    if (!id || typeof id !== 'string') return null;
    const r = await this.db.prepare('SELECT id, name, redirect_uris FROM oauth_clients WHERE id = ?1').bind(id).first();
    return r ? { id: r.id, name: r.name, redirectUris: JSON.parse(r.redirect_uris) } : null;
  }

  async checkAuthorize(p) {
    const C = await this.client(p.client_id);
    if (!C) return { page: 'This app isn’t registered with Pepper. Remove it from your MCP client and add Pepper again.' };
    const redirect = p.redirect_uri || (C.redirectUris.length === 1 ? C.redirectUris[0] : null);
    if (!redirect || !C.redirectUris.includes(redirect)) return { page: 'This app asked to send the answer somewhere it didn’t register.' };
    const back = (error, description) => ({ bounce: this.redirectWith(redirect, { error, error_description: description, state: p.state }) });
    if (p.response_type !== 'code') return back('unsupported_response_type', 'Only response_type=code.');
    if (!p.code_challenge || p.code_challenge_method !== 'S256' || !/^[A-Za-z0-9_-]{43,128}$/.test(p.code_challenge)) return back('invalid_request', 'PKCE with S256 is required.');
    if (p.resource && p.resource !== this.resource && p.resource !== this.issuer) return back('invalid_target', `The resource is ${this.resource}.`);
    return { client: C, redirect, state: p.state || null, challenge: p.code_challenge, scope: SCOPE, asksWrite: String(p.scope || '').split(/\s+/).includes(WRITE) };
  }
  redirectWith(uri, params) {
    const u = new URL(uri);
    for (const [k, v] of Object.entries(params)) if (v != null) u.searchParams.set(k, v);
    u.searchParams.set('iss', this.issuer);
    return u.toString();
  }
  async approve(ok, email, write) {
    const code = random(32);
    await this.db.prepare('DELETE FROM oauth_codes WHERE expires_at < ?1').bind(now()).run();
    await this.db.prepare('INSERT INTO oauth_codes (hash, client_id, redirect_uri, challenge, scope, email, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)')
      .bind(await hashOf(code), ok.client.id, ok.redirect, ok.challenge, scopeOf(write), email, now() + CODE_TTL).run();
    return this.redirectWith(ok.redirect, { code, state: ok.state });
  }
  deny(ok) { return this.redirectWith(ok.redirect, { error: 'access_denied', error_description: 'You said no in Pepper.', state: ok.state }); }

  async token(p) {
    if (p.grant_type === 'authorization_code') {
      if (!p.code || !p.code_verifier || !p.client_id) throw fail('invalid_request', 'code, code_verifier and client_id are required.');
      const h = await hashOf(p.code);
      const row = await this.db.prepare('SELECT client_id, redirect_uri, challenge, scope, email, expires_at FROM oauth_codes WHERE hash = ?1').bind(h).first();
      await this.db.prepare('DELETE FROM oauth_codes WHERE hash = ?1').bind(h).run();
      if (!row || row.expires_at < now()) throw fail('invalid_grant', 'The code is unknown, used or expired.');
      if (row.client_id !== p.client_id) throw fail('invalid_grant', 'The code was issued to another client.');
      if (p.redirect_uri && p.redirect_uri !== row.redirect_uri) throw fail('invalid_grant', 'redirect_uri doesn’t match the authorize request.');
      if (!/^[A-Za-z0-9._~-]{43,128}$/.test(p.code_verifier) || b64url(await sha256(p.code_verifier)) !== row.challenge) throw fail('invalid_grant', 'The code_verifier doesn’t match.');
      return this.issue({ client: row.client_id, email: row.email, scope: row.scope, family: `g_${random(12)}` });
    }
    if (p.grant_type === 'refresh_token') {
      if (!p.refresh_token) throw fail('invalid_request', 'refresh_token is required.');
      const row = await this.db.prepare("SELECT client_id, email, scope, family, expires_at FROM oauth_tokens WHERE hash = ?1 AND kind = 'refresh'").bind(await hashOf(p.refresh_token)).first();
      if (!row || row.expires_at < now()) throw fail('invalid_grant', 'The refresh token is unknown or expired.');
      if (p.client_id && p.client_id !== row.client_id) throw fail('invalid_grant', 'The refresh token was issued to another client.');
      await this.db.prepare('DELETE FROM oauth_tokens WHERE family = ?1').bind(row.family).run();
      return this.issue({ client: row.client_id, email: row.email, scope: row.scope, family: row.family });
    }
    throw fail('unsupported_grant_type', 'authorization_code or refresh_token.');
  }
  async issue(o) {
    const access = `pa_${random(32)}`, refresh = `pr_${random(32)}`, at = now();
    const put = (h, kind, exp) => this.db.prepare('INSERT INTO oauth_tokens (hash, id, kind, client_id, name, email, scope, family, expires_at, created_at) VALUES (?1, ?2, ?3, ?4, NULL, ?5, ?6, ?7, ?8, ?9)')
      .bind(h, o.family, kind, o.client, o.email, o.scope, o.family, exp, at);
    await this.db.batch([put(await hashOf(access), 'access', at + ACCESS_TTL), put(await hashOf(refresh), 'refresh', at + REFRESH_TTL)]);
    await this.db.prepare('DELETE FROM oauth_tokens WHERE expires_at < ?1').bind(at).run();
    return { access_token: access, token_type: 'Bearer', expires_in: ACCESS_TTL, refresh_token: refresh, scope: o.scope };
  }
  async verify(token) {
    if (!token || !/^p[ap]_[A-Za-z0-9_-]{20,}$/.test(token)) return null;
    const row = await this.db.prepare("SELECT t.id, t.kind, t.client_id, t.name, t.email, t.scope, t.expires_at, c.name AS client_name FROM oauth_tokens t LEFT JOIN oauth_clients c ON c.id = t.client_id WHERE t.hash = ?1 AND t.kind IN ('access', 'personal')").bind(await hashOf(token)).first();
    if (!row || (row.expires_at && row.expires_at < now())) return null;
    return { email: row.email, grant: row.id, client: row.client_id, name: row.name, kind: row.kind, scope: row.scope || SCOPE, app: row.name || row.client_name || 'An MCP client' };
  }

  async personal(name, email, write) {
    const token = `pp_${random(32)}`, id = `t_${random(9)}`, at = now();
    await this.db.prepare("INSERT INTO oauth_tokens (hash, id, kind, client_id, name, email, scope, family, expires_at, created_at) VALUES (?1, ?2, 'personal', NULL, ?3, ?4, ?5, ?2, ?6, ?7)")
      .bind(await hashOf(token), id, String(name || 'Personal token').slice(0, 80), email, scopeOf(write), at + PERSONAL_TTL, at).run();
    return { id, token, expiresAt: new Date((at + PERSONAL_TTL) * 1000).toISOString(), write: !!write };
  }
  async grants() {
    const r = await this.db.prepare(`SELECT t.id, t.kind, t.name, t.created_at, MAX(t.expires_at) AS expires_at, MAX(t.scope) AS scope, c.name AS client FROM oauth_tokens t
      LEFT JOIN oauth_clients c ON c.id = t.client_id WHERE t.expires_at >= ?1 AND t.kind IN ('refresh', 'personal') GROUP BY t.id ORDER BY t.created_at DESC`).bind(now()).all();
    return (r.results || []).map(x => ({ id: x.id, kind: x.kind === 'personal' ? 'personal token' : 'app', name: x.name || x.client || 'An MCP client',
      created: new Date(x.created_at * 1000).toISOString(), expires: x.expires_at ? new Date(x.expires_at * 1000).toISOString() : null, changes: String(x.scope || '').includes(WRITE) }));
  }
  async revoke(id) {
    const r = await this.db.prepare('DELETE FROM oauth_tokens WHERE id = ?1 OR family = ?1').bind(id).run();
    return (r.meta && r.meta.changes) || 0;
  }
}

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function consentPage(ok, params, email) {
  const host = (() => { try { return new URL(ok.redirect).host; } catch (e) { return ok.redirect; } })();
  const hidden = Object.entries(params).filter(([k, v]) => v != null && /^[a-z_]+$/.test(k) && k !== 'allow_write' && k !== 'decision').map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join('');
  return page('Connect to Pepper', `
    <h1>Let ${esc(ok.client.name)} read your Pepper data?</h1>
    <p>It can read your balances, spending, transactions, budget, plans, investments and taxes.</p>
    <dl><dt>Answer goes to</dt><dd>${esc(host)}</dd><dt>Signed in as</dt><dd>${esc(email)}</dd></dl>
    <form method="post" action="/oauth/authorize">${hidden}
      <label class="chk"><input type="checkbox" name="allow_write" value="1"${ok.asksWrite ? ' checked' : ''}> <span><b>Also let it make changes.</b> It can add events, plan purchases and draft simulations right away (each can be undone). Changes to what your plan already counts on wait for you to apply them on Activity. It can never move money.</span></label>
      <p class="quiet">Only allow apps you just added yourself. You can disconnect it later in Settings, under AI apps.</p>
      <button name="decision" value="allow" class="go">Allow</button><button name="decision" value="deny">Don’t allow</button>
    </form>`);
}
function page(title, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title>
<style>:root{color-scheme:light dark;--bg:#f4f5f7;--fg:#16181d;--mute:#5b6270;--card:#fff;--line:#d9dce3;--acc:#2f5bd3}
@media (prefers-color-scheme:dark){:root{--bg:#0f1115;--fg:#e8eaee;--mute:#9aa1ad;--card:#171a20;--line:#2a2f38;--acc:#8fb0ff}}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;display:grid;place-items:center;min-height:100vh;padding:16px;box-sizing:border-box}
main{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:24px;max-width:440px;width:100%}h1{font-size:20px;line-height:1.3;margin:0 0 8px}
p{margin:0 0 12px}.quiet{color:var(--mute);font-size:14px}dl{display:grid;grid-template-columns:auto 1fr;gap:4px 12px;margin:0 0 12px;font-size:14px}dt{color:var(--mute)}dd{margin:0;overflow-wrap:anywhere}
form{display:flex;gap:8px;margin-top:16px}button{font:inherit;padding:8px 16px;border-radius:8px;border:1px solid var(--line);background:transparent;color:var(--fg);cursor:pointer}
button.go{background:var(--acc);border-color:var(--acc);color:var(--card)}code{font-size:13px}form{flex-wrap:wrap}form>.chk,form>p{flex-basis:100%}
.chk{display:flex;gap:8px;align-items:flex-start;font-size:14px;margin:4px 0 8px}.chk input{margin-top:3px}</style></head><body><main>${body}</main></body></html>`;
}

module.exports = { OAuth, consentPage, page, esc, okRedirect, SCOPE, WRITE, ACCESS_TTL, hashOf, random };
