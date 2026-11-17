// protocol/validator.ts
// Brain Agent XML Protocol v2.0.0 — Validation Entry Point
// Unified interface combining parseAgentXml + AgentResponseSchema

import { z } from 'zod';
import { AgentResponseSchema, AgentResponseData } from './schema.js';
import { parseAgentXml } from './parser.js';

export interface ValidationResult {
  success: boolean;
  data?: AgentResponseData;
  error?: z.ZodError;
}

/**
 * Parse raw XML string and validate against the Zod schema.
 * Returns { success: true, data } on success.
 * Returns { success: false, error } on failure.
 */
export function validate(xmlString: string): ValidationResult {
  try {
    const parsed = parseAgentXml(xmlString);
    const data = AgentResponseSchema.parse(parsed);
    return { success: true, data };
  } catch (error: any) {
    if (error instanceof z.ZodError) {
      return { success: false, error };
    }
    // Wrap parsing failures as a ZodError
    return {
      success: false,
      error: new z.ZodError([
        {
          code: z.ZodIssueCode.custom,
          path: ['root'],
          message: error?.message || 'XML parse failure',
        },
      ]),
    };
  }
}

/**
 * Alias for validate() — kept for backward compatibility
 */
export const safeValidateAgentResponse = validate;

const defaultValidator = {
  validate,
  safeValidateAgentResponse,
};

export default defaultValidator;
