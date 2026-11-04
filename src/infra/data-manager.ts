// src/infra/data-manager.ts
// Comprehensive Data Directory & Observability Log Management Engine
// Handles log rotation, disk space breakdown, session pruning, and log error rate inspection.

import fs from 'fs';
import path from 'path';
import PATHS from './paths';
import logger, { LogEntry } from './log';

export interface StorageDirectoryStats {
  path: string;
  bytes: number;
  formatted: string;
  fileCount: number;
}

export interface StorageStats {
  root: string;
  totalBytes: number;
  totalFormatted: string;
  categories: {
    logs: StorageDirectoryStats;
    sessions: StorageDirectoryStats;
    tasks: StorageDirectoryStats;
    profiles: StorageDirectoryStats;
    domainLibrary: StorageDirectoryStats;
    gateway: StorageDirectoryStats;
    agent: StorageDirectoryStats;
  };
  timestamp: string;
}

export interface CleanupResult {
  deletedFiles: number;
  freedBytes: number;
  freedFormatted: string;
}

export interface QueryLogOptions {
  level?: 'error' | 'warn' | 'info' | 'debug' | 'audit' | 'all';
  category?: string;
  limit?: number;
  sinceMinutes?: number;
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${sizes[i]}`;
}

function getDirStats(dirPath: string): StorageDirectoryStats {
  let bytes = 0;
  let fileCount = 0;

  if (!fs.existsSync(dirPath)) {
    return { path: dirPath, bytes: 0, formatted: '0 B', fileCount: 0 };
  }

  function walk(current: string) {
    try {
      const items = fs.readdirSync(current, { withFileTypes: true });
      for (const item of items) {
        const full = path.join(current, item.name);
        try {
          if (item.isDirectory()) {
            walk(full);
          } else if (item.isFile()) {
            const stat = fs.statSync(full);
            bytes += stat.size;
            fileCount++;
          }
        } catch (_) {}
      }
    } catch (_) {}
  }

  walk(dirPath);
  return {
    path: dirPath,
    bytes,
    formatted: formatBytes(bytes),
    fileCount,
  };
}

export class DataManager {
  private _customDataDir?: string;
  get dataDir(): string { return this._customDataDir || PATHS.data; }
  get logsDir(): string { return path.join(this.dataDir, 'logs'); }
  get sessionsDir(): string { return path.join(this.dataDir, 'sessions'); }
  get tasksDir(): string { return path.join(this.dataDir, 'tasks'); }
  get profilesDir(): string { return path.join(this.dataDir, 'profiles'); }
  get domainDir(): string { return path.join(this.dataDir, 'domain_library'); }
  get gatewayDir(): string { return path.join(this.dataDir, 'gateway'); }
  get agentDir(): string { return path.join(this.dataDir, 'agent'); }

  constructor(customDataDir?: string) {
    if (customDataDir) {
      this._customDataDir = customDataDir;
    }
  }

  /**
   * data 디렉토리 전체 및 카테고리별 용량 통계 산출
   */
  getStorageStats(): StorageStats {
    const logs = getDirStats(this.logsDir);
    const sessions = getDirStats(this.sessionsDir);
    const tasks = getDirStats(this.tasksDir);
    const profiles = getDirStats(this.profilesDir);
    const domainLibrary = getDirStats(this.domainDir);
    const gateway = getDirStats(this.gatewayDir);
    const agent = getDirStats(this.agentDir);

    const totalBytes = logs.bytes + sessions.bytes + tasks.bytes + profiles.bytes + domainLibrary.bytes + gateway.bytes + agent.bytes;

    return {
      root: this.dataDir,
      totalBytes,
      totalFormatted: formatBytes(totalBytes),
      categories: {
        logs,
        sessions,
        tasks,
        profiles,
        domainLibrary,
        gateway,
        agent,
      },
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * 지정된 보존 기간(기본 7일)을 초과한 오래된 로그 디렉토리 및 파일 자동 정리
   */
  cleanOldLogs(maxDays: number = 7): CleanupResult {
    let deletedFiles = 0;
    let freedBytes = 0;

    if (!fs.existsSync(this.logsDir)) {
      return { deletedFiles: 0, freedBytes: 0, freedFormatted: '0 B' };
    }

    const cutoff = new Date(Date.now() - maxDays * 24 * 60 * 60 * 1000);

    try {
      const entries = fs.readdirSync(this.logsDir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(this.logsDir, entry.name);

        if (entry.isDirectory()) {
          // 날짜 디렉토리 (YYYY-MM-DD 형식)
          const dirDate = new Date(entry.name);
          if (!isNaN(dirDate.getTime()) && dirDate < cutoff) {
            const stats = getDirStats(fullPath);
            fs.rmSync(fullPath, { recursive: true, force: true });
            deletedFiles += stats.fileCount;
            freedBytes += stats.bytes;
            logger.info(`[DataManager] Rotated and purged expired log directory: ${entry.name}`);
          }
        } else if (entry.isFile()) {
          // audit.ndjson 등 루트 파일 점검
          const stat = fs.statSync(fullPath);
          if (stat.mtime < cutoff && entry.name !== 'audit.ndjson') {
            fs.unlinkSync(fullPath);
            deletedFiles++;
            freedBytes += stat.size;
          }
        }
      }
    } catch (err: any) {
      logger.warn(`[DataManager] cleanOldLogs warning: ${err.message}`);
    }

    return {
      deletedFiles,
      freedBytes,
      freedFormatted: formatBytes(freedBytes),
    };
  }

  /**
   * 지정된 보존 기간(기본 14일)을 초과한 오래된 세션(SQLite + 레거시 파일) 정리
   */
  cleanOldSessions(maxDays: number = 14): CleanupResult {
    let deletedFiles = 0;
    let freedBytes = 0;

    if (!fs.existsSync(this.sessionsDir)) {
      return { deletedFiles: 0, freedBytes: 0, freedFormatted: '0 B' };
    }

    const cutoff = new Date(Date.now() - maxDays * 24 * 60 * 60 * 1000);
    const cutoffIso = cutoff.toISOString();

    // 1. SQLite sessions.db 정리 (파일이 존재하는 경우에만 열어 즉시 닫음)
    const dbPath = path.join(this.sessionsDir, 'sessions.db');
    if (fs.existsSync(dbPath)) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const Database = require('better-sqlite3');
        const db = new Database(dbPath);
        try {
          const info = db.prepare('DELETE FROM sessions WHERE updated_at < ?').run(cutoffIso);
          if (info.changes > 0) {
            deletedFiles += info.changes;
            freedBytes += info.changes * 2048;
          }
        } finally {
          db.close();
        }
      } catch (_) {}
    }

    // 2. 레거시 JSON 세션 파일 정리
    try {
      const files = fs.readdirSync(this.sessionsDir);
      for (const f of files) {
        if (!f.endsWith('.json')) continue;
        const fullPath = path.join(this.sessionsDir, f);
        try {
          const stat = fs.statSync(fullPath);
          if (stat.mtime < cutoff) {
            fs.unlinkSync(fullPath);
            deletedFiles++;
            freedBytes += stat.size;
          }
        } catch (_) {}
      }
    } catch (err: any) {
      logger.warn(`[DataManager] cleanOldSessions warning: ${err.message}`);
    }

    return {
      deletedFiles,
      freedBytes,
      freedFormatted: formatBytes(freedBytes),
    };
  }

  /**
   * 최신 NDJSON 로그 파일들로부터 엔트리 수집 및 검색
   */
  queryLogs(options: QueryLogOptions = {}): LogEntry[] {
    const { level = 'all', category, limit = 50, sinceMinutes } = options;
    if (!fs.existsSync(this.logsDir)) return [];

    const results: LogEntry[] = [];
    const sinceTime = sinceMinutes ? new Date(Date.now() - sinceMinutes * 60 * 1000).getTime() : 0;

    // 날짜 디렉토리들을 역순(최신순)으로 탐색
    const dateDirs = fs
      .readdirSync(this.logsDir)
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
      .sort()
      .reverse();

    for (const dirName of dateDirs) {
      const fullDir = path.join(this.logsDir, dirName);
      let logFiles: string[] = [];
      try {
        logFiles = fs
          .readdirSync(fullDir)
          .filter((f) => f.endsWith('.ndjson'))
          .sort()
          .reverse();
      } catch {
        continue;
      }

      for (const logFile of logFiles) {
        const fullFile = path.join(fullDir, logFile);
        try {
          const content = fs.readFileSync(fullFile, 'utf-8');
          const lines = content.split('\n');

          // 최신 로그부터 역순 파싱
          for (let i = lines.length - 1; i >= 0; i--) {
            const line = lines[i].trim();
            if (!line) continue;

            try {
              const entry = JSON.parse(line) as LogEntry;

              // 시간 필터
              if (sinceTime > 0) {
                const entryTime = new Date(entry.timestamp).getTime();
                if (entryTime < sinceTime) continue;
              }

              // 레벨 필터
              if (level !== 'all' && entry.level.toLowerCase() !== level.toLowerCase()) {
                continue;
              }

              // 카테고리 필터
              if (category && entry.category.toLowerCase() !== category.toLowerCase()) {
                continue;
              }

              results.push(entry);
              if (results.length >= limit) return results;
            } catch (_) {}
          }
        } catch (_) {}
      }
    }

    return results;
  }

  /**
   * 최근 N분 동안 발생한 시스템 내부 에러 건수 및 주요 에러 목록 조회 (선제적 상황 인지 센서용)
   * 일시적인 외부 LLM API 쿼터(429) 및 일시적 서버 오류(500)는 센서 경보 스팸 방지를 위해 필터링
   */
  getRecentErrorRate(sinceMinutes: number = 15): { errorCount: number; errors: LogEntry[] } {
    const rawErrors = this.queryLogs({ level: 'error', limit: 50, sinceMinutes });
    const systemErrors = rawErrors.filter((e) => {
      const msg = String(e.message || '');
      const isExternalApiQuotaOrTemp =
        msg.includes('429') ||
        msg.includes('RESOURCE_EXHAUSTED') ||
        msg.includes('rate-limits') ||
        msg.includes('Internal error encountered') ||
        msg.includes('quota');
      return !isExternalApiQuotaOrTemp;
    });

    return {
      errorCount: systemErrors.length,
      errors: systemErrors.slice(0, 30),
    };
  }
}

const defaultDataManager = new DataManager();
(defaultDataManager as any).default = defaultDataManager;
(defaultDataManager as any).DataManager = DataManager;
(defaultDataManager as any).formatBytes = formatBytes;
export default defaultDataManager;
module.exports = defaultDataManager;
