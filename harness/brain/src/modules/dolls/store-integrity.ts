// src/modules/dolls/store-integrity.ts
// Additive SQLite integrity helpers for Doll mount singleton/epoch, fenced heartbeat leases,
// durable proactive outbox, and monotonic event log.
// Imports only node built-ins, better-sqlite3, and ./types.js to keep dependency graph acyclic.

import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type {
  DollEventRecord,
  DollHeartbeatLease,
  DollMountState,
  DollProactiveOutboxEntry,
  ProactiveOutboxStatus,
} from './types.js';

export const DOLL_SCHEMA_VERSION = '2';
export const DEFAULT_HEARTBEAT_LEASE_TTL_MS = 30 * 60_000;

export function createCoreDollTables(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS dolls (
      id TEXT PRIMARY KEY,
      version INTEGER NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      genome_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS doll_beliefs (
      id TEXT PRIMARY KEY,
      doll_id TEXT NOT NULL,
      category TEXT NOT NULL,
      statement TEXT NOT NULL,
      confidence REAL NOT NULL DEFAULT 0.5,
      evidence_count INTEGER NOT NULL DEFAULT 1,
      origin TEXT NOT NULL DEFAULT 'evolved',
      status TEXT NOT NULL DEFAULT 'candidate',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_doll_beliefs_doll_status ON doll_beliefs (doll_id, status);
    CREATE TABLE IF NOT EXISTS doll_state (
      doll_id TEXT PRIMARY KEY,
      activity TEXT NOT NULL DEFAULT 'observing',
      mood TEXT NOT NULL DEFAULT 'calm',
      energy REAL NOT NULL DEFAULT 0.85,
      curiosity_level REAL NOT NULL DEFAULT 0.75,
      attachment INTEGER NOT NULL DEFAULT 20,
      current_focus TEXT,
      last_interaction_at TEXT,
      last_heartbeat_at TEXT,
      last_evolution_at TEXT,
      unanswered_ping_count INTEGER NOT NULL DEFAULT 0,
      daily_runs_used INTEGER NOT NULL DEFAULT 0,
      daily_tokens_used INTEGER NOT NULL DEFAULT 0,
      usage_date_key TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS doll_journal (
      id TEXT PRIMARY KEY,
      doll_id TEXT NOT NULL,
      drive_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      summary TEXT NOT NULL,
      artifacts_json TEXT NOT NULL DEFAULT '[]',
      shared_with_user INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_doll_journal_doll_time ON doll_journal (doll_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS doll_intentions (
      id TEXT PRIMARY KEY,
      doll_id TEXT NOT NULL,
      drive_id TEXT NOT NULL,
      intention_json TEXT NOT NULL,
      status TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_doll_intentions ON doll_intentions (doll_id, drive_id, status, updated_at DESC);
    CREATE TABLE IF NOT EXISTS doll_heartbeat_leases (
      doll_id TEXT PRIMARY KEY,
      lease_id TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS doll_belief_evidence (
      doll_id TEXT NOT NULL,
      belief_id TEXT NOT NULL,
      source_id TEXT NOT NULL,
      source_kind TEXT NOT NULL,
      recorded_at TEXT NOT NULL,
      PRIMARY KEY (doll_id, belief_id, source_id)
    );
    CREATE TABLE IF NOT EXISTS doll_signals (
      doll_id TEXT PRIMARY KEY,
      occurred_at TEXT NOT NULL,
      kind TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS doll_state_clock (
      doll_id TEXT PRIMARY KEY,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS doll_snapshots (
      id TEXT PRIMARY KEY,
      doll_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      genome_json TEXT NOT NULL,
      reason TEXT NOT NULL,
      approved_by TEXT NOT NULL DEFAULT 'system',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_doll_snapshots_doll_ver ON doll_snapshots (doll_id, version DESC);
    CREATE TABLE IF NOT EXISTS doll_sanctuary_events (
      doll_id TEXT NOT NULL,
      source_id TEXT NOT NULL,
      event TEXT NOT NULL,
      usage_date_key TEXT NOT NULL,
      energy_delta REAL NOT NULL DEFAULT 0,
      attachment_delta REAL NOT NULL DEFAULT 0,
      curiosity_delta REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      PRIMARY KEY (doll_id, source_id)
    );
    CREATE INDEX IF NOT EXISTS idx_doll_sanctuary_day ON doll_sanctuary_events (doll_id, usage_date_key, event, created_at DESC);
  `);
}

function hasColumn(db: Database.Database, table: string, column: string): boolean {
  const rows = db.prepare(`PRAGMA table_info("${table}")`).all() as Array<{ name: string }>;
  return rows.some((r) => r.name === column);
}

/**
 * Ensures additive integrity tables & columns exist and backfills doll_mount_state
 * once per legacy database following ROADMAP.md §2:
 * - 0 enabled dolls  -> unmounted (epoch 0, ambiguous false)
 * - 1 enabled doll   -> mounted singleton (epoch 1, ambiguous false)
 * - 2+ enabled dolls -> ambiguous (mounted NULL, epoch 1, ambiguous true, preserves all candidates)
 */
export function ensureIntegritySchemaAndMigrate(db: Database.Database): void {
  const migrate = db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS doll_schema_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS doll_mount_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        mounted_doll_id TEXT,
        mount_epoch INTEGER NOT NULL DEFAULT 0,
        ambiguous INTEGER NOT NULL DEFAULT 0,
        candidate_ids_json TEXT NOT NULL DEFAULT '[]',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS doll_proactive_outbox (
        operation_key TEXT PRIMARY KEY,
        doll_id TEXT NOT NULL,
        mount_epoch INTEGER NOT NULL,
        lease_generation INTEGER NOT NULL,
        drive_id TEXT NOT NULL,
        channel_mode TEXT NOT NULL,
        target TEXT NOT NULL,
        message TEXT NOT NULL,
        status TEXT NOT NULL,
        provider_message_id TEXT,
        error_code TEXT,
        error_detail TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_doll_outbox_doll_status
        ON doll_proactive_outbox (doll_id, status, updated_at DESC);

      CREATE TABLE IF NOT EXISTS doll_events (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        event_key TEXT UNIQUE,
        doll_id TEXT NOT NULL,
        mount_epoch INTEGER NOT NULL DEFAULT 0,
        event_type TEXT NOT NULL,
        source_class TEXT NOT NULL,
        payload_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_doll_events_doll_seq
        ON doll_events (doll_id, seq DESC);
    `);

    if (!hasColumn(db, 'doll_heartbeat_leases', 'lease_generation')) {
      db.exec('ALTER TABLE doll_heartbeat_leases ADD COLUMN lease_generation INTEGER NOT NULL DEFAULT 1');
    }
    if (!hasColumn(db, 'doll_heartbeat_leases', 'mount_epoch')) {
      db.exec('ALTER TABLE doll_heartbeat_leases ADD COLUMN mount_epoch INTEGER NOT NULL DEFAULT 0');
    }
    if (!hasColumn(db, 'doll_snapshots', 'beliefs_json')) {
      db.exec('ALTER TABLE doll_snapshots ADD COLUMN beliefs_json TEXT');
    }

    const existingMount = db.prepare('SELECT id FROM doll_mount_state WHERE id = 1').get();
    const nowIso = new Date().toISOString();
    if (!existingMount) {
      const enabledRows = db
        .prepare('SELECT id FROM dolls WHERE enabled = 1 ORDER BY updated_at DESC')
        .all() as Array<{ id: string }>;

      if (enabledRows.length === 0) {
        db.prepare(`
          INSERT INTO doll_mount_state (id, mounted_doll_id, mount_epoch, ambiguous, candidate_ids_json, updated_at)
          VALUES (1, NULL, 0, 0, '[]', ?)
        `).run(nowIso);
      } else if (enabledRows.length === 1) {
        db.prepare(`
          INSERT INTO doll_mount_state (id, mounted_doll_id, mount_epoch, ambiguous, candidate_ids_json, updated_at)
          VALUES (1, ?, 1, 0, '[]', ?)
        `).run(enabledRows[0].id, nowIso);
      } else {
        const candidateIds = enabledRows.map((r) => r.id);
        db.prepare(`
          INSERT INTO doll_mount_state (id, mounted_doll_id, mount_epoch, ambiguous, candidate_ids_json, updated_at)
          VALUES (1, NULL, 1, 1, ?, ?)
        `).run(JSON.stringify(candidateIds), nowIso);
      }
    }

    db.prepare(`
      INSERT INTO doll_schema_meta (key, value, updated_at)
      VALUES ('schema_version', ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `).run(DOLL_SCHEMA_VERSION, nowIso);
  });

  migrate.immediate();
}

export function emptyMountState(): DollMountState {
  return {
    mountedDollId: null,
    mountEpoch: 0,
    ambiguous: false,
    ambiguousCandidateIds: [],
    updatedAt: '',
  };
}

export function readMountState(db: Database.Database): DollMountState {
  const row = db
    .prepare('SELECT mounted_doll_id, mount_epoch, ambiguous, candidate_ids_json, updated_at FROM doll_mount_state WHERE id = 1')
    .get() as
    | {
        mounted_doll_id: string | null;
        mount_epoch: number;
        ambiguous: number;
        candidate_ids_json: string;
        updated_at: string;
      }
    | undefined;
  if (!row) return emptyMountState();
  let candidateIds: string[] = [];
  try {
    const parsed = JSON.parse(row.candidate_ids_json || '[]');
    if (Array.isArray(parsed)) {
      candidateIds = parsed.filter((x): x is string => typeof x === 'string');
    }
  } catch {}
  return {
    mountedDollId: row.mounted_doll_id || null,
    mountEpoch: Number(row.mount_epoch || 0),
    ambiguous: Boolean(row.ambiguous),
    ambiguousCandidateIds: candidateIds,
    updatedAt: row.updated_at || '',
  };
}

export function setMountedDollPointer(db: Database.Database, cleanId: string, nowIso = new Date().toISOString()): DollMountState {
  const current = readMountState(db);
  const nextEpoch = current.mountEpoch + 1;
  db.prepare(`
    INSERT INTO doll_mount_state (id, mounted_doll_id, mount_epoch, ambiguous, candidate_ids_json, updated_at)
    VALUES (1, ?, ?, 0, '[]', ?)
    ON CONFLICT(id) DO UPDATE SET
      mounted_doll_id = excluded.mounted_doll_id,
      mount_epoch = excluded.mount_epoch,
      ambiguous = 0,
      candidate_ids_json = '[]',
      updated_at = excluded.updated_at
  `).run(cleanId, nextEpoch, nowIso);
  return {
    mountedDollId: cleanId,
    mountEpoch: nextEpoch,
    ambiguous: false,
    ambiguousCandidateIds: [],
    updatedAt: nowIso,
  };
}

export function clearMountedDollPointer(db: Database.Database, nowIso = new Date().toISOString()): DollMountState {
  const current = readMountState(db);
  const nextEpoch = current.mountEpoch + 1;
  db.prepare(`
    INSERT INTO doll_mount_state (id, mounted_doll_id, mount_epoch, ambiguous, candidate_ids_json, updated_at)
    VALUES (1, NULL, ?, 0, '[]', ?)
    ON CONFLICT(id) DO UPDATE SET
      mounted_doll_id = NULL,
      mount_epoch = excluded.mount_epoch,
      ambiguous = 0,
      candidate_ids_json = '[]',
      updated_at = excluded.updated_at
  `).run(nextEpoch, nowIso);
  return {
    mountedDollId: null,
    mountEpoch: nextEpoch,
    ambiguous: false,
    ambiguousCandidateIds: [],
    updatedAt: nowIso,
  };
}

export function claimFencedLease(
  db: Database.Database,
  cleanId: string,
  nowMs = Date.now(),
  ttlMs = DEFAULT_HEARTBEAT_LEASE_TTL_MS,
  mountEpoch = 0
): DollHeartbeatLease | null {
  const leaseId = randomUUID();
  const safeTtl = Math.max(1000, Number.isFinite(ttlMs) ? Math.floor(ttlMs) : DEFAULT_HEARTBEAT_LEASE_TTL_MS);
  const expiresAt = nowMs + safeTtl;
  const result = db
    .prepare(`
      INSERT INTO doll_heartbeat_leases (doll_id, lease_id, expires_at, lease_generation, mount_epoch)
      VALUES (?, ?, ?, 1, ?)
      ON CONFLICT(doll_id) DO UPDATE SET
        lease_id = excluded.lease_id,
        expires_at = excluded.expires_at,
        lease_generation = doll_heartbeat_leases.lease_generation + 1,
        mount_epoch = excluded.mount_epoch
      WHERE doll_heartbeat_leases.expires_at <= ?
    `)
    .run(cleanId, leaseId, expiresAt, mountEpoch, nowMs);
  if (!result.changes) return null;

  const row = db
    .prepare('SELECT lease_id, expires_at, lease_generation, mount_epoch FROM doll_heartbeat_leases WHERE doll_id = ?')
    .get(cleanId) as { lease_id: string; expires_at: number; lease_generation: number; mount_epoch: number } | undefined;
  if (!row || row.lease_id !== leaseId) return null;

  return {
    dollId: cleanId,
    leaseId: row.lease_id,
    generation: Number(row.lease_generation || 1),
    mountEpoch: Number(row.mount_epoch || 0),
    expiresAt: Number(row.expires_at),
  };
}

export function renewFencedLease(
  db: Database.Database,
  cleanId: string,
  leaseId: string,
  generation: number,
  nowMs = Date.now(),
  ttlMs = DEFAULT_HEARTBEAT_LEASE_TTL_MS
): boolean {
  const safeTtl = Math.max(1000, Number.isFinite(ttlMs) ? Math.floor(ttlMs) : DEFAULT_HEARTBEAT_LEASE_TTL_MS);
  const expiresAt = nowMs + safeTtl;
  const result = db
    .prepare(`
      UPDATE doll_heartbeat_leases
      SET expires_at = ?
      WHERE doll_id = ? AND lease_id = ? AND lease_generation = ? AND expires_at > ?
    `)
    .run(expiresAt, cleanId, leaseId, generation, nowMs);
  return (result.changes || 0) > 0;
}

export function isFencedLeaseCurrent(
  db: Database.Database,
  cleanId: string,
  leaseId: string,
  generation: number,
  mountEpoch: number,
  nowMs = Date.now()
): boolean {
  const row = db
    .prepare(`
      SELECT 1 FROM doll_heartbeat_leases
      WHERE doll_id = ? AND lease_id = ? AND lease_generation = ? AND mount_epoch = ? AND expires_at > ?
    `)
    .get(cleanId, leaseId, generation, mountEpoch, nowMs);
  return Boolean(row);
}

export function releaseFencedLease(
  db: Database.Database,
  cleanId: string,
  leaseId: string,
  generation?: number
): void {
  if (typeof generation === 'number' && Number.isFinite(generation)) {
    db.prepare('DELETE FROM doll_heartbeat_leases WHERE doll_id = ? AND lease_id = ? AND lease_generation = ?').run(
      cleanId,
      leaseId,
      generation
    );
    return;
  }
  db.prepare('DELETE FROM doll_heartbeat_leases WHERE doll_id = ? AND lease_id = ?').run(cleanId, leaseId);
}

function mapOutboxRow(row: any): DollProactiveOutboxEntry {
  return {
    operationKey: row.operation_key,
    dollId: row.doll_id,
    mountEpoch: Number(row.mount_epoch || 0),
    leaseGeneration: Number(row.lease_generation || 0),
    driveId: row.drive_id,
    channelMode: row.channel_mode === 'dedicated' ? 'dedicated' : 'shared',
    target: row.target,
    message: row.message,
    status: row.status as ProactiveOutboxStatus,
    providerMessageId: row.provider_message_id ?? null,
    errorCode: row.error_code ?? null,
    errorDetail: row.error_detail ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function getOutboxEntry(db: Database.Database, operationKey: string): DollProactiveOutboxEntry | null {
  const row = db
    .prepare('SELECT * FROM doll_proactive_outbox WHERE operation_key = ?')
    .get(operationKey);
  return row ? mapOutboxRow(row) : null;
}

export function createOutboxEntry(
  db: Database.Database,
  entry: {
    operationKey: string;
    dollId: string;
    mountEpoch: number;
    leaseGeneration: number;
    driveId: string;
    channelMode: 'shared' | 'dedicated';
    target: string;
    message: string;
    status?: ProactiveOutboxStatus;
    nowIso?: string;
  }
): { created: boolean; entry: DollProactiveOutboxEntry } {
  const nowIso = entry.nowIso || new Date().toISOString();
  const res = db
    .prepare(`
      INSERT OR IGNORE INTO doll_proactive_outbox (
        operation_key, doll_id, mount_epoch, lease_generation, drive_id,
        channel_mode, target, message, status, provider_message_id, error_code, error_detail,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?)
    `)
    .run(
      entry.operationKey,
      entry.dollId,
      entry.mountEpoch,
      entry.leaseGeneration,
      entry.driveId,
      entry.channelMode,
      entry.target,
      entry.message,
      entry.status || 'pending',
      nowIso,
      nowIso
    );
  const existing = getOutboxEntry(db, entry.operationKey)!;
  return { created: (res.changes || 0) > 0, entry: existing };
}

export function hasUnresolvedUncertainOutbox(
  db: Database.Database,
  cleanId: string,
  driveId?: string
): boolean {
  const row = driveId
    ? db
        .prepare("SELECT 1 FROM doll_proactive_outbox WHERE doll_id = ? AND drive_id = ? AND status = 'uncertain' LIMIT 1")
        .get(cleanId, driveId)
    : db
        .prepare("SELECT 1 FROM doll_proactive_outbox WHERE doll_id = ? AND status = 'uncertain' LIMIT 1")
        .get(cleanId);
  return Boolean(row);
}

export function updateOutboxStatus(
  db: Database.Database,
  operationKey: string,
  patch: {
    status: ProactiveOutboxStatus;
    providerMessageId?: string | null;
    errorCode?: string | null;
    errorDetail?: string | null;
    nowIso?: string;
  }
): DollProactiveOutboxEntry | null {
  const nowIso = patch.nowIso || new Date().toISOString();
  db.prepare(`
    UPDATE doll_proactive_outbox
    SET status = ?,
        provider_message_id = COALESCE(?, provider_message_id),
        error_code = ?,
        error_detail = ?,
        updated_at = ?
    WHERE operation_key = ?
  `).run(
    patch.status,
    patch.providerMessageId ?? null,
    patch.errorCode ?? null,
    patch.errorDetail ? String(patch.errorDetail).slice(0, 500) : null,
    nowIso,
    operationKey
  );
  return getOutboxEntry(db, operationKey);
}

export function reconcileOutboxEntry(
  db: Database.Database,
  operationKey: string,
  targetStatus: 'confirmed' | 'definitively_rejected',
  detail?: { providerMessageId?: string | null; errorCode?: string | null; errorDetail?: string | null; nowIso?: string }
): { updated: boolean; entry: DollProactiveOutboxEntry | null } {
  const existing = getOutboxEntry(db, operationKey);
  if (!existing) return { updated: false, entry: null };
  if (existing.status !== 'uncertain' && existing.status !== 'pending' && existing.status !== 'sent') {
    return { updated: false, entry: existing };
  }
  const updated = updateOutboxStatus(db, operationKey, {
    status: targetStatus,
    providerMessageId: detail?.providerMessageId ?? existing.providerMessageId,
    errorCode: detail?.errorCode ?? (targetStatus === 'confirmed' ? null : 'RECONCILED_REJECTED'),
    errorDetail: detail?.errorDetail ?? null,
    nowIso: detail?.nowIso,
  });
  return { updated: true, entry: updated };
}

export function listOutboxEntries(
  db: Database.Database,
  cleanId: string,
  limit = 20
): DollProactiveOutboxEntry[] {
  const rows = db
    .prepare('SELECT * FROM doll_proactive_outbox WHERE doll_id = ? ORDER BY updated_at DESC LIMIT ?')
    .all(cleanId, Math.max(1, Math.min(100, limit)));
  return rows.map(mapOutboxRow);
}

export function appendDollEvent(
  db: Database.Database,
  entry: {
    eventKey?: string | null;
    dollId: string;
    mountEpoch?: number;
    eventType: string;
    sourceClass: string;
    payload?: Record<string, unknown>;
    createdAt?: string;
  }
): { inserted: boolean; seq: number | null } {
  const createdAt = entry.createdAt || new Date().toISOString();
  const payloadJson = JSON.stringify(entry.payload || {});
  const res = db
    .prepare(`
      INSERT OR IGNORE INTO doll_events (event_key, doll_id, mount_epoch, event_type, source_class, payload_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      entry.eventKey ?? null,
      entry.dollId,
      entry.mountEpoch ?? 0,
      entry.eventType,
      entry.sourceClass,
      payloadJson,
      createdAt
    );
  const inserted = (res.changes || 0) > 0;
  return {
    inserted,
    seq: inserted ? Number(res.lastInsertRowid) : null,
  };
}

export function listDollEventsSince(
  db: Database.Database,
  cleanId: string,
  afterSeq = 0,
  limit = 50
): DollEventRecord[] {
  const rows = db
    .prepare('SELECT * FROM doll_events WHERE doll_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?')
    .all(cleanId, Math.max(0, Math.floor(afterSeq)), Math.max(1, Math.min(500, limit))) as any[];
  return rows.map((r) => ({
    seq: Number(r.seq),
    eventKey: r.event_key ?? null,
    dollId: r.doll_id,
    mountEpoch: Number(r.mount_epoch || 0),
    eventType: r.event_type,
    sourceClass: r.source_class,
    payloadJson: r.payload_json || '{}',
    createdAt: r.created_at,
  }));
}
