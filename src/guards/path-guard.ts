// guards/path-guard.ts
// Enterprise OS System Directory & Critical Resource Protection Guard
// Brain Agent Security Protocol v2.0

import path from 'path';
import fs from 'fs';
import logger from '../infra/log/index.js';
import PATHS from '../infra/paths.js';
import { PathSecurityPolicy, createDefaultPathSecurityPolicy } from './policies/path-policy.js';

export * from './policies/path-policy.js';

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
  public policy: PathSecurityPolicy;
  private _workspaceRoot: string | null = null;

  constructor(policy: PathSecurityPolicy = createDefaultPathSecurityPolicy()) {
    this.defaultRoot = PATHS.root;
    this.policy = policy;
    this.systemFolders = [...policy.systemFolders];
  }

  setPolicy(newPolicy: Partial<PathSecurityPolicy>): void {
    this.policy = { ...this.policy, ...newPolicy };
    if (newPolicy.systemFolders) {
      this.systemFolders = [...newPolicy.systemFolders];
    }
  }

  /**
   * Build list of OS system folders and sensitive credential directories (backward compatibility)
   */
  _buildSystemFolderList(): string[] {
    return this.policy ? this.policy.systemFolders : createDefaultPathSecurityPolicy().systemFolders;
  }

  getWorkspaceRoot(): string {
    if (this._workspaceRoot) return this._workspaceRoot;

    // 1. Environment variables BRAIN_WORKSPACE or WORKSPACE_ROOT
    if (process.env.BRAIN_WORKSPACE && fs.existsSync(process.env.BRAIN_WORKSPACE)) {
      return path.resolve(process.env.BRAIN_WORKSPACE);
    }
    if (process.env.WORKSPACE_ROOT && fs.existsSync(process.env.WORKSPACE_ROOT)) {
      return path.resolve(process.env.WORKSPACE_ROOT);
    }

    // 2. Hermes / Claude Code standard: dynamic binding based on terminal execution directory (process.cwd())
    // Adopt the user's current working directory where the command was executed as the single source of truth
    const currentCwd = process.cwd();
    if (currentCwd && fs.existsSync(currentCwd)) {
      return path.resolve(currentCwd);
    }

    return this.defaultRoot;
  }

  getExplicitWorkspaceRoot(): string | null {
    return this._workspaceRoot;
  }

  setWorkspaceRoot(newRoot: string | null): void {
    if (newRoot === null) {
      this._workspaceRoot = null;
      return;
    }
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

    // Windows Extended Path Prefix Strip (\\?\, \\.\, //?/, //./)
    cleaned = cleaned.trim().replace(/^([\\\/]{2,}[?.][\\\/]+)/, '');

    return cleaned.trim();
  }

  isSystemDirectory(fullPath: string): { isSystem: boolean; reason?: string } {
    if (!fullPath || typeof fullPath !== 'string') {
      return { isSystem: false };
    }

    const norm = fullPath.replace(/\\/g, '/').toLowerCase();

    // 1. OS system folder subtree matching
    for (const sysFolder of this.systemFolders) {
      const sysNorm = sysFolder.replace(/\\/g, '/').toLowerCase();
      if (norm === sysNorm || norm.startsWith(sysNorm + '/')) {
        return {
          isSystem: true,
          reason: `Access to OS system directory is strictly prohibited: [${fullPath}] is inside protected system folder [${sysFolder}].`,
        };
      }
    }

    // 2. Check Windows/System32/Recovery/Volume Information/Program Files on any drive
    if (this.policy.dangerousPartitionPattern.test(norm)) {
      return {
        isSystem: true,
        reason: `Access to critical OS system directory partition area is strictly prohibited: [${fullPath}].`,
      };
    }

    // 3. Block sensitive credential vault folders (.ssh, .aws, etc.)
    const parts = norm.split('/');
    for (const part of parts) {
      if (this.policy.sensitiveVaultFolders.includes(part)) {
        return {
          isSystem: true,
          reason: `Access to credential vault [${part}] is strictly prohibited for security compliance.`,
        };
      }
    }

    return { isSystem: false };
  }

  /**
   * Check direct access to sensitive config files and VCS metadata (.env, .git, private keys, etc.)
   */
  isProtectedFile(fullPath: string): { isProtected: boolean; reason?: string } {
    if (!fullPath || typeof fullPath !== 'string') {
      return { isProtected: false };
    }

    const norm = fullPath.replace(/\\/g, '/').toLowerCase();
    const rawBasename = norm.split('/').pop() || '';
    // Windows NTFS Alternate Data Streams (ADS) and trailing dots/spaces normalization
    const basename = rawBasename.split(':')[0].trim().replace(/[. ]+$/, '');

    // 1. Protect .env files (.env.example and .env.sample are templates and therefore allowed)
    if (basename === '.env' || basename.startsWith('.env.')) {
      if (!basename.endsWith('.example') && !basename.endsWith('.sample')) {
        return {
          isProtected: true,
          reason: `Access to sensitive environment secret file [${basename}] is strictly prohibited by security guardrail. Use /env list, config tools, or pre-configured gateway/cron defaults instead of reading .env directly.`,
        };
      }
    }

    // 2. Protect .git internal metadata
    const parts = norm.split('/');
    if (parts.includes('.git')) {
      return {
        isProtected: true,
        reason: 'Direct modification or reading of .git internal repository metadata is blocked.',
      };
    }

    // 3. Protect private key and certificate files
    const ext = path.extname(basename);
    if (this.policy.sensitiveFileExtensions.includes(ext) || this.policy.sensitiveKeyNames.includes(basename)) {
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

    // Verify actual symlink target path (Symlink Escape Protection)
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
   * Detect system folder access and dangerous system commands inside shell commands
   */
  isShellCommandPathSafe(command: string): { isSafe: boolean; reason?: string } {
    if (!command || typeof command !== 'string') {
      return { isSafe: true };
    }

    const cleaned = command.trim();

    // 1. Path access pattern targeting OS system folders
    const sysPathRegex = /(^|\s|["'=])([A-Za-z]:[\\/](windows|program files|program files \(x86\)|programdata|\$recycle\.bin|recovery)|[A-Za-z]:[\\/]?$|\/etc[\\/]|\/var[\\/]|\/root[\\/]|\/sys[\\/]|\/proc[\\/]|\/boot[\\/])/i;
    if (sysPathRegex.test(cleaned)) {
      return {
        isSafe: false,
        reason: 'Shell execution blocked: Access to OS system folder is strictly prohibited.',
      };
    }

    // 2. Access pattern targeting sensitive credential directories (.ssh, .aws, etc.)
    const credRegex = /(^|\s|["'=])([~A-Za-z0-9_.\-\\/]+[\\/])?(\.ssh|\.aws|\.gnupg|\.kube)($|[\\/\s"';&|])/i;
    if (credRegex.test(cleaned)) {
      return {
        isSafe: false,
        reason: 'Shell execution blocked: Access to user credential directory (.ssh, .aws, etc.) is prohibited.',
      };
    }

    // 3. Pattern for direct reading, dumping, copying, moving, archiving, or deleting sensitive config files (.env)
    const envCatRegex = /(^|\s|[|;&<>]|\b)(cat|type|more|less|head|tail|get-content|gc|findstr|select-string|sls|grep|rg|ag|cp|copy|mv|move|certutil|xxd|hexdump|base64|tar|zip|7z|rm|del|unlink|erase)\b[^|;&\n\r]*(\s|["'=/\\])\.env(?!\.example|\.sample)(\.[a-z0-9_-]+)?/i;
    const envRedirRegex = /<\s*([^\s|;&<>]*)(\.env(?!\.example|\.sample)(\.[a-z0-9_-]+)?)/i;
    if (envCatRegex.test(cleaned) || envRedirRegex.test(cleaned)) {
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

    // 1. Static analysis of system path access patterns in shell command lines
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

    // 2. Validate file/directory manipulation tool parameters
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
export default defaultPathGuard;
