// apps/yongyeon/src/cli/serve.js
// CLI subcommand for `yongyeon serve`.

import { createYongyeonServer } from '../server/http-server.js';

export async function handleServeCommand({ flags, dbPath }) {
  const port = flags.port !== undefined ? Number(flags.port) : 3299;
  const host = flags.host ? String(flags.host) : '127.0.0.1';
  const noBridge = Boolean(flags['no-bridge']);
  const srv = createYongyeonServer({
    dbPath,
    port,
    host,
    enableBrainBridge: !noBridge,
    ...(flags['brain-url'] ? { bridgeOptions: { apiUrl: String(flags['brain-url']) } } : {}),
  });
  const info = await srv.start();
  console.log(`🐉 Yongyeon Sanctuary running at http://${info.host}:${info.port}`);
  console.log(`   DB: ${dbPath}`);
  console.log(`   Bridge Mode: ${srv.bridge.getStatus().mode}`);
  const shutdown = async () => {
    await srv.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
