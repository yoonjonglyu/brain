import config from '../config/index.js';
import { getScopedLocale, resolveLocale, type SupportedLocale } from './index.js';
import type { Session } from '../../types/session.js';

export function configuredLocale(): SupportedLocale {
  return resolveLocale({ configured: config.get('system.locale', undefined) });
}
export function resolveSessionLocale(session?: Pick<Session, 'context'> | null, explicit?: unknown): SupportedLocale {
  return resolveLocale({
    explicit: explicit ?? getScopedLocale(),
    session: session?.context?.locale,
    channel: session?.context?.gateway?.locale,
    configured: configuredLocale(),
  });
}
