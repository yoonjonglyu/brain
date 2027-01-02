// src/infra/action-deck/store.ts
// SQLite WAL persistence for Brain Action Deck (lazy-init, atomic claim/fencing, strict canonical SHA-256).

import crypto from 'crypto';
import path from 'path';
import PATHS from '../paths.js';
import { canonicalJson } from '../canonical-json.js';
import { createSqliteDatabase, safeCloseDatabase, type SqliteDatabase } from '../sqlite.js';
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
  DeckTile,
  DeckTransport,
} from '../../kernel/contracts/action-deck.js';

export function computeCanonicalSha256(value: unknown): string {
  return crypto.createHash('sha256').update(canonicalJson(value)).digest('hex');
}

export function computeTokenSha256(rawToken: string): string {
  return crypto.createHash('sha256').update(String(rawToken || '')).digest('hex');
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
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS deck_actions (
          id TEXT PRIMARY KEY,
          slug TEXT NOT NULL UNIQUE,
          revision INTEGER NOT NULL DEFAULT 1,
          presentation_revision INTEGER NOT NULL DEFAULT 1,
          owner_id TEXT NOT NULL,
          display_json TEXT NOT NULL,
          execution_kind TEXT NOT NULL,
          handler_id TEXT NOT NULL,
          handler_version TEXT NOT NULL,
          input_json TEXT NOT NULL,
          workspace_id TEXT,
          resource_keys_json TEXT NOT NULL,
          access_policy_id TEXT NOT NULL,
          approval_mode TEXT NOT NULL,
          timeout_ms INTEGER NOT NULL,
          state TEXT NOT NULL,
          definition_hash TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          revoked_at TEXT
        );

        CREATE TABLE IF NOT EXISTS deck_action_revisions (
          action_id TEXT NOT NULL,
          revision INTEGER NOT NULL,
          definition_hash TEXT NOT NULL,
          snapshot_json TEXT NOT NULL,
          created_at TEXT NOT NULL,
          PRIMARY KEY (action_id, revision)
        );

        CREATE TABLE IF NOT EXISTS deck_profiles (
          id TEXT PRIMARY KEY,
          owner_id TEXT NOT NULL,
          revision INTEGER NOT NULL DEFAULT 1,
          label TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS deck_tiles (
          id TEXT PRIMARY KEY,
          profile_id TEXT NOT NULL,
          action_id TEXT NOT NULL,
          action_revision INTEGER NOT NULL,
          row_idx INTEGER NOT NULL,
          col_idx INTEGER NOT NULL,
          FOREIGN KEY (profile_id) REFERENCES deck_profiles(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS deck_bindings (
          id TEXT PRIMARY KEY,
          profile_id TEXT NOT NULL,
          action_id TEXT,
          actor_id TEXT NOT NULL,
          transport TEXT NOT NULL,
          installation_id TEXT DEFAULT '',
          channel_id TEXT DEFAULT '',
          thread_id TEXT DEFAULT '',
          allowed_role TEXT NOT NULL,
          enabled INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_deck_bindings_actor ON deck_bindings(actor_id, transport, enabled);

        CREATE TABLE IF NOT EXISTS deck_invocations (
          invocation_id TEXT PRIMARY KEY,
          action_id TEXT NOT NULL,
          action_slug TEXT NOT NULL,
          action_revision INTEGER NOT NULL,
          owner_id TEXT NOT NULL,
          actor_id TEXT NOT NULL,
          transport TEXT NOT NULL,
          installation_id TEXT NOT NULL DEFAULT '',
          event_key TEXT,
          client_idempotency_key TEXT,
          request_fingerprint TEXT NOT NULL,
          resource_keys_json TEXT NOT NULL DEFAULT '[]',
          exclusive_lock INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL,
          error_code TEXT,
          summary TEXT,
          output_json TEXT,
          tool_journal_ref TEXT,
          fence_token INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL,
          settled_at TEXT,
          duration_ms INTEGER
        );
        CREATE UNIQUE INDEX IF NOT EXISTS uq_deck_inv_event
          ON deck_invocations(actor_id, transport, installation_id, event_key)
          WHERE event_key IS NOT NULL;
        CREATE UNIQUE INDEX IF NOT EXISTS uq_deck_inv_client_key
          ON deck_invocations(owner_id, client_idempotency_key)
          WHERE client_idempotency_key IS NOT NULL;
        CREATE INDEX IF NOT EXISTS idx_deck_inv_status ON deck_invocations(status, created_at);
        CREATE INDEX IF NOT EXISTS idx_deck_inv_action ON deck_invocations(action_id, created_at);

        CREATE TABLE IF NOT EXISTS deck_tickets (
          token_hash TEXT PRIMARY KEY,
          binding_id TEXT NOT NULL,
          actor_id TEXT NOT NULL DEFAULT '',
          transport TEXT NOT NULL DEFAULT '',
          channel_id TEXT NOT NULL DEFAULT '',
          thread_id TEXT NOT NULL DEFAULT '',
          action_id TEXT NOT NULL,
          action_revision INTEGER NOT NULL,
          message_ref TEXT NOT NULL DEFAULT '',
          expires_at TEXT NOT NULL,
          revoked INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_deck_tickets_action ON deck_tickets(action_id, revoked);

        CREATE TABLE IF NOT EXISTS deck_sequences (
          id TEXT PRIMARY KEY,
          owner_id TEXT NOT NULL,
          revision INTEGER NOT NULL DEFAULT 1,
          label TEXT NOT NULL,
          description TEXT,
          steps_json TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `);
      this.ensureTicketContextColumns(this.db);
    }
    return this.db;
  }

  private ensureTicketContextColumns(db: SqliteDatabase): void {
    const cols = new Set<string>(
      (db.prepare('PRAGMA table_info(deck_tickets)').all() as Array<{ name: string }>).map((c) => c.name)
    );
    const additions: Array<[string, string]> = [
      ['actor_id', "TEXT NOT NULL DEFAULT ''"],
      ['transport', "TEXT NOT NULL DEFAULT ''"],
      ['channel_id', "TEXT NOT NULL DEFAULT ''"],
      ['thread_id', "TEXT NOT NULL DEFAULT ''"],
    ];
    for (const [col, def] of additions) {
      if (!cols.has(col)) {
        db.exec(`ALTER TABLE deck_tickets ADD COLUMN ${col} ${def}`);
      }
    }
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

  private mapTicketRow(row: any): DeckTicketRecord {
    return {
      tokenHash: String(row.token_hash),
      bindingId: String(row.binding_id),
      actorId: String(row.actor_id || ''),
      transport: String(row.transport || 'telegram') as DeckTransport,
      channelId: String(row.channel_id || ''),
      threadId: String(row.thread_id || ''),
      actionId: String(row.action_id),
      actionRevision: Number(row.action_revision),
      messageRef: String(row.message_ref || ''),
      expiresAt: String(row.expires_at),
      revoked: Boolean(row.revoked),
      createdAt: String(row.created_at),
    };
  }

  public createTicket(input: {
    rawToken: string;
    bindingId: string;
    actorId: string;
    transport: DeckTransport;
    channelId?: string;
    threadId?: string;
    actionId: string;
    actionRevision: number;
    messageRef?: string;
    expiresAt: string;
  }): DeckTicketRecord {
    const db = this.ensureDb();
    const tokenHash = computeTokenSha256(input.rawToken);
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO deck_tickets (
        token_hash, binding_id, actor_id, transport, channel_id, thread_id,
        action_id, action_revision, message_ref, expires_at, revoked, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
    `).run(
      tokenHash,
      input.bindingId,
      input.actorId,
      input.transport,
      input.channelId ?? '',
      input.threadId ?? '',
      input.actionId,
      input.actionRevision,
      input.messageRef ?? '',
      input.expiresAt,
      now
    );
    return {
      tokenHash,
      bindingId: input.bindingId,
      actorId: input.actorId,
      transport: input.transport,
      channelId: input.channelId ?? '',
      threadId: input.threadId ?? '',
      actionId: input.actionId,
      actionRevision: input.actionRevision,
      messageRef: input.messageRef ?? '',
      expiresAt: input.expiresAt,
      revoked: false,
      createdAt: now,
    };
  }

  public getTicketByToken(rawToken: string): DeckTicketRecord | null {
    if (!rawToken) return null;
    const db = this.ensureDb();
    const tokenHash = computeTokenSha256(rawToken);
    const row = db.prepare('SELECT * FROM deck_tickets WHERE token_hash = ? LIMIT 1').get(tokenHash);
    return row ? this.mapTicketRow(row) : null;
  }

  public updateTicketMessageRef(rawToken: string, messageRef: string): boolean {
    if (!rawToken || !messageRef) return false;
    const db = this.ensureDb();
    const tokenHash = computeTokenSha256(rawToken);
    const res = db
      .prepare('UPDATE deck_tickets SET message_ref = ? WHERE token_hash = ? AND revoked = 0')
      .run(messageRef, tokenHash);
    return res.changes > 0;
  }

  public revokeTicket(rawToken: string): boolean {
    if (!rawToken) return false;
    const db = this.ensureDb();
    const tokenHash = computeTokenSha256(rawToken);
    const res = db.prepare('UPDATE deck_tickets SET revoked = 1 WHERE token_hash = ?').run(tokenHash);
    return res.changes > 0;
  }

  public revokeTicketsForAction(actionId: string): number {
    const db = this.ensureDb();
    const res = db.prepare('UPDATE deck_tickets SET revoked = 1 WHERE action_id = ? AND revoked = 0').run(actionId);
    return Number(res.changes || 0);
  }

  public pruneExpiredTickets(nowIso: string = new Date().toISOString()): number {
    const db = this.ensureDb();
    const res = db.prepare('DELETE FROM deck_tickets WHERE expires_at < ? OR revoked = 1').run(nowIso);
    return Number(res.changes || 0);
  }

  public claimAwaitingApproval(invocationId: string): ReserveInvocationResult {
    const db = this.ensureDb();
    const tx = db.transaction((): ReserveInvocationResult => {
      const row = db.prepare('SELECT * FROM deck_invocations WHERE invocation_id = ? LIMIT 1').get(invocationId) as any;
      if (!row) {
        return { ok: false, errorCode: 'ACTION_NOT_FOUND', message: `Invocation not found: ${invocationId}` };
      }
      if (row.status !== 'awaiting_approval') {
        return {
          ok: false,
          errorCode: 'INVALID_STATE_TRANSITION',
          message: `Invocation '${invocationId}' is in status '${row.status}' and cannot be approved.`,
          existing: this.mapInvocationRow(row),
        };
      }

      const action = this.getActionByIdOrSlug(String(row.action_id));
      if (!action) {
        return { ok: false, errorCode: 'ACTION_NOT_FOUND', message: `Action '${row.action_id}' no longer exists.` };
      }
      if (action.state !== 'enabled') {
        const code: DeckErrorCode =
          action.state === 'revoked' ? 'ACTION_REVOKED' : action.state === 'disabled' ? 'ACTION_DISABLED' : 'ACTION_DRAFT';
        return { ok: false, errorCode: code, message: `Action '${action.slug}' is ${action.state} and cannot be approved.` };
      }
      if (action.revision !== Number(row.action_revision)) {
        return {
          ok: false,
          errorCode: 'REVISION_CONFLICT',
          message: `Action '${action.slug}' changed revision (${row.action_revision} -> ${action.revision}); re-invoke required.`,
        };
      }

      const exclusiveLock = Boolean(row.exclusive_lock);
      const resourceKeys = parseJsonSafe<string[]>(row.resource_keys_json, []);
      if (exclusiveLock && resourceKeys.length > 0) {
        const activeRows = db
          .prepare(`SELECT invocation_id, status, resource_keys_json FROM deck_invocations WHERE status IN ('executing', 'cancelling', 'uncertain') AND exclusive_lock = 1 AND invocation_id != ?`)
          .all(invocationId) as Array<{ invocation_id: string; status: string; resource_keys_json: string }>;
        const requested = new Set(resourceKeys);
        for (const active of activeRows) {
          const held = parseJsonSafe<string[]>(active.resource_keys_json, []);
          if (held.some((k) => requested.has(k))) {
            return {
              ok: false,
              errorCode: active.status === 'uncertain' ? 'OUTCOME_UNKNOWN' : 'RESOURCE_BUSY',
              message:
                active.status === 'uncertain'
                  ? `Resource for '${action.slug}' is fenced by unreconciled uncertain invocation '${active.invocation_id}'.`
                  : `Resource lock is currently held for action '${action.slug}' by '${active.invocation_id}'.`,
            };
          }
        }
      }

      const res = db
        .prepare(`
          UPDATE deck_invocations
          SET status = 'executing',
              error_code = NULL,
              summary = 'Approved and executing.',
              fence_token = fence_token + 1
          WHERE invocation_id = ? AND status = 'awaiting_approval'
        `)
        .run(invocationId);
      if (res.changes === 0) {
        return {
          ok: false,
          errorCode: 'INVALID_STATE_TRANSITION',
          message: `Invocation '${invocationId}' was already claimed concurrently.`,
        };
      }
      return { ok: true, record: this.getInvocation(invocationId)!, action, deduped: false };
    });
    return tx();
  }

  public rejectAwaitingApproval(
    invocationId: string,
    reason: string
  ): { ok: true; record: DeckInvocationRecord } | { ok: false; errorCode: DeckErrorCode; message: string } {
    const db = this.ensureDb();
    const now = new Date().toISOString();
    const row = db.prepare('SELECT * FROM deck_invocations WHERE invocation_id = ? LIMIT 1').get(invocationId) as any;
    if (!row) {
      return { ok: false, errorCode: 'ACTION_NOT_FOUND', message: `Invocation not found: ${invocationId}` };
    }
    if (row.status !== 'awaiting_approval') {
      return {
        ok: false,
        errorCode: 'INVALID_STATE_TRANSITION',
        message: `Invocation '${invocationId}' is in status '${row.status}' and cannot be rejected.`,
      };
    }
    db.prepare(`
      UPDATE deck_invocations
      SET status = 'rejected',
          error_code = 'PERMISSION_DENIED',
          summary = ?,
          settled_at = ?,
          fence_token = fence_token + 1
      WHERE invocation_id = ? AND status = 'awaiting_approval'
    `).run(reason, now, invocationId);
    return { ok: true, record: this.getInvocation(invocationId)! };
  }

  public requestCancelInvocation(
    invocationId: string,
    reason: string
  ): { ok: true; record: DeckInvocationRecord; immediate: boolean } | { ok: false; errorCode: DeckErrorCode; message: string } {
    const db = this.ensureDb();
    const now = new Date().toISOString();
    const tx = db.transaction(() => {
      const row = db.prepare('SELECT * FROM deck_invocations WHERE invocation_id = ? LIMIT 1').get(invocationId) as any;
      if (!row) {
        return { ok: false as const, errorCode: 'ACTION_NOT_FOUND' as DeckErrorCode, message: `Invocation not found: ${invocationId}` };
      }
      if (row.status === 'awaiting_approval' || row.status === 'queued') {
        db.prepare(`
          UPDATE deck_invocations
          SET status = 'cancelled',
              error_code = 'EXECUTION_CANCELLED',
              summary = ?,
              settled_at = ?,
              fence_token = fence_token + 1
          WHERE invocation_id = ? AND status IN ('awaiting_approval', 'queued')
        `).run(reason, now, invocationId);
        return { ok: true as const, record: this.getInvocation(invocationId)!, immediate: true };
      }
      if (row.status === 'executing') {
        db.prepare(`
          UPDATE deck_invocations
          SET status = 'cancelling',
              summary = ?
          WHERE invocation_id = ? AND status = 'executing'
        `).run(reason, invocationId);
        return { ok: true as const, record: this.getInvocation(invocationId)!, immediate: false };
      }
      if (row.status === 'cancelling') {
        return { ok: true as const, record: this.mapInvocationRow(row), immediate: false };
      }
      return {
        ok: false as const,
        errorCode: 'INVALID_STATE_TRANSITION' as DeckErrorCode,
        message: `Invocation '${invocationId}' is already in terminal status '${row.status}'.`,
      };
    });
    return tx();
  }

  public reconcileUncertainInvocation(
    invocationId: string,
    finalStatus: 'succeeded' | 'failed' | 'cancelled',
    note: string
  ): { ok: true; record: DeckInvocationRecord } | { ok: false; errorCode: DeckErrorCode; message: string } {
    const db = this.ensureDb();
    const now = new Date().toISOString();
    const row = db.prepare('SELECT * FROM deck_invocations WHERE invocation_id = ? LIMIT 1').get(invocationId) as any;
    if (!row) {
      return { ok: false, errorCode: 'ACTION_NOT_FOUND', message: `Invocation not found: ${invocationId}` };
    }
    if (row.status !== 'uncertain') {
      return {
        ok: false,
        errorCode: 'INVALID_STATE_TRANSITION',
        message: `Only 'uncertain' invocations can be reconciled (current status: '${row.status}').`,
      };
    }
    const errorCode: DeckErrorCode | null =
      finalStatus === 'succeeded' ? null : finalStatus === 'cancelled' ? 'EXECUTION_CANCELLED' : 'EXECUTION_FAILED';
    db.prepare(`
      UPDATE deck_invocations
      SET status = ?,
          error_code = ?,
          summary = ?,
          settled_at = ?,
          fence_token = fence_token + 1
      WHERE invocation_id = ? AND status = 'uncertain'
    `).run(finalStatus, errorCode, note, now, invocationId);
    return { ok: true, record: this.getInvocation(invocationId)! };
  }

  public recoverInterruptedInvocations(): number {
    const db = this.ensureDb();
    const now = new Date().toISOString();
    const res = db
      .prepare(`
        UPDATE deck_invocations
        SET status = 'uncertain',
            error_code = 'OUTCOME_UNKNOWN',
            summary = 'Process interrupted before outcome was confirmed; operator reconciliation required.',
            settled_at = ?,
            fence_token = fence_token + 1
        WHERE status IN ('executing', 'cancelling')
      `)
      .run(now);
    return Number(res.changes || 0);
  }
  public listProfiles(ownerId?: string): DeckProfile[] {
    const db = this.ensureDb();
    const rows = ownerId
      ? (db.prepare('SELECT * FROM deck_profiles WHERE owner_id = ? ORDER BY updated_at DESC').all(ownerId) as any[])
      : (db.prepare('SELECT * FROM deck_profiles ORDER BY updated_at DESC').all() as any[]);
    return rows.map((row) => this.hydrateProfileRow(db, row));
  }

  public getProfile(id: string): DeckProfile | null {
    const db = this.ensureDb();
    const row = db.prepare('SELECT * FROM deck_profiles WHERE id = ? LIMIT 1').get(id) as any;
    return row ? this.hydrateProfileRow(db, row) : null;
  }

  private hydrateProfileRow(db: SqliteDatabase, row: any): DeckProfile {
    const tileRows = db
      .prepare('SELECT * FROM deck_tiles WHERE profile_id = ? ORDER BY row_idx ASC, col_idx ASC, id ASC')
      .all(String(row.id)) as any[];
    const tiles: DeckTile[] = tileRows.map((t) => ({
      id: String(t.id),
      actionId: String(t.action_id),
      actionRevision: Number(t.action_revision),
      row: Number(t.row_idx),
      col: Number(t.col_idx),
    }));
    return {
      id: String(row.id),
      ownerId: String(row.owner_id),
      revision: Number(row.revision),
      label: String(row.label),
      tiles,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  public upsertProfile(input: {
    id: string;
    ownerId: string;
    label: string;
    expectedRevision?: number;
    tiles: ReadonlyArray<{ id: string; actionId: string; actionRevision: number; row: number; col: number }>;
  }): DeckProfile {
    const db = this.ensureDb();
    const now = new Date().toISOString();
    const tx = db.transaction((): DeckProfile => {
      const existing = db.prepare('SELECT * FROM deck_profiles WHERE id = ? LIMIT 1').get(input.id) as any;
      let nextRevision = 1;
      if (existing) {
        const currentRev = Number(existing.revision);
        if (input.expectedRevision !== undefined && input.expectedRevision !== currentRev) {
          const err: any = new Error(
            `Profile '${input.id}' revision conflict: expected ${input.expectedRevision}, current ${currentRev}.`
          );
          err.code = 'REVISION_CONFLICT';
          throw err;
        }
        nextRevision = currentRev + 1;
        db.prepare('UPDATE deck_profiles SET revision = ?, label = ?, updated_at = ? WHERE id = ?').run(
          nextRevision,
          input.label,
          now,
          input.id
        );
      } else {
        if (input.expectedRevision !== undefined && input.expectedRevision !== 0) {
          const err: any = new Error(
            `Profile '${input.id}' does not exist yet (expected revision ${input.expectedRevision}).`
          );
          err.code = 'REVISION_CONFLICT';
          throw err;
        }
        db.prepare(
          'INSERT INTO deck_profiles (id, owner_id, revision, label, created_at, updated_at) VALUES (?, ?, 1, ?, ?, ?)'
        ).run(input.id, input.ownerId, input.label, now, now);
      }

      db.prepare('DELETE FROM deck_tiles WHERE profile_id = ?').run(input.id);
      const insertTile = db.prepare(`
        INSERT INTO deck_tiles (id, profile_id, action_id, action_revision, row_idx, col_idx)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      for (const tile of input.tiles) {
        insertTile.run(tile.id, input.id, tile.actionId, tile.actionRevision, tile.row, tile.col);
      }

      return this.getProfile(input.id)!;
    });
    return tx();
  }

  public deleteProfile(id: string): boolean {
    const db = this.ensureDb();
    const res = db.prepare('DELETE FROM deck_profiles WHERE id = ?').run(id);
    return Number(res.changes || 0) > 0;
  }

  private mapSequenceRow(row: any): DeckSequenceDefinition {
    return {
      id: String(row.id),
      ownerId: String(row.owner_id),
      revision: Number(row.revision),
      label: String(row.label),
      ...(row.description ? { description: String(row.description) } : {}),
      steps: parseJsonSafe<DeckSequenceStep[]>(row.steps_json, []),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  public listSequences(ownerId?: string): DeckSequenceDefinition[] {
    const db = this.ensureDb();
    const rows = ownerId
      ? (db.prepare('SELECT * FROM deck_sequences WHERE owner_id = ? ORDER BY updated_at DESC').all(ownerId) as any[])
      : (db.prepare('SELECT * FROM deck_sequences ORDER BY updated_at DESC').all() as any[]);
    return rows.map((row) => this.mapSequenceRow(row));
  }

  public getSequence(id: string): DeckSequenceDefinition | null {
    const db = this.ensureDb();
    const row = db.prepare('SELECT * FROM deck_sequences WHERE id = ? LIMIT 1').get(id) as any;
    return row ? this.mapSequenceRow(row) : null;
  }

  public upsertSequence(input: {
    id: string;
    ownerId: string;
    label: string;
    description?: string;
    expectedRevision?: number;
    steps: readonly DeckSequenceStep[];
  }): DeckSequenceDefinition {
    const db = this.ensureDb();
    const now = new Date().toISOString();
    const tx = db.transaction((): DeckSequenceDefinition => {
      const existing = db.prepare('SELECT * FROM deck_sequences WHERE id = ? LIMIT 1').get(input.id) as any;
      if (existing) {
        const currentRev = Number(existing.revision);
        if (input.expectedRevision !== undefined && input.expectedRevision !== currentRev) {
          const err: any = new Error(
            `Sequence '${input.id}' revision conflict: expected ${input.expectedRevision}, current ${currentRev}.`
          );
          err.code = 'REVISION_CONFLICT';
          throw err;
        }
        const nextRevision = currentRev + 1;
        db.prepare(
          'UPDATE deck_sequences SET revision = ?, label = ?, description = ?, steps_json = ?, updated_at = ? WHERE id = ?'
        ).run(nextRevision, input.label, input.description ?? null, canonicalJson([...input.steps]), now, input.id);
      } else {
        if (input.expectedRevision !== undefined && input.expectedRevision !== 0) {
          const err: any = new Error(
            `Sequence '${input.id}' does not exist yet (expected revision ${input.expectedRevision}).`
          );
          err.code = 'REVISION_CONFLICT';
          throw err;
        }
        db.prepare(
          'INSERT INTO deck_sequences (id, owner_id, revision, label, description, steps_json, created_at, updated_at) VALUES (?, ?, 1, ?, ?, ?, ?, ?)'
        ).run(input.id, input.ownerId, input.label, input.description ?? null, canonicalJson([...input.steps]), now, now);
      }
      return this.getSequence(input.id)!;
    });
    return tx();
  }

  public deleteSequence(id: string): boolean {
    const db = this.ensureDb();
    const res = db.prepare('DELETE FROM deck_sequences WHERE id = ?').run(id);
    return Number(res.changes || 0) > 0;
  }
}

export default ActionDeckStore;
