// src/core/methodology/gate.ts
// Zone B (Atomic Functional): Deterministic CompletionGate & Closed-Loop Bio-Reflex evaluator.
// Reuses existing tool_executions.db + IntentDictionary KV data (no duplicate EvidenceLedger DB, no hardcoded regexes).

import path from 'path';
import intentDictionary, { type IntentDictionary } from '../intent/intent-dictionary.js';
import toolExecutionJournal, { type ToolExecutionRecord } from '../../infra/tool-execution-journal.js';
import { hasOwn } from '../../kernel/safe-identifiers.js';
import type { FatigueSnapshot } from '../engine/fatigue-monitor.js';
import type { ProprioceptionSnapshot } from '../../infra/telemetry/types.js';
import { METHODOLOGY_VERIFICATION_CATEGORY } from './classifier.js';
import { loadMethodologyRules } from './rules-loader.js';
import type {
  ClosedLoopReflexDecision,
  GateDecision,
  MethodologyRules,
  MethodologyRuntimeSummary,
  MethodologyState,
  TurnEvidenceSummary,
} from './types.js';

function matchesPrefixRule(skill: string, skillName: string, ruleMap: Record<string, string[]>): boolean {
  if (!hasOwn(ruleMap, skill)) return false;
  const prefixes = ruleMap[skill];
  if (!Array.isArray(prefixes) || prefixes.length === 0) return false;
  const lowerFn = skillName.toLowerCase();
  return prefixes.some((p) => {
    const clean = String(p).toLowerCase().trim();
    return clean === '*' || lowerFn.startsWith(clean);
  });
}

function extractCommandFromArgsPreview(argsPreview: string): string {
  const raw = String(argsPreview || '').trim();
  if (!raw) return '';
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw);
      if (typeof parsed?.command === 'string') return parsed.command;
      if (typeof parsed?.cmd === 'string') return parsed.cmd;
    } catch {
      return raw;
    }
  }
  return raw;
}

export function isMutatingToolRecord(
  rec: Pick<ToolExecutionRecord, 'skill' | 'skillName' | 'touchedFiles' | 'argsPreview'>,
  rules: MethodologyRules,
  isReadOnlyShellFn?: (cmd: string) => boolean
): boolean {
  if (Array.isArray(rec.touchedFiles) && rec.touchedFiles.length > 0) return true;
  if (matchesPrefixRule(rec.skill, rec.skillName, rules.evidence.mutatingTools)) return true;
  if (rec.skill === 'shell' && rec.skillName === 'executeCommandAsync') {
    const cmd = extractCommandFromArgsPreview(rec.argsPreview);
    if (!cmd) return false;
    return isReadOnlyShellFn ? !isReadOnlyShellFn(cmd) : false;
  }
  return false;
}

function isDocOnlyFiles(files: string[], rules: MethodologyRules): boolean {
  if (files.length === 0) return false;
  const allowedExts = new Set(rules.evidence.docOnlyExtensions.map((e) => e.toLowerCase()));
  return files.every((f) => allowedExts.has(path.extname(f).toLowerCase()));
}

export function isVerificationToolRecord(
  rec: Pick<ToolExecutionRecord, 'skill' | 'skillName' | 'status' | 'exitCode' | 'argsPreview'>,
  touchedFiles: string[],
  dictionary: IntentDictionary,
  rules: MethodologyRules
): boolean {
  if (rec.status !== 'succeeded') return false;

  if (rec.skill === 'shell' && rec.skillName === 'executeCommandAsync') {
    if (rec.exitCode !== null && rec.exitCode !== 0) return false;
    const cmd = extractCommandFromArgsPreview(rec.argsPreview);
    if (!cmd) return false;
    const match = dictionary.lookupMultiple(METHODOLOGY_VERIFICATION_CATEGORY, cmd);
    return match.targetKeys.includes('verify_command');
  }

  if (isDocOnlyFiles(touchedFiles, rules)) {
    return matchesPrefixRule(rec.skill, rec.skillName, rules.evidence.readbackVerifyTools);
  }

  return false;
}

