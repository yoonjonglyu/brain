// src/infra/tool-execution-journal.ts
// Layer-1 SQLite WAL Journal for unified Tool Execution Identity (tool_call_id, retries, HITL linkage).

import crypto from 'crypto';
import path from 'path';
import PATHS from './paths.js';
import logger from './log/index.js';
import { createSqliteDatabase, safeCloseDatabase, type SqliteDatabase } from './sqlite.js';
import { scrubSecretsFromText } from './secret-scrubber.js';

export type ToolExecutionStatus =
  | 'pending'
  | 'awaiting_approval'
  | 'approved'
  | 'rejected'
  | 'executing'
  | 'succeeded'
  | 'failed'
  | 'blocked'
  | 'skipped'
  | 'uncertain';

export interface ToolExecutionRecord {
  toolCallId: string;
  sessionId: string;
  iteration: number;
  skill: string;
  skillName: string;
  argsHash: string;
  argsPreview: string;
  riskTier: number;
  status: ToolExecutionStatus;
  attempt: number;
  parentCallId: string | null;
  interruptId: string | null;
  approvalScope: string | null;
  error: string | null;
  summary: string | null;
  executionMs: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface RecordToolAttemptInput {
  toolCallId: string;
  sessionId: string;
  iteration?: number;
  skill: string;
  skillName: string;
  args?: unknown;
  riskTier?: number;
  parentCallId?: string | null;
}

export interface ToolExecutionOutcomeInput {
  status: 'succeeded' | 'failed' | 'blocked' | 'skipped' | 'uncertain';
  summary?: string;
  error?: string;
  executionMs?: number;
}

const RETRY_LINK_WINDOW_MS = 10 * 60 * 1000;

function canonicalizeForHash(value: unknown, depth: number = 0): unknown {
  if (depth > 8 || value === null || value === undefined) return value;
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => canonicalizeForHash(v, depth + 1));
  const obj = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const k of Object.keys(obj).sort()) {
    sorted[k] = canonicalizeForHash(obj[k], depth + 1);
  }
  return sorted;
}

export function computeArgsHash(args: unknown): string {
  try {
    const serialized = JSON.stringify(canonicalizeForHash(args ?? {})) ?? '';
    return crypto.createHash('sha256').update(serialized).digest('hex').slice(0, 32);
  } catch {
    return crypto.createHash('sha256').update(String(args ?? '')).digest('hex').slice(0, 32);
  }
}

function buildArgsPreview(args: unknown): string {
  try {
    const raw = typeof args === 'string' ? args : JSON.stringify(args ?? {});
    return scrubSecretsFromText(String(raw || '')).slice(0, 400);
  } catch {
    return '';
  }
}

