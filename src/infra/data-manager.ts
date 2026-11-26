// src/infra/data-manager.ts
// Comprehensive Data Directory & Observability Log Management Engine
// Handles log rotation, disk space breakdown, session pruning, and log error rate inspection.

import fs from 'fs';
import path from 'path';
import PATHS from './paths.js';
import logger, { LogEntry } from './log/index.js';
import stateManager from './state/index.js';
import { createSqliteDatabase, safeCloseDatabase } from './sqlite.js';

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
    screenshots: StorageDirectoryStats;
    checkpoints: StorageDirectoryStats;
    gatewayMedia: StorageDirectoryStats;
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
  get screenshotsDir(): string { return this._customDataDir ? path.join(this.dataDir, 'screenshots') : PATHS.screenshots; }
  get checkpointsDir(): string { return this._customDataDir ? path.join(this.dataDir, 'checkpoints') : PATHS.checkpoints; }
  get gatewayMediaDir(): string { return path.join(PATHS.scratch, 'gateway_media'); }

  constructor(customDataDir?: string) {
    if (customDataDir) {
      this._customDataDir = customDataDir;
    }
  }

  /**
   * Compute storage usage statistics for the entire data directory and per category
   */
  getStorageStats(): StorageStats {
    const logs = getDirStats(this.logsDir);
    const sessions = getDirStats(this.sessionsDir);
    const tasks = getDirStats(this.tasksDir);
    const profiles = getDirStats(this.profilesDir);
    const domainLibrary = getDirStats(this.domainDir);
    const gateway = getDirStats(this.gatewayDir);
    const agent = getDirStats(this.agentDir);
    const screenshots = getDirStats(this.screenshotsDir);
    const checkpoints = getDirStats(this.checkpointsDir);
    const gatewayMedia = getDirStats(this.gatewayMediaDir);

    const totalBytes =
      logs.bytes +
      sessions.bytes +
      tasks.bytes +
      profiles.bytes +
      domainLibrary.bytes +
      gateway.bytes +
      agent.bytes +
      screenshots.bytes +
      checkpoints.bytes +
      gatewayMedia.bytes;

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
        screenshots,
        checkpoints,
        gatewayMedia,
      },
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * Automatically clean up old screenshots and downloaded gateway media exceeding retention age or max file count
   */
  cleanOldMedia(maxDays: number = 7, maxFiles: number = 200): CleanupResult {
    let deletedFiles = 0;
    let freedBytes = 0;
    const cutoffMs = Date.now() - maxDays * 24 * 60 * 60 * 1000;

    const pruneDir = (rootDir: string) => {
      if (!fs.existsSync(rootDir)) return;
      const entries: Array<{ fullPath: string; mtimeMs: number; size: number }> = [];
      const walk = (dir: string) => {
        try {
          for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
            const fullPath = path.join(dir, item.name);
            if (item.isDirectory()) {
              walk(fullPath);
            } else if (item.isFile()) {
              try {
                const st = fs.statSync(fullPath);
                entries.push({ fullPath, mtimeMs: st.mtimeMs, size: st.size });
              } catch {}
            }
          }
        } catch {}
      };
      walk(rootDir);

      // Sort newest first; keep up to maxFiles newer than cutoffMs
      entries.sort((a, b) => b.mtimeMs - a.mtimeMs);
      for (let i = 0; i < entries.length; i++) {
        const file = entries[i];
        if (i >= maxFiles || file.mtimeMs < cutoffMs) {
          try {
            fs.unlinkSync(file.fullPath);
            deletedFiles++;
            freedBytes += file.size;
          } catch {}
        }
      }
    };

    pruneDir(this.screenshotsDir);
    if (!this._customDataDir) {
      pruneDir(this.gatewayMediaDir);
    }

    if (deletedFiles > 0) {
      logger.info(`[DataManager] Purged ${deletedFiles} expired media/screenshot file(s) (${formatBytes(freedBytes)}).`);
    }
    return {
      deletedFiles,
      freedBytes,
      freedFormatted: formatBytes(freedBytes),
    };
  }

  /**
   * Automatically clean up old log directories and files exceeding the retention period (default 7 days)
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
          // Date directory (YYYY-MM-DD format)
          const dirDate = new Date(entry.name);
          if (!isNaN(dirDate.getTime()) && dirDate < cutoff) {
            const stats = getDirStats(fullPath);
            fs.rmSync(fullPath, { recursive: true, force: true });
            deletedFiles += stats.fileCount;
            freedBytes += stats.bytes;
            logger.info(`[DataManager] Rotated and purged expired log directory: ${entry.name}`);
          }
        } else if (entry.isFile()) {
          // Check root files such as audit.ndjson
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
   * Clean up old sessions (SQLite + legacy files) exceeding the retention period (default 14 days)
   */
  cleanOldSessions(maxDays: number = 14): CleanupResult {
    if (!this._customDataDir) {
      return stateManager.cleanOldSessions(maxDays);
    }

    let deletedFiles = 0;
    let freedBytes = 0;

    if (!fs.existsSync(this.sessionsDir)) {
      return { deletedFiles: 0, freedBytes: 0, freedFormatted: '0 B' };
    }

    const cutoff = new Date(Date.now() - maxDays * 24 * 60 * 60 * 1000);
    const cutoffIso = cutoff.toISOString();

    // 1. Clean up SQLite sessions.db for custom test data dir
    const dbPath = path.join(this.sessionsDir, 'sessions.db');
    if (fs.existsSync(dbPath)) {
      let db: any = null;
      try {
        db = createSqliteDatabase(dbPath);
        const info = db.prepare('DELETE FROM sessions WHERE updated_at < ?').run(cutoffIso);
        if (info.changes > 0) {
          deletedFiles += info.changes;
          freedBytes += info.changes * 2048;
        }
      } catch (_) {
      } finally {
        safeCloseDatabase(db, 'DataManager');
      }
    }

    // 2. Clean up legacy JSON session files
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
   * Collect and search entries from the latest NDJSON log files
   */
  queryLogs(options: QueryLogOptions = {}): LogEntry[] {
    const { level = 'all', category, limit = 50, sinceMinutes } = options;
    if (!fs.existsSync(this.logsDir)) return [];

    const results: LogEntry[] = [];
    const sinceTime = sinceMinutes ? new Date(Date.now() - sinceMinutes * 60 * 1000).getTime() : 0;

    // Traverse date directories in reverse order (newest first)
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

          // Parse in reverse order starting from the newest log entries
          for (let i = lines.length - 1; i >= 0; i--) {
            const line = lines[i].trim();
            if (!line) continue;

            try {
              const entry = JSON.parse(line) as LogEntry;

              // Time filter
              if (sinceTime > 0) {
                const entryTime = new Date(entry.timestamp).getTime();
                if (entryTime < sinceTime) continue;
              }

              // Level filter
              if (level !== 'all' && entry.level.toLowerCase() !== level.toLowerCase()) {
                continue;
              }

              // Category filter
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
   * Query internal system error counts and key errors from the last N minutes (for proactive awareness sensors)
   * Filters out transient external LLM API quota (429) and transient server errors (500) to prevent alert spam
   */
  getRecentErrorRate(sinceMinutes: number = 15): { errorCount: number; errors: LogEntry[] } {
    const rawErrors = this.queryLogs({ level: 'error', limit: 50, sinceMinutes });
    const systemErrors = rawErrors.filter((e) => {
      const msg = String(e.message || '');
      const isExternalApiQuotaOrTemp =
        /\b(429|500|502|503|504)\b|RESOURCE_EXHAUSTED|UNAVAILABLE|rate-limits|Internal error encountered|quota|overloaded|high demand|timed out|timeout|AbortError|fetch failed|ECONNRESET|ETIMEDOUT|ENOTFOUND|socket hang up|Budget Guardrail Blocked/i.test(
          msg
        );
      return !isExternalApiQuotaOrTemp;
    });

    return {
      errorCount: systemErrors.length,
      errors: systemErrors.slice(0, 30),
    };
  }
}

const defaultDataManager = new DataManager();
(defaultDataManager as any).formatBytes = formatBytes;
export default defaultDataManager;
