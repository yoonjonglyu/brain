// apps/yongyeon/src/mods/catalog.js
// [Zone B] P3 Local Mock Catalog & Entitlement Engine (RFC v0.3 §7 & §8).
// Implements SKU <-> digest separation, HMAC-SHA256 expiring download tickets,
// idempotent unlock/refund ledger, offline-grace behavior (no GPL-restricting DRM),
// and non-destructive refund (preserves mod_state progress as safe placeholder).

import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MOD_ERROR_CODES, createModError } from './errors.js';
import { inspectModPackage } from './package-reader.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXAMPLES_MODS_DIR = path.resolve(__dirname, '../../examples/mods');

export const DEFAULT_TICKET_TTL_MS = 15 * 60 * 1000; // 15 minutes
export const DEFAULT_OFFLINE_GRACE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export const DEFAULT_CATALOG_ENTRIES = Object.freeze([
  Object.freeze({
    sku: 'ryuislabs.moon-garden.free',
    modId: 'ryuislabs.moon-garden',
    version: '0.2.0',
    pricingTier: 'free',
    priceLabel: { ko: '무료', en: 'Free' },
    title: { ko: '달빛 정원', en: 'Moonlight Garden' },
    summary: {
      ko: '연못 북동쪽 3구역(정원 초입·대나무 바람숲·달그림자 다실)과 3개 연계 퀘스트 공식 무료 확장 모드',
      en: 'Official free expansion with 3 connected northeast zones (Gate, Bamboo Grove, Tea Pavilion) and 3 linked quests',
    },
    author: 'RyuisLabs',
    license: 'CC0-1.0',
    trustTier: 'official',
    packPath: path.join(EXAMPLES_MODS_DIR, 'moon-garden'),
  }),
  Object.freeze({
    sku: 'ryuislabs.jade-academy.premium',
    modId: 'ryuislabs.jade-academy',
    version: '1.1.0',
    pricingTier: 'paid',
    priceLabel: { ko: '₩9,900 (로컬 Mock)', en: '$7.99 (Local Mock)' },
    title: { ko: '청옥 서원', en: 'Jade Academy' },
    summary: {
      ko: '연못 북서쪽 3구역(본당·성좌 고서고·은하수 관측대)과 3개 연계 퀘스트 공식 프리미엄 Mock 확장 모드',
      en: 'Official premium mock expansion with 3 connected northwest wings (Pavilion, Archive, Observatory) and 3 linked quests',
    },
    author: 'RyuisLabs',
    license: 'Commercial-All-Rights-Reserved',
    trustTier: 'official',
    packPath: path.join(EXAMPLES_MODS_DIR, 'jade-academy'),
  }),
  Object.freeze({
    sku: 'ryuislabs.ai-companions.free',
    modId: 'ryuislabs.ai-companions',
    version: '1.2.0',
    pricingTier: 'free',
    priceLabel: { ko: '무료', en: 'Free' },
    title: { ko: 'AI 컴패니언 모델 팩', en: 'AI Companions Model Pack' },
    summary: {
      ko: "직접 제작한 VRM 1.0 아바타 5종: GPT/Codex, Claude, Grok, DeepSeek, Gemini",
      en: "Five custom VRM 1.0 avatars: GPT/Codex, Claude, Grok, DeepSeek, Gemini",
    },
    author: 'RyuisLabs',
    license: 'CC-BY-4.0',
    trustTier: 'official',
    packPath: path.join(EXAMPLES_MODS_DIR, 'ai-companions'),
  }),
]);

