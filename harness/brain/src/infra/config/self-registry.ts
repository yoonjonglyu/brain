// src/infra/config/self-registry.ts
// Single Source of Truth (SSOT) declarative registry for inspectable & safely controllable harness settings.
// Reuses Zod validation, persistent settings.json overlay, existing subsystem APIs, audit.db, and change rollback.

import config from './index.js';
import {
  findConfigChange,
  listConfigHistory,
  markConfigChangeReverted,
  recordConfigChange,
  type ConfigChangeEntry,
} from './settings-store.js';
import { globalEventBus } from '../../kernel/event-bus.js';
import auditLogger from '../audit-logger.js';
import {
  checkBlockedSelfConfigKey,
  coerceInputValue,
  registerSelfConfigAdapters,
  type ApplySettingOptions,
  type ApplySettingResult,
  type PublicSettingSchema,
  type SelfConfigRuntimeAdapters,
  type SettingApplyContext,
  type SettingDescriptor,
  type SettingPersistence,
  type SettingRiskTier,
} from './self-registry-types.js';
import { getSettingDescriptor, STATIC_SETTINGS } from './self-registry-descriptors.js';

export {
  checkBlockedSelfConfigKey,
  getSettingDescriptor,
  registerSelfConfigAdapters,
  type ApplySettingOptions,
  type ApplySettingResult,
  type PublicSettingSchema,
  type SelfConfigRuntimeAdapters,
  type SettingApplyContext,
  type SettingDescriptor,
  type SettingPersistence,
  type SettingRiskTier,
};

/**
 * Dynamically computes the effective Risk Tier for a self-config mutation.
 * Used by response-dispatcher.ts to enforce HITL/YOLO rules consistently per key.
 */
export function resolveSelfConfigRiskTier(key?: string, value?: any): SettingRiskTier {
  const trimmed = String(key || '').trim();
  const blocked = checkBlockedSelfConfigKey(trimmed);
  if (blocked.blocked) return 4;
  const desc = getSettingDescriptor(trimmed);
  if (!desc) return 3;
  if (desc.resolveRiskTier) return desc.resolveRiskTier(value);
  return desc.riskTier;
}

export async function listSettingSchemas(prefix?: string): Promise<PublicSettingSchema[]> {
  const normPrefix = String(prefix || '').trim().toLowerCase();
  const list = STATIC_SETTINGS.filter(
    (s) => !normPrefix || s.key.toLowerCase().startsWith(normPrefix) || s.category.toLowerCase() === normPrefix
  );

  const results: PublicSettingSchema[] = [];
  for (const desc of list) {
    let currentValue: any = undefined;
    let source: string = desc.persistence;
    try {
      const current = await desc.get();
      currentValue = current.value;
      source = current.source;
    } catch {
      currentValue = null;
      source = 'unavailable';
    }
    results.push({
      key: desc.key,
      category: desc.category,
      description: desc.description,
      valueType: desc.valueType,
      ...(desc.allowedValues ? { allowedValues: desc.allowedValues } : {}),
      riskTier: desc.riskTier,
      persistence: desc.persistence,
      requiresRestart: Boolean(desc.requiresRestart),
      currentValue,
      source,
    });
  }
  return results;
}

export async function getSelfSetting(key: string): Promise<PublicSettingSchema | null> {
  const blocked = checkBlockedSelfConfigKey(key);
  if (blocked.blocked) {
    throw new Error(blocked.reason || `Setting '${key}' is restricted.`);
  }
  const desc = getSettingDescriptor(key);
  if (!desc) return null;
  const current = await desc.get();
  return {
    key: desc.key,
    category: desc.category,
    description: desc.description,
    valueType: desc.valueType,
    ...(desc.allowedValues ? { allowedValues: desc.allowedValues } : {}),
    riskTier: desc.riskTier,
    persistence: desc.persistence,
    requiresRestart: Boolean(desc.requiresRestart),
    currentValue: current.value,
    source: current.source,
  };
}

