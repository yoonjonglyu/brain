import path from 'path';
import fs from 'fs';
import { spawnSync } from 'child_process';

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
export function createTestSandbox(prefix = 'suite'): TestSandbox {
  const timestamp = Date.now();
  const randomSuffix = Math.random().toString(36).substring(2, 7);
  const sandboxDir = path.join(PROJECT_ROOT, '.brain', 'scratch', `test_sandbox_${prefix}_${timestamp}_${randomSuffix}`);

  // Create isolated subdirectories
  const subdirs = ['profiles', 'sessions', 'tasks', 'logs', 'domain_library', 'gateway', 'agent'];
  for (const dir of subdirs) {
    fs.mkdirSync(path.join(sandboxDir, dir), { recursive: true });
  }

  // Seed baseline profile definitions
  const configProfilesDir = path.join(PROJECT_ROOT, 'config', 'profiles');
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
    projectRoot: PROJECT_ROOT,
    cleanup,
  };
}

/**
 * Global cleanup routine to sweep orphaned test artifacts, worktrees, and branches.
 */
export function cleanupGlobalTestArtifacts(projectRoot: string = PROJECT_ROOT): void {
  // 1. Clean scratch test folders & empty .brain runtime subdirs
  const brainDir = path.join(projectRoot, '.brain');
  const scratchDir = path.join(brainDir, 'scratch');
  if (fs.existsSync(scratchDir)) {
    try {
      const entries = fs.readdirSync(scratchDir);
      for (const entry of entries) {
        if (entry.startsWith('test_')) {
          try {
            fs.rmSync(path.join(scratchDir, entry), { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
          } catch (_) {}
        }
      }
    } catch (_) {}
  }
  for (const sub of ['scratch', 'plans', 'skills']) {
    const subPath = path.join(brainDir, sub);
    if (fs.existsSync(subPath)) {
      try {
        if (fs.readdirSync(subPath).length === 0) fs.rmdirSync(subPath);
      } catch (_) {}
    }
  }
  if (fs.existsSync(brainDir)) {
    try {
      if (fs.readdirSync(brainDir).length === 0) fs.rmdirSync(brainDir);
    } catch (_) {}
  }

  // 2. Clean test_e2e folder & empty data folder
  const dataDir = path.join(projectRoot, 'data');
  const testE2eDir = path.join(dataDir, 'test_e2e');
  if (fs.existsSync(testE2eDir)) {
    try {
      fs.rmSync(testE2eDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    } catch (_) {}
  }
  if (fs.existsSync(dataDir)) {
    try {
      if (fs.readdirSync(dataDir).length === 0) fs.rmdirSync(dataDir);
    } catch (_) {}
  }

  // 3. Clean test-created worktrees
  const worktreesDir = path.join(projectRoot, '.worktrees');
  if (fs.existsSync(worktreesDir)) {
    try {
      const entries = fs.readdirSync(worktreesDir);
      for (const entry of entries) {
        if (entry.startsWith('subagent-test-') || entry.startsWith('test-') || entry.startsWith('subagent-')) {
          try {
            fs.rmSync(path.join(worktreesDir, entry), { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
          } catch (_) {}
        }
      }
      if (fs.readdirSync(worktreesDir).length === 0) {
        try { fs.rmdirSync(worktreesDir); } catch (_) {}
      }
    } catch (_) {}
  }

  // 4. Prune git worktrees and remove stale test branches
  try {
    spawnSync('git', ['worktree', 'prune'], { cwd: projectRoot, stdio: 'ignore' });
    const branchRes = spawnSync('git', ['branch'], { cwd: projectRoot, encoding: 'utf8' });
    if (branchRes.stdout) {
      const branches = branchRes.stdout.split('\n').map((b) => b.trim().replace(/^\*\s*/, ''));
      for (const b of branches) {
        if (b.startsWith('brain-subagent/subagent-test-') || b.startsWith('brain-subagent/test-') || b.startsWith('brain-subagent/')) {
          spawnSync('git', ['branch', '-D', b], { cwd: projectRoot, stdio: 'ignore' });
        }
      }
    }
  } catch (_) {}
}
