// guards/agent-schema.js
// Zod schema for Brain Agent XML Protocol v2.0.0 (CommonJS)
// Validates all <agent_response> documents in the harness loop

const { z } = require('zod');
const parser = require('fast-xml-parser');

const ToolCallSchema = z.object({
  skill: z.string().min(1, 'Skill namespace is required'),
  skillName: z.string().min(1, 'Function name is required'),
  args: z.string(),
  request_id: z.string().optional(),
});

const ToolResultSchema = z.object({
  request_id: z.string(),
  skill: z.string().min(1),
  skillName: z.string().min(1),
  success: z.boolean(),
  output: z.string().optional(),
  summary: z.string().min(1, 'Summary is MANDATORY for context compression'),
  error: z.string().optional(),
  tokens_used: z.number().int().nonnegative(),
  execution_ms: z.number().int().nonnegative().optional(),
});

const ActivePlanStepSchema = z.object({
  id: z.number(),
  done: z.boolean(),
  description: z.string().min(1),
});

const ContextLayerSchema = z.object({
  chat_summary: z.string().optional(),
  working_memory: z.object({
    item: z.array(z.string()).optional(),
  }),
  active_plan: z
    .object({
      step: z.array(ActivePlanStepSchema).optional(),
    })
    .optional(),
});

const ErrorCodeSchema = z.enum([
  'SCHEMA_VIOLATION',
  'TOOL_NOT_FOUND',
  'TOOL_EXECUTION_FAILED',
  'MAX_RETRIES_EXCEEDED',
]);

const ErrorResponseSchema = z.object({
  code: ErrorCodeSchema,
  message: z.string().min(1),
  retry_with: ToolCallSchema.optional(),
});

const AgentResponseSchema = z
  .object({
    context_layer: ContextLayerSchema.optional(),
    thinking: z.string().optional(),
    tool_call: ToolCallSchema.optional(),
    tool_result: ToolResultSchema.optional(),
    final_response: z.string().optional(),
    partial_response: z.string().optional(),
    error_response: ErrorResponseSchema.optional(),
  })
  .refine(
    (data) =>
      data.tool_call !== undefined ||
      data.final_response !== undefined ||
      data.partial_response !== undefined ||
      data.error_response !== undefined,
    {
      message:
        'Agent response MUST contain at least one of: tool_call, final_response, partial_response, error_response',
      path: ['root'],
    },
  );

function parseAgentXml(xmlString) {
  try {
  } catch {
    return parseAgentXmlFallback(xmlString);
  }
  const parserInstance = new parser.XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '',
    textNodeName: 'description',
    parseAttributeValue: true,
    parseTagValue: true,
    trimValues: true,
    stopNodes: ['output'],
    isArray: (name, jpath, isLeafNode, isAttribute) => {
      return ['item', 'step'].includes(name);
    },
  });

  const result = parserInstance.parse(xmlString);
  return result.agent_response || result;
}

function parseAgentXmlFallback(xmlString) {
  const result = {};

  const contextMatch = xmlString.match(
    /<context_layer>([\s\S]*?)<\/context_layer>/,
  );
  if (contextMatch) {
    result.context_layer = parseContextLayer(contextMatch[1]);
  }

  const thinkingMatch = xmlString.match(/<thinking>([\s\S]*?)<\/thinking>/);
  if (thinkingMatch) {
    result.thinking = thinkingMatch[1].trim();
  }

  const toolCallMatch = xmlString.match(/<tool_call>([\s\S]*?)<\/tool_call>/);
  if (toolCallMatch) {
    result.tool_call = parseToolCall(toolCallMatch[1]);
  }

  const toolResultMatch = xmlString.match(
    /<tool_result>([\s\S]*?)<\/tool_result>/,
  );
  if (toolResultMatch) {
    result.tool_result = parseToolResult(toolResultMatch[1]);
  }

  const finalMatch = xmlString.match(
    /<final_response>([\s\S]*?)<\/final_response>/,
  );
  if (finalMatch) {
    result.final_response = finalMatch[1].trim();
  }

  const partialMatch = xmlString.match(
    /<partial_response>([\s\S]*?)<\/partial_response>/,
  );
  if (partialMatch) {
    result.partial_response = partialMatch[1].trim();
  }

  const errorMatch = xmlString.match(
    /<error_response>([\s\S]*?)<\/error_response>/,
  );
  if (errorMatch) {
    result.error_response = parseErrorResponse(errorMatch[1]);
  }

  return result;
}

