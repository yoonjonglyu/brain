// src/agent-tools/index.ts
// Enterprise Agent Tools Registry and Invocation Engine (Modularized Architecture)

import { Registry } from '../kernel/registry.js';
import type { ToolContract, ToolFunctionMetadata } from '../kernel/contracts/tool.js';
import type { ToolModule, SkillManifest, RegisteredTool, ArgAliasMap } from './tool-module.js';
import { createBuiltInToolModules } from './builtins.js';

export * from './tool-module.js';
export * from './builtins.js';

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
 * Resolves and normalizes argument values based on tool module metadata and contracts.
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

  // 1. Check function-level aliases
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

  // 2. Check tool-level aliases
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

  // 3. Global default alias fallback check
  const fallbackCandidates = GLOBAL_FALLBACK_ALIASES[expectedKey] || [];
  for (const candidate of fallbackCandidates) {
    if (Object.prototype.hasOwnProperty.call(rawArgs, candidate)) {
      return rawArgs[candidate];
    }
  }

  return undefined;
}

/**
 * Registers a single tool module in the registry and facade.
 */
export function registerToolModule(module: ToolModule): void {
  const { name, manifest, execute, argAliases, aliases, invocationMode } = module;
  const rawExec = (execute && execute.default) ? execute.default : execute;
  const execObject = rawExec && rawExec[Symbol.toStringTag] === 'Module' ? { ...rawExec } : rawExec;
  const resolvedMode = invocationMode || manifest.invocationMode;

  const registered: RegisteredTool = {
    ...manifest,
    execute: execObject,
    argAliases,
    ...(resolvedMode ? { invocationMode: resolvedMode } : {}),
  };

  // 1. Register in Facade
  skills[name] = registered;

  // 2. Convert to Kernel Registry contract and register
  const contractFunctions: ToolFunctionMetadata[] = (manifest.functions || []).map((f: any) => ({
    name: f.name,
    description: f.description || '',
    tier: f.riskTier ?? f.tier ?? 1,
    riskTier: f.riskTier ?? f.tier ?? 1,
    ...(f.invocationMode || resolvedMode ? { invocationMode: f.invocationMode || resolvedMode } : {}),
    parameters: f.parameters || {},
  }));

  const contract: ToolContract = {
    name,
    version: manifest.version || '1.0.0',
    description: manifest.description || '',
    category: manifest.category || 'general',
    ...(resolvedMode ? { invocationMode: resolvedMode } : {}),
    functions: contractFunctions,
    execute: execObject,
    aliases: aliases ? aliases : undefined,
    ...(argAliases ? { argAliases } : {}),
  };

  registered.contract = contract;
  kernelToolRegistry.register(contract, true);
}

const RESERVED_FACADE_KEYS = new Set(['run', 'register', 'unregister', 'getFunctionMetadata', 'listSkills']);

/**
 * Unregisters dynamically registered tool modules (plugins/MCP, etc.) from the registry and facade.
 */
export function unregisterToolModule(name: string): boolean {
  if (!name || RESERVED_FACADE_KEYS.has(name)) return false;
  const hadSkill = Object.prototype.hasOwnProperty.call(skills, name);
  if (hadSkill) {
    delete skills[name];
  }
  const removedKernel = kernelToolRegistry.unregister(name);
  return hadSkill || removedKernel;
}

// ── Built-in Tools Modular Registration ──────────────────────────────────────
for (const mod of createBuiltInToolModules()) {
  registerToolModule(mod);
}

// ── Public Invocation API ────────────────────────────────────────────────────
skills.register = (
  name: string,
  manifest: SkillManifest,
  execute: any,
  argAliases?: any,
  invocationMode?: ToolModule['invocationMode']
): void => {
  registerToolModule({
    name,
    manifest,
    execute,
    argAliases,
    invocationMode,
  });
};

skills.unregister = (name: string): boolean => unregisterToolModule(name);

skills.getFunctionMetadata = (skillName: string, functionName: string) => {
  const skill = skills[skillName];
  if (!skill || !Array.isArray(skill.functions)) return null;
  return skill.functions.find((f: any) => f.name === functionName) || null;
};

skills.listSkills = () => {
  return Object.keys(skills)
    .filter((k) => !RESERVED_FACADE_KEYS.has(k))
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

function resolveObjectArgs(
  rawArgs: Record<string, any>,
  propKeys: string[],
  skill: RegisteredTool,
  functionName: string
): Record<string, any> {
  const resolved: Record<string, any> = { ...rawArgs };
  for (const key of propKeys) {
    if (!Object.prototype.hasOwnProperty.call(resolved, key)) {
      const val = resolveArgValue(rawArgs, key, skill, functionName);
      if (val !== undefined) {
        resolved[key] = val;
      }
    }
  }
  return resolved;
}

skills.run = async (skillName: string, functionName: string, args: any = {}) => {
  const skill = skills[skillName];
  if (!skill) throw new Error(`Skill ${skillName} not found`);

  const func = skill.execute?.[functionName];
  if (typeof func !== 'function') {
    throw new Error(`Function ${functionName} not found in skill ${skillName}`);
  }

  if (Array.isArray(args)) {
    return await func(...args);
  }

  if (args && typeof args === 'object') {
    const meta = skills.getFunctionMetadata(skillName, functionName);
    const propKeys = meta?.parameters?.properties ? Object.keys(meta.parameters.properties) : [];
    const mode = meta?.invocationMode || skill.invocationMode || 'positional';

    if (mode === 'object') {
      const resolvedObj = resolveObjectArgs(args, propKeys, skill, functionName);
      return await func(resolvedObj);
    }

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


export default skills;
