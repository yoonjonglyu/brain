// protocol/builder.js
// Brain Agent XML Protocol v2.0.0 — XML 빌드 전담 모듈
// 하네스가 모델에게 보내는 모든 XML 구조물의 단일 소스

'use strict';
const { escapeXml, safeCDATA } = require('./parser');

/**
 * <context_layer> XML 문자열을 빌드합니다.
 * - currentUserInput이 일반 텍스트인 경우 user_answer로 우선 사용
 * - currentUserInput이 XML 태그(`<`)로 시작하면 내부 피드백 메시지로 간주하여 스킵
 * - active_plan은 미완료 스텝이 있을 때만 포함
 * @param {Object} contextLayer - 세션의 context.layer 객체
 * @param {string} [currentUserInput=''] - 현재 사용자 입력
 * @returns {string}
 */
function buildContextLayerXml(contextLayer, currentUserInput = '') {
  if (!contextLayer && !currentUserInput) return '';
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

  const memItems =
    contextLayer?.working_memory?.item ||
    (Array.isArray(contextLayer?.working_memory) ? contextLayer.working_memory : null);
  if (memItems && memItems.length) {
    lines.push('  <working_memory>');
    memItems.forEach((item) => lines.push(`    <item>${escapeXml(item)}</item>`));
    lines.push('  </working_memory>');
  }

  const planSteps =
    contextLayer?.active_plan?.step ||
    (Array.isArray(contextLayer?.active_plan) ? contextLayer.active_plan : null);
  if (planSteps && planSteps.length) {
    const hasPending = planSteps.some(
      (s) => s.done === false || s.done === 'false',
    );
    if (hasPending) {
      lines.push('  <active_plan>');
      planSteps.forEach((step) =>
        lines.push(
          `    <step id="${escapeXml(String(step.id))}" done="${step.done}">${escapeXml(step.description)}</step>`,
        ),
      );
      lines.push('  </active_plan>');
    }
  }

  lines.push('</context_layer>');
  return lines.join('\n');
}

/**
 * <tool_result> XML 문자열을 빌드합니다.
 * Hermes Rich Error Diagnostics 지원 (errorType, hint, syntaxError 포함)
 * @param {Object} toolResult
 * @returns {string}
 */
function buildToolResultXml(toolResult) {
  const parts = ['  <tool_result>'];
  parts.push(`    <request_id>${escapeXml(toolResult.request_id || 'req-default')}</request_id>`);
  parts.push(`    <skill>${escapeXml(toolResult.skill)}</skill>`);
  parts.push(`    <skillName>${escapeXml(toolResult.skillName)}</skillName>`);
  parts.push(`    <success>${toolResult.success}</success>`);
  if (toolResult.output !== undefined && toolResult.output !== null) {
    let outStr = typeof toolResult.output === 'string'
      ? toolResult.output
      : JSON.stringify(toolResult.output, null, 2);
    // 도구 결과가 너무 커서 모델 인퍼런스 서버를 폭파시키지 않도록 시맨틱 캡(최대 2000자) 적용
    if (outStr.length > 2000) {
      const head = outStr.substring(0, 1200);
      const tail = outStr.substring(outStr.length - 500);
      outStr = `${head}\n\n... [중략: 도구 출력이 너무 커서(총 ${outStr.length}자) 앞뒤 핵심만 보존되었습니다] ...\n\n${tail}`;
    }
    parts.push(`    <output>${safeCDATA(outStr)}</output>`);
  }
  parts.push(`    <summary>${safeCDATA(toolResult.summary || '')}</summary>`);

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

  parts.push(`    <tokens_used>${toolResult.tokens_used || 0}</tokens_used>`);
  if (toolResult.execution_ms !== undefined) {
    parts.push(`    <execution_ms>${toolResult.execution_ms}</execution_ms>`);
  }
  parts.push('  </tool_result>');
  return parts.join('\n');
}

/**
 * 툴 실행 결과를 모델에게 피드백하는 <agent_response> XML을 빌드합니다.
 * (engine이 tool_call 처리 후 다음 루프 입력으로 사용)
 * Hermes 스타일 Self-Correction 루프 가이드 자동 주입
 * @param {Object} toolResult
 * @param {Object|null} contextLayer - 현재 세션의 context.layer
 * @returns {string}
 */
function buildToolFeedbackXml(toolResult, contextLayer) {
  const parts = ['<agent_response>'];

  if (contextLayer) {
    const ctxXml = buildContextLayerXml(contextLayer, '');
    if (ctxXml) parts.push(`  ${ctxXml}`);
  }

  parts.push(buildToolResultXml(toolResult));

  if (!toolResult.success) {
    parts.push('  <instruction>⚠️ TOOL EXECUTION FAILED: Review the &lt;error&gt; and &lt;self_correction_hint&gt; above. Modify your parameters or approach, and retry with a corrected &lt;tool_call&gt; immediately.</instruction>');
  } else if (toolResult.syntaxError) {
    parts.push('  <instruction>⚠️ SYNTAX WARNING: The patched file has a syntax error (&lt;syntax_verification_failed&gt;). Fix the code syntax immediately before proceeding.</instruction>');
  } else {
    parts.push('  <instruction>Review the tool_result above and continue with the next &lt;tool_call&gt; or &lt;final_response&gt;.</instruction>');
  }

  parts.push('</agent_response>');
  return parts.join('\n');
}

