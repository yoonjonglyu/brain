// src/core/methodology/rules-loader.ts
// Zone B (Atomic Functional): Declarative methodology-rules.json loader with mtime cache,
// safe defaults, and optional runtime Key-Value signal override sync into IntentDictionary.

import fs from 'fs';
import path from 'path';
import PATHS, { isTestEnvironment } from '../../infra/paths.js';
import { isForbiddenDynamicKey, hasOwn } from '../../kernel/safe-identifiers.js';
import type { IntentDictionary } from '../intent/intent-dictionary.js';
import type { ArchetypePlaybookRule, MethodologyRules, TaskArchetype } from './types.js';

export const DEFAULT_METHODOLOGY_RULES: Readonly<MethodologyRules> = Object.freeze<MethodologyRules>({
  version: '1.0.0',
  precedenceLadder: [
    { level: 'L0', name: 'zero_tool_fast_path', rule: 'Answer directly for general knowledge, pure logic, or editing provided text (0 tool calls).' },
    { level: 'L1', name: 'local_primary_source', rule: 'Read local files, code, config, git, and SQLite primary truth before guessing or searching the web.' },
    { level: 'L2', name: 'memory_and_domain', rule: 'Consult profile-memory and domain-library for preferences, past decisions, and failure lessons.' },
    { level: 'L3', name: 'skills_and_mcp', rule: 'Load matching SKILL.md or MCP procedures for specialized workflows before mutating state.' },
    { level: 'L4', name: 'external_web', rule: 'Search web only for external or current facts and verify primary documentation, not snippets.' },
    { level: 'L5', name: 'user_clarification', rule: 'Ask the user minimally with concrete options only when ambiguous, irreversible, or blocked.' },
  ],
  archetypes: {
    direct: {
      priority: 1,
      sourceOrder: ['L0'],
      phases: ['DIRECT_ANSWER'],
      requiresVerification: false,
      maxGateRejects: 0,
      firstMove: 'Answer directly without unnecessary tool calls.',
      dodRule: 'Provide a clear, accurate response.',
    },
    investigate: {
      priority: 2,
      sourceOrder: ['L1', 'L2', 'L4'],
      phases: ['GROUND', 'DELIVER'],
      requiresVerification: false,
      maxGateRejects: 1,
      firstMove: 'Gather L1 local primary sources in parallel before synthesizing.',
      dodRule: 'Cite verified files, tool outputs, or primary URLs.',
    },
    design: {
      priority: 3,
      sourceOrder: ['L1', 'L2', 'L4'],
      phases: ['GROUND', 'HYPOTHESIZE', 'DELIVER'],
      requiresVerification: false,
      maxGateRejects: 1,
      firstMove: 'Ground constraints in L1 code/docs and L2 decisions first.',
      dodRule: 'Compare options, trade-offs, and failure conditions.',
    },
    refactor: {
      priority: 4,
      sourceOrder: ['L1', 'L2', 'L3'],
      phases: ['GROUND', 'HYPOTHESIZE', 'ACT', 'VERIFY', 'DELIVER'],
      requiresVerification: true,
      maxGateRejects: 1,
      firstMove: 'Lock baseline and map dependencies (L1) before editing.',
      dodRule: 'Preserve invariants and run verification checks after edits.',
    },
    implement: {
      priority: 5,
      sourceOrder: ['L1', 'L2', 'L3', 'L4'],
      phases: ['GROUND', 'HYPOTHESIZE', 'ACT', 'VERIFY', 'DELIVER'],
      requiresVerification: true,
      maxGateRejects: 1,
      firstMove: 'Inspect contracts and boundaries (L1-L3) before writing code.',
      dodRule: 'Run tests, typecheck, or build after mutating files.',
    },
    debug: {
      priority: 6,
      sourceOrder: ['L1', 'L2', 'L4'],
      phases: ['GROUND', 'HYPOTHESIZE', 'ACT', 'VERIFY', 'DELIVER'],
      requiresVerification: true,
      maxGateRejects: 1,
      firstMove: 'Read failing logs and L1 code first; consult L2 lessons if stuck.',
      dodRule: 'Reproduce/isolate root cause, apply minimal patch, and verify.',
    },
  },
  templateArchetypeMap: {
    'make-plan': 'design',
    review: 'investigate',
  },
  evidence: {
    mutatingTools: {
      editor: ['*'],
      file: ['write', 'append', 'delete', 'remove', 'move', 'rename', 'copy', 'replace', 'mkdir', 'unlink', 'save'],
      git: ['commit', 'checkout', 'reset', 'merge', 'push', 'apply'],
      self: ['applySettingAsync'],
      cron: ['create', 'delete', 'update'],
    },
    docOnlyExtensions: ['.md', '.txt', '.rst'],
    readbackVerifyTools: {
      file: ['read'],
      git: ['diff', 'status'],
    },
  },
  closedLoop: {
    elevatedFatigueLevel: 'elevated',
    pivotFatigueLevel: 'fatigued',
    escalateFatigueLevel: 'critical',
    domainRecallOnRepeatedErrorCount: 2,
    maxPivotsPerTurn: 2,
    highPressureParallelCap: 2,
  },
});