export function collectTurnEvidence(options: {
  sessionId: string;
  turnStartedAt: string;
  records?: ToolExecutionRecord[];
  dictionary?: IntentDictionary;
  rules?: MethodologyRules;
  isReadOnlyShellFn?: (cmd: string) => boolean;
}): TurnEvidenceSummary {
  const rules = options.rules || loadMethodologyRules();
  const dictionary = options.dictionary || intentDictionary;
  const rawRecords = options.records
    ? [...options.records]
    : toolExecutionJournal.listBySession(options.sessionId, 60).reverse();

  const turnRecords = rawRecords.filter(
    (r) => !options.turnStartedAt || r.createdAt >= options.turnStartedAt
  );

  const touchedSet = new Set<string>();
  const verificationNotes: string[] = [];
  let mutationsCount = 0;
  let lastMutationIndex = -1;
  let verificationBlocked = false;

  for (let i = 0; i < turnRecords.length; i++) {
    const rec = turnRecords[i];
    if (rec.status === 'blocked' || rec.status === 'rejected') {
      verificationBlocked = true;
      if (rec.policyDecision) {
        verificationNotes.push(`blocked:${rec.policyDecision}`);
      }
      continue;
    }
    if (rec.status === 'succeeded' && isMutatingToolRecord(rec, rules, options.isReadOnlyShellFn)) {
      mutationsCount++;
      lastMutationIndex = i;
      for (const f of rec.touchedFiles || []) {
        if (f) touchedSet.add(f);
      }
    }
  }

  const touchedFiles = Array.from(touchedSet);
  let verificationPassed = false;
  if (lastMutationIndex >= 0) {
    for (let i = lastMutationIndex + 1; i < turnRecords.length; i++) {
      const rec = turnRecords[i];
      if (isVerificationToolRecord(rec, touchedFiles, dictionary, rules)) {
        verificationPassed = true;
        verificationNotes.push(`${rec.skill}.${rec.skillName}`);
        break;
      }
    }
  }

  return {
    totalCalls: turnRecords.length,
    mutationsCount,
    touchedFiles,
    lastMutationIndex,
    verificationPassed,
    verificationBlocked,
    verificationNotes,
  };
}

export function evaluateCompletionGate(
  state: MethodologyState,
  evidence: TurnEvidenceSummary,
  finalOutputText: string,
  options: {
    isConversational?: boolean;
    isPersona?: boolean;
    isUnattendedDoll?: boolean;
    dictionary?: IntentDictionary;
    rules?: MethodologyRules;
  } = {}
): GateDecision {
  if (options.isConversational || options.isPersona || options.isUnattendedDoll) {
    return {
      decision: 'allow',
      outcome: 'not_applicable',
      reason: 'Conversational/persona/unattended turn bypasses CompletionGate.',
      touchedFiles: [],
    };
  }

  if (evidence.mutationsCount === 0) {
    return {
      decision: 'allow',
      outcome: 'not_applicable',
      reason: 'No mutating tool calls succeeded in this turn.',
      touchedFiles: [],
    };
  }

  if (evidence.verificationPassed) {
    return {
      decision: 'allow',
      outcome: 'verified',
      reason: `Post-mutation verification passed (${evidence.verificationNotes.join(', ')}).`,
      touchedFiles: evidence.touchedFiles,
    };
  }

  const dictionary = options.dictionary || intentDictionary;
  const rules = options.rules || loadMethodologyRules();
  const honestCheck = dictionary.lookupMultiple(METHODOLOGY_VERIFICATION_CATEGORY, String(finalOutputText || ''));
  const isHonestUnverified = honestCheck.targetKeys.includes('honest_unverified');

  if (evidence.verificationBlocked && isHonestUnverified) {
    return {
      decision: 'allow',
      outcome: 'honest_unverified',
      reason: 'Verification was blocked by policy/environment and response honestly reports unverified status.',
      touchedFiles: evidence.touchedFiles,
    };
  }

  const playbook = rules.archetypes[state.archetype] || rules.archetypes.investigate;
  const maxRejects = playbook.maxGateRejects ?? 1;
  if (state.gateRejects >= maxRejects) {
    return {
      decision: 'allow',
      outcome: 'unverified_after_retry',
      reason: `Allowed after ${state.gateRejects} verification bounce(s) without post-mutation verification evidence.`,
      touchedFiles: evidence.touchedFiles,
    };
  }

  const fileList = evidence.touchedFiles.length > 0 ? evidence.touchedFiles.slice(0, 5).join(', ') : 'workspace state';
  const suggestedCheck = isDocOnlyFiles(evidence.touchedFiles, rules)
    ? 'Re-read the modified document or check git diff.'
    : 'Run relevant tests, typecheck, or build command (or state unverified scope and local command if blocked).';

  return {
    decision: 'reject_for_verification',
    outcome: 'rejected',
    reason: `Mutation detected (${fileList}) with no post-mutation verification recorded in tool_executions.db.`,
    touchedFiles: evidence.touchedFiles,
    suggestedCheck,
  };
}

