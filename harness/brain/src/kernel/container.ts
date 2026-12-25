// src/kernel/container.ts
// Pure Layer-0 ServiceContainer (zero upward layer imports).
// Default concrete service wiring lives in Layer 5: src/composition/container.ts.

import type { LifecycleService } from './contracts/lifecycle.js';

export type ServiceFactory<T = any> = (container: ServiceContainer) => T;
export type ContainerBootstrapper = (container: ServiceContainer) => void;

export const TOKENS = {
  PathGuard: 'PathGuard',
  StateManager: 'StateManager',
  ModelManager: 'ModelManager',
  ConfigManager: 'ConfigManager',
  ContextBudgetManager: 'ContextBudgetManager',
  BrainEngine: 'BrainEngine',
  BrainRunner: 'BrainRunner',
  AssistantEngine: 'AssistantEngine',
  CharacterModule: 'CharacterModule',
  ChronicleModule: 'ChronicleModule',
  CommandRegistry: 'CommandRegistry',
  EventBus: 'EventBus',
  AgentBackend: 'AgentBackend',
} as const;

let _defaultBootstrapper: ContainerBootstrapper | null = null;

export function registerDefaultContainerBootstrapper(fn: ContainerBootstrapper | null): void {
  _defaultBootstrapper = fn;
}

export class ServiceContainer {
  private static instance: ServiceContainer | null = null;

  public static getInstance(): ServiceContainer {
    if (!ServiceContainer.instance) {
      ServiceContainer.instance = new ServiceContainer();
      ServiceContainer.instance.initDefaults();
    }
    return ServiceContainer.instance;
  }

  private _singletons = new Map<string, boolean>();
  private _factories = new Map<string, ServiceFactory>();
  private _instances = new Map<string, any>();
  private _lifecycles: LifecycleService[] = [];

  initDefaults(): void {
    if (_defaultBootstrapper) {
      _defaultBootstrapper(this);
    }
  }

  registerInstance<T>(token: string, instance: T): this {
    this._instances.set(token, instance);
    return this;
  }

  registerSingleton<T>(token: string, factory: ServiceFactory<T>): this {
    this._factories.set(token, factory);
    this._singletons.set(token, true);
    return this;
  }

  registerTransient<T>(token: string, factory: ServiceFactory<T>): this {
    this._factories.set(token, factory);
    this._singletons.set(token, false);
    return this;
  }

  registerLifecycle(service: LifecycleService): this {
    if (!this._lifecycles.some((s) => s.name === service.name)) {
      this._lifecycles.push(service);
    }
    return this;
  }

  getLifecycles(): LifecycleService[] {
    return [...this._lifecycles];
  }

  async disposeAll(): Promise<void> {
    const ordered = [...this._lifecycles].reverse();
    await Promise.allSettled(
      ordered.map(async (svc) => {
        if (typeof svc.dispose === 'function') {
          await svc.dispose();
        }
      })
    );
  }

  get<T>(token: string): T {
    if (this._instances.has(token)) {
      return this._instances.get(token);
    }

    const factory = this._factories.get(token);
    if (!factory) {
      throw new Error(`[ServiceContainer] Service '${token}' not registered.`);
    }

    const isSingleton = this._singletons.get(token);
    if (isSingleton) {
      const created = factory(this);
      this._instances.set(token, created);
      return created;
    }

    return factory(this);
  }

  has(token: string): boolean {
    return this._instances.has(token) || this._factories.has(token);
  }

  clear(): void {
    this._instances.clear();
    this._factories.clear();
    this._singletons.clear();
    this._lifecycles = [];
  }
}

export const defaultContainer = ServiceContainer.getInstance();
export default defaultContainer;
