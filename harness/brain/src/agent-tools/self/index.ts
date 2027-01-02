// src/agent-tools/self/index.ts
// RSI-1 Read-Only Self-Diagnostics & Boundary Classification Tool
// Strictly non-mutating: opens SQLite databases in readonly mode and never modifies runtime state.

import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import PATHS from '../../infra/paths.js';
import { PACKAGE_VERSION } from '../../infra/version.js';
import pathGuard from '../../guards/path-guard.js';
import selfBoundaryGuard, { type RsiPatchEdit, type RsiTier } from '../../guards/rsi-boundary.js';
import incidentManager from '../../modules/tasks/incident-manager.js';
import rsiProposalEngine, { type RsiGateMode } from '../../modules/rsi/propose-engine.js';
import type { RsiDiagnosisStatus, RsiProposalStatus } from '../../modules/rsi/proposal-store.js';
import rsiPromotionEngine from '../../modules/rsi/promoter.js';
import rsiStateMigrator from '../../modules/rsi/state-migrator.js';
import {
  applySelfSetting,
  getSelfConfigHistory,
  getSelfSetting,
  listSettingSchemas,
  revertSelfSetting,
} from '../../infra/config/self-registry.js';
import {
  collectCapabilitiesDiagnostics,
  collectConfigDiagnostics,
  collectDeckDiagnostics,
  collectDollDiagnostics,
  collectMethodologyDiagnostics,
  collectModelsDiagnostics,
  collectSecurityDiagnostics,
  collectStorageDiagnostics,
  collectVoiceDiagnostics,
  getSelfCapabilitiesSnapshot,
  readHarnessDoc,
  type CapabilityCategory,
} from './inspect-scopes.js';

export type InspectScope =
  | 'all'
  | 'cron'
  | 'gateway'
  | 'eval'
  | 'incidents'
  | 'boundary'
  | 'architecture'
  | 'models'
  | 'config'
  | 'security'
  | 'capabilities'
  | 'doll'
  | 'storage'
  | 'methodology'
  | 'voice'
  | 'deck';

export interface SelfFinding {
  code: string;
  severity: 'info' | 'warn' | 'critical';
  component: 'cron' | 'gateway' | 'eval' | 'incidents' | 'boundary' | 'architecture' | 'models' | 'config' | 'security' | 'capabilities' | 'doll' | 'storage' | 'methodology' | 'voice' | 'deck';
  suggestedTier: RsiTier;
  summary: string;
  details?: Record<string, any>;
}

export const VALID_INSPECT_SCOPES: ReadonlyArray<InspectScope> = [
  'all',
  'cron',
  'gateway',
  'eval',
  'incidents',
  'boundary',
  'architecture',
  'models',
  'config',
  'security',
  'capabilities',
  'doll',
  'storage',
  'methodology',
  'voice',
  'deck',
];

const VALID_SCOPES = new Set<InspectScope>(VALID_INSPECT_SCOPES);

function readTailLines(filePath: string, maxLines: number = 200): string[] {
  if (!fs.existsSync(filePath)) return [];
  const raw = fs.readFileSync(filePath, 'utf8');
  if (!raw) return [];
  const lines = raw.split(/\r?\n/);
  return lines.slice(-maxLines).filter((l) => l.length > 0);
}

