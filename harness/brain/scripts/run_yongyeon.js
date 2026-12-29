// scripts/run_yongyeon.js
// Thin compatibility wrapper delegating to the unified app-launcher registry.
import { launchApp } from './app-launcher.js';

await launchApp('yongyeon', process.argv.slice(2));
