// src/gateway.ts
// Brain Harness Gateway — Enterprise v2.0 Daemon Entrypoint
// Integrated Harness (core/runner) & HITL Approval Broker (Telegram, Slack, Discord, IPC)

import path from 'path';
import fs from 'fs';
import { isMainModule, resolveDefaultGlobalWorkspace } from './infra/paths.js';
import { ensureBrainHomeInitialized } from './infra/bootstrap.js';
import pathGuard from './guards/path-guard.js';
import runner from './core/engine/runner.js';
import './composition/bootstrap.js';
import HarnessGateway from './gateway/index.js';
import {
  buildHitlPromptMessage,
  extractPlatformAndTarget,
  resolveGatewaySessionId,
  type GatewayPlatform,
  type GatewaySessionScope,
} from './gateway/providers/types.js';
import {
  analyzeVideoAttachmentsAsync,
  downloadGatewayAttachment,
  extractAttachmentsFromMessage,
  extractVisionImagesFromAttachments,
  formatAttachmentPromptContext,
  transcribeAudioAttachmentsAsync,
} from './gateway/media-handler.js';
import type { SupportedLocale } from './infra/i18n/index.js';
import { gatewayChannelLocale, gatewayLabel, gatewayLocale } from './gateway/locale.js';
import { GatewayProgressStreamer } from './gateway/progress-updater.js';
import { createGatewayDollCompanionHook } from './gateway/doll-companion-hook.js';
import { triggerKillSwitchAsync } from './agent-tools/voice/index.js';
import { canApproveGate, canRunSlashCommand, resolveSenderRole } from './guards/rbac.js';
import approvalGrantManager from './guards/approval-grants.js';
import auditLogger from './infra/audit-logger.js';
import config from './infra/config/index.js';
import stateManager from './infra/state/index.js';
import { checkpointAllSqliteDatabases, closeAllSqliteDatabases } from './infra/sqlite.js';
import logger from './infra/log/index.js';
import assistant from './modules/tasks/index.js';
import PATHS from './infra/paths.js';
import { PACKAGE_VERSION } from './infra/version.js';
import { getBuildStamp } from './infra/build-stamp.js';
import { desktopDriver } from './modules/desktop/index.js';
import { resolveHistoryLimit } from './modules/character/index.js';
import commandRegistry from './commands/index.js';

export interface GatewayWebOptions {
  enableApi: boolean;
  enableCockpit: boolean;
  port?: number;
  host?: string;
}

function parseOptionalBool(val: unknown): boolean | undefined {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0;
  if (typeof val === 'string') {
    const norm = val.trim().toLowerCase();
    if (norm === 'true' || norm === '1' || norm === 'yes' || norm === 'on') return true;
    if (norm === 'false' || norm === '0' || norm === 'no' || norm === 'off') return false;
  }
  return undefined;
}

/**
 * Resolve whether the gateway daemon should also host the embedded HTTP API and/or Web Cockpit.
 * Defaults to both false (messenger bots only).
 */
export function resolveGatewayWebOptions(
  env: NodeJS.ProcessEnv = process.env,
  cfgGet: (key: string) => any = (k) => config.get(k)
): GatewayWebOptions {
  const enableApi = parseOptionalBool(env.BRAIN_GATEWAY_API) ?? parseOptionalBool(cfgGet('gateway.web.enableApi')) ?? false;
  const enableCockpit = parseOptionalBool(env.BRAIN_GATEWAY_COCKPIT) ?? parseOptionalBool(cfgGet('gateway.web.enableCockpit')) ?? false;
  const rawPort = env.BRAIN_GATEWAY_PORT || cfgGet('gateway.web.port');
  const parsedPort = rawPort !== undefined && rawPort !== '' ? Number(rawPort) : undefined;
  const host = (env.BRAIN_GATEWAY_HOST || cfgGet('gateway.web.host') || '').toString().trim() || undefined;
  return {
    enableApi,
    enableCockpit,
    ...(typeof parsedPort === 'number' && Number.isFinite(parsedPort) && parsedPort > 0 ? { port: parsedPort } : {}),
    ...(host ? { host } : {}),
  };
}

const sessionRunQueues = new Map<string, Promise<any>>();
const sessionCancelEpochs = new Map<string, number>();

function bumpSessionCancelEpoch(sessionId?: string): void {
  if (sessionId) {
    sessionCancelEpochs.set(sessionId, (sessionCancelEpochs.get(sessionId) || 0) + 1);
    return;
  }
  for (const key of sessionRunQueues.keys()) {
    sessionCancelEpochs.set(key, (sessionCancelEpochs.get(key) || 0) + 1);
  }
}

