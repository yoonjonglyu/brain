// src/core/engine/runner.ts
// Brain Harness — 애플리케이션 초기화 + run() 진입점
// 슬래시 커맨드 처리기는 slash-commands.ts로 모듈화되었습니다.

import PATHS from '../../infra/paths';
import config from '../../infra/config';
import logger from '../../infra/log';
import modelManager from '../../models';
import stateManager from '../../infra/state';
import contextManager from '../context/context';
import budgetManager from '../context/budget';
import engine from './engine';
import orchestrator from '../skills/orchestrator';
import outputInterceptor from '../../guards/output-interceptor';
import FlagParser from '../utils/flag-parser';
import { executeSlashCommand } from './slash-commands';
import { resolveHistoryLimit, isPersonaProfile } from '../profile/profile-utils';
import { globalEventBus, TurnCompletedPayload } from '../../kernel';
import type { Session, EngineResult, ConversationHistoryItem } from 'types';
import type { ProgressCallback } from './engine';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const skillbookManager = require('../../agent-tools');

export class BrainRunner {
  private static instance: BrainRunner | null = null;

  public static getInstance(): BrainRunner {
    if (!BrainRunner.instance) {
      BrainRunner.instance = new BrainRunner();
    }
    return BrainRunner.instance;
  }
  /**
   * 하네스를 구성하는 모든 모듈러 시스템의 라이프사이클을 초기화합니다.
   * @returns {Promise<Object>} 초기화된 세션 객체
   */
  async initialize(): Promise<Session> {
    try {
      // 1. 로거 초기화
      const logDir = config.get('paths.logs');
      logger.init(logDir);

      // 2. 세션 로드 + 컨텍스트 정규화 (레거시 마이그레이션 및 프로파일 바인딩)
      stateManager.setStateDir(PATHS.sessions);
      const session = stateManager.loadSession(config.get('default.session'));
      contextManager.normalize(session);

      if (!session.profile || !session.profile.profileId || !session.context?.runtime) {
        orchestrator.bindProfile(session, session.profile?.profileId || config.get('default.profile', 'developer'));
      }
      stateManager.saveSession(session);

      // 3. 모델 매니저 초기화
      await modelManager.init();
      const activeModel = session.context.model || config.get('default.model');
      modelManager.setActiveModel(activeModel);
      logger.info('[Runner] Model manager initialized.', { activeModel } as any);

      // 4. 스킬북 확인
      const skills = Object.keys(skillbookManager).filter((k) => k !== 'run' && k !== 'getFunctionMetadata');
      logger.info(`[Runner] Loaded skills: [${skills.join(', ')}]`);

      logger.info('[Runner] Brain Harness ready.');
      return session;
    } catch (error: any) {
      console.error('[Runner] Initialization failed:', error.message);
      throw error;
    }
  }

