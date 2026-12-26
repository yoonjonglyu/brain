// src/core/engine/tool-guardrail-evaluator.ts
// Zone B (Atomic Functional): Deterministic tool-loop, polling, and consecutive-failure guardrail tracker evaluator.

import type { ToolCallParsed } from '../../protocol/parser.js';
import type { ToolGuardrailTracker } from './types.js';
import { isMutatingToolCall, isPollingToolCall } from './tool-dispatch-helpers.js';

export interface ToolOutcomeGuardrailUpdate {
  allBatchSucceeded: boolean;
  batchHasMutation: boolean;
  duplicateWarningNote: string;
  pollingCircuitTriggered: boolean;
  pollingTaskId: string;
}

export function evaluateSingleToolOutcome(
  tracker: ToolGuardrailTracker,
  tc: ToolCallParsed,
  toolResult: any,
  batchNonPollingSigs: string[],
  maxPollingStreak: number
): {
  failed: boolean;
  mutatingSuccess: boolean;
  duplicateWarningNote: string;
  pollingCircuitTriggered: boolean;
  pollingTaskId: string;
} {
  const currentSig = `${tc.skill}.${tc.skillName}:${JSON.stringify(tc.args || {})}`;
  const toolKey = `${tc.skill}.${tc.skillName}`;
  const isPollingCall = isPollingToolCall(tc);

  let failed = false;
  let mutatingSuccess = false;
  let duplicateWarningNote = '';
  let pollingCircuitTriggered = false;
  let pollingTaskId = 'unknown';

  if (!toolResult.success) {
    failed = true;
    tracker.lastSuccessSignature = '';
    tracker.identicalSuccessStreak = 0;
    if (!toolResult.skipped) {
      if (tracker.lastSignature === currentSig) {
        tracker.failureStreak++;
      } else {
        tracker.lastSignature = currentSig;
        tracker.failureStreak = 1;
      }
      if (tracker.lastToolName === toolKey) {
        tracker.toolNameFailureStreak = (tracker.toolNameFailureStreak || 0) + 1;
      } else {
        tracker.lastToolName = toolKey;
        tracker.toolNameFailureStreak = 1;
      }
    }
  } else {
    tracker.failureStreak = 0;
    tracker.lastSignature = '';
    tracker.toolNameFailureStreak = 0;
    tracker.lastToolName = '';

    if (!isPollingCall) {
      batchNonPollingSigs.push(currentSig);
      if (isMutatingToolCall(tc)) {
        mutatingSuccess = true;
      }
      if (tracker.lastSuccessSignature === currentSig) {
        tracker.identicalSuccessStreak = (tracker.identicalSuccessStreak || 1) + 1;
        if (tracker.identicalSuccessStreak === 2) {
          duplicateWarningNote =
            `DUPLICATE CALL DETECTED: ${toolKey} was just executed with identical arguments and ALREADY SUCCEEDED. Do NOT invoke it again — output <final_response> now or perform a different next step.`;
        }
      } else {
        tracker.lastSuccessSignature = currentSig;
        tracker.identicalSuccessStreak = 1;
      }
    }
  }

  if (isPollingCall) {
    const isStillRunning =
      toolResult.output &&
      (toolResult.output.includes('"status": "running"') || toolResult.output.includes('"status":"running"'));
    if (isStillRunning) {
      tracker.pollingCount = (tracker.pollingCount || 0) + 1;
      if (tracker.pollingCount >= maxPollingStreak) {
        pollingCircuitTriggered = true;
        pollingTaskId = tc.args?.taskId || 'unknown';
      }
    } else {
      tracker.pollingCount = 0;
    }
  }

  return {
    failed,
    mutatingSuccess,
    duplicateWarningNote,
    pollingCircuitTriggered,
    pollingTaskId,
  };
}

export interface BatchRepeatEvaluation {
  duplicateWarningNote: string;
  stopKind: 'none' | 'mutating_repeat' | 'readonly_loop';
  loopSig: string;
}

export function evaluateBatchRepeatGuardrail(
  tracker: ToolGuardrailTracker,
  allBatchSucceeded: boolean,
  batchHasMutation: boolean,
  batchNonPollingSigs: string[],
  existingDuplicateWarningNote: string
): BatchRepeatEvaluation {
  let duplicateWarningNote = existingDuplicateWarningNote;

  if (allBatchSucceeded && batchHasMutation) {
    tracker.successSignatureCounts = {};
    tracker.batchSuccessSignature = '';
    tracker.batchSuccessStreak = 0;
  } else if (allBatchSucceeded && batchNonPollingSigs.length > 0 && !batchHasMutation) {
    const counts = (tracker.successSignatureCounts = tracker.successSignatureCounts || {});
    let maxSigCount = 0;
    for (const sig of batchNonPollingSigs) {
      counts[sig] = (counts[sig] || 0) + 1;
      if (counts[sig] > maxSigCount) maxSigCount = counts[sig];
    }
    const batchSig = [...batchNonPollingSigs].sort().join('||');
    if (tracker.batchSuccessSignature === batchSig) {
      tracker.batchSuccessStreak = (tracker.batchSuccessStreak || 1) + 1;
    } else {
      tracker.batchSuccessSignature = batchSig;
      tracker.batchSuccessStreak = 1;
    }
    if (!duplicateWarningNote && ((tracker.batchSuccessStreak || 0) === 2 || maxSigCount === 2)) {
      duplicateWarningNote =
        'DUPLICATE CALL DETECTED: You already executed the exact same read/query call(s) and received their full results. Do NOT re-read unchanged files — proceed directly to editing/writing or output <final_response>.';
    }
  }

  const maxReadRepeatCount = Object.values(tracker.successSignatureCounts || {}).reduce(
    (acc, n) => Math.max(acc, Number(n) || 0),
    0
  );

  const isRepeatStop =
    (tracker.identicalSuccessStreak || 0) >= 3 ||
    (tracker.batchSuccessStreak || 0) >= 3 ||
    maxReadRepeatCount >= 3;

  if (!isRepeatStop) {
    return { duplicateWarningNote, stopKind: 'none', loopSig: '' };
  }

  const loopSig =
    tracker.batchSuccessSignature ||
    tracker.lastSuccessSignature ||
    'duplicate_tool_loop';

  if (batchHasMutation && (tracker.identicalSuccessStreak || 0) >= 3) {
    return { duplicateWarningNote, stopKind: 'mutating_repeat', loopSig };
  }
  return { duplicateWarningNote, stopKind: 'readonly_loop', loopSig };
}

export function isToolFailureHardStop(tracker: ToolGuardrailTracker, maxFailureStreak: number): boolean {
  return (
    tracker.failureStreak >= maxFailureStreak ||
    (tracker.toolNameFailureStreak || 0) >= maxFailureStreak + 2
  );
}
