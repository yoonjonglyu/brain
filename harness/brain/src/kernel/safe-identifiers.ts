// src/kernel/safe-identifiers.ts
// Layer-0 Pure Utility: Dynamic identifier & prototype-pollution defenses (ZERO imports).

export const FORBIDDEN_DYNAMIC_KEYS = new Set<string>([
  '__proto__',
  'constructor',
  'prototype',
  '__defineGetter__',
  '__defineSetter__',
  '__lookupGetter__',
  '__lookupSetter__',
]);

const DEFAULT_IDENTIFIER_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

export function isForbiddenDynamicKey(key: unknown): boolean {
  if (typeof key !== 'string') return true;
  return FORBIDDEN_DYNAMIC_KEYS.has(key);
}

export function isObjectPrototypeKey(key: string): boolean {
  if (isForbiddenDynamicKey(key)) return true;
  return key in Object.prototype;
}

export function hasOwn(obj: unknown, key: string): boolean {
  return obj !== null && obj !== undefined && typeof obj === 'object' && Object.prototype.hasOwnProperty.call(obj, key);
}

export function isSafeIdentifier(value: unknown, pattern: RegExp = DEFAULT_IDENTIFIER_RE): boolean {
  if (typeof value !== 'string') return false;
  if (isForbiddenDynamicKey(value)) return false;
  if (value.includes('..')) return false;
  return pattern.test(value);
}

function isPlainObject(value: unknown): value is Record<string, any> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Recursively clones plain objects and arrays while stripping prototype-pollution keys.
 * Preserves primitives, Dates, Buffers, RegExps, and class instances untouched.
 */
export function sanitizeDynamicObject<T>(value: T, maxDepth: number = 16): T {
  if (maxDepth <= 0 || value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeDynamicObject(item, maxDepth - 1)) as unknown as T;
  }
  if (!isPlainObject(value)) {
    return value;
  }
  const clean: Record<string, any> = {};
  for (const key of Object.keys(value)) {
    if (isForbiddenDynamicKey(key)) continue;
    clean[key] = sanitizeDynamicObject((value as Record<string, any>)[key], maxDepth - 1);
  }
  return clean as T;
}

/**
 * Safely deep-merges own enumerable keys of `source` into `target`, blocking forbidden keys.
 */
export function safeMergeObjects<T extends Record<string, any>>(
  target: T,
  source: Record<string, any>,
  maxDepth: number = 16
): T {
  if (maxDepth <= 0 || !isPlainObject(target) || !isPlainObject(source)) {
    return target;
  }
  for (const key of Object.keys(source)) {
    if (isForbiddenDynamicKey(key)) continue;
    const srcVal = source[key];
    if (isPlainObject(srcVal)) {
      const existing = hasOwn(target, key) ? target[key] : undefined;
      const nestedTarget = isPlainObject(existing) ? existing : {};
      (target as Record<string, any>)[key] = safeMergeObjects(nestedTarget, srcVal, maxDepth - 1);
    } else if (Array.isArray(srcVal)) {
      (target as Record<string, any>)[key] = sanitizeDynamicObject(srcVal, maxDepth - 1);
    } else {
      (target as Record<string, any>)[key] = srcVal;
    }
  }
  return target;
}
