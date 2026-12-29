// src/agent-tools/index.ts
// Enterprise Agent Tools Registry and Invocation Engine (Modularized Architecture)

import { Registry } from '../kernel/registry.js';
import {
  isForbiddenDynamicKey,
  isObjectPrototypeKey,
  hasOwn,
  isSafeIdentifier,
  sanitizeDynamicObject,
} from '../kernel/safe-identifiers.js';
import type { ToolContract, ToolFunctionMetadata } from '../kernel/contracts/tool.js';
import type { ToolModule, SkillManifest, RegisteredTool, ArgAliasMap } from './tool-module.js';
import { createBuiltInToolModules } from './builtins.js';
import {
  GLOBAL_TOOL_FALLBACK_ALIASES as GLOBAL_FALLBACK_ALIASES,
  RESERVED_FACADE_KEYS,
} from '../core/seeds/index.js';

export * from './tool-module.js';
export * from './builtins.js';

// ── Kernel Tool Registry Instance ────────────────────────────────────────────
export const kernelToolRegistry = new Registry<ToolContract>('agent-tools');

// ── Backward-compatible Skills Facade ────────────────────────────────────────
const skills: Record<string, any> = {};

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
  const { name, manifest, execute, argAliases, aliases, invocationMode, isDynamic, source } = module;
  if (!isSafeIdentifier(name) || RESERVED_FACADE_KEYS.has(name)) {
    throw new Error(`Security Violation: Invalid or reserved tool module name '${String(name)}'.`);
  }
  if (isDynamic && source === 'plugin' && hasOwn(skills, name) && skills[name].isDynamic === false) {
    throw new Error(`Security Violation: Plugin cannot overwrite built-in tool module '${name}'.`);
  }
  const rawExec = (execute && execute.default) ? execute.default : execute;
  const execObject = rawExec && rawExec[Symbol.toStringTag] === 'Module' ? { ...rawExec } : rawExec;
  const resolvedMode = invocationMode || manifest.invocationMode;

  const registered: RegisteredTool = {
    ...manifest,
    execute: execObject,
    argAliases,
    ...(isDynamic !== undefined ? { isDynamic } : {}),
    ...(source ? { source } : {}),
    ...(resolvedMode ? { invocationMode: resolvedMode } : {}),
  };

  // 1. Register in Facade
  skills[name] = registered;

  // 2. Convert to Kernel Registry contract and register
  const defaultFnTier = isDynamic && source === 'plugin' ? 3 : 1;
  const contractFunctions: ToolFunctionMetadata[] = (manifest.functions || []).map((f: any) => ({
    name: f.name,
    description: f.description || '',
    tier: f.riskTier ?? f.tier ?? defaultFnTier,
    riskTier: f.riskTier ?? f.tier ?? defaultFnTier,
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

/**
 * Unregisters dynamically registered tool modules (plugins/MCP, etc.) from the registry and facade.
 */
export function unregisterToolModule(name: string): boolean {
  if (!name || isForbiddenDynamicKey(name) || RESERVED_FACADE_KEYS.has(name)) return false;
  const hadSkill = hasOwn(skills, name);
  if (hadSkill) {
    delete skills[name];
  }
  const removedKernel = kernelToolRegistry.unregister(name);
  return hadSkill || removedKernel;
}

// ── Built-in Tools Modular Registration ──────────────────────────────────────
for (const mod of createBuiltInToolModules()) {
  registerToolModule({ ...mod, isDynamic: false, source: 'builtin' });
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
  if (
    !skillName ||
    !functionName ||
    isForbiddenDynamicKey(skillName) ||
    isObjectPrototypeKey(functionName) ||
    RESERVED_FACADE_KEYS.has(skillName) ||
    !hasOwn(skills, skillName)
  ) {
    return null;
  }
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

function suggestClosestName(query: string, candidates: string[]): string | null {
  const cleanQuery = String(query || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!cleanQuery || candidates.length === 0) return null;

  let bestName: string | null = null;
  let bestScore = 0;
  for (const cand of candidates) {
    const cleanCand = cand.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!cleanCand) continue;
    let score = 0;
    if (cleanCand === cleanQuery) {
      score = 100;
    } else if (cleanCand.includes(cleanQuery) || cleanQuery.includes(cleanCand)) {
      score = 75;
    } else {
      // Score shared keyword suffix/prefix tokens (e.g. runCommandAsync vs executeCommandAsync)
      const qTokens = query.replace(/([A-Z])/g, ' $1').toLowerCase().split(/\s+/).filter(Boolean);
      const cTokens = cand.replace(/([A-Z])/g, ' $1').toLowerCase().split(/\s+/).filter(Boolean);
      const overlap = qTokens.filter((t) => t !== 'async' && cTokens.includes(t)).length;
      if (overlap > 0) score = 50 + overlap * 15;
    }
    if (score > bestScore) {
      bestScore = score;
      bestName = cand;
    }
  }
  return bestScore >= 50 ? bestName : null;
}

skills.run = async (skillName: string, functionName: string, args: any = {}) => {
  if (
    !skillName ||
    isForbiddenDynamicKey(skillName) ||
    RESERVED_FACADE_KEYS.has(skillName) ||
    !hasOwn(skills, skillName)
  ) {
    const availableSkills = Object.keys(skills).filter((k) => !RESERVED_FACADE_KEYS.has(k));
    const closest = suggestClosestName(skillName, availableSkills);
    throw new Error(
      `Skill '${skillName}' not found.${closest ? ` Did you mean '${closest}'?` : ''} Available skills: [${availableSkills.join(', ')}]`
    );
  }
  const skill = skills[skillName];

  if (!functionName || isObjectPrototypeKey(functionName)) {
    throw new Error(`Security Violation: Forbidden or invalid function name '${String(functionName)}' in skill '${skillName}'.`);
  }

  const func = skill.execute?.[functionName];
  if (typeof func !== 'function') {
    const manifestNames: string[] = Array.isArray(skill.functions)
      ? skill.functions.map((f: any) => String(f?.name || '')).filter(Boolean)
      : [];
    const execNames: string[] = Object.keys(skill.execute || {}).filter(
      (k) => typeof skill.execute[k] === 'function'
    );
    const availableFns = Array.from(new Set<string>(manifestNames.length > 0 ? manifestNames : execNames));
    const closest = suggestClosestName(functionName, availableFns);
    throw new Error(
      `Function '${functionName}' not found in skill '${skillName}'.${closest ? ` Did you mean '${closest}'?` : ''} Available functions: [${availableFns.join(', ')}]`
    );
  }

  const safeArgs = sanitizeDynamicObject(args);

  if (Array.isArray(safeArgs)) {
    return await func(...safeArgs);
  }

  if (safeArgs && typeof safeArgs === 'object') {
    const meta = skills.getFunctionMetadata(skillName, functionName);
    const propKeys = meta?.parameters?.properties ? Object.keys(meta.parameters.properties) : [];
    const mode = meta?.invocationMode || skill.invocationMode || 'positional';

    if (mode === 'object') {
      const resolvedObj = resolveObjectArgs(safeArgs, propKeys, skill, functionName);
      return await func(resolvedObj);
    }

    if (propKeys.length > 0) {
      const orderedArgs = propKeys.map((k) => resolveArgValue(safeArgs, k, skill, functionName));
      while (orderedArgs.length > 0 && orderedArgs[orderedArgs.length - 1] === undefined) {
        orderedArgs.pop();
      }
      return await func(...orderedArgs);
    }

    if (func.length <= 1) {
      return await func(safeArgs);
    }
    return await func(...Object.values(safeArgs));
  }

  return await func();
};


export default skills;

import { registerOutputToolLookup } from '../guards/output-interceptor.js';
import { registerSelfIntrospectionHooks } from '../kernel/introspection-hooks.js';
import { registerToolFacade } from '../kernel/tool-facade.js';

registerToolFacade(skills);
registerOutputToolLookup({
  hasSkill: (skillName: string) =>
    Boolean(
      skillName &&
      !isForbiddenDynamicKey(skillName) &&
      !RESERVED_FACADE_KEYS.has(skillName) &&
      hasOwn(skills, skillName)
    ),
  isKnownToolFunction: (toolFn: string) => {
    if (!toolFn || isObjectPrototypeKey(toolFn)) return false;
    return Object.keys(skills || {})
      .filter((k) => !RESERVED_FACADE_KEYS.has(k))
      .some((k) => {
        const mod = skills[k];
        return (
          mod &&
          typeof mod === 'object' &&
          (typeof mod.execute?.[toolFn] === 'function' ||
            (Array.isArray(mod.functions) && mod.functions.some((f: any) => f?.name === toolFn)))
        );
      });
  },
});
registerSelfIntrospectionHooks({ getToolRegistry: () => skills });
