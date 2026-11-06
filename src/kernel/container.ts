// src/kernel/container.ts

export type ServiceFactory<T = any> = (container: ServiceContainer) => T;

export class ServiceContainer {
  private _singletons = new Map<string, any>();
  private _factories = new Map<string, ServiceFactory>();
  private _instances = new Map<string, any>();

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

export const defaultContainer = new ServiceContainer();
export default defaultContainer;