  /**
   * 사용자 입력을 에이전트 엔진에 전달하고 결과를 반환합니다.
   * 반환 형태: { output: string, stats: Object, interrupted?: boolean }
   */
  async run(
    session: Session,
    userInput: string,
    history: ConversationHistoryItem[] = [],
    onProgress: ProgressCallback | null = null
  ): Promise<EngineResult> {
    // 0. 사용자 입력 가드레일 사전 검사
    const inputCheck: any = outputInterceptor.interceptInput(userInput);
    if (!inputCheck.isValid) {
      logger.warn(`[Runner] Input Guardrail breached: ${inputCheck.reason}`);
      return {
        output: `⚠️ 보안 가드레일 위반: ${inputCheck.reason}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    // 1. 슬래시 커맨드 및 인라인 플래그 전역 파싱 (CLI, Web, API 공통 처리)
    const parsedInput = FlagParser.parse(userInput);

    if (parsedInput.command) {
      // /plan <작업 내용> 키워드 직접 실행인 경우 플랜 파이프라인으로 직행
      if (parsedInput.command === '/plan' && parsedInput.args.length > 1) {
        const firstArg = parsedInput.args[1].toLowerCase();
        const isToggle = ['on', 'off', 'enable', 'disable', 'status'].includes(firstArg);
        if (!isToggle) {
          const taskPrompt = parsedInput.args.slice(1).join(' ').trim();
          if (!session.profile || !session.profile.profileId) {
            orchestrator.bindProfile(session, config.get('default.profile', 'developer'));
          }
          const planStats = { apiCalls: 0, tokens: 0 };
          const planResult = await engine._runPlanMode(session, taskPrompt, history, planStats, onProgress);
          if (!session.history) session.history = [];
          session.history.push({ input: taskPrompt, output: planResult.output });
          this._autoReflectExperience(taskPrompt, planResult, session);
          if (session.profile?.profileId) {
            if (!session.profileHistories) session.profileHistories = {};
            session.profileHistories[session.profile.profileId] = [...session.history];
          }
          stateManager.saveSession(session);
          return planResult;
        }
      }

      const slashResult = await this.handleSlashCommand(session, userInput);
      if (slashResult) {
        stateManager.saveSession(session);
        return slashResult;
      }
    }

    // 2. 프로파일 보장
    if (!session.profile || !session.profile.profileId) {
      orchestrator.bindProfile(session, config.get('default.profile', 'developer'));
    }

    // 3. 슬라이딩 윈도우 히스토리 롤링 요약 및 과거 도구 관찰값 감쇠 (CLI, Telegram, Web, Worker 공통)
    const activeWindow = resolveHistoryLimit(session.profile);
    if (Array.isArray(history) && history.length > 1) {
      budgetManager.autoDecayObservations(history);
    }

    try {
      const result = await engine.run(session, userInput, history, onProgress);
      if (!session.history) session.history = [];
      session.history.push({ input: userInput, output: result.output });
      this._autoReflectExperience(userInput, result, session);
      budgetManager.compactSessionHistory(session, activeWindow);
      if (session.profile?.profileId) {
        if (!session.profileHistories) session.profileHistories = {};
        session.profileHistories[session.profile.profileId] = [...session.history];
      }
      stateManager.saveSession(session);
      return result;
    } catch (error: any) {
      logger.error(`[Runner] Execution failed: ${error.message}`, { error } as any);
      return {
        output: `❌ Execution Error: ${error.message}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
  }

  /**
   * Google Research Harness² Two-Level Recursion (PPC + Experience Reflection) 파이프라인으로 실행합니다.
   */
  async runRecursive(session: Session, userInput: string, history: ConversationHistoryItem[] = []): Promise<EngineResult> {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const harness2Loop = require('./harness2-loop');
    return harness2Loop.runWithRefinedHarness(session, userInput, async (sess: Session, refinedHarness: any, prompt: string) => {
      if (!sess.context.guidance) sess.context.guidance = '';
      const harnessSection = refinedHarness.toSystemPromptSection();
      const enrichedPrompt = `${harnessSection}\n${prompt}`;

      const res = await engine.run(sess, enrichedPrompt, history);
      stateManager.saveSession(sess);
      return res;
    });
  }

  /**
   * HITL 인터럽트 작업에 대한 승인/거절 처리 후 세션 재개
   */
  async resume(session: Session, interruptId: string, approved: boolean, feedback: string = ''): Promise<EngineResult> {
    try {
      const result = await engine.resume(session, interruptId, approved, feedback);
      if (!session.history) session.history = [];
      session.history.push({
        input: feedback || (approved ? '[HITL Approved]' : '[HITL Rejected]'),
        output: result.output,
      });
      if (approved) {
        this._autoReflectExperience(feedback || 'HITL Resume Task', result, session);
      }
      if (session.profile?.profileId) {
        if (!session.profileHistories) session.profileHistories = {};
        session.profileHistories[session.profile.profileId] = [...session.history];
      }
      stateManager.saveSession(session);

      // 백그라운드 비서 태스크(assistant-task-*) 세션인 경우 태스크 큐 및 크론 스케줄 동기화
      const sessId = session?.sessionId || (session as any)?.id || '';
      if (typeof sessId === 'string' && sessId.startsWith('assistant-')) {
        try {
          const assistant = require('../../modules/tasks/assistant');
          const taskId = sessId.replace(/^assistant-/, '');
          if (typeof assistant.syncHitlDecision === 'function') {
            assistant.syncHitlDecision(taskId, approved, result, feedback);
          }
        } catch (syncErr: any) {
          logger.warn(`[Runner] Failed to sync HITL decision to Assistant: ${syncErr.message}`);
        }
      }

      return result;
    } catch (error: any) {
      logger.error(`[Runner] Resume failed: ${error.message}`, { error } as any);
      return {
        output: `❌ Resume Error: ${error.message}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
  }

  /**
   * 프로파일 강제 전환
   */
  switchProfile(session: Session, profileId: string): Session {
    orchestrator.switchProfile(session, profileId);
    stateManager.saveSession(session);
    return session;
  }

  /**
   * 태스크 완료 후 도구 실행 및 성패 궤적을 분석하여 DomainLibrary에 실증 교훈을 자동 반영 (Google Research Harness² 완전 자율 학습)
   */
  _autoReflectExperience(taskPrompt: string, result: EngineResult | any, session?: Session): void {
    if (!taskPrompt || !result) return;
    try {
      const domainLibrary = require('../memory/domain-library');
      const toolCalls = [];

      if (Array.isArray(result.history)) {
        for (const h of result.history) {
          if (typeof h === 'object' && typeof h.output === 'string') {
            if (h.output.includes('<tool_observation')) {
              const isError = h.output.includes('status="error"') ||
                              h.output.includes('success="false"') ||
                              h.output.includes('ErrorType:') ||
                              h.output.includes('ExceptionThrown');
              const toolMatch = h.output.match(/skill="([^"]+)"/);
              toolCalls.push({
                tool: toolMatch ? toolMatch[1] : 'tool_execution',
                output: h.output.slice(0, 300),
                error: isError ? h.output.slice(0, 300) : null,
              });
            }
          }
        }
      }

      const profileId = session?.profile?.profileId || session?.context?.role || 'developer';
      const isConversational =
        profileId === 'chat' ||
        Boolean(session?.profile?.isConversational) ||
        session?.profile?.category === 'persona' ||
        isPersonaProfile(session?.profile, profileId);
      const isGreeting = /^(안녕|반가워|하이|hello|hi|hey|good\s*(morning|afternoon|evening))/i.test(taskPrompt.trim());
      const isSuccess = !result.error && !result.interrupted;
      const isTestSession =
        process.env.NODE_ENV === 'test' ||
        process.env.BRAIN_TEST_RUN === 'true' ||
        session?.metadata?.isTest === true ||
        (session?.id && (session.id.startsWith('test-') || session.id.includes('test_')));

      // 1. Google Research Harness² 기술 교훈 라이브러리 반영 (순수 기술 작업/도구 실행 시에만)
      if (!((isConversational || isGreeting) && toolCalls.length === 0)) {
        domainLibrary.reflect({
          taskPrompt,
          resultOutput: result.output || '',
          toolCalls,
          success: isSuccess,
        });

        if (typeof domainLibrary.reflectGenerativeAsync === 'function') {
          void domainLibrary.reflectGenerativeAsync({
            taskPrompt,
            resultOutput: result.output || '',
            toolCalls,
            success: isSuccess,
          }).catch((err: any) => {
            logger.debug(`[DomainLibrary] Async generative reflection skipped: ${err.message}`);
          });
        }
      }

      // 2. Publish turn:completed event via Kernel EventBus (decoupled modules subscribe to this)
      if (session && !isTestSession && !result.interrupted) {
        const isSafetyRefusalResult = Boolean((result as any).isSafetyRefusal);
        globalEventBus.emit<TurnCompletedPayload>('turn:completed', {
          session,
          sessionId: session?.id,
          profileId,
          taskPrompt,
          output: result.output || '',
          toolCalls,
          isSuccess,
          isConversational,
          isSafetyRefusal: isSafetyRefusalResult,
          interrupted: result.interrupted,
        });

        // Profile Episodic Memory (Core Memory System)
        if (profileId && !isSafetyRefusalResult) {
          const profileMemory = require('../memory/profile-memory').default || require('../memory/profile-memory');
          const cleanPrompt = taskPrompt.trim().replace(/\s+/g, ' ').slice(0, 100);
          const cleanAnswer = (result.output || '').replace(/<[^>]+>/g, ' ').trim().replace(/\s+/g, ' ').slice(0, 100);
          const episodeSummary = cleanAnswer ? `Q: ${cleanPrompt} ➔ A: ${cleanAnswer}` : cleanPrompt;

          profileMemory.recordEpisode(profileId, episodeSummary, {
            outcome: isSuccess ? 'success' : 'failure',
            details: { hasTools: toolCalls.length > 0 },
          });

          if (typeof profileMemory.autoCompactAsync === 'function') {
            profileMemory.autoCompactAsync(profileId, 15).catch((err: any) => {
              logger.debug(`[ProfileMemory] Generative autoCompact skipped: ${err.message}`);
            });
          }
        }
      }

      // 4. Hermes 자가 기억 넛지 (Autonomous Preference & Rule Persistence):
      // 사용자가 명시적인 규칙/선호("기억해", "앞으로 ~해줘", "항상 ~지켜줘")를 지시했으나 memory 도구 호출 없이 응답한 경우 자동 영구 기록
      if (session && !isTestSession && !isConversational && isSuccess) {
        const usedMemoryTool = toolCalls.some((tc: any) => tc.tool === 'memory');
        const prefRulePattern = /(?:기억해\s*줘|기억해\s*두|꼭\s*기억해|앞으로는?\s+항상|항상\s+.*(?:해\s*줘|지켜\s*줘|사용해\s*줘)|remember\s+(?:that|to)\b|always\s+use\b)/i;
        if (!usedMemoryTool && prefRulePattern.test(taskPrompt) && taskPrompt.length <= 300) {
          const longTermMemory = require('../memory/long-term-memory').default || require('../memory/long-term-memory');
          longTermMemory.appendEntry('User Preferences & Guidelines', taskPrompt.trim());
          logger.info(`[Runner] Hermes Auto-Memory Nudge persisted user rule: "${taskPrompt.trim().slice(0, 80)}"`);
        }
      }
    } catch (reflectErr: any) {
      logger.warn(`[Runner] Auto-reflection failed: ${reflectErr.message}`);
    }
  }

  /**
   * 등록된 프로파일 목록 반환
   */
  listProfiles() {
    return orchestrator.listProfiles();
  }

  /**
   * 전역 슬래시 커맨드 처리 (slash-commands.ts 모듈로 위임)
   */
  async handleSlashCommand(session: Session, input: string): Promise<EngineResult | null> {
    return executeSlashCommand(this, session, input);
  }

  /**
   * 전체 스킬북 카탈로그 반환
   */
  listSkills() {
    const skillbook = require('../../agent-tools');
    return skillbook.listSkills ? skillbook.listSkills() : [];
  }
}

const defaultRunner = BrainRunner.getInstance();
(defaultRunner as any).default = defaultRunner;
(defaultRunner as any).BrainRunner = BrainRunner;
export default defaultRunner;
module.exports = defaultRunner;
