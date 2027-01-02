// src/core/context/budget/slot-inspector.ts
// Single Responsibility: Dynamic Soft Budget Resolution & 5-Slot Allocation Analysis

import type { Session, ConversationHistoryItem } from 'types';
import tokenEstimator, { TokenEstimator } from './token-estimator.js';

export interface BudgetSlotsResult {
  slots: {
    static: { name: string; allocated: number; used: number; percentage: number };
    anchor: { name: string; allocated: number; used: number; percentage: number };
    memory: { name: string; allocated: number; used: number; percentage: number };
    knowledge: { name: string; allocated: number; used: number; percentage: number };
    history: { name: string; allocated: number; used: number; percentage: number };
  };
  totalBudget: number;
  totalUsed: number;
  remainingTokens: number;
  utilizationRate: number;
}

export class SlotInspector {
  private _estimator: TokenEstimator;

  constructor(estimator: TokenEstimator = tokenEstimator) {
    this._estimator = estimator;
  }

  resolveSoftBudget(params: {
    modelSettings?: any;
    options?: { softBudget?: number };
    flags?: Record<string, any>;
    tierSoftBudgets: {
      tier1: number;
      tier2: number;
      tier3: number;
      default: number;
      local: number;
    };
  }): number {
    const { modelSettings, options = {}, flags = {}, tierSoftBudgets } = params;

    // 1. User explicit flag override ([budget:5000], --soft-budget 5000, etc.)
    const flagBudget = flags.budget || flags['soft-budget'] || flags.softbudget;
    if (typeof flagBudget === 'number' && flagBudget > 0) {
      return flagBudget;
    }
    if (typeof flagBudget === 'string' && !isNaN(Number(flagBudget))) {
      return Number(flagBudget);
    }

    // 2. Explicit softBudget from call options
    if (typeof options.softBudget === 'number' && options.softBudget > 0) {
      return options.softBudget;
    }

    // 3. Respect softBudget property defined in model settings itself
    if (typeof modelSettings?.softBudget === 'number' && modelSettings.softBudget > 0) {
      return modelSettings.softBudget;
    }

    // 4. Dynamically resolve from model capabilities (contextWindow, maxOutputTokens, live/static TPM limit, capacityClass)
    const optCaps = (options as any)?.modelCapabilities;
    const contextWindow = Number(modelSettings?.contextWindow ?? optCaps?.contextWindow ?? 0);
    const hasContextWindow = Number.isFinite(contextWindow) && contextWindow > 0;
    const maxOutputTokens = Number(modelSettings?.maxOutputTokens ?? optCaps?.maxOutputTokens ?? 0);
    const hasMaxOutput = Number.isFinite(maxOutputTokens) && maxOutputTokens > 0;
    const outputReserve = hasContextWindow
      ? (hasMaxOutput ? Math.min(maxOutputTokens, Math.floor(contextWindow * 0.35)) : Math.floor(contextWindow * 0.15))
      : 0;
    const usableInputWindow = hasContextWindow ? Math.max(1024, contextWindow - outputReserve) : 0;

    const tpmLimit = Number(modelSettings?.capabilities?.tpmLimit ?? optCaps?.tpmLimit ?? modelSettings?.tpmLimit ?? 0);
    const hasTpmLimit = Number.isFinite(tpmLimit) && tpmLimit > 0;
    const tpmCeiling = hasTpmLimit ? Math.floor(tpmLimit * 0.45) : Number.POSITIVE_INFINITY;
    const capacityClass = modelSettings?.capabilities?.capacityClass ?? optCaps?.capacityClass;

    const isLocalEndpoint =
      modelSettings?.endpoint === 'ollama' ||
      modelSettings?.isLocal === true ||
      modelSettings?.provider === 'ollama';

    if (hasTpmLimit && tpmLimit <= 32000) {
      // Scale smoothly with real TPM capacity instead of clamping large-context models to 3500
      const windowCap = hasContextWindow ? Math.floor(usableInputWindow * 0.18) : tpmCeiling;
      return Math.max(tierSoftBudgets.tier2, Math.min(tpmCeiling, windowCap));
    }

    if (isLocalEndpoint) {
      const explicitRuntimeCtx = Number(
        modelSettings?.runtimeContextWindow ??
        modelSettings?.ollamaNumCtx ??
        process.env.OLLAMA_CONTEXT_LENGTH ??
        0
      );
      const hasRuntimeCtx = Number.isFinite(explicitRuntimeCtx) && explicitRuntimeCtx > 0;
      const paramB = Number(modelSettings?.parameterCountB ?? 0);
      const isCapableLargeLocal =
        capacityClass === 'standard' ||
        capacityClass === 'flagship' ||
        (!capacityClass && Number.isFinite(paramB) && paramB >= 20 && contextWindow >= 65536 && (modelSettings?.tier ?? 2) <= 2);

      if (hasRuntimeCtx) {
        const safeRuntimeInputCap = Math.max(1024, Math.floor(explicitRuntimeCtx * 0.78));
        const maxCeiling = isCapableLargeLocal ? 32000 : 16000;
        const scaled = Math.min(maxCeiling, safeRuntimeInputCap);
        const floor = Math.min(tierSoftBudgets.local, safeRuntimeInputCap);
        return Math.max(floor, Math.min(scaled, tpmCeiling));
      }

      if (hasContextWindow) {
        const safeDefaultCap = isCapableLargeLocal ? 24000 : 6000;
        const localTarget = Math.min(safeDefaultCap, Math.max(tierSoftBudgets.local, Math.floor(usableInputWindow * 0.18)));
        return Math.max(tierSoftBudgets.local, Math.min(localTarget, tpmCeiling));
      }
      return tierSoftBudgets.local;
    }

    if (hasContextWindow) {
      const tier = modelSettings?.tier;
      const isFlagship = capacityClass === 'flagship' || (tier === 1 && contextWindow >= 200000);
      const isStandard = capacityClass === 'standard' || tier === 1 || contextWindow >= 128000;
      let target: number;
      if (isFlagship) {
        target = Math.min(48000, Math.max(tierSoftBudgets.tier1, Math.floor(usableInputWindow * 0.12)));
      } else if (isStandard) {
        target = Math.min(20000, Math.max(tierSoftBudgets.tier1, Math.floor(usableInputWindow * 0.10)));
      } else {
        target = Math.min(10000, Math.max(tierSoftBudgets.tier2, Math.floor(usableInputWindow * 0.10)));
      }
      if (hasTpmLimit) {
        return Math.max(tierSoftBudgets.tier2, Math.min(target, tpmCeiling));
      }
      return target;
    }

    // 5. Fallback when only tier metadata is provided
    const tier = modelSettings?.tier;
    if (tier === 1) return tierSoftBudgets.tier1;
    if (tier === 2) return tierSoftBudgets.tier2;
    if (tier === 3) return tierSoftBudgets.tier3;

    return tierSoftBudgets.default;
  }

