// src/guards/integrity-lock.ts
// Layer-2 Harness Integrity Lockfile: SHA-256 digests of core config, skills, and local plugins
// plus non-blocking scanner for dangerous repo-level auto-exec configs (.vscode/tasks.json, .claude/settings.json, .mcp.json).
// Imports only node stdlib + infra/paths + infra/fs-utils (zero upward imports).

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import PATHS from '../infra/paths.js';
import { ensureDir, writeTextAtomic } from '../infra/fs-utils.js';

export interface IntegrityLockfile {
  version: 1;
  generatedAt: string;
  entries: Record<string, string>;
}

export interface WorkspaceConfigWarning {
  file: string;
  severity: 'warn' | 'high';
  reason: string;
}

export interface IntegrityVerifyReport {
  lockfilePath: string;
  lockfileExists: boolean;
  ok: boolean;
  matchedCount: number;
  modified: Array<{ key: string; expected: string; actual: string }>;
  missing: string[];
  added: string[];
  workspaceWarnings: WorkspaceConfigWarning[];
}

export interface IntegrityOptions {
  lockfilePath?: string;
  packageRoot?: string;
  skillsDirs?: string[];
  pluginsDir?: string;
  workspaceRoot?: string;
}

const CORE_CONFIG_FILES = [
  'config/harness-policy.json',
  'config/rsi-boundary.json',
  'config/models.json',
  'config/methodology-rules.json',
];

const REPO_AUTOEXEC_CHECKS: Array<{
  relPath: string;
  severity: 'warn' | 'high';
  inspect: (content: string) => string | null;
}> = [
  {
    relPath: '.vscode/tasks.json',
    severity: 'high',
    inspect: (content) =>
      /runOn["']?\s*:\s*["']?folderOpen/i.test(content)
        ? 'Contains runOn: folderOpen auto-execution task.'
        : 'Workspace VS Code tasks configuration present — review before trusting.',
  },
  {
    relPath: '.claude/settings.json',
    severity: 'high',
    inspect: (content) =>
      /"hooks"|"permissions"|"allow"\s*:/i.test(content)
        ? 'Contains repo-level agent hooks or permission overrides.'
        : 'Repo-level .claude/settings.json present — review before trusting.',
  },
  {
    relPath: '.claude/settings.local.json',
    severity: 'warn',
    inspect: () => 'Repo-level .claude/settings.local.json present — verify no unexpected hooks.',
  },
  {
    relPath: '.cursor/mcp.json',
    severity: 'high',
    inspect: () => 'Repo-level MCP server definition (.cursor/mcp.json) present — verify server commands.',
  },
  {
    relPath: '.mcp.json',
    severity: 'high',
    inspect: () => 'Repo-level MCP server definition (.mcp.json) present — verify server commands.',
  },
];

function sha256File(filePath: string): string {
  const buf = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function normKey(kind: string, rel: string): string {
  return `${kind}:${rel.replace(/\\/g, '/')}`;
}

export function resolveIntegrityLockfilePath(customPath?: string): string {
  return customPath ? path.resolve(customPath) : path.join(PATHS.data, 'harness-integrity.lock.json');
}

export function scanWorkspaceAutoExecConfigs(workspaceRoot?: string): WorkspaceConfigWarning[] {
  const root = workspaceRoot ? path.resolve(workspaceRoot) : '';
  if (!root || !fs.existsSync(root)) return [];
  const warnings: WorkspaceConfigWarning[] = [];
  for (const check of REPO_AUTOEXEC_CHECKS) {
    const fullPath = path.join(root, check.relPath);
    if (!fs.existsSync(fullPath)) continue;
    try {
      const content = fs.readFileSync(fullPath, 'utf8');
      const reason = check.inspect(content);
      if (reason) {
        warnings.push({ file: check.relPath, severity: check.severity, reason });
      }
    } catch {
      warnings.push({
        file: check.relPath,
        severity: check.severity,
        reason: 'Config file exists but could not be read for inspection.',
      });
    }
  }
  return warnings;
}

export function snapshotHarnessIntegrity(options: IntegrityOptions = {}): IntegrityLockfile {
  const pkgRoot = options.packageRoot ? path.resolve(options.packageRoot) : PATHS.packageRoot;
  const skillsDirs = options.skillsDirs || [PATHS.skills.project, PATHS.skills.local];
  const pluginsDir = options.pluginsDir ? path.resolve(options.pluginsDir) : path.join(PATHS.userHome, 'plugins');
  const entries: Record<string, string> = {};

  for (const rel of CORE_CONFIG_FILES) {
    const fullPath = path.join(pkgRoot, rel);
    if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
      entries[normKey('config', rel)] = sha256File(fullPath);
    }
  }

  for (let i = 0; i < skillsDirs.length; i++) {
    const dir = skillsDirs[i];
    if (!dir || !fs.existsSync(dir)) continue;
    const scope = i === 0 && dir === PATHS.skills.project ? 'skill-pkg' : 'skill-local';
    let subDirs: fs.Dirent[] = [];
    try {
      subDirs = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of subDirs) {
      if (!ent.isDirectory()) continue;
      const skillMd = path.join(dir, ent.name, 'SKILL.md');
      if (fs.existsSync(skillMd) && fs.statSync(skillMd).isFile()) {
        entries[normKey(scope, `${ent.name}/SKILL.md`)] = sha256File(skillMd);
      }
    }
  }

  if (pluginsDir && fs.existsSync(pluginsDir)) {
    let subDirs: fs.Dirent[] = [];
    try {
      subDirs = fs.readdirSync(pluginsDir, { withFileTypes: true });
    } catch {
      subDirs = [];
    }
    for (const ent of subDirs) {
      if (!ent.isDirectory()) continue;
      for (const fname of ['plugin.json', 'skill.json', 'index.ts', 'index.js', 'index.mjs']) {
        const fpath = path.join(pluginsDir, ent.name, fname);
        if (fs.existsSync(fpath) && fs.statSync(fpath).isFile()) {
          entries[normKey('plugin', `${ent.name}/${fname}`)] = sha256File(fpath);
        }
      }
    }
  }

  const sortedEntries: Record<string, string> = {};
  for (const key of Object.keys(entries).sort()) {
    sortedEntries[key] = entries[key];
  }

  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    entries: sortedEntries,
  };
}

