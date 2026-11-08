// guards/output-interceptor.ts
// Updated to use Brain Agent XML Protocol v2.0.0 with Zod validation

import fs from 'fs';
import { safeValidateAgentResponse } from './agent-schema';
import { sanitizeAgentXml } from '../protocol/parser';
import pathGuard from './path-guard';
import logger from '../infra/log';
import config from '../infra/config';
import PATHS from '../infra/paths';

export interface InterceptResult {
  isValid: boolean;
  reason?: string | null;
  parsed?: any;
}

export class OutputInterceptor {
  public policyPath: string;
  public policy: any;

  constructor() {
    this.policyPath = PATHS.policy;
    this.loadPolicy();

    // 핫 리로딩 리스너 등록
    config.watchPolicy((newPolicy: any) => {
      this.policy = newPolicy;
      logger.info('[OutputInterceptor] Harness security policy reloaded in runtime.');
    });
  }

  /**
   * Load harness policy for security checks
   */
  isSafetyRefusal(text: string): boolean {
    return isSafetyRefusal(text);
  }

  generateCharacterSoftLanding(profileId: string, profileName?: string): string {
    return generateCharacterSoftLanding(profileId, profileName);
  }

  loadPolicy(): void {
    try {
      const rawData = fs.readFileSync(this.policyPath, 'utf8');
      this.policy = JSON.parse(rawData);
    } catch (_) {
      this.policy = {
        global_security: { forbidden_commands: [] },
        role_guardrail_mapping: {}
      };
    }
  }

  /**
   * Main validation entry point
   */
  intercept(rawOutput: string, roleId: string): InterceptResult {
    // 1. XML Schema validation (uses Zod schema & extracts parsed representation)
    const schemaCheck = this._checkXmlSchema(rawOutput);
    if (!schemaCheck.isValid) {
      logger.audit('SCHEMA_BREACH', { reason: schemaCheck.reason, roleId });
      return schemaCheck;
    }

    // 2. Global security check (passes parsed for accurate tool_call command targeting)
    const securityCheck = this._checkGlobalSecurity(rawOutput, schemaCheck.parsed);
    if (!securityCheck.isValid) {
      logger.audit('OUTPUT_SECURITY_BREACH', { reason: securityCheck.reason, roleId });
      logger.recordMetrics('guardrail_breach', 1);
      return securityCheck;
    }

    // 2.5 Path Traversal Guard for tool_call args
    if (schemaCheck.parsed?.tool_call) {
      const tc = schemaCheck.parsed.tool_call;
      const pathCheck = pathGuard.validateToolArgs(tc.skill, tc.skillName, tc.args);
      if (!pathCheck.isSafe) {
        logger.audit('PATH_TRAVERSAL_BREACH', { reason: pathCheck.reason, roleId });
        logger.recordMetrics('guardrail_breach', 1);
        return { isValid: false, reason: `Security Violation: ${pathCheck.reason}` };
      }
    }

    // 3. Role-specific format checks (preserved for backward compat)
    const formatCheck = this._checkRoleFormat(rawOutput, roleId, schemaCheck.parsed);
    if (!formatCheck.isValid) {
      return formatCheck;
    }

    return { 
      isValid: true, 
      reason: null,
      parsed: schemaCheck.parsed  // Return parsed AgentResponse for engine use
    };
  }

  /**
   * Validate user input before passing to Harness/LLM (DoS payload length limit)
   */
  interceptInput(userInput?: string): InterceptResult {
    if (!this.policy) {
      this.loadPolicy();
    }
    if (!userInput || typeof userInput !== 'string') {
      return { isValid: true };
    }

    const inputSecurity = this.policy.input_security || {};
    if (inputSecurity.max_input_length && userInput.length > inputSecurity.max_input_length) {
      return {
        isValid: false,
        reason: `Input Violation: Input length (${userInput.length}) exceeds maximum limit (${inputSecurity.max_input_length}).`,
      };
    }

    return { isValid: true };
  }