export function advanceMethodologyAfterTools(
  state: MethodologyState,
  batchMeta: { mutatingSuccess?: boolean; failed?: boolean; touchedFiles?: string[]; verified?: boolean }
): MethodologyState {
  if (batchMeta.mutatingSuccess) {
    state.mutationsCount += 1;
    state.verificationPassed = false;
    state.phase = 'ACT';
    if (Array.isArray(batchMeta.touchedFiles)) {
      const merged = new Set([...state.touchedFiles, ...batchMeta.touchedFiles.filter(Boolean)]);
      state.touchedFiles = Array.from(merged);
    }
  } else if (batchMeta.verified && state.mutationsCount > 0) {
    state.verificationPassed = true;
    state.phase = 'VERIFY';
  } else if (batchMeta.failed && state.phase === 'ACT') {
    state.phase = 'DIAGNOSE';
  }
  return state;
}

export function evaluateClosedLoopReflex(
  state: MethodologyState,
  fatigue: FatigueSnapshot,
  host: ProprioceptionSnapshot,
  rules: MethodologyRules = loadMethodologyRules()
): ClosedLoopReflexDecision {
  const notes: string[] = [];
  let action: ClosedLoopReflexDecision['action'] = 'none';
  let nextPhase: ClosedLoopReflexDecision['nextPhase'];
  let incrementPivots = false;
  let parallelCap: number | undefined;
  let triggerDomainLesson = false;

  if (
    fatigue.level === rules.closedLoop.escalateFatigueLevel ||
    (fatigue.level === rules.closedLoop.pivotFatigueLevel && state.pivots >= rules.closedLoop.maxPivotsPerTurn)
  ) {
    action = 'escalate';
    nextPhase = 'ESCALATE';
    notes.push('Fatigue critical: stop retrying and escalate verified facts, blockers, and options to the user.');
  } else if (fatigue.level === rules.closedLoop.pivotFatigueLevel) {
    action = 'pivot';
    nextPhase = 'DIAGNOSE';
    incrementPivots = true;
    notes.push('Fatigue elevated to pivot threshold: discard the current hypothesis and try a distinct strategy/tool path.');
  } else if (fatigue.level === rules.closedLoop.elevatedFatigueLevel) {
    action = 'refocus';
    notes.push('Repeated friction detected: re-check L1 primary files/errors and L2 domain lessons before retrying.');
  }

  if (host.pressureLevel === 'high' || host.pressureLevel === 'critical') {
    parallelCap = rules.closedLoop.highPressureParallelCap;
    notes.push(`Host pressure is ${host.pressureLevel}: limit parallel calls to ${parallelCap} and prefer targeted verification.`);
  }

  if (
    fatigue.repeatedErrorCategory &&
    fatigue.repeatedErrorCategory.count >= rules.closedLoop.domainRecallOnRepeatedErrorCount &&
    !state.domainLessonTriggered
  ) {
    triggerDomainLesson = true;
  }

  return {
    action,
    nextPhase,
    incrementPivots,
    reflexNote: notes.length > 0 ? notes.join(' ') : undefined,
    parallelCap,
    triggerDomainLesson,
    escalationReasons: [...(fatigue.reasons || [])],
    fatigueLevel: fatigue.level,
    fatigueRecommendation: fatigue.recommendation,
    hostPressureLevel: host.pressureLevel,
  };
}

export function buildMethodologyRuntimeSummary(state: MethodologyState): MethodologyRuntimeSummary {
  return {
    archetype: state.archetype,
    phase: state.phase,
    mutationsCount: state.mutationsCount,
    verificationPassed: state.verificationPassed,
    gateOutcome: state.gateOutcome,
    pivots: state.pivots,
    updatedAt: new Date().toISOString(),
  };
}
