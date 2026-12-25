// scripts/run_yongyeon.js
// Lightweight launcher for `brain yongyeon [serve|inspect|tick|act|sim|replay]`.
// Prefers live monorepo source in dev; uses dist/bundled-apps/yongyeon in production npm installs.

import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';

const EXPLICIT_SUBCOMMANDS = new Set([
  'inspect',
  'tick',
  'act',
  'sim',
  'replay',
  'serve',
  'avatar-setup',
  'avatar-status',
  'avatar-reset',
  'help',
]);

function resolveYongyeonCli() {
  const bundledCli = path.resolve(import.meta.dirname, '../dist/bundled-apps/yongyeon/src/cli.js');
  const workspaceCli = path.resolve(import.meta.dirname, '../../../apps/yongyeon/src/cli.js');
  const forceProd = process.env.BRAIN_DEV === '0' || process.env.NODE_ENV === 'production';

  if (!forceProd && fs.existsSync(workspaceCli)) return workspaceCli;
  if (fs.existsSync(bundledCli)) return bundledCli;
  if (fs.existsSync(workspaceCli)) return workspaceCli;
  return null;
}

const cliPath = resolveYongyeonCli();
if (!cliPath) {
  console.error('Yongyeon (龍淵) bundle not found. Run `npm run build` in harness/brain or check your installation.');
  process.exit(1);
}

// Strip the leading `yongyeon` token; default bare `brain yongyeon [--port ...]` to `serve`.
const subArgs = process.argv.slice(3);
const first = subArgs[0]?.toLowerCase();
const normalizedArgs = first && EXPLICIT_SUBCOMMANDS.has(first) ? subArgs : ['serve', ...subArgs];
process.argv = [process.argv[0], cliPath, ...normalizedArgs];

await import(pathToFileURL(cliPath).href);
