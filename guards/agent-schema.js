// guards/agent-schema.js
// [SHIM] protocol/ 계층으로 이전됨. 하위 호환성 유지용 re-export.
// 기존 코드는 계속 이 파일을 require 할 수 있습니다.

'use strict';
const schema = require('../protocol/schema');
const parser = require('../protocol/parser');
const { validate, safeValidateAgentResponse } = require('../protocol/validator');

// 레거시 serializeAgentResponse (builder.js에는 분리됨 — 여기서 재구성)
const { buildContextLayerXml, buildToolResultXml } = require('../protocol/builder');

function serializeAgentResponse(response) {
  const { escapeXml, safeCDATA } = parser;
  const parts = ['<agent_response>'];

  if (response.context_layer) {
    parts.push(buildContextLayerXml(response.context_layer, ''));
  }
  if (response.thinking) {
    parts.push(`  <thinking>${escapeXml(response.thinking)}</thinking>`);
  }
  if (response.tool_call) {
    parts.push('  <tool_call>');
    parts.push(`    <skill>${escapeXml(response.tool_call.skill)}</skill>`);
    parts.push(`    <skillName>${escapeXml(response.tool_call.skillName)}</skillName>`);
    parts.push(`    <args>${escapeXml(JSON.stringify(response.tool_call.args))}</args>`);
    if (response.tool_call.request_id) {
      parts.push(`    <request_id>${escapeXml(response.tool_call.request_id)}</request_id>`);
    }
    parts.push('  </tool_call>');
  }
  if (response.tool_result) {
    parts.push(buildToolResultXml(response.tool_result));
  }
  if (response.final_response) {
    parts.push(`  <final_response>${safeCDATA(response.final_response)}</final_response>`);
  }
  if (response.partial_response) {
    parts.push(`  <partial_response>${safeCDATA(response.partial_response)}</partial_response>`);
  }
  if (response.error_response) {
    const e = response.error_response;
    parts.push('  <error_response>');
    parts.push(`    <code>${escapeXml(e.code)}</code>`);
    parts.push(`    <message>${escapeXml(e.message)}</message>`);
    parts.push('  </error_response>');
  }
  parts.push('</agent_response>');
  return parts.join('\n');
}

module.exports = {
  // 스키마
  ...schema,
  // 파서
  escapeXml: parser.escapeXml,
  safeCDATA: parser.safeCDATA,
  detectActionType: parser.detectActionType,
  parseAgentXml: parser.parseAgentXml,
  parseAgentXmlFallback: parser.parseAgentXmlFallback,
  parseContextLayer: parser.parseContextLayer,
  parseToolCall: parser.parseToolCall,
  parseToolResult: parser.parseToolResult,
  parseErrorResponse: parser.parseErrorResponse,
  // 검증
  validateAgentResponse: (xmlString) => {
    const { AgentResponseSchema } = schema;
    return AgentResponseSchema.parse(parser.parseAgentXml(xmlString));
  },
  safeValidateAgentResponse,
  // 직렬화 (레거시)
  serializeAgentResponse,
};
