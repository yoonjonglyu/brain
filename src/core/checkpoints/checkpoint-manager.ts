// src/core/checkpoints/checkpoint-manager.ts
// Enterprise Transparent Filesystem Snapshots & Shadow Git Rollback Manager
// Inspired by Nous Hermes Agent Checkpoint Manager & /rewind architecture

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execFile, execFileSync } from 'child_process';
import { promisify } from 'util';
import logger from '../../infra/log/index.js';
import PATHS from '../../infra/paths.js';

const execFileAsync = promisify(execFile);

export interface Checkpoint {
  id: string;
  sessionId: string;
  turnIndex: number;
  timestamp: string;
  description: string;
  commitHash: string;
  treeHash: string;
  workspaceRoot: string;
}

export interface RollbackResult {
  success: boolean;
  checkpoint?: Checkpoint;
  error?: string;
}

export interface CheckpointDiffResult {
  success: boolean;
  checkpoint?: Checkpoint;
  summary: string;
  diff: string;
  filesChanged: string[];
  error?: string;
}

export class CheckpointManager {
  private static instance: CheckpointManager | null = null;

  public static getInstance(): CheckpointManager {
    if (!CheckpointManager.instance) {
      CheckpointManager.instance = new CheckpointManager();
    }
    return CheckpointManager.instance;
  }

  public storeDir: string;
  public metaDir: string;
  private _initialized: boolean = false;

  constructor(customBaseDir?: string) {
    const base = customBaseDir || PATHS.checkpoints;
    this.storeDir = path.join(base, 'store');
    this.metaDir = path.join(base, 'meta');
    this.init();
  }

  public init(): void {
    if (this._initialized) return;
    try {
      if (!fs.existsSync(this.storeDir)) {
        fs.mkdirSync(this.storeDir, { recursive: true });
      }
      if (!fs.existsSync(this.metaDir)) {
        fs.mkdirSync(this.metaDir, { recursive: true });
      }

      // 섀도우 베어 Git 저장소 초기화 (프로젝트 .git을 오염시키지 않음)
      const headFile = path.join(this.storeDir, 'HEAD');
      if (!fs.existsSync(headFile)) {
        try {
          execFileSync('git', ['init', '--bare'], {
            cwd: this.storeDir,
            windowsHide: true,
            stdio: 'ignore',
          });
        } catch (gitErr: any) {
          logger.warn(`[CheckpointManager] git init --bare failed: ${gitErr.message}`);
        }
      }
      this._initialized = true;
    } catch (err: any) {
      logger.warn(`[CheckpointManager] Initialization error: ${err.message}`);
    }
  }

  /**
   * 프로젝트 경로로부터 고유 식별 해시 생성
   */
  public getProjectHash(workspaceRoot: string): string {
    const resolved = path.resolve(workspaceRoot).toLowerCase().replace(/\\/g, '/');
    return crypto.createHash('sha256').update(resolved).digest('hex').substring(0, 16);
  }

  private _getGitEnv(workspaceRoot: string, projectHash: string): Record<string, string> {
    const indexFile = path.join(this.storeDir, `index_${projectHash}`);
    return {
      ...process.env as Record<string, string>,
      GIT_DIR: this.storeDir,
      GIT_WORK_TREE: path.resolve(workspaceRoot),
      GIT_INDEX_FILE: indexFile,
      GIT_AUTHOR_NAME: 'Brain Checkpoint',
      GIT_AUTHOR_EMAIL: 'checkpoint@brain.local',
      GIT_COMMITTER_NAME: 'Brain Checkpoint',
      GIT_COMMITTER_EMAIL: 'checkpoint@brain.local',
      GIT_CONFIG_COUNT: '2',
      GIT_CONFIG_KEY_0: 'commit.gpgsign',
      GIT_CONFIG_VALUE_0: 'false',
      GIT_CONFIG_KEY_1: 'tag.gpgsign',
      GIT_CONFIG_VALUE_1: 'false',
    };
  }

