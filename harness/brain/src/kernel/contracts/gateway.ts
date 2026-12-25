// src/kernel/contracts/gateway.ts
// Pure Layer-0 gateway platform identifiers & ID allowlist normalizer (zero upward imports)

export type GatewayPlatform = 'telegram' | 'slack' | 'discord';
export type GatewaySessionScope = 'channel' | 'thread';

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
