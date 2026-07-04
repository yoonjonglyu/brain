/**
 * Shared utility helpers for the Harness Gateway module.
 */

'use strict';

/**
 * Safely parse a JSON string.
 * @param {string} text - JSON text.
 * @param {*} [fallback] - Value to return on parse failure.
 * @returns {*}
 */
function safeJsonParse(text, fallback = null) {
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

/**
 * Generate a timestamp-based unique ID.
 * @returns {string}
 */
function generateId(prefix = 'gate') {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Validate that required keys exist in an object.
 * @param {Object} obj - Object to validate.
 * @param {string[]} keys - Required keys.
 * @returns {string|null} - Missing key name or null if all present.
 */
function findMissingKey(obj, keys) {
  for (const key of keys) {
    if (obj[key] === undefined || obj[key] === null || obj[key] === '') {
      return key;
    }
  }
  return null;
}

/**
 * Escape Markdown special characters for Telegram parse_mode Markdown.
 * @param {string} text
 * @returns {string}
 */
function escapeMarkdown(text) {
  if (!text) return '';
  return String(text).replace(/([_*\[\]()~`>#+\-=|{}.!])/g, '\\$1');
}

module.exports = {
  safeJsonParse,
  generateId,
  findMissingKey,
  escapeMarkdown,
};
