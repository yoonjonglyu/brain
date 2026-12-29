// apps/yongyeon/src/store/paths.js
// Pure path resolvers for Yongyeon SQLite database and Brain data directory.

import os from 'node:os';
import path from 'node:path';

export function resolveBrainDataDir() {
  if (process.env.BRAIN_DATA_DIR && process.env.BRAIN_DATA_DIR.trim()) {
    return path.resolve(process.env.BRAIN_DATA_DIR.trim());
  }
  const home = process.env.BRAIN_HOME && process.env.BRAIN_HOME.trim()
    ? path.resolve(process.env.BRAIN_HOME.trim())
    : path.join(os.homedir(), '.brain');
  return path.join(home, 'data');
}

export function resolveDefaultYongyeonDbPath() {
  return path.join(resolveBrainDataDir(), 'yongyeon', 'yongyeon.db');
}
