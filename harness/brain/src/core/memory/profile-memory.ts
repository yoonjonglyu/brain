// core/profile-memory.ts
// Cross-Session Profile Episodic & Work Context Memory Engine
// Prevents context window explosion via Micro-Header Capping (~200 tokens) & On-Demand Pull

import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { createSqliteDatabase, safeCloseDatabase } from '../../infra/sqlite.js';
import logger from '../../infra/log/index.js';
import config from '../../infra/config/index.js';
import PATHS, { isTestEnvironment } from '../../infra/paths.js';
import { PACKAGE_VERSION } from '../../infra/version.js';
import { ensureDir, readJson, writeJsonAtomic } from '../../infra/fs-utils.js';
import type { ProfileContextSnapshot } from '../../protocol/renderers.js';
import { calculateRelationshipTier } from '../profile/profile-utils.js';
import { tokenizeMemoryQuery, scoreMemoryText } from './profile-memory-scoring.js';
import {
  buildStoredProfileSummary,
  createDefaultProfileRecord,
  initProfileMemorySchema,
  rowToMemoryAtom,
  type StoredProfileSummary,
} from './profile-memory-schema.js';
import {
  assembleMicroHeaderSnapshot,
  searchProfileRecordFields,
  type MicroHeaderSnapshotOptions,
} from './profile-memory-snapshot.js';
import {
  backfillMissingAtomVectorsInDb,
  deleteAtomInDb,
  indexAtomEmbeddingInDb,
  listOpenCommitmentsInDb,
  queryAtomsInDb,
  queryAtomsSemanticInDb,
  resolveAtomInDb,
  setAtomVectorInDb,
  syncAtomFtsInDb,
  upsertAtomInDb,
} from './profile-memory-atoms.js';
import {
  autoCompactProfileAsyncOp,
  autoCompactProfileSyncOp,
  exportProfileSnapshotOp,
  importProfileSnapshotOp,
} from './profile-memory-compaction.js';
import type {
  MemoryAtomKind,
  MemoryAtomStatus,
  MemoryAtom,
  UpsertAtomInput,
  ProfileSnapshot,
  ProfileEpisode,
  ProfileRelationalState,
  ProfileMemoryRecord,
} from './profile-memory-types.js';

export type {
  MemoryAtomKind,
  MemoryAtomStatus,
  MemoryAtom,
  UpsertAtomInput,
  ProfileSnapshot,
  ProfileEpisode,
  ProfileRelationalState,
  ProfileMemoryRecord,
};

export class ProfileMemoryManager {
  private static readonly AUTO_COMPACT_COOLDOWN_MS = 5 * 60 * 1000;
  private _storageDir?: string;
  private _db?: Database.Database;
  private _ftsEnabled: boolean = false;
  private _lastAtomTsMs: number = 0;
  private _cachedUpdatedAt = new Map<string, string>();
  private _compactingProfiles = new Set<string>();
  private _lastCompactedAt = new Map<string, number>();
  get storageDir(): string { return this._storageDir || PATHS.profileMemory; }
  set storageDir(dir: string) {
    if (this._db) {
      this.close();
    }
    this._storageDir = dir;
    this.cache.clear();
    this._cachedUpdatedAt.clear();
  }
  public cache: Map<string, ProfileMemoryRecord>;

  constructor(storageDir?: string) {
    if (storageDir) this._storageDir = storageDir;
    this.cache = new Map<string, ProfileMemoryRecord>();
    ensureDir(this.storageDir);
  }

  ensureDirExists(): void {
    ensureDir(this.storageDir);
  }

  private _getDb(): Database.Database {
    if (this._db && this._db.open) {
      return this._db;
    }
    const dbPath = path.join(this.storageDir, 'profiles.db');
    this._db = createSqliteDatabase(dbPath);
    this._ftsEnabled = initProfileMemorySchema(this._db);
    return this._db;
  }

  close(): void {
    safeCloseDatabase(this._db, 'ProfileMemory');
    this._db = undefined;
    this._ftsEnabled = false;
  }

  getDatabase(): Database.Database {
    return this._getDb();
  }

  private _getFilePath(profileId: string): string {
    const safeId = path.basename(profileId).replace(/[^a-zA-Z0-9_\-]/g, '_');
    return path.join(this.storageDir, `${safeId}.json`);
  }

