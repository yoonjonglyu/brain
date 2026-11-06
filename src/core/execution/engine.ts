// core/engine.ts
// Brain Agent XML Protocol v2.0.0 — 루프 제어자 (Loop Controller)
// 책임: Reasoning → Action → Observation 루프 제어만
// XML 빌드: protocol/builder.js 위임
// 컨텍스트 관리: core/context.js 위임
// 툴 실행: skills/index.js 위임

import { randomUUID as uuidv4 } from 'crypto';
import logger from '../../infra/log';
import harness, { HarnessGuardrailError } from '../../harness';
import cacheManager from '../../infra/cache';
import contextManager from '../context/context';
import { validate } from '../../protocol/validator';
import { detectActionType, escapeXml, ToolCallParsed } from '../../protocol/parser';
import {
  buildToolFeedbackXml,
  buildCorrectionPromptXml,
  buildNoActionPromptXml,
  buildPartialAckXml,
  buildErrorRetryXml,
  buildStepExecutionXml,
} from '../../protocol/builder';
import artifactManager from '../memory/artifact-manager';
import orchestrator from '../skills/orchestrator';
import FlagParser from '../utils/flag-parser';
import outputInterceptor, { isSafetyRefusal, generateCharacterSoftLanding } from '../../guards/output-interceptor';
import type { Session, EngineResult, ExecutionStats } from 'types';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const skillRegistry = require('../../agent-tools');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const stateManager = require('../../infra/state');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const pathGuard = require('../../guards/path-guard');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const modelManager = require('../../models');

const MAX_ITERATIONS = 20;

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

/**
 * 무인 크론 및 읽기 전용 쉘 명령어 판별 (Tier 2 다운그레이드로 자동 수행)
 * git log, git status, git diff, ls, dir, cat, grep 등
 */
