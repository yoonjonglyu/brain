// protocol/index.ts
// Brain Agent XML Protocol v2.0.0 — Public API Entry Point

import schema from './schema.js';
import parser from './parser.js';
import builder from './builder.js';
import { validate, safeValidateAgentResponse } from './validator.js';

export * from './schema.js';
export * from './parser.js';
export * from './builder.js';
export * from './validator.js';

const defaultProtocol = {
  // --- Schema ---
  ...schema,

  // --- Parser Utilities ---
  escapeXml: parser.escapeXml,
  safeCDATA: parser.safeCDATA,
  unwrapCDATA: parser.unwrapCDATA,
  sanitizeAgentXml: parser.sanitizeAgentXml,
  detectActionType: parser.detectActionType,
  parseAgentXml: parser.parseAgentXml,
  parseAgentXmlFallback: parser.parseAgentXmlFallback,
  parseContextLayer: parser.parseContextLayer,
  parseToolCall: parser.parseToolCall,
  parseToolResult: parser.parseToolResult,
  parseErrorResponse: parser.parseErrorResponse,

  // --- Builders ---
  buildContextLayerXml: builder.buildContextLayerXml,
  buildToolResultXml: builder.buildToolResultXml,
  buildToolFeedbackXml: builder.buildToolFeedbackXml,
  buildCorrectionPromptXml: builder.buildCorrectionPromptXml,
  buildNoActionPromptXml: builder.buildNoActionPromptXml,
  buildPartialAckXml: builder.buildPartialAckXml,
  buildErrorRetryXml: builder.buildErrorRetryXml,
  buildHarnessInterceptionXml: builder.buildHarnessInterceptionXml,
  buildStepExecutionXml: builder.buildStepExecutionXml,

  // --- Validation ---
  validate,
  safeValidateAgentResponse,
};

export default defaultProtocol;
