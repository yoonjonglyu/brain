import { normalizeLocale, getLocale } from '../infra/i18n/index.js';
import { resolveSessionLocale } from '../infra/i18n/session-locale.js';
import type { SlashCommandHandler } from './types.js';

export const localeHandler: SlashCommandHandler = {
  name: 'locale',
  descriptionKo: "인터페이스 및 응답 언어 설정", description: 'Choose interface locale or explicit response language',
  usage: '[response] en|ko|auto', category: 'session',
  async execute(args, { session }) {
    const response = args[0] === 'response';
    const value = args[response ? 1 : 0];
    const field = response ? 'responseLocale' : 'locale';
    const output = (en: string, ko: string) => ({
      output: getLocale() === 'ko' ? ko : en, stats: { apiCalls: 0, tokens: 0 },
    });
    session.context ??= {};
    if (!value) {
      const ui = session.context.locale ?? 'auto';
      const reply = session.context.responseLocale ?? 'auto';
      return output(`Interface: ${ui} (effective ${resolveSessionLocale(session)}) | Response: ${reply}\nUsage: /locale en|ko|auto; /locale response en|ko|auto`,
        `인터페이스: ${ui} (적용 ${resolveSessionLocale(session)}) | 응답 언어: ${reply}\n사용법: /locale en|ko|auto; /locale response en|ko|auto`);
    }
    const locale = normalizeLocale(value);
    if (value !== 'auto' && !locale) return output('Usage: /locale [response] en|ko|auto', '사용법: /locale [response] en|ko|auto');
    if (locale) session.context[field] = locale;
    else delete session.context[field];
    const effective = response ? (session.context.responseLocale ?? 'auto') : (session.context.locale ?? 'auto');
    const en = response ? `Response language preference: ${effective}` : `Session interface locale: ${effective}`;
    const ko = response ? `응답 언어 설정: ${effective}` : `세션 인터페이스 언어: ${effective}`;
    return { output: (!response && locale ? locale : getLocale()) === 'ko' ? ko : en, stats: { apiCalls: 0, tokens: 0 } };
  }
};
