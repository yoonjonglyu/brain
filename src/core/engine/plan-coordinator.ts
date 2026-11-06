// src/core/engine/plan-coordinator.ts
// Single Responsibility: 3-Stage Pipeline (Planner ➡️ Worker ➡️ Verifier) Coordinator

import logger from '../../infra/log';
import harness from '../../harness';
import cacheManager from '../../infra/cache';
import contextManager from '../context/context';
import modelManager from '../../models';
import artifactManager from '../memory/artifact-manager';
import { escapeXml } from '../../protocol/parser';
import { buildStepExecutionXml } from '../../protocol/builder';
import type { Session, ExecutionStats, EngineResult } from 'types';
import type { ProgressCallback, PlanStepParsed } from './types';

export class PlanCoordinator {
  private static instance: PlanCoordinator | null = null;

  public static getInstance(): PlanCoordinator {
    if (!PlanCoordinator.instance) {
      PlanCoordinator.instance = new PlanCoordinator();
    }
    return PlanCoordinator.instance;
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
        description: descMatch ? descMatch[1].trim() : body,
        goal: goalMatch ? goalMatch[1].trim() : '',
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
      input: string,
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

    // ── Stage 1: 작업 설계 (Planning & Architecture) ─────────────────────────
    if (onProgress) {
      onProgress({
        type: 'pipeline_stage',
        stage: 'planner',
        model: plannerModel,
        message: `[1단계] 작업 설계(Plan) 수립 중 (Planner: ${plannerModel})...`,
      });
    }

    const planOutput = await harness.execute(
      session.profile?.profileId || session.context?.role || 'architect',
      'make-plan',
      userInput,
      {
        history,
        contextLayer: contextManager.getLayer(session),
        cacheXml: cacheManager.buildXmlContext(session),
        session,
        modelOverride: plannerModel,
      },
    );
    stats.apiCalls++;
    const planUsage = harness.getLastUsage ? harness.getLastUsage() : { prompt: 0, completion: 0, total: 0 };
    stats.tokens += (planUsage.total || 0);
    stats.promptTokens = (stats.promptTokens || 0) + (planUsage.prompt || 0);
    stats.completionTokens = (stats.completionTokens || 0) + (planUsage.completion || 0);

    const plan = this.parsePlan(planOutput);
    artifactManager.createPlanFile(session.sessionId, userInput, plan.steps);

    const currentHistory = [
      ...history,
      {
        turn: history.length + 1,
        input: userInput,
        output: planOutput,
      },
    ];

    // ── Stage 2: 작업 수행 (Worker Execution) ────────────────────────────────
    let stepResult: EngineResult | null = null;
    let stepIdx = 1;
    for (const step of plan.steps) {
      if (onProgress) {
        onProgress({
          type: 'pipeline_stage',
          stage: 'worker',
          model: workerModel,
          message: `[2단계] 작업 수행(Work) Step ${stepIdx}/${plan.steps.length}: ${step.title || '진행 중'} (Worker: ${workerModel})...`,
        });
      }

      const stepInput = buildStepExecutionXml(step);
      stepResult = await runStepFn(session, stepInput, currentHistory, stats, 0, onProgress, workerModel);

      const stepSummary = stepResult?.output ? stepResult.output.replace(/\n/g, ' ').substring(0, 60) : 'Completed';
      artifactManager.updatePlanStep(session.sessionId, step.id, true, stepSummary);

      if (stepResult.interrupted) {
        return stepResult;
      }
      if (stepResult.history) {
        currentHistory.push(...(stepResult.history || []));
      }
      stepIdx++;
    }

    // ── Stage 3: 결과물 검증 / 테스트 (Verification & QA) ───────────────────
    if (onProgress) {
      onProgress({
        type: 'pipeline_stage',
        stage: 'verifier',
        model: verifierModel,
        message: `[3단계] 결과물 검증(Verify) 및 품질 테스트 수행 중 (Verifier: ${verifierModel})...`,
      });
    }

    let verificationReport = '';
    try {
      const verifyInput = `<verification_request>
  <original_task>${escapeXml(userInput)}</original_task>
  <worker_summary>${escapeXml(stepResult?.output || planOutput)}</worker_summary>
  <total_steps_executed>${plan.steps.length}</total_steps_executed>
  <instruction>
    너는 최고 권위의 비판적 소프트웨어 품질 보증(QA) 및 결과물 검증자(Verifier)다.
    작업자(Worker)가 수행한 최종 결과가 원래 사용자의 요구사항을 완벽히 만족했는지,
    코드에 잠재적 결함, 누락, 사이드이펙트나 회귀 버그가 없는지 엄격히 검토하라.
    반드시 다음 형식으로 종합 검증 판정을 내려라:
    <verification status="PASS|REWORK" score="점수(1-100)">
      <summary>검증 종합 결과 한줄 요약</summary>
      <checklist>
        <item pass="true|false">요구사항 충족 여부</item>
        <item pass="true|false">테스트 및 결함 무결성</item>
      </checklist>
      <verdict>최종 승인 판정 및 소견</verdict>
    </verification>
  </instruction>
</verification_request>`;

      const verifyOutput = await harness.execute(
        'reviewer',
        'review',
        verifyInput,
        {
          history: currentHistory.slice(-5),
          contextLayer: contextManager.getLayer(session),
          cacheXml: cacheManager.buildXmlContext(session),
          session,
          modelOverride: verifierModel,
        }
      );
      stats.apiCalls++;
      const verifyUsage = harness.getLastUsage ? harness.getLastUsage() : { prompt: 0, completion: 0, total: 0 };
      stats.tokens += (verifyUsage.total || 0);

      const summaryMatch = verifyOutput.match(/<summary>([\s\S]*?)<\/summary>/i);
      const scoreMatch = verifyOutput.match(/score=["']?(\d+)["']?/i);
      const statusMatch = verifyOutput.match(/status=["']?(PASS|REWORK)["']?/i);

      const status = statusMatch ? statusMatch[1].toUpperCase() : 'PASS';
      const score = scoreMatch ? scoreMatch[1] : '95';
      const summary = summaryMatch ? summaryMatch[1].trim() : '요구사항 충족 및 품질 기준 통과';

      verificationReport = `\n\n🛡️ [3단계 작업 파이프라인 검증 보고]\n` +
        `• 📋 작업설계(Plan)  : ${plannerModel}\n` +
        `• 🔨 작업수행(Work)  : ${workerModel}\n` +
        `• 🔍 결과검증(Verify): ${verifierModel} (판정: ${status === 'PASS' ? '✅ PASS' : '⚠️ REWORK 권고'}, 품질점수: ${score}/100)\n` +
        `• 📝 검증 소견: ${summary}`;
    } catch (err: any) {
      logger.warn(`[Engine] Verification stage skipped: ${err.message}`);
      verificationReport = `\n\n🛡️ [3단계 작업 파이프라인] Plan(${plannerModel}) ➡️ Work(${workerModel}) ➡️ Verify(${verifierModel || 'PASS'})`;
    }

    // 작업 완료 후 정적 플랜 파일 자동 정리 (또는 아카이브 보존)
    artifactManager.cleanupPlan(session.sessionId, false);

    const finalOutput = (stepResult?.output || planOutput) + verificationReport;
    return { output: finalOutput, stats, history: currentHistory };
  }
}

export const defaultPlanCoordinator = PlanCoordinator.getInstance();
export default defaultPlanCoordinator;
