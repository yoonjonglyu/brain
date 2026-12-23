// src/infra/async-utils.ts
// Shared Timeout & Safe JSON Extraction Helpers

/**
 * Resolves with `fallbackValue` if `promise` does not settle within `ms`, always clearing the timer.
 */
export function withTimeout<T>(promise: Promise<T>, ms: number, fallbackValue: T): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallbackValue), ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

/**
 * Rejects with `errorMessage` if `promise` does not settle within `ms`, always clearing the timer.
 */
export function withTimeoutOrReject<T>(promise: Promise<T>, ms: number, errorMessage: string = 'Operation timeout'): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(errorMessage)), ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

/**
 * Runs an AbortSignal-aware async operation within `ms`, aborting the controller cleanly on timeout.
 */
export async function runWithAbortTimeout<T>(
  task: (signal: AbortSignal) => Promise<T>,
  ms: number,
  timeoutMessage: string = `Operation timed out after ${ms}ms`
): Promise<T> {
  const abortCtrl = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error(timeoutMessage);
      abortCtrl.abort(err);
      reject(err);
    }, ms);
  });
  try {
    return await Promise.race([task(abortCtrl.signal), timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Extracts and parses a JSON object from plain text or fenced markdown blocks.
 */
export function extractJsonObject<T = any>(rawText: string): T | null {
  if (!rawText || typeof rawText !== 'string') return null;
  const trimmed = rawText.trim();
  try {
    return JSON.parse(trimmed) as T;
  } catch {}

  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  if (fenced) {
    try {
      return JSON.parse(fenced[1]) as T;
    } catch {}
  }

  const first = trimmed.indexOf('{');
  const last = trimmed.lastIndexOf('}');
  if (first !== -1 && last > first) {
    try {
      return JSON.parse(trimmed.slice(first, last + 1)) as T;
    } catch {}
  }

  return null;
}

/**
 * Extracts and parses a JSON array from plain text or fenced markdown blocks.
 */
export function extractJsonArray<T = any>(rawText: string): T[] | null {
  if (!rawText || typeof rawText !== 'string') return null;
  const trimmed = rawText.trim();
  try {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed)) return parsed as T[];
  } catch {}

  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  if (fenced) {
    try {
      const parsed = JSON.parse(fenced[1]);
      if (Array.isArray(parsed)) return parsed as T[];
    } catch {}
  }

  const first = trimmed.indexOf('[');
  const last = trimmed.lastIndexOf(']');
  if (first !== -1 && last > first) {
    try {
      const parsed = JSON.parse(trimmed.slice(first, last + 1));
      if (Array.isArray(parsed)) return parsed as T[];
    } catch {}
  }

  return null;
}
