// protocol/builder.ts
// Brain Agent XML Protocol v2.0.0 — XML Builder Module
// Single source of truth for all XML structures sent from the harness to the model

import { escapeXml, safeCDATA } from './parser.js';

export interface PlanStepInput {
  id: string | number;
  description: string;
  goal?: string;
  done?: boolean | string;
  [key: string]: any;
}

/**
 * Build a <context_layer> XML string.
 */
export function buildContextLayerXml(contextLayer?: any, currentUserInput: string = ''): string {
  if (!contextLayer && !currentUserInput) return '';
  const memItems =
    contextLayer?.working_memory?.item ||
    (Array.isArray(contextLayer?.working_memory) ? contextLayer.working_memory : null);
  const planSteps =
    contextLayer?.active_plan?.step ||
    (Array.isArray(contextLayer?.active_plan) ? contextLayer.active_plan : null);
  const hasPendingSteps =
    Array.isArray(planSteps) &&
    planSteps.some((s: any) => s.done === false || s.done === 'false');
  const hasStructuredState = Boolean(
    contextLayer?.chat_summary ||
      (Array.isArray(memItems) && memItems.length > 0) ||
      hasPendingSteps,
  );
  if (!hasStructuredState) return '';

  const lines = ['<context_layer>'];

  const isInternalXml =
    typeof currentUserInput === 'string' && currentUserInput.trim().startsWith('<');
  const effectiveUserAnswer =
    !isInternalXml && currentUserInput
      ? currentUserInput
      : contextLayer?.user_answer || '';

  if (effectiveUserAnswer && !effectiveUserAnswer.trim().startsWith('<')) {
    lines.push(`  <user_answer>${safeCDATA(effectiveUserAnswer)}</user_answer>`);
  }

  if (contextLayer?.chat_summary) {
    lines.push(`  <chat_summary>${escapeXml(contextLayer.chat_summary)}</chat_summary>`);
  }

  if (memItems && memItems.length) {
    lines.push('  <working_memory>');
    memItems.forEach((item: string) => lines.push(`    <item>${escapeXml(item)}</item>`));
    lines.push('  </working_memory>');
  }

  if (hasPendingSteps && planSteps) {
    lines.push('  <active_plan>');
    planSteps.forEach((step: any) =>
      lines.push(
        `    <step id="${escapeXml(String(step.id))}" done="${step.done}">${escapeXml(step.description)}</step>`,
      ),
    );
    lines.push('  </active_plan>');
  }

  lines.push('</context_layer>');
  return lines.join('\n');
}

export function formatCompactToolArgs(args: any, maxLen: number = 180): string {
  if (!args || typeof args !== 'object') return '';
  const keys = Object.keys(args);
  if (keys.length === 0) return '';
  try {
    const serialized = JSON.stringify(args);
    if (serialized.length <= maxLen) return serialized;
    return serialized.slice(0, maxLen - 3) + '...';
  } catch {
    return '';
  }
}

/**
 * Build a compact <tool_result> XML string (telemetry fields kept in logs, not LLM context).
 */
export function buildToolResultXml(toolResult: any, maxOutputChars: number = 5000): string {
  const idAttr = toolResult.request_id ? ` id="${escapeXml(toolResult.request_id)}"` : '';
  const parts = [`  <tool_result${idAttr}>`];
  parts.push(`    <skill>${escapeXml(toolResult.skill)}</skill>`);
  parts.push(`    <skillName>${escapeXml(toolResult.skillName)}</skillName>`);
  const compactArgs = formatCompactToolArgs(toolResult.args);
  if (compactArgs) {
    parts.push(`    <args>${escapeXml(compactArgs)}</args>`);
  }
  parts.push(`    <success>${toolResult.success}</success>`);
  const hasOutput = toolResult.output !== undefined && toolResult.output !== null && toolResult.output !== '';
  if (hasOutput) {
    let outStr = typeof toolResult.output === 'string'
      ? toolResult.output
      : JSON.stringify(toolResult.output, null, 2);
    // Apply semantic cap (default 5000 chars) preserving head and tail
    if (outStr.length > maxOutputChars) {
      const headLen = Math.floor(maxOutputChars * 0.68);
      const tailLen = Math.floor(maxOutputChars * 0.25);
      const head = outStr.substring(0, headLen);
      const tail = outStr.substring(outStr.length - tailLen);
      outStr = `${head}\n\n... [truncated: ${outStr.length} chars total; preserved head & tail — use line-range or targeted queries if needed] ...\n\n${tail}`;
    }
    parts.push(`    <output>${safeCDATA(outStr)}</output>`);
  }
  if (!hasOutput && toolResult.summary) {
    parts.push(`    <summary>${safeCDATA(toolResult.summary)}</summary>`);
  }

  // Hermes Rich Error Fields
  if (toolResult.errorType) {
    parts.push(`    <error_type>${escapeXml(toolResult.errorType)}</error_type>`);
  }
  if (toolResult.error) {
    parts.push(`    <error>${safeCDATA(toolResult.error)}</error>`);
  }
  if (toolResult.hint) {
    parts.push(`    <self_correction_hint>${safeCDATA(toolResult.hint)}</self_correction_hint>`);
  }
  if (toolResult.syntaxError) {
    parts.push(`    <syntax_verification_failed>${safeCDATA(toolResult.syntaxError)}</syntax_verification_failed>`);
  }

  parts.push('  </tool_result>');
  return parts.join('\n');
}

