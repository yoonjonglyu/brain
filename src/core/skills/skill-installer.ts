// core/skill-installer.ts
// Antigravity & Claude Code 호환 표준 Skill 패키지 다운로더 및 인스톨러
// 지원 소스: HTTP(S) Raw SKILL.md, GitHub Blob/Tree URL, 로컬 경로
// 지원 스코프: local (.brain/skills), global (~/.brain/skills), project (skills/)

import fs from 'fs';
import path from 'path';
import os from 'os';
import http from 'http';
import https from 'https';
import { URL } from 'url';
import skillLoader from './skill-loader';
import logger from '../../infra/log';
import PATHS from '../../infra/paths';
import pathGuard from '../../guards/path-guard';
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
   * GitHub 웹 URL을 Raw 다운로드 URL로 정규화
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

    // 3. https://github.com/{owner}/{repo}/tree/{branch}/{path} (단일 스킬 폴더인 경우 SKILL.md 자동 추론)
    const treeMatch = normalized.match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/tree\/([^/]+)\/(.+)$/i);
    if (treeMatch) {
      const [_, owner, repo, branch, folderPath] = treeMatch;
      const cleanPath = folderPath.replace(/\/+$/, '');
      return `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${cleanPath}/SKILL.md`;
    }

    return normalized;
  }

  /**
   * HTTP(S) URL로부터 텍스트 데이터 다운로드 (최대 5회 리다이렉트 지원)
   */
  async fetchContent(targetUrl: string, redirectCount: number = 0): Promise<string> {
    if (redirectCount > 5) {
      throw new Error('Too many redirects while downloading skill.');
    }

    return new Promise((resolve, reject) => {
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(targetUrl);
      } catch (e: any) {
        return reject(new Error(`Invalid URL: ${targetUrl}`));
      }

      const client = parsedUrl.protocol === 'http:' ? http : https;
      const options = {
        headers: {
          'User-Agent': 'Brain-Skill-Installer/1.0 (Antigravity-Compatible)',
          'Accept': 'text/plain, text/markdown, */*',
        },
      };

      const req = client.get(targetUrl, options, (res) => {
        // 리다이렉트 (301, 302, 303, 307, 308)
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
        res.on('data', (chunk) => { data += chunk; });
        res.on('end', () => resolve(data));
      });

      req.on('error', (err) => reject(new Error(`Network error: ${err.message}`)));
      req.setTimeout(15000, () => {
        req.destroy(new Error('Download timeout (15s)'));
      });
    });
  }

  /**
   * 스킬 마크다운 내용 검증
   */
  validateSkill(content: string): ValidateSkillResult {
    if (!content || typeof content !== 'string' || content.trim().length === 0) {
      return { valid: false, metadata: {}, body: '', error: '스킬 내용이 비어 있습니다.' };
    }

    const { metadata, body } = skillLoader.parseSkillMarkdown(content);

    if (!content.trim().startsWith('---') || Object.keys(metadata).length === 0) {
      return {
        valid: false,
        metadata: {},
        body,
        error: '표준 YAML Frontmatter(--- 시작)가 누락되었거나 유효하지 않습니다.',
      };
    }

    return { valid: true, metadata, body };
  }

  /**
   * 스킬 이름 경로 순회(Path Traversal) 및 불법 문자 검증/정규화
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
   * 스킬 다운로드 및 설치
   */
  async install(source: string, options: InstallOptions = {}): Promise<InstallResult> {
    const scope: SkillScope = options.scope && this.targetScopes[options.scope] ? options.scope : 'local';
    const baseTargetDir = this.targetScopes[scope];
    const overwrite = options.overwrite !== false;

    let rawMarkdown = '';
    let localSourcePath: string | null = null;

    // 1. 소스가 로컬 파일 시스템 경로인지 확인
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
          throw new Error(`로컬 디렉터리에 SKILL.md가 존재하지 않습니다: ${source}`);
        }
      } else {
        rawMarkdown = fs.readFileSync(safeSource, 'utf8');
      }
    } else {
      // 2. 원격 URL 처리
      const downloadUrl = this.normalizeUrl(source);
      if (!downloadUrl.startsWith('http://') && !downloadUrl.startsWith('https://')) {
        throw new Error(`지원하지 않는 스킬 소스 형식입니다: ${source}`);
      }

      logger.info(`[SkillInstaller] Downloading skill from: ${downloadUrl}`);
      rawMarkdown = await this.fetchContent(downloadUrl);
    }

    // 3. 표준 포맷 검증
    const validation = this.validateSkill(rawMarkdown);
    if (!validation.valid) {
      throw new Error(`스킬 표준 검증 실패: ${validation.error}`);
    }

    // 4. 스킬 이름 결정 및 경로 순회 검증
    let rawSkillName = options.name || validation.metadata.name;
    if (!rawSkillName) {
      // URL 또는 경로에서 fallback 추출
      const base = path.basename(source).replace(/\.md$/i, '').replace(/[^a-z0-9_-]/gi, '-');
      rawSkillName = (base && base !== 'SKILL') ? base : 'custom-skill';
    }
    const skillName = this.sanitizeSkillName(rawSkillName);

    // 5. 디렉터리 생성 및 파일 저장 (스코프 탈출 방지)
    const destDir = path.join(baseTargetDir, skillName);
    this.assertContainedInBase(baseTargetDir, destDir, skillName);
    const destFile = path.join(destDir, 'SKILL.md');

    if (fs.existsSync(destFile) && !overwrite) {
      throw new Error(`스킬 '${skillName}'이(가) 이미 존재합니다 (${destFile}). overwrite: false`);
    }

    fs.mkdirSync(destDir, { recursive: true });
    fs.writeFileSync(destFile, rawMarkdown, 'utf8');

    // 로컬 디렉터리 소스인 경우 보조 자산(scripts, templates, references 등)도 함께 복사
    if (localSourcePath && fs.statSync(localSourcePath).isDirectory()) {
      try {
        const entries = fs.readdirSync(localSourcePath, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.name === 'SKILL.md') continue;
          const srcEntry = path.join(localSourcePath, entry.name);
          const dstEntry = path.join(destDir, entry.name);
          this.assertContainedInBase(destDir, dstEntry, skillName);
          fs.cpSync(srcEntry, dstEntry, { recursive: true, force: true });
        }
      } catch (copyErr: any) {
        logger.warn(`[SkillInstaller] Warning copying auxiliary assets for ${skillName}: ${copyErr.message}`);
      }
    }

    // 6. 핫 리로드 실행
    skillLoader.reload();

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
   * 스킬 삭제 (Uninstall)
   */
  uninstall(skillName: string, options: UninstallOptions = {}): UninstallResult {
    if (!skillName) throw new Error('삭제할 스킬 이름을 지정해주세요.');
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
      return { success: false, removed: [], message: `스킬 '${targetName}'을(를) 찾을 수 없습니다.` };
    }
  }
}

const skillInstaller = new SkillInstaller();
export default skillInstaller;
module.exports = skillInstaller;