function collectCronDiagnostics(lookbackHours: number, findings: SelfFinding[]) {
  const dbPath = path.join(PATHS.tasks, 'tasks.db');
  if (!fs.existsSync(dbPath)) {
    return { present: false, dbPath, totalCrons: 0, jobs: [], recentBriefings: [] };
  }

  let db: Database.Database | null = null;
  try {
    db = new Database(dbPath, { readonly: true, fileMustExist: true });
    const nowMs = Date.now();
    const graceCutoffMs = nowMs - 10 * 60 * 1000;
    const lookbackIso = new Date(nowMs - lookbackHours * 3600 * 1000).toISOString();

    const rows = db
      .prepare(
        `SELECT id, title, status, cron, scheduled_at, catch_up_policy, failure_streak, paused_reason, error, started_at, finished_at, metadata
         FROM tasks
         WHERE cron IS NOT NULL AND status != 'cancelled'
         ORDER BY updated_at DESC`
      )
      .all() as any[];

    const jobs = rows.map((row) => {
      let meta: any = {};
      try {
        meta = JSON.parse(row.metadata || '{}');
      } catch {}

      const policy = row.catch_up_policy || meta.catchUpPolicy || 'run_once';
      const scheduledMs = row.scheduled_at ? new Date(row.scheduled_at).getTime() : NaN;
      const isMissed = row.status === 'pending' && Number.isFinite(scheduledMs) && scheduledMs < graceCutoffMs;

      if (isMissed) {
        findings.push({
          code: 'CRON_MISSED',
          severity: 'warn',
          component: 'cron',
          suggestedTier: 1,
          summary: `Cron '${row.title}' (${row.id}) missed scheduledAt=${row.scheduled_at} while status=pending.`,
          details: { taskId: row.id, policy, scheduledAt: row.scheduled_at },
        });
      }

      if (policy === 'skip') {
        findings.push({
          code: 'CRON_SKIP_POLICY',
          severity: 'info',
          component: 'cron',
          suggestedTier: 2,
          summary: `Cron '${row.title}' (${row.id}) uses catchUpPolicy='skip' (missed runs during sleep/power-off will be skipped).`,
          details: { taskId: row.id, policy },
        });
      }

      if (row.status === 'paused' || Number(row.failure_streak || 0) > 0) {
        findings.push({
          code: 'CRON_FAILING_OR_PAUSED',
          severity: row.status === 'paused' ? 'critical' : 'warn',
          component: 'cron',
          suggestedTier: 1,
          summary: `Cron '${row.title}' (${row.id}) status=${row.status}, failureStreak=${row.failure_streak || 0}.`,
          details: { taskId: row.id, status: row.status, failureStreak: row.failure_streak || 0, pausedReason: row.paused_reason || null },
        });
      }

      if (row.status === 'pending' && row.error && Number(row.failure_streak || 0) === 0) {
        findings.push({
          code: 'CRON_STALE_ERROR',
          severity: 'warn',
          component: 'cron',
          suggestedTier: 1,
          summary: `Cron '${row.title}' (${row.id}) retains non-null stale error text despite failureStreak=0.`,
          details: { taskId: row.id, error: row.error },
        });
      }

      return {
        id: row.id,
        title: row.title,
        status: row.status,
        cron: row.cron,
        timezone: meta.timezone || null,
        catchUpPolicy: policy,
        scheduledAt: row.scheduled_at,
        lastRunAt: row.finished_at || null,
        failureStreak: Number(row.failure_streak || 0),
        error: row.error || null,
        isMissed,
      };
    });

    const recentBriefings = db
      .prepare(
        `SELECT id, task_id, title, status, tokens, timestamp
         FROM briefings
         WHERE timestamp >= ?
         ORDER BY timestamp DESC
         LIMIT 25`
      )
      .all(lookbackIso) as any[];

    const recurringTaskIds = new Set(jobs.map((j) => j.id));
    const pendingRecurringBriefings = recentBriefings.filter(
      (b) => recurringTaskIds.has(b.task_id) && b.status === 'pending'
    );
    const failedBriefings = recentBriefings.filter((b) => b.status === 'failed' || b.status === 'paused');

    if (pendingRecurringBriefings.length > 0 || failedBriefings.length > 0) {
      findings.push({
        code: 'BRIEFING_STATUS_ANOMALY',
        severity: 'warn',
        component: 'cron',
        suggestedTier: 1,
        summary: `Detected ${pendingRecurringBriefings.length} recurring briefing(s) recorded as 'pending' and ${failedBriefings.length} failed/paused briefing(s).`,
        details: {
          pendingRecurringCount: pendingRecurringBriefings.length,
          failedOrPausedCount: failedBriefings.length,
        },
      });
    }

    return {
      present: true,
      dbPath,
      totalCrons: jobs.length,
      jobs,
      recentBriefingsCount: recentBriefings.length,
    };
  } catch (err: any) {
    return {
      present: true,
      dbPath,
      error: err?.message || String(err),
      totalCrons: 0,
      jobs: [],
    };
  } finally {
    if (db) {
      try {
        db.close();
      } catch {}
    }
  }
}

