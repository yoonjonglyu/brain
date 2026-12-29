// src/core/methodology/types.ts
// Zone B (Atomic Functional — Pure DTOs & State Machine Contracts for Cognitive Methodology).
// Zero XML formatting and zero upward imports (Invariant #6).

import type { FatigueLevel, FatigueRecommendation } from '../engine/fatigue-monitor.js';
import type { HostPressureLevel } from '../../infra/telemetry/types.js';

export type TaskArchetype =
  | 'direct'
  | 'investigate'
  | 'debug'
  | 'implement'
  | 'refactor'
  | 'design';

export type PrecedenceLevel = 'L0' | 'L1' | 'L2' | 'L3' | 'L4' | 'L5';

export type MethodologyPhase =
  | 'CLASSIFY'
  | 'DIRECT_ANSWER'
  | 'GROUND'
  | 'HYPOTHESIZE'
  | 'ACT'
  | 'VERIFY'
  | 'DIAGNOSE'
  | 'DELIVER'
  | 'ESCALATE';

export interface PrecedenceStepRule {
  level: PrecedenceLevel;
  name: string;
  rule: string;
}

export interface ArchetypePlaybookRule {
  priority: number;
  sourceOrder: PrecedenceLevel[];
  phases: MethodologyPhase[];
  requiresVerification: boolean;
  maxGateRejects: number;
  firstMove: string;
  dodRule: string;
}

export interface MethodologyEvidenceRules {
  /** Skill namespace -> allowed tool name prefixes ('*' matches all tools in namespace). */
  mutatingTools: Record<string, string[]>;
  /** Extensions considered documentation-only (allow readback verification). */
  docOnlyExtensions: string[];
  /** Skill namespace -> tool name prefixes eligible as doc-only readback verification. */
  readbackVerifyTools: Record<string, string[]>;
}

export interface MethodologyClosedLoopRules {
  elevatedFatigueLevel: FatigueLevel;
  pivotFatigueLevel: FatigueLevel;
  escalateFatigueLevel: FatigueLevel;
  domainRecallOnRepeatedErrorCount: number;
  maxPivotsPerTurn: number;
  highPressureParallelCap: number;
}

export interface MethodologyRules {
  version: string;
  precedenceLadder: PrecedenceStepRule[];
  archetypes: Record<TaskArchetype, ArchetypePlaybookRule>;
  templateArchetypeMap: Record<string, TaskArchetype>;
  evidence: MethodologyEvidenceRules;
  closedLoop: MethodologyClosedLoopRules;
  /** Optional user-defined Key-Value signal overrides synced into IntentDictionary (source='user'). */
  signalOverrides?: Record<string, Record<string, string[]>>;
}

export interface MethodologyState {
  archetype: TaskArchetype;
  phase: MethodologyPhase;
  sourceOrder: PrecedenceLevel[];
  turnStartedAt: string;
  mutationsCount: number;
  touchedFiles: string[];
  verificationPassed: boolean;
  verificationBlocked: boolean;
  verificationNotes: string[];
  gateRejects: number;
  gateOutcome: GateOutcome;
  pivots: number;
  domainLessonTriggered: boolean;
  lastReflexAction: ReflexAction;
}

export interface MethodologyDirectiveDto {
  archetype: TaskArchetype;
  phase: MethodologyPhase;
  sourceOrder: PrecedenceLevel[];
  firstMove: string;
  phaseRule: string;
  dodRule?: string;
  reflexNote?: string;
  compact?: boolean;
}

export interface TurnEvidenceSummary {
  totalCalls: number;
  mutationsCount: number;
  touchedFiles: string[];
  lastMutationIndex: number;
  verificationPassed: boolean;
  verificationBlocked: boolean;
  verificationNotes: string[];
}

export type GateOutcome =
  | 'pending'
  | 'not_applicable'
  | 'verified'
  | 'honest_unverified'
  | 'rejected'
  | 'unverified_after_retry';

export interface GateDecision {
  decision: 'allow' | 'reject_for_verification';
  outcome: GateOutcome;
  reason: string;
  touchedFiles: string[];
  suggestedCheck?: string;
}

export type ReflexAction = 'none' | 'refocus' | 'pivot' | 'escalate';

export interface ClosedLoopReflexDecision {
  action: ReflexAction;
  nextPhase?: MethodologyPhase;
  incrementPivots: boolean;
  reflexNote?: string;
  parallelCap?: number;
  triggerDomainLesson: boolean;
  escalationReasons: string[];
  fatigueLevel: FatigueLevel;
  fatigueRecommendation: FatigueRecommendation;
  hostPressureLevel: HostPressureLevel;
}

export interface MethodologyRuntimeSummary {
  archetype: TaskArchetype;
  phase: MethodologyPhase;
  mutationsCount: number;
  verificationPassed: boolean;
  gateOutcome: GateOutcome;
  pivots: number;
  updatedAt: string;
}
