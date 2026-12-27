// src/infra/secret-scrubber.ts
// Layer-1 pure secret redaction utility (ZERO upward imports).

const SECRET_STRING_PATTERNS: RegExp[] = [
  /\b(?:sk-[a-zA-Z0-9_-]{20,})\b/g,
  /\b(?:sk-ant-[a-zA-Z0-9_-]{20,})\b/g,
  /\b(?:sk-proj-[a-zA-Z0-9_-]{20,})\b/g,
  /\b(?:AIza[0-9A-Za-z_-]{30,})\b/g,
  /\b(?:ghp_[0-9A-Za-z]{30,})\b/g,
  /\b(?:gho_[0-9A-Za-z]{30,})\b/g,
  /\b(?:github_pat_[0-9A-Za-z_]{30,})\b/g,
  /\b(?:xox[baprs]-[0-9A-Za-z-]{10,})\b/g,
  /\b(?:xapp-[0-9A-Za-z-]{20,})\b/g,
  /\b(?:AKIA[0-9A-Z]{16})\b/g,
  /\b(?:ASIA[0-9A-Z]{16})\b/g,
  /\b(?:hf_[0-9A-Za-z]{24,})\b/g,
  /\b(?:eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/g,
  /\b(\d{8,12}:[A-Za-z0-9_-]{30,})\b/g, // Telegram bot token
  /\b([MN][A-Za-z\d]{23,28}\.[\w-]{6}\.[\w-]{27,39})\b/g, // Discord bot token
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
  /((?:api[_-]?key|secret|token|password|passwd|authorization|bearer)["']?\s*[:=]\s*["']?)([^\s"',;]{8,})/gi,
];

function redactMatch(full: string, prefix?: string, val?: string): string {
  if (typeof prefix === 'string' && typeof val === 'string') {
    if (val === '[REDACTED]' || val.includes('***')) return full;
    if (/^(?:true|false|null|undefined|none|env|process\.env)/i.test(val)) return full;
    return `${prefix}[REDACTED]`;
  }
  if (full.includes('BEGIN ') && full.includes('PRIVATE KEY')) {
    return '[REDACTED_PRIVATE_KEY]';
  }
  return '[REDACTED]';
}

export function scrubSecretsFromText(input: string): string {
  if (!input || typeof input !== 'string') return input;
  let out = input;
  for (let i = 0; i < SECRET_STRING_PATTERNS.length; i++) {
    const pattern = SECRET_STRING_PATTERNS[i];
    pattern.lastIndex = 0;
    if (i === SECRET_STRING_PATTERNS.length - 1) {
      out = out.replace(pattern, (m, p1, p2) => redactMatch(m, p1, p2));
    } else {
      out = out.replace(pattern, (m) => redactMatch(m));
    }
  }
  return out;
}

export function scrubSecretsDeep<T>(value: T, depth: number = 0, seen?: WeakSet<object>): T {
  if (typeof value === 'string') {
    return scrubSecretsFromText(value) as unknown as T;
  }
  if (!value || typeof value !== 'object' || depth > 8) {
    return value;
  }
  const visited = seen || new WeakSet<object>();
  if (visited.has(value as object)) return value;
  visited.add(value as object);

  if (Array.isArray(value)) {
    return value.map((item) => scrubSecretsDeep(item, depth + 1, visited)) as unknown as T;
  }
  if (value instanceof Error || Buffer.isBuffer(value)) {
    return value;
  }
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(value as Record<string, any>)) {
    if (k === '_visionImage') {
      out[k] = v;
    } else {
      out[k] = scrubSecretsDeep(v, depth + 1, visited);
    }
  }
  return out as T;
}