/**
 * Build unidirectional <tool_feedback> XML feeding tool execution results (single or batch array) back to the model.
 * <context_layer> is emitted once by PromptBook in <user_request> to prevent mid-loop duplication.
 */
export function buildToolFeedbackXml(
  toolResults: any | any[],
  _contextLayer?: any,
  originalGoal?: string,
  warningNote?: string,
  maxOutputChars: number = 5000
): string {
  const parts = ['<tool_feedback>'];

  if (originalGoal && originalGoal.trim()) {
    parts.push(`  <original_user_request>${escapeXml(originalGoal.trim().slice(0, 600))}</original_user_request>`);
  }

  const results = Array.isArray(toolResults) ? toolResults : [toolResults];
  for (const res of results) {
    if (res) {
      parts.push(buildToolResultXml(res, maxOutputChars));
    }
  }

  if (warningNote && warningNote.trim()) {
    parts.push(`  <loop_warning>${escapeXml(warningNote.trim())}</loop_warning>`);
  }

  const anyFailed = results.some((r) => r && !r.success);
  const anySyntaxError = results.some((r) => r && r.syntaxError);
  const requiresObservation = results.some((r) => r && (r.requiresObservation === true || r.doNotRetry === true));

  if (requiresObservation) {
    parts.push('  <instruction>Prior input may have produced an unverified outcome or is blocked. Do not repeat it blindly. Inspect current external state using allowed read-only tools, or report the uncertainty and stop.</instruction>');
  } else if (anyFailed) {
    parts.push('  <instruction>⚠️ TOOL EXECUTION FAILED: Review the &lt;error&gt; and &lt;self_correction_hint&gt; above. Modify your parameters or approach, and retry with corrected &lt;tool_call&gt;s immediately.</instruction>');
  } else if (anySyntaxError) {
    parts.push('  <instruction>⚠️ SYNTAX WARNING: A patched file has a syntax error (&lt;syntax_verification_failed&gt;). Fix the code syntax immediately before proceeding.</instruction>');
  } else {
    parts.push('  <instruction>The tool call(s) above ALREADY COMPLETED. Do NOT re-execute a succeeded tool call with the same arguments. If the user request is now satisfied, respond immediately with &lt;final_response&gt;; otherwise call the NEXT distinct &lt;tool_call&gt;.</instruction>');
  }

  parts.push('</tool_feedback>');
  return parts.join('\n');
}

/**
 * Build a correction request XML sent to the model on XML schema violation.
 */
export function buildCorrectionPromptXml(error: any, brokenOutput?: string): string {
  const msg = error?.message || String(error || 'XML Validation Failed');
  const snippet = brokenOutput && brokenOutput.trim()
    ? (brokenOutput.length > 350 ? brokenOutput.substring(0, 350) + '... [truncated]' : brokenOutput)
    : '';
  const parts = [
    '<system_feedback type="schema_violation">',
    '  <error_response>',
    '    <code>SCHEMA_VIOLATION</code>',
    `    <message>${escapeXml(msg)}</message>`,
    '  </error_response>',
  ];
  if (snippet) {
    parts.push(`  <violated_output>${safeCDATA(snippet)}</violated_output>`);
  }
  parts.push(
    '  <instruction>Respond with a valid &lt;agent_response&gt; containing plain-text &lt;thinking&gt; (no nested XML tags inside &lt;thinking&gt;) and either &lt;tool_call&gt;&lt;skill&gt;NS&lt;/skill&gt;&lt;skillName&gt;FN&lt;/skillName&gt;&lt;args&gt;{"k":"v"}&lt;/args&gt;&lt;/tool_call&gt; or &lt;final_response&gt;...&lt;/final_response&gt;.</instruction>',
    '</system_feedback>',
  );
  return parts.join('\n');
}

/**
 * Build a re-prompt XML sent to the model when no action tag is present.
 */
