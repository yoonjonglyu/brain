// protocol/index.ts
// Brain Agent XML Protocol v2.0.0 — 공개 API 진입점

import schema from './schema';
import parser from './parser';
import builder from './builder';
import { validate, safeValidateAgentResponse } from './validator';

export * from './schema';
export * from './parser';
export * from './builder';
export * from './validator';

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

(defaultProtocol as any).default = defaultProtocol;
export default defaultProtocol;
module.exports = defaultProtocol;

