// src/core/middleware/normalize-middleware.ts

import type { ToolMiddleware, ToolCallContext, MiddlewareAction } from '../../kernel/contracts/middleware.js';

export const normalizeMiddleware: ToolMiddleware = {
  name: 'arg-normalizer',
  order: 20,
  async beforeExecute(ctx: ToolCallContext): Promise<MiddlewareAction | null> {
    const { skill, skillName, args = {} } = ctx.toolCall;
    if (!args || typeof args !== 'object') return null;

    const normalized = { ...args };

    if (skill === 'file') {
      if (skillName === 'readDirAsync' || skillName === 'findFilesAsync') {
        const dirVal = normalized.dirPath || normalized.path || normalized.dir || normalized.directory || normalized.folder || normalized.targetPath || normalized.filePath;
        if (dirVal !== undefined) normalized.dirPath = dirVal;
        const patVal = normalized.pattern || normalized.query || normalized.search || normalized.keyword || normalized.name || normalized.glob;
        if (patVal !== undefined) normalized.pattern = patVal;
      } else if (skillName === 'readFileAsync' || skillName === 'writeFileAsync' || skillName === 'appendFileAsync') {
        const fileVal = normalized.filePath || normalized.path || normalized.file || normalized.target || normalized.filename || normalized.targetPath;
        if (fileVal !== undefined) normalized.filePath = fileVal;
        const dataVal = normalized.data || normalized.content || normalized.text || normalized.body;
        if (dataVal !== undefined) normalized.data = dataVal;
      }
    } else if (skill === 'shell') {
      if (skillName === 'executeCommandAsync') {
        const cmdVal = normalized.command || normalized.cmd || normalized.script || normalized.shell || normalized.input;
        if (cmdVal !== undefined) normalized.command = cmdVal;
      }
    } else if (skill === 'editor') {
      if (skillName === 'replaceInFileAsync') {
        const fileVal = normalized.filePath || normalized.path || normalized.file;
        if (fileVal !== undefined) normalized.filePath = fileVal;
        const targetVal = normalized.target || normalized.find || normalized.oldText || normalized.search;
        if (targetVal !== undefined) normalized.target = targetVal;
        const replaceVal = normalized.replacement || normalized.replace || normalized.newText;
        if (replaceVal !== undefined) normalized.replacement = replaceVal;
      }
    }

    return {
      status: 'continue',
      modifiedCall: { ...ctx.toolCall, args: normalized },
    };
  },
};

export default normalizeMiddleware;
