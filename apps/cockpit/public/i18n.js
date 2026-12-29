// apps/cockpit/public/i18n.js
// i18n Localization Runtime (loads merged dictionaries from ./locales/<locale>.js, synced from ./locales/data/*.json)
/* eslint-disable no-unused-vars */
const SUPPORTED_LOCALES = ['en', 'ko'];
const I18N = {};
for (const loc of SUPPORTED_LOCALES) {
  I18N[loc] = (typeof globalThis !== 'undefined' && globalThis.__BRAIN_LOCALES && globalThis.__BRAIN_LOCALES[loc]) || {};
}

// Browser preferences are independent of the gateway/session response language.
// A blocked or unavailable storage API must not prevent the dashboard from loading.
function readBrowserPreference(key) {
  try { return localStorage.getItem(key); } catch (_) { return null; }
}
function writeBrowserPreference(key, value) {
  try { localStorage.setItem(key, value); } catch (_) {}
}
function normalizeUiLocale(value) {
  const raw = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!raw) return null;
  const base = raw.split(/[-_]/)[0];
  return SUPPORTED_LOCALES.includes(base) ? base : null;
}

const localeListeners = new Set();
function onLocaleChange(fn) {
  if (typeof fn !== 'function') return function () {};
  localeListeners.add(fn);
  return function unsubscribe() { localeListeners.delete(fn); };
}
function notifyLocaleChange() {
  localeListeners.forEach((fn) => {
    try { fn(currentLocale); } catch (_) {}
  });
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
  notifyLocaleChange();
  return true;
}

function adoptDefaultUiLocale(value) {
  const locale = normalizeUiLocale(value);
  if (preferredUiLocale || !locale || locale === currentLocale) return false;
  currentLocale = locale;
  syncDocumentLocale();
  notifyLocaleChange();
  return true;
}

function uiEnumLabel(group, value) {
  const label = String(value ?? '');
  const key = group + '.' + label;
  const fallbackDict = I18N.en || {};
  return Object.prototype.hasOwnProperty.call(fallbackDict, key) ? t(key) : label;
}

function t(key, params = {}) {
  const dict = I18N[currentLocale] || I18N.en || {};
  const fallback = I18N.en || {};
  let text = Object.prototype.hasOwnProperty.call(dict, key)
    ? dict[key]
    : (Object.prototype.hasOwnProperty.call(fallback, key) ? fallback[key] : key);
  for (const [k, v] of Object.entries(params)) {
    text = text.replaceAll('{' + k + '}', () => String(v));
  }
  return text;
}

function formatNumber(value, opts) {
  const num = Number(value);
  if (!Number.isFinite(num)) return String(value ?? '');
  try { return new Intl.NumberFormat(currentLocale, opts).format(num); } catch (_) { return num.toLocaleString(); }
}

function formatDateTime(value, opts) {
  if (value === null || value === undefined || value === '') return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  try { return new Intl.DateTimeFormat(currentLocale, opts).format(date); } catch (_) { return date.toISOString(); }
}

if (typeof globalThis !== 'undefined') {
  globalThis.BrainI18n = {
    SUPPORTED_LOCALES,
    getLocale: function () { return currentLocale; },
    setLocale: setUiLocale,
    t,
    uiEnumLabel,
    onLocaleChange,
    formatNumber,
    formatDateTime,
  };
}
