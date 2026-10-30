// src/infra/paths.ts
import path from 'path';
import os from 'os';
import fs from 'fs';

/**
 * 프로젝트 루트 디렉터리를 상위 탐색으로 안전하게 감지합니다.
 * package.json 또는 BRAIN.md가 위치한 최상위 디렉터리를 루트로 간주합니다.
 */
export function findProjectRoot(startDir: string = __dirname): string {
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

export const PROJECT_ROOT = findProjectRoot();

export const PATHS = {
  root: PROJECT_ROOT,
  brain: path.join(PROJECT_ROOT, '.brain'),
  scratch: path.join(PROJECT_ROOT, '.brain', 'scratch'),
  plans: path.join(PROJECT_ROOT, '.brain', 'plans'),
  memories: path.join(PROJECT_ROOT, '.brain', 'memories.md'),
  skills: {
    local: path.join(PROJECT_ROOT, '.brain', 'skills'),
    project: path.join(PROJECT_ROOT, 'skills'),
    global: path.join(os.homedir(), '.brain', 'skills'),
  },
  data: path.join(PROJECT_ROOT, 'data'),
  sessions: path.join(PROJECT_ROOT, 'data', 'sessions'),
  tasks: path.join(PROJECT_ROOT, '.brain', 'tasks'),
  domainLibrary: path.join(PROJECT_ROOT, '.brain', 'domain_library'),
  gateway: path.join(PROJECT_ROOT, 'data', 'gateway'),
  logs: path.join(PROJECT_ROOT, 'data', 'logs'),
  profiles: path.join(PROJECT_ROOT, 'config', 'profiles'),
  env: path.join(PROJECT_ROOT, '.env'),
  config: {
    root: path.join(PROJECT_ROOT, 'config'),
    policy: path.join(PROJECT_ROOT, 'config', 'harness-policy.json'),
    models: path.join(PROJECT_ROOT, 'config', 'models.json'),
    profiles: path.join(PROJECT_ROOT, 'config', 'profiles'),
    roles: path.join(PROJECT_ROOT, 'config', 'profiles'), // Deprecated legacy alias for config.profiles
    guards: path.join(PROJECT_ROOT, 'config', 'guards'),
  },
  policy: path.join(PROJECT_ROOT, 'config', 'harness-policy.json'),
  models: path.join(PROJECT_ROOT, 'config', 'models.json'),
  roles: path.join(PROJECT_ROOT, 'config', 'profiles'), // Deprecated legacy alias for profiles
  guards: path.join(PROJECT_ROOT, 'config', 'guards'),
  types: path.join(PROJECT_ROOT, 'types'),
};

export default PATHS;

