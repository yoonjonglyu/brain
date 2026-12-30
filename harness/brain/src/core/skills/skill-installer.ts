// core/skill-installer.ts
// Antigravity & Claude Code compatible standard Skill package downloader and installer
// Supported sources: HTTP(S) Raw SKILL.md, GitHub Blob/Tree URLs, local paths
// Supported scopes: local, global (~/.brain/skills), project (skills/)

import fs from 'fs';
import path from 'path';
import os from 'os';
import http from 'http';
import https from 'https';
import { URL } from 'url';
import skillLoader from './skill-loader.js';
import logger from '../../infra/log/index.js';
import PATHS from '../../infra/paths.js';
import pathGuard from '../../guards/path-guard.js';
import { assertSafePublicUrl, createSsrfSafeLookup } from '../../guards/ssrf-guard.js';
import type { StandardSkillMetadata } from 'types';

export type SkillScope = 'local' | 'global' | 'project';

export interface InstallOptions {
  scope?: SkillScope;
  name?: string | null;
  overwrite?: boolean;
}

export interface InstallResult {
  success: boolean;
  skillName: string;
  targetDir: string;
  filePath: string;
  metadata: StandardSkillMetadata;
  scope: string;
}

export interface UninstallOptions {
  scope?: SkillScope | 'all';
}

export interface UninstallResult {
  success: boolean;
  removed: string[];
  message?: string;
}

export interface ValidateSkillResult {
  valid: boolean;
  metadata: StandardSkillMetadata;
  body: string;
  error?: string;
}

export class SkillInstaller {
  public targetScopes: Record<SkillScope, string>;

  constructor() {
    this.targetScopes = {
      local: PATHS.skills.local,
      project: PATHS.skills.project,
      global: PATHS.skills.global,
    };
  }

  /**
   * Normalize GitHub web URL to a Raw download URL
   */
  normalizeUrl(source: string): string {
    if (!source || typeof source !== 'string') return '';
    let normalized = source.trim();

    // 1. github:owner/repo/path shorthand
    if (normalized.startsWith('github:')) {
      const rest = normalized.replace(/^github:/, '');
      const parts = rest.split('/');
      if (parts.length >= 2) {
        const owner = parts[0];
        const repo = parts[1];
        const subPath = parts.slice(2).join('/');
        const filePath = subPath.endsWith('.md') ? subPath : (subPath ? `${subPath}/SKILL.md` : 'SKILL.md');
        return `https://raw.githubusercontent.com/${owner}/${repo}/main/${filePath}`;
      }
    }

    // 2. https://github.com/{owner}/{repo}/blob/{branch}/{path}
    const blobMatch = normalized.match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/([^/]+)\/(.+)$/i);
    if (blobMatch) {
      const [_, owner, repo, branch, filePath] = blobMatch;
      return `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${filePath}`;
    }

