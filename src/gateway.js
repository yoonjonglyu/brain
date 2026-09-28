/**
 * Brain Harness Gateway - Entry Point
 * 백그라운드에서 게이트웨이를 영구 실행하는 진입점
 */

'use strict';

const app = require('../app/index.js');
const HarnessGateway = require('../gateway/index.js');
const config = require('../config/index.js');
const { command } = require('./main.js'); // Assuming main.js exports a command function
const stateManager = require('../state');

async function main() {
  console.log('[Gateway Runner] Starting Brain Harness Gateway...');

  // 선택적 설정값 안전하게 가져오기
  const getConfig = (key, defaultValue = undefined) => {
    try {
      return config.get(key) ?? defaultValue;
    } catch {
      return defaultValue;
    }
  };
  let currentSessionId = 'default-session';
  const session = await app.initialize();
  const gateway = new HarnessGateway({
    botToken: getConfig('gateway.telegram.botToken'),
    chatId: getConfig('gateway.telegram.chatId'),
    dataDir: './data/gateway',
    apiUrl: getConfig('harness.apiUrl'),
    apiKey: getConfig('harness.apiKey'),
  });
  if (gateway.hasTelegram()) {
    gateway.registerTelegramHandlers();
    gateway.registerShutdown();
    gateway.watchMessage(
      async (input) => {
      // 💡 [발전] 최신 3턴의 대화 내용을 동적으로 결합하는 슬라이딩 윈도우 인젝션 (XML 구조화 지원)
      const prevHistory = [];
      const windowSize = 3;
      const startIdx = Math.max(0, session.history.length - windowSize);

      for (let i = startIdx; i < session.history.length; i++) {
        const hist = session.history[i];
        if (hist && hist.result) {
          prevHistory.push({
            turn: i + 1,
            input: hist.input,
            output: hist.result.output || hist.result.error || '',
          });
        }
      }
        const result = await app.run(session, input, prevHistory);
        session.history.push({ input, result });
        stateManager.saveSession(session);
        return result;
      },
      async (input) =>
        await command(input, {
          session,
          currentSessionId,
        }),
    );
  }
  // IPC 서버 실행
  gateway.startIpcServer();

  console.log(
    '[Gateway Runner] Gateway created:',
    gateway.hasTelegram() ? 'Telegram enabled' : 'CLI only',
  );

  // 프로세스 종료 방지 - 무한 대기
  const keepAlive = () =>
    new Promise((resolve) => {
      // SIGTERM, SIGINT 핸들러
      const shutdown = async (signal) => {
        console.log(`[Gateway Runner] Received ${signal}, shutting down...`);
        try {
          if (gateway.telegram) {
            await gateway.telegram.stop();
          }
        } catch (e) {}
        process.exit(0);
      };

      process.on('SIGTERM', () => shutdown('SIGTERM'));
      process.on('SIGINT', () => shutdown('SIGINT'));
      process.on('SIGUSR2', () => shutdown('SIGUSR2'));

      // 주기적 상태 로그 (5분마다)
      setInterval(() => {
        gateway
          .getStatus()
          .then((status) => {
            console.log(
              '[Gateway Runner] Status:',
              JSON.stringify({
                telegram: status.telegram,
                gates: status.gates,
                botInfo: status.botInfo,
              }),
            );
          })
          .catch(() => {});
      }, 300000);

      // 절대 resolve되지 않는 Promise로 프로세스 유지
      // setInterval + unref() 안 함 = 프로세스 계속 유지
      setInterval(() => {}, 60000).unref();
    });

  // 에러 핸들링
  process.on('uncaughtException', (err) => {
    console.error('[Gateway Runner] Uncaught Exception:', err);
    // 종료하지 않고 계속 실행 (데몬이므로)
  });

  process.on('unhandledRejection', (reason) => {
    console.error('[Gateway Runner] Unhandled Rejection:', reason);
  });

  console.log('[Gateway Runner] Running. Press Ctrl+C to stop.');

  try {
    await keepAlive();
  } catch (err) {
    console.error('[Gateway Runner] Fatal error:', err);
    process.exit(1);
  }
}

main();
