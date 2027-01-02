// src/core/memory/profile-memory-compaction.ts
// Profile snapshot export/import and sync/async episode auto-compaction operations

import type Database from 'better-sqlite3';
import logger from '../../infra/log/index.js';
import config from '../../infra/config/index.js';
import { PACKAGE_VERSION } from '../../infra/version.js';
import { runWithAbortTimeout } from '../../infra/async-utils.js';
import modelManager from '../../models/index.js';
import { mergeProfileRecords } from './profile-memory-schema.js';
import type {
  MemoryAtom,
  MemoryAtomKind,
  MemoryAtomStatus,
  ProfileMemoryRecord,
  ProfileSnapshot,
  UpsertAtomInput,
} from './profile-memory-types.js';

export interface ProfileSnapshotContext {
  getDb(): Database.Database;
  isFtsEnabled(): boolean;
  load(profileId: string): ProfileMemoryRecord;
  save(profileId: string, record: ProfileMemoryRecord): boolean;
  queryAtoms(
    scopeIdOrScopes: string | string[],
    query?: string,
    options?: { kinds?: MemoryAtomKind[]; status?: MemoryAtomStatus | 'all'; limit?: number; touchRecall?: boolean }
  ): MemoryAtom[];
  upsertAtom(input: UpsertAtomInput): MemoryAtom;
}

export interface ProfileCompactionContext {
  load(profileId: string): ProfileMemoryRecord;
  save(profileId: string, record: ProfileMemoryRecord): boolean;
  autoCompact(profileId: string, maxEpisodes?: number): void;
  compactingProfiles: Set<string>;
  lastCompactedAt: Map<string, number>;
  cooldownMs: number;
}

export function exportProfileSnapshotOp(
  ctx: Pick<ProfileSnapshotContext, 'load' | 'queryAtoms'>,
  profileId: string
): ProfileSnapshot {
  const cleanId = (profileId || 'developer').trim();
  const memoryRecord = ctx.load(cleanId);
  const atoms = ctx.queryAtoms(cleanId, '', { status: 'all', limit: 200, touchRecall: false });
  return {
    version: PACKAGE_VERSION,
    profileId: cleanId,
    exportedAt: new Date().toISOString(),
    memoryRecord: JSON.parse(JSON.stringify(memoryRecord)),
    atoms,
  };
}

