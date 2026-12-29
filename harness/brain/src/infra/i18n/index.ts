// src/infra/i18n/index.ts
// Brain Internationalization (i18n) Engine — Modular catalogs, AsyncLocalStorage request scoping, and Intl formatters.

import { AsyncLocalStorage } from 'node:async_hooks';
import { COMMON_CATALOG } from './catalogs/common.js';
import { CLI_CORE_CATALOG } from './catalogs/cli-core.js';
import { COMMANDS_TRUST_CATALOG } from './catalogs/commands-trust.js';
import { COMMANDS_OPS_CATALOG } from './catalogs/commands-ops.js';
import { COMMANDS_EXT_CATALOG } from './catalogs/commands-ext.js';
import { COMMANDS_AI_CATALOG } from './catalogs/commands-ai.js';

export type SupportedLocale = 'en' | 'ko';

export const SUPPORTED_LOCALES: SupportedLocale[] = ['en', 'ko'];
export const DEFAULT_LOCALE: SupportedLocale = 'en';

const translations: Record<SupportedLocale, Record<string, string>> = {
  en: {
    ...COMMON_CATALOG.en,
    ...CLI_CORE_CATALOG.en,
    ...COMMANDS_TRUST_CATALOG.en,
    ...COMMANDS_OPS_CATALOG.en,
    ...COMMANDS_EXT_CATALOG.en,
    ...COMMANDS_AI_CATALOG.en,
  },
  ko: {
    ...COMMON_CATALOG.ko,
    ...CLI_CORE_CATALOG.ko,
    ...COMMANDS_TRUST_CATALOG.ko,
    ...COMMANDS_OPS_CATALOG.ko,
    ...COMMANDS_EXT_CATALOG.ko,
    ...COMMANDS_AI_CATALOG.ko,
  },
};

export function normalizeLocale(value: unknown): SupportedLocale | undefined {
  if (typeof value !== 'string') return undefined;
  const match = /^(en|ko)(?:[-_][a-z0-9]+)*(?:\.[a-z0-9-]+)?$/i.exec(value.trim());
  return match ? (match[1].toLowerCase() as SupportedLocale) : undefined;
}

export interface LocaleResolution {
  explicit?: unknown;
  session?: unknown;
  channel?: unknown;
  configured?: unknown;
  environment?: NodeJS.ProcessEnv;
}

/** No mutable global state: resolve independently for each presentation context. */
export function resolveLocale(options: LocaleResolution = {}): SupportedLocale {
  const env = options.environment ?? process.env;
  return normalizeLocale(options.explicit) ?? normalizeLocale(options.session)
    ?? normalizeLocale(options.channel) ?? normalizeLocale(options.configured)
    ?? normalizeLocale(env.BRAIN_LOCALE) ?? normalizeLocale(env.LC_ALL)
    ?? normalizeLocale(env.LANG) ?? DEFAULT_LOCALE;
}

const localeScope = new AsyncLocalStorage<SupportedLocale>();
export const getScopedLocale = () => localeScope.getStore();
export function withLocale<T>(locale: SupportedLocale, operation: () => T): T {
  return localeScope.run(locale, operation);
}

export function translate(locale: SupportedLocale, key: string, params?: Record<string, unknown>): string {
  const template = translations[locale]?.[key] ?? translations[DEFAULT_LOCALE][key] ?? key;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    params && Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match
  );
}

export function listCatalogKeys(locale: SupportedLocale = DEFAULT_LOCALE): string[] {
  return Object.keys(translations[locale] || {}).sort();
}

export function formatNumber(
  value: number,
  locale?: SupportedLocale,
  options?: Intl.NumberFormatOptions
): string {
  const resolved = locale ?? getScopedLocale() ?? i18n.getLocale();
  const tag = resolved === 'ko' ? 'ko-KR' : 'en-US';
  return new Intl.NumberFormat(tag, options).format(value);
}

export function formatDateTime(
  value: Date | number | string,
  locale?: SupportedLocale,
  options?: Intl.DateTimeFormatOptions
): string {
  const resolved = locale ?? getScopedLocale() ?? i18n.getLocale();
  const tag = resolved === 'ko' ? 'ko-KR' : 'en-US';
  const date = value instanceof Date ? value : new Date(value);
  return new Intl.DateTimeFormat(tag, options).format(date);
}

/** Legacy process-local preference only. Request handlers should use withLocale. */
class I18nManager {
  private currentLocale: SupportedLocale = resolveLocale();
  public getLocale(): SupportedLocale { return getScopedLocale() ?? this.currentLocale; }
  public setLocale(locale: string): void { this.currentLocale = normalizeLocale(locale) ?? DEFAULT_LOCALE; }
  public t(key: string, params?: Record<string, unknown>): string { return translate(this.getLocale(), key, params); }
  public getLanguageDirective(targetLocale?: string): string {
    return translate(normalizeLocale(targetLocale) ?? this.getLocale(), 'prompt.directive.language');
  }
}

export function explicitResponseLanguageDirective(value: unknown): string {
  const locale = normalizeLocale(value);
  return locale
    ? `Preferred conversational response language: ${locale === 'ko' ? 'Korean' : 'English'}. Respect any language explicitly requested in the current turn. Keep the persona voice, source quotations, code, tool names/arguments and XML protocol unchanged.`
    : '';
}

export const i18n = new I18nManager();
export const t = i18n.t.bind(i18n);
export const getLocale = i18n.getLocale.bind(i18n);
export const setLocale = i18n.setLocale.bind(i18n);
export const getLanguageDirective = i18n.getLanguageDirective.bind(i18n);
export default i18n;
