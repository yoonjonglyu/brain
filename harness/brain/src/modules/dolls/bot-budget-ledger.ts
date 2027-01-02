// src/modules/dolls/bot-budget-ledger.ts
// Dolls R5 (T16): Global Doll + Per-Role daily budget reservation, idempotent settlement,
// release on abort, and explicit tracking of unobserved/unknown costs.

import type Database from 'better-sqlite3';
import type { DollStore } from './doll-store.js';

export interface RoleBudgetLimit {
  botId: string;
  dollId: string;
  dailyMaxRuns: number;
  dailyMaxTokens: number;
  dailyMaxCostUsd: number;
  updatedAt: string;
}

export interface GlobalBudgetLimit {
  dailyMaxRuns: number;
  dailyMaxTokens: number;
  dailyMaxCostUsd: number;
}

export interface BudgetReservation {
  reservationId: string;
  dollId: string;
  botId: string;
  usageDateKey: string;
  reservedRuns: number;
  reservedTokens: number;
  reservedCostUsd: number;
  settledRuns: number | null;
  settledTokens: number | null;
  settledCostUsd: number | null;
  costKnown: boolean;
  status: 'reserved' | 'settled' | 'released';
  createdAt: string;
  settledAt: string | null;
}

export interface BudgetReserveInput {
  reservationId: string;
  dollId: string;
  botId: string;
  estimatedTokens?: number;
  estimatedCostUsd?: number;
  usageDateKey?: string;
  globalLimitOverride?: Partial<GlobalBudgetLimit>;
}

export type BudgetReserveResult =
  | { ok: true; deduplicated: boolean; reservation: BudgetReservation }
  | { ok: false; code: 'ROLE_BUDGET_EXCEEDED' | 'GLOBAL_BUDGET_EXCEEDED' | 'INVALID_INPUT'; error: string };

export interface BudgetSettleInput {
  actualTokens?: number | null;
  actualCostUsd?: number | null;
  actualRuns?: number;
}

export interface BudgetSettleResult {
  ok: boolean;
  deduplicated: boolean;
  unobservedCost: boolean;
  reservation: BudgetReservation | null;
  code?: string;
  error?: string;
}

export interface BudgetUsageSummary {
  runsUsed: number;
  tokensUsed: number;
  costUsdUsed: number;
  activeReservations: number;
  unobservedCostCount: number;
}

export interface DollBudgetSnapshot {
  dollId: string;
  usageDateKey: string;
  globalLimit: GlobalBudgetLimit;
  globalUsage: BudgetUsageSummary;
  roles: Array<{
    botId: string;
    limit: RoleBudgetLimit;
    usage: BudgetUsageSummary;
  }>;
}

const DEFAULT_ROLE_MAX_RUNS = 50;
const DEFAULT_ROLE_MAX_TOKENS = 100_000;
const DEFAULT_ROLE_MAX_COST_USD = 1.0;
const DEFAULT_GLOBAL_MAX_RUNS = 200;
const DEFAULT_GLOBAL_MAX_TOKENS = 500_000;
const DEFAULT_GLOBAL_MAX_COST_USD = 5.0;