    // 3. https://github.com/{owner}/{repo}/tree/{branch}/{path} (auto-infer SKILL.md for a single skill folder)
    const treeMatch = normalized.match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/tree\/([^/]+)\/(.+)$/i);
    if (treeMatch) {
      const [_, owner, repo, branch, folderPath] = treeMatch;
      const cleanPath = folderPath.replace(/\/+$/, '');
      return `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${cleanPath}/SKILL.md`;
    }

    return normalized;
  }

  /**
   * Download text data from an HTTP(S) URL (supports up to 5 redirects)
   */
  async fetchContent(targetUrl: string, redirectCount: number = 0): Promise<string> {
    if (redirectCount > 5) {
      throw new Error('Too many redirects while downloading skill.');
    }

    const parsedUrl = await assertSafePublicUrl(targetUrl);
    const maxBytes = 2 * 1024 * 1024; // 2MB SKILL.md cap

    return new Promise((resolve, reject) => {
      const client = parsedUrl.protocol === 'http:' ? http : https;
      const options = {
        lookup: createSsrfSafeLookup(),
        headers: {
          'User-Agent': 'Brain-Skill-Installer/1.0 (Antigravity-Compatible)',
          'Accept': 'text/plain, text/markdown, */*',
        },
      };

      const req = client.get(targetUrl, options, (res) => {
        // Redirects (301, 302, 303, 307, 308)
        if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          const nextUrl = new URL(res.headers.location, targetUrl).toString();
          res.resume();
          return resolve(this.fetchContent(nextUrl, redirectCount + 1));
        }

        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error(`HTTP error ${res.statusCode} while fetching: ${targetUrl}`));
        }

        res.setEncoding('utf8');
        let data = '';
        res.on('data', (chunk) => {
          data += chunk;
          if (Buffer.byteLength(data, 'utf8') > maxBytes) {
            req.destroy(new Error(`Skill content exceeds ${maxBytes} bytes limit.`));
          }
        });
        res.on('end', () => resolve(data));
      });

      req.on('error', (err) => reject(new Error(`Network error: ${err.message}`)));
      req.setTimeout(15000, () => {
        req.destroy(new Error('Download timeout (15s)'));
      });
    });
  }

  /**
   * Validate skill markdown content
   */
  validateSkill(content: string): ValidateSkillResult {
    if (!content || typeof content !== 'string' || content.trim().length === 0) {
      return { valid: false, metadata: {}, body: '', error: 'Skill content is empty.' };
    }

    const { metadata, body } = skillLoader.parseSkillMarkdown(content);

    if (!content.trim().startsWith('---') || Object.keys(metadata).length === 0) {
      return {
        valid: false,
        metadata: {},
        body,
        error: 'Standard YAML Frontmatter (starting with ---) is missing or invalid.',
      };
    }

    return { valid: true, metadata, body };
  }

  /**
   * Validate and normalize skill name against path traversal and illegal characters
   */
  sanitizeSkillName(rawName: string): string {
    const normalized = String(rawName || '').toLowerCase().trim();
    if (
      !normalized ||
      normalized.includes('..') ||
      normalized.includes('/') ||
      normalized.includes('\\') ||
      normalized.includes('\0') ||
      !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(normalized)
    ) {
      throw new Error(`Invalid skill name "${rawName}": path traversal or illegal characters are not allowed.`);
    }
    return normalized;
  }

  private assertContainedInBase(baseDir: string, targetDir: string, skillName: string): void {
    const rel = path.relative(path.resolve(baseDir), path.resolve(targetDir));
    if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
      throw new Error(`Security violation: resolved path for skill "${skillName}" escapes scope directory.`);
    }
  }

  /**
   * Download and install a skill
   */
  async install(source: string, options: InstallOptions = {}): Promise<InstallResult> {
    const scope: SkillScope = options.scope && this.targetScopes[options.scope] ? options.scope : 'local';
    const baseTargetDir = this.targetScopes[scope];
    const overwrite = options.overwrite !== false;

    let rawMarkdown = '';
    let localSourcePath: string | null = null;

    // 1. Check if source is a local filesystem path
    if (fs.existsSync(source)) {
      const safeSource = pathGuard.assertPathSafe(source);
      localSourcePath = safeSource;
      const stat = fs.statSync(safeSource);
      if (stat.isDirectory()) {
        const candidate = path.join(safeSource, 'SKILL.md');
        pathGuard.assertPathSafe(candidate);
        if (fs.existsSync(candidate)) {
          rawMarkdown = fs.readFileSync(candidate, 'utf8');
        } else {
          throw new Error(`SKILL.md does not exist in local directory: ${source}`);
        }
      } else {
        rawMarkdown = fs.readFileSync(safeSource, 'utf8');
      }
    } else {
      // 2. Handle remote URL
      const downloadUrl = this.normalizeUrl(source);
      if (!downloadUrl.startsWith('http://') && !downloadUrl.startsWith('https://')) {
        throw new Error(`Unsupported skill source format: ${source}`);
      }

      logger.info(`[SkillInstaller] Downloading skill from: ${downloadUrl}`);
      rawMarkdown = await this.fetchContent(downloadUrl);
    }

    // 3. Standard format validation
    const validation = this.validateSkill(rawMarkdown);
    if (!validation.valid) {
      throw new Error(`Skill standard validation failed: ${validation.error}`);
    }

    // 4. Resolve skill name and validate path traversal
    let rawSkillName = options.name || validation.metadata.name;
    if (!rawSkillName) {
      // Fallback extraction from URL or path
      const base = path.basename(source).replace(/\.md$/i, '').replace(/[^a-z0-9_-]/gi, '-');
      rawSkillName = (base && base !== 'SKILL') ? base : 'custom-skill';
    }
    const skillName = this.sanitizeSkillName(rawSkillName);

    // 5. Create directory and save file (prevent scope escape)
    const destDir = path.join(baseTargetDir, skillName);
    this.assertContainedInBase(baseTargetDir, destDir, skillName);
    const destFile = path.join(destDir, 'SKILL.md');

    if (fs.existsSync(destFile) && !overwrite) {
      throw new Error(`Skill '${skillName}' already exists (${destFile}). overwrite: false`);
    }

    fs.mkdirSync(baseTargetDir, { recursive: true });
    const stageToken = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const stagingDir = path.join(baseTargetDir, `.staging-${skillName}-${stageToken}`);
    const backupDir = path.join(baseTargetDir, `.backup-${skillName}-${stageToken}`);
    this.assertContainedInBase(baseTargetDir, stagingDir, skillName);
    this.assertContainedInBase(baseTargetDir, backupDir, skillName);

    const stagedFiles: string[] = ['SKILL.md'];
    try {
      fs.mkdirSync(stagingDir, { recursive: true });
      fs.writeFileSync(path.join(stagingDir, 'SKILL.md'), rawMarkdown, 'utf8');

      // For local directory sources, copy all auxiliary assets into staging first; fail atomically on any copy error
      if (localSourcePath && fs.statSync(localSourcePath).isDirectory()) {
        const entries = fs.readdirSync(localSourcePath, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.name === 'SKILL.md' || entry.name === '.install-manifest.json') continue;
          const srcEntry = path.join(localSourcePath, entry.name);
          const dstEntry = path.join(stagingDir, entry.name);
          this.assertContainedInBase(stagingDir, dstEntry, skillName);
          fs.cpSync(srcEntry, dstEntry, { recursive: true, force: true });
          if (!fs.existsSync(dstEntry)) {
            throw new Error(`Auxiliary asset verification failed for '${entry.name}'`);
          }
          stagedFiles.push(entry.name);
        }
      }

      fs.writeFileSync(
        path.join(stagingDir, '.install-manifest.json'),
        JSON.stringify(
          {
            skillName,
            source,
            sourceType: localSourcePath ? 'local' : 'remote',
            files: stagedFiles,
            reviewStatus: 'unreviewed',
            installedAt: new Date().toISOString(),
          },
          null,
          2
        ),
        'utf8'
      );
    } catch (stageErr: any) {
      try {
        if (fs.existsSync(stagingDir)) fs.rmSync(stagingDir, { recursive: true, force: true });
      } catch {}
      throw new Error(`Skill staging failed for '${skillName}': ${stageErr?.message || stageErr}`);
    }

    // 6. Atomic generation swap with rollback on swap or reload failure
    let movedPrevious = false;
    try {
      if (fs.existsSync(destDir)) {
        fs.renameSync(destDir, backupDir);
        movedPrevious = true;
      }
      fs.renameSync(stagingDir, destDir);
      skillLoader.reload();
    } catch (swapErr: any) {
      try {
        if (fs.existsSync(destDir)) fs.rmSync(destDir, { recursive: true, force: true });
      } catch {}
      try {
        if (fs.existsSync(stagingDir)) fs.rmSync(stagingDir, { recursive: true, force: true });
      } catch {}
      if (movedPrevious && fs.existsSync(backupDir)) {
        try {
          fs.renameSync(backupDir, destDir);
          skillLoader.reload();
        } catch (restoreErr: any) {
          logger.error(`[SkillInstaller] Failed to restore previous generation for '${skillName}': ${restoreErr?.message || restoreErr}`);
        }
      }
      throw new Error(`Skill installation aborted and rolled back for '${skillName}': ${swapErr?.message || swapErr}`);
    }

    if (movedPrevious && fs.existsSync(backupDir)) {
      try {
        fs.rmSync(backupDir, { recursive: true, force: true });
      } catch {}
    }

    logger.info(`[SkillInstaller] Successfully installed skill '${skillName}' to ${destFile} (scope: ${scope})`);

    return {
      success: true,
      skillName,
      targetDir: destDir,
      filePath: destFile,
      metadata: validation.metadata,
      scope,
    };
  }

  /**
   * Uninstall a skill
   */
  uninstall(skillName: string, options: UninstallOptions = {}): UninstallResult {
    if (!skillName) throw new Error('Please specify the name of the skill to uninstall.');
    const targetName = this.sanitizeSkillName(skillName);
    const scopesToCheck: SkillScope[] = options.scope === 'all'
      ? ['local', 'global', 'project']
      : [options.scope && this.targetScopes[options.scope as SkillScope] ? (options.scope as SkillScope) : 'local'];

    const removed: string[] = [];

    for (const sc of scopesToCheck) {
      const baseDir = this.targetScopes[sc];
      const skillDir = path.join(baseDir, targetName);
      this.assertContainedInBase(baseDir, skillDir, targetName);
      if (fs.existsSync(skillDir)) {
        fs.rmSync(skillDir, { recursive: true, force: true });
        removed.push(`${sc}:${skillDir}`);
      }
    }

    if (removed.length > 0) {
      skillLoader.reload();
      return { success: true, removed };
    } else {
      return { success: false, removed: [], message: `Skill '${targetName}' not found.` };
    }
  }
}

const skillInstaller = new SkillInstaller();
export default skillInstaller;
