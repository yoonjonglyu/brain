// src/infra/index.ts
// Brain Infrastructure Services — Config, State, Cache, Log

export { default as config, ConfigManager } from './config';
export { default as stateManager, StateManager } from './state';
export { default as cacheManager, CacheManager } from './cache';
export { default as logger, ObservabilityLogger } from './log';
export { default as paths, PATHS, PROJECT_ROOT, findProjectRoot } from './paths';
export { PACKAGE_VERSION, PROTOCOL_VERSION } from './version';
export { i18n, t, getLocale, setLocale, getLanguageDirective } from './i18n';
export {
  ensureDir,
  safeJsonParse,
  readJson,
  writeJsonAtomic,
  cloneDeep,
} from './fs-utils';
export { createSqliteDatabase, safeCloseDatabase, SqliteDatabase, SqliteOptions } from './sqlite';

