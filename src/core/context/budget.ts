// core/budget.ts
// Brain Harness — 컨텍스트 버짓 매니저 및 4단계 점진적 컴팩션 (Context Budget Manager)
// HARNESS.md v2.0 Section 3 규격 준수:
// 1. 토큰 슬롯 계산 (Slot A: 25%, Slot B: 10%, Slot C: 15%, Slot D: 20%, Slot E: 30%)
// 2. 4단계 점진적 컴팩션 (L1: Tool Result Delta, L2: Micro-Summarization, L3: Knowledge Cache Eviction, L4: Emergency Compaction)

import logger from '../../infra/log';
import modelManager from '../../models';
import { resolveModelCapabilities } from '../../models/capabilities';
import configManager from '../../infra/config';
import { FlagParser } from '../utils/flag-parser';
import tokenEstimator from './budget/token-estimator';
import slotInspector from './budget/slot-inspector';
import { BudgetCompactor, CompactSessionResult } from './budget/compactor';
import type { Session, ConversationHistoryItem } from 'types';
import type { PromptBook } from '../../prompts';

export type { CompactSessionResult } from './budget/compactor';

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
  private compactor: BudgetCompactor;

  constructor(customConfig?: Partial<BudgetConfig>) {
    this.compactor = new BudgetCompactor(
      () => this.config,
      (text) => this.estimateTokens(text)
    );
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
    const capabilities = options.modelCapabilities || resolveModelCapabilities(activeSettings);
    options.modelCapabilities = capabilities;

    const maxWindow = targetLimitOverride || activeSettings.contextWindow || this.config.defaultContextWindow;

    // 동적 Soft Token Budget 결정
    const targetSoftBudget = this.resolveSoftBudget(activeSettings, options, flags);

    // 하드웨어 한도(80%)와 Soft Budget 중 더 엄격한 기준을 타겟으로 채택
    const hardwareLimit = Math.floor(maxWindow * this.config.hardwareBudgetRatio);
    let targetBudget = Math.min(hardwareLimit, targetSoftBudget);

    const activeGuards = options.guards || ['agent'];
    let prompt = promptBook.compose(roleId, templateId, activeGuards, userInput, options);
    let totalTokens = this.estimateTokens(prompt.system) + this.estimateTokens(prompt.user);

    // 명시적 오버라이드/플래그가 없을 때, 정적 시스템 프롬프트(Slot A) 자체 때문에 L4 히스토리 전멸 모순이 발생하지 않도록 하한 보정
    if (!targetLimitOverride && !flags.budget && !flags['soft-budget'] && !options.softBudget) {
      const staticTokens = this.estimateTokens(prompt.system);
      const tpmCeiling = capabilities.tpmLimit ? Math.floor(capabilities.tpmLimit * 0.55) : hardwareLimit;
      const minSensibleBudget = Math.min(hardwareLimit, tpmCeiling, staticTokens + capabilities.historyBudgetFloor);
      if (minSensibleBudget > targetBudget) {
        targetBudget = minSensibleBudget;
      }
    }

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
    const capabilities = options.modelCapabilities || resolveModelCapabilities(activeSettings);
    options.modelCapabilities = capabilities;

    const maxWindow = targetLimitOverride || activeSettings.contextWindow || this.config.defaultContextWindow;
    const targetSoftBudget = this.resolveSoftBudget(activeSettings, options, flags);
    const hardwareLimit = Math.floor(maxWindow * this.config.hardwareBudgetRatio);
    let targetBudget = Math.min(hardwareLimit, targetSoftBudget);

    const activeGuards = options.guards || ['agent'];
    let prompt = promptBook.compose(roleId, templateId, activeGuards, userInput, options);
    let totalTokens = this.estimateTokens(prompt.system) + this.estimateTokens(prompt.user);

    if (!targetLimitOverride && !flags.budget && !flags['soft-budget'] && !options.softBudget) {
      const staticTokens = this.estimateTokens(prompt.system);
      const tpmCeiling = capabilities.tpmLimit ? Math.floor(capabilities.tpmLimit * 0.55) : hardwareLimit;
      const minSensibleBudget = Math.min(hardwareLimit, tpmCeiling, staticTokens + capabilities.historyBudgetFloor);
      if (minSensibleBudget > targetBudget) {
        targetBudget = minSensibleBudget;
      }
    }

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
    this.compactor.applyLevel1Offloading(history);
  }

  /**
   * L2: 최근 N턴(기본 3턴, 히스토리가 짧을 경우 동적 축소)을 제외한 오래된 턴들을 마이크로 요약으로 병합
   */
  _applyLevel2Summarization(history: ConversationHistoryItem[] = [], session?: Session): void {
    this.compactor.applyLevel2Summarization(history, session);
  }

  /**
   * L2 비동기: 최근 N턴을 제외한 오래된 턴들을 LLM을 통해 밀도 높은 시맨틱 요약본으로 압축
   */
  async _applyLevel2SummarizationAsync(
    history: ConversationHistoryItem[] = [],
    modelId?: string,
    session?: Session
  ): Promise<void> {
    return this.compactor.applyLevel2SummarizationAsync(history, modelId, session);
  }

  /**
   * L3: Knowledge Cache 내 오래된 findings 항목 LRU 축출
   */
  _applyLevel3CacheEviction(session: any): void {
    this.compactor.applyLevel3CacheEviction(session);
  }

  /**
   * L4: 비상 긴급 압축 — 히스토리 전체 제거, 직전 핵심 맥락 요약 보존 및 중복 알림 방지
   */
  _applyLevel4Emergency(session: any, options: EnforceBudgetOptions): void {
    this.compactor.applyLevel4Emergency(session, options);
  }

  /**
   * 과거 도구 관찰값 자동 시간차 감쇠 (Observation Auto-Decay)
   */
  autoDecayObservations(history: ConversationHistoryItem[] = []): void {
    this.compactor.autoDecayObservations(history);
  }

  /**
   * 세션 히스토리 슬라이딩 윈도우 자동 롤링 압축 (CLI, Telegram, Web, Runner 공통)
   */
  compactSessionHistory(session: any, windowSize: number = 4, maxStoredTurns: number = 24): void {
    this.compactor.compactSessionHistory(session, windowSize, maxStoredTurns);
  }

  /**
   * 명시적 세션 컨텍스트 압축 (/compact 명령어 및 에이전트 자율 압축용)
   */
  async compactSessionAsync(
    session: any,
    options: { keepTurns?: number; focusInstruction?: string; modelId?: string } = {}
  ): Promise<CompactSessionResult> {
    return this.compactor.compactSessionAsync(session, options);
  }

  /**
   * Level 3 압축 시 <long_term_memory> XML이 태그나 엔티티 중간에서 절단되지 않도록 안전하게 줄 단위로 축소합니다.
   */
  public _truncateLongTermMemoryXml(xml: string, maxChars: number = 800): string {
    return this.compactor.truncateLongTermMemoryXml(xml, maxChars);
  }
}

const budgetManager = ContextBudgetManager.getInstance();
(budgetManager as any).default = budgetManager;
(budgetManager as any).ContextBudgetManager = ContextBudgetManager;
export default budgetManager;
module.exports = budgetManager;
