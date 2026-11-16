// src/guards/rbac.ts
// Gateway Sender Role-Based Access Control (Admin / Operator / Viewer)

import { normalizeAllowedIds, type GatewayPlatform } from '../gateway/providers/types.js';

export type GatewayRole = 'admin' | 'operator' | 'viewer';

const ADMIN_ONLY_COMMANDS = new Set([
  '/env',
  '/setup',
  '/key',
  '/mcp',
  '/budget',
  '/sandbox',
  '/approve',
  '/rewind',
  '/undo',
  '/rollback',
]);

export function isRbacConfigured(): boolean {
  return Boolean(
    process.env.GATEWAY_ADMIN_USERS ||
      process.env.GATEWAY_OPERATOR_USERS ||
      process.env.GATEWAY_VIEWER_USERS ||
      process.env.GATEWAY_DEFAULT_ROLE
  );
}

/**
 * 발신자 ID와 플랫폼으로부터 RBAC 역할을 해석합니다.
 * RBAC 환경변수가 전혀 설정되지 않은 단일 사용자 모드에서는 하위 호환을 위해 기본 'admin'을 반환합니다.
 */
export function resolveSenderRole(
  userId?: string | number | null,
  platform?: GatewayPlatform | string
): GatewayRole {
  if (!isRbacConfigured()) {
    return 'admin';
  }

  const uid = userId !== undefined && userId !== null ? String(userId).trim() : '';
  const qualified = platform && uid ? `${String(platform).toLowerCase()}:${uid}` : '';

  const admins = normalizeAllowedIds(process.env.GATEWAY_ADMIN_USERS);
  const operators = normalizeAllowedIds(process.env.GATEWAY_OPERATOR_USERS);
  const viewers = normalizeAllowedIds(process.env.GATEWAY_VIEWER_USERS);

  if (uid && (admins.has(uid) || (qualified && admins.has(qualified)))) {
    return 'admin';
  }
  if (uid && (operators.has(uid) || (qualified && operators.has(qualified)))) {
    return 'operator';
  }
  if (uid && (viewers.has(uid) || (qualified && viewers.has(qualified)))) {
    return 'viewer';
  }

  const fallback = (process.env.GATEWAY_DEFAULT_ROLE || 'viewer').toLowerCase().trim();
  if (fallback === 'admin' || fallback === 'operator' || fallback === 'viewer') {
    return fallback;
  }
  return 'viewer';
}

export function canApproveGate(role: GatewayRole): boolean {
  return role === 'admin';
}

export function canExecuteTier(role: GatewayRole, tier: number): boolean {
  if (role === 'admin') return true;
  if (role === 'operator') return tier <= 3;
  return tier <= 1;
}

export function canRunSlashCommand(role: GatewayRole, cmdInput: string): boolean {
  if (role === 'admin') return true;
  const cmdName = String(cmdInput || '').trim().split(/\s+/)[0].toLowerCase();
  if (ADMIN_ONLY_COMMANDS.has(cmdName)) {
    return false;
  }
  if (role === 'viewer') {
    // viewer는 상태/도움말/모델조회 등 읽기 명령만 허용
    return ['/status', '/help', '/skills', '/tasks', '/budget', '/profile', '/logs'].includes(cmdName);
  }
  return true;
}