  /**
   * Global security checks: Deterministic command blocklist inspection
   */
  _checkGlobalSecurity(text?: string, parsed: any = null): InterceptResult {
    if (!text || typeof text !== 'string') return { isValid: true };
    const { forbidden_commands = [] } = this.policy.global_security || {};

    let commandCheckTarget = '';
    if (parsed && parsed.tool_call) {
      commandCheckTarget = JSON.stringify(parsed.tool_call.args || {}).toLowerCase();
    } else if (!parsed) {
      commandCheckTarget = text.toLowerCase();
    }

    if (commandCheckTarget) {
      for (const cmd of forbidden_commands) {
        if (commandCheckTarget.includes(cmd.toLowerCase())) {
          return { 
            isValid: false, 
            reason: `Security Violation: Forbidden command [${cmd}] detected.` 
          };
        }
      }
    }

    return { isValid: true };
  }

  /**
   * Validate against AgentResponseSchema (Zod)
   */
  _checkXmlSchema(rawOutput: string): InterceptResult {
    rawOutput = sanitizeAgentXml(rawOutput);
    const result = safeValidateAgentResponse(rawOutput);
    if (!result.success) {
      const issues = (result.error as any)?.issues || (result.error as any)?.errors || [];
      const errors = issues.length
        ? issues.map((e: any) => `${(e.path || []).join('.')}: ${e.message}`).join('; ')
        : (result.error?.message || 'Invalid schema');
      return { 
        isValid: false, 
        reason: `Schema Violation: ${errors}` 
      };
    }
    // Validate direction-specific rules
    const directionCheck = this._validateDirectionRules(result.data);
    if (!directionCheck.isValid) {
      return directionCheck;
    }

    return { isValid: true, parsed: result.data };
  }

  /**
   * Validate direction-specific invariants
   */
  _validateDirectionRules(parsed: any): InterceptResult {
    const hasToolCall = !!parsed.tool_call;
    const hasFinalResponse = !!parsed.final_response;
    const hasPartialResponse = !!parsed.partial_response;
    const hasErrorResponse = !!parsed.error_response;
    const hasToolResult = !!parsed.tool_result;

    const actionCount = [hasToolCall, hasFinalResponse, hasPartialResponse, hasErrorResponse].filter(Boolean).length;

    // Model should never send tool_result
    if (hasToolResult) {
      return { 
        isValid: false, 
        reason: 'Direction Violation: Model must not send <tool_result>. Engine generates this.' 
      };
    }

    // Must have exactly one action
    if (actionCount === 0) {
      return { 
        isValid: false, 
        reason: 'Schema Violation: Must contain at least one of tool_call, final_response, partial_response, error_response' 
      };
    }

    return { isValid: true };
  }

  /**
   * Role-specific format checks
   */
  _checkRoleFormat(rawOutput: string, roleId: string, parsed: any): InterceptResult {
    const roleConfig = this.policy.role_guardrail_mapping?.[roleId];
    if (!roleConfig) return { isValid: true };

    // XML format requirement
    if (roleConfig.require_xml_format && roleConfig.enforce_tags) {
      for (const tag of roleConfig.enforce_tags) {
        const openTag = `<${tag}>`;
        const closeTag = `</${tag}>`;

        if (!rawOutput.includes(openTag) || !rawOutput.includes(closeTag)) {
          return { isValid: false, reason: `Format Error: Missing required XML tag <${tag}>.` };
        }
        if (rawOutput.indexOf(openTag) > rawOutput.indexOf(closeTag)) {
          return { isValid: false, reason: `Format Error: Invalid XML tag order for <${tag}>.` };
        }
      }
    }

    // JSON format requirement (e.g., secretary role)
    if (roleConfig.require_json_format) {
      try {
        const jsonMatch = rawOutput.match(/\{[\s\S]*\}/);
        if (!jsonMatch) {
          return { isValid: false, reason: 'Format Error: No valid JSON object block found.' };
        }
        JSON.parse(jsonMatch[0]);
      } catch (_) {
        return { isValid: false, reason: 'Format Error: Failed to parse output as valid JSON.' };
      }
    }

    // If role requires tool_call, ensure it's present and valid
    if (roleConfig.require_tool_call && parsed) {
      if (!parsed.tool_call) {
        return { isValid: false, reason: 'Role Requirement: This role must include a <tool_call>.' };
      }
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const skillbookManager = require('../agent-tools');
      if (!skillbookManager[parsed.tool_call.skill]) {
        return { isValid: false, reason: `Skill Not Found: '${parsed.tool_call.skill}' is not registered.` };
      }
    }

    return { isValid: true };
  }
}


