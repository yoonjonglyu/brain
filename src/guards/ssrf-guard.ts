// src/guards/ssrf-guard.ts
// SSRF Guardrail: blocks private, loopback, link-local, metadata, and reserved IPs across DNS lookups & redirects.

import dns from 'dns/promises';
import net from 'net';

function ipv4ToInt(ip: string): number {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return -1;
  }
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

function isPrivateIpv4(ip: string): boolean {
  const n = ipv4ToInt(ip);
  if (n < 0) return true;
  const first = (n >>> 24) & 0xff;
  const second = (n >>> 16) & 0xff;

  if (first === 0) return true; // 0.0.0.0/8 (unspecified)
  if (first === 10) return true; // 10.0.0.0/8 (RFC1918)
  if (first === 100 && second >= 64 && second <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (first === 127) return true; // 127.0.0.0/8 (loopback)
  if (first === 169 && second === 254) return true; // 169.254.0.0/16 (link-local & cloud metadata)
  if (first === 172 && second >= 16 && second <= 31) return true; // 172.16.0.0/12 (RFC1918)
  if (first === 192 && second === 0 && ((n >>> 8) & 0xff) === 0) return true; // 192.0.0.0/24
  if (first === 192 && second === 168) return true; // 192.168.0.0/16 (RFC1918)
  if (first === 198 && (second === 18 || second === 19)) return true; // 198.18.0.0/15 (benchmark)
  if (first >= 224) return true; // Multicast & reserved (>= 224.0.0.0)
  return false;
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const clean = String(ip || '').trim().replace(/^\[|\]$/g, '').split('%')[0];
  const ver = net.isIP(clean);
  if (ver === 4) {
    return isPrivateIpv4(clean);
  }
  if (ver === 6) {
    const lower = clean.toLowerCase();
    if (lower === '::' || lower === '::1') return true;
    if (lower.startsWith('::ffff:')) {
      const mappedV4 = lower.slice(7);
      if (net.isIP(mappedV4) === 4) {
        return isPrivateIpv4(mappedV4);
      }
      const hexParts = mappedV4.split(':');
      if (hexParts.length === 2) {
        const hi = parseInt(hexParts[0], 16);
        const lo = parseInt(hexParts[1], 16);
        if (Number.isFinite(hi) && Number.isFinite(lo)) {
          const v4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
          return isPrivateIpv4(v4);
        }
      }
    }
    if (lower.startsWith('fe80:') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) {
      return true; // Link-local fe80::/10
    }
    if (lower.startsWith('fc') || lower.startsWith('fd')) {
      return true; // Unique local fc00::/7
    }
    if (lower.startsWith('ff')) {
      return true; // Multicast
    }
    return false;
  }
  return true;
}

export interface SsrfValidationOptions {
  allowLocalhost?: boolean;
}

export async function assertSafePublicUrl(rawUrl: string, options: SsrfValidationOptions = {}): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw new Error(`Security Violation: Invalid URL '${rawUrl}'.`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Security Violation: Unsupported URL protocol '${parsed.protocol}'. Only http: and https: are allowed.`);
  }

  if (options.allowLocalhost || process.env.BRAIN_ALLOW_PRIVATE_URLS === 'true') {
    return parsed;
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!hostname) {
    throw new Error('Security Violation: URL hostname is missing.');
  }

  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname === 'metadata.google.internal' ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.local')
  ) {
    throw new Error(`Security Violation: SSRF blocked internal hostname '${parsed.hostname}'.`);
  }

  if (net.isIP(hostname) !== 0) {
    if (isPrivateOrReservedIp(hostname)) {
      throw new Error(`Security Violation: SSRF blocked private/reserved IP '${hostname}'.`);
    }
    return parsed;
  }

  let addresses: Array<{ address: string; family: number }> = [];
  try {
    addresses = await dns.lookup(hostname, { all: true });
  } catch (err: any) {
    throw new Error(`Security Violation: Failed DNS lookup for '${hostname}': ${err?.message || err}`);
  }

  if (!addresses || addresses.length === 0) {
    throw new Error(`Security Violation: Hostname '${hostname}' did not resolve to any address.`);
  }

  for (const rec of addresses) {
    if (isPrivateOrReservedIp(rec.address)) {
      throw new Error(`Security Violation: SSRF blocked '${hostname}' resolving to private/reserved IP '${rec.address}'.`);
    }
  }

  return parsed;
}
