// src/gateway/providers/types.ts
// Multi-gateway provider common specification, session ID resolver, and message chunking utilities

import { createRequire } from 'module';
import type { SupportedLocale } from '../../infra/i18n/index.js';
import { gatewayLocale } from '../locale.js';
import { formatHitlRequestMessage } from '../../modules/tasks/assistant.js';

const _cjsRequire = createRequire(import.meta.url);

import {
  normalizeAllowedIds,
  type GatewayPlatform,
  type GatewaySessionScope,
} from '../../kernel/contracts/gateway.js';

export { normalizeAllowedIds, type GatewayPlatform, type GatewaySessionScope };

export interface GatewayIncomingContext {
  platform: GatewayPlatform;
  targetId: string;
  userId?: string;
  userName?: string;
  threadId?: string;
  messageId?: string;
  raw?: any;
}

export interface GatewayCallbackEvent {
  platform: GatewayPlatform;
  action: string;
  gateId: string;
  userId: string;
  userName: string;
  targetId: string;
  scope?: 'once' | 'session' | 'always';
  messageId?: string;
  threadId?: string;
  interactionId?: string;
  interactionToken?: string;
  locale?: SupportedLocale;
}

export interface GatewayProvider {
  readonly platform: GatewayPlatform;
  initialize(): void | Promise<void>;
  sendMessage(message: any, options?: Record<string, any>): Promise<any>;
  sendApprovalKeyboard(gateId: string, message: string, targetId?: string | number | null, locale?: SupportedLocale): Promise<any>;
  sendHitlKeyboard(interruptId: string, message: string, targetId?: string | number | null, locale?: SupportedLocale): Promise<any>;
  webhook(
    run: (text: string, msg: any) => Promise<any>,
    command: (cmdText: string, msg: any) => Promise<any>
  ): void | Promise<void>;
  stop(): Promise<void>;
  getMe?(): Promise<any>;
  sendPhoto?(
    photo: Buffer | { base64: string; mimeType?: string; filename?: string } | string,
    caption?: string,
    options?: Record<string, any>
  ): Promise<any>;
  sendVoice?(
    voice: Buffer | { base64: string; mimeType?: string; filename?: string } | string,
    caption?: string,
    options?: Record<string, any>
  ): Promise<any>;
  sendAudio?(
    audio: Buffer | { base64: string; mimeType?: string; filename?: string } | string,
    caption?: string,
    options?: Record<string, any>
  ): Promise<any>;
}

/**
 * Combines gateway platform and chat/channel ID to generate a collision-free unique session ID.
 * Examples: telegram-123456, slack-C0123456, discord-987654321
 * When thread scope ('thread') is enabled and threadId exists, creates a separate per-thread session.
 */
export function resolveGatewaySessionId(
  platform: GatewayPlatform | string,
  targetId: string | number | undefined | null,
  threadId?: string | number | null,
  scope: GatewaySessionScope = 'channel'
): string {
  const safePlatform = String(platform || 'telegram').toLowerCase().trim() || 'telegram';
  const rawTarget =
    targetId !== undefined && targetId !== null && String(targetId).trim() !== ''
      ? String(targetId).trim()
      : 'default';
  // Ensure filesystem/SQLite key safety (replace characters outside alphanumeric/_/-/:)
  const safeTarget = rawTarget.replace(/[^a-zA-Z0-9_.:-]/g, '_');
  if (scope === 'thread' && threadId !== undefined && threadId !== null && String(threadId).trim() !== '') {
    const safeThread = String(threadId).trim().replace(/[^a-zA-Z0-9_.:-]/g, '_');
    return `${safePlatform}-${safeTarget}-${safeThread}`;
  }
  return `${safePlatform}-${safeTarget}`;
}

/**
 * Extracts platform and chat/channel ID from an incoming message object in normalized form.
 */
export function extractPlatformAndTarget(
  msg: any,
  defaultTargets: Partial<Record<GatewayPlatform, string | number>> = {}
): { platform: GatewayPlatform; targetId: string } {
  const rawPlatform = String(msg?.platform || '').toLowerCase().trim();
  let platform: GatewayPlatform = 'telegram';
  if (rawPlatform === 'telegram' || rawPlatform === 'slack' || rawPlatform === 'discord') {
    platform = rawPlatform;
  } else if (msg?.channel_id || msg?.guild_id) {
    platform = 'discord';
  } else if (msg?.channel || msg?.team) {
    platform = 'slack';
  }

  const rawTarget =
    msg?.targetId ??
    msg?.channelId ??
    msg?.chat?.id ??
    msg?.channel_id ??
    msg?.channel ??
    defaultTargets[platform] ??
    'default';

  return {
    platform,
    targetId: String(rawTarget),
  };
}