function parseContextLayer(xml) {
  const layer = {};

  const summaryMatch = xml.match(/<chat_summary>([\s\S]*?)<\/chat_summary>/);
  if (summaryMatch) layer.chat_summary = summaryMatch[1].trim();

  const memoryMatches = xml.matchAll(/<item>([\s\S]*?)<\/item>/g);
  const workingMemory = Array.from(memoryMatches).map((m) => m[1].trim());
  if (workingMemory.length > 0) layer.working_memory = { item: workingMemory };

  const planMatches = xml.matchAll(
    /<step\s+id="([^"]+)"\s+done="(true|false)">([\s\S]*?)<\/step>/g,
  );
  const activePlan = Array.from(planMatches).map((m) => ({
    id: m[1],
    done: m[2] === 'true',
    description: m[3].trim(),
  }));
  if (activePlan.length > 0) layer.active_plan = { step: activePlan };

  return layer;
}

function parseToolCall(xml) {
  const skillMatch = xml.match(/<skill>([\s\S]*?)<\/skill>/);
  const skillNameMatch = xml.match(/<skillName>([\s\S]*?)<\/skillName>/);
  const argsMatch = xml.match(/<args>([\s\S]*?)<\/args>/);
  const requestIdMatch = xml.match(/<request_id>([\s\S]*?)<\/request_id>/);

  return {
    skill: skillMatch?.[1]?.trim() || '',
    skillName: skillNameMatch?.[1]?.trim() || '',
    args: argsMatch ? JSON.parse(argsMatch[1].trim()) : {},
    request_id: requestIdMatch?.[1]?.trim(),
  };
}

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

function validateAgentResponse(xmlString) {
  const parsed = parseAgentXml(xmlString);
  return AgentResponseSchema.parse(parsed);
}

function safeValidateAgentResponse(xmlString) {
  try {
    const parsed = parseAgentXml(xmlString);
    const data = AgentResponseSchema.parse(parsed);
    return { success: true, data };
  } catch (error) {
    if (error instanceof z.ZodError) {
      return { success: false, error };
    }
    throw error;
  }
}

