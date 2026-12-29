// core/budget.ts
// Brain Harness — Context Budget Manager & 4-Stage Progressive Compaction
// Compliant with HARNESS.md v2.0 Section 3:
// 1. Token Slot Calculation (Slot A: 25%, Slot B: 10%, Slot C: 15%, Slot D: 20%, Slot E: 30%)
// 2. 4-Stage Progressive Compaction (L1: Tool Result Delta, L2: Micro-Summarization, L3: Knowledge Cache Eviction, L4: Emergency Compaction)

import logger from '../../infra/log/index.js';
import modelManager from '../../models/index.js';
import { resolveModelCapabilities } from '../../models/capabilities.js';
import configManager from '../../infra/config/index.js';
import cacheManager from '../../infra/cache/index.js';
import { FlagParser } from '../../infra/flag-parser.js';
import tokenEstimator from './budget/token-estimator.js';
import slotInspector from './budget/slot-inspector.js';
import { BudgetCompactor, CompactSessionResult, resolveModelCompactionPolicy, type ModelCompactionPolicy } from './budget/compactor.js';
import type { BudgetConfig, EnforceBudgetOptions } from './budget/types.js';
import { DEFAULT_BUDGET_CONFIG } from '../seeds/index.js';
import type { Session, ConversationHistoryItem, TurnInput } from 'types';
import type { PromptBookContract as PromptBook } from '../../kernel/contracts/prompt.js';

export type { CompactSessionResult } from './budget/compactor.js';
export type { BudgetConfig, EnforceBudgetOptions };
export { DEFAULT_BUDGET_CONFIG };

