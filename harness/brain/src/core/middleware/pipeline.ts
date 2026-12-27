// src/core/middleware/pipeline.ts

import type { ToolMiddleware, ToolCallContext, MiddlewareAction } from '../../kernel/contracts/middleware.js';
import type { ToolCallParsed } from '../../protocol/parser.js';
import { scrubSecretsDeep } from '../../infra/secret-scrubber.js';

export class ToolPipeline {
  private _middlewares: ToolMiddleware[] = [];

  use(middleware: ToolMiddleware): this {
    this._middlewares = this._middlewares.filter(
      (mw) => mw !== middleware && (!middleware.name || mw.name !== middleware.name)
    );
    this._middlewares.push(middleware);
    this._middlewares.sort((a, b) => a.order - b.order);
    return this;
  }

  remove(middlewareOrName: ToolMiddleware | string): boolean {
    const before = this._middlewares.length;
    if (typeof middlewareOrName === 'string') {
      this._middlewares = this._middlewares.filter((mw) => mw.name !== middlewareOrName);
    } else if (middlewareOrName) {
      this._middlewares = this._middlewares.filter(
        (mw) => mw !== middlewareOrName && (!middlewareOrName.name || mw.name !== middlewareOrName.name)
      );
    }
    return this._middlewares.length < before;
  }

  get middlewares(): ToolMiddleware[] {
    return [...this._middlewares];
  }

  async runBefore(ctx: ToolCallContext): Promise<{ action: MiddlewareAction | null; currentCall: ToolCallParsed }> {
    let currentCall = { ...ctx.toolCall, args: { ...(ctx.toolCall.args || {}) } };

    for (const mw of this._middlewares) {
      if (typeof mw.beforeExecute === 'function') {
        const action = await mw.beforeExecute({ ...ctx, toolCall: currentCall });
        if (action) {
          if (action.status === 'continue' && action.modifiedCall) {
            currentCall = action.modifiedCall;
          } else {
            return { action, currentCall };
          }
        }
      }
    }

    return { action: null, currentCall };
  }

  async runAfter(ctx: ToolCallContext, initialResult: any): Promise<any> {
    let currentResult = initialResult;

    // Execute after middlewares in reverse order (onion model)
    const reversed = [...this._middlewares].reverse();
    for (const mw of reversed) {
      if (typeof mw.afterExecute === 'function') {
        currentResult = await mw.afterExecute(ctx, currentResult);
      }
    }

    return scrubSecretsDeep(currentResult);
  }
}

export const defaultToolPipeline = new ToolPipeline();
export default defaultToolPipeline;
