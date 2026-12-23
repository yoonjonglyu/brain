// src/infra/paths.ts
import path from 'path';
import os from 'os';
import fs from 'fs';
import { resolveBrainWorkspaceLayout } from './workspace-layout.js';

/**
 * Safely detect the project root directory by traversing upwards.
 * Treats the highest directory containing package.json or BRAIN.md as the root.
 */
export function findProjectRoot(startDir: string = import.meta.dirname): string {
  let curr = path.resolve(startDir);
  while (true) {
    if (fs.existsSync(path.join(curr, 'package.json')) || fs.existsSync(path.join(curr, 'BRAIN.md'))) {
      return curr;
    }
    const parent = path.dirname(curr);
    if (parent === curr) break;
    curr = parent;
  }
  return process.cwd();
}

export const PACKAGE_ROOT = findProjectRoot();
export const PROJECT_ROOT = PACKAGE_ROOT;
export const REPO_ROOT = resolveBrainWorkspaceLayout(PACKAGE_ROOT).repoRoot;

/**
 * User global home directory (~/.brain or BRAIN_HOME environment variable)
 * Global-only policy: even when run from a dev repository, runtime data, config, and skills always point to the global location.
 */
export const USER_HOME = process.env.BRAIN_HOME
  ? path.resolve(process.env.BRAIN_HOME)
  : path.join(os.homedir(), '.brain');

/**
 * Determine whether the current process is running in a test environment.
 * Returns true if NODE_ENV='test' or BRAIN_TEST_RUN='true' is set, or if a test script under tests/ is executed directly.
 * Note: BRAIN_DATA_DIR alone does NOT imply test mode, so production users can relocate data/ to another drive.
 */
export function isTestEnvironment(): boolean {
  if (process.env.NODE_ENV === 'test' || process.env.BRAIN_TEST_RUN === 'true') {
    return true;
  }
  if (process.argv.some((arg) => /(?:^|[\\/])tests[\\/](?:.*[\\/])?(?:test_[^\\/]+|[^\\/]+\.test)\.[tj]s$/i.test(arg))) {
    return true;
  }
  return false;
}

/**
 * Whether BRAIN_HOME or BRAIN_DATA_DIR is explicitly overridden via environment variables.
 */
export function isBrainHomeOverridden(): boolean {
  return Boolean(process.env.BRAIN_HOME && process.env.BRAIN_HOME.trim());
}

export function isDataDirOverridden(): boolean {
  return Boolean(process.env.BRAIN_DATA_DIR && process.env.BRAIN_DATA_DIR.trim());
}

/**
 * Dynamically resolve the data root directory.
 * 1. Explicit BRAIN_DATA_DIR override (production or test)
 * 2. Test environment without override: os.tmpdir()/brain-test-sandbox
 * 3. Normal/dev/global execution: ~/.brain/data (USER_HOME/data)
 */
export function getDataRoot(): string {
  if (process.env.BRAIN_DATA_DIR && process.env.BRAIN_DATA_DIR.trim()) {
    return path.resolve(process.env.BRAIN_DATA_DIR.trim());
  }
  if (isTestEnvironment()) {
    return path.join(os.tmpdir(), 'brain-test-sandbox');
  }
  return path.join(USER_HOME, 'data');
}

/**
 * Dynamically resolve the runtime state directory.
 * Uses the sandbox in test environments, and always uses global ~/.brain (USER_HOME) in normal execution.
 */
export function getRuntimeBrainRoot(): string {
  if (isTestEnvironment()) {
    return path.join(getDataRoot(), 'brain');
  }
  return USER_HOME;
}

