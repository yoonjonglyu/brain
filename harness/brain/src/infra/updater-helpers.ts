// src/infra/updater-helpers.ts
// Pure SemVer comparison, install-mode detection, and non-destructive JSON merge helpers

import fs from 'fs';
import path from 'path';
import PATHS from './paths.js';
import { resolveBrainWorkspaceLayout } from './workspace-layout.js';
import { readJson, cloneDeep } from './fs-utils.js';
import { PACKAGE_VERSION } from './version.js';
import { DEFAULT_MODEL_PRESETS, DEFAULT_PIPELINE_PRESETS } from '../kernel/presets.js';

export type InstallMode = 'git' | 'npm-global' | 'git-global' | 'unknown';

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  pre: Array<string | number>;
}

function parseSemver(raw: string): ParsedSemver | null {
  const cleaned = String(raw || '').trim().replace(/^v/i, '').split('+')[0];
  if (!cleaned) return null;
  const dashIdx = cleaned.indexOf('-');
  const core = dashIdx === -1 ? cleaned : cleaned.slice(0, dashIdx);
  const preRaw = dashIdx === -1 ? '' : cleaned.slice(dashIdx + 1);
  const parts = core.split('.');
  if (parts.length < 1 || parts.length > 3) return null;
  const nums = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    if (i < parts.length) {
      if (!/^\d+$/.test(parts[i])) return null;
      nums[i] = parseInt(parts[i], 10);
    }
  }
  const pre: Array<string | number> = preRaw
    ? preRaw.split('.').map((p) => (/^\d+$/.test(p) ? parseInt(p, 10) : p))
    : [];
  return { major: nums[0], minor: nums[1], patch: nums[2], pre };
}

