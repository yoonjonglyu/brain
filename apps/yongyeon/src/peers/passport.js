// apps/yongyeon/src/peers/passport.js
// Ed25519 signed Courtyard Visitor Passports powered by Node 22 node:crypto (zero extra deps).

import crypto from 'node:crypto';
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

function loadOrCreateKeyPair(store) {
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
