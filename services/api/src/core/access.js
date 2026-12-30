'use strict';

/**
 * Who is at the door of the workbench. Cloudflare Access asks for the login at
 * the edge; this checks the signed pass it adds, on every single request. The
 * edge alone is not enough: this service also answers on other addresses, and a
 * proxy and a server can read the same odd URL in two different ways.
 *
 * Nothing set up means nobody gets in.
 */

const crypto = require('node:crypto');
const { HttpError } = require('./errors');

const KEYS_FOR_MS = 60 * 60000;
const RETRY_MS = 60000;
const SKEW_S = 30;

const part = (s) => JSON.parse(Buffer.from(s, 'base64url').toString('utf8'));

function createAccess({ team, aud, email, fetch, now }) {
  const issuer = `https://${team}`;
  let keys = new Map();
  let loadedAt = -Infinity;
  let triedAt = -Infinity;
  let loading = null;

  async function load() {
    triedAt = now();
    const res = await fetch(`${issuer}/cdn-cgi/access/certs`, { redirect: 'error', signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error('access keys answered ' + res.status);
    const { keys: list } = await res.json();
    const next = new Map();
    for (const k of list || []) if (k.kty === 'RSA' && k.kid) next.set(k.kid, crypto.createPublicKey({ key: k, format: 'jwk' }));
    if (!next.size) throw new Error('access keys are empty');
    keys = next;
    loadedAt = now();
  }

  /** A key by its name. An unknown name asks again, at most once a minute. */
  async function keyFor(kid) {
    const t = now();
    const stale = t - loadedAt > KEYS_FOR_MS;
    if ((stale || !keys.has(kid)) && (t - triedAt > RETRY_MS || loading)) {
      loading = loading || load().finally(() => { loading = null; });
      try { await loading; } catch { if (stale) keys = new Map(); }
    } else if (stale) {
      keys = new Map();
    }
    return keys.get(kid);
  }

  const no = () => new HttpError(403, 'forbidden', 'Not for you');

  /** The owner's email when the pass is real, current and theirs; otherwise 403. */
  return async function owner(req) {
    if (!team || !aud || !email) throw no();
    const raw = String(req.headers['cf-access-jwt-assertion'] || '');
    const bits = raw.split('.');
    if (raw.length > 8192 || bits.length !== 3) throw no();
    let head, claims;
    try { head = part(bits[0]); claims = part(bits[1]); } catch { throw no(); }
    // The algorithm is ours to choose, never the token's.
    if (!head || !claims || head.alg !== 'RS256' || typeof head.kid !== 'string') throw no();
    const key = await keyFor(head.kid);
    if (!key || !crypto.verify('RSA-SHA256', Buffer.from(bits[0] + '.' + bits[1]), key, Buffer.from(bits[2], 'base64url'))) throw no();
    const s = Math.floor(now() / 1000);
    const audiences = [].concat(claims.aud || []);
    if (claims.iss !== issuer || !audiences.includes(aud)) throw no();
    if (!Number.isFinite(claims.exp) || claims.exp <= s - SKEW_S) throw no();
    if (Number.isFinite(claims.nbf) && claims.nbf > s + SKEW_S) throw no();
    if (String(claims.email || '').toLowerCase() !== email.toLowerCase()) throw no();
    return claims.email;
  };
}

module.exports = { createAccess };
