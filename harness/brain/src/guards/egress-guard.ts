// src/guards/egress-guard.ts
// Layer-2 Outbound Egress Guard: enforces allow_public vs strict allowlist + domain blocklist (exact & wildcard).
// Imports only infra/config (zero upward imports).

import config from '../infra/config/index.js';

export type EgressMode = 'allow_public' | 'allowlist';

export interface EgressCheckResult {
  allowed: boolean;
  mode: EgressMode;
  hostname: string;
  reason?: string;
}

function parseList(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item || '').trim().toLowerCase()).filter(Boolean);
  }
  if (typeof raw === 'string' && raw.trim()) {
    return raw
      .split(',')
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean);
  }
  return [];
}

function matchesDomainPattern(hostname: string, pattern: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  const pat = pattern.toLowerCase().replace(/\.$/, '');
  if (!host || !pat) return false;
  if (pat === '*') return true;
  if (pat.startsWith('*.')) {
    const suffix = pat.slice(2);
    return host === suffix || host.endsWith(`.${suffix}`);
  }
  return host === pat;
}

export function resolveEgressPolicy(): {
  mode: EgressMode;
  allowedDomains: string[];
  blockedDomains: string[];
} {
  const envMode = String(process.env.BRAIN_EGRESS_MODE || '').trim().toLowerCase();
  const cfgMode = String(config.get('security.egress.mode', 'allow_public') || 'allow_public').trim().toLowerCase();
  const rawMode = envMode || cfgMode;
  const mode: EgressMode = rawMode === 'allowlist' ? 'allowlist' : 'allow_public';

  const envAllow = parseList(process.env.BRAIN_EGRESS_ALLOWLIST);
  const cfgAllow = parseList(config.get('security.egress.allowedDomains', []));
  const allowedDomains = envAllow.length > 0 ? envAllow : cfgAllow;

  const envBlock = parseList(process.env.BRAIN_EGRESS_BLOCKLIST);
  const cfgBlock = parseList(config.get('security.egress.blockedDomains', []));
  const blockedDomains = Array.from(new Set([...cfgBlock, ...envBlock]));

  return { mode, allowedDomains, blockedDomains };
}

export function checkEgressUrl(rawUrl: string): EgressCheckResult {
  const policy = resolveEgressPolicy();
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return {
      allowed: false,
      mode: policy.mode,
      hostname: '',
      reason: `Egress blocked: invalid URL '${rawUrl}'.`,
    };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      allowed: false,
      mode: policy.mode,
      hostname: parsed.hostname.toLowerCase(),
      reason: `Egress blocked: unsupported protocol '${parsed.protocol}'.`,
    };
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!hostname) {
    return {
      allowed: false,
      mode: policy.mode,
      hostname: '',
      reason: 'Egress blocked: URL has no hostname.',
    };
  }

  for (const pat of policy.blockedDomains) {
    if (matchesDomainPattern(hostname, pat)) {
      return {
        allowed: false,
        mode: policy.mode,
        hostname,
        reason: `Egress blocked: domain '${hostname}' matches blocklist pattern '${pat}'.`,
      };
    }
  }

  if (policy.mode === 'allowlist') {
    const matched = policy.allowedDomains.some((pat) => matchesDomainPattern(hostname, pat));
    if (!matched) {
      return {
        allowed: false,
        mode: policy.mode,
        hostname,
        reason: `Egress blocked: domain '${hostname}' is not in security.egress.allowedDomains (mode=allowlist).`,
      };
    }
  }

  return { allowed: true, mode: policy.mode, hostname };
}

export function assertEgressAllowed(rawUrl: string): void {
  const check = checkEgressUrl(rawUrl);
  if (!check.allowed) {
    throw new Error(check.reason || `Egress blocked for '${rawUrl}'.`);
  }
}