function mapRow(row: any): ToolExecutionRecord {
  return {
    toolCallId: row.tool_call_id,
    sessionId: row.session_id,
    iteration: Number(row.iteration || 0),
    skill: row.skill,
    skillName: row.skill_name,
    argsHash: row.args_hash,
    argsPreview: row.args_preview || '',
    riskTier: Number(row.risk_tier ?? 1),
    status: row.status as ToolExecutionStatus,
    attempt: Number(row.attempt || 1),
    parentCallId: row.parent_call_id ?? null,
    interruptId: row.interrupt_id ?? null,
    approvalScope: row.approval_scope ?? null,
    error: row.error ?? null,
    summary: row.summary ?? null,
    executionMs: row.execution_ms === null || row.execution_ms === undefined ? null : Number(row.execution_ms),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class ToolExecutionJournal {
  private static instance: ToolExecutionJournal | null = null;

  public static getInstance(): ToolExecutionJournal {
    if (!ToolExecutionJournal.instance) {
      ToolExecutionJournal.instance = new ToolExecutionJournal();
    }
    return ToolExecutionJournal.instance;
  }

  private db: SqliteDatabase | null = null;
  private customDbPath?: string;
  private openedPath?: string;

  constructor(customDbPath?: string) {
    this.customDbPath = customDbPath;
  }

  private resolveDbPath(): string {
    return this.customDbPath || path.join(PATHS.data, 'tool_executions.db');
  }

  private ensureDb(): SqliteDatabase {
    const targetPath = this.resolveDbPath();
    if (this.db && (this.db as any).open !== false && this.openedPath === targetPath) {
      return this.db;
    }
    if (this.db) {
      safeCloseDatabase(this.db, 'ToolExecutionJournal');
      this.db = null;
    }
    this.db = createSqliteDatabase(targetPath);
    this.openedPath = targetPath;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS tool_executions (
        tool_call_id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        iteration INTEGER NOT NULL DEFAULT 0,
        skill TEXT NOT NULL,
        skill_name TEXT NOT NULL,
        args_hash TEXT NOT NULL,
        args_preview TEXT DEFAULT '',
        risk_tier INTEGER DEFAULT 1,
        status TEXT NOT NULL,
        attempt INTEGER NOT NULL DEFAULT 1,
        parent_call_id TEXT,
        interrupt_id TEXT,
        approval_scope TEXT,
        error TEXT,
        summary TEXT,
        execution_ms INTEGER,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_tool_exec_session ON tool_executions(session_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_tool_exec_interrupt ON tool_executions(interrupt_id);
      CREATE INDEX IF NOT EXISTS idx_tool_exec_parent ON tool_executions(parent_call_id);
      CREATE INDEX IF NOT EXISTS idx_tool_exec_retry ON tool_executions(session_id, skill, skill_name, args_hash, created_at DESC);
    `);
    return this.db;
  }

  public recordAttempt(input: RecordToolAttemptInput): ToolExecutionRecord | null {
    try {
      const db = this.ensureDb();
      const existing = db
        .prepare('SELECT * FROM tool_executions WHERE tool_call_id = ?')
        .get(input.toolCallId) as any;
      if (existing) {
        return mapRow(existing);
      }

      const argsHash = computeArgsHash(input.args);
      const argsPreview = buildArgsPreview(input.args);
      const now = new Date().toISOString();
      const sessionId = String(input.sessionId || 'direct');
      const skill = String(input.skill || '');
      const skillName = String(input.skillName || '');

      let parentCallId: string | null = input.parentCallId ?? null;
      let attempt = 1;

      if (parentCallId) {
        const parentRow = db
          .prepare('SELECT attempt FROM tool_executions WHERE tool_call_id = ?')
          .get(parentCallId) as { attempt: number } | undefined;
        if (parentRow) attempt = Number(parentRow.attempt || 1) + 1;
      } else {
        const cutoff = new Date(Date.now() - RETRY_LINK_WINDOW_MS).toISOString();
        const prevRow = db
          .prepare(`
            SELECT tool_call_id, attempt FROM tool_executions
            WHERE session_id = ? AND skill = ? AND skill_name = ? AND args_hash = ?
              AND status IN ('failed', 'rejected', 'uncertain')
              AND created_at >= ?
            ORDER BY created_at DESC, rowid DESC
            LIMIT 1
          `)
          .get(sessionId, skill, skillName, argsHash, cutoff) as { tool_call_id: string; attempt: number } | undefined;
        if (prevRow && prevRow.tool_call_id !== input.toolCallId) {
          parentCallId = prevRow.tool_call_id;
          attempt = Number(prevRow.attempt || 1) + 1;
        }
      }

      db.prepare(`
        INSERT OR IGNORE INTO tool_executions (
          tool_call_id, session_id, iteration, skill, skill_name,
          args_hash, args_preview, risk_tier, status, attempt,
          parent_call_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)
      `).run(
        input.toolCallId,
        sessionId,
        Number(input.iteration || 0),
        skill,
        skillName,
        argsHash,
        argsPreview,
        Number(input.riskTier ?? 1),
        attempt,
        parentCallId,
        now,
        now
      );

      return this.getByCallId(input.toolCallId);
    } catch (err: any) {
      logger.debug(`[ToolExecutionJournal] recordAttempt failed: ${err?.message || err}`);
      return null;
    }
  }

  public markAwaitingApproval(toolCallId: string, interruptId: string): void {
    try {
      const db = this.ensureDb();
      db.prepare(`
        UPDATE tool_executions
        SET status = 'awaiting_approval', interrupt_id = ?, updated_at = ?
        WHERE tool_call_id = ?
      `).run(interruptId, new Date().toISOString(), toolCallId);
    } catch (err: any) {
      logger.debug(`[ToolExecutionJournal] markAwaitingApproval failed: ${err?.message || err}`);
    }
  }

  public markApprovalDecision(
    idOrInterruptId: string,
    approved: boolean,
    scope?: string,
    detail?: string
  ): void {
    try {
      const db = this.ensureDb();
      const status: ToolExecutionStatus = approved ? 'approved' : 'rejected';
      const safeDetail = detail ? scrubSecretsFromText(String(detail)).slice(0, 600) : null;
      db.prepare(`
        UPDATE tool_executions
        SET status = ?,
            approval_scope = COALESCE(?, approval_scope),
            summary = COALESCE(?, summary),
            error = CASE WHEN ? = 'rejected' THEN COALESCE(?, error) ELSE error END,
            updated_at = ?
        WHERE tool_call_id = ? OR interrupt_id = ?
      `).run(
        status,
        scope || null,
        safeDetail,
        status,
        safeDetail,
        new Date().toISOString(),
        idOrInterruptId,
        idOrInterruptId
      );
    } catch (err: any) {
      logger.debug(`[ToolExecutionJournal] markApprovalDecision failed: ${err?.message || err}`);
    }
  }

  public markExecuting(toolCallId: string): void {
    try {
      const db = this.ensureDb();
      db.prepare(`
        UPDATE tool_executions
        SET status = 'executing', updated_at = ?
        WHERE tool_call_id = ?
      `).run(new Date().toISOString(), toolCallId);
    } catch (err: any) {
      logger.debug(`[ToolExecutionJournal] markExecuting failed: ${err?.message || err}`);
    }
  }

  public markOutcome(toolCallId: string, outcome: ToolExecutionOutcomeInput): void {
    try {
      const db = this.ensureDb();
      const safeSummary = outcome.summary ? scrubSecretsFromText(String(outcome.summary)).slice(0, 1000) : null;
      const safeError = outcome.error ? scrubSecretsFromText(String(outcome.error)).slice(0, 1000) : null;
      db.prepare(`
        UPDATE tool_executions
        SET status = ?,
            summary = COALESCE(?, summary),
            error = COALESCE(?, error),
            execution_ms = COALESCE(?, execution_ms),
            updated_at = ?
        WHERE tool_call_id = ?
      `).run(
        outcome.status,
        safeSummary,
        safeError,
        outcome.executionMs === undefined ? null : Number(outcome.executionMs),
        new Date().toISOString(),
        toolCallId
      );
    } catch (err: any) {
      logger.debug(`[ToolExecutionJournal] markOutcome failed: ${err?.message || err}`);
    }
  }

  public getByCallId(toolCallId: string): ToolExecutionRecord | null {
    if (!toolCallId) return null;
    try {
      const db = this.ensureDb();
      const row = db
        .prepare('SELECT * FROM tool_executions WHERE tool_call_id = ?')
        .get(toolCallId) as any;
      return row ? mapRow(row) : null;
    } catch {
      return null;
    }
  }

  public getByInterruptId(interruptId: string): ToolExecutionRecord | null {
    if (!interruptId) return null;
    try {
      const db = this.ensureDb();
      const row = db
        .prepare('SELECT * FROM tool_executions WHERE interrupt_id = ? ORDER BY updated_at DESC LIMIT 1')
        .get(interruptId) as any;
      return row ? mapRow(row) : null;
    } catch {
      return null;
    }
  }

  public listBySession(sessionId: string, limit: number = 50): ToolExecutionRecord[] {
    try {
      const db = this.ensureDb();
      const rows = db
        .prepare('SELECT * FROM tool_executions WHERE session_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?')
        .all(sessionId, Math.max(1, Math.min(200, limit))) as any[];
      return rows.map(mapRow);
    } catch {
      return [];
    }
  }

  public listRetryChain(toolCallId: string): ToolExecutionRecord[] {
    const start = this.getByCallId(toolCallId);
    if (!start) return [];
    const chain: ToolExecutionRecord[] = [start];
    const visited = new Set<string>([start.toolCallId]);
    let curr: ToolExecutionRecord | null = start;
    while (curr?.parentCallId && !visited.has(curr.parentCallId)) {
      visited.add(curr.parentCallId);
      const parent = this.getByCallId(curr.parentCallId);
      if (!parent) break;
      chain.unshift(parent);
      curr = parent;
    }
    return chain;
  }

  public close(): void {
    safeCloseDatabase(this.db, 'ToolExecutionJournal');
    this.db = null;
    this.openedPath = undefined;
  }
}

export const toolExecutionJournal = ToolExecutionJournal.getInstance();
export default toolExecutionJournal;
