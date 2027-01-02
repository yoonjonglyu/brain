// src/modules/dolls/bot-connection-registry.ts
// Dolls R5: Provider Registry keyed by connectionId with duplicate token/installation guards,
// per-connection health/backoff/circuit isolation (T12), and per-session FIFO ordering
// with cross-role concurrency.

import type { BotRoleService } from './bot-role-service.js';
import type {
  BotInboundCoordinator,
  BotInboundTurnResult,
  BotInboundTurnRunner,
} from './bot-inbound-coordinator.js';
import type { ChannelBindingPlatform, IncomingRoleEnvelope } from './bot-role-types.js';
import { isBotInboundFeatureEnabled } from './bot-inbound-coordinator.js';

export function isBotMultiRoleFeatureEnabled(override?: boolean): boolean {
  if (typeof override === 'boolean') return override;
  if (!isBotInboundFeatureEnabled()) return false;
  return String(process.env.BRAIN_DOLL_BOT_MULTI_ENABLED || '').trim().toLowerCase() === 'true';
}

export type ConnectionHealthStatus =
  | 'idle'
  | 'healthy'
  | 'degraded'
  | 'rate_limited'
  | 'circuit_open'
  | 'stopped';

export interface ConnectionHealthSnapshot {
  connectionId: string;
  botId: string;
  platform: ChannelBindingPlatform;
  installationRef: string;
  credentialRef: string;
  status: ConnectionHealthStatus;
  consecutiveFailures: number;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  lastErrorAt: string | null;
  lastSuccessAt: string | null;
  backoffUntil: string | null;
  rateLimitUntil: string | null;
  totalDispatched: number;
  totalFailed: number;
  totalRateLimited: number;
}

export interface BotConnectionProvider {
  connectionId: string;
  platform: ChannelBindingPlatform;
  installationRef: string;
  credentialRef: string;
  sendReply: (targetId: string, text: string, opts?: { threadId?: string }) => Promise<{ messageId?: string } | void>;
  stop?: () => Promise<void> | void;
}

export interface RegisterConnectionResult {
  ok: boolean;
  code?: string;
  error?: string;
  health?: ConnectionHealthSnapshot;
}

export interface RegistryDispatchOptions {
  installationId?: string;
  ownerAllowedTools?: readonly string[];
  multiRoleEnabled?: boolean;
  inboundEnabled?: boolean;
  estimatedTokens?: number;
  estimatedCostUsd?: number;
  nowMs?: number;
}

export interface RegistryDispatchResult extends BotInboundTurnResult {
  delivered?: boolean;
  providerMessageId?: string;
  retryAfterMs?: number;
  connectionStatus?: ConnectionHealthStatus;
}

interface RegisteredEntry {
  provider: BotConnectionProvider;
  botId: string;
  stopped: boolean;
  consecutiveFailures: number;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  lastErrorAt: string | null;
  lastSuccessAt: string | null;
  backoffUntilMs: number | null;
  rateLimitUntilMs: number | null;
  totalDispatched: number;
  totalFailed: number;
  totalRateLimited: number;
}

export interface BotConnectionRegistryConfig {
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  circuitBreakerThreshold?: number;
}

export class BotConnectionRegistry {
  private readonly roleService: BotRoleService;
  private readonly inbound: BotInboundCoordinator;
  private readonly entries = new Map<string, RegisteredEntry>();
  private readonly sessionQueues = new Map<string, Promise<unknown>>();
  private readonly baseBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly circuitBreakerThreshold: number;

  constructor(
    roleService: BotRoleService,
    inbound: BotInboundCoordinator,
    config: BotConnectionRegistryConfig = {}
  ) {
    this.roleService = roleService;
    this.inbound = inbound;
    this.baseBackoffMs = Math.max(100, config.baseBackoffMs ?? 1000);
    this.maxBackoffMs = Math.max(this.baseBackoffMs, config.maxBackoffMs ?? 60_000);
    this.circuitBreakerThreshold = Math.max(1, config.circuitBreakerThreshold ?? 3);
  }

