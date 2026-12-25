// core/sandbox/drivers/base-driver.ts
// Abstract base class for sandbox execution drivers

import { ChildProcess, execSync } from 'child_process';
import type {
  ISandboxDriver,
  SandboxDriverType,
  SandboxExecOptions,
  SandboxExecResult,
  SandboxPolicyConfig,
} from 'types';
import envSanitizer from '../env-sanitizer.js';

export abstract class BaseSandboxDriver implements ISandboxDriver {
  abstract readonly name: SandboxDriverType;
  protected policy: SandboxPolicyConfig;

  constructor(policy: SandboxPolicyConfig = {}) {
    this.policy = policy;
  }

  abstract isAvailable: boolean;
  abstract init(): Promise<void>;
  abstract checkAvailability(): Promise<boolean>;
  abstract execute(command: string, options?: SandboxExecOptions): Promise<SandboxExecResult>;
  abstract executeSnippet(language: string, code: string, options?: SandboxExecOptions): Promise<SandboxExecResult>;

  /**
   * Updates runtime driver policy
   */
  setPolicy(policy: SandboxPolicyConfig): void {
    this.policy = { ...this.policy, ...policy };
    if (policy.env_passthrough || policy.blocked_env_patterns) {
      envSanitizer.updatePolicy({
        envPassthrough: policy.env_passthrough,
        blockedPatterns: policy.blocked_env_patterns,
      });
    }
  }

  /**
   * Sanitizes environment variables using the configured policy
   */
  sanitizeEnv(customEnv?: Record<string, string>): Record<string, string> {
    return envSanitizer.sanitize(customEnv);
  }

  /**
   * Cross-platform child process tree termination
   */
  protected killProcessTree(child: ChildProcess): void {
    if (!child || !child.pid) return;

    try {
      if (process.platform === 'win32') {
        execSync(`taskkill /pid ${child.pid} /t /f`, { stdio: 'ignore', windowsHide: true });
      } else {
        process.kill(-child.pid, 'SIGKILL');
      }
    } catch (_) {
      try {
        child.kill('SIGKILL');
      } catch (__) {}
    }
  }

  async cleanup(): Promise<void> {
    // Default no-op
  }
}
