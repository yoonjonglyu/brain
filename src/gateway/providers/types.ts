// src/gateway/providers/types.ts
// 멀티 게이트웨이 프로바이더 공통 규격, 세션 ID 리졸버, 메시지 청킹 유틸

export type GatewayPlatform = 'telegram' | 'slack' | 'discord';
export type GatewaySessionScope = 'channel' | 'thread';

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
  messageId?: string;
  interactionId?: string;
  interactionToken?: string;
}

export interface GatewayProvider {
  readonly platform: GatewayPlatform;
  initialize(): void | Promise<void>;
  sendMessage(message: any, options?: Record<string, any>): Promise<any>;
  sendApprovalKeyboard(gateId: string, message: string, targetId?: string | number | null): Promise<any>;
  sendHitlKeyboard(interruptId: string, message: string, targetId?: string | number | null): Promise<any>;
  webhook(
    run: (text: string, msg: any) => Promise<any>,
    command: (cmdText: string, msg: any) => Promise<any>
  ): void | Promise<void>;
  stop(): Promise<void>;
  getMe?(): Promise<any>;
}

/**
 * 게이트웨이 플랫폼과 채팅방/채널 ID를 조합해 충돌 없는 고유 세션 ID를 생성합니다.
 * 예: telegram-123456, slack-C0123456, discord-987654321
 * 스레드 스코프('thread')가 활성화되고 threadId가 존재하면 스레드별 독립 세션을 생성합니다.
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
  // 파일시스템/SQLite 키 안전성 확보 (알파벳/숫자/_/-/: 외 치환)
  const safeTarget = rawTarget.replace(/[^a-zA-Z0-9_.:-]/g, '_');
  if (scope === 'thread' && threadId !== undefined && threadId !== null && String(threadId).trim() !== '') {
    const safeThread = String(threadId).trim().replace(/[^a-zA-Z0-9_.:-]/g, '_');
    return `${safePlatform}-${safeTarget}-${safeThread}`;
  }
  return `${safePlatform}-${safeTarget}`;
}

/**
 * 수신 메시지 객체에서 플랫폼과 채팅방/채널 ID를 표준 형태로 추출합니다.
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
 * 쉼표 구분 문자열 또는 배열 형태의 허용 ID 목록을 Set<string>으로 정규화합니다.
 */
export function normalizeAllowedIds(
  rawAllowed?: (string | number)[] | string,
  fallbackId?: string | number
): Set<string> {
  let list: (string | number)[] = [];
  if (Array.isArray(rawAllowed)) {
    list = rawAllowed;
  } else if (typeof rawAllowed === 'string') {
    list = rawAllowed
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  } else if (fallbackId !== undefined && fallbackId !== null && String(fallbackId).trim() !== '') {
    list = [fallbackId];
  }
  return new Set(list.filter((v) => v !== undefined && v !== null && String(v).trim() !== '').map(String));
}

/**
 * 플랫폼별 최대 메시지 길이에 맞게 개행 기준으로 우선 분할합니다.
 */
export function splitMessageChunks(text: string, maxLength: number): string[] {
  const str = String(text ?? '');
  if (str.length <= maxLength) return [str];

  const chunks: string[] = [];
  let remaining = str;
  while (remaining.length > maxLength) {
    let cutIdx = remaining.lastIndexOf('\n', maxLength);
    if (cutIdx < Math.floor(maxLength * 0.4)) {
      cutIdx = maxLength;
    }
    chunks.push(remaining.slice(0, cutIdx));
    remaining = remaining.slice(cutIdx).replace(/^\n/, '');
  }
  if (remaining.length > 0) {
    chunks.push(remaining);
  }
  return chunks;
}

/**
 * Tier 4 HITL 승인 메시지를 생성합니다 (tasks 모듈 포매터 우선 사용).
 */
export function buildHitlPromptMessage(
  fallbackOutput: string,
  interruptId: string,
  interruptPayload?: any,
  contextLabel: string = 'Interactive Session'
): string {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { formatHitlRequestMessage } = require('../../modules/tasks/assistant');
    if (typeof formatHitlRequestMessage === 'function') {
      return formatHitlRequestMessage(contextLabel, interruptId, interruptPayload);
    }
  } catch (_) {}
  return `⏸️ [Human-In-The-Loop Approval Required (HITL)]\n${fallbackOutput}\n\nDo you approve executing this action?`;
}

/**
 * WebSocket 인스턴스를 생성합니다 (Node 22+ 글로벌 WebSocket 우선, 테스트 팩토리 주입 지원).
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
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const wsPkg = require('ws');
    const Ctor = wsPkg.WebSocket || wsPkg.default || wsPkg;
    return new Ctor(url);
  } catch {
    throw new Error('WebSocket runtime not available. Please use Node.js >= 22 or install "ws".');
  }
}