  public registerConnection(provider: BotConnectionProvider): RegisterConnectionResult {
    const connId = String(provider.connectionId || '').trim();
    if (!connId) {
      return { ok: false, code: 'INVALID_INPUT', error: 'connectionId is required.' };
    }
    if (this.entries.has(connId)) {
      return { ok: false, code: 'DUPLICATE_CONNECTION_ID', error: `Connection '${connId}' is already registered.` };
    }

    const binding = this.roleService.roleStore.getBinding(connId);
    if (!binding) {
      return { ok: false, code: 'BINDING_NOT_FOUND', error: `ChannelBinding '${connId}' does not exist.` };
    }
    if (binding.status !== 'verified') {
      return {
        ok: false,
        code: `BINDING_${binding.status.toUpperCase()}`,
        error: `ChannelBinding '${connId}' must be verified before registering.`,
      };
    }
    if (
      binding.platform !== provider.platform ||
      binding.installationRef !== provider.installationRef ||
      binding.credentialRef !== provider.credentialRef
    ) {
      return {
        ok: false,
        code: 'BINDING_IDENTITY_MISMATCH',
        error: 'Provider platform, installationRef, or credentialRef does not match verified ChannelBinding.',
      };
    }

    // Strict ownership checks across all live registered connections (T09/T12)
    for (const [existingId, existing] of this.entries.entries()) {
      if (existing.stopped) continue;
      if (
        existing.provider.platform === provider.platform &&
        existing.provider.credentialRef === provider.credentialRef
      ) {
        return {
          ok: false,
          code: 'DUPLICATE_CREDENTIAL_OWNER',
          error: `Credential '${provider.credentialRef}' on '${provider.platform}' is already active on connection '${existingId}'.`,
        };
      }
      if (
        existing.provider.platform === provider.platform &&
        existing.provider.installationRef === provider.installationRef &&
        existing.botId === binding.botId
      ) {
        return {
          ok: false,
          code: 'DUPLICATE_INSTALLATION_OWNER',
          error: `Installation '${provider.installationRef}' for bot '${binding.botId}' is already active on connection '${existingId}'.`,
        };
      }
    }

    const entry: RegisteredEntry = {
      provider,
      botId: binding.botId,
      stopped: false,
      consecutiveFailures: 0,
      lastErrorCode: null,
      lastErrorMessage: null,
      lastErrorAt: null,
      lastSuccessAt: null,
      backoffUntilMs: null,
      rateLimitUntilMs: null,
      totalDispatched: 0,
      totalFailed: 0,
      totalRateLimited: 0,
    };
    this.entries.set(connId, entry);
    return { ok: true, health: this.computeHealth(entry, Date.now()) };
  }

  public async unregisterConnection(connectionId: string): Promise<{ removed: boolean }> {
    const entry = this.entries.get(connectionId);
    if (!entry) return { removed: false };
    entry.stopped = true;
    try {
      await entry.provider.stop?.();
    } catch {
      // Isolate stop errors to this single connection
    }
    this.entries.delete(connectionId);
    return { removed: true };
  }

  public async stopAll(): Promise<void> {
    const ids = Array.from(this.entries.keys());
    for (const id of ids) {
      await this.unregisterConnection(id);
    }
  }

  public getConnectionHealth(connectionId: string, nowMs = Date.now()): ConnectionHealthSnapshot | null {
    const entry = this.entries.get(connectionId);
    if (!entry) return null;
    return this.computeHealth(entry, nowMs);
  }

  public listConnectionHealth(nowMs = Date.now()): ConnectionHealthSnapshot[] {
    return Array.from(this.entries.values())
      .map((e) => this.computeHealth(e, nowMs))
      .sort((a, b) => a.connectionId.localeCompare(b.connectionId));
  }

