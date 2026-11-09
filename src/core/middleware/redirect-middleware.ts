// src/core/middleware/redirect-middleware.ts

import type { ToolMiddleware, ToolCallContext, MiddlewareAction } from '../../kernel/contracts/middleware';

export const redirectMiddleware: ToolMiddleware = {
  name: 'alias-redirect',
  order: 10, // 가장 먼저 실행
  async beforeExecute(ctx: ToolCallContext): Promise<MiddlewareAction | null> {
    const { skill, skillName, args = {} } = ctx.toolCall;

    // 1. task -> shell
    if (skill === 'task') {
      if (skillName === 'getTaskStatusAsync' || skillName === 'getTaskOutputAsync' || skillName === 'killTaskAsync') {
        return {
          status: 'continue',
          modifiedCall: { ...ctx.toolCall, skill: 'shell', skillName, args },
        };
      }
      if (skillName === 'getStatusAsync' || skillName === 'queryTaskAsync') {
        return {
          status: 'continue',
          modifiedCall: { ...ctx.toolCall, skill: 'task', skillName: 'getTaskAsync', args },
        };
      }
    }

    // 2. shell -> task
    if (skill === 'shell') {
      if (skillName === 'enqueueTaskAsync') {
        return {
          status: 'continue',
          modifiedCall: { ...ctx.toolCall, skill: 'task', skillName: 'enqueueTaskAsync', args },
        };
      }
      if (skillName === 'getTaskAsync') {
        const id = args.taskId || args.id || '';
        if (typeof id === 'string' && id.startsWith('task_')) {
          return {
            status: 'continue',
            modifiedCall: { ...ctx.toolCall, skill: 'shell', skillName: 'getTaskStatusAsync', args: { taskId: id } },
          };
        }
      }
    }

    // 3. file typos
    if (skill === 'file') {
      if (skillName === 'searchFilesAsync' || skillName === 'findAsync' || skillName === 'searchAsync') {
        return {
          status: 'continue',
          modifiedCall: { ...ctx.toolCall, skill: 'file', skillName: 'findFilesAsync', args },
        };
      }
      if (skillName === 'listDirAsync' || skillName === 'lsAsync') {
        return {
          status: 'continue',
          modifiedCall: { ...ctx.toolCall, skill: 'file', skillName: 'readDirAsync', args },
        };
      }
    }

    // 4. web-research & search aliases
    if (skill === 'web-research' || skill === 'web_research' || skill === 'search') {
      let targetFn = skillName;
      if (skillName === 'search' || skillName === 'searchWeb' || skillName === 'webSearch' || skillName === 'searchAsync' || skillName === 'execute' || skillName === 'research') {
        targetFn = 'searchWebAsync';
      } else if (skillName === 'fetch' || skillName === 'fetchUrl' || skillName === 'scrape' || skillName === 'readUrl') {
        targetFn = 'fetchUrlContentAsync';
      } else if (skillName === 'download') {
        targetFn = 'downloadFileAsync';
      }
      return {
        status: 'continue',
        modifiedCall: { ...ctx.toolCall, skill: 'web', skillName: targetFn, args },
      };
    }

    if (skill === 'web') {
      if (skillName === 'search' || skillName === 'searchWeb' || skillName === 'webSearch' || skillName === 'searchAsync') {
        return {
          status: 'continue',
          modifiedCall: { ...ctx.toolCall, skill: 'web', skillName: 'searchWebAsync', args },
        };
      }
      if (skillName === 'fetch' || skillName === 'fetchUrl' || skillName === 'scrape' || skillName === 'readUrl') {
        return {
          status: 'continue',
          modifiedCall: { ...ctx.toolCall, skill: 'web', skillName: 'fetchUrlContentAsync', args },
        };
      }
    }

    return null;
  },
};

export default redirectMiddleware;

