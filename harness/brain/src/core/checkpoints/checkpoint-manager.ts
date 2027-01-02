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

export const DEFAULT_CHECKPOINT_EXCLUDE_MARKER = '# brain-checkpoint-default-excludes';
export const DEFAULT_CHECKPOINT_EXCLUDES = [
  'node_modules/',
  '.venv/',
  'venv/',
  'dist/',
  'build/',
  '.git/',
  '*.vrm',
  '*.yymod',
  '*.glb',
  '*.fbx',
  '*.blend',
  '*.blend1',
  '*.zip',
  '*.tar.gz',
  '*.7z',
  '*.mp4',
  '*.mov',
  '*.wav',
  '*.mp3',
  '*.ogg',
  '*.db',
  '*.db-wal',
  '*.db-shm',
  '*.sqlite',
  '*.bin',
  '*.onnx',
  '*.pt',
  '*.safetensors',
];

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

      // Initialize shadow bare Git repository (does not pollute project .git)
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
      this._ensureDefaultExcludes();
      this._initialized = true;
    } catch (err: any) {
      logger.warn(`[CheckpointManager] Initialization error: ${err.message}`);
    }
  }

  private _ensureDefaultExcludes(): void {
    try {
      const infoDir = path.join(this.storeDir, 'info');
      if (!fs.existsSync(infoDir)) {
        fs.mkdirSync(infoDir, { recursive: true });
      }
      const excludePath = path.join(infoDir, 'exclude');
      const existing = fs.existsSync(excludePath) ? fs.readFileSync(excludePath, 'utf8') : '';
      if (existing.includes(DEFAULT_CHECKPOINT_EXCLUDE_MARKER)) return;
      const prefix = existing.length > 0 && !existing.endsWith('\n') ? '\n' : '';
      const block = `${prefix}${DEFAULT_CHECKPOINT_EXCLUDE_MARKER}\n${DEFAULT_CHECKPOINT_EXCLUDES.join('\n')}\n`;
      fs.appendFileSync(excludePath, block, 'utf8');
    } catch (err: any) {
      logger.warn(`[CheckpointManager] Failed writing default exclude rules: ${err.message}`);
    }
  }

  private _rootLocks = new Map<string, Promise<unknown>>();

  private async _withRootLock<T>(projectHash: string, fn: () => Promise<T>): Promise<T> {
    const prev = this._rootLocks.get(projectHash) || Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = prev.then(() => next);
    this._rootLocks.set(projectHash, chained);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this._rootLocks.get(projectHash) === chained) {
        this._rootLocks.delete(projectHash);
      }
    }
  }

  private _normalizeRootPath(workspaceRoot: string): string {
    const resolved = path.resolve(workspaceRoot);
    let canonical = resolved;
    try {
      if (fs.existsSync(resolved)) {
        canonical = fs.realpathSync(resolved);
      }
    } catch {
      canonical = resolved;
    }
    const slashNormalized = canonical.replace(/\\/g, '/');
    return process.platform === 'win32' || process.platform === 'darwin'
      ? slashNormalized.toLowerCase()
      : slashNormalized;
  }

  /**
   * Generate a unique identification hash from the canonical project path.
   * Preserves case sensitivity on case-sensitive filesystems (R10).
   */
  public getProjectHash(workspaceRoot: string): string {
    const normalized = this._normalizeRootPath(workspaceRoot);
    return crypto.createHash('sha256').update(normalized).digest('hex').substring(0, 16);
  }

  private _createTempIndexPath(projectHash: string): string {
    return path.join(this.storeDir, `index_${projectHash}_${crypto.randomUUID().slice(0, 8)}`);
  }

  private _cleanupTempIndex(indexFile: string): void {
    try {
      if (fs.existsSync(indexFile)) fs.unlinkSync(indexFile);
    } catch {}
    try {
      const lockFile = `${indexFile}.lock`;
      if (fs.existsSync(lockFile)) fs.unlinkSync(lockFile);
    } catch {}
  }

  private _getGitEnv(workspaceRoot: string, projectHash: string, indexFileOverride?: string): Record<string, string> {
    const indexFile = indexFileOverride || path.join(this.storeDir, `index_${projectHash}`);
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
   * Create a lossless shadow snapshot before file modifications
   */
  public async createCheckpoint(
    workspaceRoot: string,
    sessionId: string,
    turnIndex: number,
    description: string = 'pre-mutation-snapshot'
  ): Promise<Checkpoint | null> {
    this.init();
    const projectHash = this.getProjectHash(workspaceRoot);
    return this._withRootLock(projectHash, async () => {
      const tempIndex = this._createTempIndexPath(projectHash);
      try {
        const gitEnv = this._getGitEnv(workspaceRoot, projectHash, tempIndex);
        const cwd = path.resolve(workspaceRoot);

        if (!fs.existsSync(cwd)) return null;

        // 1. Stage all changes in the current working directory into an isolated per-operation shadow index
        await execFileAsync('git', ['add', '-A'], { cwd, env: gitEnv, windowsHide: true });

        // 2. Write tree object
        const { stdout: treeOut } = await execFileAsync('git', ['write-tree'], { cwd, env: gitEnv, windowsHide: true });
        const treeHash = treeOut.trim();
        if (!treeHash) return null;

        // 3. Create commit (link parent commit)
        const refName = `refs/checkpoints/${projectHash}`;
        let parentHash = '';
        let parentArgs: string[] = [];
        try {
          const { stdout: parentOut } = await execFileAsync('git', ['rev-parse', refName], { cwd, env: gitEnv, windowsHide: true });
          const candidate = parentOut.trim();
          if (candidate && /^[0-9a-f]{40}$/i.test(candidate)) {
            parentHash = candidate;
            parentArgs = ['-p', parentHash];
          }
        } catch {
          // No parent if this is the first checkpoint
        }

        const commitMsg = `[checkpoint] ${sessionId} turn #${turnIndex} - ${description}`;
        const { stdout: commitOut } = await execFileAsync(
          'git',
          ['commit-tree', ...parentArgs, '--no-gpg-sign', '-m', commitMsg, treeHash],
          { cwd, env: gitEnv, windowsHide: true }
        );
        const commitHash = commitOut.trim();

        // 4. Compare-and-swap update reference against expected parent hash
        const updateRefArgs = parentHash
          ? ['update-ref', refName, commitHash, parentHash]
          : ['update-ref', refName, commitHash];
        await execFileAsync('git', updateRefArgs, { cwd, env: gitEnv, windowsHide: true });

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

        // 5. Save metadata
        const projMetaDir = path.join(this.metaDir, projectHash);
        if (!fs.existsSync(projMetaDir)) {
          fs.mkdirSync(projMetaDir, { recursive: true });
        }
        fs.writeFileSync(path.join(projMetaDir, `${checkpoint.id}.json`), JSON.stringify(checkpoint, null, 2), 'utf8');

        // 6. Automatically bound checkpoint count per workspace
        this.pruneCheckpoints(workspaceRoot, 20);

        logger.info(`[CheckpointManager] Created snapshot [${checkpoint.id}] for turn ${turnIndex} (commit: ${commitHash.substring(0, 7)})`);
        return checkpoint;
      } catch (err: any) {
        logger.warn(`[CheckpointManager] Failed to create checkpoint: ${err.message}`);
        return null;
      } finally {
        this._cleanupTempIndex(tempIndex);
      }
    });
  }

  /**
   * List saved checkpoints for the given workspace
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
   * Find a checkpoint by specific checkpoint ID or turn number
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
   * Retrieve changed files and unified diff between a checkpoint and the current working directory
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

    const projectHash = this.getProjectHash(workspaceRoot);
    return this._withRootLock(projectHash, async () => {
      const tempIndex = this._createTempIndexPath(projectHash);
      try {
        const gitEnv = this._getGitEnv(workspaceRoot, projectHash, tempIndex);
        const cwd = path.resolve(workspaceRoot);

        // Stage current worktree into an isolated temporary index and diff against the checkpoint commit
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
      } finally {
        this._cleanupTempIndex(tempIndex);
      }
    });
  }

  /**
   * Losslessly roll back the working directory to a specific checkpoint state
   */
  public async rollback(
    workspaceRoot: string,
    checkpointIdOrTurn: string | number
  ): Promise<RollbackResult> {
    const checkpoint = this.getCheckpoint(workspaceRoot, checkpointIdOrTurn);
    if (!checkpoint) {
      return { success: false, error: `Checkpoint [${checkpointIdOrTurn}] not found.` };
    }

    const expectedRoot = this._normalizeRootPath(workspaceRoot);
    if (checkpoint.workspaceRoot && this._normalizeRootPath(checkpoint.workspaceRoot) !== expectedRoot) {
      return {
        success: false,
        error: `Workspace root mismatch: checkpoint belongs to "${checkpoint.workspaceRoot}", refusing rollback on "${path.resolve(workspaceRoot)}".`,
        checkpoint,
      };
    }

    const projectHash = this.getProjectHash(workspaceRoot);
    return this._withRootLock(projectHash, async () => {
      const tempIndex = this._createTempIndexPath(projectHash);
      try {
        const gitEnv = this._getGitEnv(workspaceRoot, projectHash, tempIndex);
        const cwd = path.resolve(workspaceRoot);

        // Safely check out / sync shadow tree to workspace using isolated index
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
      } finally {
        this._cleanupTempIndex(tempIndex);
      }
    });
  }

  /**
   * Prune old checkpoints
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

  /**
   * Removes orphaned checkpoint refs (projects with no metadata JSON files) and compacts the shadow git store.
   */
  public async compactStore(): Promise<{ prunedRefs: number; gcRan: boolean }> {
    this.init();
    this._ensureDefaultExcludes();
    const gitEnv = {
      ...(process.env as Record<string, string>),
      GIT_DIR: this.storeDir,
      GIT_CONFIG_COUNT: '2',
      GIT_CONFIG_KEY_0: 'commit.gpgsign',
      GIT_CONFIG_VALUE_0: 'false',
      GIT_CONFIG_KEY_1: 'tag.gpgsign',
      GIT_CONFIG_VALUE_1: 'false',
    };

    let prunedRefs = 0;
    try {
      const { stdout } = await execFileAsync(
        'git',
        ['for-each-ref', '--format=%(refname)', 'refs/checkpoints'],
        { cwd: this.storeDir, env: gitEnv, windowsHide: true }
      );
      const refs = stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      for (const ref of refs) {
        const hash = ref.replace(/^refs\/checkpoints\//, '');
        const projMetaDir = path.join(this.metaDir, hash);
        const hasMeta =
          fs.existsSync(projMetaDir) &&
          fs.readdirSync(projMetaDir).some((f) => f.endsWith('.json'));
        if (!hasMeta) {
          await execFileAsync('git', ['update-ref', '-d', ref], {
            cwd: this.storeDir,
            env: gitEnv,
            windowsHide: true,
          }).catch(() => {});
          prunedRefs++;
        }
      }
    } catch (err: any) {
      logger.debug(`[CheckpointManager] Ref scan skipped: ${err?.message || err}`);
    }

    let gcRan = false;
    try {
      await execFileAsync('git', ['gc', '--prune=now'], {
        cwd: this.storeDir,
        env: gitEnv,
        windowsHide: true,
        timeout: 120_000,
      });
      gcRan = true;
    } catch (err: any) {
      logger.warn(`[CheckpointManager] git gc failed: ${err?.message || err}`);
    }

    return { prunedRefs, gcRan };
  }
}

const defaultCheckpointManager = CheckpointManager.getInstance();
export default defaultCheckpointManager;
