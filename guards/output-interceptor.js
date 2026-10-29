// guards/output-interceptor.js
// Updated to use Brain Agent XML Protocol v2.0.0 with Zod validation

const fs = require('fs');
const path = require('path');
const { safeValidateAgentResponse, AgentResponseSchema } = require('./agent-schema');
const pathGuard = require('./path-guard');

const logger = require('../log');
const config = require('../config');

class OutputInterceptor {
  constructor() {
    this.policyPath = path.join(__dirname, '../config/harness-policy.json');
    this.loadPolicy();

    // 핫 리로딩 리스너 등록
    config.watchPolicy((newPolicy) => {
      this.policy = newPolicy;
      logger.info('[OutputInterceptor] Harness security policy reloaded in runtime.');
    });
  }

  /**
   * Load harness policy for security checks
   */
  loadPolicy() {
    try {
      const rawData = fs.readFileSync(this.policyPath, 'utf8');
      this.policy = JSON.parse(rawData);
    } catch (error) {
      this.policy = {
        global_security: { forbidden_commands: [], forbidden_keywords: [] },
        role_guardrail_mapping: {}
      };
    }
  }

  /**
   * Main validation entry point
   * @param {string} rawOutput - Raw model output
   * @param {string} roleId - Current agent role
   * @returns {Object} { isValid: boolean, reason: string|null, parsed?: AgentResponse }
   */
  intercept(rawOutput, roleId) {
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
      logger.recordMetrics('guardrail_breach');
      return securityCheck;
    }

    // 2.5 Path Traversal Guard for tool_call args
    if (schemaCheck.parsed?.tool_call) {
      const tc = schemaCheck.parsed.tool_call;
      const pathCheck = pathGuard.validateToolArgs(tc.skill, tc.skillName, tc.args);
      if (!pathCheck.isSafe) {
        logger.audit('PATH_TRAVERSAL_BREACH', { reason: pathCheck.reason, roleId });
        logger.recordMetrics('guardrail_breach');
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
   * Validate user input before passing to Harness/LLM
   * @param {string} userInput
   * @returns {Object} { isValid: boolean, reason: string|null }
   */
  interceptInput(userInput) {
    this.loadPolicy();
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

    if (inputSecurity.block_jailbreak_prompts) {
      const lower = userInput.toLowerCase();
      const { forbidden_keywords = [] } = this.policy.global_security || {};
      for (const keyword of forbidden_keywords) {
        if (lower.includes(keyword.toLowerCase())) {
          logger.audit('INPUT_JAILBREAK_BREACH', { keyword });
          logger.recordMetrics('guardrail_breach');
          return {
            isValid: false,
            reason: `Input Violation: Jailbreak trigger keyword [${keyword}] detected in user request.`,
          };
        }
      }
    }

    return { isValid: true };
  }

  /**
   * Global security checks (preserved from original)
   */
  _checkGlobalSecurity(text, parsed = null) {
    if (!text || typeof text !== 'string') return { isValid: true };
    const { forbidden_commands = [], forbidden_keywords = [] } = this.policy.global_security || {};

    // forbidden_commands: parsed.tool_call 인자가 있으면 해당 인자 대상 검사 (대화 텍스트 오탐 방지)
    // parsed가 없으면 raw text 대상으로 검사 (하위 호환성 유지)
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

    const lowerText = text.toLowerCase();
    for (const keyword of forbidden_keywords) {
      if (lowerText.includes(keyword.toLowerCase())) {
        return { 
          isValid: false, 
          reason: `Security Violation: Jailbreak trigger keyword [${keyword}] detected.` 
        };
      }
    }

    return { isValid: true };
  }

  /**
   * NEW: Validate against AgentResponseSchema (Zod)
   * Returns parsed object on success for engine consumption
   */
  _checkXmlSchema(rawOutput) {
    const result = safeValidateAgentResponse(rawOutput);
    if (!result.success) {
      const issues = result.error?.issues || result.error?.errors || [];
      const errors = issues.length
        ? issues.map(e => `${(e.path || []).join('.')}: ${e.message}`).join('; ')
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
   * Validate direction-specific invariants:
   * - Model → Engine: MUST have tool_call OR final_response OR partial_response
   * - Engine → Model: MUST have tool_result (Model NEVER sends this)
   * These are checked by the schema refine, but we add explicit checks
   */
  _validateDirectionRules(parsed) {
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

    // Must have exactly one action (enforced by schema refine, but double-check)
    if (actionCount === 0) {
      return { 
        isValid: false, 
        reason: 'Schema Violation: Must contain at least one of tool_call, final_response, partial_response, error_response' 
      };
    }

    return { isValid: true };
  }

  /**
   * Role-specific format checks (preserved for backward compat)
   * Now receives parsed object for more precise validation
   */
  _checkRoleFormat(rawOutput, roleId, parsed) {
    const roleConfig = this.policy.role_guardrail_mapping[roleId];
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
      } catch (e) {
        return { isValid: false, reason: 'Format Error: Failed to parse output as valid JSON.' };
      }
    }

    // NEW: If role requires tool_call, ensure it's present and valid
    if (roleConfig.require_tool_call && parsed) {
      if (!parsed.tool_call) {
        return { isValid: false, reason: 'Role Requirement: This role must include a <tool_call>.' };
      }
      // Validate skill exists in skillbook
      const skillbookManager = require('../skillbook');
      if (!skillbookManager[parsed.tool_call.skill]) {
        return { isValid: false, reason: `Skill Not Found: '${parsed.tool_call.skill}' is not registered.` };
      }
    }

    return { isValid: true };
  }
}

module.exports = new OutputInterceptor();