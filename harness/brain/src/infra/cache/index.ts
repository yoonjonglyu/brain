// cache/index.ts
import logger from '../log/index.js';
import { escapeXml, safeCDATA, unwrapCDATA } from '../../protocol/parser.js';
import type { Session } from 'types';

export {
  TtlLruCache,
  apiResponseCache,
  buildApiCacheKey,
  type TtlLruCacheOptions,
  type CacheStats,
  type CachedApiResponse,
} from './lru-cache.js';

export interface TaskContextCache {
  taskGoal: string;
  discoveredAssets: string[];
  processedAssets: string[];
  findings: Record<string, string>;
  [key: string]: any;
}

/**
 * @deprecated Working-memory cache superseded by ContextManager (`context.layer`) and `FactLedger`.
 * Retained for backward compatibility with existing protocol/memory tests; new runtime caching should use `TtlLruCache` / `apiResponseCache`.
 */
export class CacheManager {
  /**
   * Initialize and validate the working memory (cache) area for a session object.
   */
  initCache(session: Session): TaskContextCache {
    if (!session.context) {
      session.context = {};
    }

    let ctx: TaskContextCache = session.context.cache || session.context.taskContext;

    if (!ctx || typeof ctx !== 'object') {
      ctx = {
        taskGoal: '',
        discoveredAssets: [],
        processedAssets: [],
        findings: {},
      };
      logger.debug(`[CacheManager] Initialized working memory for session: ${session.sessionId}`);
    } else {
      if (!Array.isArray(ctx.discoveredAssets)) {
        ctx.discoveredAssets = (ctx.discoveredAssets as any) instanceof Set
          ? Array.from(ctx.discoveredAssets as any)
          : Object.keys(ctx.discoveredAssets || {});
      }
      if (!Array.isArray(ctx.processedAssets)) {
        ctx.processedAssets = (ctx.processedAssets as any) instanceof Set
          ? Array.from(ctx.processedAssets as any)
          : Object.keys(ctx.processedAssets || {});
      }
      if (!ctx.findings || typeof ctx.findings !== 'object' || (ctx.findings as any) instanceof Map) {
        ctx.findings = (ctx.findings as any) instanceof Map
          ? Object.fromEntries(ctx.findings as any)
          : {};
      }
      if (typeof ctx.taskGoal !== 'string') {
        ctx.taskGoal = '';
      }
    }

    // Bidirectional sync as a single source of truth
    session.context.cache = ctx;
    session.context.taskContext = ctx;

    return ctx;
  }

  /**
   * Reset the cache (called when starting a new task or on /clear).
   */
  clearCache(session: Session): void {
    if (session.context) {
      const emptyCache: TaskContextCache = {
        taskGoal: '',
        discoveredAssets: [],
        processedAssets: [],
        findings: {},
      };
      session.context.cache = emptyCache;
      session.context.taskContext = emptyCache;
    }
  }

  /**
   * Build current cache state into XML format for injection into LLM prompts.
   */
  buildXmlContext(session: Session): string {
    const ctx = this.initCache(session);
    if (
      !ctx.taskGoal &&
      ctx.discoveredAssets.length === 0 &&
      ctx.processedAssets.length === 0 &&
      Object.keys(ctx.findings).length === 0
    ) {
      return '';
    }

    const lines = ['<knowledge_cache>'];
    if (ctx.taskGoal) {
      lines.push(`  <task_goal>${escapeXml(ctx.taskGoal)}</task_goal>`);
    }

    if (ctx.discoveredAssets.length > 0) {
      lines.push('  <discovered_assets>');
      ctx.discoveredAssets.forEach((asset: string) => {
        lines.push(`    <asset>${escapeXml(asset)}</asset>`);
      });
      lines.push('  </discovered_assets>');
    }

    if (ctx.processedAssets.length > 0) {
      lines.push('  <processed_assets>');
      ctx.processedAssets.forEach((asset: string) => {
        lines.push(`    <asset>${escapeXml(asset)}</asset>`);
      });
      lines.push('  </processed_assets>');
    }

    const findingEntries = Object.entries(ctx.findings);
    if (findingEntries.length > 0) {
      lines.push('  <findings>');
      findingEntries.forEach(([key, val]) => {
        lines.push(`    <finding asset="${escapeXml(key)}">${safeCDATA(val)}</finding>`);
      });
      lines.push('  </findings>');
    }

    lines.push('</knowledge_cache>');
    return lines.join('\n');
  }

  /**
   * Parse model output (<task_goal>, <discovered_assets>, <cache_update>) to synchronize session cache.
   */
  updateCacheFromOutput(session: Session, modelOutput: string): void {
    if (!modelOutput || typeof modelOutput !== 'string') return;
    const ctx = this.initCache(session);

    try {
      // 1. Task goal
      const goalMatch = modelOutput.match(/<task_goal>([\s\S]*?)<\/task_goal>/i);
      if (goalMatch && unwrapCDATA(goalMatch[1])) {
        ctx.taskGoal = unwrapCDATA(goalMatch[1]);
      }

      // 2. Discovered assets
      const discoveredMatch = modelOutput.match(/<discovered_assets>([\s\S]*?)<\/discovered_assets>/i);
      if (discoveredMatch) {
        const assets = unwrapCDATA(discoveredMatch[1]).split(',').map((a: string) => a.trim()).filter(Boolean);
        assets.forEach((asset: string) => {
          if (!ctx.discoveredAssets.includes(asset)) {
            ctx.discoveredAssets.push(asset);
            logger.debug(`[CacheManager] Asset discovered: ${asset}`);
          }
        });
      }

      // 3. Per-asset processing status and findings summary
      const summaryRegex = /<cache_update\s+asset="([^"]+)">([\s\S]*?)<\/cache_update>/gi;
      let match: RegExpExecArray | null;
      while ((match = summaryRegex.exec(modelOutput)) !== null) {
        const assetName = match[1].trim();
        const assetFinding = unwrapCDATA(match[2]);

        ctx.findings[assetName] = assetFinding;
        if (!ctx.processedAssets.includes(assetName)) {
          ctx.processedAssets.push(assetName);
          logger.info(`[CacheManager] Asset processed: ${assetName}`);
        }
      }
    } catch (error: any) {
      logger.error(`[CacheManager Failure] Error updating cache from output: ${error.message}`);
    }
  }

  /**
   * Verify whether the final objective is complete.
   */
  verifyCompleteness(session: Session): { success: boolean; missing: string[] } {
    const ctx = this.initCache(session);
    const missing = ctx.discoveredAssets.filter((asset: string) => !ctx.processedAssets.includes(asset));
    return {
      success: missing.length === 0,
      missing,
    };
  }
}

const defaultCacheManager = new CacheManager();
export default defaultCacheManager;
