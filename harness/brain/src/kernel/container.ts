// src/kernel/container.ts

import { PathGuard } from '../guards/path-guard.js';
import { StateManager } from '../infra/state/index.js';
import { ModelManager } from '../models/index.js';
import { ConfigManager } from '../infra/config/index.js';
import { ContextBudgetManager } from '../core/context/budget.js';
import { BrainEngine } from '../core/engine/engine.js';
import { BrainRunner } from '../core/engine/runner.js';
import defaultAssistant, { AssistantEngine } from '../modules/tasks/index.js';
import * as CharacterModule from '../modules/character/index.js';
import * as ChronicleModule from '../modules/chronicle/index.js';
import commandRegistry from '../commands/registry.js';
import { globalEventBus } from './event-bus.js';
import { AgentBackend } from '../server/agent-backend/index.js';

export type ServiceFactory<T = any> = (container: ServiceContainer) => T;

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

export class ServiceContainer {
  private static instance: ServiceContainer | null = null;

  public static getInstance(): ServiceContainer {
    if (!ServiceContainer.instance) {
      ServiceContainer.instance = new ServiceContainer();
      ServiceContainer.instance.initDefaults();
    }
    return ServiceContainer.instance;
  }

  private _singletons = new Map<string, any>();
  private _factories = new Map<string, ServiceFactory>();
  private _instances = new Map<string, any>();

  initDefaults(): void {
    this.registerSingleton(TOKENS.PathGuard, () => PathGuard.getInstance());
    this.registerSingleton(TOKENS.StateManager, () => StateManager.getInstance());
    this.registerSingleton(TOKENS.ModelManager, () => ModelManager.getInstance());
    this.registerSingleton(TOKENS.ConfigManager, () => ConfigManager.getInstance());
    this.registerSingleton(TOKENS.ContextBudgetManager, () => ContextBudgetManager.getInstance());
    this.registerSingleton(TOKENS.BrainEngine, () => BrainEngine.getInstance());
    this.registerSingleton(TOKENS.BrainRunner, () => BrainRunner.getInstance());
    this.registerSingleton(TOKENS.AssistantEngine, () =>
      AssistantEngine ? AssistantEngine.getInstance() : defaultAssistant
    );
    this.registerSingleton(TOKENS.CharacterModule, () => CharacterModule);
    this.registerSingleton(TOKENS.ChronicleModule, () => ChronicleModule);
    this.registerSingleton(TOKENS.CommandRegistry, () => commandRegistry);
    this.registerSingleton(TOKENS.EventBus, () => globalEventBus);
    this.registerSingleton(TOKENS.AgentBackend, () => AgentBackend.getInstance());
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
  }
}

export const defaultContainer = ServiceContainer.getInstance();
export default defaultContainer;
