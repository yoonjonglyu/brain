// src/kernel/contracts/middleware.ts

import type { Session } from '../../../types';
import type { ToolCallParsed, ToolResultParsed } from '../../protocol/parser';

export interface ToolCallContext {
  session: Session;
  iteration: number;
  toolCall: ToolCallParsed;
  onProgress?: ((event: any) => void) | null;
  [key: string]: any;
}

export type MiddlewareAction =
  | { status: 'continue'; modifiedCall?: ToolCallParsed }
  | { status: 'redirect'; target: { skill: string; skillName: string; args: Record<string, any> } }
  | { status: 'interrupt'; interruptId: string; payload: any; output: string }
  | { status: 'shortCircuit'; result: any };

export interface ToolMiddleware {
  name: string;
  order: number; // 낮은 숫자가 먼저 실행 (예: 10: redirect, 20: hitl, 30: execution)
  beforeExecute?(ctx: ToolCallContext): Promise<MiddlewareAction | null | void>;
  afterExecute?(ctx: ToolCallContext, result: any): Promise<any>;
}

