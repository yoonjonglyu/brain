#!/usr/bin/env node
const { main } = require('./src/main.js');

if (require.main === module) {
  main().catch((err) => {
    console.error('Error in main execution:', err);
    process.exit(1);
  });
}