export function formatUtcDateKey(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export function ensureBotBudgetTables(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS doll_bot_role_budgets (
      bot_id TEXT PRIMARY KEY,
      doll_id TEXT NOT NULL,
      daily_max_runs INTEGER NOT NULL DEFAULT 50,
      daily_max_tokens INTEGER NOT NULL DEFAULT 100000,
      daily_max_cost_usd REAL NOT NULL DEFAULT 1.0,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_doll_bot_role_budgets_doll ON doll_bot_role_budgets(doll_id);

    CREATE TABLE IF NOT EXISTS doll_budget_reservations (
      reservation_id TEXT PRIMARY KEY,
      doll_id TEXT NOT NULL,
      bot_id TEXT NOT NULL,
      usage_date_key TEXT NOT NULL,
      reserved_runs INTEGER NOT NULL DEFAULT 1,
      reserved_tokens INTEGER NOT NULL DEFAULT 0,
      reserved_cost_usd REAL NOT NULL DEFAULT 0,
      settled_runs INTEGER,
      settled_tokens INTEGER,
      settled_cost_usd REAL,
      cost_known INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'reserved',
      created_at TEXT NOT NULL,
      settled_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_doll_budget_res_doll_day ON doll_budget_reservations(doll_id, usage_date_key, status);
    CREATE INDEX IF NOT EXISTS idx_doll_budget_res_bot_day ON doll_budget_reservations(bot_id, usage_date_key, status);
  `);
}

function mapReservationRow(row: any): BudgetReservation {
  return {
    reservationId: String(row.reservation_id),
    dollId: String(row.doll_id),
    botId: String(row.bot_id),
    usageDateKey: String(row.usage_date_key),
    reservedRuns: Number(row.reserved_runs || 0),
    reservedTokens: Number(row.reserved_tokens || 0),
    reservedCostUsd: Number(row.reserved_cost_usd || 0),
    settledRuns: row.settled_runs === null || row.settled_runs === undefined ? null : Number(row.settled_runs),
    settledTokens: row.settled_tokens === null || row.settled_tokens === undefined ? null : Number(row.settled_tokens),
    settledCostUsd: row.settled_cost_usd === null || row.settled_cost_usd === undefined ? null : Number(row.settled_cost_usd),
    costKnown: Boolean(row.cost_known),
    status: row.status as BudgetReservation['status'],
    createdAt: String(row.created_at),
    settledAt: row.settled_at ? String(row.settled_at) : null,
  };
}

function mapRoleBudgetRow(row: any): RoleBudgetLimit {
  return {
    botId: String(row.bot_id),
    dollId: String(row.doll_id),
    dailyMaxRuns: Number(row.daily_max_runs),
    dailyMaxTokens: Number(row.daily_max_tokens),
    dailyMaxCostUsd: Number(row.daily_max_cost_usd),
    updatedAt: String(row.updated_at),
  };
}

function aggregateUsage(rows: any[]): BudgetUsageSummary {
  let runsUsed = 0;
  let tokensUsed = 0;
  let costUsdUsed = 0;
  let activeReservations = 0;
  let unobservedCostCount = 0;

  for (const r of rows) {
    if (r.status === 'released') continue;
    if (r.status === 'reserved') {
      activeReservations += 1;
      runsUsed += Number(r.reserved_runs || 0);
      tokensUsed += Number(r.reserved_tokens || 0);
      costUsdUsed += Number(r.reserved_cost_usd || 0);
    } else if (r.status === 'settled') {
      runsUsed += Number(r.settled_runs ?? r.reserved_runs ?? 0);
      // When cost/tokens are unknown, retain conservative reserved estimate for cap protection
      tokensUsed += r.settled_tokens !== null && r.settled_tokens !== undefined
        ? Number(r.settled_tokens)
        : Number(r.reserved_tokens || 0);
      costUsdUsed += r.settled_cost_usd !== null && r.settled_cost_usd !== undefined
        ? Number(r.settled_cost_usd)
        : Number(r.reserved_cost_usd || 0);
      if (!r.cost_known) {
        unobservedCostCount += 1;
      }
    }
  }

  return {
    runsUsed,
    tokensUsed,
    costUsdUsed: Number(costUsdUsed.toFixed(6)),
    activeReservations,
    unobservedCostCount,
  };
}

export class BotBudgetLedger {
  private readonly dollStore: DollStore;
  private initialized = false;

  constructor(dollStore: DollStore) {
    this.dollStore = dollStore;
  }

  private ensureDb(): Database.Database {
    const db = this.dollStore.getSharedDb();
    if (!this.initialized) {
      ensureBotBudgetTables(db);
      this.initialized = true;
    }
    return db;
  }

  public resolveGlobalLimit(dollId: string, override?: Partial<GlobalBudgetLimit>): GlobalBudgetLimit {
    const genome = this.dollStore.getDoll(dollId);
    const baseRuns = genome?.autonomy?.dailyBudget?.maxAutonomousRuns
      ? Math.max(genome.autonomy.dailyBudget.maxAutonomousRuns, DEFAULT_GLOBAL_MAX_RUNS)
      : DEFAULT_GLOBAL_MAX_RUNS;
    const baseTokens = genome?.autonomy?.dailyBudget?.maxTokensPerDay
      ? Math.max(genome.autonomy.dailyBudget.maxTokensPerDay, DEFAULT_GLOBAL_MAX_TOKENS)
      : DEFAULT_GLOBAL_MAX_TOKENS;

    return {
      dailyMaxRuns:
        typeof override?.dailyMaxRuns === 'number' && Number.isFinite(override.dailyMaxRuns) && override.dailyMaxRuns >= 0
          ? Math.floor(override.dailyMaxRuns)
          : baseRuns,
      dailyMaxTokens:
        typeof override?.dailyMaxTokens === 'number' && Number.isFinite(override.dailyMaxTokens) && override.dailyMaxTokens >= 0
          ? Math.floor(override.dailyMaxTokens)
          : baseTokens,
      dailyMaxCostUsd:
        typeof override?.dailyMaxCostUsd === 'number' && Number.isFinite(override.dailyMaxCostUsd) && override.dailyMaxCostUsd >= 0
          ? Number(override.dailyMaxCostUsd)
          : DEFAULT_GLOBAL_MAX_COST_USD,
    };
  }

  public setRoleBudgetLimit(
    botId: string,
    dollId: string,
    limits: Partial<{ dailyMaxRuns: number; dailyMaxTokens: number; dailyMaxCostUsd: number }>
  ): RoleBudgetLimit {
    const db = this.ensureDb();
    const cleanBot = String(botId || '').trim();
    const cleanDoll = String(dollId || '').trim();
    const existing = this.getRoleBudgetLimit(cleanBot, cleanDoll);
    const nextRuns =
      typeof limits.dailyMaxRuns === 'number' && Number.isFinite(limits.dailyMaxRuns) && limits.dailyMaxRuns >= 0
        ? Math.floor(limits.dailyMaxRuns)
        : existing.dailyMaxRuns;
    const nextTokens =
      typeof limits.dailyMaxTokens === 'number' && Number.isFinite(limits.dailyMaxTokens) && limits.dailyMaxTokens >= 0
        ? Math.floor(limits.dailyMaxTokens)
        : existing.dailyMaxTokens;
    const nextCost =
      typeof limits.dailyMaxCostUsd === 'number' && Number.isFinite(limits.dailyMaxCostUsd) && limits.dailyMaxCostUsd >= 0
        ? Number(limits.dailyMaxCostUsd)
        : existing.dailyMaxCostUsd;
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO doll_bot_role_budgets (bot_id, doll_id, daily_max_runs, daily_max_tokens, daily_max_cost_usd, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(bot_id) DO UPDATE SET
        doll_id = excluded.doll_id,
        daily_max_runs = excluded.daily_max_runs,
        daily_max_tokens = excluded.daily_max_tokens,
        daily_max_cost_usd = excluded.daily_max_cost_usd,
        updated_at = excluded.updated_at
    `).run(cleanBot, cleanDoll, nextRuns, nextTokens, nextCost, now);

    return this.getRoleBudgetLimit(cleanBot, cleanDoll);
  }

  public getRoleBudgetLimit(botId: string, dollId: string): RoleBudgetLimit {
    const db = this.ensureDb();
    const row = db
      .prepare('SELECT * FROM doll_bot_role_budgets WHERE bot_id = ? LIMIT 1')
      .get(String(botId || '').trim());
    if (row) return mapRoleBudgetRow(row);
    return {
      botId: String(botId || '').trim(),
      dollId: String(dollId || '').trim(),
      dailyMaxRuns: DEFAULT_ROLE_MAX_RUNS,
      dailyMaxTokens: DEFAULT_ROLE_MAX_TOKENS,
      dailyMaxCostUsd: DEFAULT_ROLE_MAX_COST_USD,
      updatedAt: '',
    };
  }

  public reserve(input: BudgetReserveInput): BudgetReserveResult {
    const db = this.ensureDb();
    const reservationId = String(input.reservationId || '').trim();
    const dollId = String(input.dollId || '').trim();
    const botId = String(input.botId || '').trim();
    if (!reservationId || !dollId || !botId) {
      return { ok: false, code: 'INVALID_INPUT', error: 'reservationId, dollId, and botId are required.' };
    }

    const usageDateKey = input.usageDateKey || formatUtcDateKey();
    const estRuns = 1;
    const estTokens = Math.max(0, Math.floor(Number(input.estimatedTokens ?? 2000) || 0));
    const estCostUsd = Math.max(0, Number(input.estimatedCostUsd ?? 0.01) || 0);

    const runTx = db.transaction((): BudgetReserveResult => {
      // Idempotency: existing reservation returns directly without double-counting
      const existing = db
        .prepare('SELECT * FROM doll_budget_reservations WHERE reservation_id = ? LIMIT 1')
        .get(reservationId);
      if (existing) {
        return { ok: true, deduplicated: true, reservation: mapReservationRow(existing) };
      }

      const roleLimit = this.getRoleBudgetLimit(botId, dollId);
      const globalLimit = this.resolveGlobalLimit(dollId, input.globalLimitOverride);

      const roleRows = db
        .prepare("SELECT * FROM doll_budget_reservations WHERE bot_id = ? AND usage_date_key = ? AND status != 'released'")
        .all(botId, usageDateKey);
      const roleUsage = aggregateUsage(roleRows);

      if (
        roleUsage.runsUsed + estRuns > roleLimit.dailyMaxRuns ||
        roleUsage.tokensUsed + estTokens > roleLimit.dailyMaxTokens ||
        roleUsage.costUsdUsed + estCostUsd > roleLimit.dailyMaxCostUsd + 1e-9
      ) {
        return {
          ok: false,
          code: 'ROLE_BUDGET_EXCEEDED',
          error: `BotRole '${botId}' daily budget exceeded (runs=${roleUsage.runsUsed}/${roleLimit.dailyMaxRuns}, tokens=${roleUsage.tokensUsed}/${roleLimit.dailyMaxTokens}, usd=${roleUsage.costUsdUsed}/${roleLimit.dailyMaxCostUsd}).`,
        };
      }

      const globalRows = db
        .prepare("SELECT * FROM doll_budget_reservations WHERE doll_id = ? AND usage_date_key = ? AND status != 'released'")
        .all(dollId, usageDateKey);
      const globalUsage = aggregateUsage(globalRows);

      if (
        globalUsage.runsUsed + estRuns > globalLimit.dailyMaxRuns ||
        globalUsage.tokensUsed + estTokens > globalLimit.dailyMaxTokens ||
        globalUsage.costUsdUsed + estCostUsd > globalLimit.dailyMaxCostUsd + 1e-9
      ) {
        return {
          ok: false,
          code: 'GLOBAL_BUDGET_EXCEEDED',
          error: `Doll '${dollId}' global daily budget exceeded (runs=${globalUsage.runsUsed}/${globalLimit.dailyMaxRuns}, tokens=${globalUsage.tokensUsed}/${globalLimit.dailyMaxTokens}, usd=${globalUsage.costUsdUsed}/${globalLimit.dailyMaxCostUsd}).`,
        };
      }

      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO doll_budget_reservations (
          reservation_id, doll_id, bot_id, usage_date_key,
          reserved_runs, reserved_tokens, reserved_cost_usd,
          settled_runs, settled_tokens, settled_cost_usd,
          cost_known, status, created_at, settled_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, 1, 'reserved', ?, NULL)
      `).run(reservationId, dollId, botId, usageDateKey, estRuns, estTokens, estCostUsd, now);

      const created = db
        .prepare('SELECT * FROM doll_budget_reservations WHERE reservation_id = ? LIMIT 1')
        .get(reservationId);
      return { ok: true, deduplicated: false, reservation: mapReservationRow(created) };
    });

    return runTx.immediate();
  }

  public settle(reservationId: string, actual: BudgetSettleInput = {}): BudgetSettleResult {
    const db = this.ensureDb();
    const cleanId = String(reservationId || '').trim();
    const existing = db
      .prepare('SELECT * FROM doll_budget_reservations WHERE reservation_id = ? LIMIT 1')
      .get(cleanId) as any;
    if (!existing) {
      return {
        ok: false,
        deduplicated: false,
        unobservedCost: false,
        reservation: null,
        code: 'RESERVATION_NOT_FOUND',
        error: `Budget reservation '${cleanId}' not found.`,
      };
    }

    if (existing.status === 'settled') {
      const mapped = mapReservationRow(existing);
      return {
        ok: true,
        deduplicated: true,
        unobservedCost: !mapped.costKnown,
        reservation: mapped,
      };
    }

    if (existing.status === 'released') {
      return {
        ok: false,
        deduplicated: false,
        unobservedCost: false,
        reservation: mapReservationRow(existing),
        code: 'RESERVATION_ALREADY_RELEASED',
        error: `Budget reservation '${cleanId}' was already released.`,
      };
    }

    const hasTokens = typeof actual.actualTokens === 'number' && Number.isFinite(actual.actualTokens) && actual.actualTokens >= 0;
    const hasCost = typeof actual.actualCostUsd === 'number' && Number.isFinite(actual.actualCostUsd) && actual.actualCostUsd >= 0;
    const costKnown = hasTokens && hasCost;
    const settledRuns =
      typeof actual.actualRuns === 'number' && Number.isFinite(actual.actualRuns) && actual.actualRuns >= 0
        ? Math.floor(actual.actualRuns)
        : Number(existing.reserved_runs || 1);
    const now = new Date().toISOString();

    const res = db.prepare(`
      UPDATE doll_budget_reservations
      SET settled_runs = ?,
          settled_tokens = ?,
          settled_cost_usd = ?,
          cost_known = ?,
          status = 'settled',
          settled_at = ?
      WHERE reservation_id = ? AND status = 'reserved'
    `).run(
      settledRuns,
      hasTokens ? Math.floor(actual.actualTokens as number) : null,
      hasCost ? Number(actual.actualCostUsd) : null,
      costKnown ? 1 : 0,
      now,
      cleanId
    );

    const updated = db
      .prepare('SELECT * FROM doll_budget_reservations WHERE reservation_id = ? LIMIT 1')
      .get(cleanId);
    const mapped = mapReservationRow(updated);
    return {
      ok: true,
      deduplicated: res.changes === 0,
      unobservedCost: !mapped.costKnown,
      reservation: mapped,
    };
  }

  public release(reservationId: string): { released: boolean; reservation: BudgetReservation | null } {
    const db = this.ensureDb();
    const cleanId = String(reservationId || '').trim();
    const now = new Date().toISOString();
    const res = db
      .prepare("UPDATE doll_budget_reservations SET status = 'released', settled_at = ? WHERE reservation_id = ? AND status = 'reserved'")
      .run(now, cleanId);
    const row = db
      .prepare('SELECT * FROM doll_budget_reservations WHERE reservation_id = ? LIMIT 1')
      .get(cleanId);
    return {
      released: res.changes > 0,
      reservation: row ? mapReservationRow(row) : null,
    };
  }

  public getSnapshot(
    dollId: string,
    opts: { usageDateKey?: string; globalLimitOverride?: Partial<GlobalBudgetLimit> } = {}
  ): DollBudgetSnapshot {
    const db = this.ensureDb();
    const cleanDoll = String(dollId || '').trim();
    const usageDateKey = opts.usageDateKey || formatUtcDateKey();
    const globalLimit = this.resolveGlobalLimit(cleanDoll, opts.globalLimitOverride);

    const globalRows = db
      .prepare("SELECT * FROM doll_budget_reservations WHERE doll_id = ? AND usage_date_key = ? AND status != 'released'")
      .all(cleanDoll, usageDateKey) as any[];
    const globalUsage = aggregateUsage(globalRows);

    const roleBudgetRows = db
      .prepare('SELECT * FROM doll_bot_role_budgets WHERE doll_id = ? ORDER BY bot_id ASC')
      .all(cleanDoll) as any[];
    const roleIds = new Set<string>(roleBudgetRows.map((r) => String(r.bot_id)));
    for (const r of globalRows) {
      roleIds.add(String(r.bot_id));
    }

    const roles = Array.from(roleIds)
      .sort()
      .map((botId) => {
        const limit = this.getRoleBudgetLimit(botId, cleanDoll);
        const botRows = globalRows.filter((r) => String(r.bot_id) === botId);
        return {
          botId,
          limit,
          usage: aggregateUsage(botRows),
        };
      });

    return {
      dollId: cleanDoll,
      usageDateKey,
      globalLimit,
      globalUsage,
      roles,
    };
  }
}
