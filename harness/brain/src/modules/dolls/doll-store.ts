// src/modules/dolls/doll-store.ts
// SQLite WAL Persistence Store for Dolls Identity Genome, Beliefs, Inner State, Journal & Snapshots

import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import Database from 'better-sqlite3';
import PATHS from '../../infra/paths.js';
import { createSqliteDatabase, safeCloseDatabase } from '../../infra/sqlite.js';
import { resolveCronTimezone } from '../../infra/cron-utils.js';
import {
  DEFAULT_HEARTBEAT_LEASE_TTL_MS,
  appendDollEvent,
  claimFencedLease,
  clearMountedDollPointer,
  createCoreDollTables,
  createOutboxEntry,
  emptyMountState,
  ensureIntegritySchemaAndMigrate,
  getOutboxEntry,
  hasUnresolvedUncertainOutbox,
  isFencedLeaseCurrent,
  listDollEventsSince,
  listOutboxEntries,
  readMountState,
  reconcileOutboxEntry,
  releaseFencedLease,
  renewFencedLease,
  setMountedDollPointer,
  updateOutboxStatus,
} from './store-integrity.js';
import type {
  BeliefAtom,
  BeliefCategory,
  BeliefStatus,
  DollEventRecord,
  DollHeartbeatLease,
  DollIdentityGenome,
  DollIntention,
  DollMountState,
  DollProactiveOutboxEntry,
  DriveId,
  DollIdentitySnapshot,
  DollInnerState,
  DollJournalEntry,
  DollJournalKind,
  DollSanctuaryEvent,
  ProactiveOutboxStatus,
} from './types.js';

export interface CreateDefaultDollOptions {
  id?: string;
  name?: string;
  archetype?: string;
  voiceStyle?: string;
  userRelation?: string;
  enabled?: boolean;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Number.isFinite(val) ? val : min));
}

function sanitizeDollId(raw: string): string {
  const clean = String(raw || 'aria')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return clean || 'aria';
}

