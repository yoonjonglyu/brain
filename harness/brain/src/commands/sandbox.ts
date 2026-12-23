// src/commands/sandbox.ts
// Sandbox Isolation & Cloud MicroVM Management Slash Command: /sandbox

import { sandboxManager } from '../core/sandbox/index.js';
import config from '../infra/config/index.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';
import type { SandboxDriverType } from 'types';

export const sandboxHandler: SlashCommandHandler = {
  name: 'sandbox',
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
          const isActive = name === status.activeDriver ? ' (Active)' : '';
          return `  ${mark} ${name.padEnd(12)}: Available: ${info.available}${isActive}`;
        })
        .join('\n');

      const cloudConfig = config.get('sandbox.cloud', {}) as any;
      const cloudEndpoint = cloudConfig.endpoint || process.env.BRAIN_CLOUD_SANDBOX_URL || '(Not set)';
      const cloudKeyMasked = cloudConfig.apiKey
        ? cloudConfig.apiKey.substring(0, 4) + '***'
        : (process.env.BRAIN_CLOUD_SANDBOX_KEY ? '***(env)' : '(Not set)');

      return {
        output:
          `=== 🛡️ Brain Sandbox Isolation Framework ===\n` +
          `• Enabled:          ${status.enabled ? 'Yes' : 'No'}\n` +
          `• Active Driver:    ${status.activeDriver}\n` +
          `• Fallback to Host: ${status.fallbackToHost ? 'Yes' : 'No'}\n\n` +
          `[Driver Availability]\n${driversInfo}\n\n` +
          `[Cloud MicroVM Config]\n` +
          `• Endpoint: ${cloudEndpoint}\n` +
          `• API Key:  ${cloudKeyMasked}\n\n` +
          `[Active Policy]\n` +
          `• Timeout:     ${status.policy?.timeout_ms ?? 30000}ms\n` +
          `• Network:     ${status.policy?.allow_network ? 'Allowed' : 'Blocked'}\n` +
          `• Max Memory:  ${status.policy?.max_memory_mb ?? 512}MB\n\n` +
          `Usage:\n` +
          `• Switch driver:   /sandbox driver <host-jail|docker|cloud>\n` +
          `    (host-jail=local path/process guard, docker=container isolation, cloud=remote MicroVM)\n` +
          `• Configure cloud: /sandbox cloud <url> [apiKey] [provider: custom|e2b|modal]\n` +
          `• Test execution:  /sandbox test [command]`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    // 2. Driver switch
    if (sub === 'driver') {
      const targetDriver = args[1] as SandboxDriverType;
      const validDrivers: SandboxDriverType[] = ['host-jail', 'docker', 'cloud'];
      if (!targetDriver || !validDrivers.includes(targetDriver)) {
        return {
          output: `❌ Unsupported driver. Available drivers: [${validDrivers.join(', ')}]`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      sandboxManager.updateConfig({ driver: targetDriver });
      return {
        output: `✅ Active sandbox driver switched to '${targetDriver}'.`,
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
          output: `Usage: /sandbox cloud <url> [apiKey] [provider: custom|e2b|modal]`,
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
          `✅ [Cloud MicroVM Configured]\n` +
          `• Endpoint: ${endpoint}\n` +
          `• Provider: ${provider}\n` +
          `• API Key:  ${apiKey ? 'Configured' : 'Not set (public endpoint)'}\n\n` +
          `💡 Switch driver with '/sandbox driver cloud' to enable remote MicroVM isolated execution.`,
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
        const status = result.success ? '✅ SUCCESS' : '❌ FAILED';
        return {
          output:
            `=== 🧪 Sandbox Execution Probe (${status}) ===\n` +
            `• Command:     ${cmdToRun}\n` +
            `• Exit Code:   ${result.exitCode}\n` +
            `• Duration:    ${result.durationMs}ms\n` +
            `• Stdout:\n${result.stdout ? result.stdout.trim() : '(empty)'}\n` +
            `• Stderr:\n${result.stderr ? result.stderr.trim() : '(empty)'}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return {
          output: `❌ Sandbox execution failed: ${err.message}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
    }

    return {
      output: `Usage: /sandbox [status|driver <name>|cloud <url> [key]|test [command]]`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export default sandboxHandler;
