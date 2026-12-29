// scripts/run_api.js
// Thin compatibility wrapper delegating to the unified app-launcher registry.
import { launchApp } from './app-launcher.js';

await launchApp('api', process.argv.slice(2));
