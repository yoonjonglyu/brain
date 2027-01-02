// apps/yongyeon/src/peers/passport.js
// Ed25519 signed Courtyard Visitor Passports powered by Node 22 node:crypto (zero extra deps).

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sanitizePublicText } from '../kernel/rules.js';

function canonicalPayloadBytes(payload) {
  const ordered = {
    passportId: String(payload?.passportId || ''),
    guestName: String(payload?.guestName || ''),
    note: String(payload?.note || ''),
    zone: 'courtyard',
    issuedAt: String(payload?.issuedAt || ''),
    expiresAt: String(payload?.expiresAt || ''),
  };
  return Buffer.from(JSON.stringify(ordered), 'utf8');
}

function resolvePassportKeyPath(store) {
  if (!store?.dbPath || store.dbPath === ':memory:') return null;
  return path.join(path.dirname(path.resolve(store.dbPath)), 'passport.key');
}

function getEnvMasterSecret() {
  return String(process.env.YONGYEON_KEY_SECRET || process.env.BRAIN_MASTER_KEY || '').trim();
}

function derivePassportSecret(keyPath, mode) {
  if (mode === 'env-master') {
    const envSecret = getEnvMasterSecret();
    if (!envSecret) throw new Error('Missing YONGYEON_KEY_SECRET/BRAIN_MASTER_KEY to decrypt passport.key');
    return envSecret;
  }
  return `${os.hostname()}\0${os.userInfo().username}\0${path.resolve(keyPath)}\0yongyeon-passport-v1`;
}

