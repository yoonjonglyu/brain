// apps/gateway/src/doll-bot-role-runtime.ts
// Gateway daemon runtime wiring for Dolls R4–R5:
// Connects DollBotRoleGatewayAdapter + BotConnectionRegistry to the live BrainRunner,
// isolated role sessions, AbortSignal (/stop), and `dollcb:` approval callbacks.
// Strictly opt-in (default OFF when BRAIN_DOLL_BOT_INBOUND_ENABLED !== 'true').

import {
  dollManager,
  isBotInboundFeatureEnabled,
  isBotMultiRoleFeatureEnabled,
  logger,
  stateManager,
  type BotConnectionProvider,
  type BotInboundTurnContext,
  type BotInboundTurnRunner,
  type ChannelBinding,
  type DollManager,
  type IncomingRoleEnvelope,
  type VerifiedApprovalCallback,
} from 'ryuis-brain/runtime';
import {
  DollBotRoleGatewayAdapter,
  isDollRoleCallbackData,
} from './doll-bot-role-adapter.js';
import { TelegramBotProvider } from './providers/telegram.js';

export interface DollBotRunnerLike {
  run: (
    session: any,
    userInput: string,
    history?: any[],
    onProgress?: any,
    signal?: AbortSignal
  ) => Promise<{ output?: string; stats?: { tokens?: number; apiCalls?: number }; error?: any; interrupted?: boolean; isAborted?: boolean }>;
  resume?: (
    session: any,
    interruptId: string,
    approved: boolean,
    feedback?: string,
    scope?: 'once' | 'session' | 'always',
    signal?: AbortSignal
  ) => Promise<any>;
}

export interface DollBotRoleRuntimeOptions {
  runner: DollBotRunnerLike;
  dollMgr?: DollManager;
  installationId?: string;
  inboundEnabled?: boolean;
  multiRoleEnabled?: boolean;
  providerFactory?: (
    binding: ChannelBinding,
    credential: string,
    adapter: DollBotRoleGatewayAdapter
  ) => Promise<BotConnectionProvider | null> | BotConnectionProvider | null;
}

export interface DollBotRoleStartResult {
  started: boolean;
  skippedReason?: string;
  activeConnections: string[];
  skippedConnections: Array<{ connectionId: string; reason: string }>;
}

/**
 * Adapts the shared BrainRunner to BotInboundTurnRunner while strictly pinning
 * role identity, audience scope, memory scope, and tool allowlist on the isolated session.
 */
export function createBrainRunnerTurnAdapter(runnerLike: DollBotRunnerLike): BotInboundTurnRunner {
  return async (ctx: BotInboundTurnContext) => {
    const session = stateManager.loadSession(ctx.sessionKey);
    session.context = {
      ...(session.context || {}),
      botId: ctx.role.botId,
      dollId: ctx.role.dollId,
      mountEpoch: ctx.projection.mountEpoch,
      roleRevision: ctx.role.roleRevision,
      audience: ctx.role.audienceKind,
      botRole: ctx.role.botId,
      botRoleAlias: ctx.projection.publicAlias,
      botRolePurpose: ctx.role.purpose,
      memoryScopeId: ctx.effectivePolicy.memoryScopeId,
      canAccessOwnerMemory: ctx.effectivePolicy.canAccessOwnerMemory,
      dollAllowedTools: [...ctx.effectivePolicy.allowedTools],
      unattended: false,
      unattendedDoll: false,
    };

    const res = await runnerLike.run(
      session,
      ctx.text,
      Array.isArray(session.history) ? session.history : [],
      undefined,
      ctx.signal
    );
    const tokens =
      typeof res?.stats?.tokens === 'number' && Number.isFinite(res.stats.tokens)
        ? res.stats.tokens
        : null;
    return {
      reply: String(res?.output || ''),
      usage: {
        tokens,
        costUsd: null,
      },
    };
  };
}

