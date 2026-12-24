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
import { runWithAbortTimeout } from '../../infra/async-utils.js';
import { escapeXml } from '../../protocol/parser.js';
import { calculateRelationshipTier } from '../profile/profile-utils.js';
import {
  bufferToFloat32,
  computeRrfScore,
  cosineSimilarity,
  embedTextAsync,
  float32ToBuffer,
  isEmbeddingConfigured,
  toFloat32Array,
} from './vector-index.js';
import modelManager from '../../models/index.js';

export type MemoryAtomKind = 'fact' | 'preference' | 'commitment' | 'episode' | 'emotion' | 'person';
export type MemoryAtomStatus = 'active' | 'resolved' | 'superseded';

export interface MemoryAtom {
  id: string;
  scopeId: string;
  kind: MemoryAtomKind;
  slotKey?: string;
  content: string;
  status: MemoryAtomStatus;
  supersededBy?: string;
  importance: number; // 1..5
  emotionTag?: string;
  dueAt?: string;
  createdAt: string;
  updatedAt: string;
  lastRecalledAt?: string;
  recallCount: number;
}

export interface UpsertAtomInput {
  scopeId: string;
  kind: MemoryAtomKind;
  slotKey?: string;
  content: string;
  importance?: number;
  emotionTag?: string;
  dueAt?: string;
  status?: MemoryAtomStatus;
}

export interface ProfileSnapshot {
  version: string;
  profileId: string;
  exportedAt: string;
  memoryRecord: ProfileMemoryRecord;
  atoms: MemoryAtom[];
}

export interface ProfileEpisode {
  timestamp: string;
  summary: string;
  outcome?: 'success' | 'failure' | 'neutral';
  meta?: Record<string, any>;
}

export interface ProfileRelationalState {
  affinity?: number;
  mood?: string;
  sharedMemories?: string[];
  [key: string]: any;
}

export interface ProfileMemoryRecord {
  profileId: string;
  currentFocus?: string;
  recentBlocker?: string;
  lastCompletedTask?: string;
  currentScene?: string;
  episodes: ProfileEpisode[];
  relational?: ProfileRelationalState;
  userFacts?: Record<string, any>;
  archivedRollups?: string[];
  updatedAt: string;
}