function enqueueSessionTask<T>(sessionId: string, fn: () => Promise<T>, cancelledLocale: () => SupportedLocale = () => gatewayLocale()): Promise<T> {
  const enqueuedEpoch = sessionCancelEpochs.get(sessionId) || 0;
  const prev = sessionRunQueues.get(sessionId) || Promise.resolve();
  const next = prev.catch(() => {}).then(() => {
    if ((sessionCancelEpochs.get(sessionId) || 0) !== enqueuedEpoch) {
      return {
        output: gatewayLabel(cancelledLocale(), '🛑 [Execution Aborted] The queued request was cancelled by the stop button.', '🛑 [Execution Aborted] 대기 중이던 요청이 중단 버튼으로 취소되었습니다.'),
        isAborted: true,
        stats: { apiCalls: 0, tokens: 0 },
      } as unknown as T;
    }
    return fn();
  });
  const tail = next.finally(() => {
    if (sessionRunQueues.get(sessionId) === tail) {
      sessionRunQueues.delete(sessionId);
    }
  });
  sessionRunQueues.set(sessionId, tail);
  return next;
}

function resolveIncomingSessionKey(
  msg: any,
  defaultTargets: Partial<Record<GatewayPlatform, string | number>> = {}
): string {
  const { platform, targetId } = extractPlatformAndTarget(msg, defaultTargets);
  const scopeRaw = String(process.env.GATEWAY_SESSION_SCOPE || 'channel').toLowerCase();
  const scope: GatewaySessionScope = scopeRaw === 'thread' ? 'thread' : 'channel';
  const threadId = msg?.threadId || msg?.thread_ts || msg?.message_thread_id || null;
  return resolveGatewaySessionId(platform, targetId, threadId, scope);
}

function cancelledGatewayLocale(sessionId: string, message: any): SupportedLocale {
  const { platform } = extractPlatformAndTarget(message);
  const channelLocale = gatewayChannelLocale(platform, message);
  let explicit: unknown;
  try {
    // The cancelled request must not initialize a session or execute any tools.
    if (stateManager.viewSessions().includes(sessionId)) {
      explicit = stateManager.loadSession(sessionId).context?.locale;
    }
  } catch (err: any) {
    logger.debug(`[Gateway] Cancelled locale lookup skipped: ${err?.message || err}`);
  }
  const locale = gatewayLocale(explicit, channelLocale);
  if (message && typeof message === 'object') message._brainGatewayLocale = locale;
  return locale;
}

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
  const channelLocale = gatewayChannelLocale(platform, msg);
  (session.context as any).gateway = {
    ...(scope === 'thread' || threadId ? { platform, targetId, threadId, scope } : { platform, targetId }),
    ...(channelLocale ? { locale: channelLocale } : {}),
  };
  const locale = gatewayLocale(session.context.locale, channelLocale);
  if (msg && typeof msg === 'object') msg._brainGatewayLocale = locale;
  return { session, sessionId, platform, targetId, threadId, locale };
}