function defaultTelegramProviderFactory(
  binding: ChannelBinding,
  credential: string,
  adapter: DollBotRoleGatewayAdapter,
  multiRole: boolean
): BotConnectionProvider {
  const defaultChatId = binding.allowedTargetIds[0] || '';
  const tg = new TelegramBotProvider({
    botToken: credential,
    chatId: defaultChatId || '0',
    allowedChatIds: binding.allowedTargetIds,
    singleAttempt: true,
  });

  tg.onMessage = async (text: string, msg: any) => {
    const targetId = String(msg?.chat?.id ?? defaultChatId);
    const threadId = msg?.message_thread_id !== undefined ? String(msg.message_thread_id) : undefined;
    const verifiedActorId = String(msg?.from?.id ?? '');
    const providerEventId = String(msg?.message_id ?? `${Date.now()}`);
    const envelope: IncomingRoleEnvelope = {
      connectionId: binding.connectionId,
      providerEventId,
      installationId: binding.installationRef,
      targetId,
      ...(threadId ? { threadId } : {}),
      verifiedActorId,
      kind: msg?.from?.is_bot ? 'bot_message' : 'human_message',
    };
    if (multiRole) {
      return adapter.dispatchMultiConnectionInbound(envelope, text);
    }
    const res = await adapter.handleInboundMessage(envelope, text);
    if (res.ok && !res.deduplicated && res.reply) {
      await tg.sendMessage(res.reply, {
        chat_id: targetId,
        ...(threadId ? { message_thread_id: Number(threadId) } : {}),
      });
    }
    return res;
  };

  tg.onCommand = async (cmd: string, msg: any) => {
    if (String(cmd || '').trim().toLowerCase().startsWith('/stop')) {
      const targetId = String(msg?.chat?.id ?? defaultChatId);
      const threadId = msg?.message_thread_id !== undefined ? String(msg.message_thread_id) : undefined;
      const stopped = adapter.stopActiveRun(binding.connectionId, targetId, 'telegram_role_stop');
      if (stopped.stopped) {
        await tg.sendMessage('Stopped active role turn.', {
          chat_id: targetId,
          ...(threadId ? { message_thread_id: Number(threadId) } : {}),
        });
      }
    }
  };

  tg.onCallback = async (action: string, gateId: string, user: any) => {
    const rawData = gateId ? `${action}:${gateId}` : String(action || '');
    if (!isDollRoleCallbackData(rawData)) return;
    const targetId = String(user?.chatId ?? defaultChatId);
    const verifiedActorId = String(user?.id ?? '');
    const envelope: IncomingRoleEnvelope = {
      connectionId: binding.connectionId,
      providerEventId: String(user?.callbackQueryId ?? `cb-${Date.now()}`),
      installationId: binding.installationRef,
      targetId,
      verifiedActorId,
      kind: 'approval_callback',
    };
    await adapter.handleApprovalCallback(rawData, envelope);
  };

  if (typeof tg.initialize === 'function') {
    tg.initialize();
  }

  return {
    connectionId: binding.connectionId,
    platform: 'telegram',
    installationRef: binding.installationRef,
    credentialRef: binding.credentialRef,
    sendReply: async (targetId: string, text: string, opts?: { threadId?: string }) => {
      const sent = await tg.sendMessage(text, {
        chat_id: targetId,
        ...(opts?.threadId ? { message_thread_id: Number(opts.threadId) } : {}),
      });
      const msgId = (sent as any)?.message_id;
      return msgId !== undefined ? { messageId: String(msgId) } : undefined;
    },
    stop: async () => {
      if (typeof (tg as any).stop === 'function') {
        await (tg as any).stop();
      }
    },
  };
}

export class DollBotRoleDaemonRuntime {
  private readonly opts: DollBotRoleRuntimeOptions;
  private readonly dollMgr: DollManager;
  private readonly activeConnections: string[] = [];
  public adapter: DollBotRoleGatewayAdapter | null = null;

  constructor(opts: DollBotRoleRuntimeOptions) {
    this.opts = opts;
    this.dollMgr = opts.dollMgr || dollManager;
  }

  public getActiveConnections(): string[] {
    return [...this.activeConnections];
  }

  public listHealth() {
    return this.adapter ? this.adapter.listConnectionHealth() : [];
  }

