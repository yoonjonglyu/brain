// apps/yongyeon/src/peers/peer-gateway.js
// Scoped External Peer Gateway & PeerGuard for Yongyeon Hideout.
// Stores only SHA-256 token hashes with timing-safe verification, tracks truthful
// connectionMode (persistent | on_demand | builtin) & 5-state lifecycle, persists
// inbox/thread messages with deduplication & correlationId linkage in SQLite,
// and enforces self-only scope, courtyard/hideout trust boundaries, hop limits, and rate limits.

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
const VALID_CONNECTION_MODES = new Set(['persistent', 'on_demand', 'builtin']);
const VALID_LIFECYCLE_STATES = new Set(['registered', 'connected', 'idle', 'working', 'disconnected']);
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
  onReceipt = null,
} = {}) {
  const peers = new Map();
  const subscribers = new Map(); // botId -> Set<fn(eventName, payload)>

  function emitEvent(botId, eventName, payload) {
    const subs = subscribers.get(String(botId || '').trim());
    if (!subs || subs.size === 0) return 0;
    let delivered = 0;
    for (const fn of subs) {
      try {
        fn(eventName, payload);
        delivered += 1;
      } catch {}
    }
    return delivered;
  }

  function hasActiveSubscribers(botId) {
    const subs = subscribers.get(String(botId || '').trim());
    return Boolean(subs && subs.size > 0);
  }

  function subscribe(botId, fn) {
    const cleanId = String(botId || '').trim();
    if (!cleanId || typeof fn !== 'function') return () => {};
    if (!subscribers.has(cleanId)) subscribers.set(cleanId, new Set());
    const set = subscribers.get(cleanId);
    set.add(fn);
    const p = peers.get(cleanId);
    if (p) {
      p.connectionMode = 'persistent';
      p.lifecycleState = 'connected';
      p.lastHeartbeatAt = Date.now();
      p.lastSeenAt = Date.now();
      persistLifecycle(p);
    }
    return () => {
      const curSet = subscribers.get(cleanId);
      if (!curSet) return;
      curSet.delete(fn);
      if (curSet.size === 0) {
        subscribers.delete(cleanId);
        const curPeer = peers.get(cleanId);
        if (curPeer && curPeer.connectionMode === 'persistent') {
          curPeer.lifecycleState = 'disconnected';
          curPeer.lastHeartbeatAt = 0;
          persistLifecycle(curPeer);
        }
      }
    };
  }

  // Hydrate persisted peer registrations (hashed tokens only — plaintext tokens are never stored)
  if (store?.listPeerRecords) {
    try {
      for (const r of store.listPeerRecords()) {
        if (!r?.botId || !r?.tokenHashHex) continue;
        const mode = VALID_CONNECTION_MODES.has(r.connectionMode) ? r.connectionMode : 'on_demand';
        const state = VALID_LIFECYCLE_STATES.has(r.lifecycleState) ? r.lifecycleState : 'registered';
        const hydratedInbox = store.listPeerInbox ? store.listPeerInbox(r.botId, maxInboxSize) : [];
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
          connectionMode: mode,
          lifecycleState: state,
          lastHeartbeatAt: r.lastHeartbeatAt ? (Date.parse(r.lastHeartbeatAt) || 0) : 0,
          lastWebhookStatus: null,
          lastWebhookAt: null,
          tokenHash: Buffer.from(r.tokenHashHex, 'hex'),
          inbox: hydratedInbox,
          thread: [],
          rateTimestamps: [],
          lastSeenAt: Date.parse(r.lastSeenAt) || 0,
          registeredAt: r.registeredAt || new Date().toISOString(),
        });
      }
    } catch {}
  }

  function computeLifecycleState(p, nowMs = Date.now()) {
    if (hasActiveSubscribers(p.botId)) {
      return p.lifecycleState === 'working' || p.lifecycleState === 'idle' ? p.lifecycleState : 'connected';
    }
    if (p.lifecycleState === 'disconnected') return 'disconnected';
    const recentSeen = p.lastSeenAt > 0 && nowMs - p.lastSeenAt <= onlineTtlMs;
    const recentHb = p.lastHeartbeatAt > 0 && nowMs - p.lastHeartbeatAt <= onlineTtlMs;
    if (p.connectionMode === 'on_demand') {
      if (p.lifecycleState === 'working' && recentSeen) return 'working';
      if (recentSeen) return 'idle';
      return 'registered';
    }
    if (p.connectionMode === 'persistent') {
      if (recentHb || recentSeen) {
        return p.lifecycleState === 'working' || p.lifecycleState === 'idle' ? p.lifecycleState : 'connected';
      }
      return p.lastHeartbeatAt > 0 || p.lastSeenAt > 0 ? 'disconnected' : 'registered';
    }
    return p.lifecycleState || 'idle';
  }

  function toPublicMeta(p, nowMs = Date.now()) {
    const lifecycleState = computeLifecycleState(p, nowMs);
    const activeOnline =
      p.connectionMode === 'persistent'
        ? lifecycleState === 'connected' || lifecycleState === 'idle' || lifecycleState === 'working'
        : p.connectionMode === 'builtin'
        ? true
        : lifecycleState === 'working';
    let unreadCount = p.inbox.length;
    if (store?.listPeerInbox) {
      try { unreadCount = store.countPeerInbox?.(p.botId) ?? store.listPeerInbox(p.botId, maxInboxSize).length; } catch {}
    }
    const canReceiveRealtime = Boolean(
      hasActiveSubscribers(p.botId) || p.webhookUrl || (p.connectionMode === 'persistent' && activeOnline) || p.connectionMode === 'builtin'
    );
    return {
      botId: p.botId,
      name: p.name,
      role: p.role,
      adapter: p.adapter,
      connectionMode: p.connectionMode,
      lifecycleState,
      trustScope: p.trustScope,
      accentColor: p.accentColor,
      bio: p.bio,
      capabilities: [...p.capabilities],
      webhookConfigured: Boolean(p.webhookUrl),
      lastWebhookStatus: p.lastWebhookStatus || null,
      lastWebhookAt: p.lastWebhookAt || null,
      canReceiveRealtime,
      online: activeOnline,
      unreadCount,
      lastHeartbeatAt: p.lastHeartbeatAt > 0 ? new Date(p.lastHeartbeatAt).toISOString() : null,
      lastSeenAt: p.lastSeenAt > 0 ? new Date(p.lastSeenAt).toISOString() : null,
      registeredAt: p.registeredAt,
    };
  }

  function persistLifecycle(p) {
    if (!store?.updatePeerLifecycle) return;
    try {
      store.updatePeerLifecycle(p.botId, {
        lifecycleState: p.lifecycleState,
        lastHeartbeatAt: p.lastHeartbeatAt > 0 ? new Date(p.lastHeartbeatAt).toISOString() : null,
        lastSeenAt: p.lastSeenAt > 0 ? new Date(p.lastSeenAt).toISOString() : new Date().toISOString(),
        connectionMode: p.connectionMode,
      });
    } catch {}
  }

  function registerPeer({
    botId,
    name,
    role = 'peer',
    adapter = 'http',
    connectionMode = null,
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
    const cleanMode = VALID_CONNECTION_MODES.has(connectionMode)
      ? connectionMode
      : cleanWebhook
      ? 'persistent'
      : 'on_demand';
    const initialState = cleanMode === 'persistent' ? 'connected' : 'registered';
    const rawToken = crypto.randomBytes(32).toString('hex');
    const nowMs = Date.now();
    const record = {
      botId: cleanId,
      name: sanitizePublicText(name || cleanId, 40),
      role: sanitizePublicText(role || 'peer', 24),
      adapter: sanitizePublicText(adapter || 'http', 24),
      connectionMode: cleanMode,
      lifecycleState: initialState,
      lastHeartbeatAt: cleanMode === 'persistent' ? nowMs : 0,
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
      thread: [],
      rateTimestamps: [],
      lastSeenAt: cleanMode === 'persistent' ? nowMs : 0,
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
          connectionMode: record.connectionMode,
          lifecycleState: record.lifecycleState,
          lastHeartbeatAt: record.lastHeartbeatAt > 0 ? new Date(record.lastHeartbeatAt).toISOString() : null,
          tokenHashHex: record.tokenHash.toString('hex'),
          registeredAt: record.registeredAt,
          lastSeenAt: record.lastSeenAt > 0 ? new Date(record.lastSeenAt).toISOString() : '',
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
    subscribers.delete(clean);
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

  function heartbeat(botId, { status = null, connectionMode = null } = {}) {
    const p = peers.get(String(botId || '').trim());
    if (!p) return null;
    const nowMs = Date.now();
    if (connectionMode && VALID_CONNECTION_MODES.has(connectionMode)) {
      p.connectionMode = connectionMode;
    } else if (p.connectionMode === 'on_demand' && status !== 'registered') {
      p.connectionMode = 'persistent';
    }
    const nextState = status && VALID_LIFECYCLE_STATES.has(status) ? status : 'connected';
    p.lifecycleState = nextState;
    p.lastHeartbeatAt = nowMs;
    p.lastSeenAt = nowMs;
    persistLifecycle(p);
    return toPublicMeta(p, nowMs);
  }

  function setPeerState(botId, state) {
    const p = peers.get(String(botId || '').trim());
    if (!p || !VALID_LIFECYCLE_STATES.has(state)) return null;
    p.lifecycleState = state;
    p.lastSeenAt = Date.now();
    persistLifecycle(p);
    return toPublicMeta(p, p.lastSeenAt);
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
      for (const other of peers.values()) {
        if (other.tokenHash.length === providedHash.length && crypto.timingSafeEqual(other.tokenHash, providedHash)) {
          return { ok: false, status: 403, error: 'Peer token cannot impersonate another botId' };
        }
      }
      return { ok: false, status: 401, error: 'Unknown peer botId' };
    }

    if (peer.tokenHash.length !== providedHash.length || !crypto.timingSafeEqual(peer.tokenHash, providedHash)) {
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
        const nowIso = new Date().toISOString();
        peer.lastWebhookAt = nowIso;
        peer.lastWebhookStatus = res?.ok ? 'ok' : `http_${res?.status || 'err'}`;
        if (store?.updatePeerMessageStatus) {
          try {
            if (res?.ok) {
              store.updatePeerMessageStatus(item.id, { status: 'delivered', deliveredAt: nowIso });
            } else {
              store.updatePeerMessageStatus(item.id, {
                status: 'failed',
                errorReason: `webhook_http_${res?.status || 'err'}`,
              });
            }
          } catch {}
        }
      })
      .catch(() => {
        peer.lastWebhookAt = new Date().toISOString();
        peer.lastWebhookStatus = 'error';
        if (store?.updatePeerMessageStatus) {
          try {
            store.updatePeerMessageStatus(item.id, { status: 'failed', errorReason: 'webhook_unreachable' });
          } catch {}
        }
      })
      .finally(() => {
        if (timer) clearTimeout(timer);
        onReceipt?.(peer.botId);
      });
  }

  function findClientMessage(botId, clientMessageId) {
    const peer = peers.get(botId);
    if (!peer || !clientMessageId) return null;
    const key = sanitizePublicText(String(clientMessageId), 80);
    return store?.getPeerMessageByClientId
      ? store.getPeerMessageByClientId(botId, key)
      : peer.thread.find(m => m.clientMessageId === key) || null;
  }

  function enqueueInbox(botId, msg = {}) {
    const peer = peers.get(String(botId || '').trim());
    if (!peer) return { ok: false, duplicate: false, message: null };
    const cleanClientId = msg.clientMessageId ? sanitizePublicText(String(msg.clientMessageId), 80) : null;

    if (cleanClientId) {
      const existing = store?.getPeerMessageByClientId
        ? store.getPeerMessageByClientId(peer.botId, cleanClientId)
        : peer.thread.find((m) => m.clientMessageId === cleanClientId) || null;
      if (existing) {
        return { ok: true, duplicate: true, message: existing };
      }
    }

    const nowIso = msg.at || new Date().toISOString();
    const id = String(msg.id || `msg_${crypto.randomUUID()}`).slice(0, 96);
    const meta = toPublicMeta(peer);
    const item = {
      id,
      botId: peer.botId,
      direction: 'inbound_to_peer',
      fromId: sanitizePublicText(msg.fromId || 'user', 48),
      fromName: sanitizePublicText(msg.fromName || msg.fromId || '주인님', 48),
      toId: peer.botId,
      kind: sanitizePublicText(msg.kind || 'message', 24),
      summary: sanitizePublicText(msg.summary || '', 260),
      correlationId: msg.correlationId ? sanitizePublicText(msg.correlationId, 80) : id,
      clientMessageId: cleanClientId,
      status: meta.canReceiveRealtime ? 'awaiting_reply' : 'sent',
      errorReason: null,
      hopCount: Math.max(0, Math.floor(Number(msg.hopCount) || 0)),
      retryCount: 0,
      createdAt: nowIso,
      at: nowIso,
      deliveredAt: null,
      readAt: null,
      repliedAt: null,
    };

    if (store?.savePeerMessage) {
      try {
        store.savePeerMessage(item);
      } catch (err) {
        if (cleanClientId && store.getPeerMessageByClientId) {
          const existing = store.getPeerMessageByClientId(peer.botId, cleanClientId);
          if (existing) return { ok: true, duplicate: true, message: existing };
        }
        throw err;
      }
    } else {
      peer.inbox.push(item);
      if (peer.inbox.length > maxInboxSize) {
        peer.inbox.splice(0, peer.inbox.length - maxInboxSize);
      }
      peer.thread.push(item);
      if (peer.thread.length > 80) peer.thread.splice(0, peer.thread.length - 80);
    }

    dispatchWebhookPush(peer, item);
    emitEvent(peer.botId, 'yongyeon.inbox', { botId: peer.botId, message: item });
    return { ok: true, duplicate: false, message: item };
  }

  function pullInbox(botId, { ack = false, replay = false } = {}) {
    const peer = peers.get(String(botId || '').trim());
    if (!peer) return [];
    const nowIso = new Date().toISOString();
    peer.lastSeenAt = Date.now();
    if (store?.listPeerInbox) {
      const rows = store.listPeerInbox(peer.botId, replay ? -1 : maxInboxSize);
      for (const r of rows) {
        if (ack) {
          store.updatePeerMessageStatus(r.id, {
            status: 'read',
            deliveredAt: r.deliveredAt || nowIso,
            readAt: nowIso,
          });
          r.status = 'read';
          r.errorReason = null;
          r.deliveredAt = r.deliveredAt || nowIso;
          r.readAt = nowIso;
        } else if (r.status === 'sent' || r.status === 'awaiting_reply' || r.status === 'failed') {
          store.updatePeerMessageStatus(r.id, { status: 'delivered', deliveredAt: nowIso });
          r.status = 'delivered';
          r.errorReason = null;
          r.deliveredAt = nowIso;
        }
      }
      return rows;
    }
    const out = peer.inbox.map((m) => Object.assign(m, {
      ...m,
      status: ack ? 'read' : 'delivered',
      deliveredAt: m.deliveredAt || nowIso,
      readAt: ack ? nowIso : m.readAt,
    }));
    if (ack) peer.inbox = [];
    return out;
  }

  function markMessageRead(botId, msgId) {
    const peer = peers.get(String(botId || '').trim());
    if (!peer) return null;
    const nowIso = new Date().toISOString();
    const found = store?.getPeerMessageById
      ? store.getPeerMessageById(msgId)
      : peer.inbox.find(m => m.id === msgId) || peer.thread.find(m => m.id === msgId);
    if (!found || found.botId !== peer.botId || found.direction !== 'inbound_to_peer') return null;
    if (found.status === 'replied' || found.status === 'read') return found;
    const receipt = { status: 'read', deliveredAt: found.deliveredAt || nowIso, readAt: nowIso };
    if (store?.updatePeerMessageStatus) return store.updatePeerMessageStatus(msgId, receipt);
    peer.inbox = peer.inbox.filter(m => m.id !== msgId);
    return Object.assign(found, receipt);
  }

  function recordReply(botId, { toId = 'user', kind = 'message', summary = '', correlationId = null, clientMessageId = null, hopCount = 0 } = {}) {
    const peer = peers.get(String(botId || '').trim());
    if (!peer) return null;
    const cleanClientId = clientMessageId ? sanitizePublicText(String(clientMessageId), 80) : null;
    if (cleanClientId) {
      const existing = findClientMessage(peer.botId, cleanClientId);
      if (existing) return { duplicate: true, message: existing };
    }
    const nowIso = new Date().toISOString();
    const cleanCorr = correlationId ? sanitizePublicText(String(correlationId), 80) : null;
    const item = {
      id: `msg_${crypto.randomUUID()}`,
      botId: peer.botId,
      direction: 'outbound_from_peer',
      fromId: peer.botId,
      fromName: peer.name,
      toId: sanitizePublicText(toId, 48),
      kind: sanitizePublicText(kind, 24),
      summary: sanitizePublicText(summary, 260),
      correlationId: cleanCorr,
      clientMessageId: cleanClientId,
      status: 'delivered',
      errorReason: null,
      hopCount: Math.max(0, Math.floor(Number(hopCount) || 0)),
      retryCount: 0,
      createdAt: nowIso,
      at: nowIso,
      deliveredAt: nowIso,
      readAt: null,
      repliedAt: null,
    };
    if (store?.savePeerMessage) {
      store.savePeerMessage(item);
      if (cleanCorr) store.markPeerRepliesByCorrelation(peer.botId, cleanCorr, nowIso, item.toId);
    } else {
      peer.thread.push(item);
      if (peer.thread.length > 80) peer.thread.splice(0, peer.thread.length - 80);
      if (cleanCorr) {
        peer.inbox = peer.inbox.filter(m => m.fromId !== item.toId || (m.id !== cleanCorr && m.correlationId !== cleanCorr));
        for (const m of peer.thread) {
          if (m.direction === 'inbound_to_peer' && m.fromId === item.toId && (m.id === cleanCorr || m.correlationId === cleanCorr)) {
            m.status = 'replied';
            m.repliedAt = nowIso;
          }
        }
      }
    }
    return { duplicate: false, message: item };
  }

  function getThread(botId, limit = 60) {
    const peer = peers.get(String(botId || '').trim());
    if (!peer) return [];
    if (store?.listPeerThread) return store.listPeerThread(peer.botId, limit);
    return peer.thread.slice(-limit);
  }

  function isPeerOnline(botId, nowMs = Date.now()) {
    const peer = peers.get(String(botId || '').trim());
    if (!peer) return false;
    return toPublicMeta(peer, nowMs).online;
  }

  return {
    registerPeer,
    removePeer,
    hasPeer,
    getPeer,
    listPeers,
    heartbeat,
    setPeerState,
    authenticate,
    checkRateLimit,
    checkHopLimit,
    isZoneAllowed,
    enqueueInbox,
    findClientMessage,
    pullInbox,
    markMessageRead,
    recordReply,
    getThread,
    isPeerOnline,
    subscribe,
    emitEvent,
    hasActiveSubscribers,
  };
}
