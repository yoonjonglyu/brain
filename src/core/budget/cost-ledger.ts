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
}

export interface ModelCostMetadata {
  pricing?: {
    inputPer1M?: number;
    outputPer1M?: number;
  };
  tier?: number;
  endpoint?: string;
  isLocal?: boolean;
  capabilities?: {
    capacityClass?: string;
  };
}

export type ModelCostMetadataProvider = (modelId: string) => ModelCostMetadata | null;

let _modelMetadataProvider: ModelCostMetadataProvider | null = null;

export function setModelMetadataProvider(provider: ModelCostMetadataProvider | null): void {
  _modelMetadataProvider = provider;
}

export function getModelMetadataProvider(): ModelCostMetadataProvider | null {
  return _modelMetadataProvider;
}

// Default heuristic pricing (USD per 1M tokens) for unregistered or standalone test models without registry pricing metadata
const FALLBACK_PRICING_PER_1M: Array<{ match: RegExp; input: number; output: number }> = [
  { match: /ollama|local|llama|qwen|mistral|gemma.*local/i, input: 0, output: 0 },
  { match: /:free$/i, input: 0, output: 0 },
  { match: /claude-3-5-haiku|claude-haiku/i, input: 0.8, output: 4.0 },
  { match: /claude-3-7-sonnet|claude-sonnet-4|claude-3-5-sonnet/i, input: 3.0, output: 15.0 },
  { match: /claude-opus-4|claude-3-opus/i, input: 15.0, output: 75.0 },
  { match: /gemini-2\.5-flash|gemini-2\.0-flash|gemini-flash/i, input: 0.15, output: 0.6 },
  { match: /gemini-2\.5-pro|gemini-pro/i, input: 1.25, output: 10.0 },
  { match: /gemma/i, input: 0.05, output: 0.1 },
  { match: /gpt-4o-mini|o4-mini|o3-mini/i, input: 0.15, output: 0.6 },
  { match: /gpt-4o|gpt-4\.1/i, input: 2.5, output: 10.0 },
  { match: /o3|o1/i, input: 10.0, output: 40.0 },
  { match: /deepseek/i, input: 0.27, output: 1.1 },
];

export function resolveModelPricingRates(
  modelId: string,
  explicitPricing?: { inputPer1M?: number; outputPer1M?: number } | null
): { input: number; output: number; source: 'explicit' | 'registry' | 'local' | 'fallback' } {
  if (
    explicitPricing &&
    (typeof explicitPricing.inputPer1M === 'number' || typeof explicitPricing.outputPer1M === 'number')
  ) {
    return {
      input: Math.max(0, Number(explicitPricing.inputPer1M ?? 0)),
      output: Math.max(0, Number(explicitPricing.outputPer1M ?? 0)),
      source: 'explicit',
    };
  }

  const meta = _modelMetadataProvider ? _modelMetadataProvider(modelId) : null;
  if (meta?.pricing && (typeof meta.pricing.inputPer1M === 'number' || typeof meta.pricing.outputPer1M === 'number')) {
    return {
      input: Math.max(0, Number(meta.pricing.inputPer1M ?? 0)),
      output: Math.max(0, Number(meta.pricing.outputPer1M ?? 0)),
      source: 'registry',
    };
  }
  if (meta && (meta.endpoint === 'ollama' || meta.isLocal === true)) {
    return { input: 0, output: 0, source: 'local' };
  }

  const rule = FALLBACK_PRICING_PER_1M.find((r) => r.match.test(modelId || ''));
  return {
    input: rule ? rule.input : 0.5,
    output: rule ? rule.output : 1.5,
    source: 'fallback',
  };
}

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

  constructor(customDbPath?: string) {
    this.dbPath = customDbPath || path.join(PATHS.data, 'budget.db');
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
    try {
      const db = this.ensureDb();
      const now = new Date();
      const { dateKey, monthKey } = getDateKeys(now);
      const cached = Math.max(0, Number(input.cachedTokens) || 0);
      const costUsd = estimateCostUsd(
        input.modelId,
        input.promptTokens,
        input.completionTokens,
        cached
      );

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
      logger.debug(`[CostLedger] Failed to record usage: ${err.message}`);
      return 0;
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
    availableModels: string[] = []
  ): BudgetGuardResult {
    const summary = this.getSummary();
    let exceededScope: 'daily' | 'monthly' | undefined;

    if (summary.dailyLimitUsd !== null && summary.dailyLimitUsd > 0 && summary.todayUsd >= summary.dailyLimitUsd) {
      exceededScope = 'daily';
    } else if (
      summary.monthlyLimitUsd !== null &&
      summary.monthlyLimitUsd > 0 &&
      summary.monthUsd >= summary.monthlyLimitUsd
    ) {
      exceededScope = 'monthly';
    }

    if (!exceededScope) {
      return { allowed: true, todayUsd: summary.todayUsd, monthUsd: summary.monthUsd };
    }

    const limitVal = exceededScope === 'daily' ? summary.dailyLimitUsd : summary.monthlyLimitUsd;
    const currentVal = exceededScope === 'daily' ? summary.todayUsd : summary.monthUsd;
    const reason = `${exceededScope} budget limit reached ($${currentVal.toFixed(4)} / $${limitVal?.toFixed(2)})`;

    if (summary.action === 'pause') {
      return {
        allowed: false,
        exceededScope,
        action: 'pause',
        reason,
        todayUsd: summary.todayUsd,
        monthUsd: summary.monthUsd,
      };
    }

    if (summary.action === 'downgrade') {
      const reqRates = resolveModelPricingRates(requestedModelId);
      const reqCombined = reqRates.input + reqRates.output;
      const scoredCandidates = availableModels
        .filter((m) => m !== requestedModelId)
        .map((m) => {
          const rates = resolveModelPricingRates(m);
          const meta = _modelMetadataProvider ? _modelMetadataProvider(m) : null;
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
export default costLedger;
