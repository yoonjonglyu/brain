// types/protocol.d.ts
// Zod XML 에이전트 통신 프로토콜 및 모델 응답 인터페이스

export interface ExecutionStats {
  apiCalls: number;
  tokens: number;
  promptTokens?: number;
  completionTokens?: number;
  harness2?: {
    domain?: string;
    refined?: boolean;
    durationMs?: number;
  };
  durationMs?: number;
  [key: string]: any;
}

export interface EngineResult {
  output: string;
  stats: ExecutionStats;
  history?: any[];
  interrupted?: boolean;
  interruptId?: string;
  interruptPayload?: any;
  error?: Error;
  isSafetyRefusal?: boolean;
  [key: string]: any;
}

export interface XmlActionResponse {
  type: 'tool_call' | 'final_response' | 'error_response' | 'unknown';
  tool_call?: {
    skill: string;
    skillName: string;
    parameters: Record<string, any>;
    requestId?: string;
  };
  final_response?: string;
  error_response?: {
    code: string;
    message: string;
  };
  thought?: string;
  plan?: string;
}