function collectRecentAppLogs(lookbackHours: number) {
  const logsRoot = PATHS.logs;
  const result = {
    present: false,
    filesScanned: 0,
    warnCount: 0,
    errorCount: 0,
    overload503Count: 0,
    overloadedModels: [] as string[],
    toolFailureCount: 0,
    budgetWarningCount: 0,
    recentSamples: [] as string[],
  };
  if (!fs.existsSync(logsRoot)) return result;

  const cutoffMs = Date.now() - lookbackHours * 3600 * 1000;
  try {
    const dateDirs = fs
      .readdirSync(logsRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(d.name))
      .map((d) => d.name)
      .sort()
      .slice(-3);

    const modelSet = new Set<string>();
    const ndjsonFiles: Array<{ full: string; mtimeMs: number }> = [];
    for (const dir of dateDirs) {
      const fullDir = path.join(logsRoot, dir);
      for (const entry of fs.readdirSync(fullDir, { withFileTypes: true })) {
        if (!entry.isFile() || !/^app_.*\.ndjson$/i.test(entry.name)) continue;
        const full = path.join(fullDir, entry.name);
        const stat = fs.statSync(full);
        if (stat.mtimeMs >= cutoffMs) {
          ndjsonFiles.push({ full, mtimeMs: stat.mtimeMs });
        }
      }
    }

    ndjsonFiles.sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const fileInfo of ndjsonFiles.slice(0, 6)) {
      result.present = true;
      result.filesScanned += 1;
      const lines = readTailLines(fileInfo.full, 250);
      for (const line of lines) {
        try {
          const parsed = JSON.parse(line);
          const lvl = String(parsed.level || '').toLowerCase();
          const msg = String(parsed.message || '');
          const tsMs = parsed.timestamp ? Date.parse(parsed.timestamp) : NaN;
          if (Number.isFinite(tsMs) && tsMs < cutoffMs) continue;

          if (lvl === 'warn') result.warnCount += 1;
          if (lvl === 'error') result.errorCount += 1;

          if (/\[CircuitBreaker\]\s+OVERLOADED|503\b|UNAVAILABLE/i.test(msg)) {
            result.overload503Count += 1;
            const m = msg.match(/Model \[([^\]]+)\]/);
            if (m?.[1]) modelSet.add(m[1]);
          }
          if (/Tool execution failed:/i.test(msg)) {
            result.toolFailureCount += 1;
            if (result.recentSamples.length < 5) result.recentSamples.push(msg.slice(0, 180));
          } else if (/\[ContextBudget\]\s+Budget exceeded/i.test(msg)) {
            result.budgetWarningCount += 1;
          }
        } catch {}
      }
    }
    result.overloadedModels = Array.from(modelSet);
  } catch {}
  return result;
}

