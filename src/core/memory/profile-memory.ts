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
import { withTimeoutOrReject } from '../../infra/async-utils.js';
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
   * 프로파일의 영구 에피소딕 기억 로드 (없을 시 빈 템플릿 반환)
   */
  load(profileId: string): ProfileMemoryRecord {
    if (!profileId) profileId = 'developer';
    if (this.cache.has(profileId)) {
      return this.cache.get(profileId)!;
    }

    let record: ProfileMemoryRecord | null = null;

    // 1. SQLite 조회
    try {
      const db = this._getDb();
      const row = db.prepare('SELECT data FROM profiles WHERE profile_id = ?').get(profileId) as { data: string } | undefined;
      if (row && row.data) {
        record = JSON.parse(row.data);
      }
    } catch (err: any) {
      logger.debug(`[ProfileMemory] SQLite read error for '${profileId}': ${err.message}`);
    }

    // 2. 레거시 JSON 파일 조회 및 마이그레이션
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
        } catch (_) {}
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
   * 프로파일 기억 영속화
   */
  save(profileId: string, record: ProfileMemoryRecord): boolean {
    this.ensureDirExists();
    record.updatedAt = new Date().toISOString();
    this.cache.set(profileId, record);

    // SQLite WAL 단일 진실 공급원(SSOT) 저장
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
   * 작업/에피소드 기록 (자동 롤업/컴팩션 포함)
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

    // 자동 컴팩션: 20개 초과 시 오래된 10개를 1줄 요약 롤업으로 압축
    if (record.episodes.length > 20) {
      this.autoCompact(profileId, 15);
    } else {
      this.save(profileId, record);
    }

    return episode;
  }

  /**
   * 현재 진행 포커스 및 블로커 갱신
   */
  /**
   * 동적 진행 씬(장소, 상황) 조회
   */
  getCurrentScene(profileId: string): string {
    const record = this.load(profileId);
    return record.currentScene || '';
  }

  /**
   * 동적 진행 씬(장소, 상황) 갱신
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
   * 캐릭터 교감 / 관계성 상태 갱신 (호감도, 추억, 기분)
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
   * 시스템 프롬프트 주입용 마이크로 헤더 XML 생성 (Micro-Header Capping: 최대 ~200 토큰 엄격 제어)
   */
  buildMicroHeaderXml(profileId: string, maxChars: number = 300): string {
    const record = this.load(profileId);
    const lines: string[] = [`  <profile_context id="${escapeXml(profileId)}">`];
    let hasContent = false;

    // 1. 작업형 프로파일 포커스 (최대 1~2줄)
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

    // 2. 캐릭터형 프로파일 교감 상태 (호감도, 기분, 최근 추억 1개)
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

    // 3. 사용자 관련 팩트가 있다면 최근 1개만 요약 노출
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
      // 마지막 엔트리 라인부터 제거하여 XML 태그 중간 절단을 방지
      lines.splice(lines.length - 2, 1);
      xml = lines.join('\n');
    }
    if (!xml.endsWith(closingTag)) {
      xml = `${lines.slice(0, -1).join('\n')}\n${closingTag}`;
    }
    return xml;
  }

  /**
   * 에피소드 자동 컴팩션: 오래된 에피소드들을 롤업 요약문으로 치환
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
   * 에피소드 비동기 시맨틱 컴팩션: LLM을 통해 오래된 에피소드들을 압축된 마일스톤 서머리로 치환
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

        const rollupTimeoutMs = config.get('memory.rollupTimeoutMs', 2500);
        const res = await withTimeoutOrReject(
          modelMgr.generate(prompt, {
            system: 'You are an autobiographical memory synthesizer. Distill past work into a concise milestone statement.',
          }),
          rollupTimeoutMs,
          'Rollup timeout'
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

    // 폴백: 결정론적 슬라이싱 롤업
    this.autoCompact(profileId, maxEpisodes);
  }

  /**
   * 온디맨드(Pull) 기억 검색: 필요할 때 에이전트가 호출하여 상세 내역 조회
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
