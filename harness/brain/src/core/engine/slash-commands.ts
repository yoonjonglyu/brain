// src/core/engine/slash-commands.ts
// Modular Slash Command Dispatcher for Brain CLI, Web Gateway, and Telegram Channels

import { withLocale } from '../../infra/i18n/index.js';
import { resolveSessionLocale } from '../../infra/i18n/session-locale.js';
import FlagParser from '../utils/flag-parser.js';
import commandRegistry from '../../commands/index.js';
import type { Session, EngineResult } from 'types';
import type { BrainRunner } from './runner.js';

/**
 * Global Slash Command Dispatcher
 * Following OCP/SRP principles, all built-in and plugin commands are routed through CommandRegistry.
 */
export async function executeSlashCommand(
  runner: BrainRunner,
  session: Session,
  input: string
): Promise<EngineResult | null> {
  const parsedCmd = FlagParser.parse(input);
  const cmd = (parsedCmd.command || (parsedCmd.args[0] && parsedCmd.args[0].startsWith('/') ? parsedCmd.args[0] : '')).toLowerCase();
  const args = parsedCmd.args.length > 0 && parsedCmd.args[0].toLowerCase() === cmd
    ? parsedCmd.args.slice(1)
    : parsedCmd.args;
  const flags = parsedCmd.flags;

  const cleanCmdName = cmd.startsWith('/') ? cmd.slice(1) : cmd;
  const registered = commandRegistry.get(cleanCmdName);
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