export const PATHS = {
  root: PROJECT_ROOT,
  packageRoot: PACKAGE_ROOT,
  repoRoot: REPO_ROOT,
  userHome: USER_HOME,
  get brain(): string { return getRuntimeBrainRoot(); },
  get workspace(): string { return path.join(getRuntimeBrainRoot(), 'workspace'); },
  get scratch(): string { return path.join(getRuntimeBrainRoot(), 'scratch'); },
  get screenshots(): string { return path.join(getDataRoot(), 'screenshots'); },
  get plans(): string { return path.join(getRuntimeBrainRoot(), 'plans'); },
  get memories(): string {
    if (isTestEnvironment()) {
      return path.join(getDataRoot(), 'memories.md');
    }
    return path.join(USER_HOME, 'memories.md');
  },
  skills: {
    get local(): string {
      if (isTestEnvironment()) {
        return path.join(getRuntimeBrainRoot(), 'skills');
      }
      return path.join(USER_HOME, 'skills');
    },
    project: path.join(PACKAGE_ROOT, 'skills'),
    global: path.join(USER_HOME, 'skills'),
  },
  get data(): string { return getDataRoot(); },
  get sessions(): string { return path.join(getDataRoot(), 'sessions'); },
  get tasks(): string { return path.join(getDataRoot(), 'tasks'); },
  get domainLibrary(): string { return path.join(getDataRoot(), 'domain_library'); },
  get checkpoints(): string { return path.join(getDataRoot(), 'checkpoints'); },
  get gateway(): string { return path.join(getDataRoot(), 'gateway'); },
  get logs(): string { return path.join(getDataRoot(), 'logs'); },
  get semanticDictionary(): string { return path.join(getDataRoot(), 'semantic_dictionary.db'); },
  profiles: path.join(PACKAGE_ROOT, 'config', 'profiles'),
  get profileMemory(): string { return path.join(getDataRoot(), 'profiles'); },
  get agentChronicle(): string { return path.join(getDataRoot(), 'agent', 'chronicle.json'); },
  get chronicles(): string { return path.join(getDataRoot(), 'agent'); },
  get env(): string {
    return path.join(USER_HOME, '.env');
  },
  config: {
    root: path.join(PACKAGE_ROOT, 'config'),
    get policy(): string {
      const userPolicy = path.join(USER_HOME, 'config', 'harness-policy.json');
      if (!isTestEnvironment() && fs.existsSync(userPolicy)) {
        return userPolicy;
      }
      return path.join(PACKAGE_ROOT, 'config', 'harness-policy.json');
    },
    get models(): string {
      const userModels = path.join(USER_HOME, 'config', 'models.json');
      if (!isTestEnvironment() && fs.existsSync(userModels)) {
        return userModels;
      }
      return path.join(PACKAGE_ROOT, 'config', 'models.json');
    },
    profiles: path.join(PACKAGE_ROOT, 'config', 'profiles'),
    guards: path.join(PACKAGE_ROOT, 'config', 'guards'),
  },
  get policy(): string {
    const userPolicy = path.join(USER_HOME, 'config', 'harness-policy.json');
    if (!isTestEnvironment() && fs.existsSync(userPolicy)) {
      return userPolicy;
    }
    return path.join(PACKAGE_ROOT, 'config', 'harness-policy.json');
  },
  get models(): string {
    const userModels = path.join(USER_HOME, 'config', 'models.json');
    if (!isTestEnvironment() && fs.existsSync(userModels)) {
      return userModels;
    }
    return path.join(PACKAGE_ROOT, 'config', 'models.json');
  },
  guards: path.join(PACKAGE_ROOT, 'config', 'guards'),
};

export function resolveDefaultGlobalWorkspace(): string {
  const envWorkspace = process.env.BRAIN_WORKSPACE || process.env.WORKSPACE_ROOT;
  if (envWorkspace && envWorkspace.trim()) {
    const resolved = path.resolve(envWorkspace.trim());
    if (fs.existsSync(resolved)) {
      return resolved;
    }
  }
  const fallback = PATHS.workspace;
  try {
    if (!fs.existsSync(fallback)) {
      fs.mkdirSync(fallback, { recursive: true });
    }
  } catch {}
  return fallback;
}

export function isMainModule(metaFilename: string): boolean {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(metaFilename);
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(metaFilename);
  }
}

export default PATHS;