function collectArchitectureDiagnostics() {
  const pkgRoot = PATHS.packageRoot;
  const srcRoot = path.join(pkgRoot, 'src');
  const readSubdirs = (dirPath: string) => {
    try {
      if (!fs.existsSync(dirPath)) return [];
      return fs
        .readdirSync(dirPath, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .sort();
    } catch {
      return [];
    }
  };

  let updateStatus: Record<string, any> | null = null;
  try {
    const cacheFile = path.join(PATHS.data, 'update-check.json');
    if (fs.existsSync(cacheFile)) {
      updateStatus = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
    }
  } catch {}

  return {
    version: PACKAGE_VERSION,
    packageRoot: pkgRoot,
    workspaceRoot: pathGuard.getWorkspaceRoot(),
    brainHome: PATHS.brain,
    srcModules: readSubdirs(srcRoot),
    coreSubmodules: readSubdirs(path.join(srcRoot, 'core')),
    dollsModules: readSubdirs(path.join(srcRoot, 'modules')),
    agentTools: readSubdirs(path.join(srcRoot, 'agent-tools')),
    workspaceApps: readSubdirs(path.join(PATHS.repoRoot, 'apps')),
    updateStatus: updateStatus
      ? {
          installMode: updateStatus.installMode,
          currentVersion: updateStatus.currentVersion,
          latestVersion: updateStatus.latestVersion,
          updateAvailable: Boolean(updateStatus.updateAvailable),
          aheadCount: updateStatus.aheadCount ?? 0,
          behindCount: updateStatus.behindCount ?? 0,
          checkedAt: updateStatus.checkedAt,
        }
      : null,
  };
}

function isGatewayLineWithinLookback(line: string, cutoffMs: number): boolean {
  const m = line.match(/^\s*\[?(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)\]?/);
  if (!m) return true;
  const tsMs = Date.parse(m[1]);
  if (!Number.isFinite(tsMs)) return true;
  return tsMs >= cutoffMs;
}

function collectGatewayDiagnostics(findings: SelfFinding[], lookbackHours: number = 72) {
  const logPath = path.join(PATHS.gateway, 'gateway.log');
  const errLogPath = path.join(PATHS.gateway, 'gateway-error.log');
  const appLogs = collectRecentAppLogs(lookbackHours);
  const cutoffMs = Date.now() - Math.max(1, lookbackHours) * 60 * 60 * 1000;

  const gwTail = fs.existsSync(logPath)
    ? readTailLines(logPath, 200).filter((l) => isGatewayLineWithinLookback(l, cutoffMs))
    : [];
  const errTail = fs.existsSync(errLogPath)
    ? readTailLines(errLogPath, 200).filter((l) => isGatewayLineWithinLookback(l, cutoffMs))
    : [];
  const skippedLines = gwTail.filter((l) => /catchUpPolicy=skip|advanced to next cycle/i.test(l));
  const errorLines = [
    ...gwTail.filter((l) => /\b(ERROR|FATAL)\b|⚠️|❌/i.test(l)),
    ...errTail.filter((l) => /\b(ERROR|FATAL|Bad Request|Unhandled Rejection|warning)\b/i.test(l)),
  ];
  const networkErrors = [...gwTail, ...errTail].filter((l) =>
    /fetch failed|ETIMEDOUT|ECONNRESET|ENOTFOUND|ECONNREFUSED|502 Bad Gateway/i.test(l)
  );

  if (skippedLines.length > 0) {
    findings.push({
      code: 'GATEWAY_CRON_SKIPPED',
      severity: 'warn',
      component: 'gateway',
      suggestedTier: 1,
      summary: `Gateway log records ${skippedLines.length} skipped missed cron event(s) per catchUpPolicy=skip.`,
      details: { sample: skippedLines.slice(-3) },
    });
  }

  if (errorLines.length > 0 || networkErrors.length > 0) {
    findings.push({
      code: 'GATEWAY_ERRORS_DETECTED',
      severity: errorLines.length >= 5 ? 'warn' : 'info',
      component: 'gateway',
      suggestedTier: 1,
      summary: `Gateway logs contain ${errorLines.length} error/warning line(s) and ${networkErrors.length} network error line(s).`,
      details: { recentErrors: errorLines.slice(-4) },
    });
  }

  if (appLogs.overload503Count >= 3) {
    findings.push({
      code: 'MODEL_503_STORM',
      severity: 'warn',
      component: 'gateway',
      suggestedTier: 2,
      summary: `Detected ${appLogs.overload503Count} model overload/503 events in runtime logs (${appLogs.overloadedModels.join(', ') || 'unknown'}).`,
      details: { models: appLogs.overloadedModels, count: appLogs.overload503Count },
    });
  }

  if (appLogs.toolFailureCount >= 3) {
    findings.push({
      code: 'RUNTIME_TOOL_ERRORS',
      severity: 'warn',
      component: 'gateway',
      suggestedTier: 1,
      summary: `Detected ${appLogs.toolFailureCount} runtime tool failure(s) in recent app logs.`,
      details: { samples: appLogs.recentSamples },
    });
  }

  return {
    present: fs.existsSync(logPath) || fs.existsSync(errLogPath) || appLogs.present,
    logPath,
    errLogPath,
    lineCount: gwTail.length,
    errLineCount: errTail.length,
    skippedCronCount: skippedLines.length,
    errorLineCount: errorLines.length,
    networkErrorCount: networkErrors.length,
    appLogs,
  };
}

function collectEvalDiagnostics(findings: SelfFinding[]) {
  const evalsDir = path.join(PATHS.data, 'evals');
  if (!fs.existsSync(evalsDir)) {
    return { present: false, evalsDir, latest: null };
  }

  const files = fs
    .readdirSync(evalsDir)
    .filter((f) => /^eval_.*\.json$/i.test(f))
    .map((f) => {
      const full = path.join(evalsDir, f);
      const stat = fs.statSync(full);
      return { name: f, full, mtimeMs: stat.mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);

  if (files.length === 0) {
    return { present: true, evalsDir, totalFiles: 0, latest: null };
  }

  try {
    const raw = JSON.parse(fs.readFileSync(files[0].full, 'utf8'));
    const summary = raw.summary || raw;
    const rawPassRate =
      typeof summary.passRate === 'number'
        ? summary.passRate
        : typeof summary.passed === 'number' && typeof summary.total === 'number' && summary.total > 0
          ? summary.passed / summary.total
          : null;
    const normalizedRate =
      rawPassRate !== null ? (rawPassRate > 1 ? rawPassRate / 100 : rawPassRate) : null;

    if (normalizedRate !== null && normalizedRate < 0.8) {
      findings.push({
        code: 'EVAL_REGRESSION',
        severity: 'warn',
        component: 'eval',
        suggestedTier: 1,
        summary: `Latest eval (${files[0].name}) pass rate ${(normalizedRate * 100).toFixed(1)}% is below 80.0% threshold.`,
        details: { file: files[0].name, passRate: normalizedRate },
      });
    }

    return {
      present: true,
      evalsDir,
      totalFiles: files.length,
      latest: {
        file: files[0].name,
        mode: raw.mode || summary.mode || null,
        passRate: normalizedRate,
        passed: summary.passed ?? null,
        total: summary.total ?? null,
        timestamp: raw.timestamp || new Date(files[0].mtimeMs).toISOString(),
      },
    };
  } catch (err: any) {
    return {
      present: true,
      evalsDir,
      totalFiles: files.length,
      latest: { file: files[0].name, parseError: err?.message || String(err) },
    };
  }
}

function collectIncidentDiagnostics(findings: SelfFinding[]) {
  const openIncidents = incidentManager.getOpenIncidents();
  if (openIncidents.length > 0) {
    findings.push({
      code: 'OPEN_INCIDENTS',
      severity: 'warn',
      component: 'incidents',
      suggestedTier: 1,
      summary: `${openIncidents.length} open failure incident(s) active in IncidentManager.`,
      details: { signatures: openIncidents.map((i) => ({ id: i.id, taskId: i.taskId, count: i.occurrenceCount })) },
    });
  }
  return {
    openCount: openIncidents.length,
    openIncidents,
  };
}

/**
 * Performs strictly read-only self-diagnostics across cron jobs, gateway logs, eval history, open incidents, and RSI boundaries.
 */
export async function inspectSelfAsync(scope: InspectScope = 'all', lookbackHours: number = 72) {
  const normalizedScope: InspectScope = VALID_SCOPES.has(scope) ? scope : 'all';
  const clampedHours = Number.isFinite(Number(lookbackHours)) ? Math.max(1, Math.min(720, Number(lookbackHours))) : 72;
  const include = (target: InspectScope) => normalizedScope === 'all' || normalizedScope === target;

  const findings: SelfFinding[] = [];
  const sections: Record<string, any> = {};

  if (include('cron')) {
    sections.cron = collectCronDiagnostics(clampedHours, findings);
  }
  if (include('gateway')) {
    sections.gateway = collectGatewayDiagnostics(findings, clampedHours);
  }
  if (include('eval')) {
    sections.eval = collectEvalDiagnostics(findings);
  }
  if (include('incidents')) {
    sections.incidents = collectIncidentDiagnostics(findings);
  }
  if (include('boundary')) {
    sections.boundary = selfBoundaryGuard.getSummary();
  }
  if (include('architecture')) {
    sections.architecture = collectArchitectureDiagnostics();
  }
  if (include('models')) {
    sections.models = await collectModelsDiagnostics();
  }
  if (include('config')) {
    sections.config = await collectConfigDiagnostics();
  }
  if (include('security')) {
    sections.security = await collectSecurityDiagnostics();
  }
  if (include('capabilities')) {
    sections.capabilities = await collectCapabilitiesDiagnostics('all');
  }
  if (include('doll')) {
    sections.doll = await collectDollDiagnostics();
  }
  if (include('storage')) {
    sections.storage = await collectStorageDiagnostics();
  }
  if (include('methodology')) {
    sections.methodology = await collectMethodologyDiagnostics();
  }
  if (include('voice')) {
    sections.voice = await collectVoiceDiagnostics();
  }
  if (include('deck')) {
    sections.deck = await collectDeckDiagnostics();
  }

  const hasCritical = findings.some((f) => f.severity === 'critical');
  const hasWarn = findings.some((f) => f.severity === 'warn');

  return {
    readOnly: true,
    scope: normalizedScope,
    lookbackHours: clampedHours,
    inspectedAt: new Date().toISOString(),
    status: hasCritical ? 'attention_needed' : hasWarn ? 'degraded' : 'healthy',
    findingCount: findings.length,
    findings,
    sections,
  };
}

/**
 * Classifies a repository path into RSI Tier 0-3 and optionally checks an RSI shell/git command.
 */
export async function checkBoundaryAsync(targetPath: string, command?: string) {
  const classification = selfBoundaryGuard.classifyPath(targetPath);
  const commandCheck = command && String(command).trim()
    ? selfBoundaryGuard.validateRsiCommand(command)
    : null;

  return {
    classification,
    commandCheck,
  };
}

/**
 * Applies a proposed fix in an isolated git worktree, runs anti-gaming & verification gates, and queues a review card.
 */
export async function proposePatchAsync(
  title: string,
  diagnosisRef: string,
  edits: RsiPatchEdit[],
  gateMode: RsiGateMode = 'fast'
) {
  let normalizedEdits: RsiPatchEdit[] = [];
  if (Array.isArray(edits)) {
    normalizedEdits = edits;
  } else if (typeof edits === 'string') {
    try {
      const parsed = JSON.parse(edits);
      if (Array.isArray(parsed)) normalizedEdits = parsed;
    } catch {
      return { success: false, code: 'ERR_RSI_INVALID_INPUT', message: 'Invalid JSON for edits array.' };
    }
  }

  return await rsiProposalEngine.proposePatch({
    title,
    diagnosisRef,
    edits: normalizedEdits,
    gateMode,
  });
}

/**
 * Lists stored RSI patch proposals.
 */
export async function listProposalsAsync(status?: RsiProposalStatus, limit: number = 10) {
  const proposals = rsiProposalEngine.listProposals({ status, limit });
  return {
    total: proposals.length,
    proposals: proposals.map((p) => ({
      id: p.id,
      title: p.title,
      diagnosisRef: p.diagnosisRef,
      status: p.status,
      effectiveTier: p.effectiveTier,
      branchName: p.branchName,
      changedFiles: p.changedFiles,
      estimatedLoc: p.estimatedLoc,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    })),
  };
}

/**
 * Lists queued RSI failure-cluster diagnoses observed from repeated failed turns.
 */
export async function listDiagnosesAsync(status?: RsiDiagnosisStatus, limit: number = 20) {
  const diagnoses = rsiProposalEngine.listDiagnoses({ status, limit });
  return {
    total: diagnoses.length,
    diagnoses,
  };
}

/**
 * Rejects an RSI proposal and cleans up its isolated worktree and branch.
 */
export async function rejectProposalAsync(proposalId: string, reason?: string) {
  return await rsiProposalEngine.rejectProposal(proposalId, reason || 'Rejected via self.rejectProposalAsync');
}

/**
 * Promotes a verified RSI proposal locally with HITL gating, Watchdog health check, and automatic rollback.
 */
export async function promoteProposalAsync(
  proposalId: string,
  approvedByHuman: boolean = false,
  skipRestart: boolean = false
) {
  return await rsiPromotionEngine.promoteProposal(proposalId, {
    approvedByHuman: Boolean(approvedByHuman),
    skipRuntimeRestart: Boolean(skipRestart),
  });
}

/**
 * Executes a guarded SQLite migration with online backup snapshot, dry-run mode, and auto-rollback on error.
 */
export async function migrateStateAsync(
  dbName: string,
  statements: string[],
  dryRun: boolean = true,
  verifyQuery?: string
) {
  let normalizedStmts: string[] = [];
  if (Array.isArray(statements)) {
    normalizedStmts = statements.map(String);
  } else if (typeof statements === 'string') {
    try {
      const parsed = JSON.parse(statements);
      if (Array.isArray(parsed)) normalizedStmts = parsed.map(String);
    } catch {
      return {
        success: false,
        code: 'ERR_RSI_INVALID_INPUT',
        message: 'Invalid JSON for statements array.',
        dryRun: Boolean(dryRun),
        affectedRows: 0,
        integrityOk: false,
      };
    }
  }

  return await rsiStateMigrator.migrateState({
    dbName,
    statements: normalizedStmts,
    dryRun: dryRun !== false,
    verifyQuery,
  });
}

/**
 * Returns live harness capabilities (tools, skills, slash commands, controllable settings, plugins, MCP, docs).
 */
export async function describeCapabilitiesAsync(category: CapabilityCategory = 'all') {
  return await collectCapabilitiesDiagnostics(category);
}

/**
 * Returns live JIT SelfCapabilitySnapshot entries for voice, Action Deck, approval, sandbox, and active model.
 */
export async function getSelfCapabilitiesAsync(channel?: string) {
  return await getSelfCapabilitiesSnapshot(channel);
}

/**
 * Safely reads allowlisted harness documentation from PATHS.packageRoot even when operating in an external workspace.
 */
export async function readHarnessDocAsync(topic: string = 'list', sectionQuery?: string, maxChars: number = 6000) {
  return readHarnessDoc(topic, sectionQuery, maxChars);
}

/**
 * Reads a controllable self-config setting (or lists all setting schemas if key omitted).
 */
export async function getSettingAsync(key?: string) {
  if (key && key.trim()) {
    const item = await getSelfSetting(key.trim());
    if (!item) {
      return { found: false, key: key.trim(), availableKeys: (await listSettingSchemas()).map((s) => s.key) };
    }
    return { found: true, setting: item };
  }
  return {
    settings: await listSettingSchemas(),
    recentHistory: getSelfConfigHistory(10),
  };
}

/**
 * Applies a validated, audited, reversible harness setting (Tier 3/4 enforced dynamically via approvalGrantManager).
 */
export async function applySettingAsync(
  key: string,
  value: any,
  dryRun: boolean = false,
  persist: boolean = true,
  reason?: string
) {
  return await applySelfSetting({
    key,
    value,
    dryRun: Boolean(dryRun),
    persist: persist !== false,
    actor: 'agent',
    reason,
  });
}

/**
 * Reverts the latest (or specified) self-config change back to its previous value.
 */
export async function revertSettingAsync(changeId?: string) {
  return await revertSelfSetting(changeId, { actor: 'agent-revert' });
}

const selfSkill = {
  inspectSelfAsync,
  getSelfCapabilitiesAsync,
  describeCapabilitiesAsync,
  readHarnessDocAsync,
  getSettingAsync,
  applySettingAsync,
  revertSettingAsync,
  checkBoundaryAsync,
  proposePatchAsync,
  listProposalsAsync,
  listDiagnosesAsync,
  rejectProposalAsync,
  promoteProposalAsync,
  migrateStateAsync,
};

export default selfSkill;