export interface BudgetSlotsResult {
  slotA_static: number;
  slotB_anchor: number;
  slotC_memory: number;
  slotD_knowledge: number;
  slotE_history: number;
  totalTokens: number;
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
  compactedHistory?: ConversationHistoryItem[];
  compactedChatSummary?: string;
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
    tokenEstimator.setDivisors(this.config.limits.tokenDivisors);
  }

  /**
   * Fast and accurate token count estimation (delegated to TokenEstimator).
   */
  estimateTokens(text: string | any): number {
    return tokenEstimator.estimateTokens(text);
  }

  /**
   * Determines adaptive Soft Budget from model settings, tier metadata, and user flags (delegated to SlotInspector).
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
   * Analyzes token occupancy for the current prompt and each slot.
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

  private _cloneWorkingState(session: Session, options: EnforceBudgetOptions): {
    workingSession: any;
    workingHistory: ConversationHistoryItem[];
    workingOptions: EnforceBudgetOptions;
  } {
    const rawCache = (session?.context as any)?.cache;
    const rawLayer = (session?.context as any)?.layer;
    const clonedLayer = {
      ...(rawLayer && typeof rawLayer === 'object' ? rawLayer : {}),
      ...(options.contextLayer && typeof options.contextLayer === 'object' ? options.contextLayer : {}),
    };
    const workingSession: any = {
      ...session,
      context: {
        ...(session?.context || {}),
        ...(Array.isArray((session?.context as any)?.hydratedTools)
          ? { hydratedTools: [...(session?.context as any).hydratedTools] }
          : {}),
        ...((session?.context as any)?.hydratedToolMeta && typeof (session?.context as any).hydratedToolMeta === 'object'
          ? { hydratedToolMeta: { ...(session?.context as any).hydratedToolMeta } }
          : {}),
        layer: clonedLayer,
        ...(rawCache
          ? {
              cache: {
                ...rawCache,
                findings: rawCache.findings ? { ...rawCache.findings } : {},
                processedAssets: Array.isArray(rawCache.processedAssets)
                  ? [...rawCache.processedAssets]
                  : [],
              },
            }
          : {}),
      },
    };
    const workingHistory: ConversationHistoryItem[] = Array.isArray(options.history)
      ? options.history.map((h) => ({ ...h }))
      : [];
    const workingOptions: EnforceBudgetOptions = {
      ...options,
      history: workingHistory,
      session: workingSession,
      ...(options.contextLayer !== undefined ? { contextLayer: clonedLayer } : {}),
    };
    return { workingSession, workingHistory, workingOptions };
  }

  private _prepareEnforcement(
    workingSession: any,
    promptBook: PromptBook | any,
    roleId: string,
    templateId: string,
    userInput: TurnInput,
    workingOptions: EnforceBudgetOptions,
    targetLimitOverride: number | null
  ) {
    const parsedInput = typeof userInput === 'string'
      ? FlagParser.extractTagsAndFlags(userInput, { promptMode: !userInput.trimStart().startsWith('/') })
      : { cleanText: '', tags: [] as string[], flags: {} as Record<string, any> };
    const flags = { ...(workingOptions.flags || {}), ...parsedInput.flags };

    const rawActiveModelId =
      workingOptions.modelOverride ||
      workingSession?.context?.model ||
      workingSession?.context?.activeModel ||
      ((modelManager as any).getActiveModelId ? (modelManager as any).getActiveModelId() : null);

    const activeGlobal = (modelManager as any).getActiveModelId ? (modelManager as any).getActiveModelId() : null;
    const isCustomActive = activeGlobal && !(modelManager as any).modelSettings?.[activeGlobal]?.endpoint;
    const activeModelId =
      !isCustomActive && rawActiveModelId && typeof (modelManager as any).resolveHealthyModelId === 'function'
        ? (modelManager as any).resolveHealthyModelId(rawActiveModelId, {
            requiresVision: Array.isArray(workingOptions.images) && workingOptions.images.length > 0,
          })
        : rawActiveModelId;

    const activeSettings = (modelManager as any).getModelSettings
      ? (modelManager as any).getModelSettings(activeModelId) || {}
      : {};
    const capabilities =
      workingOptions.modelCapabilities ||
      ((modelManager as any).getModelCapabilities && activeModelId
        ? (modelManager as any).getModelCapabilities(activeModelId)
        : resolveModelCapabilities(activeSettings, (modelManager as any).modelDefaults));
    workingOptions.modelCapabilities = capabilities;

    const skipDecay = flags['no-decay'] === true || flags.decay === false || workingOptions.noDecay === true;
    if (!skipDecay) {
      const keepRecentObs =
        capabilities?.capacityClass === 'flagship'
          ? 10
          : capabilities?.capacityClass === 'standard'
            ? 8
            : 6;
      this.autoDecayObservations(workingOptions.history, keepRecentObs);
    }

    const liveTpm = activeModelId && typeof (modelManager as any).getEffectiveTpmLimit === 'function'
      ? Number((modelManager as any).getEffectiveTpmLimit(activeModelId) || 0)
      : 0;
    const mergedCapabilities = liveTpm > 0 && (!capabilities?.tpmLimit || liveTpm < capabilities.tpmLimit)
      ? { ...capabilities, tpmLimit: liveTpm }
      : capabilities;
    workingOptions.modelCapabilities = mergedCapabilities;
    const effectiveSettings = {
      ...activeSettings,
      capabilities: { ...(activeSettings.capabilities || {}), ...mergedCapabilities },
      ...(liveTpm > 0 && !activeSettings.tpmLimit ? { tpmLimit: liveTpm } : {}),
    };
    const maxWindow = targetLimitOverride || activeSettings.contextWindow || mergedCapabilities?.contextWindow || this.config.defaultContextWindow;
    const rawMaxOutput = Number(activeSettings.maxOutputTokens ?? mergedCapabilities?.maxOutputTokens ?? 0);
    const outputHeadroom = Number.isFinite(rawMaxOutput) && rawMaxOutput > 0
      ? Math.min(rawMaxOutput, Math.floor(maxWindow * 0.35))
      : 0;
    const usableInputWindow = outputHeadroom > 0 ? Math.max(2048, maxWindow - outputHeadroom) : maxWindow;
    const targetSoftBudget = this.resolveSoftBudget(effectiveSettings, workingOptions, flags);
    const hardwareLimit = Math.min(Math.floor(maxWindow * this.config.hardwareBudgetRatio), usableInputWindow);
    let targetBudget = Math.min(hardwareLimit, targetSoftBudget);

    const activeGuards = workingOptions.guards || ['agent'];
    // Measure immutable <system> prefix tokens cleanly before allocating dynamic working slots
    const staticProbe = promptBook.compose(roleId, templateId, activeGuards, userInput, {
      ...workingOptions,
      history: [],
      dryRunProbe: true,
    });
    const staticTokens = this.estimateTokens(staticProbe.system);

    if (!flags.budget && !flags['soft-budget'] && !workingOptions.softBudget && (targetLimitOverride === null || targetLimitOverride >= 4096)) {
      const tpmCeiling = capabilities.tpmLimit ? Math.floor(capabilities.tpmLimit * 0.55) : hardwareLimit;
      const minSensibleBudget = Math.min(hardwareLimit, tpmCeiling, staticTokens + capabilities.historyBudgetFloor);
      if (minSensibleBudget > targetBudget) {
        targetBudget = minSensibleBudget;
      }
    }

    // Dynamically allocate remaining budget across working slots (Ledger+Anchor, Memory, Knowledge, History)
    const slotAlloc = slotInspector.allocateWorkingSlots(targetBudget, staticTokens, this.config.slotRatios);
    if (workingOptions.maxLedgerChars === undefined) {
      workingOptions.maxLedgerChars = Math.max(360, Math.min(1200, Math.floor(slotAlloc.anchor * 3)));
    }
    if (workingOptions.maxLtmChars === undefined) {
      workingOptions.maxLtmChars = Math.max(250, Math.min(2000, Math.floor(slotAlloc.memory * 3)));
    }
    if (workingOptions.schemaDensity === undefined) {
      const availableRatio = targetBudget > 0 ? slotAlloc.available / targetBudget : 1;
      workingOptions.schemaDensity =
        availableRatio >= 0.45 ? 'full' : availableRatio >= 0.25 ? 'params' : 'signature';
    }

    // Project history newest-first inside Slot E's token allowance and summarize dropped turns instead of silent eviction
    if (Array.isArray(workingOptions.history) && workingOptions.history.length > 0 && !workingOptions.skipHistorySlice) {
      const fullHistory = workingOptions.history;
      let summaryTurn = fullHistory.find((h: any) => h && h.turn === 'summary-past');
      const regularTurns = fullHistory.filter((h: any) => h && h.turn !== 'summary-past');
      const selectedReversed: ConversationHistoryItem[] = [];
      let historyBudgetLeft = Math.max(200, slotAlloc.history);
      if (summaryTurn) {
        historyBudgetLeft = Math.max(0, historyBudgetLeft - this.estimateTokens(summaryTurn.output || ''));
      }
      let splitIdx = -1;
      for (let i = regularTurns.length - 1; i >= 0; i--) {
        const turn = regularTurns[i];
        const cost = this.estimateTokens(turn.input || '') + this.estimateTokens(turn.output || '') + 16;
        if (selectedReversed.length === 0 || cost <= historyBudgetLeft) {
          selectedReversed.push(turn);
          historyBudgetLeft -= cost;
        } else {
          splitIdx = i;
          break;
        }
      }
      const droppedTurns = splitIdx >= 0 ? regularTurns.slice(0, splitIdx + 1) : [];
      if (droppedTurns.length > 0) {
        const droppedDigest = droppedTurns
          .slice(-8)
          .map((t) => {
            const inSnip = String(t.input || '').replace(/\s+/g, ' ').trim().slice(0, 75);
            const outSnip = String(t.output || '')
              .replace(/<[^>]+>/g, ' ')
              .replace(/\s+/g, ' ')
              .trim()
              .slice(0, 95);
            return `[Turn ${t.turn || 'past'}] Q: ${inSnip} -> A: ${outSnip}`;
          })
          .join('; ');
        this.compactor.mergeIntoChatSummary(workingSession, droppedDigest, 1600);
        const existingBody = summaryTurn
          ? (summaryTurn.summaryMeta?.text || String(summaryTurn.output || '').replace(/<\/?turn_summary[^>]*>/gi, '').trim())
          : '';
        const combinedBody = (existingBody ? `${existingBody} | ${droppedDigest}` : droppedDigest).slice(-1100);
        const totalDroppedCount = (summaryTurn?.summaryMeta?.count || 0) + droppedTurns.length;
        summaryTurn = {
          turn: 'summary-past' as any,
          kind: 'summary',
          input: '[Previous conversation micro-summary]',
          output: combinedBody,
          summaryMeta: {
            count: totalDroppedCount,
            text: combinedBody,
          },
        };
      }
      const projected = [
        ...(summaryTurn ? [summaryTurn] : []),
        ...selectedReversed.reverse(),
      ];
      workingOptions.history.length = 0;
      workingOptions.history.push(...projected);
      workingOptions.skipHistorySlice = true;
    }

    let prompt = promptBook.compose(roleId, templateId, activeGuards, userInput, workingOptions);
    let totalTokens = this.estimateTokens(prompt.system) + this.estimateTokens(prompt.user);

    return { activeModelId, activeGuards, targetBudget, prompt, totalTokens };
  }

  private _applyLevel3And4Stages(
    workingSession: any,
    workingOptions: EnforceBudgetOptions,
    recompose: () => { system: string; user: string; tokens: number },
    currentPrompt: { system: string; user: string },
    initialTokens: number,
    targetBudget: number,
    currentLevel: number
  ): { prompt: { system: string; user: string }; totalTokens: number; compactedLevel: number } {
    let prompt: { system: string; user: string } = currentPrompt;
    let totalTokens = initialTokens;
    let compactedLevel = currentLevel;

    // Level 3: Dynamic Knowledge Cache Eviction, unused hydrated tool eviction & model-aware LTM cap
    const policy = resolveModelCompactionPolicy(this.config, workingOptions.modelCapabilities, targetBudget);
    if (totalTokens > targetBudget) {
      compactedLevel = 3;
      this._applyLevel3CacheEviction(workingSession);
      if (this.compactor.evictUnusedHydratedTools(workingSession, 2) > 0) {
        delete workingOptions.contextPlan;
      }
      workingOptions.cacheXml = cacheManager.buildXmlContext(workingSession);
      workingOptions.maxLtmChars = policy.l3LtmCapChars;
      if (typeof workingOptions.longTermMemoryXml === 'string' && workingOptions.longTermMemoryXml.length > policy.l3LtmCapChars) {
        workingOptions.longTermMemoryXml = this._truncateLongTermMemoryXml(workingOptions.longTermMemoryXml, policy.l3LtmCapChars);
      }
      const next = recompose();
      prompt = { system: next.system, user: next.user };
      totalTokens = next.tokens;
    }

    // Level 4: Emergency Semantic Compaction (evict unused schemas first, protect in-turn tool paths/results)
    if (totalTokens > targetBudget) {
      compactedLevel = 4;
      const beforeHydrated = Array.isArray(workingSession?.context?.hydratedTools) ? workingSession.context.hydratedTools.length : 0;
      this._applyLevel4Emergency(workingSession, workingOptions, policy);
      const afterHydrated = Array.isArray(workingSession?.context?.hydratedTools) ? workingSession.context.hydratedTools.length : 0;
      if (afterHydrated !== beforeHydrated) {
        delete workingOptions.contextPlan;
      }
      const next = recompose();
      prompt = { system: next.system, user: next.user };
      totalTokens = next.tokens;
    }

    return { prompt: { system: prompt.system, user: prompt.user }, totalTokens, compactedLevel };
  }

  private async _runCompactionPipeline(
    workingSession: any,
    workingHistory: ConversationHistoryItem[],
    workingOptions: EnforceBudgetOptions,
    promptBook: PromptBook | any,
    roleId: string,
    templateId: string,
    userInput: TurnInput,
    activeGuards: string[],
    activeModelId: string | null,
    targetBudget: number,
    initialPrompt: { system: string; user: string },
    initialTokens: number,
    asyncL2: boolean
  ): Promise<BudgetEnforceResult> {
    let prompt = initialPrompt;
    let totalTokens = initialTokens;

    if (totalTokens <= targetBudget) {
      return { compacted: false, level: 0, prompt, totalTokens, targetBudget };
    }

    const excessRatio = (totalTokens / targetBudget) * 100;
    logger.warn(`[ContextBudget] Budget exceeded! Current: ${totalTokens} tokens, Target: ${targetBudget} (Ratio: ${excessRatio.toFixed(1)}%)`);

    const recompose = () => {
      const next = promptBook.compose(roleId, templateId, activeGuards, userInput, workingOptions);
      const tokens = this.estimateTokens(next.system) + this.estimateTokens(next.user);
      prompt = next;
      totalTokens = tokens;
      return { system: next.system, user: next.user, tokens };
    };

    const policy = resolveModelCompactionPolicy(this.config, workingOptions.modelCapabilities, targetBudget);

    let compactedLevel = 1;
    this._applyLevel1Offloading(workingHistory, policy);
    recompose();

    if (totalTokens > targetBudget) {
      compactedLevel = 2;
      if (asyncL2) {
        await this._applyLevel2SummarizationAsync(workingHistory, activeModelId || undefined, workingSession, policy);
      } else {
        this._applyLevel2Summarization(workingHistory, workingSession, policy);
      }
      recompose();
    }

    const tail = this._applyLevel3And4Stages(
      workingSession,
      workingOptions,
      recompose,
      prompt,
      totalTokens,
      targetBudget,
      compactedLevel
    );
    prompt = tail.prompt;
    totalTokens = tail.totalTokens;
    compactedLevel = tail.compactedLevel;

    logger.info(`[ContextBudget] Compaction completed (Level ${compactedLevel}). Compacted Tokens: ${totalTokens} / ${targetBudget}`);

    return {
      compacted: true,
      level: compactedLevel,
      prompt,
      totalTokens,
      targetBudget,
      compactedHistory: workingHistory,
      compactedChatSummary: workingSession?.context?.layer?.chat_summary,
    };
  }

  /**
   * Validates the token budget and applies non-destructive 4-stage compaction to a prompt copy when exceeded.
   */
  enforceBudget(
    session: Session,
    promptBook: PromptBook | any,
    roleId: string,
    templateId: string,
    userInput: TurnInput,
    options: EnforceBudgetOptions = {},
    targetLimitOverride: number | null = null
  ): BudgetEnforceResult {
    const { workingSession, workingHistory, workingOptions } = this._cloneWorkingState(session, options);
    const prep = this._prepareEnforcement(workingSession, promptBook, roleId, templateId, userInput, workingOptions, targetLimitOverride);
    options.modelCapabilities = workingOptions.modelCapabilities;

    let prompt = prep.prompt;
    let totalTokens = prep.totalTokens;
    if (totalTokens <= prep.targetBudget) {
      return { compacted: false, level: 0, prompt, totalTokens, targetBudget: prep.targetBudget };
    }

    const excessRatio = (totalTokens / prep.targetBudget) * 100;
    logger.warn(`[ContextBudget] Budget exceeded! Current: ${totalTokens} tokens, Target: ${prep.targetBudget} (Ratio: ${excessRatio.toFixed(1)}%)`);

    const recompose = () => {
      const next = promptBook.compose(roleId, templateId, prep.activeGuards, userInput, workingOptions);
      const tokens = this.estimateTokens(next.system) + this.estimateTokens(next.user);
      prompt = next;
      totalTokens = tokens;
      return { system: next.system, user: next.user, tokens };
    };

    const policy = resolveModelCompactionPolicy(this.config, workingOptions.modelCapabilities, prep.targetBudget);
    let compactedLevel = 1;
    this._applyLevel1Offloading(workingHistory, policy);
    recompose();

    if (totalTokens > prep.targetBudget) {
      compactedLevel = 2;
      this._applyLevel2Summarization(workingHistory, workingSession, policy);
      recompose();
    }

    const tail = this._applyLevel3And4Stages(
      workingSession,
      workingOptions,
      recompose,
      prompt,
      totalTokens,
      prep.targetBudget,
      compactedLevel
    );
    prompt = tail.prompt;
    totalTokens = tail.totalTokens;
    compactedLevel = tail.compactedLevel;

    logger.info(`[ContextBudget] Compaction completed (Level ${compactedLevel}). Compacted Tokens: ${totalTokens} / ${prep.targetBudget}`);
    return {
      compacted: true,
      level: compactedLevel,
      prompt,
      totalTokens,
      targetBudget: prep.targetBudget,
      compactedHistory: workingHistory,
      compactedChatSummary: workingSession?.context?.layer?.chat_summary,
    };
  }

  /**
   * Validates the token budget and applies non-destructive 4-stage compaction when exceeded (supports async LLM semantic summarization).
   */
  async enforceBudgetAsync(
    session: Session,
    promptBook: PromptBook | any,
    roleId: string,
    templateId: string,
    userInput: TurnInput,
    options: EnforceBudgetOptions = {},
    targetLimitOverride: number | null = null
  ): Promise<BudgetEnforceResult> {
    const { workingSession, workingHistory, workingOptions } = this._cloneWorkingState(session, options);
    const prep = this._prepareEnforcement(workingSession, promptBook, roleId, templateId, userInput, workingOptions, targetLimitOverride);
    options.modelCapabilities = workingOptions.modelCapabilities;

    return this._runCompactionPipeline(
      workingSession,
      workingHistory,
      workingOptions,
      promptBook,
      roleId,
      templateId,
      userInput,
      prep.activeGuards,
      prep.activeModelId,
      prep.targetBudget,
      prep.prompt,
      prep.totalTokens,
      true
    );
  }

  /**
   * L1: Offload large raw tool observations in history to summaries and reference hashes
   */
  _applyLevel1Offloading(history: ConversationHistoryItem[] = [], policy?: Partial<ModelCompactionPolicy>): void {
    this.compactor.applyLevel1Offloading(history, policy);
  }

  /**
   * L2: Merge older turns (excluding recent N turns; dynamically scaled by model capacity) into micro-summaries
   */
  _applyLevel2Summarization(
    history: ConversationHistoryItem[] = [],
    session?: Session,
    policy?: Partial<ModelCompactionPolicy>
  ): void {
    this.compactor.applyLevel2Summarization(history, session, policy);
  }

  /**
   * L2 Async: Condense older turns (excluding recent N turns) into dense semantic summaries via LLM
   */
  async _applyLevel2SummarizationAsync(
    history: ConversationHistoryItem[] = [],
    modelId?: string,
    session?: Session,
    policy?: Partial<ModelCompactionPolicy>
  ): Promise<void> {
    return this.compactor.applyLevel2SummarizationAsync(history, modelId, session, policy);
  }

  /**
   * L3: LRU eviction of older findings entries in Knowledge Cache
   */
  _applyLevel3CacheEviction(session: any): void {
    this.compactor.applyLevel3CacheEviction(session);
  }

  /**
   * L4: Emergency compaction — preserve recent user inputs intact, compact oversized outputs, and roll older turns into summary
   */
  _applyLevel4Emergency(
    session: any,
    options: EnforceBudgetOptions,
    policy?: Partial<ModelCompactionPolicy>
  ): void {
    this.compactor.applyLevel4Emergency(session, options, policy);
  }

  /**
   * Automatic time-based decay of past tool observations (Observation Auto-Decay)
   */
  autoDecayObservations(history: ConversationHistoryItem[] = [], keepRecent: number = 1): void {
    this.compactor.autoDecayObservations(history, keepRecent);
  }

  /**
   * Automatic sliding-window rolling compaction for session history (shared across CLI, Telegram, Web, Runner)
   */
  compactSessionHistory(session: any, windowSize: number = 4, maxStoredTurns: number = 24): void {
    this.compactor.compactSessionHistory(session, windowSize, maxStoredTurns);
  }

  /**
   * Explicit session context compaction (for /compact command and autonomous agent compaction)
   */
  async compactSessionAsync(
    session: any,
    options: { keepTurns?: number; focusInstruction?: string; modelId?: string } = {}
  ): Promise<CompactSessionResult> {
    return this.compactor.compactSessionAsync(session, options);
  }

  /**
   * Safely shrinks <long_term_memory> XML line-by-line during Level 3 compaction so it does not split mid-tag or mid-entity.
   */
  public _truncateLongTermMemoryXml(xml: string, maxChars: number = 800): string {
    return this.compactor.truncateLongTermMemoryXml(xml, maxChars);
  }
}

import { registerTokenEstimator } from '../../models/runtime-hooks.js';
import { registerHarnessCoreHooks } from '../../harness/runtime-hooks.js';

const budgetManager = ContextBudgetManager.getInstance();
registerTokenEstimator((text) => budgetManager.estimateTokens(text));
registerHarnessCoreHooks({
  enforceBudget: (...args: any[]) => (budgetManager as any).enforceBudget(...args),
  enforceBudgetAsync: (...args: any[]) => (budgetManager as any).enforceBudgetAsync(...args),
});
export default budgetManager;