  allocateWorkingSlots(
    targetBudget: number,
    staticTokens: number,
    slotRatios: {
      anchor: number;
      memory: number;
      knowledge: number;
      history: number;
    }
  ): { anchor: number; memory: number; knowledge: number; history: number; available: number } {
    const available = Math.max(0, targetBudget - staticTokens);
    const weightSum =
      (slotRatios.anchor || 0.1) +
      (slotRatios.memory || 0.15) +
      (slotRatios.knowledge || 0.2) +
      (slotRatios.history || 0.3);
    const safeSum = weightSum > 0 ? weightSum : 0.75;

    return {
      anchor: Math.floor((available * (slotRatios.anchor || 0.1)) / safeSum),
      memory: Math.floor((available * (slotRatios.memory || 0.15)) / safeSum),
      knowledge: Math.floor((available * (slotRatios.knowledge || 0.2)) / safeSum),
      history: Math.floor((available * (slotRatios.history || 0.3)) / safeSum),
      available,
    };
  }

  inspectSlots(
    session: Partial<Session>,
    promptParts: { system?: string; user?: string },
    history: ConversationHistoryItem[] = [],
    config: {
      defaultContextWindow: number;
      hardwareBudgetRatio: number;
      slotRatios: {
        static: number;
        anchor: number;
        memory: number;
        knowledge: number;
        history: number;
      };
    }
  ): BudgetSlotsResult {
    const totalBudget = Math.floor(config.defaultContextWindow * config.hardwareBudgetRatio);

    // Measure actual token usage per slot
    const staticUsed = this._estimator.estimateTokens(promptParts.system || '');
    const anchorUsed = this._estimator.estimateTokens(session.context?.layer?.user_answer || session.context?.layer?.task_anchor || '');
    const memoryUsed = this._estimator.estimateTokens(session.context?.layer?.working_memory || '');
    const knowledgeUsed = this._estimator.estimateTokens(session.context?.cache || '');
    const historyUsed = history.reduce((sum, h) => {
      return sum + this._estimator.estimateTokens(h.input || '') + this._estimator.estimateTokens(h.output || '');
    }, 0) + this._estimator.estimateTokens(promptParts.user || '');

    const totalUsed = staticUsed + anchorUsed + memoryUsed + knowledgeUsed + historyUsed;

    const buildSlot = (name: string, ratio: number, used: number) => {
      const allocated = Math.floor(totalBudget * ratio);
      return {
        name,
        allocated,
        used,
        percentage: allocated > 0 ? Math.round((used / allocated) * 100) : 0,
      };
    };

    return {
      slots: {
        static: buildSlot('Slot A: Static System Prompt', config.slotRatios.static, staticUsed),
        anchor: buildSlot('Slot B: Task Anchor & Identity', config.slotRatios.anchor, anchorUsed),
        memory: buildSlot('Slot C: Working Memory & Context Layer', config.slotRatios.memory, memoryUsed),
        knowledge: buildSlot('Slot D: Dynamic Knowledge & Cache', config.slotRatios.knowledge, knowledgeUsed),
        history: buildSlot('Slot E: Conversation & Execution History', config.slotRatios.history, historyUsed),
      },
      totalBudget,
      totalUsed,
      remainingTokens: Math.max(0, totalBudget - totalUsed),
      utilizationRate: Math.round((totalUsed / totalBudget) * 100),
    };
  }
}

export const defaultSlotInspector = new SlotInspector();
export default defaultSlotInspector;
