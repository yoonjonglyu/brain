// src/infra/index.ts
// Brain Infrastructure Services — Config, State, Cache, Log

export { default as config, ConfigManager } from './config/index.js';
export { default as stateManager, StateManager } from './state/index.js';
export {
  default as cacheManager,
  CacheManager,
  TtlLruCache,
  apiResponseCache,
  buildApiCacheKey,
} from './cache/index.js';
export { default as logger, ObservabilityLogger } from './log/index.js';
export { default as paths, PATHS, PROJECT_ROOT, findProjectRoot } from './paths.js';
export { PACKAGE_VERSION, PROTOCOL_VERSION } from './version.js';
export { i18n, t, getLocale, setLocale, getLanguageDirective } from './i18n/index.js';
export {
  ensureDir,
  safeJsonParse,
  readJson,
  writeJsonAtomic,
  cloneDeep,
} from './fs-utils.js';
export { createSqliteDatabase, safeCloseDatabase } from './sqlite.js';
export type { SqliteDatabase, SqliteOptions } from './sqlite.js';
export {
  default as proprioceptionMonitor,
  ProprioceptionMonitor,
  classifyHostPressure,
  measureWalFootprint,
  hostResourceCollector,
  HostResourceCollector,
  formatResourceSummaryLine,
  formatResourceReportMarkdown,
} from './telemetry/index.js';
export type {
  HostPressureLevel,
  ProprioceptionSnapshot,
  ModelLatencyMetrics,
  HostResourceSnapshot,
} from './telemetry/index.js';