/**
 * XML 스키마 위반 시 모델에게 보내는 교정 요청 XML을 빌드합니다.
 * @param {Object|string} error
 * @returns {string}
 */
function buildCorrectionPromptXml(error) {
  const msg = error?.message || String(error || 'XML Validation Failed');
  return [
    '<agent_response>',
    '  <error_response>',
    '    <code>SCHEMA_VIOLATION</code>',
    `    <message>${escapeXml(msg)}</message>`,
    '  </error_response>',
    '  <system_guidance>',
    '    <instruction>You MUST respond with a valid &lt;agent_response&gt; containing exactly one of: &lt;tool_call&gt;, &lt;final_response&gt;, &lt;partial_response&gt;, or &lt;error_response&gt;.</instruction>',
    '  </system_guidance>',
    '</agent_response>',
  ].join('\n');
}

/**
 * 아무 행동 태그도 없을 때 모델에게 보내는 재요청 XML을 빌드합니다.
 * @returns {string}
 */
function buildNoActionPromptXml() {
  return [
    '<agent_response>',
    '  <error_response>',
    '    <code>SCHEMA_VIOLATION</code>',
    '    <message>No valid action tag detected.</message>',
    '  </error_response>',
    '  <system_guidance>',
    '    <instruction>You must include one of: &lt;tool_call&gt;, &lt;final_response&gt;, &lt;partial_response&gt;, or &lt;error_response&gt;.</instruction>',
    '  </system_guidance>',
    '</agent_response>',
  ].join('\n');
}

/**
 * partial_response 수신 후 계속 진행을 요청하는 XML을 빌드합니다.
 * @returns {string}
 */
function buildPartialAckXml() {
  return [
    '<agent_response>',
    '  <system_guidance>',
    '    <status>partial_received</status>',
    '    <instruction>Partial response received. Continue execution until you produce &lt;final_response&gt;.</instruction>',
    '  </system_guidance>',
    '</agent_response>',
  ].join('\n');
}

/**
 * error_response 재시도 요청 XML을 빌드합니다.
 * @param {Object} errorResponse
 * @returns {string}
 */
function buildErrorRetryXml(errorResponse) {
  const parts = [
    '<agent_response>',
    '  <error_response>',
    `    <code>${escapeXml(errorResponse.code || 'UNKNOWN')}</code>`,
    `    <message>${escapeXml(errorResponse.message || '')}</message>`,
  ];
  if (errorResponse.retry_with) {
    const r = errorResponse.retry_with;
    parts.push('    <retry_with>');
    parts.push(`      <skill>${escapeXml(r.skill)}</skill>`);
    parts.push(`      <skillName>${escapeXml(r.skillName)}</skillName>`);
    parts.push(`      <args>${escapeXml(typeof r.args === 'string' ? r.args : JSON.stringify(r.args))}</args>`);
    parts.push('    </retry_with>');
  }
  parts.push('  </error_response>');
  parts.push('  <system_guidance>');
  parts.push('    <instruction>Please correct the arguments or skill and continue.</instruction>');
  parts.push('  </system_guidance>');
  parts.push('</agent_response>');
  return parts.join('\n');
}

/**
 * 하네스 가드레일 인터셉션 피드백 XML을 빌드합니다.
 * @param {string} breachReason
 * @param {string} brokenOutput
 * @returns {string}
 */
function buildHarnessInterceptionXml(breachReason, brokenOutput) {
  return [
    '<system_feedback type="harness_interception">',
    '  <status>rejected</status>',
    `  <reason>${escapeXml(breachReason)}</reason>`,
    '  <violated_output>',
    `    ${safeCDATA(brokenOutput)}`,
    '  </violated_output>',
    '  <instruction>지침을 완벽하게 재확인하고, Brain Agent XML 규격에 맞는 유효한 XML 문서(&lt;agent_response&gt;...&lt;/agent_response&gt;)만 다시 답변하십시오.</instruction>',
    '</system_feedback>',
  ].join('\n');
}

/**
 * 완성형 스텝 실행 요청 XML을 빌드합니다. (plan mode에서 사용)
 * @param {{ id: string|number, description: string, goal?: string }} step
 * @returns {string}
 */
function buildStepExecutionXml(step) {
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

module.exports = {
  buildContextLayerXml,
  buildToolResultXml,
  buildToolFeedbackXml,
  buildCorrectionPromptXml,
  buildNoActionPromptXml,
  buildPartialAckXml,
  buildErrorRetryXml,
  buildHarnessInterceptionXml,
  buildStepExecutionXml,
};