/**
 * Compare two SemVer strings (e.g. "2.0.4" vs "v2.1.0-beta.1").
 * Returns -1 if a < b, 0 if equal, 1 if a > b.
 */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) {
    const sa = String(a || '').trim().replace(/^v/i, '');
    const sb = String(b || '').trim().replace(/^v/i, '');
    if (sa === sb) return 0;
    return sa < sb ? -1 : 1;
  }

  if (pa.major !== pb.major) return pa.major < pb.major ? -1 : 1;
  if (pa.minor !== pb.minor) return pa.minor < pb.minor ? -1 : 1;
  if (pa.patch !== pb.patch) return pa.patch < pb.patch ? -1 : 1;

  if (pa.pre.length === 0 && pb.pre.length === 0) return 0;
  if (pa.pre.length === 0) return 1;
  if (pb.pre.length === 0) return -1;

  const len = Math.max(pa.pre.length, pb.pre.length);
  for (let i = 0; i < len; i++) {
    const x = pa.pre[i];
    const y = pb.pre[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    if (typeof x === 'number' && typeof y === 'number') {
      return x < y ? -1 : 1;
    }
    if (typeof x === 'number') return -1; // numeric identifiers sort before strings
    if (typeof y === 'number') return 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

export function readPackageVersion(packageRoot: string = PATHS.packageRoot): string {
  try {
    const pkgPath = path.join(resolveBrainWorkspaceLayout(packageRoot).packageRoot, 'package.json');
    const pkg = readJson<any>(pkgPath);
    if (pkg && typeof pkg.version === 'string' && pkg.version.trim()) {
      return pkg.version.trim();
    }
  } catch (_) {}
  return PACKAGE_VERSION;
}

export function detectInstallMode(packageRoot: string = PATHS.packageRoot): InstallMode {
  const layout = resolveBrainWorkspaceLayout(packageRoot);
  const root = layout.packageRoot;
  if (fs.existsSync(path.join(layout.repoRoot, '.git'))) {
    return 'git';
  }

  const pkg = readJson<any>(path.join(root, 'package.json')) || {};
  const sourceMeta = `${pkg._resolved || ''} ${pkg._from || ''}`.toLowerCase();
  if (sourceMeta.includes('github.com') || sourceMeta.includes('git+')) {
    return 'git-global';
  }

  const segments = root.split(/[\\/]/).filter(Boolean).map((s) => s.toLowerCase());
  if (segments.includes('node_modules')) {
    return 'npm-global';
  }

  return 'unknown';
}

/**
 * Non-destructively merge package models.json additions into existing user models.json.
 */
export function mergeModelsJson(
  pkgData: Record<string, any>,
  userData: Record<string, any>
): {
  merged: Record<string, any>;
  modelsAdded: string[];
  endpointsAdded: string[];
  presetsUpdated: string[];
  changed: boolean;
} {
  const merged = cloneDeep(userData || {});
  const modelsAdded: string[] = [];
  const endpointsAdded: string[] = [];
  const presetsUpdated: string[] = [];
  let changed = false;

  if (
    typeof pkgData?.schemaVersion === 'number' &&
    pkgData.schemaVersion > (typeof merged.schemaVersion === 'number' ? merged.schemaVersion : 1)
  ) {
    merged.schemaVersion = pkgData.schemaVersion;
    changed = true;
  }

  for (const scalarKey of ['default', 'defaults', 'routing', 'stages', 'specialized', 'safetyFallbackChain']) {
    if (merged[scalarKey] === undefined && pkgData?.[scalarKey] !== undefined) {
      merged[scalarKey] = cloneDeep(pkgData[scalarKey]);
      changed = true;
    }
  }

  // Non-destructively merge missing feature slots (stt, tts, embedding, imageGen, video, realtime, decision, worldModel)
  if (pkgData?.features && typeof pkgData.features === 'object') {
    if (!merged.features || typeof merged.features !== 'object') {
      merged.features = {};
    }
    for (const [featKey, featVal] of Object.entries(pkgData.features)) {
      if (!(featKey in merged.features)) {
        merged.features[featKey] = cloneDeep(featVal);
        changed = true;
      }
    }
  }

  // Non-destructively merge missing providerDefaults for newly added built-in providers
  if (pkgData?.providerDefaults && typeof pkgData.providerDefaults === 'object') {
    if (!merged.providerDefaults || typeof merged.providerDefaults !== 'object') {
      merged.providerDefaults = {};
    }
    for (const [provKey, provVal] of Object.entries(pkgData.providerDefaults)) {
      if (!(provKey in merged.providerDefaults)) {
        merged.providerDefaults[provKey] = cloneDeep(provVal);
        changed = true;
      }
    }
  }

  if (!merged.endpoints || typeof merged.endpoints !== 'object') {
    merged.endpoints = {};
  }
  for (const [epKey, epVal] of Object.entries(pkgData?.endpoints || {})) {
    if (!(epKey in merged.endpoints)) {
      merged.endpoints[epKey] = cloneDeep(epVal);
      endpointsAdded.push(epKey);
      changed = true;
    }
  }

  if (!merged.models || typeof merged.models !== 'object') {
    merged.models = {};
  }
  for (const [modelKey, modelVal] of Object.entries(pkgData?.models || {})) {
    if (!(modelKey in merged.models)) {
      merged.models[modelKey] = cloneDeep(modelVal);
      modelsAdded.push(modelKey);
      changed = true;
    }
  }

  for (const listKey of ['presets', 'pipelinePresets'] as const) {
    if (Array.isArray(pkgData?.[listKey])) {
      if (!Array.isArray(merged[listKey])) {
        merged[listKey] = [];
        changed = true;
      }
      const existingIds = new Set(
        merged[listKey].map((item: any) => item?.id).filter((id: any) => typeof id === 'string')
      );
      for (const pkgItem of pkgData[listKey]) {
        if (pkgItem?.id && !existingIds.has(pkgItem.id)) {
          merged[listKey].push(cloneDeep(pkgItem));
          existingIds.add(pkgItem.id);
          presetsUpdated.push(`${listKey}:${pkgItem.id}`);
          changed = true;
        }
      }
    } else if (pkgData && Array.isArray(merged[listKey])) {
      // Dynamic preset mode: prune legacy built-in preset copies (current + historical IDs) while preserving user-custom presets
      const HISTORICAL_BUILTIN_PIPELINE_IDS = ['balanced', 'speed', 'premium', 'local'];
      const HISTORICAL_BUILTIN_MODEL_IDS = ['gemma-4-26b', 'gemma-4-31b', 'gemini-4-argon', 'gemini-3.8-flash', 'openrouter/claude-sonnet-5.5', 'gpt-6-astra', 'ollama/gemma4'];
      const legacyBuiltinIds = new Set([
        ...(listKey === 'presets' ? DEFAULT_MODEL_PRESETS : DEFAULT_PIPELINE_PRESETS).map((p) => p.id),
        ...(listKey === 'presets' ? HISTORICAL_BUILTIN_MODEL_IDS : HISTORICAL_BUILTIN_PIPELINE_IDS),
      ]);
      const kept = merged[listKey].filter((item: any) => !item?.id || !legacyBuiltinIds.has(item.id));
      if (kept.length !== merged[listKey].length) {
        if (kept.length === 0) {
          delete merged[listKey];
        } else {
          merged[listKey] = kept;
        }
        presetsUpdated.push(`migrated:${listKey}`);
        changed = true;
      }
    }
  }

  return { merged, modelsAdded, endpointsAdded, presetsUpdated, changed };
}

/**
 * Non-destructively merge package harness-policy.json security defaults into user policy.
 */
export function mergePolicyJson(
  pkgData: Record<string, any>,
  userData: Record<string, any>
): {
  merged: Record<string, any>;
  policyFieldsAdded: string[];
  changed: boolean;
} {
  const merged = cloneDeep(userData || {});
  const policyFieldsAdded: string[] = [];
  let changed = false;

  for (const key of Object.keys(pkgData || {})) {
    if (key === 'version') continue;
    if (merged[key] === undefined) {
      merged[key] = cloneDeep(pkgData[key]);
      policyFieldsAdded.push(key);
      changed = true;
    }
  }

  const pkgForbidden: string[] = Array.isArray(pkgData?.global_security?.forbidden_commands)
    ? pkgData.global_security.forbidden_commands
    : [];
  if (pkgForbidden.length > 0) {
    if (!merged.global_security || typeof merged.global_security !== 'object') {
      merged.global_security = {};
      changed = true;
    }
    if (!Array.isArray(merged.global_security.forbidden_commands)) {
      merged.global_security.forbidden_commands = [];
      changed = true;
    }
    const existingSet = new Set<string>(merged.global_security.forbidden_commands);
    for (const cmd of pkgForbidden) {
      if (!existingSet.has(cmd)) {
        merged.global_security.forbidden_commands.push(cmd);
        existingSet.add(cmd);
        policyFieldsAdded.push(`forbidden_commands:${cmd}`);
        changed = true;
      }
    }
  }

  const pkgRoles = pkgData?.role_guardrail_mapping;
  if (pkgRoles && typeof pkgRoles === 'object') {
    if (!merged.role_guardrail_mapping || typeof merged.role_guardrail_mapping !== 'object') {
      merged.role_guardrail_mapping = {};
      changed = true;
    }
    for (const [role, roleCfg] of Object.entries(pkgRoles)) {
      if (!(role in merged.role_guardrail_mapping)) {
        merged.role_guardrail_mapping[role] = cloneDeep(roleCfg);
        policyFieldsAdded.push(`role:${role}`);
        changed = true;
      }
    }
  }

  if (
    typeof pkgData?.version === 'string' &&
    (!merged.version || compareSemver(pkgData.version, String(merged.version)) > 0)
  ) {
    merged.version = pkgData.version;
    changed = true;
  }

  return { merged, policyFieldsAdded, changed };
}
