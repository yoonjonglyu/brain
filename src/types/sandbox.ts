// src/types/sandbox.ts
// Brain Agent Sandbox Isolation Architecture & Driver Interfaces

export type SandboxDriverType = 'host-jail' | 'docker' | 'cloud';

export interface SandboxExecOptions {
  cwd?: string;
  timeoutMs?: number;
  env?: Record<string, string>;
  allowNetwork?: boolean;
  maxMemoryMb?: number;
  stdin?: string;
}

export interface SandboxExecResult {
  success: boolean;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut?: boolean;
  error?: string;
}

export interface SandboxPolicyConfig {
  allow_network?: boolean;
  timeout_ms?: number;
  max_memory_mb?: number;
  cpu_shares?: number;
  env_passthrough?: string[];
  blocked_env_patterns?: string[];
}

export interface SandboxConfig {
  enabled: boolean;
  driver: SandboxDriverType;
  fallback_to_host?: boolean;
  policy: SandboxPolicyConfig;
  docker?: {
    image?: string;
    workdir?: string;
    auto_remove?: boolean;
  };
  cloud?: {
    endpoint?: string;
    apiKey?: string;
    provider?: 'e2b' | 'modal' | 'custom';
  };
}

export interface ISandboxDriver {
  readonly name: SandboxDriverType;
  readonly isAvailable: boolean;
  init(): Promise<void>;
  checkAvailability(): Promise<boolean>;
  execute(command: string, options?: SandboxExecOptions): Promise<SandboxExecResult>;
  executeSnippet(language: string, code: string, options?: SandboxExecOptions): Promise<SandboxExecResult>;
  sanitizeEnv(customEnv?: Record<string, string>): Record<string, string>;
  cleanup?(): Promise<void>;
}

