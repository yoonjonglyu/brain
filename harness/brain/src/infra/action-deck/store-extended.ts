// src/infra/action-deck/store-extended.ts
// Schema migrations, callback tickets, profiles, and sequence persistence helpers for ActionDeckStore.
// Imports only node built-ins, ../canonical-json.js, ../sqlite.js, and layer-0 contracts (zero cycles).

import crypto from 'node:crypto';
import { canonicalJson } from '../canonical-json.js';
import type { SqliteDatabase } from '../sqlite.js';
import type {
  DeckActionDefinition,
  DeckErrorCode,
  DeckInvocationRecord,
  DeckProfile,
  DeckSequenceDefinition,
  DeckSequenceStep,
  DeckTicketRecord,
  DeckTile,
  DeckTransport,
} from '../../kernel/contracts/action-deck.js';

export function computeTokenSha256(rawToken: string): string {
  return crypto.createHash('sha256').update(String(rawToken || '')).digest('hex');
}

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function ensureTicketContextColumns(db: SqliteDatabase): void {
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

export function ensureActionDeckSchema(db: SqliteDatabase): void {
  db.exec(`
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
  ensureTicketContextColumns(db);
}

// ── Tickets ─────────────────────────────────────────────────────────────────

function mapTicketRow(row: any): DeckTicketRecord {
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

export function createTicketRow(
  db: SqliteDatabase,
  input: {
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
  }
): DeckTicketRecord {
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

export function getTicketRowByToken(db: SqliteDatabase, rawToken: string): DeckTicketRecord | null {
  if (!rawToken) return null;
  const tokenHash = computeTokenSha256(rawToken);
  const row = db.prepare('SELECT * FROM deck_tickets WHERE token_hash = ? LIMIT 1').get(tokenHash);
  return row ? mapTicketRow(row) : null;
}

export function updateTicketMessageRefRow(db: SqliteDatabase, rawToken: string, messageRef: string): boolean {
  if (!rawToken || !messageRef) return false;
  const tokenHash = computeTokenSha256(rawToken);
  const res = db
    .prepare('UPDATE deck_tickets SET message_ref = ? WHERE token_hash = ? AND revoked = 0')
    .run(messageRef, tokenHash);
  return res.changes > 0;
}

export function revokeTicketRow(db: SqliteDatabase, rawToken: string): boolean {
  if (!rawToken) return false;
  const tokenHash = computeTokenSha256(rawToken);
  const res = db.prepare('UPDATE deck_tickets SET revoked = 1 WHERE token_hash = ?').run(tokenHash);
  return res.changes > 0;
}

export function revokeTicketsForActionRows(db: SqliteDatabase, actionId: string): number {
  const res = db.prepare('UPDATE deck_tickets SET revoked = 1 WHERE action_id = ? AND revoked = 0').run(actionId);
  return Number(res.changes || 0);
}

export function pruneExpiredTicketRows(db: SqliteDatabase, nowIso: string = new Date().toISOString()): number {
  const res = db.prepare('DELETE FROM deck_tickets WHERE expires_at < ? OR revoked = 1').run(nowIso);
  return Number(res.changes || 0);
}

// ── Profiles ────────────────────────────────────────────────────────────────

function hydrateProfileRow(db: SqliteDatabase, row: any): DeckProfile {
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

export function listProfileRows(db: SqliteDatabase, ownerId?: string): DeckProfile[] {
  const rows = ownerId
    ? (db.prepare('SELECT * FROM deck_profiles WHERE owner_id = ? ORDER BY updated_at DESC').all(ownerId) as any[])
    : (db.prepare('SELECT * FROM deck_profiles ORDER BY updated_at DESC').all() as any[]);
  return rows.map((row) => hydrateProfileRow(db, row));
}

export function getProfileRow(db: SqliteDatabase, id: string): DeckProfile | null {
  const row = db.prepare('SELECT * FROM deck_profiles WHERE id = ? LIMIT 1').get(id) as any;
  return row ? hydrateProfileRow(db, row) : null;
}

export function upsertProfileRow(
  db: SqliteDatabase,
  input: {
    id: string;
    ownerId: string;
    label: string;
    expectedRevision?: number;
    tiles: ReadonlyArray<{ id: string; actionId: string; actionRevision: number; row: number; col: number }>;
  }
): DeckProfile {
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

    return getProfileRow(db, input.id)!;
  });
  return tx();
}

export function deleteProfileRow(db: SqliteDatabase, id: string): boolean {
  const res = db.prepare('DELETE FROM deck_profiles WHERE id = ?').run(id);
  return Number(res.changes || 0) > 0;
}

// ── Sequences ───────────────────────────────────────────────────────────────

function mapSequenceRow(row: any): DeckSequenceDefinition {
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

export function listSequenceRows(db: SqliteDatabase, ownerId?: string): DeckSequenceDefinition[] {
  const rows = ownerId
    ? (db.prepare('SELECT * FROM deck_sequences WHERE owner_id = ? ORDER BY updated_at DESC').all(ownerId) as any[])
    : (db.prepare('SELECT * FROM deck_sequences ORDER BY updated_at DESC').all() as any[]);
  return rows.map((row) => mapSequenceRow(row));
}

export function getSequenceRow(db: SqliteDatabase, id: string): DeckSequenceDefinition | null {
  const row = db.prepare('SELECT * FROM deck_sequences WHERE id = ? LIMIT 1').get(id) as any;
  return row ? mapSequenceRow(row) : null;
}

export function upsertSequenceRow(
  db: SqliteDatabase,
  input: {
    id: string;
    ownerId: string;
    label: string;
    description?: string;
    expectedRevision?: number;
    steps: readonly DeckSequenceStep[];
  }
): DeckSequenceDefinition {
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
    return getSequenceRow(db, input.id)!;
  });
  return tx();
}

export function deleteSequenceRow(db: SqliteDatabase, id: string): boolean {
  const res = db.prepare('DELETE FROM deck_sequences WHERE id = ?').run(id);
  return Number(res.changes || 0) > 0;
}

// ── Invocation Control State Transitions ────────────────────────────────────

export function claimAwaitingApprovalRow(
  db: SqliteDatabase,
  invocationId: string,
  deps: {
    mapInvocationRow: (row: any) => DeckInvocationRecord;
    getActionByIdOrSlug: (idOrSlug: string) => DeckActionDefinition | null;
    getInvocation: (invocationId: string) => DeckInvocationRecord | null;
  }
):
  | { ok: true; record: DeckInvocationRecord; action: DeckActionDefinition; deduped: boolean }
  | { ok: false; errorCode: DeckErrorCode; message: string; existing?: DeckInvocationRecord } {
  const tx = db.transaction(() => {
    const row = db.prepare('SELECT * FROM deck_invocations WHERE invocation_id = ? LIMIT 1').get(invocationId) as any;
    if (!row) {
      return { ok: false as const, errorCode: 'ACTION_NOT_FOUND' as DeckErrorCode, message: `Invocation not found: ${invocationId}` };
    }
    if (row.status !== 'awaiting_approval') {
      return {
        ok: false as const,
        errorCode: 'INVALID_STATE_TRANSITION' as DeckErrorCode,
        message: `Invocation '${invocationId}' is in status '${row.status}' and cannot be approved.`,
        existing: deps.mapInvocationRow(row),
      };
    }

    const action = deps.getActionByIdOrSlug(String(row.action_id));
    if (!action) {
      return { ok: false as const, errorCode: 'ACTION_NOT_FOUND' as DeckErrorCode, message: `Action '${row.action_id}' no longer exists.` };
    }
    if (action.state !== 'enabled') {
      const code: DeckErrorCode =
        action.state === 'revoked' ? 'ACTION_REVOKED' : action.state === 'disabled' ? 'ACTION_DISABLED' : 'ACTION_DRAFT';
      return { ok: false as const, errorCode: code, message: `Action '${action.slug}' is ${action.state} and cannot be approved.` };
    }
    if (action.revision !== Number(row.action_revision)) {
      return {
        ok: false as const,
        errorCode: 'REVISION_CONFLICT' as DeckErrorCode,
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
            ok: false as const,
            errorCode: (active.status === 'uncertain' ? 'OUTCOME_UNKNOWN' : 'RESOURCE_BUSY') as DeckErrorCode,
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
        ok: false as const,
        errorCode: 'INVALID_STATE_TRANSITION' as DeckErrorCode,
        message: `Invocation '${invocationId}' was already claimed concurrently.`,
      };
    }
    return { ok: true as const, record: deps.getInvocation(invocationId)!, action, deduped: false };
  });
  return tx();
}

export function rejectAwaitingApprovalRow(
  db: SqliteDatabase,
  invocationId: string,
  reason: string,
  getInvocation: (id: string) => DeckInvocationRecord | null
): { ok: true; record: DeckInvocationRecord } | { ok: false; errorCode: DeckErrorCode; message: string } {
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
  return { ok: true, record: getInvocation(invocationId)! };
}

export function requestCancelInvocationRow(
  db: SqliteDatabase,
  invocationId: string,
  reason: string,
  deps: {
    mapInvocationRow: (row: any) => DeckInvocationRecord;
    getInvocation: (id: string) => DeckInvocationRecord | null;
  }
): { ok: true; record: DeckInvocationRecord; immediate: boolean } | { ok: false; errorCode: DeckErrorCode; message: string } {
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
      return { ok: true as const, record: deps.getInvocation(invocationId)!, immediate: true };
    }
    if (row.status === 'executing') {
      db.prepare(`
        UPDATE deck_invocations
        SET status = 'cancelling',
            summary = ?
        WHERE invocation_id = ? AND status = 'executing'
      `).run(reason, invocationId);
      return { ok: true as const, record: deps.getInvocation(invocationId)!, immediate: false };
    }
    if (row.status === 'cancelling') {
      return { ok: true as const, record: deps.mapInvocationRow(row), immediate: false };
    }
    return {
      ok: false as const,
      errorCode: 'INVALID_STATE_TRANSITION' as DeckErrorCode,
      message: `Invocation '${invocationId}' is already in terminal status '${row.status}'.`,
    };
  });
  return tx();
}

export function reconcileUncertainInvocationRow(
  db: SqliteDatabase,
  invocationId: string,
  finalStatus: 'succeeded' | 'failed' | 'cancelled',
  note: string,
  getInvocation: (id: string) => DeckInvocationRecord | null
): { ok: true; record: DeckInvocationRecord } | { ok: false; errorCode: DeckErrorCode; message: string } {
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
  return { ok: true, record: getInvocation(invocationId)! };
}

export function recoverInterruptedInvocationRows(db: SqliteDatabase): number {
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
