// core/sandbox/env-sanitizer.ts
// Environment Variable Sanitizer to prevent secret leakage in child processes

export interface EnvSanitizerOptions {
  envPassthrough?: string[];
  blockedPatterns?: string[];
}

const DEFAULT_PASSTHROUGH = [
  'PATH',
  'Path',
  'SYSTEMROOT',
  'SystemRoot',
  'TEMP',
  'TMP',
  'USERPROFILE',
  'HOME',
  'LANG',
  'LC_ALL',
  'NODE_ENV',
  'SHELL',
  'COMSPEC',
  'PATHEXT',
];

const DEFAULT_BLOCKED_PATTERNS = [
  '*KEY*',
  '*TOKEN*',
  '*SECRET*',
  '*PASSWORD*',
  '*AUTH*',
  '*CREDENTIAL*',
  '*PRIVATE*',
  '*CERT*',
];

/**
 * Wildcard pattern matcher (* matches any substring)
 */
function matchesPattern(name: string, pattern: string): boolean {
  const regexPattern = '^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$';
  return new RegExp(regexPattern, 'i').test(name);
}

export class EnvSanitizer {
  private passthrough: Set<string>;
  private blockedPatterns: string[];

  constructor(options: EnvSanitizerOptions = {}) {
    this.passthrough = new Set(
      (options.envPassthrough || DEFAULT_PASSTHROUGH).map((k) => k.toUpperCase())
    );
    this.blockedPatterns = options.blockedPatterns || DEFAULT_BLOCKED_PATTERNS;
  }

  /**
   * Updates policy dynamically
   */
  updatePolicy(options: EnvSanitizerOptions): void {
    if (options.envPassthrough) {
      this.passthrough = new Set(options.envPassthrough.map((k) => k.toUpperCase()));
    }
    if (options.blockedPatterns) {
      this.blockedPatterns = options.blockedPatterns;
    }
  }

  /**
   * Sanitizes host process.env for sandboxed execution
   */
  sanitize(customEnv?: Record<string, string>, hostEnv: NodeJS.ProcessEnv = process.env): Record<string, string> {
    const sanitized: Record<string, string> = {};

    // 1. Filter host environment variables
    for (const [key, value] of Object.entries(hostEnv)) {
      if (!value) continue;
      const upperKey = key.toUpperCase();

      // Check if explicitly blocked by pattern
      const isBlocked = this.blockedPatterns.some((pattern) => matchesPattern(upperKey, pattern));
      if (isBlocked) {
        continue;
      }

      // Check if included in passthrough whitelist
      if (this.passthrough.has(upperKey)) {
        sanitized[key] = value;
      }
    }

    // 2. Overlay custom user-supplied environment variables (still subject to security filter)
    if (customEnv) {
      for (const [key, value] of Object.entries(customEnv)) {
        const upperKey = key.toUpperCase();
        const isBlocked = this.blockedPatterns.some((pattern) => matchesPattern(upperKey, pattern));
        if (!isBlocked) {
          sanitized[key] = String(value);
        }
      }
    }

    return sanitized;
  }
}

export default new EnvSanitizer();

