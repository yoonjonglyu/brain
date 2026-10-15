// protocol/parser.js
// Brain Agent XML Protocol v2.0.0 — XML 파싱 전담 모듈
// 모든 <agent_response> XML 파싱 로직의 단일 소스

'use strict';
const xmlParser = require('fast-xml-parser');

/**
 * XML 특수문자를 이스케이프합니다.
 * @param {string} str
 * @returns {string}
 */
function escapeXml(str) {
  if (typeof str !== 'string') return str;
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * 텍스트를 CDATA 블록으로 안전하게 감쌉니다.
 * 내부의 ']]>' 문자를 분리하여 파싱 이탈을 방지합니다.
 * @param {string} text
 * @returns {string}
 */
function safeCDATA(text) {
  if (typeof text !== 'string') {
    text = String(text ?? '');
  }
  const escapedText = text.replace(/\]\]>/g, ']] ]]><![CDATA[');
  return `<![CDATA[\n${escapedText}\n]]>`;
}

/**
 * 모델이 응답한 XML에서 행동 타입을 감지합니다.
 * @param {string} output - 원시 XML 문자열
 * @returns {'final_response'|'tool_call'|'error_response'|'partial_response'|null}
 */
function detectActionType(output) {
  if (typeof output !== 'string') return null;
  if (output.includes('<final_response>')) return 'final_response';
  if (output.includes('<tool_call>')) return 'tool_call';
  if (output.includes('<error_response>')) return 'error_response';
  if (output.includes('<partial_response>')) return 'partial_response';
  // 자연어 직접 출력 시 final_response로 포용 (Crash 방지)
  if (output.trim().length > 0) return 'final_response';
  return null;
}

/**
 * <context_layer> XML을 파싱합니다.
 * @param {string} xml - context_layer 내부 XML 문자열
 * @returns {Object} 파싱된 컨텍스트 레이어
 */
function parseContextLayer(xml) {
  const layer = {};

  const userAnswerMatch = xml.match(/<user_answer>([\s\S]*?)<\/user_answer>/);
  if (userAnswerMatch) layer.user_answer = userAnswerMatch[1].trim();

  const summaryMatch = xml.match(/<chat_summary>([\s\S]*?)<\/chat_summary>/);
  if (summaryMatch) layer.chat_summary = summaryMatch[1].trim();

  const memoryMatches = xml.matchAll(/<item>([\s\S]*?)<\/item>/g);
  const workingMemory = Array.from(memoryMatches).map((m) => m[1].trim());
  if (workingMemory.length > 0) layer.working_memory = { item: workingMemory };

  const planMatches = xml.matchAll(
    /<step\s+id="([^"]+)"(?:\s+done="(true|false)")?>([\s\S]*?)<\/step>/g,
  );
  const activePlan = Array.from(planMatches).map((m) => ({
    id: m[1],
    done: m[2] === 'true',
    description: m[3].trim(),
  }));
  if (activePlan.length > 0) layer.active_plan = { step: activePlan };

  return layer;
}

/**
 * <tool_call> XML을 파싱합니다.
 * @param {string} xml
 * @returns {Object}
 */
function parseToolCall(xml) {
  const skillMatch = xml.match(/<skill>([\s\S]*?)<\/skill>/);
  const skillNameMatch = xml.match(/<skillName>([\s\S]*?)<\/skillName>/);
  const argsMatch = xml.match(/<args>([\s\S]*?)<\/args>/);
  const requestIdMatch = xml.match(/<request_id>([\s\S]*?)<\/request_id>/);

  let args = {};
  if (argsMatch) {
    try {
      args = JSON.parse(argsMatch[1].trim());
    } catch {
      args = { input: argsMatch[1].trim() };
    }
  }

  return {
    skill: skillMatch?.[1]?.trim() || '',
    skillName: skillNameMatch?.[1]?.trim() || '',
    args,
    request_id: requestIdMatch?.[1]?.trim(),
  };
}

/**
 * <tool_result> XML을 파싱합니다.
 * @param {string} xml
 * @returns {Object}
 */
