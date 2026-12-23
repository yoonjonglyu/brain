import path from 'path';
import fs from 'fs';

export interface TestSandbox {
  sandboxDir: string;
  projectRoot: string;
  cleanup: () => void;
}

export const PROJECT_ROOT = path.resolve(import.meta.dirname, '../..');

/**
 * Creates an isolated, hermetic filesystem sandbox for testing SQLite engines,
 * file operations, memory systems, and configuration.
 */
export function createTestSandbox(prefix = 'suite', projectRoot: string = PROJECT_ROOT): TestSandbox {
  const safePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '_');
  const scratchRoot = path.join(path.resolve(projectRoot), '.brain', 'scratch');
  fs.mkdirSync(scratchRoot, { recursive: true });
  const sandboxDir = fs.mkdtempSync(path.join(scratchRoot, `test_sandbox_${safePrefix}_`));

  // Create isolated subdirectories
  const subdirs = ['profiles', 'sessions', 'tasks', 'logs', 'domain_library', 'gateway', 'agent'];
  for (const dir of subdirs) {
    fs.mkdirSync(path.join(sandboxDir, dir), { recursive: true });
  }

  // Seed baseline profile definitions
  const configProfilesDir = path.join(projectRoot, 'config', 'profiles');
  if (fs.existsSync(configProfilesDir)) {
    try {
      const files = fs.readdirSync(configProfilesDir);
      for (const file of files) {
        if (file.endsWith('.json')) {
          const src = path.join(configProfilesDir, file);
          const dest = path.join(sandboxDir, 'profiles', file);
          try {
            const raw = JSON.parse(fs.readFileSync(src, 'utf8'));
            const memoryRecord = {
              profileId: raw.profileId,
              currentFocus: raw.profileId === 'developer' ? 'Active engineering sprint' : '',
              recentBlocker: '',
              lastCompletedTask: '',
              currentScene: raw.character?.scenario || '',
              episodes: [],
              relational: raw.character ? { affinity: 10, mood: 'pleasant', sharedMemories: [] } : undefined,
              userFacts: {},
              updatedAt: new Date().toISOString(),
            };
            fs.writeFileSync(dest, JSON.stringify(memoryRecord, null, 2), 'utf8');
          } catch (_) {}
        }
      }
    } catch (_) {}
  }

  const cleanup = () => {
    try {
      if (fs.existsSync(sandboxDir)) {
        fs.rmSync(sandboxDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      }
    } catch (_) {}
  };

  return {
    sandboxDir,
    projectRoot: path.resolve(projectRoot),
    cleanup,
  };
}
