// Locale is resolved per gateway turn, not stored in a provider-global variable.
import { config } from 'ryuis-brain/runtime';
import { normalizeLocale, resolveLocale, type SupportedLocale } from 'ryuis-brain/runtime';
import { GATEWAY_CATALOG } from './i18n/catalog.js';

export function gatewayChannelLocale(platform: string, message: any): SupportedLocale | undefined {
  const raw = platform === 'telegram' ? message?.from?.language_code
    : platform === 'discord' ? message?.locale : undefined;
  return normalizeLocale(raw);
}

export function gatewayLocale(explicit?: unknown, channel?: unknown): SupportedLocale {
  return resolveLocale({ session: explicit, channel, configured: config.get('system.locale') });
}

export function gatewayLabel(locale: SupportedLocale | undefined, en: string, ko: string): string {
  return (locale ?? gatewayLocale()) === 'ko' ? ko : en;
}

export function gt(
  locale: SupportedLocale | undefined,
  key: string,
  params?: Record<string, string | number>,
): string {
  const active = locale ?? gatewayLocale();
  const dict = GATEWAY_CATALOG[active] || GATEWAY_CATALOG.en;
  let text = Object.prototype.hasOwnProperty.call(dict, key)
    ? dict[key]
    : (Object.prototype.hasOwnProperty.call(GATEWAY_CATALOG.en, key) ? GATEWAY_CATALOG.en[key] : key);
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      text = text.replaceAll(`{${k}}`, () => String(v));
    }
  }
  return text;
}

// The gateway runner attaches this to its current message object for the provider's
// reply rendering. It is scoped to this message, never cached by provider.
export function gatewayReplyLocale(platform: string, message: any): SupportedLocale {
  return gatewayLocale(message?._brainGatewayLocale, gatewayChannelLocale(platform, message));
}
