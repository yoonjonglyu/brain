// src/core/budget/cost-ledger.ts
// SQLite WAL Cost Ledger & Hard Budget Cap Guardrail

import path from 'path';
import PATHS from '../../infra/paths.js';
import logger from '../../infra/log/index.js';
import { createSqliteDatabase, safeCloseDatabase, type SqliteDatabase } from '../../infra/sqlite.js';

export type BudgetAction = 'warn' | 'downgrade' | 'pause';

export interface UsageRecordInput {
  modelId: string;
  sessionId?: string;
  promptTokens: number;
  completionTokens: number;
  cachedTokens?: number;
}

export interface BudgetSummary {
  todayUsd: number;
  monthUsd: number;
  todayTokens: number;
  monthTokens: number;
  dailyLimitUsd: number | null;
  monthlyLimitUsd: number | null;
  action: BudgetAction;
  byModel: Array<{ modelId: string; costUsd: number; tokens: number; calls: number }>;
}

export interface BudgetGuardResult {
  allowed: boolean;
  exceededScope?: 'daily' | 'monthly';
  action?: BudgetAction;
  downgradeModelId?: string;
  reason?: string;
  todayUsd: number;
  monthUsd: number;
  reservedUsd?: number;
  reservationId?: string;
}

import {
  resolveModelPricingRates,
  getModelMetadataProvider,
  setModelMetadataProvider,
  type ModelCostMetadata,
  type ModelCostMetadataProvider,
} from '../../models/pricing.js';
import { registerModelCostHooks } from '../../models/runtime-hooks.js';

export {
  resolveModelPricingRates,
  getModelMetadataProvider,
  setModelMetadataProvider,
  type ModelCostMetadata,
  type ModelCostMetadataProvider,
};

export function estimateCostUsd(
  modelId: string,
  promptTokens: number,
  completionTokens: number,
  cachedTokens: number = 0,
  explicitPricing?: { inputPer1M?: number; outputPer1M?: number } | null
): number {
  const safePrompt = Math.max(0, Number(promptTokens) || 0);
  const safeCompletion = Math.max(0, Number(completionTokens) || 0);
  const safeCached = Math.min(safePrompt, Math.max(0, Number(cachedTokens) || 0));
  const uncachedPrompt = Math.max(0, safePrompt - safeCached);

  const rates = resolveModelPricingRates(modelId, explicitPricing);

  const cost =
    (uncachedPrompt / 1_000_000) * rates.input +
    (safeCached / 1_000_000) * (rates.input * 0.1) +
    (safeCompletion / 1_000_000) * rates.output;
  return Number(cost.toFixed(6));
}

function getDateKeys(now: Date = new Date()): { dateKey: string; monthKey: string } {
  const iso = now.toISOString();
  return {
    dateKey: iso.slice(0, 10),
    monthKey: iso.slice(0, 7),
  };
}

export class CostLedger {
  private static instance: CostLedger | null = null;

  public static getInstance(): CostLedger {
    if (!CostLedger.instance) {
      CostLedger.instance = new CostLedger();
    }
    return CostLedger.instance;
  }

  private db: SqliteDatabase | null = null;
  private dbPath: string;
  private reservations = new Map<string, { costUsd: number; createdAt: number; modelId: string }>();
  private reservationSeq = 0;
  private failedWriteCount = 0;
  private uncertainSpendUsd = 0;

  constructor(customDbPath?: string) {
    this.dbPath = customDbPath || path.join(PATHS.data, 'budget.db');
  }

  private pruneStaleReservations(maxAgeMs: number = 15 * 60 * 1000): void {
    const cutoff = Date.now() - maxAgeMs;
    for (const [id, entry] of this.reservations.entries()) {
      if (entry.createdAt < cutoff) {
        this.reservations.delete(id);
      }
    }
  }

  public getReservedUsd(): number {
    this.pruneStaleReservations();
    let sum = 0;
    for (const entry of this.reservations.values()) {
      sum += entry.costUsd;
    }
    return Number(sum.toFixed(6));
  }