/**
 * Normalizes an allowed ID list (comma-separated string or array) into a Set<string>.
 */
/**
 * Splits text into chunks fitting platform maximum message length, preferring newline boundaries
 * and preserving open Markdown triple-backtick code fences across chunk boundaries.
 */
export function splitMessageChunks(text: string, maxLength: number): string[] {
  const str = String(text ?? '');
  if (str.length <= maxLength) return [str];

  const chunks: string[] = [];
  let remaining = str;
  let openFenceLang: string | null = null;

  while (remaining.length > 0) {
    const prefix: string = openFenceLang !== null ? `\`\`\`${openFenceLang}\n` : '';
    // Reserve space for a closing "\n```" if we end up splitting inside a code fence
    const closingReserve = 4;
    const budget = Math.max(32, maxLength - prefix.length);

    if (prefix.length + remaining.length <= maxLength) {
      chunks.push(prefix + remaining);
      break;
    }

    const effectiveMax = Math.max(32, budget - closingReserve);
    let cutIdx = remaining.lastIndexOf('\n', effectiveMax);
    if (cutIdx < Math.floor(effectiveMax * 0.4)) {
      cutIdx = effectiveMax;
    }

    const slice = remaining.slice(0, cutIdx);
    const fullSlice = prefix + slice;

    // Track whether a triple-backtick code fence is still open at the end of fullSlice
    let fenceState: string | null = null;
    const lines = fullSlice.split(/\r?\n/);
    for (const line of lines) {
      const m = line.match(/^\s*```([a-zA-Z0-9_+-]*)/);
      if (m) {
        if (fenceState === null) {
          fenceState = m[1] || '';
        } else {
          fenceState = null;
        }
      }
    }

    if (fenceState !== null) {
      chunks.push(`${fullSlice}\n\`\`\``);
      openFenceLang = fenceState;
    } else {
      chunks.push(fullSlice);
      openFenceLang = null;
    }

    remaining = remaining.slice(cutIdx).replace(/^\n/, '');
  }

  return chunks;
}

/**
 * Builds a Tier 4 HITL approval message (prefers the tasks module formatter).
 */
export function buildHitlPromptMessage(
  fallbackOutput: string,
  interruptId: string,
  interruptPayload?: any,
  contextLabel: string = 'Interactive Session',
  locale: SupportedLocale = gatewayLocale()
): string {
  if (locale === 'ko') {
    const call = interruptPayload?.toolCall || {};
    const args = call.args || {};
    const details = args.command ? `💻 명령:\n   ▶ \`${args.command}\``
      : args.filePath || args.dirPath ? `📁 대상 경로:\n   ▶ \`${args.filePath || args.dirPath}\``
      : Object.keys(args).length ? `⚙️ 인자:\n   \`${JSON.stringify(args)}\`` : '';
    const label = contextLabel === 'Interactive Session' ? '대화 세션'
      : contextLabel === 'Consecutive Action' ? '연속 작업' : contextLabel;
    const risk = interruptPayload?.securityAssessment?.potentialRisk || '데이터 변경 또는 위험한 명령 실행 가능성.';
    return `🚨 [사용자 승인 필요 (HITL)]\n\n• 작업 / 목표: "${label}"\n• 요청 도구: ${call.skill || 'system'}.${call.skillName || 'execute'} (위험 등급: Tier 4)\n` +
      (details ? `${details}\n` : '') + `• 보안 평가: ${risk}\n• 인터럽트 ID: \`${interruptId?.slice(0, 8) || 'N/A'}\`\n\n이 작업을 실행하시겠습니까? 아래 승인 또는 거절 버튼을 선택하세요.`;
  }
  try {
    if (typeof formatHitlRequestMessage === 'function') {
      return formatHitlRequestMessage(contextLabel, interruptId, interruptPayload);
    }
  } catch (_) {}
  return `⏸️ [Human-In-The-Loop Approval Required (HITL)]\n${fallbackOutput}\n\nDo you approve executing this action?`;
}

/**
 * Creates a WebSocket instance (prefers Node 22+ global WebSocket, supports test factory injection).
 */
export function createRuntimeWebSocket(
  url: string,
  customFactory?: (wsUrl: string) => any
): any {
  if (typeof customFactory === 'function') {
    return customFactory(url);
  }
  const WsCtor = (globalThis as any).WebSocket;
  if (typeof WsCtor === 'function') {
    return new WsCtor(url);
  }
  try {
    const wsPkg = _cjsRequire('ws');
    const Ctor = wsPkg.WebSocket || wsPkg.default || wsPkg;
    return new Ctor(url);
  } catch {
    throw new Error('WebSocket runtime not available. Please use Node.js >= 22 or install "ws".');
  }
}
