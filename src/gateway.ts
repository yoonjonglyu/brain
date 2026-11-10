// src/gateway.ts
// Brain Harness Gateway — Enterprise v2.0 Daemon Entrypoint
// 통합 하네스(core/runner) 및 HITL 승인 브로커 연동 (텔레그램, IPC, 멀티 채널)

import path from 'path';
import fs from 'fs';
import runner from './core/execution/runner';
import HarnessGateway from './gateway/index';
import config from './infra/config';
import stateManager from './infra/state';
import budgetManager from './core/context/budget';
import logger from './infra/log';
import assistant from './core/tasks/assistant';
import PATHS from './infra/paths';

export async function main(): Promise<void> {
  console.log('🚀 [Gateway Runner] Starting Brain Harness Gateway Daemon (v2.0)...');

  // 1. 하네스 런타임 초기화 및 24/7 비서 백그라운드 워커 기동
  await runner.initialize();
  assistant.startWorker(runner);
  console.log('[Gateway Runner] Harness Runtime & Models initialized. 24/7 Assistant Worker running.');

  // 2. 선택적 설정값 안전 추출 유틸
  const getConfig = (key: string, defaultValue: any = undefined): any => {
    try {
      return config.get(key) ?? defaultValue;
    } catch {
      return defaultValue;
    }
  };

  const gateway = new HarnessGateway({
    botToken: getConfig('gateway.telegram.botToken'),
    chatId: getConfig('gateway.telegram.chatId'),
    dataDir: PATHS.gateway,
    apiUrl: getConfig('harness.apiUrl'),
    apiKey: getConfig('harness.apiKey'),
  });

  // 3. 텔레그램 봇 프로바이더 활성화 시 이벤트 핸들러 바인딩
  if (gateway.hasTelegram()) {
    gateway.registerTelegramHandlers();
    gateway.registerShutdown();

    // HITL 인터럽트 의사결정 콜백 핸들러 (멱등성 보장)
    const processedInterrupts = new Map<string, { approved: boolean; userName: string; at: number }>();

    gateway.setHitlHandler(async (approved: boolean, interruptId: string, userName: string, chatId: string | number) => {
      console.log(`[Gateway Runner] HITL decision received from @${userName}: approved=${approved}, interruptId=${interruptId}`);

      // 멱등성 가드: 이미 처리된 인터럽트인지 확인 (중복 클릭 및 레이스 컨디션 차단)
      const existing = processedInterrupts.get(interruptId);
      if (existing) {
        console.log(`[Gateway Runner] Interrupt ${interruptId} was already processed (@${existing.userName}, approved=${existing.approved}). Suppressing duplicate.`);
        await gateway.Providers.telegram.sendMessage(`ℹ️ This request has already been processed (Marked ${existing.approved ? 'Approved' : 'Rejected'} by @${existing.userName}).`, { chat_id: chatId });
        return { success: true, duplicate: true };
      }

      // 1. 해당 인터럽트 ID를 보유한 세션 탐색 (현재 텔레그램 세션 우선, 없으면 전체 세션 탐색)
      let targetSession = stateManager.loadSession(`telegram-${chatId}`);
      if (targetSession.interrupted?.interruptId !== interruptId) {
        const found = stateManager.findSessionByInterruptId(interruptId);
        if (found) {
          targetSession = found;
          console.log(`[Gateway Runner] HITL interrupt resolved to session: ${targetSession.sessionId}`);
        }
      }

      if (!targetSession.interrupted || targetSession.interrupted.interruptId !== interruptId) {
        console.log(`[Gateway Runner] No active interrupt found for ${interruptId}. Ignoring duplicate.`);
        await gateway.Providers.telegram.sendMessage(`ℹ️ This approval request is already completed or expired.`, { chat_id: chatId });
        return { success: true, duplicate: true };
      }

      processedInterrupts.set(interruptId, { approved, userName, at: Date.now() });
      if (processedInterrupts.size > 200) {
        const oldestKey = processedInterrupts.keys().next().value;
        if (oldestKey) processedInterrupts.delete(oldestKey);
      }

      try {
        const resumeResult = await runner.resume(
          targetSession,
          interruptId,
          approved,
          `Telegram user @${userName} marked action as ${approved ? 'Approved' : 'Rejected'}`,
        );

        // 2. 백그라운드 비서 태스크(assistant-task-*) 세션인 경우 runner.resume() 내부에서 syncHitlDecision()으로 동기화됨
        if (targetSession.sessionId.startsWith('assistant-')) {
          const taskId = targetSession.sessionId.replace(/^assistant-/, '');
          const syncedTask = assistant.getTask(taskId);
          if (syncedTask) {
            console.log(`[Gateway Runner] Background task [${taskId}] synced with HITL decision (Status: ${syncedTask.status})`);
          }
        }

        // 재개된 실행 중 또 다른 Tier 4 HITL 인터럽트가 발생한 경우 새 인라인 승인 키보드 발송
        if (approved && resumeResult.interrupted && resumeResult.interruptId) {
          let nextHitlMsg = `⏸️ [Additional Human Approval Required (HITL)]\n${resumeResult.output}\n\nDo you approve this subsequent action?`;
          try {
            const { formatHitlRequestMessage } = require('./core/tasks/assistant');
            nextHitlMsg = formatHitlRequestMessage('Consecutive Action', resumeResult.interruptId, (resumeResult as any).interruptPayload);
          } catch (_) {}
          await gateway.Providers.telegram.sendHitlKeyboard(resumeResult.interruptId, nextHitlMsg, chatId);
          return { success: true, interrupted: true, interruptId: resumeResult.interruptId };
        }

        let reply = approved
          ? `✅ [Action Approved] Execution resumed successfully.\n\n${resumeResult.output || ''}`
          : `🛑 [Action Rejected] Execution was safely cancelled.`;
        if (resumeResult.stats && resumeResult.stats.tokens) {
          reply += `\n\n---\n⚡ API Calls: ${resumeResult.stats.apiCalls || 1} | 🪙 Tokens: ${resumeResult.stats.tokens.toLocaleString()}`;
        }

        await gateway.Providers.telegram.sendMessage(reply, { chat_id: chatId });
        return { success: true };
      } catch (err: any) {
        console.error(`[Gateway Runner] HITL resume failed:`, err);
        await gateway.Providers.telegram.sendMessage(`❌ Resume error: ${err.message}`, { chat_id: chatId });
        return { success: false, error: err.message };
      }
    });

    // 텔레그램 메시지 스트림 감시 및 디스패치
    gateway.watchMessage(
      // [일반 추론 요청 핸들러]
      async (input: string, msg: any) => {
        const chatId = msg?.chat?.id || getConfig('gateway.telegram.chatId');
        const sessionId = `telegram-${chatId}`;
        const session = stateManager.loadSession(sessionId);

        // 슬라이딩 윈도우 히스토리 추출 및 롤링 압축 (프로파일 설정에 따라 최대 윈도우 추출)
        const WINDOW_SIZE = session.profile?.historyLimit ??
          (session.profile?.profileId === 'character' || session.profile?.role === 'character' ? 8 : 4);
        budgetManager.compactSessionHistory(session, WINDOW_SIZE);
        const prevHistory = (session.history || [])
          .slice(-WINDOW_SIZE)
          .map((h: any, relIdx: number) => ({
            turn: Math.max(0, session.history.length - WINDOW_SIZE) + relIdx + 1,
            input: h.input || '',
            output: h.output || '',
          }));

        const result = await runner.run(session, input, prevHistory);

        // 히스토리 저장 (flat v2.0 구조)
        if (!session.history) session.history = [];
        session.history.push({ input, output: result.output });
        stateManager.saveSession(session);

        return result;
      },
      // [슬래시 커맨드 전용 핸들러]
      async (cmdInput: string, msg: any) => {
        const chatId = msg?.chat?.id || getConfig('gateway.telegram.chatId');
        const sessionId = `telegram-${chatId}`;
        const session = stateManager.loadSession(sessionId);

        // 전역 슬래시 커맨드 핸들러 호출 (/model, /profile, /switch, /status, /help 등)
        const slashRes = await runner.handleSlashCommand(session, cmdInput);
        if (slashRes) {
          stateManager.saveSession(session);
          return slashRes.output;
        }

        // 미등록 커맨드 처리 안내
        return `❓ Unknown command: ${cmdInput}\nAvailable commands: /profile, /switch, /model, /status, /skills, /goal, /tasks, /task, /briefing, /harness2, /clear, /help`;
      },
    );
  }

  // 4. 로컬 IPC 서버 실행 (Windows Named Pipe / Unix Socket)
  gateway.startIpcServer();

  console.log(
    `[Gateway Runner] Status: ${gateway.hasTelegram() ? 'Telegram connected' : 'Local IPC only'}. Ready for traffic.`,
  );

  const daemonStartedAt = Date.now();
  const controlFile = path.join(PATHS.gateway, 'control.json');
  const heartbeatFile = path.join(PATHS.gateway, 'heartbeat.json');

  const writeHeartbeat = () => {
    try {
      fs.mkdirSync(PATHS.gateway, { recursive: true });
      fs.writeFileSync(
        heartbeatFile,
        JSON.stringify({
          pid: process.pid,
          startedAt: new Date(daemonStartedAt).toISOString(),
          updatedAt: new Date().toISOString(),
          telegram: gateway.hasTelegram(),
        }),
        'utf8'
      );
    } catch (_) {}
  };
  writeHeartbeat();

  // 5. 프로세스 유지 및 안전 종료 핸들러
  const cleanupResources = async () => {
    try {
      assistant.stopWorker();
      assistant.close();
      await gateway.close();
      stateManager.close();
      const pidFile = path.join(PATHS.gateway, 'gateway.pid');
      if (fs.existsSync(pidFile)) {
        try { fs.unlinkSync(pidFile); } catch (_) {}
      }
    } catch (_) {}
  };

  gateway.setStopHandler(cleanupResources);

  const keepAlive = () =>
    new Promise<void>(() => {
      const shutdown = async (signal: string) => {
        console.log(`\n[Gateway Runner] Received ${signal}, shutting down gateway...`);
        await cleanupResources();
        process.exit(0);
      };

      process.on('SIGTERM', () => shutdown('SIGTERM'));
      process.on('SIGINT', () => shutdown('SIGINT'));

      // 2초 주기 파일 기반 제어 신호(control.json) 감시 (Windows Service LocalSystem 비관리자 리로드 호환)
      setInterval(async () => {
        try {
          if (fs.existsSync(controlFile)) {
            const raw = JSON.parse(fs.readFileSync(controlFile, 'utf8'));
            if (raw && (raw.action === 'reload' || raw.action === 'stop') && Number(raw.requestedAt || 0) > daemonStartedAt) {
              try { fs.unlinkSync(controlFile); } catch (_) {}
              await shutdown(`control:${raw.action}`);
            }
          }
        } catch (_) {}
      }, 2000).unref();

      // 5분 주기 헬스체크 로그 및 하트비트 갱신
      setInterval(async () => {
        try {
          writeHeartbeat();
          const status = await gateway.getStatus();
          logger.debug(`[Gateway Daemon] Heartbeat: ${JSON.stringify(status)}`);
        } catch (_) {}
      }, 300000);

      setInterval(() => {}, 60000).unref();
    });

  process.on('uncaughtException', (err: any) => {
    console.error('[Gateway Runner] Uncaught Exception:', err);
    logger.error(`[Gateway Runner] Uncaught Exception: ${err.message}`, { error: err });
  });

  process.on('unhandledRejection', (reason: any) => {
    console.error('[Gateway Runner] Unhandled Rejection:', reason);
    logger.error(`[Gateway Runner] Unhandled Rejection: ${reason}`);
  });

  console.log('[Gateway Runner] Gateway daemon running in background. Press Ctrl+C to terminate.');
  await keepAlive();
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[Gateway Runner] Fatal error:', err);
    process.exit(1);
  });
}

const gatewayModule = { main };
export default gatewayModule;
module.exports = gatewayModule;

