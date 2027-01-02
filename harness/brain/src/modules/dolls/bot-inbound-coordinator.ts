// src/modules/dolls/bot-inbound-coordinator.ts
// Dolls R4 (Single-Connection Opt-In): authenticated inbound routing, canonical session keys,
// inbound event deduplication, live stop/abort, pre-commit state re-checks (T11), and
// one-time SHA-256 bound approval callbacks (`dollcb:<token>`).

import crypto from 'crypto';
import type Database from 'better-sqlite3';
import type { DollStore } from './doll-store.js';
import {
  BotRoleService,
  computeCanonicalRoleSessionKey,
  computeEffectiveRolePolicy,
  isBotRolesFeatureEnabled,
} from './bot-role-service.js';
import type {
  BotAudienceKind,
  BotRole,
  BotRoleProjection,
  CanonicalRoleSessionKey,
  ChannelBinding,
  EffectiveRolePolicy,
  IncomingRoleEnvelope,
} from './bot-role-types.js';
import type { BotBudgetLedger, GlobalBudgetLimit } from './bot-budget-ledger.js';

export const DOLL_ROLE_CALLBACK_PREFIX = 'dollcb:';

export function isBotInboundFeatureEnabled(override?: boolean): boolean {
  if (typeof override === 'boolean') return override;
  if (!isBotRolesFeatureEnabled()) return false;
  return String(process.env.BRAIN_DOLL_BOT_INBOUND_ENABLED || '').trim().toLowerCase() === 'true';
}

function sha256Hex(raw: string): string {
  return crypto.createHash('sha256').update(String(raw || '')).digest('hex');
}

