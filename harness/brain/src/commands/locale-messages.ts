// Presentation-only translations for CLI command output. Protocol IDs and interpolated values are untouched.
import { getLocale } from '../infra/i18n/index.js';

export function cliLabel(en: string, ko: string): string {
  return getLocale() === 'ko' ? ko : en;
}

/** Translate only the authored template, never dynamic command arguments or external content. */
export function cliMessage(ko: string) {
  return (parts: TemplateStringsArray, ...values: unknown[]): string => {
    if (getLocale() === 'ko') {
      return ko.replace(/\{(\d+)\}/g, (match, index: string) => {
        const i = Number(index);
        return i < values.length ? String(values[i]) : match;
      });
    }
    return parts.reduce((text, part, i) => text + (i ? String(values[i - 1]) : '') + part, '');
  };
}
