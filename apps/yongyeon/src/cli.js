#!/usr/bin/env node
// apps/yongyeon/src/cli.js
// Headless CLI inspector & server launcher for Yongyeon (龍淵).

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveDefaultYongyeonDbPath } from './store/sqlite-store.js';
import { handleModCommand } from './cli/mod.js';
import { handleAvatarCommand } from './cli/avatar.js';
import { handleServeCommand } from './cli/serve.js';
import { handleMcpCommand } from './cli/mcp.js';
import { handleWorldCommand } from './cli/world.js';

const CLI_DIR = path.dirname(fileURLToPath(import.meta.url));
const AVATAR_CMDS = new Set(['avatar-catalog', 'avatar-status', 'avatar-reset', 'avatar-setup']);
const MCP_CMDS = new Set(['mcp', 'mcp-install']);

function parseFlags(argv) {
  const flags = {};
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    } else {
      rest.push(a);
    }
  }
  return { flags, rest };
}

async function main() {
  const { flags, rest } = parseFlags(process.argv.slice(2));
  const cmd = (rest[0] || 'inspect').toLowerCase();
  const dbPath = flags.db ? String(flags.db) : resolveDefaultYongyeonDbPath();
  const avatarsDir = path.join(path.dirname(path.resolve(dbPath)), 'avatars');
  const avatarMetaPath = path.join(avatarsDir, 'avatar.meta.json');

  if (cmd === 'mod') {
    await handleModCommand({ flags, rest, dbPath });
    return;
  }
  if (AVATAR_CMDS.has(cmd)) {
    await handleAvatarCommand({ cmd, flags, avatarsDir, avatarMetaPath, cliDir: CLI_DIR });
    return;
  }
  if (cmd === 'serve') {
    await handleServeCommand({ flags, dbPath });
    return;
  }
  if (MCP_CMDS.has(cmd)) {
    await handleMcpCommand({ cmd, flags, cliDir: CLI_DIR });
    return;
  }
  await handleWorldCommand({ cmd, flags, rest, dbPath });
}

main().catch((err) => {
  console.error('Yongyeon CLI error:', err?.message || err);
  process.exit(1);
});
