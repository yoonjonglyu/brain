// src/models/model-health.ts
// Single Responsibility: Persistent Runtime Model Health, Verification Status & Tool Compliance Store
// Separates static catalog declaration (config/models.json) from dynamic runtime observations (data/model-health.json).

import path from 'path';
import PATHS, { isTestEnvironment } from '../infra/paths.js';
import logger from '../infra/log/index.js';
import { readJson, writeJsonAtomic } from '../infra/fs-utils.js';
import {
  computeAimdTpmOn429,
  computeAimdTpmOnSuccess,
  type ObservedRateLimits,
} from './rate-limit-observer.js';

export type RuntimeModelStatus =
  | 'unverified'
  | 'verified'
  | 'account_unavailable'
  | 'incompatible'
  | 'non_chat';

export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN' | 'QUARANTINED';

export interface ModelBreakerSnapshot {
  state: CircuitState;
  failureCount: number;
  overloadStreak: number;
  quarantineStreak: number;
  cooldownUntil: number | null;
  lastStatusCode?: number | null;
  avgLatencyMs?: number;
  lastHalfOpenProbeAt?: number | null;
}

export interface ModelToolCompliance {
  okCount: number;
  schemaBreachStreak: number;
  totalBreaches: number;
  lastBreachReason?: string;
}

export interface ModelHealthRecord {
  runtimeStatus?: RuntimeModelStatus;
  breaker?: ModelBreakerSnapshot;
  toolCompliance?: ModelToolCompliance;
  rateLimits?: ObservedRateLimits;
  lastVerifiedAt?: string;
  lastErrorAt?: string;
  lastErrorSummary?: string;
  updatedAt: string;
}

export interface ModelHealthFile {
  schemaVersion: number;
  updatedAt: string;
  models: Record<string, ModelHealthRecord>;
}

const SCHEMA_VERSION = 1;
const SCHEMA_BREACH_INCOMPATIBLE_THRESHOLD = 5;

const ACCOUNT_UNAVAILABLE_RE =
  /(?:no longer available to new users|model .* not found|is deprecated and .* unavailable|does not have access to|not supported for your account|has been shut down|end[- ]of[- ]life|permission denied for model|specified function .* is not found)/i;

const NON_CHAT_ERROR_RE =
  /(?:not a chat model|does not support chat|only supports embedding|invalid model type|model is not supported for generatecontent|unsupported generation method)/i;

