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
 * 모델이 응답한 텍스트에서 행동 타입을 감지합니다.
 * XML 태그뿐만 아니라 Hermes/OpenAI 스타일 JSON 블록도 포용
 * @param {string} output - 원시 출력 문자열
 * @returns {'final_response'|'tool_call'|'error_response'|'partial_response'|null}
 */
function detectActionType(output) {
  if (typeof output !== 'string') return null;
  if (output.includes('<final_response>')) return 'final_response';
  if (output.includes('<tool_call') || output.includes('</tool_call>')) return 'tool_call';
  if (output.includes('<error_response>')) return 'error_response';
  if (output.includes('<partial_response>')) return 'partial_response';

  // Hermes JSON 코드 블록 도구 호출 감지 (예: ```json\n{"name": "...", "arguments": ...}\n```)
  const jsonBlockMatch = output.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  if (jsonBlockMatch) {
    try {
      const parsed = JSON.parse(jsonBlockMatch[1]);
      if (parsed.name || parsed.tool || parsed.skill || parsed.tool_call) {
        return 'tool_call';
      }
    } catch (_) {}
  }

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
 * <tool_call> XML 또는 JSON을 파싱합니다.
 * Hermes/OpenAI 스타일 (JSON 기반 name/arguments)과 Brain 커스텀 XML 모두 완벽 지원
 * @param {string} content
 * @param {Object} [tagAttributes={}]
 * @returns {Object}
 */
function parseToolCall(content, tagAttributes = {}) {
  const trimmed = typeof content === 'string' ? content.trim() : '';

  // 1. Hermes 스타일: 순수 JSON 또는 JSON 문자열인 경우
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const json = JSON.parse(trimmed);
      let skill = json.skill || '';
      let skillName = json.skillName || json.function || '';
      const rawName = json.name || json.tool || '';

      if (rawName && !skill && !skillName) {
        if (rawName.includes('.')) {
          const parts = rawName.split('.');
          skill = parts[0];
          skillName = parts.slice(1).join('.');
        } else if (rawName.includes('_')) {
          const parts = rawName.split('_');
          skill = parts[0];
          skillName = parts.slice(1).join('_');
        } else {
          skill = rawName;
          skillName = rawName;
        }
      }

      const args = json.arguments || json.args || json.parameters || {};
      return {
        skill: skill || tagAttributes.skill || '',
        skillName: skillName || tagAttributes.skillName || tagAttributes.function || '',
        args,
        request_id: json.request_id || tagAttributes.request_id,
      };
    } catch (_) {
      // JSON 파싱 실패 시 XML 파싱으로 폴백
    }
  }

  // 2. XML 내부 태그 추출
  const skillMatch = trimmed.match(/<skill>([\s\S]*?)<\/skill>/);
  const skillNameMatch = trimmed.match(/<skillName>([\s\S]*?)<\/skillName>/) || trimmed.match(/<function>([\s\S]*?)<\/function>/);
  const argsMatch = trimmed.match(/<args>([\s\S]*?)<\/args>/) || trimmed.match(/<arguments>([\s\S]*?)<\/arguments>/) || trimmed.match(/<parameters>([\s\S]*?)<\/parameters>/);
  const requestIdMatch = trimmed.match(/<request_id>([\s\S]*?)<\/request_id>/);

  let args = {};
  if (argsMatch) {
    try {
      args = JSON.parse(argsMatch[1].trim());
    } catch {
      args = { input: argsMatch[1].trim() };
    }
  }

  return {
    skill: skillMatch?.[1]?.trim() || tagAttributes.skill || '',
    skillName: skillNameMatch?.[1]?.trim() || tagAttributes.skillName || tagAttributes.function || '',
    args,
    request_id: requestIdMatch?.[1]?.trim() || tagAttributes.request_id,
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
      stopNodes: ['output', 'args', 'violated_output', 'tool_call'],
      isArray: (name) => ['item', 'step'].includes(name),
    });

    const result = parserInstance.parse(xmlString);
    let parsed = result.agent_response || result;

    if (parsed && typeof parsed === 'object') {
      // Hermes 사고 태그 (<thought>, <scratchpad>) 정규화
      if (!parsed.thinking && (parsed.thought || parsed.scratchpad)) {
        parsed.thinking = parsed.thought || parsed.scratchpad;
      }

      // Hermes 도구 호출 정규화
      if (parsed.tool_call) {
        if (typeof parsed.tool_call === 'string') {
          parsed.tool_call = parseToolCall(parsed.tool_call);
        } else if (parsed.tool_call && (!parsed.tool_call.skill || !parsed.tool_call.skillName)) {
          parsed.tool_call = parseToolCall(JSON.stringify(parsed.tool_call));
        }
      } else {
        // fast-xml-parser가 인식하지 못한 Markdown 코드 블록 도구 호출 구제
        const fallback = parseAgentXmlFallback(xmlString);
        if (fallback.tool_call) {
          parsed.tool_call = fallback.tool_call;
        }
        if (!parsed.thinking && fallback.thinking) {
          parsed.thinking = fallback.thinking;
        }
      }

      if (!parsed.final_response && !parsed.tool_call && !parsed.partial_response && !parsed.error_response) {
        const cleaned = xmlString
          .replace(/<(?:thinking|thought|scratchpad)>[\s\S]*?<\/(?:thinking|thought|scratchpad)>/gi, '')
          .replace(/<context_layer>[\s\S]*?<\/context_layer>/gi, '');
        const stripped = cleaned.replace(/<[^>]+>/g, '').trim();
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
 * 정규식 기반 폴백 파서 (fast-xml-parser 실패 또는 Hermes 비표준 출력 시 사용)
 * @param {string} xmlString
 * @returns {Object}
 */
function parseAgentXmlFallback(xmlString) {
  const result = {};

  const contextMatch = xmlString.match(/<context_layer>([\s\S]*?)<\/context_layer>/);
  if (contextMatch) result.context_layer = parseContextLayer(contextMatch[1]);

  // Hermes/Brain 사고 블록 (<thinking>, <thought>, <scratchpad>)
  const thinkingMatch = xmlString.match(/<(?:thinking|thought|scratchpad)>([\s\S]*?)<\/(?:thinking|thought|scratchpad)>/);
  if (thinkingMatch) result.thinking = thinkingMatch[1].trim();

  // 도구 호출 파싱 (<tool_call ...>...</tool_call>)
  const toolCallMatch = xmlString.match(/<tool_call([^>]*)>([\s\S]*?)<\/tool_call>/);
  if (toolCallMatch) {
    const rawAttrs = toolCallMatch[1] || '';
    const body = toolCallMatch[2] || '';
    const tagAttrs = {};
    const skillAttr = rawAttrs.match(/skill="([^"]+)"/);
    const skillNameAttr = rawAttrs.match(/(?:skillName|function)="([^"]+)"/);
    if (skillAttr) tagAttrs.skill = skillAttr[1];
    if (skillNameAttr) tagAttrs.skillName = skillNameAttr[1];

    result.tool_call = parseToolCall(body, tagAttrs);
  } else {
    // Markdown 코드 블록 내 JSON 도구 호출 파싱
    const jsonBlockMatch = xmlString.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
    if (jsonBlockMatch) {
      try {
        const parsedJson = JSON.parse(jsonBlockMatch[1]);
        if (parsedJson.tool_call) {
          result.tool_call = parseToolCall(JSON.stringify(parsedJson.tool_call));
        } else if (parsedJson.name || parsedJson.skill || parsedJson.tool) {
          result.tool_call = parseToolCall(JSON.stringify(parsedJson));
        }
      } catch (_) {}
    }
  }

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
    const cleaned = xmlString
      .replace(/<(?:thinking|thought|scratchpad)>[\s\S]*?<\/(?:thinking|thought|scratchpad)>/gi, '')
      .replace(/<context_layer>[\s\S]*?<\/context_layer>/gi, '');
    const stripped = cleaned.replace(/<[^>]+>/g, '').trim();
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
