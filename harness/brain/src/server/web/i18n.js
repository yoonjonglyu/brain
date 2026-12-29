// src/server/web/i18n.js
// i18n Localization Runtime (loads dictionaries from ./locales/en.js and ./locales/ko.js)
// eslint-disable-next-line no-unused-vars
const I18N = {
  en: (typeof globalThis !== 'undefined' && globalThis.__BRAIN_LOCALES && globalThis.__BRAIN_LOCALES.en) || {},
  ko: (typeof globalThis !== 'undefined' && globalThis.__BRAIN_LOCALES && globalThis.__BRAIN_LOCALES.ko) || {},
};

// Browser preferences are independent of the gateway/session response language.
// A blocked or unavailable storage API must not prevent the dashboard from loading.
function readBrowserPreference(key) {
  try { return localStorage.getItem(key); } catch (_) { return null; }
}
function writeBrowserPreference(key, value) {
  try { localStorage.setItem(key, value); } catch (_) {}
}
function normalizeUiLocale(value) {
  const locale = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return /^(en|ko)(?:[-_][a-z0-9]+)*$/.test(locale) ? locale.slice(0, 2) : null;
}
let preferredUiLocale = normalizeUiLocale(readBrowserPreference('brain_locale'));
let currentLocale = preferredUiLocale || 'en';
function syncDocumentLocale() {
  if (typeof document !== 'undefined' && document.documentElement) document.documentElement.lang = currentLocale;
}
syncDocumentLocale();
function setUiLocale(value) {
  const locale = normalizeUiLocale(value);
  if (!locale) return false;
  preferredUiLocale = currentLocale = locale;
  writeBrowserPreference('brain_locale', locale);
  syncDocumentLocale();
  return true;
}
function adoptDefaultUiLocale(value) {
  const locale = normalizeUiLocale(value);
  if (preferredUiLocale || !locale || locale === currentLocale) return false;
  currentLocale = locale;
  syncDocumentLocale();
  return true;
}
function uiEnumLabel(group, value) {
  const label = String(value ?? '');
  const key = group + '.' + label;
  return Object.prototype.hasOwnProperty.call(I18N.en, key) ? t(key) : label;
}
// eslint-disable-next-line no-unused-vars
function t(key, params = {}) {
  const dict = I18N[currentLocale] || I18N.en;
  let text = dict[key] || I18N.en[key] || key;
  for (const [k, v] of Object.entries(params)) {
    text = text.replaceAll('{' + k + '}', () => String(v));
  }
  return text;
}

