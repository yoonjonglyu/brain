// src/commands/workspace.ts

import fs from 'fs';
import path from 'path';
import pathGuard from '../guards/path-guard.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

export const workspaceCommand: SlashCommandHandler = {
  name: 'workspace',
  aliases: ['cd', 'pwd'],
  description: 'Inspect or change workspace working directory (작업 디렉터리 확인 또는 변경) (/cd <dir>, /pwd, /workspace <dir>)',
  usage: '[dirPath]',
  category: 'session',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const rawCmd = ctx.rawInput.trim().split(/\s+/)[0]?.toLowerCase();
    const targetDir = args[0];

    if (!targetDir || rawCmd === '/pwd') {
      return {
        output: `📂 [Workspace Root]: ${pathGuard.getWorkspaceRoot()}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    try {
      const resolved = path.isAbsolute(targetDir)
        ? path.resolve(targetDir)
        : path.resolve(pathGuard.getWorkspaceRoot(), targetDir);

      if (!fs.existsSync(resolved)) {
        return {
          output: `❌ Error (오류): Directory does not exist (디렉터리가 존재하지 않습니다): ${resolved}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      pathGuard.setWorkspaceRoot(resolved);
      return {
        output: `✅ Workspace updated (작업 공간이 변경되었습니다):\n📂 [New Workspace Root]: ${resolved}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    } catch (err: any) {
      return {
        output: `❌ Failed to update workspace (작업 공간 변경 실패): ${err.message}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
  },
};

export default workspaceCommand;