export async function main(): Promise<void> {
  process.env.BRAIN_GATEWAY_MODE = 'true';
  ensureBrainHomeInitialized();
  console.log(`🚀 [Gateway Runner] Starting Brain Harness Gateway Daemon (v${PACKAGE_VERSION})...`);

  // Bind global default workspace (~/.brain/workspace or BRAIN_WORKSPACE / paths.workspace) instead of Brain's repo
  const configuredWs = config.get('paths.workspace');
  const resolvedGlobalWorkspace =
    configuredWs && typeof configuredWs === 'string' && fs.existsSync(configuredWs)
      ? path.resolve(configuredWs)
      : resolveDefaultGlobalWorkspace();
  pathGuard.setWorkspaceRoot(resolvedGlobalWorkspace);
  try {
    if (path.resolve(process.cwd()) !== resolvedGlobalWorkspace) {
      process.chdir(resolvedGlobalWorkspace);
    }
  } catch (err: any) {
    logger.debug(`[Gateway] chdir to global workspace skipped: ${err?.message || err}`);
  }
  console.log(`[Gateway Runner] Global Workspace Root: ${resolvedGlobalWorkspace}`);
  const bootApprovalMode = approvalGrantManager.getMode();
  const bootApprovalDetail =
    bootApprovalMode === 'turbo'
      ? 'turbo (critical delete/download still confirmed)'
      : bootApprovalMode;
  console.log(`[Gateway Runner] Approval Mode: ${bootApprovalDetail} (${approvalGrantManager.listGrants().length} persistent grants)`);

  // 1. Initialize harness runtime and start 24/7 assistant background worker
  await runner.initialize();
  console.log('[Gateway Runner] Harness Runtime & Models initialized.');

  // 2. Helper to safely extract optional config values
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
      applicationId: getConfig('gateway.discord.applicationId'),
      guildId: getConfig('gateway.discord.guildId'),
      allowedChannelIds: getConfig('gateway.discord.allowedChannelIds'),
    },
    dataDir: PATHS.gateway,
    apiUrl: getConfig('harness.apiUrl'),
    apiKey: getConfig('harness.apiKey'),
  });
  fs.mkdirSync(PATHS.gateway, { recursive: true });
  await gateway.startIpcServer();
  assistant.startWorker(runner);
  console.log('[Gateway Runner] 24/7 Assistant Worker running.');


  // 3. Bind event handlers for active messaging providers (Telegram / Slack / Discord)
  if (gateway.hasAnyMessagingProvider()) {
    await gateway.registerAllHandlers();

    // HITL interrupt decision callback handler (idempotent)
    const processedInterrupts = new Map<string, { approved: boolean; userName: string; at: number }>();

    gateway.setHitlHandler(
      async (
        approved: boolean,
        interruptId: string,
        userName: string,
        targetId: string | number,
        platform: GatewayPlatform = 'telegram',
        scope?: 'once' | 'session' | 'always',
        actor?: { userId?: string; userName?: string; platform?: GatewayPlatform; locale?: SupportedLocale }
      ) => {
        const senderId = actor?.userId || userName;
        const senderRole = resolveSenderRole(senderId, actor?.platform || platform);
        if (!canApproveGate(senderRole)) {
          auditLogger.log({
            platform,
            userId: String(senderId || ''),
            userName: String(userName || ''),
            role: senderRole,
            sessionId: resolveGatewaySessionId(platform, targetId),
            actionType: 'hitl',
            actionName: interruptId,
            decision: 'deny',
            detail: `RBAC denied HITL approval (role=${senderRole})`,
          });
          await gateway.sendToPlatform(
            platform,
            targetId,
            gatewayLabel(gatewayLocale(undefined, actor?.locale), `⛔ Unauthorized: HITL approval requires admin role (current role: ${senderRole}).`, `⛔ 권한 부족: 사용자 승인은 관리자 역할이 필요합니다 (현재 역할: ${senderRole}).`)
          );
          return { success: false, error: 'Unauthorized: admin role required for HITL approval' };
        }

        console.log(
          `[Gateway Runner] HITL decision received (${platform}) from @${userName} (${senderRole}): approved=${approved}, interruptId=${interruptId}`
        );
        auditLogger.log({
          platform,
          userId: String(senderId || ''),
          userName: String(userName || ''),
          role: senderRole,
          sessionId: resolveGatewaySessionId(platform, targetId),
          actionType: 'hitl',
          actionName: interruptId,
          decision: approved ? 'approved' : 'rejected',
        });

        // Idempotency guard: check if this interrupt was already processed (prevent duplicate clicks & race conditions)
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

        // 1. Serialize HITL lookup & resume on the session queue so stale DB snapshots cannot race with an active turn
        const executeSerializedResume = async (targetSession: any) => {
          processedInterrupts.set(interruptId, { approved, userName, at: Date.now() });
          if (processedInterrupts.size > 200) {
            const oldestKey = processedInterrupts.keys().next().value;
            if (oldestKey) processedInterrupts.delete(oldestKey);
          }

          const locale = gatewayLocale(targetSession.context?.locale, targetSession.context?.gateway?.locale ?? actor?.locale);
          try {
            const scopeLabel = scope ? ` (${scope})` : '';
            const resumeResult = await runner.resume(
              targetSession,
              interruptId,
              approved,
              `${platform} user @${userName} marked action as ${approved ? 'Approved' : 'Rejected'}${scopeLabel}`,
              scope,
            );

            // 2. For background assistant task (assistant-task-*) sessions, synced via syncHitlDecision() inside runner.resume()
            if (targetSession.sessionId.startsWith('assistant-')) {
              const taskId = targetSession.sessionId.replace(/^assistant-/, '');
              const syncedTask = assistant.getTask(taskId);
              if (syncedTask) {
                console.log(
                  `[Gateway Runner] Background task [${taskId}] synced with HITL decision (Status: ${syncedTask.status})`
                );
              }
            }

            // Send new approval buttons if another Tier 4 HITL interrupt occurs during resumed execution
            if (approved && resumeResult.interrupted && resumeResult.interruptId) {
              const nextHitlMsg = buildHitlPromptMessage(
                resumeResult.output || '',
                resumeResult.interruptId,
                (resumeResult as any).interruptPayload,
                'Consecutive Action',
                locale
              );
              await gateway.sendHitlToPlatform(platform, targetId, resumeResult.interruptId, nextHitlMsg, locale);
              return { success: true, interrupted: true, interruptId: resumeResult.interruptId };
            }

            let reply = approved
              ? gatewayLabel(locale, `✅ [Action Approved] Execution resumed successfully.\n\n${resumeResult.output || ''}`, `✅ [작업 승인] 실행을 재개했습니다.\n\n${resumeResult.output || ''}`)
              : gatewayLabel(locale, '🛑 [Action Rejected] Execution was safely cancelled.', '🛑 [작업 거절] 실행을 안전하게 취소했습니다.');
            if (resumeResult.stats && resumeResult.stats.tokens) {
              reply += `\n\n---\n⚡ ${gatewayLabel(locale, 'API Calls', 'API 호출')}: ${resumeResult.stats.apiCalls || 1} | 🪙 ${gatewayLabel(locale, 'Tokens', '토큰')}: ${resumeResult.stats.tokens.toLocaleString(locale)}`;
            }

            await gateway.sendToPlatform(platform, targetId, reply);
            if (approved && Array.isArray((resumeResult as any)?.attachments)) {
              const activeProv: any = gateway.getProvider(platform);
              for (const att of (resumeResult as any).attachments) {
                if (att?.type === 'photo' && (att.base64 || att.filePath) && typeof activeProv?.sendPhoto === 'function') {
                  await activeProv.sendPhoto(
                    att.base64
                      ? { base64: att.base64, mimeType: att.mimeType, filename: att.filename }
                      : att.filePath,
                    att.caption || '',
                    { chat_id: targetId, channelId: targetId }
                  );
                }
              }
            }
            return { success: true };
          } catch (err: any) {
            console.error(`[Gateway Runner] HITL resume failed:`, err);
            await gateway.sendToPlatform(platform, targetId, gatewayLabel(locale, `❌ Resume error: ${err.message}`, `❌ 재개 오류: ${err.message}`)).catch(() => {});
            return { success: false, error: err.message };
          }
        };

        const channelSessionId = resolveGatewaySessionId(platform, targetId);
        const channelOutcome: any = await enqueueSessionTask(channelSessionId, async () => {
          const channelSession = stateManager.loadSession(channelSessionId);
          if (channelSession.interrupted?.interruptId === interruptId) {
            return executeSerializedResume(channelSession);
          }

          const found = stateManager.findSessionByInterruptId(interruptId);
          if (!found) {
            return { notFound: true };
          }
          if (found.sessionId !== channelSessionId) {
            return { delegateSessionId: found.sessionId };
          }
          return executeSerializedResume(found);
        });

        if (channelOutcome?.delegateSessionId) {
          return enqueueSessionTask(channelOutcome.delegateSessionId, async () => {
            const delegatedSession = stateManager.loadSession(channelOutcome.delegateSessionId);
            if (delegatedSession.interrupted?.interruptId !== interruptId) {
              console.log(`[Gateway Runner] Interrupt ${interruptId} no longer active on [${channelOutcome.delegateSessionId}]. Ignoring.`);
              await gateway.sendToPlatform(
                platform,
                targetId,
                `ℹ️ This approval request is already completed, superseded, or expired.`
              );
              return { success: true, duplicate: true };
            }
            console.log(`[Gateway Runner] HITL interrupt resolved to session: ${delegatedSession.sessionId}`);
            return executeSerializedResume(delegatedSession);
          });
        }

        if (channelOutcome?.notFound) {
          console.log(`[Gateway Runner] No active interrupt found for ${interruptId}. Ignoring duplicate/superseded click.`);
          await gateway.sendToPlatform(
            platform,
            targetId,
            `ℹ️ This approval request is already completed, superseded, or expired.`
          );
          return { success: true, duplicate: true };
        }

        return channelOutcome;
      }
    );

    // Remote kill-switch callback handler (aborts active session + live-control hooks)
    gateway.setKillSwitchHandler(
      async (
        targetSessionId: string,
        userName: string,
        targetId: string | number,
        platform: GatewayPlatform,
        actor?: { userId?: string; userName?: string; platform?: GatewayPlatform; locale?: SupportedLocale }
      ) => {
        const senderId = actor?.userId || userName;
        const senderRole = resolveSenderRole(senderId, actor?.platform || platform);
        if (!canApproveGate(senderRole)) {
          auditLogger.log({
            platform,
            userId: String(senderId || ''),
            userName: String(userName || ''),
            role: senderRole,
            sessionId: targetSessionId || resolveGatewaySessionId(platform, targetId),
            actionType: 'kill_switch',
            actionName: targetSessionId || 'all',
            decision: 'deny',
            detail: `RBAC denied remote kill-switch (role=${senderRole})`,
          });
          await gateway.sendToPlatform(
            platform,
            targetId,
            gatewayLabel(gatewayLocale(undefined, actor?.locale), `⛔ Unauthorized: Remote stop requires admin role (current role: ${senderRole}).`, `⛔ 권한 부족: 원격 중단은 관리자 역할이 필요합니다 (현재 역할: ${senderRole}).`)
          ).catch(() => {});
          return { success: false, error: 'Unauthorized: admin role required for remote kill-switch' };
        }

        const locale = gatewayLocale(undefined, actor?.locale);
        bumpSessionCancelEpoch(targetSessionId || undefined);
        const res = await triggerKillSwitchAsync(
          targetSessionId || undefined,
          `${platform}-remote-kill-switch:@${userName}`
        );
        auditLogger.log({
          platform,
          userId: String(senderId || ''),
          userName: String(userName || ''),
          role: senderRole,
          sessionId: targetSessionId || resolveGatewaySessionId(platform, targetId),
          actionType: 'kill_switch',
          actionName: targetSessionId || 'all',
          decision: 'allow',
          detail: `Aborted ${res.abortedSessions.length} session(s), liveHooks=${res.liveHooksNotified}`,
        });
        await gateway.sendToPlatform(
          platform,
          targetId,
          res.abortedSessions.length > 0 || res.liveHooksNotified > 0
            ? gatewayLabel(locale, `🛑 [Remote Kill-Switch] Execution stopped (sessions: ${res.abortedSessions.length}, live hooks: ${res.liveHooksNotified}).`, `🛑 [원격 중단] 실행을 중단했습니다 (중단된 세션: ${res.abortedSessions.length}, Live 훅: ${res.liveHooksNotified}).`)
            : gatewayLabel(locale, 'ℹ️ No execution is active, or it has already completed.', 'ℹ️ 현재 진행 중인 실행이 없거나 이미 종료되었습니다.')
        ).catch(() => {});
        return res;
      }
    );

    // Watch multi-gateway message streams and dispatch with serialized per-session isolation
    gateway.watchMessage(
      // [General inference request handler — isolated & serialized per gateway platform+channel]
      async (input: string, msg: any) => {
        const incomingSessionId = resolveIncomingSessionKey(msg, defaultTargets);
        return enqueueSessionTask(incomingSessionId, async () => {
          const { session, sessionId, platform, targetId, threadId, locale } = loadGatewaySession(msg, defaultTargets);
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
          try {
            if (rawAttachments.length > 0) {
              const authHeaders: Record<string, string> = {};
              if (platform === 'slack' && getConfig('gateway.slack.botToken')) {
                authHeaders.Authorization = `Bearer ${getConfig('gateway.slack.botToken')}`;
              }
              const downloadedAtts = await Promise.all(
                rawAttachments.map((a) =>
                  downloadGatewayAttachment(a, sessionId, authHeaders, {
                    telegramBotToken: getConfig('gateway.telegram.botToken'),
                  })
                )
              );
              const { attachments: audioResolvedAtts, combinedTranscript } =
                await transcribeAudioAttachmentsAsync(downloadedAtts);
              const { attachments: resolvedAtts, combinedSummary: combinedVideoSummary } =
                await analyzeVideoAttachmentsAsync(audioResolvedAtts);
              const isPlaceholderInput =
                finalInput.trim() === '[Attached media]' || finalInput.trim() === '[Attached file]';
              const mediaSections: string[] = [];
              if (combinedTranscript) {
                mediaSections.push(isPlaceholderInput ? combinedTranscript : `[Voice Note Transcript]\n${combinedTranscript}`);
              }
              if (combinedVideoSummary) {
                mediaSections.push(isPlaceholderInput && !combinedTranscript ? combinedVideoSummary : `[Video Analysis & Transcript]\n${combinedVideoSummary}`);
              }
              if (mediaSections.length > 0) {
                finalInput = isPlaceholderInput
                  ? `${mediaSections.join('\n\n')}${formatAttachmentPromptContext(resolvedAtts)}`
                  : `${finalInput}\n${mediaSections.join('\n')}${formatAttachmentPromptContext(resolvedAtts)}`;
              } else {
                finalInput = `${finalInput}${formatAttachmentPromptContext(resolvedAtts)}`;
              }
              const visionImgs = extractVisionImagesFromAttachments(resolvedAtts, 2);
              if (visionImgs.length > 0) {
                session.context._pendingVisionImages = visionImgs;
              }
            }

            // Extract sliding window history (extract max window based on profile config)
            const WINDOW_SIZE = resolveHistoryLimit(session.profile);
            const prevHistory = (session.history || [])
              .slice(-WINDOW_SIZE)
              .map((h: any, relIdx: number) => ({
                turn: Math.max(0, session.history.length - WINDOW_SIZE) + relIdx + 1,
                input: h.input || '',
                output: h.output || '',
              }));

            const activeProvider: any = gateway.getProvider(platform);
            const supportsProgressEdit =
              typeof activeProvider?.editMessageText === 'function' ||
              typeof activeProvider?.updateMessage === 'function';
            const canStreamProgress =
              Boolean(activeProvider) &&
              typeof activeProvider.sendMessage === 'function' &&
              supportsProgressEdit;
            const progressStreamer = canStreamProgress
              ? new GatewayProgressStreamer({
                  minIntervalMs: 1500,
                  locale,
                  killSwitchSessionId: sessionId,
                  sendMessage: async (text: string, meta) => {
                    const sendOpts: Record<string, any> = {
                      chat_id: targetId,
                      channel: targetId,
                      channel_id: targetId,
                      ...(platform === 'slack' && threadId ? { thread_ts: threadId } : {}),
                      rawText: true,
                    };
                    if (meta?.showKillSwitch && meta.sessionId) {
                      if (platform === 'telegram' && typeof activeProvider.buildKillSwitchReplyMarkup === 'function') {
                        sendOpts.reply_markup = activeProvider.buildKillSwitchReplyMarkup(meta.sessionId, locale);
                      } else if (platform === 'discord' && typeof activeProvider.buildKillSwitchComponents === 'function') {
                        sendOpts.components = activeProvider.buildKillSwitchComponents(meta.sessionId, locale);
                      } else if (platform === 'slack' && typeof activeProvider.buildKillSwitchBlocks === 'function') {
                        sendOpts.blocks = activeProvider.buildKillSwitchBlocks(text, meta.sessionId, locale);
                      }
                    }
                    const sent = await activeProvider.sendMessage(text, sendOpts);
                    return sent?.result?.message_id ?? sent?.message_id ?? sent?.ts ?? sent?.id ?? null;
                  },
                  updateMessage: async (messageId, text, meta) => {
                    if (typeof activeProvider.editMessageText === 'function') {
                      const editOpts: Record<string, any> = {};
                      if (meta?.sessionId && typeof activeProvider.buildKillSwitchReplyMarkup === 'function') {
                        editOpts.reply_markup = meta.showKillSwitch
                          ? activeProvider.buildKillSwitchReplyMarkup(meta.sessionId, locale)
                          : { inline_keyboard: [] };
                      }
                      return await activeProvider.editMessageText(targetId, messageId, text, editOpts);
                    } else if (typeof activeProvider.updateMessage === 'function') {
                      if (platform === 'discord') {
                        const components =
                          meta?.sessionId && typeof activeProvider.buildKillSwitchComponents === 'function'
                            ? meta.showKillSwitch
                              ? activeProvider.buildKillSwitchComponents(meta.sessionId, locale)
                              : []
                            : undefined;
                        return await activeProvider.updateMessage(String(targetId), String(messageId), text, components);
                      }
                      if (platform === 'slack') {
                        const blocks =
                          meta?.showKillSwitch &&
                          meta.sessionId &&
                          typeof activeProvider.buildKillSwitchBlocks === 'function'
                            ? activeProvider.buildKillSwitchBlocks(text, meta.sessionId, locale)
                            : [];
                        return await activeProvider.updateMessage(String(targetId), String(messageId), text, blocks);
                      }
                      return await activeProvider.updateMessage(String(targetId), String(messageId), text);
                    }
                    return null;
                  },
                  ...(typeof activeProvider.deleteMessage === 'function'
                    ? {
                        deleteMessage: async (messageId) => {
                          if (platform === 'telegram') {
                            await activeProvider.deleteMessage(targetId, Number(messageId));
                          } else {
                            await activeProvider.deleteMessage(String(targetId), String(messageId));
                          }
                        },
                      }
                    : {}),
                  ...(typeof activeProvider.sendChatAction === 'function'
                    ? {
                        sendTyping: async () => {
                          await activeProvider.sendChatAction(targetId, 'typing');
                        },
                      }
                    : typeof activeProvider.sendTyping === 'function'
                      ? {
                          sendTyping: async () => {
                            await activeProvider.sendTyping(String(targetId));
                          },
                        }
                      : {}),
                })
              : null;

            if (progressStreamer) {
              progressStreamer.startTyping();
            }

            const sourceMessageId = msg?.message_id ?? msg?.id ?? msg?.ts ?? null;
            const companionHook = createGatewayDollCompanionHook({
              provider: activeProvider,
              platform,
              targetId,
              sourceMessageId,
              threadId: threadId ? String(threadId) : null,
              sessionId,
              isBackground: false,
              locale,
            });

            const onProgress = (evt: any) => {
              if (!evt) return;
              const resolution = companionHook.onProgress(evt);
              if (
                progressStreamer &&
                (evt.type === 'tool_call' || evt.type === 'thinking' || evt.type === 'interrupt' || evt.type === 'fallback')
              ) {
                const label =
                  resolution?.statusText
                    ? `${resolution.badgeEmoji} ${resolution.statusText}`
                    : String(evt.message || '');
                if (label) {
                  void progressStreamer.start().then(() => progressStreamer.pushStep(label.slice(0, 100)));
                }
              }
            };

            try {
              const runRes = await runner.run(session, finalInput, prevHistory, onProgress);
              companionHook.onFinal(runRes);
              if (progressStreamer) {
                const finishLabel = runRes?.interrupted
                  ? gatewayLabel(locale, '⏸️ Awaiting HITL approval...', '⏸️ 사용자 승인 대기 중...')
                  : runRes?.isAborted
                    ? gatewayLabel(locale, '🛑 Execution stopped.', '🛑 실행이 중단되었습니다.')
                    : undefined;
                await progressStreamer.finish(finishLabel);
              }
              return runRes;
            } catch (runErr) {
              companionHook.onError(runErr);
              if (progressStreamer) {
                await progressStreamer.finish(gatewayLabel(locale, '❌ Execution failed.', '❌ 실행 중 오류가 발생했습니다.'));
              }
              throw runErr;
            }
          } finally {
            if (session?.context && '_pendingVisionImages' in session.context) {
              delete session.context._pendingVisionImages;
            }
          }
        }, () => cancelledGatewayLocale(incomingSessionId, msg));
      },
      // [Slash command handler — isolated & serialized per gateway platform+channel]
      async (cmdInput: string, msg: any) => {
        const incomingSessionId = resolveIncomingSessionKey(msg, defaultTargets);
        return enqueueSessionTask(incomingSessionId, async () => {
          const { session, sessionId, platform, targetId, locale } = loadGatewaySession(msg, defaultTargets);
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
            return gatewayLabel(locale, `⛔ [RBAC] Insufficient permissions: Role '${role}' cannot execute the '${cmdInput.split(/\s+/)[0]}' command.`, `⛔ [RBAC] 권한 부족: '${role}' 역할은 '${cmdInput.split(/\s+/)[0]}' 명령을 실행할 수 없습니다.`);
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

          // Invoke global slash command handler (/model, /profile, /switch, /status, /help, etc.)
          const slashRes = await runner.handleSlashCommand(session, cmdInput);
          if (slashRes) {
            stateManager.saveSession(session);
            if (Array.isArray(slashRes.attachments) && slashRes.attachments.length > 0) {
              return { output: slashRes.output, attachments: slashRes.attachments };
            }
            return slashRes.output;
          }

          // Dynamic fallback notice from commandRegistry
          const availableCmds = commandRegistry
            .list()
            .map((c) => `/${c.name}`)
            .join(', ');
          return gatewayLabel(locale, `❓ Unknown command: ${cmdInput}\nAvailable commands: ${availableCmds}`, `❓ 알 수 없는 명령: ${cmdInput}\n사용 가능한 명령: ${availableCmds}`);
        }, () => cancelledGatewayLocale(incomingSessionId, msg));
      },
    );
  }

  // IPC was reserved before registering provider handlers.

  // Optional embedded HTTP API & Web Cockpit (default: both false — messenger bots only)
  const gatewayWebOpts = resolveGatewayWebOptions();
  let embeddedWebServer: any = null;
  if (gatewayWebOpts.enableApi || gatewayWebOpts.enableCockpit) {
    try {
      const serverMod = await import('./server/server.js');
      const BrainServerCtor: any = serverMod.BrainServer || serverMod.default;
      embeddedWebServer = new BrainServerCtor(gatewayWebOpts.port, gatewayWebOpts.host, {
        enableApi: gatewayWebOpts.enableApi,
        enableCockpit: gatewayWebOpts.enableCockpit,
        skipRuntimeInit: true,
      });
      await embeddedWebServer.start();
      logger.info(
        `[Gateway Runner] Embedded HTTP server started (port=${embeddedWebServer.port}, api=${gatewayWebOpts.enableApi}, cockpit=${gatewayWebOpts.enableCockpit})`
      );
    } catch (err: any) {
      logger.warn(`[Gateway Runner] Failed to start embedded HTTP server: ${err?.message || err}`);
      embeddedWebServer = null;
    }
  }

  const pidFile = path.join(PATHS.gateway, 'gateway.pid');
  try {
    fs.mkdirSync(PATHS.gateway, { recursive: true });
    fs.writeFileSync(pidFile, String(process.pid), 'utf8');
  } catch (err: any) {
    logger.debug(`[Gateway] Failed writing gateway.pid: ${err?.message || err}`);
  }

  const enabledPlatforms = gateway.getEnabledPlatforms();
  console.log(
    `[Gateway Runner] Status: ${enabledPlatforms.length > 0 ? `${enabledPlatforms.join(', ')} connected` : 'Local IPC only'}` +
      `${embeddedWebServer ? ` | HTTP(:${embeddedWebServer.port} api=${gatewayWebOpts.enableApi ? 'on' : 'off'} cockpit=${gatewayWebOpts.enableCockpit ? 'on' : 'off'})` : ''}. Ready for traffic.`,
  );
  logger.info(`[Gateway Runner] Gateway ready (pid=${process.pid}, platforms=${enabledPlatforms.join(',') || 'ipc-only'})`);

  const daemonStartedAt = Date.now();
  const daemonBuildStamp = getBuildStamp({ refresh: true });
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
          buildStamp: daemonBuildStamp,
          telegram: gateway.hasTelegram(),
          slack: gateway.hasSlack(),
          discord: gateway.hasDiscord(),
          platforms: gateway.getEnabledPlatforms(),
          web: {
            enabled: Boolean(embeddedWebServer),
            enableApi: gatewayWebOpts.enableApi,
            enableCockpit: gatewayWebOpts.enableCockpit,
            port: embeddedWebServer?.port ?? null,
          },
        }),
        'utf8'
      );
    } catch (err: any) {
      logger.debug(`[Gateway] Failed writing heartbeat.json: ${err?.message || err}`);
    }
  };
  writeHeartbeat();

  // 5. Keep-alive and graceful shutdown handlers
  let controlTimer: ReturnType<typeof setInterval> | null = null;
  let healthTimer: ReturnType<typeof setInterval> | null = null;
  let keepAliveTimer: ReturnType<typeof setInterval> | null = null;

  const cleanupResources = async () => {
    try {
      if (controlTimer) { clearInterval(controlTimer); controlTimer = null; }
      if (healthTimer) { clearInterval(healthTimer); healthTimer = null; }
      if (keepAliveTimer) { clearInterval(keepAliveTimer); keepAliveTimer = null; }
      if (typeof embeddedWebServer?.stopAsync === 'function') {
        await embeddedWebServer.stopAsync();
      } else {
        embeddedWebServer?.stop?.();
      }
      assistant.stopWorker();
      assistant.close();
      const { defaultBrainRuntime } = await import('./composition/brain-runtime.js');
      await defaultBrainRuntime.shutdown();
      await gateway.close();
      stateManager.close();
      closeAllSqliteDatabases();
      if (fs.existsSync(pidFile)) {
        try {
          if (fs.readFileSync(pidFile, 'utf8').trim() === String(process.pid)) {
            fs.unlinkSync(pidFile);
          }
        } catch (err: any) {
          logger.debug(`[Gateway] Failed removing gateway.pid: ${err?.message || err}`);
        }
      }
    } catch (err: any) {
      logger.debug(`[Gateway] cleanupResources error: ${err?.message || err}`);
    }
  };

  gateway.setStopHandler(cleanupResources);

  const keepAlive = () =>
    new Promise<void>(() => {
      const shutdown = async (signal: string) => {
        console.log(`\n[Gateway Runner] Received ${signal}, shutting down gateway...`);
        logger.info(`[Gateway Runner] Received ${signal}, shutting down gateway (pid=${process.pid}).`);
        await cleanupResources();
        process.exit(0);
      };

      process.on('SIGTERM', () => shutdown('SIGTERM'));
      process.on('SIGINT', () => shutdown('SIGINT'));

      // Poll file-based control signals (control.json) every 2s (compatible with non-admin Windows Service LocalSystem reload)
      controlTimer = setInterval(async () => {
        try {
          if (fs.existsSync(controlFile)) {
            const raw = JSON.parse(fs.readFileSync(controlFile, 'utf8'));
            if (raw && (raw.action === 'reload' || raw.action === 'stop') && Number(raw.requestedAt || 0) > daemonStartedAt) {
              try {
                fs.unlinkSync(controlFile);
              } catch (err: any) {
                logger.debug(`[Gateway] Failed unlinking control.json: ${err?.message || err}`);
              }
              await shutdown(`control:${raw.action}`);
            }
          }
        } catch (err: any) {
          logger.debug(`[Gateway] control.json poll error: ${err?.message || err}`);
        }
      }, 2000);
      controlTimer.unref();

      // Health check log, polling watchdog, passive WAL checkpoint & heartbeat update every 5 minutes
      healthTimer = setInterval(async () => {
        try {
          await gateway.Providers.telegram?.ensurePollingHealthy?.();
          checkpointAllSqliteDatabases('TRUNCATE');
          writeHeartbeat();
          const status = await gateway.getStatus();
          logger.debug(`[Gateway Daemon] Heartbeat: ${JSON.stringify(status)}`);
        } catch (err: any) {
          logger.debug(`[Gateway] healthTimer tick error: ${err?.message || err}`);
        }
      }, 300000);
      healthTimer.unref();

      keepAliveTimer = setInterval(() => {}, 60000);
      keepAliveTimer.unref();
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
