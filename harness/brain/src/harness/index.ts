// harness/index.ts
// Brain Harness — prompt assembly + single model call + single guardrail check

import outputInterceptor from '../guards/output-interceptor.js';
import promptBook from '../prompts/index.js';
import logger from '../infra/log/index.js';
import { buildHarnessInterceptionXml } from '../protocol/builder.js';
import PATHS from '../infra/paths.js';
import { readJson } from '../infra/fs-utils.js';
import type { ExecutionStats, Session, TurnInput, TurnFeedbackPayload } from 'types';
import modelManager from '../models/index.js';
import { resolveModelCapabilities } from '../models/capabilities.js';
import proprioceptionMonitor from '../infra/telemetry/index.js';
import { getHarnessCoreHooks } from './runtime-hooks.js';

export type GuardrailErrorCategory = 'xml_format' | 'security';

export function classifyGuardrailReason(reason: string = ''): GuardrailErrorCategory {
  if (
    reason.startsWith('Schema Violation:') ||
    reason.startsWith('Format Error:') ||
    reason.startsWith('Direction Violation:')
  ) {
    return 'xml_format';
  }
  return 'security';
}

export class HarnessGuardrailError extends Error {
  public feedbackXml: string;
  public feedback?: TurnFeedbackPayload;
  public category: GuardrailErrorCategory;
  public modelId?: string;

  constructor(
    reason: string,
    feedbackXml: string,
    category?: GuardrailErrorCategory,
    modelId?: string,
    feedback?: TurnFeedbackPayload
  ) {
    super(reason);
    this.name = 'HarnessGuardrailError';
    this.feedbackXml = feedbackXml;
    this.feedback = feedback;
    this.category = category || classifyGuardrailReason(reason);
    this.modelId = modelId;
  }
}

export class Harness {
  private _lastParsedCache = new Map<string, any>();

  /** Account for each response once, even when output validation rejects it. */
  async executeWithStats(stats: ExecutionStats, roleId: string, templateId: string, input: TurnInput, options: Record<string, any>): Promise<string> {
    const meta = options._callMeta ?? {};
    let completed = false;
    let rejected = false;
    try {
      const output = await this.execute(roleId, templateId, input, { ...options, _callMeta: meta });
      completed = true;
      return output;
    } catch (error) {
      rejected = error instanceof HarnessGuardrailError;
      throw error;
    } finally {
      // Legacy adapters only expose getLastUsage on success. Never use it for errors.
      if (completed || rejected || meta.usage) {
        const usage = meta.usage ?? (completed ? this.getLastUsage?.() : undefined);
        stats.apiCalls++;
        stats.tokens += usage?.total || 0;
        stats.promptTokens = (stats.promptTokens || 0) + (usage?.prompt || 0);
        stats.completionTokens = (stats.completionTokens || 0) + (usage?.completion || 0);
      }
    }
  }

