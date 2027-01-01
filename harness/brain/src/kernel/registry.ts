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
  private _owners = new Map<string, string>();
  private _listeners = new Set<() => void>();
  public readonly namespace: string;

  constructor(namespace: string) {
    this.namespace = namespace;
  }

  subscribe(listener: () => void): () => void {
    this._listeners.add(listener);
    return () => { this._listeners.delete(listener); };
  }

  private notifyChanged(): void {
    for (const listener of [...this._listeners]) {
      // Observers are presentation consumers, never part of the registration transaction.
      try { listener(); } catch {}
    }
  }

  register(item: T, overwrite = false, ownerId?: string): this {
    if (!item || !item.name) {
      throw new Error(`[Registry:${this.namespace}] Item must have a non-empty 'name' property.`);
    }
    if (isForbiddenDynamicKey(item.name) || isForbiddenDynamicKey(item.name.toLowerCase())) {
      throw new Error(`[Registry:${this.namespace}] Forbidden dynamic key '${item.name}' cannot be registered.`);
    }

    const key = item.name.toLowerCase();
    if ((this._items.has(key) || this._aliasMap.has(key)) && !overwrite) {
      throw new Error(`[Registry:${this.namespace}] Item '${item.name}' is already registered.`);
    }

    const validAliases: string[] = [];
    if (Array.isArray(item.aliases)) {
      for (const alias of item.aliases) {
        if (typeof alias !== 'string' || !alias.trim()) continue;
        if (isForbiddenDynamicKey(alias) || isForbiddenDynamicKey(alias.toLowerCase())) {
          throw new Error(`[Registry:${this.namespace}] Forbidden alias '${alias}' cannot be registered.`);
        }
        const aliasKey = alias.toLowerCase();
        if (aliasKey === key) continue;
        const existingPrimary = this._aliasMap.get(aliasKey);
        if (!overwrite && (this._items.has(aliasKey) || (existingPrimary && existingPrimary !== key))) {
          throw new Error(`[Registry:${this.namespace}] Alias '${alias}' is already registered.`);
        }
        validAliases.push(aliasKey);
      }
    }

    const prevItem = this._items.get(key);
    if (prevItem && Array.isArray(prevItem.aliases)) {
      for (const oldAlias of prevItem.aliases) {
        const oldKey = String(oldAlias).toLowerCase();
        if (this._aliasMap.get(oldKey) === key) {
          this._aliasMap.delete(oldKey);
        }
      }
    }

    this._items.set(key, item);
    if (ownerId) {
      this._owners.set(key, ownerId);
    } else {
      this._owners.delete(key);
    }
    for (const aliasKey of validAliases) {
      this._aliasMap.set(aliasKey, key);
    }

    this.notifyChanged();
    return this;
  }

  unregister(name: string, expectedOwnerId?: string): boolean {
    if (!name || isForbiddenDynamicKey(name) || isForbiddenDynamicKey(name.toLowerCase())) return false;
    const key = name.toLowerCase();
    const primary = this._aliasMap.get(key) || key;
    const item = this._items.get(primary);
    if (!item) return false;
    if (expectedOwnerId && this._owners.get(primary) !== expectedOwnerId) {
      return false;
    }

    this._items.delete(primary);
    this._owners.delete(primary);
    if (Array.isArray(item.aliases)) {
      for (const alias of item.aliases) {
        const aliasKey = String(alias).toLowerCase();
        if (this._aliasMap.get(aliasKey) === primary) {
          this._aliasMap.delete(aliasKey);
        }
      }
    }
    this.notifyChanged();
    return true;
  }

  getOwner(nameOrAlias: string): string | undefined {
    if (!nameOrAlias || isForbiddenDynamicKey(nameOrAlias) || isForbiddenDynamicKey(nameOrAlias.toLowerCase())) {
      return undefined;
    }
    const lower = nameOrAlias.toLowerCase();
    const primary = this._aliasMap.get(lower) || lower;
    return this._owners.get(primary);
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
    const changed = this._items.size > 0;
    this._items.clear();
    this._aliasMap.clear();
    this._owners.clear();
    if (changed) this.notifyChanged();
  }

  get size(): number {
    return this._items.size;
  }
}

export default Registry;