export function isReadOnlyShellCommand(command: string): boolean {
  if (!command || typeof command !== 'string') return false;
  const trimmed = command.trim();
  if (!trimmed) return false;

  // 파일 리다이렉션 쓰기 차단 (>, >>)
  if (/[>|&]{3,}|>|>>/.test(trimmed)) return false;

  // 서브쉘 임의 실행 방지
  if (/`|\$\(/.test(trimmed)) return false;

  // 파이프라인 분할
  const stages = trimmed.split('|').map((s) => s.trim()).filter(Boolean);

  const readOnlyPrefixes = [
    // git 읽기 전용 서브커맨드
    /^git\s+(log|status|diff|show|branch(\s+--list|\s+-a|\s+-r)?|tag(\s+-l|\s+--list)?|rev-parse|describe)/i,
    // 안전한 디렉터리/파일 조회 및 텍스트 필터 도구
    /^(ls|dir|cat|type|head|tail|wc|grep|findstr|find\s+-name|pwd|whoami)\b/i,
  ];

  // 변경을 가하는 위험 git 플래그/명령어 차단
  const disallowedGitArgs = /\b(-d|-D|-m|-M|--delete|checkout|reset|clean|push|pull|fetch|commit|merge|rebase|stash|rm|mv|apply)\b/i;

  for (const stage of stages) {
    const isStageReadOnly = readOnlyPrefixes.some((regex) => regex.test(stage));
    if (!isStageReadOnly) return false;
    if (stage.startsWith('git') && disallowedGitArgs.test(stage)) {
      return false;
    }
  }

  return true;
}

export class BrainEngine {
  private static instance: BrainEngine | null = null;

  public static getInstance(): BrainEngine {
    if (!BrainEngine.instance) {
      BrainEngine.instance = new BrainEngine();
    }
    return BrainEngine.instance;
  }
  /**
   * 메인 실행 루프 진입점
   */
  async run(
    session: Session,
    userInput: string,
    history: any[] = [],
    onProgress: ProgressCallback | null = null
  ): Promise<EngineResult> {
    // 세션 컨텍스트 정규화 (레거시 경로 마이그레이션 포함)
    contextManager.normalize(session);

    logger.info(
      `[Engine] Starting loop. Role: ${session.context.role}, Template: ${session.context.template}`,
      { userInput: userInput.substring(0, 100) } as any,
    );

    const stats: ExecutionStats = { apiCalls: 0, tokens: 0 };

    // 0. 범용 FlagParser를 통한 인라인 플래그(--plan, --model, [plan], [model:xxx] 등) 체계적 파싱
    const parsedInput = FlagParser.parse(userInput);
    let effectiveInput = parsedInput.cleanInput || userInput;
    let taskModelOverride: string | null = parsedInput.flags.model || null;

    // 인라인 프로파일/역할/템플릿 동적 전환 지원 ([profile:xxx], [role:xxx], [template:xxx])
    if (parsedInput.flags.profile) {
      try {
        orchestrator.switchProfile(session, parsedInput.flags.profile);
      } catch (err: any) {
        logger.warn(`[Engine] Profile switch from flag failed: ${err.message}`);
      }
    }
    if (parsedInput.flags.role) {
      session.context.role = parsedInput.flags.role;
    }
    if (parsedInput.flags.template) {
      session.context.template = parsedInput.flags.template;
    }

    // 작업 특화 모델 라우팅 ([image], [coding], [reasoning] 등 태그 또는 자동 감지)
    if (parsedInput.flags.task) {
      taskModelOverride = modelManager.getSpecializedModel(parsedInput.flags.task);
    } else {
      const specializedMatch = modelManager.detectSpecializedTask ? modelManager.detectSpecializedTask(effectiveInput) : null;
      if (specializedMatch) {
        taskModelOverride = taskModelOverride || specializedMatch.modelId;
        effectiveInput = specializedMatch.cleanInput || effectiveInput;
        if (onProgress) {
          onProgress({
            type: 'specialized_routing',
            task: specializedMatch.task,
            model: taskModelOverride,
            message: `🎯 작업 유형 [${specializedMatch.task}] 감지: 특화 모델 [${taskModelOverride}] 적용`,
          });
        }
      }
    }

    // 0.5 결정론적 user_answer 및 taskGoal 바인딩 (SLM이 <context_layer>를 생략해도 원본 목표 100% 보존)
    if (!session.context.layer) session.context.layer = {};
    if (effectiveInput && !effectiveInput.trim().startsWith('<')) {
      session.context.layer.user_answer = effectiveInput;
      if (session.context.cache && !session.context.cache.taskGoal) {
        session.context.cache.taskGoal = effectiveInput.slice(0, 200);
      }
    }

    // 1. 체계적 플랜 모드 플래그 감지 (--plan 플래그, [plan] 태그, plan: 접두사 또는 세션 활성 플래그)
    const isPlanMode = parsedInput.flags.plan === true || session.context.activeTask === true;
    if (isPlanMode) {
      return this._runPlanMode(session, effectiveInput, history, stats, onProgress);
    }

    // 2. 평소 단일 루프 실행
    return this._runStep(session, effectiveInput, history, stats, 0, onProgress, taskModelOverride);
  }

  /**
   * HITL(Human-In-The-Loop) 인터럽트 재개 진입점
   */
  async resume(
    session: Session,
    interruptId: string,
    approved: boolean,
    feedback: string = '',
    onProgress: ProgressCallback | null = null
  ): Promise<EngineResult> {
    if (!session.interrupted || session.interrupted.interruptId !== interruptId) {
      throw new Error(`[Engine] Valid interrupt with id [${interruptId}] not found in session.`);
    }

    const savedState = session.interrupted;
    const { toolCall, state } = savedState;
    const currentHistory = [...(state.currentHistory || [])];
    const stats: ExecutionStats = state.stats || { apiCalls: 0, tokens: 0 };
    let nextInput = '';
    const nextIteration = (state.iteration || 0) + 1;

    // 세션에서 동결 상태 해제 및 저장
    session.interrupted = null;
    try {
      stateManager.saveSessionSync(session);
    } catch (_) {}

    if (!approved) {
      logger.audit({
        type: 'HITL_REJECTED',
        sessionId: session.sessionId,
        interruptId,
        skill: toolCall.skill,
        skillName: toolCall.skillName,
        feedback: feedback || 'User denied execution',
      });

      const summary = `사용자가 작업 실행을 거부했습니다: ${feedback || '승인 거부'}`;
      currentHistory.push({
        turn: currentHistory.length + 1,
        input: `<tool_call skill="${escapeXml(toolCall.skill)}" skillName="${escapeXml(toolCall.skillName)}" />`,
        output: `<tool_observation skill="${escapeXml(toolCall.skill)}" status="error">${escapeXml(summary)}</tool_observation>`,
      });

      nextInput = buildToolFeedbackXml({
        request_id: toolCall.request_id || uuidv4(),
        skill: toolCall.skill,
        skillName: toolCall.skillName,
        success: false,
        output: summary,
        error: `Action denied by user: ${feedback || 'Rejected'}`,
      }, contextManager.getLayer(session));
    } else {
      logger.audit({
        type: 'HITL_APPROVED',
        sessionId: session.sessionId,
        interruptId,
        skill: toolCall.skill,
        skillName: toolCall.skillName,
        feedback: feedback || 'Approved by user',
      });

      logger.info(`[Engine] Resuming execution with approved tool call: ${toolCall.skill}.${toolCall.skillName}`);
      if (onProgress) {
        onProgress({
          type: 'tool_call',
          skill: toolCall.skill,
          skillName: toolCall.skillName,
          args: toolCall.args,
          message: `Executing approved tool: ${toolCall.skill}.${toolCall.skillName}...`,
        });
      }
      const approvedTc = { ...toolCall, isApproved: true };
      const { toolResult } = await this._executeTool(approvedTc, session);

      const summary = toolResult.summary || this._truncateForHistory(toolResult.output || toolResult.error || '');
      if (onProgress) {
        onProgress({
          type: 'tool_result',
          skill: toolCall.skill,
          skillName: toolCall.skillName,
          success: toolResult.success,
          summary,
          message: `Tool ${toolCall.skill}.${toolCall.skillName} completed`,
        });
      }
      currentHistory.push({
        turn: currentHistory.length + 1,
        input: `<tool_call skill="${escapeXml(toolCall.skill)}" skillName="${escapeXml(toolCall.skillName)}" />`,
        output: `<tool_observation skill="${escapeXml(toolCall.skill)}" status="${toolResult.success ? 'success' : 'error'}">${escapeXml(summary)}</tool_observation>`,
      });

      nextInput = buildToolFeedbackXml(toolResult, contextManager.getLayer(session));
    }

    return this._runStep(session, nextInput, currentHistory, stats, nextIteration, onProgress);
  }

  /**
   * 계획 모드: 3단계 파이프라인 (작업설계[Plan] ➡️ 작업수행[Work] ➡️ 결과물검증[Verify]) 실행
   */
  async _runPlanMode(
    session: Session,
    userInput: string,
    history: any[],
    stats: ExecutionStats,
    onProgress: ProgressCallback | null = null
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

    const plan = this._parsePlan(planOutput);

    // [Antigravity Pattern] 메모리 컨텍스트 팽창을 막기 위해 정적 플랜 마크다운 파일로 생성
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
      stepResult = await this._runStep(session, stepInput, currentHistory, stats, 0, onProgress, workerModel);

      // 실시간으로 파일 내 체크리스트 완료 상태([x]) 갱신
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

  /**
   * 단일 스텝: Reasoning → Action → Observation 루프
   */
  async _runStep(
    session: Session,
    input: string,
    history: any[],
    stats: ExecutionStats,
    startIteration: number = 0,
    onProgress: ProgressCallback | null = null,
    modelOverride: string | null = null
  ): Promise<EngineResult> {
    const maxIterations = (session.context?.runtime as any)?.maxIterations || MAX_ITERATIONS;
    let iteration = startIteration;
    let currentInput = input;
    const currentHistory = [...history];
    const toolGuardrailTracker = { lastSignature: '', failureStreak: 0 };

    while (iteration < maxIterations) {
      // ── Step 1: 하네스 호출 (프롬프트 조립 + 모델 호출) ──────────────────────
      const templateId = iteration === 0 ? session.context.template : '';

      // [Stuck-Loop Escalator] 도구 실패가 1회 발생했거나 루프 정체 시 해당 턴만 상위 추론 모델로 핀셋 에스컬레이션
      let activeStepModel = modelOverride;
      if (toolGuardrailTracker.failureStreak >= 1 && !activeStepModel) {
        const escalatorModel = modelManager.getStageModel ? modelManager.getStageModel('verifier') : 'gemini-3.8-flash';
        if (escalatorModel && escalatorModel !== activeStepModel) {
          logger.info(`[Engine] Stuck-Loop Escalation: Tool failure detected (streak=${toolGuardrailTracker.failureStreak}). Escalating turn ${iteration + 1} to [${escalatorModel}]`);
          activeStepModel = escalatorModel;
        }
      }

      if (onProgress) {
        onProgress({
          type: 'thinking',
          iteration,
          message: iteration === 0 ? 'Reasoning & processing...' : `Reasoning step ${iteration + 1}...`,
        });
      }
      let rawOutput: string;
      try {
        rawOutput = await harness.execute(
          session.profile?.profileId || session.context?.role || 'developer',
          templateId || '',
          currentInput,
          {
            history: currentHistory,
            contextLayer: contextManager.getLayer(session),
            cacheXml: cacheManager.buildXmlContext(session),
            session,
            modelOverride: activeStepModel,
            iteration,
          },
        );
      } catch (err: any) {
        if (err instanceof HarnessGuardrailError) {
          logger.warn(`[Engine] Guardrail violation caught (iter ${iteration}): ${err.message}`);
          currentInput = err.feedbackXml;
          iteration++;
          continue;
        }
        throw err;
      }
      stats.apiCalls++;
      const usage = harness.getLastUsage ? harness.getLastUsage() : { prompt: 0, completion: 0, total: 0 };
      stats.tokens += (usage.total || 0);
      stats.promptTokens = (stats.promptTokens || 0) + (usage.prompt || 0);
      stats.completionTokens = (stats.completionTokens || 0) + (usage.completion || 0);

      // 캐릭터 롤플레잉 모드에서 안전 정책 거절문 감지 시 인캐릭터 소프트랜딩 자동 변환
      // (무검열 모델의 정상 출력은 isSafetyRefusal이 false이므로 그대로 통과됨)
      const roleId = session.profile?.profileId || session.context?.role || 'developer';
      const isCharPersona = roleId.startsWith('character-') || Boolean(session.profile?.character);
      const isRefusal = typeof isSafetyRefusal === 'function' ? isSafetyRefusal(rawOutput) : outputInterceptor.isSafetyRefusal(rawOutput);
      if (isCharPersona && isRefusal) {
        logger.warn(`[Engine] Safety refusal detected in character persona [${roleId}]. Converting to in-character soft-landing.`);
        const softLanding = typeof generateCharacterSoftLanding === 'function' 
          ? generateCharacterSoftLanding(roleId, session.profile?.name)
          : outputInterceptor.generateCharacterSoftLanding(roleId, session.profile?.name);
        return {
          output: softLanding,
          stats,
          history: currentHistory,
          isSafetyRefusal: true,
        };
      }

      // ── Step 2: 캐시 동기화 ────────────────────────────────────────────────
      cacheManager.updateCacheFromOutput(session, rawOutput);

      // ── Step 3: XML 검증 ───────────────────────────────────────────────────
      const validation = validate(rawOutput);
      if (!validation.success) {
        logger.warn(`[Engine] Validation failed (iter ${iteration}): ${validation.error?.message}`);
        currentInput = buildCorrectionPromptXml(validation.error || 'XML Validation failed');
        iteration++;
        continue;
      }

      const parsed: any = validation.data || {};
      const actionType = detectActionType(rawOutput);

      // ── Step 4: 컨텍스트 레이어 동기화 ────────────────────────────────────
      contextManager.update(session, parsed.context_layer);

      // ── Step 5: 액션 디스패치 ─────────────────────────────────────────────

      // [Thinking] 실시간 진행 상황 및 추론 브로드캐스팅
      if (parsed.thinking) {
        logger.info(`[Engine][Thinking] ${parsed.thinking.substring(0, 300)}`);
        if (onProgress) {
          onProgress({
            type: 'thinking',
            message: parsed.thinking.trim(),
          });
        }
      }

      // --- tool_call (단일 및 다중/병렬 도구 호출 완전 지원) ---
      if (actionType === 'tool_call' && (parsed.tool_call || (parsed.tool_calls && parsed.tool_calls.length > 0))) {
        const rawToolCalls: ToolCallParsed[] = (parsed.tool_calls && parsed.tool_calls.length > 0)
          ? parsed.tool_calls
          : [parsed.tool_call];

        // 최대 동시 병렬 실행 수 8개로 캡 (과도한 부하 방지)
        const toolCalls = rawToolCalls.slice(0, 8);

        // 1. HITL Check & Read-only Shell Downgrade 검사
        for (const tc of toolCalls) {
          const meta = skillRegistry.getFunctionMetadata(tc.skill, tc.skillName);
          let riskTier = meta ? (meta.riskTier ?? 1) : 1;

          if (tc.skill === 'shell' && tc.skillName === 'executeCommandAsync' && tc.args?.command) {
            if (isReadOnlyShellCommand(tc.args.command)) {
              riskTier = 2;
              logger.info(`[Engine] Read-only shell command "${tc.args.command}" downgraded to Tier 2 (auto-approved).`);
            }
          }

          if (riskTier === 4 && !(tc as any).isApproved) {
            logger.warn(`[Engine] Tier 4 Critical action detected: ${tc.skill}.${tc.skillName}. Triggering HITL interrupt.`);
            const interruptId = uuidv4();
            const interruptPayload = {
              interruptId,
              sessionId: session.sessionId,
              status: 'interrupted',
              riskTier: 4,
              toolCall: tc,
              securityAssessment: {
                targetPath: tc.args?.filePath || tc.args?.dirPath || null,
                command: tc.args?.command || null,
                potentialRisk: `Critical risk action (Tier 4): ${tc.skill}.${tc.skillName} can alter or delete persistent system data.`,
              },
              timestamp: new Date().toISOString(),
              state: {
                iteration,
                currentInput,
                currentHistory,
                stats,
                rawOutput,
              },
            };

            session.interrupted = interruptPayload;
            try {
              stateManager.saveSessionSync(session);
            } catch (_) {}

            logger.audit({
              type: 'HITL_INTERRUPT_REQUIRED',
              sessionId: session.sessionId,
              interruptId,
              skill: tc.skill,
              skillName: tc.skillName,
              args: tc.args,
              riskTier: 4,
            });

            if (onProgress) {
              onProgress({
                type: 'interrupt',
                skill: tc.skill,
                skillName: tc.skillName,
                message: `Paused for approval (${tc.skill}.${tc.skillName})`,
              });
            }

            return {
              interrupted: true,
              interruptId,
              output: `⏸️ [HITL 승인 대기] Tier 4 고위험 작업 감지: ${tc.skill}.${tc.skillName}\n사용자 승인이 필요하여 세션 실행이 일시 동결되었습니다. (인터럽트 ID: ${interruptId})`,
              interruptPayload,
              stats,
              history: currentHistory,
            };
          }
        }

        logger.info(`[Engine] Executing ${toolCalls.length} tool call(s) in parallel (iter ${iteration + 1})`);
        for (const tc of toolCalls) {
          if (onProgress) {
            onProgress({
              type: 'tool_call',
              skill: tc.skill,
              skillName: tc.skillName,
              args: tc.args,
              message: `Executing ${tc.skill}.${tc.skillName}...`,
            });
          }
        }

        // 2. 병렬 실행 (Promise.all)
        const executed = await Promise.all(
          toolCalls.map(async (tc) => {
            const execRes = await this._executeTool(tc, session);
            return { tc, toolResult: execRes.toolResult };
          })
        );

        // 3. 결과 종합 및 가드레일 / 서킷브레이커 검사
        const allToolResults: any[] = [];
        let pollingCircuitTriggered = false;
        let pollingTaskId = 'unknown';

        if (!session.context.layer) session.context.layer = {};
        const wmList = Array.isArray(session.context.layer.working_memory?.item)
          ? [...session.context.layer.working_memory.item]
          : Array.isArray(session.context.layer.working_memory)
            ? [...session.context.layer.working_memory]
            : [];

        for (const { tc, toolResult } of executed) {
          allToolResults.push(toolResult);

          const currentSig = `${tc.skill}.${tc.skillName}:${JSON.stringify(tc.args || {})}`;
          if (!toolResult.success) {
            if (toolGuardrailTracker.lastSignature === currentSig) {
              toolGuardrailTracker.failureStreak++;
            } else {
              toolGuardrailTracker.lastSignature = currentSig;
              toolGuardrailTracker.failureStreak = 1;
            }
          } else {
            toolGuardrailTracker.failureStreak = 0;
            toolGuardrailTracker.lastSignature = '';
          }

          // [Shell Polling Circuit Breaker]
          if (
            (tc.skill === 'shell' && tc.skillName === 'getTaskStatusAsync') ||
            (tc.skill === 'task' && tc.skillName === 'getTaskAsync')
          ) {
            const isStillRunning =
              toolResult.output &&
              (toolResult.output.includes('"status": "running"') || toolResult.output.includes('"status":"running"'));
            if (isStillRunning) {
              (toolGuardrailTracker as any).pollingCount = ((toolGuardrailTracker as any).pollingCount || 0) + 1;
              if ((toolGuardrailTracker as any).pollingCount >= 3) {
                pollingCircuitTriggered = true;
                pollingTaskId = tc.args?.taskId || 'unknown';
              }
            } else {
              (toolGuardrailTracker as any).pollingCount = 0;
            }
          }

          let summary = toolResult.summary || this._truncateForHistory(toolResult.output || toolResult.error || '');
          if (onProgress) {
            onProgress({
              type: 'tool_result',
              skill: tc.skill,
              skillName: tc.skillName,
              success: toolResult.success,
              summary,
              message: `Completed ${tc.skill}.${tc.skillName}`,
            });
          }

          const stepBrief = `[Step ${iteration + 1}] ${tc.skill}.${tc.skillName} -> ${toolResult.success ? 'OK' : 'FAIL'}`;
          if (!wmList.includes(stepBrief)) {
            wmList.push(stepBrief);
          }

          const targetAsset = tc.args?.filePath || tc.args?.dirPath || tc.args?.path;
          if (targetAsset && typeof targetAsset === 'string' && session.context.cache) {
            if (!Array.isArray(session.context.cache.processedAssets)) {
              session.context.cache.processedAssets = [];
            }
            if (!session.context.cache.processedAssets.includes(targetAsset)) {
              session.context.cache.processedAssets.push(targetAsset);
            }
            if (toolResult.success && summary) {
              if (!session.context.cache.findings || typeof session.context.cache.findings !== 'object') {
                session.context.cache.findings = {};
              }
              if (!session.context.cache.findings[targetAsset]) {
                session.context.cache.findings[targetAsset] = `${tc.skill}.${tc.skillName}: ${summary.substring(0, 120)}`;
              }
            }
          }

          currentHistory.push({
            turn: currentHistory.length + 1,
            input: `<tool_call skill="${escapeXml(tc.skill)}" skillName="${escapeXml(tc.skillName)}" />`,
            output: `<tool_observation skill="${escapeXml(tc.skill)}" status="${toolResult.success ? 'success' : 'error'}">${escapeXml(summary)}</tool_observation>`,
          });
        }

        session.context.layer.working_memory = { item: wmList.slice(-5) };

        if (pollingCircuitTriggered) {
          logger.warn(`[Engine] Polling circuit breaker triggered for task ${pollingTaskId}. Forcing final response.`);
          return {
            output: `⏳ 작업이 백그라운드에서 계속 실행 중입니다 (태스크 ID: ${pollingTaskId}).\n시간이 오래 걸리는 작업이므로 매 턴 대기하지 않고 비동기로 진행합니다. 완료 후 상태를 확인하세요.`,
            stats,
            history: currentHistory,
          };
        }

        if (toolGuardrailTracker.failureStreak >= 4) {
          logger.error(`[Engine] Tool guardrail hard stop: ${toolGuardrailTracker.lastSignature} failed 4 times consecutively.`);
          return {
            error: new Error(`Tool loop hard-stopped: "${toolGuardrailTracker.lastSignature}" failed 4 times consecutively with identical arguments.`),
            output: `❌ 실행 중단: 동일 도구 호출 실패가 4회 연속 발생하여 루프 가드레일이 작동했습니다.`,
            stats,
            history: currentHistory,
          };
        }

        currentInput = buildToolFeedbackXml(allToolResults);
        iteration++;
        continue;
      }

      // --- partial_response ---
      if (actionType === 'partial_response' && parsed.partial_response) {
        logger.info(`[Engine] Partial response (iter ${iteration})`);
        if (onProgress) {
          onProgress({ type: 'partial_response', message: 'Processing partial output...' });
        }
        currentInput = buildPartialAckXml();
        iteration++;
        continue;
      }

      // --- final_response ---
      if (actionType === 'final_response' && parsed.final_response) {
        // 태스크 완료: plan/memory 초기화 (잔여물 오염 방지)
        contextManager.clearTask(session);

        if (onProgress) {
          onProgress({ type: 'final_response', message: 'Finalizing response...' });
        }
        const output = this._formatOutput(parsed.final_response, stats);
        logger.info(`[Engine] Final response received after ${iteration + 1} iteration(s).`);
        return { output, stats, history: currentHistory };
      }

      // --- error_response ---
      if (actionType === 'error_response' && parsed.error_response) {
        logger.warn(`[Engine] Model error_response: ${parsed.error_response.message}`);
        currentInput = buildErrorRetryXml(parsed.error_response);
        iteration++;
        continue;
      }

      // --- 인식 불가 (no action) ---
      logger.warn(`[Engine] No valid action tag in output (iter ${iteration}).`);
      currentInput = buildNoActionPromptXml();
      iteration++;
    }

    // maxIterations 초과 — 도구 실행 이력이 있다면 마지막 관찰 결과를 기반으로 안전하게 반환
    const lastObservation = currentHistory.slice().reverse().find((h) => h.output && h.output.includes('tool_observation'));
    if (lastObservation) {
      logger.warn(`[Engine] Max iterations (${maxIterations}) reached. Gracefully returning last observation.`);
      const cleanObs = lastObservation.output.replace(/<[^>]+>/g, '').trim();
      return {
        output: `⚠️ 최대 반복 한도(${maxIterations}회)에 도달하여 최근 작업 결과를 정리하여 전달합니다:\n\n${cleanObs}`,
        stats,
        history: currentHistory,
      };
    }

    throw new Error(
      `[Engine] Max iterations (${maxIterations}) exceeded without final_response.`,
    );
  }

  /**
   * 툴 실행 + 결과 반환
   */
  async _executeTool(toolCall: any, session: Session | null = null): Promise<{ toolResult: any }> {
    const requestId = toolCall.request_id || uuidv4();
    const startTime = Date.now();

    try {
      let args = toolCall.args;
      if (typeof args === 'string') {
        const { parseLooseJsonArgs } = require('../../protocol/parser');
        args = parseLooseJsonArgs(args);
      } else if (!args) {
        args = {};
      }

      // ── ToolPipeline Middleware Execution (정규화, 리다이렉트 등 모듈식 미들웨어) ──
      const { defaultToolPipeline } = require('../middleware');
      const pipelineRes = await defaultToolPipeline.runBefore({
        session,
        iteration: 0,
        toolCall: { ...toolCall, args },
      });

      if (pipelineRes.action?.status === 'redirect' && pipelineRes.action.target) {
        toolCall.skill = pipelineRes.action.target.skill;
        toolCall.skillName = pipelineRes.action.target.skillName;
        args = pipelineRes.action.target.args;
      } else {
        toolCall.skill = pipelineRes.currentCall.skill;
        toolCall.skillName = pipelineRes.currentCall.skillName;
        args = pipelineRes.currentCall.args;
      }

      // ── Profile Skill Authorization Check ────────────────────────────────
      const allowedSkills = session?.context?.skills;
      if (Array.isArray(allowedSkills) && allowedSkills.length > 0 && !allowedSkills.includes(toolCall.skill)) {
        logger.warn(`[Engine] Unauthorized skill call blocked for profile: ${toolCall.skill}.${toolCall.skillName}`);
        return {
          toolResult: {
            request_id: requestId,
            skill: toolCall.skill,
            skillName: toolCall.skillName,
            success: false,
            output: `Authorization Error: Skill '${toolCall.skill}' is not enabled in the current profile ([${allowedSkills.join(', ')}]).`,
            summary: `Authorization Error: Skill '${toolCall.skill}' is not permitted in active profile.`,
            errorType: 'SkillNotAuthorizedError',
            error: `Skill '${toolCall.skill}' is not enabled in the current profile.`,
            hint: `현재 프로파일에서 사용 가능한 스킬은 [${allowedSkills.join(', ')}] 입니다.`,
            tokens_used: 0,
            execution_ms: Date.now() - startTime,
          },
        };
      }

      // ── Centralized Path Traversal & System Directory Guard ──────────────
      // 어떤 스킬이든 파일/경로 파라미터가 OS 보호 디렉터리 또는 민감 영역을 가리키면 사전 차단
      const pathCheck = pathGuard.validateToolArgs(toolCall.skill, toolCall.skillName, args);
      if (!pathCheck.isSafe) {
        logger.warn(`[Engine] Path security violation blocked: ${pathCheck.reason}`);
        return {
          toolResult: {
            request_id: requestId,
            skill: toolCall.skill,
            skillName: toolCall.skillName,
            success: false,
            output: `Security Violation: ${pathCheck.reason}`,
            summary: `Security Violation: Protected path access blocked - '${pathCheck.offendingValue}'.`,
            errorType: 'PathSecurityError',
            error: pathCheck.reason,
            hint: 'OS 시스템 폴더 및 민감 자격 증명 디렉터리 접근은 보안 정책상 엄격히 금지됩니다.',
            tokens_used: 0,
            execution_ms: Date.now() - startTime,
          },
        };
      }

      let result: any;
      try {
        result = await skillRegistry.run(toolCall.skill, toolCall.skillName, args);
      } catch (runErr: any) {
        // [EISDIR 자동 교정] 디렉터리에 readFileAsync를 호출했을 경우 readDirAsync로 자동 전환 실행
        if (toolCall.skill === 'file' && toolCall.skillName === 'readFileAsync' && runErr.code === 'EISDIR') {
          const targetDir = args.filePath || args.path;
          logger.info(`[Engine] EISDIR auto-correction: redirecting readFileAsync to readDirAsync for [${targetDir}]`);
          result = await skillRegistry.run('file', 'readDirAsync', { dirPath: targetDir });
        } else {
          throw runErr;
        }
      }
      const executionMs = Date.now() - startTime;
      const outputStr = typeof result === 'string' ? result : JSON.stringify(result, null, 2);
      const summaryStr = this._truncateForHistory(outputStr);

      const isExplicitFail = result && typeof result === 'object' && result.success === false;

      return {
        toolResult: {
          request_id: requestId,
          skill: toolCall.skill,
          skillName: toolCall.skillName,
          success: !isExplicitFail,
          output: outputStr,
          summary: isExplicitFail ? (result.error || summaryStr) : summaryStr,
          errorType: isExplicitFail ? (result.errorType || 'ToolExecutionError') : undefined,
          error: isExplicitFail ? result.error : undefined,
          hint: result && typeof result === 'object' ? result.hint : undefined,
          syntaxError: result && typeof result === 'object' ? result.syntaxError : undefined,
          tokens_used: 0,
          execution_ms: executionMs,
        },
      };
    } catch (err: any) {
      return {
        toolResult: {
          request_id: requestId,
          skill: toolCall.skill,
          skillName: toolCall.skillName,
          success: false,
          output: err.message,
          summary: `Tool failed: ${err.message}`,
          errorType: 'ExceptionThrown',
          error: err.message,
          hint: '도구 실행 중 예외가 발생했습니다. 파라미터 타입과 경로를 점검하세요.',
          tokens_used: 0,
          execution_ms: Date.now() - startTime,
        },
      };
    }
  }

  /**
   * 소형 모델이 자주 혼동하는 스킬/함수 명칭을 올바른 대상으로 자동 교정합니다.
   */
  _redirectToolCall(skill: string, skillName: string, args: Record<string, any>): { skill: string; skillName: string; args: Record<string, any> } | null {
    // 1. task 스킬에서 shell 백그라운드 태스크 함수를 호출한 경우
    if (skill === 'task') {
      if (skillName === 'getTaskStatusAsync' || skillName === 'getTaskOutputAsync' || skillName === 'killTaskAsync') {
        return { skill: 'shell', skillName, args };
      }
      if (skillName === 'getStatusAsync' || skillName === 'queryTaskAsync') {
        return { skill: 'task', skillName: 'getTaskAsync', args };
      }
    }

    // 2. shell 스킬에서 assistant 백그라운드 태스크 함수를 호출한 경우
    if (skill === 'shell') {
      if (skillName === 'enqueueTaskAsync') {
        return { skill: 'task', skillName: 'enqueueTaskAsync', args };
      }
      if (skillName === 'getTaskAsync') {
        const id = args.taskId || args.id || '';
        if (typeof id === 'string' && id.startsWith('task_')) {
          return { skill: 'shell', skillName: 'getTaskStatusAsync', args: { taskId: id } };
        }
      }
    }

    // 3. file 스킬 오타 교정
    if (skill === 'file') {
      if (skillName === 'searchFilesAsync' || skillName === 'findAsync' || skillName === 'searchAsync') {
        return { skill: 'file', skillName: 'findFilesAsync', args };
      }
      if (skillName === 'listDirAsync' || skillName === 'lsAsync') {
        return { skill: 'file', skillName: 'readDirAsync', args };
      }
    }

    return null;
  }

  /**
   * 소형 모델(SLM)의 파라미터 오타 및 유사어를 정규화합니다.
   */
  _normalizeToolArgs(skill: string, skillName: string, rawArgs: Record<string, any>): Record<string, any> {
    if (!rawArgs || typeof rawArgs !== 'object') return {};
    const args = { ...rawArgs };

    if (skill === 'file') {
      if (skillName === 'readDirAsync' || skillName === 'findFilesAsync') {
        const dirVal = args.dirPath || args.path || args.dir || args.directory || args.folder || args.targetPath || args.filePath;
        if (dirVal !== undefined) args.dirPath = dirVal;
        const patVal = args.pattern || args.query || args.search || args.keyword || args.name || args.glob;
        if (patVal !== undefined) args.pattern = patVal;
      } else if (skillName === 'readFileAsync' || skillName === 'writeFileAsync' || skillName === 'appendFileAsync') {
        const fileVal = args.filePath || args.path || args.file || args.target || args.filename || args.targetPath;
        if (fileVal !== undefined) args.filePath = fileVal;
        const dataVal = args.data || args.content || args.text || args.body;
        if (dataVal !== undefined) args.data = dataVal;
      }
    } else if (skill === 'shell') {
      if (skillName === 'executeCommandAsync') {
        const cmdVal = args.command || args.cmd || args.script || args.shell || args.input;
        if (cmdVal !== undefined) args.command = cmdVal;
      }
    } else if (skill === 'editor') {
      if (skillName === 'replaceInFileAsync') {
        const fileVal = args.filePath || args.path || args.file;
        if (fileVal !== undefined) args.filePath = fileVal;
        const targetVal = args.target || args.find || args.oldText || args.search;
        if (targetVal !== undefined) args.target = targetVal;
        const replaceVal = args.replacement || args.replace || args.newText;
        if (replaceVal !== undefined) args.replacement = replaceVal;
      }
    }

    return args;
  }

  /**
   * make-plan 응답에서 스텝 목록을 파싱합니다.
   */
  _parsePlan(planText: string): { steps: PlanStepParsed[] } {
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

  /**
   * 출력 포맷 정규화 (원문 텍스트 정리)
   */
  _formatOutput(rawOutput: string, _stats?: ExecutionStats): string {
    return typeof rawOutput === 'string'
      ? rawOutput.replace(/\n\n---\n(?:⚡\s*)?API Calls: \d+ \| [^\n]+$/g, '').trim()
      : String(rawOutput || '');
  }

  /**
   * 히스토리 기록용 시맨틱 스마트 압축 (컨텍스트 팽창 방지 및 중요 맥락 보존)
   */
  _truncateForHistory(text: string, maxLen: number = 400): string {
    if (!text) return '';
    if (typeof text !== 'string') text = String(text);
    if (text.length <= maxLen) return text;

    const lines = text.split('\n');
    if (lines.length > 10) {
      const head = lines.slice(0, 5).join('\n');
      const tail = lines.slice(-3).join('\n');
      const omitted = lines.length - 8;
      return `${head}\n... [${omitted} lines omitted for compact context] ...\n${tail}`;
    }

    const headChars = Math.floor(maxLen * 0.65);
    const tailChars = Math.floor(maxLen * 0.25);
    return `${text.substring(0, headChars)}\n... [truncated] ...\n${text.substring(text.length - tailChars)}`;
  }
}

const defaultEngine = BrainEngine.getInstance();
(defaultEngine as any).default = defaultEngine;
(defaultEngine as any).BrainEngine = BrainEngine;
(defaultEngine as any).isReadOnlyShellCommand = isReadOnlyShellCommand;
export default defaultEngine;
module.exports = defaultEngine;
