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

/**
 * 현재 프로세스가 테스트 실행 환경인지 판별합니다.
 * NODE_ENV='test', BRAIN_DATA_DIR 설정, 또는 tests/test_* 스크립트 직접 실행 시 true를 반환합니다.
 */
export function isTestEnvironment(): boolean {
  if (process.env.BRAIN_DATA_DIR || process.env.NODE_ENV === 'test' || process.env.BRAIN_TEST_RUN === 'true') {
    return true;
  }
  const entryScript = process.argv[1] || '';
  if (/[\\/]tests[\\/]test_/.test(entryScript)) {
    return true;
  }
  return false;
}

/**
 * 데이터 루트 디렉터리를 동적으로 해결합니다.
 * 테스트 환경에서는 격리된 샌드박스를 반환하여 실서비스/운영 데이터 디렉터리(data/)의 오염을 원천 차단합니다.
 */
export function getDataRoot(): string {
  if (process.env.BRAIN_DATA_DIR) {
    return path.resolve(process.env.BRAIN_DATA_DIR);
  }
  if (isTestEnvironment()) {
    return path.join(PROJECT_ROOT, '.brain', 'scratch', 'test_sandbox_data');
  }
  return path.join(PROJECT_ROOT, 'data');
}

export const PATHS = {
  root: PROJECT_ROOT,
  brain: path.join(PROJECT_ROOT, '.brain'),
  scratch: path.join(PROJECT_ROOT, '.brain', 'scratch'),
  plans: path.join(PROJECT_ROOT, '.brain', 'plans'),
  get memories(): string {
    if (isTestEnvironment()) {
      return path.join(getDataRoot(), 'memories.md');
    }
    return path.join(PROJECT_ROOT, '.brain', 'memories.md');
  },
  skills: {
    local: path.join(PROJECT_ROOT, '.brain', 'skills'),
    project: path.join(PROJECT_ROOT, 'skills'),
    global: path.join(os.homedir(), '.brain', 'skills'),
  },
  get data(): string { return getDataRoot(); },
  get sessions(): string { return path.join(getDataRoot(), 'sessions'); },
  get tasks(): string { return path.join(getDataRoot(), 'tasks'); },
  get domainLibrary(): string { return path.join(getDataRoot(), 'domain_library'); },
  get gateway(): string { return path.join(getDataRoot(), 'gateway'); },
  get logs(): string { return path.join(getDataRoot(), 'logs'); },
  profiles: path.join(PROJECT_ROOT, 'config', 'profiles'),
  get profileMemory(): string { return path.join(getDataRoot(), 'profiles'); },
  get agentChronicle(): string { return path.join(getDataRoot(), 'agent', 'chronicle.json'); },
  get chronicles(): string { return path.join(getDataRoot(), 'agent'); },
  env: path.join(PROJECT_ROOT, '.env'),
  config: {
    root: path.join(PROJECT_ROOT, 'config'),
    policy: path.join(PROJECT_ROOT, 'config', 'harness-policy.json'),
    models: path.join(PROJECT_ROOT, 'config', 'models.json'),
    profiles: path.join(PROJECT_ROOT, 'config', 'profiles'),
    guards: path.join(PROJECT_ROOT, 'config', 'guards'),
  },
  policy: path.join(PROJECT_ROOT, 'config', 'harness-policy.json'),
  models: path.join(PROJECT_ROOT, 'config', 'models.json'),
  guards: path.join(PROJECT_ROOT, 'config', 'guards'),
  types: path.join(PROJECT_ROOT, 'types'),
};

export default PATHS;
