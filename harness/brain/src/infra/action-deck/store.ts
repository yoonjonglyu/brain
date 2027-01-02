// src/infra/action-deck/store.ts
// SQLite WAL persistence for Brain Action Deck (lazy-init, atomic claim/fencing, strict canonical SHA-256).

import crypto from 'crypto';
import path from 'path';
import PATHS from '../paths.js';
import { canonicalJson } from '../canonical-json.js';
import { createSqliteDatabase, safeCloseDatabase, type SqliteDatabase } from '../sqlite.js';
import {
  claimAwaitingApprovalRow,
  computeTokenSha256,
  createTicketRow,
  deleteProfileRow,
  deleteSequenceRow,
  ensureActionDeckSchema,
  getProfileRow,
  getSequenceRow,
  getTicketRowByToken,
  listProfileRows,
  listSequenceRows,
  pruneExpiredTicketRows,
  reconcileUncertainInvocationRow,
  recoverInterruptedInvocationRows,
  rejectAwaitingApprovalRow,
  requestCancelInvocationRow,
  revokeTicketRow,
  revokeTicketsForActionRows,
  updateTicketMessageRefRow,
  upsertProfileRow,
  upsertSequenceRow,
} from './store-extended.js';
import type {
  DeckActionDefinition,
  DeckActionDisplay,
  DeckActionState,
  DeckApprovalMode,
  DeckBinding,
  DeckErrorCode,
  DeckExecutionKind,
  DeckInvocationRecord,
  DeckInvocationStatus,
  DeckProfile,
  DeckRole,
  DeckSequenceDefinition,
  DeckSequenceStep,
  DeckTicketRecord,
  DeckTransport,
} from '../../kernel/contracts/action-deck.js';

export { computeTokenSha256 };

export function computeCanonicalSha256(value: unknown): string {
  return crypto.createHash('sha256').update(canonicalJson(value)).digest('hex');
}

export interface CreateDeckActionRowInput {
  id: string;
  slug: string;
  ownerId: string;
  display: DeckActionDisplay;
  executionKind: DeckExecutionKind;
  handlerId: string;
  handlerVersion: string;
  input: Record<string, unknown>;
  workspaceId?: string;
  resourceKeys: readonly string[];
  accessPolicyId: string;
  approvalMode: DeckApprovalMode;
  timeoutMs: number;
  state: DeckActionState;
}

export interface UpdateDeckActionSemanticsInput {
  display?: DeckActionDisplay;
  handlerId?: string;
  handlerVersion?: string;
  input?: Record<string, unknown>;
  workspaceId?: string;
  resourceKeys?: readonly string[];
  accessPolicyId?: string;
  approvalMode?: DeckApprovalMode;
  timeoutMs?: number;
}

export interface ReserveInvocationInput {
  invocationId: string;
  actionIdOrSlug: string;
  expectedRevision?: number;
  ownerId: string;
  actorId: string;
  transport: DeckTransport;
  installationId?: string;
  eventKey?: string;
  clientIdempotencyKey?: string;
  requestFingerprint: string;
  exclusiveResourceLock?: boolean;
  initialStatus: 'executing' | 'awaiting_approval';
  initialErrorCode?: DeckErrorCode;
  initialSummary?: string;
  toolJournalRef?: string;
}

