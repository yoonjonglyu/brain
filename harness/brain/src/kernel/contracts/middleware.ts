// src/kernel/contracts/middleware.ts
// Pure Layer-0 contracts for tool call middleware (zero upward dependencies)

import type { Session } from 'types';

export interface KernelToolCall {
  skill: string;
  skillName: string;
  args: Record<string, any>;
  request_id?: string;
}

export interface KernelToolResult {
  request_id: string;
  skill: string;
  skillName: string;
  success: boolean;
  output?: string;
  summary?: string;
  error?: string;
  tokens_used: number;
  execution_ms?: number;
}

export interface ToolCallContext {
  session: Session;
  iteration: number;
  toolCall: KernelToolCall;
  onProgress?: ((event: any) => void) | null;
  [key: string]: any;
}

export type MiddlewareAction =
  | { status: 'continue'; modifiedCall?: KernelToolCall }
  | { status: 'redirect'; target: { skill: string; skillName: string; args: Record<string, any> } }
  | { status: 'interrupt'; interruptId: string; payload: any; output: string }
  | { status: 'shortCircuit'; result: any };

export interface ToolMiddleware {
  name: string;
  order: number; // Lower numbers execute first (e.g., 10: redirect, 20: hitl, 30: execution)
  beforeExecute?(ctx: ToolCallContext): Promise<MiddlewareAction | null | void>;
  afterExecute?(ctx: ToolCallContext, result: any): Promise<any>;
}
