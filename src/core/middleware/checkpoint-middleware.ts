// src/core/middleware/checkpoint-middleware.ts
// Transparent Shadow Git Checkpoint Middleware for mutating tool operations

import type { ToolMiddleware, ToolCallContext, MiddlewareAction } from '../../kernel/contracts/middleware.js';
import checkpointManager from '../checkpoints/checkpoint-manager.js';
import logger from '../../infra/log/index.js';

const MUTATING_OPERATIONS = new Set([
  'file.writeFileAsync',
  'file.appendFileAsync',
  'file.deleteFileAsync',
  'file.createFileAsync',
  'editor.replaceInFileAsync',
  'editor.replaceLinesAsync',
  'editor.insertAfterAsync',
  'patch.patchFileAsync',
]);

const lastCheckpointTurns = new WeakMap<object, number>();

export const checkpointMiddleware: ToolMiddleware = {
  name: 'checkpoint-middleware',
  order: 25, // Before tool execution (order: redirect is 10, normalize is 20)
  async beforeExecute(ctx: ToolCallContext): Promise<MiddlewareAction | null | void> {
    const { toolCall, session } = ctx;
    if (!toolCall) return null;

    const skill = toolCall.skill || '';
    const skillName = toolCall.skillName || '';
    const key = `${skill}.${skillName}`;

    const isMutating =
      MUTATING_OPERATIONS.has(key) ||
      (skill === 'file' && (skillName.includes('write') || skillName.includes('delete') || skillName.includes('append'))) ||
      (skill === 'editor' && (skillName.includes('replace') || skillName.includes('insert') || skillName.includes('patch')));

    if (!isMutating) return null;

    try {
      const cwd = (session as any)?.context?.workspaceRoot || process.cwd();
      const sessionId = (session as any)?.sessionId || 'default-session';
      const history = (session as any)?.history || [];
      const turnIndex = (session as any)?.turnIndex ?? history.length;

      // Prevent duplicate creation in the same turn: create a shadow snapshot only right before the first mutation in a turn (WeakMap avoids polluting session serialization)
      const lastTurn = session && typeof session === 'object' ? lastCheckpointTurns.get(session) : undefined;
      if (lastTurn !== turnIndex) {
        if (session && typeof session === 'object') {
          lastCheckpointTurns.set(session, turnIndex);
        }
        await checkpointManager.createCheckpoint(
          cwd,
          sessionId,
          turnIndex,
          `Pre-mutation snapshot before ${key}`
        );
      }
    } catch (err: any) {
      logger.warn(`[CheckpointMiddleware] Failed to create pre-mutation checkpoint: ${err.message}`);
    }

    return null;
  },
};

export default checkpointMiddleware;
