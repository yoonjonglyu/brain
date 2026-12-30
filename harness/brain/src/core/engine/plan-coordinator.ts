// src/core/engine/plan-coordinator.ts
// Single Responsibility: 3-Stage Pipeline (Planner ➡️ Worker ➡️ Verifier) Coordinator

import { resolveSessionLocale } from '../../infra/i18n/session-locale.js';
import logger from '../../infra/log/index.js';
import stateManager from '../../infra/state/index.js';
import harness from '../../harness/index.js';
import contextManager from '../context/context.js';
import modelManager from '../../models/index.js';
import artifactManager from '../memory/artifact-manager.js';
import { unwrapCDATA } from '../../protocol/parser.js';
import type { Session, ExecutionStats, EngineResult, TurnInput } from 'types';
import type { ProgressCallback, PlanStepParsed } from './types.js';

export class PlanCoordinator {
  private static instance: PlanCoordinator | null = null;

  public static getInstance(): PlanCoordinator {
    if (!PlanCoordinator.instance) {
      PlanCoordinator.instance = new PlanCoordinator();
    }
    return PlanCoordinator.instance;
  }

  canCompleteStep(result: EngineResult): boolean {
    return (
      !result.error &&
      !result.isLoopBreaker &&
      !result.isAborted &&
      !result.interrupted &&
      !result.isSafetyRefusal &&
      !result.limitReached
    );
  }

  parsePlan(planText: string): { steps: PlanStepParsed[] } {
    const steps: PlanStepParsed[] = [];
    const stepRegex = /<step\b([^>]*)>([\s\S]*?)<\/step>/gi;
    let match: RegExpExecArray | null;
    while ((match = stepRegex.exec(planText)) !== null) {
      const attrs = match[1];
      const body = match[2].trim();
      const idMatch = attrs.match(/id=['"]?([^'">\s]+)['"]?/i);
      const id = idMatch ? idMatch[1] : String(steps.length + 1);
      const descMatch = body.match(/<description>([\s\S]*?)<\/description>/i);
      const goalMatch = body.match(/<goal>([\s\S]*?)<\/goal>/i);
      steps.push({
        id,
        description: descMatch ? unwrapCDATA(descMatch[1]) : unwrapCDATA(body),
        goal: goalMatch ? unwrapCDATA(goalMatch[1]) : '',
      });
    }
    return { steps };
  }

  async runPlanMode(
    session: Session,
    userInput: string,
    history: any[],
    stats: ExecutionStats,
    onProgress: ProgressCallback | null = null,
    runStepFn: (
      session: Session,
      input: TurnInput,
      history: any[],
      stats: ExecutionStats,
      iteration: number,
      onProgress: ProgressCallback | null,
      modelOverride: string | null
    ) => Promise<EngineResult>
  ): Promise<EngineResult> {
    const plannerModel = modelManager.getStageModel ? modelManager.getStageModel('planner') : null;
    const workerModel = modelManager.getStageModel ? modelManager.getStageModel('worker') : null;
    const verifierModel = modelManager.getStageModel ? modelManager.getStageModel('verifier') : null;

    const isAborted = () => Boolean((session?.context as any)?._activeAbortSignal?.aborted);
    const buildPlanAbortResult = (hist: any[]): EngineResult => ({
      output: resolveSessionLocale(session) === 'ko'
        ? '🛑 [Execution Aborted] 사용자 요청(중단 버튼/Kill-Switch)으로 플랜 실행이 즉시 중단되었습니다.'
        : '🛑 [Execution Aborted] Plan execution stopped immediately at the user’s request (stop button/kill-switch).',
      stats,
      history: hist,
      isAborted: true,
    });

    try {
      if (isAborted()) {
        return buildPlanAbortResult(history);
      }
      // ── Stage 1: Planning & Architecture ─────────────────────────
      if (onProgress) {
        onProgress({
          type: 'pipeline_stage',
          stage: 'planner',
          model: plannerModel,
          message: `[Stage 1] Formulating architectural plan (Planner: ${plannerModel})...`,
        });
      }

      const planOutput = await harness.executeWithStats(stats,
        session.profile?.profileId || session.context?.role || 'architect',
        'make-plan',
        userInput,
        {
          history,
          contextLayer: contextManager.getLayer(session),
          session,
          modelOverride: plannerModel,
        },
      );

      if (isAborted()) {
        return buildPlanAbortResult(history);
      }

      const plan = this.parsePlan(planOutput);
      const stepsToExecute: PlanStepParsed[] =
        plan.steps.length > 0
          ? plan.steps
          : [{ id: '1', description: userInput, goal: 'Execute user task cleanly' }];
      artifactManager.createPlanFile(session.sessionId, userInput, stepsToExecute);

      const initialHistory = [
        ...history,
        {
          turn: history.length + 1,
          input: userInput,
          output: planOutput,
        },
      ];

      return await this.executeStepsAndVerify({
        session,
        userInput,
        steps: stepsToExecute,
        initialOutput: planOutput,
        history: initialHistory,
        stats,
        onProgress,
        runStepFn,
        plannerModel,
        workerModel,
        verifierModel,
      });
    } catch (err: any) {
      if (isAborted()) {
        return buildPlanAbortResult(history);
      }
      if (err && typeof err === 'object') {
        err.partialStats = { ...stats };
      }
      throw err;
    }
  }

