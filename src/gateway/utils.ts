/**
 * Shared utility helpers for the Harness Gateway module.
 */

/**
 * Safely parse a JSON string.
 */
export function safeJsonParse<T = any>(text: string, fallback: T | null = null): T | null {
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

/**
 * Generate a timestamp-based unique ID.
 */
export function generateId(prefix: string = 'gate'): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Validate that required keys exist in an object.
 */
export function findMissingKey(obj: Record<string, any>, keys: string[]): string | null {
  for (const key of keys) {
    if (obj[key] === undefined || obj[key] === null || obj[key] === '') {
      return key;
    }
  }
  return null;
}

/**
 * Escape Markdown special characters for Telegram parse_mode Markdown.
 */
export function escapeMarkdown(text: string): string {
  if (!text) return '';
  return String(text).replace(/([_*\[\]()~`>#+\-=|{}.!])/g, '\\$1');
}

const utils = {
  safeJsonParse,
  generateId,
  findMissingKey,
  escapeMarkdown,
};

export default utils;
module.exports = utils;

