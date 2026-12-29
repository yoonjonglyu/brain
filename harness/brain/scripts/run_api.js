// scripts/run_api.js
// Lightweight launcher for `brain serve` / `brain web` / `brain api`.
// Prefers compiled dist/server.js or live TS source in apps/api during dev,
// and falls back to dist/bundled-apps/api/dist/server.js for production npm installs.

import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';

function resolveApiEntry() {
  const pkgRoot = path.resolve(import.meta.dirname, '..');
  const workspaceDist = path.resolve(pkgRoot, '../../apps/api/dist/server.js');
  const workspaceSrc = path.resolve(pkgRoot, '../../apps/api/src/server.ts');
  const bundledDist = path.resolve(pkgRoot, 'dist/bundled-apps/api/dist/server.js');
  const forceProd = process.env.BRAIN_DEV === '0' || process.env.NODE_ENV === 'production';

  if (!forceProd && fs.existsSync(workspaceDist)) {
    return { file: workspaceDist, isTs: false };
  }
  if (!forceProd && fs.existsSync(workspaceSrc)) {
    return { file: workspaceSrc, isTs: true };
  }
  if (fs.existsSync(bundledDist)) {
    return { file: bundledDist, isTs: false };
  }
  if (fs.existsSync(workspaceDist)) {
    return { file: workspaceDist, isTs: false };
  }
  if (fs.existsSync(workspaceSrc)) {
    return { file: workspaceSrc, isTs: true };
  }
  return null;
}

const entry = resolveApiEntry();
if (!entry) {
  console.error('Unified API app (@ryuis-brain/api) not found. Run `pnpm --filter @ryuis-brain/api run build` or check your installation.');
  process.exit(1);
}

// Normalize bare leading subcommand (`serve` / `web` / `api`) and optional positional port number.
const rawArgs = process.argv.slice(2);
const stripped =
  rawArgs[0] && ['serve', 'web', 'api'].includes(rawArgs[0].toLowerCase())
    ? rawArgs.slice(1)
    : rawArgs;
const normalizedArgs =
  stripped[0] && /^\d+$/.test(stripped[0])
    ? ['--port', stripped[0], ...stripped.slice(1)]
    : stripped;

process.argv = [process.argv[0], entry.file, ...normalizedArgs];

if (entry.isTs) {
  const { register } = await import('tsx/esm/api');
  register();
}

await import(pathToFileURL(entry.file).href);
