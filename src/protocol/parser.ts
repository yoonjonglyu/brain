// protocol/parser.ts
// Brain Agent XML Protocol v2.0.0 — XML 파싱 전담 모듈
// 모든 <agent_response> XML 파싱 로직의 단일 소스

import { XMLParser } from 'fast-xml-parser';

export interface ToolCallParsed {
  skill: string;
  skillName: string;
  args: Record<string, any>;
  request_id?: string;
}

export interface ToolResultParsed {
  request_id: string;
  skill: string;
  skillName: string;
  success: boolean;
  output?: string;
  summary?: string;
  error?: string;
  tokens_used: number;
  execution_ms?: number;
}

export interface ErrorResponseParsed {
  code?: string;
  message: string;
  retry_with?: ToolCallParsed;
}

export interface ParsedAgentResponse {
  context_layer?: any;
  thinking?: string;
  tool_call?: ToolCallParsed;
  tool_calls?: ToolCallParsed[];
  tool_result?: ToolResultParsed;
  tool_results?: ToolResultParsed[];
  final_response?: string;
  partial_response?: string;
  error_response?: ErrorResponseParsed;
  [key: string]: any;
}

/**
 * XML 특수문자를 이스케이프합니다.
 */
export function escapeXml(str: string): string {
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
 */
export function safeCDATA(text: any): string {
  if (typeof text !== 'string') {
    text = String(text ?? '');
  }
  const escapedText = text.replace(/\]\]>/g, ']] ]]><![CDATA[');
  return `<![CDATA[\n${escapedText}\n]]>`;
}

/**
 * CDATA 래퍼(<![CDATA[ ... ]]>)가 포함된 문자열에서 순수 텍스트를 추출합니다.
 */
export function unwrapCDATA(text: any): string {
  if (typeof text !== 'string') return '';
  let s = text.trim();
  if (s.startsWith('<![CDATA[') && s.endsWith(']]>')) {
    s = s.slice(9, -3);
  }
  s = s.replace(/\]\] \]\]><!\[CDATA\[/g, ']]>');
  return s.trim();
}

/**
 * 결정론적 XML 구문 자동 정규화 (Deterministic Auto-Fixer)
 * LLM이 가끔 범하는 마크다운 코드블록 펜스, 미닫힘 태그 등을
 * 토큰 재소모(LLM 재시도 턴) 없이 0.1ms 내에 결정론적으로 복구합니다.
 */