  public reserveBudget(modelId: string, estimatedCostUsd: number): string {
    this.pruneStaleReservations();
    const safeCost = Math.max(0, Number(estimatedCostUsd) || 0);
    const id = `res_${Date.now()}_${++this.reservationSeq}`;
    this.reservations.set(id, { costUsd: safeCost, createdAt: Date.now(), modelId });
    return id;
  }

  public releaseBudgetReservation(reservationId?: string | null): void {
    if (!reservationId) return;
    this.reservations.delete(reservationId);
  }

  public getLedgerHealth(): {
    failedWriteCount: number;
    uncertainSpendUsd: number;
    activeReservations: number;
    reservedUsd: number;
  } {
    return {
      failedWriteCount: this.failedWriteCount,
      uncertainSpendUsd: Number(this.uncertainSpendUsd.toFixed(6)),
      activeReservations: this.reservations.size,
      reservedUsd: this.getReservedUsd(),
    };
  }

  private ensureDb(): SqliteDatabase {
    if (!this.db || (this.db as any).open === false) {
      this.db = createSqliteDatabase(this.dbPath);
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS usage_ledger (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          timestamp TEXT NOT NULL,
          date_key TEXT NOT NULL,
          month_key TEXT NOT NULL,
          model_id TEXT NOT NULL,
          session_id TEXT DEFAULT '',
          prompt_tokens INTEGER DEFAULT 0,
          completion_tokens INTEGER DEFAULT 0,
          cached_tokens INTEGER DEFAULT 0,
          cost_usd REAL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS idx_usage_date ON usage_ledger(date_key);
        CREATE INDEX IF NOT EXISTS idx_usage_month ON usage_ledger(month_key);

        CREATE TABLE IF NOT EXISTS budget_limits (
          scope TEXT PRIMARY KEY,
          limit_usd REAL,
          action TEXT DEFAULT 'warn',
          updated_at TEXT NOT NULL
        );
      `);
    }
    return this.db;
  }

  public recordUsage(input: UsageRecordInput): number {
    const cached = Math.max(0, Number(input.cachedTokens) || 0);
    const costUsd = estimateCostUsd(
      input.modelId,
      input.promptTokens,
      input.completionTokens,
      cached
    );
    try {
      const db = this.ensureDb();
      const now = new Date();
      const { dateKey, monthKey } = getDateKeys(now);

      db.prepare(`
        INSERT INTO usage_ledger (
          timestamp, date_key, month_key, model_id, session_id,
          prompt_tokens, completion_tokens, cached_tokens, cost_usd
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        now.toISOString(),
        dateKey,
        monthKey,
        String(input.modelId || 'unknown'),
        String(input.sessionId || ''),
        Math.max(0, Math.round(input.promptTokens || 0)),
        Math.max(0, Math.round(input.completionTokens || 0)),
        Math.round(cached),
        costUsd
      );
      return costUsd;
    } catch (err: any) {
      this.failedWriteCount += 1;
      this.uncertainSpendUsd += costUsd;
      logger.warn(
        `[CostLedger] Failed to persist usage (failedWrites=${this.failedWriteCount}, unrecordedUsd=$${this.uncertainSpendUsd.toFixed(6)}): ${err.message}`
      );
      return costUsd;
    }
  }

  public setLimit(scope: 'daily' | 'monthly', limitUsd: number | null, action?: BudgetAction): void {
    const db = this.ensureDb();
    const existing = db.prepare('SELECT action FROM budget_limits WHERE scope = ?').get(scope) as
      | { action?: string }
      | undefined;
    const finalAction: BudgetAction = action || (existing?.action as BudgetAction) || 'warn';
    db.prepare(`
      INSERT INTO budget_limits (scope, limit_usd, action, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(scope) DO UPDATE SET
        limit_usd = excluded.limit_usd,
        action = excluded.action,
        updated_at = excluded.updated_at
    `).run(scope, limitUsd, finalAction, new Date().toISOString());
  }

  public setAction(action: BudgetAction): void {
    const db = this.ensureDb();
    const now = new Date().toISOString();
    for (const scope of ['daily', 'monthly'] as const) {
      db.prepare(`
        INSERT INTO budget_limits (scope, limit_usd, action, updated_at)
        VALUES (?, NULL, ?, ?)
        ON CONFLICT(scope) DO UPDATE SET
          action = excluded.action,
          updated_at = excluded.updated_at
      `).run(scope, action, now);
    }
  }

  public getLimits(): { dailyLimitUsd: number | null; monthlyLimitUsd: number | null; action: BudgetAction } {
    const db = this.ensureDb();
    const rows = db.prepare('SELECT scope, limit_usd, action FROM budget_limits').all() as Array<{
      scope: string;
      limit_usd: number | null;
      action: string | null;
    }>;

    let dailyLimitUsd: number | null = null;
    let monthlyLimitUsd: number | null = null;
    let action: BudgetAction = 'warn';

    for (const r of rows) {
      if (r.scope === 'daily' && typeof r.limit_usd === 'number') dailyLimitUsd = r.limit_usd;
      if (r.scope === 'monthly' && typeof r.limit_usd === 'number') monthlyLimitUsd = r.limit_usd;
      if (r.action === 'warn' || r.action === 'downgrade' || r.action === 'pause') {
        action = r.action;
      }
    }

    // Support environment variable overrides
    const envDaily = Number(process.env.BRAIN_DAILY_BUDGET_USD);
    if (Number.isFinite(envDaily) && envDaily > 0) dailyLimitUsd = envDaily;
    const envMonthly = Number(process.env.BRAIN_MONTHLY_BUDGET_USD);
    if (Number.isFinite(envMonthly) && envMonthly > 0) monthlyLimitUsd = envMonthly;
    const envAction = (process.env.BRAIN_BUDGET_ACTION || '').toLowerCase();
    if (envAction === 'warn' || envAction === 'downgrade' || envAction === 'pause') {
      action = envAction;
    }

    return { dailyLimitUsd, monthlyLimitUsd, action };
  }

  public getSummary(now: Date = new Date()): BudgetSummary {
    const db = this.ensureDb();
    const { dateKey, monthKey } = getDateKeys(now);
    const { dailyLimitUsd, monthlyLimitUsd, action } = this.getLimits();

    const dayAgg = db
      .prepare(
        'SELECT COALESCE(SUM(cost_usd), 0) AS cost, COALESCE(SUM(prompt_tokens + completion_tokens), 0) AS tokens FROM usage_ledger WHERE date_key = ?'
      )
      .get(dateKey) as { cost: number; tokens: number };

    const monthAgg = db
      .prepare(
        'SELECT COALESCE(SUM(cost_usd), 0) AS cost, COALESCE(SUM(prompt_tokens + completion_tokens), 0) AS tokens FROM usage_ledger WHERE month_key = ?'
      )
      .get(monthKey) as { cost: number; tokens: number };

    const byModel = db
      .prepare(`
        SELECT
          model_id AS modelId,
          COALESCE(SUM(cost_usd), 0) AS costUsd,
          COALESCE(SUM(prompt_tokens + completion_tokens), 0) AS tokens,
          COUNT(*) AS calls
        FROM usage_ledger
        WHERE month_key = ?
        GROUP BY model_id
        ORDER BY costUsd DESC, tokens DESC
        LIMIT 10
      `)
      .all(monthKey) as Array<{ modelId: string; costUsd: number; tokens: number; calls: number }>;

    return {
      todayUsd: Number((dayAgg?.cost || 0).toFixed(6)),
      monthUsd: Number((monthAgg?.cost || 0).toFixed(6)),
      todayTokens: dayAgg?.tokens || 0,
      monthTokens: monthAgg?.tokens || 0,
      dailyLimitUsd,
      monthlyLimitUsd,
      action,
      byModel,
    };
  }

  public checkBudgetGuard(
    requestedModelId: string,
    availableModels: string[] = [],
    estimatedNextUsd: number = 0
  ): BudgetGuardResult {
    const summary = this.getSummary();
    const reservedUsd = this.getReservedUsd();
    const pendingUsd = Math.max(0, Number(estimatedNextUsd) || 0);
    const includePending = summary.action === 'pause' ? pendingUsd : 0;
    const effectiveTodayUsd = Number((summary.todayUsd + reservedUsd + this.uncertainSpendUsd + includePending).toFixed(6));
    const effectiveMonthUsd = Number((summary.monthUsd + reservedUsd + this.uncertainSpendUsd + includePending).toFixed(6));
    let exceededScope: 'daily' | 'monthly' | undefined;

    if (summary.dailyLimitUsd !== null && summary.dailyLimitUsd > 0 && effectiveTodayUsd >= summary.dailyLimitUsd) {
      exceededScope = 'daily';
    } else if (
      summary.monthlyLimitUsd !== null &&
      summary.monthlyLimitUsd > 0 &&
      effectiveMonthUsd >= summary.monthlyLimitUsd
    ) {
      exceededScope = 'monthly';
    }

    if (!exceededScope) {
      const reservationId = pendingUsd > 0 ? this.reserveBudget(requestedModelId, pendingUsd) : undefined;
      return {
        allowed: true,
        todayUsd: summary.todayUsd,
        monthUsd: summary.monthUsd,
        reservedUsd,
        ...(reservationId ? { reservationId } : {}),
      };
    }

    const limitVal = exceededScope === 'daily' ? summary.dailyLimitUsd : summary.monthlyLimitUsd;
    const currentVal = exceededScope === 'daily' ? effectiveTodayUsd : effectiveMonthUsd;
    const reason = `${exceededScope} budget limit reached ($${currentVal.toFixed(4)} / $${limitVal?.toFixed(2)}, inFlight=$${reservedUsd.toFixed(4)})`;

    if (summary.action === 'pause') {
      return {
        allowed: false,
        exceededScope,
        action: 'pause',
        reason,
        todayUsd: summary.todayUsd,
        monthUsd: summary.monthUsd,
        reservedUsd,
      };
    }

    if (summary.action === 'downgrade') {
      const reqRates = resolveModelPricingRates(requestedModelId);
      const reqCombined = reqRates.input + reqRates.output;
      const scoredCandidates = availableModels
        .filter((m) => m !== requestedModelId)
        .map((m) => {
          const rates = resolveModelPricingRates(m);
          const metaProvider = getModelMetadataProvider();
          const meta = metaProvider ? metaProvider(m) : null;
          const combined = rates.input + rates.output;
          return { id: m, combined, tier: meta?.tier ?? 2 };
        })
        .filter((c) => c.combined < reqCombined || c.combined === 0)
        .sort((a, b) => a.combined - b.combined || b.tier - a.tier);

      const lowCostCandidate = scoredCandidates[0]?.id;
      if (lowCostCandidate) {
        logger.warn(`[CostLedger] ${reason} -> downgrading [${requestedModelId}] to [${lowCostCandidate}]`);
        return {
          allowed: true,
          exceededScope,
          action: 'downgrade',
          downgradeModelId: lowCostCandidate,
          reason,
          todayUsd: summary.todayUsd,
          monthUsd: summary.monthUsd,
        };
      }
    }

    logger.warn(`[CostLedger] Budget warning: ${reason}`);
    return {
      allowed: true,
      exceededScope,
      action: 'warn',
      reason,
      todayUsd: summary.todayUsd,
      monthUsd: summary.monthUsd,
    };
  }

  public close(): void {
    safeCloseDatabase(this.db, 'CostLedger');
    this.db = null;
  }
}

export const costLedger = CostLedger.getInstance();
registerModelCostHooks({
  checkBudgetGuard: (requestedId, candidateIds, estimatedCostUsd) =>
    costLedger.checkBudgetGuard(requestedId, candidateIds, estimatedCostUsd),
  reserveBudget: (requestedId, estimatedCostUsd) => costLedger.reserveBudget(requestedId, estimatedCostUsd),
  releaseBudgetReservation: (reservationId) => costLedger.releaseBudgetReservation(reservationId),
  recordUsage: (input) => costLedger.recordUsage(input),
});
export default costLedger;
