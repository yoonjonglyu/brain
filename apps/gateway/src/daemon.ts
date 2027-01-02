// src/gateway.ts
// Brain Harness Gateway — Enterprise v2.0 Daemon Entrypoint
// Integrated Harness (core/runner) & HITL Approval Broker (Telegram, Slack, Discord, IPC)

import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { getBrainRuntime, getRuntimeLifecycle, resolveDefaultGlobalWorkspace } from 'ryuis-brain/runtime';
import { ensureBrainHomeInitialized } from 'ryuis-brain/runtime';
import { pathGuard } from 'ryuis-brain/runtime';
import { runner } from 'ryuis-brain/runtime';
import HarnessGateway from './gateway-core.js';
import { buildHitlPromptMessage, extractPlatformAndTarget,
  resolveGatewaySessionId,
  type GatewayPlatform,
  type GatewaySessionScope,
} from './providers/types.js';
import { analyzeVideoAttachmentsAsync, downloadGatewayAttachment,
  extractAttachmentsFromMessage,
  extractVisionImagesFromAttachments,
  formatAttachmentPromptContext,
  transcribeAudioAttachmentsAsync,
} from './media-handler.js';
import type { SupportedLocale } from 'ryuis-brain/runtime';
import { gatewayChannelLocale, gt, gatewayLocale } from './locale.js';
import { GatewayProgressStreamer } from './progress-updater.js';
import { createGatewayDollCompanionHook } from './doll-companion-hook.js';
import { createDollBotRoleDaemonRuntime } from './doll-bot-role-runtime.js';
import {
  handleGatewayDeckCallback,
  handleGatewayDeckCommand,
  isDeckSlashCommand,
} from './action-deck-adapter.js';
import {
  handleGatewayBotCommand,
  isBotSlashCommand,
} from './bot-briefing-adapter.js';
import { handlePostTurnVoiceEffect } from './voice-effect-guard.js';
import { triggerKillSwitchAsync } from 'ryuis-brain/runtime';
import { canApproveGate, canRunSlashCommand, resolveSenderRole } from 'ryuis-brain/runtime';
import { setTurnRole } from 'ryuis-brain/runtime';
import { approvalGrantManager } from 'ryuis-brain/runtime';
import { auditLogger } from 'ryuis-brain/runtime';
import { defaultActionDeck, toolExecutionJournal, modelManager } from 'ryuis-brain/runtime';
import { config } from 'ryuis-brain/runtime';
import { stateManager } from 'ryuis-brain/runtime';
import { checkpointAllSqliteDatabases, closeAllSqliteDatabases } from 'ryuis-brain/runtime';
import { logger } from 'ryuis-brain/runtime';
import { assistant } from 'ryuis-brain/runtime';
import { PATHS } from 'ryuis-brain/runtime';
import { PACKAGE_VERSION } from 'ryuis-brain/runtime';
import { getBuildStamp } from 'ryuis-brain/runtime';
import { desktopDriver } from 'ryuis-brain/runtime';
import { resolveHistoryLimit } from 'ryuis-brain/runtime';
import { commandRegistry } from 'ryuis-brain/runtime';
import { bumpSessionCancelEpoch, cancelledGatewayLocale,
  enqueueSessionTask,
  loadGatewaySession,
  resolveGatewayWebOptions,
  resolveIncomingSessionKey,
  type GatewayWebOptions,
} from './session-queue.js';

