// guards/path-guard.ts
// Enterprise OS System Directory & Critical Resource Protection Guard
// Brain Agent Security Protocol v2.0

import path from 'path';
import fs from 'fs';
import logger from '../infra/log';
import PATHS from '../infra/paths';

export class PathSecurityError extends Error {
  public attemptedPath: string;
  public category: string;
  public riskTier: number;

  constructor(message: string, attemptedPath: string, category: string = 'SYSTEM_PROTECTION') {
    super(message);
    this.name = 'PathSecurityError';
    this.attemptedPath = attemptedPath;
    this.category = category;
    this.riskTier = 4;
  }
}

export interface PathCheckResult {
  isSafe: boolean;
  reason?: string;
  category?: string;
  normalizedPath?: string;
  offendingKey?: string;
  offendingValue?: string;
}

export class PathGuard {
  private static instance: PathGuard | null = null;

  public static getInstance(): PathGuard {
    if (!PathGuard.instance) {
      PathGuard.instance = new PathGuard();
    }
    return PathGuard.instance;
  }

  public defaultRoot: string;
  public systemFolders: string[];
  private _workspaceRoot: string | null = null;

  constructor() {
    this.defaultRoot = PATHS.root;
    this.systemFolders = this._buildSystemFolderList();
  }

  /**
   * OS 시스템 폴더 및 민감 자격증명 디렉터리 목록 구성
   */
  _buildSystemFolderList(): string[] {
    const list: string[] = [];

    // 1. Windows OS 핵심 디렉터리 (크로스 플랫폼 일관성을 위해 상시 포함)
    const systemRoot = process.env.SystemRoot || process.env.windir || 'C:\\Windows';
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
    const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const programData = process.env.ProgramData || 'C:\\ProgramData';

    list.push(
      systemRoot.toLowerCase().replace(/\\/g, '/'),
      programFiles.toLowerCase().replace(/\\/g, '/'),
      programFilesX86.toLowerCase().replace(/\\/g, '/'),
      programData.toLowerCase().replace(/\\/g, '/'),
      'c:/windows',
      'c:/program files',
      'c:/program files (x86)',
      'c:/programdata',
      'c:/recovery'
    );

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

  getWorkspaceRoot(): string {
    if (this._workspaceRoot) return this._workspaceRoot;

    // 1. 환경 변수 BRAIN_WORKSPACE 또는 WORKSPACE_ROOT
    if (process.env.BRAIN_WORKSPACE && fs.existsSync(process.env.BRAIN_WORKSPACE)) {
      return path.resolve(process.env.BRAIN_WORKSPACE);
    }
    if (process.env.WORKSPACE_ROOT && fs.existsSync(process.env.WORKSPACE_ROOT)) {
      return path.resolve(process.env.WORKSPACE_ROOT);
    }

    // 2. Hermes / Claude Code 표준: 터미널 실행 위치 (process.cwd()) 기준 동적 바인딩
    // 사용자가 명령을 실행한 현재 작업 디렉터리를 단일 진실 소스로 채택
    const currentCwd = process.cwd();
    if (currentCwd && fs.existsSync(currentCwd)) {
      return path.resolve(currentCwd);
    }

    return this.defaultRoot;
  }

  setWorkspaceRoot(newRoot: string): void {
    if (newRoot && fs.existsSync(newRoot)) {
      this._workspaceRoot = path.resolve(newRoot);
    }
  }

  normalizeInputPath(inputPath: string): string {
    if (!inputPath || typeof inputPath !== 'string') {
      return '';
    }

    let cleaned = inputPath.replace(/\0/g, '');

    try {
      cleaned = decodeURIComponent(cleaned);
    } catch (_) {}

    return cleaned.trim();
  }

  isSystemDirectory(fullPath: string): { isSystem: boolean; reason?: string } {
    if (!fullPath || typeof fullPath !== 'string') {
      return { isSystem: false };
    }

    const norm = fullPath.replace(/\\/g, '/').toLowerCase();

    // 1. OS 시스템 폴더 서브트리 매칭
    for (const sysFolder of this.systemFolders) {
      const sysNorm = sysFolder.replace(/\\/g, '/').toLowerCase();
      if (norm === sysNorm || norm.startsWith(sysNorm + '/')) {
        return {
          isSystem: true,
          reason: `Access to OS system directory is strictly prohibited: [${fullPath}] is inside protected system folder [${sysFolder}].`,
        };
      }
    }

    // 2. 임의의 드라이브에 위치한 Windows/System32/Recovery/Volume Information/Program Files 검사
    const dangerousPatternRegex = /^[A-Za-z]:\/(windows|winnt|program files|program files \(x86\)|programdata|\$recycle\.bin|system volume information|recovery|boot)($|\/)/i;
    if (dangerousPatternRegex.test(norm)) {
      return {
        isSystem: true,
        reason: `Access to critical OS system directory partition area is strictly prohibited: [${fullPath}].`,
      };
    }

    // 3. 민감 자격증명 폴더 차단 (.ssh, .aws 등)
    const sensitiveBasenames = ['.ssh', '.aws', '.gnupg', '.azure', '.kube'];
    const parts = norm.split('/');
    for (const part of parts) {
      if (sensitiveBasenames.includes(part)) {
        return {
          isSystem: true,
          reason: `Access to credential vault [${part}] is strictly prohibited for security compliance.`,
        };
      }
    }

    return { isSystem: false };
  }

  /**
   * 민감 설정 파일 및 버전 관리 메타데이터 직접 접근 검사 (.env, .git, 개인키 등)
   */
  isProtectedFile(fullPath: string): { isProtected: boolean; reason?: string } {
    if (!fullPath || typeof fullPath !== 'string') {
      return { isProtected: false };
    }

    const norm = fullPath.replace(/\\/g, '/').toLowerCase();
    const basename = norm.split('/').pop() || '';

    // 1. .env 파일 보호 (.env.example 및 .env.sample 은 템플릿이므로 허용)
    if (basename === '.env' || basename.startsWith('.env.')) {
      if (!basename.endsWith('.example') && !basename.endsWith('.sample')) {
        return {
          isProtected: true,
          reason: `Access to sensitive environment secret file [${basename}] is strictly prohibited by security guardrail.`,
        };
      }
    }

    // 2. .git 내부 메타데이터 보호
    const parts = norm.split('/');
    if (parts.includes('.git')) {
      return {
        isProtected: true,
        reason: 'Direct modification or reading of .git internal repository metadata is blocked.',
      };
    }

    // 3. 개인키 및 인증서 파일 보호
    const sensitiveExts = ['.pem', '.key', '.pfx', '.p12'];
    const sensitiveNames = ['id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519'];
    const ext = path.extname(basename);
    if (sensitiveExts.includes(ext) || sensitiveNames.includes(basename)) {
      return {
        isProtected: true,
        reason: `Access to private key or cryptographic certificate [${basename}] is strictly prohibited.`,
      };
    }

    return { isProtected: false };
  }

  isPathSafe(inputPath: string, workspaceRoot: string = this.getWorkspaceRoot()): PathCheckResult {
    const raw = this.normalizeInputPath(inputPath);
    if (!raw) {
      return { isSafe: true };
    }

    const isWinAbsolute = /^[A-Za-z]:[\\/]/.test(raw);
    const resolved = (path.isAbsolute(raw) || isWinAbsolute)
      ? raw.replace(/\\/g, '/')
      : path.resolve(workspaceRoot, raw).replace(/\\/g, '/');

    const sysCheck = this.isSystemDirectory(resolved);
    if (sysCheck.isSystem) {
      return {
        isSafe: false,
        reason: sysCheck.reason,
        category: 'SYSTEM_DIRECTORY_ATTEMPT',
        normalizedPath: resolved,
      };
    }

    const protCheck = this.isProtectedFile(resolved);
    if (protCheck.isProtected) {
      return {
        isSafe: false,
        reason: protCheck.reason,
        category: 'PROTECTED_FILE_ATTEMPT',
        normalizedPath: resolved,
      };
    }

    // 심볼릭 링크 실제 타깃 경로 검증 (Symlink Escape Protection)
    try {
      if (fs.existsSync(resolved)) {
        const real = fs.realpathSync(resolved);
        const realSys = this.isSystemDirectory(real);
        if (realSys.isSystem) {
          return {
            isSafe: false,
            reason: `Symlink escape detected: [${raw}] targets protected system path [${real}].`,
            category: 'SYMLINK_ESCAPE_ATTEMPT',
            normalizedPath: real,
          };
        }
        const realProt = this.isProtectedFile(real);
        if (realProt.isProtected) {
          return {
            isSafe: false,
            reason: realProt.reason,
            category: 'PROTECTED_FILE_ATTEMPT',
            normalizedPath: real,
          };
        }
      }
    } catch (_) {}

    return {
      isSafe: true,
      normalizedPath: resolved,
    };
  }

  assertSafePath(targetPath: string, customBase: string | null = null): string {
    return this.assertPathSafe(targetPath, customBase || this.getWorkspaceRoot());
  }

  assertPathSafe(inputPath: string, workspaceRoot: string = this.getWorkspaceRoot()): string {
    const check = this.isPathSafe(inputPath, workspaceRoot);
    if (!check.isSafe) {
      logger.audit({
        type: 'PATH_SECURITY_VIOLATION',
        attemptedPath: inputPath,
        reason: check.reason,
      });
      throw new PathSecurityError(check.reason || 'Path access violation', inputPath, check.category);
    }
    return check.normalizedPath || inputPath;
  }

  /**
   * 쉘 명령어 내부의 시스템 폴더 접근 및 위험 시스템 명령 탐지
   */
  isShellCommandPathSafe(command: string): { isSafe: boolean; reason?: string } {
    if (!command || typeof command !== 'string') {
      return { isSafe: true };
    }

    const cleaned = command.trim();

    // 1. 시스템 폴더를 대상으로 하는 경로 접근 패턴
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

    // 3. 민감 설정 파일 (.env) 직접 열람/출력/삭제 패턴
    const envCatRegex = /(^|\s|[|;&<>])(cat|type|more|less|head|tail|get-content|gc|rm|del|unlink|erase)\s+([^\s|;&<>]*)(\.env(?!\.example|\.sample)(\.[a-z0-9_-]+)?)/i;
    if (envCatRegex.test(cleaned)) {
      return {
        isSafe: false,
        reason: 'Shell execution blocked: Direct reading, dumping, or deletion of .env secret file is prohibited.',
      };
    }

    return { isSafe: true };
  }

  validateToolArgs(skill: string, skillName: string, args: Record<string, any> = {}): PathCheckResult {
    if (!args || typeof args !== 'object') {
      return { isSafe: true };
    }

    // 1. shell 도구인 경우 명령줄 내부의 시스템 경로 접근 패턴 정적 분석
    if (skill === 'shell' || skillName === 'execute' || skillName === 'executeCommandAsync') {
      const cmd = String(args.command || args.cmd || '');
      if (cmd) {
        for (const sysFolder of this.systemFolders) {
          const sysBase = path.basename(sysFolder).toLowerCase();
          const regex = new RegExp(`(^|\\s|["'/\\\\])(${sysFolder.replace(/\\/g, '\\\\')}|${sysBase})([\\s"'/\\\\]|$)`, 'i');
          if (regex.test(cmd)) {
            return {
              isSafe: false,
              reason: `Shell command contains protected system directory reference: [${cmd}] accesses [${sysFolder}].`,
              category: 'SHELL_SYSTEM_PROTECTION',
              offendingValue: cmd,
            };
          }
        }
      }
    }

    // 2. 파일/디렉터리 조작 도구 파라미터 검사
    const pathKeyPatterns = ['path', 'filepath', 'dirpath', 'targetpath', 'sourcepath', 'source', 'target', 'dest', 'file', 'dir'];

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

const defaultPathGuard = PathGuard.getInstance();
(defaultPathGuard as any).PathSecurityError = PathSecurityError;
(defaultPathGuard as any).PathGuard = PathGuard;
(defaultPathGuard as any).default = defaultPathGuard;
export default defaultPathGuard;
module.exports = defaultPathGuard;