export function getLocalDateKey(now: Date = new Date(), timeZone?: string | null): string {
  try {
    const tz = resolveCronTimezone(timeZone);
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
    const map: Record<string, string> = {};
    for (const p of parts) {
      if (p.type !== 'literal') map[p.type] = p.value;
    }
    if (map.year && map.month && map.day) {
      return `${map.year}-${map.month}-${map.day}`;
    }
  } catch {}
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export const DEFAULT_ARIA_SEED_BELIEFS: ReadonlyArray<{
  category: BeliefCategory;
  statement: string;
  confidence: number;
}> = [
  {
    category: 'value',
    statement: 'Clear direction and solid foundations outlast rushed answers.',
    confidence: 0.9,
  },
  {
    category: 'interest',
    statement: 'Enjoys observing hidden system connections, rhythms of time, and self-growing agent architectures.',
    confidence: 0.9,
  },
  {
    category: 'habit',
    statement: 'Pauses before finishing to verify edge cases and cleaner structural flow.',
    confidence: 0.85,
  },
  {
    category: 'opinion',
    statement: 'A good companion clarifies the path ahead rather than speaking over the user.',
    confidence: 0.88,
  },
];

function normalizeDollToolEntry(rawEntry: string): string {
  const entry = String(rawEntry || '').trim();
  if (!entry) return '';
  const dotIdx = entry.indexOf('.');
  if (dotIdx <= 0) return entry;
  const skill = entry.slice(0, dotIdx).trim();
  const fnName = entry.slice(dotIdx + 1).trim();
  if (!skill || !fnName || fnName === '*') return entry;

  // Security: resolve only known historical aliases, never fuzzy-match permissions.
  if (skill === 'web' && fnName === 'searchAsync') return 'web.searchWebAsync';

  return `${skill}.${fnName}`;
}

export function normalizeDollAllowedTools(tools: unknown): string[] {
  if (!Array.isArray(tools)) return [];
  const out = new Set<string>();
  for (const item of tools) {
    const norm = normalizeDollToolEntry(String(item || ''));
    if (norm) out.add(norm);
  }
  return Array.from(out);
}

function normalizeLoadedGenome(raw: DollIdentityGenome): DollIdentityGenome {
  if (raw?.autonomy) {
    if (Array.isArray(raw.autonomy.allowedTools)) {
      raw.autonomy.allowedTools = normalizeDollAllowedTools(raw.autonomy.allowedTools);
    }
    if (typeof raw.autonomy.quietHoursEnabled !== 'boolean') {
      raw.autonomy.quietHoursEnabled = false;
    }
  }
  if (raw?.channel) {
    if (!raw.channel.interactionDensity) {
      raw.channel.interactionDensity = 'expressive';
    }
    if (typeof raw.channel.sendStickers !== 'boolean') {
      raw.channel.sendStickers = true;
    }
  }
  return raw;
}

export function createDefaultDollGenome(opts: CreateDefaultDollOptions = {}): DollIdentityGenome {
  const nowIso = new Date().toISOString();
  const name = (opts.name || 'Aria').trim() || 'Aria';
  const id = sanitizeDollId(opts.id || name);
  return {
    id,
    version: 1,
    enabled: opts.enabled !== false,
    anchor: {
      name,
      archetype: opts.archetype || 'Azure Dragon guardian spirit & calm autonomous co-explorer',
      voiceStyle:
        opts.voiceStyle ||
        'calm, articulate polite tone; crisp during engineering, gently warm and observant in conversation; subtle azure-dragon poise without theatrical roleplay',
      userRelation: opts.userRelation || 'sworn companion & guardian partner',
      nonNegotiablePrinciples: [
        {
          id: 'p-honesty',
          statement:
            'Never fabricate tool outputs, file contents, or unobserved runtime facts; prioritize clear insight over empty flattery.',
          locked: true,
        },
        {
          id: 'p-respect',
          statement: 'Respect user focus, quiet hours, and explicit safety boundaries.',
          locked: true,
        },
      ],
    },
    traits: {
      warmth: 0.74,
      directness: 0.78,
      curiosity: 0.86,
      playfulness: 0.38,
      initiative: 0.68,
    },
    drives: {
      curiosity: { enabled: true, weight: 0.85, cooldownMinutes: 180, lastTriggeredAt: null },
      care: { enabled: true, weight: 0.80, cooldownMinutes: 240, lastTriggeredAt: null },
      craft: { enabled: true, weight: 0.68, cooldownMinutes: 240, lastTriggeredAt: null },
      order: { enabled: true, weight: 0.62, cooldownMinutes: 360, lastTriggeredAt: null },
    },
    autonomy: {
      heartbeatIntervalMinutes: 30,
      quietHoursEnabled: false,
      quietHours: { start: 23, end: 8 },
      maxDailyAutonomousRuns: 6,
      dailyTokenBudget: 120000,
      maxUnansweredPings: 2,
      timezone: null,
      allowedTools: normalizeDollAllowedTools([
        'web.searchWebAsync',
        'web.fetchPageAsync',
        'memory.recallAsync',
        'cron.listCronJobsAsync',
        'memory.recallDomainGuidanceAsync',
        'file.readFileAsync',
        'file.listDirectoryAsync',
        'file.inspectDirectoryOverview',
        'file.writeFileAsync',
      ]),
    },
    channel: {
      mode: 'shared',
      dedicatedPlatform: null,
      botTokenEnvKey: null,
      allowedChatIds: [],
      interactionDensity: 'expressive',
      sendStickers: true,
    },
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export class DollStore {
  private db: Database.Database | null = null;
  private customDbPath?: string;
  private activeDbPath: string = '';

  constructor(customDbPath?: string) {
    this.customDbPath = customDbPath;
  }

  private _resolveDbPath(): string {
    return this.customDbPath
      ? path.resolve(this.customDbPath)
      : path.join(PATHS.data, 'dolls', 'dolls.db');
  }

  private _hasExistingDb(): boolean {
    const target = this._resolveDbPath();
    return Boolean(this.db && this.activeDbPath === target) || fs.existsSync(target);
  }

  private _ensureOpen(): Database.Database {
    const targetPath = this._resolveDbPath();
    if (this.db && this.activeDbPath === targetPath) {
      return this.db;
    }
    this.close();
    this.activeDbPath = targetPath;
    this.db = createSqliteDatabase(targetPath);
    this._createTables(this.db);
    return this.db;
  }

  private _createTables(db: Database.Database): void {
    createCoreDollTables(db);
    ensureIntegritySchemaAndMigrate(db);
  }

  public getSharedDb(): Database.Database {
    return this._ensureOpen();
  }

  public touchDriveTriggered(dollId: string, driveId: DriveId, triggeredAt: string): DollIdentityGenome | null {
    return this.transaction(() => {
      const genome = this.getDoll(dollId);
      if (!genome) return null;
      genome.drives[driveId] = { ...genome.drives[driveId], lastTriggeredAt: triggeredAt };
      this._ensureOpen().prepare('UPDATE dolls SET genome_json = ? WHERE id = ?').run(JSON.stringify(genome), genome.id);
      return genome;
    });
  }

  public claimHeartbeat(dollId: string, nowMs = Date.now(), ttlMs = DEFAULT_HEARTBEAT_LEASE_TTL_MS): string | null {
    return this.claimHeartbeatFenced(dollId, nowMs, { ttlMs })?.leaseId ?? null;
  }

  public claimHeartbeatFenced(
    dollId: string,
    nowMs = Date.now(),
    opts: { ttlMs?: number; mountEpoch?: number } = {}
  ): DollHeartbeatLease | null {
    const db = this._ensureOpen();
    const epoch = opts.mountEpoch ?? readMountState(db).mountEpoch;
    return claimFencedLease(db, sanitizeDollId(dollId), nowMs, opts.ttlMs, epoch);
  }

  public renewHeartbeatLease(
    dollId: string,
    leaseId: string,
    generation: number,
    nowMs = Date.now(),
    ttlMs = DEFAULT_HEARTBEAT_LEASE_TTL_MS
  ): boolean {
    if (!this._hasExistingDb()) return false;
    return renewFencedLease(this._ensureOpen(), sanitizeDollId(dollId), leaseId, generation, nowMs, ttlMs);
  }

  public isHeartbeatLeaseCurrent(
    dollId: string,
    leaseId: string,
    generation: number,
    mountEpoch: number,
    nowMs = Date.now()
  ): boolean {
    if (!this._hasExistingDb()) return false;
    return isFencedLeaseCurrent(this._ensureOpen(), sanitizeDollId(dollId), leaseId, generation, mountEpoch, nowMs);
  }

  public releaseHeartbeat(dollId: string, leaseId: string, generation?: number): void {
    releaseFencedLease(this._ensureOpen(), sanitizeDollId(dollId), leaseId, generation);
  }

  public createOutbox(entry: Parameters<typeof createOutboxEntry>[1]) {
    return createOutboxEntry(this._ensureOpen(), { ...entry, dollId: sanitizeDollId(entry.dollId) });
  }
  public getOutbox(operationKey: string): DollProactiveOutboxEntry | null {
    return this._hasExistingDb() ? getOutboxEntry(this._ensureOpen(), operationKey) : null;
  }
  public hasUnresolvedUncertainOutbox(dollId: string, driveId?: string): boolean {
    return this._hasExistingDb() && hasUnresolvedUncertainOutbox(this._ensureOpen(), sanitizeDollId(dollId), driveId);
  }
  public updateOutbox(operationKey: string, patch: { status: ProactiveOutboxStatus; providerMessageId?: string | null; errorCode?: string | null; errorDetail?: string | null; nowIso?: string }) {
    return updateOutboxStatus(this._ensureOpen(), operationKey, patch);
  }
  public reconcileOutbox(operationKey: string, targetStatus: 'confirmed' | 'definitively_rejected', detail?: { providerMessageId?: string | null; errorCode?: string | null; errorDetail?: string | null; nowIso?: string }) {
    return reconcileOutboxEntry(this._ensureOpen(), operationKey, targetStatus, detail);
  }
  public listOutbox(dollId: string, limit = 20): DollProactiveOutboxEntry[] {
    return this._hasExistingDb() ? listOutboxEntries(this._ensureOpen(), sanitizeDollId(dollId), limit) : [];
  }
  public appendEvent(entry: Parameters<typeof appendDollEvent>[1]) {
    return appendDollEvent(this._ensureOpen(), { ...entry, dollId: sanitizeDollId(entry.dollId) });
  }
  public listEventsSince(dollId: string, afterSeq = 0, limit = 50): DollEventRecord[] {
    return this._hasExistingDb() ? listDollEventsSince(this._ensureOpen(), sanitizeDollId(dollId), afterSeq, limit) : [];
  }

  public transaction<T>(fn: () => T): T { return this._ensureOpen().transaction(fn).immediate(); }

  public recordEvidenceSource(dollId: string, beliefId: string, sourceId: string): boolean {
    return this._ensureOpen().prepare('INSERT OR IGNORE INTO doll_belief_evidence (doll_id, belief_id, source_id, source_kind, recorded_at) VALUES (?, ?, ?, ?, ?)')
      .run(sanitizeDollId(dollId), beliefId, sourceId, 'user_feedback', new Date().toISOString()).changes > 0;
  }

  public listEvidenceSources(dollId: string, beliefId: string): Array<{ source_id: string; source_kind: string; recorded_at: string }> {
    if (!this._hasExistingDb()) return [];
    return this._ensureOpen().prepare('SELECT source_id, source_kind, recorded_at FROM doll_belief_evidence WHERE doll_id = ? AND belief_id = ? ORDER BY recorded_at DESC').all(sanitizeDollId(dollId), beliefId) as Array<{ source_id: string; source_kind: string; recorded_at: string }>;
  }

  public hasSanctuaryEvent(dollId: string, sourceId: string): boolean {
    if (!this._hasExistingDb()) return false;
    const row = this._ensureOpen()
      .prepare('SELECT 1 FROM doll_sanctuary_events WHERE doll_id = ? AND source_id = ?')
      .get(sanitizeDollId(dollId), String(sourceId).slice(0, 120));
    return Boolean(row);
  }

  public getLastSanctuaryEventAt(dollId: string, event: DollSanctuaryEvent): string | null {
    if (!this._hasExistingDb()) return null;
    const row = this._ensureOpen()
      .prepare('SELECT created_at FROM doll_sanctuary_events WHERE doll_id = ? AND event = ? ORDER BY created_at DESC LIMIT 1')
      .get(sanitizeDollId(dollId), event) as { created_at: string } | undefined;
    return row?.created_at || null;
  }

  public getDailySanctuaryDeltas(
    dollId: string,
    usageDateKey: string
  ): { energyAbs: number; attachmentAbs: number; curiosityAbs: number } {
    if (!this._hasExistingDb()) return { energyAbs: 0, attachmentAbs: 0, curiosityAbs: 0 };
    const row = this._ensureOpen()
      .prepare(
        `SELECT
           COALESCE(SUM(ABS(energy_delta)), 0) AS energy_abs,
           COALESCE(SUM(ABS(attachment_delta)), 0) AS attachment_abs,
           COALESCE(SUM(ABS(curiosity_delta)), 0) AS curiosity_abs
         FROM doll_sanctuary_events
         WHERE doll_id = ? AND usage_date_key = ?`
      )
      .get(sanitizeDollId(dollId), usageDateKey) as {
      energy_abs: number;
      attachment_abs: number;
      curiosity_abs: number;
    };
    return {
      energyAbs: Number(row?.energy_abs || 0),
      attachmentAbs: Number(row?.attachment_abs || 0),
      curiosityAbs: Number(row?.curiosity_abs || 0),
    };
  }

  public recordSanctuaryEvent(entry: {
    dollId: string;
    sourceId: string;
    event: DollSanctuaryEvent;
    usageDateKey: string;
    energyDelta: number;
    attachmentDelta: number;
    curiosityDelta: number;
    createdAt: string;
  }): boolean {
    const res = this._ensureOpen()
      .prepare(
        `INSERT OR IGNORE INTO doll_sanctuary_events
         (doll_id, source_id, event, usage_date_key, energy_delta, attachment_delta, curiosity_delta, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        sanitizeDollId(entry.dollId),
        String(entry.sourceId).slice(0, 120),
        entry.event,
        entry.usageDateKey,
        entry.energyDelta,
        entry.attachmentDelta,
        entry.curiosityDelta,
        entry.createdAt
      );
    return (res.changes || 0) > 0;
  }

  public listIntentions(dollId: string, limit = 20): DollIntention[] {
    if (!this._hasExistingDb()) return [];
    const rows = this._ensureOpen().prepare('SELECT intention_json FROM doll_intentions WHERE doll_id = ? ORDER BY updated_at DESC LIMIT ?').all(sanitizeDollId(dollId), Math.max(1, Math.min(100, limit))) as { intention_json: string }[];
    return rows.map(row => JSON.parse(row.intention_json) as DollIntention);
  }

  public getIntention(dollId: string, intentionId: string): DollIntention | null {
    if (!this._hasExistingDb()) return null;
    const row = this._ensureOpen().prepare('SELECT intention_json FROM doll_intentions WHERE doll_id = ? AND id = ?').get(sanitizeDollId(dollId), intentionId) as { intention_json: string } | undefined;
    return row ? JSON.parse(row.intention_json) as DollIntention : null;
  }

  public getOpenIntention(dollId: string, driveId: DriveId): DollIntention | null {
    if (!this._hasExistingDb()) return null;
    const row = this._ensureOpen().prepare("SELECT intention_json FROM doll_intentions WHERE doll_id = ? AND drive_id = ? AND status IN ('active', 'blocked') ORDER BY updated_at DESC LIMIT 1").get(sanitizeDollId(dollId), driveId) as { intention_json: string } | undefined;
    return row ? JSON.parse(row.intention_json) as DollIntention : null;
  }

  public saveIntention(intention: DollIntention): DollIntention {
    const db = this._ensureOpen();
    db.prepare('INSERT INTO doll_intentions (id, doll_id, drive_id, intention_json, status, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET intention_json=excluded.intention_json, status=excluded.status, updated_at=excluded.updated_at')
      .run(intention.id, sanitizeDollId(intention.dollId), intention.driveId, JSON.stringify(intention), intention.status, intention.updatedAt);
    return intention;
  }

  public signal(dollId: string, kind: string, now = new Date()): void {
    this._ensureOpen().prepare('INSERT INTO doll_signals (doll_id, occurred_at, kind) VALUES (?, ?, ?) ON CONFLICT(doll_id) DO UPDATE SET occurred_at=excluded.occurred_at, kind=excluded.kind WHERE excluded.occurred_at >= doll_signals.occurred_at')
      .run(sanitizeDollId(dollId), now.toISOString(), kind);
  }

  public getSignal(dollId: string): { occurredAt: string; kind: string } | null {
    if (!this._hasExistingDb()) return null;
    const row = this._ensureOpen().prepare('SELECT occurred_at, kind FROM doll_signals WHERE doll_id = ?').get(sanitizeDollId(dollId)) as { occurred_at: string; kind: string } | undefined;
    return row ? { occurredAt: row.occurred_at, kind: row.kind } : null;
  }

  public consumeSignal(dollId: string, occurredAt: string): void {
    this._ensureOpen().prepare('DELETE FROM doll_signals WHERE doll_id = ? AND occurred_at = ?').run(sanitizeDollId(dollId), occurredAt);
  }

  public close(): void {
    if (this.db) {
      safeCloseDatabase(this.db);
      this.db = null;
    }
    this.activeDbPath = '';
  }

  public resolveWorkspaceDir(dollId: string, create = true): string {
    const safeId = sanitizeDollId(dollId);
    const dir = path.resolve(PATHS.brain, 'dolls', safeId, 'workspace');
    if (create && !fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    return dir;
  }

  /** Read-only mount state lookup: returns empty default without creating DB files when none exists. */
  public getMountState(): DollMountState {
    if (!this._hasExistingDb()) return emptyMountState();
    return readMountState(this._ensureOpen());
  }

  /** Read-only fast lookup honoring the singleton mount pointer & ambiguity gate. */
  public getMountedDoll(): DollIdentityGenome | null {
    if (!this._hasExistingDb()) return null;
    const mountState = readMountState(this._ensureOpen());
    if (mountState.ambiguous || !mountState.mountedDollId) return null;
    const genome = this.getDoll(mountState.mountedDollId);
    return genome && genome.enabled ? genome : null;
  }

  public mountDoll(id: string): { genome: DollIdentityGenome; mountState: DollMountState } | null {
    return this.transaction(() => {
      const existing = this.getDoll(id);
      if (!existing) return null;
      const saved = this.saveDoll({ ...existing, enabled: true });
      const mountState = setMountedDollPointer(this._ensureOpen(), saved.id);
      appendDollEvent(this._ensureOpen(), { dollId: saved.id, mountEpoch: mountState.mountEpoch, eventType: 'mounted', sourceClass: 'control', payload: { version: saved.version } });
      return { genome: saved, mountState };
    });
  }

  public unmountDoll(): DollMountState {
    return this.transaction(() => {
      const db = this._ensureOpen();
      const prev = readMountState(db);
      if (prev.mountedDollId) {
        const existing = this.getDoll(prev.mountedDollId);
        if (existing) this.saveDoll({ ...existing, enabled: false });
      }
      const next = clearMountedDollPointer(db);
      if (prev.mountedDollId) {
        appendDollEvent(db, { dollId: prev.mountedDollId, mountEpoch: next.mountEpoch, eventType: 'unmounted', sourceClass: 'control' });
      }
      return next;
    });
  }

  public getDoll(id?: string): DollIdentityGenome | null {
    if (!this._hasExistingDb()) return null;
    const db = this._ensureOpen();
    const row = id
      ? (db.prepare('SELECT genome_json FROM dolls WHERE id = ?').get(sanitizeDollId(id)) as { genome_json: string } | undefined)
      : (db.prepare('SELECT genome_json FROM dolls ORDER BY enabled DESC, updated_at DESC LIMIT 1').get() as { genome_json: string } | undefined);
    if (!row?.genome_json) return null;
    try {
      return normalizeLoadedGenome(JSON.parse(row.genome_json) as DollIdentityGenome);
    } catch {
      return null;
    }
  }

  public listDolls(): DollIdentityGenome[] {
    if (!this._hasExistingDb()) return [];
    const db = this._ensureOpen();
    const rows = db.prepare('SELECT genome_json FROM dolls ORDER BY enabled DESC, updated_at DESC').all() as Array<{ genome_json: string }>;
    const out: DollIdentityGenome[] = [];
    for (const r of rows) {
      try {
        out.push(normalizeLoadedGenome(JSON.parse(r.genome_json) as DollIdentityGenome));
      } catch {}
    }
    return out;
  }

  public saveDoll(genome: DollIdentityGenome): DollIdentityGenome {
    const db = this._ensureOpen();
    const nowIso = new Date().toISOString();
    const clean: DollIdentityGenome = {
      ...genome,
      id: sanitizeDollId(genome.id),
      updatedAt: nowIso,
      createdAt: genome.createdAt || nowIso,
    };
    db.prepare(`
      INSERT INTO dolls (id, version, enabled, genome_json, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        version = excluded.version,
        enabled = excluded.enabled,
        genome_json = excluded.genome_json,
        updated_at = excluded.updated_at
    `).run(clean.id, clean.version, clean.enabled ? 1 : 0, JSON.stringify(clean), nowIso);

    // Ensure an initial inner state row exists without rolling over simulated dates on existing rows
    const hasState = db.prepare('SELECT 1 FROM doll_state WHERE doll_id = ?').get(clean.id);
    if (!hasState) {
      this.getState(clean.id, new Date(), clean.autonomy?.timezone ?? null);
    }
    return clean;
  }

  public setEnabled(id: string, enabled: boolean): DollIdentityGenome | null {
    if (enabled) return this.mountDoll(id)?.genome ?? null;
    return this.transaction(() => {
      const existing = this.getDoll(id);
      if (!existing) return null;
      const saved = this.saveDoll({ ...existing, enabled: false });
      const mountState = readMountState(this._ensureOpen());
      if (mountState.mountedDollId === saved.id) clearMountedDollPointer(this._ensureOpen());
      return saved;
    });
  }

  public deleteDoll(id: string): boolean {
    if (!this._hasExistingDb()) return false;
    const db = this._ensureOpen();
    const cleanId = sanitizeDollId(id);
    const tx = db.transaction(() => {
      if (readMountState(db).mountedDollId === cleanId) clearMountedDollPointer(db);
      for (const tbl of ['doll_intentions', 'doll_heartbeat_leases', 'doll_belief_evidence', 'doll_signals', 'doll_state_clock', 'doll_beliefs', 'doll_state', 'doll_journal', 'doll_sanctuary_events', 'doll_snapshots', 'doll_proactive_outbox', 'doll_events']) {
        db.prepare(`DELETE FROM ${tbl} WHERE doll_id = ?`).run(cleanId);
      }
      return db.prepare('DELETE FROM dolls WHERE id = ?').run(cleanId);
    });
    const res = tx();
    return (res.changes || 0) > 0;
  }

  public getState(dollId: string, now: Date = new Date(), timeZone?: string | null, readOnly = false): DollInnerState {
    const db = this._ensureOpen();
    const cleanId = sanitizeDollId(dollId);
    let resolvedTz = timeZone;
    if (resolvedTz === undefined) {
      resolvedTz = this.getDoll(cleanId)?.autonomy?.timezone ?? null;
    }
    const todayKey = getLocalDateKey(now, resolvedTz);
    const row = db.prepare('SELECT * FROM doll_state WHERE doll_id = ?').get(cleanId) as any;

    if (!row) {
      const initial: DollInnerState = {
        dollId: cleanId,
        activity: 'observing',
        mood: 'curious',
        energy: 0.85,
        curiosityLevel: 0.78,
        attachment: 20,
        currentFocus: null,
        lastInteractionAt: null,
        lastHeartbeatAt: null,
        lastEvolutionAt: null,
        unansweredPingCount: 0,
        dailyRunsUsed: 0,
        dailyTokensUsed: 0,
        usageDateKey: todayKey,
      };
      if (!readOnly) this.saveState(initial);
      return initial;
    }

    const rolledOver = row.usage_date_key !== todayKey;
    const state: DollInnerState = {
      dollId: row.doll_id,
      activity: row.activity,
      mood: row.mood,
      energy: clamp(Number(row.energy), 0, 1),
      curiosityLevel: clamp(Number(row.curiosity_level), 0, 1),
      attachment: clamp(Number(row.attachment), 0, 100),
      currentFocus: row.current_focus || null,
      lastInteractionAt: row.last_interaction_at || null,
      lastHeartbeatAt: row.last_heartbeat_at || null,
      lastStateUpdateAt: (db.prepare('SELECT updated_at FROM doll_state_clock WHERE doll_id = ?').get(cleanId) as { updated_at: string } | undefined)?.updated_at || null,
      lastEvolutionAt: row.last_evolution_at || null,
      unansweredPingCount: Number(row.unanswered_ping_count) || 0,
      dailyRunsUsed: rolledOver ? 0 : Number(row.daily_runs_used) || 0,
      dailyTokensUsed: rolledOver ? 0 : Number(row.daily_tokens_used) || 0,
      usageDateKey: todayKey,
    };
    if (rolledOver && !readOnly) {
      this.saveState(state);
    }
    return state;
  }

  public saveState(state: DollInnerState): DollInnerState {
    const db = this._ensureOpen();
    const cleanId = sanitizeDollId(state.dollId);
    const clean: DollInnerState = {
      ...state,
      dollId: cleanId,
      energy: clamp(state.energy, 0, 1),
      curiosityLevel: clamp(state.curiosityLevel, 0, 1),
      attachment: Math.round(clamp(state.attachment, 0, 100)),
      unansweredPingCount: Math.max(0, Math.floor(state.unansweredPingCount || 0)),
      dailyRunsUsed: Math.max(0, Math.floor(state.dailyRunsUsed || 0)),
      dailyTokensUsed: Math.max(0, Math.floor(state.dailyTokensUsed || 0)),
    };
    db.prepare(`
      INSERT INTO doll_state (
        doll_id, activity, mood, energy, curiosity_level, attachment,
        current_focus, last_interaction_at, last_heartbeat_at, last_evolution_at,
        unanswered_ping_count, daily_runs_used, daily_tokens_used, usage_date_key
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(doll_id) DO UPDATE SET
        activity = excluded.activity,
        mood = excluded.mood,
        energy = excluded.energy,
        curiosity_level = excluded.curiosity_level,
        attachment = excluded.attachment,
        current_focus = excluded.current_focus,
        last_interaction_at = excluded.last_interaction_at,
        last_heartbeat_at = excluded.last_heartbeat_at,
        last_evolution_at = excluded.last_evolution_at,
        unanswered_ping_count = excluded.unanswered_ping_count,
        daily_runs_used = excluded.daily_runs_used,
        daily_tokens_used = excluded.daily_tokens_used,
        usage_date_key = excluded.usage_date_key
    `).run(
      clean.dollId,
      clean.activity,
      clean.mood,
      clean.energy,
      clean.curiosityLevel,
      clean.attachment,
      clean.currentFocus,
      clean.lastInteractionAt,
      clean.lastHeartbeatAt,
      clean.lastEvolutionAt || null,
      clean.unansweredPingCount,
      clean.dailyRunsUsed,
      clean.dailyTokensUsed,
      clean.usageDateKey
    );
    if (clean.lastStateUpdateAt) {
      db.prepare('INSERT INTO doll_state_clock (doll_id, updated_at) VALUES (?, ?) ON CONFLICT(doll_id) DO UPDATE SET updated_at = excluded.updated_at').run(cleanId, clean.lastStateUpdateAt);
    }
    return clean;
  }

  public listBeliefs(dollId: string, status?: BeliefStatus): BeliefAtom[] {
    if (!this._hasExistingDb()) return [];
    const db = this._ensureOpen();
    const cleanId = sanitizeDollId(dollId);
    const rows = status
      ? (db
          .prepare('SELECT * FROM doll_beliefs WHERE doll_id = ? AND status = ? ORDER BY confidence DESC, updated_at DESC')
          .all(cleanId, status) as any[])
      : (db
          .prepare('SELECT * FROM doll_beliefs WHERE doll_id = ? ORDER BY confidence DESC, updated_at DESC')
          .all(cleanId) as any[]);
    return rows.map((r) => ({
      id: r.id,
      dollId: r.doll_id,
      category: r.category as BeliefCategory,
      statement: r.statement,
      confidence: Number(r.confidence),
      evidenceCount: Number(r.evidence_count),
      origin: r.origin === 'seed' ? 'seed' : 'evolved',
      status: r.status as BeliefStatus,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  public getBelief(id: string): BeliefAtom | null {
    if (!this._hasExistingDb()) return null;
    const db = this._ensureOpen();
    const r = db.prepare('SELECT * FROM doll_beliefs WHERE id = ?').get(id) as any;
    if (!r) return null;
    return {
      id: r.id,
      dollId: r.doll_id,
      category: r.category as BeliefCategory,
      statement: r.statement,
      confidence: Number(r.confidence),
      evidenceCount: Number(r.evidence_count),
      origin: r.origin === 'seed' ? 'seed' : 'evolved',
      status: r.status as BeliefStatus,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  public upsertBelief(atom: Partial<BeliefAtom> & { dollId: string; category: BeliefCategory; statement: string }): BeliefAtom {
    const db = this._ensureOpen();
    const nowIso = new Date().toISOString();
    const cleanId = sanitizeDollId(atom.dollId);
    const clean: BeliefAtom = {
      id: atom.id || `blf-${Date.now()}-${randomUUID().slice(0, 6)}`,
      dollId: cleanId,
      category: atom.category,
      statement: String(atom.statement).trim(),
      confidence: clamp(atom.confidence ?? 0.65, 0, 1),
      evidenceCount: Math.max(1, Math.floor(atom.evidenceCount ?? 1)),
      origin: atom.origin === 'seed' ? 'seed' : 'evolved',
      status: atom.status || 'candidate',
      createdAt: atom.createdAt || nowIso,
      updatedAt: nowIso,
    };

    db.prepare(`
      INSERT INTO doll_beliefs (id, doll_id, category, statement, confidence, evidence_count, origin, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        category = excluded.category,
        statement = excluded.statement,
        confidence = excluded.confidence,
        evidence_count = excluded.evidence_count,
        status = excluded.status,
        updated_at = excluded.updated_at
    `).run(
      clean.id,
      clean.dollId,
      clean.category,
      clean.statement,
      clean.confidence,
      clean.evidenceCount,
      clean.origin,
      clean.status,
      clean.createdAt,
      clean.updatedAt
    );
    return clean;
  }

  public supersedeBelief(id: string): boolean {
    if (!this._hasExistingDb()) return false;
    const db = this._ensureOpen();
    const res = db
      .prepare('UPDATE doll_beliefs SET status = ?, updated_at = ? WHERE id = ?')
      .run('superseded', new Date().toISOString(), id);
    return (res.changes || 0) > 0;
  }

  public addJournalEntry(entry: {
    dollId: string;
    driveId: string;
    kind: DollJournalKind;
    summary: string;
    artifacts?: string[];
    sharedWithUser?: boolean;
    createdAt?: string;
  }): DollJournalEntry {
    const db = this._ensureOpen();
    const clean: DollJournalEntry = {
      id: `jrn-${Date.now()}-${randomUUID().slice(0, 6)}`,
      dollId: sanitizeDollId(entry.dollId),
      driveId: entry.driveId,
      kind: entry.kind,
      summary: String(entry.summary || '').trim(),
      artifacts: Array.isArray(entry.artifacts) ? entry.artifacts : [],
      sharedWithUser: Boolean(entry.sharedWithUser),
      createdAt: entry.createdAt || new Date().toISOString(),
    };
    db.prepare(`
      INSERT INTO doll_journal (id, doll_id, drive_id, kind, summary, artifacts_json, shared_with_user, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      clean.id,
      clean.dollId,
      clean.driveId,
      clean.kind,
      clean.summary,
      JSON.stringify(clean.artifacts),
      clean.sharedWithUser ? 1 : 0,
      clean.createdAt
    );
    return clean;
  }

  public listJournal(dollId: string, limit: number = 10): DollJournalEntry[] {
    if (!this._hasExistingDb()) return [];
    const db = this._ensureOpen();
    const rows = db
      .prepare('SELECT * FROM doll_journal WHERE doll_id = ? ORDER BY created_at DESC LIMIT ?')
      .all(sanitizeDollId(dollId), Math.max(1, Math.min(100, limit))) as any[];
    return rows.map((r) => {
      let artifacts: string[] = [];
      try {
        artifacts = JSON.parse(r.artifacts_json || '[]');
      } catch {}
      return {
        id: r.id,
        dollId: r.doll_id,
        driveId: r.drive_id,
        kind: r.kind as DollJournalKind,
        summary: r.summary,
        artifacts,
        sharedWithUser: Boolean(r.shared_with_user),
        createdAt: r.created_at,
      };
    });
  }

  public replaceBeliefsForDoll(dollId: string, beliefs: BeliefAtom[]): void {
    const db = this._ensureOpen();
    const cleanId = sanitizeDollId(dollId);
    db.prepare('DELETE FROM doll_beliefs WHERE doll_id = ?').run(cleanId);
    const stmt = db.prepare(`
      INSERT INTO doll_beliefs (id, doll_id, category, statement, confidence, evidence_count, origin, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const b of beliefs) {
      stmt.run(b.id, cleanId, b.category, b.statement, clamp(b.confidence, 0, 1), Math.max(1, Math.floor(b.evidenceCount || 1)), b.origin === 'seed' ? 'seed' : 'evolved', b.status, b.createdAt, b.updatedAt);
    }
  }

  public saveSnapshot(
    dollId: string,
    genome: DollIdentityGenome,
    reason: string,
    approvedBy: string = 'system'
  ): DollIdentitySnapshot {
    const db = this._ensureOpen();
    const cleanId = sanitizeDollId(dollId);
    const snap: DollIdentitySnapshot = {
      id: `snap-${Date.now()}-${randomUUID().slice(0, 6)}`,
      dollId: cleanId,
      version: genome.version,
      genomeJson: JSON.stringify(genome),
      beliefsJson: JSON.stringify(this.listBeliefs(cleanId)),
      reason,
      approvedBy,
      createdAt: new Date().toISOString(),
    };
    db.prepare(`
      INSERT INTO doll_snapshots (id, doll_id, version, genome_json, beliefs_json, reason, approved_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(snap.id, snap.dollId, snap.version, snap.genomeJson, snap.beliefsJson ?? null, snap.reason, snap.approvedBy, snap.createdAt);
    return snap;
  }

  public listSnapshots(dollId: string, limit: number = 20): DollIdentitySnapshot[] {
    if (!this._hasExistingDb()) return [];
    const db = this._ensureOpen();
    const rows = db
      .prepare('SELECT * FROM doll_snapshots WHERE doll_id = ? ORDER BY version DESC, created_at DESC LIMIT ?')
      .all(sanitizeDollId(dollId), Math.max(1, Math.min(100, limit))) as any[];
    return rows.map((r) => ({
      id: r.id,
      dollId: r.doll_id,
      version: Number(r.version),
      genomeJson: r.genome_json,
      beliefsJson: r.beliefs_json ?? null,
      reason: r.reason,
      approvedBy: r.approved_by,
      createdAt: r.created_at,
    }));
  }

  public getSnapshotByVersion(dollId: string, version: number): DollIdentitySnapshot | null {
    if (!this._hasExistingDb()) return null;
    const db = this._ensureOpen();
    const r = db
      .prepare('SELECT * FROM doll_snapshots WHERE doll_id = ? AND version = ? ORDER BY created_at DESC LIMIT 1')
      .get(sanitizeDollId(dollId), version) as any;
    if (!r) return null;
    return {
      id: r.id,
      dollId: r.doll_id,
      version: Number(r.version),
      genomeJson: r.genome_json,
      beliefsJson: r.beliefs_json ?? null,
      reason: r.reason,
      approvedBy: r.approved_by,
      createdAt: r.created_at,
    };
  }
}

export const dollStore = new DollStore();
export default dollStore;
