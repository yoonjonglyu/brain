// scripts/app-launcher.js
// Unified declarative launcher for Brain companion apps (api, cockpit, yongyeon, live-control, gateway).
// Eliminates duplicated dev/bundled path resolution, tsx registration, and argv normalization.

import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';

const YONGYEON_SUBCOMMANDS = new Set([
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

function normalizeApiArgs(rawArgs) {
  const first = rawArgs[0];
  if (first && /^\d+$/.test(first)) {
    return ['--port', first, ...rawArgs.slice(1)];
  }
  return rawArgs;
}

function normalizeYongyeonArgs(rawArgs) {
  const first = rawArgs[0]?.toLowerCase();
  return first && YONGYEON_SUBCOMMANDS.has(first) ? rawArgs : ['serve', ...rawArgs];
}

export const APP_REGISTRY = Object.freeze({
  api: Object.freeze({
    name: 'api',
    label: 'Unified API (@ryuis-brain/api)',
    aliases: ['serve', 'web'],
    workspaceDist: '../../apps/api/dist/server.js',
    workspaceSrc: '../../apps/api/src/server.ts',
    bundledDist: 'dist/bundled-apps/api/dist/server.js',
    normalizeArgs: normalizeApiArgs,
  }),
  cockpit: Object.freeze({
    name: 'cockpit',
    label: 'Web Cockpit (@ryuis-brain/cockpit)',
    aliases: [],
    workspaceDist: '../../apps/cockpit/src/server.js',
    workspaceSrc: null,
    bundledDist: 'dist/bundled-apps/cockpit/src/server.js',
    normalizeArgs: (args) => args,
  }),
  yongyeon: Object.freeze({
    name: 'yongyeon',
    label: 'Yongyeon (龍淵)',
    aliases: [],
    workspaceDist: '../../apps/yongyeon/src/cli.js',
    workspaceSrc: null,
    bundledDist: 'dist/bundled-apps/yongyeon/src/cli.js',
    normalizeArgs: normalizeYongyeonArgs,
  }),
  'live-control': Object.freeze({
    name: 'live-control',
    label: 'Live Control (@ryuis-brain/live-control)',
    aliases: ['live'],
    workspaceDist: null,
    workspaceSrc: '../../apps/live-control/src/server.ts',
    bundledDist: null,
    normalizeArgs: (args) => args,
  }),
  gateway: Object.freeze({
    name: 'gateway',
    label: 'Messenger & IPC Gateway (@ryuis-brain/gateway)',
    aliases: [],
    delegateScript: 'scripts/run_gateway.js',
    normalizeArgs: (args) => args,
  }),
});

/**
 * Maps a leading CLI token (e.g. 'serve', 'web', 'api', 'live', 'yongyeon', 'gateway') to its registry key.
 */
export function resolveSubcommandApp(token) {
  const key = String(token || '').toLowerCase().trim();
  if (!key) return null;
  if (Object.prototype.hasOwnProperty.call(APP_REGISTRY, key)) return key;
  for (const [name, spec] of Object.entries(APP_REGISTRY)) {
    if (Array.isArray(spec.aliases) && spec.aliases.includes(key)) {
      return name;
    }
  }
  return null;
}

/**
 * Resolves the concrete entrypoint file for a registered app.
 * Prefers workspace dist/src in dev (unless BRAIN_DEV=0 or NODE_ENV=production),
 * and falls back to dist/bundled-apps/<app> for installed npm consumers.
 */
export function resolveAppEntry(appName, pkgRoot = path.resolve(import.meta.dirname, '..')) {
  const spec = APP_REGISTRY[appName];
  if (!spec) return null;

  if (spec.delegateScript) {
    const delegatePath = path.resolve(pkgRoot, spec.delegateScript);
    return fs.existsSync(delegatePath) ? { file: delegatePath, isTs: false, isDelegate: true } : null;
  }

  const workspaceDist = spec.workspaceDist ? path.resolve(pkgRoot, spec.workspaceDist) : null;
  const workspaceSrc = spec.workspaceSrc ? path.resolve(pkgRoot, spec.workspaceSrc) : null;
  const bundledDist = spec.bundledDist ? path.resolve(pkgRoot, spec.bundledDist) : null;
  const forceProd = process.env.BRAIN_DEV === '0' || process.env.NODE_ENV === 'production';

  const candidates = forceProd
    ? [
        bundledDist && { file: bundledDist, isTs: false },
        workspaceDist && { file: workspaceDist, isTs: false },
        workspaceSrc && { file: workspaceSrc, isTs: workspaceSrc.endsWith('.ts') },
      ]
    : [
        workspaceDist && { file: workspaceDist, isTs: false },
        workspaceSrc && { file: workspaceSrc, isTs: workspaceSrc.endsWith('.ts') },
        bundledDist && { file: bundledDist, isTs: false },
      ];

  for (const c of candidates) {
    if (c && fs.existsSync(c.file)) {
      return { file: c.file, isTs: c.isTs, isDelegate: false };
    }
  }
  return null;
}

/**
 * Launches a registered companion app in-process.
 * Strips the leading subcommand/alias token if present in rawArgs.
 */
export async function launchApp(
  appName,
  rawArgs = process.argv.slice(2),
  pkgRoot = path.resolve(import.meta.dirname, '..')
) {
  const spec = APP_REGISTRY[appName];
  if (!spec) {
    console.error(`Unknown app: ${appName}`);
    process.exit(1);
  }

  const entry = resolveAppEntry(appName, pkgRoot);
  if (!entry) {
    console.error(`${spec.label} bundle not found. Run \`pnpm run build\` or check your installation.`);
    process.exit(1);
  }

  // Keep original argv intact when delegating to run_gateway.js (it parses 'brain gateway <cmd>' itself).
  if (entry.isDelegate) {
    await import(pathToFileURL(entry.file).href);
    return;
  }

  const leadingTokens = new Set([appName, ...(spec.aliases || [])]);
  const first = rawArgs[0]?.toLowerCase();
  const stripped = first && leadingTokens.has(first) ? rawArgs.slice(1) : rawArgs;
  const normalizedArgs = spec.normalizeArgs ? spec.normalizeArgs(stripped) : stripped;

  process.argv = [process.argv[0], entry.file, ...normalizedArgs];

  if (entry.isTs) {
    const { register } = await import('tsx/esm/api');
    register();
  }

  await import(pathToFileURL(entry.file).href);
}
