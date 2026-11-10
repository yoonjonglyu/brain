// src/kernel/container.ts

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
    this.registerSingleton(TOKENS.PathGuard, () => {
      const { PathGuard } = require('../guards/path-guard');
      return PathGuard.getInstance();
    });
    this.registerSingleton(TOKENS.StateManager, () => {
      const { StateManager } = require('../infra/state');
      return StateManager.getInstance();
    });
    this.registerSingleton(TOKENS.ModelManager, () => {
      const { ModelManager } = require('../models');
      return ModelManager.getInstance();
    });
    this.registerSingleton(TOKENS.ConfigManager, () => {
      const { ConfigManager } = require('../infra/config');
      return ConfigManager.getInstance();
    });
    this.registerSingleton(TOKENS.ContextBudgetManager, () => {
      const { ContextBudgetManager } = require('../core/context/budget');
      return ContextBudgetManager.getInstance();
    });
    this.registerSingleton(TOKENS.BrainEngine, () => {
      const { BrainEngine } = require('../core/engine/engine');
      return BrainEngine.getInstance();
    });
    this.registerSingleton(TOKENS.BrainRunner, () => {
      const { BrainRunner } = require('../core/engine/runner');
      return BrainRunner.getInstance();
    });
    this.registerSingleton(TOKENS.AssistantEngine, () => {
      const defaultAssistant = require('../modules/tasks').default || require('../modules/tasks');
      const { AssistantEngine } = require('../modules/tasks');
      return AssistantEngine ? AssistantEngine.getInstance() : defaultAssistant;
    });
    this.registerSingleton(TOKENS.CharacterModule, () => {
      return require('../modules/character');
    });
    this.registerSingleton(TOKENS.ChronicleModule, () => {
      return require('../modules/chronicle');
    });
    this.registerSingleton(TOKENS.AgentBackend, () => {
      const { AgentBackend } = require('../server/agent-backend');
      return AgentBackend.getInstance();
    });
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


