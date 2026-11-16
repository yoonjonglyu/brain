// src/agent-tools/index.ts
// Enterprise Agent Tools Registry and Invocation Engine (Modularized Architecture)

import { Registry } from '../kernel/registry';
import type { ToolContract, ToolFunctionMetadata } from '../kernel/contracts/tool';
import type { ToolModule, SkillManifest, RegisteredTool, ArgAliasMap } from './tool-module';
import { builtInToolModules } from './builtins';

export * from './tool-module';
export * from './builtins';

// ── Kernel Tool Registry Instance ────────────────────────────────────────────
export const kernelToolRegistry = new Registry<ToolContract>('agent-tools');

// ── Backward-compatible Skills Facade ────────────────────────────────────────
const skills: Record<string, any> = {};

// Fallback parameter aliases for universal LLM parameter quirks
const GLOBAL_FALLBACK_ALIASES: Record<string, string[]> = {
  url: ['targetUrl', 'link', 'href'],
  targetUrl: ['url', 'link', 'href'],
  filePath: ['path', 'file', 'targetPath'],
  dirPath: ['path', 'dir', 'targetDir'],
  query: ['q', 'keyword', 'searchQuery'],
  command: ['cmd'],
  message: ['msg', 'text'],
};

/**
 * 도구 모듈의 메타데이터와 계약을 기반으로 인자 값을 해석 및 정규화합니다.
 */
function resolveArgValue(
  rawArgs: Record<string, any>,
  expectedKey: string,
  toolModule?: RegisteredTool,
  functionName?: string
): any {
  if (Object.prototype.hasOwnProperty.call(rawArgs, expectedKey)) {
    return rawArgs[expectedKey];
  }

  // 1. 함수 수준 별칭 검사
  if (toolModule?.argAliases && functionName) {
    const fnAliases = toolModule.argAliases[functionName];
    if (fnAliases && typeof fnAliases === 'object' && !Array.isArray(fnAliases)) {
      const candidates = (fnAliases as ArgAliasMap)[expectedKey] || [];
      for (const candidate of candidates) {
        if (Object.prototype.hasOwnProperty.call(rawArgs, candidate)) {
          return rawArgs[candidate];
        }
      }
    }
  }

  // 2. 도구 수준 별칭 검사
  if (toolModule?.argAliases) {
    const toolLevelAliases = toolModule.argAliases[expectedKey];
    if (Array.isArray(toolLevelAliases)) {
      for (const candidate of toolLevelAliases) {
        if (Object.prototype.hasOwnProperty.call(rawArgs, candidate)) {
          return rawArgs[candidate];
        }
      }
    }
  }

  // 3. 전역 기본 별칭 폴백 검사
  const fallbackCandidates = GLOBAL_FALLBACK_ALIASES[expectedKey] || [];
  for (const candidate of fallbackCandidates) {
    if (Object.prototype.hasOwnProperty.call(rawArgs, candidate)) {
      return rawArgs[candidate];
    }
  }

  return undefined;
}

/**
 * 단일 도구 모듈을 레지스트리와 파사드에 등록합니다.
 */
export function registerToolModule(module: ToolModule): void {
  const { name, manifest, execute, argAliases, aliases } = module;
  const execObject = (execute && execute.default) ? execute.default : execute;

  const registered: RegisteredTool = {
    ...manifest,
    execute: execObject,
    argAliases,
  };

  // 1. Facade 등록
  skills[name] = registered;

  // 2. Kernel Registry 계약 변환 및 등록
  const contractFunctions: ToolFunctionMetadata[] = (manifest.functions || []).map((f: any) => ({
    name: f.name,
    description: f.description || '',
    tier: f.riskTier ?? f.tier ?? 1,
    riskTier: f.riskTier ?? f.tier ?? 1,
    parameters: f.parameters || {},
  }));

  const contract: ToolContract = {
    name,
    version: manifest.version || '1.0.0',
    description: manifest.description || '',
    category: manifest.category || 'general',
    functions: contractFunctions,
    execute: execObject,
    aliases: aliases ? aliases : undefined,
  };

  registered.contract = contract;
  kernelToolRegistry.register(contract, true);
}

// ── Built-in Tools Modular Registration ──────────────────────────────────────
for (const mod of builtInToolModules) {
  registerToolModule(mod);
}

// ── Public Invocation API ────────────────────────────────────────────────────
skills.register = (name: string, manifest: SkillManifest, execute: any, argAliases?: any): void => {
  registerToolModule({
    name,
    manifest,
    execute,
    argAliases,
  });
};

skills.getFunctionMetadata = (skillName: string, functionName: string) => {
  const skill = skills[skillName];
  if (!skill || !Array.isArray(skill.functions)) return null;
  return skill.functions.find((f: any) => f.name === functionName) || null;
};

skills.listSkills = () => {
  const reserved = new Set(['run', 'register', 'getFunctionMetadata', 'listSkills']);
  return Object.keys(skills)
    .filter((k) => !reserved.has(k))
    .map((name) => {
      const item = skills[name];
      return {
        name: item.name || name,
        description: item.description || '',
        category: item.category || 'general',
        functions: (item.functions || []).map((f: any) => ({
          name: f.name,
          description: f.description || '',
          tier: f.riskTier ?? f.tier ?? 1,
          riskTier: f.riskTier ?? f.tier ?? 1,
          parameters: f.parameters || {},
        })),
      };
    });
};

skills.run = async (skillName: string, functionName: string, args: any = {}) => {
  const skill = skills[skillName];
  if (!skill) throw new Error(`Skill ${skillName} not found`);

  const func = skill.execute[functionName];
  if (typeof func !== 'function') {
    throw new Error(`Function ${functionName} not found in skill ${skillName}`);
  }

  if (Array.isArray(args)) {
    return await func(...args);
  }

  if (args && typeof args === 'object') {
    const meta = skills.getFunctionMetadata(skillName, functionName);
    const propKeys = meta?.parameters?.properties ? Object.keys(meta.parameters.properties) : [];

    if (propKeys.length > 0) {
      const orderedArgs = propKeys.map((k) => resolveArgValue(args, k, skill, functionName));
      while (orderedArgs.length > 0 && orderedArgs[orderedArgs.length - 1] === undefined) {
        orderedArgs.pop();
      }
      return await func(...orderedArgs);
    }

    if (func.length <= 1) {
      return await func(args);
    }
    return await func(...Object.values(args));
  }

  return await func();
};

(skills as any).kernelToolRegistry = kernelToolRegistry;
(skills as any).registerToolModule = registerToolModule;
(skills as any).default = skills;

export default skills;
module.exports = skills;

