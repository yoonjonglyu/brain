// src/agent-tools/skill/index.ts
// Hermes-Compatible Autonomous Procedural Skill Management Tool (SKILL.md Self-Creation & Evolution)

import fs from 'fs';
import path from 'path';
import skillLoader from '../../core/skills/skill-loader.js';
import skillInstaller, { SkillScope } from '../../core/skills/skill-installer.js';
import PATHS from '../../infra/paths.js';
import { ensureDir, writeTextAtomic } from '../../infra/fs-utils.js';
import sandboxManager from '../../core/sandbox/index.js';
import { validateScriptContent, buildScriptCommand } from '../../core/sandbox/drivers/host-jail-driver.js';
import { ALLOWED_SKILL_SCRIPT_EXTS } from '../../core/seeds/index.js';
import type { StandardSkill } from 'types';

const SKILL_NAME_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const ALLOWED_SKILL_REF_EXTS = new Set(['.md', '.txt', '.json', '.yaml', '.yml']);

function sanitizeSkillName(name: string): string {
  return (name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 64);
}

function escapeYamlDoubleQuoted(value: string): string {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r\n/g, '\\n')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t');
}

function formatYamlList(items: string[]): string {
  const formatted = items.map((item) => {
    const clean = String(item ?? '').trim();
    if (!clean) return '';
    if (/[,[\]{}'":#\r\n\t\\]|^\s|\s$/.test(clean)) {
      return `"${escapeYamlDoubleQuoted(clean)}"`;
    }
    return clean;
  }).filter(Boolean);
  return `[${formatted.join(', ')}]`;
}

function normalizeStringList(raw: unknown, fallback: string[] = []): string[] {
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item ?? '').trim()).filter(Boolean);
  }
  if (typeof raw === 'string') {
    return raw.split(',').map((s) => s.trim()).filter(Boolean);
  }
  return [...fallback];
}

function serializeExtraMetadataLines(extra?: Record<string, any>): string[] {
  if (!extra || typeof extra !== 'object') return [];
  const lines: string[] = [];
  for (const [key, val] of Object.entries(extra)) {
    if (!/^[a-zA-Z0-9_-]+$/.test(key) || val === undefined || val === null) continue;
    if (Array.isArray(val)) {
      lines.push(`${key}: ${formatYamlList(val.map((v) => String(v)))}`);
    } else if (typeof val === 'number' || typeof val === 'boolean') {
      lines.push(`${key}: ${val}`);
    } else if (typeof val === 'string') {
      lines.push(`${key}: "${escapeYamlDoubleQuoted(val)}"`);
    }
  }
  return lines;
}

function buildSkillMarkdown(params: {
  name: string;
  description: string;
  version?: string;
  tools?: string[];
  tags?: string[];
  extraMetadata?: Record<string, any>;
  instructions: string;
}): string {
  const toolsList = Array.isArray(params.tools) && params.tools.length > 0
    ? formatYamlList(params.tools)
    : '[file, shell, editor]';
  const tagsList = Array.isArray(params.tags) && params.tags.length > 0
    ? formatYamlList(params.tags)
    : `[${params.name}]`;
  const version = params.version || '1.0.0';
  const extraLines = serializeExtraMetadataLines(params.extraMetadata);

  return [
    '---',
    `name: ${params.name}`,
    `description: "${escapeYamlDoubleQuoted(params.description || '')}"`,
    `version: ${version}`,
    `tools: ${toolsList}`,
    `tags: ${tagsList}`,
    ...extraLines,
    '---',
    '',
    params.instructions.trim(),
    '',
  ].join('\n');
}

function bumpPatchVersion(ver: string = '1.0.0'): string {
  const parts = String(ver || '1.0.0').split('.').map((n) => parseInt(n, 10));
  if (parts.length === 3 && parts.every((n) => !isNaN(n))) {
    parts[2] += 1;
    return parts.join('.');
  }
  return '1.0.1';
}

function resolveScopeDir(scope: SkillScope = 'local'): string {
  if (scope === 'global') return PATHS.skills.global;
  if (scope === 'project') return PATHS.skills.project;
  return PATHS.skills.local;
}

function isInsideProjectSkills(targetPath: string): boolean {
  const resolvedProject = path.resolve(PATHS.skills.project);
  const resolvedTarget = path.resolve(targetPath);
  return resolvedTarget === resolvedProject || resolvedTarget.startsWith(resolvedProject + path.sep);
}

