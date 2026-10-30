#!/usr/bin/env node
import { main } from './src/main';

if (require.main === module) {
  main().catch((err: any) => {
    console.error('Error in main execution:', err);
    process.exit(1);
  });
}

export { main };
export default main;

