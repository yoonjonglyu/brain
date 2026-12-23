// src/core/middleware/redirect-middleware.ts

import type { ToolMiddleware, ToolCallContext, MiddlewareAction } from '../../kernel/contracts/middleware.js';

export const redirectMiddleware: ToolMiddleware = {
  name: 'alias-redirect',
  order: 10, // Runs first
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

    // 5. procedural skills -> atomic tools aliases
    if (skill === 'code-edit' || skill === 'code_edit' || skill === 'code-generation' || skill === 'code_generation') {
      const isRead = /read|view|inspect|get/i.test(skillName);
      const isWrite = /write|create|save/i.test(skillName);
      const targetSkill = (isRead || isWrite) ? 'file' : 'editor';
      const targetFn = isRead ? 'readFileAsync' : (isWrite ? 'writeFileAsync' : (skillName || 'replaceInFileAsync'));
      return {
        status: 'continue',
        modifiedCall: { ...ctx.toolCall, skill: targetSkill, skillName: targetFn, args },
      };
    }

    if (skill === 'git-workflow' || skill === 'git_workflow') {
      return {
        status: 'continue',
        modifiedCall: { ...ctx.toolCall, skill: 'git', skillName: skillName || 'getStatusAsync', args },
      };
    }

    if (skill === 'system-diagnostics' || skill === 'system_diagnostics') {
      return {
        status: 'continue',
        modifiedCall: { ...ctx.toolCall, skill: 'system', skillName: skillName || 'getSystemInfoAsync', args },
      };
    }

    if (skill === 'task-planner' || skill === 'task_planner') {
      return {
        status: 'continue',
        modifiedCall: { ...ctx.toolCall, skill: 'task', skillName: skillName || 'listTasksAsync', args },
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

    if (skill === 'memory') {
      const memoryFnAliases: Record<string, string> = {
        remember: 'rememberAsync',
        save: 'rememberAsync',
        recall: 'recallAsync',
        search: 'recallAsync',
        upsertAtom: 'upsertAtomAsync',
        addAtom: 'upsertAtomAsync',
        recordAtom: 'upsertAtomAsync',
        resolveAtom: 'resolveAtomAsync',
        completeAtom: 'resolveAtomAsync',
        deleteAtom: 'resolveAtomAsync',
        configurePolicy: 'configurePolicyAsync',
        setPolicy: 'configurePolicyAsync',
        updatePolicy: 'configurePolicyAsync',
        ingestKnowledge: 'ingestKnowledgeAsync',
        ingest: 'ingestKnowledgeAsync',
        recallDomainGuidance: 'recallDomainGuidanceAsync',
        recallDomain: 'recallDomainGuidanceAsync',
        searchHistory: 'searchHistoryAsync',
        updateFocus: 'updateFocusAsync',
        updateRelational: 'updateRelationalAsync',
        forget: 'forgetAsync',
        delete: 'forgetAsync',
        list: 'listAsync',
        recordChronicle: 'recordChronicleAsync',
        recallChronicle: 'recallChronicleAsync',
      };
      const mappedFn = memoryFnAliases[skillName];
      if (mappedFn) {
        return {
          status: 'continue',
          modifiedCall: { ...ctx.toolCall, skill: 'memory', skillName: mappedFn, args },
        };
      }
    }

    return null;
  },
};

export default redirectMiddleware;
