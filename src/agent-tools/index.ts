// src/agent-tools/index.ts
// Enterprise Agent Tools Registry and Invocation Engine

export interface SkillManifest {
  name?: string;
  description?: string;
  category?: string;
  functions?: Array<{
    name: string;
    description?: string;
    tier?: number;
    riskTier?: number;
    parameters?: Record<string, any>;
  }>;
  execute?: any;
  [key: string]: any;
}

// Static JSON manifests (statically typed & bundled by tsc via resolveJsonModule)
import cronManifest from './cron/skill.json';
import editorManifest from './editor/skill.json';
import fileManifest from './file/skill.json';
import gitManifest from './git/skill.json';
import memoryManifest from './memory/skill.json';
import shellManifest from './shell/skill.json';
import skillManifest from './skill/skill.json';
import systemManifest from './system/skill.json';
import taskManifest from './task/skill.json';
import webManifest from './web/skill.json';

// Static executable modules
import * as cronExecute from './cron';
import * as editorExecute from './editor';
import * as fileExecute from './file';
import * as gitExecute from './git';
import * as memoryExecute from './memory';
import * as shellExecute from './shell';
import * as skillExecute from './skill';
import * as systemExecute from './system';
import * as taskExecute from './task';
import * as webExecute from './web';

export interface RegisteredTool extends SkillManifest {
  execute: any;
}

const skills: Record<string, any> = {};

function registerTool(name: string, manifest: SkillManifest, moduleExports: any): void {
  skills[name] = {
    ...manifest,
    execute: (moduleExports && moduleExports.default) ? moduleExports.default : moduleExports,
  };
}

// ── Built-in Tools Registration ──────────────────────────────────────────────
registerTool('cron', cronManifest as SkillManifest, cronExecute);
registerTool('editor', editorManifest as SkillManifest, editorExecute);
registerTool('file', fileManifest as SkillManifest, fileExecute);
registerTool('git', gitManifest as SkillManifest, gitExecute);
registerTool('memory', memoryManifest as SkillManifest, memoryExecute);
registerTool('shell', shellManifest as SkillManifest, shellExecute);
registerTool('skill', skillManifest as SkillManifest, skillExecute);
registerTool('system', systemManifest as SkillManifest, systemExecute);
registerTool('task', taskManifest as SkillManifest, taskExecute);
registerTool('web', webManifest as SkillManifest, webExecute);

// ── Parameter Normalization & Alias Resolution ────────────────────────────────
const PARAM_ALIASES: Record<string, string[]> = {
  url: ['targetUrl', 'link', 'href'],
  targetUrl: ['url', 'link', 'href'],
  filePath: ['path', 'file', 'targetPath'],
  dirPath: ['path', 'dir', 'targetDir'],
  query: ['q', 'keyword', 'searchQuery'],
  command: ['cmd'],
  message: ['msg', 'text'],
};

function getArgValue(rawArgs: Record<string, any>, key: string): any {
  if (Object.prototype.hasOwnProperty.call(rawArgs, key)) {
    return rawArgs[key];
  }
  const aliases = PARAM_ALIASES[key] || [];
  for (const alias of aliases) {
    if (Object.prototype.hasOwnProperty.call(rawArgs, alias)) {
      return rawArgs[alias];
    }
  }
  return undefined;
}

// ── Public Invocation API ────────────────────────────────────────────────────
skills.register = (name: string, manifest: SkillManifest, execute: any): void => {
  registerTool(name, manifest, execute);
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
      const orderedArgs = propKeys.map((k) => getArgValue(args, k));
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
module.exports = skills;
