// src/commands/sandbox.ts
// Sandbox Isolation & Cloud MicroVM Management Slash Command: /sandbox

import { t } from '../infra/i18n/index.js';
import { sandboxManager } from '../core/sandbox/index.js';
import config from '../infra/config/index.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';
import type { SandboxDriverType } from 'types';

export const sandboxHandler: SlashCommandHandler = {
  name: 'sandbox',
  descriptionKo: "격리·샌드박스 설정 및 진단",
  description: 'Manage sandbox isolation and Cloud MicroVM (/sandbox status|driver|cloud|test)',
  usage: '[status|driver <host-jail|docker|cloud>|cloud <url> [apiKey] [custom|e2b|modal]|test [command]]',
  category: 'system',
  async execute(args: string[], ctx?: CommandContext): Promise<CommandExecutionResult> {
    const sub = (args[0] || 'status').toLowerCase();

    // 1. Status overview
    if (sub === 'status' || sub === 'info') {
      const status = await sandboxManager.getStatus();
      const driversInfo = Object.entries(status.drivers || {})
        .map(([name, info]: [string, any]) => {
          const mark = info.available ? '✅' : '⚪';
          const isActive = name === status.activeDriver ? ` (${t('common.active')})` : '';
          return t('cmd.sandbox.driverLine', { mark, name: name.padEnd(12), avail: info.available, active: isActive });
        })
        .join('\n');

      const cloudConfig = config.get('sandbox.cloud', {}) as any;
      const cloudEndpoint = cloudConfig.endpoint || process.env.BRAIN_CLOUD_SANDBOX_URL || t('common.notSet');
      const cloudKeyMasked = cloudConfig.apiKey
        ? cloudConfig.apiKey.substring(0, 4) + '***'
        : (process.env.BRAIN_CLOUD_SANDBOX_KEY ? '***(env)' : t('common.notSet'));

      return {
        output:
          `${t('cmd.sandbox.header')}\n` +
          `${t('cmd.sandbox.enabled', { val: status.enabled ? t('common.yes') : t('common.no') })}\n` +
          `${t('cmd.sandbox.driver', { driver: status.activeDriver })}\n` +
          `${t('cmd.sandbox.fallback', { val: status.fallbackToHost ? t('common.yes') : t('common.no') })}\n\n` +
          `${t('cmd.sandbox.driversTitle')}\n${driversInfo}\n\n` +
          `${t('cmd.sandbox.cloudTitle')}\n` +
          `${t('cmd.sandbox.endpoint', { val: cloudEndpoint })}\n` +
          `${t('cmd.sandbox.apiKey', { val: cloudKeyMasked })}\n\n` +
          `${t('cmd.sandbox.policyTitle')}\n` +
          `${t('cmd.sandbox.timeout', { ms: status.policy?.timeout_ms ?? 30000 })}\n` +
          `${t('cmd.sandbox.network', { val: status.policy?.allow_network ? t('cmd.sandbox.allowed') : t('cmd.sandbox.blocked') })}\n` +
          `${t('cmd.sandbox.maxMem', { mb: status.policy?.max_memory_mb ?? 512 })}\n\n` +
          `${t('cmd.sandbox.usageTitle')}\n` +
          `${t('cmd.sandbox.usageDriver')}\n` +
          `${t('cmd.sandbox.usageDriverHint')}\n` +
          `${t('cmd.sandbox.usageCloud')}\n` +
          t('cmd.sandbox.usageTest'),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    // 2. Driver switch
    if (sub === 'driver') {
      const targetDriver = args[1] as SandboxDriverType;
      const validDrivers: SandboxDriverType[] = ['host-jail', 'docker', 'cloud'];
      if (!targetDriver || !validDrivers.includes(targetDriver)) {
        return {
          output: t('cmd.sandbox.badDriver', { drivers: validDrivers.join(', ') }),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      sandboxManager.updateConfig({ driver: targetDriver });
      return {
        output: t('cmd.sandbox.driverSwitched', { driver: targetDriver }),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    // 3. Cloud MicroVM configuration
    if (sub === 'cloud') {
      const endpoint = args[1];
      const apiKey = args[2];
      const provider = (args[3] as any) || 'custom';

      if (!endpoint) {
        return {
          output: t('cmd.sandbox.cloudUsage'),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      const cloudConfig = {
        endpoint,
        apiKey: apiKey || undefined,
        provider,
      };

      config.set('sandbox.cloud', cloudConfig);
      sandboxManager.updateConfig({ cloud: cloudConfig });

      return {
        output:
          `${t('cmd.sandbox.cloudSaved')}\n` +
          `${t('cmd.sandbox.endpoint', { val: endpoint })}\n` +
          `${t('cmd.sandbox.provider', { provider })}\n` +
          `${t('cmd.sandbox.apiKey', { val: apiKey ? t('cmd.sandbox.configured') : t('cmd.sandbox.publicEndpoint') })}\n\n` +
          t('cmd.sandbox.cloudTip'),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    // 4. Test execution in active sandbox
    if (sub === 'test') {
      const rawAfterTest = typeof ctx?.rawInput === 'string'
        ? ctx.rawInput.replace(/^\/sandbox\s+test(?:\s+|$)/i, '').trim()
        : '';
      const cmdToRun = rawAfterTest || args.slice(1).join(' ').trim() || 'node -e "console.log(\'Sandbox probe OK\')"';
      try {
        const result = await sandboxManager.execute(cmdToRun, { timeoutMs: 10000 });
        const status = result.success ? t('cmd.sandbox.probeOk') : t('cmd.sandbox.probeFail');
        return {
          output:
            `${t('cmd.sandbox.probeHeader', { status })}\n` +
            `${t('cmd.sandbox.probeCmd', { cmd: cmdToRun })}\n` +
            `${t('cmd.sandbox.probeExit', { code: result.exitCode })}\n` +
            `${t('cmd.sandbox.probeDur', { ms: result.durationMs })}\n` +
            `• Stdout:\n${result.stdout ? result.stdout.trim() : t('common.empty')}\n` +
            `• Stderr:\n${result.stderr ? result.stderr.trim() : t('common.empty')}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return {
          output: t('cmd.sandbox.execFail', { error: err.message }),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
    }

    return {
      output: t('cmd.sandbox.usage'),
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export default sandboxHandler;
