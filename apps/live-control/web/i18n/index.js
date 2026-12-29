// apps/live-control/web/i18n/index.js
// Classic browser i18n runtime backed by ./bundle.generated.js (pure JSON catalogs).
// Uses unified storage key `brain_locale`.
(function (g) {
  'use strict';

  const STORAGE_KEY = 'brain_locale';
  const BUNDLE = (g && g.__BRAIN_LIVE_LOCALES) || { en: {}, ko: {} };
  const SUPPORTED_LOCALES = Object.keys(BUNDLE).length ? Object.keys(BUNDLE) : ['en', 'ko'];
  const listeners = new Set();

  function normalize(value) {
    const raw = typeof value === 'string' ? value.trim().toLowerCase() : '';
    if (!raw) return null;
    const base = raw.split(/[-_]/)[0];
    return SUPPORTED_LOCALES.includes(base) ? base : null;
  }

  function readStorage(key) {
    try { return g.localStorage ? g.localStorage.getItem(key) : null; } catch (_) { return null; }
  }

  function writeStorage(key, value) {
    try { if (g.localStorage) g.localStorage.setItem(key, value); } catch (_) {}
  }

  function detectInitialLocale() {
    const saved = normalize(readStorage(STORAGE_KEY));
    if (saved) return saved;
    if (typeof navigator !== 'undefined' && typeof navigator.language === 'string') {
      const nav = normalize(navigator.language);
      if (nav) return nav;
    }
    return SUPPORTED_LOCALES.includes('en') ? 'en' : SUPPORTED_LOCALES[0];
  }

  let currentLocale = detectInitialLocale();

  function t(key, params) {
    const dict = BUNDLE[currentLocale] || BUNDLE.en || {};
    const fallback = BUNDLE.en || {};
    let text = Object.prototype.hasOwnProperty.call(dict, key)
      ? dict[key]
      : (Object.prototype.hasOwnProperty.call(fallback, key) ? fallback[key] : key);
    if (params && typeof params === 'object') {
      for (const [k, v] of Object.entries(params)) {
        text = text.replaceAll('{' + k + '}', () => String(v));
      }
    }
    return text;
  }

  function applyI18n(root) {
    const doc = root || (typeof document !== 'undefined' ? document : null);
    if (!doc) return;
    if (doc === document && doc.documentElement) {
      doc.documentElement.lang = currentLocale;
      doc.title = t('pageTitle');
    }
    doc.querySelectorAll?.('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      if (key) el.textContent = t(key);
    });
    doc.querySelectorAll?.('[data-i18n-placeholder]').forEach((el) => {
      const key = el.getAttribute('data-i18n-placeholder');
      if (key) el.setAttribute('placeholder', t(key));
    });
    doc.querySelectorAll?.('[data-i18n-title]').forEach((el) => {
      const key = el.getAttribute('data-i18n-title');
      if (key) el.setAttribute('title', t(key));
    });
    const toggleBtn = doc.getElementById?.('btn-live-ctrl-lang');
    if (toggleBtn) {
      toggleBtn.textContent = currentLocale === 'ko' ? 'EN' : '한';
      toggleBtn.title = t('langTitle');
    }
  }

  function onLocaleChange(fn) {
    if (typeof fn !== 'function') return function () {};
    listeners.add(fn);
    return function unsubscribe() { listeners.delete(fn); };
  }

  function setLocale(next) {
    const normalized = normalize(next);
    if (!normalized) return false;
    currentLocale = normalized;
    writeStorage(STORAGE_KEY, normalized);
    if (typeof document !== 'undefined') applyI18n(document);
    listeners.forEach((fn) => { try { fn(currentLocale); } catch (_) {} });
    return true;
  }

  function toggleLocale() {
    const idx = SUPPORTED_LOCALES.indexOf(currentLocale);
    const next = SUPPORTED_LOCALES[(idx + 1) % SUPPORTED_LOCALES.length];
    return setLocale(next);
  }

  g.BrainLiveI18n = {
    STORAGE_KEY,
    SUPPORTED_LOCALES,
    getLocale: function () { return currentLocale; },
    setLocale,
    toggleLocale,
    onLocaleChange,
    t,
    applyI18n,
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
