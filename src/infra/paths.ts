// src/infra/paths.ts
import path from 'path';
import os from 'os';
import fs from 'fs';

/**
 * 프로젝트 루트 디렉터리를 상위 탐색으로 안전하게 감지합니다.
 * package.json 또는 BRAIN.md가 위치한 최상위 디렉터리를 루트로 간주합니다.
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

/**
 * 사용자 전역 홈 디렉터리 (~/.brain 또는 BRAIN_HOME 환경변수)
 */
export const USER_HOME = process.env.BRAIN_HOME
  ? path.resolve(process.env.BRAIN_HOME)
  : path.join(os.homedir(), '.brain');

/**
 * 현재 프로세스가 테스트 실행 환경인지 판별합니다.
 * NODE_ENV='test', BRAIN_DATA_DIR, BRAIN_TEST_RUN 설정, 또는 tests/ 내 테스트 스크립트 직접 실행 시 true를 반환합니다.
 */
export function isTestEnvironment(): boolean {
  if (process.env.BRAIN_DATA_DIR || process.env.NODE_ENV === 'test' || process.env.BRAIN_TEST_RUN === 'true') {
    return true;
  }
  if (process.argv.some((arg) => /(?:^|[\\/])tests[\\/](?:.*[\\/])?(?:test_[^\\/]+|[^\\/]+\.test)\.[tj]s$/i.test(arg))) {
    return true;
  }
  return false;
}

/**
 * 소스 리포지토리 개발 모드인지 판별합니다.
 */
export function isDevRepository(): boolean {
  try {
    return (
      fs.existsSync(path.join(PACKAGE_ROOT, '.git')) &&
      (process.cwd() === PACKAGE_ROOT || process.env.BRAIN_DEV_MODE === '1')
    );
  } catch {
    return false;
  }
}

/**
 * 데이터 루트 디렉터리를 동적으로 해결합니다.
 * 1. 테스트 환경: 격리된 샌드박스
 * 2. 개발 저장소: ./data
 * 3. 설치 배포 환경: ~/.brain/data
 */
export function getDataRoot(): string {
  if (process.env.BRAIN_DATA_DIR) {
    return path.resolve(process.env.BRAIN_DATA_DIR);
  }
  if (isTestEnvironment()) {
    return path.join(PROJECT_ROOT, '.brain', 'scratch', 'test_sandbox_data');
  }
  if (isDevRepository()) {
    return path.join(PROJECT_ROOT, 'data');
  }
  return path.join(USER_HOME, 'data');
}

/**
 * 런타임 상태 디렉터리(.brain 또는 ~/.brain)를 동적으로 해결합니다.
 * 테스트/개발 저장소 환경에서는 PROJECT_ROOT/.brain을 유지하고,
 * 전역 npm 설치 및 Docker 배포 환경에서는 쓰기 가능한 USER_HOME을 사용합니다.
 */
export function getRuntimeBrainRoot(): string {
  if (isTestEnvironment() || isDevRepository()) {
    return path.join(PROJECT_ROOT, '.brain');
  }
  return USER_HOME;
}

export const PATHS = {
  root: PROJECT_ROOT,
  packageRoot: PACKAGE_ROOT,
  userHome: USER_HOME,
  get brain(): string { return getRuntimeBrainRoot(); },
  get scratch(): string { return path.join(getRuntimeBrainRoot(), 'scratch'); },
  get plans(): string { return path.join(getRuntimeBrainRoot(), 'plans'); },
  get memories(): string {
    if (isTestEnvironment()) {
      return path.join(getDataRoot(), 'memories.md');
    }
    return path.join(getRuntimeBrainRoot(), 'memories.md');
  },
  skills: {
    get local(): string {
      if (isTestEnvironment() || isDevRepository()) {
        return path.join(PROJECT_ROOT, '.brain', 'skills');
      }
      if (path.resolve(process.cwd()) !== path.resolve(PACKAGE_ROOT)) {
        return path.join(process.cwd(), '.brain', 'skills');
      }
      return path.join(USER_HOME, 'skills');
    },
    project: path.join(PROJECT_ROOT, 'skills'),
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
  profiles: path.join(PROJECT_ROOT, 'config', 'profiles'),
  get profileMemory(): string { return path.join(getDataRoot(), 'profiles'); },
  get agentChronicle(): string { return path.join(getDataRoot(), 'agent', 'chronicle.json'); },
  get chronicles(): string { return path.join(getDataRoot(), 'agent'); },
  get env(): string {
    const cwdEnv = path.join(process.cwd(), '.env');
    if (fs.existsSync(cwdEnv)) return cwdEnv;
    const homeEnv = path.join(USER_HOME, '.env');
    if (fs.existsSync(homeEnv)) return homeEnv;
    return path.join(PROJECT_ROOT, '.env');
  },
  config: {
    root: path.join(PROJECT_ROOT, 'config'),
    get policy(): string {
      const userPolicy = path.join(USER_HOME, 'config', 'harness-policy.json');
      if (!isTestEnvironment() && !isDevRepository() && fs.existsSync(userPolicy)) {
        return userPolicy;
      }
      return path.join(PROJECT_ROOT, 'config', 'harness-policy.json');
    },
    get models(): string {
      const userModels = path.join(USER_HOME, 'config', 'models.json');
      if (!isTestEnvironment() && !isDevRepository() && fs.existsSync(userModels)) {
        return userModels;
      }
      return path.join(PROJECT_ROOT, 'config', 'models.json');
    },
    profiles: path.join(PROJECT_ROOT, 'config', 'profiles'),
    guards: path.join(PROJECT_ROOT, 'config', 'guards'),
  },
  get policy(): string {
    const userPolicy = path.join(USER_HOME, 'config', 'harness-policy.json');
    if (!isTestEnvironment() && !isDevRepository() && fs.existsSync(userPolicy)) {
      return userPolicy;
    }
    return path.join(PROJECT_ROOT, 'config', 'harness-policy.json');
  },
  get models(): string {
    const userModels = path.join(USER_HOME, 'config', 'models.json');
    if (!isTestEnvironment() && !isDevRepository() && fs.existsSync(userModels)) {
      return userModels;
    }
    return path.join(PROJECT_ROOT, 'config', 'models.json');
  },
  guards: path.join(PROJECT_ROOT, 'config', 'guards'),
  types: path.join(PROJECT_ROOT, 'types'),
};

export function isMainModule(metaFilename: string): boolean {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(metaFilename);
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(metaFilename);
  }
}

export default PATHS;
