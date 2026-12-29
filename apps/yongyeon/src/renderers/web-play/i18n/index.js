// apps/yongyeon/src/renderers/web-play/i18n/index.js
// Framework-agnostic i18n runtime backed by pure JSON namespace catalogs (./data/*.json).
// Unified browser storage key: `brain_locale` (with 1-time migration from legacy `yongyeon_lang`).

import { MESSAGES, SUPPORTED_LOCALES } from './bundle.generated.js';

export const STORAGE_KEY = 'brain_locale';
export const LEGACY_STORAGE_KEY = 'yongyeon_lang';
export { SUPPORTED_LOCALES };

const localeListeners = new Set();

function normalizeLang(value) {
  const raw = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!raw) return null;
  const base = raw.split(/[-_]/)[0];
  return SUPPORTED_LOCALES.includes(base) ? base : null;
}

function readStorage(key) {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function writeStorage(key, value) {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
  } catch {}
}

function detectInitialLang() {
  const preferred = normalizeLang(readStorage(STORAGE_KEY));
  if (preferred) return preferred;

  const legacy = normalizeLang(readStorage(LEGACY_STORAGE_KEY));
  if (legacy) {
    // One-time migration from legacy `yongyeon_lang` -> unified `brain_locale`
    writeStorage(STORAGE_KEY, legacy);
    return legacy;
  }

  if (typeof navigator !== 'undefined' && typeof navigator.language === 'string') {
    const nav = normalizeLang(navigator.language);
    if (nav) return nav;
  }
  return SUPPORTED_LOCALES.includes('ko') ? 'ko' : SUPPORTED_LOCALES[0];
}

let currentLang = detectInitialLang();
let activeTitleKey = 'app.title';

export function getLang() {
  return currentLang;
}

export function onLangChange(fn) {
  if (typeof fn !== 'function') return () => {};
  localeListeners.add(fn);
  return () => {
    localeListeners.delete(fn);
  };
}

function notifyLangChange() {
  localeListeners.forEach((fn) => {
    try {
      fn(currentLang);
    } catch {}
  });
}

export function t(key, vars = null) {
  const dict = MESSAGES[currentLang] || MESSAGES.ko || MESSAGES.en || {};
  const fallback = MESSAGES.ko || MESSAGES.en || {};
  let text = Object.prototype.hasOwnProperty.call(dict, key)
    ? dict[key]
    : (Object.prototype.hasOwnProperty.call(fallback, key) ? fallback[key] : key);
  if (vars && typeof vars === 'object') {
    for (const [k, v] of Object.entries(vars)) {
      text = text.replaceAll(`{${k}}`, () => String(v));
    }
  }
  return text;
}

export function uiEnumLabel(group, value) {
  const label = String(value ?? '');
  const key = `${group}.${label}`;
  const enDict = MESSAGES.en || {};
  const koDict = MESSAGES.ko || {};
  if (Object.prototype.hasOwnProperty.call(enDict, key) || Object.prototype.hasOwnProperty.call(koDict, key)) {
    return t(key);
  }
  return label;
}

export function formatNumber(value, opts) {
  const num = Number(value);
  if (!Number.isFinite(num)) return String(value ?? '');
  try {
    return new Intl.NumberFormat(currentLang === 'en' ? 'en-US' : 'ko-KR', opts).format(num);
  } catch {
    return num.toLocaleString();
  }
}

export function formatDateTime(value, opts) {
  if (value === null || value === undefined || value === '') return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  try {
    return new Intl.DateTimeFormat(currentLang === 'en' ? 'en-US' : 'ko-KR', opts).format(date);
  } catch {
    return date.toISOString();
  }
}

function updateLangToggleButtons(root) {
  const label = currentLang === 'ko' ? 'EN' : '한';
  const title = t('hud.langTitle');
  for (const id of ['btn-lang', 'btn-live-lang', 'btn-mobile-lang']) {
    const btn = root?.getElementById?.(id) ?? (typeof document !== 'undefined' ? document.getElementById(id) : null);
    if (btn) {
      btn.textContent = label;
      btn.title = title;
    }
  }
}

export function applyI18n(root = (typeof document !== 'undefined' ? document : null), { titleKey } = {}) {
  if (!root) return;
  if (typeof titleKey === 'string') activeTitleKey = titleKey;
  if (typeof document !== 'undefined' && root === document) {
    document.documentElement.lang = currentLang;
    if (activeTitleKey) document.title = t(activeTitleKey);
  }
  root.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    if (!key) return;
    // Preserve child badge/pill spans (e.g. #badge-pending, #orb-hunt-score, #handover-count, #approval-count)
    const badge = el.querySelector('.nav-badge, #orb-hunt-score, .pill');
    if (badge) {
      Array.from(el.childNodes).forEach((n) => {
        if (n.nodeType === 3) n.remove();
      });
      el.insertBefore(document.createTextNode(`${t(key)} `), badge);
    } else {
      el.textContent = t(key);
    }
  });
  root.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    const key = el.getAttribute('data-i18n-placeholder');
    if (key) el.setAttribute('placeholder', t(key));
  });
  root.querySelectorAll('[data-i18n-title]').forEach((el) => {
    const key = el.getAttribute('data-i18n-title');
    if (key) el.setAttribute('title', t(key));
  });
  root.querySelectorAll('[data-i18n-aria]').forEach((el) => {
    const key = el.getAttribute('data-i18n-aria');
    if (key) el.setAttribute('aria-label', t(key));
  });
  updateLangToggleButtons(root);
}

export function setLang(next) {
  const normalized = normalizeLang(next) || (SUPPORTED_LOCALES.includes('ko') ? 'ko' : SUPPORTED_LOCALES[0]);
  currentLang = normalized;
  writeStorage(STORAGE_KEY, normalized);
  if (typeof document !== 'undefined') {
    applyI18n(document);
  }
  notifyLangChange();
  if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    window.dispatchEvent(new CustomEvent('yongyeon:langchange', { detail: { lang: normalized } }));
  }
  return normalized;
}

export function toggleLang() {
  const idx = SUPPORTED_LOCALES.indexOf(currentLang);
  const next = SUPPORTED_LOCALES[(idx + 1) % SUPPORTED_LOCALES.length];
  return setLang(next);
}