  /**
   * 파일 변경 전 무손실 섀도우 스냅샷 생성
   */
  public async createCheckpoint(
    workspaceRoot: string,
    sessionId: string,
    turnIndex: number,
    description: string = 'pre-mutation-snapshot'
  ): Promise<Checkpoint | null> {
    try {
      this.init();
      const projectHash = this.getProjectHash(workspaceRoot);
      const gitEnv = this._getGitEnv(workspaceRoot, projectHash);
      const cwd = path.resolve(workspaceRoot);

      if (!fs.existsSync(cwd)) return null;

      // 1. 현재 작업 폴더의 모든 변경사항을 섀도우 인덱스에 스테이징
      await execFileAsync('git', ['add', '-A'], { cwd, env: gitEnv, windowsHide: true });

      // 2. 트리 오브젝트 작성
      const { stdout: treeOut } = await execFileAsync('git', ['write-tree'], { cwd, env: gitEnv, windowsHide: true });
      const treeHash = treeOut.trim();
      if (!treeHash) return null;

      // 3. 커밋 생성 (부모 커밋 연결 처리)
      const refName = `refs/checkpoints/${projectHash}`;
      let parentArgs: string[] = [];
      try {
        const { stdout: parentOut } = await execFileAsync('git', ['rev-parse', refName], { cwd, env: gitEnv, windowsHide: true });
        const parentHash = parentOut.trim();
        if (parentHash && /^[0-9a-f]{40}$/i.test(parentHash)) {
          parentArgs = ['-p', parentHash];
        }
      } catch {
        // 첫 번째 체크포인트인 경우 부모 없음
      }

      const commitMsg = `[checkpoint] ${sessionId} turn #${turnIndex} - ${description}`;
      const { stdout: commitOut } = await execFileAsync(
        'git',
        ['commit-tree', ...parentArgs, '--no-gpg-sign', '-m', commitMsg, treeHash],
        { cwd, env: gitEnv, windowsHide: true }
      );
      const commitHash = commitOut.trim();

      // 4. 레퍼런스 업데이트
      await execFileAsync('git', ['update-ref', refName, commitHash], { cwd, env: gitEnv, windowsHide: true });

      const checkpoint: Checkpoint = {
        id: `chk-${Date.now()}-t${turnIndex}`,
        sessionId,
        turnIndex,
        timestamp: new Date().toISOString(),
        description,
        commitHash,
        treeHash,
        workspaceRoot: cwd,
      };

      // 5. 메타데이터 저장
      const projMetaDir = path.join(this.metaDir, projectHash);
      if (!fs.existsSync(projMetaDir)) {
        fs.mkdirSync(projMetaDir, { recursive: true });
      }
      fs.writeFileSync(path.join(projMetaDir, `${checkpoint.id}.json`), JSON.stringify(checkpoint, null, 2), 'utf8');

      logger.info(`[CheckpointManager] Created snapshot [${checkpoint.id}] for turn ${turnIndex} (commit: ${commitHash.substring(0, 7)})`);
      return checkpoint;
    } catch (err: any) {
      logger.warn(`[CheckpointManager] Failed to create checkpoint: ${err.message}`);
      return null;
    }
  }

  /**
   * 해당 워크스페이스의 저장된 체크포인트 목록 조회
   */
  public listCheckpoints(workspaceRoot: string): Checkpoint[] {
    try {
      const projectHash = this.getProjectHash(workspaceRoot);
      const projMetaDir = path.join(this.metaDir, projectHash);
      if (!fs.existsSync(projMetaDir)) return [];

      const files = fs.readdirSync(projMetaDir).filter((f) => f.endsWith('.json'));
      const checkpoints: Checkpoint[] = [];

      for (const f of files) {
        try {
          const raw = fs.readFileSync(path.join(projMetaDir, f), 'utf8');
          checkpoints.push(JSON.parse(raw));
        } catch {}
      }

      return checkpoints.sort((a, b) => b.turnIndex - a.turnIndex || b.timestamp.localeCompare(a.timestamp));
    } catch {
      return [];
    }
  }

  /**
   * 특정 체크포인트 식별자 또는 턴 번호로 체크포인트 탐색
   */
  public getCheckpoint(workspaceRoot: string, checkpointIdOrTurn: string | number): Checkpoint | null {
    const list = this.listCheckpoints(workspaceRoot);
    if (list.length === 0) return null;
    if (checkpointIdOrTurn === 'latest' || checkpointIdOrTurn === 'last') {
      return list[0];
    }
    if (typeof checkpointIdOrTurn === 'number' || /^\d+$/.test(String(checkpointIdOrTurn).trim())) {
      const turnNum = typeof checkpointIdOrTurn === 'number' ? checkpointIdOrTurn : parseInt(String(checkpointIdOrTurn).trim(), 10);
      return list.find((c) => c.turnIndex === turnNum) || null;
    }
    const targetId = String(checkpointIdOrTurn).trim();
    return list.find((c) => c.id === targetId || c.commitHash.startsWith(targetId)) || null;
  }