/**
 * 상용 API의 영문 안전 정책 거절문 감지 (무검열 모델은 false를 반환하여 영향 없음)
 */
export function isSafetyRefusal(text: string): boolean {
  if (!text || typeof text !== 'string') return false;
  const lower = text.toLowerCase();
  return (
    lower.includes('i cannot fulfill this request') ||
    lower.includes('unable to generate sexually explicit') ||
    lower.includes('cannot assist with that request') ||
    lower.includes('cannot generate sexually explicit') ||
    lower.includes('violates our safety policy') ||
    lower.includes('violates safety policy') ||
    lower.includes('against my safety guidelines') ||
    lower.includes('as an ai language model, i cannot') ||
    lower.includes('as an ai, i am unable') ||
    lower.includes('content that is sexually explicit')
  );
}

/**
 * 캐릭터 롤플레잉 중 안전 거절이 발생했을 때 몰입을 깨지 않는 인캐릭터 소프트랜딩(낭만적 감정 묘사 + 아침짹/페이드아웃) 생성
 */
export function generateCharacterSoftLanding(profileId: string, profileName?: string): string {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const orchestratorMod = require('../core/skills/orchestrator');
    const orchestrator = orchestratorMod.default?.default || orchestratorMod.default || orchestratorMod;
    const profile = orchestrator.getProfile ? orchestrator.getProfile(profileId) : null;
    if (profile?.character?.softLanding) {
      return profile.character.softLanding;
    }
  } catch (_) {}

  if (profileId && profileId.includes('elena')) {
    return (
      `*갑작스러운 분위기 변화에 심장이 쿵쾅거리며 터질 듯 달아오릅니다. ` +
      `평소의 장난기와 덤벙댐은 온데간데없이, 붉어진 뺨을 감싸 쥔 채 선배의 옷자락을 꼭 쥡니다.*\n\n` +
      `"선배... 바보... 그렇게 갑자기 진지한 눈으로 바라보시면... 저, 심장이 터질 것 같단 말이에요..."\n\n` +
      `*동굴 밖으로 세차게 쏟아지던 빗소리가 점차 잔잔해지고, 타닥거리는 모닥불의 오렌지빛 온기가 둘만의 작은 공간을 포근하게 감싸 안습니다. ` +
      `서로의 맞닿은 온기와 가쁜 숨소리만이 고요한 동굴 안을 채우며, 밤은 그렇게 깊어집니다...*`
    );
  }

  const name = profileName || profileId;
  return (
    `*순간 얼굴이 붉게 달아오르며 귓가까지 뜨거워지는 것을 느낍니다. ` +
    `어쩔 줄 몰라 하며 시선을 슬며시 내리깔면서도, 조심스럽게 다가와 온기를 나눕니다.*\n\n` +
    `"...그렇게 빤히 쳐다보시면... 너무 부끄럽잖아요..."\n\n` +
    `*둘만의 공간에 조용한 정적이 흐르고, 타닥거리는 온기 속에서 서로의 숨소리만이 밤공기를 채워갑니다...*`
  );
}

const defaultOutputInterceptor = new OutputInterceptor();
(defaultOutputInterceptor as any).default = defaultOutputInterceptor;
(defaultOutputInterceptor as any).OutputInterceptor = OutputInterceptor;
(defaultOutputInterceptor as any).isSafetyRefusal = isSafetyRefusal;
(defaultOutputInterceptor as any).generateCharacterSoftLanding = generateCharacterSoftLanding;
export default defaultOutputInterceptor;
module.exports = defaultOutputInterceptor;