const VALID_ARCHETYPES: TaskArchetype[] = ['direct', 'investigate', 'debug', 'implement', 'refactor', 'design'];

function mergeStringArrayMap(
  base: Record<string, string[]>,
  override: unknown
): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(base)) {
    out[k] = [...v];
  }
  if (!override || typeof override !== 'object' || Array.isArray(override)) return out;
  for (const [k, v] of Object.entries(override as Record<string, unknown>)) {
    if (isForbiddenDynamicKey(k) || !Array.isArray(v)) continue;
    out[k] = v.map((item) => String(item).trim()).filter(Boolean);
  }
  return out;
}

function mergeArchetypes(
  base: Record<TaskArchetype, ArchetypePlaybookRule>,
  override: unknown
): Record<TaskArchetype, ArchetypePlaybookRule> {
  const out = {} as Record<TaskArchetype, ArchetypePlaybookRule>;
  const ov = override && typeof override === 'object' && !Array.isArray(override)
    ? (override as Record<string, any>)
    : {};
  for (const key of VALID_ARCHETYPES) {
    const b = base[key];
    const o = hasOwn(ov, key) && ov[key] && typeof ov[key] === 'object' ? ov[key] : {};
    out[key] = {
      priority: typeof o.priority === 'number' && Number.isFinite(o.priority) ? o.priority : b.priority,
      sourceOrder: Array.isArray(o.sourceOrder) && o.sourceOrder.length > 0 ? [...o.sourceOrder] : [...b.sourceOrder],
      phases: Array.isArray(o.phases) && o.phases.length > 0 ? [...o.phases] : [...b.phases],
      requiresVerification: typeof o.requiresVerification === 'boolean' ? o.requiresVerification : b.requiresVerification,
      maxGateRejects: typeof o.maxGateRejects === 'number' && o.maxGateRejects >= 0 ? Math.floor(o.maxGateRejects) : b.maxGateRejects,
      firstMove: typeof o.firstMove === 'string' && o.firstMove.trim() ? o.firstMove.trim() : b.firstMove,
      dodRule: typeof o.dodRule === 'string' && o.dodRule.trim() ? o.dodRule.trim() : b.dodRule,
    };
  }
  return out;
}

export function resolveMethodologyRulesPath(): string {
  const userPath = path.join(PATHS.userHome, 'config', 'methodology-rules.json');
  if (!isTestEnvironment() && fs.existsSync(userPath)) {
    return userPath;
  }
  return path.join(PATHS.config.root, 'methodology-rules.json');
}

