// app/tool.js
// XML Tool utilities for Brain Agent Protocol v2.0.0
// All parsing/building uses guards/agent-schema.js

const {
  // Parsing
  parseToolCall,
  parseToolResult,
  parseErrorResponse,
  parseContextLayer,
  safeCDATA,
  // Building (re-export from agent-schema)
  detectActionType,
  escapeXml,
  parseAgentXml,
  parseAgentXmlFallback,
} = require('../guards/agent-schema');

const skillbookManager = require('../skillbook');
const { v4: uuidv4 } = require('uuid');

/**
 * Parse complete <agent_response> and return structured AgentResponse object
 * @param {string} xmlString - Raw XML string from model
 * @returns {Object} Parsed agent response with all tags
 */
function parseAgentResponse(xmlString) {
  const { parseAgentXml } = require('../guards/agent-schema');
  return parseAgentXml(xmlString);
}

/**
 * Execute a tool call and return tool_result XML string
 * @param {Object} toolCall - Parsed tool call object
 * @returns {Promise<string>} tool_result XML string
 */
/**
 * Execute a tool call and return both tool_result object and XML string
 * @param {Object} toolCall - Parsed tool call object
 * @returns {Promise<{ toolResult: Object, toolResultXml: string }>}
 */
async function executeToolCall(toolCall) {
  const requestId = toolCall.request_id || uuidv4();
  const startTime = Date.now();

  try {
    let args = toolCall.args;
    if (typeof args === 'string') {
      try {
        args = JSON.parse(args);
      } catch {
        args = { input: args };
      }
    } else if (!args) {
      args = {};
    }

    const result = await skillbookManager.run(
      toolCall.skill,
      toolCall.skillName,
      args
    );

    const executionMs = Date.now() - startTime;
    const outputStr = typeof result === 'string' ? result : JSON.stringify(result, null, 2);
    const summaryStr = typeof result === 'string'
      ? (result.length > 200 ? result.substring(0, 200) + '...' : result)
      : 'Tool executed successfully';

    const toolResult = {
      request_id: requestId,
      skill: toolCall.skill,
      skillName: toolCall.skillName,
      success: true,
      output: outputStr,
      summary: summaryStr,
      tokens_used: 0,
      execution_ms: executionMs,
    };

    return {
      toolResult,
      toolResultXml: buildToolResultXml(toolResult),
    };
  } catch (err) {
    const executionMs = Date.now() - startTime;
    const toolResult = {
      request_id: requestId,
      skill: toolCall.skill,
      skillName: toolCall.skillName,
      success: false,
      output: err.message,
      summary: 'Tool execution failed: ' + err.message,
      error: err.message,
      tokens_used: 0,
      execution_ms: executionMs,
    };

    return {
      toolResult,
      toolResultXml: buildToolResultXml(toolResult),
    };
  }
}

/**
 * Build tool_result XML string from object
 * @param {Object} toolResult - ToolResult object
 * @returns {string} XML string
 */
function buildToolResultXml(toolResult) {
  const parts = ['  <tool_result>'];

  parts.push(`    <request_id>${escapeXml(toolResult.request_id)}</request_id>`);
  parts.push(`    <skill>${escapeXml(toolResult.skill)}</skill>`);
  parts.push(`    <skillName>${escapeXml(toolResult.skillName)}</skillName>`);
  parts.push(`    <success>${toolResult.success}</success>`);

  if (toolResult.output !== undefined) {
    parts.push(`    <output>${safeCDATA(toolResult.output)}</output>`);
  }
  parts.push(`    <summary>${safeCDATA(toolResult.summary)}</summary>`);

  if (toolResult.error) {
    parts.push(`    <error>${safeCDATA(toolResult.error)}</error>`);
  }
  parts.push(`    <tokens_used>${toolResult.tokens_used}</tokens_used>`);
  if (toolResult.execution_ms !== undefined) {
    parts.push(`    <execution_ms>${toolResult.execution_ms}</execution_ms>`);
  }

  parts.push('  </tool_result>');
  return parts.join('\n');
}

/**
 * Build final_response XML string
 * @param {string} content - Final response content
 * @returns {string} XML string
 */
function buildFinalResponseXml(content) {
  return `  <final_response>${safeCDATA(content)}</final_response>`;
}

/**
 * Build partial_response XML string
 * @param {string} content - Partial response content
 * @returns {string} XML string
 */
function buildPartialResponseXml(content) {
  return `  <partial_response>${safeCDATA(content)}</partial_response>`;
}

/**
 * Build error_response XML string
 * @param {Object} errorResponse - ErrorResponse object
 * @returns {string} XML string
 */
function buildErrorResponseXml(errorResponse) {
  const parts = ['  <error_response>'];
  parts.push(`    <code>${escapeXml(errorResponse.code)}</code>`);
  parts.push(`    <message>${escapeXml(errorResponse.message)}</message>`);

  if (errorResponse.retry_with) {
    parts.push('    <retry_with>');
    parts.push(`      <skill>${escapeXml(errorResponse.retry_with.skill)}</skill>`);
    parts.push(`      <skillName>${escapeXml(errorResponse.retry_with.skillName)}</skillName>`);
    parts.push(`      <args>${escapeXml(typeof errorResponse.retry_with.args === 'string' ? errorResponse.retry_with.args : JSON.stringify(errorResponse.retry_with.args))}</args>`);
    if (errorResponse.retry_with.request_id) {
      parts.push(`      <request_id>${escapeXml(errorResponse.retry_with.request_id)}</request_id>`);
    }
    parts.push('    </retry_with>');
  }

  parts.push('  </error_response>');
  return parts.join('\n');
}