/**
 * Resolve writable skill directory, shadowing read-only built-in project skills into PATHS.skills.local.
 */
function resolveWritableSkillDir(existing: StandardSkill, requestedScope: SkillScope = 'local'): {
  skillDir: string;
  skillFile: string;
  shadowedFromProject: boolean;
} {
  const currentFile = existing.filePath || path.join(resolveScopeDir(requestedScope), existing.name, 'SKILL.md');
  const currentDir = existing.skillDir || path.dirname(currentFile);
  if (isInsideProjectSkills(currentDir)) {
    const shadowDir = path.join(PATHS.skills.local, existing.name);
    return {
      skillDir: shadowDir,
      skillFile: path.join(shadowDir, 'SKILL.md'),
      shadowedFromProject: path.resolve(shadowDir) !== path.resolve(currentDir),
    };
  }
  return {
    skillDir: currentDir,
    skillFile: currentFile,
    shadowedFromProject: false,
  };
}

/**
 * Copy scripts/, references/, and sibling assets when shadowing a project skill into local overlay
 * so bundled helpers are never lost under local > project precedence.
 */
function cloneOverlayAssetsIfShadowing(srcSkillDir: string, targetSkillDir: string, includeSkillMd: boolean = false): string[] {
  const copied: string[] = [];
  if (!srcSkillDir || !fs.existsSync(srcSkillDir)) return copied;
  if (path.resolve(srcSkillDir) === path.resolve(targetSkillDir)) return copied;

  ensureDir(targetSkillDir);
  const entries = fs.readdirSync(srcSkillDir, { withFileTypes: true });
  for (const entry of entries) {
    if (!includeSkillMd && entry.name === 'SKILL.md') continue;
    const srcEntry = path.join(srcSkillDir, entry.name);
    const dstEntry = path.join(targetSkillDir, entry.name);
    if (entry.isDirectory()) {
      ensureDir(dstEntry);
      const subCopied = copyMissingRecursive(srcEntry, dstEntry);
      copied.push(...subCopied);
    } else if (!fs.existsSync(dstEntry)) {
      fs.copyFileSync(srcEntry, dstEntry);
      copied.push(entry.name);
    }
  }
  return copied;
}

function copyMissingRecursive(srcDir: string, dstDir: string): string[] {
  const copied: string[] = [];
  const entries = fs.readdirSync(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      ensureDir(dstPath);
      copied.push(...copyMissingRecursive(srcPath, dstPath));
    } else if (!fs.existsSync(dstPath)) {
      fs.copyFileSync(srcPath, dstPath);
      copied.push(entry.name);
    }
  }
  return copied;
}

function backupExistingSkillFile(skillName: string, existingFilePath: string): string | null {
  try {
    if (!existingFilePath || !fs.existsSync(existingFilePath)) return null;
    const backupDir = path.join(PATHS.data, 'backups', 'skills', skillName);
    ensureDir(backupDir);
    const backupFile = path.join(backupDir, `SKILL.${Date.now()}.md.bak`);
    fs.copyFileSync(existingFilePath, backupFile);
    return backupFile;
  } catch {
    return null;
  }
}

import { getSelfIntrospectionHooks } from '../self/introspection-hooks.js';