  private computeHealth(entry: RegisteredEntry, nowMs: number): ConnectionHealthSnapshot {
    let status: ConnectionHealthStatus = 'idle';
    if (entry.stopped) {
      status = 'stopped';
    } else if (entry.rateLimitUntilMs !== null && entry.rateLimitUntilMs > nowMs) {
      status = 'rate_limited';
    } else if (entry.consecutiveFailures >= this.circuitBreakerThreshold && entry.backoffUntilMs !== null && entry.backoffUntilMs > nowMs) {
      status = 'circuit_open';
    } else if (entry.consecutiveFailures > 0) {
      // Never falsely report 'healthy' (green) while errors have not recovered (T12)
      status = 'degraded';
    } else if (entry.lastSuccessAt !== null) {
      status = 'healthy';
    }

    return {
      connectionId: entry.provider.connectionId,
      botId: entry.botId,
      platform: entry.provider.platform,
      installationRef: entry.provider.installationRef,
      credentialRef: entry.provider.credentialRef,
      status,
      consecutiveFailures: entry.consecutiveFailures,
      lastErrorCode: entry.lastErrorCode,
      lastErrorMessage: entry.lastErrorMessage,
      lastErrorAt: entry.lastErrorAt,
      lastSuccessAt: entry.lastSuccessAt,
      backoffUntil: entry.backoffUntilMs ? new Date(entry.backoffUntilMs).toISOString() : null,
      rateLimitUntil: entry.rateLimitUntilMs ? new Date(entry.rateLimitUntilMs).toISOString() : null,
      totalDispatched: entry.totalDispatched,
      totalFailed: entry.totalFailed,
      totalRateLimited: entry.totalRateLimited,
    };
  }

  private enqueuePerSession<T>(queueKey: string, task: () => Promise<T>): Promise<T> {
    const prev = this.sessionQueues.get(queueKey) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(task);
    const tail = next.finally(() => {
      if (this.sessionQueues.get(queueKey) === tail) {
        this.sessionQueues.delete(queueKey);
      }
    });
    this.sessionQueues.set(queueKey, tail);
    return next;
  }