  async executeStepsAndVerify(params: {
    session: Session;
    userInput: string;
    steps: PlanStepParsed[];
    initialOutput?: string;
    history: any[];
    stats: ExecutionStats;
    onProgress?: ProgressCallback | null;
    runStepFn: (
      session: Session,
      input: TurnInput,
      history: any[],
      stats: ExecutionStats,
      iteration: number,
      onProgress: ProgressCallback | null,
      modelOverride: string | null
    ) => Promise<EngineResult>;
    plannerModel?: string | null;
    workerModel?: string | null;
    verifierModel?: string | null;
  }): Promise<EngineResult> {
    const {
      session,
      userInput,
      steps,
      initialOutput = '',
      stats,
      onProgress = null,
      runStepFn,
    } = params;
    const plannerModel = params.plannerModel ?? (modelManager.getStageModel ? modelManager.getStageModel('planner') : null);
    const workerModel = params.workerModel ?? (modelManager.getStageModel ? modelManager.getStageModel('worker') : null);
    const verifierModel = params.verifierModel ?? (modelManager.getStageModel ? modelManager.getStageModel('verifier') : null);

    let currentHistory = [...params.history];
    let stepResult: EngineResult | null = null;
    let latestAttachments: any[] = [];
    let stepIdx = 1;
    const isAborted = () => Boolean((session?.context as any)?._activeAbortSignal?.aborted);
    const buildPlanAbortResult = (): EngineResult => ({
      output: resolveSessionLocale(session) === 'ko'
        ? '🛑 [Execution Aborted] 사용자 요청(중단 버튼/Kill-Switch)으로 플랜 실행이 즉시 중단되었습니다.'
        : '🛑 [Execution Aborted] Plan execution stopped immediately at the user’s request (stop button/kill-switch).',
      stats,
      history: currentHistory,
      isAborted: true,
    });

    for (const step of steps) {
      if (isAborted()) {
        return buildPlanAbortResult();
      }
      if (onProgress) {
        onProgress({
          type: 'pipeline_stage',
          stage: 'worker',
          model: workerModel,
          message: `[Stage 2] Executing Step ${stepIdx}/${steps.length}: ${step.title || step.description?.slice(0, 60) || 'In progress'} (Worker: ${workerModel})...`,
        });
      }

      const stepInput: TurnInput = { kind: 'step_execution', step };
      stepResult = await runStepFn(session, stepInput, currentHistory, stats, 0, onProgress, workerModel);
      if (Array.isArray((stepResult as any)?.attachments) && (stepResult as any).attachments.length > 0) {
        latestAttachments = [...(stepResult as any).attachments];
      }

      if (stepResult.isAborted || isAborted()) {
        return stepResult.isAborted ? stepResult : buildPlanAbortResult();
      }

      if (stepResult.interrupted) {
        if (session.interrupted) {
          session.interrupted.planContinuation = {
            userInput,
            currentStepId: step.id,
            remainingSteps: steps.slice(stepIdx),
          };
          try {
            stateManager.saveSessionSync(session);
          } catch {}
        }
        return stepResult;
      }

      if (!this.canCompleteStep(stepResult)) return stepResult;

      const stepSummary = stepResult?.output ? stepResult.output.replace(/\n/g, ' ').substring(0, 60) : 'Completed';
      artifactManager.updatePlanStep(session.sessionId, step.id, true, stepSummary);

      if (Array.isArray(stepResult.history)) {
        currentHistory = stepResult.history;
      }
      stepIdx++;
    }

    if (isAborted()) {
      return buildPlanAbortResult();
    }

    // ── Stage 3: Verification & QA ───────────────────
    if (onProgress) {
      onProgress({
        type: 'pipeline_stage',
        stage: 'verifier',
        model: verifierModel,
        message: `[Stage 3] Verifying deliverables and testing quality (Verifier: ${verifierModel})...`,
      });
    }

    let verificationReport = '';
    let verifyOutput: string | undefined;
    try {
      const verifyInput: TurnInput = {
        kind: 'verification_request',
        originalTask: userInput,
        workerSummary: stepResult?.output || initialOutput,
        totalStepsExecuted: steps.length,
      };

      verifyOutput = await harness.executeWithStats(stats,
        'reviewer',
        'review',
        verifyInput,
        {
          history: currentHistory.slice(-5),
          contextLayer: contextManager.getLayer(session),
          session,
          modelOverride: verifierModel,
        }
      );

      if (isAborted()) {
        return buildPlanAbortResult();
      }
    } catch (err: any) {
      if (isAborted()) return buildPlanAbortResult();
      logger.warn(`[Engine] Verification stage skipped: ${err?.message || err}`);
      verificationReport = '\n\n[3-Stage Pipeline] Verification unavailable (Status: UNVERIFIED).';
    }

    // Only verifier failures are recoverable here. Propagate errors from the worker.
    if (verifyOutput !== undefined) {
      const parseVerificationOutput = (raw: string): { status: 'PASS' | 'REWORK' | 'UNVERIFIED'; score: string; summary: string } => {
        const blockMatch = raw.match(/<(?:verification|review)\b([^>]*)>([\s\S]*?)<\/(?:verification|review)>/i);
        const attrScope = blockMatch ? blockMatch[1] : raw;
        const bodyScope = blockMatch ? blockMatch[2] : raw;

        const statusMatches = Array.from(attrScope.matchAll(/\bstatus=["']?(PASS|REWORK)["']?/gi)).map((m) =>
          m[1].toUpperCase() as 'PASS' | 'REWORK'
        );
        const uniqueStatuses = Array.from(new Set(statusMatches));
        const status: 'PASS' | 'REWORK' | 'UNVERIFIED' =
          uniqueStatuses.length === 1 ? uniqueStatuses[0] : 'UNVERIFIED';

        const scoreMatches = Array.from(attrScope.matchAll(/\bscore=["']?(\d{1,3})["']?/gi))
          .map((m) => Number(m[1]))
          .filter((n) => Number.isInteger(n) && n >= 0 && n <= 100);
        const uniqueScores = Array.from(new Set(scoreMatches));
        const score = uniqueScores.length === 1 ? String(uniqueScores[0]) : 'N/A';

        const summaryMatch = bodyScope.match(/<summary>([\s\S]*?)<\/summary>/i);
        const summary = summaryMatch
          ? unwrapCDATA(summaryMatch[1])
          : uniqueStatuses.length > 1
            ? 'Verification report contained conflicting status tags (treated as UNVERIFIED)'
            : 'Verification report did not include explicit status/summary tags';

        return { status, score, summary };
      };

      const parsedVerify = parseVerificationOutput(verifyOutput);
      const initialStatus = parsedVerify.status;
      const score = parsedVerify.score;
      const summary = parsedVerify.summary;
      let finalStatus: 'PASS' | 'REWORK' | 'UNVERIFIED' | 'REWORKED_UNVERIFIED' = initialStatus;

      if (initialStatus === 'REWORK' && steps.length > 0 && !isAborted()) {
        if (onProgress) {
          onProgress({
            type: 'pipeline_stage',
            stage: 'worker',
            model: workerModel,
            message: `[Stage 2 Retry] Applying verifier REWORK findings (Worker: ${workerModel})...`,
          });
        }
        const reworkInput: TurnInput = {
          kind: 'step_execution',
          step: {
            id: 'rework-1',
            description: `Address Verifier REWORK findings and complete remaining requirements:\n${summary}`,
            goal: userInput,
          },
        };
        const reworkRes = await runStepFn(session, reworkInput, currentHistory, stats, 0, onProgress, workerModel);
        if (reworkRes.isAborted || isAborted()) {
          return reworkRes.isAborted ? reworkRes : buildPlanAbortResult();
        }
        if (!this.canCompleteStep(reworkRes)) {
          return reworkRes;
        }
        if (reworkRes?.output) {
          stepResult = reworkRes;
        }
        if (Array.isArray((reworkRes as any)?.attachments) && (reworkRes as any).attachments.length > 0) {
          latestAttachments = [...(reworkRes as any).attachments];
        }
        if (Array.isArray(reworkRes?.history)) {
          currentHistory = reworkRes.history;
        }
        finalStatus = 'REWORKED_UNVERIFIED';
      }

      const statusBadge =
        finalStatus === 'PASS'
          ? '✅ PASS'
          : finalStatus === 'REWORKED_UNVERIFIED'
            ? '⚠️ REWORKED (Post-rework unverified)'
            : finalStatus === 'REWORK'
              ? '⚠️ REWORK Recommended'
              : '⚠️ UNVERIFIED';
      const scoreLabel =
        finalStatus === 'REWORKED_UNVERIFIED'
          ? `Pre-rework Score: ${score}${score === 'N/A' ? '' : '/100'}`
          : `Score: ${score}${score === 'N/A' ? '' : '/100'}`;
      verificationReport = `\n\n🛡️ [3-Stage Pipeline Verification Report]\n` +
        `• 📋 Plan   : ${plannerModel}\n` +
        `• 🔨 Work   : ${workerModel}\n` +
        `• 🔍 Verify : ${verifierModel} (Status: ${statusBadge}, ${scoreLabel})\n` +
        `• 📝 Findings: ${summary}`;
    }

    // Auto-clean static plan file after task completion (or archive it)
    artifactManager.cleanupPlan(session.sessionId, false);

    const finalOutput = (stepResult?.output || initialOutput) + verificationReport;
    return {
      output: finalOutput,
      stats,
      history: currentHistory,
      ...(latestAttachments.length > 0 ? { attachments: latestAttachments } : {}),
    };
  }
}

export const defaultPlanCoordinator = PlanCoordinator.getInstance();
export default defaultPlanCoordinator;
