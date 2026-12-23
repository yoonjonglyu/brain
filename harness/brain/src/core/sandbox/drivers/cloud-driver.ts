// core/sandbox/drivers/cloud-driver.ts
// Cloud/Ephemeral MicroVM sandbox driver for multi-tenant production execution

import https from 'https';
import http from 'http';
import url from 'url';
import { BaseSandboxDriver } from './base-driver.js';
import logger from '../../../infra/log/index.js';
import type {
  SandboxDriverType,
  SandboxExecOptions,
  SandboxExecResult,
  SandboxPolicyConfig,
} from 'types';

export interface CloudSandboxConfig {
  endpoint?: string;
  apiKey?: string;
  provider?: 'e2b' | 'modal' | 'custom';
}

export class CloudSandboxDriver extends BaseSandboxDriver {
  readonly name: SandboxDriverType = 'cloud';
  public isAvailable: boolean = false;
  private config: CloudSandboxConfig;

  constructor(policy: SandboxPolicyConfig = {}, config: CloudSandboxConfig = {}) {
    super(policy);
    this.config = {
      endpoint: config.endpoint || process.env.BRAIN_CLOUD_SANDBOX_URL,
      apiKey: config.apiKey || process.env.BRAIN_CLOUD_SANDBOX_KEY,
      provider: config.provider || 'custom',
    };
  }

  async init(): Promise<void> {
    this.isAvailable = await this.checkAvailability();
  }

  async checkAvailability(): Promise<boolean> {
    if (!this.config.endpoint) {
      this.isAvailable = false;
      return false;
    }
    this.isAvailable = true;
    return true;
  }

  public setCloudConfig(config: Partial<CloudSandboxConfig>): void {
    this.config = { ...this.config, ...config };
    this.checkAvailability();
  }

  async execute(command: string, options: SandboxExecOptions = {}): Promise<SandboxExecResult> {
    const startTime = Date.now();
    const timeoutMs = options.timeoutMs ?? this.policy.timeout_ms ?? 30000;

    if (!this.config.endpoint) {
      return {
        success: false,
        exitCode: 1,
        stdout: '',
        stderr: 'Cloud sandbox endpoint not configured (BRAIN_CLOUD_SANDBOX_URL).',
        durationMs: Date.now() - startTime,
        error: 'ENDPOINT_NOT_CONFIGURED',
      };
    }

    try {
      const payload = JSON.stringify({
        command,
        cwd: options.cwd,
        env: this.sanitizeEnv(options.env),
        timeoutMs,
        allowNetwork: options.allowNetwork ?? this.policy.allow_network ?? false,
      });

      const parsed = url.parse(this.config.endpoint);
      const isHttps = parsed.protocol === 'https:';
      const client = isHttps ? https : http;

      return new Promise((resolve) => {
        const req = client.request(
          {
            hostname: parsed.hostname,
            port: parsed.port || (isHttps ? 443 : 80),
            path: parsed.path || '/exec',
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Content-Length': Buffer.byteLength(payload),
              ...(this.config.apiKey ? { Authorization: `Bearer ${this.config.apiKey}` } : {}),
            },
            timeout: timeoutMs,
          },
          (res) => {
            let data = '';
            res.on('data', (chunk) => (data += chunk));
            res.on('end', () => {
              try {
                const parsedResult = JSON.parse(data);
                resolve({
                  success: parsedResult.exitCode === 0,
                  exitCode: parsedResult.exitCode ?? 0,
                  stdout: parsedResult.stdout || '',
                  stderr: parsedResult.stderr || '',
                  durationMs: Date.now() - startTime,
                });
              } catch (_) {
                resolve({
                  success: res.statusCode === 200,
                  exitCode: res.statusCode === 200 ? 0 : 1,
                  stdout: data,
                  stderr: res.statusCode === 200 ? '' : `HTTP ${res.statusCode}`,
                  durationMs: Date.now() - startTime,
                });
              }
            });
          }
        );

        req.on('timeout', () => {
          req.destroy();
          resolve({
            success: false,
            exitCode: null,
            stdout: '',
            stderr: `Cloud sandbox execution timed out after ${timeoutMs}ms`,
            durationMs: Date.now() - startTime,
            timedOut: true,
          });
        });

        req.on('error', (err) => {
          resolve({
            success: false,
            exitCode: 1,
            stdout: '',
            stderr: `Cloud sandbox request failed: ${err.message}`,
            durationMs: Date.now() - startTime,
            error: err.message,
          });
        });

        req.write(payload);
        req.end();
      });
    } catch (err: any) {
      return {
        success: false,
        exitCode: 1,
        stdout: '',
        stderr: err.message,
        durationMs: Date.now() - startTime,
        error: err.message,
      };
    }
  }

  async executeSnippet(language: string, code: string, options: SandboxExecOptions = {}): Promise<SandboxExecResult> {
    const sq = (s: string) => "'" + String(s).replace(/'/g, "'\\''") + "'";
    const lang = (language || 'javascript').toLowerCase();
    const cmd = lang === 'python' || lang === 'py' ? `python3 -c ${sq(code)}` : `node -e ${sq(code)}`;
    return this.execute(cmd, options);
  }
}

export default CloudSandboxDriver;
