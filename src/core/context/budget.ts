// core/budget.ts
// Brain Harness — 컨텍스트 버짓 매니저 및 4단계 점진적 컴팩션 (Context Budget Manager)
// HARNESS.md v2.0 Section 3 규격 준수:
// 1. 토큰 슬롯 계산 (Slot A: 25%, Slot B: 10%, Slot C: 15%, Slot D: 20%, Slot E: 30%)
// 2. 4단계 점진적 컴팩션 (L1: Tool Result Delta, L2: Micro-Summarization, L3: Knowledge Cache Eviction, L4: Emergency Compaction)

import crypto from 'crypto';
import logger from '../../infra/log';
import modelManager from '../../models';
import configManager from '../../infra/config';
import { FlagParser } from '../utils/flag-parser';
import type { Session, ConversationHistoryItem } from 'types';

export interface BudgetConfig {
  defaultContextWindow: number;
  hardwareBudgetRatio: number;
  tierSoftBudgets: {
    tier1: number;
    tier2: number;
    tier3: number;
    default: number;
    local: number;
  };
  compactionThresholds: {
    level1: number;
    level2: number;
    level3: number;
    level4: number;
  };
  limits: {
    l1MinObservationLength: number;
    l2PreserveTurns: number;
    l3FindingsMin: number;
    l3ProcessedAssetsMax: number;
    autoDecayMinLength: number;
    tokenDivisors: {
      cjk: number;
      nonCjk: number;
    };
  };
  slotRatios: {
    static: number;
    anchor: number;
    memory: number;
    knowledge: number;
    history: number;
  };
}

export const DEFAULT_BUDGET_CONFIG: BudgetConfig = {
  defaultContextWindow: 32768,
  hardwareBudgetRatio: 0.8,
  tierSoftBudgets: {
    tier1: 8000,
    tier2: 3500,
    tier3: 2000,
    default: 4000,
    local: 3500,
  },
  compactionThresholds: {
    level1: 100,
    level2: 115,
    level3: 130,
    level4: 150,
  },
  limits: {
    l1MinObservationLength: 200,
    l2PreserveTurns: 3,
    l3FindingsMin: 2,
    l3ProcessedAssetsMax: 10,
    autoDecayMinLength: 250,
    tokenDivisors: {
      cjk: 1.5,
      nonCjk: 4,
    },
  },
  slotRatios: {
    static: 0.25,
    anchor: 0.10,
    memory: 0.15,
    knowledge: 0.20,
    history: 0.30,
  },
};

export interface BudgetSlotsResult {
  slotA_static: number;
  slotB_anchor: number;
  slotC_memory: number;
  slotD_knowledge: number;
  slotE_history: number;
  totalTokens: number;
}

export interface EnforceBudgetOptions {
  history?: ConversationHistoryItem[];
  contextLayer?: any;
  cacheXml?: string;
  iteration?: number;
  softBudget?: number;
  noDecay?: boolean;
  flags?: Record<string, any>;
  [key: string]: any;
}

export interface BudgetEnforceResult {
  compacted: boolean;
  level: number;
  prompt: {
    system: string;
    user: string;
  };
  totalTokens: number;
  targetBudget: number;
}

export class ContextBudgetManager {
  public config: BudgetConfig;

  constructor(customConfig?: Partial<BudgetConfig>) {
    const fromSystemConfig = (configManager as any).get ? (configManager as any).get('budget', {}) : {};
    this.config = {
      ...DEFAULT_BUDGET_CONFIG,
      ...fromSystemConfig,
      ...customConfig,
      tierSoftBudgets: {
        ...DEFAULT_BUDGET_CONFIG.tierSoftBudgets,
        ...(fromSystemConfig.tierSoftBudgets || {}),
        ...(customConfig?.tierSoftBudgets || {}),
      },
      compactionThresholds: {
        ...DEFAULT_BUDGET_CONFIG.compactionThresholds,
        ...(fromSystemConfig.compactionThresholds || {}),
        ...(customConfig?.compactionThresholds || {}),
      },
      limits: {
        ...DEFAULT_BUDGET_CONFIG.limits,
        ...(fromSystemConfig.limits || {}),
        ...(customConfig?.limits || {}),
        tokenDivisors: {
          ...DEFAULT_BUDGET_CONFIG.limits.tokenDivisors,
          ...(fromSystemConfig.limits?.tokenDivisors || {}),
          ...(customConfig?.limits?.tokenDivisors || {}),
        },
      },
      slotRatios: {
        ...DEFAULT_BUDGET_CONFIG.slotRatios,
        ...(fromSystemConfig.slotRatios || {}),
        ...(customConfig?.slotRatios || {}),
      },
    };
  }

