// src/gateway/session-queue.ts
// Zone B (Atomic Functional): Gateway web option parsing, per-session FIFO execution queue
// with cancel-epoch invalidation, and incoming session/locale resolution.

import { extractPlatformAndTarget, resolveGatewaySessionId,
  type GatewayPlatform,
  type GatewaySessionScope,
} from './providers/types.js';
import type { SupportedLocale } from 'ryuis-brain/runtime';
import { gatewayChannelLocale, gt, gatewayLocale } from './locale.js';
import { config } from 'ryuis-brain/runtime';
import { stateManager } from 'ryuis-brain/runtime';
import { logger } from 'ryuis-brain/runtime';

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
  return { enableApi, enableCockpit,
    ...(typeof parsedPort === 'number' && Number.isFinite(parsedPort) && parsedPort > 0 ? { port: parsedPort } : {}),
    ...(host ? { host } : {}),
  };
}

const sessionRunQueues = new Map<string, Promise<any>>();
const sessionCancelEpochs = new Map<string, number>();
// A queued job owns its own signal through final voice delivery, including
// the window after runner.run has already released its session lock.
const activeTurns = new Map<string, AbortController>();

export function bumpSessionCancelEpoch(sessionId?: string): void {
  if (sessionId) {
    sessionCancelEpochs.set(sessionId, (sessionCancelEpochs.get(sessionId) || 0) + 1);
    activeTurns.get(sessionId)?.abort();
    return;
  }
  for (const key of sessionRunQueues.keys()) {
    bumpSessionCancelEpoch(key);
  }
}

export function enqueueSessionTask<T>(
  sessionId: string,
  fn: (signal: AbortSignal) => Promise<T>,
  cancelledLocale: () => SupportedLocale = () => gatewayLocale()
): Promise<T> {
  const enqueuedEpoch = sessionCancelEpochs.get(sessionId) || 0;
  const prev = sessionRunQueues.get(sessionId) || Promise.resolve();
  const next = prev.catch(() => {}).then(async () => {
    if ((sessionCancelEpochs.get(sessionId) || 0) !== enqueuedEpoch) {
      return {
        output: gt(cancelledLocale(), 'gw.queue.cancelled'),
        isAborted: true,
        stats: { apiCalls: 0, tokens: 0 },
      } as unknown as T;
    }
    const controller = new AbortController();
    activeTurns.set(sessionId, controller);
    try { return await fn(controller.signal); }
    finally { activeTurns.delete(sessionId); }
  });
  const tail = next.catch(() => {}).finally(() => {
    if (sessionRunQueues.get(sessionId) === tail) {
      sessionRunQueues.delete(sessionId);
    }
  });
  sessionRunQueues.set(sessionId, tail);
  return next;
}

export function resolveIncomingSessionKey(
  msg: any,
  defaultTargets: Partial<Record<GatewayPlatform, string | number>> = {}
): string {
  const { platform, targetId } = extractPlatformAndTarget(msg, defaultTargets);
  const scopeRaw = String(process.env.GATEWAY_SESSION_SCOPE || 'channel').toLowerCase();
  const scope: GatewaySessionScope = scopeRaw === 'thread' ? 'thread' : 'channel';
  const threadId = msg?.threadId || msg?.thread_ts || msg?.message_thread_id || null;
  return resolveGatewaySessionId(platform, targetId, threadId, scope);
}

export function cancelledGatewayLocale(sessionId: string, message: any): SupportedLocale {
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
