// protocol/index.js
// Brain Agent XML Protocol v2.0.0 — 공개 API 진입점
// 외부 모듈은 이 파일만 require하면 됩니다.

'use strict';

const schema = require('./schema');
const parser = require('./parser');
const builder = require('./builder');
const { validate, safeValidateAgentResponse } = require('./validator');

module.exports = {
  // --- 스키마 ---
  ...schema,

  // --- 파서 유틸리티 ---
  escapeXml: parser.escapeXml,
  safeCDATA: parser.safeCDATA,
  detectActionType: parser.detectActionType,
  parseAgentXml: parser.parseAgentXml,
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
