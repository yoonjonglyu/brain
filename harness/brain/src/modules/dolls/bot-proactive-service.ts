// src/modules/dolls/bot-proactive-service.ts
// Dolls R6 (Bounded Proactivity): central intention delegation, owner opt-in per-role proactive policy,
// quiet hours & cooldown enforcement, durable outbox with uncertain-outcome fencing & manual reconciliation,
// privacy-safe audit trail, and structured cross-role handoff guard (T13).

import type Database from 'better-sqlite3';
import type { DollStore } from './doll-store.js';
import type { BotRoleService } from './bot-role-service.js';
import type { BotBudgetLedger } from './bot-budget-ledger.js';
import {
  BotConnectionRegistry,
  isBotMultiRoleFeatureEnabled,
} from './bot-connection-registry.js';
import { isInQuietHours } from './heartbeat-engine.js';

export function isBotProactiveFeatureEnabled(override?: boolean): boolean {
  if (typeof override === 'boolean') return override;
  if (!isBotMultiRoleFeatureEnabled()) return false;
  return String(process.env.BRAIN_DOLL_BOT_PROACTIVE_ENABLED || '').trim().toLowerCase() === 'true';
}

export type BotProactiveOutboxStatus =
  | 'queued'
  | 'running'
  | 'sent'
  | 'confirmed'
  | 'failed'
  | 'uncertain'
  | 'blocked'
  | 'reconciled_rejected';

export interface BotProactivePolicy {
  botId: string;
  dollId: string;
  enabled: boolean;
  quietHours: { start: number; end: number };
  timezone: string;
  cooldownMs: number;
  maxDailyProactive: number;
  allowedProactiveTargets: string[];
  updatedAt: string;
}

export interface UpdateBotProactivePolicyInput {
  enabled?: boolean;
  quietHours?: { start: number; end: number };
  timezone?: string;
  cooldownMs?: number;
  maxDailyProactive?: number;
  allowedProactiveTargets?: string[];
}