export function buildNoActionPromptXml(): string {
  return [
    '<system_feedback type="no_action">',
    '  <error_response>',
    '    <code>SCHEMA_VIOLATION</code>',
    '    <message>No valid action tag detected.</message>',
    '  </error_response>',
    '  <instruction>Include &lt;tool_call&gt; or &lt;final_response&gt; inside &lt;agent_response&gt;.</instruction>',
    '</system_feedback>',
  ].join('\n');
}

/**
 * Build a verification gate feedback XML requesting post-mutation verification or honest unverified notice.
 */
export function buildMethodologyGateXml(params: {
  touchedFiles?: string[];
  reason: string;
  suggestedCheck?: string;
}): string {
  const files = Array.isArray(params.touchedFiles) && params.touchedFiles.length > 0
    ? params.touchedFiles.slice(0, 8).join(', ')
    : 'workspace state';
  const parts = [
    '<system_feedback type="methodology_gate">',
    '  <error_response>',
    '    <code>VERIFICATION_REQUIRED</code>',
    `    <message>${escapeXml(params.reason)}</message>`,
    `    <touched_files>${escapeXml(files)}</touched_files>`,
    '  </error_response>',
    `  <instruction>${escapeXml(
      params.suggestedCheck ||
        'Run a verification check (tests, typecheck, build, or doc readback) before finalizing. If blocked by environment or policy constraints, explicitly report the unverified scope and a local verification command.'
    )}</instruction>`,
    '</system_feedback>',
  ];
  return parts.join('\n');
}

/**
 * Build an acknowledgment XML requesting continuation after receiving partial_response.
 */
export function buildPartialAckXml(): string {
  return [
    '<system_feedback type="partial_received">',
    '  <instruction>Partial response received. Continue execution until you produce &lt;final_response&gt;.</instruction>',
    '</system_feedback>',
  ].join('\n');
}

/**
 * Build an error_response retry request XML.
 */
export function buildErrorRetryXml(errorResponse: any): string {
  const parts = [
    '<system_feedback type="error_retry">',
    '  <error_response>',
    `    <code>${escapeXml(errorResponse?.code || 'UNKNOWN')}</code>`,
    `    <message>${escapeXml(errorResponse?.message || '')}</message>`,
  ];
  if (errorResponse?.retry_with) {
    const r = errorResponse.retry_with;
    parts.push('    <retry_with>');
    parts.push(`      <skill>${escapeXml(r.skill)}</skill>`);
    parts.push(`      <skillName>${escapeXml(r.skillName)}</skillName>`);
    parts.push(`      <args>${escapeXml(typeof r.args === 'string' ? r.args : JSON.stringify(r.args))}</args>`);
    parts.push('    </retry_with>');
  }
  parts.push('  </error_response>');
  parts.push('  <instruction>Correct the arguments or skill and continue inside &lt;agent_response&gt;.</instruction>');
  parts.push('</system_feedback>');
  return parts.join('\n');
}

/**
 * Build harness guardrail interception feedback XML.
 */
export function buildHarnessInterceptionXml(breachReason: string, brokenOutput: string): string {
  const truncatedOutput = brokenOutput && brokenOutput.length > 500
    ? brokenOutput.substring(0, 500) + '... [truncated]'
    : brokenOutput;
  const isSchemaIssue = /^(?:Schema Violation|Format Error|Direction Violation):/i.test(breachReason || '');
  const guidanceText = isSchemaIssue
    ? 'Invalid XML/schema format. Check &lt;reason&gt; and respond with valid &lt;agent_response&gt;: plain-text &lt;thinking&gt; (no inner XML tags) + either &lt;tool_call&gt;&lt;skill&gt;NAMESPACE&lt;/skill&gt;&lt;skillName&gt;FUNCTION&lt;/skillName&gt;&lt;args&gt;{"k":"v"}&lt;/args&gt;&lt;/tool_call&gt; or &lt;final_response&gt;...&lt;/final_response&gt;.'
    : 'Blocked for violating system security or protocol guidelines. Check the &lt;reason&gt; and retry using an allowed, safe approach. Related domain guidance is available via memory.recallDomainGuidanceAsync(&apos;cron&apos; or &apos;security&apos;).';

  return [
    '<system_feedback type="harness_interception">',
    '  <status>rejected</status>',
    `  <reason>${escapeXml(breachReason)}</reason>`,
    '  <violated_output>',
    `    ${safeCDATA(truncatedOutput)}`,
    '  </violated_output>',
    `  <instruction>${guidanceText}</instruction>`,
    '</system_feedback>',
  ].join('\n');
}

/**
 * Build step execution request XML for a complete plan step (used in plan mode).
 */