export function encryptPassportPem(pem, keyPath) {
  const mode = getEnvMasterSecret() ? 'env-master' : 'host-machine';
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(derivePassportSecret(keyPath, mode), salt, 32);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(pem, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${JSON.stringify({
    v: 1,
    alg: 'aes-256-gcm',
    kdf: 'scrypt',
    mode,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: ct.toString('base64'),
  })}\n`;
}

export function decryptPassportFile(raw, keyPath) {
  const trimmed = String(raw || '').trim();
  if (trimmed.startsWith('{')) {
    const env = JSON.parse(trimmed);
    if (!env || env.v !== 1 || env.alg !== 'aes-256-gcm' || !env.salt || !env.iv || !env.tag || !env.ciphertext) {
      throw new Error('Malformed encrypted passport.key envelope');
    }
    const mode = env.mode === 'env-master' ? 'env-master' : 'host-machine';
    const key = crypto.scryptSync(derivePassportSecret(keyPath, mode), Buffer.from(env.salt, 'base64'), 32);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(env.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(env.tag, 'base64'));
    const pem = Buffer.concat([
      decipher.update(Buffer.from(env.ciphertext, 'base64')),
      decipher.final(),
    ]).toString('utf8');
    return { pem, encrypted: true };
  }
  if (raw.includes('BEGIN PRIVATE KEY')) {
    return { pem: raw, encrypted: false };
  }
  throw new Error('Unsupported passport.key format');
}

function writePrivateKeyFile(keyPath, pem) {
  const dir = path.dirname(keyPath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const sealed = encryptPassportPem(pem, keyPath);
  const tmpPath = `${keyPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, sealed, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, keyPath);
  try { fs.chmodSync(keyPath, 0o600); } catch {}
}

function scrubLegacyDbPrivateKey(store) {
  try {
    store?.db?.prepare("DELETE FROM world_meta WHERE key = 'passport_privkey_pem'").run();
  } catch {}
}

function loadOrCreateKeyPair(store) {
  const keyPath = resolvePassportKeyPath(store);

  if (keyPath) {
    // 1. Existing mode-0600 sidecar private key file (auto-upgrades plaintext PEM -> AES-256-GCM)
    if (fs.existsSync(keyPath)) {
      try {
        const raw = fs.readFileSync(keyPath, 'utf8');
        const { pem: privPem, encrypted } = decryptPassportFile(raw, keyPath);
        const privateKey = crypto.createPrivateKey(privPem);
        const publicKey = crypto.createPublicKey(privateKey);
        const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
        if (!encrypted) {
          writePrivateKeyFile(keyPath, privPem);
        }
        if (store?.setMeta) {
          try { store.setMeta('passport_pubkey_pem', publicKeyPem); } catch {}
        }
        scrubLegacyDbPrivateKey(store);
        return { publicKeyPem, privateKey, publicKey };
      } catch {}
    }

    // 2. Migrate legacy plaintext passport_privkey_pem out of SQLite world_meta -> passport.key
    const legacyPrivPem = store?.getMeta ? store.getMeta('passport_privkey_pem') : null;
    if (legacyPrivPem) {
      try {
        const privateKey = crypto.createPrivateKey(legacyPrivPem);
        const publicKey = crypto.createPublicKey(privateKey);
        const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
        writePrivateKeyFile(keyPath, legacyPrivPem);
        if (store?.setMeta) {
          try { store.setMeta('passport_pubkey_pem', publicKeyPem); } catch {}
        }
        scrubLegacyDbPrivateKey(store);
        return { publicKeyPem, privateKey, publicKey };
      } catch {}
    }

    // 3. Fresh file-backed store: keep private key ONLY in passport.key (mode 0600)
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    writePrivateKeyFile(keyPath, privateKeyPem);
    if (store?.setMeta) {
      try { store.setMeta('passport_pubkey_pem', publicKeyPem); } catch {}
    }
    scrubLegacyDbPrivateKey(store);
    return { publicKeyPem, privateKey, publicKey };
  }

  // In-memory / mock store without dbPath
  if (store?.getMeta && store?.setMeta) {
    const pubPem = store.getMeta('passport_pubkey_pem');
    const privPem = store.getMeta('passport_privkey_pem');
    if (pubPem && privPem) {
      try {
        return {
          publicKeyPem: pubPem,
          privateKey: crypto.createPrivateKey(privPem),
          publicKey: crypto.createPublicKey(pubPem),
        };
      } catch {}
    }
  }
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  if (store?.setMeta) {
    try {
      store.setMeta('passport_pubkey_pem', publicKeyPem);
      store.setMeta('passport_privkey_pem', privateKeyPem);
    } catch {}
  }
  return { publicKeyPem, privateKey, publicKey };
}

export function createPassportAuthority({ store = null } = {}) {
  const keys = loadOrCreateKeyPair(store);
  const memPassports = new Map();

  function issuePassport({ guestName, note = '', ttlMinutes = 60, nowMs = Date.now() } = {}) {
    const cleanGuest = sanitizePublicText(guestName || '방문객', 40);
    const cleanNote = sanitizePublicText(note || '', 140);
    const safeTtl = Math.max(1, Math.min(24 * 60, Number(ttlMinutes) || 60));
    const passportId = `vp_${crypto.randomBytes(8).toString('hex')}`;
    const issuedAt = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + safeTtl * 60_000).toISOString();
    const payload = {
      passportId,
      guestName: cleanGuest,
      note: cleanNote,
      zone: 'courtyard',
      issuedAt,
      expiresAt,
    };
    const sigBuf = crypto.sign(null, canonicalPayloadBytes(payload), keys.privateKey);
    const capsule = {
      version: 1,
      alg: 'Ed25519',
      payload,
      issuerPubKey: keys.publicKeyPem,
      signature: sigBuf.toString('base64'),
    };
    const record = {
      passportId,
      issuerPubKey: keys.publicKeyPem,
      capsule,
      expiresAt,
      revoked: false,
    };
    if (store?.savePassport) {
      store.savePassport(record);
    } else {
      memPassports.set(passportId, record);
    }
    return record;
  }

  function getRecord(passportId) {
    if (store?.getPassport) return store.getPassport(passportId);
    return memPassports.get(passportId) || null;
  }

  function verifyPassport(capsule, { nowMs = Date.now() } = {}) {
    if (!capsule || typeof capsule !== 'object' || !capsule.payload || !capsule.signature || !capsule.issuerPubKey) {
      return { ok: false, status: 400, error: 'Malformed passport capsule' };
    }
    const { payload, signature, issuerPubKey } = capsule;
    const passportId = String(payload.passportId || '');
    const record = getRecord(passportId);
    if (!record) {
      return { ok: false, status: 403, error: 'Unknown passport ID' };
    }
    if (record.revoked) {
      return { ok: false, status: 403, error: 'Passport has been revoked' };
    }
    if (record.usedAt) {
      return { ok: false, status: 403, error: 'Passport has already been used' };
    }
    if (payload.zone && payload.zone !== 'courtyard') {
      return { ok: false, status: 403, error: 'Passport zone must be courtyard' };
    }
    if (record.issuerPubKey !== issuerPubKey) {
      return { ok: false, status: 403, error: 'Issuer public key mismatch' };
    }
    const expMs = Date.parse(String(payload.expiresAt || ''));
    if (!Number.isFinite(expMs) || nowMs > expMs) {
      return { ok: false, status: 403, error: 'Passport has expired' };
    }
    try {
      const pubKey = crypto.createPublicKey(issuerPubKey);
      const valid = crypto.verify(
        null,
        canonicalPayloadBytes(payload),
        pubKey,
        Buffer.from(String(signature), 'base64')
      );
      if (!valid) {
        return { ok: false, status: 403, error: 'Invalid Ed25519 signature' };
      }
    } catch {
      return { ok: false, status: 403, error: 'Signature verification failed' };
    }
    if (store?.markPassportUsed) {
      const marked = store.markPassportUsed(passportId, new Date(nowMs).toISOString());
      if (!marked) {
        return { ok: false, status: 403, error: 'Passport has already been used' };
      }
    } else {
      record.usedAt = new Date(nowMs).toISOString();
    }
    return {
      ok: true,
      passportId,
      guestName: sanitizePublicText(payload.guestName || '방문객', 40),
      note: sanitizePublicText(payload.note || '', 140),
      zone: 'courtyard',
      expiresAt: payload.expiresAt,
    };
  }

  function listPassports() {
    const raw = store?.listPassports ? store.listPassports() : Array.from(memPassports.values());
    return raw.map((r) => ({
      passportId: r.passportId,
      guestName: r.capsule?.payload?.guestName || '방문객',
      note: r.capsule?.payload?.note || '',
      zone: 'courtyard',
      expiresAt: r.expiresAt,
      revoked: Boolean(r.revoked),
    }));
  }

  function revokePassport(passportId) {
    const clean = String(passportId || '').trim();
    if (store?.revokePassport) return store.revokePassport(clean);
    const rec = memPassports.get(clean);
    if (!rec) return false;
    rec.revoked = true;
    return true;
  }

  return {
    issuePassport,
    verifyPassport,
    listPassports,
    revokePassport,
    publicKeyPem: keys.publicKeyPem,
  };
}