  /**
   * Load persistent episodic memory for a profile (with cross-process SQLite freshness check)
   */
  load(profileId: string): ProfileMemoryRecord {
    if (!profileId) profileId = 'developer';
    if (this.cache.has(profileId)) {
      // Cross-process freshness check: re-read from SQLite only if another process updated updated_at
      try {
        const db = this._getDb();
        const meta = db.prepare('SELECT updated_at FROM profiles WHERE profile_id = ?').get(profileId) as { updated_at: string } | undefined;
        const cachedTs = this._cachedUpdatedAt.get(profileId);
        if (!meta || (cachedTs && meta.updated_at === cachedTs)) {
          return this.cache.get(profileId)!;
        }
      } catch {
        return this.cache.get(profileId)!;
      }
    }

    let record: ProfileMemoryRecord | null = null;
    let dbUpdatedAt: string | undefined;

    // 1. SQLite lookup
    try {
      const db = this._getDb();
      const row = db.prepare('SELECT data, updated_at FROM profiles WHERE profile_id = ?').get(profileId) as { data: string; updated_at: string } | undefined;
      if (row && row.data) {
        record = JSON.parse(row.data);
        dbUpdatedAt = row.updated_at;
      }
    } catch (err: any) {
      logger.debug(`[ProfileMemory] SQLite read error for '${profileId}': ${err.message}`);
    }

    // 2. Legacy JSON file lookup and migration
    if (!record) {
      const filePath = this._getFilePath(profileId);
      record = readJson<ProfileMemoryRecord>(filePath);
      if (record) {
        try {
          const db = this._getDb();
          dbUpdatedAt = record.updatedAt || new Date().toISOString();
          db.prepare(`
            INSERT INTO profiles (profile_id, data, current_focus, current_scene, updated_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(profile_id) DO UPDATE SET
              data = excluded.data,
              current_focus = excluded.current_focus,
              current_scene = excluded.current_scene,
              updated_at = excluded.updated_at
          `).run(
            profileId,
            JSON.stringify(record),
            record.currentFocus || '',
            record.currentScene || '',
            dbUpdatedAt
          );
        } catch (migErr: any) {
          logger.debug(`[ProfileMemory] Legacy JSON migration skipped for '${profileId}': ${migErr?.message || migErr}`);
        }
      }
    }

    if (!record) {
      record = createDefaultProfileRecord(profileId);
    }

    if (!Array.isArray(record.episodes)) record.episodes = [];
    if (!record.userFacts) record.userFacts = {};

    this.cache.set(profileId, record);
    if (dbUpdatedAt) {
      this._cachedUpdatedAt.set(profileId, dbUpdatedAt);
    }
    return record;
  }

  /**
   * Persist profile memory
   */
  save(profileId: string, record: ProfileMemoryRecord): boolean {
    this.ensureDirExists();
    const prevTs = this._cachedUpdatedAt.get(profileId) || record.updatedAt;
    let nextTs = new Date().toISOString();
    if (prevTs && nextTs <= prevTs) {
      // Ensure strictly monotonic timestamp so rapid writes in the same millisecond still trigger cross-process cache invalidation
      nextTs = new Date(Date.parse(prevTs) + 1).toISOString();
    }
    record.updatedAt = nextTs;
    this.cache.set(profileId, record);

    // Persist to SQLite WAL Single Source of Truth (SSOT)
    try {
      const db = this._getDb();
      db.prepare(`
        INSERT INTO profiles (profile_id, data, current_focus, current_scene, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(profile_id) DO UPDATE SET
          data = excluded.data,
          current_focus = excluded.current_focus,
          current_scene = excluded.current_scene,
          updated_at = excluded.updated_at
      `).run(
        profileId,
        JSON.stringify(record),
        record.currentFocus || '',
        record.currentScene || '',
        record.updatedAt
      );
      this._cachedUpdatedAt.set(profileId, record.updatedAt);
      return true;
    } catch (err: any) {
      logger.error(`[ProfileMemory] SQLite save error for '${profileId}': ${err.message}`);
      return false;
    }
  }

  /**
   * List all persisted profile memory summaries directly from SQLite WAL
   */
  listStoredProfiles(): StoredProfileSummary[] {
    try {
      const db = this._getDb();
      const rows = db.prepare('SELECT profile_id, data, updated_at FROM profiles ORDER BY updated_at DESC').all() as Array<{
        profile_id: string;
        data: string;
        updated_at: string;
      }>;
      const list: StoredProfileSummary[] = [];
      for (const row of rows) {
        try {
          const rec = JSON.parse(row.data) as ProfileMemoryRecord;
          list.push(buildStoredProfileSummary(row.profile_id, rec, row.updated_at));
        } catch (_) {}
      }
      return list;
    } catch {
      return [];
    }
  }

