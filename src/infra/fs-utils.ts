// src/infra/fs-utils.ts
import fs from 'fs';
import path from 'path';

/**
 * Recursively create directory if it does not exist.
 */
export function ensureDir(dirPath: string): string {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
  return dirPath;
}

/**
 * Safely parse a JSON string (returns fallback on failure).
 */
export function safeJsonParse<T = any>(text: string | null | undefined, fallback: T | null = null): T | null {
  if (!text || typeof text !== 'string') return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

/**
 * Read a file and parse it as a JSON object (returns fallback if missing or on error).
 */
export function readJson<T = any>(filePath: string, fallback: T | null = null): T | null {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/**
 * Atomically write UTF-8 text via a temporary file (prevents truncation/corruption under concurrent access).
 */
export function writeTextAtomic(filePath: string, content: string): boolean {
  let tempPath = '';
  try {
    ensureDir(path.dirname(filePath));
    tempPath = `${filePath}.tmp.${process.pid}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    fs.writeFileSync(tempPath, content, 'utf8');

    // On Windows, renameSync can fail with EPERM/EEXIST when target exists or is briefly locked
    if (process.platform === 'win32' && fs.existsSync(filePath)) {
      try {
        fs.renameSync(tempPath, filePath);
        return true;
      } catch {
        try {
          fs.unlinkSync(filePath);
        } catch (_) {}
      }
    }
    fs.renameSync(tempPath, filePath);
    return true;
  } catch {
    if (tempPath && fs.existsSync(tempPath)) {
      try {
        fs.unlinkSync(tempPath);
      } catch (_) {}
    }
    return false;
  }
}

/**
 * Atomically write JSON via a temporary file (prevents corruption during writes).
 */
export function writeJsonAtomic(filePath: string, data: any, spaces: number = 2): boolean {
  return writeTextAtomic(filePath, JSON.stringify(data, null, spaces));
}

/**
 * Safely deep-clone an object.
 */
export function cloneDeep<T = any>(obj: T): T {
  if (obj === undefined || obj === null) return obj;
  try {
    return JSON.parse(JSON.stringify(obj)) as T;
  } catch {
    return obj;
  }
}

export default {
  ensureDir,
  safeJsonParse,
  readJson,
  writeTextAtomic,
  writeJsonAtomic,
  cloneDeep,
};
