// src/core/intent/intent-dictionary.ts
// Persistent Semantic Dictionary for Deterministic Key-Value Matching & Autonomous Self-Learning

import path from 'path';
import fs from 'fs';
import Database from 'better-sqlite3';
import { createSqliteDatabase, safeCloseDatabase } from '../../infra/sqlite.js';
import PATHS from '../../infra/paths.js';
import logger from '../../infra/log/index.js';
import type {
  DictionaryCategory,
  DictionaryEntry,
  MatchResult,
  MultiMatchResult,
  SemanticLearnResult,
} from './types.js';
import { INITIAL_INTENT_SEEDS } from '../seeds/index.js';

const INITIAL_SEEDS = INITIAL_INTENT_SEEDS;

export class IntentDictionary {
  private _db: Database.Database | null = null;
  private _customDbPath?: string;
  // In-memory lookup tables for instant 0ms Tier 1 checks
  // category -> list of { keyword, targetKey, source, confidence }
  private _cache: Map<string, Array<{ keyword: string; targetKey: string; source: string; confidence: number }>> = new Map();

  constructor(customDbPath?: string) {
    if (customDbPath) {
      this._customDbPath = customDbPath;
    }
    this.reload();
  }

  get dbPath(): string {
    return this._customDbPath || PATHS.semanticDictionary;
  }

  set dbPath(customPath: string) {
    if (this._db) {
      safeCloseDatabase(this._db, 'IntentDictionary');
      this._db = null;
    }
    this._customDbPath = customPath;
    this.reload();
  }

  private get db(): Database.Database {
    if (!this._db) {
      const dir = path.dirname(this.dbPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      this._db = createSqliteDatabase(this.dbPath);
      this._db.exec(`
        CREATE TABLE IF NOT EXISTS semantic_dictionary (
          category TEXT NOT NULL,
          target_key TEXT NOT NULL,
          keyword TEXT NOT NULL,
          confidence REAL DEFAULT 1.0,
          source TEXT DEFAULT 'seed',
          created_at TEXT NOT NULL,
          PRIMARY KEY (category, keyword)
        );
        CREATE INDEX IF NOT EXISTS idx_dict_category ON semantic_dictionary(category);
        CREATE INDEX IF NOT EXISTS idx_dict_target ON semantic_dictionary(category, target_key);
      `);
    }
    return this._db;
  }

  /**
   * Loads the in-memory cache from DB and reconciles seed entries with current INITIAL_SEEDS
   * while preserving all user-configured and LLM-learned rows (source != 'seed').
   */
  public reload(): void {
    this._cache.clear();
    this._syncInitialData();
    this._loadCache();
  }

  /**
   * Synchronize seed rows (source = 'seed') with INITIAL_SEEDS so stale seed keywords removed in updates are purged
   */
  private _syncInitialData(): void {
    const insert = this.db.prepare(`
      INSERT OR IGNORE INTO semantic_dictionary (category, target_key, keyword, confidence, source, created_at)
      VALUES (?, ?, ?, ?, 'seed', ?)
    `);
    const delSeed = this.db.prepare(`
      DELETE FROM semantic_dictionary
      WHERE category = ? AND target_key = ? AND keyword = ? AND source = 'seed'
    `);

    const expectedSeedTuples = new Set<string>();
    for (const [category, targetMap] of Object.entries(INITIAL_SEEDS)) {
      for (const [targetKey, keywords] of Object.entries(targetMap)) {
        for (const kw of keywords) {
          expectedSeedTuples.add(`${category}\0${targetKey}\0${kw.toLowerCase().trim()}`);
        }
      }
    }

    const now = new Date().toISOString();
    const syncTx = this.db.transaction(() => {
      const existingSeeds = this.db
        .prepare("SELECT category, target_key, keyword FROM semantic_dictionary WHERE source = 'seed'")
        .all() as Array<{ category: string; target_key: string; keyword: string }>;

      for (const row of existingSeeds) {
        const key = `${row.category}\0${row.target_key}\0${String(row.keyword || '').toLowerCase()}`;
        if (!expectedSeedTuples.has(key)) {
          delSeed.run(row.category, row.target_key, row.keyword);
        }
      }

      for (const [category, targetMap] of Object.entries(INITIAL_SEEDS)) {
        for (const [targetKey, keywords] of Object.entries(targetMap)) {
          for (const kw of keywords) {
            insert.run(category, targetKey, kw.toLowerCase().trim(), 1.0, now);
          }
        }
      }
    });

    try {
      syncTx();
    } catch (err: any) {
      logger.debug('[IntentDictionary] Seed sync notice:', err);
    }
  }

  private _loadCache(): void {
    try {
      const rows = this.db.prepare(`
        SELECT category, target_key, keyword, confidence, source
        FROM semantic_dictionary
      `).all() as Array<{ category: string; target_key: string; keyword: string; confidence: number; source: string }>;

      for (const row of rows) {
        if (!this._cache.has(row.category)) {
          this._cache.set(row.category, []);
        }
        this._cache.get(row.category)!.push({
          keyword: row.keyword.toLowerCase(),
          targetKey: row.target_key,
          confidence: row.confidence || 1.0,
          source: row.source || 'seed',
        });
      }

      // Sort by descending keyword length so longer keywords match first (e.g. '3d asset' > '3d')
      for (const [, list] of this._cache.entries()) {
        list.sort((a, b) => b.keyword.length - a.keyword.length);
      }
    } catch (err: any) {
      logger.debug('[IntentDictionary] Failed to load cache:', err);
    }
  }

  private _matchesKeyword(lowerText: string, keyword: string): boolean {
    if (!keyword) return false;
    if (/^[a-z0-9_-]+$/.test(keyword)) {
      const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`(?<![a-z0-9_])${escaped}(?![a-z0-9_])`).test(lowerText);
    }
    return lowerText.includes(keyword);
  }

