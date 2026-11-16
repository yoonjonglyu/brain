// src/core/engine/slash-commands.ts
// Modular Slash Command Dispatcher for Brain CLI, Web Gateway, and Telegram Channels

import FlagParser from '../utils/flag-parser.js';
import commandRegistry from '../../commands/index.js';
import type { Session, EngineResult } from 'types';
import type { BrainRunner } from './runner.js';

/**
 * 전역 슬래시 커맨드 디스패처
 * OCP/SRP 원칙에 따라 모든 내장 및 플러그인 커맨드는 CommandRegistry를 통해 라우팅됩니다.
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
    const res = await registered.execute(args, {
      runner,
      session,
      rawInput: input,
      flags,
    });
    if (res) return res as EngineResult;
  }

  return null;
}

export default executeSlashCommand;