export function importProfileSnapshotOp(
  ctx: ProfileSnapshotContext,
  snapshot: ProfileSnapshot,
  options: { merge?: boolean; targetProfileId?: string } = {}
): { profileId: string; importedAtoms: number } {
  if (!snapshot || !snapshot.memoryRecord) {
    throw new Error('Invalid snapshot payload: memoryRecord is required.');
  }
  const targetId = (options.targetProfileId || snapshot.profileId || snapshot.memoryRecord.profileId || 'developer').trim();
  const db = ctx.getDb();

  if (!options.merge) {
    const existing = db.prepare('SELECT id FROM memory_atoms WHERE scope_id = ?').all(targetId) as Array<{ id: string }>;
    db.prepare('DELETE FROM memory_atoms WHERE scope_id = ?').run(targetId);
    try {
      db.prepare('DELETE FROM memory_atom_vectors WHERE scope_id = ?').run(targetId);
    } catch (_) {}
    if (ctx.isFtsEnabled() && existing.length > 0) {
      const delFts = db.prepare('DELETE FROM memory_atoms_fts WHERE atom_id = ?');
      for (const r of existing) {
        try { delFts.run(r.id); } catch (_) {}
      }
    }
    const nextRec: ProfileMemoryRecord = {
      ...snapshot.memoryRecord,
      profileId: targetId,
    };
    ctx.save(targetId, nextRec);
  } else {
    const current = ctx.load(targetId);
    ctx.save(targetId, mergeProfileRecords(current, snapshot.memoryRecord));
  }

  let importedAtoms = 0;
  const rawAtoms = Array.isArray(snapshot.atoms) ? snapshot.atoms : [];
  for (const atm of rawAtoms) {
    if (!atm || !atm.content || atm.status === 'superseded') continue;
    ctx.upsertAtom({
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

export function autoCompactProfileSyncOp(
  ctx: Pick<ProfileCompactionContext, 'load' | 'save'>,
  profileId: string,
  maxEpisodes: number = 15
): void {
  const record = ctx.load(profileId);
  if (record.episodes.length <= maxEpisodes) return;

  const keptEpisodes = record.episodes.slice(0, maxEpisodes);
  const olderEpisodes = record.episodes.slice(maxEpisodes);

  const rollupSummary =
    `[Rollup ${olderEpisodes.length} past tasks]: ` +
    olderEpisodes.map((e) => e.summary.slice(0, 40)).join('; ').slice(0, 200);

  if (!Array.isArray(record.archivedRollups)) record.archivedRollups = [];
  record.archivedRollups.unshift(rollupSummary);
  if (record.archivedRollups.length > 5) record.archivedRollups.pop();

  record.episodes = keptEpisodes;
  ctx.save(profileId, record);
  logger.info(`[ProfileMemory] Auto-compacted ${olderEpisodes.length} older episodes for profile '${profileId}'.`);
}

export async function autoCompactProfileAsyncOp(
  ctx: ProfileCompactionContext,
  profileId: string,
  maxEpisodes: number = 15,
  options?: { force?: boolean }
): Promise<void> {
  if (ctx.compactingProfiles.has(profileId)) return;

  const record = ctx.load(profileId);
  if (record.episodes.length <= maxEpisodes) return;

  const now = Date.now();
  const lastCompacted = ctx.lastCompactedAt.get(profileId) || 0;
  const isBurstBacklog = record.episodes.length > maxEpisodes + 10;
  if (!options?.force && !isBurstBacklog && lastCompacted > 0 && now - lastCompacted < ctx.cooldownMs) {
    return;
  }

  ctx.compactingProfiles.add(profileId);
  const keptEpisodes = record.episodes.slice(0, maxEpisodes);
  const olderEpisodes = record.episodes.slice(maxEpisodes);

  try {
    if (modelManager && typeof modelManager.generate === 'function') {
      const episodesList = olderEpisodes
        .map((e, idx) => `${idx + 1}. [${e.timestamp}] ${e.summary}`)
        .join('\n');
      const prompt = `Summarize these completed past episodes into a single concise milestone sentence (under 120 characters) describing the cumulative accomplishments:\n${episodesList}`;

      const fastModel = modelManager.getSpecializedModel
        ? modelManager.getSpecializedModel('fast')
        : undefined;
      const rollupTimeoutMs = config.get('memory.rollupTimeoutMs', 10000);
      const res = await runWithAbortTimeout(
        (signal) =>
          modelManager.generate(prompt, {
            system: 'You are an autobiographical memory synthesizer. Distill past work into a concise milestone statement.',
            modelOverride: fastModel,
            roleHint: 'summary',
            sessionId: `profile-rollup:${profileId}`,
            signal,
          }),
        rollupTimeoutMs,
        `Rollup timed out after ${rollupTimeoutMs}ms`
      );

      const summaryText = (res as any)?.text || (typeof res === 'string' ? res : '');
      if (summaryText && summaryText.trim().length > 5) {
        const latest = ctx.load(profileId);
        const newlyAddedCount = Math.max(0, latest.episodes.length - record.episodes.length);
        const preservedEpisodes =
          newlyAddedCount > 0
            ? [...latest.episodes.slice(0, newlyAddedCount), ...keptEpisodes].slice(0, maxEpisodes + newlyAddedCount)
            : keptEpisodes;
        const rollupSummary = `[Milestone Rollup ${olderEpisodes.length} tasks]: ${summaryText.trim().slice(0, 150)}`;
        if (!Array.isArray(latest.archivedRollups)) latest.archivedRollups = [];
        latest.archivedRollups.unshift(rollupSummary);
        if (latest.archivedRollups.length > 5) latest.archivedRollups.pop();

        latest.episodes = preservedEpisodes;
        ctx.save(profileId, latest);
        ctx.lastCompactedAt.set(profileId, Date.now());
        logger.info(`[ProfileMemory] Generatively auto-compacted ${olderEpisodes.length} older episodes for '${profileId}'.`);
        return;
      }
    }
  } catch (err: any) {
    logger.debug(`[ProfileMemory] Generative autoCompact notice: ${err.message}. Using deterministic fallback.`);
  } finally {
    ctx.compactingProfiles.delete(profileId);
  }

  ctx.autoCompact(profileId, maxEpisodes);
  ctx.lastCompactedAt.set(profileId, Date.now());
}
