// protocol/parser.ts
// Brain Agent XML Protocol v2.0.0 — XML Parsing Module
// Single source for all <agent_response> XML parsing logic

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
 * Escape XML special characters.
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
 * Safely wrap text in a CDATA block.
 * Splits internal ']]>' sequences to prevent premature CDATA termination.
 */
export function safeCDATA(text: any): string {
  if (typeof text !== 'string') {
    text = String(text ?? '');
  }
  const escapedText = text.replace(/\]\]>/g, ']] ]]><![CDATA[');
  return `<![CDATA[\n${escapedText}\n]]>`;
}

/**
 * Extract plain text from a string containing a CDATA wrapper (<![CDATA[ ... ]]>),
 * including tolerating malformed/unclosed CDATA markers from weak models.
 */
export function unwrapCDATA(text: any): string {
  if (typeof text !== 'string') return '';
  let s = text.trim();
  if (s.startsWith('<![CDATA[')) {
    s = s.slice(9);
  }
  if (s.endsWith(']]>')) {
    s = s.slice(0, -3);
  }
  s = s.replace(/\]\] \]\]><!\[CDATA\[/g, ']]>');
  return s.trim();
}

/**
 * Strips XML tags and any leftover CDATA wrapper markers into clean single-spaced plain text for summaries/logs.
 */