export function buildStepExecutionXml(step: PlanStepInput): string {
  return [
    '<step_execution>',
    `  <step id="${escapeXml(String(step.id))}" >`,
    `    <description>${escapeXml(step.description)}</description>`,
    step.goal ? `    <goal>${escapeXml(step.goal)}</goal>` : '',
    '  </step>',
    '  <instruction>Execute this step using &lt;tool_call&gt; or report completion in &lt;final_response&gt;.</instruction>',
    '</step_execution>',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Build 3-stage pipeline Verifier validation request XML.
 */
export function buildVerificationRequestXml(params: {
  originalTask: string;
  workerSummary: string;
  totalStepsExecuted: number;
}): string {
  return [
    '<verification_request>',
    `  <original_task>${escapeXml(params.originalTask)}</original_task>`,
    `  <worker_summary>${escapeXml(params.workerSummary)}</worker_summary>`,
    `  <total_steps_executed>${params.totalStepsExecuted}</total_steps_executed>`,
    '  <instruction>',
    '    You are the highest-authority critical software Quality Assurance (QA) and output Verifier.',
    '    Rigorously inspect whether the Worker\'s final result fully satisfies the original user requirements,',
    '    and whether the code has any potential defects, omissions, side effects, or regression bugs.',
    '    You MUST issue a comprehensive verification verdict in the following format:',
    '    <verification status="PASS|REWORK" score="score(1-100)">',
    '      <summary>One-line summary of overall verification result</summary>',
    '      <checklist>',
    '        <item pass="true|false">Requirements satisfaction</item>',
    '        <item pass="true|false">Test and defect integrity</item>',
    '      </checklist>',
    '      <verdict>Final approval verdict and findings</verdict>',
    '    </verification>',
    '  </instruction>',
    '</verification_request>',
  ].join('\n');
}

/**
 * LLM I/O wire-boundary serializer: converts structured TurnInput (plain user text or internal
 * TurnFeedbackPayload object) into the XML payload placed inside <user_input>.
 */
export function serializeTurnInputToXml(input: import('../types/session.js').TurnInput | null | undefined): { xml: string; isHarnessPayload: boolean } {
  if (input && typeof input === 'object' && 'kind' in input) {
    if (input.kind === 'tool_feedback') {
      return {
        xml: buildToolFeedbackXml(
          input.toolResults,
          undefined,
          input.originalGoal,
          input.warningNote,
          input.maxOutputChars
        ),
        isHarnessPayload: true,
      };
    }
    if (input.kind === 'system_feedback') {
      switch (input.subtype) {
        case 'schema_violation':
          return { xml: buildCorrectionPromptXml(input.error, input.brokenOutput), isHarnessPayload: true };
        case 'no_action':
          return { xml: buildNoActionPromptXml(), isHarnessPayload: true };
        case 'partial_received':
          return { xml: buildPartialAckXml(), isHarnessPayload: true };
        case 'error_retry':
          return { xml: buildErrorRetryXml(input.errorResponse), isHarnessPayload: true };
        case 'harness_interception':
          return { xml: buildHarnessInterceptionXml(input.breachReason || 'Guardrail breached', input.brokenOutput || ''), isHarnessPayload: true };
        case 'methodology_gate':
          return {
            xml: buildMethodologyGateXml({
              touchedFiles: input.touchedFiles,
              reason: input.reason,
              suggestedCheck: input.suggestedCheck,
            }),
            isHarnessPayload: true,
          };
      }
    }
    if (input.kind === 'step_execution') {
      return { xml: buildStepExecutionXml(input.step), isHarnessPayload: true };
    }
    if (input.kind === 'verification_request') {
      return {
        xml: buildVerificationRequestXml({
          originalTask: input.originalTask,
          workerSummary: input.workerSummary,
          totalStepsExecuted: input.totalStepsExecuted,
        }),
        isHarnessPayload: true,
      };
    }
  }
  const str = typeof input === 'string' ? input : String(input ?? '');
  const trimmed = str.trim();
  const isLegacyHarnessXml = /^<(?:agent_response|tool_feedback|system_feedback|step_execution|verification_request)\b/.test(trimmed);
  return { xml: isLegacyHarnessXml ? trimmed : str, isHarnessPayload: isLegacyHarnessXml };
}

const defaultBuilder = {
  buildContextLayerXml,
  buildToolResultXml,
  buildToolFeedbackXml,
  buildCorrectionPromptXml,
  buildNoActionPromptXml,
  buildMethodologyGateXml,
  buildPartialAckXml,
  buildErrorRetryXml,
  buildHarnessInterceptionXml,
  buildStepExecutionXml,
  buildVerificationRequestXml,
  serializeTurnInputToXml,
};

export default defaultBuilder;