  public async dispatchInbound(
    incoming: IncomingRoleEnvelope,
    text: string,
    runTurn: BotInboundTurnRunner,
    opts: RegistryDispatchOptions = {}
  ): Promise<RegistryDispatchResult> {
    const nowMs = opts.nowMs ?? Date.now();
    if (!isBotMultiRoleFeatureEnabled(opts.multiRoleEnabled)) {
      return {
        ok: false,
        deduplicated: false,
        code: 'MULTI_ROLE_FEATURE_DISABLED',
        error: 'Multi-role connection dispatch is disabled.',
      };
    }

    const entry = this.entries.get(incoming.connectionId);
    if (!entry) {
      return {
        ok: false,
        deduplicated: false,
        code: 'CONNECTION_NOT_REGISTERED',
        error: `Connection '${incoming.connectionId}' is not registered in BotConnectionRegistry.`,
      };
    }
    if (entry.stopped) {
      return {
        ok: false,
        deduplicated: false,
        code: 'CONNECTION_STOPPED',
        error: `Connection '${incoming.connectionId}' is stopped.`,
        connectionStatus: 'stopped',
      };
    }

    // Per-connection rate-limit / circuit-breaker backoff check (isolated strictly to this connectionId)
    if (entry.rateLimitUntilMs !== null && entry.rateLimitUntilMs > nowMs) {
      return {
        ok: false,
        deduplicated: false,
        code: 'CONNECTION_RATE_LIMITED',
        error: `Connection '${incoming.connectionId}' is in 429 rate-limit backoff.`,
        retryAfterMs: entry.rateLimitUntilMs - nowMs,
        connectionStatus: 'rate_limited',
      };
    }
    if (entry.backoffUntilMs !== null && entry.backoffUntilMs > nowMs) {
      return {
        ok: false,
        deduplicated: false,
        code: 'CONNECTION_BACKOFF_ACTIVE',
        error: `Connection '${incoming.connectionId}' is in failure backoff.`,
        retryAfterMs: entry.backoffUntilMs - nowMs,
        connectionStatus: this.computeHealth(entry, nowMs).status,
      };
    }

    // Serialize turns within the exact same (connectionId, installationId, targetId, threadId) session,
    // while allowing distinct connections/roles/targets to run concurrently.
    const queueKey = `${incoming.connectionId}|${incoming.installationId}|${incoming.targetId}|${incoming.threadId || ''}`;
    return this.enqueuePerSession(queueKey, async () => {
      entry.totalDispatched += 1;

      const turnRes = await this.inbound.handleInboundTurn(incoming, text, runTurn, {
        installationId: opts.installationId,
        ownerAllowedTools: opts.ownerAllowedTools,
        inboundEnabled: opts.inboundEnabled ?? opts.multiRoleEnabled,
        estimatedTokens: opts.estimatedTokens,
        estimatedCostUsd: opts.estimatedCostUsd,
      });

      if (!turnRes.ok || turnRes.deduplicated) {
        return {
          ...turnRes,
          delivered: false,
          connectionStatus: this.computeHealth(entry, Date.now()).status,
        };
      }

      // Deliver reply through the pinned connection provider only (never fallback to another connection)
      try {
        const sendRes = await entry.provider.sendReply(incoming.targetId, turnRes.reply || '', {
          threadId: incoming.threadId,
        });
        entry.consecutiveFailures = 0;
        entry.lastErrorCode = null;
        entry.lastErrorMessage = null;
        entry.backoffUntilMs = null;
        entry.rateLimitUntilMs = null;
        entry.lastSuccessAt = new Date(opts.nowMs ?? Date.now()).toISOString();

        return {
          ...turnRes,
          delivered: true,
          ...(sendRes && typeof sendRes.messageId === 'string' ? { providerMessageId: sendRes.messageId } : {}),
          connectionStatus: this.computeHealth(entry, opts.nowMs ?? Date.now()).status,
        };
      } catch (err: any) {
        const errNow = opts.nowMs ?? Date.now();
        const status = Number(err?.status ?? err?.statusCode ?? 0);
        const is429 = status === 429 || err?.code === 'RATE_LIMITED' || /429|rate.?limit/i.test(String(err?.message || ''));
        entry.totalFailed += 1;
        entry.consecutiveFailures += 1;
        entry.lastErrorCode = is429 ? 'PROVIDER_RATE_LIMITED' : String(err?.code || 'PROVIDER_SEND_FAILED');
        entry.lastErrorMessage = String(err?.message || 'Provider delivery failed.').slice(0, 240);
        entry.lastErrorAt = new Date(errNow).toISOString();

        let retryAfterMs: number;
        if (is429) {
          entry.totalRateLimited += 1;
          retryAfterMs =
            typeof err?.retryAfterMs === 'number' && Number.isFinite(err.retryAfterMs) && err.retryAfterMs > 0
              ? Math.floor(err.retryAfterMs)
              : Math.min(this.maxBackoffMs, this.baseBackoffMs * Math.pow(2, entry.consecutiveFailures - 1));
          entry.rateLimitUntilMs = errNow + retryAfterMs;
        } else {
          retryAfterMs = Math.min(
            this.maxBackoffMs,
            this.baseBackoffMs * Math.pow(2, Math.max(0, entry.consecutiveFailures - 1))
          );
          entry.backoffUntilMs = errNow + retryAfterMs;
        }

        return {
          ...turnRes,
          ok: false,
          delivered: false,
          code: entry.lastErrorCode,
          error: entry.lastErrorMessage,
          retryAfterMs,
          connectionStatus: this.computeHealth(entry, errNow).status,
        };
      }
    });
  }

