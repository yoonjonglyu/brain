// src/infra/fs-utils.ts
import fs from 'fs';
import path from 'path';

/**
 * 디렉터리가 존재하지 않을 경우 재귀적으로 생성합니다.
 */
export function ensureDir(dirPath: string): string {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
  return dirPath;
}

/**
 * 안전하게 JSON 문자열을 파싱합니다 (실패 시 fallback 반환).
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
 * 파일을 읽어 JSON 객체로 파싱합니다 (파일 부재 또는 오류 시 fallback 반환).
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
 * 임시 파일을 거쳐 파일에 원자적(Atomic)으로 JSON을 기록합니다 (쓰기 중 손상 방지).
 */
export function writeJsonAtomic(filePath: string, data: any, spaces: number = 2): boolean {
  try {
    ensureDir(path.dirname(filePath));
    const tempPath = `${filePath}.tmp.${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    fs.writeFileSync(tempPath, JSON.stringify(data, null, spaces), 'utf8');

    // Windows에서 파일 덮어쓰기 보장을 위해 기존 파일 제거 후 이동
    if (process.platform === 'win32' && fs.existsSync(filePath)) {
      try {
        fs.unlinkSync(filePath);
      } catch (_) {}
    }
    fs.renameSync(tempPath, filePath);
    return true;
  } catch {
    return false;
  }
}

/**
 * 객체를 안전하게 깊은 복사합니다.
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
  writeJsonAtomic,
  cloneDeep,
};