/**
 * Build system_feedback XML string
 */
function buildSystemFeedbackXml({ type = 'system_guidance', status, reason, message, output, instruction }) {
  const parts = [`<system_feedback type="${escapeXml(type)}">`];
  if (status) parts.push(`  <status>${escapeXml(status)}</status>`);
  if (reason) parts.push(`  <reason>${escapeXml(reason)}</reason>`);
  if (message) parts.push(`  <message>${escapeXml(message)}</message>`);
  if (output !== undefined) parts.push(`  <violated_output>${safeCDATA(output)}</violated_output>`);
  if (instruction) parts.push(`  <instruction>${escapeXml(instruction)}</instruction>`);
  parts.push('</system_feedback>');
  return parts.join('\n');
}

/**
 * Build complete agent_response XML from parsed components
 * Used by engine to feed tool_result back to model or send structured messages
 * @param {Object} response - AgentResponse object
 * @returns {string} Complete XML string
 */
function buildAgentResponseXml(response) {
  const parts = ['<agent_response>'];

  if (response.context_layer) {
    parts.push('  <context_layer>');
    if (response.context_layer.user_answer) {
      parts.push(`    <user_answer>${safeCDATA(response.context_layer.user_answer)}</user_answer>`);
    }
    if (response.context_layer.chat_summary) {
      parts.push(`    <chat_summary>${escapeXml(response.context_layer.chat_summary)}</chat_summary>`);
    }
    const memItems = response.context_layer.working_memory?.item ||
      (Array.isArray(response.context_layer.working_memory) ? response.context_layer.working_memory : null);
    if (memItems && memItems.length) {
      parts.push('    <working_memory>');
      memItems.forEach((item) => {
        parts.push(`      <item>${escapeXml(item)}</item>`);
      });
      parts.push('    </working_memory>');
    }
    const planSteps = response.context_layer.active_plan?.step ||
      (Array.isArray(response.context_layer.active_plan) ? response.context_layer.active_plan : null);
    if (planSteps && planSteps.length) {
      parts.push('    <active_plan>');
      planSteps.forEach((step) => {
        parts.push(`      <step id="${escapeXml(String(step.id))}" done="${step.done}">${escapeXml(step.description)}</step>`);
      });
      parts.push('    </active_plan>');
    }
    parts.push('  </context_layer>');
  }

  if (response.thinking) {
    parts.push(`  <thinking>${escapeXml(response.thinking)}</thinking>`);
  }

  if (response.tool_call) {
    parts.push('  <tool_call>');
    parts.push(`    <skill>${escapeXml(response.tool_call.skill)}</skill>`);
    parts.push(`    <skillName>${escapeXml(response.tool_call.skillName)}</skillName>`);
    parts.push(`    <args>${escapeXml(typeof response.tool_call.args === 'string' ? response.tool_call.args : JSON.stringify(response.tool_call.args))}</args>`);
    if (response.tool_call.request_id) {
      parts.push(`    <request_id>${escapeXml(response.tool_call.request_id)}</request_id>`);
    }
    parts.push('  </tool_call>');
  }

  if (response.tool_result) {
    parts.push(buildToolResultXml(response.tool_result));
  }

  if (response.final_response) {
    parts.push(buildFinalResponseXml(response.final_response));
  }

  if (response.partial_response) {
    parts.push(buildPartialResponseXml(response.partial_response));
  }

  if (response.error_response) {
    parts.push(buildErrorResponseXml(response.error_response));
  }

  if (response.instruction) {
    parts.push(`  <instruction>${escapeXml(response.instruction)}</instruction>`);
  }

  parts.push('</agent_response>');
  return parts.join('\n');
}

module.exports = {
  // Main parsers
  parseAgentResponse: require('../guards/agent-schema').parseAgentXml,
  parseAgentXml: require('../guards/agent-schema').parseAgentXml,

  // Individual tag parsers
  parseContextLayer: require('../guards/agent-schema').parseContextLayer,
  parseToolCall: require('../guards/agent-schema').parseToolCall,
  parseToolResult: require('../guards/agent-schema').parseToolResult,
  parseErrorResponse: require('../guards/agent-schema').parseErrorResponse,

  // Builders (for engine to construct responses)
  executeToolCall,
  buildToolResultXml,
  buildFinalResponseXml,
  buildPartialResponseXml,
  buildErrorResponseXml,
  buildAgentResponseXml,
  buildSystemFeedbackXml,

  // Utilities

  escapeXml: require('../guards/agent-schema').escapeXml,
  safeCDATA: require('../guards/agent-schema').safeCDATA,
  safeValidateAgentResponse: require('../guards/agent-schema').safeValidateAgentResponse,
};