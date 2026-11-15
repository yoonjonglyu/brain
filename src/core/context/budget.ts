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
import tokenEstimator, { TokenEstimator } from './budget/token-estimator';
import slotInspector, { SlotInspector } from './budget/slot-inspector';
import type { Session, ConversationHistoryItem } from 'types';
import type { PromptBook } from '../../prompts';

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
  private static instance: ContextBudgetManager | null = null;

  public static getInstance(config?: Partial<BudgetConfig>): ContextBudgetManager {
    if (!ContextBudgetManager.instance) {
      ContextBudgetManager.instance = new ContextBudgetManager(config);
    }
    return ContextBudgetManager.instance;
  }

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
   * 텍스트의 토큰 수를 빠르고 정확하게 추정합니다 (TokenEstimator 위임).
   */
  estimateTokens(text: string | any): number {
    return tokenEstimator.estimateTokens(text);
  }

  /**
   * 모델 설정, 티어 메타데이터, 사용자 플래그를 종합하여 적응형 Soft Budget을 결정합니다 (SlotInspector 위임).
   */
  resolveSoftBudget(
    modelSettings?: any,
    options: EnforceBudgetOptions = {},
    flags: Record<string, any> = {}
  ): number {
    return slotInspector.resolveSoftBudget({
      modelSettings,
      options,
      flags,
      tierSoftBudgets: this.config.tierSoftBudgets,
    });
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
    session: Session,
    promptBook: PromptBook | any,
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

    // ── Level 1: Tool Result Delta Offloading (> 100%) ───────────────────
    if (totalTokens > targetBudget) {
      compactedLevel = 1;
      this._applyLevel1Offloading(options.history);
      prompt = promptBook.compose(roleId, templateId, activeGuards, userInput, options);
      totalTokens = this.estimateTokens(prompt.system) + this.estimateTokens(prompt.user);
    }

    // ── Level 2: Sliding Window Micro-Summarization (L1 이후에도 초과 시) ──
    if (totalTokens > targetBudget) {
      compactedLevel = 2;
      this._applyLevel2Summarization(options.history, session);
      prompt = promptBook.compose(roleId, templateId, activeGuards, userInput, options);
      totalTokens = this.estimateTokens(prompt.system) + this.estimateTokens(prompt.user);
    }

    // ── Level 3: Dynamic Knowledge Cache Eviction (L2 이후에도 초과 시) ────
    if (totalTokens > targetBudget) {
      compactedLevel = 3;
      this._applyLevel3CacheEviction(session);
      // 캐시 XML 재생성
      const cacheManager = require('../../infra/cache');
      options.cacheXml = cacheManager.buildXmlContext(session);
      if (typeof options.longTermMemoryXml === 'string' && options.longTermMemoryXml.length > 800) {
        options.longTermMemoryXml = this._truncateLongTermMemoryXml(options.longTermMemoryXml, 800);
      }
      prompt = promptBook.compose(roleId, templateId, activeGuards, userInput, options);
      totalTokens = this.estimateTokens(prompt.system) + this.estimateTokens(prompt.user);
    }

    // ── Level 4: Emergency Semantic Compaction (L3 이후에도 초과 시 최후 수단) ─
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
    session: Session,
    promptBook: PromptBook | any,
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

    // ── Level 1: Tool Result Delta Offloading (> 100%) ───────────────────
    if (totalTokens > targetBudget) {
      compactedLevel = 1;
      this._applyLevel1Offloading(options.history);
      prompt = promptBook.compose(roleId, templateId, activeGuards, userInput, options);
      totalTokens = this.estimateTokens(prompt.system) + this.estimateTokens(prompt.user);
    }

    // ── Level 2: Sliding Window Micro-Summarization (L1 이후에도 초과 시, LLM 인지 요약) ──
    if (totalTokens > targetBudget) {
      compactedLevel = 2;
      await this._applyLevel2SummarizationAsync(options.history, activeModelId, session);
      prompt = promptBook.compose(roleId, templateId, activeGuards, userInput, options);
      totalTokens = this.estimateTokens(prompt.system) + this.estimateTokens(prompt.user);
    }

    // ── Level 3: Dynamic Knowledge Cache Eviction (L2 이후에도 초과 시) ────
    if (totalTokens > targetBudget) {
      compactedLevel = 3;
      this._applyLevel3CacheEviction(session);
      const cacheManager = require('../../infra/cache');
      options.cacheXml = cacheManager.buildXmlContext(session);
      if (typeof options.longTermMemoryXml === 'string' && options.longTermMemoryXml.length > 800) {
        options.longTermMemoryXml = this._truncateLongTermMemoryXml(options.longTermMemoryXml, 800);
      }
      prompt = promptBook.compose(roleId, templateId, activeGuards, userInput, options);
      totalTokens = this.estimateTokens(prompt.system) + this.estimateTokens(prompt.user);
    }

    // ── Level 4: Emergency Semantic Compaction (L3 이후에도 초과 시 최후 수단) ─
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
            (match, attrs, body) => {
              const trimmedBody = (body || '').trim();
              if (
                trimmedBody.startsWith('[Delta Offloaded:') ||
                trimmedBody.startsWith('[Decayed Observation:') ||
                String(attrs).includes('artifact_ref=')
              ) {
                return match;
              }
              const attrSummaryMatch = String(attrs || '').match(/summary=['"]([^'"]+)['"]/i);
              const bodySummaryMatch = String(body || '').match(/summary=['"]?([^'">\n]+)['"]?/i);
              const rawSummary = attrSummaryMatch
                ? attrSummaryMatch[1]
                : bodySummaryMatch
                  ? bodySummaryMatch[1]
                  : trimmedBody.substring(0, 100);
              const cleanSummary = rawSummary.replace(/[\r\n<>]+/g, ' ').trim();
              return `<tool_observation ${attrs} artifact_ref="hash-${hash}">[Delta Offloaded: ${cleanSummary}...]</tool_observation>`;
            }
          );
        }
      }
    }
  }

  /**
   * L2: 최근 N턴(기본 3턴, 히스토리가 짧을 경우 동적 축소)을 제외한 오래된 턴들을 마이크로 요약으로 병합
   */
  _applyLevel2Summarization(history: ConversationHistoryItem[] = [], session?: Session): void {
    if (!Array.isArray(history) || history.length === 0) return;

    // 단일 거대 턴만 존재하는데 예산 초과가 발생한 경우 본문 중간 생략 압축
    if (history.length === 1) {
      const onlyTurn = history[0];
      if (typeof onlyTurn.output === 'string' && onlyTurn.output.length > 600) {
        onlyTurn.output =
          onlyTurn.output.slice(0, 320) +
          '\n...[중간 상세 출력 압축됨]...\n' +
          onlyTurn.output.slice(-200);
      }
      return;
    }

    const defaultPreserve = this.config.limits.l2PreserveTurns;
    const effectivePreserve =
      history.length > defaultPreserve ? defaultPreserve : Math.max(1, history.length - 1);

    const recentTurns = history.slice(-effectivePreserve);
    const olderTurns = history.slice(0, -effectivePreserve);

    const oldSummary = olderTurns
      .map((t) => {
        const inputSnippet = (t.input || '').substring(0, 50).replace(/\s+/g, ' ').trim();
        const outputSnippet = (t.output || '').substring(0, 80).replace(/\s+/g, ' ').trim();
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

    if (session?.context) {
      if (!session.context.layer) session.context.layer = {};
      this._mergeIntoChatSummary(session, oldSummary);
    }
  }

  /**
   * L2 비동기: 최근 N턴을 제외한 오래된 턴들을 LLM을 통해 밀도 높은 시맨틱 요약본으로 압축
   */
  async _applyLevel2SummarizationAsync(
    history: ConversationHistoryItem[] = [],
    modelId?: string,
    session?: Session
  ): Promise<void> {
    if (!Array.isArray(history) || history.length === 0) return;

    if (history.length === 1) {
      this._applyLevel2Summarization(history, session);
      return;
    }

    const defaultPreserve = this.config.limits.l2PreserveTurns;
    const effectivePreserve =
      history.length > defaultPreserve ? defaultPreserve : Math.max(1, history.length - 1);

    const recentTurns = history.slice(-effectivePreserve);
    const olderTurns = history.slice(0, -effectivePreserve);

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
          const cleanSemantic = semanticSummary.trim();
          history.length = 0;
          history.push({
            turn: 'summary-past' as any,
            input: '[이전 대화 시맨틱 요약본]',
            output: `<turn_summary count="${olderTurns.length}">${cleanSemantic}</turn_summary>`,
          });
          history.push(...recentTurns);
          if (session?.context) {
            if (!session.context.layer) session.context.layer = {};
            this._mergeIntoChatSummary(session, cleanSemantic);
          }
          logger.info(`[ContextBudget] Successfully condensed ${olderTurns.length} older turns into semantic micro-summary.`);
          return;
        }
      }
    } catch (err: any) {
      logger.debug(`[ContextBudget] Async LLM summarization notice: ${err.message}. Using deterministic fallback.`);
    }

    // 폴백: 결정론적 마이크로 요약
    this._applyLevel2Summarization(history, session);
  }

  /**
   * L3: Knowledge Cache 내 오래된 findings 항목 LRU 축출
   */
  _applyLevel3CacheEviction(session: any): void {
    if (!session?.context?.cache) return;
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
   * L4: 비상 긴급 압축 — 히스토리 전체 제거, 직전 핵심 맥락 요약 보존 및 중복 알림 방지
   */
  _applyLevel4Emergency(session: any, options: EnforceBudgetOptions): void {
    if (!session.context) session.context = {};
    if (!session.context.layer) session.context.layer = {};

    // 히스토리 비우기 전에 가장 최근 턴의 핵심 맥락 1줄 보존
    if (Array.isArray(options.history) && options.history.length > 0) {
      const lastTurn = options.history[options.history.length - 1];
      if (lastTurn && lastTurn.turn !== ('summary-past' as any)) {
        const inSnip = String(lastTurn.input || '').replace(/\s+/g, ' ').trim().slice(0, 60);
        const outSnip = String(lastTurn.output || '').replace(/\s+/g, ' ').trim().slice(0, 90);
        if (inSnip || outSnip) {
          this._mergeIntoChatSummary(session, `[Turn ${lastTurn.turn || 'last'}] Q: ${inSnip} -> A: ${outSnip}`);
        }
      }
      options.history.length = 0;
    }

    if (session.context?.cache) {
      session.context.cache.findings = {};
    }

    // 알림 피드백 주입 (중복 누적 방지 및 길이 상한 적용)
    const emergencyNotice = '[주의: 컨텍스트 윈도우 초과로 이전 상세 턴이 긴급 정리되었습니다. 핵심 목표를 계속 진행합니다.]';
    const currentSummary = String(session.context.layer.chat_summary || '').trim();
    if (!currentSummary.includes('컨텍스트 윈도우 초과로 이전 상세 턴이 긴급 정리되었습니다')) {
      session.context.layer.chat_summary = currentSummary
        ? `${currentSummary.slice(-600)} ${emergencyNotice}`
        : emergencyNotice;
    } else if (currentSummary.length > 750) {
      session.context.layer.chat_summary = `${currentSummary.replace(emergencyNotice, '').trim().slice(-550)} ${emergencyNotice}`;
    }
  }

  /**
   * 과거 도구 관찰값 자동 시간차 감쇠 (Observation Auto-Decay)
   * 직전 턴(최근 1턴)을 제외한 과거 도구 결과의 긴 본문을 1줄 요약으로 자동 치환 (멱등성 보장)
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
          (match, attrs, body) => {
            const trimmedBody = (body || '').trim();
            if (
              trimmedBody.startsWith('[Decayed Observation:') ||
              trimmedBody.startsWith('[Delta Offloaded:')
            ) {
              return match;
            }
            const attrSummaryMatch = String(attrs || '').match(/summary=['"]([^'"]+)['"]/i);
            const bodySummaryMatch = String(body || '').match(/summary=['"]?([^'">\n]+)['"]?/i);
            const rawSummary = attrSummaryMatch
              ? attrSummaryMatch[1]
              : bodySummaryMatch
                ? bodySummaryMatch[1]
                : trimmedBody.substring(0, 100);
            const cleanSummary = rawSummary.replace(/[\r\n<>]+/g, ' ').trim();
            return `<tool_observation ${attrs}>[Decayed Observation: ${cleanSummary}...]</tool_observation>`;
          }
        );
      }
    }
  }

  /**
   * chat_summary 병합 헬퍼 — 중복 라인 제거 및 최대 길이(750자) 상한 유지
   */
  private _mergeIntoChatSummary(session: any, newSnippet: string): void {
    if (!session?.context || !newSnippet) return;
    if (!session.context.layer) session.context.layer = {};
    const existing = String(session.context.layer.chat_summary || '').trim();
    if (existing.includes(newSnippet)) return;

    const lines = existing
      ? existing.split('\n').map((l) => l.trim()).filter(Boolean)
      : [];
    lines.push(newSnippet.trim());

    let merged = lines.slice(-8).join('\n');
    if (merged.length > 750) {
      merged = merged.slice(merged.length - 750);
      const firstNewline = merged.indexOf('\n');
      if (firstNewline > 0 && firstNewline < 150) {
        merged = merged.slice(firstNewline + 1);
      }
    }
    session.context.layer.chat_summary = merged;
  }

  /**
   * 세션 히스토리 슬라이딩 윈도우 자동 롤링 압축 (CLI, Telegram, Web, Runner 공통)
   * - 과거 턴의 도구 관찰값을 자동 감쇠(autoDecay)하고
   * - 활성 윈도우(windowSize) 밖으로 밀려난 턴들을 session.context.layer.chat_summary에 누적 요약하며
   * - 인메모리 히스토리가 maxStoredTurns(기본 24턴)를 넘으면 오래된 턴을 정리합니다.
   */
  compactSessionHistory(session: any, windowSize: number = 4, maxStoredTurns: number = 24): void {
    if (!session || !Array.isArray(session.history)) return;
    if (!session.context) session.context = {};
    if (!session.context.layer) session.context.layer = {};

    // 1. 과거 도구 관찰값 감쇠
    this.autoDecayObservations(session.history);

    // 2. 윈도우 밖으로 밀려난 턴 요약 반영
    if (session.history.length > windowSize) {
      const evicted = session.history.slice(0, -windowSize);
      const recentEvicted = evicted.slice(-5);
      for (const h of recentEvicted) {
        if (!h || h.turn === ('summary-past' as any)) continue;
        const inSnip = String(h.input || '').replace(/\s+/g, ' ').trim().slice(0, 60);
        const outSnip = String(h.output || '')
          .replace(/<tool_observation[^>]*>[\s\S]*?<\/tool_observation>/gi, '[도구실행]')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 100);
        const line = `[Turn ${h.turn || '?'}] Q: ${inSnip} -> A: ${outSnip}`;
        this._mergeIntoChatSummary(session, line);
      }
    }

    // 3. 저장 히스토리 최대 캡 유지 (SQLite/메모리 비대화 방지)
    if (session.history.length > maxStoredTurns) {
      session.history = session.history.slice(-maxStoredTurns);
    }
  }

  /**
   * 명시적 세션 컨텍스트 압축 (/compact 명령어 및 에이전트 자율 압축용)
   * - 최근 keepTurns(기본 2턴)만 남기고 이전 모든 대화 턴과 기존 chat_summary를 통합 요약합니다.
   */
  async compactSessionAsync(
    session: any,
    options: { keepTurns?: number; focusInstruction?: string; modelId?: string } = {}
  ): Promise<{
    compacted: boolean;
    compressedTurns: number;
    remainingTurns: number;
    beforeTokens: number;
    afterTokens: number;
    savedTokens: number;
    summary: string;
  }> {
    if (!session) {
      return {
        compacted: false,
        compressedTurns: 0,
        remainingTurns: 0,
        beforeTokens: 0,
        afterTokens: 0,
        savedTokens: 0,
        summary: '',
      };
    }
    if (!session.context) session.context = {};
    if (!session.context.layer) session.context.layer = {};
    if (!Array.isArray(session.history)) session.history = [];

    const calcSessionTokens = () => {
      const historyTokens = session.history.reduce(
        (acc: number, h: any) => acc + this.estimateTokens(h?.input || '') + this.estimateTokens(h?.output || ''),
        0
      );
      const summaryTokens = this.estimateTokens(session.context.layer?.chat_summary || '');
      const cacheTokens =
        this.estimateTokens(JSON.stringify(session.context.cache?.findings || {})) +
        this.estimateTokens(JSON.stringify(session.context.cache?.processedAssets || []));
      return historyTokens + summaryTokens + cacheTokens;
    };

    const beforeTokens = calcSessionTokens();
    const keepTurns = Math.max(0, options.keepTurns ?? 2);

    // 1. 도구 관찰값 감쇠 및 오프로드, 캐시 정리
    this.autoDecayObservations(session.history);
    this._applyLevel1Offloading(session.history);
    this._applyLevel3CacheEviction(session);

    const totalTurns = session.history.length;
    const effectiveKeep = totalTurns > keepTurns ? keepTurns : Math.max(0, totalTurns - 1);
    const olderTurns = totalTurns > 0 ? session.history.slice(0, totalTurns - effectiveKeep) : [];
    const recentTurns = effectiveKeep > 0 ? session.history.slice(-effectiveKeep) : [];

    // 2. 남아있는 최근 턴에도 과도한 출력이 있으면 L1 오프로딩 적용
    this._applyLevel1Offloading(recentTurns);

    const existingSummary = String(session.context.layer.chat_summary || '').trim();
    let newSummary = existingSummary;

    if (olderTurns.length > 0 || existingSummary.length > 350) {
      const turnDigestLines = olderTurns.map((t: any) => {
        const inSnip = String(t.input || '').replace(/\s+/g, ' ').trim().slice(0, 70);
        const outSnip = String(t.output || '')
          .replace(/<tool_observation[^>]*>[\s\S]*?<\/tool_observation>/gi, '[도구실행]')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 110);
        return `[Turn ${t.turn || 'past'}] Q: ${inSnip} -> A: ${outSnip}`;
      });

      const combinedRaw = [
        existingSummary ? `[기존 요약]\n${existingSummary}` : '',
        turnDigestLines.length > 0 ? `[압축 대상 대화 (${olderTurns.length}턴)]\n${turnDigestLines.join('\n')}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');

      let llmSucceeded = false;
      try {
        if (
          process.env.NODE_ENV !== 'test' &&
          modelManager &&
          typeof (modelManager as any).generate === 'function'
        ) {
          const focusHint = options.focusInstruction
            ? `\n특별 보존 지침: ${options.focusInstruction}`
            : '';
          const prompt = `다음 이전 대화 기록과 요약을 핵심 결정사항, 사용자 선호, 진행 중인 작업 상태를 중심으로 5줄 이내의 고밀도 한국어 요약본으로 압축하세요.${focusHint}\n\n${combinedRaw.slice(0, 3500)}`;
          const res = await Promise.race([
            modelManager.generate(prompt, {
              system: '당신은 컨텍스트 압축 전문가입니다. 불필요한 인사와 중복을 제거하고 핵심 사실만 간결하게 요약하세요.',
              modelOverride: options.modelId || session.context?.model,
            }),
            new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Compact timeout')), 3000)),
          ]);
          const text = (res as any)?.text || (typeof res === 'string' ? res : '');
          if (text && text.trim().length > 10) {
            newSummary = text.trim().slice(0, 650);
            llmSucceeded = true;
          }
        }
      } catch (err: any) {
        logger.debug(`[ContextBudget] compactSessionAsync LLM fallback: ${err.message}`);
      }

      if (!llmSucceeded) {
        const mergedLines = [
          ...(existingSummary
            ? existingSummary
                .replace(/\[주의: 컨텍스트 윈도우 초과로[^\]]+\]/g, '')
                .split('\n')
                .map((l) => l.trim())
                .filter(Boolean)
            : []),
          ...turnDigestLines,
        ];
        // 중복 제거 후 최근 6줄 유지
        const uniqueLines = Array.from(new Set(mergedLines)).slice(-6);
        newSummary = uniqueLines.join('\n').slice(-600);
      }
    }

    session.context.layer.chat_summary = newSummary;
    session.history = recentTurns;

    const afterTokens = calcSessionTokens();
    const savedTokens = Math.max(0, beforeTokens - afterTokens);

    logger.info(
      `[ContextBudget] Session compacted: compressed=${olderTurns.length} turns, remaining=${recentTurns.length} turns, tokens=${beforeTokens}->${afterTokens} (saved ${savedTokens})`
    );

    return {
      compacted: olderTurns.length > 0 || savedTokens > 0,
      compressedTurns: olderTurns.length,
      remainingTurns: recentTurns.length,
      beforeTokens,
      afterTokens,
      savedTokens,
      summary: newSummary,
    };
  }

  /**
   * Level 3 압축 시 <long_term_memory> XML이 태그나 엔티티 중간에서 절단되지 않도록 안전하게 줄 단위로 축소합니다.
   */
  public _truncateLongTermMemoryXml(xml: string, maxChars: number = 800): string {
    if (!xml || xml.length <= maxChars) return xml;
    const itemMatches = xml.match(/<memory_item[\s\S]*?<\/memory_item>/gi);
    if (itemMatches && itemMatches.length > 0) {
      const kept: string[] = [];
      let len = '<long_term_memory>\n'.length + '\n</long_term_memory>'.length;
      for (const item of itemMatches) {
        if (len + item.length + 1 > maxChars) break;
        kept.push(item);
        len += item.length + 1;
      }
      return `<long_term_memory>\n${kept.join('\n')}\n</long_term_memory>`;
    }

    const inner = xml
      .replace(/^<long_term_memory[^>]*>\s*/i, '')
      .replace(/\s*<\/long_term_memory>$/i, '');
    const lines = inner.split('\n');
    const keptLines: string[] = [];
    const overhead = '<long_term_memory>\n'.length + '\n... (truncated)\n</long_term_memory>'.length;
    const budget = Math.max(80, maxChars - overhead);
    let currentLen = 0;

    for (const line of lines) {
      if (currentLen + line.length + 1 > budget) break;
      keptLines.push(line);
      currentLen += line.length + 1;
    }

    if (keptLines.length === 0 && lines.length > 0) {
      let safeSlice = lines[0].slice(0, budget);
      // XML 엔티티(&amp; 등)나 미완성 태그('<') 중간 절단 방지
      safeSlice = safeSlice.replace(/&[a-zA-Z0-9#]*$/, '').replace(/<[^>]*$/, '');
      keptLines.push(safeSlice);
    }

    return `<long_term_memory>\n${keptLines.join('\n')}\n... (truncated)\n</long_term_memory>`;
  }
}

const budgetManager = ContextBudgetManager.getInstance();
(budgetManager as any).default = budgetManager;
(budgetManager as any).ContextBudgetManager = ContextBudgetManager;
export default budgetManager;
module.exports = budgetManager;
