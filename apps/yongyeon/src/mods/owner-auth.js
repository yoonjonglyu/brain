// apps/yongyeon/src/mods/owner-auth.js
// [Zone B] Platform-neutral Owner token management (<BRAIN_DATA_DIR>/yongyeon/owner.token, 0o600) & Bearer/Header verifier (RFC v0.3 §5).

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const TOKEN_HEX_RE = /^[0-9a-f]{64}$/;

function timingSafeHexEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function extractOwnerToken(headers = {}) {
  const auth = typeof headers.authorization === 'string' ? headers.authorization.trim() : '';
  if (auth.toLowerCase().startsWith('bearer ')) {
    const candidate = auth.slice(7).trim();
    if (candidate) return candidate;
  }
  const direct = typeof headers['x-yongyeon-owner-token'] === 'string'
    ? headers['x-yongyeon-owner-token'].trim()
    : '';
  return direct || null;
}

// Domain-separated persistent key for the local mock catalog, shared by CLI and HTTP.
export function deriveModCatalogSigningSecret(ownerAuth) {
  return crypto.createHmac('sha256', ownerAuth.getToken())
    .update('yongyeon:mock-catalog-signing:v1')
    .digest('hex');
}

export function createOwnerAuth({ dbPath } = {}) {
  const isMemory = !dbPath || dbPath === ':memory:';
  const tokenPath = isMemory ? null : path.join(path.dirname(path.resolve(dbPath)), 'owner.token');

  let token = null;
  if (tokenPath) {
    try {
      if (fs.existsSync(tokenPath)) {
        const existing = fs.readFileSync(tokenPath, 'utf8').trim();
        if (TOKEN_HEX_RE.test(existing)) {
          token = existing;
        }
      }
    } catch {}
  }

  if (!token) {
    token = crypto.randomBytes(32).toString('hex');
    if (tokenPath) {
      fs.mkdirSync(path.dirname(tokenPath), { recursive: true, mode: 0o700 });
      const tmp = `${tokenPath}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmp, `${token}\n`, { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmp, tokenPath);
      try { fs.chmodSync(tokenPath, 0o600); } catch {}
    }
  } else if (tokenPath) {
    try { fs.chmodSync(tokenPath, 0o600); } catch {}
  }

  return {
    tokenPath,
    getToken() {
      return token;
    },
    verifyHeaders(headers) {
      const provided = extractOwnerToken(headers);
      if (!provided) {
        return {
          ok: false,
          status: 401,
          error: 'Owner authentication required (Authorization: Bearer <token> or X-Yongyeon-Owner-Token)',
        };
      }
      if (!timingSafeHexEqual(provided, token)) {
        return {
          ok: false,
          status: 403,
          error: 'Invalid Yongyeon owner token',
        };
      }
      return { ok: true };
    },
  };
}
