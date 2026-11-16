// src/gateway.ts
// Brain Harness Gateway — Enterprise v2.0 Daemon Entrypoint
// 통합 하네스(core/runner) 및 HITL 승인 브로커 연동 (Telegram, Slack, Discord, IPC)

import path from 'path';
import fs from 'fs';
import { isMainModule } from './infra/paths.js';
import runner from './core/engine/runner.js';
import HarnessGateway from './gateway/index.js';
import {
  buildHitlPromptMessage,
  extractPlatformAndTarget,
  resolveGatewaySessionId,
  type GatewayPlatform,
  type GatewaySessionScope,
} from './gateway/providers/types.js';
import {
  downloadGatewayAttachment,
  extractAttachmentsFromMessage,
  formatAttachmentPromptContext,
} from './gateway/media-handler.js';
import { canApproveGate, canRunSlashCommand, resolveSenderRole } from './guards/rbac.js';
import auditLogger from './infra/audit-logger.js';
import config from './infra/config/index.js';
import stateManager from './infra/state/index.js';
import logger from './infra/log/index.js';
import assistant from './modules/tasks/index.js';
import PATHS from './infra/paths.js';
import { resolveHistoryLimit } from './modules/character/index.js';

export function loadGatewaySession(
  msg: any,
  defaultTargets: Partial<Record<GatewayPlatform, string | number>> = {}
) {
  const { platform, targetId } = extractPlatformAndTarget(msg, defaultTargets);
  const scopeRaw = String(process.env.GATEWAY_SESSION_SCOPE || 'channel').toLowerCase();
  const scope: GatewaySessionScope = scopeRaw === 'thread' ? 'thread' : 'channel';
  const threadId = msg?.threadId || msg?.thread_ts || msg?.message_thread_id || null;
  const sessionId = resolveGatewaySessionId(platform, targetId, threadId, scope);
  const session = stateManager.loadSession(sessionId);
  if (!session.context) session.context = {};
  (session.context as any).gateway =
    scope === 'thread' || threadId
      ? { platform, targetId, threadId, scope }
      : { platform, targetId };
  return { session, sessionId, platform, targetId, threadId };
}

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

  const defaultTargets: Partial<Record<GatewayPlatform, string | number>> = {
    telegram: getConfig('gateway.telegram.chatId'),
    slack: getConfig('gateway.slack.channelId'),
    discord: getConfig('gateway.discord.channelId'),
  };

  const gateway = new HarnessGateway({
    telegram: {
      botToken: getConfig('gateway.telegram.botToken'),
      chatId: defaultTargets.telegram,
      allowedChatIds: getConfig('gateway.telegram.allowedChatIds'),
    },
    slack: {
      botToken: getConfig('gateway.slack.botToken'),
      appToken: getConfig('gateway.slack.appToken'),
      channelId: defaultTargets.slack ? String(defaultTargets.slack) : undefined,
      allowedChannelIds: getConfig('gateway.slack.allowedChannelIds'),
    },
    discord: {
      botToken: getConfig('gateway.discord.botToken'),
      channelId: defaultTargets.discord ? String(defaultTargets.discord) : undefined,
      allowedChannelIds: getConfig('gateway.discord.allowedChannelIds'),
    },
    dataDir: PATHS.gateway,
    apiUrl: getConfig('harness.apiUrl'),
    apiKey: getConfig('harness.apiKey'),
  });

  // 3. 활성화된 메시징 프로바이더(Telegram / Slack / Discord) 이벤트 핸들러 바인딩
  if (gateway.hasAnyMessagingProvider()) {
    await gateway.registerAllHandlers();
    gateway.registerShutdown();

    // HITL 인터럽트 의사결정 콜백 핸들러 (멱등성 보장)
    const processedInterrupts = new Map<string, { approved: boolean; userName: string; at: number }>();

    gateway.setHitlHandler(
      async (
        approved: boolean,
        interruptId: string,
        userName: string,
        targetId: string | number,
        platform: GatewayPlatform = 'telegram'
      ) => {
        console.log(
          `[Gateway Runner] HITL decision received (${platform}) from @${userName}: approved=${approved}, interruptId=${interruptId}`
        );
        auditLogger.log({
          platform,
          userName: String(userName || ''),
          role: 'admin',
          sessionId: resolveGatewaySessionId(platform, targetId),
          actionType: 'hitl',
          actionName: interruptId,
          decision: approved ? 'approved' : 'rejected',
        });

        // 멱등성 가드: 이미 처리된 인터럽트인지 확인 (중복 클릭 및 레이스 컨디션 차단)
        const existing = processedInterrupts.get(interruptId);
        if (existing) {
          console.log(
            `[Gateway Runner] Interrupt ${interruptId} was already processed (@${existing.userName}, approved=${existing.approved}). Suppressing duplicate.`
          );
          await gateway.sendToPlatform(
            platform,
            targetId,
            `ℹ️ This request has already been processed (Marked ${existing.approved ? 'Approved' : 'Rejected'} by @${existing.userName}).`
          );
          return { success: true, duplicate: true };
        }

        // 1. 해당 인터럽트 ID를 보유한 게이트웨이 세션 우선 탐색, 없으면 전체 세션 탐색
        let targetSession = stateManager.loadSession(resolveGatewaySessionId(platform, targetId));
        if (targetSession.interrupted?.interruptId !== interruptId) {
          const found = stateManager.findSessionByInterruptId(interruptId);
          if (found) {
            targetSession = found;
            console.log(`[Gateway Runner] HITL interrupt resolved to session: ${targetSession.sessionId}`);
          }
        }

        if (!targetSession.interrupted || targetSession.interrupted.interruptId !== interruptId) {
          console.log(`[Gateway Runner] No active interrupt found for ${interruptId}. Ignoring duplicate.`);
          await gateway.sendToPlatform(
            platform,
            targetId,
            `ℹ️ This approval request is already completed or expired.`
          );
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
            `${platform} user @${userName} marked action as ${approved ? 'Approved' : 'Rejected'}`,
          );

          // 2. 백그라운드 비서 태스크(assistant-task-*) 세션인 경우 runner.resume() 내부에서 syncHitlDecision()으로 동기화됨
          if (targetSession.sessionId.startsWith('assistant-')) {
            const taskId = targetSession.sessionId.replace(/^assistant-/, '');
            const syncedTask = assistant.getTask(taskId);
            if (syncedTask) {
              console.log(
                `[Gateway Runner] Background task [${taskId}] synced with HITL decision (Status: ${syncedTask.status})`
              );
            }
          }

          // 재개된 실행 중 또 다른 Tier 4 HITL 인터럽트가 발생한 경우 새 승인 버튼 발송
          if (approved && resumeResult.interrupted && resumeResult.interruptId) {
            const nextHitlMsg = buildHitlPromptMessage(
              resumeResult.output || '',
              resumeResult.interruptId,
              (resumeResult as any).interruptPayload,
              'Consecutive Action'
            );
            await gateway.sendHitlToPlatform(platform, targetId, resumeResult.interruptId, nextHitlMsg);
            return { success: true, interrupted: true, interruptId: resumeResult.interruptId };
          }

          let reply = approved
            ? `✅ [Action Approved] Execution resumed successfully.\n\n${resumeResult.output || ''}`
            : `🛑 [Action Rejected] Execution was safely cancelled.`;
          if (resumeResult.stats && resumeResult.stats.tokens) {
            reply += `\n\n---\n⚡ API Calls: ${resumeResult.stats.apiCalls || 1} | 🪙 Tokens: ${resumeResult.stats.tokens.toLocaleString()}`;
          }

          await gateway.sendToPlatform(platform, targetId, reply);
          return { success: true };
        } catch (err: any) {
          console.error(`[Gateway Runner] HITL resume failed:`, err);
          await gateway.sendToPlatform(platform, targetId, `❌ Resume error: ${err.message}`);
          return { success: false, error: err.message };
        }
      }
    );

    // 멀티 게이트웨이 메시지 스트림 감시 및 세션 격리 디스패치
    gateway.watchMessage(
      // [일반 추론 요청 핸들러 — 게이트웨이 플랫폼+채널별 독립 세션]
      async (input: string, msg: any) => {
        const { session, sessionId, platform } = loadGatewaySession(msg, defaultTargets);
        const senderId = msg?.from?.id ?? msg?.author?.id ?? msg?.user ?? '';
        const senderName = msg?.from?.username ?? msg?.author?.username ?? msg?.userName ?? '';
        const role = resolveSenderRole(senderId, platform);

        auditLogger.log({
          platform,
          userId: String(senderId),
          userName: String(senderName),
          role,
          sessionId,
          actionType: 'message',
          actionName: 'chat',
          decision: 'allow',
          detail: String(input || '').slice(0, 200),
        });

        let finalInput = input;
        const rawAttachments = extractAttachmentsFromMessage(platform, msg);
        if (rawAttachments.length > 0) {
          const authHeaders: Record<string, string> = {};
          if (platform === 'slack' && getConfig('gateway.slack.botToken')) {
            authHeaders.Authorization = `Bearer ${getConfig('gateway.slack.botToken')}`;
          }
          const resolvedAtts = await Promise.all(
            rawAttachments.map((a) => downloadGatewayAttachment(a, sessionId, authHeaders))
          );
          finalInput = `${input}${formatAttachmentPromptContext(resolvedAtts)}`;
        }

        // 슬라이딩 윈도우 히스토리 추출 (프로파일 설정에 따라 최대 윈도우 추출)
        const WINDOW_SIZE = resolveHistoryLimit(session.profile);
        const prevHistory = (session.history || [])
          .slice(-WINDOW_SIZE)
          .map((h: any, relIdx: number) => ({
            turn: Math.max(0, session.history.length - WINDOW_SIZE) + relIdx + 1,
            input: h.input || '',
            output: h.output || '',
          }));

        return runner.run(session, finalInput, prevHistory);
      },
      // [슬래시 커맨드 전용 핸들러 — 게이트웨이 플랫폼+채널별 독립 세션]
      async (cmdInput: string, msg: any) => {
        const { session, sessionId, platform } = loadGatewaySession(msg, defaultTargets);
        const senderId = msg?.from?.id ?? msg?.author?.id ?? msg?.user ?? '';
        const senderName = msg?.from?.username ?? msg?.author?.username ?? msg?.userName ?? '';
        const role = resolveSenderRole(senderId, platform);

        if (!canRunSlashCommand(role, cmdInput)) {
          auditLogger.log({
            platform,
            userId: String(senderId),
            userName: String(senderName),
            role,
            sessionId,
            actionType: 'command',
            actionName: cmdInput,
            decision: 'deny',
            detail: 'Insufficient RBAC role for slash command',
          });
          return `⛔ [RBAC] 권한 부족: 현재 역할(${role})에서는 '${cmdInput.split(/\s+/)[0]}' 명령어를 실행할 수 없습니다.`;
        }

        auditLogger.log({
          platform,
          userId: String(senderId),
          userName: String(senderName),
          role,
          sessionId,
          actionType: 'command',
          actionName: cmdInput,
          decision: 'allow',
        });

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

  const enabledPlatforms = gateway.getEnabledPlatforms();
  console.log(
    `[Gateway Runner] Status: ${enabledPlatforms.length > 0 ? `${enabledPlatforms.join(', ')} connected` : 'Local IPC only'}. Ready for traffic.`,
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
          slack: gateway.hasSlack(),
          discord: gateway.hasDiscord(),
          platforms: gateway.getEnabledPlatforms(),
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

if (isMainModule(import.meta.filename)) {
  main().catch((err) => {
    console.error('[Gateway Runner] Fatal error:', err);
    process.exit(1);
  });
}

const gatewayModule = { main, loadGatewaySession };
export default gatewayModule;
