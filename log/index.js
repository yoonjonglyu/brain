const fs = require('fs');
const path = require('path');
const config = require('../config');

class ObservabilityLogger {
  constructor() {
    this.baseLogDir = path.join(__dirname, 'data', 'logs');
    this.auditLogPath = null;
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

  init(baseDir) {
    if (baseDir) {
      this.baseLogDir = baseDir;
    }
    if (!fs.existsSync(this.baseLogDir)) {
      fs.mkdirSync(this.baseLogDir, { recursive: true });
    }
    this.auditLogPath = path.join(this.baseLogDir, 'audit.ndjson');
  }

  /**
   * 분산 추적 컨텍스트 바인딩 (세션/턴 단위 추적성 보장)
   */
  setContext(context = {}) {
    this.activeContext = { ...this.activeContext, ...context };
  }

  clearContext() {
    this.activeContext = {};
  }

  _redactSecrets(obj) {
    if (!obj || typeof obj !== 'object') return obj;
    try {
      const copy = JSON.parse(JSON.stringify(obj));
      const redact = (target) => {
        for (const [k, v] of Object.entries(target)) {
          const lk = k.toLowerCase();
          if (
            typeof v === 'string' &&
            v.length > 0 &&
            (lk.includes('key') || lk.includes('token') || lk.includes('secret') || lk.includes('password') || lk.includes('auth'))
          ) {
            target[k] = v.substring(0, 4) + '***' + (v.length > 8 ? v.substring(v.length - 2) : '');
          } else if (typeof v === 'object' && v !== null) {
            redact(v);
          }
        }
      };
      redact(copy);
      return copy;
    } catch (_) {
      return obj;
    }
  }

  _getCurrentLogPath() {
    const now = new Date();
    const dateStr = now.toISOString().split('T')[0];
    const dateDir = path.join(this.baseLogDir, dateStr);
    if (!fs.existsSync(dateDir)) {
      fs.mkdirSync(dateDir, { recursive: true });
    }
    const hourStr = String(now.getHours()).padStart(2, '0');
    return path.join(dateDir, `app_${hourStr}.ndjson`);
  }

  _writeEntry(level, message, metadata = null, category = 'APP') {
    const now = new Date();
    const sanitizedMetadata = metadata ? this._redactSecrets(metadata) : undefined;

    const entry = {
      timestamp: now.toISOString(),
      level,
      traceId: this.activeContext.traceId || 'trace-default',
      spanId: this.activeContext.spanId || 'span-default',
      sessionId: this.activeContext.sessionId,
      turnIndex: this.activeContext.turnIndex,
      iteration: this.activeContext.iteration,
      roleId: this.activeContext.roleId,
      category,
      message,
      metadata: sanitizedMetadata,
    };

    const line = JSON.stringify(entry) + '\n';

    // Console output only when verbose/debug mode is explicitly enabled
    if (this.enableConsole) {
      const consoleText = `[${entry.timestamp}] [${level.toUpperCase()}] [${category}] ${message}` +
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

  info(message, metadata = null, category = 'APP') {
    this._writeEntry('info', message, metadata, category);
  }

  warn(message, metadata = null, category = 'APP') {
    this._writeEntry('warn', message, metadata, category);
  }

  error(message, metadata = null, category = 'APP') {
    this._writeEntry('error', message, metadata, category);
  }

  debug(message, metadata = null, category = 'APP') {
    const configuredLevel = config.get('system.logLevel', 'info');
    if (configuredLevel === 'debug') {
      this._writeEntry('debug', message, metadata, category);
    }
  }

  /**
   * 보안 감사 로그 (독립된 audit.ndjson에 영구 보존)
   */
  audit(action, metadata = {}) {
    const entry = this._writeEntry('audit', `[SECURITY AUDIT] ${action}`, metadata, 'AUDIT');
    if (this.auditLogPath) {
      try {
        fs.appendFileSync(this.auditLogPath, JSON.stringify(entry) + '\n');
      } catch (_) {}
    }
  }

  // ── Metrics Helpers ────────────────────────────────────────────────────────
  recordMetrics(type, value) {
    if (type === 'turn_duration' && typeof value === 'number') {
      this.metrics.turnDurationMs.push(value);
      if (this.metrics.turnDurationMs.length > 500) this.metrics.turnDurationMs.shift();
    } else if (type === 'ttft' && typeof value === 'number') {
      this.metrics.timeToFirstTokenMs.push(value);
      if (this.metrics.timeToFirstTokenMs.length > 500) this.metrics.timeToFirstTokenMs.shift();
    } else if (type === 'tokens' && typeof value === 'object') {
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

  getMetricsSummary() {
    return {
      ...this.metrics,
      turnCount: this.metrics.turnDurationMs.length,
      avgDurationMs: this.metrics.turnDurationMs.length > 0
        ? Math.round(this.metrics.turnDurationMs.reduce((a, b) => a + b, 0) / this.metrics.turnDurationMs.length)
        : 0,
    };
  }
}

module.exports = new ObservabilityLogger();