  deleteUserFact(profileId: string, key: string): boolean {
    const record = this.load(profileId);
    if (!record.userFacts || !Object.prototype.hasOwnProperty.call(record.userFacts, key)) return false;
    delete record.userFacts[key];
    return this.save(profileId, record);
  }

  deleteSharedMemory(profileId: string, index: number): boolean {
    const record = this.load(profileId);
    if (!Array.isArray(record.relational?.sharedMemories)) return false;
    if (index < 0 || index >= record.relational!.sharedMemories!.length) return false;
    record.relational!.sharedMemories!.splice(index, 1);
    return this.save(profileId, record);
  }

  deleteEpisode(profileId: string, index: number): boolean {
    const record = this.load(profileId);
    if (index < 0 || index >= record.episodes.length) return false;
    record.episodes.splice(index, 1);
    return this.save(profileId, record);
  }

  private _nextMonotonicIso(prevIso?: string): string {
    const nowMs = Date.now();
    const prevMs = prevIso ? Date.parse(prevIso) : 0;
    const candidateMs = Math.max(nowMs, (Number.isFinite(prevMs) ? prevMs + 1 : 0), this._lastAtomTsMs + 1);
    this._lastAtomTsMs = candidateMs;
    return new Date(candidateMs).toISOString();
  }

  private _rowToAtom(row: any): MemoryAtom {
    return rowToMemoryAtom(row);
  }

  private _atomCtx() {
    return {
      getDb: () => this._getDb(),
      isFtsEnabled: () => this._ftsEnabled,
      nextMonotonicIso: (prevIso?: string) => this._nextMonotonicIso(prevIso),
      rowToAtom: (row: any) => this._rowToAtom(row),
      indexAtomEmbeddingAsync: (atomId: string, text?: string) => this.indexAtomEmbeddingAsync(atomId, text),
      setAtomVector: (atomId: string, scopeId: string, vector: Float32Array | number[], model?: string) =>
        this.setAtomVector(atomId, scopeId, vector, model),
      queryAtoms: (
        scopeIdOrScopes: string | string[],
        query?: string,
        options?: { kinds?: MemoryAtomKind[]; status?: MemoryAtomStatus | 'all'; limit?: number; touchRecall?: boolean }
      ) => this.queryAtoms(scopeIdOrScopes, query, options),
    };
  }

  private _syncAtomFts(atom: MemoryAtom): void {
    syncAtomFtsInDb(this._getDb(), this._ftsEnabled, atom);
  }

  upsertAtom(input: UpsertAtomInput): MemoryAtom {
    return upsertAtomInDb(this._atomCtx(), input);
  }

  resolveAtom(atomId: string, status: MemoryAtomStatus = 'resolved'): MemoryAtom | null {
    return resolveAtomInDb(this._atomCtx(), atomId, status);
  }

  deleteAtom(atomId: string): boolean {
    return deleteAtomInDb(this._atomCtx(), atomId);
  }

  listOpenCommitments(scopeIdOrScopes: string | string[], dueBeforeIso?: string): MemoryAtom[] {
    return listOpenCommitmentsInDb(this._atomCtx(), scopeIdOrScopes, dueBeforeIso);
  }

  queryAtoms(
    scopeIdOrScopes: string | string[],
    query: string = '',
    options: {
      kinds?: MemoryAtomKind[];
      status?: MemoryAtomStatus | 'all';
      limit?: number;
      touchRecall?: boolean;
    } = {}
  ): MemoryAtom[] {
    return queryAtomsInDb(this._atomCtx(), scopeIdOrScopes, query, options);
  }

  setAtomVector(atomId: string, scopeId: string, vector: Float32Array | number[], model: string = 'custom'): void {
    setAtomVectorInDb(this._atomCtx(), atomId, scopeId, vector, model);
  }

  async indexAtomEmbeddingAsync(atomId: string, text?: string): Promise<boolean> {
    return indexAtomEmbeddingInDb(this._atomCtx(), atomId, text);
  }

  async queryAtomsSemanticAsync(
    scopeIdOrScopes: string | string[],
    query: string = '',
    options: {
      kinds?: MemoryAtomKind[];
      status?: MemoryAtomStatus | 'all';
      limit?: number;
      touchRecall?: boolean;
      queryVector?: Float32Array | number[];
      queryVectorModel?: string;
    } = {}
  ): Promise<MemoryAtom[]> {
    return queryAtomsSemanticInDb(this._atomCtx(), scopeIdOrScopes, query, options);
  }

  async backfillMissingAtomVectorsAsync(limit: number = 50): Promise<{ attempted: number; indexed: number }> {
    return backfillMissingAtomVectorsInDb(this._atomCtx(), limit);
  }

