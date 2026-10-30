#!/usr/bin/env node
// brain CLI entrypoint (Dual CJS/TS runtime loader)
require('tsx/cjs');
const { main } = require('./src/main');

if (require.main === module) {
  main().catch((err) => {
    console.error('Error in main execution:', err);
    process.exit(1);
  });
}

module.exports = { main };