export function stripXmlAndCdata(text: any): string {
  if (typeof text !== 'string') return '';
  return unwrapCDATA(text)
    .replace(/<!\[CDATA\[|\]\]>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Deterministic XML Syntax Auto-Fixer
 * Deterministically repairs common LLM formatting mistakes (markdown code fences,
 * unclosed tags, etc.) within 0.1ms without wasting tokens on LLM retry turns.
 */
export function sanitizeAgentXml(rawOutput: string): string {
  if (typeof rawOutput !== 'string' || !rawOutput.trim()) return rawOutput;

  let cleaned = rawOutput.trim();

  // 1. Strip markdown code block fences (```xml ... ``` or leading prose before ```xml <agent_response>...```)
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

  // 2. Auto-close unclosed tags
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
 * Detect the action type from model response text.
 * Supports XML tags as well as Hermes/OpenAI-style JSON blocks.
 */
export function detectActionType(output: string): 'final_response' | 'tool_call' | 'error_response' | 'partial_response' | null {
  if (typeof output !== 'string') return null;
  const visible = output.replace(/<(?:thinking|thought|scratchpad)>[\s\S]*?<\/(?:thinking|thought|scratchpad)>/gi, '');
  if (visible.includes('<final_response>')) return 'final_response';
  if (visible.includes('<tool_call') || visible.includes('</tool_call>')) return 'tool_call';
  if (visible.includes('<error_response>')) return 'error_response';
  if (visible.includes('<partial_response>')) return 'partial_response';

  // Detect Hermes JSON code block tool calls (e.g., ```json\n{"name": "...", "arguments": ...}\n```)
  const jsonBlockMatch = visible.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  if (jsonBlockMatch) {
    const parsed = parseLooseJsonArgs(jsonBlockMatch[1]);
    if (parsed && (parsed.name || parsed.tool || parsed.skill || parsed.tool_call)) {
      return 'tool_call';
    }
  }

  // Fallback plain natural language output to final_response (prevents crashes)
  if (output.trim().length > 0) return 'final_response';
  return null;
}

/**
 * Parse <context_layer> XML.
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
 * Safely and leniently parse non-standard JSON, Windows backslash paths,
 * single quotes, and trailing commas commonly produced by small local models (SLMs) or lightweight models.
 */
export function parseLooseJsonArgs(raw: string): any {
  if (!raw || typeof raw !== 'string') return {};
  const trimmed = raw.trim();
  if (!trimmed) return {};

  // 1st attempt: standard JSON
  try {
    return JSON.parse(trimmed);
  } catch (_) {}

  let sanitized = trimmed;

  // 1. Convert single quotes to double quotes while preserving apostrophes inside double-quoted JSON strings
  if (sanitized.startsWith('{') && sanitized.endsWith('}')) {
    sanitized = sanitized.replace(/"(?:\\.|[^"\\])*"|'([^'\\]*(?:\\.[^'\\]*)*)'/g, (full, singleBody) => {
      if (singleBody === undefined) return full;
      return `"${singleBody.replace(/"/g, '\\"')}"`;
    });
  }

  // 2. Auto-fix Windows path backslashes:
  // "E:\" -> "E:\\", "E:\folder\file" -> "E:\\folder\\file"
  // Convert standalone backslashes inside JSON strings (not valid escapes like \" \\ \/ \b \f \n \r \t \uXXXX) to double backslashes
  sanitized = sanitized.replace(/(["'])(.*?)\1/gs, (_match, quote, content) => {
    const fixedContent = content.replace(/\\(?!["\\/bfnrtu])/g, '\\\\');
    return `"${fixedContent}"`;
  });

  // 3. Remove trailing commas ({ "a": 1, } -> { "a": 1 })
  sanitized = sanitized.replace(/,\s*([}\]])/g, '$1');

  // 4. Quote unquoted keys ({ key: "value" } -> { "key": "value" })
  sanitized = sanitized.replace(/([{,]\s*)([a-zA-Z0-9_]+)\s*:/g, '$1"$2":');

  try {
    return JSON.parse(sanitized);
  } catch (_) {
    // 5. Regex key-value extraction fallback (last resort)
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
 * Coerce a parsed XML text/object node safely into a trimmed string.
 */
function coerceXmlText(value: any): string {
  if (typeof value === 'string') return unwrapCDATA(value);
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) {
    return value.map((v) => coerceXmlText(v)).filter(Boolean).join(' ').trim();
  }
  if (value && typeof value === 'object') {
    if (typeof value.description === 'string' && Object.keys(value).length === 1) {
      return unwrapCDATA(value.description);
    }
    if (typeof value.name === 'string') return unwrapCDATA(value.name);
    if (typeof value.id === 'string') return unwrapCDATA(value.id);
    return Object.values(value)
      .map((v) => coerceXmlText(v))
      .filter(Boolean)
      .join(' ')
      .trim();
  }
  return '';
}

function splitQualifiedToolName(rawName: string): { skill: string; skillName: string } {
  const clean = coerceXmlText(rawName).trim();
  if (!clean) return { skill: '', skillName: '' };
  if (clean.includes('.')) {
    const parts = clean.split('.');
    return { skill: parts[0].trim(), skillName: parts.slice(1).join('.').trim() };
  }
  if (clean.includes('_') && !clean.endsWith('Async')) {
    const parts = clean.split('_');
    return { skill: parts[0].trim(), skillName: parts.slice(1).join('_').trim() };
  }
  return { skill: '', skillName: clean };
}

/**
 * Parse <tool_call> XML or JSON.
 */
export function parseToolCall(content: string, tagAttributes: Record<string, any> = {}): ToolCallParsed {
  const trimmed = typeof content === 'string' ? unwrapCDATA(content) : '';
  const attrSkill = coerceXmlText(tagAttributes.skill);
  const attrFn =
    coerceXmlText(tagAttributes.skillName) ||
    coerceXmlText(tagAttributes.function) ||
    coerceXmlText(tagAttributes.fn) ||
    coerceXmlText(tagAttributes.method);
  const attrTool = coerceXmlText(tagAttributes.tool) || coerceXmlText(tagAttributes.name);

  // 1. Hermes style: pure JSON or JSON string
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const json = parseLooseJsonArgs(trimmed);
      let skill = coerceXmlText(json.skill) || attrSkill;
      let skillName =
        coerceXmlText(json.skillName) ||
        coerceXmlText(json.function) ||
        coerceXmlText(json.fn) ||
        coerceXmlText(json.method) ||
        attrFn;
      const rawName = coerceXmlText(json.name) || coerceXmlText(json.tool) || attrTool;

      if (rawName && (!skill || !skillName)) {
        const split = splitQualifiedToolName(rawName);
        if (!skill && split.skill) skill = split.skill;
        if (!skillName && split.skillName) skillName = split.skillName;
        if (!skill && !split.skill && split.skillName && !skillName) {
          skill = split.skillName;
          skillName = split.skillName;
        }
      }
      if (!skill && skillName.includes('.')) {
        const split = splitQualifiedToolName(skillName);
        skill = split.skill;
        skillName = split.skillName;
      }

      let args = json.arguments || json.args || json.parameters;
      if (args === undefined) {
        const reserved = new Set([
          'skill', 'skillName', 'function', 'fn', 'method', 'name', 'tool',
          'request_id', 'description', 'arguments', 'args', 'parameters',
        ]);
        const residual: Record<string, any> = {};
        for (const [k, v] of Object.entries(json)) {
          if (!reserved.has(k)) residual[k] = v;
        }
        args = residual;
      }
      return {
        skill: skill || '',
        skillName: skillName || '',
        args,
        request_id: coerceXmlText(json.request_id) || coerceXmlText(tagAttributes.request_id) || undefined,
      };
    } catch (_) {
      // Fallback to XML parsing if JSON parsing fails
    }
  }

  // 2. Extract XML inner tags
  const skillMatch = trimmed.match(/<skill>([\s\S]*?)<\/skill>/) || trimmed.match(/<skill\b[^>]*\bname="([^"]+)"[^>]*\/?>/);
  const skillNameMatch =
    trimmed.match(/<skillName>([\s\S]*?)<\/skillName>/) ||
    trimmed.match(/<function>([\s\S]*?)<\/function>/) ||
    trimmed.match(/<fn>([\s\S]*?)<\/fn>/) ||
    trimmed.match(/<fn\b[^>]*\bname="([^"]+)"[^>]*\/?>/) ||
    trimmed.match(/<method>([\s\S]*?)<\/method>/) ||
    trimmed.match(/<name>([\s\S]*?)<\/name>/);
  const argsMatch = trimmed.match(/<args>([\s\S]*?)<\/args>/) || trimmed.match(/<arguments>([\s\S]*?)<\/arguments>/) || trimmed.match(/<parameters>([\s\S]*?)<\/parameters>/);
  const requestIdMatch = trimmed.match(/<request_id>([\s\S]*?)<\/request_id>/);

  let args: any = {};
  if (argsMatch) {
    const rawArgs = unwrapCDATA(argsMatch[1]);
    const trimmedArgs = rawArgs.trim();
    if (trimmedArgs.startsWith('<')) {
      const subTags = Array.from(trimmedArgs.matchAll(/<([a-zA-Z0-9_]+)>([\s\S]*?)<\/\1>/g));
      if (subTags.length > 0) {
        const extracted: Record<string, any> = {};
        for (const st of subTags) {
          extracted[st[1]] = unwrapCDATA(st[2]);
        }
        args = extracted;
      } else {
        args = parseLooseJsonArgs(rawArgs);
      }
    } else {
      args = parseLooseJsonArgs(rawArgs);
    }
  } else {
    // Auto-extract if passed as sub-tags (e.g., <dirPath>E:\</dirPath><pattern>*brain*</pattern>)
    const subTags = Array.from(trimmed.matchAll(/<([a-zA-Z0-9_]+)>([\s\S]*?)<\/\1>/g));
    const extracted: Record<string, any> = {};
    for (const st of subTags) {
      const tag = st[1];
      if (!['skill', 'skillName', 'function', 'fn', 'method', 'name', 'tool', 'request_id'].includes(tag)) {
        extracted[tag] = unwrapCDATA(st[2]);
      }
    }
    if (Object.keys(extracted).length > 0) {
      args = extracted;
    }
  }

  let resolvedSkill = (skillMatch ? unwrapCDATA(skillMatch[1]) : '') || attrSkill;
  let resolvedSkillName = (skillNameMatch ? unwrapCDATA(skillNameMatch[1]) : '') || attrFn;
  if (!resolvedSkill && attrTool) {
    const split = splitQualifiedToolName(attrTool);
    resolvedSkill = split.skill || resolvedSkill;
    resolvedSkillName = resolvedSkillName || split.skillName;
  }
  if (!resolvedSkill && resolvedSkillName.includes('.')) {
    const split = splitQualifiedToolName(resolvedSkillName);
    resolvedSkill = split.skill;
    resolvedSkillName = split.skillName;
  }

  return {
    skill: resolvedSkill || '',
    skillName: resolvedSkillName || '',
    args,
    request_id: (requestIdMatch ? unwrapCDATA(requestIdMatch[1]) : undefined) || coerceXmlText(tagAttributes.request_id) || undefined,
  };
}

