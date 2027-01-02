// src/core/memory/profile-memory-atoms.ts
// SQLite WAL + FTS5 MemoryAtom CRUD, vector indexing, and semantic/lexical RRF retrieval helpers

import type Database from 'better-sqlite3';
import logger from '../../infra/log/index.js';
import { isTestEnvironment } from '../../infra/paths.js';
import {
  bufferToFloat32,
  cosineSimilarity,
  embedTextAsync,
  float32ToBuffer,
  isEmbeddingConfigured,
  toFloat32Array,
} from './vector-index.js';
import { tokenizeMemoryQuery } from './profile-memory-scoring.js';
import {
  fuseSemanticAndLexicalAtoms,
  scoreLexicalAtomCandidate,
} from './profile-memory-snapshot.js';
import type {
  MemoryAtom,
  MemoryAtomKind,
  MemoryAtomStatus,
  UpsertAtomInput,
} from './profile-memory-types.js';

export interface AtomDbContext {
  getDb(): Database.Database;
  isFtsEnabled(): boolean;
  nextMonotonicIso(prevIso?: string): string;
  rowToAtom(row: any): MemoryAtom;
  indexAtomEmbeddingAsync(atomId: string, text?: string): Promise<boolean>;
  setAtomVector(atomId: string, scopeId: string, vector: Float32Array | number[], model?: string): void;
  queryAtoms(
    scopeIdOrScopes: string | string[],
    query?: string,
    options?: {
      kinds?: MemoryAtomKind[];
      status?: MemoryAtomStatus | 'all';
      limit?: number;
      touchRecall?: boolean;
    }
  ): MemoryAtom[];
}

