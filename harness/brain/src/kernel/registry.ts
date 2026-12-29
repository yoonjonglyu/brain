// src/kernel/registry.ts

import { isForbiddenDynamicKey } from './safe-identifiers.js';

export interface RegistryItem {
  name: string;
  aliases?: string[];
  [key: string]: any;
}

export class Registry<T extends RegistryItem> {
  private _items = new Map<string, T>();
  private _aliasMap = new Map<string, string>();
  public readonly namespace: string;

  constructor(namespace: string) {
    this.namespace = namespace;
  }

  register(item: T, overwrite = false): this {
    if (!item || !item.name) {
      throw new Error(`[Registry:${this.namespace}] Item must have a non-empty 'name' property.`);
    }
    if (isForbiddenDynamicKey(item.name) || isForbiddenDynamicKey(item.name.toLowerCase())) {
      throw new Error(`[Registry:${this.namespace}] Forbidden dynamic key '${item.name}' cannot be registered.`);
    }

    const key = item.name.toLowerCase();
    if (this._items.has(key) && !overwrite) {
      throw new Error(`[Registry:${this.namespace}] Item '${item.name}' is already registered.`);
    }

    const validAliases: string[] = [];
    if (Array.isArray(item.aliases)) {
      for (const alias of item.aliases) {
        if (typeof alias !== 'string' || !alias.trim()) continue;
        if (isForbiddenDynamicKey(alias) || isForbiddenDynamicKey(alias.toLowerCase())) {
          throw new Error(`[Registry:${this.namespace}] Forbidden alias '${alias}' cannot be registered.`);
        }
        validAliases.push(alias.toLowerCase());
      }
    }

    this._items.set(key, item);
    for (const aliasKey of validAliases) {
      this._aliasMap.set(aliasKey, key);
    }

    return this;
  }

  unregister(name: string): boolean {
    if (!name || isForbiddenDynamicKey(name) || isForbiddenDynamicKey(name.toLowerCase())) return false;
    const key = name.toLowerCase();
    const primary = this._aliasMap.get(key) || key;
    const item = this._items.get(primary);
    if (!item) return false;

    this._items.delete(primary);
    if (Array.isArray(item.aliases)) {
      for (const alias of item.aliases) {
        this._aliasMap.delete(alias.toLowerCase());
      }
    }
    return true;
  }

  get(nameOrAlias: string): T | undefined {
    if (!nameOrAlias || isForbiddenDynamicKey(nameOrAlias) || isForbiddenDynamicKey(nameOrAlias.toLowerCase())) {
      return undefined;
    }
    const lower = nameOrAlias.toLowerCase();
    const resolvedKey = this._aliasMap.get(lower) || lower;
    return this._items.get(resolvedKey);
  }

  has(nameOrAlias: string): boolean {
    return this.get(nameOrAlias) !== undefined;
  }

  list(): T[] {
    return Array.from(this._items.values());
  }

  clear(): void {
    this._items.clear();
    this._aliasMap.clear();
  }

  get size(): number {
    return this._items.size;
  }
}

export default Registry;
