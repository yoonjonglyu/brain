// core/runner.js
// Brain Harness — 애플리케이션 초기화 + run() 진입점
// app/index.js를 대체합니다. result 중첩 구조를 완전히 제거합니다.

'use strict';
const path = require('path');
const config = require('../config');
const logger = require('../log');
const modelManager = require('../models');
const skillbookManager = require('../skillbook');
const stateManager = require('../state');
const contextManager = require('./context');
const engine = require('./engine');
const orchestrator = require('./orchestrator');
const outputInterceptor = require('../guards/output-interceptor');

class BrainRunner {
  /**
   * 하네스를 구성하는 모든 모듈러 시스템의 라이프사이클을 초기화합니다.
   * @returns {Promise<Object>} 초기화된 세션 객체
   */
  async initialize() {
    try {
      // 1. 로거 초기화
      const logDir = config.get('paths.logs');
      logger.init(logDir);

      // 2. 세션 로드 + 컨텍스트 정규화 (레거시 마이그레이션 및 프로파일 바인딩)
      stateManager.setStateDir(path.join(config.get('paths.data'), 'sessions'));
      const session = stateManager.loadSession(config.get('default.session'));
      contextManager.normalize(session);

      if (!session.profile || !session.profile.profileId) {
        orchestrator.bindProfile(session, config.get('default.profile', 'developer'));
      }
      stateManager.saveSession(session);

      // 3. 모델 매니저 초기화
      await modelManager.init();
      const activeModel = session.context.model || config.get('default.model');
      modelManager.setActiveModel(activeModel);
      logger.info('[Runner] Model manager initialized.', { activeModel });

      // 4. 스킬북 확인
      const skills = Object.keys(skillbookManager).filter((k) => k !== 'run' && k !== 'getFunctionMetadata');
      logger.info(`[Runner] Loaded skills: [${skills.join(', ')}]`);

      logger.info('[Runner] Brain Harness ready.');
      return session;
    } catch (error) {
      console.error('[Runner] Initialization failed:', error.message);
      throw error;
    }
  }

