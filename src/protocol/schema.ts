// protocol/schema.ts
// Brain Agent XML Protocol v2.0.0 — Zod Schema Definitions
// Single Source of Truth for all Zod schemas and type definitions

import { z } from 'zod';

export const ToolCallSchema = z.object({
  skill: z.string().min(1, 'Skill namespace is required'),
  skillName: z.string().min(1, 'Function name is required'),
  args: z.union([z.string(), z.record(z.string(), z.any()), z.array(z.any())]),
  request_id: z.string().optional(),
});

export const ToolResultSchema = z.object({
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

export const ActivePlanStepSchema = z.object({
  id: z.union([z.string(), z.number()]),
  done: z.boolean(),
  description: z.string().min(1),
  goal: z.string().optional(),
});

export const ContextLayerSchema = z.object({
  user_answer: z.string().optional(),
  chat_summary: z.string().optional(),
  working_memory: z
    .object({ item: z.array(z.string()).optional() })
    .optional(),
  active_plan: z
    .object({ step: z.array(ActivePlanStepSchema).optional() })
    .optional(),
});

export const ErrorCodeSchema = z.enum([
  'SCHEMA_VIOLATION',
  'TOOL_NOT_FOUND',
  'TOOL_EXECUTION_FAILED',
  'MAX_RETRIES_EXCEEDED',
]);

export const ErrorResponseSchema = z.object({
  code: z.union([ErrorCodeSchema, z.string()]),
  message: z.string().min(1),
  retry_with: ToolCallSchema.optional(),
});

export const AgentResponseSchema = z
  .object({
    context_layer: ContextLayerSchema.optional(),
    thinking: z.string().optional(),
    tool_call: ToolCallSchema.optional(),
    tool_calls: z.array(ToolCallSchema).optional(),
    tool_result: ToolResultSchema.optional(),
    tool_results: z.array(ToolResultSchema).optional(),
    final_response: z.string().optional(),
    partial_response: z.string().optional(),
    error_response: ErrorResponseSchema.optional(),
  })
  .refine(
    (data) =>
      data.tool_call !== undefined ||
      (Array.isArray(data.tool_calls) && data.tool_calls.length > 0) ||
      data.final_response !== undefined ||
      data.partial_response !== undefined ||
      data.error_response !== undefined,
    {
      message:
        'Agent response MUST contain at least one of: tool_call, final_response, partial_response, error_response',
      path: ['root'],
    },
  );

export type ToolCallData = z.infer<typeof ToolCallSchema>;
export type ToolResultData = z.infer<typeof ToolResultSchema>;
export type ActivePlanStepData = z.infer<typeof ActivePlanStepSchema>;
export type ContextLayerData = z.infer<typeof ContextLayerSchema>;
export type ErrorCodeData = z.infer<typeof ErrorCodeSchema>;
export type ErrorResponseData = z.infer<typeof ErrorResponseSchema>;
export type AgentResponseData = z.infer<typeof AgentResponseSchema>;

const defaultSchema = {
  ToolCallSchema,
  ToolResultSchema,
  ActivePlanStepSchema,
  ContextLayerSchema,
  ErrorCodeSchema,
  ErrorResponseSchema,
  AgentResponseSchema,
};

export default defaultSchema;
