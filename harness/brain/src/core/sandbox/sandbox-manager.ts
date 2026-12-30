// core/sandbox/sandbox-manager.ts
// Central Pluggable Sandbox Manager coordinating drivers, security policies, and execution

import fs from 'fs';
import { readJson } from '../../infra/fs-utils.js';
import PATHS from '../../infra/paths.js';
import config from '../../infra/config/index.js';
import logger from '../../infra/log/index.js';
import { HostJailDriver } from './drivers/host-jail-driver.js';
import { DockerSandboxDriver } from './drivers/docker-driver.js';
import { CloudSandboxDriver } from './drivers/cloud-driver.js';
import type {
  ISandboxDriver,
  SandboxConfig,
  SandboxDriverType,
  SandboxExecOptions,
  SandboxExecResult,
} from 'types';

export class SandboxManager {
  private config: SandboxConfig;
  private drivers: Map<SandboxDriverType, ISandboxDriver>;
  private activeDriverName: SandboxDriverType;
  private _driversInitialized: boolean = false;

  constructor() {
    this.drivers = new Map();
    this.config = this._loadPolicyConfig();
    this.activeDriverName = this.config.driver || 'host-jail';

    // Watch policy file for hot-reloading
    config.watchPolicy((newPolicy: any) => {
      if (newPolicy?.sandbox) {
        this.updateConfig(newPolicy.sandbox);
        logger.info('[SandboxManager] Sandbox policy updated via hot-reload.');
      }
    });
  }

  private _ensureDrivers(): void {
    if (this._driversInitialized) return;
    this._driversInitialized = true;
    const hostJail = new HostJailDriver(this.config.policy);
    const docker = new DockerSandboxDriver(this.config.policy, this.config.docker);
    const cloud = new CloudSandboxDriver(this.config.policy, this.config.cloud);
    if (!this.drivers.has('host-jail')) this.drivers.set('host-jail', hostJail);
    if (!this.drivers.has('docker')) this.drivers.set('docker', docker);
    if (!this.drivers.has('cloud')) this.drivers.set('cloud', cloud);
  }

  /**
   * Loads initial policy from harness-policy.json
   */
  private _loadPolicyConfig(): SandboxConfig {
    try {
      const policyData = readJson<any>(PATHS.policy);
      if (policyData?.sandbox) {
        return {
          enabled: policyData.sandbox.enabled ?? true,
          driver: policyData.sandbox.driver ?? 'host-jail',
          fallback_to_host: policyData.sandbox.fallback_to_host ?? true,
          policy: policyData.sandbox.policy || {},
          docker: policyData.sandbox.docker || {},
          cloud: policyData.sandbox.cloud || {},
        };
      }
    } catch (_) {}

    return {
      enabled: true,
      driver: 'host-jail',
      fallback_to_host: true,
      policy: {
        allow_network: false,
        timeout_ms: 30000,
        max_memory_mb: 512,
        cpu_shares: 1,
      },
    };
  }

  /**
   * Updates configuration dynamically
   */
  updateConfig(newConfig: Partial<SandboxConfig>): void {
    this._ensureDrivers();
    this.config = {
      ...this.config,
      ...newConfig,
      policy: { ...this.config.policy, ...newConfig.policy },
      docker: { ...this.config.docker, ...newConfig.docker },
      cloud: { ...this.config.cloud, ...newConfig.cloud },
    };

    if (newConfig.driver) {
      this.activeDriverName = newConfig.driver;
    }

    // Propagate policy updates to drivers
    const host = this.drivers.get('host-jail') as HostJailDriver;
    if (host) {
      host.setPolicy(this.config.policy);
    }

    const docker = this.drivers.get('docker') as DockerSandboxDriver;
    if (docker) {
      docker.setPolicy(this.config.policy);
      if (this.config.docker) {
        docker.setDockerConfig(this.config.docker);
      }
    }

    const cloud = this.drivers.get('cloud') as CloudSandboxDriver;
    if (cloud) {
      cloud.setPolicy(this.config.policy);
      if (this.config.cloud) {
        cloud.setCloudConfig(this.config.cloud);
      }
    }
  }

  /**
   * Registers a custom sandbox driver (e.g., E2B, WASI)
   */
  registerDriver(name: SandboxDriverType, driver: ISandboxDriver): void {
    this._ensureDrivers();
    this.drivers.set(name, driver);
  }

  /**
   * Selects driver dynamically with auto-fallback
   */
  async getDriver(preferredName?: SandboxDriverType): Promise<ISandboxDriver> {
    this._ensureDrivers();
    const targetName = preferredName || this.activeDriverName;
    const driver = this.drivers.get(targetName);

    if (!driver) {
      if (this.config.fallback_to_host && targetName !== 'host-jail') {
        logger.warn(`[SandboxManager] Driver '${targetName}' not found. Falling back to 'host-jail'.`);
        return this.drivers.get('host-jail')!;
      }
      throw new Error(`Sandbox driver '${targetName}' is not registered and host fallback is disabled.`);
    }

    const available = await driver.checkAvailability();
    if (!available) {
      if (this.config.fallback_to_host && targetName !== 'host-jail') {
        logger.warn(`[SandboxManager] Driver '${targetName}' is unavailable. Falling back to 'host-jail'.`);
        return this.drivers.get('host-jail')!;
      }
      throw new Error(`Sandbox driver '${targetName}' is not available and fallback is disabled.`);
    }

    return driver;
  }

  /**
   * Executes a command through the configured sandbox
   */
  async execute(command: string, options: SandboxExecOptions = {}): Promise<SandboxExecResult> {
    this._ensureDrivers();
    if (!this.config.enabled) {
      if (!this.config.fallback_to_host) {
        throw new Error('Sandbox is disabled in policy and host fallback is prohibited.');
      }
      logger.warn('[SandboxManager] Sandbox is disabled in policy. Running via host-jail fallback.');
      const fallback = this.drivers.get('host-jail')!;
      return fallback.execute(command, options);
    }

    const driver = await this.getDriver();
    logger.debug(`[SandboxManager] Dispatching execution to driver '${driver.name}': ${command.substring(0, 60)}`);
    return driver.execute(command, options);
  }

  /**
   * Executes an inline code snippet through the configured sandbox
   */
  async executeSnippet(language: string, code: string, options: SandboxExecOptions = {}): Promise<SandboxExecResult> {
    const driver = await this.getDriver();
    logger.debug(`[SandboxManager] Dispatching snippet execution (${language}) to driver '${driver.name}'`);
    return driver.executeSnippet(language, code, options);
  }

  /**
   * Returns current sandbox status and driver availability
   */
  async getStatus(): Promise<Record<string, any>> {
    this._ensureDrivers();
    const status: Record<string, any> = {
      enabled: this.config.enabled,
      activeDriver: this.activeDriverName,
      fallbackToHost: this.config.fallback_to_host,
      policy: this.config.policy,
      drivers: {},
    };

    for (const [name, driver] of this.drivers.entries()) {
      const avail = await driver.checkAvailability();
      status.drivers[name] = {
        name,
        available: avail,
      };
    }

    return status;
  }

  getActiveDriverName(): SandboxDriverType {
    return this.activeDriverName;
  }

  setActiveDriver(name: SandboxDriverType): void {
    this._ensureDrivers();
    if (!this.drivers.has(name)) {
      throw new Error(`Cannot set active driver: '${name}' is not registered.`);
    }
    this.activeDriverName = name;
  }
}

export default new SandboxManager();
