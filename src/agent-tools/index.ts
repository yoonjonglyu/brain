// agent-tools/index.ts
// Agent Tools registry and invocation runner

import fs from 'fs';
import path from 'path';
import { readJson } from '../infra/fs-utils';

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

const skills: Record<string, any> = {};

fs.readdirSync(__dirname).forEach((dir) => {
  const dirPath = path.join(__dirname, dir);
  if (fs.statSync(dirPath).isDirectory()) {
    // 1. 코드 로드 시도
    let module: any;
    try {
      module = require(`./${dir}`);
    } catch {
      return;
    }

    // 2. 메타데이터 로드 (로컬 skill.json -> src/agent-tools fallback -> 기본 매니페스트)
    let skillJsonPath = path.join(dirPath, 'skill.json');
    if (!fs.existsSync(skillJsonPath)) {
      const srcFallback = path.resolve(__dirname, '../../src/agent-tools', dir, 'skill.json');
      if (fs.existsSync(srcFallback)) {
        skillJsonPath = srcFallback;
      }
    }
    const manifest = fs.existsSync(skillJsonPath) ? (readJson<SkillManifest>(skillJsonPath) || {}) : {};

    skills[dir] = {
      ...manifest,
      execute: module.default || module, // 실제 로직
    };
  }
});

// 추가된 호출 로직 (파라미터 이름 기반 정밀 매핑 지원)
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

    // 메타데이터에 정의된 파라미터 키가 하나라도 args에 존재하면 스키마 순서대로 매핑
    if (propKeys.length > 0 && propKeys.some((k: string) => Object.prototype.hasOwnProperty.call(args, k))) {
      const orderedArgs = propKeys.map((k: string) => args[k]);
      while (orderedArgs.length > 0 && orderedArgs[orderedArgs.length - 1] === undefined) {
        orderedArgs.pop();
      }
      return await func(...orderedArgs);
    }

    return await func(...Object.values(args));
  }

  return await func();
};

skills.getFunctionMetadata = (skillName: string, functionName: string) => {
  const skill = skills[skillName];
  if (!skill || !Array.isArray(skill.functions)) return null;
  return skill.functions.find((f: any) => f.name === functionName) || null;
};

skills.listSkills = () => {
  const reserved = new Set(['run', 'getFunctionMetadata', 'listSkills']);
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

export default skills;
module.exports = skills;

