import { cliLabel, cliMessage } from './locale-messages.js';
// src/commands/mcp.ts
// Native MCP Server Connection, Preset Catalog & Health Management Slash Command (/mcp)

import mcpClientManager from '../plugins/mcp/mcp-client.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

export const mcpHandler: SlashCommandHandler = {
  name: 'mcp',
  descriptionKo: "MCP 도구 연결·설치·관리",
  description:
    'Standard MCP server catalog, connection, and diagnostics (/mcp [list|catalog|install <preset>|add <name> <url|cmd>|tools <name>|ping <name>|enable|disable <name>|env <name> <K> <V>|remove <name>|reload])',
  category: 'tools',
  usage: '[catalog|install|list|add|remove]',
  async execute(args: string[], _ctx: CommandContext): Promise<CommandExecutionResult> {
    const sub = (args[0] || 'list').toLowerCase();

    if (sub === 'catalog' || sub === 'store' || sub === 'available') {
      const catalog = mcpClientManager.listCatalog();
      const lines = [cliMessage("=== 🔌 공식 및 인기 MCP 서버 카탈로그 ({0} 프리셋) ===")`=== 🔌 Official & Popular MCP Server Catalog (${catalog.length} presets) ===`];
      for (const item of catalog) {
        const badge = item.connected ? cliLabel('🟢 connected', "🟢 연결됨") : item.configured ? cliLabel('🟡 configured', "🟡 설정됨") : cliLabel('⚪ available', "⚪ 사용 가능");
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
            output: cliMessage("✅ MCP preset [{0}] 설치 및 연결되었습니다 ({1}개 도구 등록).")`✅ MCP preset [${res.serverName}] installed & connected (${res.tools.length} tool(s) registered).`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
        if (res.missingEnv.length > 0) {
          const envHints = res.missingEnv.map((k) => `  • /mcp env ${res.serverName} ${k} <value>`).join('\n');
          return {
            output:
              cliMessage("🟡 MCP preset [{0}] mcp.json에 저장했습니다. 연결하려면 환경 변수를 설정해야 합니다:\n")`🟡 MCP preset [${res.serverName}] saved to mcp.json, but requires environment variable(s) before connecting:\n` +
              cliMessage("{0}\n\n이후 실행: /mcp reload {1}")`${envHints}\n\nThen run: /mcp reload ${res.serverName}`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
        if (res.error) {
          return {
            output: cliMessage("⚠️ MCP preset [{0}] mcp.json에 저장했으나 초기 연결에 실패했습니다: {1}")`⚠️ MCP preset [${res.serverName}] saved to mcp.json, but initial connection failed: ${res.error}`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
        return {
          output: cliMessage("🟡 MCP preset [{0}] mcp.json에 저장했습니다(미연결). 다음 명령 실행: /mcp reload {1} (연결)")`🟡 MCP preset [${res.serverName}] saved to mcp.json (not connected). Run /mcp reload ${res.serverName} to connect.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return {
          output: cliMessage("❌ MCP 프리셋 설치 실패 [{0}]: {1}")`❌ Failed to install MCP preset [${presetId}]: ${err.message}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
    }

    if (sub === 'reload' || sub === 'connect') {
      const target = (args[1] || '').trim();
      if (target) {
        const cfg = mcpClientManager.loadConfig().mcpServers[target];
        if (!cfg) {
          return { output: cliMessage("❌ 등록되지 않은 MCP 서버: {0}")`❌ Unregistered MCP server: ${target}`, stats: { apiCalls: 0, tokens: 0 } };
        }
        try {
          const tools = await mcpClientManager.connectServer(target, cfg);
          return {
            output: cliMessage("✅ MCP server [{0}] 다시 연결되었습니다 ({1}개 도구 등록).")`✅ MCP server [${target}] reconnected (${tools.length} tool(s) registered).`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        } catch (err: any) {
          return {
            output: cliMessage("❌ MCP 서버 연결 실패 [{0}]: {1}")`❌ Failed to connect MCP server [${target}]: ${err.message}`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
      }

      const results = await mcpClientManager.connectAllConfigured();
      if (results.length === 0) {
        return {
          output: cliMessage("ℹ️ 설정된 MCP 서버가 없습니다. ({0})\n/mcp catalog에서 프리셋을 선택하세요.")`ℹ️ No MCP servers configured. (${mcpClientManager.resolveDefaultConfigPath()})\nRun /mcp catalog to install a preset.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const lines = results.map(
        (r) => `  • ${r.name}: ${r.ok ? `✅ ${r.toolCount} tools registered` : `❌ Failed (${r.error})`}`
      );
      return {
        output: cliMessage("=== 🔌 MCP 서버 재연결 결과 ===\n{0}")`=== 🔌 MCP Server Reconnection Results ===\n${lines.join('\n')}`,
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
          output: cliMessage("✅ MCP server [{0}] 연결 완료: {1}개 도구 등록!")`✅ MCP server [${name}] connected and ${tools.length} tools registered!`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return {
          output: cliMessage("❌ MCP 서버 연결 실패 [{0}]: {1}")`❌ Failed to connect MCP server [${name}]: ${err.message}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
    }

    if (sub === 'enable' || sub === 'disable') {
      const name = args[1];
      if (!name) return { output: cliMessage("사용법: /mcp {0} <name>")`Usage: /mcp ${sub} <name>`, stats: { apiCalls: 0, tokens: 0 } };
      const res = await mcpClientManager.setServerEnabled(name, sub === 'enable');
      if (!res.ok) {
        return { output: `❌ ${res.error || 'Failed to update server'}`, stats: { apiCalls: 0, tokens: 0 } };
      }
      return {
        output:
          sub === 'enable'
            ? cliMessage("🟢 MCP server [{0}] 활성화 및 연결 완료 ({1}개 도구).")`🟢 MCP server [${name}] enabled & connected (${res.toolCount} tool(s)).`
            : cliMessage("⏸️ MCP server [{0}] 비활성화 및 연결 해제되었습니다.")`⏸️ MCP server [${name}] disabled & disconnected.`,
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
          ? cliMessage("✅ 환경 변수 변경: [{0}] on MCP server [{1}] and 다시 연결되었습니다.")`✅ Updated env [${key}] on MCP server [${name}] and reconnected.`
          : res.error
            ? cliMessage("⚠️ 환경 변수 변경: [{0}] on [{1}], 재연결 실패: {2}")`⚠️ Updated env [${key}] on [${name}], but reconnect failed: ${res.error}`
            : cliMessage("✅ 환경 변수 변경: [{0}] on MCP server [{1}]. /mcp reload 실행 {2} (연결)")`✅ Updated env [${key}] on MCP server [${name}]. Run /mcp reload ${name} to connect.`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'tools' || sub === 'inspect' || sub === 'info') {
      const name = args[1];
      if (!name) return { output: cliLabel('Usage: /mcp tools <name>', "사용법: /mcp tools <name>"), stats: { apiCalls: 0, tokens: 0 } };
      const details = mcpClientManager.getServerDetails(name);
      if (!details) {
        return { output: cliMessage("❌ 등록되지 않은 MCP 서버: {0}")`❌ Unregistered MCP server: ${name}`, stats: { apiCalls: 0, tokens: 0 } };
      }
      const lines = [
        cliMessage("=== 🔌 MCP 서버: {0} [{1}] ===")`=== 🔌 MCP Server: ${details.name} [${details.transport}] ===`,
        `Status: ${details.connected ? cliLabel('🟢 Connected', "🟢 연결됨") : details.enabled ? cliLabel('⚪ Disconnected', "⚪ 연결 해제") : cliLabel('⏸️ Disabled', "⏸️ 비활성화")}${details.sessionId ? ` (session: ${details.sessionId})` : ''}`,
      ];
      if (details.command) lines.push(cliMessage("명령: {0} {1}")`Command: ${details.command} ${(details.args || []).join(' ')}`.trim());
      if (details.url) lines.push(`URL: ${details.url}`);
      if (Object.keys(details.env).length > 0) {
        lines.push(`Env: ${Object.entries(details.env).map(([k, v]) => `${k}=${v}`).join(', ')}`);
      }
      if (details.lastError) lines.push(cliMessage("최근 오류: {0}")`Last Error: ${details.lastError}`);
      lines.push(cliMessage("\n도구 ({0}):")`\nTools (${details.tools.length}):`);
      if (details.tools.length === 0) {
        lines.push(cliLabel('  (none)', "  (없음)"));
      } else {
        for (const t of details.tools) {
          lines.push(`  • ${t.name}${t.description ? ` — ${t.description}` : ''}`);
        }
      }
      if (details.resources.length > 0) {
        lines.push(cliMessage("\n리소스 ({0}):")`\nResources (${details.resources.length}):`);
        for (const r of details.resources.slice(0, 10)) {
          lines.push(`  • ${r.name} (${r.uri})`);
        }
      }
      if (details.prompts.length > 0) {
        lines.push(cliMessage("\n프롬프트 ({0}):")`\nPrompts (${details.prompts.length}):`);
        for (const p of details.prompts.slice(0, 10)) {
          lines.push(`  • ${p.name}${p.description ? ` — ${p.description}` : ''}`);
        }
      }
      if (details.stderrTail.length > 0) {
        lines.push(cliMessage("\n최근 stderr:\n  {0}")`\nRecent stderr:\n  ${details.stderrTail.join('\n  ')}`);
      }
      return { output: lines.join('\n'), stats: { apiCalls: 0, tokens: 0 } };
    }

    if (sub === 'ping' || sub === 'test' || sub === 'health') {
      const name = args[1];
      if (!name) return { output: cliLabel('Usage: /mcp ping <name>', "사용법: /mcp ping <name>"), stats: { apiCalls: 0, tokens: 0 } };
      const health = await mcpClientManager.pingServer(name);
      return {
        output: health.ok
          ? cliMessage("🟢 MCP server [{0}] 정상 ({1}ms, {2} 도구, {3} 리소스, {4} 프롬프트).")`🟢 MCP server [${name}] healthy (${health.latencyMs}ms, ${health.toolCount} tools, ${health.resourceCount} resources, ${health.promptCount} prompts).`
          : cliMessage("🔴 MCP server [{0}] 비정상 ({1}).")`🔴 MCP server [${name}] unhealthy (${health.error || 'unknown error'}).`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'remove' || sub === 'rm') {
      const name = args[1];
      if (!name) return { output: cliLabel('Usage: /mcp remove <name>', "사용법: /mcp remove <name>"), stats: { apiCalls: 0, tokens: 0 } };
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
          cliMessage("=== 🔌 MCP 서버 목록 ===\n⚪ 연결된 MCP 서버가 없습니다.\n\n👉 빠른 시작:\n")`=== 🔌 MCP Server List ===\n⚪ No MCP servers connected.\n\n👉 Quick Start:\n` +
          cliMessage("  • /mcp catalog  (browse official 프리셋)\n")`  • /mcp catalog  (browse official presets)\n` +
          `  • /mcp install context7\n` +
          `  • /mcp add my-http https://example.com/mcp`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
    const rows = servers.map((s) => {
      const status = s.connected
        ? `🟢 Connected (${s.toolCount} tools${s.resourceCount ? `, ${s.resourceCount} res` : ''}${s.promptCount ? `, ${s.promptCount} prompts` : ''})`
        : !s.enabled
          ? cliLabel('⏸️ Disabled', "⏸️ 비활성화")
          : s.lastError
            ? `🔴 Error (${s.lastError.slice(0, 60)})`
            : cliLabel('⚪ Idle', "⚪ 대기");
      return `  • ${s.name} [${s.transport}] — ${status}`;
    });
    return {
      output:
        cliMessage("=== 🔌 MCP 서버 목록 ({0}) ===\n{1}\n\n")`=== 🔌 MCP Server List (${servers.length}) ===\n${rows.join('\n')}\n\n` +
        cliMessage("명령: /mcp catalog | /mcp install <preset> | /mcp add <name> <url|cmd> | /mcp tools <name> | /mcp ping <name> | /mcp enable|disable <name> | /mcp env <name> <K> <V> | /mcp remove <name> | /mcp reload")`Commands: /mcp catalog | /mcp install <preset> | /mcp add <name> <url|cmd> | /mcp tools <name> | /mcp ping <name> | /mcp enable|disable <name> | /mcp env <name> <K> <V> | /mcp remove <name> | /mcp reload`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};
