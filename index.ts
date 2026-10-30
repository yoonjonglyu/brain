#!/usr/bin/env node
/**
 * Brain — Enterprise Autonomous Agent Harness & Execution Framework
 * Copyright (C) 2026 Yoonjong Ryu (@yoonjonglyu). All rights reserved.
 * Licensed under the GNU General Public License v3.0 (GPL-3.0) with Section 7 Additional Terms.
 * Repository: https://github.com/yoonjonglyu/brain
 */
import { main } from './src/main';

if (require.main === module) {
  main().catch((err: any) => {
    console.error('Error in main execution:', err);
    process.exit(1);
  });
}

export { main };
export default main;