  /**
   * 텍스트의 토큰 수를 빠르고 정확하게 추정합니다.
   * (영문/코드 ~4자당 1토큰, CJK/한글 ~1.5자당 1토큰)
   */
  estimateTokens(text: string | any): number {
    if (!text) return 0;
    const str = typeof text === 'string' ? text : JSON.stringify(text);
    if (!str.length) return 0;

    let cjkCount = 0;
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      if (
        (code >= 0x2e80 && code <= 0x9fff) ||
        (code >= 0xac00 && code <= 0xd7af) ||
        (code >= 0x1100 && code <= 0x11ff)
      ) {
        cjkCount++;
      }
    }
    const nonCjkCount = str.length - cjkCount;
    return Math.ceil(
      cjkCount / this.config.limits.tokenDivisors.cjk +
      nonCjkCount / this.config.limits.tokenDivisors.nonCjk
    );
  }

  /**
   * 모델 설정, 티어 메타데이터, 사용자 플래그를 종합하여 적응형 Soft Budget을 결정합니다.
   * (하드코딩된 모델 이름 검사 대신 메타데이터 및 티어 기반 판별)
   */
  resolveSoftBudget(
    modelSettings?: any,
    options: EnforceBudgetOptions = {},
    flags: Record<string, any> = {}
  ): number {
    // 1. 사용자 명시적 플래그 오버라이드 ([budget:5000], --soft-budget 5000 등)
    const flagBudget = flags.budget || flags['soft-budget'] || flags.softbudget;
    if (typeof flagBudget === 'number' && flagBudget > 0) {
      return flagBudget;
    }
    if (typeof flagBudget === 'string' && !isNaN(Number(flagBudget))) {
      return Number(flagBudget);
    }

    // 2. 호출 옵션의 명시적 softBudget
    if (typeof options.softBudget === 'number' && options.softBudget > 0) {
      return options.softBudget;
    }

    // 3. 모델 설정 자체에 정의된 softBudget 속성 존중
    if (typeof modelSettings?.softBudget === 'number' && modelSettings.softBudget > 0) {
      return modelSettings.softBudget;
    }

    // 4. 로컬/경량 오프라인 엔드포인트 판별
    const isLocalEndpoint =
      modelSettings?.endpoint === 'ollama' ||
      modelSettings?.isLocal === true ||
      modelSettings?.provider === 'ollama';

    if (isLocalEndpoint) {
      return this.config.tierSoftBudgets.local;
    }

    // 5. 모델 티어 (tier 1: 플래그십 8,000, tier 2: 표준/경량 3,500, tier 3: 제한적 2,000)
    const tier = modelSettings?.tier;
    if (tier === 1) {
      return this.config.tierSoftBudgets.tier1;
    }
    if (tier === 2) {
      return this.config.tierSoftBudgets.tier2;
    }
    if (tier === 3) {
      return this.config.tierSoftBudgets.tier3;
    }

    return this.config.tierSoftBudgets.default;
  }

  /**
   * 현재 프롬프트 및 슬롯별 토큰 점유율을 분석합니다.
   */
  inspectSlots(
    session: Partial<Session>,
    promptParts: { system?: string; user?: string },
    history: ConversationHistoryItem[] = []
  ): BudgetSlotsResult {
    const slotA = this.estimateTokens(promptParts?.system || '');
    const slotB =
      this.estimateTokens((session.context as any)?.layer?.user_answer || '') +
      this.estimateTokens((session.context as any)?.cache?.taskGoal || '');
    const slotC =
      this.estimateTokens((session.context as any)?.layer?.chat_summary || '') +
      this.estimateTokens((session.context as any)?.layer?.working_memory || '') +
      this.estimateTokens((session.context as any)?.layer?.active_plan || '');
    const slotD =
      this.estimateTokens((session.context as any)?.cache?.findings || '') +
      this.estimateTokens((session.context as any)?.cache?.processedAssets || '');
    const slotE = history.reduce(
      (acc, h) => acc + this.estimateTokens(h.input || '') + this.estimateTokens(h.output || ''),
      0
    );

    const total = slotA + slotB + slotC + slotD + slotE;

    return {
      slotA_static: slotA,
      slotB_anchor: slotB,
      slotC_memory: slotC,
      slotD_knowledge: slotD,
      slotE_history: slotE,
      totalTokens: total,
    };
  }

  /**
   * 토큰 버짓을 검증하고 한도 초과 시 4단계 점진적 컴팩션을 적용합니다.
   * Elastic Context: Soft-Budget 거버넌스 및 과거 도구 관찰값 자동 감쇠(Auto-Decay) 적용
   */
  enforceBudget(
    session: any,
    promptBook: any,
    roleId: string,
    templateId: string,
    userInput: string,
    options: EnforceBudgetOptions = {},
    targetLimitOverride: number | null = null
  ): BudgetEnforceResult {
    // 인라인 태그 및 CLI 플래그 파싱 통합
    const parsedInput = FlagParser.extractTagsAndFlags(userInput);
    const flags = { ...(options.flags || {}), ...parsedInput.flags };

    // 0. 과거 도구 관찰값 자동 시간차 감쇠 (플래그 --no-decay 또는 options.noDecay 시 비활성화)
    const skipDecay = flags['no-decay'] === true || flags.decay === false || options.noDecay === true;
    if (!skipDecay) {
      this.autoDecayObservations(options.history);
    }

    // 타겟 모델 설정 조회 (하드코딩 제거)
    const activeModelId =
      options.modelOverride || session?.context?.model || session?.context?.activeModel ||
      ((modelManager as any).getActiveModelId ? (modelManager as any).getActiveModelId() : null);

    const activeSettings = (modelManager as any).getModelSettings
      ? (modelManager as any).getModelSettings(activeModelId) || {}
      : {};

    const maxWindow = targetLimitOverride || activeSettings.contextWindow || this.config.defaultContextWindow;

    // 동적 Soft Token Budget 결정
    const targetSoftBudget = this.resolveSoftBudget(activeSettings, options, flags);

    // 하드웨어 한도(80%)와 Soft Budget 중 더 엄격한 기준을 타겟으로 채택
    const hardwareLimit = Math.floor(maxWindow * this.config.hardwareBudgetRatio);
    const targetBudget = Math.min(hardwareLimit, targetSoftBudget);

    const activeGuards = options.guards || ['agent'];
    let prompt = promptBook.compose(roleId, templateId, activeGuards, userInput, options);
    let totalTokens = this.estimateTokens(prompt.system) + this.estimateTokens(prompt.user);

    if (totalTokens <= targetBudget) {
      return { compacted: false, level: 0, prompt, totalTokens, targetBudget };
    }

    const excessRatio = (totalTokens / targetBudget) * 100;
    logger.warn(`[ContextBudget] Budget exceeded! Current: ${totalTokens} tokens, Target: ${targetBudget} (Ratio: ${excessRatio.toFixed(1)}%)`);

    let compactedLevel = 0;

    // ── Level 1: Tool Result Delta Offloading (101% ~ 115%) ───────────────
    if (excessRatio > this.config.compactionThresholds.level1) {
      compactedLevel = 1;
      this._applyLevel1Offloading(options.history);
      prompt = promptBook.compose(roleId, templateId, activeGuards, userInput, options);
      totalTokens = this.estimateTokens(prompt.system) + this.estimateTokens(prompt.user);
    }

    // ── Level 2: Sliding Window Micro-Summarization (116% ~ 130%) ──────────
    if (totalTokens > targetBudget && excessRatio >= this.config.compactionThresholds.level2) {
      compactedLevel = 2;
      this._applyLevel2Summarization(options.history);
      prompt = promptBook.compose(roleId, templateId, activeGuards, userInput, options);
      totalTokens = this.estimateTokens(prompt.system) + this.estimateTokens(prompt.user);
    }

    // ── Level 3: Dynamic Knowledge Cache Eviction (131% ~ 150%) ───────────
    if (totalTokens > targetBudget && excessRatio >= this.config.compactionThresholds.level3) {
      compactedLevel = 3;
      this._applyLevel3CacheEviction(session);
      // 캐시 XML 재생성
      const cacheManager = require('../../infra/cache');
      options.cacheXml = cacheManager.buildXmlContext(session);
      prompt = promptBook.compose(roleId, templateId, activeGuards, userInput, options);
      totalTokens = this.estimateTokens(prompt.system) + this.estimateTokens(prompt.user);
    }

    // ── Level 4: Emergency Semantic Compaction (> 150%) ───────────────────
    if (totalTokens > targetBudget) {
      compactedLevel = 4;
      this._applyLevel4Emergency(session, options);
      prompt = promptBook.compose(roleId, templateId, activeGuards, userInput, options);
      totalTokens = this.estimateTokens(prompt.system) + this.estimateTokens(prompt.user);
    }

    logger.info(`[ContextBudget] Compaction completed (Level ${compactedLevel}). Compacted Tokens: ${totalTokens} / ${targetBudget}`);

    return {
      compacted: true,
      level: compactedLevel,
      prompt,
      totalTokens,
      targetBudget,
    };
  }

  /**
   * 토큰 버짓을 검증하고 한도 초과 시 4단계 점진적 컴팩션을 적용합니다 (비동기 LLM 시맨틱 요약 지원).
   */
  async enforceBudgetAsync(
    session: any,
    promptBook: any,
    roleId: string,
    templateId: string,
    userInput: string,
    options: EnforceBudgetOptions = {},
    targetLimitOverride: number | null = null
  ): Promise<BudgetEnforceResult> {
    const parsedInput = FlagParser.extractTagsAndFlags(userInput);
    const flags = { ...(options.flags || {}), ...parsedInput.flags };

    const skipDecay = flags['no-decay'] === true || flags.decay === false || options.noDecay === true;
    if (!skipDecay) {
      this.autoDecayObservations(options.history);
    }

    const activeModelId =
      options.modelOverride || session?.context?.model || session?.context?.activeModel ||
      ((modelManager as any).getActiveModelId ? (modelManager as any).getActiveModelId() : null);

    const activeSettings = (modelManager as any).getModelSettings
      ? (modelManager as any).getModelSettings(activeModelId) || {}
      : {};

    const maxWindow = targetLimitOverride || activeSettings.contextWindow || this.config.defaultContextWindow;
    const targetSoftBudget = this.resolveSoftBudget(activeSettings, options, flags);
    const hardwareLimit = Math.floor(maxWindow * this.config.hardwareBudgetRatio);
    const targetBudget = Math.min(hardwareLimit, targetSoftBudget);

    const activeGuards = options.guards || ['agent'];
    let prompt = promptBook.compose(roleId, templateId, activeGuards, userInput, options);
    let totalTokens = this.estimateTokens(prompt.system) + this.estimateTokens(prompt.user);

    if (totalTokens <= targetBudget) {
      return { compacted: false, level: 0, prompt, totalTokens, targetBudget };
    }

    const excessRatio = (totalTokens / targetBudget) * 100;
    logger.warn(`[ContextBudget] Budget exceeded! Current: ${totalTokens} tokens, Target: ${targetBudget} (Ratio: ${excessRatio.toFixed(1)}%)`);

    let compactedLevel = 0;

    // ── Level 1: Tool Result Delta Offloading (101% ~ 115%) ───────────────
    if (excessRatio > this.config.compactionThresholds.level1) {
      compactedLevel = 1;
      this._applyLevel1Offloading(options.history);
      prompt = promptBook.compose(roleId, templateId, activeGuards, userInput, options);
      totalTokens = this.estimateTokens(prompt.system) + this.estimateTokens(prompt.user);
    }

    // ── Level 2: Sliding Window Micro-Summarization (116% ~ 130%) (LLM 인지 요약) ──
    if (totalTokens > targetBudget && excessRatio >= this.config.compactionThresholds.level2) {
      compactedLevel = 2;
      await this._applyLevel2SummarizationAsync(options.history, activeModelId);
      prompt = promptBook.compose(roleId, templateId, activeGuards, userInput, options);
      totalTokens = this.estimateTokens(prompt.system) + this.estimateTokens(prompt.user);
    }

    // ── Level 3: Dynamic Knowledge Cache Eviction (131% ~ 150%) ───────────
    if (totalTokens > targetBudget && excessRatio >= this.config.compactionThresholds.level3) {
      compactedLevel = 3;
      this._applyLevel3CacheEviction(session);
      const cacheManager = require('../../infra/cache');
      options.cacheXml = cacheManager.buildXmlContext(session);
      prompt = promptBook.compose(roleId, templateId, activeGuards, userInput, options);
      totalTokens = this.estimateTokens(prompt.system) + this.estimateTokens(prompt.user);
    }

    // ── Level 4: Emergency Semantic Compaction (> 150%) ───────────────────
    if (totalTokens > targetBudget) {
      compactedLevel = 4;
      this._applyLevel4Emergency(session, options);
      prompt = promptBook.compose(roleId, templateId, activeGuards, userInput, options);
      totalTokens = this.estimateTokens(prompt.system) + this.estimateTokens(prompt.user);
    }

    logger.info(`[ContextBudget] Compaction completed (Level ${compactedLevel}). Compacted Tokens: ${totalTokens} / ${targetBudget}`);

    return {
      compacted: true,
      level: compactedLevel,
      prompt,
      totalTokens,
      targetBudget,
    };
  }

  /**
   * L1: 히스토리 내의 대용량 툴 출력(raw observation)을 요약 및 참조 해시로 오프로드
   */
  _applyLevel1Offloading(history: ConversationHistoryItem[] = []): void {
    if (!Array.isArray(history)) return;
    for (const h of history) {
      if (typeof h.output === 'string' && h.output.length > this.config.limits.l1MinObservationLength) {
        if (h.output.includes('<tool_observation')) {
          const hash = crypto.createHash('sha1').update(h.output).digest('hex').substring(0, 8);
          h.output = h.output.replace(
            /<tool_observation\b([^>]*)>([\s\S]*?)<\/tool_observation>/gi,
            (_match, attrs, body) => {
              const summaryMatch = body.match(/summary=['"]?([^'">]+)['"]?/i);
              const summary = summaryMatch ? summaryMatch[1] : body.substring(0, 100);
              return `<tool_observation ${attrs} artifact_ref="hash-${hash}">[Delta Offloaded: ${summary}...]</tool_observation>`;
            }
          );
        }
      }
    }
  }

  /**
   * L2: 최근 N턴(기본 3턴)을 제외한 오래된 턴들을 마이크로 요약(1-2문장)으로 병합
   */
  _applyLevel2Summarization(history: ConversationHistoryItem[] = []): void {
    const preserveCount = this.config.limits.l2PreserveTurns;
    if (!Array.isArray(history) || history.length <= preserveCount) return;

    const recentTurns = history.slice(-preserveCount);
    const olderTurns = history.slice(0, -preserveCount);

    const oldSummary = olderTurns
      .map((t) => {
        const inputSnippet = (t.input || '').substring(0, 50).replace(/\n/g, ' ');
        const outputSnippet = (t.output || '').substring(0, 80).replace(/\n/g, ' ');
        return `[Turn ${t.turn || 'past'}]: User asked '${inputSnippet}' -> Result: '${outputSnippet}'`;
      })
      .join('; ');

    history.length = 0;
    history.push({
      turn: 'summary-past' as any,
      input: '[이전 대화 마이크로 요약본]',
      output: `<turn_summary count="${olderTurns.length}">${oldSummary}</turn_summary>`,
    });
    history.push(...recentTurns);
  }

  /**
   * L2 비동기: 최근 N턴을 제외한 오래된 턴들을 LLM을 통해 밀도 높은 시맨틱 요약본으로 압축
   */
  async _applyLevel2SummarizationAsync(
    history: ConversationHistoryItem[] = [],
    modelId?: string
  ): Promise<void> {
    const preserveCount = this.config.limits.l2PreserveTurns;
    if (!Array.isArray(history) || history.length <= preserveCount) return;

    const recentTurns = history.slice(-preserveCount);
    const olderTurns = history.slice(0, -preserveCount);

    const oldTurnTexts = olderTurns
      .map((t) => `Turn ${t.turn || 'past'}: User: ${t.input || ''}\nAssistant: ${t.output || ''}`)
      .join('\n---\n');

    try {
      if (modelManager && typeof (modelManager as any).generate === 'function') {
        const prompt = `Summarize the following past conversation turns into a dense, factual summary (1-2 paragraphs) preserving key technical decisions, user preferences, and intermediate results:\n\n${oldTurnTexts.slice(0, 3000)}`;

        const res = await Promise.race([
          modelManager.generate(prompt, {
            system: 'You are an expert context summarizer. Be extremely factual and concise.',
            modelOverride: modelId,
          }),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Summarization timeout')), 3000)),
        ]);

        const semanticSummary = (res as any)?.text || (typeof res === 'string' ? res : '');
        if (semanticSummary && semanticSummary.trim().length > 10) {
          history.length = 0;
          history.push({
            turn: 'summary-past' as any,
            input: '[이전 대화 시맨틱 요약본]',
            output: `<turn_summary count="${olderTurns.length}">${semanticSummary.trim()}</turn_summary>`,
          });
          history.push(...recentTurns);
          logger.info(`[ContextBudget] Successfully condensed ${olderTurns.length} older turns into semantic micro-summary.`);
          return;
        }
      }
    } catch (err: any) {
      logger.debug(`[ContextBudget] Async LLM summarization notice: ${err.message}. Using deterministic fallback.`);
    }

    // 폴백: 결정론적 마이크로 요약
    this._applyLevel2Summarization(history);
  }

  /**
   * L3: Knowledge Cache 내 오래된 findings 항목 LRU 축출
   */
  _applyLevel3CacheEviction(session: any): void {
    if (!session.context?.cache) return;
    const cache = session.context.cache;

    // findings 항목이 많은 경우 절반 축출
    if (cache.findings && typeof cache.findings === 'object') {
      const keys = Object.keys(cache.findings);
      if (keys.length > this.config.limits.l3FindingsMin) {
        const toEvict = keys.slice(0, Math.ceil(keys.length / 2));
        for (const k of toEvict) {
          delete cache.findings[k];
        }
      }
    }

    // processedAssets 목록 개수 상한선 유지
    if (Array.isArray(cache.processedAssets) && cache.processedAssets.length > this.config.limits.l3ProcessedAssetsMax) {
      cache.processedAssets = cache.processedAssets.slice(-this.config.limits.l3ProcessedAssetsMax);
    }
  }

  /**
   * L4: 비상 긴급 압축 — 히스토리 전체 제거, 핵심 목표 및 작업 메모리만 유지
   */
  _applyLevel4Emergency(session: any, options: EnforceBudgetOptions): void {
    if (Array.isArray(options.history)) {
      options.history.length = 0;
    }
    if (session.context?.cache) {
      session.context.cache.findings = {};
    }
    // 알림 피드백 주입
    if (!session.context.layer) session.context.layer = {};
    session.context.layer.chat_summary = (session.context.layer.chat_summary || '') +
      ' [주의: 컨텍스트 윈도우 초과로 이전 상세 턴이 긴급 정리되었습니다. 핵심 목표를 계속 진행합니다.]';
  }

  /**
   * 과거 도구 관찰값 자동 시간차 감쇠 (Observation Auto-Decay)
   * 직전 턴(최근 1턴)을 제외한 과거 도구 결과의 긴 본문을 1줄 요약으로 자동 치환
   */
  autoDecayObservations(history: ConversationHistoryItem[] = []): void {
    if (!Array.isArray(history) || history.length <= 1) return;
    const olderTurns = history.slice(0, -1);
    for (const h of olderTurns) {
      if (
        typeof h.output === 'string' &&
        h.output.length > this.config.limits.autoDecayMinLength &&
        h.output.includes('<tool_observation')
      ) {
        h.output = h.output.replace(
          /<tool_observation\b([^>]*)>([\s\S]*?)<\/tool_observation>/gi,
          (_match, attrs, body) => {
            const summaryMatch = (attrs + ' ' + body).match(/summary=['"]?([^'">]+)['"]?/i);
            const summary = summaryMatch ? summaryMatch[1] : body.substring(0, 100).replace(/\n/g, ' ');
            return `<tool_observation ${attrs}>[Decayed Observation: ${summary}...]</tool_observation>`;
          }
        );
      }
    }
  }
}

const budgetManager = new ContextBudgetManager();
export default budgetManager;
module.exports = budgetManager;
