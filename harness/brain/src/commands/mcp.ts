// src/commands/mcp.ts
// Native MCP Server Connection Management Slash Command (/mcp)

import mcpClientManager from '../plugins/mcp/mcp-client.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

export const mcpHandler: SlashCommandHandler = {
  name: 'mcp',
  description: 'Standard MCP server connection and tool discovery (/mcp [list|add <name> <url|cmd> [args...]|remove <name>|reload])',
  category: 'tools',
  async execute(args: string[], _ctx: CommandContext): Promise<CommandExecutionResult> {
    const sub = (args[0] || 'list').toLowerCase();

    if (sub === 'reload' || sub === 'connect') {
      const results = await mcpClientManager.connectAllConfigured();
      if (results.length === 0) {
        return {
          output: `ℹ️ No MCP servers configured. (${mcpClientManager.resolveDefaultConfigPath()})`,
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
          output: 'Usage: /mcp add <name> <http-url | command> [args...]\nExample: /mcp add github npx -y @modelcontextprotocol/server-github',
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
        output: `=== 🔌 MCP Server List ===\n⚪ No MCP servers connected.\n\n👉 Examples:\n  • /mcp add my-http https://example.com/mcp\n  • /mcp add fs npx -y @modelcontextprotocol/server-filesystem .`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
    const rows = servers.map(
      (s) => `  • ${s.name} [${s.transport}] — ${s.connected ? `🟢 Connected (${s.toolCount} tools)` : '⚪ Idle'}`
    );
    return {
      output:
        `=== 🔌 MCP Server List (${servers.length}) ===\n${rows.join('\n')}\n\n` +
        `Commands: /mcp add <name> <url|cmd> [args...] | /mcp remove|rm <name> | /mcp reload`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};
