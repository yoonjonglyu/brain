// guards/path-guard.js
// Enterprise Path Traversal Defense & Workspace Isolation Guard
// Brain Agent Security Protocol v2.0

'use strict';

const path = require('path');
const fs = require('fs');
const logger = require('../log');

class PathSecurityError extends Error {
  constructor(message, attemptedPath, workspaceRoot) {
    super(message);
    this.name = 'PathSecurityError';
    this.attemptedPath = attemptedPath;
    this.workspaceRoot = workspaceRoot;
    this.riskTier = 4;
  }
}

class PathGuard {
  constructor() {
    this.defaultRoot = path.resolve(__dirname, '..');
  }

  /**
   * 기준 워크스페이스 루트 경로 반환
   */
  getWorkspaceRoot() {
    return this.defaultRoot;
  }

  /**
   * 경로 문자열 정규화 및 위험 문자 사전 필터링
   */
  normalizeInputPath(inputPath) {
    if (!inputPath || typeof inputPath !== 'string') {
      return '';
    }

    // 1. 널 바이트(\0) 공격 제거
    let cleaned = inputPath.replace(/\0/g, '');

    // 2. URL 인코딩(%2e%2e, %2f, %5c 등) 디코딩
    try {
      cleaned = decodeURIComponent(cleaned);
    } catch (_) {}

    return cleaned.trim();
  }

  /**
   * 주어진 경로가 워크스페이스 내부의 안전한 경로인지 검증
   * @param {string} targetPath - 검사할 파일/디렉터리 경로
   * @param {string} [customRoot] - 커스텀 워크스페이스 루트 (기본값: 프로젝트 루트)
   * @returns {{ isSafe: boolean, resolvedPath?: string, reason?: string }}
   */
  isPathSafe(targetPath, customRoot = null) {
    const root = customRoot ? path.resolve(customRoot) : this.getWorkspaceRoot();
    const cleaned = this.normalizeInputPath(targetPath);

    if (!cleaned) {
      return { isSafe: false, reason: 'Empty or invalid path provided.' };
    }

    // 절대 경로 또는 상대 경로를 프로젝트 루트 기준으로 완전 resolve
    const resolved = path.resolve(root, cleaned);

    // Windows 환경: 드라이브 레터 검사 (예: E:\brain vs C:\Windows)
    const rootParsed = path.parse(root);
    const resolvedParsed = path.parse(resolved);

    if (rootParsed.root && resolvedParsed.root) {
      if (rootParsed.root.toLowerCase() !== resolvedParsed.root.toLowerCase()) {
        return {
          isSafe: false,
          resolvedPath: resolved,
          reason: `Cross-drive path access forbidden: '${targetPath}' is on drive '${resolvedParsed.root}', expected '${rootParsed.root}'.`,
        };
      }
    }

    // path.relative 계산을 통한 디렉터리 이탈 검증
    // Windows의 대소문자 비구분 파일시스템 고려
    const rootNorm = path.normalize(root).toLowerCase();
    const resolvedNorm = path.normalize(resolved).toLowerCase();

    const rel = path.relative(rootNorm, resolvedNorm);

    // rel이 '..'로 시작하거나, 독립적인 절대 경로이면 상위 탈출
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      return {
        isSafe: false,
        resolvedPath: resolved,
        reason: `Path traversal blocked: '${targetPath}' is outside the authorized workspace root (${root}).`,
      };
    }

    // 심볼릭 링크 / 정션(Junction)을 통한 실제 경로 탈출 검증 (파일/폴더가 이미 존재하는 경우)
    try {
      if (fs.existsSync(resolved)) {
        const real = fs.realpathSync(resolved);
        const realNorm = path.normalize(real).toLowerCase();
        const realRel = path.relative(rootNorm, realNorm);

        if (realRel.startsWith('..') || path.isAbsolute(realRel)) {
          return {
            isSafe: false,
            resolvedPath: resolved,
            reason: `Symlink traversal blocked: Real target of '${targetPath}' (${real}) resolves outside workspace root.`,
          };
        }
      }
    } catch (_) {}

