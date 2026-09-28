// harness/index.js
// Brain Harness — 프롬프트 조립 + 단일 모델 호출 + 1회 가드레일 체크
// 내부 retry 루프 제거: retry 제어는 core/engine.js가 담당합니다.

'use strict';
const outputInterceptor = require('../guards/output-interceptor');
const modelManager = require('../models');
const promptBook = require('../prompts');
const logger = require('../log');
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
   * @param {Object} options - { history, contextLayer, cacheXml }
   * @returns {Promise<string>} 모델 원시 출력 (rawOutput)
   */
  async execute(roleId, templateId, userInput, options = {}) {
    const activeGuards = ['safety', 'agent'];
    const prompt = promptBook.compose(roleId, templateId, activeGuards, userInput, options);

    logger.info(`[Harness] Calling model for role: ${roleId}, template: ${templateId || '(none)'}`);

    const rawOutput = await modelManager.generate(prompt.user, {
      system: prompt.system,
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
