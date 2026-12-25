// src/core/engine/turn-pipeline.ts
// Ordered, error-isolated Turn Lifecycle Hook Pipeline (Layer-3 coordinator aligned with Layer-0 TurnHook).

import logger from '../../infra/log/index.js';
import type { TurnHook, TurnHookContext } from '../../kernel/contracts/lifecycle.js';

export class TurnPipeline {
  private _hooks = new Map<string, TurnHook>();

  registerHook(hook: TurnHook): this {
    if (!hook || !hook.name) return this;
    this._hooks.set(hook.name, hook);
    return this;
  }

  unregisterHook(name: string): boolean {
    return this._hooks.delete(name);
  }

  listHooks(): TurnHook[] {
    return Array.from(this._hooks.values()).sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
  }

  clear(): void {
    this._hooks.clear();
  }

  async runBeforeTurn(ctx: TurnHookContext): Promise<void> {
    for (const hook of this.listHooks()) {
      if (typeof hook.beforeTurn !== 'function') continue;
      try {
        await hook.beforeTurn(ctx);
      } catch (err: any) {
        logger.debug(`[TurnPipeline] beforeTurn hook '${hook.name}' failed: ${err?.message || err}`);
      }
    }
  }

  async runAfterTurn(ctx: TurnHookContext, result: any): Promise<void> {
    for (const hook of this.listHooks()) {
      if (typeof hook.afterTurn !== 'function') continue;
      try {
        await hook.afterTurn(ctx, result);
      } catch (err: any) {
        logger.debug(`[TurnPipeline] afterTurn hook '${hook.name}' failed: ${err?.message || err}`);
      }
    }
  }

  async runOnError(ctx: TurnHookContext, error: unknown): Promise<void> {
    for (const hook of this.listHooks()) {
      if (typeof hook.onError !== 'function') continue;
      try {
        await hook.onError(ctx, error);
      } catch (err: any) {
        logger.debug(`[TurnPipeline] onError hook '${hook.name}' failed: ${err?.message || err}`);
      }
    }
  }
}

export const defaultTurnPipeline = new TurnPipeline();
export default defaultTurnPipeline;
