// src/core/engine/methodology-loop-bridge.ts
// Zone A thin coordinator helper keeping agent-loop.ts concise (< 700 lines) while sealing
// methodology classification, bio-reflex evaluation, and CompletionGate bounce logic.

import factLedger from '../context/fact-ledger.js';
import intentDictionary from '../intent/intent-dictionary.js';
import { t, withLocale } from '../../infra/i18n/index.js';
import { resolveSessionLocale } from '../../infra/i18n/session-locale.js';
import {
  advanceMethodologyAfterTools,
  buildMethodologyDirective,
  buildMethodologyRuntimeSummary,
  classifyTaskArchetype,
  collectTurnEvidence,
  createInitialMethodologyState,
  evaluateClosedLoopReflex,
  evaluateCompletionGate,
  loadMethodologyRules,
  METHODOLOGY_VERIFICATION_CATEGORY,
  type MethodologyDirectiveDto,
  type MethodologyRules,
  type MethodologyState,
} from '../methodology/index.js';
import type { FatigueSnapshot } from './fatigue-monitor.js';
import type { ProprioceptionSnapshot } from '../../infra/telemetry/types.js';
import type { EngineResult, ExecutionStats, Session, TurnFeedbackPayload, TurnInput } from 'types';

export interface TurnMethodologySession {
  enabled: boolean;
  rules: MethodologyRules;
  state: MethodologyState;
  isPersona: boolean;
  isConversational: boolean;
  isUnattendedDoll: boolean;
}

export function initTurnMethodology(
  session: Session,
  input: TurnInput,
  originalGoal: string | undefined,
  enabled: boolean
): TurnMethodologySession {
  const rules = loadMethodologyRules();
  const roleId = session.profile?.profileId || session.context?.role || 'developer';
  const isPersona = Boolean(session.profile?.character || roleId.startsWith('character-') || session.profile?.category === 'persona');
  const isConversational = Boolean(isPersona || session.profile?.isConversational || roleId === 'chat');
  const isUnattendedDoll = session.context?.unattendedDoll === true;
  const plainGoalText = typeof input === 'string' ? input : (originalGoal || '');
  const archetype = classifyTaskArchetype(
    {
      text: plainGoalText,
      tier: isConversational ? 0 : 1,
      isPersona,
      isConversational,
      templateId: session.context?.template || '',
    },
    { rules }
  );
  return {
    enabled,
    rules,
    state: createInitialMethodologyState(archetype, { rules }),
    isPersona,
    isConversational,
    isUnattendedDoll,
  };
}

function formatLocalizedFatigueReasons(fatigue: FatigueSnapshot): string[] {
  const out: string[] = [];
  if (fatigue.totalFailures > 0) {
    out.push(
      t('engine.fatigue.reason.toolFailures', {
        failed: fatigue.totalFailures,
        total: fatigue.totalSteps,
        pct: Math.round(fatigue.failureRate * 100),
      })
    );
  }
  if (fatigue.repeatedErrorCategory) {
    out.push(
      t('engine.fatigue.reason.repeatedError', {
        category: fatigue.repeatedErrorCategory.category,
        count: fatigue.repeatedErrorCategory.count,
      })
    );
  }
  if (fatigue.compactionEvents > 0) {
    out.push(t('engine.fatigue.reason.compactions', { count: fatigue.compactionEvents }));
  }
  if (fatigue.xmlRetries > 0) {
    out.push(t('engine.fatigue.reason.xmlRetries', { count: fatigue.xmlRetries }));
  }
  if (fatigue.securityBreaches > 0) {
    out.push(t('engine.fatigue.reason.securityBreaches', { count: fatigue.securityBreaches }));
  }
  if (fatigue.duplicateWarnings > 0) {
    out.push(t('engine.fatigue.reason.duplicateWarnings', { count: fatigue.duplicateWarnings }));
  }
  return out.length > 0 ? out : fatigue.reasons;
}