  public async start(): Promise<DollBotRoleStartResult> {
    const inboundOn = isBotInboundFeatureEnabled(this.opts.inboundEnabled);
    if (!inboundOn) {
      return { started: false, skippedReason: 'feature_disabled', activeConnections: [], skippedConnections: [] };
    }

    const mounted = this.dollMgr.getMountedDoll();
    if (!mounted) {
      return { started: false, skippedReason: 'no_mounted_doll', activeConnections: [], skippedConnections: [] };
    }

    const multiRoleOn = isBotMultiRoleFeatureEnabled(this.opts.multiRoleEnabled);
    const onApprovalDecision = async (verified: VerifiedApprovalCallback) => {
      if (!this.opts.runner.resume) return;
      const interruptedSession = stateManager.findSessionByInterruptId(verified.gateId);
      if (!interruptedSession) return;
      const approved = verified.decision !== 'reject';
      const scope = verified.decision === 'approve_session' ? 'session' : 'once';
      await this.opts.runner.resume(
        interruptedSession,
        verified.gateId,
        approved,
        `dollcb:${verified.botId}:${verified.actorId}`,
        scope
      );
    };

    this.adapter = new DollBotRoleGatewayAdapter({
      coordinator: this.dollMgr.botInbound,
      registry: this.dollMgr.botConnections,
      runTurn: createBrainRunnerTurnAdapter(this.opts.runner),
      onApprovalDecision,
      installationId: this.opts.installationId || 'local-gateway',
      ownerAllowedTools: mounted.autonomy?.allowedTools,
      inboundEnabled: inboundOn,
      multiRoleEnabled: multiRoleOn,
    });

    const activeRoles = this.dollMgr.botRoles.listRoles({ dollId: mounted.id, status: 'active' });
    const roleIds = new Set(activeRoles.map((r) => r.botId));
    const bindings = this.dollMgr.botRoles
      .listBindings()
      .filter((b) => b.status === 'verified' && roleIds.has(b.botId));

    const maxConnections = multiRoleOn ? bindings.length : Math.min(1, bindings.length);
    const skippedConnections: Array<{ connectionId: string; reason: string }> = [];

    for (let i = 0; i < bindings.length; i += 1) {
      const binding = bindings[i];
      if (i >= maxConnections) {
        skippedConnections.push({ connectionId: binding.connectionId, reason: 'MULTI_ROLE_FEATURE_DISABLED' });
        continue;
      }

      const credential = String(process.env[binding.credentialRef] || '').trim();
      if (!credential) {
        logger.warn(`[DollBotRuntime] Skipping binding '${binding.connectionId}': env '${binding.credentialRef}' is missing.`);
        skippedConnections.push({ connectionId: binding.connectionId, reason: 'CREDENTIAL_ENV_MISSING' });
        continue;
      }

      let provider: BotConnectionProvider | null = null;
      try {
        if (this.opts.providerFactory) {
          provider = await this.opts.providerFactory(binding, credential, this.adapter);
        } else if (binding.platform === 'telegram') {
          if (!binding.allowedTargetIds.length) {
            skippedConnections.push({ connectionId: binding.connectionId, reason: 'TARGET_ALLOWLIST_EMPTY' });
            continue;
          }
          provider = defaultTelegramProviderFactory(binding, credential, this.adapter, multiRoleOn);
        } else {
          skippedConnections.push({ connectionId: binding.connectionId, reason: 'PLATFORM_FACTORY_REQUIRED' });
          continue;
        }
      } catch (err: any) {
        logger.warn(`[DollBotRuntime] Failed initializing binding '${binding.connectionId}': ${err?.message || err}`);
        skippedConnections.push({ connectionId: binding.connectionId, reason: 'PROVIDER_INIT_FAILED' });
        continue;
      }

      if (!provider) {
        skippedConnections.push({ connectionId: binding.connectionId, reason: 'PROVIDER_SKIPPED' });
        continue;
      }

      const reg = this.adapter.registerProvider(provider);
      if (!reg.ok) {
        try {
          await provider.stop?.();
        } catch {}
        skippedConnections.push({ connectionId: binding.connectionId, reason: reg.code || 'REGISTER_FAILED' });
        continue;
      }
      this.activeConnections.push(binding.connectionId);
    }

    return {
      started: true,
      activeConnections: [...this.activeConnections],
      skippedConnections,
    };
  }

  public async stop(): Promise<void> {
    if (this.adapter) {
      for (const connId of [...this.activeConnections]) {
        await this.adapter.unregisterProvider(connId);
      }
    }
    this.activeConnections.length = 0;
  }
}

export function createDollBotRoleDaemonRuntime(opts: DollBotRoleRuntimeOptions): DollBotRoleDaemonRuntime {
  return new DollBotRoleDaemonRuntime(opts);
}