  /**
   * 0ms deterministic dictionary lookup (single best match)
   */
  public lookup(category: DictionaryCategory | string, text: string): MatchResult {
    if (!text || typeof text !== 'string') {
      return { matched: false, targetKey: null, matchedKeyword: null, confidence: 0 };
    }

    const lower = text.toLowerCase().trim();
    const entries = this._cache.get(category) || [];

    for (const entry of entries) {
      if (this._matchesKeyword(lower, entry.keyword)) {
        return {
          matched: true,
          targetKey: entry.targetKey,
          matchedKeyword: entry.keyword,
          source: entry.source as any,
          confidence: entry.confidence,
        };
      }
    }

    return { matched: false, targetKey: null, matchedKeyword: null, confidence: 0 };
  }

  /**
   * 0ms deterministic dictionary multi-lookup (e.g., detecting multiple skill tools included in a query)
   */
  public lookupMultiple(category: DictionaryCategory | string, text: string): MultiMatchResult {
    if (!text || typeof text !== 'string') {
      return { matched: false, targetKeys: [], matches: [] };
    }

    const lower = text.toLowerCase().trim();
    const entries = this._cache.get(category) || [];
    const matchedKeys = new Set<string>();
    const matches: MultiMatchResult['matches'] = [];

    for (const entry of entries) {
      if (this._matchesKeyword(lower, entry.keyword)) {
        if (!matchedKeys.has(entry.targetKey)) {
          matchedKeys.add(entry.targetKey);
          matches.push({
            targetKey: entry.targetKey,
            keyword: entry.keyword,
            confidence: entry.confidence,
            source: entry.source,
          });
        }
      }
    }

    return {
      matched: matches.length > 0,
      targetKeys: Array.from(matchedKeys),
      matches,
    };
  }

  /**
   * Learn a new keyword or update a variant/synonym of an existing key-value pair
   */
  public learnOrUpdate(
    category: DictionaryCategory | string,
    targetKey: string,
    keyword: string,
    confidence: number = 0.9,
    source: 'learned' | 'user' = 'learned'
  ): SemanticLearnResult {
    const cleanKey = targetKey.trim();
    const cleanKw = keyword.toLowerCase().trim();
    if (!cleanKey || !cleanKw) {
      throw new Error('targetKey and keyword must not be empty.');
    }

    const knownKeys = this.listKeys(category);
    const isVariant = knownKeys.includes(cleanKey);
    const isNewKey = !isVariant;

    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT OR REPLACE INTO semantic_dictionary (category, target_key, keyword, confidence, source, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(category, cleanKey, cleanKw, confidence, source, now);

    // Refresh in-memory cache
    if (!this._cache.has(category)) {
      this._cache.set(category, []);
    }
    const list = this._cache.get(category)!;
    const existingIdx = list.findIndex((e) => e.keyword === cleanKw);
    if (existingIdx >= 0) {
      list[existingIdx] = {
        keyword: cleanKw,
        targetKey: cleanKey,
        confidence,
        source,
      };
    } else {
      list.push({
        keyword: cleanKw,
        targetKey: cleanKey,
        confidence,
        source,
      });
      list.sort((a, b) => b.keyword.length - a.keyword.length);
    }

    logger.info(
      `[IntentDictionary] ${isVariant ? 'Updated variant' : 'Learned new key'} [${cleanKey}] ➔ keyword "${cleanKw}" (${category})`
    );

    return {
      category,
      targetKey: cleanKey,
      keyword: cleanKw,
      isVariant,
      isNewKey,
    };
  }

  /**
   * Returns all targetKeys registered in the given category
   */
  public listKeys(category: DictionaryCategory | string): string[] {
    const entries = this._cache.get(category) || [];
    return Array.from(new Set(entries.map((e) => e.targetKey)));
  }

  /**
   * Returns all registered dictionary categories.
   */
  public listCategories(): string[] {
    return Array.from(this._cache.keys()).sort();
  }

  /**
   * Returns key-value entry counts and source breakdown for a category.
   */
  public getCategoryStats(category: DictionaryCategory | string): {
    category: string;
    totalEntries: number;
    keys: string[];
    bySource: Record<string, number>;
    entriesByKey: Record<string, Array<{ keyword: string; source: string; confidence: number }>>;
  } {
    const entries = this._cache.get(category) || [];
    const bySource: Record<string, number> = {};
    const entriesByKey: Record<string, Array<{ keyword: string; source: string; confidence: number }>> = {};
    for (const e of entries) {
      bySource[e.source] = (bySource[e.source] || 0) + 1;
      if (!entriesByKey[e.targetKey]) entriesByKey[e.targetKey] = [];
      entriesByKey[e.targetKey].push({ keyword: e.keyword, source: e.source, confidence: e.confidence });
    }
    return {
      category: String(category),
      totalEntries: entries.length,
      keys: Object.keys(entriesByKey).sort(),
      bySource,
      entriesByKey,
    };
  }

  /**
   * Returns all keywords mapped to a specific targetKey
   */
  public getKeywordsForKey(category: DictionaryCategory | string, targetKey: string): string[] {
    const entries = this._cache.get(category) || [];
    return entries.filter((e) => e.targetKey === targetKey).map((e) => e.keyword);
  }

  public close(): void {
    if (this._db) {
      safeCloseDatabase(this._db, 'IntentDictionary');
      this._db = null;
    }
  }
}

import { registerTaskClassifierHooks } from '../../models/runtime-hooks.js';

export const intentDictionary = new IntentDictionary();
registerTaskClassifierHooks({
  lookupIntent: (category, text) => intentDictionary.lookup(category, text),
});

export default intentDictionary;
