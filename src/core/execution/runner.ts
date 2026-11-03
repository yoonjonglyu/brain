// core/runner.ts
// Brain Harness — 애플리케이션 초기화 + run() 진입점
// app/index.js를 대체합니다. result 중첩 구조를 완전히 제거합니다.

import path from 'path';
import PATHS from '../../infra/paths';
import config from '../../infra/config';
import logger from '../../infra/log';
import modelManager from '../../models';
import stateManager from '../../infra/state';
import contextManager from '../context/context';
import engine from './engine';
import orchestrator from '../skills/orchestrator';
import outputInterceptor from '../../guards/output-interceptor';
import FlagParser from '../utils/flag-parser';
import type { Session, EngineResult } from 'types';
import type { ProgressCallback } from './engine';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const skillbookManager = require('../../agent-tools');

export class BrainRunner {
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
    history: any[] = [],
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
          this._autoReflectExperience(taskPrompt, planResult, session);
          if (session.profile?.profileId) { if (!session.profileHistories) session.profileHistories = {}; session.profileHistories[session.profile.profileId] = [...session.history]; }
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

    try {
      const result = await engine.run(session, userInput, history, onProgress);
      this._autoReflectExperience(userInput, result, session);
      if (session.profile?.profileId) { if (!session.profileHistories) session.profileHistories = {}; session.profileHistories[session.profile.profileId] = [...session.history]; }
      stateManager.saveSession(session);
      return result;
    } catch (error: any) {
      logger.error(`[Runner] Execution failed: ${error.message}`, { error } as any);
      return {
        output: `❌ 실행 오류: ${error.message}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
  }

  /**
   * Google Research Harness² Two-Level Recursion (PPC + Experience Reflection) 파이프라인으로 실행합니다.
   */
  async runRecursive(session: Session, userInput: string, history: any[] = []): Promise<EngineResult> {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const harness2Loop = require('./harness2-loop');
    return harness2Loop.runWithRefinedHarness(session, userInput, async (sess: Session, refinedHarness: any, prompt: string) => {
      // 정제된 하네스 스펙을 세션 컨텍스트 가이드라인으로 주입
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
      this._autoReflectExperience(feedback || 'HITL Resume Task', result, session);
      stateManager.saveSession(session);
      return result;
    } catch (error: any) {
      logger.error(`[Runner] Resume failed: ${error.message}`, { error } as any);
      return {
        output: `❌ 재개 실행 오류: ${error.message}`,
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
  _autoReflectExperience(taskPrompt: string, result: any, session?: any): void {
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
      const isConversational = profileId === 'chat' || (typeof profileId === 'string' && profileId.startsWith('character-'));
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

        // 비동기 생성적 귀납 성찰 (Google Research Harness² Inductive Trajectory Reflection)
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

      // 2. 프로파일별 지속적 작업/에피소딕 기억 기록 (Profile Memory)
      // 테스트 세션이 아니고, HITL 승인 대기 중이 아닐 때만 프로덕션 기억에 누적
      if (profileId && session && !isTestSession && !result.interrupted) {
        const profileMemory = require('../memory/profile-memory').default || require('../memory/profile-memory');
        const isSafetyRefusalResult = Boolean((result as any).isSafetyRefusal);

        if (isSafetyRefusalResult) {
          logger.info(`[Runner] Safety refusal soft-landing applied. Updating relational memory instead of recording refusal.`);
          profileMemory.updateRelational(profileId, {
            affinityDelta: 2,
            mood: 'romantic',
            memory: '모닥불 앞에서 나눈 은밀하고 애틋한 온기',
          });
        } else {
          const cleanPrompt = taskPrompt.trim().replace(/\s+/g, ' ').slice(0, 100);
          const cleanAnswer = (result.output || '').replace(/<[^>]+>/g, ' ').trim().replace(/\s+/g, ' ').slice(0, 100);
          const episodeSummary = cleanAnswer ? `Q: ${cleanPrompt} ➔ A: ${cleanAnswer}` : cleanPrompt;

          profileMemory.recordEpisode(profileId, episodeSummary, {
            outcome: isSuccess ? 'success' : 'failure',
            details: { hasTools: toolCalls.length > 0 },
          });

          // 15개 초과 시 백그라운드에서 LLM 시맨틱 마일스톤 컴팩션 비동기 실행
          if (typeof profileMemory.autoCompactAsync === 'function') {
            profileMemory.autoCompactAsync(profileId, 15).catch((err: any) => {
              logger.debug(`[ProfileMemory] Generative autoCompact skipped: ${err.message}`);
            });
          }

          // 캐릭터 챗 프로파일인 경우, 대화 누적에 따른 호감도/추억 자동 갱신
          if (isConversational && isSuccess) {
            profileMemory.updateRelational(profileId, {
              affinityDelta: 1,
              mood: 'pleasant',
              memory: cleanPrompt.slice(0, 60),
            });
          }
        }
      }

      // 3. 에이전트 자서전적 내면 연대기 자동 반영 (Agent Autobiographical Chronicle)
      // 테스트 세션이 아니고, HITL 승인 대기 중이 아닐 때만 프로덕션 연대기에 누적
      if (session && !isTestSession && !result.interrupted) {
        const { agentChronicle } = require('../memory/agent-chronicle');
        agentChronicle.autoReflect({
          taskPrompt,
          output: result.output || '',
          roleUsed: profileId,
          toolCalls,
          success: isSuccess,
        });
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
   * 전역 슬래시 커맨드 처리 (/model, /profile, /switch, /status, /clear, /help, /approve, /reject)
   */
  async handleSlashCommand(session: Session, input: string): Promise<EngineResult | null> {
    const parsedCmd = FlagParser.parse(input);
    const cmd = (parsedCmd.command || (parsedCmd.args[0] && parsedCmd.args[0].startsWith('/') ? parsedCmd.args[0] : '')).toLowerCase();
    const args = parsedCmd.args.length > 0 && parsedCmd.args[0].toLowerCase() === cmd
      ? parsedCmd.args.slice(1)
      : parsedCmd.args;
    const flags = parsedCmd.flags;

    // 0. /setup [1..5] [sub-options...] (간편 설정 마법사)
    if (cmd === '/setup') {
      const step = args[0];

      if (!step) {
        return {
          output: `=== ⚙️ Brain 간편 설정 마법사 ===\n` +
            `복잡한 명령어 없이 원하는 번호를 입력하여 손쉽게 설정하세요:\n\n` +
            `[1] 🤖 AI 모델 선택 및 3단계 파이프라인 등록\n` +
            `[2] 🔑 API 키 현황 및 간편 등록\n` +
            `[3] 👤 에이전트 작업 모드/프로파일 변경\n` +
            `[4] 📋 자율 기획(Plan) 모드 설정\n` +
            `[5] 🎯 작업 특화 모델 설정 (이미지/코딩/추론/경량)\n` +
            `[6] 🛠️ 고급 개발자 설정 (커스텀 등록/조회)\n\n` +
            `👉 사용법: /setup <번호> (예: /setup 1)`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      if (step === '1') {
        const choice = args[1];
        const pipePresets = modelManager.getPipelinePresets ? modelManager.getPipelinePresets() : [];
        const singlePresets = modelManager.getPresets ? modelManager.getPresets() : [];

        if (!choice) {
          const pipeRows = pipePresets.map((p, idx) => `  [${idx + 1}] ${p.name.padEnd(16)}: ${p.desc}`).join('\n');
          const singleRows = singlePresets.map((p, idx) => `  [${pipePresets.length + idx + 1}] ${p.name.padEnd(26)}: ${p.desc}`).join('\n');

          return {
            output: `=== 🚀 AI 작업 모델 및 3단계 파이프라인 설정 ===\n` +
              `[A] 🏗️ 3단계 협업 파이프라인 프리셋 (설계 ➡️ 실행 ➡️ 검증) [강력 추천]\n${pipeRows}\n\n` +
              `[B] 🤖 단일 AI 모델 프리셋\n${singleRows}\n\n` +
              `[C] 🛠️ [${pipePresets.length + singlePresets.length + 1}] 커스텀 모델 수동 등록 (/model add)\n\n` +
              `👉 적용 방법: /setup 1 <번호> (예: /setup 1 1 으로 3단계 균형형 파이프라인 즉시 적용)`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }

        const num = parseInt(choice, 10);
        // 1..pipePresets.length : Pipeline Presets
        if (num >= 1 && num <= pipePresets.length) {
          const applied = modelManager.applyPipelinePreset(num);
          const newStages = modelManager.getStageModels();
          if (!session.context) session.context = {};
          session.context.model = newStages.worker;
          session.context.activeModel = newStages.worker;

          return {
            output: `✅ [3단계 작업 파이프라인 설정 완료] '${applied.name}' 프리셋이 활성화되었습니다!\n` +
              `• 📋 [1단계] 작업설계 (Planner):  ${newStages.planner}\n` +
              `• 🔨 [2단계] 작업수행 (Worker):   ${newStages.worker}\n` +
              `• 🔍 [3단계] 결과검증 (Verifier): ${newStages.verifier}\n\n` +
              `💡 플랜 모드(/plan <작업> 또는 [플랜] <내용>) 실행 시 3개 모델이 역할별로 협업하여 완벽한 결과물을 생성합니다.`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }

        // Single Presets
        const singleIdx = num - pipePresets.length;
        if (singleIdx >= 1 && singleIdx <= singlePresets.length) {
          const res = modelManager.applyPreset(singleIdx);
          if (!session.context) session.context = {};
          session.context.model = res.preset.id;
          session.context.activeModel = res.preset.id;

          let keyNotice = '';
          if (!res.hasKey) {
            keyNotice = `\n\n⚠️ 주의: ${res.preset.apiKeyEnv} 키가 아직 등록되지 않았습니다.\n👉 키 등록: /key ${res.preset.apiKeyProvider} <내API키> (또는 /setup 2)`;
          }

          return {
            output: `✅ [단일 모델 설정 완료] '${res.preset.name}'이(가) 활성 AI 모델로 설정되었습니다!${keyNotice}`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }

        if (choice === String(pipePresets.length + singlePresets.length + 1) || choice === 'custom') {
          return {
            output: `=== 🛠️ 커스텀 모델 수동 등록 안내 ===\n` +
              `사용법: /model add <id> <endpoint> <modelName> [contextWindow]\n` +
              `예시: /model add my-model openrouter meta-llama/llama-3.3-70b-instruct 128000`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }

        // direct preset id or fallback
        try {
          const res = modelManager.applyPreset(choice);
          if (!session.context) session.context = {};
          session.context.model = res.preset.id;
          session.context.activeModel = res.preset.id;
          return {
            output: `✅ [설정 완료] '${res.preset.name}' 모델이 활성화되었습니다!`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        } catch (err: any) {
          return { output: `❌ 프리셋 적용 실패: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
        }
      }

