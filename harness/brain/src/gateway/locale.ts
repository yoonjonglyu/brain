// Locale is resolved per gateway turn, not stored in a provider-global variable.
import config from '../infra/config/index.js';
import { normalizeLocale, resolveLocale, type SupportedLocale } from '../infra/i18n/index.js';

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

// The gateway runner attaches this to its current message object for the provider's
// reply rendering. It is scoped to this message, never cached by provider.
export function gatewayReplyLocale(platform: string, message: any): SupportedLocale {
  return gatewayLocale(message?._brainGatewayLocale, gatewayChannelLocale(platform, message));
}
