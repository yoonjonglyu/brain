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
        const fileVal = normalized.filePath ?? normalized.path ?? normalized.file ?? normalized.target ?? normalized.filename ?? normalized.targetPath;
        if (fileVal !== undefined) normalized.filePath = fileVal;
        const dataVal = normalized.data ?? normalized.content ?? normalized.text ?? normalized.body ?? normalized.fileContent ?? normalized.code ?? normalized.source;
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
    } else if (skill === 'memory') {
      const activeProfileId =
        ctx.session?.profile?.profileId ||
        ctx.session?.context?.role ||
        undefined;
      const hasExplicitProfile = Boolean(
        normalized.profileId || normalized.profile || normalized.role || normalized.agent
      );

      if (
        activeProfileId &&
        !hasExplicitProfile &&
        (
          skillName === 'recallAsync' ||
          skillName === 'updateFocusAsync' ||
          skillName === 'updateRelationalAsync' ||
          skillName === 'upsertAtomAsync' ||
          skillName === 'configurePolicyAsync' ||
          skillName === 'ingestKnowledgeAsync'
        )
      ) {
        normalized.profileId = activeProfileId;
      }

      if (skillName === 'rememberAsync') {
        const explicitScope = typeof normalized.scope === 'string' ? normalized.scope.trim().toLowerCase() : '';
        const explicitSection = typeof normalized.section === 'string' ? normalized.section.trim() : '';
        const rawSecOrScope = typeof normalized.sectionOrScope === 'string' ? normalized.sectionOrScope.trim() : '';

        if (explicitScope === 'profile' || rawSecOrScope.toLowerCase() === 'profile' || explicitSection.toLowerCase() === 'profile') {
          normalized.sectionOrScope = 'profile';
          if (activeProfileId && !hasExplicitProfile) {
            normalized.profileId = activeProfileId;
          }
        } else if (explicitSection) {
          normalized.sectionOrScope = explicitSection;
        } else if (explicitScope === 'project' || explicitScope === 'global' || explicitScope === 'ltm') {
          normalized.sectionOrScope = 'User Preferences & Guidelines';
        }
      }

      if (skillName === 'recordChronicleAsync' && activeProfileId) {
        if (!normalized.options || typeof normalized.options !== 'object') {
          normalized.options = { roleUsed: activeProfileId };
        } else if (!normalized.options.roleUsed) {
          normalized.options = { ...normalized.options, roleUsed: activeProfileId };
        }
      }
    }

    return {
      status: 'continue',
      modifiedCall: { ...ctx.toolCall, args: normalized },
    };
  },
};

export default normalizeMiddleware;