export type ReserveInvocationResult =
  | { ok: true; record: DeckInvocationRecord; action: DeckActionDefinition; deduped: boolean }
  | { ok: false; errorCode: DeckErrorCode; message: string; existing?: DeckInvocationRecord };

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export class ActionDeckStore {
  private db: SqliteDatabase | null = null;
  private readonly dbPath: string;

  constructor(customDbPath?: string) {
    this.dbPath = customDbPath || path.join(PATHS.data, 'action_deck.db');
  }

  public getDbPath(): string {
    return this.dbPath;
  }

  private ensureDb(): SqliteDatabase {
    if (!this.db || (this.db as any).open === false) {
      this.db = createSqliteDatabase(this.dbPath, { foreignKeys: true });
      ensureActionDeckSchema(this.db);
    }
    return this.db;
  }

  public close(): void {
    safeCloseDatabase(this.db, 'ActionDeckStore');
    this.db = null;
  }

  private mapActionRow(row: any): DeckActionDefinition {
    return {
      id: String(row.id),
      slug: String(row.slug),
      revision: Number(row.revision),
      presentationRevision: Number(row.presentation_revision ?? 1),
      ownerId: String(row.owner_id),
      display: parseJsonSafe<DeckActionDisplay>(row.display_json, { label: String(row.slug) }),
      executionKind: row.execution_kind as DeckExecutionKind,
      handlerId: String(row.handler_id),
      handlerVersion: String(row.handler_version),
      input: parseJsonSafe<Record<string, unknown>>(row.input_json, {}),
      ...(row.workspace_id ? { workspaceId: String(row.workspace_id) } : {}),
      resourceKeys: parseJsonSafe<string[]>(row.resource_keys_json, []),
      accessPolicyId: String(row.access_policy_id),
      approvalMode: row.approval_mode as DeckApprovalMode,
      timeoutMs: Number(row.timeout_ms),
      state: row.state as DeckActionState,
      definitionHash: String(row.definition_hash),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      ...(row.revoked_at ? { revokedAt: String(row.revoked_at) } : {}),
    };
  }

  private mapInvocationRow(row: any, deduped: boolean = false): DeckInvocationRecord {
    return {
      invocationId: String(row.invocation_id),
      actionId: String(row.action_id),
      actionSlug: String(row.action_slug),
      actionRevision: Number(row.action_revision),
      ownerId: String(row.owner_id),
      actorId: String(row.actor_id),
      transport: row.transport as DeckTransport,
      ...(row.installation_id ? { installationId: String(row.installation_id) } : {}),
      ...(row.event_key ? { eventKey: String(row.event_key) } : {}),
      ...(row.client_idempotency_key ? { clientIdempotencyKey: String(row.client_idempotency_key) } : {}),
      requestFingerprint: String(row.request_fingerprint),
      status: row.status as DeckInvocationStatus,
      ...(row.error_code ? { errorCode: row.error_code as DeckErrorCode } : {}),
      ...(row.summary != null ? { summary: String(row.summary) } : {}),
      ...(row.output_json ? { output: parseJsonSafe<Record<string, unknown>>(row.output_json, {}) } : {}),
      ...(row.tool_journal_ref ? { toolJournalRef: String(row.tool_journal_ref) } : {}),
      fenceToken: Number(row.fence_token),
      ...(deduped ? { deduped: true } : {}),
      createdAt: String(row.created_at),
      ...(row.settled_at ? { settledAt: String(row.settled_at) } : {}),
      ...(row.duration_ms != null ? { durationMs: Number(row.duration_ms) } : {}),
    };
  }

  public computeDefinitionHash(def: {
    id: string;
    revision: number;
    ownerId: string;
    executionKind: DeckExecutionKind;
    handlerId: string;
    handlerVersion: string;
    input: Record<string, unknown>;
    workspaceId?: string;
    resourceKeys: readonly string[];
    accessPolicyId: string;
    approvalMode: DeckApprovalMode;
    timeoutMs: number;
  }): string {
    return computeCanonicalSha256({
      id: def.id,
      revision: def.revision,
      ownerId: def.ownerId,
      executionKind: def.executionKind,
      handlerId: def.handlerId,
      handlerVersion: def.handlerVersion,
      input: def.input,
      workspaceId: def.workspaceId || null,
      resourceKeys: [...def.resourceKeys],
      accessPolicyId: def.accessPolicyId,
      approvalMode: def.approvalMode,
      timeoutMs: def.timeoutMs,
    });
  }

  public createAction(input: CreateDeckActionRowInput): DeckActionDefinition {
    const db = this.ensureDb();
    const now = new Date().toISOString();
    const existingById = db.prepare('SELECT id, state FROM deck_actions WHERE id = ?').get(input.id) as any;
    if (existingById) {
      const err: any = new Error(
        existingById.state === 'revoked'
          ? `Revoked action ID '${input.id}' cannot be reused.`
          : `Action ID '${input.id}' already exists.`
      );
      err.code = existingById.state === 'revoked' ? 'ACTION_ID_REUSE_FORBIDDEN' : 'REVISION_CONFLICT';
      throw err;
    }
    const existingBySlug = db.prepare('SELECT id, state FROM deck_actions WHERE slug = ?').get(input.slug) as any;
    if (existingBySlug) {
      const err: any = new Error(
        existingBySlug.state === 'revoked'
          ? `Revoked action slug '${input.slug}' cannot be reused.`
          : `Action slug '${input.slug}' already exists.`
      );
      err.code = existingBySlug.state === 'revoked' ? 'ACTION_ID_REUSE_FORBIDDEN' : 'REVISION_CONFLICT';
      throw err;
    }

    const definitionHash = this.computeDefinitionHash({
      id: input.id,
      revision: 1,
      ownerId: input.ownerId,
      executionKind: input.executionKind,
      handlerId: input.handlerId,
      handlerVersion: input.handlerVersion,
      input: input.input,
      workspaceId: input.workspaceId,
      resourceKeys: input.resourceKeys,
      accessPolicyId: input.accessPolicyId,
      approvalMode: input.approvalMode,
      timeoutMs: input.timeoutMs,
    });

    const tx = db.transaction(() => {
      db.prepare(`
        INSERT INTO deck_actions (
          id, slug, revision, presentation_revision, owner_id, display_json,
          execution_kind, handler_id, handler_version, input_json, workspace_id,
          resource_keys_json, access_policy_id, approval_mode, timeout_ms,
          state, definition_hash, created_at, updated_at
        ) VALUES (?, ?, 1, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        input.id,
        input.slug,
        input.ownerId,
        canonicalJson(input.display),
        input.executionKind,
        input.handlerId,
        input.handlerVersion,
        canonicalJson(input.input),
        input.workspaceId ?? null,
        canonicalJson([...input.resourceKeys]),
        input.accessPolicyId,
        input.approvalMode,
        input.timeoutMs,
        input.state,
        definitionHash,
        now,
        now
      );

      const created = this.getActionByIdOrSlug(input.id)!;
      db.prepare(`
        INSERT INTO deck_action_revisions (action_id, revision, definition_hash, snapshot_json, created_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(created.id, created.revision, created.definitionHash, canonicalJson(created), now);
      return created;
    });

    return tx();
  }

  public getActionByIdOrSlug(idOrSlug: string): DeckActionDefinition | null {
    const db = this.ensureDb();
    const row = db
      .prepare('SELECT * FROM deck_actions WHERE id = ? OR slug = ? LIMIT 1')
      .get(idOrSlug, idOrSlug);
    return row ? this.mapActionRow(row) : null;
  }

  public listActions(filter?: {
    ownerId?: string;
    state?: DeckActionState;
    includeRevoked?: boolean;
  }): DeckActionDefinition[] {
    const db = this.ensureDb();
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (filter?.ownerId) {
      clauses.push('owner_id = ?');
      params.push(filter.ownerId);
    }
    if (filter?.state) {
      clauses.push('state = ?');
      params.push(filter.state);
    } else if (!filter?.includeRevoked) {
      clauses.push("state != 'revoked'");
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = db.prepare(`SELECT * FROM deck_actions ${where} ORDER BY updated_at DESC, slug ASC`).all(...params);
    return rows.map((r) => this.mapActionRow(r));
  }

  public updateAction(
    idOrSlug: string,
    expectedRevision: number,
    patch: UpdateDeckActionSemanticsInput
  ): DeckActionDefinition {
    const db = this.ensureDb();
    const tx = db.transaction(() => {
      const current = this.getActionByIdOrSlug(idOrSlug);
      if (!current) {
        const err: any = new Error(`Action not found: ${idOrSlug}`);
        err.code = 'ACTION_NOT_FOUND';
        throw err;
      }
      if (current.state === 'revoked') {
        const err: any = new Error(`Cannot modify revoked action: ${current.slug}`);
        err.code = 'ACTION_REVOKED';
        throw err;
      }
      if (current.revision !== expectedRevision) {
        const err: any = new Error(`Revision conflict for ${current.slug}: expected ${expectedRevision}, actual ${current.revision}`);
        err.code = 'REVISION_CONFLICT';
        throw err;
      }

      const semanticsChanged =
        patch.handlerId !== undefined ||
        patch.handlerVersion !== undefined ||
        patch.input !== undefined ||
        patch.workspaceId !== undefined ||
        patch.resourceKeys !== undefined ||
        patch.accessPolicyId !== undefined ||
        patch.approvalMode !== undefined ||
        patch.timeoutMs !== undefined;

      const nextRevision = semanticsChanged ? current.revision + 1 : current.revision;
      const nextPresentationRevision = patch.display ? current.presentationRevision + 1 : current.presentationRevision;
      const nextState: DeckActionState = semanticsChanged ? 'draft' : current.state;

      const nextDisplay = patch.display ?? current.display;
      const nextHandlerId = patch.handlerId ?? current.handlerId;
      const nextHandlerVersion = patch.handlerVersion ?? current.handlerVersion;
      const nextInput = (patch.input ?? current.input) as Record<string, unknown>;
      const nextWorkspaceId = patch.workspaceId !== undefined ? patch.workspaceId : current.workspaceId;
      const nextResourceKeys = patch.resourceKeys ?? current.resourceKeys;
      const nextAccessPolicyId = patch.accessPolicyId ?? current.accessPolicyId;
      const nextApprovalMode = patch.approvalMode ?? current.approvalMode;
      const nextTimeoutMs = patch.timeoutMs ?? current.timeoutMs;
      const now = new Date().toISOString();

      const nextHash = this.computeDefinitionHash({
        id: current.id,
        revision: nextRevision,
        ownerId: current.ownerId,
        executionKind: current.executionKind,
        handlerId: nextHandlerId,
        handlerVersion: nextHandlerVersion,
        input: nextInput,
        workspaceId: nextWorkspaceId,
        resourceKeys: nextResourceKeys,
        accessPolicyId: nextAccessPolicyId,
        approvalMode: nextApprovalMode,
        timeoutMs: nextTimeoutMs,
      });

      db.prepare(`
        UPDATE deck_actions
        SET revision = ?,
            presentation_revision = ?,
            display_json = ?,
            handler_id = ?,
            handler_version = ?,
            input_json = ?,
            workspace_id = ?,
            resource_keys_json = ?,
            access_policy_id = ?,
            approval_mode = ?,
            timeout_ms = ?,
            state = ?,
            definition_hash = ?,
            updated_at = ?
        WHERE id = ? AND revision = ?
      `).run(
        nextRevision,
        nextPresentationRevision,
        canonicalJson(nextDisplay),
        nextHandlerId,
        nextHandlerVersion,
        canonicalJson(nextInput),
        nextWorkspaceId ?? null,
        canonicalJson([...nextResourceKeys]),
        nextAccessPolicyId,
        nextApprovalMode,
        nextTimeoutMs,
        nextState,
        nextHash,
        now,
        current.id,
        current.revision
      );

      if (semanticsChanged) {
        db.prepare('UPDATE deck_tickets SET revoked = 1 WHERE action_id = ?').run(current.id);
        const updated = this.getActionByIdOrSlug(current.id)!;
        db.prepare(`
          INSERT INTO deck_action_revisions (action_id, revision, definition_hash, snapshot_json, created_at)
          VALUES (?, ?, ?, ?, ?)
        `).run(updated.id, updated.revision, updated.definitionHash, canonicalJson(updated), now);
        return updated;
      }

      return this.getActionByIdOrSlug(current.id)!;
    });

    return tx();
  }

  public setActionState(idOrSlug: string, nextState: 'enabled' | 'disabled' | 'revoked'): DeckActionDefinition {
    const db = this.ensureDb();
    const tx = db.transaction(() => {
      const current = this.getActionByIdOrSlug(idOrSlug);
      if (!current) {
        const err: any = new Error(`Action not found: ${idOrSlug}`);
        err.code = 'ACTION_NOT_FOUND';
        throw err;
      }
      if (current.state === 'revoked') {
        const err: any = new Error(`Action '${current.slug}' is permanently revoked.`);
        err.code = 'ACTION_REVOKED';
        throw err;
      }
      const now = new Date().toISOString();
      const revokedAt = nextState === 'revoked' ? now : null;
      db.prepare(`
        UPDATE deck_actions
        SET state = ?,
            updated_at = ?,
            revoked_at = COALESCE(?, revoked_at)
        WHERE id = ?
      `).run(nextState, now, revokedAt, current.id);

      if (nextState === 'revoked' || nextState === 'disabled') {
        db.prepare('UPDATE deck_tickets SET revoked = 1 WHERE action_id = ?').run(current.id);
      }
      if (nextState === 'revoked') {
        db.prepare('DELETE FROM deck_tiles WHERE action_id = ?').run(current.id);
        db.prepare(`
          UPDATE deck_invocations
          SET status = 'cancelled', error_code = 'ACTION_REVOKED', summary = 'Cancelled due to action revocation.', settled_at = ?
          WHERE action_id = ? AND status IN ('queued', 'awaiting_approval')
        `).run(now, current.id);
      }
      return this.getActionByIdOrSlug(current.id)!;
    });

    return tx();
  }

  public deleteDraftAction(idOrSlug: string): boolean {
    const db = this.ensureDb();
    const tx = db.transaction(() => {
      const current = this.getActionByIdOrSlug(idOrSlug);
      if (!current) return false;
      if (current.state !== 'draft') {
        const err: any = new Error(`Only draft actions can be deleted; use revoke for '${current.slug}' (state=${current.state}).`);
        err.code = 'PERMISSION_DENIED';
        throw err;
      }
      const invCount = (db.prepare('SELECT COUNT(1) AS c FROM deck_invocations WHERE action_id = ?').get(current.id) as any)?.c || 0;
      if (invCount > 0) {
        const err: any = new Error(`Action '${current.slug}' has invocation history and cannot be deleted; revoke it instead.`);
        err.code = 'PERMISSION_DENIED';
        throw err;
      }
      db.prepare('DELETE FROM deck_action_revisions WHERE action_id = ?').run(current.id);
      db.prepare('DELETE FROM deck_actions WHERE id = ?').run(current.id);
      return true;
    });
    return tx();
  }

  public addBinding(binding: {
    id: string;
    profileId: string;
    actionId?: string;
    actorId: string;
    transport: DeckTransport;
    installationId?: string;
    channelId?: string;
    threadId?: string;
    allowedRole: DeckRole;
  }): DeckBinding {
    const db = this.ensureDb();
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO deck_bindings (
        id, profile_id, action_id, actor_id, transport, installation_id,
        channel_id, thread_id, allowed_role, enabled, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).run(
      binding.id,
      binding.profileId,
      binding.actionId ?? null,
      binding.actorId,
      binding.transport,
      binding.installationId ?? '',
      binding.channelId ?? '',
      binding.threadId ?? '',
      binding.allowedRole,
      now,
      now
    );
    return {
      ...binding,
      enabled: true,
      createdAt: now,
      updatedAt: now,
    };
  }

  public findMatchingBindings(params: {
    actorId: string;
    transport: DeckTransport;
    actionId?: string;
    installationId?: string;
    channelId?: string;
    threadId?: string;
  }): DeckBinding[] {
    const db = this.ensureDb();
    const rows = db
      .prepare(`
        SELECT * FROM deck_bindings
        WHERE actor_id = ? AND transport = ? AND enabled = 1
      `)
      .all(params.actorId, params.transport) as any[];
    return rows
      .filter((r) => {
        if (r.action_id && params.actionId && r.action_id !== params.actionId) return false;
        if (r.installation_id && r.installation_id !== (params.installationId || '')) return false;
        if (r.channel_id && r.channel_id !== (params.channelId || '')) return false;
        if (r.thread_id && r.thread_id !== (params.threadId || '')) return false;
        return true;
      })
      .map((r) => ({
        id: String(r.id),
        profileId: String(r.profile_id),
        ...(r.action_id ? { actionId: String(r.action_id) } : {}),
        actorId: String(r.actor_id),
        transport: r.transport as DeckTransport,
        ...(r.installation_id ? { installationId: String(r.installation_id) } : {}),
        ...(r.channel_id ? { channelId: String(r.channel_id) } : {}),
        ...(r.thread_id ? { threadId: String(r.thread_id) } : {}),
        allowedRole: r.allowed_role as DeckRole,
        enabled: Boolean(r.enabled),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      }));
  }

  public reserveAndClaimInvocation(input: ReserveInvocationInput): ReserveInvocationResult {
    const db = this.ensureDb();
    const tx = db.transaction((): ReserveInvocationResult => {
      const installationId = input.installationId || '';

      // 1. Idempotency check (provider eventKey)
      if (input.eventKey) {
        const existingEvent = db
          .prepare(`
            SELECT * FROM deck_invocations
            WHERE actor_id = ? AND transport = ? AND installation_id = ? AND event_key = ?
            LIMIT 1
          `)
          .get(input.actorId, input.transport, installationId, input.eventKey) as any;
        if (existingEvent) {
          const rec = this.mapInvocationRow(existingEvent, true);
          if (rec.requestFingerprint !== input.requestFingerprint) {
            return {
              ok: false,
              errorCode: 'IDEMPOTENCY_CONFLICT',
              message: `Event key '${input.eventKey}' was already used with a different payload.`,
              existing: rec,
            };
          }
          const action = this.getActionByIdOrSlug(rec.actionId);
          return { ok: true, record: rec, action: action!, deduped: true };
        }
      }

      // 2. Idempotency check (clientIdempotencyKey)
      if (input.clientIdempotencyKey) {
        const existingClient = db
          .prepare(`
            SELECT * FROM deck_invocations
            WHERE owner_id = ? AND client_idempotency_key = ?
            LIMIT 1
          `)
          .get(input.ownerId, input.clientIdempotencyKey) as any;
        if (existingClient) {
          const rec = this.mapInvocationRow(existingClient, true);
          if (rec.requestFingerprint !== input.requestFingerprint) {
            return {
              ok: false,
              errorCode: 'IDEMPOTENCY_CONFLICT',
              message: `Idempotency key '${input.clientIdempotencyKey}' was already used with a different payload.`,
              existing: rec,
            };
          }
          const action = this.getActionByIdOrSlug(rec.actionId);
          return { ok: true, record: rec, action: action!, deduped: true };
        }
      }

      // 3. Re-verify action existence, revision, and enabled state atomically
      const action = this.getActionByIdOrSlug(input.actionIdOrSlug);
      if (!action) {
        return { ok: false, errorCode: 'ACTION_NOT_FOUND', message: `Action not found: ${input.actionIdOrSlug}` };
      }
      if (action.state === 'revoked') {
        return { ok: false, errorCode: 'ACTION_REVOKED', message: `Action '${action.slug}' has been revoked.` };
      }
      if (action.state === 'disabled') {
        return { ok: false, errorCode: 'ACTION_DISABLED', message: `Action '${action.slug}' is disabled.` };
      }
      if (action.state === 'draft') {
        return { ok: false, errorCode: 'ACTION_DRAFT', message: `Action '${action.slug}' is still a draft and must be enabled before execution.` };
      }
      if (input.expectedRevision !== undefined && action.revision !== input.expectedRevision) {
        return {
          ok: false,
          errorCode: 'REVISION_CONFLICT',
          message: `Action '${action.slug}' revision mismatch (expected ${input.expectedRevision}, current ${action.revision}).`,
        };
      }

      // 4. Resource lock check for exclusive resource keys (including unreconciled 'uncertain' outcomes)
      if (input.exclusiveResourceLock && action.resourceKeys.length > 0 && input.initialStatus === 'executing') {
        const activeRows = db
          .prepare(`SELECT invocation_id, status, resource_keys_json FROM deck_invocations WHERE status IN ('executing', 'cancelling', 'uncertain') AND exclusive_lock = 1`)
          .all() as Array<{ invocation_id: string; status: string; resource_keys_json: string }>;
        const requested = new Set(action.resourceKeys);
        for (const row of activeRows) {
          const held = parseJsonSafe<string[]>(row.resource_keys_json, []);
          if (held.some((k) => requested.has(k))) {
            if (row.status === 'uncertain') {
              return {
                ok: false,
                errorCode: 'OUTCOME_UNKNOWN',
                message: `Resource for '${action.slug}' is fenced by unreconciled uncertain invocation '${row.invocation_id}'. Reconcile before retrying.`,
              };
            }
            return {
              ok: false,
              errorCode: 'RESOURCE_BUSY',
              message: `Resource lock is currently held for action '${action.slug}' by '${row.invocation_id}'.`,
            };
          }
        }
      }

      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO deck_invocations (
          invocation_id, action_id, action_slug, action_revision, owner_id, actor_id,
          transport, installation_id, event_key, client_idempotency_key,
          request_fingerprint, resource_keys_json, exclusive_lock,
          status, error_code, summary, tool_journal_ref, fence_token, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
      `).run(
        input.invocationId,
        action.id,
        action.slug,
        action.revision,
        input.ownerId,
        input.actorId,
        input.transport,
        installationId,
        input.eventKey ?? null,
        input.clientIdempotencyKey ?? null,
        input.requestFingerprint,
        canonicalJson([...action.resourceKeys]),
        input.exclusiveResourceLock ? 1 : 0,
        input.initialStatus,
        input.initialErrorCode ?? null,
        input.initialSummary ?? null,
        input.toolJournalRef ?? null,
        now
      );

      const created = this.getInvocation(input.invocationId)!;
      return { ok: true, record: created, action, deduped: false };
    });

    return tx();
  }

  public settleInvocation(
    invocationId: string,
    fenceToken: number,
    status: 'succeeded' | 'failed' | 'cancelled' | 'uncertain',
    payload: {
      errorCode?: DeckErrorCode;
      summary?: string;
      output?: Record<string, unknown>;
      toolJournalRef?: string;
      durationMs?: number;
    }
  ): DeckInvocationRecord | null {
    const db = this.ensureDb();
    const now = new Date().toISOString();
    const res = db
      .prepare(`
        UPDATE deck_invocations
        SET status = ?,
            error_code = ?,
            summary = ?,
            output_json = ?,
            tool_journal_ref = ?,
            settled_at = ?,
            duration_ms = ?
        WHERE invocation_id = ?
          AND fence_token = ?
          AND status IN ('executing', 'cancelling')
      `)
      .run(
        status,
        payload.errorCode ?? null,
        payload.summary ?? null,
        payload.output ? canonicalJson(payload.output) : null,
        payload.toolJournalRef ?? null,
        now,
        payload.durationMs ?? null,
        invocationId,
        fenceToken
      );
    if (res.changes === 0) return null;
    return this.getInvocation(invocationId);
  }

  public getInvocation(invocationId: string): DeckInvocationRecord | null {
    const db = this.ensureDb();
    const row = db
      .prepare('SELECT * FROM deck_invocations WHERE invocation_id = ? LIMIT 1')
      .get(invocationId);
    return row ? this.mapInvocationRow(row) : null;
  }

  public listInvocations(filter?: {
    actionId?: string;
    actorId?: string;
    limit?: number;
  }): DeckInvocationRecord[] {
    const db = this.ensureDb();
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (filter?.actionId) {
      clauses.push('(action_id = ? OR action_slug = ?)');
      params.push(filter.actionId, filter.actionId);
    }
    if (filter?.actorId) {
      clauses.push('actor_id = ?');
      params.push(filter.actorId);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.max(1, Math.min(200, filter?.limit ?? 20));
    const rows = db
      .prepare(`SELECT * FROM deck_invocations ${where} ORDER BY created_at DESC LIMIT ?`)
      .all(...params, limit);
    return rows.map((r) => this.mapInvocationRow(r));
  }

  public listBindings(filter?: { transport?: DeckTransport; actorId?: string; includeDisabled?: boolean }): DeckBinding[] {
    const db = this.ensureDb();
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (!filter?.includeDisabled) {
      clauses.push('enabled = 1');
    }
    if (filter?.transport) {
      clauses.push('transport = ?');
      params.push(filter.transport);
    }
    if (filter?.actorId) {
      clauses.push('actor_id = ?');
      params.push(filter.actorId);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = db.prepare(`SELECT * FROM deck_bindings ${where} ORDER BY created_at DESC`).all(...params) as any[];
    return rows.map((r) => ({
      id: String(r.id),
      profileId: String(r.profile_id),
      ...(r.action_id ? { actionId: String(r.action_id) } : {}),
      actorId: String(r.actor_id),
      transport: r.transport as DeckTransport,
      ...(r.installation_id ? { installationId: String(r.installation_id) } : {}),
      ...(r.channel_id ? { channelId: String(r.channel_id) } : {}),
      ...(r.thread_id ? { threadId: String(r.thread_id) } : {}),
      allowedRole: r.allowed_role as DeckRole,
      enabled: Boolean(r.enabled),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  }

  public revokeBinding(bindingId: string): boolean {
    const db = this.ensureDb();
    const now = new Date().toISOString();
    const tx = db.transaction(() => {
      const res = db
        .prepare('UPDATE deck_bindings SET enabled = 0, updated_at = ? WHERE id = ? AND enabled = 1')
        .run(now, bindingId);
      if (res.changes > 0) {
        db.prepare('UPDATE deck_tickets SET revoked = 1 WHERE binding_id = ?').run(bindingId);
        return true;
      }
      return false;
    });
    return tx();
  }

  public createTicket(input: Parameters<typeof createTicketRow>[1]): DeckTicketRecord {
    return createTicketRow(this.ensureDb(), input);
  }

  public getTicketByToken(rawToken: string): DeckTicketRecord | null {
    return getTicketRowByToken(this.ensureDb(), rawToken);
  }

  public updateTicketMessageRef(rawToken: string, messageRef: string): boolean {
    return updateTicketMessageRefRow(this.ensureDb(), rawToken, messageRef);
  }

  public revokeTicket(rawToken: string): boolean {
    return revokeTicketRow(this.ensureDb(), rawToken);
  }

  public revokeTicketsForAction(actionId: string): number {
    return revokeTicketsForActionRows(this.ensureDb(), actionId);
  }

  public pruneExpiredTickets(nowIso: string = new Date().toISOString()): number {
    return pruneExpiredTicketRows(this.ensureDb(), nowIso);
  }

  public claimAwaitingApproval(invocationId: string): ReserveInvocationResult {
    return claimAwaitingApprovalRow(this.ensureDb(), invocationId, {
      mapInvocationRow: (r) => this.mapInvocationRow(r),
      getActionByIdOrSlug: (id) => this.getActionByIdOrSlug(id),
      getInvocation: (id) => this.getInvocation(id),
    });
  }

  public rejectAwaitingApproval(
    invocationId: string,
    reason: string
  ): { ok: true; record: DeckInvocationRecord } | { ok: false; errorCode: DeckErrorCode; message: string } {
    return rejectAwaitingApprovalRow(this.ensureDb(), invocationId, reason, (id) => this.getInvocation(id));
  }

  public requestCancelInvocation(
    invocationId: string,
    reason: string
  ): { ok: true; record: DeckInvocationRecord; immediate: boolean } | { ok: false; errorCode: DeckErrorCode; message: string } {
    return requestCancelInvocationRow(this.ensureDb(), invocationId, reason, {
      mapInvocationRow: (r) => this.mapInvocationRow(r),
      getInvocation: (id) => this.getInvocation(id),
    });
  }

  public reconcileUncertainInvocation(
    invocationId: string,
    finalStatus: 'succeeded' | 'failed' | 'cancelled',
    note: string
  ): { ok: true; record: DeckInvocationRecord } | { ok: false; errorCode: DeckErrorCode; message: string } {
    return reconcileUncertainInvocationRow(this.ensureDb(), invocationId, finalStatus, note, (id) => this.getInvocation(id));
  }

  public recoverInterruptedInvocations(): number {
    return recoverInterruptedInvocationRows(this.ensureDb());
  }
  public listProfiles(ownerId?: string): DeckProfile[] {
    return listProfileRows(this.ensureDb(), ownerId);
  }

  public getProfile(id: string): DeckProfile | null {
    return getProfileRow(this.ensureDb(), id);
  }

  public upsertProfile(input: {
    id: string;
    ownerId: string;
    label: string;
    expectedRevision?: number;
    tiles: ReadonlyArray<{ id: string; actionId: string; actionRevision: number; row: number; col: number }>;
  }): DeckProfile {
    return upsertProfileRow(this.ensureDb(), input);
  }

  public deleteProfile(id: string): boolean {
    return deleteProfileRow(this.ensureDb(), id);
  }

  public listSequences(ownerId?: string): DeckSequenceDefinition[] {
    return listSequenceRows(this.ensureDb(), ownerId);
  }

  public getSequence(id: string): DeckSequenceDefinition | null {
    return getSequenceRow(this.ensureDb(), id);
  }

  public upsertSequence(input: {
    id: string;
    ownerId: string;
    label: string;
    description?: string;
    expectedRevision?: number;
    steps: readonly DeckSequenceStep[];
  }): DeckSequenceDefinition {
    return upsertSequenceRow(this.ensureDb(), input);
  }

  public deleteSequence(id: string): boolean {
    return deleteSequenceRow(this.ensureDb(), id);
  }
}

export default ActionDeckStore;