export { resolveGatewayWebOptions, loadGatewaySession, type GatewayWebOptions };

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
  try {
    const recoveredTools = toolExecutionJournal.recoverStaleExecutions();
    const recoveredDeck = defaultActionDeck.recoverInterruptedInvocations();
    const prunedTickets = defaultActionDeck.pruneExpiredTickets();
    if (recoveredTools > 0 || recoveredDeck > 0 || prunedTickets > 0) {
      logger.info(`[Gateway] Startup recovery: staleTools=${recoveredTools}, deckInterrupted=${recoveredDeck}, expiredTicketsPruned=${prunedTickets}`);
    }
  } catch (recErr: any) {
    logger.debug(`[Gateway] Startup recovery skipped: ${recErr?.message || recErr}`);
  }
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
  const dollBotRuntime = createDollBotRoleDaemonRuntime({ runner });
  const dollBotStart = await dollBotRuntime.start();
  if (dollBotStart.started) {
    console.log(`[Gateway Runner] Doll Bot Role Runtime active (${dollBotStart.activeConnections.length} connection(s)).`);
  }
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
          auditLogger.log({ platform, userId: String(senderId || ''),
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
            gt(gatewayLocale(undefined, actor?.locale), 'gw.hitl.unauthorized', { role: senderRole })
          );
          return { success: false, error: 'Unauthorized: admin role required for HITL approval' };
        }

        console.log(
          `[Gateway Runner] HITL decision received (${platform}) from @${userName} (${senderRole}): approved=${approved}, interruptId=${interruptId}`
        );
        auditLogger.log({ platform, userId: String(senderId || ''),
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
            gt(gatewayLocale(undefined, actor?.locale), 'gw.hitl.alreadyProcessed', {
              decision: existing.approved ? 'Approved' : 'Rejected',
              user: existing.userName,
            })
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

            const failed = Boolean(resumeResult.error || resumeResult.isAborted || resumeResult.limitReached ||
              resumeResult.isSafetyRefusal || resumeResult.isLoopBreaker);
            if (resumeResult.assistantDeliveryStatus) {
              // The task outbox owns this message even if its acknowledgement was lost.
              return { success: !failed && resumeResult.assistantDeliveryStatus === 'delivered',
                interrupted: !!resumeResult.interrupted, interruptId: resumeResult.interruptId,
                delivery: resumeResult.assistantDeliveryStatus };
            }
            if (failed) throw new Error(resumeResult.error?.message || 'Resume did not complete successfully');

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
              ? gt(locale, 'gw.hitl.approved', { output: resumeResult.output || '' })
              : gt(locale, 'gw.hitl.rejected');
            if (resumeResult.stats && resumeResult.stats.tokens) {
              reply += `\n\n---\n⚡ ${gt(locale, 'gw.stats.apiCalls')}: ${resumeResult.stats.apiCalls || 1} | 🪙 ${gt(locale, 'gw.stats.tokens')}: ${resumeResult.stats.tokens.toLocaleString(locale)}`;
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
            await gateway.sendToPlatform(platform, targetId, gt(locale, 'gw.resume.error', { error: err.message })).catch(() => {});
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
                gt(gatewayLocale(undefined, actor?.locale), 'gw.hitl.expired')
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
            gt(gatewayLocale(undefined, actor?.locale), 'gw.hitl.expired')
          );
          return { success: true, duplicate: true };
        }

        return channelOutcome;
      }
    );

    // Remote kill-switch callback handler (aborts active session + registered live/external hooks)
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
          auditLogger.log({ platform, userId: String(senderId || ''),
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
            gt(gatewayLocale(undefined, actor?.locale), 'gw.stop.unauthorized', { role: senderRole })
          ).catch(() => {});
          return { success: false, error: 'Unauthorized: admin role required for remote kill-switch' };
        }

        const locale = gatewayLocale(undefined, actor?.locale);
        bumpSessionCancelEpoch(targetSessionId || undefined);
        const res = await triggerKillSwitchAsync(
          targetSessionId || undefined,
          `${platform}-remote-kill-switch:@${userName}`
        );
        auditLogger.log({ platform, userId: String(senderId || ''),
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
            ? gt(locale, 'gw.stop.stopped', { sessions: res.abortedSessions.length, hooks: res.liveHooksNotified })
            : gt(locale, 'gw.stop.noneActive')
        ).catch(() => {});
        return res;
      }
    );

    // Dedicated Multi-Platform Action Deck callback handler (Telegram, Slack, Discord — zero-LLM)
    gateway.setDeckCallbackHandler(async (deckCtx) => {
      const targetPlatform = deckCtx.platform || 'telegram';
      const prov: any = gateway.getProvider(targetPlatform);
      if (!prov) {
        return { ok: false, errorCode: 'ACTOR_UNBOUND' };
      }
      return handleGatewayDeckCallback({ ...deckCtx, platform: targetPlatform }, {
        resolveRole: (senderId, p) => resolveSenderRole(senderId, p),
        sendMessage: (text, opts) => prov.sendMessage(text, opts),
        ...(typeof prov.answerCallbackQuery === 'function'
          ? { answerCallbackQuery: (cbId: string, text?: string) => prov.answerCallbackQuery(cbId, text) }
          : {}),
      });
    });

    // Watch multi-gateway message streams and dispatch with serialized per-session isolation
    gateway.watchMessage(
      // [General inference request handler — isolated & serialized per gateway platform+channel]
      async (input: string, msg: any) => {
        const incomingSessionId = resolveIncomingSessionKey(msg, defaultTargets);
        return enqueueSessionTask(incomingSessionId, async (turnSignal) => {
          const { session, sessionId, platform, targetId, threadId, locale } = loadGatewaySession(msg, defaultTargets);
          const senderId = msg?.from?.id ?? msg?.author?.id ?? msg?.user ?? '';
          const senderName = msg?.from?.username ?? msg?.author?.username ?? msg?.userName ?? '';
          const role = resolveSenderRole(senderId, platform);

          auditLogger.log({ platform, userId: String(senderId),
            userName: String(senderName),
            role,
            sessionId,
            actionType: 'message',
            actionName: 'chat',
            decision: 'allow',
            detail: String(input || '').slice(0, 200),
          });

          let finalInput = input;
          let voiceTranscript = '';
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
                    signal: turnSignal,
                  })
                )
              );
              if (turnSignal.aborted) {
                return { isAborted: true, output: '' };
              }
              const inboundSttEnabled = getConfig(`voice.channels.${platform}.inboundStt`, true) !== false;
              const { attachments: audioResolvedAtts, combinedTranscript } =
                await transcribeAudioAttachmentsAsync(downloadedAtts, {
                  platform,
                  inboundSttEnabled,
                  signal: turnSignal,
                });
              if (turnSignal.aborted) {
                return { isAborted: true, output: '' };
              }
              voiceTranscript = combinedTranscript || '';
              const { attachments: resolvedAtts, combinedSummary: combinedVideoSummary } =
                await analyzeVideoAttachmentsAsync(audioResolvedAtts, { signal: turnSignal });
              if (turnSignal.aborted) {
                return { isAborted: true, output: '' };
              }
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
              const senderIdForTurn = msg?.from?.id ?? msg?.user ?? msg?.author?.id ?? msg?.senderId ?? null;
              const senderRoleForTurn = resolveSenderRole(senderIdForTurn, platform);
              setTurnRole(session, senderRoleForTurn);
              const runRes = await runner.run(session, finalInput, prevHistory, onProgress, turnSignal);
              companionHook.onFinal(runRes);
              if (progressStreamer) {
                const finishLabel = runRes?.interrupted
                  ? gt(locale, 'gw.hitl.awaiting')
                  : runRes?.isAborted
                    ? gt(locale, 'gw.stop.done')
                    : undefined;
                await progressStreamer.finish(finishLabel);
              }
              const voiceDetailed = await gateway.replyWithVoiceDetailed(platform, targetId, {
                mode: String(config.get(`voice.channels.${platform}.outboundVoiceReply`, 'disabled')),
                input, transcript: voiceTranscript, attachments: rawAttachments, msg, result: runRes, signal: turnSignal, threadId,
              });
              const voiceGuard = handlePostTurnVoiceEffect({
                platform,
                sessionId,
                turnId: voiceDetailed.outcome.turnId,
                locale,
                runOutput: String(runRes?.output || ''),
                requested: voiceDetailed.requested,
                incomingVoice: voiceDetailed.incomingVoice,
                outcome: voiceDetailed.outcome,
                turnFailedOrAborted: Boolean(
                  runRes?.error || runRes?.isAborted || runRes?.interrupted || runRes?.isSafetyRefusal || runRes?.isLoopBreaker || runRes?.limitReached
                ),
              });
              if (voiceGuard.notice && typeof runRes?.output === 'string') {
                return { ...runRes, output: `${runRes.output}\n\n${voiceGuard.notice}` };
              }
              return runRes;
            } catch (runErr) {
              companionHook.onError(runErr);
              if (progressStreamer) {
                await progressStreamer.finish(gt(locale, 'gw.exec.failed'));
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
            auditLogger.log({ platform, userId: String(senderId),
              userName: String(senderName),
              role,
              sessionId,
              actionType: 'command',
              actionName: cmdInput,
              decision: 'deny',
              detail: 'Insufficient RBAC role for slash command',
            });
            return gt(locale, 'gw.rbac.denied', { role, cmd: cmdInput.split(/\s+/)[0] });
          }

          auditLogger.log({ platform, userId: String(senderId),
            userName: String(senderName),
            role,
            sessionId,
            actionType: 'command',
            actionName: cmdInput,
            decision: 'allow',
          });

          // Dedicated Multi-Platform /deck ingress (Telegram, Slack, Discord — explicit DeckPrincipal + opaque tickets)
          if (isDeckSlashCommand(cmdInput)) {
            const prov: any = gateway.getProvider(platform);
            if (!prov) return gt(locale, 'gw.deck.providerUnavailable');
            if (prov) {
              return await handleGatewayDeckCommand(platform, cmdInput, msg, {
                resolveRole: (id, p) => resolveSenderRole(id, p),
                sendMessage: (text, opts) => prov.sendMessage(text, opts),
                ...(typeof prov.answerCallbackQuery === 'function'
                  ? { answerCallbackQuery: (cbId: string, text?: string) => prov.answerCallbackQuery(cbId, text) }
                  : {}),
              });
            }
          }

          // Dedicated /bot mobile briefing & targeted BotRole dispatch
          if (isBotSlashCommand(cmdInput)) {
            const botRes = await handleGatewayBotCommand(platform, cmdInput, msg, {
              runner,
              resolveRole: (id, p) => resolveSenderRole(id, p),
            });
            if (botRes.handled) return botRes.output;
          }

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
          return gt(locale, 'gw.cmd.unknown', { input: cmdInput, commands: availableCmds });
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
      const apiCandidates = [
        path.resolve(PATHS.packageRoot, '../../apps/api/dist/index.js'),
        path.resolve(PATHS.packageRoot, 'dist/bundled-apps/api/dist/index.js'),
        path.resolve(PATHS.packageRoot, '../../apps/api/src/index.ts'),
      ];
      let apiEntry = apiCandidates.find((p) => fs.existsSync(p));
      if (!apiEntry) {
        throw new Error('@ryuis-brain/api not found. Run `pnpm --filter @ryuis-brain/api run build`.');
      }
      if (apiEntry.endsWith('.ts')) {
        const { register } = await import('tsx/esm/api');
        register();
      }
      const { pathToFileURL } = await import('url');
      const serverMod: any = await import(pathToFileURL(apiEntry).href);
      const BrainApiServerCtor: any = serverMod.BrainApiServer || serverMod.BrainServer || serverMod.default;
      embeddedWebServer = new BrainApiServerCtor({
        port: gatewayWebOpts.port,
        host: gatewayWebOpts.host,
        enableApi: gatewayWebOpts.enableApi,
        enableCockpit: gatewayWebOpts.enableCockpit,
        skipRuntimeInit: true,
        runtime: getBrainRuntime(),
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

  let cleanupPromise: Promise<{ ok: boolean; errors: string[] }> | null = null;
  const cleanupResources = async (): Promise<{ ok: boolean; errors: string[] }> => {
    if (cleanupPromise) return cleanupPromise;
    cleanupPromise = (async () => {
      const errors: string[] = [];
      const runStep = async (stepName: string, fn: () => Promise<void> | void) => {
        try {
          await fn();
        } catch (err: any) {
          const msg = `${stepName}: ${err?.message || err}`;
          errors.push(msg);
          logger.error(`[Gateway] Shutdown step failed (${msg})`);
        }
      };

      if (controlTimer) { clearInterval(controlTimer); controlTimer = null; }
      if (healthTimer) { clearInterval(healthTimer); healthTimer = null; }
      if (keepAliveTimer) { clearInterval(keepAliveTimer); keepAliveTimer = null; }

      await runStep('embeddedWebServer', async () => {
        if (typeof embeddedWebServer?.stopAsync === 'function') {
          await embeddedWebServer.stopAsync();
        } else {
          embeddedWebServer?.stop?.();
        }
      });
      await runStep('assistant', () => {
        assistant.stopWorker();
        assistant.close();
      });
      await runStep('runtimeLifecycle', async () => {
        await getRuntimeLifecycle()?.shutdown();
      });
      await runStep('dollBotRuntime', () => dollBotRuntime.stop());
      await runStep('gateway', async () => {
        await gateway.close();
      });
      await runStep('stateManager.flushAndClose', () => {
        const flushReport = stateManager.flushAndClose();
        if (flushReport.failed.length > 0) {
          throw new Error(
            `Failed to flush ${flushReport.failed.length}/${flushReport.attempted} session(s): ${flushReport.failed.map((f) => `${f.sessionId}(${f.error})`).join(', ')}`
          );
        }
      });
      await runStep('sqliteClose', () => {
        closeAllSqliteDatabases();
      });
      await runStep('pidFile', () => {
        if (fs.existsSync(pidFile)) {
          if (fs.readFileSync(pidFile, 'utf8').trim() === String(process.pid)) {
            fs.unlinkSync(pidFile);
          }
        }
      });

      return { ok: errors.length === 0, errors };
    })();
    return cleanupPromise;
  };

  gateway.setStopHandler(cleanupResources);

  const keepAlive = () =>
    new Promise<void>(() => {
      const shutdown = async (signal: string) => {
        console.log(`\n[Gateway Runner] Received ${signal}, shutting down gateway...`);
        logger.info(`[Gateway Runner] Received ${signal}, shutting down gateway (pid=${process.pid}).`);
        const res = await cleanupResources();
        process.exit(res.ok ? 0 : 1);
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
          try { defaultActionDeck.pruneExpiredTickets(); } catch {}
          modelManager.ensureCatalogFreshAsync?.({ maxAgeMs: 24 * 60 * 60 * 1000, probeLimit: 3 }).catch(() => {});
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

const isEntry = (() => { try { return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url); } catch { return false; } })();
if (isEntry) {
  main().catch((err) => {
    console.error('[Gateway Runner] Fatal error:', err);
    process.exit(1);
  });
}

const gatewayModule = { main, loadGatewaySession };
export default gatewayModule;
