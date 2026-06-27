// src/harness-core.js
const fs = require('fs');
const path = require('path');
const outputInterceptor = require('../guards/output-interceptor');
const modelManager = require('../models'); // 대표님의 MODELS.md 기반
const promptBook = require('../prompts'); // 대표님의 PROMPTS.md 기반
const logger = require('../log'); // 대표님의 LOGGING.md 기반

class HarnessCore {
  constructor() {
    this.policyPath = path.join(__dirname, '../config/harness-policy.json');
    // 로거는 메인 엔트리에서 init(path) 되었다고 가정합니다.
  }

  /**
   * 정책 파일에서 최신 피드백 루프 설정을 가져옵니다.
   */
  _getFeedbackSettings() {
    try {
      const policy = JSON.parse(fs.readFileSync(this.policyPath, 'utf8'));
      return (
        policy.feedback_loop_settings || {
          max_retry_count: 3,
          backoff_delay_ms: 100,
        }
      );
    } catch {
      return { max_retry_count: 3, backoff_delay_ms: 100 };
    }
  }

  /**
   * 밀리초 단위로 비동기 대기(Backoff)를 수행합니다.
   */
  _sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * 하네스 제어 파이프라인을 관장하는 핵심 실행 메서드
   * @param {string} roleId - 에이전트 역할 ID (e.g., 'developer')
   * @param {string} templateId - 업무 템플릿 파일명 (e.g., 'task-routing')
   * @param {string} userInput - 사용자의 날것의 입력 데이터
   * @param {array} history - 이전 컨텍스트
   */
  async execute(roleId, templateId, userInput, history = []) {
    const settings = this._getFeedbackSettings();
    let retryCount = 0;

    const activeGuards = ['safety', 'agent']; // 정책 기반 활성화 가드레일 목록
    // 대표님의 명세서 규칙에 기반하여 최초 가드레일 태그 추출 후 프롬프트 조립
    // 대표님 구조: compose(role, template, guards, input)
    let currentPrompt = promptBook.compose(
      roleId,
      templateId,
      activeGuards,
      userInput,
    );
    // history가 있다면 프롬프트의 user 메시지에 이전 대화 추가
    if (history.length > 0) {
      currentPrompt.user += `\n\n[CONVERSATION HISTORY]\n${history.join('\n')}`;
    }

    logger.info(`[Harness Started] Initializing task for role: ${roleId}`, {
      templateId,
    });

    while (retryCount <= settings.max_retry_count) {
      try {
        // 1. 추상화된 모델 인프라 호출 (대표님 구조: modelManager.generate)
        const rawOutput = await modelManager.generate(currentPrompt.user, {
          system: currentPrompt.system,
        });
        // 2. 하네스 가드레일 작동 (출력 인터셉터 레이어 검증)
        const checkResult = outputInterceptor.intercept(rawOutput, roleId);

        if (checkResult.isValid) {
          logger.info(
            `[Harness Success] Output cleared guardrails successfully.`,
            { roleId, retryCount },
          );
          return rawOutput; // 무결성 검증 통과 완료 -> 안전한 데이터 리턴
        }

        // 3. 검증 실패 시 피드백 루프(Retry) 작동
        retryCount++;
        logger.warn(
          `[Harness Alert] Guardrail breached on attempt ${retryCount}: ${checkResult.reason}`,
          { roleId },
        );

        if (retryCount > settings.max_retry_count) {
          break; // 최대 카운트를 넘으면 루프 탈출 후 에러 핸들링
        }

        // 4. 모델에게 전달할 '자가 교정용 피드백 프롬프트' 동적 조립
        // 사용자는 이 과정을 전혀 보지 못하며, 백그라운드에서 하네스가 모델을 코너로 몰아세웁니다.
        currentPrompt = this._composeFeedbackPrompt(
          currentPrompt,
          rawOutput,
          checkResult.reason,
        );

        // 지연 처리(Backoff) 적용 후 재시도
        if (settings.backoff_delay_ms > 0) {
          await this._sleep(settings.backoff_delay_ms);
        }
      } catch (error) {
        logger.error(
          `[Harness Critical] Exception occurred during execution loop`,
          { error: error.message, roleId, retryCount },
        );
        throw error;
      }
    }

    // 5. 끝까지 규격을 못 맞춘 경우 서킷 브레이킹 (보안 및 서버 자원 보호)
    logger.error(
      `[Harness Blocked] Execution stopped. Model failed to comply with requirements after ${settings.max_retry_count} retries.`,
      { roleId },
    );
    throw new Error(
      `[Harness Control Failure] 규격 통제 한계 초과 (에이전트: ${roleId}). 출력 규격을 준수하지 못했습니다.`,
    );
  }

  /**
   * 내부 메서드: 모델이 잘못을 인지하고 올바른 출력을 하도록 피드백 컨텍스트를 주입합니다.
   */
  _composeFeedbackPrompt(previousPrompt, brokenOutput, breachReason) {
    // 대표님의 객체형 메시지 구조(System + User 배열 형태 등) 무결성을 깨지 않기 위해
    // 이전 프롬프트 컨텍스트 뒤에 하네스의 사후 지시 명령을 인젝션(Injection)합니다.
    const feedbackMessage = {
      role: 'user',
      content: `\n\n[SYSTEM WARNING / HARNESS INTERCEPTION]\n당신의 이전 답변은 시스템의 가드레일 정책을 위반했습니다.\n이유: ${breachReason}\n\n당신이 출력한 위반 텍스트:\n"""\n${brokenOutput}\n"""\n\n지침을 완벽하게 재확인하고, 규칙(XML 태그 무결성 또는 JSON 포맷)을 100% 칼같이 준수하여 오직 올바른 출력 본문만 다시 답변하십시오.`,
    };

    // 기존 프롬프트 구조에 메시지를 누적시켜 컨텍스트가 이어지도록 처리합니다.
    if (Array.isArray(previousPrompt)) {
      return [...previousPrompt, feedbackMessage];
    } else if (previousPrompt && typeof previousPrompt === 'object') {
      // 복합 객체일 경우 내부에 유저 메시지 히스토리에 푸시하는 형태로 결합
      const updated = { ...previousPrompt };
      if (updated.messages) {
        updated.messages.push(feedbackMessage);
      } else {
        updated.user_input =
          (updated.user_input || '') + feedbackMessage.content;
      }
      return updated;
    }
    return previousPrompt + feedbackMessage.content;
  }
}

module.exports = new HarnessCore();
