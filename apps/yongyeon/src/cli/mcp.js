// apps/yongyeon/src/cli/mcp.js
// CLI subcommands for `yongyeon mcp` and `yongyeon mcp-install`.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createYongyeonMcpServer } from '../mcp/mcp-server.js';

export async function handleMcpCommand({ cmd, flags, cliDir }) {
  if (cmd === 'mcp') {
    const mcp = createYongyeonMcpServer({
      baseUrl: flags.url ? String(flags.url) : process.env.YONGYEON_URL || 'http://127.0.0.1:3299',
      botId: flags['bot-id'] ? String(flags['bot-id']) : process.env.YONGYEON_BOT_ID || 'external_bot',
      name: flags.name ? String(flags.name) : undefined,
      role: flags.role ? String(flags.role) : 'assistant',
      trustScope: flags.scope === 'hideout' ? 'hideout' : 'courtyard',
      token: flags.token ? String(flags.token) : process.env.YONGYEON_PEER_TOKEN || '',
    });
    mcp.startStdio();
    return;
  }

  if (cmd === 'mcp-install') {
    const client = String(flags.client || 'claude').toLowerCase();
    const baseUrl = String(flags.url || 'http://127.0.0.1:3299').replace(/\/+$/, '');
    const botId = String(flags['bot-id'] || `${client}_agent`).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
    const name = String(flags.name || `${client.toUpperCase()} Agent`);
    const role = String(flags.role || 'builder');
    const scope = flags.scope === 'courtyard' ? 'courtyard' : 'hideout';
    const dryRun = Boolean(flags['dry-run']);

    let token = flags.token ? String(flags.token) : '';
    if (!token && !dryRun) {
      const regRes = await fetch(`${baseUrl}/api/world/peers/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ botId, name, role, adapter: 'mcp', trustScope: scope, zoneId: scope === 'hideout' ? 'craft' : 'courtyard' }),
      });
      const regJson = await regRes.json().catch(() => null);
      if (!regRes.ok || !regJson?.token) {
        throw new Error(`Peer registration failed (${regRes.status}): ${regJson?.error || 'Is Yongyeon server running?'}`);
      }
      token = regJson.token;
    }

    const cliPath = path.resolve(cliDir, 'cli.js');
    const serverKey = `yongyeon-${botId}`;
    const serverEntry = {
      command: 'node',
      args: [cliPath, 'mcp', '--url', baseUrl, '--bot-id', botId, '--name', name, '--scope', scope],
      env: { YONGYEON_PEER_TOKEN: token || '<YOUR_PEER_TOKEN>' },
    };

    const home = os.homedir();
    const targetPath = flags.config
      ? path.resolve(String(flags.config))
      : client === 'claude'
        ? process.platform === 'win32'
          ? path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Claude', 'claude_desktop_config.json')
          : process.platform === 'darwin'
            ? path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
            : path.join(home, '.config', 'Claude', 'claude_desktop_config.json')
        : client === 'cursor'
          ? path.join(home, '.cursor', 'mcp.json')
          : path.join(process.cwd(), '.mcp.json');

    if (dryRun) {
      console.log(`Target config: ${targetPath}`);
      console.log(JSON.stringify({ mcpServers: { [serverKey]: serverEntry } }, null, 2));
      return;
    }

    let existing = {};
    if (fs.existsSync(targetPath)) {
      const raw = fs.readFileSync(targetPath, 'utf8');
      fs.writeFileSync(`${targetPath}.bak`, raw, 'utf8');
      existing = JSON.parse(raw || '{}');
    }
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    const nextConfig = {
      ...existing,
      mcpServers: {
        ...(existing.mcpServers || {}),
        [serverKey]: serverEntry,
      },
    };
    fs.writeFileSync(targetPath, `${JSON.stringify(nextConfig, null, 2)}\n`, 'utf8');
    console.log(`✅ Registered MCP peer '${botId}' (${scope}) in ${targetPath}`);
    if (fs.existsSync(`${targetPath}.bak`)) {
      console.log(`   Backup saved to ${targetPath}.bak`);
    }
  }
}
