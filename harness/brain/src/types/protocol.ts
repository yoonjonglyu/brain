// src/types/protocol.ts
// Zod XML Agent Protocol & Model Response Interfaces

export interface ExecutionStats {
  apiCalls: number;
  tokens: number;
  promptTokens?: number;
  completionTokens?: number;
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
  /** An assistant delivery owner has already handled this HITL phase. */
  assistantDeliveryStatus?: 'delivered' | 'uncertain';
  output: string;
  stats: ExecutionStats;
  history?: any[];
  attachments?: EngineMediaAttachment[];
  interrupted?: boolean;
  interruptId?: string;
  interruptPayload?: any;
  error?: Error;
  isSafetyRefusal?: boolean;
  limitReached?: boolean;
  isAborted?: boolean;
  isLoopBreaker?: boolean;
  [key: string]: any;
}