const getModelManager = () => modelManager;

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
    this._db.exec(`
      CREATE TABLE IF NOT EXISTS profiles (
        profile_id TEXT PRIMARY KEY,
        data TEXT NOT NULL,
        current_focus TEXT,
        current_scene TEXT,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_profiles_updated ON profiles(updated_at);

      CREATE TABLE IF NOT EXISTS memory_atoms (
        id TEXT PRIMARY KEY,
        scope_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        slot_key TEXT,
        content TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        superseded_by TEXT,
        importance INTEGER NOT NULL DEFAULT 3,
        emotion_tag TEXT,
        due_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_recalled_at TEXT,
        recall_count INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_atoms_scope_status ON memory_atoms(scope_id, status);
      CREATE INDEX IF NOT EXISTS idx_atoms_slot_active ON memory_atoms(scope_id, slot_key, status);
      CREATE INDEX IF NOT EXISTS idx_atoms_due ON memory_atoms(due_at);

      CREATE TABLE IF NOT EXISTS memory_atom_vectors (
        atom_id TEXT PRIMARY KEY,
        scope_id TEXT NOT NULL,
        model TEXT NOT NULL,
        dims INTEGER NOT NULL,
        vector BLOB NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_atom_vectors_scope ON memory_atom_vectors(scope_id);

      CREATE TABLE IF NOT EXISTS timeline_events (
        id TEXT PRIMARY KEY,
        scope_id TEXT NOT NULL,
        channel TEXT NOT NULL,
        session_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_timeline_scope_time ON timeline_events(scope_id, created_at DESC);
    `);
    try {
      this._db.exec(`
        CREATE VIRTUAL TABLE IF NOT EXISTS memory_atoms_fts USING fts5(
          atom_id UNINDEXED,
          scope_id UNINDEXED,
          slot_key,
          content
        );
      `);
      this._ftsEnabled = true;
    } catch (ftsErr: any) {
      this._ftsEnabled = false;
      logger.debug(`[ProfileMemory] FTS5 unavailable, using LIKE/token scoring fallback: ${ftsErr?.message || ftsErr}`);
    }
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
      record = {
        profileId,
        currentFocus: '',
        recentBlocker: '',
        lastCompletedTask: '',
        episodes: [],
        relational: profileId.startsWith('character-') ? { affinity: 0, mood: 'neutral', sharedMemories: [] } : undefined,
        userFacts: {},
        updatedAt: new Date().toISOString(),
      };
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
  listStoredProfiles(): Array<{
    profileId: string;
    currentFocus: string;
    currentScene: string;
    episodesCount: number;
    archivedRollupsCount: number;
    sharedMemoriesCount: number;
    userFactsCount: number;
    affinity?: number;
    mood?: string;
    updatedAt: string;
  }> {
    try {
      const db = this._getDb();
      const rows = db.prepare('SELECT profile_id, data, updated_at FROM profiles ORDER BY updated_at DESC').all() as Array<{
        profile_id: string;
        data: string;
        updated_at: string;
      }>;
      const list: Array<{
        profileId: string;
        currentFocus: string;
        currentScene: string;
        episodesCount: number;
        archivedRollupsCount: number;
        sharedMemoriesCount: number;
        userFactsCount: number;
        affinity?: number;
        mood?: string;
        updatedAt: string;
      }> = [];
      for (const row of rows) {
        try {
          const rec = JSON.parse(row.data) as ProfileMemoryRecord;
          list.push({
            profileId: row.profile_id,
            currentFocus: rec.currentFocus || '',
            currentScene: rec.currentScene || '',
            episodesCount: Array.isArray(rec.episodes) ? rec.episodes.length : 0,
            archivedRollupsCount: Array.isArray(rec.archivedRollups) ? rec.archivedRollups.length : 0,
            sharedMemoriesCount: Array.isArray(rec.relational?.sharedMemories) ? rec.relational!.sharedMemories!.length : 0,
            userFactsCount: Object.keys(rec.userFacts || {}).length,
            affinity: rec.relational?.affinity,
            mood: rec.relational?.mood,
            updatedAt: row.updated_at || rec.updatedAt || '',
          });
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
    return {
      id: row.id,
      scopeId: row.scope_id,
      kind: row.kind as MemoryAtomKind,
      ...(row.slot_key ? { slotKey: row.slot_key } : {}),
      content: row.content,
      status: (row.status || 'active') as MemoryAtomStatus,
      ...(row.superseded_by ? { supersededBy: row.superseded_by } : {}),
      importance: typeof row.importance === 'number' ? row.importance : 3,
      ...(row.emotion_tag ? { emotionTag: row.emotion_tag } : {}),
      ...(row.due_at ? { dueAt: row.due_at } : {}),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      ...(row.last_recalled_at ? { lastRecalledAt: row.last_recalled_at } : {}),
      recallCount: typeof row.recall_count === 'number' ? row.recall_count : 0,
    };
  }

  private _syncAtomFts(atom: MemoryAtom): void {
    if (!this._ftsEnabled) return;
    try {
      const db = this._getDb();
      db.prepare('DELETE FROM memory_atoms_fts WHERE atom_id = ?').run(atom.id);
      if (atom.status === 'active') {
        db.prepare(
          'INSERT INTO memory_atoms_fts (atom_id, scope_id, slot_key, content) VALUES (?, ?, ?, ?)'
        ).run(atom.id, atom.scopeId, atom.slotKey || '', atom.content);
      }
    } catch (err: any) {
      logger.debug(`[ProfileMemory] FTS sync skipped for [${atom.id}]: ${err?.message || err}`);
    }
  }

  /**
   * Upsert a structured MemoryAtom into SQLite WAL + FTS5.
   * When slotKey matches an active atom with differing content, automatically marks the old atom 'superseded'.
   */
  upsertAtom(input: UpsertAtomInput): MemoryAtom {
    const scopeId = (input.scopeId || 'developer').trim();
    const cleanContent = (input.content || '').trim().slice(0, 500);
    if (!cleanContent) {
      throw new Error('MemoryAtom content is required.');
    }
    const kind: MemoryAtomKind = input.kind || 'fact';
    const slotKey = input.slotKey ? input.slotKey.trim().slice(0, 120) : undefined;
    const importance = Math.max(1, Math.min(5, Math.round(input.importance ?? 3)));
    const status: MemoryAtomStatus = input.status || 'active';
    const emotionTag = input.emotionTag ? input.emotionTag.trim().slice(0, 40) : undefined;
    let dueAt = input.dueAt ? input.dueAt.trim() : undefined;
    if (dueAt) {
      const parsedDueMs = Date.parse(dueAt);
      if (Number.isFinite(parsedDueMs)) {
        dueAt = new Date(parsedDueMs).toISOString();
      }
    }

    const db = this._getDb();

    // 1. Slot-based contradiction/update check
    if (slotKey && status === 'active') {
      const existingRow = db
        .prepare('SELECT * FROM memory_atoms WHERE scope_id = ? AND slot_key = ? AND status = ? ORDER BY updated_at DESC LIMIT 1')
        .get(scopeId, slotKey, 'active') as any | undefined;

      if (existingRow) {
        const now = this._nextMonotonicIso(existingRow.updated_at);
        if (String(existingRow.content).trim().toLowerCase() === cleanContent.toLowerCase()) {
          const nextImp = Math.max(existingRow.importance || 3, importance);
          db.prepare(
            'UPDATE memory_atoms SET importance = ?, emotion_tag = COALESCE(?, emotion_tag), due_at = COALESCE(?, due_at), updated_at = ? WHERE id = ?'
          ).run(nextImp, emotionTag || null, dueAt || null, now, existingRow.id);
          const refreshed = db.prepare('SELECT * FROM memory_atoms WHERE id = ?').get(existingRow.id);
          return this._rowToAtom(refreshed);
        }

        // Contradictory/updated value for the same slot -> insert new & supersede old
        const newId = `atm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
        const insertTx = db.transaction(() => {
          db.prepare(`
            INSERT INTO memory_atoms (id, scope_id, kind, slot_key, content, status, superseded_by, importance, emotion_tag, due_at, created_at, updated_at, recall_count)
            VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, 0)
          `).run(newId, scopeId, kind, slotKey, cleanContent, 'active', importance, emotionTag || null, dueAt || null, now, now);

          db.prepare('UPDATE memory_atoms SET status = ?, superseded_by = ?, updated_at = ? WHERE id = ?')
            .run('superseded', newId, now, existingRow.id);
        });
        insertTx();

        const created = this._rowToAtom(db.prepare('SELECT * FROM memory_atoms WHERE id = ?').get(newId));
        if (this._ftsEnabled) {
          try {
            db.prepare('DELETE FROM memory_atoms_fts WHERE atom_id = ?').run(existingRow.id);
          } catch (_) {}
          this._syncAtomFts(created);
        }
        try {
          db.prepare('DELETE FROM memory_atom_vectors WHERE atom_id = ?').run(existingRow.id);
        } catch (_) {}
        if (isEmbeddingConfigured() && !isTestEnvironment()) {
          void this.indexAtomEmbeddingAsync(created.id, `${created.slotKey || ''} ${created.content}`).catch(() => {});
        }
        return created;
      }
    }

    // 2. Content deduplication for slotless active atoms in same scope+kind
    if (!slotKey && status === 'active') {
      const dupRow = db
        .prepare('SELECT * FROM memory_atoms WHERE scope_id = ? AND kind = ? AND lower(content) = lower(?) AND status = ? LIMIT 1')
        .get(scopeId, kind, cleanContent, 'active') as any | undefined;
      if (dupRow) {
        const now = this._nextMonotonicIso(dupRow.updated_at);
        const nextImp = Math.max(dupRow.importance || 3, importance);
        db.prepare(
          'UPDATE memory_atoms SET importance = ?, emotion_tag = COALESCE(?, emotion_tag), due_at = COALESCE(?, due_at), updated_at = ? WHERE id = ?'
        ).run(nextImp, emotionTag || null, dueAt || null, now, dupRow.id);
        return this._rowToAtom(db.prepare('SELECT * FROM memory_atoms WHERE id = ?').get(dupRow.id));
      }
    }

    const now = this._nextMonotonicIso();
    const newId = `atm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    db.prepare(`
      INSERT INTO memory_atoms (id, scope_id, kind, slot_key, content, status, superseded_by, importance, emotion_tag, due_at, created_at, updated_at, recall_count)
      VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, 0)
    `).run(newId, scopeId, kind, slotKey || null, cleanContent, status, importance, emotionTag || null, dueAt || null, now, now);

    const created = this._rowToAtom(db.prepare('SELECT * FROM memory_atoms WHERE id = ?').get(newId));
    this._syncAtomFts(created);
    if (status === 'active' && isEmbeddingConfigured() && !isTestEnvironment()) {
      void this.indexAtomEmbeddingAsync(created.id, `${created.slotKey || ''} ${created.content}`).catch(() => {});
    }
    return created;
  }

  /**
   * Transition an atom status ('resolved' | 'superseded' | 'active') or remove it from FTS index when resolved/superseded.
   */
  resolveAtom(atomId: string, status: MemoryAtomStatus = 'resolved'): MemoryAtom | null {
    if (!atomId) return null;
    const db = this._getDb();
    const existing = db.prepare('SELECT * FROM memory_atoms WHERE id = ?').get(atomId) as any | undefined;
    if (!existing) return null;
    const now = this._nextMonotonicIso(existing.updated_at);
    db.prepare('UPDATE memory_atoms SET status = ?, updated_at = ? WHERE id = ?').run(status, now, atomId);
    const updated = this._rowToAtom(db.prepare('SELECT * FROM memory_atoms WHERE id = ?').get(atomId));
    this._syncAtomFts(updated);
    return updated;
  }

  deleteAtom(atomId: string): boolean {
    if (!atomId) return false;
    const db = this._getDb();
    const res = db.prepare('DELETE FROM memory_atoms WHERE id = ?').run(atomId);
    if (this._ftsEnabled) {
      try {
        db.prepare('DELETE FROM memory_atoms_fts WHERE atom_id = ?').run(atomId);
      } catch (_) {}
    }
    try {
      db.prepare('DELETE FROM memory_atom_vectors WHERE atom_id = ?').run(atomId);
    } catch (_) {}
    return res.changes > 0;
  }

  listOpenCommitments(scopeIdOrScopes: string | string[], dueBeforeIso?: string): MemoryAtom[] {
    const scopes = (Array.isArray(scopeIdOrScopes) ? scopeIdOrScopes : [scopeIdOrScopes])
      .map((s) => (s || '').trim())
      .filter(Boolean);
    if (scopes.length === 0) return [];
    const db = this._getDb();
    const placeholders = scopes.map(() => '?').join(',');
    const params: any[] = [...scopes, 'commitment', 'active'];
    let sql = `SELECT * FROM memory_atoms WHERE scope_id IN (${placeholders}) AND kind = ? AND status = ?`;
    if (dueBeforeIso) {
      const parsedBeforeMs = Date.parse(dueBeforeIso);
      const normBefore = Number.isFinite(parsedBeforeMs) ? new Date(parsedBeforeMs).toISOString() : dueBeforeIso;
      sql += ' AND due_at IS NOT NULL AND due_at <= ?';
      params.push(normBefore);
    }
    sql += ' ORDER BY CASE WHEN due_at IS NULL THEN 1 ELSE 0 END, due_at ASC, updated_at DESC LIMIT 20';
    const rows = db.prepare(sql).all(...params) as any[];
    return rows.map((r) => this._rowToAtom(r));
  }

  /**
   * Hybrid retrieval across Memoryset scopes: SQLite FTS5 BM25 + Korean/CJK multi-token match + importance + recency decay + due proximity
   */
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
    const scopes = Array.from(new Set(
      (Array.isArray(scopeIdOrScopes) ? scopeIdOrScopes : [scopeIdOrScopes])
        .map((s) => (s || '').trim())
        .filter(Boolean)
    ));
    if (scopes.length === 0) return [];

    const db = this._getDb();
    const q = (query || '').trim().toLowerCase();
    const tokens = this._tokenizeQuery(q);
    const limit = Math.max(1, Math.min(100, options.limit ?? 10));
    const statusFilter = options.status || 'active';

    // 1. Optional FTS5 BM25 lookup
    const ftsScores = new Map<string, number>();
    if (this._ftsEnabled && q && (statusFilter === 'active' || statusFilter === 'all')) {
      const ftsTerms = tokens
        .map((t) => t.replace(/["*:^()\-]/g, '').trim())
        .filter((t) => t.length >= 2)
        .slice(0, 8);
      if (ftsTerms.length > 0) {
        const matchExpr = ftsTerms.map((t) => `"${t}"`).join(' OR ');
        const scopePlaceholders = scopes.map(() => '?').join(',');
        try {
          const ftsRows = db.prepare(`
            SELECT atom_id, bm25(memory_atoms_fts) AS rank
            FROM memory_atoms_fts
            WHERE scope_id IN (${scopePlaceholders}) AND memory_atoms_fts MATCH ?
            ORDER BY rank ASC
            LIMIT 60
          `).all(...scopes, matchExpr) as Array<{ atom_id: string; rank: number }>;
          for (const fr of ftsRows) {
            const rawRank = typeof fr.rank === 'number' ? fr.rank : -1;
            const norm = 1 / (1 + Math.exp(rawRank)); // more negative bm25 -> closer to 1.0
            ftsScores.set(fr.atom_id, Math.max(0.35, norm));
          }
        } catch (ftsQueryErr: any) {
          logger.debug(`[ProfileMemory] FTS5 query skipped: ${ftsQueryErr?.message || ftsQueryErr}`);
        }
      }
    }

    // 2. Fetch scope candidates with optional kind/status filters
    const scopePlaceholders = scopes.map(() => '?').join(',');
    const params: any[] = [...scopes];
    let sql = `SELECT * FROM memory_atoms WHERE scope_id IN (${scopePlaceholders})`;
    if (statusFilter !== 'all') {
      sql += ' AND status = ?';
      params.push(statusFilter);
    }
    if (Array.isArray(options.kinds) && options.kinds.length > 0) {
      const kindPlaceholders = options.kinds.map(() => '?').join(',');
      sql += ` AND kind IN (${kindPlaceholders})`;
      params.push(...options.kinds);
    }
    sql += ' ORDER BY importance DESC, updated_at DESC LIMIT 200';

    const rows = db.prepare(sql).all(...params) as any[];
    const nowMs = Date.now();
    const scored: Array<{ atom: MemoryAtom; score: number }> = [];

    for (const row of rows) {
      const atom = this._rowToAtom(row);
      const tokenScore = q ? this._scoreText(`${atom.slotKey || ''} ${atom.content}`, q, tokens) : 0;
      const ftsNorm = ftsScores.get(atom.id) || 0;
      const lexNorm = q ? Math.max(ftsNorm, Math.min(1, tokenScore / 7)) : 0;

      if (q && ftsNorm === 0 && tokenScore === 0) {
        continue;
      }

      const impNorm = atom.importance / 5;
      const updatedMs = Date.parse(atom.updatedAt) || nowMs;
      const ageDays = Math.max(0, (nowMs - updatedMs) / 86400000);
      const recencyNorm = Math.exp(-0.08 * ageDays);

      let dueBoost = 0;
      if (atom.kind === 'commitment' && atom.status === 'active' && atom.dueAt) {
        const dueMs = Date.parse(atom.dueAt);
        if (Number.isFinite(dueMs)) {
          const hoursUntil = (dueMs - nowMs) / 3600000;
          if (hoursUntil >= -24 && hoursUntil <= 48) {
            dueBoost = 0.35;
          }
        }
      }

      const totalScore = q
        ? (0.55 * lexNorm + 0.25 * impNorm + 0.15 * recencyNorm + dueBoost)
        : (0.45 * impNorm + 0.45 * recencyNorm + dueBoost);

      scored.push({ atom, score: totalScore });
    }

    scored.sort((a, b) => (b.score - a.score) || b.atom.updatedAt.localeCompare(a.atom.updatedAt));
    const selected = scored.slice(0, limit).map((s) => s.atom);

    if (options.touchRecall !== false && selected.length > 0) {
      const recallTs = new Date().toISOString();
      const stmt = db.prepare('UPDATE memory_atoms SET recall_count = recall_count + 1, last_recalled_at = ? WHERE id = ?');
      const tx = db.transaction((items: MemoryAtom[]) => {
        for (const item of items) {
          stmt.run(recallTs, item.id);
          item.recallCount += 1;
          item.lastRecalledAt = recallTs;
        }
      });
      try {
        tx(selected);
      } catch (_) {}
    }

    return selected;
  }

  /**
   * Store a dense float32 vector embedding for a MemoryAtom inside SQLite BLOB storage.
   */
  setAtomVector(atomId: string, scopeId: string, vector: Float32Array | number[], model: string = 'custom'): void {
    const f32 = toFloat32Array(vector);
    if (!atomId || f32.length === 0) return;
    const db = this._getDb();
    const buf = float32ToBuffer(f32);
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO memory_atom_vectors (atom_id, scope_id, model, dims, vector, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(atom_id) DO UPDATE SET
        scope_id = excluded.scope_id,
        model = excluded.model,
        dims = excluded.dims,
        vector = excluded.vector,
        updated_at = excluded.updated_at
    `).run(atomId, (scopeId || 'developer').trim(), model, f32.length, buf, now);
  }

  /**
   * Asynchronously embed a MemoryAtom using configured provider or custom embedder and index its vector.
   */
  async indexAtomEmbeddingAsync(atomId: string, text?: string): Promise<boolean> {
    if (!atomId) return false;
    const db = this._getDb();
    const row = db.prepare('SELECT id, scope_id, slot_key, content FROM memory_atoms WHERE id = ?').get(atomId) as any | undefined;
    if (!row) return false;
    const payload = (text || `${row.slot_key || ''} ${row.content || ''}`).trim();
    if (!payload) return false;
    const embedded = await embedTextAsync(payload);
    if (!embedded) return false;
    this.setAtomVector(row.id, row.scope_id, embedded.vector, embedded.model);
    return true;
  }

  /**
   * Semantic + Lexical Reciprocal Rank Fusion (RRF) search over structured MemoryAtoms.
   * Gracefully falls back to lexical FTS5/CJK `queryAtoms()` when no vectors or embedder are present.
   */
  async queryAtomsSemanticAsync(
    scopeIdOrScopes: string | string[],
    query: string = '',
    options: {
      kinds?: MemoryAtomKind[];
      status?: MemoryAtomStatus | 'all';
      limit?: number;
      touchRecall?: boolean;
      queryVector?: Float32Array | number[];
    } = {}
  ): Promise<MemoryAtom[]> {
    const cleanQuery = (query || '').trim();
    const limit = Math.max(1, Math.min(100, options.limit ?? 10));
    if (!cleanQuery && !options.queryVector) {
      return this.queryAtoms(scopeIdOrScopes, '', options);
    }

    const scopes = Array.from(new Set(
      (Array.isArray(scopeIdOrScopes) ? scopeIdOrScopes : [scopeIdOrScopes])
        .map((s) => (s || '').trim())
        .filter(Boolean)
    ));
    if (scopes.length === 0) return [];

    const db = this._getDb();
    const lexicalHits = cleanQuery
      ? this.queryAtoms(scopes, cleanQuery, { ...options, limit: 40, touchRecall: false })
      : [];

    const scopePlaceholders = scopes.map(() => '?').join(',');
    const vecRows = db.prepare(
      `SELECT v.atom_id, v.vector FROM memory_atom_vectors v WHERE v.scope_id IN (${scopePlaceholders})`
    ).all(...scopes) as Array<{ atom_id: string; vector: Buffer }>;

    if (vecRows.length === 0) {
      return lexicalHits.slice(0, limit);
    }

    let qVec: Float32Array | null = options.queryVector ? toFloat32Array(options.queryVector) : null;
    if (!qVec && cleanQuery) {
      const embedded = await embedTextAsync(cleanQuery);
      if (embedded) qVec = embedded.vector;
    }

    if (!qVec || qVec.length === 0) {
      return this.queryAtoms(scopes, cleanQuery, options);
    }

    // Score vector matches for atoms matching status & kind filters
    const statusFilter = options.status || 'active';
    const candidateParams: any[] = [...scopes];
    let candidateSql = `SELECT * FROM memory_atoms WHERE scope_id IN (${scopePlaceholders})`;
    if (statusFilter !== 'all') {
      candidateSql += ' AND status = ?';
      candidateParams.push(statusFilter);
    }
    if (Array.isArray(options.kinds) && options.kinds.length > 0) {
      const kp = options.kinds.map(() => '?').join(',');
      candidateSql += ` AND kind IN (${kp})`;
      candidateParams.push(...options.kinds);
    }
    const candidateRows = db.prepare(candidateSql).all(...candidateParams) as any[];
    const candidateMap = new Map<string, MemoryAtom>();
    for (const r of candidateRows) {
      candidateMap.set(r.id, this._rowToAtom(r));
    }

    const vectorScored: Array<{ atom: MemoryAtom; sim: number }> = [];
    for (const vr of vecRows) {
      const atom = candidateMap.get(vr.atom_id);
      if (!atom) continue;
      const vec = bufferToFloat32(vr.vector);
      const sim = cosineSimilarity(qVec, vec);
      if (sim >= 0.25) {
        vectorScored.push({ atom, sim });
      }
    }
    vectorScored.sort((a, b) => b.sim - a.sim);

    const lexRankMap = new Map<string, number>();
    lexicalHits.forEach((a, idx) => lexRankMap.set(a.id, idx + 1));

    const vecRankMap = new Map<string, number>();
    vectorScored.forEach((v, idx) => vecRankMap.set(v.atom.id, idx + 1));

    const unionIds = new Set<string>([...lexRankMap.keys(), ...vecRankMap.keys()]);
    const nowMs = Date.now();
    const fused: Array<{ atom: MemoryAtom; score: number }> = [];

    for (const id of unionIds) {
      const atom = candidateMap.get(id) || lexicalHits.find((h) => h.id === id);
      if (!atom) continue;
      const rrf = computeRrfScore([lexRankMap.get(id) || 0, vecRankMap.get(id) || 0], 60);
      const impBoost = (atom.importance / 5) * 0.008;
      const ageDays = Math.max(0, (nowMs - (Date.parse(atom.updatedAt) || nowMs)) / 86400000);
      const recencyBoost = Math.exp(-0.08 * ageDays) * 0.005;
      fused.push({ atom, score: rrf + impBoost + recencyBoost });
    }

    fused.sort((a, b) => (b.score - a.score) || b.atom.updatedAt.localeCompare(a.atom.updatedAt));
    const selected = fused.slice(0, limit).map((f) => f.atom);

    if (options.touchRecall !== false && selected.length > 0) {
      const recallTs = new Date().toISOString();
      const stmt = db.prepare('UPDATE memory_atoms SET recall_count = recall_count + 1, last_recalled_at = ? WHERE id = ?');
      const tx = db.transaction((items: MemoryAtom[]) => {
        for (const item of items) {
          stmt.run(recallTs, item.id);
          item.recallCount += 1;
          item.lastRecalledAt = recallTs;
        }
      });
      try {
        tx(selected);
      } catch (_) {}
    }

    return selected;
  }

  /**
   * Export self-state snapshot (ProfileMemoryRecord + all scope MemoryAtoms) for GrokBot-style portable backup
   */
  exportSnapshot(profileId: string): ProfileSnapshot {
    const cleanId = (profileId || 'developer').trim();
    const memoryRecord = this.load(cleanId);
    const atoms = this.queryAtoms(cleanId, '', { status: 'all', limit: 200, touchRecall: false });
    return {
      version: PACKAGE_VERSION,
      profileId: cleanId,
      exportedAt: new Date().toISOString(),
      memoryRecord: JSON.parse(JSON.stringify(memoryRecord)),
      atoms,
    };
  }

  /**
   * Restore or merge a previously exported self-state snapshot into SQLite WAL
   */
  importSnapshot(snapshot: ProfileSnapshot, options: { merge?: boolean; targetProfileId?: string } = {}): {
    profileId: string;
    importedAtoms: number;
  } {
    if (!snapshot || !snapshot.memoryRecord) {
      throw new Error('Invalid snapshot payload: memoryRecord is required.');
    }
    const targetId = (options.targetProfileId || snapshot.profileId || snapshot.memoryRecord.profileId || 'developer').trim();
    const db = this._getDb();

    if (!options.merge) {
      const existing = db.prepare('SELECT id FROM memory_atoms WHERE scope_id = ?').all(targetId) as Array<{ id: string }>;
      db.prepare('DELETE FROM memory_atoms WHERE scope_id = ?').run(targetId);
      try {
        db.prepare('DELETE FROM memory_atom_vectors WHERE scope_id = ?').run(targetId);
      } catch (_) {}
      if (this._ftsEnabled && existing.length > 0) {
        const delFts = db.prepare('DELETE FROM memory_atoms_fts WHERE atom_id = ?');
        for (const r of existing) {
          try { delFts.run(r.id); } catch (_) {}
        }
      }
      const nextRec: ProfileMemoryRecord = {
        ...snapshot.memoryRecord,
        profileId: targetId,
      };
      this.save(targetId, nextRec);
    } else {
      const current = this.load(targetId);
      const mergedRec: ProfileMemoryRecord = {
        ...current,
        currentFocus: snapshot.memoryRecord.currentFocus || current.currentFocus,
        currentScene: snapshot.memoryRecord.currentScene || current.currentScene,
        userFacts: { ...(current.userFacts || {}), ...(snapshot.memoryRecord.userFacts || {}) },
        relational: {
          ...(snapshot.memoryRecord.relational || {}),
          ...(current.relational || {}),
          sharedMemories: Array.from(new Set([
            ...(current.relational?.sharedMemories || []),
            ...(snapshot.memoryRecord.relational?.sharedMemories || []),
          ])).slice(0, 20),
        },
        updatedAt: current.updatedAt,
      };
      this.save(targetId, mergedRec);
    }

    let importedAtoms = 0;
    const rawAtoms = Array.isArray(snapshot.atoms) ? snapshot.atoms : [];
    for (const atm of rawAtoms) {
      if (!atm || !atm.content || atm.status === 'superseded') continue;
      this.upsertAtom({
        scopeId: targetId,
        kind: atm.kind || 'fact',
        slotKey: atm.slotKey,
        content: atm.content,
        importance: atm.importance,
        emotionTag: atm.emotionTag,
        dueAt: atm.dueAt,
        status: atm.status || 'active',
      });
      importedAtoms++;
    }

    return { profileId: targetId, importedAtoms };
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
    const q = (query || '').toLowerCase().trim();
    if (!q) return [];
    const stopWords = new Set([
      'the', 'and', 'for', 'with', 'this', 'that', 'from', 'what', 'when', 'where', 'have', 'about',
      '하고', '해서', '해줘', '어떻게', '있는', '대한', '그냥', '오늘', '지금', '정말', '진짜',
    ]);
    const raw = q.split(/[\s,.;:!?`'"()[\]{}<>\/\\]+/).filter((t) => t.length >= 2 && !stopWords.has(t));
    return raw.length > 0 ? Array.from(new Set(raw)) : [q];
  }

  private _scoreText(text: string, fullQuery: string, tokens: string[]): number {
    if (!fullQuery) return 1;
    const lower = (text || '').toLowerCase();
    let score = 0;
    if (lower.includes(fullQuery)) score += 5;
    for (const tok of tokens) {
      if (lower.includes(tok)) score += 2;
    }
    return score;
  }

  /**
   * Generate micro-header XML for prompt injection (capped at maxChars, with temporal presence, tier gating & hybrid MemoryAtom recall)
   */
  buildMicroHeaderXml(
    profileId: string,
    maxChars: number = 300,
    query: string = '',
    options: {
      readScopes?: string[];
      enablePresence?: boolean;
      preloadedAtoms?: MemoryAtom[];
      crossChannelLines?: string[];
      touchRecall?: boolean;
    } = {}
  ): string {
    const record = this.load(profileId);
    const lines: string[] = [`  <profile_context id="${escapeXml(profileId)}">`];
    let hasContent = false;
    const qLower = (query || '').toLowerCase().trim();
    const qTokens = this._tokenizeQuery(qLower);
    const expandedBudget = maxChars > 350;
    const presenceEnabled = Boolean(options.enablePresence) || maxChars >= 500;
    const readScopes = Array.isArray(options.readScopes) && options.readScopes.length > 0
      ? options.readScopes
      : [profileId];
    const emittedSlots = new Set<string>();
    const emittedContents = new Set<string>();

    // 0. Temporal Presence awareness (GrokBot dynamic time-of-day + elapsed time)
    if (presenceEnabled) {
      const now = new Date();
      const hour = now.getHours();
      const period = hour >= 5 && hour < 12 ? 'morning' : hour >= 12 && hour < 17 ? 'afternoon' : hour >= 17 && hour < 22 ? 'evening' : 'late_night';
      const localTime = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(hour).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      let elapsedAttr = '';
      if (record.relational?.lastInteraction) {
        const diffMs = Math.max(0, now.getTime() - Date.parse(record.relational.lastInteraction));
        if (Number.isFinite(diffMs)) {
          const mins = Math.floor(diffMs / 60000);
          const hours = Math.floor(mins / 60);
          const days = Math.floor(hours / 24);
          const elapsedStr = days > 0 ? `${days}d ${hours % 24}h` : hours > 0 ? `${hours}h ${mins % 60}m` : `${mins}m`;
          elapsedAttr = ` elapsed_since_last="${elapsedStr}"`;
        }
      }
      lines.push(`    <temporal local_time="${localTime}" period="${period}"${elapsedAttr} />`);
    }

    // 1. Task-oriented profile focus (max 1-2 lines)
    if (record.currentFocus) {
      lines.push(`    <current_focus>${escapeXml(record.currentFocus)}</current_focus>`);
      hasContent = true;
    }
    if (record.recentBlocker) {
      lines.push(`    <recent_blocker>${escapeXml(record.recentBlocker)}</recent_blocker>`);
      hasContent = true;
    }
    if (record.lastCompletedTask && !record.currentFocus) {
      lines.push(`    <last_task>${escapeXml(record.lastCompletedTask)}</last_task>`);
      hasContent = true;
    }

    // 2. Character profile relational state & tier behavioral gate
    if (record.relational) {
      if (record.relational.affinity !== undefined) {
        lines.push(`    <affinity>${record.relational.affinity}</affinity>`);
        hasContent = true;
      }
      if (record.relational.mood) {
        lines.push(`    <mood>${escapeXml(record.relational.mood)}</mood>`);
        hasContent = true;
      }
      if (record.relational.tier && record.relational.tier.title) {
        const tierLevel = record.relational.tier.level || 1;
        lines.push(`    <relationship_tier level="${tierLevel}">${escapeXml(record.relational.tier.title)}</relationship_tier>`);
        const gateText = record.relational.tier.behaviorGate || calculateRelationshipTier(record.relational.affinity ?? 0).behaviorGate;
        if (presenceEnabled && gateText) {
          lines.push(`    <behavior_gate>${escapeXml(gateText)}</behavior_gate>`);
        }
        hasContent = true;
      }
      if (Array.isArray(record.relational.sharedMemories) && record.relational.sharedMemories.length > 0) {
        const memCap = expandedBudget ? 3 : 1;
        const rankedMemories = record.relational.sharedMemories
          .map((m, idx) => ({
            m,
            idx,
            score: qLower ? this._scoreText(m, qLower, qTokens) : 0,
          }))
          .sort((a, b) => (b.score - a.score) || (a.idx - b.idx))
          .slice(0, memCap);

        for (const item of rankedMemories) {
          lines.push(`    <shared_memory>${escapeXml(item.m)}</shared_memory>`);
          emittedContents.add(item.m.toLowerCase());
          hasContent = true;
        }
      }
    }

    // 3. User facts: prioritize query-matched facts, identity keys (userName/name), and most recent fact
    const factEntries = Object.entries(record.userFacts || {});
    if (factEntries.length > 0) {
      const factCap = expandedBudget ? 3 : 1;
      const rankedFacts = factEntries
        .map(([k, v], idx) => {
          const text = `${k} ${String(v)}`;
          let score = qLower ? this._scoreText(text, qLower, qTokens) : 0;
          if (/^(?:user_?name|name|nickname)$/i.test(k)) score += 1.5;
          if (idx === factEntries.length - 1) score += 0.5;
          return { k, v, idx, score };
        })
        .sort((a, b) => (b.score - a.score) || (b.idx - a.idx))
        .slice(0, factCap);

      for (const f of rankedFacts) {
        lines.push(`    <user_fact key="${escapeXml(f.k)}">${escapeXml(String(f.v))}</user_fact>`);
        emittedSlots.add(`user.${f.k}`);
        emittedContents.add(`${f.k}: ${String(f.v)}`.toLowerCase());
        hasContent = true;
      }
    }

    // 4. Open commitments & hybrid-recalled MemoryAtoms (Dot + Orca Memoryset)
    const emittedAtomIds = new Set<string>();
    if (expandedBudget) {
      try {
        const commitments = this.listOpenCommitments(readScopes).slice(0, 2);
        for (const cm of commitments) {
          lines.push(`    <open_commitment id="${escapeXml(cm.id)}"${cm.dueAt ? ` due="${escapeXml(cm.dueAt)}"` : ''}>${escapeXml(cm.content.slice(0, 120))}</open_commitment>`);
          emittedAtomIds.add(cm.id);
          emittedContents.add(cm.content.toLowerCase());
          hasContent = true;
        }
      } catch (_) {}

      if (Array.isArray(options.preloadedAtoms) && options.preloadedAtoms.length > 0) {
        let atomAdded = 0;
        const maxAtoms = expandedBudget ? 4 : 2;
        for (const atm of options.preloadedAtoms) {
          if (atomAdded >= maxAtoms) break;
          if (!atm || atm.status !== 'active') continue;
          if (emittedAtomIds.has(atm.id)) continue;
          if (atm.slotKey && emittedSlots.has(atm.slotKey)) continue;
          if (emittedContents.has(atm.content.toLowerCase())) continue;
          lines.push(`    <memory_atom kind="${escapeXml(atm.kind)}"${atm.slotKey ? ` slot="${escapeXml(atm.slotKey)}"` : ''}>${escapeXml(atm.content.slice(0, 140))}</memory_atom>`);
          emittedAtomIds.add(atm.id);
          emittedContents.add(atm.content.toLowerCase());
          atomAdded++;
          hasContent = true;
        }
      } else if (qLower) {
        try {
          const matchedAtoms = this.queryAtoms(readScopes, qLower, {
            limit: 4,
            status: 'active',
            touchRecall: options.touchRecall !== false,
          });
          let atomAdded = 0;
          for (const atm of matchedAtoms) {
            if (atomAdded >= 3) break;
            if (emittedAtomIds.has(atm.id)) continue;
            if (atm.slotKey && emittedSlots.has(atm.slotKey)) continue;
            if (emittedContents.has(atm.content.toLowerCase())) continue;
            lines.push(`    <memory_atom kind="${escapeXml(atm.kind)}"${atm.slotKey ? ` slot="${escapeXml(atm.slotKey)}"` : ''}>${escapeXml(atm.content.slice(0, 140))}</memory_atom>`);
            emittedContents.add(atm.content.toLowerCase());
            atomAdded++;
            hasContent = true;
          }
        } catch (_) {}
      }
    } else if (Array.isArray(options.preloadedAtoms) && options.preloadedAtoms.length > 0) {
      let atomAdded = 0;
      for (const atm of options.preloadedAtoms) {
        if (atomAdded >= 2) break;
        if (!atm || atm.status !== 'active') continue;
        if (emittedContents.has(atm.content.toLowerCase())) continue;
        lines.push(`    <memory_atom kind="${escapeXml(atm.kind)}"${atm.slotKey ? ` slot="${escapeXml(atm.slotKey)}"` : ''}>${escapeXml(atm.content.slice(0, 140))}</memory_atom>`);
        emittedContents.add(atm.content.toLowerCase());
        atomAdded++;
        hasContent = true;
      }
    }

    // 5. Fallback query-matched episode / rollup when expanded budget is available
    if (expandedBudget && qLower) {
      const episodeCandidates = [
        ...record.episodes.map((e) => e.summary),
        ...(record.archivedRollups || []),
      ]
        .map((text, idx) => ({ text, idx, score: this._scoreText(text, qLower, qTokens) }))
        .filter((item) => item.score > 0 && !emittedContents.has(item.text.toLowerCase()))
        .sort((a, b) => (b.score - a.score) || (a.idx - b.idx));

      if (episodeCandidates.length > 0) {
        lines.push(`    <recalled_episode>${escapeXml(episodeCandidates[0].text.slice(0, 140))}</recalled_episode>`);
        hasContent = true;
      }
    }

    // 6. Cross-channel continuity events (single-line self-contained tags so line-trimming stays XML-valid)
    if (Array.isArray(options.crossChannelLines) && options.crossChannelLines.length > 0) {
      for (const line of options.crossChannelLines) {
        if (line && line.trim()) {
          lines.push(line);
          hasContent = true;
        }
      }
    }

    lines.push('  </profile_context>');

    if (!hasContent) return '';

    const closingTag = '  </profile_context>';
    let xml = lines.join('\n');
    while (xml.length > maxChars && lines.length > 3) {
      // Remove from the last entry line to prevent splitting mid-XML tag
      lines.splice(lines.length - 2, 1);
      xml = lines.join('\n');
    }
    if (!xml.endsWith(closingTag)) {
      xml = `${lines.slice(0, -1).join('\n')}\n${closingTag}`;
    }
    return xml;
  }

  /**
   * Episode auto-compaction: replace older episodes with a rollup summary
   */
  autoCompact(profileId: string, maxEpisodes: number = 15): void {
    const record = this.load(profileId);
    if (record.episodes.length <= maxEpisodes) return;

    const keptEpisodes = record.episodes.slice(0, maxEpisodes);
    const olderEpisodes = record.episodes.slice(maxEpisodes);

    const rollupSummary = `[Rollup ${olderEpisodes.length} past tasks]: ` +
      olderEpisodes.map((e) => e.summary.slice(0, 40)).join('; ').slice(0, 200);

    if (!Array.isArray(record.archivedRollups)) record.archivedRollups = [];
    record.archivedRollups.unshift(rollupSummary);
    if (record.archivedRollups.length > 5) record.archivedRollups.pop();

    record.episodes = keptEpisodes;
    this.save(profileId, record);
    logger.info(`[ProfileMemory] Auto-compacted ${olderEpisodes.length} older episodes for profile '${profileId}'.`);
  }

  /**
   * Episode async semantic compaction: compress older episodes into a milestone summary via LLM.
   * Guarded by an in-flight lock and a cooldown window to prevent redundant concurrent/rapid LLM bursts.
   */
  async autoCompactAsync(profileId: string, maxEpisodes: number = 15, options?: { force?: boolean }): Promise<void> {
    if (this._compactingProfiles.has(profileId)) return;

    const record = this.load(profileId);
    if (record.episodes.length <= maxEpisodes) return;

    const now = Date.now();
    const lastCompacted = this._lastCompactedAt.get(profileId) || 0;
    const isBurstBacklog = record.episodes.length > maxEpisodes + 10;
    if (!options?.force && !isBurstBacklog && lastCompacted > 0 && now - lastCompacted < ProfileMemoryManager.AUTO_COMPACT_COOLDOWN_MS) {
      return;
    }

    this._compactingProfiles.add(profileId);
    const keptEpisodes = record.episodes.slice(0, maxEpisodes);
    const olderEpisodes = record.episodes.slice(maxEpisodes);

    try {
      const modelMgr = getModelManager();
      if (modelMgr && typeof modelMgr.generate === 'function') {
        const episodesList = olderEpisodes
          .map((e, idx) => `${idx + 1}. [${e.timestamp}] ${e.summary}`)
          .join('\n');
        const prompt = `Summarize these completed past episodes into a single concise milestone sentence (under 120 characters) describing the cumulative accomplishments:\n${episodesList}`;

        const rollupTimeoutMs = config.get('memory.rollupTimeoutMs', 10000);
        const res = await runWithAbortTimeout(
          (signal) => modelMgr.generate(prompt, {
            system: 'You are an autobiographical memory synthesizer. Distill past work into a concise milestone statement.',
            sessionId: `profile-rollup:${profileId}`,
            signal,
          }),
          rollupTimeoutMs,
          `Rollup timed out after ${rollupTimeoutMs}ms`
        );

        const summaryText = (res as any)?.text || (typeof res === 'string' ? res : '');
        if (summaryText && summaryText.trim().length > 5) {
          // Reload latest record in case new episodes arrived while LLM compaction was awaiting
          const latest = this.load(profileId);
          const newlyAddedCount = Math.max(0, latest.episodes.length - record.episodes.length);
          const preservedEpisodes = newlyAddedCount > 0
            ? [...latest.episodes.slice(0, newlyAddedCount), ...keptEpisodes].slice(0, maxEpisodes + newlyAddedCount)
            : keptEpisodes;
          const rollupSummary = `[Milestone Rollup ${olderEpisodes.length} tasks]: ${summaryText.trim().slice(0, 150)}`;
          if (!Array.isArray(latest.archivedRollups)) latest.archivedRollups = [];
          latest.archivedRollups.unshift(rollupSummary);
          if (latest.archivedRollups.length > 5) latest.archivedRollups.pop();

          latest.episodes = preservedEpisodes;
          this.save(profileId, latest);
          this._lastCompactedAt.set(profileId, Date.now());
          logger.info(`[ProfileMemory] Generatively auto-compacted ${olderEpisodes.length} older episodes for '${profileId}'.`);
          return;
        }
      }
    } catch (err: any) {
      logger.debug(`[ProfileMemory] Generative autoCompact notice: ${err.message}. Using deterministic fallback.`);
    } finally {
      this._compactingProfiles.delete(profileId);
    }

    // Fallback: deterministic slicing rollup
    this.autoCompact(profileId, maxEpisodes);
    this._lastCompactedAt.set(profileId, Date.now());
  }

  /**
   * On-demand (Pull) memory search with token-based relevance ranking across episodes, archived rollups, shared memories, and user facts
   */
  search(profileId: string, query: string): any {
    const record = this.load(profileId);
    const q = (query || '').toLowerCase().trim();
    const tokens = this._tokenizeQuery(q);

    const matchedEpisodes = !q
      ? [...record.episodes]
      : record.episodes
          .map((e, idx) => ({ e, idx, score: this._scoreText(e.summary, q, tokens) }))
          .filter((item) => item.score > 0)
          .sort((a, b) => (b.score - a.score) || (a.idx - b.idx))
          .map((item) => item.e);

    const rollups = record.archivedRollups || [];
    const matchedArchivedRollups = !q
      ? [...rollups]
      : rollups
          .map((r, idx) => ({ r, idx, score: this._scoreText(r, q, tokens) }))
          .filter((item) => item.score > 0)
          .sort((a, b) => (b.score - a.score) || (a.idx - b.idx))
          .map((item) => item.r);

    const shared = record.relational?.sharedMemories || [];
    const matchedMemories = !q
      ? [...shared]
      : shared
          .map((m, idx) => ({ m, idx, score: this._scoreText(m, q, tokens) }))
          .filter((item) => item.score > 0)
          .sort((a, b) => (b.score - a.score) || (a.idx - b.idx))
          .map((item) => item.m);

    const matchedFacts: Record<string, any> = {};
    for (const [k, v] of Object.entries(record.userFacts || {})) {
      if (!q || this._scoreText(`${k} ${String(v)}`, q, tokens) > 0) {
        matchedFacts[k] = v;
      }
    }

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
      matchedEpisodes,
      matchedArchivedRollups,
      matchedMemories,
      matchedFacts,
      matchedAtoms,
      openCommitments,
      totalEpisodes: record.episodes.length,
      archivedRollupsCount: rollups.length,
    };
  }
}

const profileMemory = new ProfileMemoryManager();
export default profileMemory;
