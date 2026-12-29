// apps/yongyeon/src/company/constants.js
// Shared constants, validators, and sanitizers for the Company Operations Layer.

import { sanitizePublicText } from '../kernel/rules.js';

export const PERMISSION_TIERS = Object.freeze(['read_only', 'guard', 'full_access']);
export const DEFAULT_PERMISSION_TIER = 'guard';

export const TASK_KINDS = Object.freeze(['read', 'mutate', 'tool_call', 'collab']);
export const TASK_STATUSES = Object.freeze([
  'queued',
  'needs_approval',
  'running',
  'paused',
  'succeeded',
  'failed',
  'cancelled',
]);

export const AUDIT_PHASES = Object.freeze(['pending', 'completed', 'failed', 'denied']);
export const PROVENANCE_VALUES = Object.freeze(['world-local', 'brain-session', 'brain-profile']);

export const TERMINAL_STATUSES = new Set(['succeeded', 'failed', 'cancelled']);
export const HUMAN_APPROVERS = new Set(['user', 'owner', 'admin']);
export const HANDOVER_REASONS = new Set(['login', '2fa', 'captcha', 'payment_confirm', 'manual']);
export const BROWSER_ADAPTERS = new Set(['aside_mcp', 'isolated_browser_mcp', 'playwright_mcp', 'custom_mcp']);
export const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export function normalizeBotId(raw) {
  const cleaned = String(raw || '').trim().replace(/[^a-zA-Z0-9._:-]/g, '').slice(0, 64);
  if (!cleaned) throw new Error('Valid botId is required');
  return cleaned;
}

export function normalizeTier(raw) {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'read-only' || v === 'readonly') return 'read_only';
  if (v === 'full-access' || v === 'fullaccess' || v === 'full') return 'full_access';
  if (PERMISSION_TIERS.includes(v)) return v;
  return null;
}

export function normalizeKind(raw) {
  const v = String(raw || 'mutate').trim().toLowerCase();
  return TASK_KINDS.includes(v) ? v : 'mutate';
}

export function normalizeProvenance(raw) {
  const v = String(raw || 'world-local').trim().toLowerCase();
  return PROVENANCE_VALUES.includes(v) ? v : 'world-local';
}

export function sanitizeContext(input, depth = 0) {
  if (depth > 3) return '[depth_limit]';
  if (input === null || input === undefined) return null;
  if (typeof input === 'string') return sanitizePublicText(input, 280);
  if (typeof input === 'number' || typeof input === 'boolean') return input;
  if (Array.isArray(input)) {
    return input.slice(0, 20).map((item) => sanitizeContext(item, depth + 1));
  }
  if (typeof input === 'object') {
    const out = {};
    const keys = Object.keys(input).slice(0, 24);
    for (const k of keys) {
      const safeKey = String(k).replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 48);
      if (!safeKey) continue;
      if (/secret|token|password|apikey|api_key|authorization|cookie/i.test(safeKey)) {
        out[safeKey] = '[REDACTED]';
      } else {
        out[safeKey] = sanitizeContext(input[k], depth + 1);
      }
    }
    return out;
  }
  return String(input).slice(0, 120);
}

export function requiredTierForKind(kind) {
  return normalizeKind(kind) === 'read' ? 'read_only' : 'guard';
}

export function normalizeToolList(raw) {
  if (!Array.isArray(raw)) {
    if (typeof raw === 'string' && raw.trim()) {
      raw = raw.split(',');
    } else {
      return [];
    }
  }
  const out = [];
  const seen = new Set();
  for (const item of raw.slice(0, 24)) {
    const cleaned = sanitizePublicText(String(item || '').trim(), 64)
      .replace(/[^a-zA-Z0-9_.:/*-]/g, '');
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
  }
  return out;
}

export function sanitizeTargetUrl(raw) {
  if (!raw) return null;
  try {
    const parsed = new URL(String(raw).trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    // Strip credentials, query string, and hash so OTP/session tokens never persist
    return sanitizePublicText(`${parsed.origin}${parsed.pathname}`, 160);
  } catch {
    return null;
  }
}

export function validateBrowserBridgeEndpoint(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return { ok: false, error: 'Bridge endpoint is required' };
  if (trimmed.startsWith('stdio:')) {
    const cmd = sanitizePublicText(trimmed, 160);
    if (cmd.length < 7) return { ok: false, error: 'stdio endpoint must specify a command' };
    return { ok: true, endpoint: cmd };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, error: 'HTTP(S) or stdio: endpoint required' };
    }
    if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
      return { ok: false, error: 'External browser MCP HTTP endpoint must be loopback-only (127.0.0.1 / localhost)' };
    }
    return { ok: true, endpoint: `${parsed.origin}${parsed.pathname}` };
  } catch {
    return { ok: false, error: 'Invalid browser MCP endpoint URL' };
  }
}