function serializeAgentResponse(response) {
  const parts = ['<agent_response>'];

  if (response.context_layer) {
    parts.push('  <context_layer>');
    if (response.context_layer.chat_summary) {
      parts.push(
        '    <chat_summary>' +
          escapeXml(response.context_layer.chat_summary) +
          '</chat_summary>',
      );
    }
    if (response.context_layer.working_memory?.item?.length) {
      parts.push('    <working_memory>');
      response.context_layer.working_memory.item.forEach((item) => {
        parts.push('      <item>' + escapeXml(item) + '</item>');
      });
      parts.push('    </working_memory>');
    }
    if (response.context_layer.active_plan?.step?.length) {
      parts.push('    <active_plan>');
      response.context_layer.active_plan.step.forEach((step) => {
        parts.push(
          '      <step id="' +
            escapeXml(step.id) +
            '" done="' +
            step.done +
            '">' +
            escapeXml(step.description) +
            '</step>',
        );
      });
      parts.push('    </active_plan>');
    }
    parts.push('  </context_layer>');
  }

  if (response.thinking) {
    parts.push('  <thinking>' + escapeXml(response.thinking) + '</thinking>');
  }

  if (response.tool_call) {
    parts.push('  <tool_call>');
    parts.push(
      '    <skill>' + escapeXml(response.tool_call.skill) + '</skill>',
    );
    parts.push(
      '    <skillName>' +
        escapeXml(response.tool_call.skillName) +
        '</skillName>',
    );
    parts.push(
      '    <args>' +
        escapeXml(JSON.stringify(response.tool_call.args)) +
        '</args>',
    );
    if (response.tool_call.request_id) {
      parts.push(
        '    <request_id>' +
          escapeXml(response.tool_call.request_id) +
          '</request_id>',
      );
    }
    parts.push('</tool_call>');
    parts.push('   ');
  }

  if (response.tool_result) {
    parts.push('<tool_result>');
    parts.push(
      '<request_id>' +
        escapeXml(response.tool_result.request_id) +
        '</request_id>',
    );
    parts.push(
      '    <skill>' + escapeXml(response.tool_result.skill) + '</skill>',
    );
    parts.push(
      '    <skillName>' +
        escapeXml(response.tool_result.skillName) +
        '</skillName>',
    );
    parts.push(
      '    <success>' +
        escapeXml(JSON.stringify(response.tool_result.success)) +
        '</success>',
    );
    if (response.tool_result.output) {
      parts.push(
        '    <output>' +
          escapeXml(JSON.stringify(response.tool_result.output)) +
          '</output>',
      );
    }
    parts.push(
      '    <summary>' +
        escapeXml(JSON.stringify(response.tool_result.summary)) +
        '</summary>',
    );
    if (response.tool_result.error) {
      parts.push(
        '    <error>' +
          escapeXml(JSON.stringify(response.tool_result.error)) +
          '</error>',
      );
    }
        parts.push(
      '    <tokens_used>' +
        escapeXml(JSON.stringify(response.tool_result.tokens_used)) +
        '</tokens_used>',
    );
        if (response.tool_result.execution_ms) {
      parts.push(
        '    <execution_ms>' +
          escapeXml(JSON.stringify(response.tool_result.execution_ms)) +
          '</execution_ms>',
      );
    }
    parts.push('</tool_result>');
    parts.push('  ');
  }

  if (response.final_response) {
    parts.push(
      '  <final_response>' +
        escapeXml(response.final_response) +
        '</final_response>',
    );
  }

  if (response.partial_response) {
    parts.push(
      '  <partial_response>' +
        escapeXml(response.partial_response) +
        '</partial_response>',
    );
  }

  if (response.error_response) {
    const e = response.error_response;
    parts.push('  <error_response>');
    parts.push('    <code>' + escapeXml(e.code) + '</code>');
    parts.push('    <message>' + escapeXml(e.message) + '</message>');
    if (e.retry_with) {
      parts.push('    <retry_with>');
      parts.push('      <skill>' + escapeXml(e.retry_with.skill) + '</skill>');
      parts.push(
        '      <skillName>' +
          escapeXml(e.retry_with.skillName) +
          '</skillName>',
      );
      parts.push(
        '      <args>' +
          escapeXml(JSON.stringify(e.retry_with.args)) +
          '</args>',
      );
      if (e.retry_with.request_id) {
        parts.push(
          '      <request_id>' +
            escapeXml(e.retry_with.request_id) +
            '</request_id>',
        );
      }
      parts.push('    </retry_with>');
    }
    parts.push('  </error_response>');
  }

  parts.push('</agent_response>');
  return parts.join('\n');
}


function escapeXml(str) {
  if (typeof str !== 'string') return str;
  return str
    .replace(/&/g, '&')
    .replace(/</g, '<')
    .replace(/>/g, '>')
    .replace(/"/g, '"')
    .replace(/'/g, '&apos;');
}
/**
 * 텍스트를 안전하게 CDATA 블록으로 감싸주는 헬퍼 함수
 * @param {string} text - 원본 텍스트 (유저 입력, 파일 내용, 도구 실행 결과 등)
 * @returns {string} CDATA로 안전하게 감싸진 XML 텍스트
 */
function safeCDATA(text) {
  if (typeof text !== 'string') {
    text = String(text ?? '');
  }

  // 내부의 ']]>' 문자를 ']]]]><![CDATA[>'로 치환하여 CDATA 파싱 이탈을 방지
  const escapedText = text.replace(/\]\]>/g, ']] ]]><![CDATA[');

  return `<![CDATA[\n${escapedText}\n]]>`;
}

module.exports = {
  ToolCallSchema,
  ToolResultSchema,
  ContextLayerSchema,
  ActivePlanStepSchema,
  ErrorResponseSchema,
  ErrorCodeSchema,
  AgentResponseSchema,
  validateAgentResponse,
  safeValidateAgentResponse,
  parseAgentXml,
  serializeAgentResponse,
  escapeXml,
  parseToolCall,
  parseToolResult,
  parseAgentXml,
  parseContextLayer,
  parseToolResult,
  parseErrorResponse,
  safeCDATA,
};
