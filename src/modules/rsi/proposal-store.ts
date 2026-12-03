// src/modules/rsi/proposal-store.ts
// SQLite WAL Persistence Store for RSI-2 Isolated Patch Proposals & Gate Reports

import path from 'path';
import Database from 'better-sqlite3';
import { createSqliteDatabase, safeCloseDatabase } from '../../infra/sqlite.js';
import PATHS from '../../infra/paths.js';

export type RsiProposalStatus =
  | 'pending_review'
  | 'rejected'
  | 'failed_gate'
  | 'promoted'
  | 'rolled_back'
  | 'superseded'
  | 'needs_readapt';

export interface RsiGateCheckResult {
  name: string;
  command: string;
  passed: boolean;
  exitCode: number | null;
  durationMs: number;
  summary: string;
  outputTail?: string;
}

export interface RsiGateReport {
  gateMode: string;
  antiGamingSafe: boolean;
  allPassed: boolean;
  checks: RsiGateCheckResult[];
  evaluatedAt: string;
}

export interface RsiProposalRecord {
  id: string;
  title: string;
  diagnosisRef: string;
  status: RsiProposalStatus;
  effectiveTier: 0 | 1 | 2 | 3;
  repoRoot: string;
  worktreePath: string | null;
  branchName: string | null;
  baseCommit: string | null;
  changedFiles: string[];
  estimatedLoc: number;
  diffStat: string;
  diffPreview: string;
  gateReport: RsiGateReport | null;
  reviewCard: string;
  rejectReason: string | null;
  promotedCommit?: string | null;
  patchFile?: string | null;
  regressionTests?: string[];
  createdAt: string;
  updatedAt: string;
}

export class RsiProposalStore {
  private db: Database.Database | null = null;
  private customDbPath?: string;
  private activeDbPath: string = '';

  constructor(customDbPath?: string) {
    this.customDbPath = customDbPath;
    this._ensureOpen();
  }

  private _resolveDbPath(): string {
    return this.customDbPath
      ? path.resolve(this.customDbPath)
      : path.join(PATHS.data, 'rsi', 'proposals.db');
  }

  private _ensureOpen(): void {
    const targetPath = this._resolveDbPath();
    if (this.db && this.activeDbPath === targetPath) {
      return;
    }
    this.close();
    this.activeDbPath = targetPath;
    this.db = createSqliteDatabase(targetPath);
    this._createTables();
  }

