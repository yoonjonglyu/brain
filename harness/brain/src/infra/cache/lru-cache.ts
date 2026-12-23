// src/infra/cache/lru-cache.ts
// Zero-dependency generic TTL + LRU Cache with hit/miss metrics & prefix invalidation

import crypto from 'crypto';
import { cloneDeep } from '../fs-utils.js';

export interface TtlLruCacheOptions {
  maxEntries?: number;
  defaultTtlMs?: number;
  cloneOnRead?: boolean;
  cloneOnWrite?: boolean;
  nowFn?: () => number;
}

export interface CacheStats {
  size: number;
  maxEntries: number;
  defaultTtlMs: number;
  hits: number;
  misses: number;
  evictions: number;
  hitRate: number;
}

interface CacheEntry<V> {
  value: V;
  expiresAt: number | null;
}

export class TtlLruCache<K = string, V = any> {
  private map = new Map<K, CacheEntry<V>>();
  private maxEntries: number;
  private defaultTtlMs: number;
  private cloneOnRead: boolean;
  private cloneOnWrite: boolean;
  private nowFn: () => number;
  private hits = 0;
  private misses = 0;
  private evictions = 0;

  constructor(options: TtlLruCacheOptions = {}) {
    this.maxEntries = Math.max(1, options.maxEntries ?? 256);
    this.defaultTtlMs = Math.max(0, options.defaultTtlMs ?? 60_000);
    this.cloneOnRead = Boolean(options.cloneOnRead);
    this.cloneOnWrite = Boolean(options.cloneOnWrite);
    this.nowFn = options.nowFn || (() => Date.now());
  }

  private _isExpired(entry: CacheEntry<V>): boolean {
    return entry.expiresAt !== null && this.nowFn() >= entry.expiresAt;
  }

  get(key: K): V | undefined {
    const entry = this.map.get(key);
    if (!entry) {
      this.misses++;
      return undefined;
    }
    if (this._isExpired(entry)) {
      this.map.delete(key);
      this.misses++;
      return undefined;
    }
    // Refresh recency in Map insertion order
    this.map.delete(key);
    this.map.set(key, entry);
    this.hits++;
    return this.cloneOnRead ? cloneDeep(entry.value) : entry.value;
  }

  set(key: K, value: V, ttlMs?: number): void {
    const effectiveTtl = ttlMs !== undefined ? ttlMs : this.defaultTtlMs;
    const expiresAt = effectiveTtl > 0 ? this.nowFn() + effectiveTtl : null;
    const storedVal = this.cloneOnWrite ? cloneDeep(value) : value;

    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) {
        this.map.delete(oldestKey);
        this.evictions++;
      }
    }

    this.map.set(key, { value: storedVal, expiresAt });
  }

  has(key: K): boolean {
    const entry = this.map.get(key);
    if (!entry) return false;
    if (this._isExpired(entry)) {
      this.map.delete(key);
      return false;
    }
    return true;
  }

  delete(key: K): boolean {
    return this.map.delete(key);
  }

  invalidatePrefix(prefix: string): number {
    let removed = 0;
    for (const key of Array.from(this.map.keys())) {
      if (typeof key === 'string' && key.startsWith(prefix)) {
        this.map.delete(key);
        removed++;
      }
    }
    return removed;
  }

  clear(): void {
    this.map.clear();
  }

  getStats(): CacheStats {
    // Prune expired entries before reporting size
    for (const [key, entry] of this.map.entries()) {
      if (this._isExpired(entry)) {
        this.map.delete(key);
      }
    }
    const totalLookups = this.hits + this.misses;
    return {
      size: this.map.size,
      maxEntries: this.maxEntries,
      defaultTtlMs: this.defaultTtlMs,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
      hitRate: totalLookups > 0 ? Math.round((this.hits / totalLookups) * 10000) / 10000 : 0,
    };
  }
}

export interface CachedApiResponse {
  model: string;
  text: string;
  usage: {
    prompt: number;
    completion: number;
    total: number;
  };
  cachedAt: string;
}

export const apiResponseCache = new TtlLruCache<string, CachedApiResponse>({
  maxEntries: 500,
  defaultTtlMs: 5 * 60 * 1000,
  cloneOnRead: true,
  cloneOnWrite: true,
});

export function buildApiCacheKey(parts: {
  tenantId: string;
  model: string;
  system: string;
  prompt: string;
  responseFormat?: string;
  temperature?: number;
  imageHashes?: string[];
}): string {
  const payload = JSON.stringify({
    tenantId: parts.tenantId,
    model: parts.model,
    system: parts.system || '',
    prompt: parts.prompt || '',
    responseFormat: parts.responseFormat || '',
    temperature: parts.temperature ?? null,
    imageHashes: parts.imageHashes || [],
  });
  const digest = crypto.createHash('sha256').update(payload).digest('hex');
  return `${parts.tenantId}:${parts.model}:${digest}`;
}
