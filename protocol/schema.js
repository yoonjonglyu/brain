// protocol/schema.js
// Brain Agent XML Protocol v2.0.0 — Zod 스키마 정의
// 모든 Zod 스키마와 타입 정의의 단일 진실 소스(Single Source of Truth)

'use strict';
const { z } = require('zod');

const ToolCallSchema = z.object({
  skill: z.string().min(1, 'Skill namespace is required'),
  skillName: z.string().min(1, 'Function name is required'),
  args: z.union([z.string(), z.record(z.any()), z.array(z.any())]),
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
  id: z.union([z.string(), z.number()]),
  done: z.boolean(),
  description: z.string().min(1),
  goal: z.string().optional(),
});

const ContextLayerSchema = z.object({
  user_answer: z.string().optional(),
  chat_summary: z.string().optional(),
  working_memory: z
    .object({ item: z.array(z.string()).optional() })
    .optional(),
  active_plan: z
    .object({ step: z.array(ActivePlanStepSchema).optional() })
    .optional(),
});

const ErrorCodeSchema = z.enum([
  'SCHEMA_VIOLATION',
  'TOOL_NOT_FOUND',
  'TOOL_EXECUTION_FAILED',
  'MAX_RETRIES_EXCEEDED',
]);

const ErrorResponseSchema = z.object({
  code: z.union([ErrorCodeSchema, z.string()]),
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

module.exports = {
  ToolCallSchema,
  ToolResultSchema,
  ActivePlanStepSchema,
  ContextLayerSchema,
  ErrorCodeSchema,
  ErrorResponseSchema,
  AgentResponseSchema,
};
