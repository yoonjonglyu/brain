// src/infra/config/settings-store.ts
// Persistent user settings overlay (~/.brain/config/settings.json) & config change history for safe rollback.

import path from 'path';
import { randomUUID } from 'crypto';
import PATHS from '../paths.js';
import { readJson, writeJsonAtomic } from '../fs-utils.js';
import {
  SETTINGS_MIGRATIONS,
  SETTINGS_SCHEMA_VERSION,
  runSchemaMigrations,
} from './migrations.js';

export interface ConfigChangeEntry {
  changeId: string;
  key: string;
  oldValue: any;
  newValue: any;
  persistence: string;
  actor: string;
  sessionId?: string;
  reason?: string;
  timestamp: string;
  reverted?: boolean;
}

const MAX_HISTORY_ENTRIES = 50;
const FORBIDDEN_PATH_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);
const SECRET_KEY_RE = /(?:^|\.)keys?(?:\.|$)|(?:api_?key|access_?key|private_?key|token|secret|password)/i;

export function getSettingsFilePath(): string {
  return path.join(PATHS.brain, 'config', 'settings.json');
}

export function getConfigHistoryFilePath(): string {
  return path.join(PATHS.data, 'config-history.json');
}

function hasForbiddenSegment(key: string): boolean {
  return key.split('.').some((s) => FORBIDDEN_PATH_SEGMENTS.has(s));
}

export function loadSettingsOverlay(): Record<string, any> {
  const filePath = getSettingsFilePath();
  const data = readJson<Record<string, any>>(filePath);
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const mig = runSchemaMigrations(data, SETTINGS_MIGRATIONS, SETTINGS_SCHEMA_VERSION);
    if (mig.changed) {
      try {
        writeJsonAtomic(filePath, mig.doc);
      } catch {}
    }
    return mig.doc;
  }
  return {};
}

export function saveSettingsOverlay(overlay: Record<string, any>): string {
  const filePath = getSettingsFilePath();
  writeJsonAtomic(filePath, overlay);
  return filePath;
}

export function getNestedDotValue(obj: Record<string, any>, key: string): any {
  if (!obj || typeof obj !== 'object' || !key || hasForbiddenSegment(key)) return undefined;
  return key.split('.').reduce((acc: any, part) => {
    if (acc && typeof acc === 'object' && Object.prototype.hasOwnProperty.call(acc, part)) {
      return acc[part];
    }
    return undefined;
  }, obj);
}

export function setOverlayValue(key: string, value: any): { filePath: string; overlay: Record<string, any> } {
  if (!key || hasForbiddenSegment(key)) {
    throw new Error(`Invalid configuration key: '${key}'`);
  }
  const overlay = loadSettingsOverlay();
  const keys = key.split('.');
  let current: Record<string, any> = overlay;
  for (let i = 0; i < keys.length - 1; i++) {
    const k = keys[i];
    if (
      !Object.prototype.hasOwnProperty.call(current, k) ||
      typeof current[k] !== 'object' ||
      current[k] === null ||
      Array.isArray(current[k])
    ) {
      current[k] = {};
    }
    current = current[k];
  }
  current[keys[keys.length - 1]] = value;
  const filePath = saveSettingsOverlay(overlay);
  return { filePath, overlay };
}

export function deleteOverlayValue(key: string): { filePath: string; overlay: Record<string, any>; deleted: boolean } {
  if (!key || hasForbiddenSegment(key)) {
    throw new Error(`Invalid configuration key: '${key}'`);
  }
  const overlay = loadSettingsOverlay();
  const keys = key.split('.');
  let current: any = overlay;
  for (let i = 0; i < keys.length - 1; i++) {
    const k = keys[i];
    if (!current || typeof current !== 'object' || !Object.prototype.hasOwnProperty.call(current, k)) {
      return { filePath: getSettingsFilePath(), overlay, deleted: false };
    }
    current = current[k];
  }
  const leaf = keys[keys.length - 1];
  if (current && typeof current === 'object' && Object.prototype.hasOwnProperty.call(current, leaf)) {
    delete current[leaf];
    const filePath = saveSettingsOverlay(overlay);
    return { filePath, overlay, deleted: true };
  }
  return { filePath: getSettingsFilePath(), overlay, deleted: false };
}

function sanitizeHistoryValue(key: string, val: any): any {
  if (SECRET_KEY_RE.test(key)) return '[REDACTED]';
  if (val === undefined) return null;
  try {
    return JSON.parse(JSON.stringify(val));
  } catch {
    return String(val);
  }
}

export function loadConfigHistory(): ConfigChangeEntry[] {
  const filePath = getConfigHistoryFilePath();
  const data = readJson<{ entries?: ConfigChangeEntry[] } | ConfigChangeEntry[]>(filePath);
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.entries)) return data.entries;
  return [];
}

function saveConfigHistory(entries: ConfigChangeEntry[]): void {
  const trimmed = entries.slice(-MAX_HISTORY_ENTRIES);
  writeJsonAtomic(getConfigHistoryFilePath(), {
    updatedAt: new Date().toISOString(),
    entries: trimmed,
  });
}

export function recordConfigChange(input: {
  key: string;
  oldValue: any;
  newValue: any;
  persistence: string;
  actor?: string;
  sessionId?: string;
  reason?: string;
}): ConfigChangeEntry {
  const entries = loadConfigHistory();
  const entry: ConfigChangeEntry = {
    changeId: `cfg-${randomUUID().slice(0, 8)}`,
    key: input.key,
    oldValue: sanitizeHistoryValue(input.key, input.oldValue),
    newValue: sanitizeHistoryValue(input.key, input.newValue),
    persistence: input.persistence,
    actor: input.actor || 'user',
    ...(input.sessionId ? { sessionId: input.sessionId } : {}),
    ...(input.reason ? { reason: input.reason.slice(0, 200) } : {}),
    timestamp: new Date().toISOString(),
  };
  entries.push(entry);
  saveConfigHistory(entries);
  return entry;
}

export function listConfigHistory(limit: number = 20): ConfigChangeEntry[] {
  const safeLimit = Math.max(1, Math.min(MAX_HISTORY_ENTRIES, Math.floor(limit || 20)));
  return loadConfigHistory().slice(-safeLimit).reverse();
}

export function findConfigChange(changeId?: string): ConfigChangeEntry | null {
  const entries = loadConfigHistory();
  if (entries.length === 0) return null;
  if (changeId) {
    return entries.find((e) => e.changeId === changeId) || null;
  }
  for (let i = entries.length - 1; i >= 0; i--) {
    if (!entries[i].reverted) return entries[i];
  }
  return null;
}

export function markConfigChangeReverted(changeId: string): void {
  const entries = loadConfigHistory();
  const target = entries.find((e) => e.changeId === changeId);
  if (target) {
    target.reverted = true;
    saveConfigHistory(entries);
  }
}
