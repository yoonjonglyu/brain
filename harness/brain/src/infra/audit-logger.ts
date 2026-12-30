// src/infra/audit-logger.ts
// SQLite WAL Immutable Audit Trail for Gateway, RBAC & HITL Decisions

import path from 'path';
import PATHS from './paths.js';
import logger from './log/index.js';
import { scrubSecretsFromText } from './secret-scrubber.js';
import { createSqliteDatabase, safeCloseDatabase, type SqliteDatabase } from './sqlite.js';

export interface AuditEventInput {
  platform: string;
  userId?: string;
  userName?: string;
  role?: string;
  sessionId?: string;
  actionType: 'message' | 'command' | 'hitl' | 'tool' | 'webhook' | 'kill_switch';
  actionName: string;
  decision: 'allow' | 'deny' | 'approved' | 'rejected' | 'error';
  detail?: string;
}

export interface AuditRecord extends AuditEventInput {
  id: number;
  timestamp: string;
}

export class AuditLogger {
  private static instance: AuditLogger | null = null;

  public static getInstance(): AuditLogger {
    if (!AuditLogger.instance) {
      AuditLogger.instance = new AuditLogger();
    }
    return AuditLogger.instance;
  }

  private db: SqliteDatabase | null = null;
  private dbPath: string;

  constructor(customDbPath?: string) {
    this.dbPath = customDbPath || path.join(PATHS.data, 'audit.db');
  }

  private ensureDb(): SqliteDatabase {
    if (!this.db || (this.db as any).open === false) {
      this.db = createSqliteDatabase(this.dbPath);
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS audit_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          timestamp TEXT NOT NULL,
          platform TEXT NOT NULL,
          user_id TEXT DEFAULT '',
          user_name TEXT DEFAULT '',
          role TEXT DEFAULT 'admin',
          session_id TEXT DEFAULT '',
          action_type TEXT NOT NULL,
          action_name TEXT NOT NULL,
          decision TEXT NOT NULL,
          detail TEXT DEFAULT ''
        );
        CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit_events(timestamp);
        CREATE INDEX IF NOT EXISTS idx_audit_session ON audit_events(session_id);
      `);
    }
    return this.db;
  }

  public log(event: AuditEventInput): void {
    try {
      const db = this.ensureDb();
      const traceId = logger.getContext?.()?.traceId;
      const scrubbedAction = scrubSecretsFromText(String(event.actionName || '')).slice(0, 200);
      const scrubbedDetail = scrubSecretsFromText(String(event.detail || '')).slice(0, 400);
      const detailWithTrace = traceId && traceId !== 'trace-default' && !scrubbedDetail.includes('traceId=')
        ? (scrubbedDetail ? `[traceId=${traceId}] ${scrubbedDetail}` : `[traceId=${traceId}]`).slice(0, 450)
        : scrubbedDetail;
      db.prepare(`
        INSERT INTO audit_events (
          timestamp, platform, user_id, user_name, role,
          session_id, action_type, action_name, decision, detail
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        new Date().toISOString(),
        String(event.platform || 'cli'),
        String(event.userId || ''),
        String(event.userName || ''),
        String(event.role || 'admin'),
        String(event.sessionId || ''),
        event.actionType,
        scrubbedAction,
        event.decision,
        detailWithTrace
      );
    } catch (err: any) {
      logger.debug(`[AuditLogger] Failed to write audit event: ${err.message}`);
    }
  }

  public queryRecent(limit: number = 30): AuditRecord[] {
    try {
      const db = this.ensureDb();
      const rows = db
        .prepare(`
          SELECT
            id, timestamp, platform,
            user_id AS userId,
            user_name AS userName,
            role,
            session_id AS sessionId,
            action_type AS actionType,
            action_name AS actionName,
            decision,
            detail
          FROM audit_events
          ORDER BY id DESC
          LIMIT ?
        `)
        .all(Math.max(1, Math.min(200, limit))) as AuditRecord[];
      return rows;
    } catch {
      return [];
    }
  }

  public close(): void {
    safeCloseDatabase(this.db, 'AuditLogger');
    this.db = null;
  }
}

export const auditLogger = AuditLogger.getInstance();
export default auditLogger;
