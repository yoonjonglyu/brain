// src/commands/mcp.ts
// Native MCP Server Connection, Preset Catalog & Health Management Slash Command (/mcp)

import mcpClientManager from '../plugins/mcp/mcp-client.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

export const mcpHandler: SlashCommandHandler = {
  name: 'mcp',
  description:
    'Standard MCP server catalog, connection, and diagnostics (/mcp [list|catalog|install <preset>|add <name> <url|cmd>|tools <name>|ping <name>|enable|disable <name>|env <name> <K> <V>|remove <name>|reload])',
  category: 'tools',
  async execute(args: string[], _ctx: CommandContext): Promise<CommandExecutionResult> {
    const sub = (args[0] || 'list').toLowerCase();

    if (sub === 'catalog' || sub === 'store' || sub === 'available') {
      const catalog = mcpClientManager.listCatalog();
      const lines = [`=== 🔌 Official & Popular MCP Server Catalog (${catalog.length} presets) ===`];
      for (const item of catalog) {
        const badge = item.connected ? '🟢 connected' : item.configured ? '🟡 configured' : '⚪ available';
        const envHint =
          item.requiredEnv && item.requiredEnv.length > 0
            ? ` | env: ${item.requiredEnv.map((e) => e.name).join(', ')}`
            : '';
        lines.push(`  • ${item.id} [${item.category}] (${badge}) — ${item.description}${envHint}`);
      }
      lines.push('\n💡 Install preset: /mcp install <preset> [args...] [--name <alias>]');
      return { output: lines.join('\n'), stats: { apiCalls: 0, tokens: 0 } };
    }

    if (sub === 'install') {
      const presetId = (args[1] || '').trim();
      if (!presetId) {
        return {
          output:
            'Usage: /mcp install <preset> [extra-args...] [--name <alias>] [--no-connect]\nRun /mcp catalog to view available presets.',
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      let alias: string | undefined;
      let autoConnect = true;
      const extraArgs: string[] = [];
      for (let i = 2; i < args.length; i++) {
        if (args[i] === '--name' && args[i + 1]) {
          alias = args[++i];
        } else if (args[i] === '--no-connect') {
          autoConnect = false;
        } else {
          extraArgs.push(args[i]);
        }
      }
      try {
        const res = await mcpClientManager.installPreset(presetId, {
          name: alias,
          extraArgs,
          autoConnect,
        });
        if (res.connected) {
          return {
            output: `✅ MCP preset [${res.serverName}] installed & connected (${res.tools.length} tool(s) registered).`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
        if (res.missingEnv.length > 0) {
          const envHints = res.missingEnv.map((k) => `  • /mcp env ${res.serverName} ${k} <value>`).join('\n');
          return {
            output:
              `🟡 MCP preset [${res.serverName}] saved to mcp.json, but requires environment variable(s) before connecting:\n` +
              `${envHints}\n\nThen run: /mcp reload ${res.serverName}`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
        if (res.error) {
          return {
            output: `⚠️ MCP preset [${res.serverName}] saved to mcp.json, but initial connection failed: ${res.error}`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
        return {
          output: `🟡 MCP preset [${res.serverName}] saved to mcp.json (not connected). Run /mcp reload ${res.serverName} to connect.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return {
          output: `❌ Failed to install MCP preset [${presetId}]: ${err.message}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
    }

    if (sub === 'reload' || sub === 'connect') {
      const target = (args[1] || '').trim();
      if (target) {
        const cfg = mcpClientManager.loadConfig().mcpServers[target];
        if (!cfg) {
          return { output: `❌ Unregistered MCP server: ${target}`, stats: { apiCalls: 0, tokens: 0 } };
        }
        try {
          const tools = await mcpClientManager.connectServer(target, cfg);
          return {
            output: `✅ MCP server [${target}] reconnected (${tools.length} tool(s) registered).`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        } catch (err: any) {
          return {
            output: `❌ Failed to connect MCP server [${target}]: ${err.message}`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
      }

      const results = await mcpClientManager.connectAllConfigured();
      if (results.length === 0) {
        return {
          output: `ℹ️ No MCP servers configured. (${mcpClientManager.resolveDefaultConfigPath()})\nRun /mcp catalog to install a preset.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const lines = results.map(
        (r) => `  • ${r.name}: ${r.ok ? `✅ ${r.toolCount} tools registered` : `❌ Failed (${r.error})`}`
      );
      return {
        output: `=== 🔌 MCP Server Reconnection Results ===\n${lines.join('\n')}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'add') {
      const name = args[1];
      const target = args[2];
      if (!name || !target) {
        return {
          output:
            'Usage: /mcp add <name> <http-url | command> [args...]\nExample: /mcp add github npx -y @modelcontextprotocol/server-github',
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const isUrl = /^https?:\/\//i.test(target);
      try {
        const tools = await mcpClientManager.addServer(
          name,
          isUrl ? { transport: 'http', url: target } : { transport: 'stdio', command: target, args: args.slice(3) },
          true
        );
        return {
          output: `✅ MCP server [${name}] connected and ${tools.length} tools registered!`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return {
          output: `❌ Failed to connect MCP server [${name}]: ${err.message}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
    }

    if (sub === 'enable' || sub === 'disable') {
      const name = args[1];
      if (!name) return { output: `Usage: /mcp ${sub} <name>`, stats: { apiCalls: 0, tokens: 0 } };
      const res = await mcpClientManager.setServerEnabled(name, sub === 'enable');
      if (!res.ok) {
        return { output: `❌ ${res.error || 'Failed to update server'}`, stats: { apiCalls: 0, tokens: 0 } };
      }
      return {
        output:
          sub === 'enable'
            ? `🟢 MCP server [${name}] enabled & connected (${res.toolCount} tool(s)).`
            : `⏸️ MCP server [${name}] disabled & disconnected.`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'env') {
      const name = args[1];
      const key = args[2];
      const value = args.slice(3).join(' ');
      if (!name || !key || !value) {
        return {
          output: 'Usage: /mcp env <server-name> <ENV_KEY> <value-or-${ENV_VAR}>',
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const res = await mcpClientManager.setServerEnv(name, key, value);
      if (!res.ok) {
        return { output: `❌ ${res.error}`, stats: { apiCalls: 0, tokens: 0 } };
      }
      return {
        output: res.reconnected
          ? `✅ Updated env [${key}] on MCP server [${name}] and reconnected.`
          : res.error
            ? `⚠️ Updated env [${key}] on [${name}], but reconnect failed: ${res.error}`
            : `✅ Updated env [${key}] on MCP server [${name}]. Run /mcp reload ${name} to connect.`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'tools' || sub === 'inspect' || sub === 'info') {
      const name = args[1];
      if (!name) return { output: 'Usage: /mcp tools <name>', stats: { apiCalls: 0, tokens: 0 } };
      const details = mcpClientManager.getServerDetails(name);
      if (!details) {
        return { output: `❌ Unregistered MCP server: ${name}`, stats: { apiCalls: 0, tokens: 0 } };
      }
      const lines = [
        `=== 🔌 MCP Server: ${details.name} [${details.transport}] ===`,
        `Status: ${details.connected ? '🟢 Connected' : details.enabled ? '⚪ Disconnected' : '⏸️ Disabled'}${details.sessionId ? ` (session: ${details.sessionId})` : ''}`,
      ];
      if (details.command) lines.push(`Command: ${details.command} ${(details.args || []).join(' ')}`.trim());
      if (details.url) lines.push(`URL: ${details.url}`);
      if (Object.keys(details.env).length > 0) {
        lines.push(`Env: ${Object.entries(details.env).map(([k, v]) => `${k}=${v}`).join(', ')}`);
      }
      if (details.lastError) lines.push(`Last Error: ${details.lastError}`);
      lines.push(`\nTools (${details.tools.length}):`);
      if (details.tools.length === 0) {
        lines.push('  (none)');
      } else {
        for (const t of details.tools) {
          lines.push(`  • ${t.name}${t.description ? ` — ${t.description}` : ''}`);
        }
      }
      if (details.resources.length > 0) {
        lines.push(`\nResources (${details.resources.length}):`);
        for (const r of details.resources.slice(0, 10)) {
          lines.push(`  • ${r.name} (${r.uri})`);
        }
      }
      if (details.prompts.length > 0) {
        lines.push(`\nPrompts (${details.prompts.length}):`);
        for (const p of details.prompts.slice(0, 10)) {
          lines.push(`  • ${p.name}${p.description ? ` — ${p.description}` : ''}`);
        }
      }
      if (details.stderrTail.length > 0) {
        lines.push(`\nRecent stderr:\n  ${details.stderrTail.join('\n  ')}`);
      }
      return { output: lines.join('\n'), stats: { apiCalls: 0, tokens: 0 } };
    }

    if (sub === 'ping' || sub === 'test' || sub === 'health') {
      const name = args[1];
      if (!name) return { output: 'Usage: /mcp ping <name>', stats: { apiCalls: 0, tokens: 0 } };
      const health = await mcpClientManager.pingServer(name);
      return {
        output: health.ok
          ? `🟢 MCP server [${name}] healthy (${health.latencyMs}ms, ${health.toolCount} tools, ${health.resourceCount} resources, ${health.promptCount} prompts).`
          : `🔴 MCP server [${name}] unhealthy (${health.error || 'unknown error'}).`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'remove' || sub === 'rm') {
      const name = args[1];
      if (!name) return { output: 'Usage: /mcp remove <name>', stats: { apiCalls: 0, tokens: 0 } };
      const removed = await mcpClientManager.removeServer(name);
      return {
        output: removed ? `🗑️ MCP server [${name}] removed.` : `❌ Unregistered MCP server: ${name}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    const servers = mcpClientManager.listServers();
    if (servers.length === 0) {
      return {
        output:
          `=== 🔌 MCP Server List ===\n⚪ No MCP servers connected.\n\n👉 Quick Start:\n` +
          `  • /mcp catalog  (browse official presets)\n` +
          `  • /mcp install context7\n` +
          `  • /mcp add my-http https://example.com/mcp`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
    const rows = servers.map((s) => {
      const status = s.connected
        ? `🟢 Connected (${s.toolCount} tools${s.resourceCount ? `, ${s.resourceCount} res` : ''}${s.promptCount ? `, ${s.promptCount} prompts` : ''})`
        : !s.enabled
          ? '⏸️ Disabled'
          : s.lastError
            ? `🔴 Error (${s.lastError.slice(0, 60)})`
            : '⚪ Idle';
      return `  • ${s.name} [${s.transport}] — ${status}`;
    });
    return {
      output:
        `=== 🔌 MCP Server List (${servers.length}) ===\n${rows.join('\n')}\n\n` +
        `Commands: /mcp catalog | /mcp install <preset> | /mcp add <name> <url|cmd> | /mcp tools <name> | /mcp ping <name> | /mcp enable|disable <name> | /mcp env <name> <K> <V> | /mcp remove <name> | /mcp reload`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};