/**
 * Parse <tool_result> XML.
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
 * Parse <error_response> XML.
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
 * Parse the full <agent_response> using fast-xml-parser.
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
      stopNodes: [
        '*.output',
        '*.args',
        '*.violated_output',
        '*.tool_call',
        '*.thinking',
        '*.thought',
        '*.scratchpad',
      ],
      isArray: (name: string) => ['item', 'step', 'tool_call'].includes(name),
    });

    const result = parserInstance.parse(xmlString);
    let parsed: any = result.agent_response || result;

    if (parsed && typeof parsed === 'object') {
      if (!parsed.thinking && (parsed.thought || parsed.scratchpad)) {
        parsed.thinking = parsed.thought || parsed.scratchpad;
      }
      if (parsed.thinking !== undefined && typeof parsed.thinking !== 'string') {
        parsed.thinking = coerceXmlText(parsed.thinking);
      }
      if (parsed.final_response !== undefined && typeof parsed.final_response !== 'string') {
        parsed.final_response = coerceXmlText(parsed.final_response);
      }
      if (parsed.partial_response !== undefined && typeof parsed.partial_response !== 'string') {
        parsed.partial_response = coerceXmlText(parsed.partial_response);
      }

      // Normalize both plural and singular tool_call into standard array and single fields
      const rawToolCalls = parsed.tool_calls || parsed.tool_call;
      if (rawToolCalls) {
        const rawList = Array.isArray(rawToolCalls)
          ? rawToolCalls
          : (typeof rawToolCalls === 'object' && rawToolCalls.tool_call
            ? (Array.isArray(rawToolCalls.tool_call) ? rawToolCalls.tool_call : [rawToolCalls.tool_call])
            : [rawToolCalls]);
        const parsedCalls: ToolCallParsed[] = [];

        for (const item of rawList) {
          if (!item) continue;
          if (typeof item === 'string') {
            parsedCalls.push(parseToolCall(item));
          } else if (typeof item === 'object') {
            const rawBody = typeof item.description === 'string' ? item.description : '';
            const normSkill = coerceXmlText(item.skill);
            const normSkillName = coerceXmlText(item.skillName);
            if (rawBody || !normSkill || !normSkillName || item.args === undefined) {
              parsedCalls.push(parseToolCall(rawBody || JSON.stringify(item), item));
            } else if (typeof item.args === 'string') {
              parsedCalls.push({
                ...item,
                skill: normSkill,
                skillName: normSkillName,
                args: parseLooseJsonArgs(unwrapCDATA(item.args)),
              });
            } else {
              parsedCalls.push({
                ...item,
                skill: normSkill,
                skillName: normSkillName,
              });
            }
          }
        }

        if (parsedCalls.length > 0) {
          parsed.tool_calls = parsedCalls;
          parsed.tool_call = parsedCalls[0];
        }
      } else if (!parsed.final_response) {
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
 * Regex-based fallback parser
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

  const toolResultMatch = xmlString.match(/<tool_result>([\s\S]*?)<\/tool_result>/);
  if (toolResultMatch) result.tool_result = parseToolResult(toolResultMatch[1]);

  const finalMatch = xmlString.match(/<final_response>([\s\S]*?)<\/final_response>/);
  if (finalMatch) result.final_response = unwrapCDATA(finalMatch[1]);

  const partialMatch = xmlString.match(/<partial_response>([\s\S]*?)<\/partial_response>/);
  if (partialMatch) result.partial_response = unwrapCDATA(partialMatch[1]);

  const errorMatch = xmlString.match(/<error_response>([\s\S]*?)<\/error_response>/);
  if (errorMatch) result.error_response = parseErrorResponse(errorMatch[1]);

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
  } else if (!result.final_response) {
    const jsonBlockMatch = xmlString.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
    if (jsonBlockMatch) {
      try {
        const parsedJson = parseLooseJsonArgs(jsonBlockMatch[1]);
        if (Array.isArray(parsedJson?.tool_calls)) {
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
  stripXmlAndCdata,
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

export default defaultParser;
