// src/core/memory/profile-memory-schema.ts
// Zone B (Atomic Functional): SQLite DDL initialization, row-to-DTO mapping,
// default record factory, and pure profile summary/merge helpers.

import Database from 'better-sqlite3';
import logger from '../../infra/log/index.js';
import type {
  MemoryAtom,
  MemoryAtomKind,
  MemoryAtomStatus,
  ProfileMemoryRecord,
} from './profile-memory-types.js';

export interface StoredProfileSummary {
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
}

/**
 * Ensures all ProfileMemory SQLite tables and indexes exist.
 * Returns `true` when FTS5 virtual table is available, `false` otherwise.
 */
export function initProfileMemorySchema(db: Database.Database): boolean {
  db.exec(`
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
    db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS memory_atoms_fts USING fts5(
        atom_id UNINDEXED,
        scope_id UNINDEXED,
        slot_key,
        content
      );
    `);
    return true;
  } catch (ftsErr: any) {
    logger.debug(`[ProfileMemory] FTS5 unavailable, using LIKE/token scoring fallback: ${ftsErr?.message || ftsErr}`);
    return false;
  }
}

export function rowToMemoryAtom(row: any): MemoryAtom {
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

export function createDefaultProfileRecord(profileId: string): ProfileMemoryRecord {
  return {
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

export function buildStoredProfileSummary(
  profileId: string,
  rec: ProfileMemoryRecord,
  updatedAt: string
): StoredProfileSummary {
  return {
    profileId,
    currentFocus: rec.currentFocus || '',
    currentScene: rec.currentScene || '',
    episodesCount: Array.isArray(rec.episodes) ? rec.episodes.length : 0,
    archivedRollupsCount: Array.isArray(rec.archivedRollups) ? rec.archivedRollups.length : 0,
    sharedMemoriesCount: Array.isArray(rec.relational?.sharedMemories) ? rec.relational!.sharedMemories!.length : 0,
    userFactsCount: Object.keys(rec.userFacts || {}).length,
    affinity: rec.relational?.affinity,
    mood: rec.relational?.mood,
    updatedAt: updatedAt || rec.updatedAt || '',
  };
}

export function mergeProfileRecords(
  current: ProfileMemoryRecord,
  incoming: ProfileMemoryRecord
): ProfileMemoryRecord {
  return {
    ...current,
    currentFocus: incoming.currentFocus || current.currentFocus,
    currentScene: incoming.currentScene || current.currentScene,
    userFacts: { ...(current.userFacts || {}), ...(incoming.userFacts || {}) },
    relational: {
      ...(incoming.relational || {}),
      ...(current.relational || {}),
      sharedMemories: Array.from(
        new Set([
          ...(current.relational?.sharedMemories || []),
          ...(incoming.relational?.sharedMemories || []),
        ])
      ).slice(0, 20),
    },
    updatedAt: current.updatedAt,
  };
}