  /**
   * 사용자 입력을 에이전트 엔진에 전달하고 결과를 반환합니다.
   * 반환 형태: { output: string, stats: Object, interrupted?: boolean }
   *
   * @param {Object} session
   * @param {string} userInput
   * @param {Array} history - 슬라이딩 윈도우 히스토리
   * @param {Function} onProgress - 실시간 진행 상태 통지 콜백
   * @returns {Promise<{ output: string, stats: Object }>}
   */
  async run(session, userInput, history = [], onProgress = null) {
    // 0. 사용자 입력 가드레일 사전 검사
    const inputCheck = outputInterceptor.interceptInput(userInput);
    if (!inputCheck.isValid) {
      logger.warn(`[Runner] Input Guardrail breached: ${inputCheck.reason}`);
      return {
        output: `⚠️ 보안 가드레일 위반: ${inputCheck.reason}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    // 1. 슬래시 커맨드 전역 가로채기 (CLI, Web, API 공통 처리)
    if (userInput.trim().startsWith('/')) {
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
      stateManager.saveSession(session);
      return result;
    } catch (error) {
      logger.error(`[Runner] Execution failed: ${error.message}`, { error });
      return {
        output: `❌ 실행 오류: ${error.message}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
  }

  /**
   * Google Research Harness² Two-Level Recursion (PPC + Experience Reflection) 파이프라인으로 실행합니다.
   * @param {Object} session
   * @param {string} userInput
   * @param {Array} history
   * @returns {Promise<{ output: string, stats: Object, interrupted?: boolean }>}
   */
  async runRecursive(session, userInput, history = []) {
    const harness2Loop = require('./harness2-loop');
    return harness2Loop.runWithRefinedHarness(session, userInput, async (sess, refinedHarness, prompt) => {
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
   * @param {Object} session
   * @param {string} interruptId
   * @param {boolean} approved
   * @param {string} feedback
   * @returns {Promise<{ output: string, stats: Object, interrupted?: boolean }>}
   */
  async resume(session, interruptId, approved, feedback = '') {
    try {
      const result = await engine.resume(session, interruptId, approved, feedback);
      stateManager.saveSession(session);
      return result;
    } catch (error) {
      logger.error(`[Runner] Resume failed: ${error.message}`, { error });
      return {
        output: `❌ 재개 실행 오류: ${error.message}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
  }

  /**
   * 프로파일 강제 전환
   */
  switchProfile(session, profileId) {
    orchestrator.switchProfile(session, profileId);
    stateManager.saveSession(session);
    return session;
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
  async handleSlashCommand(session, input) {
    const trimmed = input.trim();
    const parts = trimmed.split(/\s+/);
    const cmd = parts[0].toLowerCase();
    const args = parts.slice(1);

    // 1. /model [list|<id>]
    if (cmd === '/model') {
      const target = args[0];
      const models = Array.from(modelManager.models.keys());
      const active = modelManager.activeModelId;

      if (!target || target === 'list') {
        const listText = models.map(m => m === active ? `• [${m}] (현재 활성 모델)` : `• ${m}`).join('\n');
        return {
          output: `=== 등록된 모델 목록 ===\n${listText}\n\n사용법: /model <modelId>`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      if (models.includes(target)) {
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
          output: `❌ 등록되지 않은 모델입니다: ${target}\n사용 가능한 모델: [${models.join(', ')}]`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
    }

    // 2. /profile [list|<id>] or /switch [profile=]<id>
    if (cmd === '/profile' || cmd === '/switch') {
      let target = args[0];
      if (target && target.startsWith('profile=')) {
        target = target.replace('profile=', '');
      }

      if (!target || target === 'list') {
        const profiles = orchestrator.listProfiles();
        const active = session.profile?.profileId || 'developer';
        const summary = profiles.map(p => {
          const marker = p.profileId === active ? '• [활성] ' : '• ';
          return `${marker}[${p.profileId}] ${p.name} (Role: ${p.role}, Template: ${p.defaultTemplate || 'none'})`;
        }).join('\n');
        return {
          output: `=== 등록된 에이전트 프로파일 ===\n${summary}\n\n사용법: /profile <profileId>`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      try {
        orchestrator.switchProfile(session, target);
        return {
          output: `🔄 프로파일이 '${target}'(으)로 전환되었습니다.\n- Role: ${session.context.role}\n- Template: ${session.context.template}\n- Skills: [${session.context.skills?.join(', ')}]`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err) {
        return {
          output: `❌ 프로파일 전환 실패: ${err.message}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
    }

    // 3. /status
    if (cmd === '/status') {
      const role = session.context?.role || 'Not set';
      const template = session.context?.template || 'Not set';
      const model = session.context?.model || modelManager.activeModelId;
      const profile = session.profile?.profileId || 'developer';
      const historyLen = session.history ? session.history.length : 0;
      const memItems = session.context?.layer?.working_memory?.item || [];

      return {
        output: `=== 현재 세션 및 에이전트 상태 ===\n` +
          `• Session ID: ${session.sessionId || 'default'}\n` +
          `• Profile: ${profile}\n` +
          `• Role: ${role}\n` +
          `• Template: ${template}\n` +
          `• Active Model: ${model}\n` +
          `• History Length: ${historyLen} turns\n` +
          `• Working Memory Items: ${memItems.length}개`,
        stats: { apiCalls: 0, tokens: 0 },
      };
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
      if (!session.interrupted) {
        return { output: '대기 중인 Tier 4 승인 요청이 없습니다.', stats: { apiCalls: 0, tokens: 0 } };
      }
      const isApproved = cmd === '/approve';
      return this.resume(session, session.interrupted.interruptId, isApproved, args.join(' '));
    }

    // 6. /task & /tasks (비서 태스크 큐 관리)
    if (cmd === '/tasks') {
      const assistant = require('./assistant');
      const status = assistant.getStatus();
      const filterStatus = args[0] ? args[0].toLowerCase() : null;
      const allTasks = assistant.listTasks(filterStatus && filterStatus !== 'all' ? { status: filterStatus } : {});
      const list = allTasks.slice(0, 15);
      const rows = list.map(t => `• [${t.status.toUpperCase()}] (${t.priority}) ${t.title}\n   └ ID: ${t.id}`).join('\n');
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
      const assistant = require('./assistant');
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
      const assistant = require('./assistant');
      const briefings = assistant.getBriefings(5);
      if (briefings.length === 0) {
        return {
          output: `📋 등록된 비서 업무 브리핑 내역이 없습니다.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const list = briefings.map(b => `• [${b.timestamp.slice(11, 19)}] ${b.title} (${b.status}): ${b.summary.slice(0, 120)}... (🪙 ${b.tokens} tokens)`).join('\n');
      return {
        output: `=== 24/7 비서 업무 완료 브리핑 ===\n${list}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    // 8. /goal 또는 /project (장기 목표 자율 분해 및 프로젝트 큐 등록)
    if (cmd === '/goal' || cmd === '/project') {
      const projectOrchestrator = require('./project-orchestrator');
      const goalText = args.join(' ').trim();
      if (!goalText) {
        return {
          output: `사용법: /goal <장기 목표 설명> 또는 /project <장기 목표 설명>\n예시: /goal 3D 블렌더 뱀파이어 서바이벌 게임 개발 및 자율 완결`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      const plan = projectOrchestrator.decomposeProject(goalText, {
        profileId: 'game-developer',
        autoEnqueue: true,
      });

      const taskRows = plan.tasks.map((t, idx) => `  ${idx + 1}. [${t.priority.toUpperCase()}] ${t.title}`).join('\n');
      return {
        output: `🚀 [자율 프로젝트 착수 완료] Brain이 목표를 ${plan.totalPhases}단계 마일스톤으로 자동 분해하여 24/7 비서 큐에 등록했습니다.\n\n` +
          `🎯 목표: "${goalText}"\n` +
          `🛠️ 전담 프로파일: game-developer (3D Blender/Graphics)\n\n` +
          `[분해된 마일스톤 태스크 목록]\n${taskRows}\n\n` +
          `24시간 백그라운드 워커가 순차적으로 자율 실행하며 테스트와 커밋을 수행합니다.\n` +
          `현황 확인: /tasks | 브리핑 확인: /briefing`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    // 9. /harness2 (Google Research Harness² 2단계 재귀 하네싱 상태 및 도메인 라이브러리)
    if (cmd === '/harness2') {
      const sub = (args[0] || 'status').toLowerCase();
      const domainLib = require('./domain-library');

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
            (guidance.length > 0 ? guidance.map((g, idx) => `${idx + 1}. ${g}`).join('\n') : '해당 도메인에 등록된 교훈이 없습니다.'),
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

    // 10. /skills (7대 통합 스킬북 카탈로그 조회)
    if (cmd === '/skills') {
      const skillbook = require('../skillbook');
      const allSkills = skillbook.listSkills ? skillbook.listSkills() : [];
      const activeSkills = session.context?.skills || [];
      const skillList = allSkills.map(s => {
        const isActive = activeSkills.includes(s.name);
        const marker = isActive ? '🟢 [활성]' : '⚪ [비활성]';
        const funcs = s.functions.map(f => f.name).join(', ');
        return `${marker} ${s.name} (${s.category}): ${s.description}\n   └ 액션: [${funcs}]`;
      }).join('\n');

      return {
        output: `=== Brain 7대 통합 스킬북 (Harness² & Hermes 기반) ===\n` +
          `현재 활성 프로파일 [${session.profile?.profileId || 'developer'}] 바인딩 스킬: [${activeSkills.join(', ')}]\n\n` +
          `${skillList}\n\n` +
          `프로파일별 스킬 세분화: /profile list`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    // 11. /memory 및 /remember (Claude Code / Hermes 스타일 장기 기억 관리)
    if (cmd === '/memory' || cmd === '/memories') {
      const longTermMemory = require('./long-term-memory');
      const memoryContent = longTermMemory.loadMemory();
      return {
        output: `=== 🧠 Brain 영구 장기 기억 (.brain/memories.md) ===\n\n` +
          (memoryContent || '(저장된 장기 기억이 없습니다.)') +
          `\n\n기억 추가: /remember <기억할 원칙이나 규칙>`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (cmd === '/remember') {
      const longTermMemory = require('./long-term-memory');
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

    // 12. /help
    if (cmd === '/help') {
      return {
        output: `=== Brain Agent 지원 명령어 ===\n` +
          `• /profile [list|<id>] - 에이전트 프로파일 전환 및 목록 확인\n` +
          `• /model [list|<id>]   - 모델 변경 및 사용 가능한 모델 목록 확인\n` +
          `• /status              - 현재 에이전트 상태 및 메모리 확인\n` +
          `• /memory              - 영구 장기 기억(.brain/memories.md) 조회\n` +
          `• /remember <내용>     - 영구 장기 기억에 새 지식/선호도 추가\n` +
          `• /skills              - 7대 통합 스킬북 카탈로그 및 활성 도구 확인\n` +
          `• /goal <목표>         - 장기 프로젝트 5단계 자율 마일스톤 분해 및 착수\n` +
          `• /tasks               - 24/7 비서 태스크 큐 현황 조회\n` +
          `• /task <제목> | <내용> - 비서에게 백그라운드 태스크 지시\n` +
          `• /briefing            - 최근 비서 업무 브리핑 내역 확인\n` +
          `• /harness2 [status|domains|guidance|reflect] - Harness² 재귀 하네싱 상태 및 도메인 지식\n` +
          `• /clear               - 대화 기록 및 컨텍스트 초기화\n` +
          `• /approve [사유]      - HITL 고위험 작업 승인\n` +
          `• /reject [사유]       - HITL 고위험 작업 거절`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    return null;
  }

  /**
   * 전체 스킬북 카탈로그 반환
   */
  listSkills() {
    const skillbook = require('../skillbook');
    return skillbook.listSkills ? skillbook.listSkills() : [];
  }
}

module.exports = new BrainRunner();
