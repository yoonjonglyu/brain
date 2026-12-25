// guards/output-interceptor.ts
// Updated to use Brain Agent XML Protocol v2.0.0 with Zod validation

import fs from 'fs';
import { safeValidateAgentResponse } from './agent-schema.js';
import { sanitizeAgentXml } from '../protocol/parser.js';
import pathGuard from './path-guard.js';
import logger from '../infra/log/index.js';
import config from '../infra/config/index.js';
import PATHS from '../infra/paths.js';

export interface OutputToolLookup {
  hasSkill(skill: string): boolean;
  isKnownToolFunction(fnName: string): boolean;
}

export type SoftLandingFn = (profileId: string, profileName?: string) => string;

let _outputToolLookup: OutputToolLookup | null = null;
let _softLandingProvider: SoftLandingFn | null = null;

export function registerOutputToolLookup(lookup: OutputToolLookup | null): void {
  _outputToolLookup = lookup;
}

export function registerSoftLandingProvider(fn: SoftLandingFn | null): void {
  _softLandingProvider = fn;
}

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

    // Register hot-reload listener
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

    // 2.5 Path Traversal Guard for all tool_call / tool_calls entries
    for (const tc of this._extractToolCalls(schemaCheck.parsed)) {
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

    // 4. Raw pseudo-tool-call leak guard (blocks bare `writeFileAsync { "filePath": ... }` inside <final_response>)
    const leakCheck = this._checkRawToolCallLeak(schemaCheck.parsed);
    if (!leakCheck.isValid) {
      logger.audit('SCHEMA_BREACH', { reason: leakCheck.reason, roleId });
      return leakCheck;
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

  private _extractToolCalls(parsed: any): any[] {
    if (!parsed || typeof parsed !== 'object') return [];
    if (Array.isArray(parsed.tool_calls) && parsed.tool_calls.length > 0) {
      return parsed.tool_calls;
    }
    return parsed.tool_call ? [parsed.tool_call] : [];
  }

  private _matchesForbiddenCommand(target: string, rawCmd: string): boolean {
    const cmd = String(rawCmd || '').trim().toLowerCase();
    if (!cmd) return false;
    if (cmd === 'format') {
      return /(?:^|[;&|]\s*)(?:cmd(?:\.exe)?\s+\/c\s+)?format(?:\.com)?\s+[a-z]:/i.test(target);
    }
    if (cmd === 'shutdown') {
      return /(?:^|[;&|]\s*)shutdown(?:\.exe)?(?:\s|$)/i.test(target);
    }
    if (cmd === 'mkfs') {
      return /(?:^|[;&|]\s*)mkfs(?:\.[a-z0-9]+)?(?:\s|$)/i.test(target);
    }
    if (cmd === 'printenv') {
      return /(?:^|[;&|]\s*)printenv(?:\s|$)/i.test(target);
    }
    return target.toLowerCase().includes(cmd);
  }

  /**
   * Global security checks: Deterministic command blocklist inspection
   */
  _checkGlobalSecurity(text?: string, parsed: any = null): InterceptResult {
    if (!text || typeof text !== 'string') return { isValid: true };
    if (!this.policy) this.loadPolicy();
    const { forbidden_commands = [] } = this.policy?.global_security || {};

    let commandCheckTarget = '';
    const calls = this._extractToolCalls(parsed);
    if (calls.length > 0) {
      const shellTargets: string[] = [];
      for (const tc of calls) {
        const skill = String(tc?.skill || '');
        const skillName = String(tc?.skillName || '');
        const args = tc?.args || {};
        const isExecTool =
          skill === 'shell' ||
          (skill === 'editor' && (skillName === 'executeSnippetAsync' || skillName === 'runScratchScriptAsync')) ||
          (skill === 'task' && typeof args.script === 'string');
        if (!isExecTool) continue;
        const cmdVal = typeof args === 'string'
          ? args
          : (args.command || args.cmd || args.script || args.code || args.input);
        if (typeof cmdVal === 'string' && cmdVal.trim()) {
          shellTargets.push(cmdVal);
        }
      }
      commandCheckTarget = shellTargets.join('\n');
    } else if (!parsed) {
      commandCheckTarget = text;
    }

    if (commandCheckTarget) {
      for (const cmd of forbidden_commands) {
        if (this._matchesForbiddenCommand(commandCheckTarget, cmd)) {
          return {
            isValid: false,
            reason: `Security Violation: Forbidden command [${cmd}] detected.`,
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
      let hint = '';
      if (/expected object, received array/i.test(errors)) {
        hint = ' (Hint: wrap the response in a single <agent_response> XML object, not a JSON array)';
      } else if (/skillName.*required/i.test(errors)) {
        hint = ' (Hint: every <tool_call> requires both skill="..." and skillName="...")';
      }
      return { 
        isValid: false, 
        reason: `Schema Violation: ${errors}${hint}` 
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
    const hasToolCall = Boolean(
      parsed.tool_call || (Array.isArray(parsed.tool_calls) && parsed.tool_calls.length > 0)
    );
    const hasFinalResponse = !!parsed.final_response;
    const hasPartialResponse = !!parsed.partial_response;
    const hasErrorResponse = !!parsed.error_response;
    const hasToolResult = Boolean(
      parsed.tool_result || (Array.isArray(parsed.tool_results) && parsed.tool_results.length > 0)
    );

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
   * Detects raw pseudo-tool-call payloads leaked into <final_response> text
   * (e.g. `writeFileAsync\n{\n "filePath": ... }` without valid <tool_call> XML).
   */
  _checkRawToolCallLeak(parsed: any): InterceptResult {
    const finalText = typeof parsed?.final_response === 'string' ? parsed.final_response : '';
    if (!finalText) return { isValid: true };
    const hasToolCall = Boolean(
      parsed.tool_call || (Array.isArray(parsed.tool_calls) && parsed.tool_calls.length > 0)
    );
    if (hasToolCall) return { isValid: true };

    const stripped = finalText.trim();
    // Only flag responses that look like a leaked tool invocation (outside explicit explanatory prose/code fences)
    if (stripped.includes('```')) return { isValid: true };
    const leakRe = /(?:^|\n)\s*(?:[a-z_][a-z0-9_]*\.)?([a-z][a-zA-Z0-9]*Async)\s*\{\s*"[a-zA-Z_][a-zA-Z0-9_]*"\s*:/;
    const m = stripped.match(leakRe);
    if (!m) return { isValid: true };

    const toolFn = m[1];
    const isKnownTool = _outputToolLookup
      ? _outputToolLookup.isKnownToolFunction(toolFn)
      : /^[a-z][a-zA-Z0-9]*Async$/.test(toolFn);
    if (!isKnownTool) return { isValid: true };

    return {
      isValid: false,
      reason: `Schema Violation: Raw tool call '${toolFn}' leaked inside <final_response>. Emit a <tool_call> XML element instead of plain text JSON.`,
    };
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

    // If role requires tool_call, ensure every entry is present and valid
    if (roleConfig.require_tool_call && parsed) {
      const calls = this._extractToolCalls(parsed);
      if (calls.length === 0) {
        return { isValid: false, reason: 'Role Requirement: This role must include a <tool_call>.' };
      }
      for (const tc of calls) {
        if (_outputToolLookup && !_outputToolLookup.hasSkill(tc.skill)) {
          return { isValid: false, reason: `Skill Not Found: '${tc.skill}' is not registered.` };
        }
      }
    }

    return { isValid: true };
  }
}


/**
 * Detect English safety policy refusal phrases from commercial APIs (returns false for uncensored models, leaving them unaffected)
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
 * Generate an in-character soft landing that preserves immersion when a safety refusal occurs during character roleplay
 * (Domain separation: logic and templates are encapsulated in src/modules/character/soft-landing)
 */
export function generateCharacterSoftLanding(profileId: string, profileName?: string): string {
  if (_softLandingProvider) {
    return _softLandingProvider(profileId, profileName);
  }
  const label = profileName || profileId || 'I';
  return `${label} pauses gently and cannot fulfill that request as asked.`;
}

const defaultOutputInterceptor = new OutputInterceptor();
(defaultOutputInterceptor as any).isSafetyRefusal = isSafetyRefusal;
(defaultOutputInterceptor as any).generateCharacterSoftLanding = generateCharacterSoftLanding;
export default defaultOutputInterceptor;
