// src/guards/rbac.ts
// Gateway Sender Role-Based Access Control (Admin / Operator / Viewer)

import { normalizeAllowedIds, type GatewayPlatform } from '../gateway/providers/types.js';
import { RBAC_ADMIN_ONLY_COMMANDS as ADMIN_ONLY_COMMANDS } from '../core/seeds/index.js';

export type GatewayRole = 'admin' | 'operator' | 'viewer';

export function isRbacConfigured(): boolean {
  return Boolean(
    process.env.GATEWAY_ADMIN_USERS ||
      process.env.GATEWAY_OPERATOR_USERS ||
      process.env.GATEWAY_VIEWER_USERS ||
      process.env.GATEWAY_DEFAULT_ROLE
  );
}

/**
 * Resolve RBAC role from sender ID and platform.
 * In single-user mode where no RBAC env vars are set, defaults to 'admin' for backward compatibility.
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
    if (cmdName === '/profile') {
      const subCmd = String(cmdInput || '').trim().split(/\s+/)[1]?.toLowerCase() || '';
      return !subCmd || ['list', 'ls', 'info', 'show', 'status', 'current'].includes(subCmd);
    }
    // Viewers are only allowed read-only commands such as status, help, and logs
    return ['/status', '/help', '/skills', '/tasks', '/budget', '/logs'].includes(cmdName);
  }
  return true;
}
