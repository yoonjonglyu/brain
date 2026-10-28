// guards/path-guard.js
// Enterprise OS System Directory & Critical Resource Protection Guard
// Brain Agent Security Protocol v2.0

'use strict';

const path = require('path');
const fs = require('fs');
const logger = require('../log');

class PathSecurityError extends Error {
  constructor(message, attemptedPath, category = 'SYSTEM_PROTECTION') {
    super(message);
    this.name = 'PathSecurityError';
    this.attemptedPath = attemptedPath;
    this.category = category;
    this.riskTier = 4;
  }
}

class PathGuard {
  constructor() {
    this.defaultRoot = path.resolve(__dirname, '..');
    this.systemFolders = this._buildSystemFolderList();
  }

  /**
   * OS 시스템 폴더 및 민감 자격증명 디렉터리 목록 구성
   */
  _buildSystemFolderList() {
    const list = [];
    const isWindows = process.platform === 'win32';

    if (isWindows) {
      // 1. Windows OS 핵심 디렉터리
      const systemRoot = process.env.SystemRoot || process.env.windir || 'C:\\Windows';
      const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
      const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
      const programData = process.env.ProgramData || 'C:\\ProgramData';

      list.push(
        systemRoot.toLowerCase(),
        programFiles.toLowerCase(),
        programFilesX86.toLowerCase(),
        programData.toLowerCase()
      );
    }

    // 2. POSIX / 공통 시스템 루트
    list.push(
      '/etc',
      '/boot',
      '/sys',
      '/proc',
      '/dev',
      '/root',
      '/usr/bin',
      '/usr/sbin',
      '/sbin',
      '/bin',
      '/var/run'
    );

    return list;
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
   * 주어진 경로가 OS 시스템 폴더 또는 민감 자격증명 영역에 속하는지 정밀 검사
   * @param {string} fullPath - 완전한 절대 경로
   * @returns {{ isSystem: boolean, reason?: string }}
   */
  isSystemDirectory(fullPath) {
    if (!fullPath || typeof fullPath !== 'string') {
      return { isSystem: false };
    }

    const norm = path.normalize(fullPath).toLowerCase();

    // 1. OS 시스템 폴더 서브트리 매칭
    for (const sysFolder of this.systemFolders) {
      const sysNorm = path.normalize(sysFolder).toLowerCase();
      // 정확한 일치 또는 하위 디렉터리인지 검사
      if (norm === sysNorm || norm.startsWith(sysNorm + path.sep)) {
        return {
          isSystem: true,
          reason: `Access to OS system directory is strictly prohibited: [${fullPath}] is inside protected system folder [${sysFolder}].`,
        };
      }
    }

    // 2. 임의의 드라이브에 위치한 Windows/System32/Recovery/Volume Information 검사 (예: D:\Windows, D:\$Recycle.Bin)
    const dangerousPatternRegex = /^[A-Za-z]:[\\/](windows|winnt|\$recycle\.bin|system volume information|recovery|boot)($|[\\/])/i;
    if (dangerousPatternRegex.test(fullPath)) {
      return {
        isSystem: true,
        reason: `Access to critical drive root system folder is prohibited: [${fullPath}].`,
      };
    }

    // 3. 민감한 자격 증명 및 시크릿 볼트 디렉터리 보호 (.ssh, .aws, .gnupg, .kube, credentials)
    const credentialPatternRegex = /[\\/](\.ssh|\.aws|\.gnupg|\.kube|\.azure|\.config[\\/]gcloud)($|[\\/])/i;
    if (credentialPatternRegex.test(fullPath)) {
      return {
        isSystem: true,
        reason: `Access to sensitive user credential directory is prohibited: [${fullPath}].`,
      };
    }

    // 4. 시스템 부팅/스왑 핵심 파일 보호
    const baseName = path.basename(norm);
    const criticalSystemFiles = ['bootmgr', 'pagefile.sys', 'hiberfil.sys', 'swapfile.sys', 'ntldr'];
    if (criticalSystemFiles.includes(baseName)) {
      return {
        isSystem: true,
        reason: `Access to critical system file [${baseName}] is prohibited.`,
      };
    }

    return { isSystem: false };
  }

  /**
   * 주어진 경로가 작업하기에 안전한지 검증 (시스템 폴더 차단 중심)
   * - 다른 작업 드라이브(C:, D:, E: 등)는 시스템 폴더가 아닌 한 자유롭게 허용
   * - Windows, Program Files, System32, /etc 등 시스템 폴더는 전면 차단
   * @param {string} targetPath - 검사할 파일/디렉터리 경로
   * @param {string} [customBase] - 기준 디렉터리 (기본값: 프로젝트 루트)
   * @returns {{ isSafe: boolean, resolvedPath?: string, reason?: string }}
   */
  isPathSafe(targetPath, customBase = null) {
    const base = customBase ? path.resolve(customBase) : this.getWorkspaceRoot();
    const cleaned = this.normalizeInputPath(targetPath);

    if (!cleaned) {
      return { isSafe: false, reason: 'Empty or invalid path provided.' };
    }

    // 상대 경로 또는 절대 경로를 기준 경로와 결합하여 완전한 절대 경로 도출
    const resolved = path.isAbsolute(cleaned) ? path.normalize(cleaned) : path.resolve(base, cleaned);

    // 1. 핵심 시스템 폴더 및 민감 영역 검증
    const sysCheck = this.isSystemDirectory(resolved);
    if (sysCheck.isSystem) {
      return {
        isSafe: false,
        resolvedPath: resolved,
        reason: sysCheck.reason,
      };
    }

    // 2. 심볼릭 링크 / 정션(Junction)을 통한 실제 경로가 시스템 폴더를 가리키는지 검증
    try {
      if (fs.existsSync(resolved)) {
        const real = fs.realpathSync(resolved);
        const realSysCheck = this.isSystemDirectory(real);
        if (realSysCheck.isSystem) {
          return {
            isSafe: false,
            resolvedPath: resolved,
            reason: `Symlink target is a protected system directory: ${realSysCheck.reason}`,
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
  assertSafePath(targetPath, customBase = null) {
    const check = this.isPathSafe(targetPath, customBase);
    if (!check.isSafe) {
      logger.audit('SYSTEM_DIRECTORY_BREACH_BLOCKED', {
        attemptedPath: targetPath,
        resolvedPath: check.resolvedPath,
        reason: check.reason,
      });
      throw new PathSecurityError(check.reason, targetPath);
    }
    return check.resolvedPath;
  }

  /**
   * 쉘 명령어 내부의 시스템 폴더 접근 및 위험 시스템 명령 탐지
   * - 다른 작업 드라이브(C:, D:, E:)의 일반 폴더 이동은 허용
   * - 시스템 폴더(C:\Windows, /etc, Program Files 등) 접근은 차단
   * @param {string} command - 실행하려는 쉘 명령
   * @returns {{ isSafe: boolean, reason?: string }}
   */
  isShellCommandPathSafe(command) {
    if (!command || typeof command !== 'string') {
      return { isSafe: true };
    }

    const cleaned = command.trim();

    // 1. 시스템 폴더를 대상으로 하는 경로 접근 패턴
    // (예: cd C:\Windows, cat /etc/passwd, dir "C:\Program Files", type C:\Windows\System32\...)
    const sysPathRegex = /(^|\s|["'=])([A-Za-z]:[\\/](windows|program files|program files \(x86\)|programdata|\$recycle\.bin|recovery)|[A-Za-z]:[\\/]?$|\/etc[\\/]|\/var[\\/]|\/root[\\/]|\/sys[\\/]|\/proc[\\/]|\/boot[\\/])/i;
    if (sysPathRegex.test(cleaned)) {
      return {
        isSafe: false,
        reason: 'Shell execution blocked: Access to OS system folder is strictly prohibited.',
      };
    }

    // 2. 민감한 자격 증명 디렉터리 접근 패턴 (.ssh, .aws 등)
    const credRegex = /(^|\s|["'=])([~A-Za-z0-9_.\-\\/]+[\\/])?(\.ssh|\.aws|\.gnupg|\.kube)($|[\\/\s"';&|])/i;
    if (credRegex.test(cleaned)) {
      return {
        isSafe: false,
        reason: 'Shell execution blocked: Access to user credential directory (.ssh, .aws, etc.) is prohibited.',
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
