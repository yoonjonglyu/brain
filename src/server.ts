export * from './server/server';
import BrainServer from './server/server';
import config from './infra/config';

if (require.main === module) {
  const port = Number(process.env.PORT) || config.get('server.port', 3199) || 3000;
  const srv = new BrainServer(port);
  srv.start();
}

(BrainServer as any).BrainServer = BrainServer;
(BrainServer as any).default = BrainServer;

export default BrainServer;
module.exports = BrainServer;

