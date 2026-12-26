// src/core/engine/types.ts
// Engine & Loop abstractions for Brain Agent Execution

import type { Session, ExecutionStats, EngineResult, TurnInput } from 'types';
import type { AdaptiveEvidence, BasicExecutionConfig } from './adaptive-execution.js';
import type { ToolCallParsed } from '../../protocol/parser.js';

export type ProgressCallback = (evt: {
  type: string;
  message?: string;
  [key: string]: any;
}) => void;

export interface PlanStepParsed {
  id: string;
  description: string;
  goal?: string;
  title?: string;
}

export interface ToolGuardrailTracker {
  lastSignature: string;
  failureStreak: number;
  lastToolName?: string;
  toolNameFailureStreak?: number;
  lastSuccessSignature?: string;
  identicalSuccessStreak?: number;
  batchSuccessSignature?: string;
  batchSuccessStreak?: number;
  successSignatureCounts?: Record<string, number>;
  pollingCount?: number;
  pendingDesktopObservation?: boolean;
  lastDesktopMutationSignature?: string;
}

export interface StepContext {
  session: Session;
  currentInput: TurnInput;
  currentHistory: any[];
  stats: ExecutionStats;
  iteration: number;
  maxIterations: number;
  onProgress: ProgressCallback | null;
  modelOverride: string | null;
  basicExecution?: BasicExecutionConfig;
  originalGoal?: string;
  toolGuardrailTracker: ToolGuardrailTracker;
}

export interface ActionDispatchResult {
  action: 'continue' | 'return' | 'break';
  nextInput?: TurnInput;
  adaptiveEvidence?: AdaptiveEvidence;
  fatigueSignals?: {
    failed: boolean;
    mutatingSuccess: boolean;
    duplicateWarning: boolean;
    errorCategory?: string;
  };
  result?: EngineResult;
}

export type ActionHandler = (
  parsed: any,
  rawOutput: string,
  ctx: StepContext
) => Promise<ActionDispatchResult>;
