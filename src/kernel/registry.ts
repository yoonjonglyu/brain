// src/kernel/registry.ts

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

    const key = item.name.toLowerCase();
    if (this._items.has(key) && !overwrite) {
      throw new Error(`[Registry:${this.namespace}] Item '${item.name}' is already registered.`);
    }

    this._items.set(key, item);

    if (Array.isArray(item.aliases)) {
      for (const alias of item.aliases) {
        this._aliasMap.set(alias.toLowerCase(), key);
      }
    }

    return this;
  }

  unregister(name: string): boolean {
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
    if (!nameOrAlias) return undefined;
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

