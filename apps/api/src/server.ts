// apps/api/src/server.ts
// CLI Entrypoint for Unified Composable @ryuis-brain/api Server

import path from 'path';
import { fileURLToPath } from 'url';
import { closeAllSqliteDatabases } from 'ryuis-brain/runtime';
import { BrainApiServer, type BrainApiServerOptions } from './api-server.js';
import { parseMountSpecs } from './endpoint-registry.js';
import { closeAllBackendDatabases } from './saas/infra/storage.js';

export function parseApiCliArgs(argv: string[]): BrainApiServerOptions {
  const opts: BrainApiServerOptions = {};
  const mounts: string[] = [];
  const extras: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--port=')) {
      opts.port = Number(arg.slice('--port='.length));
    } else if (arg === '--port' && argv[i + 1]) {
      opts.port = Number(argv[++i]);
    } else if (arg.startsWith('--host=')) {
      opts.host = arg.slice('--host='.length);
    } else if (arg === '--host' && argv[i + 1]) {
      opts.host = argv[++i];
    } else if (arg.startsWith('--endpoints=')) {
      opts.endpoints = arg.slice('--endpoints='.length);
    } else if (arg === '--endpoints' && argv[i + 1]) {
      opts.endpoints = argv[++i];
    } else if (arg === '--saas') {
      opts.enableSaas = true;
    } else if (arg === '--no-cockpit') {
      opts.enableCockpit = false;
    } else if (arg === '--no-api') {
      opts.enableApi = false;
    } else if (arg.startsWith('--mount=')) {
      mounts.push(arg.slice('--mount='.length));
    } else if (arg === '--mount' && argv[i + 1]) {
      mounts.push(argv[++i]);
    } else if (arg.startsWith('--extra-endpoint=')) {
      extras.push(arg.slice('--extra-endpoint='.length));
    } else if (arg === '--extra-endpoint' && argv[i + 1]) {
      extras.push(argv[++i]);
    }
  }

  if (mounts.length > 0) {
    opts.separateMounts = parseMountSpecs(mounts);
  }
  if (extras.length > 0) {
    opts.extraEndpointPaths = extras;
  }
  return opts;
}

const isEntry = (() => {
  try {
    return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
})();

if (isEntry) {
  const opts = parseApiCliArgs(process.argv.slice(2));
  const server = new BrainApiServer(opts);
  const shutdown = () => {
    try {
      server.stop();
    } finally {
      closeAllBackendDatabases();
      closeAllSqliteDatabases();
      process.exit(0);
    }
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  server.start().then(() => {
    const displayHost = server.host === '0.0.0.0' ? 'localhost' : server.host;
    console.log(`\n========================================================`);
    console.log(`🌐 Brain Unified API Server: http://${displayHost}:${server.port}`);
    console.log(`🧩 Enabled Endpoints:        ${server.registry.listEnabledNames().join(', ')}`);
    if (server.enableCockpit) {
      console.log(`🖥️  Web Cockpit UI:           http://${displayHost}:${server.port}/`);
    }
    const separate = server.getSeparateListeners();
    if (separate.length > 0) {
      for (const s of separate) {
        const h = s.host === '0.0.0.0' ? 'localhost' : s.host;
        console.log(`🔀 Separate Listener:        http://${h}:${s.port} [${s.endpoints.join(', ')}]`);
      }
    }
    console.log(`========================================================\n`);
  }).catch((err) => {
    console.error('Failed to start Brain API server:', err);
    closeAllBackendDatabases();
    closeAllSqliteDatabases();
    process.exit(1);
  });
}

export { BrainApiServer, type BrainApiServerOptions };
export default BrainApiServer;
