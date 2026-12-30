// log/index.ts
import fs from 'fs';
import path from 'path';
import { AsyncLocalStorage } from 'async_hooks';
import config from '../config/index.js';
import PATHS from '../paths.js';
import { scrubSecretsFromText } from '../secret-scrubber.js';

export interface LogEntry {
  timestamp: string;
  level: string;
  traceId: string;
  spanId: string;
  sessionId?: string;
  turnIndex?: number;
  iteration?: number;
  roleId?: string;
  category: string;
  message: string;
  metadata?: any;
}

export class ObservabilityLogger {
  private _customLogDir?: string;
  private _customAuditPath?: string | null;
  get baseLogDir(): string {
    return this._customLogDir || PATHS.logs;
  }
  set baseLogDir(dir: string) {
    this._customLogDir = dir;
  }
  get auditLogPath(): string {
    return this._customAuditPath || path.join(this.baseLogDir, 'audit.ndjson');
  }
  set auditLogPath(p: string | null) {
    this._customAuditPath = p;
  }
  public activeContext: Record<string, any>;
  private _contextStore = new AsyncLocalStorage<Record<string, any>>();
  public metrics: {
    turnDurationMs: number[];
    timeToFirstTokenMs: number[];
    tokens: { prompt: number; completion: number; cached: number; total: number };
    guardrailBreaches: number;
    modelFallbacks: number;
    circuitBreakerState: string;
  };
  public enableConsole: boolean;

  constructor() {
    this.activeContext = {};

    // In-memory metrics store
    this.metrics = {
      turnDurationMs: [],
      timeToFirstTokenMs: [],
      tokens: { prompt: 0, completion: 0, cached: 0, total: 0 },
      guardrailBreaches: 0,
      modelFallbacks: 0,
      circuitBreakerState: 'CLOSED', // 'CLOSED' | 'OPEN'
    };

    this.enableConsole = process.env.BRAIN_VERBOSE === 'true' || process.env.DEBUG === 'true';
  }

  init(baseDir?: string): void {
    if (baseDir) {
      this._customLogDir = baseDir;
    }
    if (!fs.existsSync(this.baseLogDir)) {
      fs.mkdirSync(this.baseLogDir, { recursive: true });
    }
    this._customAuditPath = path.join(this.baseLogDir, 'audit.ndjson');
  }

  /**
   * Bind distributed tracing context (ensures per-session / per-turn traceability)
   */
  setContext(context: Record<string, any> = {}): void {
    this.activeContext = { ...this.activeContext, ...context };
  }

  runWithContext<T>(context: Record<string, any>, fn: () => T): T {
    const merged = { ...this.activeContext, ...(this._contextStore.getStore() || {}), ...context };
    return this._contextStore.run(merged, fn);
  }

  getContext(): Record<string, any> {
    return { ...this.activeContext, ...(this._contextStore.getStore() || {}) };
  }

  clearContext(): void {
    this.activeContext = {};
  }

  _redactSecrets(obj: any): any {
    if (typeof obj === 'string') return scrubSecretsFromText(obj);
    if (!obj || typeof obj !== 'object') return obj;
    const seen = new WeakMap<object, any>();
    const cloneAndRedact = (val: any, depth: number): any => {
      if (typeof val === 'string') return scrubSecretsFromText(val);
      if (!val || typeof val !== 'object') return val;
      if (depth > 8) return '[MaxDepth]';
      if (seen.has(val)) return '[Circular]';

      if (val instanceof Error) {
        return {
          name: val.name,
          message: scrubSecretsFromText(String(val.message || '')),
          stack: typeof val.stack === 'string' ? scrubSecretsFromText(val.stack) : undefined,
        };
      }
      if (Array.isArray(val)) {
        const arrOut: any[] = [];
        seen.set(val, arrOut);
        for (const item of val) {
          arrOut.push(cloneAndRedact(item, depth + 1));
        }
        return arrOut;
      }

      const out: Record<string, any> = {};
      seen.set(val, out);
      for (const [k, v] of Object.entries(val)) {
        const lk = k.toLowerCase();
        if (
          typeof v === 'string' &&
          v.length > 0 &&
          (lk.includes('key') || lk.includes('token') || lk.includes('secret') || lk.includes('password') || lk.includes('auth') || lk.includes('cookie'))
        ) {
          out[k] = '[REDACTED]';
        } else if (typeof v === 'string') {
          out[k] = scrubSecretsFromText(v);
        } else if (typeof v === 'object' && v !== null) {
          out[k] = cloneAndRedact(v, depth + 1);
        } else {
          out[k] = v;
        }
      }
      return out;
    };
    try {
      return cloneAndRedact(obj, 0);
    } catch {
      return '[Unserializable]';
    }
  }

