// harness/index.ts
// Brain Harness — 프롬프트 조립 + 단일 모델 호출 + 1회 가드레일 체크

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
  async execute(roleId: string, templateId: string, userInput: string, options: Record<string, any> = {}): Promise<string> {
    const activeGuards = ['agent'];
    try {
      const policy = readJson<any>(PATHS.policy);
      const roleConfig = policy?.role_guardrail_mapping?.[roleId];
      if (roleConfig?.additional_guards && Array.isArray(roleConfig.additional_guards)) {
        activeGuards.push(...roleConfig.additional_guards);
      }
    } catch (_) {}

    options.guards = options.guards || activeGuards;

    const session: Session = options.session || { context: { layer: options.contextLayer, cache: null } };

    // 세션별 지정 모델 지원 (단, 런타임에 mock/오버라이드 활성 모델이 설정된 경우 이를 존중)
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

    // 1. Context Budget 검증 및 4단계 컴팩션 가동 (선택된 모델의 역량/ContextWindow 반영)
    const targetModelSettings = modelManager.getModelSettings ? modelManager.getModelSettings(modelOverride) : null;
    const targetLimit = targetModelSettings?.contextWindow || null;
    options.modelCapabilities = modelManager.getModelCapabilities
      ? modelManager.getModelCapabilities(modelOverride || undefined)
      : resolveModelCapabilities(targetModelSettings || undefined, modelManager.modelDefaults);
    const budgetCheck = await budgetManager.enforceBudgetAsync(session, promptBook, roleId, templateId, userInput, options, targetLimit);
    const prompt = budgetCheck.prompt;

    logger.info(`[Harness] Calling model for role: ${roleId}, template: ${templateId || '(none)'} (Model: ${modelOverride}, Estimated tokens: ${budgetCheck.totalTokens}/${budgetCheck.targetBudget})`);

    const rawOutput = await modelManager.generate(prompt.user, {
      system: prompt.system,
      modelOverride,
    });

    // 가드레일 1회 체크
    const check = outputInterceptor.intercept(rawOutput, roleId);
    if (!check.isValid) {
      logger.warn(`[Harness] Guardrail breached: ${check.reason}`);
      const feedbackXml = buildHarnessInterceptionXml(check.reason || 'Guardrail breached', rawOutput);
      throw new HarnessGuardrailError(check.reason || 'Guardrail breached', feedbackXml);
    }

    logger.info(`[Harness] Output passed guardrails.`);
    return rawOutput;
  }

  getLastUsage(): any {
    return modelManager.getLastUsage();
  }
}

const defaultHarness = new Harness();
export default defaultHarness;
