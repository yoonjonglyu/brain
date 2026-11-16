export * from './server/server.js';
import BrainServer from './server/server.js';
import config from './infra/config/index.js';
import { isMainModule } from './infra/paths.js';

if (isMainModule(import.meta.filename)) {
  const port = Number(process.env.PORT) || config.get('server.port', 3199) || 3000;
  const srv = new BrainServer(port);
  srv.start();
}

export default BrainServer;
