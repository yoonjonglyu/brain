// src/infra/cache/index.ts
// Runtime TTL+LRU cache exports (legacy CacheManager / <knowledge_cache> retired in favor of ContextManager + FactLedger).

export {
  TtlLruCache,
  apiResponseCache,
  buildApiCacheKey,
  type TtlLruCacheOptions,
  type CacheStats,
  type CachedApiResponse,
} from './lru-cache.js';

export { apiResponseCache as default } from './lru-cache.js';
