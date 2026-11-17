// src/agent-tools/skill/index.ts
// Hermes-Compatible Autonomous Procedural Skill Management Tool (SKILL.md Self-Creation & Evolution)

import fs from 'fs';
import path from 'path';
import skillLoader from '../../core/skills/skill-loader.js';
import skillInstaller, { SkillScope } from '../../core/skills/skill-installer.js';
import PATHS from '../../infra/paths.js';
import sandboxManager from '../../core/sandbox/index.js';
import { validateScriptContent, buildScriptCommand } from '../../core/sandbox/drivers/host-jail-driver.js';
import { ALLOWED_SKILL_SCRIPT_EXTS } from '../../core/seeds/index.js';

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
 * Autonomously creates a new standard SKILL.md skill based on the agent's task experience or workflow.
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
 * Improves/updates instructions or metadata of an existing SKILL.md skill based on usage experience.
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

  let targetFile = existing.filePath || path.join(PATHS.skills.local, existing.name, 'SKILL.md');
  const resolvedProject = path.resolve(PATHS.skills.project);
  if (path.resolve(targetFile).startsWith(resolvedProject + path.sep)) {
    targetFile = path.join(PATHS.skills.local, existing.name, 'SKILL.md');
  }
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
 * Retrieves detailed SKILL.md instructions and metadata for a specific skill.
 */
export async function getSkillAsync(name: string): Promise<any> {
  skillLoader.ensureFresh();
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
 * Lists all currently registered standard SKILL.md procedural skills.
 */
export async function listSkillsAsync(): Promise<any> {
  skillLoader.ensureFresh();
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
 * Installs a SKILL.md package from an external GitHub repository, URL, or local path.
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
 * Deletes an installed custom skill.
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
 * Saves a reusable CLI/helper script inside the skill package's scripts/ directory.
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
 * Runs a bundled CLI/helper script from the skill package's scripts/ directory in the sandbox.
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

  skillLoader.ensureFresh();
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

/**
 * Hydrates one or more dormant tool namespaces from <available_skill_index> on demand.
 * Returns compact function schemas immediately and signals ResponseDispatcher to mount them in session.
 */
export async function hydrateToolsAsync(names: string[] | string): Promise<any> {
  const requested = Array.isArray(names)
    ? names.map((n) => String(n || '').trim()).filter(Boolean)
    : String(names || '')
        .split(',')
        .map((n) => n.trim())
        .filter(Boolean);

  if (requested.length === 0) {
    return { success: false, error: 'At least one tool namespace name is required.' };
  }

  const { default: skillbook } = await import('../index.js');
  const hydrated: string[] = [];
  const missing: string[] = [];
  const schemas: Array<{ name: string; description: string; functions: any[] }> = [];

  for (const name of requested) {
    const toolMod = skillbook[name];
    if (toolMod && Array.isArray(toolMod.functions)) {
      hydrated.push(name);
      schemas.push({
        name,
        description: toolMod.description || '',
        functions: toolMod.functions.map((f: any) => ({
          name: f.name,
          description: f.description || '',
          required: f.parameters?.required || [],
          params: Object.entries(f.parameters?.properties || {}).map(
            ([k, v]: [string, any]) => `${k}:${v?.type || 'str'}`
          ),
        })),
      });
    } else {
      missing.push(name);
    }
  }

  return {
    success: hydrated.length > 0,
    hydrated,
    missing,
    schemas,
    message: hydrated.length > 0
      ? `Hydrated tool namespace(s): [${hydrated.join(', ')}]. You may call them immediately.`
      : `No matching tool namespaces found for [${requested.join(', ')}].`,
  };
}

export default {
  createSkillAsync,
  updateSkillAsync,
  getSkillAsync,
  listSkillsAsync,
  hydrateToolsAsync,
  installSkillAsync,
  removeSkillAsync,
  writeSkillScriptAsync,
  runSkillScriptAsync,
};