  /**
   * 특정 체크포인트 시점과 현재 작업 디렉터리 간의 변경 파일 및 Unified Diff 조회
   */
  public async diffCheckpoint(
    workspaceRoot: string,
    checkpointIdOrTurn: string | number = 'latest'
  ): Promise<CheckpointDiffResult> {
    const checkpoint = this.getCheckpoint(workspaceRoot, checkpointIdOrTurn);
    if (!checkpoint) {
      return {
        success: false,
        summary: '',
        diff: '',
        filesChanged: [],
        error: `Checkpoint [${checkpointIdOrTurn}] not found.`,
      };
    }

    try {
      const projectHash = this.getProjectHash(workspaceRoot);
      const gitEnv = this._getGitEnv(workspaceRoot, projectHash);
      const cwd = path.resolve(workspaceRoot);

      // 현재 작업 트리를 섀도우 인덱스에 갱신 후 체크포인트 커밋과 비교
      await execFileAsync('git', ['add', '-A'], { cwd, env: gitEnv, windowsHide: true });
      const { stdout: statOut } = await execFileAsync(
        'git',
        ['diff', '--cached', '--stat', checkpoint.commitHash],
        { cwd, env: gitEnv, windowsHide: true }
      );
      const { stdout: nameOut } = await execFileAsync(
        'git',
        ['diff', '--cached', '--name-only', checkpoint.commitHash],
        { cwd, env: gitEnv, windowsHide: true }
      );
      const { stdout: diffOut } = await execFileAsync(
        'git',
        ['diff', '--cached', checkpoint.commitHash],
        { cwd, env: gitEnv, windowsHide: true, maxBuffer: 2 * 1024 * 1024 }
      );

      const filesChanged = nameOut
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);

      return {
        success: true,
        checkpoint,
        summary: statOut.trim(),
        diff: diffOut.trim(),
        filesChanged,
      };
    } catch (err: any) {
      return {
        success: false,
        checkpoint,
        summary: '',
        diff: '',
        filesChanged: [],
        error: err.message,
      };
    }
  }

  /**
   * 작업 디렉터리를 특정 체크포인트 상태로 100% 무손실 롤백
   */
  public async rollback(
    workspaceRoot: string,
    checkpointIdOrTurn: string | number
  ): Promise<RollbackResult> {
    const checkpoint = this.getCheckpoint(workspaceRoot, checkpointIdOrTurn);
    if (!checkpoint) {
      return { success: false, error: `Checkpoint [${checkpointIdOrTurn}] not found.` };
    }

    try {
      const projectHash = this.getProjectHash(workspaceRoot);
      const gitEnv = this._getGitEnv(workspaceRoot, projectHash);
      const cwd = path.resolve(workspaceRoot);

      // 섀도우 트리를 워크스페이스에 안전하게 체크아웃/동기화
      await execFileAsync(
        'git',
        ['read-tree', '-u', '--reset', checkpoint.commitHash],
        { cwd, env: gitEnv, windowsHide: true }
      );

      logger.info(`[CheckpointManager] Successfully rolled back workspace [${cwd}] to checkpoint [${checkpoint.id}] (turn ${checkpoint.turnIndex})`);
      return { success: true, checkpoint };
    } catch (err: any) {
      logger.error(`[CheckpointManager] Rollback failed: ${err.message}`);
      return { success: false, error: err.message, checkpoint };
    }
  }

  /**
   * 오래된 체크포인트 정리
   */
  public pruneCheckpoints(workspaceRoot: string, keepCount: number = 20): void {
    const list = this.listCheckpoints(workspaceRoot);
    if (list.length <= keepCount) return;

    const toRemove = list.slice(keepCount);
    const projectHash = this.getProjectHash(workspaceRoot);
    const projMetaDir = path.join(this.metaDir, projectHash);

    for (const c of toRemove) {
      try {
        const p = path.join(projMetaDir, `${c.id}.json`);
        if (fs.existsSync(p)) fs.unlinkSync(p);
      } catch {}
    }
  }
}

const defaultCheckpointManager = CheckpointManager.getInstance();
export default defaultCheckpointManager;