export function normalizeMethodologyRules(raw: unknown): MethodologyRules {
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, any>) : {};
  const templateMap: Record<string, TaskArchetype> = { ...DEFAULT_METHODOLOGY_RULES.templateArchetypeMap };
  if (obj.templateArchetypeMap && typeof obj.templateArchetypeMap === 'object' && !Array.isArray(obj.templateArchetypeMap)) {
    for (const [k, v] of Object.entries(obj.templateArchetypeMap)) {
      if (isForbiddenDynamicKey(k)) continue;
      const arch = String(v).trim() as TaskArchetype;
      if (VALID_ARCHETYPES.includes(arch)) {
        templateMap[k] = arch;
      }
    }
  }

  const rawSignals = obj.signalOverrides;
  let signalOverrides: Record<string, Record<string, string[]>> | undefined;
  if (rawSignals && typeof rawSignals === 'object' && !Array.isArray(rawSignals)) {
    signalOverrides = {};
    for (const [cat, targetMap] of Object.entries(rawSignals)) {
      if (isForbiddenDynamicKey(cat) || !targetMap || typeof targetMap !== 'object' || Array.isArray(targetMap)) continue;
      signalOverrides[cat] = mergeStringArrayMap({}, targetMap);
    }
  }

  return {
    version: typeof obj.version === 'string' && obj.version.trim() ? obj.version.trim() : DEFAULT_METHODOLOGY_RULES.version,
    precedenceLadder: Array.isArray(obj.precedenceLadder) && obj.precedenceLadder.length > 0
      ? obj.precedenceLadder.map((s: any) => ({
          level: s.level,
          name: String(s.name || ''),
          rule: String(s.rule || ''),
        }))
      : DEFAULT_METHODOLOGY_RULES.precedenceLadder.map((s) => ({ ...s })),
    archetypes: mergeArchetypes(DEFAULT_METHODOLOGY_RULES.archetypes, obj.archetypes),
    templateArchetypeMap: templateMap,
    evidence: {
      mutatingTools: mergeStringArrayMap(DEFAULT_METHODOLOGY_RULES.evidence.mutatingTools, obj.evidence?.mutatingTools),
      docOnlyExtensions: Array.isArray(obj.evidence?.docOnlyExtensions) && obj.evidence.docOnlyExtensions.length > 0
        ? obj.evidence.docOnlyExtensions.map((e: any) => String(e).toLowerCase().trim()).filter(Boolean)
        : [...DEFAULT_METHODOLOGY_RULES.evidence.docOnlyExtensions],
      readbackVerifyTools: mergeStringArrayMap(DEFAULT_METHODOLOGY_RULES.evidence.readbackVerifyTools, obj.evidence?.readbackVerifyTools),
    },
    closedLoop: {
      ...DEFAULT_METHODOLOGY_RULES.closedLoop,
      ...(obj.closedLoop && typeof obj.closedLoop === 'object' ? {
        domainRecallOnRepeatedErrorCount:
          typeof obj.closedLoop.domainRecallOnRepeatedErrorCount === 'number' && obj.closedLoop.domainRecallOnRepeatedErrorCount >= 1
            ? Math.floor(obj.closedLoop.domainRecallOnRepeatedErrorCount)
            : DEFAULT_METHODOLOGY_RULES.closedLoop.domainRecallOnRepeatedErrorCount,
        maxPivotsPerTurn:
          typeof obj.closedLoop.maxPivotsPerTurn === 'number' && obj.closedLoop.maxPivotsPerTurn >= 0
            ? Math.floor(obj.closedLoop.maxPivotsPerTurn)
            : DEFAULT_METHODOLOGY_RULES.closedLoop.maxPivotsPerTurn,
        highPressureParallelCap:
          typeof obj.closedLoop.highPressureParallelCap === 'number' && obj.closedLoop.highPressureParallelCap >= 1
            ? Math.floor(obj.closedLoop.highPressureParallelCap)
            : DEFAULT_METHODOLOGY_RULES.closedLoop.highPressureParallelCap,
      } : {}),
    },
    ...(signalOverrides ? { signalOverrides } : {}),
  };
}

let cachedRules: { path: string; mtimeMs: number; rules: MethodologyRules } | null = null;

export function loadMethodologyRules(customPath?: string): MethodologyRules {
  const targetPath = customPath || resolveMethodologyRulesPath();
  try {
    const stat = fs.statSync(targetPath);
    if (cachedRules && cachedRules.path === targetPath && cachedRules.mtimeMs === stat.mtimeMs) {
      return cachedRules.rules;
    }
    const raw = JSON.parse(fs.readFileSync(targetPath, 'utf8'));
    const normalized = normalizeMethodologyRules(raw);
    cachedRules = { path: targetPath, mtimeMs: stat.mtimeMs, rules: normalized };
    return normalized;
  } catch {
    return normalizeMethodologyRules(DEFAULT_METHODOLOGY_RULES);
  }
}

export function clearMethodologyRulesCache(): void {
  cachedRules = null;
}

/**
 * Sync optional user-provided KV signalOverrides from methodology-rules.json into IntentDictionary.
 */
export function syncMethodologySignalOverrides(
  rules: MethodologyRules,
  dictionary: IntentDictionary
): number {
  if (!rules.signalOverrides) return 0;
  let count = 0;
  for (const [category, targetMap] of Object.entries(rules.signalOverrides)) {
    if (isForbiddenDynamicKey(category)) continue;
    for (const [targetKey, keywords] of Object.entries(targetMap)) {
      if (isForbiddenDynamicKey(targetKey) || !Array.isArray(keywords)) continue;
      for (const kw of keywords) {
        const clean = String(kw || '').trim();
        if (!clean) continue;
        dictionary.learnOrUpdate(category, targetKey, clean, 1.0, 'user');
        count++;
      }
    }
  }
  return count;
}
