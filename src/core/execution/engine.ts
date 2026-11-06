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
import agentLoop from '../engine/agent-loop';
import planCoordinator from '../engine/plan-coordinator';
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
    return planCoordinator.runPlanMode(
      session,
      userInput,
      history,
      stats,
      onProgress,
      (sess, input, hist, st, iter, prog, mod) => this._runStep(sess, input, hist, st, iter, prog, mod)
    );
  }

  /**
   * 단일 스텝: Reasoning → Action → Observation 루프 (AgentLoop 위임)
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
    return agentLoop.runStep(
      session,
      input,
      history,
      stats,
      startIteration,
      onProgress,
      modelOverride,
      {
        executeTool: (tc, sess) => this._executeTool(tc, sess),
        isReadOnlyShellCommand: (cmd) => isReadOnlyShellCommand(cmd),
        formatOutput: (raw) => this._formatOutput(raw),
        truncateForHistory: (text: string, maxLen?: number) => this._truncateForHistory(text, maxLen),
      }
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
   * make-plan 응답에서 스텝 목록을 파싱합니다 (PlanCoordinator 위임).
   */
  _parsePlan(planText: string): { steps: PlanStepParsed[] } {
    return planCoordinator.parsePlan(planText);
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
