// protocol/builder.ts
// Brain Agent XML Protocol v2.0.0 — XML 빌드 전담 모듈
// 하네스가 모델에게 보내는 모든 XML 구조물의 단일 소스

import { escapeXml, safeCDATA } from './parser';

export interface PlanStepInput {
  id: string | number;
  description: string;
  goal?: string;
  done?: boolean | string;
  [key: string]: any;
}

/**
 * <context_layer> XML 문자열을 빌드합니다.
 */
export function buildContextLayerXml(contextLayer?: any, currentUserInput: string = ''): string {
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
    memItems.forEach((item: string) => lines.push(`    <item>${escapeXml(item)}</item>`));
    lines.push('  </working_memory>');
  }

  const planSteps =
    contextLayer?.active_plan?.step ||
    (Array.isArray(contextLayer?.active_plan) ? contextLayer.active_plan : null);
  if (planSteps && planSteps.length) {
    const hasPending = planSteps.some(
      (s: any) => s.done === false || s.done === 'false',
    );
    if (hasPending) {
      lines.push('  <active_plan>');
      planSteps.forEach((step: any) =>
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
 */
export function buildToolResultXml(toolResult: any): string {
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
 * 툴 실행 결과(단일 또는 배치 배열)를 모델에게 피드백하는 <agent_response> XML을 빌드합니다.
 */
export function buildToolFeedbackXml(
  toolResults: any | any[],
  contextLayer?: any,
  originalGoal?: string
): string {
  const parts = ['<agent_response>'];

  if (originalGoal && originalGoal.trim()) {
    parts.push(`  <original_user_request>${escapeXml(originalGoal.trim().slice(0, 600))}</original_user_request>`);
  }

  if (contextLayer) {
    const ctxXml = buildContextLayerXml(contextLayer, '');
    if (ctxXml) parts.push(`  ${ctxXml}`);
  }

  const results = Array.isArray(toolResults) ? toolResults : [toolResults];
  for (const res of results) {
    if (res) {
      parts.push(buildToolResultXml(res));
    }
  }

  const anyFailed = results.some((r) => r && !r.success);
  const anySyntaxError = results.some((r) => r && r.syntaxError);

  if (anyFailed) {
    parts.push('  <instruction>⚠️ TOOL EXECUTION FAILED: Review the &lt;error&gt; and &lt;self_correction_hint&gt; above. Modify your parameters or approach, and retry with corrected &lt;tool_call&gt;s immediately.</instruction>');
  } else if (anySyntaxError) {
    parts.push('  <instruction>⚠️ SYNTAX WARNING: A patched file has a syntax error (&lt;syntax_verification_failed&gt;). Fix the code syntax immediately before proceeding.</instruction>');
  } else {
    parts.push('  <instruction>Review the tool_result(s) above and continue with the next &lt;tool_call&gt; (or multiple &lt;tool_call&gt;s) or &lt;final_response&gt;.</instruction>');
  }

  parts.push('</agent_response>');
  return parts.join('\n');
}

/**
 * XML 스키마 위반 시 모델에게 보내는 교정 요청 XML을 빌드합니다.
 */
export function buildCorrectionPromptXml(error: any): string {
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
 */
export function buildNoActionPromptXml(): string {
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
 */
export function buildPartialAckXml(): string {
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
 */
export function buildErrorRetryXml(errorResponse: any): string {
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
 */
export function buildHarnessInterceptionXml(breachReason: string, brokenOutput: string): string {
  const truncatedOutput = brokenOutput && brokenOutput.length > 500
    ? brokenOutput.substring(0, 500) + '... [truncated]'
    : brokenOutput;

  return [
    '<system_feedback type="harness_interception">',
    '  <status>rejected</status>',
    `  <reason>${escapeXml(breachReason)}</reason>`,
    '  <violated_output>',
    `    ${safeCDATA(truncatedOutput)}`,
    '  </violated_output>',
    '  <instruction>시스템 보안 또는 프로토콜 지침에 위배되어 차단되었습니다. 사유(&lt;reason&gt;)를 확인하고, 허용된 안전한 방식으로 다시 수행하십시오. 관련 도메인 지침은 memory.recallDomainGuidanceAsync(&apos;cron&apos; 또는 &apos;security&apos;)를 통해 확인할 수 있습니다.</instruction>',
    '</system_feedback>',
  ].join('\n');
}

/**
 * 완성형 스텝 실행 요청 XML을 빌드합니다. (plan mode에서 사용)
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
 * 3단계 파이프라인 Verifier 검증 요청 XML을 빌드합니다.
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
    '    너는 최고 권위의 비판적 소프트웨어 품질 보증(QA) 및 결과물 검증자(Verifier)다.',
    '    작업자(Worker)가 수행한 최종 결과가 원래 사용자의 요구사항을 완벽히 만족했는지,',
    '    코드에 잠재적 결함, 누락, 사이드이펙트나 회귀 버그가 없는지 엄격히 검토하라.',
    '    반드시 다음 형식으로 종합 검증 판정을 내려라:',
    '    <verification status="PASS|REWORK" score="점수(1-100)">',
    '      <summary>검증 종합 결과 한줄 요약</summary>',
    '      <checklist>',
    '        <item pass="true|false">요구사항 충족 여부</item>',
    '        <item pass="true|false">테스트 및 결함 무결성</item>',
    '      </checklist>',
    '      <verdict>최종 승인 판정 및 소견</verdict>',
    '    </verification>',
    '  </instruction>',
    '</verification_request>',
  ].join('\n');
}

const defaultBuilder = {
  buildContextLayerXml,
  buildToolResultXml,
  buildToolFeedbackXml,
  buildCorrectionPromptXml,
  buildNoActionPromptXml,
  buildPartialAckXml,
  buildErrorRetryXml,
  buildHarnessInterceptionXml,
  buildStepExecutionXml,
  buildVerificationRequestXml,
};

(defaultBuilder as any).default = defaultBuilder;
export default defaultBuilder;
module.exports = defaultBuilder;