function parseStringArray(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((v) => String(v).trim()).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export function ensureBotInboundTables(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS doll_bot_inbound_receipts (
      connection_id TEXT NOT NULL,
      installation_id TEXT NOT NULL,
      provider_event_id TEXT NOT NULL,
      session_key TEXT NOT NULL,
      bot_id TEXT NOT NULL,
      doll_id TEXT NOT NULL,
      mount_epoch INTEGER NOT NULL,
      role_revision INTEGER NOT NULL,
      status TEXT NOT NULL,
      reply_text TEXT,
      error_code TEXT,
      created_at TEXT NOT NULL,
      PRIMARY KEY (connection_id, installation_id, provider_event_id)
    );
    CREATE INDEX IF NOT EXISTS idx_doll_bot_inbound_session ON doll_bot_inbound_receipts(session_key, created_at);

    CREATE TABLE IF NOT EXISTS doll_bot_approval_callbacks (
      token_hash TEXT PRIMARY KEY,
      gate_id TEXT NOT NULL,
      run_id TEXT NOT NULL,
      bot_id TEXT NOT NULL,
      connection_id TEXT NOT NULL,
      audience_kind TEXT NOT NULL,
      target_id TEXT NOT NULL,
      allowed_actor_ids_json TEXT NOT NULL,
      mount_epoch INTEGER NOT NULL,
      role_revision INTEGER NOT NULL,
      decision TEXT NOT NULL,
      nonce TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      consumed_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_doll_bot_callbacks_bot ON doll_bot_approval_callbacks(bot_id, connection_id);
  `);
}

export interface BotInboundTurnContext {
  sessionKey: string;
  canonicalSession: CanonicalRoleSessionKey;
  projection: BotRoleProjection;
  effectivePolicy: EffectiveRolePolicy;
  role: BotRole;
  binding: ChannelBinding;
  text: string;
  signal: AbortSignal;
}

export type BotInboundTurnRunner = (
  ctx: BotInboundTurnContext
) => Promise<{ reply: string; usage?: { tokens?: number | null; costUsd?: number | null } }>;

export interface BotInboundTurnResult {
  ok: boolean;
  deduplicated: boolean;
  aborted?: boolean;
  sessionKey?: string;
  botId?: string;
  dollId?: string;
  mountEpoch?: number;
  roleRevision?: number;
  reply?: string;
  budgetReservationId?: string;
  unobservedCost?: boolean;
  code?: string;
  error?: string;
}

export interface IssueApprovalCallbackInput {
  gateId: string;
  runId: string;
  botId: string;
  connectionId: string;
  targetId: string;
  allowedActorIds: string[];
  decision: 'approve_once' | 'approve_session' | 'reject';
  ttlMs?: number;
}

export interface IssuedApprovalCallback {
  token: string;
  callbackData: string;
  gateId: string;
  runId: string;
  botId: string;
  connectionId: string;
  decision: 'approve_once' | 'approve_session' | 'reject';
  expiresAt: string;
}

export interface VerifiedApprovalCallback {
  ok: true;
  gateId: string;
  runId: string;
  botId: string;
  connectionId: string;
  audienceKind: BotAudienceKind;
  targetId: string;
  actorId: string;
  decision: 'approve_once' | 'approve_session' | 'reject';
  mountEpoch: number;
  roleRevision: number;
}

export type VerifyApprovalCallbackResult =
  | VerifiedApprovalCallback
  | { ok: false; code: string; error: string };

export class BotInboundCoordinator {
  private readonly dollStore: DollStore;
  private readonly roleService: BotRoleService;
  private readonly budgetLedger?: BotBudgetLedger;
  private readonly activeRuns = new Map<string, AbortController>();
  private initialized = false;

  constructor(dollStore: DollStore, roleService: BotRoleService, budgetLedger?: BotBudgetLedger) {
    this.dollStore = dollStore;
    this.roleService = roleService;
    this.budgetLedger = budgetLedger;
  }

  private ensureDb(): Database.Database {
    const db = this.dollStore.getSharedDb();
    if (!this.initialized) {
      ensureBotInboundTables(db);
      this.initialized = true;
    }
    return db;
  }

  private verifyAccess(
    incoming: IncomingRoleEnvelope,
    opts: { inboundEnabled?: boolean } = {}
  ):
    | { ok: true; role: BotRole; binding: ChannelBinding }
    | { ok: false; code: string; error: string } {
    if (!isBotInboundFeatureEnabled(opts.inboundEnabled)) {
      return { ok: false, code: 'INBOUND_FEATURE_DISABLED', error: 'Bot role inbound execution is disabled.' };
    }
    if (incoming.kind === 'bot_message' || incoming.kind === 'system_event') {
      return { ok: false, code: 'NON_HUMAN_ENVELOPE_IGNORED', error: 'Bot/system envelopes cannot trigger inbound turns.' };
    }
    const binding = this.roleService.roleStore.getBinding(incoming.connectionId);
    if (!binding) {
      return { ok: false, code: 'BINDING_NOT_FOUND', error: `ChannelBinding '${incoming.connectionId}' not found.` };
    }
    if (binding.status !== 'verified') {
      return { ok: false, code: `BINDING_${binding.status.toUpperCase()}`, error: `ChannelBinding is '${binding.status}'.` };
    }
    if (binding.installationRef !== incoming.installationId) {
      return { ok: false, code: 'INSTALLATION_MISMATCH', error: 'Verified installationId does not match binding.' };
    }
    // Fail-closed allowlist: R4 opt-in requires explicit allowedTargetIds
    if (binding.allowedTargetIds.length === 0 || !binding.allowedTargetIds.includes(incoming.targetId)) {
      return { ok: false, code: 'TARGET_NOT_ALLOWLISTED', error: `Target '${incoming.targetId}' is not allowlisted.` };
    }
    const role = this.roleService.getRole(binding.botId);
    if (!role) {
      return { ok: false, code: 'ROLE_NOT_FOUND', error: `BotRole '${binding.botId}' not found.` };
    }
    if (role.status !== 'active') {
      return { ok: false, code: 'ROLE_NOT_ACTIVE', error: `BotRole '${role.botId}' is '${role.status}'.` };
    }
    // Non-public audiences strictly require explicit actor allowlist
    const requireActorList = role.audienceKind !== 'public_community' || binding.allowedActorIds.length > 0;
    if (requireActorList && !binding.allowedActorIds.includes(incoming.verifiedActorId)) {
      return { ok: false, code: 'ACTOR_NOT_ALLOWLISTED', error: `Actor '${incoming.verifiedActorId}' is not allowlisted.` };
    }
    return { ok: true, role, binding };
  }

  public async handleInboundTurn(
    incoming: IncomingRoleEnvelope,
    text: string,
    runTurn: BotInboundTurnRunner,
    opts: {
      installationId?: string;
      ownerAllowedTools?: readonly string[];
      inboundEnabled?: boolean;
      estimatedTokens?: number;
      estimatedCostUsd?: number;
      globalLimitOverride?: Partial<GlobalBudgetLimit>;
    } = {}
  ): Promise<BotInboundTurnResult> {
    const access = this.verifyAccess(incoming, { inboundEnabled: opts.inboundEnabled });
    if (!access.ok) {
      return { ok: false, deduplicated: false, code: access.code, error: access.error };
    }
    const { role, binding } = access;
    const db = this.ensureDb();

    // 1. Exact inbound event deduplication per (connectionId, installationId, providerEventId)
    const existing = db
      .prepare(
        'SELECT * FROM doll_bot_inbound_receipts WHERE connection_id = ? AND installation_id = ? AND provider_event_id = ? LIMIT 1'
      )
      .get(incoming.connectionId, incoming.installationId, incoming.providerEventId) as any;
    if (existing) {
      return {
        ok: existing.status === 'completed',
        deduplicated: true,
        sessionKey: String(existing.session_key),
        botId: String(existing.bot_id),
        dollId: String(existing.doll_id),
        mountEpoch: Number(existing.mount_epoch),
        roleRevision: Number(existing.role_revision),
        ...(existing.reply_text ? { reply: String(existing.reply_text) } : {}),
        ...(existing.error_code ? { code: String(existing.error_code) } : {}),
      };
    }

    // 2. Pin active Doll projection & effective policy intersection
    const projRes = this.roleService.projectRoleIdentity(role.botId, { preview: false });
    if (!projRes.ok) {
      return { ok: false, deduplicated: false, code: projRes.code, error: projRes.error };
    }
    const mountedGenome = this.dollStore.getMountedDoll()!;
    const pinnedEpoch = projRes.data.mountEpoch;
    const pinnedRevision = role.roleRevision;

    const effectivePolicy = computeEffectiveRolePolicy(role, mountedGenome, {
      ownerAllowedTools: opts.ownerAllowedTools,
    });
    const canonicalSession = computeCanonicalRoleSessionKey({
      installationId: String(opts.installationId || 'local-brain'),
      dollId: mountedGenome.id,
      botId: role.botId,
      connectionId: binding.connectionId,
      providerInstallationId: binding.installationRef,
      audienceKind: role.audienceKind,
      targetId: incoming.targetId,
      threadId: incoming.threadId || '',
    });

    // 2.5 Global + Per-Role budget reservation (T16) when budgetLedger is wired
    const reservationId = this.budgetLedger
      ? `bot:${incoming.connectionId}:${incoming.installationId}:${incoming.providerEventId}`
      : undefined;
    if (this.budgetLedger && reservationId) {
      const resv = this.budgetLedger.reserve({
        reservationId,
        dollId: mountedGenome.id,
        botId: role.botId,
        estimatedTokens: opts.estimatedTokens,
        estimatedCostUsd: opts.estimatedCostUsd,
        globalLimitOverride: opts.globalLimitOverride,
      });
      if (!resv.ok) {
        return {
          ok: false,
          deduplicated: false,
          sessionKey: canonicalSession.sessionKey,
          botId: role.botId,
          dollId: mountedGenome.id,
          code: resv.code,
          error: resv.error,
        };
      }
    }

    const runMapKey = `${binding.connectionId}:${canonicalSession.sessionKey}`;
    const ac = new AbortController();
    this.activeRuns.set(runMapKey, ac);
    let budgetFinalized = false;

    try {
      const turnRes = await runTurn({
        sessionKey: canonicalSession.sessionKey,
        canonicalSession,
        projection: projRes.data,
        effectivePolicy,
        role,
        binding,
        text: String(text || ''),
        signal: ac.signal,
      });

      if (ac.signal.aborted) {
        if (this.budgetLedger && reservationId && !budgetFinalized) {
          this.budgetLedger.release(reservationId);
          budgetFinalized = true;
        }
        return {
          ok: false,
          deduplicated: false,
          aborted: true,
          sessionKey: canonicalSession.sessionKey,
          botId: role.botId,
          dollId: mountedGenome.id,
          code: 'RUN_ABORTED',
          error: 'Role run was stopped before completion.',
        };
      }

      // Settle budget once runTurn has completed (idempotent; marks unobservedCost if usage missing)
      let unobservedCost = false;
      if (this.budgetLedger && reservationId && !budgetFinalized) {
        const settled = this.budgetLedger.settle(reservationId, {
          actualTokens: turnRes?.usage?.tokens ?? null,
          actualCostUsd: turnRes?.usage?.costUsd ?? null,
        });
        unobservedCost = settled.unobservedCost;
        budgetFinalized = true;
      }

      // 3. Pre-commit live re-check (T11): abort fail-closed if role/binding/mount changed mid-turn
      const freshRole = this.roleService.getRole(role.botId);
      const freshBinding = this.roleService.roleStore.getBinding(binding.connectionId);
      const freshMount = this.dollStore.getMountState();
      if (
        !freshRole ||
        freshRole.status !== 'active' ||
        freshRole.roleRevision !== pinnedRevision ||
        !freshBinding ||
        freshBinding.status !== 'verified' ||
        freshMount.ambiguous ||
        freshMount.mountedDollId !== mountedGenome.id ||
        freshMount.mountEpoch !== pinnedEpoch
      ) {
        this.recordReceipt(db, {
          incoming,
          sessionKey: canonicalSession.sessionKey,
          botId: role.botId,
          dollId: mountedGenome.id,
          mountEpoch: pinnedEpoch,
          roleRevision: pinnedRevision,
          status: 'blocked',
          errorCode: 'PRECOMMIT_STATE_CHANGED',
        });
        return {
          ok: false,
          deduplicated: false,
          sessionKey: canonicalSession.sessionKey,
          botId: role.botId,
          dollId: mountedGenome.id,
          ...(reservationId ? { budgetReservationId: reservationId, unobservedCost } : {}),
          code: 'PRECOMMIT_STATE_CHANGED',
          error: 'Role, binding, or mounted Doll state changed during turn; reply withheld fail-closed.',
        };
      }

      const reply = String(turnRes?.reply || '');
      this.recordReceipt(db, {
        incoming,
        sessionKey: canonicalSession.sessionKey,
        botId: role.botId,
        dollId: mountedGenome.id,
        mountEpoch: pinnedEpoch,
        roleRevision: pinnedRevision,
        status: 'completed',
        replyText: reply,
      });

      return {
        ok: true,
        deduplicated: false,
        sessionKey: canonicalSession.sessionKey,
        botId: role.botId,
        dollId: mountedGenome.id,
        mountEpoch: pinnedEpoch,
        roleRevision: pinnedRevision,
        reply,
        ...(reservationId ? { budgetReservationId: reservationId, unobservedCost } : {}),
      };
    } catch (err: any) {
      if (this.budgetLedger && reservationId && !budgetFinalized) {
        this.budgetLedger.release(reservationId);
        budgetFinalized = true;
      }
      const aborted = ac.signal.aborted || err?.name === 'AbortError';
      return {
        ok: false,
        deduplicated: false,
        aborted,
        sessionKey: canonicalSession.sessionKey,
        botId: role.botId,
        dollId: mountedGenome.id,
        code: aborted ? 'RUN_ABORTED' : 'TURN_FAILED',
        error: err?.message || 'Inbound turn execution failed.',
      };
    } finally {
      if (this.activeRuns.get(runMapKey) === ac) {
        this.activeRuns.delete(runMapKey);
      }
    }
  }

  public stopRoleRun(connectionId: string, sessionKey: string, reason = 'Stopped by operator'): { stopped: boolean } {
    const key = `${connectionId}:${sessionKey}`;
    const ac = this.activeRuns.get(key);
    if (!ac || ac.signal.aborted) {
      return { stopped: false };
    }
    ac.abort(new Error(reason));
    return { stopped: true };
  }

  public issueApprovalCallbackToken(
    input: IssueApprovalCallbackInput
  ): { ok: true; data: IssuedApprovalCallback } | { ok: false; code: string; error: string } {
    const role = this.roleService.getRole(input.botId);
    if (!role || role.status !== 'active') {
      return { ok: false, code: 'ROLE_NOT_ACTIVE', error: `Active BotRole '${input.botId}' is required.` };
    }
    const binding = this.roleService.roleStore.getBinding(input.connectionId);
    if (!binding || binding.status !== 'verified' || binding.botId !== role.botId) {
      return { ok: false, code: 'BINDING_MISMATCH', error: 'Verified ChannelBinding matching botId is required.' };
    }
    const mount = this.dollStore.getMountState();
    if (mount.ambiguous || mount.mountedDollId !== role.dollId) {
      return { ok: false, code: 'DOLL_MOUNT_MISMATCH', error: 'Mounted Doll does not match BotRole.' };
    }

    const db = this.ensureDb();
    const rawToken = crypto.randomBytes(24).toString('base64url');
    const tokenHash = sha256Hex(rawToken);
    const nonce = crypto.randomBytes(8).toString('hex');
    const ttlMs = Math.max(10_000, Math.min(30 * 60 * 1000, Number(input.ttlMs ?? 10 * 60 * 1000)));
    const now = new Date();
    const expiresAt = new Date(now.getTime() + ttlMs).toISOString();

    db.prepare(`
      INSERT INTO doll_bot_approval_callbacks (
        token_hash, gate_id, run_id, bot_id, connection_id, audience_kind,
        target_id, allowed_actor_ids_json, mount_epoch, role_revision,
        decision, nonce, expires_at, consumed_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
    `).run(
      tokenHash,
      String(input.gateId),
      String(input.runId),
      role.botId,
      binding.connectionId,
      role.audienceKind,
      String(input.targetId),
      JSON.stringify(Array.from(new Set(input.allowedActorIds.map((a) => String(a).trim()).filter(Boolean)))),
      mount.mountEpoch,
      role.roleRevision,
      input.decision,
      nonce,
      expiresAt,
      now.toISOString()
    );

    return {
      ok: true,
      data: {
        token: rawToken,
        callbackData: `${DOLL_ROLE_CALLBACK_PREFIX}${rawToken}`,
        gateId: input.gateId,
        runId: input.runId,
        botId: role.botId,
        connectionId: binding.connectionId,
        decision: input.decision,
        expiresAt,
      },
    };
  }

  public verifyAndConsumeApprovalCallback(
    rawCallbackData: string,
    incoming: IncomingRoleEnvelope,
    opts: { inboundEnabled?: boolean } = {}
  ): VerifyApprovalCallbackResult {
    if (!isBotInboundFeatureEnabled(opts.inboundEnabled)) {
      return { ok: false, code: 'INBOUND_FEATURE_DISABLED', error: 'Bot role inbound execution is disabled.' };
    }
    const raw = String(rawCallbackData || '').trim();
    const token = raw.startsWith(DOLL_ROLE_CALLBACK_PREFIX)
      ? raw.slice(DOLL_ROLE_CALLBACK_PREFIX.length)
      : raw;
    if (!token) {
      return { ok: false, code: 'INVALID_CALLBACK_TOKEN', error: 'Missing callback token.' };
    }

    const db = this.ensureDb();
    const tokenHash = sha256Hex(token);
    const row = db
      .prepare('SELECT * FROM doll_bot_approval_callbacks WHERE token_hash = ? LIMIT 1')
      .get(tokenHash) as any;
    if (!row) {
      return { ok: false, code: 'CALLBACK_NOT_FOUND', error: 'Approval callback token is invalid.' };
    }
    if (row.consumed_at) {
      return { ok: false, code: 'CALLBACK_ALREADY_CONSUMED', error: 'Approval callback token was already used.' };
    }
    if (Date.parse(String(row.expires_at)) <= Date.now()) {
      return { ok: false, code: 'CALLBACK_EXPIRED', error: 'Approval callback token has expired.' };
    }
    if (String(row.connection_id) !== incoming.connectionId || String(row.target_id) !== incoming.targetId) {
      return { ok: false, code: 'CALLBACK_SCOPE_MISMATCH', error: 'Callback connection or target mismatch.' };
    }

    const allowedActors = parseStringArray(row.allowed_actor_ids_json);
    if (!allowedActors.includes(incoming.verifiedActorId)) {
      return { ok: false, code: 'CALLBACK_ACTOR_DENIED', error: 'Actor is not authorized for this approval callback.' };
    }

    // Re-verify live binding, role revision, and mountEpoch (T11)
    const binding = this.roleService.roleStore.getBinding(incoming.connectionId);
    if (!binding || binding.status !== 'verified' || binding.installationRef !== incoming.installationId) {
      return { ok: false, code: 'BINDING_REVOKED_OR_MISMATCH', error: 'ChannelBinding is no longer verified.' };
    }
    const role = this.roleService.getRole(String(row.bot_id));
    if (!role || role.status !== 'active' || role.roleRevision !== Number(row.role_revision)) {
      return { ok: false, code: 'ROLE_STATE_OR_REVISION_MISMATCH', error: 'BotRole paused or revision changed.' };
    }
    const mount = this.dollStore.getMountState();
    if (mount.ambiguous || mount.mountedDollId !== role.dollId || mount.mountEpoch !== Number(row.mount_epoch)) {
      return { ok: false, code: 'MOUNT_EPOCH_MISMATCH', error: 'Mounted Doll or mountEpoch changed since callback issue.' };
    }

    const nowIso = new Date().toISOString();
    const res = db
      .prepare('UPDATE doll_bot_approval_callbacks SET consumed_at = ? WHERE token_hash = ? AND consumed_at IS NULL')
      .run(nowIso, tokenHash);
    if (res.changes === 0) {
      return { ok: false, code: 'CALLBACK_ALREADY_CONSUMED', error: 'Approval callback token was already consumed.' };
    }

    return {
      ok: true,
      gateId: String(row.gate_id),
      runId: String(row.run_id),
      botId: role.botId,
      connectionId: binding.connectionId,
      audienceKind: role.audienceKind,
      targetId: String(row.target_id),
      actorId: incoming.verifiedActorId,
      decision: row.decision as VerifiedApprovalCallback['decision'],
      mountEpoch: mount.mountEpoch,
      roleRevision: role.roleRevision,
    };
  }

  private recordReceipt(
    db: Database.Database,
    entry: {
      incoming: IncomingRoleEnvelope;
      sessionKey: string;
      botId: string;
      dollId: string;
      mountEpoch: number;
      roleRevision: number;
      status: 'completed' | 'blocked';
      replyText?: string;
      errorCode?: string;
    }
  ): void {
    db.prepare(`
      INSERT OR IGNORE INTO doll_bot_inbound_receipts (
        connection_id, installation_id, provider_event_id, session_key,
        bot_id, doll_id, mount_epoch, role_revision, status, reply_text, error_code, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      entry.incoming.connectionId,
      entry.incoming.installationId,
      entry.incoming.providerEventId,
      entry.sessionKey,
      entry.botId,
      entry.dollId,
      entry.mountEpoch,
      entry.roleRevision,
      entry.status,
      entry.replyText ?? null,
      entry.errorCode ?? null,
      new Date().toISOString()
    );
  }
}