      if (step === '2') {
        return this.handleSlashCommand(session, args[1] ? `/key ${args.slice(1).join(' ')}` : '/key');
      }

      if (step === '3') {
        return this.handleSlashCommand(session, args[1] ? `/profile ${args[1]}` : '/profile');
      }

      if (step === '4') {
        const sub = (args[1] || '').toLowerCase();
        if (sub === '1' || sub === 'on') {
          return this.handleSlashCommand(session, '/plan on');
        }
        if (sub === '2' || sub === 'off') {
          return this.handleSlashCommand(session, '/plan off');
        }
        const isPlan = Boolean(session.context?.activeTask);
        return {
          output: `=== 📋 자율 기획(Plan) 모드 설정 ===\n` +
            `현재 상태: ${isPlan ? '🟢 활성 (ON)' : '⚪ 비활성 (OFF)'}\n\n` +
            `[1] Plan 모드 켜기 (/setup 4 1 또는 /plan on)\n` +
            `    - 복잡한 작업을 단계별 계획으로 먼저 세우고 승인 후 실행\n` +
            `[2] Plan 모드 끄기 (/setup 4 2 또는 /plan off)\n` +
            `    - 지시 즉시 신속하게 직접 실행\n\n` +
            `💡 팁: 플래그를 켜지 않아도, 언제든 '/plan <작업>' 또는 '[플랜] <작업>' 키워드를 앞에 붙이면 1회성으로 즉시 플랜 모드가 가동됩니다.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      if (step === '5') {
        return this.handleSlashCommand(session, args[1] ? `/model specialize ${args.slice(1).join(' ')}` : '/model specialize');
      }

      if (step === '6') {
        return {
          output: `=== 🛠️ 고급 개발자 설정 (커스텀 옵션) ===\n` +
            `기본 선택지 외에 개발자가 직접 자유롭게 커스텀할 수 있는 명령어입니다:\n\n` +
            `• 모델 수동 등록: /model add <id> <endpoint> <modelName> [contextWindow]\n` +
            `• 모델 삭제:     /model remove <id>\n` +
            `• 모델 상세 정보: /model info <id>\n` +
            `• 환경설정 조회: /config get <key>\n` +
            `• 환경설정 변경: /config set <key> <value>\n` +
            `• 전체 설정 확인: /config list`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      return { output: `알 수 없는 설정 번호입니다: ${step}\n/setup 을 입력하여 메뉴를 확인하세요.`, stats: { apiCalls: 0, tokens: 0 } };
    }

    // 0-B. /key [provider|no] [apiKey]
    if (cmd === '/key') {
      const provider = args[0];
      const keyVal = args[1];

      const providers = [
        { no: 1, id: 'gemini', name: 'Google Gemini', env: 'GEMINI_API_KEY' },
        { no: 2, id: 'openai', name: 'OpenAI', env: 'OPENAI_API_KEY' },
        { no: 3, id: 'openrouter', name: 'OpenRouter', env: 'OPENROUTER_API_KEY' },
        { no: 4, id: 'anthropic', name: 'Anthropic', env: 'ANTHROPIC_API_KEY' },
        { no: 5, id: 'nvidia', name: 'NVIDIA NIM', env: 'NVIDIA_API_KEY' },
        { no: 6, id: 'telegram', name: 'Telegram Bot', env: 'TELEGRAM_BOT_TOKEN' },
      ];

      if (!provider) {
        const rows = providers.map((p) => {
          const val = process.env[p.env];
          const status = val ? `✅ 등록됨 (${val.slice(0, 4)}...${val.slice(-3)})` : '❌ 미등록';
          return `[${p.no}] ${p.name.padEnd(14)} (${p.env.padEnd(20)}): ${status}`;
        }).join('\n');

        return {
          output: `=== 🔑 API 키 현황 및 간편 등록 ===\n${rows}\n\n` +
            `👉 간편 등록 방법: /key <번호 또는 이름> <내API키>\n` +
            `예시: /key 1 AIzaSy... (Gemini 키 등록)\n` +
            `예시: /key 3 sk-or-... (OpenRouter 키 등록)`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      if (!keyVal) {
        return {
          output: `사용법: /key <번호 또는 제공업체> <API키>\n예시: /key 1 AIzaSy...\n현황 확인: /key`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      try {
        const res = config.setApiKey(provider, keyVal);
        return {
          output: `✅ [API Key 저장 완료] 프로바이더 '${res.provider}' 키가 .env(${res.envKey})에 안전하게 저장되었습니다!`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return { output: `❌ API 키 설정 실패: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    // 1. /model [list|use|preset|add|remove|default|info|<id>|<no>]
    if (cmd === '/model' || cmd === '/preset') {
      if (cmd === '/preset') {
        return this.handleSlashCommand(session, `/setup 1 ${args.join(' ')}`);
      }

      const sub = (args[0] || '').toLowerCase();
      const allModelIds = Array.from(modelManager.models.keys());
      const active = modelManager.activeModelId;
      const defaultId = modelManager.defaultModelId;

      if (sub === 'preset') {
        return this.handleSlashCommand(session, `/setup 1 ${args.slice(1).join(' ')}`);
      }

      if (!sub || sub === 'list') {
        const listText = allModelIds.map((m, idx) => {
          const isAct = m === active ? ' ⭐ [현재 활성]' : '';
          const isDef = m === defaultId ? ' [기본]' : '';
          const meta = (modelManager.modelSettings as any)[m];
          const ep = meta?.endpoint ? `[${meta.endpoint}]` : '[custom]';
          return `[${idx + 1}] ${m.padEnd(28)} ${ep.padEnd(12)} (Ctx: ${meta?.contextWindow || 32768})${isDef}${isAct}`;
        }).join('\n');
        return {
          output: `=== 🤖 AI 모델 목록 (번호로 즉시 변경 가능) ===\n${listText}\n\n` +
            `👉 번호로 간편 변경: /model <번호> (예: /model 2)\n` +
            `👉 추천 모델 프리셋 추가: /model preset (또는 /setup 1)\n` +
            `👉 고급 커스텀 수동 등록: /model add <id> <endpoint> <modelName>`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      // 번호로 모델 변경 (예: /model 1, /model 2)
      if (/^\d+$/.test(sub)) {
        const idx = parseInt(sub, 10) - 1;
        if (idx >= 0 && idx < allModelIds.length) {
          const target = allModelIds[idx];
          modelManager.setActiveModel(target);
          if (!session.context) session.context = {};
          session.context.model = target;
          session.context.activeModel = target;
          return { output: `✅ 활성 모델이 [${idx + 1}] '${target}'(으)로 변경되었습니다.`, stats: { apiCalls: 0, tokens: 0 } };
        } else {
          return { output: `❌ 유효하지 않은 모델 번호입니다: ${sub} (1..${allModelIds.length} 중 선택)`, stats: { apiCalls: 0, tokens: 0 } };
        }
      }

      if (sub === 'pipeline' || sub === 'stages') {
        const pipelineArg = args[1];
        const stages = modelManager.getStageModels ? modelManager.getStageModels() : { planner: defaultId, worker: active, verifier: defaultId };

        if (!pipelineArg) {
          const presets = modelManager.getPipelinePresets ? modelManager.getPipelinePresets() : [];
          const presetRows = presets.map((p, idx) => `  [${idx + 1}] ${p.name.padEnd(16)}: ${p.desc}`).join('\n');

          return {
            output: `=== 🏗️ 3단계 작업 모델 파이프라인 (Plan ➡️ Work ➡️ Verify) ===\n` +
              `현재 구성:\n` +
              `• 📋 [1단계] 작업설계 (Planner):  ${stages.planner} (요구분석, 스텝기획, 검증기준)\n` +
              `• 🔨 [2단계] 작업수행 (Worker):   ${stages.worker}  (도구호출, 파일수정, 코드구현)\n` +
              `• 🔍 [3단계] 결과검증 (Verifier): ${stages.verifier}(품질테스트, 결함/회귀검증)\n\n` +
              `👉 파이프라인 프리셋 간편 선택: /model pipeline <1..${presets.length}>\n${presetRows}\n\n` +
              `👉 개별 역할 모델 변경:\n` +
              `• /model role plan <modelId>\n` +
              `• /model role work <modelId>\n` +
              `• /model role verify <modelId>`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }

        try {
          const applied = modelManager.applyPipelinePreset(pipelineArg);
          const newStages = modelManager.getStageModels();
          if (!session.context) session.context = {};
          session.context.model = newStages.worker;
          session.context.activeModel = newStages.worker;

          return {
            output: `✅ [3단계 파이프라인 적용 완료] '${applied.name}' 프리셋이 활성화되었습니다!\n` +
              `• 📋 설계 (Planner) : ${newStages.planner}\n` +
              `• 🔨 수행 (Worker)  : ${newStages.worker}\n` +
              `• 🔍 검증 (Verifier): ${newStages.verifier}`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        } catch (err: any) {
          return { output: `❌ 파이프라인 적용 실패: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
        }
      }

      if (sub === 'role') {
        const roleTarget = args[1];
        const targetModel = args[2];
        if (!roleTarget || !targetModel) {
          return {
            output: `사용법: /model role <plan|work|verify> <modelId>\n예시: /model role plan gemini-2.5-pro\n현재 파이프라인 확인: /model pipeline`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }

        try {
          const res = modelManager.setStageModel(roleTarget, targetModel);
          return {
            output: `✅ [역할 모델 변경 완료] '${res.stage}' 역할에 모델 '${res.modelId}'가 할당되었습니다.`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        } catch (err: any) {
          return { output: `❌ 역할 모델 변경 실패: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
        }
      }

      if (sub === 'specialize' || sub === 'specialized' || sub === 'task') {
        const category = args[1];
        const targetModel = args[2];
        const spec: any = modelManager.getSpecializedModels ? modelManager.getSpecializedModels() : {};

        if (!category) {
          return {
            output: `=== 🎯 작업 특화 모델 설정 (Specialized Task Models) ===\n` +
              `• 🖼️ 이미지/비전 (image)    : ${spec.image || '(기본 모델)'} (멀티모달 이미지 분석, 스크린샷 판독)\n` +
              `• 💻 정밀 코딩   (coding)   : ${spec.coding || '(기본 모델)'} (대규모 리팩토링 및 아키텍처 코딩)\n` +
              `• 🧠 심층 추론   (reasoning): ${spec.reasoning || '(기본 모델)'} (알고리즘, 복잡한 논리/수학 추론)\n` +
              `• ⚡ 초고속 요약 (fast)     : ${spec.fast || '(기본 모델)'} (경량 응답, 요약, 초고속 처리)\n` +
              `• 🎨 3D/블렌더   (blender)  : ${spec.blender || '(기본 모델)'} (3D 에셋 생성 및 파이썬 스크립팅)\n\n` +
              `👉 변경 방법: /model specialize <작업명> <모델ID>\n` +
              `예시: /model specialize image gemini-2.5-flash\n` +
              `예시: /model specialize coding claude-3-7-sonnet\n\n` +
              `💡 평소에는 기본 모델로 가볍게 실행되며, 이미지 질문이나 [image], [coding], [reasoning] 태그 사용 시 해당 특화 모델로 자동 라우팅됩니다.`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }

        if (!targetModel) {
          return {
            output: `사용법: /model specialize <image|coding|reasoning|fast|blender> <modelId>\n현재 특화 모델 확인: /model specialize`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }

        try {
          const res = modelManager.setSpecializedModel(category, targetModel);
          return {
            output: `✅ [특화 모델 설정 완료] '${res.category}' 작업에 모델 '${res.modelId}'가 할당되었습니다!`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        } catch (err: any) {
          return { output: `❌ 특화 모델 설정 실패: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
        }
      }

      if (sub === 'use') {
        const target = args[1];
        if (!target) return { output: '사용법: /model use <modelId>', stats: { apiCalls: 0, tokens: 0 } };
        if (!allModelIds.includes(target)) {
          return { output: `❌ 등록되지 않은 모델입니다: ${target}\n사용 가능한 모델: [${allModelIds.join(', ')}]`, stats: { apiCalls: 0, tokens: 0 } };
        }
        modelManager.setActiveModel(target);
        if (!session.context) session.context = {};
        session.context.model = target;
        session.context.activeModel = target;
        return { output: `✅ 활성 모델이 '${target}'(으)로 변경되었습니다.`, stats: { apiCalls: 0, tokens: 0 } };
      }

      if (sub === 'default') {
        const target = args[1];
        if (!target) return { output: `현재 기본 모델: [${defaultId}]\n사용법: /model default <modelId>`, stats: { apiCalls: 0, tokens: 0 } };
        try {
          modelManager.setDefaultModel(target);
          return { output: `✅ 시스템 기본 모델이 '${target}'(으)로 영구 변경되었습니다.`, stats: { apiCalls: 0, tokens: 0 } };
        } catch (err: any) {
          return { output: `❌ 기본 모델 변경 실패: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
        }
      }

      if (sub === 'add') {
        // /model add <id> <endpoint> <modelName> [contextWindow] [fallback]
        const [_, id, endpoint, modelName, ctxWin, fallback] = args;
        if (!id || !endpoint || !modelName) {
          return {
            output: `사용법: /model add <id> <endpoint> <modelName> [contextWindow] [fallback]\n사용 가능한 엔드포인트: [${Object.keys(modelManager.endpoints || {}).join(', ')}]`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
        try {
          const added = modelManager.addModel(id, {
            endpoint,
            modelName,
            contextWindow: ctxWin ? parseInt(ctxWin, 10) : 128000,
            fallback: fallback || undefined,
          });
          return {
            output: `✅ 모델 [${id}] 등록 완료 및 영구 저장되었습니다.\n• Endpoint: ${added.endpoint}\n• ModelName: ${added.modelName}\n• ContextWindow: ${added.contextWindow}\n• Fallback: ${added.fallback}`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        } catch (err: any) {
          return { output: `❌ 모델 등록 실패: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
        }
      }

      if (sub === 'remove' || sub === 'rm' || sub === 'delete' || sub === 'del') {
        const target = args[1];
        if (!target) return { output: '사용법: /model remove <modelId>', stats: { apiCalls: 0, tokens: 0 } };
        try {
          modelManager.removeModel(target);
          return { output: `🗑️ 모델 [${target}]가 레지스트리에서 완전히 삭제되었습니다.`, stats: { apiCalls: 0, tokens: 0 } };
        } catch (err: any) {
          return { output: `❌ 모델 삭제 실패: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
        }
      }

      if (sub === 'info') {
        const target = args[1] || active;
        const info = modelManager.getModelInfo(target);
        if (!info) return { output: `❌ 모델 [${target}] 정보를 찾을 수 없습니다.`, stats: { apiCalls: 0, tokens: 0 } };
        return {
          output: `=== Model Info: [${target}] ===\n` +
            `• Endpoint: ${info.endpoint || 'N/A'}\n` +
            `• ModelName: ${info.modelName || target}\n` +
            `• Tier: ${info.tier || 2}\n` +
            `• Temperature: ${info.temperature ?? 0.7}\n` +
            `• ContextWindow: ${info.contextWindow || 32768}\n` +
            `• Fallback: ${info.fallback || 'none'}\n` +
            (info.pricing ? `• Pricing: Input $${info.pricing.inputPer1M}/1M, Output $${info.pricing.outputPer1M}/1M` : ''),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      // 단축 변경: /model <id>
      const target = args[0];
      if (allModelIds.includes(target)) {
        modelManager.setActiveModel(target);
        if (!session.context) session.context = {};
        session.context.model = target;
        session.context.activeModel = target;
        return {
          output: `✅ 활성 모델이 '${target}'(으)로 변경되었습니다.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } else {
        return {
          output: `❌ 등록되지 않은 모델입니다: ${target}\n사용 가능한 모델: [${allModelIds.join(', ')}]`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
    }

    // 2. /profile [list|<id>|<no>] or /switch [profile=]<id>|<no>
    if (cmd === '/profile' || cmd === '/switch') {
      let target = args[0];
      if (target && target.startsWith('profile=')) {
        target = target.replace('profile=', '');
      }

      const profiles = orchestrator.listProfiles();
      const active = session.profile?.profileId || 'developer';

      if (!target || target === 'list') {
        const summary = profiles.map((p, idx) => {
          const marker = p.profileId === active ? ' ⭐ [현재 활성]' : '';
          return `[${idx + 1}] ${p.profileId.padEnd(16)} - ${p.name}${marker}`;
        }).join('\n');
        return {
          output: `=== 👤 에이전트 작업 모드 선택 (번호 입력으로 즉시 변경) ===\n${summary}\n\n` +
            `👉 번호로 간편 변경: /profile <번호> (예: /profile 2 또는 /switch 2)`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      // 번호로 전환 지원 (예: /profile 1, /profile 2)
      if (/^\d+$/.test(target)) {
        const idx = parseInt(target, 10) - 1;
        if (idx >= 0 && idx < profiles.length) {
          target = profiles[idx].profileId;
        } else {
          return { output: `❌ 유효하지 않은 프로파일 번호입니다: ${target} (1..${profiles.length} 중 선택)`, stats: { apiCalls: 0, tokens: 0 } };
        }
      }

      try {
        orchestrator.switchProfile(session, target);
        const stdSkills = session.context.standardSkills || [];
        const rawTools = session.context.tools || session.context.skills || [];
        const standardSkills = stdSkills.length > 0 ? `\n- Standard Skills: [${stdSkills.join(', ')}]` : '';
        const coreTools = rawTools.length > 0 ? `\n- Core Tools: [${rawTools.join(', ')}]` : '';
        return {
          output: `🔄 에이전트 작업 모드가 '${target}'(으)로 전환되었습니다.\n- Role: ${session.context.role}\n- Default Skill: ${session.context.defaultSkill || session.context.template || 'auto'}${standardSkills}${coreTools}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return {
          output: `❌ 프로파일 전환 실패: ${err.message}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
    }

    // 3. /status
    if (cmd === '/status') {
      const role = session.context?.role || 'Not set';
      const defaultSkill = session.context?.defaultSkill || session.context?.template || 'auto';
      const stdSkills = session.context?.standardSkills || [];
      const rawTools = session.context?.tools || session.context?.skills || [];
      const standardSkills = stdSkills.length > 0 ? stdSkills.join(', ') : '생태계 전체 JIT 매칭';
      const tools = rawTools.length > 0 ? rawTools.join(', ') : '전체';
      const model = session.context?.model || modelManager.activeModelId;
      const profile = session.profile?.profileId || 'developer';
      const historyLen = session.history ? session.history.length : 0;
      const memItems = session.context?.layer?.working_memory?.item || [];
      const planMode = session.context?.activeTask ? '🟢 활성 (Plan Mode)' : '⚪ 비활성';
      const stages: any = modelManager.getStageModels ? modelManager.getStageModels() : {};
      const pipelineSummary = stages.planner
        ? `[Plan] ${stages.planner} ➡️ [Work] ${stages.worker} ➡️ [Verify] ${stages.verifier}`
        : '단일 모델';

      return {
        output: `=== 현재 세션 및 에이전트 상태 ===\n` +
          `• Session ID: ${session.sessionId || 'default'}\n` +
          `• Profile: ${profile}\n` +
          `• Role: ${role}\n` +
          `• Default Skill: ${defaultSkill}\n` +
          `• Standard Skills: [${standardSkills}]\n` +
          `• Core Tools: [${tools}]\n` +
          `• Active Model: ${model}\n` +
          `• 3-Stage Pipeline: ${pipelineSummary}\n` +
          `• Plan Mode: ${planMode}\n` +
          `• History Length: ${historyLen} turns\n` +
          `• Working Memory Items: ${memItems.length}개`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    // 3-B. /plan [작업 내용 | on | off]
    if (cmd === '/plan') {
      const sub = (args[0] || '').toLowerCase();
      if (!session.context) session.context = {};
      if (sub === 'on' || sub === 'enable') {
        session.context.activeTask = true;
        return {
          output: `📋 [Plan 모드] 전략적 단계별 계획 실행 플래그가 활성화(ON)되었습니다.\n(💡 플래그 없이도 '/plan <작업내용>' 또는 '[플랜] <작업내용>' 키워드로 즉시 1회성 계획 실행이 가능합니다.)`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      if (sub === 'off' || sub === 'disable') {
        session.context.activeTask = false;
        return {
          output: `📋 [Plan 모드] 전략적 단계별 계획 실행 플래그가 비활성화(OFF)되었습니다.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      return {
        output: `=== 📋 Plan 모드 키워드 실행 안내 ===\n` +
          `더 이상 매번 플래그를 켜고 끌 필요 없이, 키워드로 즉시 다단계 계획을 수립하고 자율 실행할 수 있습니다.\n\n` +
          `[사용 방법]\n` +
          `• 명령어 방식: /plan <작업 내용>\n` +
          `  예시: /plan 3D 게임 에셋 생성 파이프라인 및 테스트 코드 구현\n\n` +
          `• 자연어 키워드 방식: [플랜] <내용> 또는 plan: <내용>\n` +
          `  예시: [플랜] 사용자 인증 API 구현 및 유닛 테스트 작성\n\n` +
          `• 영구 플래그 토글(레거시): /plan on | /plan off`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    // 3-C. /config [list|get|set|key|endpoint]
    if (cmd === '/config') {
      const sub = (args[0] || 'list').toLowerCase();

      if (sub === 'list') {
        const masked = config.getAll(true);
        const keysSummary = Object.entries(masked.keys || {})
          .map(([p, k]) => `  • ${p.padEnd(12)}: ${k ? k : '(미설정)'}`)
          .join('\n');
        return {
          output: `=== Brain 시스템 및 사용자 환경 설정 ===\n` +
            `💡 간편한 번호 선택 설정을 원하시면 '/setup' 을 입력하세요.\n\n` +
            `[기본 실행 설정]\n` +
            `• Default Profile: ${masked.default?.profile || 'developer'}\n` +
            `• Default Model:   ${masked.default?.model || modelManager.defaultModelId}\n` +
            `• Default Role:    ${masked.default?.role || masked.default?.profile || 'developer'}\n` +
            `• Default Template:${masked.default?.template || 'code-edit'}\n\n` +
            `[API 키 설정 현황 (.env)]\n${keysSummary}\n\n` +
            `사용법:\n• 간편 설정 마법사: /setup\n• API 키 등록: /key <번호|이름> <apiKey>\n• 값 조회: /config get <key>\n• 값 변경: /config set <key> <value>`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      if (sub === 'get') {
        const key = args[1];
        if (!key) return { output: '사용법: /config get <key>', stats: { apiCalls: 0, tokens: 0 } };
        const val = config.get(key);
        return {
          output: `• [Config] ${key} = ${val !== undefined ? (typeof val === 'object' ? JSON.stringify(val) : String(val)) : '(undefined)'}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      if (sub === 'set') {
        const key = args[1];
        const val = args.slice(2).join(' ');
        if (!key || val === undefined) return { output: '사용법: /config set <key> <value>', stats: { apiCalls: 0, tokens: 0 } };
        let parsed = val;
        try { parsed = JSON.parse(val); } catch (_) {}
        config.set(key, parsed);
        if (key === 'default.model') {
          try { modelManager.setDefaultModel(String(parsed)); } catch (_) {}
        }
        return {
          output: `✅ 설정 [${key}]가 '${val}'(으)로 런타임 적용되었습니다.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      if (sub === 'key') {
        const provider = args[1];
        const keyVal = args[2];
        if (!provider || !keyVal) {
          return {
            output: `사용법: /config key <provider> <apiKey>\n지원 프로바이더: [gemini, openai, openrouter, anthropic, nvidia, telegram]`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
        try {
          const res = config.setApiKey(provider, keyVal);
          return {
            output: `✅ [API Key 저장 완료] 프로바이더 '${res.provider}' 키가 .env(${res.envKey})에 영구 저장되고 모델이 재초기화되었습니다.`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        } catch (err: any) {
          return { output: `❌ API 키 설정 실패: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
        }
      }
    }

    // 4. /clear
    if (cmd === '/clear') {
      session.history = [];
      contextManager.reset(session);
      return {
        output: `✨ 세션 히스토리와 컨텍스트 메모리가 초기화되었습니다.`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    // 5. /approve & /reject (HITL)
    if (cmd === '/approve' || cmd === '/reject') {
      if (!session.interrupted || !session.interrupted.interruptId) {
        return { output: '대기 중인 Tier 4 승인 요청이 없습니다.', stats: { apiCalls: 0, tokens: 0 } };
      }
      const isApproved = cmd === '/approve';
      return this.resume(session, session.interrupted.interruptId, isApproved, args.join(' '));
    }

    // 6. /task & /tasks (비서 태스크 큐 관리)
    if (cmd === '/tasks') {
      const assistant = require('../tasks/assistant');
      const status = assistant.getStatus();
      const filterStatus = args[0] ? args[0].toLowerCase() : null;
      const allTasks = assistant.listTasks(filterStatus && filterStatus !== 'all' ? { status: filterStatus } : {});
      const list = allTasks.slice(0, 15);
      const rows = list.map((t: any) => `• [${t.status.toUpperCase()}] (${t.priority}) ${t.title}\n   └ ID: ${t.id}`).join('\n');
      return {
        output: `=== 24/7 비서 태스크 현황 ${filterStatus ? `(${filterStatus})` : ''} ===\n` +
          `• 워커 상태: ${status.workerRunning ? '🟢 가동 중' : '⚪ 대기 중'}\n` +
          `• 대기: ${status.pending} | 실행 중: ${status.running} | 완료: ${status.completed} | 실패: ${status.failed}\n\n` +
          `[태스크 목록 (총 ${allTasks.length}개 중 ${list.length}개 표시)]\n${rows || '해당 상태의 태스크가 없습니다.'}\n\n` +
          `명령어: /task <제목> | <내용> (등록) | /task cancel <ID> (중지) | /task delete <ID> (삭제) | /task clear (정리)`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (cmd === '/task') {
      const assistant = require('../tasks/assistant');
      const sub = (args[0] || '').toLowerCase();

      // 태스크 취소/중지: /task cancel <id> 또는 /task stop <id>
      if (sub === 'cancel' || sub === 'stop') {
        const targetId = args[1];
        if (!targetId) {
          return {
            output: `사용법: /task cancel <taskId> 또는 /task stop <taskId>\n등록된 태스크 확인: /tasks`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
        const task = assistant.cancelTask(targetId, args.slice(2).join(' ') || '사용자 요청으로 취소됨');
        if (task) {
          return {
            output: `🛑 [태스크 중지/취소 완료] 태스크 [${task.id}] ("${task.title}")의 실행이 중지되고 취소(cancelled)되었습니다.`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        } else {
          return {
            output: `❌ 태스크 [${targetId}]를 찾을 수 없습니다. (/tasks 로 목록 확인)`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
      }

      // 태스크 영구 삭제: /task delete <id> 또는 /task del <id>
      if (sub === 'delete' || sub === 'del') {
        const targetId = args[1];
        if (!targetId) {
          return {
            output: `사용법: /task delete <taskId>\n등록된 태스크 확인: /tasks`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
        const deleted = assistant.deleteTask(targetId);
        if (deleted) {
          return {
            output: `🗑️ [태스크 영구 삭제 완료] 태스크 [${deleted.id}] ("${deleted.title}")가 큐에서 완전히 삭제되었습니다.`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        } else {
          return {
            output: `❌ 태스크 [${targetId}]를 찾을 수 없습니다. (/tasks 로 목록 확인)`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
      }

      // 태스크 일괄 정리: /task clear
      if (sub === 'clear') {
        const count = assistant.clearTasks(['completed', 'cancelled', 'failed']);
        return {
          output: `🧹 [태스크 정리 완료] 완료/취소/실패된 태스크 ${count}개가 큐에서 정리되었습니다.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      const rest = args.join(' ').trim();
      if (!rest) {
        return {
          output: `=== 24/7 비서 태스크 명령어 안내 ===\n` +
            `• 등록: /task <태스크 제목> | <실행할 프롬프트>\n` +
            `• 중지/취소: /task cancel <taskId> 또는 /task stop <taskId>\n` +
            `• 삭제: /task delete <taskId>\n` +
            `• 일괄 정리: /task clear (완료/취소 항목 일괄 삭제)\n` +
            `• 현황 조회: /tasks`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      const parts = rest.split('|');
      const title = parts[0].trim();
      const prompt = parts.length > 1 ? parts.slice(1).join('|').trim() : title;
      const currentProfile = session.profile?.profileId || 'developer';

      const task = assistant.enqueueTask({
        title,
        prompt,
        profileId: currentProfile,
        priority: 'high',
      });

      return {
        output: `📋 [비서 업무 접수 완료] 태스크가 큐에 등록되었습니다.\n• ID: ${task.id}\n• 제목: ${task.title}\n• 프로파일: ${task.profileId}\n• 우선순위: ${task.priority}\n\n백그라운드에서 순차적으로 자율 실행됩니다. 현황: /tasks | 중지: /task cancel ${task.id}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    // 7. /briefing (비서 업무 브리핑)
    if (cmd === '/briefing') {
      const assistant = require('../tasks/assistant');
      const briefings = assistant.getBriefings(5);
      if (briefings.length === 0) {
        return {
          output: `📋 등록된 비서 업무 브리핑 내역이 없습니다.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const list = briefings.map((b: any) => `• [${b.timestamp.slice(11, 19)}] ${b.title} (${b.status}): ${b.summary.slice(0, 120)}... (🪙 ${b.tokens} tokens)`).join('\n');
      return {
        output: `=== 24/7 비서 업무 완료 브리핑 ===\n${list}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    // 7-B. /cron (정기 크론잡 스케줄러 - Hermes 호환)
    if (cmd === '/cron') {
      const assistant = require('../tasks/assistant');
      const { isValidCron, getNextCronOccurrence, formatNextRun } = require('../../infra/cron-utils');
      const sub = (args[0] || '').toLowerCase();

      // 크론잡 제거: /cron remove <idOrName> 또는 /cron del <idOrName>
      if (sub === 'remove' || sub === 'del' || sub === 'cancel') {
        const targetId = args.slice(1).join(' ').trim();
        if (!targetId) {
          return {
            output: `사용법: /cron remove <cronId 또는 이름>\n등록된 크론잡 확인: /cron list`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
        const removed = assistant.removeCronJob(targetId);
        if (removed) {
          return {
            output: `🛑 [크론잡 해제 완료] 크론잡 [${removed.id}] ("${removed.title}")이 해제되었습니다.`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        } else {
          return {
            output: `❌ 크론잡 '${targetId}'를 찾을 수 없습니다. (/cron list 로 확인)`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
      }

      // 크론잡 일시중지: /cron pause <idOrName>
      if (sub === 'pause') {
        const targetId = args.slice(1).join(' ').trim();
        if (!targetId) {
          return {
            output: `사용법: /cron pause <cronId 또는 이름>`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
        const paused = assistant.pauseCronJob(targetId);
        if (paused) {
          return {
            output: `⏸️ [크론잡 일시중지 완료] 크론잡 [${paused.id}] ("${paused.title}")이 일시중지되었습니다.\n재개하려면: /cron resume ${paused.id}`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        } else {
          return {
            output: `❌ 크론잡 '${targetId}'를 찾을 수 없습니다.`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
      }

      // 크론잡 재개: /cron resume <idOrName>
      if (sub === 'resume' || sub === 'unpause') {
        const targetId = args.slice(1).join(' ').trim();
        if (!targetId) {
          return {
            output: `사용법: /cron resume <cronId 또는 이름>`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
        const resumed = assistant.resumeCronJob(targetId);
        if (resumed) {
          return {
            output: `▶️ [크론잡 재개 완료] 크론잡 [${resumed.id}] ("${resumed.title}")이 재개되었습니다.\n다음 예정 실행: ${resumed.scheduledAt}`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        } else {
          return {
            output: `❌ 크론잡 '${targetId}'를 찾을 수 없습니다.`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
      }

      // 수동 즉시 실행: /cron run <idOrName>
      if (sub === 'run' || sub === 'trigger') {
        const targetId = args.slice(1).join(' ').trim();
        if (!targetId) {
          return {
            output: `사용법: /cron run <cronId 또는 이름>`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
        try {
          const res = await assistant.triggerCronJob(targetId);
          return {
            output: `⚡ [크론잡 수동 실행 완료] '${targetId}' 결과:\n${typeof res?.output === 'string' ? res.output : JSON.stringify(res, null, 2)}`,
            stats: { apiCalls: 1, tokens: res?.stats?.tokens || 0 },
          };
        } catch (err: any) {
          return {
            output: `❌ 크론잡 수동 실행 실패: ${err.message}`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
      }

      // 신규 크론잡 등록: /cron add "<schedule>" <name> [| <prompt>]
      if (sub === 'add') {
        const rawRest = args.slice(1).join(' ').trim();
        let schedule = '';
        let restAfterSchedule = '';
        const quoteMatch = rawRest.match(/^["']([^"']+)["']\s*(.*)$/);
        if (quoteMatch) {
          schedule = quoteMatch[1].trim();
          restAfterSchedule = quoteMatch[2].trim();
        } else {
          const parts = rawRest.split(/\s+/);
          if (parts.length >= 6) {
            schedule = parts.slice(0, 5).join(' ');
            restAfterSchedule = parts.slice(5).join(' ');
          } else {
            return {
              output: `사용법: /cron add "<5필드스케줄>" <이름> [| <프롬프트>] [--deliver telegram:id] [--no-agent] [--script cmd]\n예시: /cron add "0 8 * * *" "모닝 브리핑" | "오늘 작업 계획 요약" --deliver telegram`,
              stats: { apiCalls: 0, tokens: 0 },
            };
          }
        }

        if (!isValidCron(schedule)) {
          return {
            output: `❌ 유효하지 않은 크론 스케줄입니다: '${schedule}'\n표준 5필드 형식이어야 합니다 (예: "0 8 * * *", "*/15 * * * *", "@daily")`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }

        const pipeParts = restAfterSchedule.split('|');
        const name = pipeParts[0].trim() || `Cron-${schedule}`;
        const prompt = pipeParts.length > 1 ? pipeParts.slice(1).join('|').trim() : name;
        const deliver = (flags.deliver as string) || (flags.telegram ? 'telegram' : null);
        const noAgent = flags['no-agent'] === true || flags.noAgent === true;
        const script = (flags.script as string) || null;
        const profileId = (flags.profile as string) || session.profile?.profileId || 'developer';

        if (session.sessionId.startsWith('telegram-') && script) {
          return {
            output: `⛔ 보안 정책: 텔레그램 원격 채널을 통한 임의 쉘 스크립트(--script) 등록이 제한됩니다.\n로컬 CLI 콘솔에서 직접 등록하거나 LLM 에이전트 모드를 사용해 주세요.`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }

        const task = assistant.scheduleCron({
          name,
          schedule,
          prompt,
          script,
          noAgent,
          deliver,
          profileId,
        });

        const nextRun = getNextCronOccurrence(schedule);

        return {
          output: `⏰ [크론잡 등록 완료] 새로운 정기 비서 업무가 등록되었습니다.\n` +
            `• ID: ${task.id}\n` +
            `• 이름: ${name}\n` +
            `• 스케줄: ${schedule}\n` +
            `• 다음 실행 예정: ${formatNextRun(nextRun)}\n` +
            `• 전달 채널: ${task.deliver || 'local (대시보드/로그)'}\n` +
            `• 모드: ${noAgent ? '⚡ no_agent (결정론적 고속 스크립트)' : '🤖 LLM 자율 에이전트'}\n\n` +
            `👉 즉시 1회 테스트: /cron run ${task.id}\n` +
            `👉 해제: /cron remove ${task.id}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      // 기본: /cron 또는 /cron list
      const jobs = assistant.listCronJobs();
      if (jobs.length === 0) {
        return {
          output: `=== ⏰ 24/7 정기 크론잡(Cronjob) 현황 ===\n` +
            `등록된 정기 크론잡이 없습니다.\n\n` +
            `👉 등록 예시: /cron add "0 8 * * *" "아침 모닝 브리핑" --deliver telegram\n` +
            `👉 명령어 안내: /cron add | /cron remove <id> | /cron run <id>`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      const rows = jobs.map((j: any) => {
        let nextFormatted = 'N/A';
        try {
          if (j.cron) nextFormatted = formatNextRun(new Date(j.scheduledAt));
        } catch {}
        const deliverTag = j.deliver ? ` [📬 ${j.deliver}]` : '';
        const noAgentTag = j.noAgent ? ' [⚡ no-agent]' : '';
        const statusTag = j.status === 'paused' ? ' [⏸️ PAUSED]' : '';
        const reasonTag = j.pausedReason ? ` (사유: ${j.pausedReason})` : '';
        return `• [${j.id}] "${j.metadata?.cronName || j.title}"${statusTag}\n   └ 스케줄: ${j.cron} | 다음 실행: ${nextFormatted}${deliverTag}${noAgentTag}${reasonTag}`;
      }).join('\n\n');

      return {
        output: `=== ⏰ 24/7 정기 크론잡(Cronjob) 목록 (총 ${jobs.length}건) ===\n\n${rows}\n\n` +
          `👉 등록: /cron add "<스케줄>" <이름> [| <프롬프트>] [--deliver <채널>]\n` +
          `👉 일시중지: /cron pause <id> | 재개: /cron resume <id>\n` +
          `👉 해제: /cron remove <id> | 수동 실행: /cron run <id>`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    // 7-C. /logs & /data (로그 및 데이터 관리자)
    if (cmd === '/logs' || cmd === '/data') {
      const dataManager = require('../../infra/data-manager').default || require('../../infra/data-manager');
      const sub = (args[0] || 'stats').toLowerCase();

      // 로그 테일 조회: /logs tail [count]
      if (sub === 'tail') {
        const count = parseInt(args[1], 10) || 15;
        const logs = dataManager.queryLogs({ limit: count });
        if (logs.length === 0) {
          return {
            output: `📋 기록된 로그가 없습니다.`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
        const rows = logs.map((l: any) => `[${l.timestamp.slice(11, 19)}] [${l.level.toUpperCase()}] [${l.category}] ${l.message}`).join('\n');
        return {
          output: `=== 📜 최신 시스템 로그 (최근 ${logs.length}건) ===\n\n${rows}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      // 에러 로그 조회: /logs errors [sinceMinutes]
      if (sub === 'errors' || sub === 'error') {
        const sinceMin = parseInt(args[1], 10) || 60;
        const result = dataManager.getRecentErrorRate(sinceMin);
        if (result.errorCount === 0) {
          return {
            output: `✅ 최근 ${sinceMin}분 동안 발생한 에러가 없습니다. (시스템 정상)`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
        const rows = result.errors.map((e: any, idx: number) => `[${idx + 1}] [${e.timestamp.slice(11, 19)}] [${e.category}] ${e.message}`).join('\n');
        return {
          output: `=== 🚨 최근 ${sinceMin}분간 에러 로그 (${result.errorCount}건) ===\n\n${rows}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      // 로그 및 세션 정리: /logs clean [days]
      if (sub === 'clean' || sub === 'purge') {
        const days = parseInt(args[1], 10) || 7;
        const logClean = dataManager.cleanOldLogs(days);
        const sessionClean = dataManager.cleanOldSessions(days * 2);
        return {
          output: `🧹 [데이터 및 로그 정리 완료]\n` +
            `• ${days}일 이상 경과한 로그 삭제: ${logClean.deletedFiles}개 파일 (${logClean.freedFormatted})\n` +
            `• ${days * 2}일 이상 경과한 세션 삭제: ${sessionClean.deletedFiles}개 파일 (${sessionClean.freedFormatted})\n` +
            `• 확보된 로그 디스크 공간: ${logClean.freedFormatted}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      // 선제적 상황 센서 즉시 진단: /logs sensor
      if (sub === 'sensor' || sub === 'probe') {
        const proactiveSensor = require('../tasks/proactive-sensor').default || require('../tasks/proactive-sensor');
        const anomalies = await proactiveSensor.probeAnomalies();
        if (anomalies.length === 0) {
          return {
            output: `✅ [선제적 상황 센서 진단] 이상 징후 없음. 모든 시스템이 정상 가동 중입니다.`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
        const rows = anomalies.map((a: any) => `• [${a.severity.toUpperCase()}] ${a.title}\n   └ ${a.summary}\n   👉 조치: ${a.suggestedActions.join(', ')}`).join('\n\n');
        return {
          output: `=== ⚠️ 선제적 상황 센서 감지 결과 (총 ${anomalies.length}건) ===\n\n${rows}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      // 기본: /logs 또는 /logs stats (용량 통계)
      const stats = dataManager.getStorageStats();
      return {
        output: `=== 📊 Brain 데이터 디렉토리 및 로그 현황 ===\n\n` +
          `• 📁 data 디렉토리 전체 용량: ${stats.totalFormatted}\n` +
          `  ├ 📜 로그 (data/logs):         ${stats.categories.logs.formatted} (${stats.categories.logs.fileCount}개 파일)\n` +
          `  ├ 💾 세션 (data/sessions):     ${stats.categories.sessions.formatted} (${stats.categories.sessions.fileCount}개 파일)\n` +
          `  ├ ⚡ 태스크 (data/tasks):       ${stats.categories.tasks.formatted} (${stats.categories.tasks.fileCount}개 파일)\n` +
          `  ├ 🧠 프로파일 (data/profiles):   ${stats.categories.profiles.formatted} (${stats.categories.profiles.fileCount}개 파일)\n` +
          `  └ 📚 지식 (domain_library):     ${stats.categories.domainLibrary.formatted} (${stats.categories.domainLibrary.fileCount}개 파일)\n\n` +
          `👉 최신 로그 확인: /logs tail [개수]\n` +
          `👉 최근 에러 확인: /logs errors [분]\n` +
          `👉 오래된 데이터 정리: /logs clean [일수 (기본 7일)]\n` +
          `👉 선제적 상황 진단: /logs sensor`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    // 8. /goal 또는 /project (장기 목표 자율 분해 및 프로젝트 큐 등록)
    if (cmd === '/goal' || cmd === '/project') {
      const projectOrchestrator = require('../tasks/project-orchestrator');
      const goalText = args.join(' ').trim();
      if (!goalText) {
        return {
          output: `사용법: /goal <장기 목표 설명> 또는 /project <장기 목표 설명>\n예시: /goal 고성능 캐싱 레이어 구축 및 단위 테스트 작성`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      const currentProfile = session.profile?.profileId || 'developer';
      const plan = await projectOrchestrator.decomposeProjectAsync(goalText, {
        profileId: currentProfile,
        autoEnqueue: true,
      });

      const taskRows = plan.tasks.map((t: any, idx: number) => `  ${idx + 1}. [${t.priority.toUpperCase()}] ${t.title}`).join('\n');
      return {
        output: `🚀 [자율 프로젝트 착수 완료] Brain이 목표를 ${plan.totalPhases}단계 마일스톤으로 자동 분해하여 24/7 비서 큐에 등록했습니다.\n\n` +
          `🎯 목표: "${goalText}"\n` +
          `🛠️ 전담 프로파일: ${currentProfile}\n\n` +
          `[분해된 마일스톤 태스크 목록]\n${taskRows}\n\n` +
          `24시간 백그라운드 워커가 순차적으로 자율 실행하며 테스트와 커밋을 수행합니다.\n` +
          `현황 확인: /tasks | 브리핑 확인: /briefing`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    // 9. /harness2 (Google Research Harness² 2단계 재귀 하네싱 상태 및 도메인 라이브러리)
    if (cmd === '/harness2') {
      const sub = (args[0] || 'status').toLowerCase();
      const domainLib = require('../memory/domain-library');

      if (sub === 'domains' || sub === 'list') {
        const domains = Array.from(domainLib.cache.keys());
        return {
          output: `=== Harness² Domain Library ===\n` +
            (domains.length > 0 ? domains.map(d => `• [${d}]: ${domainLib.getDomainGuidance(d).length}개 교훈 축적`).join('\n') : '축적된 도메인이 없습니다.\n') +
            `\n조회: /harness2 guidance <도메인명>`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      if (sub === 'guidance') {
        const domain = args[1] || 'general';
        const guidance = domainLib.getDomainGuidance(domain, 10);
        return {
          output: `=== Harness² Guidance for [${domain}] ===\n` +
            (guidance.length > 0 ? guidance.map((g: any, idx: number) => `${idx + 1}. ${g}`).join('\n') : '해당 도메인에 등록된 교훈이 없습니다.'),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      if (sub === 'reflect') {
        const text = args.slice(1).join(' ');
        const parts = text.split('|');
        const domain = parts.length > 1 ? parts[0].trim() : 'general';
        const lesson = parts.length > 1 ? parts.slice(1).join('|').trim() : text.trim();

        if (!lesson) {
          return {
            output: `사용법: /harness2 reflect <도메인> | <기록할 성공 패턴 및 교훈>`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }

        domainLib.reflect({
          taskPrompt: lesson,
          resultOutput: 'Manual user reflection registered.',
          success: true,
          domain,
        });

        return {
          output: `✅ [Harness² Reflection] 도메인 [${domain}] 라이브러리에 교훈이 영속 저장되었습니다.\n• 내용: ${lesson}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      // Default: status
      const domainCount = domainLib.cache.size;
      return {
        output: `=== Google Research Harness² Architecture Status ===\n` +
          `• 8대 컴포넌트(c1..c8): 지원 활성화 (Omitted-is-Inherited 차분 상속)\n` +
          `• Task-Level Recursion: Propose-Probe-Compose (PPC) 대조 기반 정제 엔진 가동\n` +
          `• Harnessing-Level: Experience Reflector & Domain Library (${domainCount}개 도메인 로드됨)\n\n` +
          `사용 가능한 하위 명령어:\n` +
          `• /harness2 domains       - 축적된 도메인 목록\n` +
          `• /harness2 guidance <명> - 특정 도메인의 실증 교훈 조회\n` +
          `• /harness2 reflect <명>|<내용> - 도메인 교훈 수동 등록`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    // 10. /skills, /skill-install, /skill-uninstall (표준 Skill 생태계 관리 및 코어 툴 카탈로그)
    if (cmd === '/skills' || cmd === '/skill-install' || cmd === '/skill-uninstall') {
      const skillLoader = require('../skills/skill-loader');
      const skillInstaller = require('../skills/skill-installer');

      // 10-A. 스킬 설치: /skill-install <url> [options] 또는 /skills install <url> [options]
      if (cmd === '/skill-install' || (cmd === '/skills' && args[0]?.toLowerCase() === 'install')) {
        const rawArgs = cmd === '/skill-install' ? args : args.slice(1);
        const parsed = FlagParser.parse(rawArgs.join(' '), {
          aliasMap: { g: 'global', p: 'project', l: 'local' },
          booleanFlags: ['global', 'project', 'local'],
        });

        const source = parsed.args[0];

        if (!source) {
          return {
            output: `=== 📥 Brain 표준 스킬 다운로드 및 설치 안내 ===\n` +
              `사용법: /skills install <URL또는경로> [options]\n` +
              `       /skill-install <URL또는경로> [-g|--global]\n\n` +
              `옵션:\n` +
              `  -g, --global   사용자 홈 디렉터리(~/.brain/skills/)에 글로벌 설치\n` +
              `  -p, --project  프로젝트 내장 디렉터리(skills/)에 설치\n` +
              `  -l, --local    현재 워크스페이스(.brain/skills/)에 설치 (기본값)\n` +
              `  --name <이름>  스킬 이름 강제 지정\n\n` +
              `예시:\n` +
              `  /skills install https://raw.githubusercontent.com/owner/repo/main/skills/docker/SKILL.md\n` +
              `  /skill-install https://github.com/owner/repo/blob/main/skills/docker/SKILL.md -g`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }

        let scope = 'local';
        if (parsed.flags.global) scope = 'global';
        else if (parsed.flags.project) scope = 'project';
        else if (parsed.flags.local) scope = 'local';
        else if (typeof parsed.flags.scope === 'string') scope = parsed.flags.scope;

        const customName = parsed.flags.name || null;

        try {
          const res = await skillInstaller.install(source, { scope: scope as any, name: customName });
          const tools = res.metadata.tools?.length > 0 ? `\n• 필요 도구: [${res.metadata.tools.join(', ')}]` : '';
          return {
            output: `🎉 [스킬 설치 완료] 표준 스킬 '${res.skillName}'이(가) 성공적으로 설치되었습니다!\n` +
              `• 버전: ${res.metadata.version || '1.0.0'}\n` +
              `• 설명: ${res.metadata.description || '(없음)'}${tools}\n` +
              `• 경로: ${res.filePath}\n` +
              `• 스코프: ${res.scope}\n\n` +
              `💡 팁: 재부팅 없이 즉시 가동 준비 완료되었습니다! [skill:${res.skillName}] 태그나 자연어로 바로 요청해보세요.`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        } catch (err: any) {
          return {
            output: `❌ 스킬 설치 실패: ${err.message}`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
      }

      // 10-B. 스킬 삭제: /skill-uninstall <name> 또는 /skills uninstall <name>
      if (cmd === '/skill-uninstall' || (cmd === '/skills' && (args[0]?.toLowerCase() === 'uninstall' || args[0]?.toLowerCase() === 'remove'))) {
        const rawArgs = cmd === '/skill-uninstall' ? args : args.slice(1);
        const targetName = rawArgs[0];
        if (!targetName) {
          return {
            output: `사용법: /skills uninstall <스킬이름> (또는 /skill-uninstall <스킬이름>)`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }

        const res = skillInstaller.uninstall(targetName, { scope: 'all' });
        if (res.success) {
          return {
            output: `🗑️ [스킬 삭제 완료] 스킬 '${targetName}'이(가) 안전하게 제거되었습니다.\n• 삭제 위치: ${res.removed.join(', ')}`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        } else {
          return {
            output: `❌ ${res.message || '스킬 삭제에 실패했습니다.'}`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
      }

      // 10-C. 기본 스킬 목록 조회: /skills
      const standardSkills = skillLoader.listSkills();
      const standardSkillList = standardSkills.map((s: any) => {
        const tools = s.tools?.length > 0 ? ` [필요 도구: ${s.tools.join(', ')}]` : '';
        return `  • 📦 ${s.name} (v${s.version}): ${s.description}${tools}`;
      }).join('\n');

      const skillbook = require('../../agent-tools');
      const coreTools = skillbook.listSkills ? skillbook.listSkills() : [];
      const activeSkills = session.context?.skills || [];
      const toolList = coreTools.map((s: any) => {
        const isActive = activeSkills.includes(s.name);
        const marker = isActive ? '🟢' : '⚪';
        const funcs = (s.functions || []).map((f: any) => f.name).join(', ');
        return `  ${marker} ${s.name}: ${s.description}\n     └ 함수: [${funcs}]`;
      }).join('\n');

      return {
        output: `=== 📦 Brain 표준 Skill 생태계 (Antigravity & Claude Code 호환) ===\n` +
          `표준 스킬 디렉터리: skills/<name>/SKILL.md\n\n` +
          `${standardSkillList}\n\n` +
          `=== 🛠️ Core Atomic Tools (원자적 손발 도구) ===\n` +
          `활성 프로파일 [${session.profile?.profileId || 'developer'}] 바인딩 도구: [${activeSkills.join(', ')}]\n\n` +
          `${toolList}\n\n` +
          `💡 팁:\n` +
          `  • 스킬 다운로드/설치: /skills install <url> (예: /skill-install <url> [-g])\n` +
          `  • 스킬 삭제: /skills uninstall <이름>\n` +
          `  • 자연어로 요청하거나 [skill:이름] 태그로 원하는 스킬을 즉시 Zero-Turn 가동할 수 있습니다.`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    // 11. /memory 및 /remember (Claude Code / Hermes 스타일 장기 기억 관리)
    if (cmd === '/memory' || cmd === '/memories') {
      const longTermMemory = require('../memory/long-term-memory');
      const memoryContent = longTermMemory.loadMemory();
      return {
        output: `=== 🧠 Brain 영구 장기 기억 (.brain/memories.md) ===\n\n` +
          (memoryContent || '(저장된 장기 기억이 없습니다.)') +
          `\n\n기억 추가: /remember <기억할 원칙이나 규칙>`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (cmd === '/remember') {
      const longTermMemory = require('../memory/long-term-memory');
      const text = args.join(' ').trim();
      if (!text) {
        return {
          output: `사용법: /remember <기억할 규칙이나 지식>\n예시: /remember 배포 스크립트 실행 전 항상 빌드 테스트 필수`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      longTermMemory.appendEntry('User Preferences & Guidelines', text);
      return {
        output: `✅ [장기 기억 저장 완료] 다음 세션 및 모든 대화에서 영구 유지됩니다.\n• 기록된 내용: "${text}"`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (cmd === '/forget') {
      const longTermMemory = require('../memory/long-term-memory');
      const keyword = args.join(' ').trim();
      if (!keyword) {
        return {
          output: `사용법: /forget <삭제할 키워드 또는 문구>\n예시: /forget 배포 스크립트`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const res = longTermMemory.forget(keyword);
      if (res.removed > 0) {
        return {
          output: `🗑️ [장기 기억 삭제 완료] ${res.removed}개의 항목이 영구 삭제되었습니다.\n` +
            res.removedEntries.map((e: string) => `  • ${e}`).join('\n'),
          stats: { apiCalls: 0, tokens: 0 },
        };
      } else {
        return {
          output: `⚠️ '${keyword}' 키워드와 일치하는 장기 기억 항목을 찾을 수 없습니다.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
    }

    // 11-B. /chronicle (에이전트 자서전 연대기 - 프로파일과 완전 분리된 단일 여정 기록)
    if (cmd === '/chronicle') {
      const { agentChronicle } = require('../memory/agent-chronicle');
      const profileId = session.profile?.profileId || 'developer';
      const sub = (args[0] || 'list').toLowerCase();

      if (sub === 'add' || sub === 'reflect') {
        const text = args.slice(1).join(' ').trim();
        const parts = text.split('|');
        const ev = parts[0].trim();
        const out = parts.length > 1 ? parts.slice(1).join('|').trim() : undefined;
        if (!ev) {
          return {
            output: `사용법: /chronicle add <사건/작업> [| <결과/산출물>]`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
        agentChronicle.recordEntry({
          event: ev,
          outcome: out,
          roleUsed: profileId,
          significance: 'milestone',
        });
        return {
          output: `📖 [에이전트 연대기 기록 완료] 에이전트 여정 로그에 저장되었습니다.\n• 사건: ${ev}\n• 결과: ${out || '완료'} (모드: ${profileId})`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      const chronicle = agentChronicle.getChronicle();
      const recent = chronicle.episodes.slice(-5).reverse();
      const epRows = recent.length > 0
        ? recent.map((ep: any, idx: number) => {
            const roleTag = ep.roleUsed ? ` [${ep.roleUsed}]` : '';
            const sigTag = ep.significance === 'milestone' ? ' ⭐ [Milestone]' : '';
            return `[${idx + 1}]${sigTag}${roleTag} [${ep.timestamp.slice(0, 10)}] ${ep.event}\n   └ 결과: ${ep.outcome || '완료'}`;
          }).join('\n\n')
        : '  (아직 기록된 연대기 항목이 없습니다.)';

      return {
        output: `=== 📖 에이전트 연대기 (Agent Chronicle) ===\n` +
          `• 에이전트: ${chronicle.agentId}\n` +
          `• 현재 활성 작업 모드: ${profileId}\n` +
          `• 누적된 에피소드: 총 ${chronicle.episodes.length}건\n\n` +
          `[최근 주요 기록]\n${epRows}\n\n` +
          `👉 사건 수동 기록: /chronicle add [사건] | [결과]`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    // 11.5 /scene (동적 시나리오/장면 관리)
    if (cmd === '/scene') {
      const activeProfileId = session.profile?.profileId || session.context?.role || 'developer';
      const profileMemory = require('../memory/profile-memory').default || require('../memory/profile-memory');
      const newScene = args.join(' ').trim();
      if (!newScene || newScene === 'get' || newScene === 'status') {
        const current = profileMemory.getCurrentScene(activeProfileId) || '(설정된 동적 씬 없음 - 기본 프로파일 시나리오 적용 중)';
        return {
          output: `🎬 [현재 씬 상태 (${activeProfileId})]\n${current}\n\n👉 씬 변경: /scene <새로운 상황 설명>`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      profileMemory.updateCurrentScene(activeProfileId, newScene);
      return {
        output: `🎬 [${activeProfileId}]의 현재 씬 상황이 업데이트되었습니다:\n"${newScene}"`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    // 12. /persona (하위 호환 브릿지)
    if (cmd === '/persona') {
      const sub = (args[0] || '').toLowerCase();
      if (sub === 'plan') {
        return this.handleSlashCommand(session, '/plan');
      }
      if (sub === 'list') {
        return this.handleSlashCommand(session, '/profile list');
      }
      if (args.length > 0) {
        return this.handleSlashCommand(session, `/profile ${args[0]}`);
      }
      return {
        output: `ℹ️ '/persona'는 최신 v2 아키텍처에서 '/profile' 및 '/plan'으로 통합되었습니다.\n• 프로파일 목록: /profile list\n• 프로파일 전환: /profile <id>\n• 계획 모드 토글: /plan`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    // 13. /help
    if (cmd === '/help') {
      return {
        output: `=== Brain Agent CLI 명령어 안내 (v2.0.0) ===\n\n` +
          `[1. ⚙️ 간편 설정 및 모드 (추천)]\n` +
          `  • /setup              - 간편 설정 마법사 (3단계 파이프라인, 모델, API 키 선택)\n` +
          `  • /model [list|<no>]  - AI 모델 번호 목록 조회 및 즉시 변경 (예: /model 1)\n` +
          `  • /model pipeline [<n>] - 3단계 작업 파이프라인(설계 ➡️ 실행 ➡️ 검증) 조회 및 프리셋 변경\n` +
          `  • /profile [list|<no>]- 에이전트 작업 모드 번호 변경 (개발/대화/게임/리뷰)\n` +
          `  • /key [provider] [k] - API 키 간편 등록 (/key 1 <내키>)\n` +
          `  • /plan <작업내용>    - 3단계 자율 파이프라인(설계 ➡️ 작업 ➡️ 검증) 실행 ([플랜] <작업>)\n` +
          `  • /status             - 현재 세션 상태, 3단계 파이프라인, 활성 모델, 메모리 확인\n` +
          `  • /clear              - 대화 기록 및 컨텍스트 초기화\n` +
          `  • /help               - 전체 명령어 안내\n\n` +
          `[2. 🛠️ 고급 개발자 설정 (커스텀)]\n` +
          `  • /model role <p|w|v> <id> - 3단계 개별 역할 모델 수동 지정 (plan|work|verify)\n` +
          `  • /model preset [<no>]- 추천 AI 모델 프리셋 원클릭 등록\n` +
          `  • /model add <id> ... - 커스텀 엔드포인트/모델 동적 등록\n` +
          `  • /model remove <id>  - 등록된 모델 삭제\n` +
          `  • /model default <id> - 영구 기본 모델 설정\n` +
          `  • /model info <id>    - 모델 상세 스펙 및 가격 확인\n` +
          `  • /config [list|get|set]- 런타임 환경설정 직접 조회 및 변경\n\n` +
          `[3. 세션 & 기억 시스템]\n` +
          `  • /session [list|<id>|delete <id>] - 세션 목록 조회, 전환 및 삭제\n` +
          `  • /memory             - 영구 장기 기억(.brain/memories.md) 조회\n` +
          `  • /remember <내용>    - 다음 세션까지 영구 보존할 지식/규칙 추가\n` +
          `  • /forget <키워드>    - 특정 키워드와 일치하는 장기 기억 삭제\n` +
          `  • /chronicle [reflect]- 에이전트 자서전적 내면 일기 및 개성/철학 회고\n` +
          `  • /skills [install|uninstall] - 표준 스킬 카탈로그 조회 및 원격 스킬 다운로드/설치\n\n` +
          `[4. 24/7 자율 비서 & 고급 제어]\n` +
          `  • /tasks              - 24/7 비서 백그라운드 태스크 큐 현황 조회\n` +
          `  • /task <제목> | <내용> - 비서에게 백그라운드 업무 등록 (/task cancel <id>)\n` +
          `  • /cron [list|add|remove|run] - 정기 크론잡 스케줄링 (예: /cron add "0 8 * * *" "모닝브리핑" --deliver telegram)\n` +
          `  • /logs [stats|tail|errors|clean|sensor] - 데이터 디렉토리 용량, 로그 검색 및 선제적 상황 진단\n` +
          `  • /briefing           - 최근 비서 업무 완료 브리핑 확인\n` +
          `  • /goal <목표>        - 장기 프로젝트 5단계 자율 마일스톤 분해 착수\n` +
          `  • /harness2 [status|domains|guidance|reflect] - Harness² 재귀 정제 지식\n` +
          `  • /approve [사유]     - HITL 고위험(Tier 4) 작업 승인\n` +
          `  • /reject [사유]      - HITL 고위험(Tier 4) 작업 거절`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    return null;
  }

  /**
   * 전체 스킬북 카탈로그 반환
   */
  listSkills() {
    const skillbook = require('../../agent-tools');
    return skillbook.listSkills ? skillbook.listSkills() : [];
  }
}

const defaultRunner = new BrainRunner();
(defaultRunner as any).default = defaultRunner;
(defaultRunner as any).BrainRunner = BrainRunner;
export default defaultRunner;
module.exports = defaultRunner;
