// apps/yongyeon/src/peers/peer-gateway.js
// Scoped External Peer Gateway & PeerGuard for Yongyeon Hideout.
// Zero extra dependencies — stores only SHA-256 token hashes with timing-safe verification,
// enforces self-only scope, courtyard/hideout trust boundaries, hop limits, and rate limits.

import crypto from 'node:crypto';
import { sanitizePublicText } from '../kernel/rules.js';

const RESERVED_BOT_IDS = new Set([
  'aria',
  'user',
  'system',
  'all',
  'admin',
  'host',
  'bot_architect',
  'bot_builder',
  'bot_researcher',
]);
const VALID_BOT_ID_RE = /^[a-zA-Z0-9_-]{2,48}$/;
const VALID_SCOPES = new Set(['courtyard', 'hideout']);
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

function hashToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken || ''), 'utf8').digest();
}

function sanitizeLoopbackWebhookUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return null;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('webhookUrl must be a valid URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('webhookUrl must use http:// or https://');
  }
  if (parsed.username || parsed.password) {
    throw new Error('webhookUrl must not embed credentials');
  }
  if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error(`webhookUrl allows loopback hosts only (127.0.0.1, localhost, ::1; got ${parsed.hostname})`);
  }
  return parsed.toString();
}

export function createPeerGateway({
  store = null,
  maxMutationsPerMin = 20,
  maxHops = 3,
  onlineTtlMs = 60_000,
  maxInboxSize = 40,
  fetchImpl = globalThis.fetch,
  webhookTimeoutMs = 4_000,
} = {}) {
  const peers = new Map();

  // Hydrate persisted peer registrations (hashed tokens only — plaintext tokens are never stored)
  if (store?.listPeerRecords) {
    try {
      for (const r of store.listPeerRecords()) {
        if (!r?.botId || !r?.tokenHashHex) continue;
        peers.set(r.botId, {
          botId: r.botId,
          name: r.name,
          role: r.role,
          adapter: r.adapter,
          trustScope: VALID_SCOPES.has(r.trustScope) ? r.trustScope : 'courtyard',
          accentColor: r.accentColor || '#38bdf8',
          bio: r.bio || '',
          capabilities: Array.isArray(r.capabilities) ? r.capabilities : [],
          webhookUrl: r.webhookUrl || null,
          lastWebhookStatus: null,
          lastWebhookAt: null,
          tokenHash: Buffer.from(r.tokenHashHex, 'hex'),
          inbox: [],
          rateTimestamps: [],
          lastSeenAt: Date.parse(r.lastSeenAt) || 0,
          registeredAt: r.registeredAt || new Date().toISOString(),
        });
      }
    } catch {}
  }

  function toPublicMeta(p, nowMs = Date.now()) {
    return {
      botId: p.botId,
      name: p.name,
      role: p.role,
      adapter: p.adapter,
      trustScope: p.trustScope,
      accentColor: p.accentColor,
      bio: p.bio,
      capabilities: [...p.capabilities],
      webhookUrl: p.webhookUrl || null,
      webhookConfigured: Boolean(p.webhookUrl),
      lastWebhookStatus: p.lastWebhookStatus || null,
      lastWebhookAt: p.lastWebhookAt || null,
      online: nowMs - p.lastSeenAt <= onlineTtlMs,
      unreadCount: p.inbox.length,
      lastSeenAt: new Date(p.lastSeenAt).toISOString(),
      registeredAt: p.registeredAt,
    };
  }

  function registerPeer({
    botId,
    name,
    role = 'peer',
    adapter = 'http',
    trustScope = 'courtyard',
    accentColor = '#38bdf8',
    bio = '',
    capabilities = [],
    webhookUrl = null,
  } = {}) {
    const cleanId = String(botId || '').trim();
    if (!VALID_BOT_ID_RE.test(cleanId)) {
      throw new Error('botId must be 2-48 characters matching [a-zA-Z0-9_-]');
    }
    if (RESERVED_BOT_IDS.has(cleanId.toLowerCase())) {
      const err = new Error(`botId '${cleanId}' is reserved`);
      err.statusCode = 403;
      throw err;
    }
    if (peers.has(cleanId)) {
      const err = new Error(`botId '${cleanId}' is already registered`);
      err.statusCode = 409;
      throw err;
    }

    const cleanWebhook = sanitizeLoopbackWebhookUrl(webhookUrl);
    const cleanScope = VALID_SCOPES.has(trustScope) ? trustScope : 'courtyard';
    const rawToken = crypto.randomBytes(32).toString('hex');
    const nowMs = Date.now();
    const record = {
      botId: cleanId,
      name: sanitizePublicText(name || cleanId, 40),
      role: sanitizePublicText(role || 'peer', 24),
      adapter: sanitizePublicText(adapter || 'http', 24),
      trustScope: cleanScope,
      accentColor: /^#[0-9a-fA-F]{6}$/.test(String(accentColor || '')) ? String(accentColor) : '#38bdf8',
      bio: sanitizePublicText(bio || '', 120),
      capabilities: Array.isArray(capabilities)
        ? capabilities.slice(0, 12).map((c) => sanitizePublicText(c, 32)).filter(Boolean)
        : [],
      webhookUrl: cleanWebhook,
      lastWebhookStatus: null,
      lastWebhookAt: null,
      tokenHash: hashToken(rawToken),
      inbox: [],
      rateTimestamps: [],
      lastSeenAt: nowMs,
      registeredAt: new Date(nowMs).toISOString(),
    };
    peers.set(cleanId, record);
    if (store?.savePeerRecord) {
      try {
        store.savePeerRecord({
          botId: record.botId,
          name: record.name,
          role: record.role,
          adapter: record.adapter,
          trustScope: record.trustScope,
          accentColor: record.accentColor,
          bio: record.bio,
          capabilities: record.capabilities,
          webhookUrl: record.webhookUrl,
          tokenHashHex: record.tokenHash.toString('hex'),
          registeredAt: record.registeredAt,
          lastSeenAt: new Date(nowMs).toISOString(),
        });
      } catch {}
    }
    return {
      peer: toPublicMeta(record, nowMs),
      token: rawToken, // returned ONLY once at registration
    };
  }

  function removePeer(botId) {
    const clean = String(botId || '').trim();
    const deleted = peers.delete(clean);
    if (deleted && store?.deletePeerRecord) {
      try { store.deletePeerRecord(clean); } catch {}
    }
    return deleted;
  }

  function hasPeer(botId) {
    return peers.has(String(botId || '').trim());
  }

  function getPeer(botId) {
    const p = peers.get(String(botId || '').trim());
    return p ? toPublicMeta(p) : null;
  }

  function listPeers() {
    const nowMs = Date.now();
    return Array.from(peers.values()).map((p) => toPublicMeta(p, nowMs));
  }

  function authenticate(botId, authHeader) {
    const cleanId = String(botId || '').trim();
    const match = String(authHeader || '').match(/^Bearer\s+(\S+)$/i);
    if (!match) {
      return { ok: false, status: 401, error: 'Missing Bearer peer token' };
    }
    const providedHash = hashToken(match[1]);

    const peer = peers.get(cleanId);
    if (!peer) {
      // Check if token belongs to another peer -> explicit cross-bot impersonation attempt (403)
      for (const other of peers.values()) {
        if (other.tokenHash.length === providedHash.length && crypto.timingSafeEqual(other.tokenHash, providedHash)) {
          return { ok: false, status: 403, error: 'Peer token cannot impersonate another botId' };
        }
      }
      return { ok: false, status: 401, error: 'Unknown peer botId' };
    }

    if (peer.tokenHash.length !== providedHash.length || !crypto.timingSafeEqual(peer.tokenHash, providedHash)) {
      // Distinguish cross-bot token use (403) vs invalid token (401)
      for (const other of peers.values()) {
        if (other.botId !== cleanId && other.tokenHash.length === providedHash.length && crypto.timingSafeEqual(other.tokenHash, providedHash)) {
          return { ok: false, status: 403, error: 'Peer token cannot impersonate another botId' };
        }
      }
      return { ok: false, status: 401, error: 'Invalid peer token' };
    }

    peer.lastSeenAt = Date.now();
    if (store?.touchPeerLastSeen) {
      try { store.touchPeerLastSeen(peer.botId, new Date(peer.lastSeenAt).toISOString()); } catch {}
    }
    return { ok: true, peer: toPublicMeta(peer, peer.lastSeenAt) };
  }

  function checkRateLimit(botId, nowMs = Date.now()) {
    const peer = peers.get(String(botId || '').trim());
    if (!peer) return { ok: false, error: 'unknown_peer' };
    const cutoff = nowMs - 60_000;
    peer.rateTimestamps = peer.rateTimestamps.filter((ts) => ts > cutoff);
    if (peer.rateTimestamps.length >= maxMutationsPerMin) {
      return { ok: false, error: 'rate_limit_exceeded' };
    }
    peer.rateTimestamps.push(nowMs);
    return { ok: true };
  }

  function checkHopLimit(hopCount) {
    const hop = Math.max(0, Math.floor(Number(hopCount) || 0));
    if (hop > maxHops) {
      return { ok: false, error: 'loop_hop_limit_exceeded' };
    }
    return { ok: true, hopCount: hop };
  }

  function isZoneAllowed(peerMeta, zoneId) {
    if (!peerMeta) return false;
    if (peerMeta.trustScope === 'courtyard') return zoneId === 'courtyard';
    return true;
  }

  function dispatchWebhookPush(peer, item) {
    if (!peer?.webhookUrl || typeof fetchImpl !== 'function') return;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), webhookTimeoutMs) : null;
    Promise.resolve(
      fetchImpl(peer.webhookUrl, {
        method: 'POST',
        redirect: 'error',
        signal: controller?.signal,
        headers: {
          'Content-Type': 'application/json',
          'X-Yongyeon-Event': 'inbox',
          'X-Yongyeon-Bot-Id': peer.botId,
        },
        body: JSON.stringify({
          event: 'yongyeon.inbox',
          botId: peer.botId,
          message: item,
        }),
      }),
    )
      .then((res) => {
        peer.lastWebhookAt = new Date().toISOString();
        peer.lastWebhookStatus = res?.ok ? 'ok' : `http_${res?.status || 'err'}`;
      })
      .catch(() => {
        peer.lastWebhookAt = new Date().toISOString();
        peer.lastWebhookStatus = 'error';
      })
      .finally(() => {
        if (timer) clearTimeout(timer);
      });
  }

  function enqueueInbox(botId, msg = {}) {
    const peer = peers.get(String(botId || '').trim());
    if (!peer) return false;
    const item = {
      id: String(msg.id || `msg_${crypto.randomUUID()}`).slice(0, 96),
      fromId: sanitizePublicText(msg.fromId || 'user', 48),
      fromName: sanitizePublicText(msg.fromName || msg.fromId || '주인님', 48),
      kind: sanitizePublicText(msg.kind || 'message', 24),
      summary: sanitizePublicText(msg.summary || '', 260),
      correlationId: msg.correlationId ? sanitizePublicText(msg.correlationId, 80) : null,
      hopCount: Math.max(0, Math.floor(Number(msg.hopCount) || 0)),
      at: msg.at || new Date().toISOString(),
    };
    peer.inbox.push(item);
    if (peer.inbox.length > maxInboxSize) {
      peer.inbox.splice(0, peer.inbox.length - maxInboxSize);
    }
    dispatchWebhookPush(peer, item);
    return true;
  }

  function pullInbox(botId, { ack = false } = {}) {
    const peer = peers.get(String(botId || '').trim());
    if (!peer) return [];
    peer.lastSeenAt = Date.now();
    const out = peer.inbox.slice();
    if (ack) peer.inbox = [];
    return out;
  }

  function isPeerOnline(botId, nowMs = Date.now()) {
    const peer = peers.get(String(botId || '').trim());
    return Boolean(peer && nowMs - peer.lastSeenAt <= onlineTtlMs);
  }

  return {
    registerPeer,
    removePeer,
    hasPeer,
    getPeer,
    listPeers,
    authenticate,
    checkRateLimit,
    checkHopLimit,
    isZoneAllowed,
    enqueueInbox,
    pullInbox,
    isPeerOnline,
  };
}
