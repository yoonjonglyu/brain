// src/gateway.ts
// Brain Harness Gateway — Enterprise v2.0 Daemon Entrypoint
// 통합 하네스(core/runner) 및 HITL 승인 브로커 연동 (텔레그램, IPC, 멀티 채널)

import path from 'path';
import runner from './core/execution/runner';
import HarnessGateway from './gateway/index';
import config from './infra/config';
import stateManager from './infra/state';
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

    // HITL 인터럽트 의사결정 콜백 핸들러
    gateway.setHitlHandler(async (approved: boolean, interruptId: string, userName: string, chatId: string | number) => {
      console.log(`[Gateway Runner] HITL decision received from @${userName}: approved=${approved}, interruptId=${interruptId}`);
      const sessionId = `telegram-${chatId}`;
      const session = stateManager.loadSession(sessionId);

      try {
        const resumeResult = await runner.resume(
          session,
          interruptId,
          approved,
          `Telegram @${userName} 사용자에 의해 ${approved ? '승인' : '거절'}됨`,
        );

        let reply = resumeResult.output || (approved ? '작업이 성공적으로 재개되었습니다.' : '작업이 취소되었습니다.');
        if (resumeResult.stats && resumeResult.stats.tokens) {
          reply += `\n\n---\n⚡ API Calls: ${resumeResult.stats.apiCalls || 1} | 🪙 토큰: ${resumeResult.stats.tokens.toLocaleString()}`;
        }

        await gateway.Providers.telegram.sendMessage(reply, { chat_id: chatId });
        return { success: true };
      } catch (err: any) {
        console.error(`[Gateway Runner] HITL resume failed:`, err);
        await gateway.Providers.telegram.sendMessage(`❌ 재개 실패: ${err.message}`, { chat_id: chatId });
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

        // 슬라이딩 윈도우 히스토리 추출 (최근 3턴)
        const WINDOW_SIZE = 3;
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
        return `❓ 알 수 없는 명령어입니다: ${cmdInput}\n사용 가능한 명령어: /profile, /switch, /model, /status, /skills, /goal, /tasks, /task, /briefing, /harness2, /clear, /help`;
      },
    );
  }

  // 4. 로컬 IPC 서버 실행 (Windows Named Pipe / Unix Socket)
  gateway.startIpcServer();

  console.log(
    `[Gateway Runner] Status: ${gateway.hasTelegram() ? 'Telegram connected' : 'Local IPC only'}. Ready for traffic.`,
  );

  // 5. 프로세스 유지 및 안전 종료 핸들러
  const keepAlive = () =>
    new Promise<void>(() => {
      const shutdown = async (signal: string) => {
        console.log(`\n[Gateway Runner] Received ${signal}, shutting down gateway...`);
        try {
          assistant.stopWorker();
          if (gateway.Providers?.telegram) {
            await gateway.Providers.telegram.stop();
          }
          if (gateway._ipcServer) {
            gateway._ipcServer.close();
          }
        } catch (_) {}
        process.exit(0);
      };

      process.on('SIGTERM', () => shutdown('SIGTERM'));
      process.on('SIGINT', () => shutdown('SIGINT'));

      // 5분 주기 헬스체크 로그
      setInterval(async () => {
        try {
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

