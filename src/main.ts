export * from './cli/main';
import { main, command } from './cli/main';

(main as any).main = main;
(main as any).command = command;
(main as any).default = main;

export default main;
module.exports = main;

