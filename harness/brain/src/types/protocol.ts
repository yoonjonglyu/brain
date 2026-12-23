// src/types/protocol.ts
// Zod XML Agent Protocol & Model Response Interfaces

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

export interface EngineMediaAttachment {
  type: 'photo' | 'file';
  base64?: string;
  filePath?: string;
  mimeType: string;
  caption?: string;
  filename?: string;
}

export interface EngineResult {
  output: string;
  stats: ExecutionStats;
  history?: any[];
  attachments?: EngineMediaAttachment[];
  interrupted?: boolean;
  interruptId?: string;
  interruptPayload?: any;
  error?: Error;
  isSafetyRefusal?: boolean;
  [key: string]: any;
}
