// core/sandbox/drivers/host-jail-driver.ts
// Host-level sandbox driver with strict environment sanitization and process tree containment

import { spawn } from 'child_process';
import path from 'path';
import { BaseSandboxDriver } from './base-driver';
import pathGuard from '../../../guards/path-guard';
import logger from '../../../infra/log';
import type {
  SandboxDriverType,
  SandboxExecOptions,
  SandboxExecResult,
  SandboxPolicyConfig,
} from 'types';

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
   * Executes an inline code snippet (JavaScript / Python) within host jail
   */
  async executeSnippet(language: string, code: string, options: SandboxExecOptions = {}): Promise<SandboxExecResult> {
    const lang = (language || 'javascript').toLowerCase();
    const timeoutMs = options.timeoutMs ?? this.policy.timeout_ms ?? 10000;
    const safeEnv = this.sanitizeEnv(options.env);
    const workspaceRoot = pathGuard.getWorkspaceRoot();

    let cmd: string;
    let args: string[];

    if (lang === 'javascript' || lang === 'js' || lang === 'node') {
      cmd = 'node';
      args = ['-e', code];
    } else if (lang === 'python' || lang === 'py') {
      cmd = 'python';
      args = ['-c', code];
    } else {
      throw new Error(`Unsupported snippet language: ${language}. Supported: javascript, python`);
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

