// src/core/middleware/checkpoint-middleware.ts
// Transparent Shadow Git Checkpoint Middleware for mutating tool operations

import type { ToolMiddleware, ToolCallContext, MiddlewareAction } from '../../kernel/contracts/middleware.js';
import checkpointManager from '../checkpoints/checkpoint-manager.js';
import logger from '../../infra/log/index.js';
import pathGuard from '../../guards/path-guard.js';
import { MUTATING_TOOL_OPERATIONS as MUTATING_OPERATIONS } from '../seeds/index.js';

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
      const cwd = (session as any)?.context?.workspaceRoot || pathGuard.getWorkspaceRoot();
      const sessionId = (session as any)?.sessionId || 'default-session';
      const history = (session as any)?.history || [];
      const turnIndex = (session as any)?.turnIndex ?? history.length;

      // Prevent duplicate creation in the same turn: mark turn ONLY after snapshot succeeds
      const lastTurn = session && typeof session === 'object' ? lastCheckpointTurns.get(session) : undefined;
      if (lastTurn !== turnIndex) {
        const created = await checkpointManager.createCheckpoint(
          cwd,
          sessionId,
          turnIndex,
          `Pre-mutation snapshot before ${key}`
        );
        if (created) {
          if (session && typeof session === 'object') {
            lastCheckpointTurns.set(session, turnIndex);
          }
        } else {
          logger.warn(`[CheckpointMiddleware] Pre-mutation checkpoint returned null before ${key}; will retry on next mutation.`);
          if ((session as any)?.context?.requireCheckpoint === true) {
            return {
              status: 'interrupt',
              interruptId: `cp_fail_${Date.now()}`,
              payload: { reason: 'checkpoint_failed', tool: key, cwd },
              output: `Pre-mutation shadow checkpoint failed before ${key}; mutation blocked because requireCheckpoint is enabled.`,
            };
          }
        }
      }
    } catch (err: any) {
      logger.warn(`[CheckpointMiddleware] Failed to create pre-mutation checkpoint: ${err.message}`);
      if ((session as any)?.context?.requireCheckpoint === true) {
        return {
          status: 'interrupt',
          interruptId: `cp_err_${Date.now()}`,
          payload: { reason: 'checkpoint_error', tool: key, error: err?.message || String(err) },
          output: `Pre-mutation shadow checkpoint errored before ${key}: ${err?.message || String(err)}`,
        };
      }
    }

    return null;
  },
};

export default checkpointMiddleware;