export function evaluateStepMethodology(
  ctx: TurnMethodologySession,
  session: Session,
  iteration: number,
  fatigue: FatigueSnapshot,
  host: ProprioceptionSnapshot,
  stats: ExecutionStats,
  history: any[],
  inActiveGuardrailRetry: boolean = false,
  turnHasPain: boolean = true
): {
  directive: MethodologyDirectiveDto | null;
  pullDomainLessons: boolean;
  escalationResult?: EngineResult;
} {
  if (!ctx.enabled || ctx.isConversational || ctx.isUnattendedDoll) {
    return { directive: null, pullDomainLessons: false };
  }
  const reflex = evaluateClosedLoopReflex(ctx.state, fatigue, host, ctx.rules);
  if (iteration > 0 && reflex.action === 'escalate' && !inActiveGuardrailRetry && turnHasPain) {
    ctx.state.phase = 'ESCALATE';
    ctx.state.lastReflexAction = 'escalate';
    const ledgerSnap = factLedger.getSnapshot(session);
    const verifiedLines = ledgerSnap?.actions?.slice(-3).map((a) => `• ${a.tool} (${a.ok ? 'ok' : 'fail'}): ${a.summary}`).join('\n') || '';
    const output = withLocale(resolveSessionLocale(session), () => {
      const levelLabel = t(`engine.fatigue.level.${reflex.fatigueLevel}`);
      const reasonLines = formatLocalizedFatigueReasons(fatigue).map((r) => `• ${r}`).join('\n');
      return (
        `${t('engine.escalation.l5Header')}\n` +
        `${t('engine.escalation.paused', { level: levelLabel })}\n\n` +
        `${reasonLines ? `${t('engine.escalation.signals')}\n${reasonLines}\n\n` : ''}` +
        `${verifiedLines ? `${t('engine.escalation.verified')}\n${verifiedLines}\n\n` : ''}` +
        t('engine.escalation.options')
      );
    });
    return {
      directive: null,
      pullDomainLessons: false,
      escalationResult: {
        output,
        stats,
        history,
        isLoopBreaker: true,
      },
    };
  }
  if (reflex.nextPhase) ctx.state.phase = reflex.nextPhase;
  if (reflex.incrementPivots) ctx.state.pivots += 1;
  if (reflex.triggerDomainLesson) ctx.state.domainLessonTriggered = true;
  ctx.state.lastReflexAction = reflex.action;

  return {
    directive: buildMethodologyDirective(ctx.state, { iteration, reflexNote: reflex.reflexNote, rules: ctx.rules }),
    pullDomainLessons: reflex.triggerDomainLesson,
  };
}

export function noteToolsInMethodology(
  ctx: TurnMethodologySession,
  signals: { mutatingSuccess?: boolean; failed?: boolean } | undefined
): void {
  if (!ctx.enabled || !signals) return;
  advanceMethodologyAfterTools(ctx.state, {
    mutatingSuccess: Boolean(signals.mutatingSuccess),
    failed: Boolean(signals.failed),
  });
}

export function checkMethodologyGateBeforeFinal(
  ctx: TurnMethodologySession,
  session: Session,
  finalResponseText: string,
  isReadOnlyShellFn: (cmd: string) => boolean
): { rejectedInput?: TurnFeedbackPayload } {
  if (!ctx.enabled) return {};
  const evidence = collectTurnEvidence({
    sessionId: session.sessionId || 'default',
    turnStartedAt: ctx.state.turnStartedAt,
    rules: ctx.rules,
    isReadOnlyShellFn,
  });
  ctx.state.mutationsCount = Math.max(ctx.state.mutationsCount, evidence.mutationsCount);
  ctx.state.touchedFiles = evidence.touchedFiles;
  ctx.state.verificationPassed = evidence.verificationPassed;
  ctx.state.verificationBlocked = evidence.verificationBlocked;

  const gate = evaluateCompletionGate(ctx.state, evidence, finalResponseText, {
    isConversational: ctx.isConversational,
    isPersona: ctx.isPersona,
    isUnattendedDoll: ctx.isUnattendedDoll,
    dictionary: intentDictionary,
    rules: ctx.rules,
  });
  ctx.state.gateOutcome = gate.outcome;

  if (gate.decision === 'reject_for_verification') {
    ctx.state.gateRejects += 1;
    ctx.state.phase = 'VERIFY';
    return {
      rejectedInput: {
        kind: 'system_feedback',
        subtype: 'methodology_gate',
        touchedFiles: gate.touchedFiles,
        reason: gate.reason,
        suggestedCheck: gate.suggestedCheck,
      },
    };
  }
  ctx.state.phase = 'DELIVER';
  return {};
}

export function appendUnverifiedNoticeIfNeeded(ctx: TurnMethodologySession, output: string): string {
  if (ctx.state.gateOutcome !== 'unverified_after_retry') return output;
  const alreadyHonest = intentDictionary
    .lookupMultiple(METHODOLOGY_VERIFICATION_CATEGORY, output)
    .targetKeys.includes('honest_unverified');
  if (alreadyHonest) return output;
  const files = ctx.state.touchedFiles.length > 0 ? ctx.state.touchedFiles.join(', ') : 'workspace';
  return `${output}\n\n[Unverified Changes] Post-mutation verification evidence was not recorded for: ${files}.`;
}

export function toMethodologyRuntimeSummary(ctx: TurnMethodologySession) {
  return buildMethodologyRuntimeSummary(ctx.state);
}
