// Provider menus are a projection of the runtime registry, not another command registry.
import { commandRegistry, type SupportedLocale } from 'ryuis-brain/runtime';
import { gatewayLocale } from '../locale.js';

type Transport = 'telegram' | 'discord';

interface CommandMenuSource {
  name: string;
  description: string;
  descriptionKo?: string;
  menu?: {
    description?: string;
    args?: { description: string; required?: boolean };
    transports?: readonly Transport[];
  };
}

export interface TelegramBotCommandSpec {
  command: string;
  description: string;
}

export interface DiscordSlashCommandSpec {
  name: string;
  description: string;
  options?: Array<{
    type: number;
    name: string;
    description: string;
    required?: boolean;
  }>;
}

const MAX_COMMANDS = 100;
const TELEGRAM_NAME = /^[a-z0-9_]{1,32}$/;
const DISCORD_NAME = /^[-_\p{L}\p{N}\p{sc=Devanagari}\p{sc=Thai}]{1,32}$/u;

function validName(name: unknown, transport: Transport): name is string {
  if (typeof name !== 'string' || name.length > 32 || name !== name.trim() || name !== name.toLowerCase()) return false;
  return transport === 'telegram' ? TELEGRAM_NAME.test(name) : DISCORD_NAME.test(name);
}

/** Keep provider descriptions single-line, nonempty and within the character cap. */
function describe(value: unknown, limit: number): string {
  if (typeof value !== 'string') return '';
  const clean = value.replace(/[\s\u0000-\u001f\u007f-\u009f]+/gu, ' ').trim();
  let result = '';
  for (const char of clean) {
    // Bound UTF-16 length conservatively and do not split surrogate pairs.
    if (result.length + char.length > limit) break;
    result += char;
  }
  return result.trimEnd();
}

function eligible(source: CommandMenuSource, transport: Transport): boolean {
  if (!source.menu || !validName(source.name, transport)) return false;
  const transports = source.menu.transports;
  return transports === undefined ||
    (Array.isArray(transports) && transports.includes(transport));
}

function localizeMenuDescription(
  source: CommandMenuSource,
  locale: SupportedLocale,
  limit: number
): string {
  if (locale === 'ko') {
    return (
      describe(source.descriptionKo, limit) ||
      describe(source.menu?.description, limit) ||
      describe(source.description, limit)
    );
  }
  return describe(source.menu?.description, limit) || describe(source.description, limit);
}

/** A fresh snapshot at the time of sync. Never expand registry aliases implicitly. */
export function getTelegramBotCommands(
  sources: readonly CommandMenuSource[] = commandRegistry.list(),
  locale: SupportedLocale = gatewayLocale(),
): TelegramBotCommandSpec[] {
  const result: TelegramBotCommandSpec[] = [];
  const seen = new Set<string>();
  for (const source of sources) {
    if (!eligible(source, 'telegram') || seen.has(source.name)) continue;
    const description = localizeMenuDescription(source, locale, 256);
    if (!description) continue;
    result.push({ command: source.name, description });
    seen.add(source.name);
    if (result.length === MAX_COMMANDS) break;
  }
  return result;
}

/** Discord currently dispatches all text arguments through one string option. */
export function getDiscordSlashCommands(
  sources: readonly CommandMenuSource[] = commandRegistry.list(),
  locale: SupportedLocale = gatewayLocale(),
): DiscordSlashCommandSpec[] {
  const result: DiscordSlashCommandSpec[] = [];
  const seen = new Set<string>();
  for (const source of sources) {
    if (!eligible(source, 'discord') || seen.has(source.name)) continue;
    const description = localizeMenuDescription(source, locale, 100);
    if (!description) continue;
    const args = source.menu?.args;
    let options: DiscordSlashCommandSpec['options'];
    if (args) {
      const argsDescription = describe(args.description, 100);
      if (!argsDescription) continue;
      options = [{ type: 3, name: 'args', description: argsDescription, required: args.required === true }];
    }
    result.push({ name: source.name, description, ...(options ? { options } : {}) });
    seen.add(source.name);
    if (result.length === MAX_COMMANDS) break;
  }
  return result;
}

/** Debounce plugin registration batches and serialize remote menu publication.
 * A failed publish is retried on the next change/reconnect, never in a tight loop.
 * A stale in-flight request cannot publish after a newer one from this watcher.
 */
export function watchCommandMenu<T>(
  snapshot: () => T,
  publish: (menu: T) => Promise<unknown>,
  onError: (error: unknown) => void = () => {},
  debounceMs = 250,
): () => void {
  let stopped = false;
  let dirty = false;
  let inFlight = false;
  let lastPublished: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => {
    dirty = true;
    if (stopped || inFlight || timer) return;
    timer = setTimeout(() => { timer = undefined; void flush(); }, debounceMs);
    timer.unref?.();
  };
  const flush = async () => {
    if (stopped || inFlight || !dirty) return;
    dirty = false;
    const menu = snapshot();
    const identity = JSON.stringify(menu);
    if (identity === lastPublished) return;
    inFlight = true;
    try {
      await publish(menu);
      lastPublished = identity;
    } catch (error) {
      onError(error);
    } finally {
      inFlight = false;
      if (dirty && !stopped) schedule();
    }
  };
  const unsubscribe = commandRegistry.subscribe(schedule);
  schedule();
  return () => {
    stopped = true;
    unsubscribe();
    if (timer) clearTimeout(timer);
    timer = undefined;
  };
}
