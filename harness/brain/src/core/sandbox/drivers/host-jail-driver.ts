// core/sandbox/drivers/host-jail-driver.ts
// Host-level sandbox driver with strict environment sanitization and process tree containment

import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import path from 'path';
import { BaseSandboxDriver } from './base-driver.js';
import pathGuard from '../../../guards/path-guard.js';
import outputInterceptor from '../../../guards/output-interceptor.js';
import logger from '../../../infra/log/index.js';
import { resolvePythonInvocation } from '../../../infra/runtime-deps.js';
import type {
  SandboxDriverType,
  SandboxExecOptions,
  SandboxExecResult,
  SandboxPolicyConfig,
} from 'types';

const resolveTsxCliPath = (): string => fileURLToPath(import.meta.resolve('tsx/cli'));

const SCRIPT_RUNTIME_MAP: Record<string, { language: string; getBin: () => string; preArgs?: () => string[] }> = {
  '.py': {
    language: 'python',
    getBin: () => resolvePythonCommandSpec().command,
    preArgs: () => resolvePythonCommandSpec().prefixArgs,
  },
  '.js': { language: 'javascript', getBin: () => 'node' },
  '.cjs': { language: 'javascript', getBin: () => 'node' },
  '.mjs': { language: 'javascript', getBin: () => 'node' },
  '.ts': { language: 'typescript', getBin: () => 'node', preArgs: () => [resolveTsxCliPath()] },
  '.mts': { language: 'typescript', getBin: () => 'node', preArgs: () => [resolveTsxCliPath()] },
  '.cts': { language: 'typescript', getBin: () => 'node', preArgs: () => [resolveTsxCliPath()] },
  '.sh': { language: 'bash', getBin: () => 'bash' },
  '.ps1': { language: 'powershell', getBin: () => 'powershell.exe', preArgs: () => ['-NoProfile', '-NonInteractive', '-File'] },
};

export function resolvePythonCommandSpec(): { command: string; prefixArgs: string[] } {
  const inv = resolvePythonInvocation();
  if (inv) {
    return { command: inv.command, prefixArgs: inv.prefixArgs };
  }
  return { command: process.platform === 'win32' ? 'python' : 'python3', prefixArgs: [] };
}

export function resolvePythonCommand(): string {
  return resolvePythonCommandSpec().command;
}

export function validateScriptContent(code: string): { valid: boolean; reason?: string } {
  const sec = outputInterceptor._checkGlobalSecurity(code);
  if (!sec.isValid) {
    return { valid: false, reason: `Security Violation: ${sec.reason}` };
  }
  const pathCheck = pathGuard.isShellCommandPathSafe(code);
  if (!pathCheck.isSafe) {
    return { valid: false, reason: `Security Violation: ${pathCheck.reason}` };
  }
  return { valid: true };
}

function quoteShellToken(token: string): string {
  return `"${token.replace(/"/g, '\\"')}"`;
}