  exportSnapshot(profileId: string): ProfileSnapshot {
    return exportProfileSnapshotOp(
      {
        load: (id) => this.load(id),
        queryAtoms: (s, q, o) => this.queryAtoms(s, q, o),
      },
      profileId
    );
  }

  importSnapshot(snapshot: ProfileSnapshot, options: { merge?: boolean; targetProfileId?: string } = {}): {
    profileId: string;
    importedAtoms: number;
  } {
    return importProfileSnapshotOp(
      {
        getDb: () => this._getDb(),
        isFtsEnabled: () => this._ftsEnabled,
        load: (id) => this.load(id),
        save: (id, rec) => this.save(id, rec),
        queryAtoms: (s, q, o) => this.queryAtoms(s, q, o),
        upsertAtom: (input) => this.upsertAtom(input),
      },
      snapshot,
      options
    );
  }

  /**
   * Record task/episode (including automatic rollup/compaction)
   */
  recordEpisode(
    profileId: string,
    summary: string,
    meta: { outcome?: 'success' | 'failure' | 'neutral'; details?: any; deferCompaction?: boolean } = {}
  ): ProfileEpisode {
    const record = this.load(profileId);
    const cleanSummary = (summary || '').trim().slice(0, 300);

    const episode: ProfileEpisode = {
      timestamp: new Date().toISOString(),
      summary: cleanSummary,
      outcome: meta.outcome || 'success',
      meta: meta.details,
    };

    const isRefusal = cleanSummary.includes('I cannot fulfill this request') || cleanSummary.includes('sexually explicit');
    if (meta.outcome !== 'failure' && !isRefusal) {
      record.lastCompletedTask = cleanSummary;
    }
    record.episodes.unshift(episode);

    // Auto-compaction: if > 20 episodes, compress older ones synchronously unless caller defers to autoCompactAsync
    if (record.episodes.length > 20 && !meta.deferCompaction) {
      this.autoCompact(profileId, 15);
    } else {
      this.save(profileId, record);
    }

    // Bridge notable episodes into structured MemoryAtoms (skip verbose raw turn Q/A logs & safety refusals)
    if (cleanSummary && !isRefusal && meta.outcome !== 'failure' && !meta.details?.hasTools && !cleanSummary.startsWith('Q: ')) {
      try {
        this.upsertAtom({
          scopeId: profileId,
          kind: 'episode',
          content: cleanSummary,
          importance: 3,
        });
      } catch (_) {}
    }

    return episode;
  }

  /**
   * Retrieve dynamic current scene (location, situation)
   */
  getCurrentScene(profileId: string): string {
    const record = this.load(profileId);
    return record.currentScene || '';
  }

  /**
   * Update dynamic current scene (location, situation)
   */
  updateCurrentScene(profileId: string, scene: string): void {
    const record = this.load(profileId);
    record.currentScene = (scene || '').trim().slice(0, 300);
    this.save(profileId, record);
  }

  updateFocus(profileId: string, focus: string, blocker?: string): void {
    const record = this.load(profileId);
    if (focus !== undefined) record.currentFocus = (focus || '').trim().slice(0, 150);
    if (blocker !== undefined) record.recentBlocker = (blocker || '').trim().slice(0, 150);
    this.save(profileId, record);
  }

  /**
   * Update character rapport / relational state (affinity, shared memories, mood)
   */
  updateRelational(
    profileId: string,
    delta: { affinityDelta?: number; mood?: string; memory?: string; fact?: { key: string; value: any } }
  ): void {
    const record = this.load(profileId);
    if (!record.relational) {
      record.relational = { affinity: 0, mood: 'neutral', sharedMemories: [] };
    }

    if (typeof delta.affinityDelta === 'number') {
      const currentAffinity = typeof record.relational.affinity === 'number' ? record.relational.affinity : 0;
      record.relational.affinity = Math.max(0, Math.min(100, currentAffinity + delta.affinityDelta));
      record.relational.tier = calculateRelationshipTier(record.relational.affinity);
    }
    if (delta.mood) {
      record.relational.mood = delta.mood.slice(0, 50);
    }
    const memToAdd = delta.memory;
    if (memToAdd) {
      if (!Array.isArray(record.relational.sharedMemories)) record.relational.sharedMemories = [];
      const cleanMem = memToAdd.trim().slice(0, 150);
      if (!record.relational.sharedMemories.includes(cleanMem)) {
        record.relational.sharedMemories.unshift(cleanMem);
        if (record.relational.sharedMemories.length > 20) {
          record.relational.sharedMemories.pop();
        }
      }
    }
    if (delta.fact && delta.fact.key) {
      if (!record.userFacts) record.userFacts = {};
      record.userFacts[delta.fact.key] = delta.fact.value;
    }

    this.save(profileId, record);

    // Bridge relational updates into structured MemoryAtoms SSOT
    if (delta.fact && delta.fact.key) {
      try {
        this.upsertAtom({
          scopeId: profileId,
          kind: 'fact',
          slotKey: `user.${delta.fact.key}`,
          content: `${delta.fact.key}: ${String(delta.fact.value)}`,
          importance: 4,
        });
      } catch (_) {}
    }
    if (memToAdd) {
      try {
        this.upsertAtom({
          scopeId: profileId,
          kind: 'episode',
          content: memToAdd.trim().slice(0, 150),
          importance: 3,
          emotionTag: record.relational.mood,
        });
      } catch (_) {}
    }
  }

