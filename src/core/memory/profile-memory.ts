// core/profile-memory.ts
// Cross-Session Profile Episodic & Work Context Memory Engine
// Prevents context window explosion via Micro-Header Capping (~200 tokens) & On-Demand Pull

import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { createSqliteDatabase, safeCloseDatabase } from '../../infra/sqlite.js';
import logger from '../../infra/log/index.js';
import config from '../../infra/config/index.js';
import PATHS from '../../infra/paths.js';
import { ensureDir, readJson, writeJsonAtomic } from '../../infra/fs-utils.js';
import { runWithAbortTimeout } from '../../infra/async-utils.js';
import { escapeXml } from '../../protocol/parser.js';
import { calculateRelationshipTier } from '../profile/profile-utils.js';
import modelManager from '../../models/index.js';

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
  private _storageDir?: string;
  private _db?: Database.Database;
  get storageDir(): string { return this._storageDir || PATHS.profileMemory; }
  set storageDir(dir: string) {
    if (this._db) {
      this.close();
    }
    this._storageDir = dir;
    this.cache.clear();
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
    `);
    return this._db;
  }

  close(): void {
    safeCloseDatabase(this._db, 'ProfileMemory');
    this._db = undefined;
  }

  private _getFilePath(profileId: string): string {
    const safeId = path.basename(profileId).replace(/[^a-zA-Z0-9_\-]/g, '_');
    return path.join(this.storageDir, `${safeId}.json`);
  }

  /**
   * Load persistent episodic memory for a profile (returns empty template if missing)
   */
  load(profileId: string): ProfileMemoryRecord {
    if (!profileId) profileId = 'developer';
    if (this.cache.has(profileId)) {
      return this.cache.get(profileId)!;
    }

    let record: ProfileMemoryRecord | null = null;

    // 1. SQLite lookup
    try {
      const db = this._getDb();
      const row = db.prepare('SELECT data FROM profiles WHERE profile_id = ?').get(profileId) as { data: string } | undefined;
      if (row && row.data) {
        record = JSON.parse(row.data);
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
            record.updatedAt || new Date().toISOString()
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
    return record;
  }

  /**
   * Persist profile memory
   */
  save(profileId: string, record: ProfileMemoryRecord): boolean {
    this.ensureDirExists();
    record.updatedAt = new Date().toISOString();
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
      return true;
    } catch (err: any) {
      logger.error(`[ProfileMemory] SQLite save error for '${profileId}': ${err.message}`);
      return false;
    }
  }

  /**
   * Record task/episode (including automatic rollup/compaction)
   */
  recordEpisode(
    profileId: string,
    summary: string,
    meta: { outcome?: 'success' | 'failure' | 'neutral'; details?: any } = {}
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

    // Auto-compaction: if > 20 episodes, compress older ones into a 1-line rollup summary
    if (record.episodes.length > 20) {
      this.autoCompact(profileId, 15);
    } else {
      this.save(profileId, record);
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
  }

  /**
  /**
   * Generate micro-header XML for system prompt injection (Micro-Header Capping: strictly capped at ~200 tokens)
   */
  buildMicroHeaderXml(profileId: string, maxChars: number = 300): string {
    const record = this.load(profileId);
    const lines: string[] = [`  <profile_context id="${escapeXml(profileId)}">`];
    let hasContent = false;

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

    // 2. Character profile relational state (affinity, mood, 1 recent shared memory)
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
        lines.push(`    <relationship_tier level="${record.relational.tier.level || 1}">${escapeXml(record.relational.tier.title)}</relationship_tier>`);
        hasContent = true;
      }
      if (Array.isArray(record.relational.sharedMemories) && record.relational.sharedMemories.length > 0) {
        lines.push(`    <shared_memory>${escapeXml(record.relational.sharedMemories[0])}</shared_memory>`);
        hasContent = true;
      }
    }

    // 3. If user facts exist, expose only the most recent one as a summary
    const factKeys = Object.keys(record.userFacts || {});
    if (factKeys.length > 0) {
      const topKey = factKeys[factKeys.length - 1];
      lines.push(`    <user_fact key="${escapeXml(topKey)}">${escapeXml(String(record.userFacts![topKey]))}</user_fact>`);
      hasContent = true;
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
   * Episode async semantic compaction: compress older episodes into a milestone summary via LLM
   */
  async autoCompactAsync(profileId: string, maxEpisodes: number = 15): Promise<void> {
    const record = this.load(profileId);
    if (record.episodes.length <= maxEpisodes) return;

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
            signal,
          }),
          rollupTimeoutMs,
          `Rollup timed out after ${rollupTimeoutMs}ms`
        );

        const summaryText = (res as any)?.text || (typeof res === 'string' ? res : '');
        if (summaryText && summaryText.trim().length > 5) {
          const rollupSummary = `[Milestone Rollup ${olderEpisodes.length} tasks]: ${summaryText.trim().slice(0, 150)}`;
          if (!Array.isArray(record.archivedRollups)) record.archivedRollups = [];
          record.archivedRollups.unshift(rollupSummary);
          if (record.archivedRollups.length > 5) record.archivedRollups.pop();

          record.episodes = keptEpisodes;
          this.save(profileId, record);
          logger.info(`[ProfileMemory] Generatively auto-compacted ${olderEpisodes.length} older episodes for '${profileId}'.`);
          return;
        }
      }
    } catch (err: any) {
      logger.debug(`[ProfileMemory] Generative autoCompact notice: ${err.message}. Using deterministic fallback.`);
    }

    // Fallback: deterministic slicing rollup
    this.autoCompact(profileId, maxEpisodes);
  }

  /**
   * On-demand (Pull) memory search: invoked by the agent when needed to inspect details
   */
  search(profileId: string, query: string): any {
    const record = this.load(profileId);
    const q = (query || '').toLowerCase().trim();

    const matchedEpisodes = record.episodes.filter((e) => e.summary.toLowerCase().includes(q));
    const matchedMemories = (record.relational?.sharedMemories || []).filter((m) => m.toLowerCase().includes(q));
    const matchedFacts: Record<string, any> = {};

    for (const [k, v] of Object.entries(record.userFacts || {})) {
      if (k.toLowerCase().includes(q) || String(v).toLowerCase().includes(q)) {
        matchedFacts[k] = v;
      }
    }

    return {
      profileId,
      query,
      currentFocus: record.currentFocus,
      recentBlocker: record.recentBlocker,
      matchedEpisodes,
      matchedMemories,
      matchedFacts,
      totalEpisodes: record.episodes.length,
    };
  }
}

const profileMemory = new ProfileMemoryManager();
export default profileMemory;
