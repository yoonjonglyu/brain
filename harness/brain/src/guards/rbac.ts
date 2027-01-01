// src/guards/rbac.ts
// Gateway Sender Role-Based Access Control (Admin / Operator / Viewer)

import { normalizeAllowedIds, type GatewayPlatform } from '../kernel/contracts/gateway.js';
import { kernelCommandRegistry } from '../kernel/command-registry.js';
import { RBAC_ADMIN_ONLY_COMMANDS as ADMIN_ONLY_COMMANDS } from '../kernel/constants.js';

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
  const rawName = String(cmdInput || '').trim().split(/\s+/)[0].toLowerCase().replace(/@[a-z0-9_]+$/i, '');
  const registered = rawName.startsWith('/') ? kernelCommandRegistry.get(rawName.slice(1)) : undefined;
  const cmdName = registered ? '/' + registered.name.toLowerCase() : rawName;
  if (ADMIN_ONLY_COMMANDS.has(rawName) || ADMIN_ONLY_COMMANDS.has(cmdName)) {
    return false;
  }
  if (role === 'viewer') {
    const subCmd = String(cmdInput || '').trim().split(/\s+/)[1]?.toLowerCase() || '';
    if (cmdName === '/profile') {
      return !subCmd || ['list', 'ls', 'info', 'show', 'status', 'current'].includes(subCmd);
    }
    if (cmdName === '/logs') {
      return !subCmd || ['stats', 'tail', 'errors', 'error', 'sensor', 'probe', 'audit'].includes(subCmd);
    }
    if (cmdName === '/skills') {
      return !subCmd || ['list', 'ls', 'show', 'validate', 'list-modified', 'modified', 'diff'].includes(subCmd);
    }
    if (cmdName === '/budget') {
      return !subCmd || subCmd === 'status';
    }
    // Viewers are only allowed read-only inspection commands
    return ['/status', '/help', '/tasks', '/briefing'].includes(cmdName);
  }
  return true;
}
