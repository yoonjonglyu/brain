// state/index.ts
import fs from 'fs';
import path from 'path';
import config from '../config';
import logger from '../log';
import type { Session } from '../../types';

export class StateManager {
  public stateDir: string;
  public pendingFlushes: Map<string, Session>;
  public flushTimeout: number;

  constructor(stateDir?: string) {
    this.stateDir = stateDir || config.get('paths.sessions', path.join(config.get('paths.data'), 'sessions'));
    this.pendingFlushes = new Map(); // Debounce flush queue
    this.flushTimeout = 100; // 100ms
    this.ensureDirExists();
    this._setupProcessHooks();
  }

  ensureDirExists(): void {
    if (!fs.existsSync(this.stateDir)) {
      fs.mkdirSync(this.stateDir, { recursive: true });
    }
  }

  /**
   * 프로세스 종료 시 잔여 버퍼 안전 플러시
   */
  _setupProcessHooks(): void {
    const flushAll = () => {
      for (const [, session] of this.pendingFlushes.entries()) {
        try {
          this.saveSessionSync(session);
        } catch (_) {}
      }
      this.pendingFlushes.clear();
    };

    process.on('beforeExit', flushAll);
    process.on('SIGINT', () => {
      flushAll();
      process.exit(0);
    });
  }

  /**
   * 세션 초기화
   */
  initSession(sessionId: string, profileId: string = 'coder'): Session {
    const session: Session = {
      schemaVersion: '2.0.0',
      sessionId,
      status: 'active',
      profile: {
        profileId,
        name: profileId,
        role: profileId,
        defaultTemplate: config.get('default.template', 'code-edit'),
      },
      context: {
        role: profileId,
        currentRole: profileId,
        template: config.get('default.template', 'code-edit'),
        currentTemplate: config.get('default.template', 'code-edit'),
        activeTask: false,
        model: config.get('default.model', 'gemma-4-26b'),
        activeModel: config.get('default.model', 'gemma-4-26b'),
        layer: {
          user_answer: '',
          chat_summary: '',
          working_memory: { item: [] },
          active_plan: { step: [] },
        },
        context_layer: {
          user_answer: '',
          chat_summary: '',
          working_memory: [],
          active_plan: [],
        },
        cache: {
          taskGoal: '',
          discoveredAssets: [],
          processedAssets: [],
          findings: {},
        },
        taskContext: {
          taskGoal: '',
          discoveredAssets: [],
          processedAssets: [],
          findings: {},
        },
      },
      history: [],
      interrupted: null,
      metadata: {
        createdAt: new Date().toISOString(),
        lastActiveAt: new Date().toISOString(),
        totalApiCalls: 0,
        totalTokensUsed: 0,
      },
      lastUpdated: new Date().toISOString(),
    };

    this.saveSessionSync(session);
    return session;
  }

  /**
   * 세션 상태 로드 (v1.0 -> v2.0 정규화 포함)
   */
  loadSession(sessionId: string): Session {
    // 디바운스 대기 중인 세션이 있다면 디스크보다 우선 반환 (Read-Your-Writes 정합성 보장)
    if (this.pendingFlushes.has(sessionId)) {
      return this._normalizeSession(this.pendingFlushes.get(sessionId)!);
    }

    const filePath = path.join(this.stateDir, `${sessionId}.json`);
    if (fs.existsSync(filePath)) {
      try {
        const raw = fs.readFileSync(filePath, 'utf8');
        const session = JSON.parse(raw);
        return this._normalizeSession(session);
      } catch (err: any) {
        logger.error(`[StateManager] Failed to parse session ${sessionId}, initializing recovery state: ${err.message}`);
        return this.initSession(sessionId);
      }
    }

    return this.initSession(sessionId);
  }

  /**
   * 세션 스키마 정규화 (구버전 호환)
   */
  _normalizeSession(session: any): Session {
    if (!session.schemaVersion || session.schemaVersion !== '2.0.0') {
      session.schemaVersion = '2.0.0';
    }
    if (!session.context) session.context = {};
    if (!session.context.context_layer) {
      session.context.context_layer = {
        user_answer: '',
        chat_summary: '',
        working_memory: [],
        active_plan: [],
      };
    }
    if (!session.context.taskContext) {
      session.context.taskContext = {
        taskGoal: '',
        discoveredAssets: [],
        processedAssets: [],
        findings: {},
      };
    }
    if (session.interrupted && !session.interrupted.interruptId) {
      session.interrupted = null;
    }
    if (!session.metadata) {
      session.metadata = {
        createdAt: new Date().toISOString(),
        lastActiveAt: new Date().toISOString(),
      };
    }
    return session as Session;
  }

  /**
   * 원자적(Atomic) 동기 저장
   */
  saveSessionSync(session: Session): void {
    this.ensureDirExists();
    session.lastUpdated = new Date().toISOString();
    if (session.metadata) {
      session.metadata.lastActiveAt = session.lastUpdated;
    }

    const targetPath = path.join(this.stateDir, `${session.sessionId}.json`);
    const tempPath = path.join(this.stateDir, `${session.sessionId}.tmp.${Date.now()}`);

    try {
      fs.writeFileSync(tempPath, JSON.stringify(session, null, 2), 'utf8');
      fs.renameSync(tempPath, targetPath);
    } catch (err: any) {
      // 롤백 정리
      if (fs.existsSync(tempPath)) {
        try { fs.unlinkSync(tempPath); } catch (_) {}
      }
      logger.error(`[StateManager] Atomic save failed for session ${session.sessionId}: ${err.message}`);
      throw err;
    }
  }

  /**
   * 디바운스된 비동기 저장 (고빈도 갱신 시 I/O 병목 완화)
   */
  saveSession(session: Session): void {
    this.pendingFlushes.set(session.sessionId, session);
    setTimeout(() => {
      const pending = this.pendingFlushes.get(session.sessionId);
      if (pending) {
        this.pendingFlushes.delete(session.sessionId);
        try {
          this.saveSessionSync(pending);
        } catch (_) {}
      }
    }, this.flushTimeout);
  }

  viewSessions(): string[] {
    this.ensureDirExists();
    const files = fs.readdirSync(this.stateDir);
    return files
      .filter((file) => file.endsWith('.json') && !file.includes('.tmp.'))
      .map((file) => file.replace('.json', ''));
  }

  deleteSession(sessionId: string): boolean {
    const filePath = path.join(this.stateDir, `${sessionId}.json`);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      return true;
    }
    return false;
  }

  setStateDir(newDir: string): void {
    this.stateDir = newDir;
    this.ensureDirExists();
  }
}

const defaultStateManager = new StateManager();
(defaultStateManager as any).default = defaultStateManager;
(defaultStateManager as any).StateManager = StateManager;
export default defaultStateManager;
module.exports = defaultStateManager;