export function writeIntegrityLockfile(options: IntegrityOptions = {}): {
  lockfilePath: string;
  lockfile: IntegrityLockfile;
} {
  const lockfilePath = resolveIntegrityLockfilePath(options.lockfilePath);
  const lockfile = snapshotHarnessIntegrity(options);
  ensureDir(path.dirname(lockfilePath));
  writeTextAtomic(lockfilePath, JSON.stringify(lockfile, null, 2) + '\n');
  return { lockfilePath, lockfile };
}

export function verifyHarnessIntegrity(options: IntegrityOptions = {}): IntegrityVerifyReport {
  const lockfilePath = resolveIntegrityLockfilePath(options.lockfilePath);
  const workspaceWarnings = scanWorkspaceAutoExecConfigs(options.workspaceRoot);

  if (!fs.existsSync(lockfilePath)) {
    return {
      lockfilePath,
      lockfileExists: false,
      ok: false,
      matchedCount: 0,
      modified: [],
      missing: [],
      added: [],
      workspaceWarnings,
    };
  }

  const expected = JSON.parse(fs.readFileSync(lockfilePath, 'utf8')) as IntegrityLockfile;
  const expectedEntries = expected?.entries || {};
  const current = snapshotHarnessIntegrity(options).entries;

  const modified: Array<{ key: string; expected: string; actual: string }> = [];
  const missing: string[] = [];
  const added: string[] = [];
  let matchedCount = 0;

  for (const [key, expHash] of Object.entries(expectedEntries)) {
    if (!(key in current)) {
      missing.push(key);
    } else if (current[key] !== expHash) {
      modified.push({ key, expected: expHash, actual: current[key] });
    } else {
      matchedCount++;
    }
  }
  for (const key of Object.keys(current)) {
    if (!(key in expectedEntries)) {
      added.push(key);
    }
  }

  return {
    lockfilePath,
    lockfileExists: true,
    ok: modified.length === 0 && missing.length === 0 && added.length === 0,
    matchedCount,
    modified,
    missing,
    added,
    workspaceWarnings,
  };
}

export function verifyPluginDirIntegrity(pluginDir: string, lockfilePath?: string): {
  ok: boolean;
  reason?: string;
} {
  const resolvedLock = resolveIntegrityLockfilePath(lockfilePath);
  if (!fs.existsSync(resolvedLock)) {
    return { ok: false, reason: `Integrity lockfile not found at ${resolvedLock}. Run '/doctor --lock-integrity'.` };
  }
  const lock = JSON.parse(fs.readFileSync(resolvedLock, 'utf8')) as IntegrityLockfile;
  const pluginName = path.basename(path.resolve(pluginDir));
  const candidates = ['plugin.json', 'skill.json', 'index.ts', 'index.js', 'index.mjs'];
  for (const fname of candidates) {
    const fpath = path.join(pluginDir, fname);
    if (!fs.existsSync(fpath)) continue;
    const key = normKey('plugin', `${pluginName}/${fname}`);
    const expected = lock?.entries?.[key];
    if (!expected) {
      return { ok: false, reason: `Plugin file '${key}' is not recorded in integrity lockfile.` };
    }
    const actual = sha256File(fpath);
    if (actual !== expected) {
      return { ok: false, reason: `Plugin file '${key}' SHA-256 mismatch (expected ${expected.slice(0, 12)}, got ${actual.slice(0, 12)}).` };
    }
  }
  return { ok: true };
}

export function formatIntegrityReport(report: IntegrityVerifyReport): string {
  const lines: string[] = [];
  if (!report.lockfileExists) {
    lines.push(`⚠️ Integrity Lockfile missing: ${report.lockfilePath}`);
    lines.push(`   Run '/doctor --lock-integrity' to record current config/skill/plugin SHA-256 digests.`);
  } else if (report.ok) {
    lines.push(`✅ Harness Integrity OK (${report.matchedCount} file(s) match ${report.lockfilePath})`);
  } else {
    lines.push(`❌ Harness Integrity MISMATCH (${report.matchedCount} matched, ${report.modified.length} modified, ${report.missing.length} missing, ${report.added.length} added)`);
    for (const m of report.modified) {
      lines.push(`  • MODIFIED ${m.key}: ${m.expected.slice(0, 12)} -> ${m.actual.slice(0, 12)}`);
    }
    for (const k of report.missing) {
      lines.push(`  • MISSING  ${k}`);
    }
    for (const k of report.added) {
      lines.push(`  • ADDED    ${k}`);
    }
  }
  if (report.workspaceWarnings.length > 0) {
    lines.push(`⚠️ Repo Auto-Exec Config Warnings (${report.workspaceWarnings.length}):`);
    for (const w of report.workspaceWarnings) {
      lines.push(`  • [${w.severity.toUpperCase()}] ${w.file}: ${w.reason}`);
    }
  }
  return lines.join('\n');
}