  private _createTables(): void {
    if (!this.db) return;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS rsi_proposals (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        diagnosis_ref TEXT NOT NULL,
        status TEXT NOT NULL,
        effective_tier INTEGER NOT NULL,
        repo_root TEXT NOT NULL,
        worktree_path TEXT,
        branch_name TEXT,
        base_commit TEXT,
        changed_files TEXT NOT NULL,
        estimated_loc INTEGER DEFAULT 0,
        diff_stat TEXT DEFAULT '',
        diff_preview TEXT DEFAULT '',
        gate_report TEXT,
        review_card TEXT DEFAULT '',
        reject_reason TEXT,
        promoted_commit TEXT,
        patch_file TEXT,
        regression_tests TEXT DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_rsi_proposals_status_updated
        ON rsi_proposals (status, updated_at DESC);

      CREATE INDEX IF NOT EXISTS idx_rsi_proposals_diag_created
        ON rsi_proposals (diagnosis_ref, created_at DESC);
    `);

    // Non-destructive column migration for existing proposals.db files
    const existingCols = new Set(
      (this.db.prepare('PRAGMA table_info(rsi_proposals)').all() as Array<{ name: string }>).map((c) => c.name)
    );
    if (!existingCols.has('promoted_commit')) {
      this.db.exec('ALTER TABLE rsi_proposals ADD COLUMN promoted_commit TEXT');
    }
    if (!existingCols.has('patch_file')) {
      this.db.exec('ALTER TABLE rsi_proposals ADD COLUMN patch_file TEXT');
    }
    if (!existingCols.has('regression_tests')) {
      this.db.exec("ALTER TABLE rsi_proposals ADD COLUMN regression_tests TEXT DEFAULT '[]'");
    }
  }

  private _safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
    if (!raw) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }

  private _rowToRecord(row: any): RsiProposalRecord {
    return {
      id: row.id,
      title: row.title,
      diagnosisRef: row.diagnosis_ref,
      status: row.status as RsiProposalStatus,
      effectiveTier: row.effective_tier as 0 | 1 | 2 | 3,
      repoRoot: row.repo_root,
      worktreePath: row.worktree_path || null,
      branchName: row.branch_name || null,
      baseCommit: row.base_commit || null,
      changedFiles: this._safeJsonParse<string[]>(row.changed_files, []),
      estimatedLoc: Number(row.estimated_loc || 0),
      diffStat: row.diff_stat || '',
      diffPreview: row.diff_preview || '',
      gateReport: this._safeJsonParse<RsiGateReport | null>(row.gate_report, null),
      reviewCard: row.review_card || '',
      rejectReason: row.reject_reason || null,
      promotedCommit: row.promoted_commit || null,
      patchFile: row.patch_file || null,
      regressionTests: this._safeJsonParse<string[]>(row.regression_tests, []),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  public saveProposal(record: RsiProposalRecord): void {
    this._ensureOpen();
    if (!this.db) return;

    this.db
      .prepare(`
        INSERT INTO rsi_proposals (
          id, title, diagnosis_ref, status, effective_tier, repo_root,
          worktree_path, branch_name, base_commit, changed_files,
          estimated_loc, diff_stat, diff_preview, gate_report,
          review_card, reject_reason, promoted_commit, patch_file, regression_tests,
          created_at, updated_at
        ) VALUES (
          @id, @title, @diagnosis_ref, @status, @effective_tier, @repo_root,
          @worktree_path, @branch_name, @base_commit, @changed_files,
          @estimated_loc, @diff_stat, @diff_preview, @gate_report,
          @review_card, @reject_reason, @promoted_commit, @patch_file, @regression_tests,
          @created_at, @updated_at
        )
        ON CONFLICT(id) DO UPDATE SET
          title = excluded.title,
          diagnosis_ref = excluded.diagnosis_ref,
          status = excluded.status,
          effective_tier = excluded.effective_tier,
          repo_root = excluded.repo_root,
          worktree_path = excluded.worktree_path,
          branch_name = excluded.branch_name,
          base_commit = excluded.base_commit,
          changed_files = excluded.changed_files,
          estimated_loc = excluded.estimated_loc,
          diff_stat = excluded.diff_stat,
          diff_preview = excluded.diff_preview,
          gate_report = excluded.gate_report,
          review_card = excluded.review_card,
          reject_reason = excluded.reject_reason,
          promoted_commit = excluded.promoted_commit,
          patch_file = excluded.patch_file,
          regression_tests = excluded.regression_tests,
          updated_at = excluded.updated_at
      `)
      .run({
        id: record.id,
        title: record.title,
        diagnosis_ref: record.diagnosisRef,
        status: record.status,
        effective_tier: record.effectiveTier,
        repo_root: record.repoRoot,
        worktree_path: record.worktreePath,
        branch_name: record.branchName,
        base_commit: record.baseCommit,
        changed_files: JSON.stringify(record.changedFiles || []),
        estimated_loc: record.estimatedLoc || 0,
        diff_stat: record.diffStat || '',
        diff_preview: record.diffPreview || '',
        gate_report: record.gateReport ? JSON.stringify(record.gateReport) : null,
        review_card: record.reviewCard || '',
        reject_reason: record.rejectReason || null,
        promoted_commit: record.promotedCommit || null,
        patch_file: record.patchFile || null,
        regression_tests: JSON.stringify(record.regressionTests || []),
        created_at: record.createdAt,
        updated_at: record.updatedAt,
      });
  }

  public getProposal(id: string): RsiProposalRecord | null {
    this._ensureOpen();
    if (!this.db) return null;
    const row = this.db.prepare('SELECT * FROM rsi_proposals WHERE id = ?').get(id);
    return row ? this._rowToRecord(row) : null;
  }

  public listProposals(options: { status?: RsiProposalStatus; limit?: number } = {}): RsiProposalRecord[] {
    this._ensureOpen();
    if (!this.db) return [];
    const limit = Math.max(1, Math.min(100, Number(options.limit || 20)));
    const rows = options.status
      ? (this.db
          .prepare('SELECT * FROM rsi_proposals WHERE status = ? ORDER BY updated_at DESC LIMIT ?')
          .all(options.status, limit) as any[])
      : (this.db
          .prepare('SELECT * FROM rsi_proposals ORDER BY updated_at DESC LIMIT ?')
          .all(limit) as any[]);
    return rows.map((r) => this._rowToRecord(r));
  }

  public updateStatus(
    id: string,
    status: RsiProposalStatus,
    patch: {
      rejectReason?: string | null;
      worktreePath?: string | null;
      branchName?: string | null;
      promotedCommit?: string | null;
      patchFile?: string | null;
      regressionTests?: string[];
    } = {}
  ): RsiProposalRecord | null {
    const existing = this.getProposal(id);
    if (!existing) return null;
    const updated: RsiProposalRecord = {
      ...existing,
      status,
      rejectReason: patch.rejectReason !== undefined ? patch.rejectReason : existing.rejectReason,
      worktreePath: patch.worktreePath !== undefined ? patch.worktreePath : existing.worktreePath,
      branchName: patch.branchName !== undefined ? patch.branchName : existing.branchName,
      promotedCommit: patch.promotedCommit !== undefined ? patch.promotedCommit : existing.promotedCommit,
      patchFile: patch.patchFile !== undefined ? patch.patchFile : existing.patchFile,
      regressionTests: patch.regressionTests !== undefined ? patch.regressionTests : existing.regressionTests,
      updatedAt: new Date().toISOString(),
    };
    this.saveProposal(updated);
    return updated;
  }

  public listPromotedForRepo(repoRoot: string): RsiProposalRecord[] {
    this._ensureOpen();
    if (!this.db) return [];
    const targetNorm = path.resolve(repoRoot).toLowerCase();
    const rows = this.db
      .prepare(
        `SELECT *
         FROM rsi_proposals
         WHERE status = 'promoted' AND effective_tier = 1
         ORDER BY created_at ASC`
      )
      .all() as any[];
    return rows
      .map((r) => this._rowToRecord(r))
      .filter((r) => path.resolve(r.repoRoot).toLowerCase() === targetNorm);
  }

  public countProposalsSince(sinceIso: string): number {
    this._ensureOpen();
    if (!this.db) return 0;
    const row = this.db
      .prepare(
        `SELECT COUNT(*) as cnt
         FROM rsi_proposals
         WHERE created_at >= ? AND status != 'failed_gate'`
      )
      .get(sinceIso) as { cnt: number };
    return Number(row?.cnt || 0);
  }

  public findRecentByDiagnosisRef(diagnosisRef: string, sinceIso: string): RsiProposalRecord | null {
    this._ensureOpen();
    if (!this.db || !diagnosisRef) return null;
    const row = this.db
      .prepare(
        `SELECT *
         FROM rsi_proposals
         WHERE diagnosis_ref = ?
           AND created_at >= ?
           AND status IN ('pending_review', 'promoted', 'rolled_back')
         ORDER BY created_at DESC
         LIMIT 1`
      )
      .get(diagnosisRef, sinceIso);
    return row ? this._rowToRecord(row) : null;
  }

  public close(): void {
    if (this.db) {
      safeCloseDatabase(this.db);
      this.db = null;
      this.activeDbPath = '';
    }
  }
}

export default RsiProposalStore;