export function syncAtomFtsInDb(db: Database.Database, ftsEnabled: boolean, atom: MemoryAtom): void {
  if (!ftsEnabled) return;
  try {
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

export function upsertAtomInDb(ctx: AtomDbContext, input: UpsertAtomInput): MemoryAtom {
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

  const db = ctx.getDb();

  // 1. Slot-based contradiction/update check
  if (slotKey && status === 'active') {
    const existingRow = db
      .prepare('SELECT * FROM memory_atoms WHERE scope_id = ? AND slot_key = ? AND status = ? ORDER BY updated_at DESC LIMIT 1')
      .get(scopeId, slotKey, 'active') as any | undefined;

    if (existingRow) {
      const now = ctx.nextMonotonicIso(existingRow.updated_at);
      if (String(existingRow.content).trim().toLowerCase() === cleanContent.toLowerCase()) {
        const nextImp = Math.max(existingRow.importance || 3, importance);
        db.prepare(
          'UPDATE memory_atoms SET importance = ?, emotion_tag = COALESCE(?, emotion_tag), due_at = COALESCE(?, due_at), updated_at = ? WHERE id = ?'
        ).run(nextImp, emotionTag || null, dueAt || null, now, existingRow.id);
        const refreshed = db.prepare('SELECT * FROM memory_atoms WHERE id = ?').get(existingRow.id);
        return ctx.rowToAtom(refreshed);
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

      const created = ctx.rowToAtom(db.prepare('SELECT * FROM memory_atoms WHERE id = ?').get(newId));
      if (ctx.isFtsEnabled()) {
        try {
          db.prepare('DELETE FROM memory_atoms_fts WHERE atom_id = ?').run(existingRow.id);
        } catch (_) {}
        syncAtomFtsInDb(db, ctx.isFtsEnabled(), created);
      }
      try {
        db.prepare('DELETE FROM memory_atom_vectors WHERE atom_id = ?').run(existingRow.id);
      } catch (_) {}
      if (isEmbeddingConfigured() && !isTestEnvironment()) {
        void ctx.indexAtomEmbeddingAsync(created.id, `${created.slotKey || ''} ${created.content}`).catch(() => {});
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
      const now = ctx.nextMonotonicIso(dupRow.updated_at);
      const nextImp = Math.max(dupRow.importance || 3, importance);
      db.prepare(
        'UPDATE memory_atoms SET importance = ?, emotion_tag = COALESCE(?, emotion_tag), due_at = COALESCE(?, due_at), updated_at = ? WHERE id = ?'
      ).run(nextImp, emotionTag || null, dueAt || null, now, dupRow.id);
      return ctx.rowToAtom(db.prepare('SELECT * FROM memory_atoms WHERE id = ?').get(dupRow.id));
    }
  }

  const now = ctx.nextMonotonicIso();
  const newId = `atm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  db.prepare(`
    INSERT INTO memory_atoms (id, scope_id, kind, slot_key, content, status, superseded_by, importance, emotion_tag, due_at, created_at, updated_at, recall_count)
    VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, 0)
  `).run(newId, scopeId, kind, slotKey || null, cleanContent, status, importance, emotionTag || null, dueAt || null, now, now);

  const created = ctx.rowToAtom(db.prepare('SELECT * FROM memory_atoms WHERE id = ?').get(newId));
  syncAtomFtsInDb(db, ctx.isFtsEnabled(), created);
  if (status === 'active' && isEmbeddingConfigured() && !isTestEnvironment()) {
    void ctx.indexAtomEmbeddingAsync(created.id, `${created.slotKey || ''} ${created.content}`).catch(() => {});
  }
  return created;
}

export function resolveAtomInDb(
  ctx: Pick<AtomDbContext, 'getDb' | 'isFtsEnabled' | 'nextMonotonicIso' | 'rowToAtom'>,
  atomId: string,
  status: MemoryAtomStatus = 'resolved'
): MemoryAtom | null {
  if (!atomId) return null;
  const db = ctx.getDb();
  const existing = db.prepare('SELECT * FROM memory_atoms WHERE id = ?').get(atomId) as any | undefined;
  if (!existing) return null;
  const now = ctx.nextMonotonicIso(existing.updated_at);
  db.prepare('UPDATE memory_atoms SET status = ?, updated_at = ? WHERE id = ?').run(status, now, atomId);
  const updated = ctx.rowToAtom(db.prepare('SELECT * FROM memory_atoms WHERE id = ?').get(atomId));
  syncAtomFtsInDb(db, ctx.isFtsEnabled(), updated);
  return updated;
}

export function deleteAtomInDb(
  ctx: Pick<AtomDbContext, 'getDb' | 'isFtsEnabled'>,
  atomId: string
): boolean {
  if (!atomId) return false;
  const db = ctx.getDb();
  const res = db.prepare('DELETE FROM memory_atoms WHERE id = ?').run(atomId);
  if (ctx.isFtsEnabled()) {
    try {
      db.prepare('DELETE FROM memory_atoms_fts WHERE atom_id = ?').run(atomId);
    } catch (_) {}
  }
  try {
    db.prepare('DELETE FROM memory_atom_vectors WHERE atom_id = ?').run(atomId);
  } catch (_) {}
  return res.changes > 0;
}

function touchAtomRecallInDb(db: Database.Database, items: MemoryAtom[]): void {
  if (items.length === 0) return;
  const recallTs = new Date().toISOString();
  const stmt = db.prepare('UPDATE memory_atoms SET recall_count = recall_count + 1, last_recalled_at = ? WHERE id = ?');
  const tx = db.transaction((rows: MemoryAtom[]) => {
    for (const item of rows) {
      stmt.run(recallTs, item.id);
      item.recallCount += 1;
      item.lastRecalledAt = recallTs;
    }
  });
  try {
    tx(items);
  } catch (_) {}
}

export function listOpenCommitmentsInDb(
  ctx: Pick<AtomDbContext, 'getDb' | 'rowToAtom'>,
  scopeIdOrScopes: string | string[],
  dueBeforeIso?: string
): MemoryAtom[] {
  const scopes = (Array.isArray(scopeIdOrScopes) ? scopeIdOrScopes : [scopeIdOrScopes])
    .map((s) => (s || '').trim())
    .filter(Boolean);
  if (scopes.length === 0) return [];
  const db = ctx.getDb();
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
  return rows.map((r) => ctx.rowToAtom(r));
}

export function queryAtomsInDb(
  ctx: Pick<AtomDbContext, 'getDb' | 'isFtsEnabled' | 'rowToAtom'>,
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

  const db = ctx.getDb();
  const q = (query || '').trim().toLowerCase();
  const tokens = tokenizeMemoryQuery(q);
  const limit = Math.max(1, Math.min(100, options.limit ?? 10));
  const statusFilter = options.status || 'active';

  // 1. Optional FTS5 BM25 lookup
  const ftsScores = new Map<string, number>();
  if (ctx.isFtsEnabled() && q && (statusFilter === 'active' || statusFilter === 'all')) {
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
    const atom = ctx.rowToAtom(row);
    const totalScore = scoreLexicalAtomCandidate(atom, q, tokens, ftsScores.get(atom.id) || 0, nowMs);
    if (totalScore !== null) {
      scored.push({ atom, score: totalScore });
    }
  }

  scored.sort((a, b) => (b.score - a.score) || b.atom.updatedAt.localeCompare(a.atom.updatedAt));
  const selected = scored.slice(0, limit).map((s) => s.atom);

  if (options.touchRecall !== false && selected.length > 0) {
    touchAtomRecallInDb(db, selected);
  }

  return selected;
}

export function setAtomVectorInDb(
  ctx: Pick<AtomDbContext, 'getDb'>,
  atomId: string,
  scopeId: string,
  vector: Float32Array | number[],
  model: string = 'custom'
): void {
  const f32 = toFloat32Array(vector);
  if (!atomId || f32.length === 0) return;
  const db = ctx.getDb();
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

export async function indexAtomEmbeddingInDb(
  ctx: Pick<AtomDbContext, 'getDb' | 'setAtomVector'>,
  atomId: string,
  text?: string
): Promise<boolean> {
  if (!atomId) return false;
  const db = ctx.getDb();
  const row = db.prepare('SELECT id, scope_id, slot_key, content FROM memory_atoms WHERE id = ?').get(atomId) as any | undefined;
  if (!row) return false;
  const payload = (text || `${row.slot_key || ''} ${row.content || ''}`).trim();
  if (!payload) return false;
  const embedded = await embedTextAsync(payload);
  if (!embedded) return false;
  ctx.setAtomVector(row.id, row.scope_id, embedded.vector, embedded.model);
  return true;
}

export async function queryAtomsSemanticInDb(
  ctx: Pick<AtomDbContext, 'getDb' | 'rowToAtom' | 'queryAtoms'>,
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
  const cleanQuery = (query || '').trim();
  const limit = Math.max(1, Math.min(100, options.limit ?? 10));
  if (!cleanQuery && !options.queryVector) {
    return ctx.queryAtoms(scopeIdOrScopes, '', options);
  }

  const scopes = Array.from(new Set(
    (Array.isArray(scopeIdOrScopes) ? scopeIdOrScopes : [scopeIdOrScopes])
      .map((s) => (s || '').trim())
      .filter(Boolean)
  ));
  if (scopes.length === 0) return [];

  const db = ctx.getDb();
  const lexicalHits = cleanQuery
    ? ctx.queryAtoms(scopes, cleanQuery, { ...options, limit: 40, touchRecall: false })
    : [];

  const scopePlaceholders = scopes.map(() => '?').join(',');
  const vecRows = db.prepare(
    `SELECT v.atom_id, v.vector, v.model FROM memory_atom_vectors v WHERE v.scope_id IN (${scopePlaceholders})`
  ).all(...scopes) as Array<{ atom_id: string; vector: Buffer; model: string }>;

  if (vecRows.length === 0) {
    const selected = lexicalHits.slice(0, limit);
    if (options.touchRecall !== false && selected.length > 0) {
      touchAtomRecallInDb(db, selected);
    }
    return selected;
  }

  let qVec: Float32Array | null = options.queryVector ? toFloat32Array(options.queryVector) : null;
  let queryModel = options.queryVector ? options.queryVectorModel || 'custom' : null;
  if (!qVec && cleanQuery) {
    const embedded = await embedTextAsync(cleanQuery);
    if (embedded) { qVec = embedded.vector; queryModel = embedded.model; }
  }

  if (!qVec || qVec.length === 0) {
    return ctx.queryAtoms(scopes, cleanQuery, options);
  }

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
    candidateMap.set(r.id, ctx.rowToAtom(r));
  }

  const vectorScored: Array<{ atom: MemoryAtom; sim: number }> = [];
  for (const vr of vecRows) {
    if (vr.model !== queryModel) continue;
    const atom = candidateMap.get(vr.atom_id);
    if (!atom) continue;
    const vec = bufferToFloat32(vr.vector);
    const sim = cosineSimilarity(qVec, vec);
    if (sim >= 0.25) {
      vectorScored.push({ atom, sim });
    }
  }
  vectorScored.sort((a, b) => b.sim - a.sim);

  const selected = fuseSemanticAndLexicalAtoms(lexicalHits, vectorScored, candidateMap, limit);

  if (options.touchRecall !== false && selected.length > 0) {
    touchAtomRecallInDb(db, selected);
  }

  return selected;
}

export async function backfillMissingAtomVectorsInDb(
  ctx: Pick<AtomDbContext, 'getDb' | 'indexAtomEmbeddingAsync'>,
  limit: number = 50
): Promise<{ attempted: number; indexed: number }> {
  if (!isEmbeddingConfigured()) {
    return { attempted: 0, indexed: 0 };
  }
  const db = ctx.getDb();
  const maxItems = Math.max(1, Math.min(500, Math.floor(limit || 50)));
  const rows = db.prepare(`
    SELECT id, slot_key, content
    FROM memory_atoms
    WHERE status = 'active'
      AND id NOT IN (SELECT atom_id FROM memory_atom_vectors)
    ORDER BY importance DESC, updated_at DESC
    LIMIT ?
  `).all(maxItems) as Array<{ id: string; slot_key: string | null; content: string }>;

  let indexed = 0;
  for (const row of rows) {
    const ok = await ctx.indexAtomEmbeddingAsync(row.id, `${row.slot_key || ''} ${row.content || ''}`).catch(() => false);
    if (ok) indexed++;
  }
  return { attempted: rows.length, indexed };
}
