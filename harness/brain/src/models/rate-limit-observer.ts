// src/models/rate-limit-observer.ts
// Provider-scoped runtime TPM/RPM rate-limit header parser & 429 AIMD estimator.

export type RateLimitSource = 'header' | 'aimd' | 'manual';

export interface ObservedRateLimits {
  tpmLimit?: number;
  rpmLimit?: number;
  remainingTokens?: number;
  remainingRequests?: number;
  resetTokensAt?: number;
  resetRequestsAt?: number;
  retryAfterMs?: number;
  source: RateLimitSource;
  updatedAt: string;
}

type HeaderLike =
  | Headers
  | Record<string, string | string[] | number | undefined | null>
  | { get?(name: string): string | null | undefined }
  | null
  | undefined;

function readHeader(headers: HeaderLike, name: string): string | null {
  if (!headers) return null;
  if (typeof (headers as any).get === 'function') {
    const val = (headers as any).get(name) ?? (headers as any).get(name.toLowerCase());
    return val !== null && val !== undefined && String(val).trim() !== '' ? String(val).trim() : null;
  }
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers as Record<string, any>)) {
    if (k.toLowerCase() === lower && v !== undefined && v !== null) {
      const str = Array.isArray(v) ? String(v[0] ?? '') : String(v);
      return str.trim() || null;
    }
  }
  return null;
}

function parsePositiveInt(raw: string | null): number | undefined {
  if (!raw) return undefined;
  const n = Number(raw.replace(/,/g, ''));
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : undefined;
}

/**
 * Parses Go/HTTP duration strings ("1m30s", "6.5s", "250ms", "12") or ISO timestamps into ms from now.
 */
export function parseRateLimitDurationToMs(raw: string | null, now = Date.now()): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    return Math.max(0, Math.ceil(Number(trimmed) * 1000));
  }

  // ISO 8601 timestamp (e.g. Anthropic anthropic-ratelimit-tokens-reset)
  if (/^\d{4}-\d{2}-\d{2}T/.test(trimmed)) {
    const ts = Date.parse(trimmed);
    if (Number.isFinite(ts)) {
      return Math.max(0, ts - now);
    }
  }

  // Compound Go duration: e.g. "2h3m4.5s", "1m20s", "500ms"
  const tokenRe = /(\d+(?:\.\d+)?)(ms|h|m|s)/gi;
  let totalMs = 0;
  let matched = false;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(trimmed)) !== null) {
    matched = true;
    const val = Number(m[1]);
    const unit = m[2].toLowerCase();
    if (unit === 'ms') totalMs += val;
    else if (unit === 's') totalMs += val * 1000;
    else if (unit === 'm') totalMs += val * 60_000;
    else if (unit === 'h') totalMs += val * 3_600_000;
  }
  return matched ? Math.max(0, Math.ceil(totalMs)) : undefined;
}

/**
 * Extracts provider-scoped TPM/RPM limits from standard OpenAI/Groq/Together/DeepSeek
 * and Anthropic HTTP response (or error) headers.
 */
export function parseRateLimitHeaders(headers: HeaderLike, now = Date.now()): ObservedRateLimits | null {
  if (!headers) return null;

  const tpmLimit =
    parsePositiveInt(readHeader(headers, 'x-ratelimit-limit-tokens')) ??
    parsePositiveInt(readHeader(headers, 'anthropic-ratelimit-tokens-limit')) ??
    parsePositiveInt(readHeader(headers, 'anthropic-ratelimit-input-tokens-limit'));

  const rpmLimit =
    parsePositiveInt(readHeader(headers, 'x-ratelimit-limit-requests')) ??
    parsePositiveInt(readHeader(headers, 'anthropic-ratelimit-requests-limit'));

  const remainingTokens =
    parsePositiveInt(readHeader(headers, 'x-ratelimit-remaining-tokens')) ??
    parsePositiveInt(readHeader(headers, 'anthropic-ratelimit-tokens-remaining')) ??
    parsePositiveInt(readHeader(headers, 'anthropic-ratelimit-input-tokens-remaining'));

  const remainingRequests =
    parsePositiveInt(readHeader(headers, 'x-ratelimit-remaining-requests')) ??
    parsePositiveInt(readHeader(headers, 'anthropic-ratelimit-requests-remaining'));

  const resetTokensMs = parseRateLimitDurationToMs(
    readHeader(headers, 'x-ratelimit-reset-tokens') ??
      readHeader(headers, 'anthropic-ratelimit-tokens-reset') ??
      readHeader(headers, 'anthropic-ratelimit-input-tokens-reset'),
    now
  );

  const resetRequestsMs = parseRateLimitDurationToMs(
    readHeader(headers, 'x-ratelimit-reset-requests') ??
      readHeader(headers, 'anthropic-ratelimit-requests-reset'),
    now
  );

  const retryAfterMs = parseRateLimitDurationToMs(readHeader(headers, 'retry-after'), now);

  if (
    tpmLimit === undefined &&
    rpmLimit === undefined &&
    remainingTokens === undefined &&
    remainingRequests === undefined &&
    retryAfterMs === undefined
  ) {
    return null;
  }

  return {
    ...(tpmLimit !== undefined && tpmLimit > 0 ? { tpmLimit } : {}),
    ...(rpmLimit !== undefined && rpmLimit > 0 ? { rpmLimit } : {}),
    ...(remainingTokens !== undefined ? { remainingTokens } : {}),
    ...(remainingRequests !== undefined ? { remainingRequests } : {}),
    ...(resetTokensMs !== undefined ? { resetTokensAt: now + resetTokensMs } : {}),
    ...(resetRequestsMs !== undefined ? { resetRequestsAt: now + resetRequestsMs } : {}),
    ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
    source: 'header',
    updatedAt: new Date(now).toISOString(),
  };
}

/**
 * AIMD (Additive Increase / Multiplicative Decrease) estimator for providers
 * that omit rate-limit headers (e.g., Google Gemini API).
 */
export function computeAimdTpmOn429(
  recentConsumedTokens: number,
  previous?: ObservedRateLimits | null,
  now = Date.now()
): ObservedRateLimits | null {
  // Never overwrite authoritative header or manual limits with AIMD guesses
  if (previous && (previous.source === 'header' || previous.source === 'manual')) {
    return previous;
  }
  const observed = Math.max(0, Math.floor(recentConsumedTokens || 0));
  if (observed <= 0 && !previous?.tpmLimit) return null;

  const base = observed > 0
    ? (previous?.tpmLimit ? Math.min(previous.tpmLimit, observed) : observed)
    : Number(previous?.tpmLimit || 0);
  const nextLimit = Math.max(2000, Math.floor(base * 0.85));

  return {
    ...(previous || {}),
    tpmLimit: nextLimit,
    source: 'aimd',
    updatedAt: new Date(now).toISOString(),
  };
}

export function computeAimdTpmOnSuccess(
  previous?: ObservedRateLimits | null,
  now = Date.now()
): ObservedRateLimits | null {
  if (!previous || previous.source !== 'aimd' || !previous.tpmLimit) return previous || null;
  const lastUpdated = Date.parse(previous.updatedAt || '');
  // Relax AIMD ceiling at most once every 2 minutes (+5%)
  if (Number.isFinite(lastUpdated) && now - lastUpdated < 120_000) {
    return previous;
  }
  return {
    ...previous,
    tpmLimit: Math.ceil(previous.tpmLimit * 1.05),
    updatedAt: new Date(now).toISOString(),
  };
}