export function buildScriptCommand(scriptPath: string, args: string[] = []): { command: string; language: string } {
  const ext = path.extname(scriptPath).toLowerCase();
  const runtime = SCRIPT_RUNTIME_MAP[ext];
  if (!runtime) {
    throw new Error(`Unsupported script extension '${ext}'. Supported: ${Object.keys(SCRIPT_RUNTIME_MAP).join(', ')}`);
  }

  const safeArgs: string[] = [];
  for (const rawArg of Array.isArray(args) ? args : []) {
    const arg = String(rawArg ?? '');
    if (/[\0\r\n`|]|&&|\|\||\$\(/.test(arg)) {
      throw new Error(`Security Violation: Unsafe metacharacters detected in script argument.`);
    }
    const argPathCheck = pathGuard.isShellCommandPathSafe(arg);
    if (!argPathCheck.isSafe) {
      throw new Error(`Security Violation: ${argPathCheck.reason}`);
    }
    safeArgs.push(quoteShellToken(arg));
  }

  const pre = (runtime.preArgs ? runtime.preArgs() : []).map(quoteShellToken);
  const parts = [runtime.getBin(), ...pre, quoteShellToken(scriptPath), ...safeArgs];
  const command = parts.join(' ');

  const cmdPathCheck = pathGuard.isShellCommandPathSafe(command);
  if (!cmdPathCheck.isSafe) {
    throw new Error(`Security Violation: ${cmdPathCheck.reason}`);
  }

  return { command, language: runtime.language };
}

export class HostJailDriver extends BaseSandboxDriver {
  readonly name: SandboxDriverType = 'host-jail';
  public isAvailable: boolean = true;

  constructor(policy: SandboxPolicyConfig = {}) {
    super(policy);
  }

  async init(): Promise<void> {
    this.isAvailable = true;
  }

  async checkAvailability(): Promise<boolean> {
    return true;
  }

  /**
   * Executes a command within the host jail (sanitized env + bounded cwd + timeout)
   */
  async execute(command: string, options: SandboxExecOptions = {}): Promise<SandboxExecResult> {
    const startTime = Date.now();
    const timeoutMs = options.timeoutMs ?? this.policy.timeout_ms ?? 30000;
    const workspaceRoot = pathGuard.getWorkspaceRoot();
    const targetCwd = options.cwd ? pathGuard.assertSafePath(options.cwd) : workspaceRoot;

    const safeEnv = this.sanitizeEnv(options.env);

    return new Promise((resolve) => {
      let stdout = '';
      let stderr = '';
      let isTimedOut = false;
      let isDone = false;

      const child = spawn(command, [], {
        cwd: targetCwd,
        shell: true,
        windowsHide: true,
        env: safeEnv,
        stdio: ['pipe', 'pipe', 'pipe'],
      });

      if (options.stdin && child.stdin) {
        child.stdin.write(options.stdin);
        child.stdin.end();
      }

      const timer = setTimeout(() => {
        if (!isDone) {
          isTimedOut = true;
          logger.warn(`[HostJailDriver] Command timed out after ${timeoutMs}ms: ${command.substring(0, 80)}`);
          this.killProcessTree(child);
        }
      }, timeoutMs);

      child.stdout?.on('data', (chunk) => {
        stdout += chunk.toString();
      });

      child.stderr?.on('data', (chunk) => {
        stderr += chunk.toString();
      });

      child.on('error', (err) => {
        if (isDone) return;
        isDone = true;
        clearTimeout(timer);
        resolve({
          success: false,
          exitCode: null,
          stdout: stdout.trim(),
          stderr: (stderr + '\n' + err.message).trim(),
          durationMs: Date.now() - startTime,
          error: err.message,
        });
      });

      child.on('close', (code) => {
        if (isDone) return;
        isDone = true;
        clearTimeout(timer);
        const durationMs = Date.now() - startTime;

        if (isTimedOut) {
          return resolve({
            success: false,
            exitCode: code ?? -1,
            stdout: stdout.trim(),
            stderr: stderr.trim() || `Execution timed out after ${timeoutMs}ms`,
            durationMs,
            timedOut: true,
            error: `Execution timed out after ${timeoutMs}ms`,
          });
        }

        resolve({
          success: code === 0,
          exitCode: code,
          stdout: stdout.trim(),
          stderr: stderr.trim(),
          durationMs,
        });
      });
    });
  }

  /**
   * Executes an inline code snippet (JavaScript / TypeScript / Python) within host jail
   */
  async executeSnippet(language: string, code: string, options: SandboxExecOptions = {}): Promise<SandboxExecResult> {
    const lang = (language || 'javascript').toLowerCase();
    const timeoutMs = options.timeoutMs ?? this.policy.timeout_ms ?? 10000;
    const safeEnv = this.sanitizeEnv(options.env);
    const workspaceRoot = pathGuard.getWorkspaceRoot();

    let cmd: string;
    let args: string[];

    if (lang === 'javascript' || lang === 'js' || lang === 'node') {
      cmd = process.execPath;
      args = ['-e', code];
    } else if (lang === 'typescript' || lang === 'ts') {
      cmd = process.execPath;
      args = [resolveTsxCliPath(), '-e', code];
    } else if (lang === 'python' || lang === 'py') {
      const pySpec = resolvePythonCommandSpec();
      cmd = pySpec.command;
      args = [...pySpec.prefixArgs, '-c', code];
    } else {
      throw new Error(`Unsupported snippet language: ${language}. Supported: javascript, typescript, python`);
    }

    const startTime = Date.now();

    return new Promise((resolve) => {
      let stdout = '';
      let stderr = '';
      let isTimedOut = false;
      let isDone = false;

      const child = spawn(cmd, args, {
        cwd: workspaceRoot,
        windowsHide: true,
        shell: false,
        env: safeEnv,
        stdio: ['pipe', 'pipe', 'pipe'],
      });

      const timer = setTimeout(() => {
        if (!isDone) {
          isTimedOut = true;
          this.killProcessTree(child);
        }
      }, timeoutMs);

      child.stdout?.on('data', (d) => { stdout += d.toString(); });
      child.stderr?.on('data', (d) => { stderr += d.toString(); });

      child.on('error', (err) => {
        if (isDone) return;
        isDone = true;
        clearTimeout(timer);
        resolve({
          success: false,
          exitCode: null,
          stdout: stdout.trim(),
          stderr: err.message,
          durationMs: Date.now() - startTime,
          error: err.message,
        });
      });

      child.on('close', (code) => {
        if (isDone) return;
        isDone = true;
        clearTimeout(timer);
        const durationMs = Date.now() - startTime;

        if (isTimedOut) {
          return resolve({
            success: false,
            exitCode: code ?? -1,
            stdout: stdout.trim(),
            stderr: `Snippet execution timed out after ${timeoutMs}ms`,
            durationMs,
            timedOut: true,
            error: `Execution timed out after ${timeoutMs}ms`,
          });
        }

        resolve({
          success: code === 0,
          exitCode: code,
          stdout: stdout.trim(),
          stderr: stderr.trim(),
          durationMs,
        });
      });
    });
  }
}

export default new HostJailDriver();