export function extractHttpStatusCode(err: any): number | null {
  const direct = Number(err?.status ?? err?.statusCode ?? err?.code ?? err?.error?.code ?? NaN);
  if (Number.isFinite(direct) && direct >= 100 && direct <= 599) return direct;
  const msg = String(err?.message || err || '');
  const m = msg.match(/\b([45]\d{2})\b/);
  if (m) {
    const parsed = Number(m[1]);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

export function isAccountUnavailableError(err: any): boolean {
  const status = extractHttpStatusCode(err);
  const msg = String(err?.message || err || '');
  if (status === 404 || status === 410 || status === 403) {
    if (ACCOUNT_UNAVAILABLE_RE.test(msg)) return true;
  }
  return ACCOUNT_UNAVAILABLE_RE.test(msg);
}

export function isNonChatModelError(err: any): boolean {
  const msg = String(err?.message || err || '');
  return NON_CHAT_ERROR_RE.test(msg);
}

export class ModelHealthStore {
  private static instance: ModelHealthStore | null = null;
  private _customFilePath?: string;
  private _loadedPath?: string;
  private _records = new Map<string, ModelHealthRecord>();
  private _saveTimer: ReturnType<typeof setTimeout> | null = null;

  public static getInstance(): ModelHealthStore {
    if (!ModelHealthStore.instance) {
      ModelHealthStore.instance = new ModelHealthStore();
    }
    return ModelHealthStore.instance;
  }

  get filePath(): string {
    return this._customFilePath || path.join(PATHS.data, 'model-health.json');
  }

  setFilePath(p?: string): void {
    this._customFilePath = p;
    this._loadedPath = undefined;
    this._records.clear();
  }

  private _shouldPersist(): boolean {
    if (this._customFilePath) return true;
    return !isTestEnvironment();
  }

  private _ensureLoaded(): void {
    const target = this.filePath;
    if (this._loadedPath === target) return;
    this._loadedPath = target;
    this._records.clear();
    if (!this._shouldPersist()) return;
    try {
      const parsed = readJson<ModelHealthFile>(target);
      if (parsed && parsed.models && typeof parsed.models === 'object') {
        for (const [id, rec] of Object.entries(parsed.models)) {
          if (id && rec && typeof rec === 'object') {
            this._records.set(id, { ...rec });
          }
        }
      }
    } catch (err: any) {
      logger.debug(`[ModelHealth] Could not load ${target}: ${err?.message || err}`);
    }
  }

  public flushSync(): void {
    if (this._saveTimer) {
      clearTimeout(this._saveTimer);
      this._saveTimer = null;
    }
    if (!this._shouldPersist()) return;
    try {
      const modelsObj: Record<string, ModelHealthRecord> = {};
      for (const [id, rec] of this._records.entries()) {
        modelsObj[id] = rec;
      }
      const payload: ModelHealthFile = {
        schemaVersion: SCHEMA_VERSION,
        updatedAt: new Date().toISOString(),
        models: modelsObj,
      };
      writeJsonAtomic(this.filePath, payload);
    } catch (err: any) {
      logger.debug(`[ModelHealth] Failed to persist ${this.filePath}: ${err?.message || err}`);
    }
  }

  private _scheduleSave(immediate: boolean = false): void {
    if (!this._shouldPersist()) return;
    if (immediate) {
      this.flushSync();
      return;
    }
    if (this._saveTimer) return;
    this._saveTimer = setTimeout(() => {
      this._saveTimer = null;
      this.flushSync();
    }, 250);
    if (typeof (this._saveTimer as any).unref === 'function') {
      (this._saveTimer as any).unref();
    }
  }

  private _getOrCreate(modelId: string): ModelHealthRecord {
    this._ensureLoaded();
    let rec = this._records.get(modelId);
    if (!rec) {
      rec = { updatedAt: new Date().toISOString() };
      this._records.set(modelId, rec);
    }
    return rec;
  }

  getRecord(modelId: string): ModelHealthRecord | null {
    this._ensureLoaded();
    return this._records.get(modelId) || null;
  }

  getAllRecords(): Record<string, ModelHealthRecord> {
    this._ensureLoaded();
    const out: Record<string, ModelHealthRecord> = {};
    for (const [id, rec] of this._records.entries()) {
      out[id] = { ...rec };
    }
    return out;
  }

  getRuntimeStatus(modelId: string, origin?: string): RuntimeModelStatus {
    const rec = this.getRecord(modelId);
    if (rec?.runtimeStatus) return rec.runtimeStatus;
    if (origin === 'vendor-sync') return 'unverified';
    return 'verified';
  }

  /**
   * Returns true if the model is eligible for automatic routing / dynamic fallback selection.
   * Strictly excludes unverified vendor-sync, account_unavailable, non_chat, and incompatible models.
   */
  isAutoRoutingEligible(modelId: string, settings?: Record<string, any>): boolean {
    if (settings?.vendorStatus === 'deprecated' || settings?.vendorStatus === 'removed') {
      return false;
    }
    const status = this.getRuntimeStatus(modelId, settings?.origin);
    return status === 'verified';
  }

  /**
   * Returns trust tier for ordering fallback candidates (lower = higher trust):
   * 0 = builtin / custom verified
   * 1 = vendor-sync verified
   * 2 = unverified / other
   */
  getTrustTier(modelId: string, settings?: Record<string, any>): number {
    const status = this.getRuntimeStatus(modelId, settings?.origin);
    if (status !== 'verified') return 2;
    return settings?.origin === 'vendor-sync' ? 1 : 0;
  }

  markStatus(
    modelId: string,
    status: RuntimeModelStatus,
    reason?: string,
    immediate: boolean = true
  ): void {
    const rec = this._getOrCreate(modelId);
    const now = new Date().toISOString();
    rec.runtimeStatus = status;
    rec.updatedAt = now;
    if (status === 'verified') {
      rec.lastVerifiedAt = now;
      if (rec.toolCompliance) {
        rec.toolCompliance.schemaBreachStreak = 0;
      }
    } else if (reason) {
      rec.lastErrorAt = now;
      rec.lastErrorSummary = String(reason).slice(0, 200);
    }
    this._scheduleSave(immediate);
  }

  updateBreakerSnapshot(
    modelId: string,
    snapshot: ModelBreakerSnapshot,
    opts?: { errorSummary?: string; immediate?: boolean }
  ): void {
    const rec = this._getOrCreate(modelId);
    const prevProbeAt = rec.breaker?.lastHalfOpenProbeAt;
    const now = new Date().toISOString();
    rec.breaker = { ...snapshot };
    if (snapshot.state === 'CLOSED') {
      delete rec.breaker.lastHalfOpenProbeAt;
    } else if (
      snapshot.state === 'HALF_OPEN' &&
      rec.breaker.lastHalfOpenProbeAt === undefined &&
      typeof prevProbeAt === 'number' &&
      Number.isFinite(prevProbeAt)
    ) {
      rec.breaker.lastHalfOpenProbeAt = prevProbeAt;
    }
    rec.updatedAt = now;
    if (opts?.errorSummary) {
      rec.lastErrorAt = now;
      rec.lastErrorSummary = String(opts.errorSummary).slice(0, 200);
    }
    if (snapshot.state === 'CLOSED' && snapshot.failureCount === 0 && snapshot.overloadStreak === 0) {
      if (rec.runtimeStatus === 'unverified') {
        rec.runtimeStatus = 'verified';
      }
      rec.lastVerifiedAt = now;
    }
    this._scheduleSave(Boolean(opts?.immediate));
  }

  getHalfOpenProbeAt(modelId: string): number | null {
    const rec = this.getRecord(modelId);
    const breaker = rec?.breaker;
    if (!breaker) return null;
    if (typeof breaker.lastHalfOpenProbeAt === 'number' && Number.isFinite(breaker.lastHalfOpenProbeAt)) {
      return breaker.lastHalfOpenProbeAt;
    }
    if (
      breaker.state === 'HALF_OPEN' ||
      (typeof breaker.cooldownUntil === 'number' && Number.isFinite(breaker.cooldownUntil) && breaker.cooldownUntil <= Date.now())
    ) {
      return typeof breaker.cooldownUntil === 'number' && Number.isFinite(breaker.cooldownUntil)
        ? breaker.cooldownUntil
        : null;
    }
    return null;
  }

  recordHalfOpenProbe(modelId: string, ts: number = Date.now()): void {
    const rec = this._getOrCreate(modelId);
    if (!rec.breaker) {
      rec.breaker = {
        state: 'HALF_OPEN',
        failureCount: 0,
        overloadStreak: 0,
        quarantineStreak: 0,
        cooldownUntil: null,
        lastHalfOpenProbeAt: ts,
      };
    } else {
      rec.breaker = {
        ...rec.breaker,
        lastHalfOpenProbeAt: ts,
      };
    }
    rec.updatedAt = new Date().toISOString();
    this._scheduleSave(false);
  }

  clearHalfOpenProbe(modelId: string): void {
    const rec = this.getRecord(modelId);
    if (!rec?.breaker || rec.breaker.lastHalfOpenProbeAt === undefined) return;
    delete rec.breaker.lastHalfOpenProbeAt;
    rec.updatedAt = new Date().toISOString();
    this._scheduleSave(false);
  }

  recordToolComplianceSuccess(modelId: string): void {
    const rec = this._getOrCreate(modelId);
    const prev = rec.toolCompliance || { okCount: 0, schemaBreachStreak: 0, totalBreaches: 0 };
    rec.toolCompliance = {
      okCount: prev.okCount + 1,
      schemaBreachStreak: 0,
      totalBreaches: prev.totalBreaches,
    };
    if (rec.runtimeStatus === 'unverified') {
      rec.runtimeStatus = 'verified';
      rec.lastVerifiedAt = new Date().toISOString();
    }
    rec.updatedAt = new Date().toISOString();
    this._scheduleSave(false);
  }

  recordSchemaBreach(
    modelId: string,
    reason: string,
    incompatibleThreshold: number = SCHEMA_BREACH_INCOMPATIBLE_THRESHOLD
  ): { streak: number; becameIncompatible: boolean } {
    const rec = this._getOrCreate(modelId);
    const prev = rec.toolCompliance || { okCount: 0, schemaBreachStreak: 0, totalBreaches: 0 };
    const nextStreak = prev.schemaBreachStreak + 1;
    const nextTotal = prev.totalBreaches + 1;
    rec.toolCompliance = {
      okCount: prev.okCount,
      schemaBreachStreak: nextStreak,
      totalBreaches: nextTotal,
      lastBreachReason: String(reason || '').slice(0, 200),
    };
    rec.lastErrorAt = new Date().toISOString();
    rec.lastErrorSummary = `SCHEMA_BREACH: ${String(reason || '').slice(0, 160)}`;
    rec.updatedAt = new Date().toISOString();

    let becameIncompatible = false;
    if (nextStreak >= incompatibleThreshold && rec.runtimeStatus !== 'incompatible') {
      rec.runtimeStatus = 'incompatible';
      becameIncompatible = true;
      logger.warn(
        `[ModelHealth] Model [${modelId}] marked 'incompatible' after ${nextStreak} consecutive schema breaches.`
      );
    }
    this._scheduleSave(becameIncompatible);
    return { streak: nextStreak, becameIncompatible };
  }

  getObservedRateLimits(modelId: string): ObservedRateLimits | null {
    const rec = this.getRecord(modelId);
    return rec?.rateLimits || null;
  }

  recordObservedRateLimits(modelId: string, observed: ObservedRateLimits | null | undefined): void {
    if (!modelId || !observed) return;
    const rec = this._getOrCreate(modelId);
    const prev = rec.rateLimits;
    // Preserve explicit manual limits over header/AIMD observations, and header limits over AIMD
    if (prev?.source === 'manual' && observed.source !== 'manual') return;
    if (prev?.source === 'header' && observed.source === 'aimd') return;
    rec.rateLimits = {
      ...(prev || {}),
      ...observed,
    };
    rec.updatedAt = observed.updatedAt || new Date().toISOString();
    this._scheduleSave(false);
  }

  recordAimdRateLimit(modelId: string, recentConsumedTokens: number): ObservedRateLimits | null {
    if (!modelId) return null;
    const rec = this._getOrCreate(modelId);
    const next = computeAimdTpmOn429(recentConsumedTokens, rec.rateLimits);
    if (!next) return null;
    rec.rateLimits = next;
    rec.updatedAt = next.updatedAt;
    this._scheduleSave(false);
    return next;
  }

  recordAimdSuccess(modelId: string): void {
    if (!modelId) return;
    const rec = this.getRecord(modelId);
    if (!rec?.rateLimits || rec.rateLimits.source !== 'aimd') return;
    const next = computeAimdTpmOnSuccess(rec.rateLimits);
    if (next && next !== rec.rateLimits) {
      rec.rateLimits = next;
      rec.updatedAt = next.updatedAt;
      this._scheduleSave(false);
    }
  }

  resetModel(modelId?: string): number {
    this._ensureLoaded();
    if (modelId) {
      const existed = this._records.delete(modelId);
      if (existed) this._scheduleSave(true);
      return existed ? 1 : 0;
    }
    const count = this._records.size;
    this._records.clear();
    this._scheduleSave(true);
    return count;
  }

  resetInMemory(): void {
    if (this._saveTimer) {
      clearTimeout(this._saveTimer);
      this._saveTimer = null;
    }
    this._records.clear();
    this._loadedPath = undefined;
  }
}

export const modelHealthStore = ModelHealthStore.getInstance();
export default modelHealthStore;
