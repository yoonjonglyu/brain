// harness/index.ts
// Brain Harness — prompt assembly + single model call + single guardrail check

import outputInterceptor from '../guards/output-interceptor.js';
import promptBook from '../prompts/index.js';
import logger from '../infra/log/index.js';
import budgetManager from '../core/context/budget.js';
import { buildHarnessInterceptionXml } from '../protocol/builder.js';
import PATHS from '../infra/paths.js';
import { readJson } from '../infra/fs-utils.js';
import type { Session } from 'types';
import modelManager from '../models/index.js';
import { resolveModelCapabilities } from '../models/capabilities.js';
import orchestrator from '../core/skills/orchestrator.js';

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
  public category: GuardrailErrorCategory;

  constructor(reason: string, feedbackXml: string, category?: GuardrailErrorCategory) {
    super(reason);
    this.name = 'HarnessGuardrailError';
    this.feedbackXml = feedbackXml;
    this.category = category || classifyGuardrailReason(reason);
  }
}

export class Harness {
  private _lastParsedCache = new Map<string, any>();

  async execute(roleId: string, templateId: string, userInput: string, options: Record<string, any> = {}): Promise<string> {
    const activeGuardSet = new Set<string>(['agent']);
    try {
      const profile = orchestrator.getProfile ? orchestrator.getProfile(roleId) : null;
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

    // Support per-session model selection (while respecting runtime mock/override active models)
    const activeGlobal = modelManager.getActiveModelId ? modelManager.getActiveModelId() : null;
    const sessionModel = session?.context?.model || session?.context?.activeModel || null;
    const isCustomActive = activeGlobal && !modelManager.modelSettings?.[activeGlobal]?.endpoint;
    let modelOverride =
      !isCustomActive && sessionModel && modelManager.models?.has(sessionModel)
        ? sessionModel
        : activeGlobal;

    if (options.modelOverride && modelManager.models?.has(options.modelOverride)) {
      modelOverride = options.modelOverride;
    }
    if (!isCustomActive && modelOverride && typeof (modelManager as any).resolveHealthyModelId === 'function') {
      modelOverride = (modelManager as any).resolveHealthyModelId(modelOverride, {
        requiresVision: Array.isArray(options.images) && options.images.length > 0,
      });
    }

    // 1. Validate context budget and trigger 4-stage compaction (reflecting selected model capabilities/contextWindow)
    const targetModelSettings = modelManager.getModelSettings ? modelManager.getModelSettings(modelOverride) : null;
    const targetLimit = targetModelSettings?.contextWindow || null;
    options.modelCapabilities = modelManager.getModelCapabilities
      ? modelManager.getModelCapabilities(modelOverride || undefined)
      : resolveModelCapabilities(targetModelSettings || undefined, modelManager.modelDefaults);
    const budgetCheck = await budgetManager.enforceBudgetAsync(session, promptBook, roleId, templateId, userInput, options, targetLimit);
    if (budgetCheck.compacted && typeof options.onCompacted === 'function') {
      options.onCompacted(budgetCheck);
    }
    const prompt = budgetCheck.prompt;

    logger.info(`[Harness] Calling model for role: ${roleId}, template: ${templateId || '(on-demand)'} (Model: ${modelOverride}, Estimated tokens: ${budgetCheck.totalTokens}/${budgetCheck.targetBudget})`);

    const rawOutput = await modelManager.generate(prompt.user, {
      system: prompt.system,
      modelOverride,
      sessionId: (session as any)?.sessionId || (session as any)?.id || '',
      ...(options._callMeta ? { _callMeta: options._callMeta } : {}),
      ...(Array.isArray(options.images) && options.images.length > 0 ? { images: options.images } : {}),
    });

    // Single guardrail check
    const check = outputInterceptor.intercept(rawOutput, roleId);
    if (!check.isValid) {
      logger.warn(`[Harness] Guardrail breached: ${check.reason}`);
      const feedbackXml = buildHarnessInterceptionXml(check.reason || 'Guardrail breached', rawOutput);
      throw new HarnessGuardrailError(check.reason || 'Guardrail breached', feedbackXml);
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
