// src/guards/ssrf-guard.ts
// SSRF Guardrail: blocks private, loopback, link-local, metadata, and reserved IPs across DNS lookups & redirects.

import dnsCb from 'dns';
import dns from 'dns/promises';
import net from 'net';

function parseIpv6ToBytes(ip: string): number[] | null {
  const clean = ip.toLowerCase().split('%')[0];
  let left = clean;
  let right = '';
  const doubleColon = clean.indexOf('::');
  if (doubleColon !== -1) {
    if (clean.indexOf('::', doubleColon + 2) !== -1) return null;
    left = clean.slice(0, doubleColon);
    right = clean.slice(doubleColon + 2);
  }
  const parsePart = (part: string): number[] | null => {
    if (!part) return [];
    const tokens = part.split(':');
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (tok.includes('.')) {
        if (i !== tokens.length - 1) return null;
        const v4 = ipv4ToInt(tok);
        if (v4 < 0) return null;
        out.push((v4 >>> 24) & 0xff, (v4 >>> 16) & 0xff, (v4 >>> 8) & 0xff, v4 & 0xff);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(tok)) return null;
        const val = parseInt(tok, 16);
        out.push((val >>> 8) & 0xff, val & 0xff);
      }
    }
    return out;
  };
  const leftBytes = parsePart(left);
  const rightBytes = parsePart(right);
  if (!leftBytes || !rightBytes) return null;
  if (doubleColon === -1) {
    return leftBytes.length === 16 ? leftBytes : null;
  }
  const missing = 16 - (leftBytes.length + rightBytes.length);
  if (missing < 2) return null;
  return [...leftBytes, ...new Array(missing).fill(0), ...rightBytes];
}

function isPrivateIpv6(ip: string): boolean {
  const bytes = parseIpv6ToBytes(ip);
  if (!bytes) return true;
  const allZeroExceptLast = bytes.slice(0, 15).every((b) => b === 0);
  // ::/128 and ::1/128
  if (allZeroExceptLast && (bytes[15] === 0 || bytes[15] === 1)) return true;
  // ::ffff:0:0/96 (IPv4-mapped)
  if (bytes.slice(0, 10).every((b) => b === 0) && bytes[10] === 0xff && bytes[11] === 0xff) {
    return isPrivateIpv4(`${bytes[12]}.${bytes[13]}.${bytes[14]}.${bytes[15]}`);
  }
  // 64:ff9b::/96 (NAT64 well-known prefix embedding IPv4)
  if (
    bytes[0] === 0x00 && bytes[1] === 0x64 && bytes[2] === 0xff && bytes[3] === 0x9b &&
    bytes.slice(4, 12).every((b) => b === 0)
  ) {
    return isPrivateIpv4(`${bytes[12]}.${bytes[13]}.${bytes[14]}.${bytes[15]}`);
  }
  // 2002::/16 (6to4 embedding IPv4 in bytes 2..5)
  if (bytes[0] === 0x20 && bytes[1] === 0x02) {
    return isPrivateIpv4(`${bytes[2]}.${bytes[3]}.${bytes[4]}.${bytes[5]}`);
  }
  // 100::/64 (discard-only)
  if (bytes[0] === 0x01 && bytes[1] === 0x00 && bytes.slice(2, 8).every((b) => b === 0)) {
    return true;
  }
  // fe80::/10 (link-local)
  if (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0x80) return true;
  // fc00::/7 (unique local)
  if ((bytes[0] & 0xfe) === 0xfc) return true;
  // ff00::/8 (multicast)
  if (bytes[0] === 0xff) return true;
  // 2001:db8::/32 (documentation)
  if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0x0d && bytes[3] === 0xb8) return true;
  return false;
}

export function createSsrfSafeLookup() {
  return (hostname: string, options: any, callback: any) => {
    const opts = typeof options === 'function' ? {} : (options || {});
    const cb = typeof options === 'function' ? options : callback;
    dnsCb.lookup(hostname, { ...opts, all: true }, (err, records) => {
      if (err) return cb(err);
      const list = Array.isArray(records) ? records : [];
      if (list.length === 0) {
        return cb(new Error(`Security Violation: Hostname '${hostname}' did not resolve to any address.`));
      }
      for (const rec of list) {
        if (isPrivateOrReservedIp(rec.address)) {
          return cb(new Error(`Security Violation: SSRF blocked '${hostname}' resolving to private/reserved IP '${rec.address}'.`));
        }
      }
      if (opts.all) return cb(null, list);
      return cb(null, list[0].address, list[0].family);
    });
  };
}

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
    return isPrivateIpv6(clean);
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
