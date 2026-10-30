// protocol/validator.ts
// Brain Agent XML Protocol v2.0.0 — 검증 진입점
// parseAgentXml + AgentResponseSchema를 결합한 단일 인터페이스

import { z } from 'zod';
import { AgentResponseSchema, AgentResponseData } from './schema';
import { parseAgentXml } from './parser';

export interface ValidationResult {
  success: boolean;
  data?: AgentResponseData;
  error?: z.ZodError;
}

/**
 * 원시 XML 문자열을 파싱 + Zod 스키마 검증합니다.
 * 성공 시 { success: true, data } 반환
 * 실패 시 { success: false, error } 반환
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
    // 파싱 자체가 실패한 경우 ZodError 형태로 래핑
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
 * validate()의 alias — 기존 코드 호환성 유지용
 */
export const safeValidateAgentResponse = validate;

const defaultValidator = {
  validate,
  safeValidateAgentResponse,
};

(defaultValidator as any).default = defaultValidator;
export default defaultValidator;
module.exports = defaultValidator;

