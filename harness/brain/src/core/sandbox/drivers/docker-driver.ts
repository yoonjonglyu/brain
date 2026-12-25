// core/sandbox/drivers/docker-driver.ts
// Docker container sandbox driver for strong OS-level filesystem and network isolation

import { spawn, execSync } from 'child_process';
import { BaseSandboxDriver } from './base-driver.js';
import pathGuard from '../../../guards/path-guard.js';
import logger from '../../../infra/log/index.js';
import type {
  SandboxDriverType,
  SandboxExecOptions,
  SandboxExecResult,
  SandboxPolicyConfig,
} from 'types';

export interface DockerDriverConfig {
  image?: string;
  workdir?: string;
  auto_remove?: boolean;
}

export class DockerSandboxDriver extends BaseSandboxDriver {
  readonly name: SandboxDriverType = 'docker';
  public isAvailable: boolean = false;
  private dockerConfig: DockerDriverConfig;

  constructor(policy: SandboxPolicyConfig = {}, dockerConfig: DockerDriverConfig = {}) {
    super(policy);
    this.dockerConfig = {
      image: dockerConfig.image || 'node:20-alpine',
      workdir: dockerConfig.workdir || '/workspace',
      auto_remove: dockerConfig.auto_remove ?? true,
    };
  }

  setDockerConfig(config: DockerDriverConfig): void {
    this.dockerConfig = { ...this.dockerConfig, ...config };
  }

  async init(): Promise<void> {
    this.isAvailable = await this.checkAvailability();
  }

  /**
   * Checks whether Docker daemon is active and responsive
   */
  async checkAvailability(): Promise<boolean> {
    try {
      execSync('docker info', { stdio: 'ignore', timeout: 3000, windowsHide: true });
      this.isAvailable = true;
      return true;
    } catch (_) {
      this.isAvailable = false;
      return false;
    }
  }

  private _runContainerArgs(cmdArgs: string[], options: SandboxExecOptions = {}): Promise<SandboxExecResult> {
    const startTime = Date.now();
    const timeoutMs = options.timeoutMs ?? this.policy.timeout_ms ?? 60000;
    const workspaceRoot = pathGuard.getWorkspaceRoot();
    const workdir = this.dockerConfig.workdir || '/workspace';
    const image = this.dockerConfig.image || 'node:20-alpine';

    const safeEnv = this.sanitizeEnv(options.env);
    const allowNetwork = options.allowNetwork ?? this.policy.allow_network ?? false;
    const memoryLimit = options.maxMemoryMb ?? this.policy.max_memory_mb ?? 512;

    const dockerArgs: string[] = ['run'];

    if (this.dockerConfig.auto_remove) {
      dockerArgs.push('--rm');
    }

    // Network isolation
    if (!allowNetwork) {
      dockerArgs.push('--network', 'none');
    }

    // Resource limits
    dockerArgs.push('--memory', `${memoryLimit}m`);
    if (this.policy.cpu_shares) {
      dockerArgs.push('--cpus', String(this.policy.cpu_shares));
    }

    // Mount workspace
    dockerArgs.push('-v', `${workspaceRoot}:${workdir}`);
    dockerArgs.push('-w', workdir);

    // Inject sanitized environment variables
    for (const [k, v] of Object.entries(safeEnv)) {
      dockerArgs.push('-e', `${k}=${v}`);
    }

    dockerArgs.push(image, ...cmdArgs);

    return new Promise((resolve) => {
      let stdout = '';
      let stderr = '';
      let isTimedOut = false;
      let isDone = false;

      const child = spawn('docker', dockerArgs, {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });

      if (options.stdin && child.stdin) {
        child.stdin.write(options.stdin);
        child.stdin.end();
      }

      const timer = setTimeout(() => {
        if (!isDone) {
          isTimedOut = true;
          logger.warn(`[DockerDriver] Container timed out after ${timeoutMs}ms`);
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
            stderr: stderr.trim() || `Container execution timed out after ${timeoutMs}ms`,
            durationMs,
            timedOut: true,
            error: `Container execution timed out after ${timeoutMs}ms`,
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
   * Executes a command within a sandboxed Docker container
   */
  async execute(command: string, options: SandboxExecOptions = {}): Promise<SandboxExecResult> {
    return this._runContainerArgs(['sh', '-c', command], options);
  }

  /**
   * Executes code snippet inside Docker (direct argv without sh -c interpolation)
   */
  async executeSnippet(language: string, code: string, options: SandboxExecOptions = {}): Promise<SandboxExecResult> {
    const lang = (language || 'javascript').toLowerCase();
    if (lang === 'javascript' || lang === 'js' || lang === 'node') {
      return this._runContainerArgs(['node', '-e', code], options);
    }
    if (lang === 'python' || lang === 'py') {
      return this._runContainerArgs(['python3', '-c', code], options);
    }
    throw new Error(`Unsupported snippet language: ${language}`);
  }
}

export default new DockerSandboxDriver();