  /**
   * Delivers a proactive outbound message strictly through a single pinned connectionId
   * while honoring per-connection health/backoff/rate-limit isolation (never falls back to another connection).
   */
  public async deliverPinnedProactive(
    connectionId: string,
    targetId: string,
    message: string,
    opts: { threadId?: string; nowMs?: number } = {}
  ): Promise<{
    ok: boolean;
    providerMessageId?: string | null;
    uncertain?: boolean;
    code?: string;
    error?: string;
    rawError?: unknown;
  }> {
    const nowMs = opts.nowMs ?? Date.now();
    const entry = this.entries.get(connectionId);
    if (!entry) {
      return { ok: false, code: 'CONNECTION_NOT_REGISTERED', error: `Connection '${connectionId}' is not registered.` };
    }
    if (entry.stopped) {
      return { ok: false, code: 'CONNECTION_STOPPED', error: `Connection '${connectionId}' is stopped.` };
    }
    if (entry.rateLimitUntilMs !== null && entry.rateLimitUntilMs > nowMs) {
      return { ok: false, code: 'CONNECTION_RATE_LIMITED', error: `Connection '${connectionId}' is rate-limited.` };
    }
    if (entry.backoffUntilMs !== null && entry.backoffUntilMs > nowMs) {
      return { ok: false, code: 'CONNECTION_BACKOFF_ACTIVE', error: `Connection '${connectionId}' is in failure backoff.` };
    }

    try {
      const sendRes = await entry.provider.sendReply(targetId, message, { threadId: opts.threadId });
      entry.consecutiveFailures = 0;
      entry.lastErrorCode = null;
      entry.lastErrorMessage = null;
      entry.backoffUntilMs = null;
      entry.rateLimitUntilMs = null;
      entry.lastSuccessAt = new Date(nowMs).toISOString();
      return {
        ok: true,
        providerMessageId: sendRes && typeof sendRes.messageId === 'string' ? sendRes.messageId : null,
      };
    } catch (err: any) {
      const status = Number(err?.status ?? err?.statusCode ?? 0);
      const is429 = status === 429 || err?.code === 'RATE_LIMITED' || /429|rate.?limit/i.test(String(err?.message || ''));
      const uncertain = Boolean(
        err?.uncertain === true ||
          ['ETIMEDOUT', 'ECONNRESET', 'EPIPE', 'ACK_LOST', 'UNCERTAIN_DELIVERY'].includes(String(err?.code || '').toUpperCase()) ||
          /timeout|timed out|socket hang up|ack lost|uncertain/i.test(String(err?.message || ''))
      );
      entry.totalFailed += 1;
      entry.consecutiveFailures += 1;
      entry.lastErrorCode = is429 ? 'PROVIDER_RATE_LIMITED' : uncertain ? 'UNCERTAIN_DELIVERY' : String(err?.code || 'PROVIDER_SEND_FAILED');
      entry.lastErrorMessage = String(err?.message || 'Provider send failed.').slice(0, 240);
      entry.lastErrorAt = new Date(nowMs).toISOString();

      if (is429) {
        entry.totalRateLimited += 1;
        const retryAfterMs =
          typeof err?.retryAfterMs === 'number' && Number.isFinite(err.retryAfterMs) && err.retryAfterMs > 0
            ? Math.floor(err.retryAfterMs)
            : Math.min(this.maxBackoffMs, this.baseBackoffMs * Math.pow(2, entry.consecutiveFailures - 1));
        entry.rateLimitUntilMs = nowMs + retryAfterMs;
      } else {
        const retryAfterMs = Math.min(
          this.maxBackoffMs,
          this.baseBackoffMs * Math.pow(2, Math.max(0, entry.consecutiveFailures - 1))
        );
        entry.backoffUntilMs = nowMs + retryAfterMs;
      }

      return {
        ok: false,
        uncertain,
        code: entry.lastErrorCode,
        error: entry.lastErrorMessage,
        rawError: err,
      };
    }
  }
}
