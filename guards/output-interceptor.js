// guards/output-interceptor.js
const fs = require('fs');
const path = require('path');

class OutputInterceptor {
  constructor() {
    this.policyPath = path.join(__dirname, '../config/harness-policy.json');
    this.loadPolicy();
  }

  /**
   * 하네스 정책 설정을 실시간성 확보를 위해 로드합니다.
   */
  loadPolicy() {
    try {
      const rawData = fs.readFileSync(this.policyPath, 'utf8');
      this.policy = JSON.parse(rawData);
    } catch (error) {
      // 정책 파일 로드 실패 시 하드코딩된 기본값(Fallback) 설정
      this.policy = {
        global_security: { forbidden_commands: [], forbidden_keywords: [] },
        role_guardrail_mapping: {}
      };
    }
  }

  /**
   * 모델의 출력을 통합 검증하는 메인 메서드
   * @param {string} rawOutput - 모델이 생성한 원본 텍스트
   * @param {string} roleId - 현재 수행 중인 에이전트 역할 (e.g., 'developer')
   * @returns {Object} { isValid: boolean, reason: string|null }
   */
  intercept(rawOutput, roleId) {
    // 런타임 중 정책 변경을 반영하기 위해 최신 정책 상태 로드
    this.loadPolicy();

    // 1. 글로벌 보안 검사 (위험 명령어 및 금지 키워드 검사)
    const securityCheck = this._checkGlobalSecurity(rawOutput);
    if (!securityCheck.isValid) {
      return securityCheck;
    }

    // 2. 역할(Role) 기반 규격/포맷 검사
    const formatCheck = this._checkRoleFormat(rawOutput, roleId);
    if (!formatCheck.isValid) {
      return formatCheck;
    }

    return { isValid: true, reason: null };
  }

  /**
   * 내부 메서드: 글로벌 위험 요소 검사
   */
  _checkGlobalSecurity(text) {
    const { forbidden_commands, forbidden_keywords } = this.policy.global_security;

    // 위험 시스템 명령어 스캔
    for (const cmd of forbidden_commands) {
      if (text.includes(cmd)) {
        return { isValid: false, reason: `Security Violation: Forbidden command [${cmd}] detected.` };
      }
    }

    // 탈옥 유도 키워드 스캔
    for (const keyword of forbidden_keywords) {
      if (text.includes(keyword)) {
        return { isValid: false, reason: `Security Violation: Jailbreak trigger keyword detected.` };
      }
    }

    return { isValid: true };
  }

  /**
   * 내부 메서드: 역할별 포맷 무결성 검사
   */
  _checkRoleFormat(text, roleId) {
    const roleConfig = this.policy.role_guardrail_mapping[roleId];
    if (!roleConfig) return { isValid: true }; // 매핑된 가드레일 정책이 없으면 통과

    // XML 규격 및 필수 태그 검사 (e.g., developer)
    if (roleConfig.require_xml_format && roleConfig.enforce_tags) {
      for (const tag of roleConfig.enforce_tags) {
        const openTag = `<${tag}>`;
        const closeTag = `</${tag}>`;

        // 태그가 열고 닫히는 무결성 구조를 가졌는지 정밀 검사
        if (!text.includes(openTag) || !text.includes(closeTag)) {
          return { isValid: false, reason: `Format Error: Missing required XML tag <${tag}>.` };
        }
        
        if (text.indexOf(openTag) > text.indexOf(closeTag)) {
          return { isValid: false, reason: `Format Error: Invalid XML tag order for <${tag}>.` };
        }
      }
    }

    // JSON 규격 검사 (e.g., secretary)
    if (roleConfig.require_json_format) {
      try {
        // 답변 내용 중 JSON 블록만 추출하여 파싱 시도
        const jsonMatch = text.match(/\{[\s\S]*\}/);
        if (!jsonMatch) {
          return { isValid: false, reason: "Format Error: No valid JSON object block found." };
        }
        JSON.parse(jsonMatch[0]);
      } catch (e) {
        return { isValid: false, reason: "Format Error: Failed to parse output as valid JSON." };
      }
    }

    return { isValid: true };
  }
}

module.exports = new OutputInterceptor();