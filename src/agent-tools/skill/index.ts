// src/agent-tools/skill/index.ts
// Hermes-Compatible Autonomous Procedural Skill Management Tool (SKILL.md Self-Creation & Evolution)

import fs from 'fs';
import path from 'path';
import skillLoader from '../../core/skills/skill-loader';
import skillInstaller, { SkillScope } from '../../core/skills/skill-installer';
import PATHS from '../../infra/paths';
import sandboxManager from '../../core/sandbox';
import { validateScriptContent, buildScriptCommand } from '../../core/sandbox/drivers/host-jail-driver';

const ALLOWED_SKILL_SCRIPT_EXTS = new Set(['.py', '.js', '.ts', '.sh', '.ps1']);

function sanitizeSkillName(name: string): string {
  return (name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function buildSkillMarkdown(params: {
  name: string;
  description: string;
  version?: string;
  tools?: string[];
  tags?: string[];
  instructions: string;
}): string {
  const toolsList = Array.isArray(params.tools) && params.tools.length > 0
    ? `[${params.tools.join(', ')}]`
    : '[file, shell, editor]';
  const tagsList = Array.isArray(params.tags) && params.tags.length > 0
    ? `[${params.tags.join(', ')}]`
    : `[${params.name}]`;
  const version = params.version || '1.0.0';

  return [
    '---',
    `name: ${params.name}`,
    `description: "${(params.description || '').replace(/"/g, '\\"')}"`,
    `version: ${version}`,
    `tools: ${toolsList}`,
    `tags: ${tagsList}`,
    '---',
    '',
    params.instructions.trim(),
    '',
  ].join('\n');
}

function bumpPatchVersion(ver: string = '1.0.0'): string {
  const parts = ver.split('.').map((n) => parseInt(n, 10));
  if (parts.length === 3 && parts.every((n) => !isNaN(n))) {
    parts[2] += 1;
    return parts.join('.');
  }
  return '1.0.1';
}

/**
 * 에이전트가 작업 경험이나 워크플로우를 바탕으로 새로운 표준 SKILL.md 스킬을 자율 생성합니다.
 */
export async function createSkillAsync(
  name: string,
  description: string,
  instructions: string,
  tools: string[] = ['file', 'shell', 'editor'],
  tags: string[] = [],
  scope: SkillScope = 'local'
): Promise<any> {
  const cleanName = sanitizeSkillName(name);
  if (!cleanName) {
    return { success: false, error: 'Valid skill name is required.' };
  }
  if (!instructions || !instructions.trim()) {
    return { success: false, error: 'Skill instructions are required.' };
  }

  const targetBase = scope === 'global'
    ? PATHS.skills.global
    : scope === 'project'
      ? PATHS.skills.project
      : PATHS.skills.local;

  const skillDir = path.join(targetBase, cleanName);
  const skillFile = path.join(skillDir, 'SKILL.md');

  const parsedTools = Array.isArray(tools)
    ? tools
    : typeof tools === 'string'
      ? (tools as string).split(',').map((s) => s.trim()).filter(Boolean)
      : ['file', 'shell', 'editor'];

  const parsedTags = Array.isArray(tags)
    ? tags
    : typeof tags === 'string'
      ? (tags as string).split(',').map((s) => s.trim()).filter(Boolean)
      : [cleanName];

  const markdown = buildSkillMarkdown({
    name: cleanName,
    description: description || `${cleanName} procedural workflow skill`,
    version: '1.0.0',
    tools: parsedTools,
    tags: parsedTags.length > 0 ? parsedTags : [cleanName],
    instructions,
  });

  fs.mkdirSync(skillDir, { recursive: true });
  fs.writeFileSync(skillFile, markdown, 'utf8');
  skillLoader.reload();

  return {
    success: true,
    skillName: cleanName,
    scope,
    filePath: skillFile,
    message: `Skill '${cleanName}' created and hot-reloaded successfully.`,
  };
}

/**
 * 기존 SKILL.md 스킬의 지침(instructions)이나 메타데이터를 사용 경험에 기반하여 개선/업데이트합니다.
 */
export async function updateSkillAsync(
  name: string,
  instructions: string,
  description?: string,
  tools?: string[],
  tags?: string[]
): Promise<any> {
  const cleanName = sanitizeSkillName(name);
  const existing = skillLoader.getSkill(cleanName) || skillLoader.getSkill(name);
  if (!existing) {
    return createSkillAsync(cleanName || name, description || `${name} workflow`, instructions, tools, tags, 'local');
  }

  const nextVersion = bumpPatchVersion(existing.version);
  const nextDesc = description || existing.description || `${existing.name} workflow`;
  const nextTools = Array.isArray(tools) && tools.length > 0 ? tools : existing.tools;
  const nextTags = Array.isArray(tags) && tags.length > 0 ? tags : existing.tags;

  const markdown = buildSkillMarkdown({
    name: existing.name,
    description: nextDesc,
    version: nextVersion,
    tools: nextTools,
    tags: nextTags,
    instructions: instructions || existing.instructions,
  });

  const targetFile = existing.filePath || path.join(PATHS.skills.local, existing.name, 'SKILL.md');
  fs.mkdirSync(path.dirname(targetFile), { recursive: true });
  fs.writeFileSync(targetFile, markdown, 'utf8');
  skillLoader.reload();

  return {
    success: true,
    skillName: existing.name,
    version: nextVersion,
    filePath: targetFile,
    message: `Skill '${existing.name}' updated to v${nextVersion} and hot-reloaded.`,
  };
}

/**
 * 특정 스킬의 상세 SKILL.md 지침과 메타데이터를 조회합니다.
 */
export async function getSkillAsync(name: string): Promise<any> {
  skillLoader.reload();
  const skill = skillLoader.getSkill(name) || skillLoader.getSkill(sanitizeSkillName(name));
  if (!skill) {
    return {
      success: false,
      error: `Skill '${name}' not found.`,
      availableSkills: skillLoader.listSkills().map((s) => s.name),
    };
  }
  return {
    success: true,
    skill,
  };
}

/**
 * 현재 등록된 모든 표준 SKILL.md 절차적 스킬 목록을 조회합니다.
 */
export async function listSkillsAsync(): Promise<any> {
  skillLoader.reload();
  const list = skillLoader.listSkills().map((s) => ({
    name: s.name,
    description: s.description,
    version: s.version,
    tools: s.tools,
    tags: s.tags,
    filePath: s.filePath,
  }));
  return {
    success: true,
    total: list.length,
    skills: list,
  };
}

/**
 * 외부 GitHub 저장소, URL 또는 로컬 경로에서 SKILL.md 패키지를 설치합니다.
 */
export async function installSkillAsync(source: string, scope: SkillScope = 'local'): Promise<any> {
  try {
    const res = await skillInstaller.install(source, { scope, overwrite: true });
    return res;
  } catch (err: any) {
    return {
      success: false,
      error: err.message,
    };
  }
}

/**
 * 설치된 커스텀 스킬을 삭제합니다.
 */
export async function removeSkillAsync(name: string, scope: SkillScope | 'all' = 'local'): Promise<any> {
  try {
    return skillInstaller.uninstall(name, { scope });
  } catch (err: any) {
    return {
      success: false,
      error: err.message,
    };
  }
}

/**
 * 스킬 패키지 내부 scripts/ 디렉터리에 재사용 가능한 CLI/헬퍼 스크립트를 저장합니다.
 */
export async function writeSkillScriptAsync(
  skillName: string,
  scriptName: string,
  code: string,
  scope: SkillScope = 'local'
): Promise<any> {
  const cleanSkillName = sanitizeSkillName(skillName);
  if (!cleanSkillName) {
    return { success: false, error: 'Valid skillName is required.' };
  }

  const rawScript = String(scriptName || '').trim();
  const safeScript = path.basename(rawScript);
  if (!safeScript || safeScript !== rawScript || safeScript === '.' || safeScript === '..') {
    return { success: false, error: 'Valid scriptName without path traversal is required.' };
  }

  const ext = path.extname(safeScript).toLowerCase();
  if (!ALLOWED_SKILL_SCRIPT_EXTS.has(ext)) {
    return {
      success: false,
      error: `Unsupported script extension '${ext}'. Allowed: ${Array.from(ALLOWED_SKILL_SCRIPT_EXTS).join(', ')}`,
    };
  }

  if (!code || typeof code !== 'string' || !code.trim()) {
    return { success: false, error: 'Script code is required.' };
  }

  const securityCheck = validateScriptContent(code);
  if (!securityCheck.valid) {
    return { success: false, error: securityCheck.reason };
  }

  const existing = skillLoader.getSkill(cleanSkillName) || skillLoader.getSkill(skillName);
  const targetBase = scope === 'global'
    ? PATHS.skills.global
    : scope === 'project'
      ? PATHS.skills.project
      : PATHS.skills.local;
  const skillDir = existing?.skillDir || path.join(targetBase, cleanSkillName);
  const scriptsDir = path.join(skillDir, 'scripts');
  const scriptPath = path.join(scriptsDir, safeScript);

  fs.mkdirSync(scriptsDir, { recursive: true });
  fs.writeFileSync(scriptPath, code, 'utf8');
  skillLoader.reload();

  return {
    success: true,
    skillName: existing?.name || cleanSkillName,
    scriptName: safeScript,
    scriptPath,
    message: `Bundled script '${safeScript}' saved into skill '${existing?.name || cleanSkillName}' and hot-reloaded.`,
  };
}

/**
 * 스킬 패키지 내부 scripts/ 디렉터리에 번들된 CLI/헬퍼 스크립트를 샌드박스에서 실행합니다.
 */
export async function runSkillScriptAsync(
  skillName: string,
  scriptName: string,
  args: string[] = [],
  timeoutMs: number = 15000
): Promise<any> {
  const rawScript = String(scriptName || '').trim();
  const safeScript = path.basename(rawScript);
  if (!safeScript || safeScript !== rawScript || safeScript === '.' || safeScript === '..') {
    return { success: false, error: 'Valid scriptName without path traversal is required.', durationMs: 0 };
  }

  skillLoader.reload();
  const skill = skillLoader.getSkill(skillName) || skillLoader.getSkill(sanitizeSkillName(skillName));
  if (!skill) {
    return { success: false, error: `Skill '${skillName}' not found.`, durationMs: 0 };
  }

  const scriptPath = path.join(skill.skillDir, 'scripts', safeScript);
  if (!fs.existsSync(scriptPath)) {
    return {
      success: false,
      skillName: skill.name,
      scriptName: safeScript,
      error: `Script '${safeScript}' not found in skill '${skill.name}'.`,
      availableScripts: skill.scripts || [],
      durationMs: 0,
    };
  }

  try {
    const { command, language } = buildScriptCommand(scriptPath, args);
    const res = await sandboxManager.execute(command, { timeoutMs });
    return {
      success: res.success,
      skillName: skill.name,
      scriptName: safeScript,
      language,
      exitCode: res.exitCode,
      stdout: res.stdout,
      stderr: res.stderr,
      durationMs: res.durationMs,
      error: res.error,
    };
  } catch (err: any) {
    return {
      success: false,
      skillName: skill.name,
      scriptName: safeScript,
      error: err.message,
      durationMs: 0,
    };
  }
}

export default {
  createSkillAsync,
  updateSkillAsync,
  getSkillAsync,
  listSkillsAsync,
  installSkillAsync,
  removeSkillAsync,
  writeSkillScriptAsync,
  runSkillScriptAsync,
};
module.exports = {
  createSkillAsync,
  updateSkillAsync,
  getSkillAsync,
  listSkillsAsync,
  installSkillAsync,
  removeSkillAsync,
  writeSkillScriptAsync,
  runSkillScriptAsync,
};

