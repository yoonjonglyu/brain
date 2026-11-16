// protocol/index.ts
// Brain Agent XML Protocol v2.0.0 — 공개 API 진입점

import schema from './schema.js';
import parser from './parser.js';
import builder from './builder.js';
import { validate, safeValidateAgentResponse } from './validator.js';

export * from './schema.js';
export * from './parser.js';
export * from './builder.js';
export * from './validator.js';

const defaultProtocol = {
  // --- 스키마 ---
  ...schema,

  // --- 파서 유틸리티 ---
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

  // --- 빌더 ---
  buildContextLayerXml: builder.buildContextLayerXml,
  buildToolResultXml: builder.buildToolResultXml,
  buildToolFeedbackXml: builder.buildToolFeedbackXml,
  buildCorrectionPromptXml: builder.buildCorrectionPromptXml,
  buildNoActionPromptXml: builder.buildNoActionPromptXml,
  buildPartialAckXml: builder.buildPartialAckXml,
  buildErrorRetryXml: builder.buildErrorRetryXml,
  buildHarnessInterceptionXml: builder.buildHarnessInterceptionXml,
  buildStepExecutionXml: builder.buildStepExecutionXml,

  // --- 검증 ---
  validate,
  safeValidateAgentResponse,
};

export default defaultProtocol;