  private _tokenizeQuery(query: string): string[] {
    return tokenizeMemoryQuery(query);
  }

  private _scoreText(text: string, fullQuery: string, tokens: string[]): number {
    return scoreMemoryText(text, fullQuery, tokens);
  }

  /**
   * Returns pure structured profile context snapshot DTO (zero XML formatting).
   */
  getMicroHeaderSnapshot(
    profileId: string,
    maxChars: number = 300,
    query: string = '',
    options: MicroHeaderSnapshotOptions = {}
  ): ProfileContextSnapshot {
    const record = this.load(profileId);
    const qLower = (query || '').toLowerCase().trim();
    const expandedBudget = maxChars > 350;
    const readScopes = Array.isArray(options.readScopes) && options.readScopes.length > 0
      ? options.readScopes
      : [profileId];

    let openCommitments: MemoryAtom[] = [];
    let matchedAtoms: MemoryAtom[] = [];
    if (expandedBudget) {
      try {
        openCommitments = this.listOpenCommitments(readScopes).slice(0, 2);
      } catch (_) {}
      if ((!Array.isArray(options.preloadedAtoms) || options.preloadedAtoms.length === 0) && qLower) {
        try {
          matchedAtoms = this.queryAtoms(readScopes, qLower, {
            limit: 4,
            status: 'active',
            touchRecall: options.touchRecall !== false,
          });
        } catch (_) {}
      }
    }

    return assembleMicroHeaderSnapshot({
      profileId,
      record,
      maxChars,
      query,
      options,
      openCommitments,
      matchedAtoms,
    });
  }

  autoCompact(profileId: string, maxEpisodes: number = 15): void {
    autoCompactProfileSyncOp({ load: (id) => this.load(id), save: (id, rec) => this.save(id, rec) }, profileId, maxEpisodes);
  }

  async autoCompactAsync(profileId: string, maxEpisodes: number = 15, options?: { force?: boolean }): Promise<void> {
    await autoCompactProfileAsyncOp(
      {
        load: (id) => this.load(id),
        save: (id, rec) => this.save(id, rec),
        autoCompact: (id, max) => this.autoCompact(id, max),
        compactingProfiles: this._compactingProfiles,
        lastCompactedAt: this._lastCompactedAt,
        cooldownMs: ProfileMemoryManager.AUTO_COMPACT_COOLDOWN_MS,
      },
      profileId,
      maxEpisodes,
      options
    );
  }

  /**
   * On-demand (Pull) memory search with token-based relevance ranking across episodes, archived rollups, shared memories, and user facts
   */
  search(profileId: string, query: string): any {
    const record = this.load(profileId);
    const fields = searchProfileRecordFields(record, query);

    let matchedAtoms: MemoryAtom[] = [];
    let openCommitments: MemoryAtom[] = [];
    try {
      matchedAtoms = this.queryAtoms(profileId, query, { limit: 8, status: 'active', touchRecall: false });
      openCommitments = this.listOpenCommitments(profileId);
    } catch (_) {}

    return {
      profileId,
      query,
      currentFocus: record.currentFocus,
      recentBlocker: record.recentBlocker,
      lastCompletedTask: record.lastCompletedTask,
      currentScene: record.currentScene,
      matchedEpisodes: fields.matchedEpisodes,
      matchedArchivedRollups: fields.matchedArchivedRollups,
      matchedMemories: fields.matchedMemories,
      matchedFacts: fields.matchedFacts,
      matchedAtoms,
      openCommitments,
      totalEpisodes: record.episodes.length,
      archivedRollupsCount: fields.archivedRollupsCount,
    };
  }
}

const profileMemory = new ProfileMemoryManager();
export default profileMemory;