export async function applySelfSetting(opts: ApplySettingOptions): Promise<ApplySettingResult> {
  const key = String(opts.key || '').trim();
  const blocked = checkBlockedSelfConfigKey(key);
  if (blocked.blocked) {
    return {
      success: false,
      code: 'ERR_SELF_CONFIG_FORBIDDEN',
      key,
      message: blocked.reason || `Setting '${key}' cannot be modified via self-config.`,
    };
  }

  const desc = getSettingDescriptor(key);
  if (!desc) {
    return {
      success: false,
      code: 'ERR_SELF_CONFIG_UNKNOWN_KEY',
      key,
      message: `Unknown controllable setting '${key}'. Inspect allowed keys via describeCapabilitiesAsync('config') or '/config schema'.`,
    };
  }

  const coerced = coerceInputValue(opts.value, desc.valueType);
  const parsed = desc.schema.safeParse(coerced);
  if (!parsed.success) {
    return {
      success: false,
      code: 'ERR_SELF_CONFIG_INVALID_VALUE',
      key,
      message: `Invalid value for '${key}': ${parsed.error.issues.map((i) => i.message).join('; ')}`,
    };
  }

  const newValue = parsed.data;
  const effectiveRiskTier = desc.resolveRiskTier ? desc.resolveRiskTier(newValue) : desc.riskTier;
  const persist = opts.persist !== false;

  let oldValue: any = undefined;
  try {
    oldValue = (await desc.get()).value;
  } catch {
    oldValue = undefined;
  }

  if (opts.dryRun) {
    return {
      success: true,
      dryRun: true,
      key,
      oldValue,
      newValue,
      persistence: persist ? desc.persistence : 'runtime',
      riskTier: effectiveRiskTier,
      requiresRestart: Boolean(desc.requiresRestart),
      message: `[Dry-Run] Would change '${key}' from ${JSON.stringify(oldValue)} to ${JSON.stringify(newValue)} (${persist ? desc.persistence : 'runtime'}).`,
    };
  }

  try {
    await desc.apply(newValue, {
      persist,
      session: opts.session,
      actor: opts.actor || 'agent',
      sessionId: opts.sessionId,
      reason: opts.reason,
    });
  } catch (err: any) {
    return {
      success: false,
      code: 'ERR_SELF_CONFIG_APPLY_FAILED',
      key,
      oldValue,
      newValue,
      message: `Failed to apply '${key}': ${err?.message || String(err)}`,
    };
  }

  const change = recordConfigChange({
    key,
    oldValue,
    newValue,
    persistence: persist ? desc.persistence : 'runtime',
    actor: opts.actor || 'agent',
    sessionId: opts.sessionId,
    reason: opts.reason,
  });

  auditLogger.log({
    platform: opts.platform || 'cli',
    sessionId: opts.sessionId || '',
    actionType: 'command',
    actionName: `self.config.set:${key}`,
    decision: 'allow',
    detail: `${JSON.stringify(oldValue)} -> ${JSON.stringify(newValue)} (${change.changeId})`,
  });

  globalEventBus.emit('config:changed', {
    changeId: change.changeId,
    key,
    oldValue,
    newValue,
    persistence: change.persistence,
    actor: change.actor,
    timestamp: change.timestamp,
  });

  return {
    success: true,
    dryRun: false,
    key,
    oldValue,
    newValue,
    persistence: persist ? desc.persistence : 'runtime',
    riskTier: effectiveRiskTier,
    requiresRestart: Boolean(desc.requiresRestart),
    changeId: change.changeId,
    message: `Updated '${key}': ${JSON.stringify(oldValue)} -> ${JSON.stringify(newValue)} (saved: ${persist ? desc.persistence : 'runtime'}, rollbackId: ${change.changeId}).`,
  };
}

export async function revertSelfSetting(
  changeId?: string,
  opts: { actor?: string; session?: any; sessionId?: string; platform?: string } = {}
): Promise<ApplySettingResult> {
  const entry = findConfigChange(changeId);
  if (!entry) {
    return {
      success: false,
      code: 'ERR_SELF_CONFIG_HISTORY_EMPTY',
      key: '',
      message: changeId
        ? `Config change '${changeId}' not found.`
        : 'No revertible config change found in history.',
    };
  }
  if (entry.reverted) {
    return {
      success: false,
      code: 'ERR_SELF_CONFIG_ALREADY_REVERTED',
      key: entry.key,
      message: `Config change '${entry.changeId}' was already reverted.`,
    };
  }

  const desc = getSettingDescriptor(entry.key);
  if (!desc) {
    return {
      success: false,
      code: 'ERR_SELF_CONFIG_UNKNOWN_KEY',
      key: entry.key,
      message: `Setting '${entry.key}' is no longer registered.`,
    };
  }

  const targetValue = entry.oldValue;
  const persist = entry.persistence !== 'runtime';
  try {
    if (targetValue === null && desc.persistence === 'settings.json' && desc.valueType !== 'number|null') {
      config.unsetPersistent(entry.key);
    } else {
      await desc.apply(targetValue, {
        persist,
        session: opts.session,
        actor: opts.actor || 'agent-revert',
        sessionId: opts.sessionId,
        reason: `Revert ${entry.changeId}`,
      });
    }
  } catch (err: any) {
    return {
      success: false,
      code: 'ERR_SELF_CONFIG_REVERT_FAILED',
      key: entry.key,
      message: `Failed to revert '${entry.changeId}' (${entry.key}): ${err?.message || String(err)}`,
    };
  }

  markConfigChangeReverted(entry.changeId);
  auditLogger.log({
    platform: opts.platform || 'cli',
    sessionId: opts.sessionId || '',
    actionType: 'command',
    actionName: `self.config.revert:${entry.key}`,
    decision: 'allow',
    detail: `Reverted ${entry.changeId}: ${JSON.stringify(entry.newValue)} -> ${JSON.stringify(targetValue)}`,
  });

  return {
    success: true,
    key: entry.key,
    oldValue: entry.newValue,
    newValue: targetValue,
    persistence: entry.persistence as SettingPersistence,
    changeId: entry.changeId,
    message: `Reverted '${entry.key}' (${entry.changeId}): ${JSON.stringify(entry.newValue)} -> ${JSON.stringify(targetValue)}.`,
  };
}

export function getSelfConfigHistory(limit: number = 20): ConfigChangeEntry[] {
  return listConfigHistory(limit);
}

