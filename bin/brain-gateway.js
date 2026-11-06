#!/usr/bin/env node

/**
 * Brain Gateway — 24/7 Telegram & IPC Daemon Entrypoint
 */

const path = require('path');
const gatewayScript = path.join(__dirname, '..', 'scripts', 'run_gateway.js');
require(gatewayScript);

