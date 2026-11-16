// src/commands/mcp.ts
// Native MCP Server Connection Management Slash Command (/mcp)

import mcpClientManager from '../plugins/mcp/mcp-client.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

export const mcpHandler: SlashCommandHandler = {
  name: 'mcp',
  description: '표준 MCP 서버 연결 및 툴 디스커버리 (/mcp [list|add <name> <url|cmd> [args...]|remove <name>|reload])',
  category: 'tools',
  async execute(args: string[], _ctx: CommandContext): Promise<CommandExecutionResult> {
    const sub = (args[0] || 'list').toLowerCase();

    if (sub === 'reload' || sub === 'connect') {
      const results = await mcpClientManager.connectAllConfigured();
      if (results.length === 0) {
        return {
          output: `ℹ️ 설정된 MCP 서버가 없습니다. (${mcpClientManager.resolveDefaultConfigPath()})`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const lines = results.map(
        (r) => `  • ${r.name}: ${r.ok ? `✅ ${r.toolCount}개 툴 등록됨` : `❌ 실패 (${r.error})`}`
      );
      return {
        output: `=== 🔌 MCP 서버 재연결 결과 ===\n${lines.join('\n')}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'add') {
      const name = args[1];
      const target = args[2];
      if (!name || !target) {
        return {
          output: '사용법: /mcp add <name> <http-url | command> [args...]\n예: /mcp add github npx -y @modelcontextprotocol/server-github',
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
          output: `✅ MCP 서버 [${name}] 연결 및 ${tools.length}개 툴 등록 완료!`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return {
          output: `❌ MCP 서버 [${name}] 연결 실패: ${err.message}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
    }

    if (sub === 'remove' || sub === 'rm') {
      const name = args[1];
      if (!name) return { output: '사용법: /mcp remove <name>', stats: { apiCalls: 0, tokens: 0 } };
      const removed = await mcpClientManager.removeServer(name);
      return {
        output: removed ? `🗑️ MCP 서버 [${name}] 제거됨.` : `❌ 등록되지 않은 MCP 서버: ${name}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    const servers = mcpClientManager.listServers();
    if (servers.length === 0) {
      return {
        output: `=== 🔌 MCP 서버 목록 ===\n⚪ 연결된 MCP 서버가 없습니다.\n\n👉 추가 예시:\n  • /mcp add my-http https://example.com/mcp\n  • /mcp add fs npx -y @modelcontextprotocol/server-filesystem .`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
    const rows = servers.map(
      (s) => `  • ${s.name} [${s.transport}] — ${s.connected ? `🟢 연결됨 (${s.toolCount} tools)` : '⚪ 대기중'}`
    );
    return {
      output: `=== 🔌 MCP 서버 목록 (${servers.length}) ===\n${rows.join('\n')}`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};
