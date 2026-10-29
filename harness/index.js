// harness/index.js
// Brain Harness — 프롬프트 조립 + 단일 모델 호출 + 1회 가드레일 체크
// 내부 retry 루프 제거: retry 제어는 core/engine.js가 담당합니다.

'use strict';
const outputInterceptor = require('../guards/output-interceptor');
const modelManager = require('../models');
const promptBook = require('../prompts');
const logger = require('../log');
const budgetManager = require('../core/budget');
const { buildHarnessInterceptionXml } = require('../protocol/builder');

class Harness {
  /**
   * 프롬프트를 조립하고 모델을 호출합니다.
   * 가드레일을 1회 체크하고, 위반 시 에러를 throw합니다.
   * (retry는 engine에서 제어)
   *
   * @param {string} roleId
   * @param {string} templateId
   * @param {string} userInput
   * @param {Object} options - { history, contextLayer, cacheXml, session }
   * @returns {Promise<string>} 모델 원시 출력 (rawOutput)
   */
  async execute(roleId, templateId, userInput, options = {}) {
    const activeGuards = ['safety', 'agent'];
    try {
      const policy = require('../config/harness-policy.json');
      const roleConfig = policy.role_guardrail_mapping?.[roleId];
      if (roleConfig?.additional_guards && Array.isArray(roleConfig.additional_guards)) {
        activeGuards.push(...roleConfig.additional_guards);
      }
    } catch (_) {}

    const session = options.session || { context: { layer: options.contextLayer, cache: null } };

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

    // 1. Context Budget 검증 및 4단계 컴팩션 가동 (선택된 모델의 ContextWindow 반영)
    const targetModelSettings = modelManager.getModelSettings ? modelManager.getModelSettings(modelOverride) : null;
    const targetLimit = targetModelSettings?.contextWindow || null;
    const budgetCheck = budgetManager.enforceBudget(session, promptBook, roleId, templateId, userInput, options, targetLimit);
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
      // engine에서 처리할 수 있도록 위반 정보를 포함한 XML을 throw
      const feedbackXml = buildHarnessInterceptionXml(check.reason, rawOutput);
      throw new HarnessGuardrailError(check.reason, feedbackXml);
    }

    logger.info(`[Harness] Output passed guardrails.`);
    return rawOutput;
  }

  getLastUsage() {
    return modelManager.getLastUsage();
  }
}

/**
 * 가드레일 위반 에러 타입
 * engine에서 catch하여 feedbackXml을 다음 입력으로 사용합니다.
 */
class HarnessGuardrailError extends Error {
  /**
   * @param {string} reason - 위반 사유
   * @param {string} feedbackXml - 모델에게 보낼 피드백 XML
   */
  constructor(reason, feedbackXml) {
    super(reason);
    this.name = 'HarnessGuardrailError';
    this.feedbackXml = feedbackXml;
  }
}

module.exports = new Harness();
module.exports.HarnessGuardrailError = HarnessGuardrailError;
