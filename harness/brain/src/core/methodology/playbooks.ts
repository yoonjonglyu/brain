// src/core/methodology/playbooks.ts
// Zone B (Atomic Functional): Pure MethodologyState factory and directive DTO generator.
// Emits structured DTOs only (zero XML strings — Invariant #6).

import { loadMethodologyRules } from './rules-loader.js';
import type {
  MethodologyDirectiveDto,
  MethodologyPhase,
  MethodologyRules,
  MethodologyState,
  TaskArchetype,
} from './types.js';

export function createInitialMethodologyState(
  archetype: TaskArchetype,
  options: { turnStartedAt?: string; rules?: MethodologyRules } = {}
): MethodologyState {
  const rules = options.rules || loadMethodologyRules();
  const playbook = rules.archetypes[archetype] || rules.archetypes.investigate;
  const initialPhase: MethodologyPhase = archetype === 'direct' ? 'DIRECT_ANSWER' : (playbook.phases[0] || 'GROUND');

  return {
    archetype,
    phase: initialPhase,
    sourceOrder: [...playbook.sourceOrder],
    turnStartedAt: options.turnStartedAt || new Date().toISOString(),
    mutationsCount: 0,
    touchedFiles: [],
    verificationPassed: false,
    verificationBlocked: false,
    verificationNotes: [],
    gateRejects: 0,
    gateOutcome: 'pending',
    pivots: 0,
    domainLessonTriggered: false,
    lastReflexAction: 'none',
  };
}

function buildPhaseRule(phase: MethodologyPhase, state: MethodologyState): string {
  switch (phase) {
    case 'DIRECT_ANSWER':
      return 'Respond directly with zero unnecessary tool calls.';
    case 'GROUND':
      return `Follow precedence ${state.sourceOrder.join(' > ')}; batch independent reads in parallel.`;
    case 'HYPOTHESIZE':
      return 'Isolate root cause or contract boundaries before mutating files.';
    case 'ACT':
      return 'Apply minimal, targeted changes in dependency order.';
    case 'VERIFY':
      return 'Run a real verification check (test, typecheck, build, or doc readback) after the latest edit.';
    case 'DIAGNOSE':
      return 'Current hypothesis stalled; discard it and switch strategy or tool path.';
    case 'ESCALATE':
      return 'Stop looping and summarize verified facts, blockers, and options for the user.';
    case 'DELIVER':
    default:
      return 'Deliver concisely grounded in verified tool/file evidence.';
  }
}

/**
 * Generates a compact structured MethodologyDirectiveDto for PromptBook <user_request><directives>.
 * Returns null for normal `direct` turns (zero token overhead on simple Q&A).
 */
export function buildMethodologyDirective(
  state: MethodologyState,
  options: {
    iteration?: number;
    compactMode?: boolean;
    reflexNote?: string;
    rules?: MethodologyRules;
  } = {}
): MethodologyDirectiveDto | null {
  const iteration = options.iteration || 0;
  const reflexNote = typeof options.reflexNote === 'string' && options.reflexNote.trim()
    ? options.reflexNote.trim()
    : undefined;

  if (state.archetype === 'direct' && !reflexNote) {
    return null;
  }

  const rules = options.rules || loadMethodologyRules();
  const playbook = rules.archetypes[state.archetype] || rules.archetypes.investigate;

  if (iteration > 0) {
    // Compact continuation delta (Invariant #3 Pull-First budget discipline)
    return {
      archetype: state.archetype,
      phase: state.phase,
      sourceOrder: [...state.sourceOrder],
      firstMove: '',
      phaseRule: buildPhaseRule(state.phase, state),
      ...(state.mutationsCount > 0 ? { dodRule: playbook.dodRule } : {}),
      ...(reflexNote ? { reflexNote } : {}),
      compact: true,
    };
  }

  return {
    archetype: state.archetype,
    phase: state.phase,
    sourceOrder: [...state.sourceOrder],
    firstMove: playbook.firstMove,
    phaseRule: buildPhaseRule(state.phase, state),
    ...(options.compactMode ? {} : { dodRule: playbook.dodRule }),
    ...(reflexNote ? { reflexNote } : {}),
    compact: false,
  };
}