async function getRegisteredToolNames(): Promise<Set<string>> {
  try {
    const skillbook = getSelfIntrospectionHooks().getToolRegistry?.();
    if (skillbook && typeof skillbook.listSkills === 'function') {
      return new Set<string>(skillbook.listSkills().map((s: any) => s.name).filter(Boolean));
    }
  } catch {}
  try {
    const toolsRoot = path.resolve(import.meta.dirname, '..');
    const names = new Set<string>();
    for (const entry of fs.readdirSync(toolsRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (fs.existsSync(path.join(toolsRoot, entry.name, 'skill.json'))) {
        names.add(entry.name);
      }
    }
    return names;
  } catch {}
  return new Set<string>();
}

function validateSafeFileName(rawName: string, allowedExts: Set<string>, label: string): { ok: true; fileName: string; ext: string } | { ok: false; error: string } {
  const trimmed = String(rawName || '').trim();
  const base = path.basename(trimmed);
  if (!base || base !== trimmed || base === '.' || base === '..' || trimmed.includes('..') || trimmed.includes('\0')) {
    return { ok: false, error: `Valid ${label} without path traversal is required.` };
  }
  const ext = path.extname(base).toLowerCase();
  if (!allowedExts.has(ext)) {
    return {
      ok: false,
      error: `Unsupported ${label} extension '${ext}'. Allowed: ${Array.from(allowedExts).join(', ')}`,
    };
  }
  return { ok: true, fileName: base, ext };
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
  scope: SkillScope = 'local',
  overwrite: boolean = false
): Promise<any> {
  const cleanName = sanitizeSkillName(name);
  if (!cleanName || !SKILL_NAME_RE.test(cleanName)) {
    return { success: false, error: 'Valid skill name (kebab/snake case, 1-64 chars) is required.' };
  }
  if (!instructions || !String(instructions).trim()) {
    return { success: false, error: 'Skill instructions are required.' };
  }
  if (scope === 'project') {
    return {
      success: false,
      error: "Built-in 'project' skill directory is read-only at runtime. Use scope 'local' or 'global'.",
    };
  }

  skillLoader.ensureFresh();

  const targetBase = resolveScopeDir(scope);
  const skillDir = path.join(targetBase, cleanName);
  const skillFile = path.join(skillDir, 'SKILL.md');

  if (fs.existsSync(skillFile) && overwrite !== true) {
    return {
      success: false,
      error: `Skill '${cleanName}' already exists at '${skillFile}'. Pass overwrite: true or use updateSkillAsync / patchSkillAsync to edit it.`,
      filePath: skillFile,
    };
  }

  const parsedTools = normalizeStringList(tools, ['file', 'shell', 'editor']);
  const parsedTags = normalizeStringList(tags, [cleanName]);
  const markdown = buildSkillMarkdown({
    name: cleanName,
    description: description || `${cleanName} procedural workflow skill`,
    version: '1.0.0',
    tools: parsedTools.length > 0 ? parsedTools : ['file', 'shell', 'editor'],
    tags: parsedTags.length > 0 ? parsedTags : [cleanName],
    instructions: String(instructions),
  });

  const knownTools = await getRegisteredToolNames();
  const validation = skillLoader.validateSkillDefinition(markdown, knownTools);
  if (!validation.valid) {
    return {
      success: false,
      error: `Generated SKILL.md failed validation: ${validation.errors.join('; ')}`,
      warnings: validation.warnings,
    };
  }

  const backupPath = fs.existsSync(skillFile) ? backupExistingSkillFile(cleanName, skillFile) : null;
  if (!writeTextAtomic(skillFile, markdown)) {
    return { success: false, error: `Failed to write SKILL.md atomically to '${skillFile}'.` };
  }
  skillLoader.reload();

  return {
    success: true,
    skillName: cleanName,
    version: '1.0.0',
    scope,
    filePath: skillFile,
    ...(backupPath ? { backupPath } : {}),
    ...(validation.warnings.length > 0 ? { warnings: validation.warnings } : {}),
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
  skillLoader.ensureFresh();
  const cleanName = sanitizeSkillName(name);
  const existing = skillLoader.getSkill(name) || skillLoader.getSkill(cleanName);
  if (!existing) {
    return createSkillAsync(
      cleanName || name,
      description || `${name} workflow`,
      instructions,
      normalizeStringList(tools, ['file', 'shell', 'editor']),
      normalizeStringList(tags, [cleanName || name]),
      'local',
      false
    );
  }

  const nextVersion = bumpPatchVersion(existing.version);
  const nextDesc = description !== undefined && String(description).trim()
    ? String(description).trim()
    : existing.description || `${existing.name} workflow`;
  const parsedTools = tools !== undefined ? normalizeStringList(tools) : [];
  const parsedTags = tags !== undefined ? normalizeStringList(tags) : [];
  const nextTools = parsedTools.length > 0 ? parsedTools : existing.tools;
  const nextTags = parsedTags.length > 0 ? parsedTags : existing.tags;

  const markdown = buildSkillMarkdown({
    name: existing.name,
    description: nextDesc,
    version: nextVersion,
    tools: nextTools,
    tags: nextTags,
    extraMetadata: existing.extraMetadata,
    instructions: (instructions && String(instructions).trim()) ? String(instructions) : existing.instructions,
  });

  const knownTools = await getRegisteredToolNames();
  const validation = skillLoader.validateSkillDefinition(markdown, knownTools);
  if (!validation.valid) {
    return {
      success: false,
      error: `Updated SKILL.md failed validation: ${validation.errors.join('; ')}`,
      warnings: validation.warnings,
    };
  }

  const target = resolveWritableSkillDir(existing, 'local');
  const copiedAssets = target.shadowedFromProject
    ? cloneOverlayAssetsIfShadowing(existing.skillDir, target.skillDir, false)
    : [];

  const backupPath = backupExistingSkillFile(existing.name, target.skillFile);
  if (!writeTextAtomic(target.skillFile, markdown)) {
    return { success: false, error: `Failed to write updated SKILL.md to '${target.skillFile}'.` };
  }
  skillLoader.reload();

  return {
    success: true,
    skillName: existing.name,
    version: nextVersion,
    filePath: target.skillFile,
    shadowedFromProject: target.shadowedFromProject,
    ...(copiedAssets.length > 0 ? { preservedAssets: copiedAssets } : {}),
    ...(backupPath ? { backupPath } : {}),
    ...(validation.warnings.length > 0 ? { warnings: validation.warnings } : {}),
    message: `Skill '${existing.name}' updated to v${nextVersion} and hot-reloaded.`,
  };
}

/**
 * Partially patches a registered skill's Markdown instructions (replace exact snippet, append, or prepend).
 */
export async function patchSkillAsync(
  name: string,
  targetText: string,
  replacementText: string,
  mode: 'replace' | 'append' | 'prepend' = 'replace'
): Promise<any> {
  skillLoader.ensureFresh();
  const cleanName = sanitizeSkillName(name);
  const existing = skillLoader.getSkill(name) || skillLoader.getSkill(cleanName);
  if (!existing) {
    return { success: false, error: `Skill '${name}' not found.` };
  }

  const opMode = (mode || 'replace').toLowerCase();
  const currentBody = existing.instructions || '';
  let nextBody = currentBody;

  if (opMode === 'replace') {
    if (!targetText || !currentBody.includes(targetText)) {
      return {
        success: false,
        error: `Target text was not found in skill '${existing.name}' instructions.`,
      };
    }
    nextBody = currentBody.replace(targetText, String(replacementText ?? ''));
  } else if (opMode === 'append') {
    const addition = String(replacementText ?? '').trim();
    if (!addition) return { success: false, error: 'replacementText is required for append mode.' };
    nextBody = `${currentBody.trim()}\n\n${addition}`;
  } else if (opMode === 'prepend') {
    const addition = String(replacementText ?? '').trim();
    if (!addition) return { success: false, error: 'replacementText is required for prepend mode.' };
    nextBody = `${addition}\n\n${currentBody.trim()}`;
  } else {
    return { success: false, error: `Unsupported patch mode '${mode}'. Use 'replace', 'append', or 'prepend'.` };
  }

  return updateSkillAsync(existing.name, nextBody);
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
    scripts: s.scripts || [],
    references: s.references || [],
    filePath: s.filePath,
  }));
  return {
    success: true,
    total: list.length,
    skills: list,
  };
}

