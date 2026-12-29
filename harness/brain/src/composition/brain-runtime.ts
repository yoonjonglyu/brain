// src/composition/brain-runtime.ts
// Layer-5 Lifecycle Orchestrator: coordinates explicit initialization, health checks, and reverse-order disposal.

import type { LifecycleService } from '../kernel/contracts/lifecycle.js';
import { registerRuntimeLifecycle } from '../kernel/bootstrap.js';
import { ServiceContainer, defaultContainer, wireDefaultServices } from './container.js';

export interface BrainRuntimeHealth {
  initialized: boolean;
  services: Array<{ name: string; status: 'ok' | 'degraded' | 'stopped'; detail?: string }>;
}

export class BrainRuntime {
  public readonly container: ServiceContainer;
  private _services: LifecycleService[] = [];
  private _initialized = false;

  constructor(container: ServiceContainer = defaultContainer) {
    this.container = container;
  }

  registerService(service: LifecycleService): this {
    if (!this._services.some((s) => s.name === service.name)) {
      this._services.push(service);
      this.container.registerLifecycle(service);
    }
    return this;
  }

  isInitialized(): boolean {
    return this._initialized;
  }

  async initialize(): Promise<void> {
    if (this._initialized) return;
    for (const svc of this._services) {
      if (typeof svc.initialize === 'function') {
        await svc.initialize();
      }
    }
    this._initialized = true;
  }

  async shutdown(): Promise<void> {
    const ordered = [...this._services].reverse();
    await Promise.allSettled(
      ordered.map(async (svc) => {
        if (typeof svc.dispose === 'function') {
          await svc.dispose();
        }
      })
    );
    this._initialized = false;
  }

  healthSnapshot(): BrainRuntimeHealth {
    return {
      initialized: this._initialized,
      services: this._services.map((svc) => {
        if (typeof svc.health === 'function') {
          const h = svc.health();
          return { name: svc.name, status: h.status, ...(h.detail ? { detail: h.detail } : {}) };
        }
        return { name: svc.name, status: this._initialized ? 'ok' : 'stopped' };
      }),
    };
  }
}

export function createBrainRuntime(options: { isolated?: boolean } = {}): BrainRuntime {
  if (options.isolated) {
    const container = new ServiceContainer();
    wireDefaultServices(container);
    return new BrainRuntime(container);
  }
  return new BrainRuntime(defaultContainer);
}

export const defaultBrainRuntime = new BrainRuntime(defaultContainer);
registerRuntimeLifecycle(defaultBrainRuntime);
export default defaultBrainRuntime;