function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export class ModCatalogService {
  constructor({
    db,
    modRegistry,
    modStore,
    entries = DEFAULT_CATALOG_ENTRIES,
    signingSecret = null,
    clock = () => Date.now(),
  } = {}) {
    if (!db) throw new Error('ModCatalogService requires a DatabaseSync instance');
    if (!modRegistry) throw new Error('ModCatalogService requires a ModRegistry instance');
    this.db = db;
    this.modRegistry = modRegistry;
    this.modStore = modStore || modRegistry.modStore;
    this.clock = typeof clock === 'function' ? clock : () => Date.now();
    this.signingSecret =
      typeof signingSecret === 'string' && signingSecret.length >= 16
        ? signingSecret
        : crypto.randomBytes(32).toString('hex');
    this.offlineMode = false;

    this._entries = new Map();
    for (const entry of entries || []) {
      this._entries.set(entry.sku, { ...entry });
    }

    this._stmts = {
      getEntitlement: this.db.prepare(`
        SELECT sku, mod_id, pricing_tier, status, order_id, ticket_json, offline_grace_until, updated_at
        FROM mod_entitlements
        WHERE sku = ?
      `),
      listEntitlements: this.db.prepare(`
        SELECT sku, mod_id, pricing_tier, status, order_id, ticket_json, offline_grace_until, updated_at
        FROM mod_entitlements
        ORDER BY sku ASC
      `),
      upsertEntitlement: this.db.prepare(`
        INSERT INTO mod_entitlements (sku, mod_id, pricing_tier, status, order_id, ticket_json, offline_grace_until, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(sku) DO UPDATE SET
          mod_id = excluded.mod_id,
          pricing_tier = excluded.pricing_tier,
          status = excluded.status,
          order_id = excluded.order_id,
          ticket_json = excluded.ticket_json,
          offline_grace_until = excluded.offline_grace_until,
          updated_at = excluded.updated_at
      `),
    };
  }

  setOfflineMode(offline) {
    this.offlineMode = Boolean(offline);
    return { ok: true, offlineMode: this.offlineMode };
  }

  isOfflineMode() {
    return this.offlineMode;
  }

  _requireEntry(sku) {
    const entry = this._entries.get(String(sku || '').trim());
    if (!entry) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `Unknown catalog SKU '${sku}'`, { sku });
    }
    return entry;
  }

  _resolveEntryDigest(entry) {
    const inspected = inspectModPackage(entry.packPath, { trustTier: entry.trustTier || 'official' });
    return inspected.packDigest;
  }

  _signTicketPayload(payload) {
    const canonical = JSON.stringify({
      sku: payload.sku,
      modId: payload.modId,
      digest: payload.digest,
      orderId: payload.orderId || null,
      issuedAt: payload.issuedAt,
      expiresAt: payload.expiresAt,
      offlineGraceUntil: payload.offlineGraceUntil,
    });
    return crypto.createHmac('sha256', this.signingSecret).update(canonical).digest('hex');
  }

  issueDownloadTicket(sku, { ttlMs = DEFAULT_TICKET_TTL_MS, offlineGraceMs = DEFAULT_OFFLINE_GRACE_MS, orderId = null } = {}) {
    const entry = this._requireEntry(sku);
    const digest = this._resolveEntryDigest(entry);
    const nowMs = this.clock();
    const safeTtl = Math.max(1, Number(ttlMs) || DEFAULT_TICKET_TTL_MS);
    const safeGrace = Math.max(safeTtl, Number(offlineGraceMs) || DEFAULT_OFFLINE_GRACE_MS);

    const payload = {
      sku: entry.sku,
      modId: entry.modId,
      digest,
      orderId: orderId || null,
      issuedAt: new Date(nowMs).toISOString(),
      expiresAt: new Date(nowMs + safeTtl).toISOString(),
      offlineGraceUntil: new Date(nowMs + safeGrace).toISOString(),
    };
    return {
      ...payload,
      signature: this._signTicketPayload(payload),
    };
  }

  verifyTicket(ticket, { expectedSku = null, expectedDigest = null } = {}) {
    if (!ticket || typeof ticket !== 'object') {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_TICKET_INVALID, 'Download ticket is missing or malformed');
    }
    if (expectedSku && ticket.sku !== expectedSku) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_TICKET_INVALID, `Ticket SKU mismatch (expected ${expectedSku}, got ${ticket.sku})`);
    }
    if (expectedDigest && ticket.digest !== expectedDigest) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_TICKET_INVALID, 'Ticket digest does not match target pack digest');
    }
    const expectedSig = this._signTicketPayload(ticket);
    if (!safeEqualHex(ticket.signature, expectedSig)) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_TICKET_INVALID, 'Download ticket signature verification failed');
    }
    const expiresMs = Date.parse(ticket.expiresAt);
    if (!Number.isFinite(expiresMs)) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_TICKET_INVALID, 'Download ticket has an invalid expiry timestamp');
    }
    const nowMs = this.clock();
    if (nowMs > expiresMs) {
      throw createModError(
        MOD_ERROR_CODES.ERR_MOD_TICKET_EXPIRED,
        `Download ticket expired at ${ticket.expiresAt}`,
        { sku: ticket.sku, expiresAt: ticket.expiresAt }
      );
    }
    return { ok: true, ticket };
  }

  _getEntitlementState(entry) {
    const row = this._stmts.getEntitlement.get(entry.sku);
    if (!row) {
      return {
        sku: entry.sku,
        modId: entry.modId,
        pricingTier: entry.pricingTier,
        status: entry.pricingTier === 'free' ? 'unlocked' : 'locked',
        orderId: null,
        ticket: null,
        offlineGraceUntil: null,
        updatedAt: null,
      };
    }
    let ticket = null;
    if (row.ticket_json) {
      try {
        ticket = JSON.parse(row.ticket_json);
      } catch {
        ticket = null;
      }
    }
    return {
      sku: row.sku,
      modId: row.mod_id,
      pricingTier: row.pricing_tier,
      status: row.status,
      orderId: row.order_id || null,
      ticket,
      offlineGraceUntil: row.offline_grace_until || null,
      updatedAt: row.updated_at || null,
    };
  }

  listCatalog() {
    const { worldId } = this.modRegistry._ctx();
    const installs = this.modStore.listInstalls();
    const pins = this.modStore.listPins(worldId);
    const installedByMod = new Map(installs.map((i) => [i.modId, i]));
    const pinByMod = new Map(pins.map((p) => [p.modId, p]));
    const nowMs = this.clock();

    const items = [];
    for (const entry of this._entries.values()) {
      const ent = this._getEntitlementState(entry);
      const inst = installedByMod.get(entry.modId) || null;
      const pin = pinByMod.get(entry.modId) || null;
      const ticketExpired = ent.ticket?.expiresAt ? nowMs > Date.parse(ent.ticket.expiresAt) : false;
      let ticketValid = false;
      if (ent.ticket) {
        try {
          this.verifyTicket(ent.ticket, { expectedSku: entry.sku });
          ticketValid = true;
        } catch {}
      }

      items.push({
        sku: entry.sku,
        modId: entry.modId,
        version: entry.version,
        pricingTier: entry.pricingTier,
        priceLabel: entry.priceLabel,
        title: entry.title,
        summary: entry.summary,
        author: entry.author,
        license: entry.license,
        trustTier: entry.trustTier,
        entitlementStatus: ent.status,
        orderId: ent.orderId,
        offlineGraceUntil: ent.offlineGraceUntil,
        ticket: ent.ticket
          ? {
              issuedAt: ent.ticket.issuedAt,
              expiresAt: ent.ticket.expiresAt,
              expired: ticketExpired,
              valid: ticketValid,
              digest: ent.ticket.digest,
            }
          : null,
        installed: Boolean(inst),
        enabled: Boolean(pin?.enabled),
      });
    }

    return {
      ok: true,
      offlineMode: this.offlineMode,
      items,
    };
  }

  unlock(sku, { orderId = null, ttlMs = DEFAULT_TICKET_TTL_MS, offlineGraceMs = DEFAULT_OFFLINE_GRACE_MS } = {}) {
    const entry = this._requireEntry(sku);
    if (this.offlineMode) {
      throw createModError(
        MOD_ERROR_CODES.ERR_MOD_OFFLINE_UNAVAILABLE,
        `Cannot unlock '${entry.sku}' while offline`,
        { sku: entry.sku }
      );
    }

    const current = this._getEntitlementState(entry);
    const effectiveOrderId = orderId || `mock-ord-${crypto.randomBytes(6).toString('hex')}`;

    // Reusing the same authorized order is idempotent while its ticket is valid.
    // A legacy/expired ticket can be renewed online for that same order.
    if (current.status === 'unlocked' && orderId && current.orderId === orderId && current.ticket) {
      const expectedDigest = this._resolveEntryDigest(entry);
      try {
        this.verifyTicket(current.ticket, { expectedSku: entry.sku, expectedDigest });
        return {
          ok: true,
          idempotent: true,
          sku: entry.sku,
          modId: entry.modId,
          status: 'unlocked',
          orderId: current.orderId,
          ticket: current.ticket,
        };
      } catch (err) {
        if (![MOD_ERROR_CODES.ERR_MOD_TICKET_INVALID, MOD_ERROR_CODES.ERR_MOD_TICKET_EXPIRED].includes(err?.code)) throw err;
      }
    }

    const ticket = this.issueDownloadTicket(entry.sku, {
      ttlMs,
      offlineGraceMs,
      orderId: effectiveOrderId,
    });
    const nowIso = new Date(this.clock()).toISOString();
    const { worldId, worldSeq } = this.modRegistry._ctx();

    this.modStore.runTransaction(() => {
      this._stmts.upsertEntitlement.run(
        entry.sku,
        entry.modId,
        entry.pricingTier,
        'unlocked',
        effectiveOrderId,
        JSON.stringify(ticket),
        ticket.offlineGraceUntil,
        nowIso
      );
      this.modStore.recordEvent({
        worldId,
        modId: entry.modId,
        eventType: 'entitlement_unlock',
        fromVersion: null,
        toVersion: entry.version,
        digest: ticket.digest,
        worldSeq,
        detail: { sku: entry.sku, orderId: effectiveOrderId, pricingTier: entry.pricingTier },
        createdAt: nowIso,
      });
    });

    return {
      ok: true,
      idempotent: false,
      sku: entry.sku,
      modId: entry.modId,
      status: 'unlocked',
      orderId: effectiveOrderId,
      ticket,
    };
  }

  installFromCatalog(sku, { ticket = null, enable = false } = {}) {
    const entry = this._requireEntry(sku);
    const ent = this._getEntitlementState(entry);

    if (entry.pricingTier === 'paid' && ent.status !== 'unlocked') {
      throw createModError(
        MOD_ERROR_CODES.ERR_MOD_ENTITLEMENT_LOCKED,
        `Catalog SKU '${entry.sku}' is ${ent.status} and must be unlocked before installation`,
        { sku: entry.sku, status: ent.status }
      );
    }

    // Check if already installed locally (RFC §7: local runtime & offline use never DRM-blocked)
    const existingInstall = this.modStore.getLatestInstall(entry.modId);
    if (this.offlineMode) {
      if (!existingInstall) {
        throw createModError(
          MOD_ERROR_CODES.ERR_MOD_OFFLINE_UNAVAILABLE,
          `Cannot download uncached catalog pack '${entry.sku}' while offline`,
          { sku: entry.sku }
        );
      }
      let enableResult = null;
      if (enable) {
        enableResult = this.modRegistry.enable(entry.modId, { version: existingInstall.version, digest: existingInstall.digest });
      }
      return {
        ok: true,
        offlineCached: true,
        sku: entry.sku,
        modId: entry.modId,
        version: existingInstall.version,
        digest: existingInstall.digest,
        enabled: Boolean(enableResult?.ok),
      };
    }

    const expectedDigest = this._resolveEntryDigest(entry);
    if (entry.pricingTier === 'paid') {
      const candidateTicket = ticket || ent.ticket;
      this.verifyTicket(candidateTicket, { expectedSku: entry.sku, expectedDigest });
    }

    const installed = this.modRegistry.install({
      packPath: entry.packPath,
      expectedDigest,
      allowUnsigned: true,
      trustTier: entry.trustTier || 'official',
    });

    let enableResult = null;
    if (enable) {
      enableResult = this.modRegistry.enable(entry.modId, { version: installed.version, digest: installed.packDigest });
    }

    return {
      ok: true,
      offlineCached: false,
      sku: entry.sku,
      modId: installed.modId,
      version: installed.version,
      digest: installed.packDigest,
      enabled: Boolean(enableResult?.ok),
    };
  }

  refund(sku, { orderId = null, reason = 'user_requested_mock_refund' } = {}) {
    const entry = this._requireEntry(sku);
    if (entry.pricingTier !== 'paid') {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `Free catalog SKU '${entry.sku}' cannot be refunded`);
    }

    const current = this._getEntitlementState(entry);
    if (current.status === 'refunded' && (!orderId || current.orderId === orderId)) {
      return {
        ok: true,
        idempotent: true,
        sku: entry.sku,
        modId: entry.modId,
        status: 'refunded',
        statePreserved: true,
      };
    }

    const nowIso = new Date(this.clock()).toISOString();
    const { worldId, worldSeq } = this.modRegistry._ctx();
    const pin = this.modStore.getPin(worldId, entry.modId);

    // Non-destructive refund: disable active pin if enabled, but NEVER purge mod_state!
    let disabledPin = false;
    if (pin && pin.enabled) {
      this.modRegistry.disable(entry.modId);
      disabledPin = true;
    }

    const digest = current.ticket?.digest || pin?.digest || 'refunded';
    this.modStore.runTransaction(() => {
      this._stmts.upsertEntitlement.run(
        entry.sku,
        entry.modId,
        entry.pricingTier,
        'refunded',
        orderId || current.orderId || null,
        null,
        null,
        nowIso
      );
      this.modStore.recordEvent({
        worldId,
        modId: entry.modId,
        eventType: 'entitlement_refund',
        fromVersion: entry.version,
        toVersion: null,
        digest,
        worldSeq,
        detail: { sku: entry.sku, orderId: orderId || current.orderId || null, reason, disabledPin, statePreserved: true },
        createdAt: nowIso,
      });
    });

    return {
      ok: true,
      idempotent: false,
      sku: entry.sku,
      modId: entry.modId,
      status: 'refunded',
      disabledPin,
      statePreserved: true,
    };
  }
}