  _getCurrentLogPath(): string {
    const now = new Date();
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    const dateStr = `${yyyy}-${mm}-${dd}`;
    const dateDir = path.join(this.baseLogDir, dateStr);
    if (!fs.existsSync(dateDir)) {
      fs.mkdirSync(dateDir, { recursive: true });
    }
    const hourStr = String(now.getHours()).padStart(2, '0');
    return path.join(dateDir, `app_${hourStr}.ndjson`);
  }

  _writeEntry(level: string, message: string, metadata: any = null, category: string = 'APP'): LogEntry {
    const now = new Date();
    const sanitizedMetadata = metadata ? this._redactSecrets(metadata) : undefined;
    const ctx = this.getContext();

    const entry: LogEntry = {
      timestamp: now.toISOString(),
      level,
      traceId: ctx.traceId || 'trace-default',
      spanId: ctx.spanId || 'span-default',
      sessionId: ctx.sessionId,
      turnIndex: ctx.turnIndex,
      iteration: ctx.iteration,
      roleId: ctx.roleId,
      category,
      message: scrubSecretsFromText(String(message ?? '')),
      metadata: sanitizedMetadata,
    };

    const line = JSON.stringify(entry) + '\n';

    // Console output only when verbose/debug mode is explicitly enabled
    if (this.enableConsole) {
      const consoleText = `[${entry.timestamp}] [${level.toUpperCase()}] [${category}] ${entry.message}` +
        (sanitizedMetadata ? ` | ${JSON.stringify(sanitizedMetadata)}` : '');
      if (level === 'error') {
        console.error(consoleText);
      } else if (level === 'warn') {
        console.warn(consoleText);
      } else {
        console.log(consoleText);
      }
    }

    // Append to hourly NDJSON log file
    try {
      const logFile = this._getCurrentLogPath();
      fs.appendFileSync(logFile, line);
    } catch (_) {}

    return entry;
  }

  info(message: string, metadata: any = null, category: string = 'APP'): void {
    this._writeEntry('info', message, metadata, category);
  }

  warn(message: string, metadata: any = null, category: string = 'APP'): void {
    this._writeEntry('warn', message, metadata, category);
  }

  error(message: string, metadata: any = null, category: string = 'APP'): void {
    this._writeEntry('error', message, metadata, category);
  }

  debug(message: string, metadata: any = null, category: string = 'APP'): void {
    const configuredLevel = config.get('system.logLevel', 'info');
    if (configuredLevel === 'debug') {
      this._writeEntry('debug', message, metadata, category);
    }
  }

  /**
   * Security audit log (permanently persisted in dedicated audit.ndjson)
   */
  audit(action: string | Record<string, any>, metadata: Record<string, any> = {}): void {
    const actionStr = typeof action === 'string' ? action : JSON.stringify(action);
    const entry = this._writeEntry('audit', `[SECURITY AUDIT] ${actionStr}`, metadata, 'AUDIT');
    const targetAuditPath = this.auditLogPath;
    if (targetAuditPath) {
      try {
        const dir = path.dirname(targetAuditPath);
        if (!fs.existsSync(dir)) {
          fs.mkdirSync(dir, { recursive: true });
        }
        fs.appendFileSync(targetAuditPath, JSON.stringify(entry) + '\n');
      } catch (_) {}
    }
  }

  // ── Metrics Helpers ────────────────────────────────────────────────────────
  recordMetrics(type: string, value: any = null): void {
    if (type === 'turn_duration' && typeof value === 'number') {
      this.metrics.turnDurationMs.push(value);
      if (this.metrics.turnDurationMs.length > 500) this.metrics.turnDurationMs.shift();
    } else if (type === 'ttft' && typeof value === 'number') {
      this.metrics.timeToFirstTokenMs.push(value);
      if (this.metrics.timeToFirstTokenMs.length > 500) this.metrics.timeToFirstTokenMs.shift();
    } else if (type === 'tokens' && typeof value === 'object' && value) {
      this.metrics.tokens.prompt += value.prompt || 0;
      this.metrics.tokens.completion += value.completion || 0;
      this.metrics.tokens.cached += value.cached || 0;
      this.metrics.tokens.total += value.total || 0;
    } else if (type === 'guardrail_breach') {
      this.metrics.guardrailBreaches++;
    } else if (type === 'model_fallback') {
      this.metrics.modelFallbacks++;
    } else if (type === 'circuit_breaker') {
      this.metrics.circuitBreakerState = value;
    }
  }

  getMetricsSummary(): any {
    return {
      ...this.metrics,
      turnCount: this.metrics.turnDurationMs.length,
      avgDurationMs: this.metrics.turnDurationMs.length > 0
        ? Math.round(this.metrics.turnDurationMs.reduce((a, b) => a + b, 0) / this.metrics.turnDurationMs.length)
        : 0,
    };
  }
}

const defaultLogger = new ObservabilityLogger();
export default defaultLogger;