function parseToolResult(xml) {
  const requestIdMatch = xml.match(/<request_id>([\s\S]*?)<\/request_id>/);
  const skillMatch = xml.match(/<skill>([\s\S]*?)<\/skill>/);
  const skillNameMatch = xml.match(/<skillName>([\s\S]*?)<\/skillName>/);
  const successMatch = xml.match(/<success>([\s\S]*?)<\/success>/);
  const outputMatch = xml.match(/<output>([\s\S]*?)<\/output>/);
  const summaryMatch = xml.match(/<summary>([\s\S]*?)<\/summary>/);
  const errorMatch = xml.match(/<error>([\s\S]*?)<\/error>/);
  const tokensMatch = xml.match(/<tokens_used>([\s\S]*?)<\/tokens_used>/);
  const execMatch = xml.match(/<execution_ms>([\s\S]*?)<\/execution_ms>/);

  return {
    request_id: requestIdMatch?.[1]?.trim() || '',
    skill: skillMatch?.[1]?.trim() || '',
    skillName: skillNameMatch?.[1]?.trim() || '',
    success: successMatch?.[1]?.trim() === 'true',
    output: outputMatch?.[1]?.trim(),
    summary: summaryMatch?.[1]?.trim() || '',
    error: errorMatch?.[1]?.trim(),
    tokens_used: tokensMatch ? parseInt(tokensMatch[1].trim(), 10) : 0,
    execution_ms: execMatch ? parseInt(execMatch[1].trim(), 10) : undefined,
  };
}

/**
 * <error_response> XML을 파싱합니다.
 * @param {string} xml
 * @returns {Object}
 */
function parseErrorResponse(xml) {
  const codeMatch = xml.match(/<code>([\s\S]*?)<\/code>/);
  const messageMatch = xml.match(/<message>([\s\S]*?)<\/message>/);
  const retryMatch = xml.match(/<retry_with>([\s\S]*?)<\/retry_with>/);

  return {
    code: codeMatch?.[1]?.trim(),
    message: messageMatch?.[1]?.trim() || '',
    retry_with: retryMatch ? parseToolCall(retryMatch[1]) : undefined,
  };
}

/**
 * fast-xml-parser를 사용해 <agent_response> 전체를 파싱합니다.
 * 실패 시 정규식 기반 폴백으로 전환합니다.
 * @param {string} xmlString - 전체 모델 출력 XML
 * @returns {Object} 파싱된 agent response 객체
 */
function parseAgentXml(xmlString) {
  try {
    const parserInstance = new xmlParser.XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: '',
      textNodeName: 'description',
      parseAttributeValue: true,
      parseTagValue: true,
      trimValues: true,
      stopNodes: ['output', 'args', 'violated_output'],
      isArray: (name) => ['item', 'step'].includes(name),
    });

    const result = parserInstance.parse(xmlString);
    const parsed = result.agent_response || result;

    if (parsed && typeof parsed === 'object') {
      if (!parsed.final_response && !parsed.tool_call && !parsed.partial_response && !parsed.error_response) {
        const stripped = xmlString.replace(/<[^>]+>/g, '').trim();
        if (stripped.length > 0) {
          parsed.final_response = stripped;
        }
      }
    }

    return parsed;
  } catch {
    return parseAgentXmlFallback(xmlString);
  }
}

/**
 * 정규식 기반 폴백 파서 (fast-xml-parser 실패 시 사용)
 * @param {string} xmlString
 * @returns {Object}
 */
function parseAgentXmlFallback(xmlString) {
  const result = {};

  const contextMatch = xmlString.match(/<context_layer>([\s\S]*?)<\/context_layer>/);
  if (contextMatch) result.context_layer = parseContextLayer(contextMatch[1]);

  const thinkingMatch = xmlString.match(/<thinking>([\s\S]*?)<\/thinking>/);
  if (thinkingMatch) result.thinking = thinkingMatch[1].trim();

  const toolCallMatch = xmlString.match(/<tool_call>([\s\S]*?)<\/tool_call>/);
  if (toolCallMatch) result.tool_call = parseToolCall(toolCallMatch[1]);

  const toolResultMatch = xmlString.match(/<tool_result>([\s\S]*?)<\/tool_result>/);
  if (toolResultMatch) result.tool_result = parseToolResult(toolResultMatch[1]);

  const finalMatch = xmlString.match(/<final_response>([\s\S]*?)<\/final_response>/);
  if (finalMatch) result.final_response = finalMatch[1].trim();

  const partialMatch = xmlString.match(/<partial_response>([\s\S]*?)<\/partial_response>/);
  if (partialMatch) result.partial_response = partialMatch[1].trim();

  const errorMatch = xmlString.match(/<error_response>([\s\S]*?)<\/error_response>/);
  if (errorMatch) result.error_response = parseErrorResponse(errorMatch[1]);

  // Fallback: 명시적 액션 태그가 없으나 텍스트가 존재하는 경우 final_response로 구제
  if (!result.final_response && !result.tool_call && !result.partial_response && !result.error_response) {
    const stripped = xmlString.replace(/<[^>]+>/g, '').trim();
    if (stripped.length > 0) {
      result.final_response = stripped;
    }
  }

  return result;
}

module.exports = {
  escapeXml,
  safeCDATA,
  detectActionType,
  parseAgentXml,
  parseAgentXmlFallback,
  parseContextLayer,
  parseToolCall,
  parseToolResult,
  parseErrorResponse,
};
