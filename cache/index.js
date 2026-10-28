const logger = require('../log');
const { escapeXml, safeCDATA } = require('../protocol/parser');

/**
 * CacheManager manages working memory, asset tracking, and findings cache.
 * All data structures are strictly JSON-serializable (Arrays and plain Objects)
 * to ensure persistent storage without corruption during JSON.stringify/JSON.parse.
 */
class CacheManager {
  /**
   * 세션 객체를 받아 워킹 메모리(캐시) 영역을 초기화 및 검증합니다.
   * @param {Object} session - 하네스 세션 객체
   * @returns {Object} taskContext
   */
  initCache(session) {
    if (!session.context) {
      session.context = {};
    }

    let ctx = session.context.cache || session.context.taskContext;

    // 만약 기존 캐시가 없거나, 이전 버전(Set/Map)으로 인해 손상된 경우 안전하게 복구
    if (!ctx || typeof ctx !== 'object') {
      ctx = {
        taskGoal: '',
        discoveredAssets: [],
        processedAssets: [],
        findings: {},
      };
      logger.debug(`[CacheManager] Initialized working memory for session: ${session.sessionId}`);
    } else {
      // Set/Map 복구 방어 코드
      if (!Array.isArray(ctx.discoveredAssets)) {
        ctx.discoveredAssets = ctx.discoveredAssets instanceof Set
          ? Array.from(ctx.discoveredAssets)
          : Object.keys(ctx.discoveredAssets || {});
      }
      if (!Array.isArray(ctx.processedAssets)) {
        ctx.processedAssets = ctx.processedAssets instanceof Set
          ? Array.from(ctx.processedAssets)
          : Object.keys(ctx.processedAssets || {});
      }
      if (!ctx.findings || typeof ctx.findings !== 'object' || ctx.findings instanceof Map) {
        ctx.findings = ctx.findings instanceof Map
          ? Object.fromEntries(ctx.findings)
          : {};
      }
      if (typeof ctx.taskGoal !== 'string') {
        ctx.taskGoal = '';
      }
    }

    // 단일 진실 소스로 양방향 동기화
    session.context.cache = ctx;
    session.context.taskContext = ctx;

    return ctx;
  }

  /**
   * 캐시를 초기화합니다 (새 작업 시작 시 또는 /clear 시 호출).
   * @param {Object} session
   */
  clearCache(session) {
    if (session.context) {
      session.context.taskContext = {
        taskGoal: '',
        discoveredAssets: [],
        processedAssets: [],
        findings: {},
      };
    }
  }

  /**
   * 현재 캐시 상태를 LLM 프롬프트에 주입할 XML 포맷으로 빌드합니다.
   * @param {Object} session - 하네스 세션 객체
   * @returns {string} XML 문자열
   */
  buildXmlContext(session) {
    const ctx = this.initCache(session);
    if (!ctx.taskGoal && ctx.discoveredAssets.length === 0 && Object.keys(ctx.findings).length === 0) {
      return '';
    }

    const lines = ['<knowledge_cache>'];
    if (ctx.taskGoal) {
      lines.push(`  <task_goal>${escapeXml(ctx.taskGoal)}</task_goal>`);
    }

    if (ctx.discoveredAssets.length > 0) {
      lines.push('  <discovered_assets>');
      ctx.discoveredAssets.forEach((asset) => {
        lines.push(`    <asset>${escapeXml(asset)}</asset>`);
      });
      lines.push('  </discovered_assets>');
    }

    if (ctx.processedAssets.length > 0) {
      lines.push('  <processed_assets>');
      ctx.processedAssets.forEach((asset) => {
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
   * 모델의 출력물(<task_goal>, <discovered_assets>, <cache_update>)을 파싱하여 세션 캐시를 동기화합니다.
   * @param {Object} session - 하네스 세션 객체
   * @param {string} modelOutput - LLM 응답 텍스트
   */
  updateCacheFromOutput(session, modelOutput) {
    if (!modelOutput || typeof modelOutput !== 'string') return;
    const ctx = this.initCache(session);

    try {
      // 1. 목표 과제
      const goalMatch = modelOutput.match(/<task_goal>([\s\S]*?)<\/task_goal>/i);
      if (goalMatch && goalMatch[1].trim()) {
        ctx.taskGoal = goalMatch[1].trim();
      }

      // 2. 발견된 자산
      const discoveredMatch = modelOutput.match(/<discovered_assets>([\s\S]*?)<\/discovered_assets>/i);
      if (discoveredMatch) {
        const assets = discoveredMatch[1].split(',').map((a) => a.trim()).filter(Boolean);
        assets.forEach((asset) => {
          if (!ctx.discoveredAssets.includes(asset)) {
            ctx.discoveredAssets.push(asset);
            logger.debug(`[CacheManager] Asset discovered: ${asset}`);
          }
        });
      }

      // 3. 자산별 처리 상태 및 분석 결과 요약
      const summaryRegex = /<cache_update\s+asset="([^"]+)">([\s\S]*?)<\/cache_update>/gi;
      let match;
      while ((match = summaryRegex.exec(modelOutput)) !== null) {
        const assetName = match[1].trim();
        const assetFinding = match[2].trim();

        ctx.findings[assetName] = assetFinding;
        if (!ctx.processedAssets.includes(assetName)) {
          ctx.processedAssets.push(assetName);
          logger.info(`[CacheManager] Asset processed: ${assetName}`);
        }
      }
    } catch (error) {
      logger.error(`[CacheManager Failure] Error updating cache from output: ${error.message}`);
    }
  }

  /**
   * 최종 목적 달성 여부를 검증합니다.
   * @param {Object} session
   * @returns {{ success: boolean, missing: string[] }}
   */
  verifyCompleteness(session) {
    const ctx = this.initCache(session);
    const missing = ctx.discoveredAssets.filter((asset) => !ctx.processedAssets.includes(asset));
    return {
      success: missing.length === 0,
      missing,
    };
  }
}

module.exports = new CacheManager();