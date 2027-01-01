// src/core/engine/slash-commands.ts
// Modular Slash Command Dispatcher for Brain CLI, Web Gateway, and Telegram Channels

import { withLocale } from '../../infra/i18n/index.js';
import { resolveSessionLocale } from '../../infra/i18n/session-locale.js';
import FlagParser from '../../infra/flag-parser.js';
import { kernelCommandRegistry } from '../../kernel/command-registry.js';
import { ensureCompositionBootstrapped } from '../../kernel/bootstrap.js';
import type { Session, EngineResult } from 'types';

/**
 * Global Slash Command Dispatcher
 * Following OCP/SRP principles, all built-in and plugin commands are routed through CommandRegistry.
 */
export async function executeSlashCommand(
  runner: any,
  session: Session,
  input: string
): Promise<EngineResult | null> {
  ensureCompositionBootstrapped();
  const rawMatch = input.trim().match(/^\/([^\s]+)(?:\s+([\s\S]*))?$/);
  const rawHandler = rawMatch ? kernelCommandRegistry.get(rawMatch[1]) : undefined;
  if (rawHandler?.parseArguments && rawMatch) {
    return withLocale(resolveSessionLocale(session), async () => {
      let parsed: ReturnType<NonNullable<typeof rawHandler.parseArguments>>;
      try { parsed = rawHandler.parseArguments!(rawMatch[2] || ''); }
      catch (error) { return { output: `❌ [INVALID_INPUT] ${error instanceof Error ? error.message : String(error)}`, stats: { apiCalls: 0, tokens: 0 } }; }
      const result = await rawHandler.execute(parsed.args, { runner, session, rawInput: input, flags: parsed.flags });
      return result ? result as EngineResult : null;
    });
  }
  const parsedCmd = FlagParser.parse(input);
  const cmd = (parsedCmd.command || (parsedCmd.args[0] && parsedCmd.args[0].startsWith('/') ? parsedCmd.args[0] : '')).toLowerCase();
  const args = parsedCmd.args.length > 0 && parsedCmd.args[0].toLowerCase() === cmd
    ? parsedCmd.args.slice(1)
    : parsedCmd.args;
  const flags = parsedCmd.flags;

  const cleanCmdName = cmd.startsWith('/') ? cmd.slice(1) : cmd;
  const registered = kernelCommandRegistry.get(cleanCmdName);
  if (registered) {
    const res = await withLocale(resolveSessionLocale(session), () => registered.execute(args, {
      runner,
      session,
      rawInput: input,
      flags,
    }));
    if (res) return res as EngineResult;
  }

  return null;
}

export default executeSlashCommand;