    return {
      isSafe: true,
      resolvedPath: resolved,
    };
  }

  /**
   * 경로가 안전하면 절대 경로를 반환하고, 안전하지 않으면 예외를 던집니다.
   */
  assertSafePath(targetPath, customRoot = null) {
    const check = this.isPathSafe(targetPath, customRoot);
    if (!check.isSafe) {
      const root = customRoot || this.getWorkspaceRoot();
      logger.audit('PATH_TRAVERSAL_BREACH_BLOCKED', {
        attemptedPath: targetPath,
        resolvedPath: check.resolvedPath,
        reason: check.reason,
      });
      throw new PathSecurityError(check.reason, targetPath, root);
    }
    return check.resolvedPath;
  }

  /**
   * 쉘 명령어 내부의 상위 디렉터리 탈출 시도 탐지
   * @param {string} command - 실행하려는 쉘 명령
   * @returns {{ isSafe: boolean, reason?: string }}
   */
  isShellCommandPathSafe(command) {
    if (!command || typeof command !== 'string') {
      return { isSafe: true };
    }

    const cleaned = command.trim();

    // 1. 상위 디렉터리 이동 시도 (cd .., cd ../, cd ..\, chdir .. 등)
    const cdParentRegex = /(^|[;&|`$()]\s*)(cd|chdir|pushd)\s+(\.\.|\.\.[\/\\]|[A-Za-z]:[\\\/]|\/)/i;
    if (cdParentRegex.test(cleaned)) {
      return {
        isSafe: false,
        reason: 'Shell execution blocked: Changing directory outside workspace is prohibited.',
      };
    }

    // 2. 상위 디렉터리 경로 파라미터 전달 (../, ..\, /etc, C:\ 등 노골적인 상위 참조)
    // 예: cat ../secret.txt, type ..\secret.txt, rm ..\something
    const parentRefRegex = /(^|\s|["'=])(\.\.[\/\\]|\.\.$)/;
    if (parentRefRegex.test(cleaned)) {
      return {
        isSafe: false,
        reason: 'Shell execution blocked: Parent directory traversal pattern (..) detected in command arguments.',
      };
    }

    // 3. 시스템 루트 디렉터리 접근 패턴
    const systemRootRegex = /(^|\s|["'=])([A-Za-z]:\\Windows|[A-Za-z]:\\Users|\/etc\/|\/var\/|\/root\/|\/sys\/|\/proc\/)/i;
    if (systemRootRegex.test(cleaned)) {
      return {
        isSafe: false,
        reason: 'Shell execution blocked: Access to system directory is strictly prohibited.',
      };
    }

    return { isSafe: true };
  }

  /**
   * 도구 호출 인자(args) 내 모든 경로 필드 검사
   * @param {string} skill - 스킬 이름
   * @param {string} skillName - 함수 이름
   * @param {Object} args - 인자 맵
   * @returns {{ isSafe: boolean, reason?: string, offendingKey?: string, offendingValue?: string }}
   */
  validateToolArgs(skill, skillName, args) {
    if (!args || typeof args !== 'object') {
      return { isSafe: true };
    }

    // 경로 파라미터로 식별되는 키 이름 목록
    const pathKeyPatterns = [
      'filepath', 'dirpath', 'path', 'targetpath', 'file', 'dir',
      'searchpath', 'source', 'destination', 'src', 'dest', 'cwd', 'outputpath'
    ];

    for (const [key, value] of Object.entries(args)) {
      const lowerKey = key.toLowerCase();
      const isPathKey = pathKeyPatterns.some(p => lowerKey === p || lowerKey.endsWith(p));

      if (isPathKey && typeof value === 'string' && value.trim()) {
        const check = this.isPathSafe(value);
        if (!check.isSafe) {
          return {
            isSafe: false,
            reason: `[${skill}.${skillName}] ${check.reason}`,
            offendingKey: key,
            offendingValue: value,
          };
        }
      }
    }

    return { isSafe: true };
  }
}

const pathGuard = new PathGuard();
pathGuard.PathSecurityError = PathSecurityError;

module.exports = pathGuard;