export function sanitizeAgentXml(rawOutput: string): string {
  if (typeof rawOutput !== 'string' || !rawOutput.trim()) return rawOutput;

  let cleaned = rawOutput.trim();

  // 1. 마크다운 코드블록 펜스 제거 (```xml ... ``` 또는 서두 텍스트 뒤의 ```xml <agent_response>...```)
  const codeBlockMatch = cleaned.match(/^```(?:xml)?\s*\n([\s\S]*?)\n```\s*$/i);
  if (codeBlockMatch) {
    cleaned = codeBlockMatch[1].trim();
  } else if (cleaned.startsWith('```xml') || cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:xml)?\s*\n?/i, '').replace(/\n?```\s*$/i, '').trim();
  } else {
    const embeddedXmlFence = cleaned.match(/```(?:xml)?\s*\n(\s*<agent_response>[\s\S]*?<\/agent_response>\s*)\n```/i);
    if (embeddedXmlFence) {
      cleaned = embeddedXmlFence[1].trim();
    }
  }

  // 2. 미닫힌 태그 자동 완성 (Auto-Closing)
  const autoCloseInner = (str: string): string => {
    let out = str;
    if (out.includes('<thinking>') && !out.includes('</thinking>')) {
      out += '\n  </thinking>';
    }
    if (out.includes('<final_response>') && !out.includes('</final_response>')) {
      out += '\n  </final_response>';
    }
    if (out.includes('<partial_response>') && !out.includes('</partial_response>')) {
      out += '\n  </partial_response>';
    }
    if (out.includes('<tool_call') && !out.includes('</tool_call>') && !/<tool_call[^>]*\/>/.test(out)) {
      out += '\n  </tool_call>';
    }
    if (out.includes('<error_response>') && !out.includes('</error_response>')) {
      out += '\n  </error_response>';
    }
    return out;
  };

  if (cleaned.includes('<agent_response>') && !cleaned.includes('</agent_response>')) {
    cleaned = autoCloseInner(cleaned) + '\n</agent_response>';
  } else {
    cleaned = autoCloseInner(cleaned);
  }

  return cleaned;
}

/**
 * 모델이 응답한 텍스트에서 행동 타입을 감지합니다.
 * XML 태그뿐만 아니라 Hermes/OpenAI 스타일 JSON 블록도 포용
 */
export function detectActionType(output: string): 'final_response' | 'tool_call' | 'error_response' | 'partial_response' | null {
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
 */
export function parseContextLayer(xml: string): Record<string, any> {
  const layer: Record<string, any> = {};

  const userAnswerMatch = xml.match(/<user_answer>([\s\S]*?)<\/user_answer>/);
  if (userAnswerMatch) layer.user_answer = unwrapCDATA(userAnswerMatch[1]);

  const summaryMatch = xml.match(/<chat_summary>([\s\S]*?)<\/chat_summary>/);
  if (summaryMatch) layer.chat_summary = unwrapCDATA(summaryMatch[1]);

  const memoryMatches = xml.matchAll(/<item>([\s\S]*?)<\/item>/g);
  const workingMemory = Array.from(memoryMatches).map((m) => unwrapCDATA(m[1]));
  if (workingMemory.length > 0) layer.working_memory = { item: workingMemory };

  const planMatches = xml.matchAll(
    /<step\s+id="([^"]+)"(?:\s+done="(true|false)")?>([\s\S]*?)<\/step>/g,
  );
  const activePlan = Array.from(planMatches).map((m) => ({
    id: m[1],
    done: m[2] === 'true',
    description: unwrapCDATA(m[3]),
  }));
  if (activePlan.length > 0) layer.active_plan = { step: activePlan };

  return layer;
}

/**
 * 소형 로컬 모델(SLM)이나 경량 모델이 자주 생성하는 비표준 JSON, Windows 역슬래시 경로,
 * 작은따옴표, 후행 쉼표(trailing comma)를 안전하고 관용적으로 파싱합니다.
 */
export function parseLooseJsonArgs(raw: string): any {
  if (!raw || typeof raw !== 'string') return {};
  const trimmed = raw.trim();
  if (!trimmed) return {};

  // 1차 표준 JSON 시도
  try {
    return JSON.parse(trimmed);
  } catch (_) {}

  let sanitized = trimmed;

  // 1. 단일 따옴표를 쌍따옴표로 변환 (JSON 표준화)
  if (sanitized.startsWith('{') && sanitized.endsWith('}')) {
    // 키와 문자열의 작은따옴표 치환 (간이 변환)
    sanitized = sanitized.replace(/'([^'\\]*(?:\\.[^'\\]*)*)'/g, '"$1"');
  }

  // 2. Windows 경로 역슬래시 자동 복구:
  // "E:\" -> "E:\\", "E:\folder\file" -> "E:\\folder\\file"
  // JSON 문자열 내부에서 올바른 escape sequence (\" \\ \/ \b \f \n \r \t \uXXXX)가 아닌 단독 역슬래시를 이중 역슬래시로 변환
  sanitized = sanitized.replace(/(["'])(.*?)\1/gs, (_match, quote, content) => {
    const fixedContent = content.replace(/\\(?!["\\/bfnrtu])/g, '\\\\');
    return `"${fixedContent}"`;
  });

  // 3. 후행 쉼표(Trailing Comma) 제거 ({ "a": 1, } -> { "a": 1 })
  sanitized = sanitized.replace(/,\s*([}\]])/g, '$1');

  // 4. 따옴표 없는 키 보정 ({ key: "value" } -> { "key": "value" })
  sanitized = sanitized.replace(/([{,]\s*)([a-zA-Z0-9_]+)\s*:/g, '$1"$2":');

  try {
    return JSON.parse(sanitized);
  } catch (_) {
    // 5. 정규식 키-값 추출 폴백 (최후의 보루)
    const kvMatches = Array.from(trimmed.matchAll(/["']?([a-zA-Z0-9_]+)["']?\s*[:=]\s*(?:"([^"]*)"|'([^']*)'|([a-zA-Z0-9_.-]+))/g));
    if (kvMatches.length > 0) {
      const fallbackObj: Record<string, any> = {};
      for (const m of kvMatches) {
        const key = m[1];
        const val = m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : m[4]);
        fallbackObj[key] = val === 'true' ? true : (val === 'false' ? false : (!isNaN(Number(val)) ? Number(val) : val));
      }
      return fallbackObj;
    }
  }

  return { input: trimmed };
}

/**
 * <tool_call> XML 또는 JSON을 파싱합니다.
 */
export function parseToolCall(content: string, tagAttributes: Record<string, string> = {}): ToolCallParsed {
  const trimmed = typeof content === 'string' ? unwrapCDATA(content) : '';

  // 1. Hermes 스타일: 순수 JSON 또는 JSON 문자열인 경우
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const json = parseLooseJsonArgs(trimmed);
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

  let args: any = {};
  if (argsMatch) {
    const rawArgs = unwrapCDATA(argsMatch[1]);
    args = parseLooseJsonArgs(rawArgs);
  } else {
    // 서브태그 형태(예: <dirPath>E:\</dirPath><pattern>*brain*</pattern>)로 전달된 경우 자동 추출
    const subTags = Array.from(trimmed.matchAll(/<([a-zA-Z0-9_]+)>([\s\S]*?)<\/\1>/g));
    const extracted: Record<string, any> = {};
    for (const st of subTags) {
      const tag = st[1];
      if (!['skill', 'skillName', 'function', 'request_id'].includes(tag)) {
        extracted[tag] = unwrapCDATA(st[2]);
      }
    }
    if (Object.keys(extracted).length > 0) {
      args = extracted;
    }
  }

  return {
    skill: (skillMatch ? unwrapCDATA(skillMatch[1]) : '') || tagAttributes.skill || '',
    skillName: (skillNameMatch ? unwrapCDATA(skillNameMatch[1]) : '') || tagAttributes.skillName || tagAttributes.function || '',
    args,
    request_id: (requestIdMatch ? unwrapCDATA(requestIdMatch[1]) : undefined) || tagAttributes.request_id,
  };
}

/**
 * <tool_result> XML을 파싱합니다.
 */
export function parseToolResult(xml: string): ToolResultParsed {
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
    request_id: requestIdMatch ? unwrapCDATA(requestIdMatch[1]) : '',
    skill: skillMatch ? unwrapCDATA(skillMatch[1]) : '',
    skillName: skillNameMatch ? unwrapCDATA(skillNameMatch[1]) : '',
    success: successMatch?.[1]?.trim() === 'true',
    output: outputMatch ? unwrapCDATA(outputMatch[1]) : undefined,
    summary: summaryMatch ? unwrapCDATA(summaryMatch[1]) : '',
    error: errorMatch ? unwrapCDATA(errorMatch[1]) : undefined,
    tokens_used: tokensMatch ? parseInt(tokensMatch[1].trim(), 10) : 0,
    execution_ms: execMatch ? parseInt(execMatch[1].trim(), 10) : undefined,
  };
}

/**
 * <error_response> XML을 파싱합니다.
 */
export function parseErrorResponse(xml: string): ErrorResponseParsed {
  const codeMatch = xml.match(/<code>([\s\S]*?)<\/code>/);
  const messageMatch = xml.match(/<message>([\s\S]*?)<\/message>/);
  const retryMatch = xml.match(/<retry_with>([\s\S]*?)<\/retry_with>/);

  return {
    code: codeMatch ? unwrapCDATA(codeMatch[1]) : undefined,
    message: messageMatch ? unwrapCDATA(messageMatch[1]) : '',
    retry_with: retryMatch ? parseToolCall(retryMatch[1]) : undefined,
  };
}

/**
 * fast-xml-parser를 사용해 <agent_response> 전체를 파싱합니다.
 */
export function parseAgentXml(xmlString: string): ParsedAgentResponse {
  const sanitized = sanitizeAgentXml(xmlString);
  try {
    xmlString = sanitized;
    const parserInstance = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: '',
      textNodeName: 'description',
      parseAttributeValue: true,
      parseTagValue: true,
      stopNodes: ['output', 'args', 'violated_output', 'tool_call'],
      isArray: (name: string) => ['item', 'step', 'tool_call'].includes(name),
    });

    const result = parserInstance.parse(xmlString);
    let parsed: any = result.agent_response || result;

    if (parsed && typeof parsed === 'object') {
      if (!parsed.thinking && (parsed.thought || parsed.scratchpad)) {
        parsed.thinking = parsed.thought || parsed.scratchpad;
      }

      // 복수 및 단일 tool_call 모두 표준 배열 및 단일 필드로 정규화
      const rawToolCalls = parsed.tool_calls || parsed.tool_call;
      if (rawToolCalls) {
        const callItems = Array.isArray(rawToolCalls) ? rawToolCalls : [rawToolCalls];
        const parsedCalls: ToolCallParsed[] = [];

        for (const item of callItems) {
          if (!item) continue;
          if (typeof item === 'string') {
            parsedCalls.push(parseToolCall(item));
          } else if (typeof item === 'object') {
            const rawBody = typeof item.description === 'string' ? item.description : '';
            if (rawBody || !item.skill || !item.skillName || item.args === undefined) {
              parsedCalls.push(parseToolCall(rawBody || JSON.stringify(item), item));
            } else if (typeof item.args === 'string') {
              try {
                item.args = JSON.parse(unwrapCDATA(item.args));
              } catch {
                item.args = { input: unwrapCDATA(item.args) };
              }
              parsedCalls.push(item);
            } else {
              parsedCalls.push(item);
            }
          }
        }

        if (parsedCalls.length > 0) {
          parsed.tool_calls = parsedCalls;
          parsed.tool_call = parsedCalls[0];
        }
      } else {
        const fallback = parseAgentXmlFallback(xmlString);
        if (fallback.tool_calls && fallback.tool_calls.length > 0) {
          parsed.tool_calls = fallback.tool_calls;
          parsed.tool_call = fallback.tool_calls[0];
        } else if (fallback.tool_call) {
          parsed.tool_call = fallback.tool_call;
          parsed.tool_calls = [fallback.tool_call];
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
 * 정규식 기반 폴백 파서
 */
export function parseAgentXmlFallback(xmlString: string): ParsedAgentResponse {
  const result: ParsedAgentResponse = {};

  const contextMatch = xmlString.match(/<context_layer>([\s\S]*?)<\/context_layer>/);
  if (contextMatch) result.context_layer = parseContextLayer(contextMatch[1]);

  const thinkingMatch = xmlString.match(/<(?:thinking|thought|scratchpad)>([\s\S]*?)<\/(?:thinking|thought|scratchpad)>/);
  if (thinkingMatch) {
    result.thinking = unwrapCDATA(thinkingMatch[1]);
    result.thought = result.thinking;
  }

  const toolCallMatches = Array.from(xmlString.matchAll(/<tool_call([^>]*)>([\s\S]*?)<\/tool_call>/g));
  if (toolCallMatches.length > 0) {
    const parsedCalls = toolCallMatches.map((m) => {
      const rawAttrs = m[1] || '';
      const body = m[2] || '';
      const tagAttrs: Record<string, string> = {};
      const skillAttr = rawAttrs.match(/skill="([^"]+)"/);
      const skillNameAttr = rawAttrs.match(/(?:skillName|function)="([^"]+)"/);
      const reqIdAttr = rawAttrs.match(/request_id="([^"]+)"/);
      if (skillAttr) tagAttrs.skill = skillAttr[1];
      if (skillNameAttr) tagAttrs.skillName = skillNameAttr[1];
      if (reqIdAttr) tagAttrs.request_id = reqIdAttr[1];
      return parseToolCall(body, tagAttrs);
    });
    result.tool_calls = parsedCalls;
    result.tool_call = parsedCalls[0];
  } else {
    const jsonBlockMatch = xmlString.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
    if (jsonBlockMatch) {
      try {
        const parsedJson = JSON.parse(jsonBlockMatch[1]);
        if (Array.isArray(parsedJson.tool_calls)) {
          const mappedCalls = parsedJson.tool_calls.map((tc: any) => parseToolCall(JSON.stringify(tc)));
          result.tool_calls = mappedCalls;
          result.tool_call = mappedCalls[0];
        } else if (parsedJson.tool_call) {
          result.tool_call = parseToolCall(JSON.stringify(parsedJson.tool_call));
          result.tool_calls = [result.tool_call];
        } else if (parsedJson.name || parsedJson.skill || parsedJson.tool) {
          result.tool_call = parseToolCall(JSON.stringify(parsedJson));
          result.tool_calls = [result.tool_call];
        }
      } catch (_) {}
    }
  }

  const toolResultMatch = xmlString.match(/<tool_result>([\s\S]*?)<\/tool_result>/);
  if (toolResultMatch) result.tool_result = parseToolResult(toolResultMatch[1]);

  const finalMatch = xmlString.match(/<final_response>([\s\S]*?)<\/final_response>/);
  if (finalMatch) result.final_response = unwrapCDATA(finalMatch[1]);

  const partialMatch = xmlString.match(/<partial_response>([\s\S]*?)<\/partial_response>/);
  if (partialMatch) result.partial_response = unwrapCDATA(partialMatch[1]);

  const errorMatch = xmlString.match(/<error_response>([\s\S]*?)<\/error_response>/);
  if (errorMatch) result.error_response = parseErrorResponse(errorMatch[1]);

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

const defaultParser = {
  escapeXml,
  safeCDATA,
  unwrapCDATA,
  sanitizeAgentXml,
  detectActionType,
  parseAgentXml,
  parseAgentXmlFallback,
  parseContextLayer,
  parseLooseJsonArgs,
  parseToolCall,
  parseToolResult,
  parseErrorResponse,
};

(defaultParser as any).default = defaultParser;
export default defaultParser;
module.exports = defaultParser;