export interface BotProactiveOutboxEntry {
  operationKey: string;
  intentionId: string;
  dollId: string;
  mountEpoch: number;
  botId: string;
  roleRevision: number;
  connectionId: string;
  targetId: string;
  threadId: string | null;
  message: string;
  status: BotProactiveOutboxStatus;
  providerMessageId: string | null;
  attemptCount: number;
  errorCode: string | null;
  errorDetail: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BotProactiveAuditRecord {
  id: number;
  operationKey: string;
  intentionId: string;
  dollId: string;
  mountEpoch: number;
  botId: string;
  roleRevision: number;
  connectionId: string;
  action: string;
  reasonCode: string | null;
  createdAt: string;
}

export interface DispatchProactiveIntentionInput {
  operationKey: string;
  intentionId: string;
  botId: string;
  connectionId: string;
  targetId: string;
  threadId?: string;
  message: string;
  estimatedTokens?: number;
  estimatedCostUsd?: number;
}

export interface DispatchProactiveResult {
  ok: boolean;
  deduplicated: boolean;
  status: BotProactiveOutboxStatus;
  operationKey: string;
  providerMessageId?: string | null;
  code?: string;
  error?: string;
  entry?: BotProactiveOutboxEntry | null;
}

export interface RoleHandoffRequest {
  sourceBotId: string;
  targetBotId: string;
  originRunId: string;
  goal: string;
  approvedEvidenceRefs: string[];
  hopCount: number;
  maxHops?: number;
  ownerApproved: boolean;
  expiresAt: string;
}

export interface RoleHandoffValidationResult {
  ok: boolean;
  code?: string;
  error?: string;
}

const DEFAULT_COOLDOWN_MS = 30 * 60_000;
const DEFAULT_MAX_DAILY_PROACTIVE = 5;

function parseStringArray(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((v) => String(v).trim()).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export function ensureBotProactiveTables(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS doll_bot_proactive_policies (
      bot_id TEXT PRIMARY KEY,
      doll_id TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 0,
      quiet_hours_start INTEGER NOT NULL DEFAULT 23,
      quiet_hours_end INTEGER NOT NULL DEFAULT 8,
      timezone TEXT NOT NULL DEFAULT 'Asia/Seoul',
      cooldown_ms INTEGER NOT NULL DEFAULT 1800000,
      max_daily_proactive INTEGER NOT NULL DEFAULT 5,
      allowed_proactive_targets_json TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS doll_bot_proactive_outbox (
      operation_key TEXT PRIMARY KEY,
      intention_id TEXT NOT NULL,
      doll_id TEXT NOT NULL,
      mount_epoch INTEGER NOT NULL,
      bot_id TEXT NOT NULL,
      role_revision INTEGER NOT NULL,
      connection_id TEXT NOT NULL,
      target_id TEXT NOT NULL,
      thread_id TEXT,
      message TEXT NOT NULL,
      status TEXT NOT NULL,
      provider_message_id TEXT,
      attempt_count INTEGER NOT NULL DEFAULT 0,
      error_code TEXT,
      error_detail TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_doll_bot_proactive_outbox_scope
      ON doll_bot_proactive_outbox(bot_id, connection_id, target_id, status, updated_at DESC);

    CREATE TABLE IF NOT EXISTS doll_bot_proactive_audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      operation_key TEXT NOT NULL,
      intention_id TEXT NOT NULL,
      doll_id TEXT NOT NULL,
      mount_epoch INTEGER NOT NULL,
      bot_id TEXT NOT NULL,
      role_revision INTEGER NOT NULL,
      connection_id TEXT NOT NULL,
      action TEXT NOT NULL,
      reason_code TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_doll_bot_proactive_audit_time
      ON doll_bot_proactive_audit(doll_id, id DESC);
  `);
}

function mapPolicyRow(row: any): BotProactivePolicy {
  return {
    botId: String(row.bot_id),
    dollId: String(row.doll_id),
    enabled: Boolean(row.enabled),
    quietHours: {
      start: Number(row.quiet_hours_start ?? 23),
      end: Number(row.quiet_hours_end ?? 8),
    },
    timezone: String(row.timezone || 'Asia/Seoul'),
    cooldownMs: Number(row.cooldown_ms ?? DEFAULT_COOLDOWN_MS),
    maxDailyProactive: Number(row.max_daily_proactive ?? DEFAULT_MAX_DAILY_PROACTIVE),
    allowedProactiveTargets: parseStringArray(row.allowed_proactive_targets_json),
    updatedAt: String(row.updated_at || ''),
  };
}

function mapOutboxRow(row: any): BotProactiveOutboxEntry {
  return {
    operationKey: String(row.operation_key),
    intentionId: String(row.intention_id),
    dollId: String(row.doll_id),
    mountEpoch: Number(row.mount_epoch || 0),
    botId: String(row.bot_id),
    roleRevision: Number(row.role_revision || 0),
    connectionId: String(row.connection_id),
    targetId: String(row.target_id),
    threadId: row.thread_id ? String(row.thread_id) : null,
    message: String(row.message),
    status: row.status as BotProactiveOutboxStatus,
    providerMessageId: row.provider_message_id ? String(row.provider_message_id) : null,
    attemptCount: Number(row.attempt_count || 0),
    errorCode: row.error_code ? String(row.error_code) : null,
    errorDetail: row.error_detail ? String(row.error_detail) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapAuditRow(row: any): BotProactiveAuditRecord {
  return {
    id: Number(row.id),
    operationKey: String(row.operation_key),
    intentionId: String(row.intention_id),
    dollId: String(row.doll_id),
    mountEpoch: Number(row.mount_epoch || 0),
    botId: String(row.bot_id),
    roleRevision: Number(row.role_revision || 0),
    connectionId: String(row.connection_id),
    action: String(row.action),
    reasonCode: row.reason_code ? String(row.reason_code) : null,
    createdAt: String(row.created_at),
  };
}

function isUncertainDeliveryError(err: any): boolean {
  if (!err) return false;
  if (err.uncertain === true) return true;
  const code = String(err.code || '').toUpperCase();
  if (['ETIMEDOUT', 'ECONNRESET', 'EPIPE', 'UND_ERR_HEADERS_TIMEOUT', 'ACK_LOST', 'UNCERTAIN_DELIVERY'].includes(code)) {
    return true;
  }
  const msg = String(err.message || '');
  return /timeout|timed out|socket hang up|ack lost|econnreset|uncertain/i.test(msg);
}

export class BotProactiveService {
  private readonly dollStore: DollStore;
  private readonly roleService: BotRoleService;
  private readonly budgetLedger: BotBudgetLedger;
  private readonly registry: BotConnectionRegistry;
  private initialized = false;

  constructor(
    dollStore: DollStore,
    roleService: BotRoleService,
    budgetLedger: BotBudgetLedger,
    registry: BotConnectionRegistry
  ) {
    this.dollStore = dollStore;
    this.roleService = roleService;
    this.budgetLedger = budgetLedger;
    this.registry = registry;
  }

  private ensureDb(): Database.Database {
    const db = this.dollStore.getSharedDb();
    if (!this.initialized) {
      ensureBotProactiveTables(db);
      this.initialized = true;
    }
    return db;
  }

  private appendAudit(
    db: Database.Database,
    rec: Omit<BotProactiveAuditRecord, 'id' | 'createdAt'>,
    nowIso: string
  ): void {
    db.prepare(`
      INSERT INTO doll_bot_proactive_audit (
        operation_key, intention_id, doll_id, mount_epoch, bot_id, role_revision,
        connection_id, action, reason_code, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      rec.operationKey,
      rec.intentionId,
      rec.dollId,
      rec.mountEpoch,
      rec.botId,
      rec.roleRevision,
      rec.connectionId,
      rec.action,
      rec.reasonCode ?? null,
      nowIso
    );
  }

  public getPolicy(botId: string, dollId = ''): BotProactivePolicy {
    const db = this.ensureDb();
    const row = db
      .prepare('SELECT * FROM doll_bot_proactive_policies WHERE bot_id = ? LIMIT 1')
      .get(String(botId || '').trim());
    if (row) return mapPolicyRow(row);
    return {
      botId: String(botId || '').trim(),
      dollId: String(dollId || '').trim(),
      enabled: false,
      quietHours: { start: 23, end: 8 },
      timezone: 'Asia/Seoul',
      cooldownMs: DEFAULT_COOLDOWN_MS,
      maxDailyProactive: DEFAULT_MAX_DAILY_PROACTIVE,
      allowedProactiveTargets: [],
      updatedAt: '',
    };
  }

  public setPolicy(botId: string, patch: UpdateBotProactivePolicyInput): BotProactivePolicy {
    const role = this.roleService.getRole(botId);
    if (!role) {
      const err: any = new Error(`BotRole '${botId}' not found.`);
      err.code = 'ROLE_NOT_FOUND';
      throw err;
    }
    const db = this.ensureDb();
    const current = this.getPolicy(role.botId, role.dollId);
    const nextEnabled = typeof patch.enabled === 'boolean' ? patch.enabled : current.enabled;
    const nextQuietStart =
      typeof patch.quietHours?.start === 'number' && Number.isFinite(patch.quietHours.start)
        ? Math.max(0, Math.min(23, Math.floor(patch.quietHours.start)))
        : current.quietHours.start;
    const nextQuietEnd =
      typeof patch.quietHours?.end === 'number' && Number.isFinite(patch.quietHours.end)
        ? Math.max(0, Math.min(23, Math.floor(patch.quietHours.end)))
        : current.quietHours.end;
    const nextTz = patch.timezone ? String(patch.timezone).trim() : current.timezone;
    const nextCooldown =
      typeof patch.cooldownMs === 'number' && Number.isFinite(patch.cooldownMs) && patch.cooldownMs >= 0
        ? Math.floor(patch.cooldownMs)
        : current.cooldownMs;
    const nextMaxDaily =
      typeof patch.maxDailyProactive === 'number' && Number.isFinite(patch.maxDailyProactive) && patch.maxDailyProactive >= 0
        ? Math.floor(patch.maxDailyProactive)
        : current.maxDailyProactive;
    const nextTargets =
      Array.isArray(patch.allowedProactiveTargets)
        ? Array.from(new Set(patch.allowedProactiveTargets.map((t) => String(t).trim()).filter(Boolean))).sort()
        : current.allowedProactiveTargets;
    const nowIso = new Date().toISOString();

    db.prepare(`
      INSERT INTO doll_bot_proactive_policies (
        bot_id, doll_id, enabled, quiet_hours_start, quiet_hours_end, timezone,
        cooldown_ms, max_daily_proactive, allowed_proactive_targets_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(bot_id) DO UPDATE SET
        doll_id = excluded.doll_id,
        enabled = excluded.enabled,
        quiet_hours_start = excluded.quiet_hours_start,
        quiet_hours_end = excluded.quiet_hours_end,
        timezone = excluded.timezone,
        cooldown_ms = excluded.cooldown_ms,
        max_daily_proactive = excluded.max_daily_proactive,
        allowed_proactive_targets_json = excluded.allowed_proactive_targets_json,
        updated_at = excluded.updated_at
    `).run(
      role.botId,
      role.dollId,
      nextEnabled ? 1 : 0,
      nextQuietStart,
      nextQuietEnd,
      nextTz,
      nextCooldown,
      nextMaxDaily,
      JSON.stringify(nextTargets),
      nowIso
    );

    return this.getPolicy(role.botId, role.dollId);
  }

  public getOutboxEntry(operationKey: string): BotProactiveOutboxEntry | null {
    const db = this.ensureDb();
    const row = db
      .prepare('SELECT * FROM doll_bot_proactive_outbox WHERE operation_key = ? LIMIT 1')
      .get(String(operationKey || '').trim());
    return row ? mapOutboxRow(row) : null;
  }

  public listOutbox(filter?: { dollId?: string; botId?: string; status?: BotProactiveOutboxStatus; limit?: number }): BotProactiveOutboxEntry[] {
    const db = this.ensureDb();
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (filter?.dollId) {
      clauses.push('doll_id = ?');
      params.push(filter.dollId);
    }
    if (filter?.botId) {
      clauses.push('bot_id = ?');
      params.push(filter.botId);
    }
    if (filter?.status) {
      clauses.push('status = ?');
      params.push(filter.status);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.max(1, Math.min(200, Number(filter?.limit ?? 50)));
    const rows = db
      .prepare(`SELECT * FROM doll_bot_proactive_outbox ${where} ORDER BY updated_at DESC LIMIT ?`)
      .all(...params, limit);
    return rows.map(mapOutboxRow);
  }

  public listAudit(dollId: string, limit = 50): BotProactiveAuditRecord[] {
    const db = this.ensureDb();
    const rows = db
      .prepare('SELECT * FROM doll_bot_proactive_audit WHERE doll_id = ? ORDER BY id DESC LIMIT ?')
      .all(String(dollId || '').trim(), Math.max(1, Math.min(200, limit)));
    return rows.map(mapAuditRow);
  }

  public reconcileOutbox(
    operationKey: string,
    targetStatus: 'confirmed' | 'reconciled_rejected',
    detail?: { providerMessageId?: string | null; reason?: string | null }
  ): { updated: boolean; entry: BotProactiveOutboxEntry | null } {
    const db = this.ensureDb();
    const existing = this.getOutboxEntry(operationKey);
    if (!existing) return { updated: false, entry: null };
    if (existing.status !== 'uncertain' && existing.status !== 'sent' && existing.status !== 'queued') {
      return { updated: false, entry: existing };
    }
    const nowIso = new Date().toISOString();
    db.prepare(`
      UPDATE doll_bot_proactive_outbox
      SET status = ?,
          provider_message_id = COALESCE(?, provider_message_id),
          error_code = ?,
          error_detail = ?,
          updated_at = ?
      WHERE operation_key = ?
    `).run(
      targetStatus,
      detail?.providerMessageId ?? null,
      targetStatus === 'confirmed' ? null : 'RECONCILED_REJECTED',
      detail?.reason ? String(detail.reason).slice(0, 240) : null,
      nowIso,
      existing.operationKey
    );

    this.appendAudit(
      db,
      {
        operationKey: existing.operationKey,
        intentionId: existing.intentionId,
        dollId: existing.dollId,
        mountEpoch: existing.mountEpoch,
        botId: existing.botId,
        roleRevision: existing.roleRevision,
        connectionId: existing.connectionId,
        action: 'reconciled',
        reasonCode: targetStatus.toUpperCase(),
      },
      nowIso
    );

    return { updated: true, entry: this.getOutboxEntry(existing.operationKey) };
  }

  /**
   * Structured Bot-to-Bot handoff validator (T13):
   * Blocks self-loops, hop-limit overflow, expired handoffs, missing owner approval, or inactive roles.
   */
  public validateRoleHandoff(req: RoleHandoffRequest, now = new Date()): RoleHandoffValidationResult {
    if (!req.sourceBotId || !req.targetBotId || !req.originRunId || !req.goal.trim()) {
      return { ok: false, code: 'INVALID_HANDOFF_INPUT', error: 'sourceBotId, targetBotId, originRunId, and goal are required.' };
    }
    if (req.sourceBotId === req.targetBotId) {
      return { ok: false, code: 'HANDOFF_SELF_LOOP', error: 'Bot cannot hand off to itself.' };
    }
    const maxHops = Math.max(1, Math.min(3, Number(req.maxHops ?? 2)));
    if (req.hopCount >= maxHops) {
      return { ok: false, code: 'HANDOFF_HOP_LIMIT_EXCEEDED', error: `Handoff hop count (${req.hopCount}) reached cap (${maxHops}).` };
    }
    if (Date.parse(req.expiresAt) <= now.getTime()) {
      return { ok: false, code: 'HANDOFF_EXPIRED', error: 'Handoff request has expired.' };
    }
    if (!req.ownerApproved) {
      return { ok: false, code: 'HANDOFF_APPROVAL_REQUIRED', error: 'Cross-role data handoff requires explicit approval.' };
    }
    const source = this.roleService.getRole(req.sourceBotId);
    const target = this.roleService.getRole(req.targetBotId);
    if (!source || source.status !== 'active' || !target || target.status !== 'active') {
      return { ok: false, code: 'HANDOFF_ROLE_INACTIVE', error: 'Both source and target BotRoles must be active.' };
    }
    if (source.dollId !== target.dollId) {
      return { ok: false, code: 'HANDOFF_DOLL_MISMATCH', error: 'Handoff roles must belong to the same mounted Doll.' };
    }
    return { ok: true };
  }

  /**
   * Central-intention delegated bounded proactive dispatch:
   * Enforces opt-in, quiet hours, cooldown, revoke/mount checks, uncertain fencing,
   * dual budget reservation, and pinned connectionId delivery (zero silent fallback).
   */
  public async dispatchProactiveIntention(
    input: DispatchProactiveIntentionInput,
    opts: {
      proactiveEnabled?: boolean;
      now?: Date;
    } = {}
  ): Promise<DispatchProactiveResult> {
    const now = opts.now instanceof Date ? opts.now : new Date();
    const nowIso = now.toISOString();
    const opKey = String(input.operationKey || '').trim();
    const intentionId = String(input.intentionId || '').trim();
    if (!opKey || !intentionId || !input.message.trim()) {
      return {
        ok: false,
        deduplicated: false,
        status: 'blocked',
        operationKey: opKey,
        code: 'INVALID_INPUT',
        error: 'operationKey, intentionId, and non-empty message are required.',
      };
    }

    if (!isBotProactiveFeatureEnabled(opts.proactiveEnabled)) {
      return {
        ok: false,
        deduplicated: false,
        status: 'blocked',
        operationKey: opKey,
        code: 'PROACTIVE_FEATURE_DISABLED',
        error: 'Bot role proactive dispatch is disabled.',
      };
    }

    const db = this.ensureDb();

    // 1. Idempotent operationKey dedup + uncertain lock (T06)
    const existing = this.getOutboxEntry(opKey);
    if (existing) {
      if (existing.status === 'sent' || existing.status === 'confirmed') {
        return {
          ok: true,
          deduplicated: true,
          status: existing.status,
          operationKey: opKey,
          providerMessageId: existing.providerMessageId,
          entry: existing,
        };
      }
      if (existing.status === 'uncertain') {
        return {
          ok: false,
          deduplicated: true,
          status: 'uncertain',
          operationKey: opKey,
          code: 'OUTBOX_UNCERTAIN_LOCKED',
          error: 'Operation outcome is uncertain; automatic retry is forbidden until manually reconciled.',
          entry: existing,
        };
      }
    }

    // 2. Live role, binding, mount & owner opt-in policy checks (fail-closed)
    const role = this.roleService.getRole(input.botId);
    const binding = this.roleService.roleStore.getBinding(input.connectionId);
    const mount = this.dollStore.getMountState();
    const mountedGenome = this.dollStore.getMountedDoll();

    const block = (code: string, error: string): DispatchProactiveResult => {
      this.appendAudit(
        db,
        {
          operationKey: opKey,
          intentionId,
          dollId: role?.dollId || mountedGenome?.id || 'unknown',
          mountEpoch: mount.mountEpoch,
          botId: input.botId,
          roleRevision: role?.roleRevision ?? 0,
          connectionId: input.connectionId,
          action: 'blocked',
          reasonCode: code,
        },
        nowIso
      );
      return { ok: false, deduplicated: false, status: 'blocked', operationKey: opKey, code, error };
    };

    if (!role || role.status !== 'active') {
      return block('ROLE_NOT_ACTIVE', `BotRole '${input.botId}' is not active.`);
    }
    if (!binding || binding.status !== 'verified' || binding.botId !== role.botId) {
      return block('BINDING_NOT_VERIFIED', `ChannelBinding '${input.connectionId}' is revoked or not verified.`);
    }
    if (mount.ambiguous || !mountedGenome || mountedGenome.id !== role.dollId) {
      return block('DOLL_MOUNT_MISMATCH', 'Mounted Doll does not unambiguously match BotRole.');
    }

    const policy = this.getPolicy(role.botId, role.dollId);
    if (!policy.enabled) {
      return block('PROACTIVE_OPT_IN_REQUIRED', `Owner has not enabled proactive dispatch for BotRole '${role.botId}'.`);
    }
    if (
      !policy.allowedProactiveTargets.includes(input.targetId) ||
      !binding.allowedTargetIds.includes(input.targetId)
    ) {
      return block('PROACTIVE_TARGET_NOT_ALLOWLISTED', `Target '${input.targetId}' is not allowlisted for proactive send.`);
    }

    // 3. Quiet hours (both Doll global quiet hours AND role-specific quiet hours)
    if (
      isInQuietHours(
        now,
        mountedGenome.autonomy.quietHours,
        mountedGenome.autonomy.timezone,
        mountedGenome.autonomy.quietHoursEnabled === true
      ) ||
      isInQuietHours(now, policy.quietHours, policy.timezone)
    ) {
      return block('QUIET_HOURS_ACTIVE', 'Proactive dispatch blocked during quiet hours.');
    }

    // 4. Uncertain fence on same (botId, connectionId, targetId)
    const unresolvedUncertain = db
      .prepare(
        "SELECT operation_key FROM doll_bot_proactive_outbox WHERE bot_id = ? AND connection_id = ? AND target_id = ? AND status = 'uncertain' LIMIT 1"
      )
      .get(role.botId, binding.connectionId, input.targetId);
    if (unresolvedUncertain) {
      return block('UNRESOLVED_UNCERTAIN_OUTBOX', 'A prior proactive send to this target is still uncertain; reconcile before sending again.');
    }

    // 5. Cooldown & daily proactive cap
    if (policy.cooldownMs > 0) {
      const lastSent = db
        .prepare(
          "SELECT updated_at FROM doll_bot_proactive_outbox WHERE bot_id = ? AND connection_id = ? AND target_id = ? AND status IN ('sent', 'confirmed') ORDER BY updated_at DESC LIMIT 1"
        )
        .get(role.botId, binding.connectionId, input.targetId) as { updated_at: string } | undefined;
      if (lastSent) {
        const elapsed = now.getTime() - Date.parse(lastSent.updated_at);
        if (Number.isFinite(elapsed) && elapsed < policy.cooldownMs) {
          return block('COOLDOWN_ACTIVE', `Proactive cooldown active (${Math.ceil((policy.cooldownMs - elapsed) / 1000)}s remaining).`);
        }
      }
    }

    const dayPrefix = nowIso.slice(0, 10);
    const dailyRow = db
      .prepare(
        "SELECT COUNT(*) as cnt FROM doll_bot_proactive_outbox WHERE bot_id = ? AND status IN ('sent', 'confirmed', 'uncertain') AND substr(created_at, 1, 10) = ?"
      )
      .get(role.botId, dayPrefix) as { cnt: number };
    if (Number(dailyRow?.cnt || 0) >= policy.maxDailyProactive) {
      return block('PROACTIVE_DAILY_CAP_EXCEEDED', `Role proactive daily cap (${policy.maxDailyProactive}) reached.`);
    }

    // 6. Dual global + per-role budget reservation
    const reservationId = `proactive:${opKey}`;
    const resv = this.budgetLedger.reserve({
      reservationId,
      dollId: role.dollId,
      botId: role.botId,
      estimatedTokens: input.estimatedTokens ?? 500,
      estimatedCostUsd: input.estimatedCostUsd ?? 0.005,
      usageDateKey: dayPrefix,
    });
    if (!resv.ok) {
      return block(resv.code, resv.error);
    }

    // 7. Create/update durable outbox entry as 'running' before external side effect
    const nextAttempt = (existing?.attemptCount ?? 0) + 1;
    db.prepare(`
      INSERT INTO doll_bot_proactive_outbox (
        operation_key, intention_id, doll_id, mount_epoch, bot_id, role_revision,
        connection_id, target_id, thread_id, message, status, provider_message_id,
        attempt_count, error_code, error_detail, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'running', NULL, ?, NULL, NULL, ?, ?)
      ON CONFLICT(operation_key) DO UPDATE SET
        status = 'running',
        attempt_count = excluded.attempt_count,
        error_code = NULL,
        error_detail = NULL,
        updated_at = excluded.updated_at
    `).run(
      opKey,
      intentionId,
      role.dollId,
      mount.mountEpoch,
      role.botId,
      role.roleRevision,
      binding.connectionId,
      input.targetId,
      input.threadId ?? null,
      input.message,
      nextAttempt,
      nowIso,
      nowIso
    );

    // 8. Deliver strictly via pinned connectionId (never silent fallback)
    const delivery = await this.registry.deliverPinnedProactive(
      binding.connectionId,
      input.targetId,
      input.message,
      { threadId: input.threadId, nowMs: now.getTime() }
    );

    if (delivery.ok) {
      db.prepare(`
        UPDATE doll_bot_proactive_outbox
        SET status = 'sent', provider_message_id = ?, error_code = NULL, error_detail = NULL, updated_at = ?
        WHERE operation_key = ?
      `).run(delivery.providerMessageId ?? null, nowIso, opKey);

      this.budgetLedger.settle(reservationId, {
        actualTokens: input.estimatedTokens ?? 500,
        actualCostUsd: input.estimatedCostUsd ?? 0.005,
      });

      this.appendAudit(
        db,
        {
          operationKey: opKey,
          intentionId,
          dollId: role.dollId,
          mountEpoch: mount.mountEpoch,
          botId: role.botId,
          roleRevision: role.roleRevision,
          connectionId: binding.connectionId,
          action: 'sent',
          reasonCode: null,
        },
        nowIso
      );

      const entry = this.getOutboxEntry(opKey);
      return {
        ok: true,
        deduplicated: false,
        status: 'sent',
        operationKey: opKey,
        providerMessageId: delivery.providerMessageId ?? null,
        entry,
      };
    }

    const isUncertain = delivery.uncertain || isUncertainDeliveryError(delivery.rawError);
    const nextStatus: BotProactiveOutboxStatus = isUncertain ? 'uncertain' : 'failed';
    const errCode = delivery.code || (isUncertain ? 'UNCERTAIN_DELIVERY' : 'PROVIDER_SEND_FAILED');
    const errDetail = String(delivery.error || 'Proactive delivery failed.').slice(0, 240);

    db.prepare(`
      UPDATE doll_bot_proactive_outbox
      SET status = ?, error_code = ?, error_detail = ?, updated_at = ?
      WHERE operation_key = ?
    `).run(nextStatus, errCode, errDetail, nowIso, opKey);

    if (isUncertain) {
      // Uncertain external send still retains budget settlement (unobserved cost) rather than releasing
      this.budgetLedger.settle(reservationId, { actualTokens: null, actualCostUsd: null });
    } else {
      this.budgetLedger.release(reservationId);
    }

    this.appendAudit(
      db,
      {
        operationKey: opKey,
        intentionId,
        dollId: role.dollId,
        mountEpoch: mount.mountEpoch,
        botId: role.botId,
        roleRevision: role.roleRevision,
        connectionId: binding.connectionId,
        action: isUncertain ? 'uncertain' : 'failed',
        reasonCode: errCode,
      },
      nowIso
    );

    return {
      ok: false,
      deduplicated: false,
      status: nextStatus,
      operationKey: opKey,
      code: errCode,
      error: errDetail,
      entry: this.getOutboxEntry(opKey),
    };
  }
}