/**
 * Validates a registered skill's SKILL.md metadata, body, and bundled assets.
 */
export async function validateSkillAsync(name: string): Promise<any> {
  skillLoader.ensureFresh();
  const existing = skillLoader.getSkill(name) || skillLoader.getSkill(sanitizeSkillName(name));
  if (!existing) {
    return {
      success: false,
      error: `Skill '${name}' not found.`,
    };
  }

  const raw = fs.readFileSync(existing.filePath, 'utf8');
  const knownTools = await getRegisteredToolNames();
  const res = skillLoader.validateSkillDefinition(raw, knownTools);

  return {
    success: res.valid,
    skillName: existing.name,
    filePath: existing.filePath,
    errors: res.errors,
    warnings: res.warnings,
    scripts: existing.scripts || [],
    references: existing.references || [],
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

  const fileCheck = validateSafeFileName(scriptName, ALLOWED_SKILL_SCRIPT_EXTS, 'scriptName');
  if (!fileCheck.ok) {
    return { success: false, error: fileCheck.error };
  }

  if (!code || typeof code !== 'string' || !code.trim()) {
    return { success: false, error: 'Script code is required.' };
  }

  const securityCheck = validateScriptContent(code);
  if (!securityCheck.valid) {
    return { success: false, error: securityCheck.reason };
  }

  skillLoader.ensureFresh();
  const existing = skillLoader.getSkill(skillName) || skillLoader.getSkill(cleanSkillName);
  if (!existing) {
    return {
      success: false,
      error: `Skill '${skillName}' must be created with createSkillAsync before attaching script '${fileCheck.fileName}'.`,
    };
  }

  const target = resolveWritableSkillDir(existing, scope === 'project' ? 'local' : scope);
  const copiedAssets = target.shadowedFromProject
    ? cloneOverlayAssetsIfShadowing(existing.skillDir, target.skillDir, true)
    : [];

  const scriptsDir = path.join(target.skillDir, 'scripts');
  const scriptPath = path.join(scriptsDir, fileCheck.fileName);

  if (!writeTextAtomic(scriptPath, code)) {
    return { success: false, error: `Failed to write script atomically to '${scriptPath}'.` };
  }
  skillLoader.reload();

  return {
    success: true,
    skillName: existing.name,
    scriptName: fileCheck.fileName,
    scriptPath,
    shadowedFromProject: target.shadowedFromProject,
    ...(copiedAssets.length > 0 ? { preservedAssets: copiedAssets } : {}),
    message: `Bundled script '${fileCheck.fileName}' saved into skill '${existing.name}' and hot-reloaded.`,
  };
}

/**
 * Saves a documentation/reference file inside a registered skill's references/ directory.
 */
export async function writeSkillReferenceAsync(
  skillName: string,
  refName: string,
  content: string,
  scope: SkillScope = 'local'
): Promise<any> {
  const cleanSkillName = sanitizeSkillName(skillName);
  if (!cleanSkillName) {
    return { success: false, error: 'Valid skillName is required.' };
  }

  const fileCheck = validateSafeFileName(refName, ALLOWED_SKILL_REF_EXTS, 'refName');
  if (!fileCheck.ok) {
    return { success: false, error: fileCheck.error };
  }

  if (!content || typeof content !== 'string' || !content.trim()) {
    return { success: false, error: 'Reference content is required.' };
  }

  skillLoader.ensureFresh();
  const existing = skillLoader.getSkill(skillName) || skillLoader.getSkill(cleanSkillName);
  if (!existing) {
    return {
      success: false,
      error: `Skill '${skillName}' must be created before attaching reference '${fileCheck.fileName}'.`,
    };
  }

  const target = resolveWritableSkillDir(existing, scope === 'project' ? 'local' : scope);
  const copiedAssets = target.shadowedFromProject
    ? cloneOverlayAssetsIfShadowing(existing.skillDir, target.skillDir, true)
    : [];

  const refsDir = path.join(target.skillDir, 'references');
  const refPath = path.join(refsDir, fileCheck.fileName);
  if (!writeTextAtomic(refPath, content)) {
    return { success: false, error: `Failed to write reference atomically to '${refPath}'.` };
  }
  skillLoader.reload();

  return {
    success: true,
    skillName: existing.name,
    refName: fileCheck.fileName,
    refPath,
    shadowedFromProject: target.shadowedFromProject,
    ...(copiedAssets.length > 0 ? { preservedAssets: copiedAssets } : {}),
    message: `Reference '${fileCheck.fileName}' saved into skill '${existing.name}' and hot-reloaded.`,
  };
}

/**
 * Reads a bundled reference file from a registered skill's references/ directory.
 */
export async function readSkillReferenceAsync(skillName: string, refName: string): Promise<any> {
  const fileCheck = validateSafeFileName(refName, ALLOWED_SKILL_REF_EXTS, 'refName');
  if (!fileCheck.ok) {
    return { success: false, error: fileCheck.error };
  }

  skillLoader.ensureFresh();
  const existing = skillLoader.getSkill(skillName) || skillLoader.getSkill(sanitizeSkillName(skillName));
  if (!existing) {
    return { success: false, error: `Skill '${skillName}' not found.` };
  }

  const refPath = path.join(existing.skillDir, 'references', fileCheck.fileName);
  if (!fs.existsSync(refPath)) {
    return {
      success: false,
      skillName: existing.name,
      refName: fileCheck.fileName,
      error: `Reference '${fileCheck.fileName}' not found in skill '${existing.name}'.`,
      availableReferences: existing.references || [],
    };
  }

  return {
    success: true,
    skillName: existing.name,
    refName: fileCheck.fileName,
    refPath,
    content: fs.readFileSync(refPath, 'utf8'),
  };
}

/**
 * Removes a bundled script or reference file from a writable (local/global) skill package.
 */
export async function deleteSkillAssetAsync(
  skillName: string,
  assetType: 'script' | 'reference',
  fileName: string
): Promise<any> {
  if (assetType !== 'script' && assetType !== 'reference') {
    return { success: false, error: "assetType must be 'script' or 'reference'." };
  }

  const allowed = assetType === 'script' ? ALLOWED_SKILL_SCRIPT_EXTS : ALLOWED_SKILL_REF_EXTS;
  const fileCheck = validateSafeFileName(fileName, allowed, 'fileName');
  if (!fileCheck.ok) {
    return { success: false, error: fileCheck.error };
  }

  skillLoader.ensureFresh();
  const existing = skillLoader.getSkill(skillName) || skillLoader.getSkill(sanitizeSkillName(skillName));
  if (!existing) {
    return { success: false, error: `Skill '${skillName}' not found.` };
  }

  if (isInsideProjectSkills(existing.skillDir)) {
    return {
      success: false,
      error: `Cannot delete bundled ${assetType} from read-only built-in project skill '${existing.name}'.`,
    };
  }

  const subdir = assetType === 'script' ? 'scripts' : 'references';
  const targetPath = path.join(existing.skillDir, subdir, fileCheck.fileName);
  if (!fs.existsSync(targetPath)) {
    return {
      success: false,
      error: `${assetType} '${fileCheck.fileName}' not found in skill '${existing.name}'.`,
    };
  }

  fs.unlinkSync(targetPath);
  skillLoader.reload();

  return {
    success: true,
    skillName: existing.name,
    assetType,
    fileName: fileCheck.fileName,
    message: `Removed ${assetType} '${fileCheck.fileName}' from skill '${existing.name}' cleanly.`,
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
 * Hydrates one or more dormant tool namespaces or specific functions (e.g. "web.searchWebAsync")
 * from <available_skill_index> on demand.
 * Returns a compact 1-line status + function list; full schemas are injected solely via <skill_library> (SSOT).
 */
export async function hydrateToolsAsync(names: string[] | string): Promise<any> {
  const requested = Array.isArray(names)
    ? names.map((n) => String(n || '').trim()).filter(Boolean)
    : String(names || '')
        .split(',')
        .map((n) => n.trim())
        .filter(Boolean);

  if (requested.length === 0) {
    return { success: false, error: 'At least one tool namespace or namespace.fn name is required.' };
  }

  const skillbook = getSelfIntrospectionHooks().getToolRegistry?.() || {};
  const hydrated: string[] = [];
  const missing: string[] = [];
  const functionNames: string[] = [];

  for (const rawEntry of requested) {
    const dotIdx = rawEntry.indexOf('.');
    const ns = dotIdx === -1 ? rawEntry : rawEntry.slice(0, dotIdx).trim();
    const fnFilter = dotIdx === -1 ? null : rawEntry.slice(dotIdx + 1).trim();
    const toolMod = ns ? skillbook[ns] : null;

    if (!toolMod || !Array.isArray(toolMod.functions)) {
      missing.push(rawEntry);
      continue;
    }

    if (fnFilter) {
      const matchedFn = toolMod.functions.find((f: any) => f?.name === fnFilter);
      if (!matchedFn) {
        missing.push(rawEntry);
        continue;
      }
      const key = `${ns}.${matchedFn.name}`;
      if (!hydrated.includes(key)) hydrated.push(key);
      if (!functionNames.includes(key)) functionNames.push(key);
    } else {
      if (!hydrated.includes(ns)) hydrated.push(ns);
      for (const f of toolMod.functions) {
        if (!f?.name) continue;
        const key = `${ns}.${f.name}`;
        if (!functionNames.includes(key)) functionNames.push(key);
      }
    }
  }

  return {
    success: hydrated.length > 0,
    hydrated,
    missing,
    functions: functionNames,
    message: hydrated.length > 0
      ? `Hydrated [${hydrated.join(', ')}] -> ${functionNames.join(', ')} (active in <skill_library>).`
      : `Not found: [${requested.join(', ')}].`,
  };
}

export default {
  createSkillAsync,
  updateSkillAsync,
  patchSkillAsync,
  getSkillAsync,
  listSkillsAsync,
  validateSkillAsync,
  hydrateToolsAsync,
  installSkillAsync,
  removeSkillAsync,
  writeSkillScriptAsync,
  writeSkillReferenceAsync,
  readSkillReferenceAsync,
  deleteSkillAssetAsync,
  runSkillScriptAsync,
};