  async execute(roleId: string, templateId: string, userInput: TurnInput, options: Record<string, any> = {}): Promise<string> {
    const activeGuardSet = new Set<string>(['agent']);
    try {
      const getProfile = getHarnessCoreHooks().getProfile;
      const profile = getProfile ? getProfile(roleId) : null;
      if (Array.isArray(profile?.guards)) {
        for (const g of profile.guards) {
          if (typeof g === 'string' && g.trim()) activeGuardSet.add(g.trim());
        }
      }
    } catch (err: any) {
      logger.debug(`[Harness] Profile guard lookup skipped for role '${roleId}': ${err?.message || err}`);
    }
    try {
      const policy = readJson<any>(PATHS.policy);
      const roleConfig = policy?.role_guardrail_mapping?.[roleId];
      if (roleConfig?.additional_guards && Array.isArray(roleConfig.additional_guards)) {
        for (const g of roleConfig.additional_guards) {
          if (typeof g === 'string' && g.trim()) activeGuardSet.add(g.trim());
        }
      }
    } catch (err: any) {
      logger.debug(`[Harness] Policy read skipped for role '${roleId}': ${err?.message || err}`);
    }

    options.guards = options.guards || Array.from(activeGuardSet);

    const session: Session = options.session || { context: { layer: options.contextLayer, cache: null } };

    // Support per-session model selection with dead-pin self-healing
    const activeGlobal = modelManager.getActiveModelId ? modelManager.getActiveModelId() : null;
    const isCustomActive = activeGlobal && !modelManager.modelSettings?.[activeGlobal]?.endpoint;
    let sessionModel: string | null = session?.context?.model || session?.context?.activeModel || null;
    if (!isCustomActive && sessionModel && typeof (modelManager as any).resolveActiveSessionModel === 'function') {
      const healed = (modelManager as any).resolveActiveSessionModel(session);
      sessionModel = healed.modelId;
    }
    let modelOverride =
      !isCustomActive && sessionModel && modelManager.models?.has(sessionModel)
        ? sessionModel
        : activeGlobal;

    if (options.modelOverride && modelManager.models?.has(options.modelOverride)) {
      modelOverride = options.modelOverride;
    } else if (!isCustomActive && (options.modelOverride || (sessionModel && !modelManager.models?.has(sessionModel)))) {
      throw new Error('Selected model is not registered. Choose a configured model explicitly.');
    }
    if (!isCustomActive && modelOverride && typeof (modelManager as any).resolveHealthyModelId === 'function') {
      modelOverride = (modelManager as any).resolveHealthyModelId(modelOverride, {
        requiresVision: Array.isArray(options.images) && options.images.length > 0,
      });
    }

    // 1. Validate context budget and trigger 4-stage compaction (reflecting routed/healthy model capabilities/contextWindow)
    const targetModelSettings = modelManager.getModelSettings ? modelManager.getModelSettings(modelOverride) : null;
    const targetLimit = targetModelSettings?.contextWindow || null;
    const baseCapabilities = modelManager.getModelCapabilities
      ? modelManager.getModelCapabilities(modelOverride || undefined)
      : resolveModelCapabilities(targetModelSettings || undefined, modelManager.modelDefaults);
    const hostPressure = proprioceptionMonitor.sample();
    const resolvedCapabilities = hostPressure.preferCompactContext && !baseCapabilities?.compactPromptMode
      ? { ...baseCapabilities, compactPromptMode: true }
      : baseCapabilities;
    options.modelCapabilities = resolvedCapabilities;
    const budgetOptions = {
      ...options,
      modelOverride,
      modelCapabilities: resolvedCapabilities,
    };
    // Autonomous budget checks must not trigger an extra paid semantic-compaction call.
    const dollRemaining = session.context?.unattendedDoll === true ? Number(options.dollRemainingTokens) : NaN;
    const boundedDoll = Number.isFinite(dollRemaining);
    if (session.context?.unattendedDoll === true && !boundedDoll) throw new Error('Doll run has no valid token budget');
    const coreHooks = getHarnessCoreHooks();
    if (!coreHooks.enforceBudget || !coreHooks.enforceBudgetAsync) {
      throw new Error('[Harness] Core budget hooks are not registered (import core/context/budget.js or composition/bootstrap.js).');
    }
    const budgetCheck = boundedDoll
      ? coreHooks.enforceBudget(session, promptBook, roleId, templateId, userInput, budgetOptions, targetLimit)
      : await coreHooks.enforceBudgetAsync(session, promptBook, roleId, templateId, userInput, budgetOptions, targetLimit);
    // Input count is estimated; leave headroom and allow enough output budget for thinking models.
    const dollOutputCap = boundedDoll ? Math.min(4096, Math.floor(dollRemaining - Math.ceil(budgetCheck.totalTokens * 1.1))) : undefined;
    if (dollOutputCap !== undefined && dollOutputCap < 64) throw new Error('Doll token budget cannot fit the assembled prompt');
    if (budgetCheck.compacted && typeof options.onCompacted === 'function') {
      options.onCompacted(budgetCheck);
    }
    const prompt = budgetCheck.prompt;

    logger.info(`[Harness] Calling model for role: ${roleId}, template: ${templateId || '(on-demand)'} (Model: ${modelOverride}, Estimated tokens: ${budgetCheck.totalTokens}/${budgetCheck.targetBudget})`);

    const activeSignal: AbortSignal | undefined =
      options.signal || (session?.context as any)?._activeAbortSignal || undefined;
    if (activeSignal?.aborted) {
      const abortErr: any = new Error('Execution aborted by kill-switch');
      abortErr.name = 'AbortError';
      throw abortErr;
    }

    const rawOutput = await modelManager.generate(prompt.user, {
      system: prompt.system,
      modelOverride,
      ...(activeSignal ? { signal: activeSignal } : {}),
      ...(dollOutputCap !== undefined ? { dollOutputCap } : {}),
      sessionId: (session as any)?.sessionId || (session as any)?.id || '',
      ...(Array.isArray(options.excludeModelIds) && options.excludeModelIds.length > 0
        ? { excludeModelIds: options.excludeModelIds }
        : {}),
      ...(options._callMeta ? { _callMeta: options._callMeta } : {}),
      ...(Array.isArray(options.images) && options.images.length > 0 ? { images: options.images } : {}),
    });

    const usedModelId = options._callMeta?.modelId || modelOverride || undefined;

    // Single guardrail check
    const check = outputInterceptor.intercept(rawOutput, roleId);
    if (!check.isValid) {
      const reason = check.reason || 'Guardrail breached';
      logger.warn(`[Harness] Guardrail breached: ${reason}`);
      const category = classifyGuardrailReason(reason);
      if (category === 'xml_format' && usedModelId && typeof (modelManager as any).recordModelSchemaBreach === 'function') {
        (modelManager as any).recordModelSchemaBreach(usedModelId, reason);
      }
      const feedback: TurnFeedbackPayload = {
        kind: 'system_feedback',
        subtype: 'harness_interception',
        breachReason: reason,
        brokenOutput: rawOutput,
      };
      const feedbackXml = buildHarnessInterceptionXml(reason, rawOutput);
      throw new HarnessGuardrailError(reason, feedbackXml, category, usedModelId, feedback);
    }

    if (usedModelId && typeof (modelManager as any).recordModelToolSuccess === 'function') {
      (modelManager as any).recordModelToolSuccess(usedModelId);
    }

    if (check.parsed) {
      this._lastParsedCache.set(rawOutput, check.parsed);
      if (this._lastParsedCache.size > 16) {
        const oldest = this._lastParsedCache.keys().next().value;
        if (oldest !== undefined) this._lastParsedCache.delete(oldest);
      }
    }
    logger.info(`[Harness] Output passed guardrails.`);
    return rawOutput;
  }

  getLastParsed(rawOutput?: string): any | null {
    if (this._lastParsedCache.size === 0) return null;
    if (rawOutput !== undefined) {
      return this._lastParsedCache.get(rawOutput) ?? null;
    }
    let last: any = null;
    for (const v of this._lastParsedCache.values()) last = v;
    return last;
  }

  getLastUsage(): any {
    return modelManager.getLastUsage();
  }

  getLastModelId(): string | null {
    return (modelManager as any).lastSucceededModelId || null;
  }
}

const defaultHarness = new Harness();
export default defaultHarness;
